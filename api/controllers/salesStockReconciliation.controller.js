import mongoose from 'mongoose';
import { Order } from '../models/order.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import Product from '../models/modul_market/Product.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import { recipeQuantityToStockQuantity } from '../utils/recipeUnitConversion.js';
import { expandRecipesIngredientMap } from '../utils/recipeMixIngredients.js';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value) => {
  if (!datePattern.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const idOf = (value) => value?._id?.toString() || value?.toString() || '';
const addIngredientUsage = (target, ingredients, quantity) => {
  for (const ingredient of ingredients || []) {
    const productId = idOf(ingredient.productId);
    const recipeQuantity = Number(ingredient.quantity);
    const product = ingredient.productId && typeof ingredient.productId === 'object'
      ? ingredient.productId
      : null;
    const usesConfiguredRecipeUnit =
      product?.recipeUnit?.trim().toLowerCase() ===
      String(ingredient.unit || '').trim().toLowerCase();
    const requiredPerSale = recipeQuantityToStockQuantity(
      recipeQuantity,
      product,
      ingredient.unit
    );
    const required = requiredPerSale * quantity;
    if (!productId || !Number.isFinite(required) || required <= 0) continue;
    const existing = target.get(productId) || {
      expectedConsumption: 0,
      unit: usesConfiguredRecipeUnit ? product.unit : ingredient.unit || product?.unit || '',
      productName: ingredient.productName || '',
      sku: ingredient.productSku || ''
    };
    existing.expectedConsumption += required;
    if (!existing.unit && ingredient.unit) existing.unit = ingredient.unit;
    target.set(productId, existing);
  }
};

export async function getSalesIngredientReconciliation(req, res) {
  const { start_date: startDate, end_date: endDate } = req.query;
  if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
    return res.status(400).json({
      success: false,
      message: 'Valid start_date and end_date are required in YYYY-MM-DD format'
    });
  }

  const start = new Date(`${startDate}T00:00:00+07:00`);
  const end = new Date(`${endDate}T23:59:59.999+07:00`);
  try {
    const orders = await Order.find({
      status: 'Completed',
      createdAt: { $gte: start, $lte: end }
    }).select('_id order_id items').lean();
    const orderIds = orders.map((order) => order._id);
    const menuItemIds = [...new Set(orders.flatMap((order) =>
      (order.items || [])
        .filter((item) => !item.isCancelled)
        .map((item) => idOf(item.menuItem))
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
    ))];
    const recipes = menuItemIds.length
      ? await Recipe.find({ menuItemId: { $in: menuItemIds } })
          .populate('baseIngredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
          .populate('toppingOptions.ingredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
          .populate('addonOptions.ingredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
          .lean()
      : [];
    const recipeByMenuItem = new Map(recipes.map((recipe) => [recipe.menuItemId.toString(), recipe]));
    const expandedIngredientsByMenu = await expandRecipesIngredientMap(recipes);
    const expectedByProduct = new Map();
    let salesLines = 0;
    let salesLinesWithoutRecipe = 0;
    let unmatchedOptionSelections = 0;

    for (const order of orders) {
      for (const item of order.items || []) {
        if (item.isCancelled) continue;
        const quantity = Number(item.quantity);
        const menuItemId = idOf(item.menuItem);
        if (!Number.isFinite(quantity) || quantity <= 0) continue;
        salesLines += 1;
        if (!mongoose.Types.ObjectId.isValid(menuItemId)) {
          salesLinesWithoutRecipe += 1;
          continue;
        }
        const recipe = recipeByMenuItem.get(menuItemId);
        if (!recipe) {
          salesLinesWithoutRecipe += 1;
          continue;
        }
        addIngredientUsage(
          expectedByProduct,
          expandedIngredientsByMenu.get(menuItemId) || recipe.baseIngredients,
          quantity
        );

        for (const topping of item.toppings || []) {
          const option = (recipe.toppingOptions || []).find((entry) =>
            entry && (entry.toppingName === topping.name || idOf(entry._id) === idOf(topping._id))
          );
          if (!option) {
            unmatchedOptionSelections += 1;
            continue;
          }
          addIngredientUsage(expectedByProduct, option.ingredients, quantity);
        }
        for (const addon of item.addons || []) {
          const selectedOptions = (addon.options || [])
            .map((option) => option?.label)
            .filter(Boolean);
          if (addon.option) selectedOptions.push(addon.option);
          if (!selectedOptions.length) {
            unmatchedOptionSelections += 1;
            continue;
          }
          for (const optionLabel of selectedOptions) {
            const option = (recipe.addonOptions || []).find((entry) =>
              entry && entry.addonName === addon.name && entry.optionLabel === optionLabel
            );
            if (!option) {
              unmatchedOptionSelections += 1;
              continue;
            }
            addIngredientUsage(expectedByProduct, option.ingredients, quantity);
          }
        }
      }
    }

    const movementRows = orderIds.length
      ? await ProductStock.aggregate([
            { $match: { 'movements.referenceId': { $in: orderIds } } },
            { $unwind: '$movements' },
            { $match: { 'movements.referenceId': { $in: orderIds }, 'movements.type': 'out' } },
            {
              $group: {
                _id: '$productId',
                recordedConsumption: { $sum: '$movements.quantity' },
                movementCount: { $sum: 1 }
              }
            }
        ])
      : [];

    const recordedByProduct = new Map(movementRows.map((row) => [
      row._id.toString(),
      { quantity: Number(row.recordedConsumption) || 0, movementCount: row.movementCount || 0 }
    ]));
    const productIds = new Set([...expectedByProduct.keys(), ...recordedByProduct.keys()]);
    const productObjectIds = [...productIds]
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    const [productRows, stockRows] = productObjectIds.length
      ? await Promise.all([
          Product.find({ _id: { $in: productObjectIds } }).select('name sku unit').lean(),
          ProductStock.aggregate([
            { $match: { productId: { $in: productObjectIds } } },
            { $group: { _id: '$productId', currentStock: { $sum: '$currentStock' } } }
          ])
        ])
      : [[], []];
    const productById = new Map(productRows.map((product) => [product._id.toString(), product]));
    const stockByProduct = new Map(stockRows.map((row) => [row._id.toString(), Number(row.currentStock) || 0]));
    const items = [...productIds].map((productId) => {
      const expected = expectedByProduct.get(productId);
      const recorded = recordedByProduct.get(productId);
      const product = productById.get(productId);
      const expectedConsumption = expected?.expectedConsumption || 0;
      const recordedConsumption = recorded?.quantity || 0;
      const variance = recordedConsumption - expectedConsumption;
      const unitsDiffer = expected?.unit && product?.unit &&
        expected.unit.trim().toLowerCase() !== product.unit.trim().toLowerCase();
      const status = !product
        ? 'unmapped'
        : unitsDiffer
          ? 'unit_mismatch'
          : Math.abs(variance) < 1e-6
            ? 'match'
            : variance < 0
              ? 'shortage'
              : 'surplus';
      return {
        product_id: productId,
        sku: product?.sku || expected?.sku || '',
        name: product?.name || expected?.productName || 'Produk tidak ditemukan',
        unit: expected?.unit || product?.unit || '',
        expected_consumption: expectedConsumption,
        recorded_consumption: recordedConsumption,
        variance: status === 'unit_mismatch' || status === 'unmapped' ? null : variance,
        movement_count: recorded?.movementCount || 0,
        current_stock: stockByProduct.get(productId) ?? null,
        stock_unit: product?.unit || '',
        status
      };
    }).sort((left, right) => left.name.localeCompare(right.name));

    return res.json({
      success: true,
      data: {
        start_date: startDate,
        end_date: endDate,
        orders_count: orders.length,
        sales_lines: salesLines,
        sales_lines_without_recipe: salesLinesWithoutRecipe,
        unmatched_option_selections: unmatchedOptionSelections,
        unit_mismatch_count: items.filter((item) => item.status === 'unit_mismatch').length,
        unmapped_product_count: items.filter((item) => item.status === 'unmapped').length,
        recipe_basis: 'current',
        items
      }
    });
  } catch (error) {
    console.error('[Sales stock reconciliation] Failed to build report:', error);
    return res.status(500).json({ success: false, message: 'Failed to build sales stock reconciliation' });
  }
}
