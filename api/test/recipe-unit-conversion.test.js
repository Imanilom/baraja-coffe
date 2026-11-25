import assert from 'node:assert/strict';
import {
  getRecipeConversionFactor,
  recipeQuantityToStockQuantity,
  stockQuantityToRecipeQuantity
} from '../utils/recipeUnitConversion.js';

const chicken = {
  _id: 'chicken',
  recipeUnit: 'potong',
  recipeConversionFactor: 8
};

assert.equal(getRecipeConversionFactor(chicken, 'potong'), 8);
assert.equal(stockQuantityToRecipeQuantity(1, chicken, 'potong'), 8);
assert.equal(recipeQuantityToStockQuantity(4, chicken, 'potong'), 0.5);
assert.equal(recipeQuantityToStockQuantity(4, chicken, 'kg'), 4);
assert.equal(
  recipeQuantityToStockQuantity(4, { recipeUnit: '', recipeConversionFactor: 8 }, 'potong'),
  4,
  'legacy products without a configured recipe unit preserve their stock behavior'
);

console.log('Recipe unit conversion checks passed');
