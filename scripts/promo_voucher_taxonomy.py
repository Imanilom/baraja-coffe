#!/usr/bin/env python3
"""Export a read-only taxonomy of menus, promos, and vouchers from MongoDB."""

from collections import defaultdict
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlparse

from bson import ObjectId
from pymongo import MongoClient
from pymongo.errors import PyMongoError


ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = ROOT / "promo-voucher-taxonomy.json"


def object_id(value):
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, dict) and "$oid" in value:
        return str(value["$oid"])
    return str(value) if value is not None else None


def isoformat(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat()
    return str(value)


def current_status(document, now):
    if document.get("isActive") is False:
        return "inactive"

    start = document.get("validFrom")
    end = document.get("validTo")
    if isinstance(start, datetime) and start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if isinstance(end, datetime) and end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    if start and start > now:
        return "upcoming"
    if end and end < now:
        return "expired"
    if start or end:
        return "active"
    return "unknown"


def category_path(menu, categories):
    leaf_id = object_id(menu.get("subCategory")) or object_id(menu.get("category"))
    if not leaf_id:
        return ["Uncategorized"]

    names = []
    seen = set()
    current_id = leaf_id
    while current_id and current_id not in seen:
        seen.add(current_id)
        category = categories.get(current_id)
        if not category:
            break
        name = category.get("name")
        if name:
            names.append(str(name).strip())
        current_id = object_id(category.get("parentCategory"))

    if not names:
        return ["Uncategorized"]
    return list(reversed(names))


def build_menu_taxonomy(menus, category_documents):
    categories = {
        object_id(category.get("_id")): category
        for category in category_documents
        if category.get("_id") is not None
    }
    groups = defaultdict(list)

    for menu in menus:
        main_category = str(menu.get("mainCategory") or "uncategorized").strip().lower()
        path = category_path(menu, categories)
        groups[(main_category, tuple(path))].append(
            {
                "menuId": object_id(menu.get("_id")),
                "name": menu.get("name") or "",
                "isActive": menu.get("isActive"),
            }
        )

    result = []
    for (main_category, path), items in sorted(groups.items()):
        items.sort(key=lambda item: (item["name"].casefold(), item["menuId"] or ""))
        result.append(
            {
                "mainCategory": main_category,
                "categoryPath": list(path),
                "menuCount": len(items),
                "menus": items,
            }
        )
    return result


def campaign_groups(documents, group_fields, now, voucher=False):
    groups = defaultdict(list)
    for document in documents:
        status = current_status(document, now)
        key = tuple(document.get(field) or "unspecified" for field in group_fields) + (status,)
        groups[key].append(document)

    result = []
    for key, items in sorted(groups.items(), key=lambda entry: tuple(str(v) for v in entry[0])):
        group = dict(zip(group_fields + ["status"], key))
        rows = []
        for item in sorted(items, key=lambda value: str(value.get("name") or "").casefold()):
            row = {
                "id": object_id(item.get("_id")),
                "name": item.get("name") or "",
                "discountAmount": item.get("discountAmount"),
                "discountType": item.get("discountType"),
                "customerType": item.get("customerType"),
                "validFrom": isoformat(item.get("validFrom")),
                "validTo": isoformat(item.get("validTo")),
            }
            if voucher:
                row.update(
                    {
                        "description": item.get("description"),
                        "quota": item.get("quota"),
                        "oneTimeUse": item.get("oneTimeUse"),
                        "applicableOutletCount": len(item.get("applicableOutlets") or []),
                    }
                )
            else:
                row["outletCount"] = len(item.get("outlet") or [])
            rows.append(row)

        group["count"] = len(rows)
        group["vouchers" if voucher else "promos"] = rows
        result.append(group)
    return result


def auto_promo_groups(documents, menus, now):
    menu_lookup = {object_id(menu.get("_id")): menu for menu in menus}
    groups = defaultdict(list)

    for document in documents:
        key = (
            document.get("promoType") or "unspecified",
            document.get("consumerType") or "all",
            current_status(document, now),
        )
        groups[key].append(document)

    result = []
    for key, items in sorted(groups.items(), key=lambda entry: tuple(str(v) for v in entry[0])):
        group = dict(zip(["promoType", "consumerType", "status"], key))
        rows = []
        for item in sorted(items, key=lambda value: str(value.get("name") or "").casefold()):
            conditions = item.get("conditions") or {}
            related_ids = []
            for field in ("products", "buyProduct", "getProduct"):
                value = conditions.get(field)
                if isinstance(value, list):
                    related_ids.extend(object_id(menu_id) for menu_id in value)
                elif value is not None:
                    related_ids.append(object_id(value))
            for bundle in conditions.get("bundleProducts") or []:
                product_id = object_id((bundle or {}).get("product"))
                if product_id:
                    related_ids.append(product_id)

            related_menus = []
            for menu_id in related_ids:
                menu = menu_lookup.get(menu_id)
                related_menus.append(
                    {
                        "menuId": menu_id,
                        "name": menu.get("name") if menu else None,
                        "isActive": menu.get("isActive") if menu else None,
                    }
                )

            outlet = item.get("outlet")
            outlet_count = len(outlet) if isinstance(outlet, list) else int(outlet is not None)
            rows.append(
                {
                    "id": object_id(item.get("_id")),
                    "name": item.get("name") or "",
                    "discountType": item.get("discountType"),
                    "discount": item.get("discount"),
                    "bundlePrice": item.get("bundlePrice"),
                    "validFrom": isoformat(item.get("validFrom")),
                    "validTo": isoformat(item.get("validTo")),
                    "outletCount": outlet_count,
                    "relatedMenus": related_menus,
                }
            )

        group["count"] = len(rows)
        group["autoPromos"] = rows
        result.append(group)
    return result


def main():
    uri = os.environ.get("MONGO_PROD")
    if not uri:
        print("Error: set MONGO_PROD to the production MongoDB connection string.", file=sys.stderr)
        return 2

    database_name = urlparse(uri).path.lstrip("/").split("/", 1)[0]
    if database_name != "prod":
        print("Error: MONGO_PROD must point to the 'prod' database.", file=sys.stderr)
        return 2

    try:
        with MongoClient(uri, serverSelectionTimeoutMS=15000) as client:
            database = client.get_default_database()
            database.command("ping")
            menus = list(database["menuitems"].find({}, {"name": 1, "mainCategory": 1, "category": 1, "subCategory": 1, "isActive": 1}))
            categories = list(database["categories"].find({}, {"name": 1, "parentCategory": 1}))
            promos = list(database["promos"].find({}, {"name": 1, "discountAmount": 1, "discountType": 1, "customerType": 1, "outlet": 1, "validFrom": 1, "validTo": 1, "isActive": 1}))
            vouchers = list(database["vouchers"].find({}, {"name": 1, "description": 1, "discountAmount": 1, "discountType": 1, "customerType": 1, "validFrom": 1, "validTo": 1, "quota": 1, "oneTimeUse": 1, "applicableOutlets": 1, "isActive": 1}))
            auto_promos = list(database["autopromos"].find({}, {"name": 1, "promoType": 1, "discountType": 1, "discount": 1, "bundlePrice": 1, "consumerType": 1, "conditions": 1, "outlet": 1, "validFrom": 1, "validTo": 1, "isActive": 1}))
    except PyMongoError as error:
        print(f"MongoDB read failed ({type(error).__name__}). Check MONGO_PROD and network access.", file=sys.stderr)
        return 1

    now = datetime.now(timezone.utc)
    output = {
        "generatedAt": now.isoformat(),
        "database": database_name,
        "sourceCounts": {
            "menus": len(menus),
            "categories": len(categories),
            "promos": len(promos),
            "autoPromos": len(auto_promos),
            "vouchers": len(vouchers),
        },
        "menuTaxonomy": build_menu_taxonomy(menus, categories),
        "promoTaxonomy": campaign_groups(promos, ["discountType", "customerType"], now),
        "autoPromoTaxonomy": auto_promo_groups(auto_promos, menus, now),
        "voucherTaxonomy": campaign_groups(vouchers, ["discountType", "customerType"], now, voucher=True),
        "menuCampaignRelationship": (
            "Promo/Voucher hanya terkait outlet; AutoPromo dapat terkait menu. "
            "Taksonomi menu dibuat dari kategori dan nama menu yang berulang tidak dihapus."
        ),
    }

    OUTPUT_PATH.write_text(
        json.dumps(output, ensure_ascii=False, indent=2, default=str) + "\n",
        encoding="utf-8",
    )
    print(f"Taxonomy saved to {OUTPUT_PATH}")
    print(json.dumps(output["sourceCounts"], ensure_ascii=False))
    print(f"Menu categories: {len(output['menuTaxonomy'])}")
    print(f"Promo groups: {len(output['promoTaxonomy'])}")
    print(f"Auto-promo groups: {len(output['autoPromoTaxonomy'])}")
    print(f"Voucher groups: {len(output['voucherTaxonomy'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())