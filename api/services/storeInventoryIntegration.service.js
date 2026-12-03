import mongoose from 'mongoose';
import Debt from '../models/modul_market/Debt.model.js';
import DeliveryTracking from '../models/modul_market/DeliveryTracking.model.js';
import MarketList from '../models/modul_market/MarketList.model.js';
import { MenuItem } from '../models/MenuItem.model.js';
import MenuStock from '../models/modul_menu/MenuStock.model.js';
import Product from '../models/modul_market/Product.model.js';
import Request from '../models/modul_market/Request.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import RecipeMix from '../models/modul_menu/RecipeMix.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';
import GoodsReceiptItem from '../models/modul_inventory/GoodsReceiptItem.model.js';
import IntegrationMapping from '../models/modul_inventory/IntegrationMapping.model.js';
import StoreWasteIntegration from '../models/modul_inventory/StoreWasteIntegration.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import { calculateCostPrice } from '../controllers/Recipe.controller.js';
import { calibrateSingleMenuStockForAllWarehouses } from '../jobs/stockCalibration.job.js';
import { getWorkstationWarehouseMapping } from '../utils/stockCalculator.js';

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const idString = (value) => value?._id?.toString() || value?.toString() || '';
const normalizeUnit = (value) => String(value || '').trim().toLowerCase();
const ingredientCategories = new Set([
  'food',
  'beverages',
  'packaging',
  'instan',
  'perlengkapan'
]);

function normalizeIngredientFields(input, partial = false) {
  const fields = {};
  for (const key of ['sku', 'name', 'category', 'unit']) {
    if (input[key] === undefined && partial) continue;
    const value = String(input[key] ?? '').trim();
    if (!value) throw httpError(400, `${key} wajib diisi.`);
    fields[key] = key === 'sku' ? value.toUpperCase() : value;
  }
  const recipeUnit = input.recipe_unit ?? input.recipeUnit;
  if (recipeUnit !== undefined || !partial) {
    const value = String(recipeUnit ?? fields.unit ?? '').trim();
    if (!value) throw httpError(400, 'Satuan resep wajib diisi.');
    fields.recipeUnit = value;
  }
  const recipeConversionFactor = input.recipe_conversion_factor ??
    input.recipeConversionFactor;
  if (recipeConversionFactor !== undefined || !partial) {
    const value = Number(recipeConversionFactor ?? 1);
    if (!Number.isFinite(value) || value <= 0) {
      throw httpError(400, 'Rasio konversi resep harus lebih besar dari 0.');
    }
    fields.recipeConversionFactor = value;
  }
  if (fields.category && !ingredientCategories.has(fields.category)) {
    throw httpError(400, 'Kategori bahan baku tidak valid.');
  }
  if (partial && Object.keys(fields).length === 0) {
    throw httpError(400, 'Isi setidaknya satu data bahan baku untuk diperbarui.');
  }
  return fields;
}

function serializeIngredient(product) {
  return {
    product_id: product._id.toString(),
    sku: product.sku,
    name: product.name,
    category: product.category,
    unit: product.unit,
    recipe_unit: product.recipeUnit || product.unit,
    recipe_conversion_factor: Number(product.recipeConversionFactor) || 1
  };
}

