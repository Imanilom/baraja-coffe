import {
  createStoreIngredient as createStoreIngredientRecord,
  createStoreRecipeMix as createStoreRecipeMixRecord,
  deleteStoreIngredient as deleteStoreIngredientRecord,
  deleteStoreRecipeMix as deleteStoreRecipeMixRecord,
  getStoreInventory,
  getStoreRecipes,
  saveStoreRecipe,
  saveStoreProductMapping,
  syncStoreProductIngredient,
  updateStoreRecipeMix as updateStoreRecipeMixRecord,
  updateStoreIngredient as updateStoreIngredientRecord
} from '../services/storeInventoryIntegration.service.js';

const respondError = (res, error) => {
  const statusCode = error.statusCode || (
    error.code === 11000 ? 409 :
      ['ValidationError', 'CastError'].includes(error.name) ? 400 : 500
  );
  return res.status(statusCode).json({
    success: false,
    message: error.message || 'Store inventory integration request failed'
  });
};

export async function listStoreInventory(req, res) {
  try {
    return res.json({ success: true, data: await getStoreInventory() });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function createStoreIngredient(req, res) {
  try {
    const data = await createStoreIngredientRecord(req.body || {});
    return res.status(201).json({
      success: true,
      message: 'Bahan baku berhasil dibuat.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function updateStoreIngredient(req, res) {
  try {
    const data = await updateStoreIngredientRecord(req.params.productId, req.body || {});
    return res.json({
      success: true,
      message: 'Bahan baku berhasil diperbarui.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function deleteStoreIngredient(req, res) {
  try {
    const data = await deleteStoreIngredientRecord(req.params.productId);
    return res.json({
      success: true,
      message: 'Bahan baku berhasil dihapus.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function listStoreRecipes(req, res) {
  try {
    return res.json({ success: true, data: await getStoreRecipes() });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function createStoreRecipeMix(req, res) {
  try {
    const data = await createStoreRecipeMixRecord(req.body || {});
    return res.status(201).json({
      success: true,
      message: 'Bumbu campuran berhasil dibuat.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function updateStoreRecipeMix(req, res) {
  try {
    const data = await updateStoreRecipeMixRecord(req.params.mixId, req.body || {});
    return res.json({
      success: true,
      message: 'Bumbu campuran berhasil diperbarui.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function deleteStoreRecipeMix(req, res) {
  try {
    const data = await deleteStoreRecipeMixRecord(req.params.mixId);
    return res.json({
      success: true,
      message: 'Bumbu campuran berhasil dihapus.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function createStoreRecipe(req, res) {
  try {
    const data = await saveStoreRecipe(req.body || {});
    return res.status(201).json({
      success: true,
      message: 'Resep berhasil dibuat dan stok menu dihitung ulang.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function updateStoreRecipe(req, res) {
  try {
    const data = await saveStoreRecipe({
      ...req.body,
      recipeId: req.params.recipeId
    });
    return res.json({
      success: true,
      message: 'Resep berhasil diperbarui dan stok menu dihitung ulang.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function updateStoreProductMapping(req, res) {
  try {
    const data = await saveStoreProductMapping(req.body || {});
    return res.json({
      success: true,
      message: 'Pemetaan produk Store dan bahan Amphitheater berhasil diperbarui.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function syncStoreProductIngredientFromStore(req, res) {
  try {
    const data = await syncStoreProductIngredient(req.body || {});
    return res.status(data.created ? 201 : 200).json({
      success: true,
      message: data.created
        ? 'Bahan Amphitheater baru dibuat dan dipetakan ke produk Store.'
        : 'Produk Store dipetakan ke bahan Amphitheater yang sudah tersedia.',
      data
    });
  } catch (error) {
    return respondError(res, error);
  }
}
