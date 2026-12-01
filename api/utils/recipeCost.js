import Product from '../models/modul_market/Product.model.js';
import { loadRecipeMixes } from './recipeMixIngredients.js';
import { recipeQuantityToStockQuantity } from './recipeUnitConversion.js';

const idOf = (value) => value?._id?.toString() || value?.toString() || '';

export async function calculateRecipeCost(recipe, session) {
  const mixes = await loadRecipeMixes([recipe], session);
  const mixIngredients = [...mixes.values()].flatMap((mix) => mix.ingredients || []);
  const ingredients = [
    ...(recipe.baseIngredients || []),
    ...(recipe.addonOptions || []).flatMap((option) => option.ingredients || []),
    ...mixIngredients
  ];
  const productIds = [...new Set(ingredients.map((ingredient) => idOf(ingredient.productId)).filter(Boolean))];
  if (!productIds.length) return 0;

  let productQuery = Product.find({ _id: { $in: productIds } })
    .select('suppliers recipeUnit recipeConversionFactor');
  if (session) productQuery = productQuery.session(session);
  const products = await productQuery.lean();
  const productsById = new Map(products.map((product) => [product._id.toString(), product]));

  const getPrice = (product) => {
    if (!product?.suppliers?.length) return 0;
    const sorted = [...product.suppliers].sort((a, b) =>
      new Date(b.lastPurchaseDate) - new Date(a.lastPurchaseDate)
    );
    return sorted[0]?.price || 0;
  };
  const ingredientCost = (ingredient) => {
    const product = productsById.get(idOf(ingredient.productId));
    if (!product) return 0;
    return getPrice(product) * recipeQuantityToStockQuantity(
      ingredient.quantity,
      product,
      ingredient.unit
    );
  };

  let total = ingredients
    .filter((ingredient) => !mixIngredients.includes(ingredient))
    .reduce((sum, ingredient) => sum + ingredientCost(ingredient), 0);

  for (const mixIngredient of recipe.mixIngredients || []) {
    const mix = mixes.get(idOf(mixIngredient.mixId));
    if (!mix || mix.isDraft || !Number(mix.outputQuantity) || !mix.outputUnit) {
      throw Object.assign(new Error(`Bumbu campuran ${mixIngredient.mixName || ''} belum lengkap`), {
        statusCode: 409
      });
    }
    if (String(mixIngredient.unit || '').trim().toLowerCase() !== mix.outputUnit.trim().toLowerCase()) {
      throw Object.assign(new Error(`Satuan pemakaian bumbu ${mix.name} harus ${mix.outputUnit}`), {
        statusCode: 400
      });
    }
    const batchCost = (mix.ingredients || []).reduce(
      (sum, ingredient) => sum + ingredientCost(ingredient),
      0
    );
    total += batchCost * Number(mixIngredient.quantity) / mix.outputQuantity;
  }

  return total;
}