export async function getStoreInventory() {
  const [products, productStocks, activeWarehouses, menuItems, menuStocks, recipes] = await Promise.all([
    Product.find()
      .select('name sku category unit recipeUnit recipeConversionFactor')
      .sort({ name: 1 })
      .lean(),
    ProductStock.find()
      .select('productId warehouse currentStock minStock')
      .populate('warehouse', 'name code')
      .lean(),
    Warehouse.find({ isActive: true }).select('name code').sort({ name: 1 }).lean(),
    MenuItem.find()
      .select('name price mainCategory workstation availableStock warehouseStocks isActive')
      .sort({ name: 1 })
      .lean(),
    MenuStock.find()
      .select('menuItemId warehouseId currentStock calculatedStock manualStock')
      .populate('warehouseId', 'name code')
      .lean(),
    Recipe.find().select('menuItemId').lean()
  ]);
  const productMappings = await IntegrationMapping.find({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    isActive: true
  }).select('externalId internalId sourceUnit inventoryUnit conversionFactor').lean();
  const storeProductMappingByIngredientId = new Map(
    productMappings.map((mapping) => [idString(mapping.internalId), mapping])
  );

  const productStocksById = new Map();
  for (const stock of productStocks) {
    const productId = idString(stock.productId);
    if (!productStocksById.has(productId)) productStocksById.set(productId, []);
    productStocksById.get(productId).push({
      warehouse_id: idString(stock.warehouse),
      warehouse_name: stock.warehouse?.name || 'Gudang tidak diketahui',
      warehouse_code: stock.warehouse?.code || '',
      current_stock: Number(stock.currentStock) || 0,
      minimum_stock: Number(stock.minStock) || 0
    });
  }

  const recipeMenuIds = new Set(recipes.map((recipe) => idString(recipe.menuItemId)));
  const menuStocksById = new Map();
  for (const stock of menuStocks) {
    const menuItemId = idString(stock.menuItemId);
    if (!menuStocksById.has(menuItemId)) menuStocksById.set(menuItemId, []);
    menuStocksById.get(menuItemId).push({
      warehouse_id: idString(stock.warehouseId),
      warehouse_name: stock.warehouseId?.name || 'Gudang tidak diketahui',
      warehouse_code: stock.warehouseId?.code || '',
      current_stock: Number(
        stock.manualStock ?? stock.calculatedStock ?? stock.currentStock
      ) || 0
    });
  }

  return {
    warehouses: activeWarehouses.map((warehouse) => ({
      warehouse_id: warehouse._id.toString(),
      name: warehouse.name,
      code: warehouse.code
    })),
    ingredients: products.map((product) => {
      const warehouses = productStocksById.get(product._id.toString()) || [];
      const existingWarehouseIds = new Set(
        warehouses.map((warehouse) => warehouse.warehouse_id)
      );
      for (const warehouse of activeWarehouses) {
        const warehouseId = warehouse._id.toString();
        if (!existingWarehouseIds.has(warehouseId)) {
          warehouses.push({
            warehouse_id: warehouseId,
            warehouse_name: warehouse.name,
            warehouse_code: warehouse.code,
            current_stock: 0,
            minimum_stock: 0
          });
        }
      }
      return {
        product_id: product._id.toString(),
        name: product.name,
        sku: product.sku,
        category: product.category,
        unit: product.unit,
        recipe_unit: product.recipeUnit || product.unit,
        recipe_conversion_factor: Number(product.recipeConversionFactor) || 1,
        store_product_id: storeProductMappingByIngredientId.get(product._id.toString())?.externalId || null,
        store_unit_name: storeProductMappingByIngredientId.get(product._id.toString())?.sourceUnit || null,
        store_inventory_unit: storeProductMappingByIngredientId.get(product._id.toString())?.inventoryUnit || null,
        store_unit_conversion_factor: Number(
          storeProductMappingByIngredientId.get(product._id.toString())?.conversionFactor
        ) || 1,
        current_stock: warehouses.reduce((sum, item) => sum + item.current_stock, 0),
        minimum_stock: warehouses.reduce((sum, item) => sum + item.minimum_stock, 0),
        warehouses
      };
    }),
    menus: menuItems.map((menuItem) => ({
      menu_item_id: menuItem._id.toString(),
      name: menuItem.name,
      category: menuItem.mainCategory,
      workstation: menuItem.workstation || '',
      current_stock: Number(menuItem.availableStock) || 0,
      is_active: Boolean(menuItem.isActive),
      has_recipe: recipeMenuIds.has(menuItem._id.toString()),
      warehouses: menuStocksById.get(menuItem._id.toString()) || []
    })),
    updated_at: new Date().toISOString()
  };
}

export async function createStoreIngredient(input) {
  const fields = normalizeIngredientFields(input);
  const product = await Product.create(fields);
  return serializeIngredient(product);
}

