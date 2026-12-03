# Baraja Store / Amphitheater Receiving Integration

## Configuration

Configure these values in each service's deployment secret/environment configuration. Use the same high-entropy secret in both services; do not commit it to either repository.

Baraja Store:

```env
BARAJA_AMPHITHEATER_API_URL=https://amphitheater.example
BARAJA_STORE_INTEGRATION_SECRET=<shared-secret>
```

Baraja Amphitheater:

```env
BARAJA_STORE_API_URL=https://store.example
BARAJA_STORE_INTEGRATION_SECRET=<shared-secret>
```

The URL values are service base URLs without an API suffix. Store sends events to `/api/integration/receivings`; Amphitheater sends callbacks to `/api/v1/integration/receiving-status`. Both APIs require `Authorization: Bearer <shared-secret>` for server-to-server calls. The browser never receives this credential.

For local development, Store reads `apps/api/.env`; Amphitheater loads the ignored repository-root `.env.local` before its tracked `.env`. In production, set the same values through the backend deployment environment/secret manager.

Amphitheater must connect to a MongoDB replica set or other transaction-capable MongoDB deployment. Receipt ingestion, approval reservation, posting, ProductStock updates, StockMovement creation, and the callback outbox are transactional.

## Mapping setup

Store and Amphitheater keep separate product IDs. Map each Store purchasing item to its Amphitheater ingredient from the Store conversion page; the mapping is stored in Amphitheater and is shared by receipt posting, recipe HPP, and stock opname. A Store product and an Amphitheater ingredient can each have only one active counterpart. When creating a new Amphitheater ingredient, Store supplies the selected inventory/recipe unit and conversion factor; the source unit is read from the Store product. Amphitheater creates the ingredient and its mapping in one transaction. Repeating the request returns the existing mapping rather than adding another ingredient. If that SKU already exists with a different unit, select the existing ingredient and configure its conversion instead.

For example, a Store purchase unit `ikat` can map to Coffee inventory unit `gram` with a factor of `1000`. Receipt posting converts each accepted Store quantity to grams; a Coffee recipe can then consume `250 gram` per portion.

The Store backend creates or maps new ingredients through the shared-secret integration endpoint:

```http
POST /api/integration/store/ingredients/sync-store-product
```

```json
{
  "store_product_id": "<Baraja-Store-Product-ObjectId>",
  "category": "food",
  "inventory_unit": "gram",
  "conversion_factor": 1000
}
```

The Store backend saves mappings through the shared-secret integration endpoint:

```http
PUT /api/integration/store/product-mappings
```

```json
{
  "store_product_id": "<Baraja-Store-Product-ObjectId>",
  "amphitheater_product_id": "<Amphitheater-Product-ObjectId>",
  "source_unit": "Kilogram",
  "conversion_factor": 1000
}
```

`conversion_factor` is the Amphitheater inventory quantity for one Store purchase unit; for example, one kilogram maps to 1,000 grams. Amphitheater inventory unit is taken from the linked ingredient. Clearing `amphitheater_product_id` deactivates the link. Product mappings can also be maintained by an Amphitheater administrator:

```http
GET    /api/integration/mappings
PUT    /api/integration/mappings
DELETE /api/integration/mappings/:id
```

Example product mapping:

```json
{
  "entityType": "PRODUCT",
  "externalId": "<Baraja-Store-Product-ObjectId>",
  "internalId": "<Amphitheater-Product-ObjectId>",
  "sourceUnit": "Kilogram",
  "inventoryUnit": "gram",
  "conversionFactor": 1000
}
```

Supported `entityType` values are `PRODUCT`, `WAREHOUSE`, `SUPPLIER`, and `UNIT`. Supplier mapping is required when the Store receipt identifies a supplier. A Warehouse mapping is a default suggestion only; staff still verify the Warehouse for each line. For product mappings, `sourceUnit` and `inventoryUnit` record the Store purchase and Amphitheater stock units, and a positive `conversionFactor` converts between them. `UNIT` mappings remain available for other integrations.

The Store export resolves each line to exactly one verified PurchaseItem for the receipt's supplier. Missing or ambiguous PurchaseItem links and missing product/supplier mappings reject ingestion and remain visible as retryable outbox failures. The first imported PurchaseItem balance also captures earlier accepted Store receipts as `historicalReceivedQty`; those earlier quantities constrain receiving but are not added to current Amphitheater stock.

## Receipt workflow

1. Store saves a Goods Receipt and durable outbox event. A worker exports the verified purchase references and receipt quantities.
2. Amphitheater accepts the event idempotently and creates/updates a `submitted` receipt. Unmapped product or supplier IDs fail without partially saving the receipt.
3. Inventory/operational staff assign a Warehouse per line and verify accepted/rejected quantities and unit conversion.
4. Staff submit the verified receipt for approval. A Leader/Supervisor approves or rejects it. The verifier cannot approve their own receipt.
5. Inventory/operational staff post an approved receipt. A transaction reserves/consumes purchase balance, updates ProductStock, records canonical StockMovement rows, recalculates affected MenuStock, and creates a callback event. Repeating the post does not repeat stock movements.
6. Amphitheater retries the callback until Store records the resulting state and per-line movement references.

Purchase-item outstanding quantity is protected twice: approval atomically reserves it, and posting atomically transfers the reservation to posted quantity. A shortage of remaining purchased quantity blocks approval/posting. Each line is assigned independently, so one receipt can update multiple Warehouses. Receipt posting refreshes affected MenuStock; the existing POS worker remains unchanged.

