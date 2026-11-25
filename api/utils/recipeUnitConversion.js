function normalizedUnit(value) {
  return String(value || '').trim().toLowerCase();
}

export function getRecipeConversionFactor(product, recipeUnit) {
  const declaredRecipeUnit = normalizedUnit(product?.recipeUnit);
  if (!declaredRecipeUnit || normalizedUnit(recipeUnit) !== declaredRecipeUnit) {
    return 1;
  }

  const factor = Number(product.recipeConversionFactor);
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new Error(`Invalid recipe conversion factor for product ${product._id || ''}`);
  }
  return factor;
}

export function recipeQuantityToStockQuantity(quantity, product, recipeUnit) {
  return Number(quantity) / getRecipeConversionFactor(product, recipeUnit);
}

export function stockQuantityToRecipeQuantity(quantity, product, recipeUnit) {
  return Number(quantity) * getRecipeConversionFactor(product, recipeUnit);
}