export async function updateStoreIngredient(productId, input) {
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    throw httpError(400, 'ID bahan baku tidak valid.');
  }
  const product = await Product.findById(productId);
  if (!product) throw httpError(404, 'Bahan baku tidak ditemukan.');
  const fields = normalizeIngredientFields(input, true);
  if (fields.recipeConversionFactor !== undefined &&
      fields.recipeUnit === undefined &&
      !product.recipeUnit &&
      fields.recipeConversionFactor !== 1) {
    throw httpError(400, 'Rasio konversi memerlukan satuan resep.');
  }
  if (fields.unit !== undefined &&
      fields.unit !== product.unit &&
      fields.recipeUnit === undefined) {
    const hasSimpleConversion =
      (product.recipeUnit || product.unit) === product.unit &&
      Number(product.recipeConversionFactor || 1) === 1;
    if (!hasSimpleConversion) {
      throw httpError(
        400,
        'Perubahan satuan stok harus menyertakan satuan resep dan rasio konversi.'
      );
    }
    fields.recipeUnit = fields.unit;
  }
  const conversionChanged =
    (fields.recipeUnit !== undefined &&
      fields.recipeUnit !== (product.recipeUnit || product.unit)) ||
    (fields.recipeConversionFactor !== undefined &&
      fields.recipeConversionFactor !== Number(product.recipeConversionFactor || 1));
  let affectedRecipes = [];
  if (conversionChanged) {
    const newRecipeUnit = fields.recipeUnit || product.recipeUnit || product.unit;
    const newConversionFactor =
      fields.recipeConversionFactor ?? Number(product.recipeConversionFactor || 1);
    affectedRecipes = await Recipe.find({
      $or: [
        { 'baseIngredients.productId': product._id },
        { 'toppingOptions.ingredients.productId': product._id },
        { 'addonOptions.ingredients.productId': product._id }
      ]
    });
    if (fields.unit !== undefined &&
        fields.unit !== product.unit &&
        affectedRecipes.length > 0) {
      throw httpError(409, 'Satuan stok tidak dapat diubah karena bahan sudah dipakai dalam resep.');
    }

    for (const recipe of affectedRecipes) {
      const recipeIngredients = [
        recipe.baseIngredients || [],
        ...(recipe.toppingOptions || []).map((option) => option.ingredients || []),
        ...(recipe.addonOptions || []).map((option) => option.ingredients || [])
      ].flat();
      for (const ingredient of recipeIngredients) {
        if (idString(ingredient.productId) !== product._id.toString()) continue;
        const ingredientUnit = normalizeUnit(ingredient.unit);
        const previousRecipeUnit = normalizeUnit(product.recipeUnit);
        const stockUnit = normalizeUnit(product.unit);
        const previousFactor = Number(product.recipeConversionFactor || 1);
        const sourceFactor = previousRecipeUnit &&
            ingredientUnit === previousRecipeUnit
          ? previousFactor
          : ingredientUnit === stockUnit
            ? 1
            : null;
        if (!sourceFactor || !Number.isFinite(sourceFactor)) {
          throw httpError(
            409,
            `Resep ${recipe._id} memakai satuan ${ingredient.unit} yang tidak dapat dikonversi otomatis.`
          );
        }
        ingredient.quantity = Number(
          (
            (Number(ingredient.quantity) / sourceFactor) *
            newConversionFactor
          ).toPrecision(12)
        );
        ingredient.unit = newRecipeUnit;
      }
    }
  }
  Object.assign(product, fields);
  await product.save();
  if (conversionChanged) {
    for (const recipe of affectedRecipes) await recipe.save();
    const menuItemIds = [...new Set(
      affectedRecipes.map((recipe) => idString(recipe.menuItemId)).filter(Boolean)
    )];
    for (const menuItemId of menuItemIds) {
      const recipe = affectedRecipes.find(
        (entry) => idString(entry.menuItemId) === menuItemId
      );
      const menuItem = await MenuItem.findById(menuItemId);
      if (menuItem && recipe) {
        menuItem.costPrice = await calculateCostPrice(menuItemId, recipe);
        await menuItem.save();
        const calibration = await calibrateSingleMenuStockForAllWarehouses(menuItemId);
        if (!calibration.success ||
            calibration.warehouses?.some((warehouse) => warehouse.success === false)) {
          throw httpError(500, `Konversi tersimpan, tetapi kalkulasi stok menu ${menuItem.name} gagal.`);
        }
      }
    }
  }
  return serializeIngredient(product);
}

