import assert from 'node:assert/strict';
import test from 'node:test';
import { expandRecipeWithMixes } from '../utils/recipeMixIngredients.js';

const mix = {
  _id: 'mix-1',
  name: 'Bumbu Merah',
  outputQuantity: 1000,
  outputUnit: 'gr',
  isDraft: false,
  ingredients: [
    { productId: 'onion', productName: 'Bawang merah', quantity: 200, unit: 'gr' },
    { productId: 'garlic', productName: 'Bawang putih', quantity: 100, unit: 'gr' }
  ]
};

test('expands virtual mix ingredients proportionally and aggregates matching raw ingredients', () => {
  const recipe = {
    baseIngredients: [
      { productId: 'onion', productName: 'Bawang merah', quantity: 5, unit: 'gr', isDefault: true }
    ],
    mixIngredients: [
      { mixId: 'mix-1', mixName: 'Bumbu Merah', quantity: 100, unit: 'gr' }
    ]
  };

  const ingredients = expandRecipeWithMixes(recipe, new Map([['mix-1', mix]]));
  assert.deepEqual(
    ingredients.map(({ productId, quantity }) => ({ productId, quantity })),
    [
      { productId: 'onion', quantity: 25 },
      { productId: 'garlic', quantity: 10 }
    ]
  );
});

test('expands mix ingredients for default stock only when the menu mix is required', () => {
  const recipe = {
    baseIngredients: [],
    mixIngredients: [
      { mixId: 'mix-1', quantity: 50, unit: 'gr', isDefault: false }
    ]
  };
  const mixes = new Map([['mix-1', mix]]);

  assert.deepEqual(expandRecipeWithMixes(recipe, mixes, true), []);
  assert.equal(expandRecipeWithMixes(recipe, mixes).length, 2);
});

test('rejects incomplete mixes instead of silently omitting their ingredients', () => {
  const recipe = {
    baseIngredients: [],
    mixIngredients: [{ mixId: 'mix-1', mixName: 'Bumbu Merah', quantity: 10, unit: 'gr' }]
  };

  assert.throws(
    () => expandRecipeWithMixes(recipe, new Map([['mix-1', { ...mix, isDraft: true }]])),
    /belum lengkap/
  );
});
