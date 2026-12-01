import mongoose from 'mongoose';
import RecipeMix from '../models/modul_menu/RecipeMix.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import Product from '../models/modul_market/Product.model.js';
import { MenuItem } from '../models/MenuItem.model.js';
import { calculateRecipeCost } from '../utils/recipeCost.js';
import { recalculateMenuItemStocks } from '../utils/stockCalculator.js';

const nameKeyOf = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
const errorWithStatus = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

async function normalizeMixPayload(payload, session) {
  const name = String(payload.name || '').trim();
  if (!name) throw errorWithStatus('Nama bumbu campuran wajib diisi');

  const outputQuantity = payload.outputQuantity === '' || payload.outputQuantity == null
    ? null
    : Number(payload.outputQuantity);
  if (outputQuantity !== null && (!Number.isFinite(outputQuantity) || outputQuantity < 0)) {
    throw errorWithStatus('Hasil batch harus berupa angka nol atau lebih');
  }
  const outputUnit = String(payload.outputUnit || '').trim();
  const draftErrors = [];
  if (!(outputQuantity > 0)) draftErrors.push('Hasil batch belum diisi');
  if (!outputUnit) draftErrors.push('Satuan hasil batch belum diisi');
  const sourceIngredients = Array.isArray(payload.ingredients) ? payload.ingredients : [];
  if (!sourceIngredients.length) draftErrors.push('Tambahkan minimal satu bahan');
  const productIds = [...new Set(sourceIngredients
    .map((ingredient) => String(ingredient.productId || '').trim())
    .filter(Boolean))];
  if (productIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
    throw errorWithStatus('ID bahan baku tidak valid');
  }

  let productQuery = Product.find({ _id: { $in: productIds } })
    .select('name sku unit recipeUnit');
  if (session) productQuery = productQuery.session(session);
  const products = await productQuery;
  const productsById = new Map(products.map((product) => [product._id.toString(), product]));

  const ingredients = sourceIngredients.map((ingredient) => {
    const productId = String(ingredient.productId || '').trim();
    const product = productId ? productsById.get(productId) : null;
    if (productId && !product) throw errorWithStatus('Bahan baku tidak ditemukan');

    const quantity = ingredient.quantity === '' || ingredient.quantity == null
      ? null
      : Number(ingredient.quantity);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) {
      throw errorWithStatus('Takaran bahan harus berupa angka nol atau lebih');
    }

    const unit = String(ingredient.unit || product?.recipeUnit || product?.unit || '').trim();
    const supportedUnits = [product?.recipeUnit, product?.unit]
      .filter(Boolean)
      .map((supportedUnit) => supportedUnit.trim().toLowerCase());
    if (!product) draftErrors.push(`Pilih bahan baku untuk ${ingredient.productName || 'baris bahan'}`);
    if (!(quantity > 0)) draftErrors.push(`Takaran ${product?.name || ingredient.productName || 'bahan'} belum diisi`);
    if (!unit) draftErrors.push(`Satuan ${product?.name || ingredient.productName || 'bahan'} belum diisi`);
    if (product && unit && !supportedUnits.includes(unit.toLowerCase())) {
      draftErrors.push(
        `Satuan ${unit} untuk ${product.name} belum dikonversi. Atur satuan resep bahan terlebih dahulu.`
      );
    }

    return {
      productId: product?._id || null,
      productName: product?.name || String(ingredient.productName || '').trim(),
      productSku: product?.sku || String(ingredient.productSku || '').trim(),
      quantity,
      unit
    };
  });

  const isDraft = draftErrors.length > 0;

  return {
    name,
    nameKey: nameKeyOf(name),
    outputQuantity,
    outputUnit,
    ingredients,
    draftErrors: [...new Set(draftErrors)],
    isDraft
  };
}

async function updateLinkedMenuItems(mix, session) {
  const recipes = await Recipe.find({ 'mixIngredients.mixId': mix._id }).session(session);
  if (mix.isDraft && recipes.length) {
    throw errorWithStatus('Bumbu yang dipakai menu tidak dapat dijadikan draft', 409);
  }

  for (const recipe of recipes) {
    const costPrice = await calculateRecipeCost(recipe, session);
    await MenuItem.updateOne(
      { _id: recipe.menuItemId },
      { $set: { costPrice } },
      { session }
    );
  }
  return [...new Set(recipes.map((recipe) => recipe.menuItemId.toString()))];
}

export async function getRecipeMixes(req, res) {
  try {
    const mixes = await RecipeMix.find()
      .sort({ name: 1 })
      .populate('ingredients.productId', 'name sku unit recipeUnit')
      .lean();
    return res.json({ success: true, data: mixes });
  } catch (error) {
    console.error('Error fetching recipe mixes:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat bumbu campuran' });
  }
}

export async function createRecipeMix(req, res) {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const mixData = await normalizeMixPayload(req.body, session);
    if (await RecipeMix.findOne({ nameKey: mixData.nameKey }).session(session)) {
      throw errorWithStatus('Nama bumbu campuran sudah digunakan', 409);
    }

    const [mix] = await RecipeMix.create([mixData], { session });
    await session.commitTransaction();
    return res.status(201).json({ success: true, data: mix });
  } catch (error) {
    await session.abortTransaction();
    console.error('Error creating recipe mix:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Gagal membuat bumbu campuran'
    });
  } finally {
    await session.endSession();
  }
}

export async function updateRecipeMix(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'ID bumbu campuran tidak valid' });
  }

  const session = await mongoose.startSession();
  session.startTransaction();
  let linkedMenuItemIds = [];
  try {
    const mix = await RecipeMix.findById(req.params.id).session(session);
    if (!mix) {
      await session.abortTransaction();
      return res.status(404).json({ success: false, message: 'Bumbu campuran tidak ditemukan' });
    }

    const mixData = await normalizeMixPayload(req.body, session);
    const duplicate = await RecipeMix.findOne({
      nameKey: mixData.nameKey,
      _id: { $ne: mix._id }
    }).session(session);
    if (duplicate) throw errorWithStatus('Nama bumbu campuran sudah digunakan', 409);

    Object.assign(mix, mixData);
    await mix.save({ session });
    linkedMenuItemIds = await updateLinkedMenuItems(mix, session);
    await session.commitTransaction();

    for (const menuItemId of linkedMenuItemIds) {
      await recalculateMenuItemStocks(menuItemId);
    }
    return res.json({ success: true, data: mix });
  } catch (error) {
    await session.abortTransaction();
    console.error('Error updating recipe mix:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Gagal memperbarui bumbu campuran'
    });
  } finally {
    await session.endSession();
  }
}

export async function deleteRecipeMix(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'ID bumbu campuran tidak valid' });
  }

  try {
    const mix = await RecipeMix.findById(req.params.id);
    if (!mix) return res.status(404).json({ success: false, message: 'Bumbu campuran tidak ditemukan' });
    if (await Recipe.exists({ 'mixIngredients.mixId': mix._id })) {
      return res.status(409).json({
        success: false,
        message: 'Bumbu campuran masih dipakai resep menu dan tidak dapat dihapus'
      });
    }

    await mix.deleteOne();
    return res.json({ success: true, message: 'Bumbu campuran berhasil dihapus' });
  } catch (error) {
    console.error('Error deleting recipe mix:', error);
    return res.status(500).json({ success: false, message: 'Gagal menghapus bumbu campuran' });
  }
}