export async function deleteStoreIngredient(productId) {
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    throw httpError(400, 'ID bahan baku tidak valid.');
  }
  const product = await Product.findById(productId).select('_id name');
  if (!product) throw httpError(404, 'Bahan baku tidak ditemukan.');

  const [recipeUsage, mixUsage, stockRecords, stockMovement, otherReferences] = await Promise.all([
    Recipe.exists({
      $or: [
        { 'baseIngredients.productId': product._id },
        { 'toppingOptions.ingredients.productId': product._id },
        { 'addonOptions.ingredients.productId': product._id }
      ]
    }),
    RecipeMix.exists({ 'ingredients.productId': product._id }),
    ProductStock.find({ productId: product._id })
      .select('currentStock movements')
      .lean(),
    StockMovement.exists({ productId: product._id }),
    Promise.all([
      GoodsReceiptItem.exists({ productId: product._id }),
      StoreWasteIntegration.exists({ productId: product._id }),
      MarketList.exists({ 'items.productId': product._id }),
      Request.exists({
        $or: [
          { 'transferItems.productId': product._id },
          { 'purchaseItems.productId': product._id }
        ]
      }),
      DeliveryTracking.exists({ 'items.productId': product._id }),
      Debt.exists({ productId: product._id }),
      IntegrationMapping.exists({
        entityType: 'PRODUCT',
        internalId: product._id
      })
    ])
  ]);

  if (recipeUsage || mixUsage) {
    throw httpError(409, 'Bahan baku masih digunakan dalam resep atau bumbu campuran. Hapus dari resep terlebih dahulu.');
  }
  if (stockMovement || stockRecords.some((stock) =>
    Number(stock.currentStock) > 0 || (stock.movements || []).length > 0
  )) {
    throw httpError(409, 'Bahan baku memiliki stok atau riwayat stok dan tidak dapat dihapus.');
  }
  if (otherReferences.some(Boolean)) {
    throw httpError(409, 'Bahan baku memiliki riwayat transaksi dan tidak dapat dihapus.');
  }

  await ProductStock.deleteMany({ productId: product._id });
  await Product.deleteOne({ _id: product._id });
  return { product_id: product._id.toString(), name: product.name };
}

