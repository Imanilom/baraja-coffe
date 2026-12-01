import mongoose from 'mongoose';
import RecipeMix from '../models/modul_menu/RecipeMix.model.js';

const idOf = (value) => value?._id?.toString() || value?.toString() || '';
const normalizeUnit = (value) => String(value || '').trim().toLowerCase();

export async function loadRecipeMixes(recipes, session) {
  const mixIds = [...new Set((recipes || []).flatMap((recipe) =>
    (recipe.mixIngredients || []).map((ingredient) => idOf(ingredient.mixId))
  ))];

  if (!mixIds.length) return new Map();
  if (mixIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
    throw Object.assign(new Error('Resep mengandung referensi bumbu campuran yang tidak valid'), {
      statusCode: 400
    });
  }

  let query = RecipeMix.find({ _id: { $in: mixIds } })
    .populate('ingredients.productId', 'name sku unit recipeUnit recipeConversionFactor')
    .lean();
  if (session) query = query.session(session);

  const mixes = await query;
  return new Map(mixes.map((mix) => [mix._id.toString(), mix]));
}

export function expandRecipeWithMixes(recipe, mixById, defaultOnly = false) {
  const ingredients = (recipe.baseIngredients || [])
    .filter((ingredient) => !defaultOnly || ingredient.isDefault)
    .map((ingredient) => (
      typeof ingredient.toObject === 'function'
        ? ingredient.toObject()
        : { ...ingredient }
    ));

  for (const mixIngredient of recipe.mixIngredients || []) {
    if (defaultOnly && mixIngredient.isDefault === false) continue;

    const mixId = idOf(mixIngredient.mixId);
    const mix = mixById.get(mixId);
    if (!mix || mix.isDraft || !(Number(mix.outputQuantity) > 0) || !mix.outputUnit) {
      throw Object.assign(
        new Error(
          `Bumbu campuran ${mixIngredient.mixName || mixId} belum lengkap atau tidak ditemukan` +
          (mix?.draftErrors?.length ? `: ${mix.draftErrors.join('; ')}` : '')
        ),
        { statusCode: 409 }
      );
    }

    const quantity = Number(mixIngredient.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 ||
        normalizeUnit(mixIngredient.unit) !== normalizeUnit(mix.outputUnit)) {
      throw Object.assign(
        new Error(`Takaran pemakaian bumbu ${mix.name} tidak valid`),
        { statusCode: 400 }
      );
    }

    for (const ingredient of mix.ingredients || []) {
      const ingredientQuantity = Number(ingredient.quantity);
      if (!ingredient.productId || !Number.isFinite(ingredientQuantity) || ingredientQuantity <= 0 ||
          !ingredient.unit) {
        throw Object.assign(new Error(`Bumbu campuran ${mix.name} belum lengkap`), {
          statusCode: 409
        });
      }

      ingredients.push({
        ...ingredient,
        quantity: ingredientQuantity * quantity / Number(mix.outputQuantity),
        isDefault: true,
        sourceMixName: mix.name
      });
    }
  }

  const aggregated = new Map();
  for (const ingredient of ingredients) {
    const productId = idOf(ingredient.productId);
    const quantity = Number(ingredient.quantity);
    if (!productId || !Number.isFinite(quantity) || quantity <= 0) continue;

    const unit = String(ingredient.unit || '');
    const key = `${productId}:${normalizeUnit(unit)}`;
    const existing = aggregated.get(key);
    if (existing) {
      existing.quantity += quantity;
      if (ingredient.sourceMixName && !existing.sourceMixNames.includes(ingredient.sourceMixName)) {
        existing.sourceMixNames.push(ingredient.sourceMixName);
      }
      if (ingredient.productId?._id) existing.productId = ingredient.productId;
    } else {
      aggregated.set(key, {
        ...ingredient,
        quantity,
        unit,
        sourceMixNames: ingredient.sourceMixName ? [ingredient.sourceMixName] : []
      });
    }
  }

  return [...aggregated.values()];
}

export async function expandRecipeIngredients(recipe, { session, defaultOnly = false } = {}) {
  const mixById = await loadRecipeMixes([recipe], session);
  return expandRecipeWithMixes(recipe, mixById, defaultOnly);
}

export async function expandRecipesIngredientMap(recipes, { session, defaultOnly = false } = {}) {
  const mixById = await loadRecipeMixes(recipes, session);
  return new Map((recipes || []).map((recipe) => [
    idOf(recipe.menuItemId),
    expandRecipeWithMixes(recipe, mixById, defaultOnly)
  ]));
}
