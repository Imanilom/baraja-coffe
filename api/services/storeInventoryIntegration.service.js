import mongoose from 'mongoose';
import { MenuItem } from '../models/MenuItem.model.js';
import MenuStock from '../models/modul_menu/MenuStock.model.js';
import Product from '../models/modul_market/Product.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import { calculateCostPrice } from '../controllers/Recipe.controller.js';
import { calibrateSingleMenuStockForAllWarehouses } from '../jobs/stockCalibration.job.js';
import { getWorkstationWarehouseMapping } from '../utils/stockCalculator.js';

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const idString = (value) => value?._id?.toString() || value?.toString() || '';

export async function getStoreInventory() {
  const [products, productStocks, menuItems, menuStocks, recipes] = await Promise.all([
    Product.find().select('name sku category unit').sort({ name: 1 }).lean(),
    ProductStock.find()
      .select('productId warehouse currentStock minStock')
      .populate('warehouse', 'name code')
      .lean(),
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
    ingredients: products.map((product) => {
      const warehouses = productStocksById.get(product._id.toString()) || [];
      return {
        product_id: product._id.toString(),
        name: product.name,
        sku: product.sku,
        category: product.category,
        unit: product.unit,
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

export async function getStoreRecipes() {
  const [recipes, menus, products] = await Promise.all([
    Recipe.find()
      .populate('menuItemId', 'name price workstation isActive availableStock')
      .populate('baseIngredients.productId', 'name sku unit')
      .populate('toppingOptions.ingredients.productId', 'name sku unit')
      .populate('addonOptions.ingredients.productId', 'name sku unit')
      .sort({ createdAt: -1 })
      .lean(),
    MenuItem.find()
      .select('name price workstation isActive availableStock')
      .sort({ name: 1 })
      .lean(),
    Product.find()
      .select('name sku unit category')
      .sort({ name: 1 })
      .lean()
  ]);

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
      category: product.category
    }))
  };
}

function validateBaseIngredients(baseIngredients) {
  if (!Array.isArray(baseIngredients) || baseIngredients.length === 0) {
    throw httpError(400, 'Resep harus memiliki minimal satu bahan.');
  }

  const normalized = baseIngredients.map((ingredient) => {
    const productId = idString(ingredient?.productId);
    const quantity = Number(ingredient?.quantity);
    const unit = String(ingredient?.unit || '').trim();
    if (!mongoose.Types.ObjectId.isValid(productId) ||
        !Number.isFinite(quantity) || quantity <= 0 ||
        !unit || typeof ingredient.isDefault !== 'boolean') {
      throw httpError(400, 'Setiap bahan harus memiliki produk, jumlah, satuan, dan jenis yang valid.');
    }
    return { productId, quantity, unit, isDefault: ingredient.isDefault };
  });

  if (!normalized.some((ingredient) => ingredient.isDefault)) {
    throw httpError(400, 'Pilih minimal satu bahan utama untuk menghitung stok menu.');
  }
  return normalized;
}

export async function saveStoreRecipe({ recipeId, menuItemId, baseIngredients }) {
  const ingredients = validateBaseIngredients(baseIngredients);
  const productIds = [...new Set(ingredients.map((ingredient) => ingredient.productId))];
  const products = await Product.find({ _id: { $in: productIds } })
    .select('name sku')
    .lean();
  const productById = new Map(products.map((product) => [product._id.toString(), product]));
  if (productById.size !== productIds.length) {
    throw httpError(422, 'Salah satu bahan tidak ditemukan di master Baraja Coffee.');
  }

  const baseIngredientsWithSnapshot = ingredients.map((ingredient) => ({
    ...ingredient,
    productName: productById.get(ingredient.productId).name,
    productSku: productById.get(ingredient.productId).sku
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
    await recipe.save();
  } else {
    recipe = await Recipe.create({
      menuItemId: menuItem._id,
      baseIngredients: baseIngredientsWithSnapshot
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