export async function getStoreRecipes() {
  const [recipes, menus, products] = await Promise.all([
    Recipe.find()
      .populate('menuItemId', 'name price workstation isActive availableStock')
      .populate('baseIngredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
      .populate('toppingOptions.ingredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
      .populate('addonOptions.ingredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
      .sort({ createdAt: -1 })
      .lean(),
    MenuItem.find()
      .select('name price workstation isActive availableStock')
      .sort({ name: 1 })
      .lean(),
    Product.find()
      .select('name sku unit category recipeUnit recipeConversionFactor')
      .sort({ name: 1 })
      .lean()
  ]);

  const productMappings = await IntegrationMapping.find({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    isActive: true
  }).select('externalId internalId sourceUnit inventoryUnit conversionFactor').lean();
  const storeProductMappingByIngredientId = new Map(
    productMappings.map((mapping) => [idString(mapping.internalId), mapping])
  );

  return {
    recipes,
    menus: menus.map((menu) => ({
      menu_item_id: menu._id.toString(),
      name: menu.name,
      price: menu.price,
      workstation: menu.workstation || '',
      is_active: Boolean(menu.isActive),
      current_stock: Number(menu.availableStock) || 0
    })),
    products: products.map((product) => ({
      product_id: product._id.toString(),
      name: product.name,
      sku: product.sku,
      unit: product.unit,
      recipe_unit: product.recipeUnit || product.unit,
      recipe_conversion_factor: Number(product.recipeConversionFactor) || 1,
      store_product_id: storeProductMappingByIngredientId.get(product._id.toString())?.externalId || null,
      store_unit_name: storeProductMappingByIngredientId.get(product._id.toString())?.sourceUnit || null,
      store_inventory_unit: storeProductMappingByIngredientId.get(product._id.toString())?.inventoryUnit || null,
      store_unit_conversion_factor: Number(
        storeProductMappingByIngredientId.get(product._id.toString())?.conversionFactor
      ) || 1,
      category: product.category
    }))
  };
}

export async function saveStoreProductMapping(input) {
  const storeProductId = String(input?.store_product_id || '').trim();
  const amphitheaterProductId = String(input?.amphitheater_product_id || '').trim();
  const sourceUnit = String(input?.source_unit || '').trim();
  const conversionFactor = Number(input?.conversion_factor ?? 1);
  if (!storeProductId) {
    throw httpError(400, 'Produk Baraja Store wajib dipilih.');
  }
  if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) {
    throw httpError(400, 'Faktor konversi satuan harus lebih besar dari nol.');
  }

  const existing = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: storeProductId
  });
  if (!amphitheaterProductId) {
    if (existing?.isActive) {
      existing.isActive = false;
      await existing.save();
    }
    return {
      store_product_id: storeProductId,
      amphitheater_product_id: null
    };
  }

  if (!mongoose.Types.ObjectId.isValid(amphitheaterProductId)) {
    throw httpError(400, 'ID bahan baku Amphitheater tidak valid.');
  }
  if (!sourceUnit) {
    throw httpError(400, 'Satuan produk Baraja Store wajib dipilih.');
  }
  const product = await Product.findById(amphitheaterProductId).select('_id name sku unit');
  if (!product) {
    throw httpError(404, 'Bahan baku Amphitheater tidak ditemukan.');
  }

  const conflictingMapping = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    internalId: product._id,
    isActive: true,
    externalId: { $ne: storeProductId }
  }).lean();
  if (conflictingMapping) {
    throw httpError(409, 'Bahan Amphitheater sudah dipetakan ke produk Store lain.');
  }

  const mapping = existing || new IntegrationMapping({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: storeProductId
  });
  mapping.internalId = product._id;
  mapping.sourceUnit = sourceUnit;
  mapping.inventoryUnit = product.unit;
  mapping.conversionFactor = conversionFactor;
  mapping.isActive = true;
  await mapping.save();

  return {
    store_product_id: storeProductId,
    amphitheater_product_id: product._id.toString(),
    name: product.name,
    sku: product.sku
  };
}