### Waste and recipe-based stock

- Waste recorded against a Store receipt line is sent as `received_waste_qty`. The Store export sends `accepted_qty` net of this waste; Coffee validates `accepted_qty + received_waste_qty + rejected_qty <= received_qty` and only posts net accepted stock.
- Post-receipt stock waste is delivered separately to `POST /api/integration/wastes`. Product, Warehouse, and unit mappings must resolve and available stock must cover the quantity. Coffee stores the external waste ID and stock movement transactionally; repeating the same event is idempotent and a changed payload for the same ID is rejected. Store exposes failures for retry.
- Receipt posting and synchronized stock waste recalculate finished-menu stock for recipes that use the affected ingredients. Recipe and stock masters remain in Coffee; Store exposes the integrated recipe editor and stock-opname screen without creating a second inventory balance.
- Sales ingredient reconciliation is available at `GET /api/product/stock/reconciliation/sales` for inventory, admin, superadmin, or accounting roles. It compares recipe-expected consumption for completed orders with recorded sales stock movements, and includes current ingredient stock, unmatched sales/options, missing products, and unit mismatches. It uses current recipes, not historical recipe snapshots; missing or differing units are flagged rather than presented as a numeric variance.

## API endpoints

### Store

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/v1/integration/receipts/:id/sync` | Store user bearer token, receiving/purchasing roles | Queue a new delivery attempt |
| `GET /api/v1/integration/goods-receipts/:id` | Shared integration secret | Return a current Store receipt export |
| `POST /api/v1/integration/receiving-status` | Shared integration secret | Persist Amphitheater status and movement references |

### Amphitheater

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/integration/receivings` | Shared integration secret | Idempotent Store event ingestion |
| `GET /api/integration/receivings` | Inventory, operational, Leader, Supervisor, Admin | List receipts; optional `status`, `page`, and `limit` query |
| `GET /api/integration/receivings/:id` | Same as receipt list | Read receipt, lines, history, and stock movements |
| `POST /api/integration/receivings/:id/verify` | Inventory, operational, Admin | Verify all lines and assign Warehouses |
| `POST /api/integration/receivings/:id/submit-approval` | Inventory, operational, Admin | Send a verified receipt for approval |
| `POST /api/integration/receivings/:id/approve` | Leader, Supervisor, Admin | Approve and reserve purchase quantities |
| `POST /api/integration/receivings/:id/reject` | Leader, Supervisor, Admin | Reject with a reason |
| `POST /api/integration/receivings/:id/post` | Inventory, operational, Admin | Atomically update stock and ledger |
| `POST /api/integration/wastes` | Shared integration secret | Idempotently record post-receipt Store waste and debit ingredient stock |
| `GET /api/integration/store/inventory` | Shared integration secret | Export ingredient, warehouse, and calculated menu stock to Baraja Store |
| `GET /api/integration/store/recipes` | Shared integration secret | Export menus, ingredients, and recipes with main/supporting classifications |
| `POST /api/integration/store/recipes` | Shared integration secret | Create a recipe and recalculate menu stock |
| `PUT /api/integration/store/recipes/:recipeId` | Shared integration secret | Update a recipe and recalculate menu stock |

### Stock and sales reconciliation

| Method and path | Access | Purpose |
|---|---|---|
| `GET /api/product/stock/reconciliation/sales` | Inventory, Admin, Superadmin, Accounting | Compare expected recipe consumption with recorded sales stock movements |

Baraja Coffee remains the source of truth for ingredient balances, recipes, and calculated menu stock. At least one recipe ingredient must be marked as main (`isDefault: true`); main ingredients determine available portions and whether a menu is active. Supporting ingredients remain visible and are consumed when available, but do not disable the menu. POS processing allocates each stock balance once across all order lines, records any unfulfilled quantity, never decrements below zero, and recalculates menu availability after ingredient consumption.

Verification body:

```json
{
  "items": [
    {
      "item_id": "<Amphitheater-GoodsReceiptItem-ObjectId>",
      "accepted_qty": 4,
      "rejected_qty": 1,
      "warehouse_id": "<Amphitheater-Warehouse-ObjectId>",
      "conversion_factor": 1,
      "inventory_unit": "kg",
      "notes": ""
    }
  ]
}
```

The request must include every receipt item exactly once. `accepted_qty + received_waste_qty + rejected_qty` cannot exceed received quantity. Accepted quantity cannot exceed outstanding purchase quantity after prior Store receipts, posted receipts, and approved reservations are considered.

## Retry and operations

Both outboxes use leases to avoid concurrent workers claiming the same event, exponential retry delays capped at 15 minutes, and a maximum of 10 automatic attempts. Store snapshots the resolved payload on first delivery so retries resend the same event body. Failed events remain in the database with a bounded error message; operators can inspect them in MongoDB and requeue a Store receipt through the manual sync endpoint. Workers remain disabled when required URL/secret configuration is absent; configure the environment and restart the API to enable them.

Monitor:

- Store `StoreIntegrationEvent` rows with `status: failed` or aged `sync_pending` receipts.
- Amphitheater `IntegrationEvent` rows with `status: failed`.
- Amphitheater `IntegrationOutboxEvent` rows with `status: failed`.
- GoodsReceipt status totals and posted StockMovement entries.

Do not delete integration events or posted receipt/movement records when recovering. Fix mappings or source data, then retry. To roll back, disable the worker by removing its URL/secret configuration and hide/unmount the UI/routes in a controlled deployment; never decrement balances by editing history. Use the established stock reversal workflow if an already-posted receipt must be reversed.
