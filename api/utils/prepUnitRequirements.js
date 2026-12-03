import { recipeQuantityToStockQuantity } from './recipeUnitConversion.js';

const normalizeUnit = (value) => String(value || '').trim().toLowerCase();

export function getRequiredPrepUnitCount({
  recipeQuantity,
  recipeUnit,
  product,
  portionQuantity,
  menuQuantity = 1
}) {
  const quantity = Number(recipeQuantity);
  const portion = Number(portionQuantity);
  const servings = Number(menuQuantity);
  const stockUnit = normalizeUnit(product?.unit);
  const configuredRecipeUnit = normalizeUnit(product?.recipeUnit || product?.unit);
  const requestedUnit = normalizeUnit(recipeUnit);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Recipe quantity for a UNIT ingredient must be greater than zero');
  }
  if (!Number.isFinite(portion) || portion <= 0) {
    throw new Error('Prep portion quantity must be greater than zero');
  }
  if (!Number.isSafeInteger(servings) || servings <= 0) {
    throw new Error('Menu quantity must be a positive whole number');
  }
  if (!stockUnit || !requestedUnit ||
      (requestedUnit !== stockUnit && requestedUnit !== configuredRecipeUnit)) {
    throw new Error(`Recipe unit ${recipeUnit || ''} is incompatible with ingredient stock unit ${product?.unit || ''}`);
  }

  const stockQuantity = recipeQuantityToStockQuantity(quantity, product, recipeUnit) * servings;
  const exactUnits = stockQuantity / portion;
  const roundedUnits = Math.round(exactUnits);
  const tolerance = Math.max(1, Math.abs(exactUnits)) * 1e-8;

  if (!Number.isFinite(exactUnits) || roundedUnits <= 0 ||
      Math.abs(exactUnits - roundedUnits) > tolerance) {
    throw new Error(
      `Recipe requires ${exactUnits} prep portions; quantity must resolve to a whole number`
    );
  }

  return roundedUnits;
}