export async function syncStoreProductIngredient(input) {
  const storeProductId = String(input?.store_product_id || '').trim();
  const sourceUnit = String(input?.source_unit || '').trim();
  const inventoryUnit = String(input?.inventory_unit || input?.unit || '').trim();
  const conversionFactor = Number(input?.conversion_factor ?? 1);
  if (!storeProductId || !sourceUnit || !inventoryUnit) {
    throw httpError(400, 'ID produk Store, satuan sumber, dan satuan stok wajib diisi.');
  }
  if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) {
    throw httpError(400, 'Faktor konversi satuan harus lebih besar dari nol.');
  }

  const fields = normalizeIngredientFields({
    sku: input?.sku,
    name: input?.name,
    category: input?.category,
    unit: inventoryUnit,
    recipe_unit: inventoryUnit,
    recipe_conversion_factor: 1
  });

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const existingMapping = await IntegrationMapping.findOne({
        sourceSystem: 'BARAJA_STORE',
        entityType: 'PRODUCT',
        externalId: storeProductId
      }).session(session);
      if (existingMapping?.isActive) {
        const mappedProduct = await Product.findById(existingMapping.internalId).session(session);
        if (!mappedProduct) {
          throw httpError(409, 'Pemetaan Store aktif mengarah ke bahan Amphitheater yang tidak ditemukan.');
        }
        result = {
          product_id: mappedProduct._id.toString(),
          name: mappedProduct.name,
          sku: mappedProduct.sku,
          created: false
        };
        return;
      }

      let product = await Product.findOne({ sku: fields.sku }).session(session);
      let created = false;
      if (product) {
        if (normalizeUnit(product.unit) !== normalizeUnit(fields.unit)) {
          throw httpError(
            409,
            `SKU ${fields.sku} sudah ada di Amphitheater dengan satuan ${product.unit}; pilih bahan tersebut dan atur konversinya.`
          );
        }
      } else {
        product = new Product(fields);
        await product.save({ session });
        created = true;
      }

      const conflictingMapping = await IntegrationMapping.findOne({
        sourceSystem: 'BARAJA_STORE',
        entityType: 'PRODUCT',
        internalId: product._id,
        isActive: true,
        externalId: { $ne: storeProductId }
      }).session(session);
      if (conflictingMapping) {
        throw httpError(409, 'Bahan Amphitheater sudah dipetakan ke produk Store lain.');
      }

      const mapping = existingMapping || new IntegrationMapping({
        sourceSystem: 'BARAJA_STORE',
        entityType: 'PRODUCT',
        externalId: storeProductId
      });
      mapping.internalId = product._id;
      mapping.sourceUnit = sourceUnit;
      mapping.inventoryUnit = product.unit;
      mapping.conversionFactor = conversionFactor;
      mapping.isActive = true;
      await mapping.save({ session });

      result = {
        product_id: product._id.toString(),
        name: product.name,
        sku: product.sku,
        unit: product.unit,
        source_unit: sourceUnit,
        inventory_unit: product.unit,
        conversion_factor: conversionFactor,
        created
      };
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function validateIngredients(ingredients, { base = false } = {}) {
  if (!Array.isArray(ingredients) || ingredients.length === 0) {
    throw httpError(400, base
      ? 'Resep harus memiliki minimal satu bahan.'
      : 'Setiap opsi resep harus memiliki minimal satu bahan.');
  }

  const normalized = ingredients.map((ingredient) => {
    const productId = idString(ingredient?.productId);
    const quantity = Number(ingredient?.quantity);
    const unit = String(ingredient?.unit || '').trim();
    if (!mongoose.Types.ObjectId.isValid(productId) ||
        !Number.isFinite(quantity) || quantity <= 0 ||
        !unit || (base && typeof ingredient.isDefault !== 'boolean')) {
      throw httpError(400, 'Setiap bahan harus memiliki produk, jumlah, dan satuan yang valid.');
    }
    return {
      productId,
      quantity,
      unit,
      isDefault: base ? ingredient.isDefault : false
    };
  });

  if (base && !normalized.some((ingredient) => ingredient.isDefault)) {
    throw httpError(400, 'Pilih minimal satu bahan utama untuk menghitung stok menu.');
  }
  return normalized;
}

function validateRecipeOptions(options, type) {
  if (options === undefined) return undefined;
  if (!Array.isArray(options)) {
    throw httpError(400, `Daftar opsi ${type} resep tidak valid.`);
  }
  const names = new Set();
  return options.map((option) => {
    const name = String(
      (type === 'topping' ? option?.toppingName : option?.addonName) || ''
    ).trim();
    const label = type === 'addon' ? String(option?.optionLabel || '').trim() : '';
    const key = type === 'addon' ? `${name.toLowerCase()}:${label.toLowerCase()}` : name.toLowerCase();
    if (!name || (type === 'addon' && !label) || names.has(key)) {
      throw httpError(400, `Nama ${type} dan label opsi wajib diisi dan tidak boleh duplikat.`);
    }
    names.add(key);
    return {
      ...(type === 'topping' ? { toppingName: name } : { addonName: name, optionLabel: label }),
      ingredients: validateIngredients(option?.ingredients)
    };
  });
}

export async function saveStoreRecipe({
  recipeId,
  menuItemId,
  baseIngredients,
  toppingOptions,
  addonOptions
}) {
  const ingredients = validateIngredients(baseIngredients, { base: true });
  const toppings = validateRecipeOptions(toppingOptions, 'topping');
  const addons = validateRecipeOptions(addonOptions, 'addon');
  const allIngredients = [
    ...ingredients,
    ...(toppings || []).flatMap((option) => option.ingredients),
    ...(addons || []).flatMap((option) => option.ingredients)
  ];
  const productIds = [...new Set(allIngredients.map((ingredient) => ingredient.productId))];
  const products = await Product.find({ _id: { $in: productIds } })
    .select('name sku unit recipeUnit recipeConversionFactor')
    .lean();
  const productById = new Map(products.map((product) => [product._id.toString(), product]));
  if (productById.size !== productIds.length) {
    throw httpError(422, 'Salah satu bahan tidak ditemukan di master Baraja Coffee.');
  }
  for (const ingredient of allIngredients) {
    const product = productById.get(ingredient.productId);
    const recipeUnit = String(product.recipeUnit || '').trim().toLowerCase();
    if (recipeUnit && recipeUnit !== ingredient.unit.trim().toLowerCase()) {
      throw httpError(
        422,
        `Satuan resep untuk ${product.name} harus ${product.recipeUnit}.`
      );
    }
  }

  const withProductSnapshots = (recipeIngredients) => recipeIngredients.map((ingredient) => ({
    ...ingredient,
    productName: productById.get(ingredient.productId).name,
    productSku: productById.get(ingredient.productId).sku
  }));
  const baseIngredientsWithSnapshot = withProductSnapshots(ingredients);
  const toppingOptionsWithSnapshot = toppings?.map((option) => ({
    ...option,
    ingredients: withProductSnapshots(option.ingredients)
  }));
  const addonOptionsWithSnapshot = addons?.map((option) => ({
    ...option,
    ingredients: withProductSnapshots(option.ingredients)
  }));

  let recipe;
  let menuItem;
  if (recipeId) {
    if (!mongoose.Types.ObjectId.isValid(recipeId)) {
      throw httpError(400, 'ID resep tidak valid.');
    }
    recipe = await Recipe.findById(recipeId);
    if (!recipe) throw httpError(404, 'Resep tidak ditemukan.');
    if (menuItemId && idString(recipe.menuItemId) !== menuItemId) {
      throw httpError(409, 'Resep tidak cocok dengan menu yang dipilih.');
    }
    menuItem = await MenuItem.findById(recipe.menuItemId);
  } else {
    if (!mongoose.Types.ObjectId.isValid(menuItemId)) {
      throw httpError(400, 'Menu tidak valid.');
    }
    menuItem = await MenuItem.findById(menuItemId);
    if (!menuItem) throw httpError(404, 'Menu tidak ditemukan.');
    if (await Recipe.exists({ menuItemId: menuItem._id })) {
      throw httpError(409, 'Resep menu ini sudah ada; gunakan edit resep.');
    }
  }

  if (!menuItem) throw httpError(404, 'Menu tidak ditemukan.');
  if (!menuItem.workstation) {
    throw httpError(422, 'Menu belum memiliki workstation untuk kalkulasi stok.');
  }
  const warehouses = await getWorkstationWarehouseMapping(menuItem.workstation);
  if (Object.keys(warehouses).length === 0) {
    throw httpError(422, 'Gudang Coffee untuk workstation menu belum dikonfigurasi.');
  }

  if (recipe) {
    recipe.baseIngredients = baseIngredientsWithSnapshot;
    if (toppingOptionsWithSnapshot !== undefined) {
      recipe.toppingOptions = toppingOptionsWithSnapshot;
    }
    if (addonOptionsWithSnapshot !== undefined) {
      recipe.addonOptions = addonOptionsWithSnapshot;
    }
    await recipe.save();
  } else {
    recipe = await Recipe.create({
      menuItemId: menuItem._id,
      baseIngredients: baseIngredientsWithSnapshot,
      toppingOptions: toppingOptionsWithSnapshot || [],
      addonOptions: addonOptionsWithSnapshot || []
    });
  }

  menuItem.costPrice = await calculateCostPrice(menuItem._id, recipe);
  await menuItem.save();
  const calibration = await calibrateSingleMenuStockForAllWarehouses(menuItem._id);
  if (!calibration.success ||
      calibration.warehouses?.some((warehouse) => warehouse.success === false)) {
    throw httpError(500, 'Resep tersimpan, tetapi kalkulasi stok menu gagal. Coba muat ulang atau hubungi admin.');
  }

  const updatedMenu = await MenuItem.findById(menuItem._id)
    .select('name costPrice availableStock isActive warehouseStocks')
    .lean();
  return { recipe: recipe.toObject(), menu: updatedMenu, calibration };
}
