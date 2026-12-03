import { createHash, createHmac, timingSafeEqual } from 'crypto';
import mongoose from 'mongoose';
import { Order } from '../models/order.model.js';
import { Outlet } from '../models/Outlet.model.js';
import Product from '../models/modul_market/Product.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import PrepAuditEvent from '../models/modul_inventory/PrepAuditEvent.model.js';
import PrepBatch from '../models/modul_inventory/PrepBatch.model.js';
import PrepDefinition from '../models/modul_inventory/PrepDefinition.model.js';
import PrepScanAttempt from '../models/modul_inventory/PrepScanAttempt.model.js';
import PrepUnit from '../models/modul_inventory/PrepUnit.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';
import { getRequiredPrepUnitCount } from '../utils/prepUnitRequirements.js';

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const idString = (value) => value?._id?.toString?.() || value?.toString?.() || '';
const isObjectId = (value) => mongoose.Types.ObjectId.isValid(value);
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
const normalizeText = (value) => String(value || '').trim().toLowerCase();

function getQrSecret() {
  const secret = process.env.PREP_QR_SECRET;
  if (!secret || secret.length < 32) {
    throw httpError(503, 'Prep QR belum dikonfigurasi. PREP_QR_SECRET minimal 32 karakter.');
  }
  return secret;
}

export function createPrepQrToken(unitId, labelVersion = 1) {
  const data = `v1:${unitId}:${labelVersion}`;
  const signature = createHmac('sha256', getQrSecret()).update(data).digest('base64url');
  return `prep:${data}:${signature}`;
}

function verifyPrepQrToken(token) {
  const match = /^prep:v1:([a-f\d]{24}):(\d+):([A-Za-z\d_-]+)$/.exec(String(token || ''));
  if (!match) throw httpError(422, 'QR prep tidak valid.');
  const [, unitId, versionText, signature] = match;
  const data = `v1:${unitId}:${versionText}`;
  const expected = createHmac('sha256', getQrSecret()).update(data).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    throw httpError(422, 'QR prep tidak valid.');
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw httpError(422, 'QR prep tidak valid.');
  }
  return { unitId, labelVersion: Number(versionText) };
}

function assertOutletAccess(user, outletId) {
  if (['admin', 'superadmin'].includes(user.role?.name)) return;
  const allowedOutlets = (user.outlet || []).map((entry) => idString(entry.outletId));
  if (!allowedOutlets.includes(idString(outletId))) {
    throw httpError(403, 'Anda tidak memiliki akses ke outlet ini.');
  }
}

async function assertPrepEnabled(outletId) {
  const outlet = await Outlet.findById(outletId).select('prepTracking.enabled').lean();
  if (!outlet) throw httpError(404, 'Outlet tidak ditemukan.');
  if (!outlet.prepTracking?.enabled) {
    throw httpError(409, 'Prep tracking belum diaktifkan untuk outlet ini.');
  }
}

function validateId(value, label) {
  if (!isObjectId(value)) throw httpError(400, `${label} tidak valid.`);
}

export async function listPrepDefinitions({ outletId, user }) {
  validateId(outletId, 'Outlet');
  assertOutletAccess(user, outletId);
  await assertPrepEnabled(outletId);
  return PrepDefinition.find({ outletId }).sort({ name: 1 }).lean();
}

export async function createPrepDefinition({ outletId, user, body }) {
  validateId(outletId, 'Outlet');
  assertOutletAccess(user, outletId);
  await assertPrepEnabled(outletId);
  const outputProduct = await Product.findById(body.outputProductId).select('trackingMode unit').lean();
  if (!outputProduct) throw httpError(404, 'Produk hasil prep tidak ditemukan.');
  if (outputProduct.trackingMode !== 'UNIT') {
    throw httpError(422, 'Produk hasil prep harus menggunakan trackingMode UNIT.');
  }
  if (outputProduct.unit.trim().toLowerCase() !== String(body.outputUnit || '').trim().toLowerCase()) {
    throw httpError(422, 'Satuan output harus sama dengan satuan produk hasil prep.');
  }
  if (outputProduct.unit.trim().toLowerCase() !== String(body.portionUnit || '').trim().toLowerCase()) {
    throw httpError(422, 'Satuan porsi harus sama dengan satuan stok produk hasil prep.');
  }
  const standardOutputQuantity = Number(body.standardOutputQuantity);
  const portionQuantity = Number(body.portionQuantity);
  const expectedUnits = standardOutputQuantity / portionQuantity;
  if (!Number.isFinite(expectedUnits) || expectedUnits < 1 ||
      Math.abs(expectedUnits - Math.round(expectedUnits)) > Math.max(1, expectedUnits) * 1e-8) {
    throw httpError(422, 'Hasil standar harus dapat dibagi menjadi jumlah unit prep bulat.');
  }
  if (!Array.isArray(body.inputIngredients) || body.inputIngredients.length === 0) {
    throw httpError(422, 'Definisi prep harus memiliki bahan input.');
  }
  const inputIds = body.inputIngredients.map((item) => item.productId);
  if (inputIds.some((id) => !isObjectId(id))) throw httpError(400, 'Produk bahan input tidak valid.');
  if (new Set(inputIds.map(idString)).size !== inputIds.length) {
    throw httpError(422, 'Produk bahan input tidak boleh duplikat.');
  }
  const inputProducts = await Product.find({ _id: { $in: inputIds } }).select('_id unit').lean();
  const inputProductMap = new Map(inputProducts.map((product) => [idString(product._id), product]));
  for (const input of body.inputIngredients) {
    const product = inputProductMap.get(idString(input.productId));
    if (!product) throw httpError(404, `Produk bahan ${input.productId} tidak ditemukan.`);
    if (product.unit.trim().toLowerCase() !== String(input.unit || '').trim().toLowerCase()) {
      throw httpError(422, `Satuan input tidak sesuai dengan satuan produk ${input.productId}.`);
    }
  }
  const definition = new PrepDefinition({
    ...body,
    outletId,
    createdBy: user._id,
    updatedBy: user._id
  });
  await definition.save();
  return definition.toObject();
}

export async function listPrepBatches({ outletId, status, user }) {
  validateId(outletId, 'Outlet');
  assertOutletAccess(user, outletId);
  await assertPrepEnabled(outletId);
  const filter = { outletId };
  if (status) filter.status = status;
  return PrepBatch.find(filter)
    .sort({ preparedAt: -1 })
    .populate('prepDefinitionId', 'code name outputProductId portionQuantity portionUnit')
    .populate('preparedBy', 'username')
    .lean();
}

function getOrderItemIngredients(recipe, orderItem) {
  if (!recipe) return [];
  const ingredients = [...(recipe.baseIngredients || [])];
  for (const topping of orderItem.toppings || []) {
    const option = (recipe.toppingOptions || []).find(
      (entry) => normalizeText(entry.toppingName) === normalizeText(topping.name)
    );
    if (option) ingredients.push(...(option.ingredients || []));
  }
  for (const addon of orderItem.addons || []) {
    for (const selectedOption of addon.options || []) {
      const option = (recipe.addonOptions || []).find(
        (entry) =>
          normalizeText(entry.addonName) === normalizeText(addon.name) &&
          normalizeText(entry.optionLabel) === normalizeText(selectedOption.label)
      );
      if (option) ingredients.push(...(option.ingredients || []));
    }
  }
  return ingredients;
}

export async function listOrdersForPrepScan({ outletId, user }) {
  validateId(outletId, 'Outlet');
  assertOutletAccess(user, outletId);
  await assertPrepEnabled(outletId);
  const orders = await Order.find({
    status: { $in: ['Pending', 'Waiting', 'OnProcess'] },
    'items.outletId': outletId
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .select('order_id status items')
    .lean();
  const menuItemIds = [...new Set(orders.flatMap((order) =>
    order.items.filter((item) => item.outletId?.toString() === outletId)
      .map((item) => item.menuItem?.toString())
      .filter(Boolean)
  ))];
  const recipes = await Recipe.find({ menuItemId: { $in: menuItemIds } })
    .select('menuItemId baseIngredients.productId toppingOptions.ingredients.productId addonOptions.ingredients.productId')
    .lean();
  const productIds = [...new Set(recipes.flatMap((recipe) =>
    getOrderItemIngredients(recipe, {}).map((ingredient) => idString(ingredient.productId))
  ))];
  const unitProducts = new Set((await Product.find({
    _id: { $in: productIds },
    trackingMode: 'UNIT'
  }).select('_id').lean()).map((product) => idString(product._id)));
  const recipesByMenuId = new Map(recipes.map((recipe) => [idString(recipe.menuItemId), recipe]));
  return orders.map((order) => ({
    _id: order._id,
    order_id: order.order_id,
    status: order.status,
    items: order.items
      .filter((item) => !item.isCancelled &&
        item.outletId?.toString() === outletId &&
        getOrderItemIngredients(recipesByMenuId.get(item.menuItem?.toString()), item)
          .some((ingredient) => unitProducts.has(idString(ingredient.productId))))
      .map((item) => ({
        _id: item._id,
        menuItemId: item.menuItem,
        name: item.menuItemData?.name || 'Menu',
        quantity: item.quantity,
        outletId: item.outletId
      }))
  })).filter((order) => order.items.length > 0);
}

export async function createPrepBatch({ outletId, user, body }) {
  validateId(outletId, 'Outlet');
  validateId(body.prepDefinitionId, 'Prep definition');
  validateId(body.warehouseId, 'Warehouse');
  assertOutletAccess(user, outletId);
  await assertPrepEnabled(outletId);
  const [definition, warehouse] = await Promise.all([
    PrepDefinition.findOne({ _id: body.prepDefinitionId, outletId, isActive: true }),
    Warehouse.findOne({ _id: body.warehouseId, isActive: true })
  ]);
  if (!definition) throw httpError(404, 'Definisi prep aktif tidak ditemukan.');
  if (!warehouse) throw httpError(404, 'Gudang aktif tidak ditemukan.');
  const inputs = body.inputs || definition.inputIngredients;
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw httpError(422, 'Batch harus memiliki bahan input.');
  }
  const outputScale = body.outputScale === undefined ? 1 : Number(body.outputScale);
  if (!Number.isFinite(outputScale) || outputScale <= 0) {
    throw httpError(422, 'Skala output batch harus lebih besar dari nol.');
  }
  if (body.outputScale !== undefined) {
    if (inputs.length !== definition.inputIngredients.length) {
      throw httpError(422, 'Semua bahan definisi prep wajib disertakan saat skala batch diatur.');
    }
    for (const expected of definition.inputIngredients) {
      const input = inputs.find((item) => idString(item.productId) === idString(expected.productId));
      const scaledQuantity = Number(expected.quantity) * outputScale;
      const tolerance = Math.max(1, scaledQuantity) * 1e-8;
      if (!input || input.unit !== expected.unit ||
          Math.abs(Number(input.quantity) - scaledQuantity) > tolerance) {
        throw httpError(422, 'Kuantitas bahan batch harus mengikuti skala resep prep.');
      }
    }
  }
  const expectedInputs = new Map(
    definition.inputIngredients.map((item) => [idString(item.productId), item])
  );
  for (const input of inputs) {
    const expected = expectedInputs.get(idString(input.productId));
    if (!expected || input.unit !== expected.unit ||
        !Number.isFinite(Number(input.quantity)) || Number(input.quantity) <= 0) {
      throw httpError(422, 'Bahan batch harus sesuai definisi prep dan memiliki kuantitas positif.');
    }
  }
  const batchNumber = String(body.batchNumber || '').trim();
  if (!batchNumber) throw httpError(422, 'Nomor batch wajib diisi.');
  const batch = new PrepBatch({
    batchNumber,
    prepDefinitionId: definition._id,
    outletId,
    warehouseId: warehouse._id,
    inputs,
    standardOutputQuantity: definition.standardOutputQuantity * outputScale,
    outputUnit: definition.outputUnit,
    preparedBy: user._id,
    notes: body.notes || ''
  });
  await batch.save();
  await PrepAuditEvent.create({
    eventType: 'BATCH_CREATED',
    outletId,
    actorId: user._id,
    prepBatchId: batch._id,
    metadata: { batchNumber }
  });
  return batch.toObject();
}

export async function submitPrepBatch({ batchId, user, body }) {
  validateId(batchId, 'Batch');
  const batch = await PrepBatch.findById(batchId);
  if (!batch) throw httpError(404, 'Batch prep tidak ditemukan.');
  assertOutletAccess(user, batch.outletId);
  await assertPrepEnabled(batch.outletId);
  if (batch.status !== 'DRAFT') throw httpError(409, 'Hanya batch DRAFT yang dapat diajukan.');

  const actualOutputQuantity = Number(body.actualOutputQuantity);
  if (!Number.isFinite(actualOutputQuantity) || actualOutputQuantity <= 0) {
    throw httpError(422, 'Hasil aktual harus lebih besar dari nol.');
  }
  const definition = await PrepDefinition.findById(batch.prepDefinitionId).lean();
  const actualUnitCount = Math.round(actualOutputQuantity / definition.portionQuantity);
  const tolerance = Math.max(1, actualUnitCount) * 1e-8;
  if (actualUnitCount < 1 ||
      Math.abs(actualUnitCount * definition.portionQuantity - actualOutputQuantity) > tolerance) {
    throw httpError(422, 'Hasil aktual harus sesuai jumlah porsi unit prep.');
  }
  const expectedUnitCount = Math.round(batch.standardOutputQuantity / definition.portionQuantity);
  batch.actualOutputQuantity = actualOutputQuantity;
  batch.actualUnitCount = actualUnitCount;
  batch.expectedUnitCount = expectedUnitCount;
  batch.yieldVariancePercent = ((actualOutputQuantity - batch.standardOutputQuantity) /
    batch.standardOutputQuantity) * 100;
  batch.expiryAt = body.expiryAt ? new Date(body.expiryAt) :
    new Date(batch.preparedAt.getTime() + definition.shelfLifeHours * 60 * 60 * 1000);
  if (Number.isNaN(batch.expiryAt.getTime()) || batch.expiryAt <= new Date()) {
    throw httpError(422, 'Waktu kedaluwarsa harus berada di masa depan.');
  }
  const tolerancePercent = Number(definition.yieldTolerancePercent || 0);
  if (Math.abs(batch.yieldVariancePercent) > tolerancePercent) {
    throw httpError(422, `Varians hasil melebihi toleransi ${tolerancePercent}%.`);
  }
  batch.status = 'PENDING_APPROVAL';
  await batch.save();
  return batch.toObject();
}

export async function approvePrepBatch({ batchId, user, decision, reason }) {
  validateId(batchId, 'Batch');
  const batch = await PrepBatch.findById(batchId);
  if (!batch) throw httpError(404, 'Batch prep tidak ditemukan.');
  assertOutletAccess(user, batch.outletId);
  await assertPrepEnabled(batch.outletId);
  if (batch.status !== 'PENDING_APPROVAL') {
    throw httpError(409, 'Hanya batch PENDING_APPROVAL yang dapat diproses.');
  }
  if (decision === 'reject') {
    const rejectionReason = String(reason || '').trim();
    if (!rejectionReason) throw httpError(422, 'Alasan penolakan wajib diisi.');
    batch.status = 'REJECTED';
    batch.rejectionReason = rejectionReason;
    batch.approvedBy = user._id;
    batch.approvedAt = new Date();
    await batch.save();
    await PrepAuditEvent.create({
      eventType: 'BATCH_REJECTED',
      outletId: batch.outletId,
      actorId: user._id,
      prepBatchId: batch._id,
      reason: rejectionReason
    });
    return { batch: batch.toObject() };
  }

  batch.status = 'APPROVED';
  batch.approvedBy = user._id;
  batch.approvedAt = new Date();
  await batch.save();
  await PrepAuditEvent.create({
    eventType: 'BATCH_APPROVED',
    outletId: batch.outletId,
    actorId: user._id,
    prepBatchId: batch._id
  });
  return { batch: batch.toObject() };
}

export async function enqueuePrepBatchPosting({ batchId, user, queue }) {
  validateId(batchId, 'Batch');
  const batch = await PrepBatch.findById(batchId).select('status outletId');
  if (!batch) throw httpError(404, 'Batch prep tidak ditemukan.');
  assertOutletAccess(user, batch.outletId);
  await assertPrepEnabled(batch.outletId);
  if (!['APPROVED', 'POSTED'].includes(batch.status)) {
    throw httpError(409, 'Batch harus disetujui sebelum diposting.');
  }
  if (batch.status === 'POSTED') return { batchId, status: 'POSTED' };
  const jobId = `prep-batch-post-${batchId}`;
  const existingJob = await queue.getJob(jobId);
  if (existingJob) {
    const state = await existingJob.getState();
    if (['waiting', 'active', 'delayed', 'paused', 'waiting-children'].includes(state)) {
      return { batchId, status: 'APPROVED', jobId: existingJob.id };
    }
    if (state === 'completed') await existingJob.remove();
    if (state === 'failed') await existingJob.remove();
  }
  const job = await queue.add(
    'post_prep_batch',
    { type: 'prep_inventory', payload: { action: 'post_batch', batchId } },
    {
      jobId,
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: false
    }
  );
  return { batchId, status: 'APPROVED', jobId: job.id };
}

export async function getPrepBatchUnits({ batchId, user }) {
  validateId(batchId, 'Batch');
  const batch = await PrepBatch.findById(batchId).select('outletId status');
  if (!batch) throw httpError(404, 'Batch prep tidak ditemukan.');
  assertOutletAccess(user, batch.outletId);
  if (batch.status !== 'POSTED') throw httpError(409, 'Label hanya tersedia untuk batch yang sudah diposting.');
  const units = await PrepUnit.find({ prepBatchId: batchId })
    .sort({ createdAt: 1 })
    .lean();
  return units.map((unit) => ({
    ...unit,
    qrToken: createPrepQrToken(unit._id.toString(), unit.labelVersion)
  }));
}

export async function createPrepScanAttempt({ user, body, queue }) {
  const { token, orderId, orderItemId, outletId, deviceId, idempotencyKey, scannedAt } = body;
  validateId(orderId, 'Order');
  validateId(orderItemId, 'Order item');
  validateId(outletId, 'Outlet');
  if (!orderId || !String(orderId).trim()) throw httpError(400, 'Order wajib diisi.');
  if (!String(deviceId || '').trim()) throw httpError(400, 'Device ID wajib diisi.');
  if (!String(idempotencyKey || '').trim()) throw httpError(400, 'Idempotency key wajib diisi.');
  assertOutletAccess(user, outletId);
  await assertPrepEnabled(outletId);
  const decoded = verifyPrepQrToken(token);
  let attempt;
  try {
    attempt = await PrepScanAttempt.findOneAndUpdate(
      { idempotencyKey },
      {
        $setOnInsert: {
          idempotencyKey,
          qrTokenHash: tokenHash(token),
          prepUnitId: decoded.unitId,
          labelVersion: decoded.labelVersion,
          orderId,
          orderItemId,
          outletId,
          deviceId: String(deviceId).trim(),
          actorId: user._id,
          scannedAt: scannedAt ? new Date(scannedAt) : new Date(),
          status: 'PENDING_SYNC'
        }
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    attempt = await PrepScanAttempt.findOne({ idempotencyKey });
    if (!attempt) throw error;
  }
  if (attempt.qrTokenHash !== tokenHash(token) ||
      idString(attempt.orderItemId) !== idString(orderItemId) ||
      idString(attempt.orderId) !== idString(orderId) ||
      idString(attempt.outletId) !== idString(outletId) ||
      attempt.deviceId !== String(deviceId).trim()) {
    throw httpError(409, 'Idempotency key sudah digunakan untuk scan yang berbeda.');
  }
  if (attempt.status === 'PENDING_SYNC') {
    const jobId = `prep-scan-${attempt._id}`;
    const existingJob = await queue.getJob(jobId);
    if (existingJob) {
      const state = await existingJob.getState();
      if (['waiting', 'active', 'delayed', 'paused', 'waiting-children'].includes(state)) {
        return { attempt: attempt.toObject(), jobId: existingJob.id, duplicate: true };
      }
      if (state === 'completed' || state === 'failed') await existingJob.remove();
    }
    const job = await queue.add(
      'process_prep_scan',
      {
        type: 'prep_inventory',
        payload: { action: 'process_scan', scanAttemptId: attempt._id.toString() }
      },
      {
        jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1500 },
        removeOnComplete: true,
        removeOnFail: false
      }
    );
    return { attempt: attempt.toObject(), jobId: job.id, duplicate: false };
  }
  return { attempt: attempt.toObject(), duplicate: true };
}

export async function getPrepScanAttempt({ attemptId, user }) {
  validateId(attemptId, 'Scan attempt');
  const attempt = await PrepScanAttempt.findById(attemptId).lean();
  if (!attempt) throw httpError(404, 'Percobaan scan tidak ditemukan.');
  assertOutletAccess(user, attempt.outletId);
  return attempt;
}

async function postPrepBatch(batchId) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const batch = await PrepBatch.findOne({ _id: batchId, status: 'APPROVED' }).session(session);
      if (!batch) {
        const existing = await PrepBatch.findById(batchId).session(session);
        if (existing?.status === 'POSTED') {
          result = { batchId, status: 'POSTED', movementIds: existing.movementIds };
          return;
        }
        throw httpError(409, 'Batch tidak lagi berstatus APPROVED.');
      }
      const definition = await PrepDefinition.findById(batch.prepDefinitionId).session(session);
      const outputProduct = await Product.findById(definition.outputProductId).session(session);
      if (!outputProduct || outputProduct.trackingMode !== 'UNIT') {
        throw httpError(422, 'Produk output tidak lagi dikonfigurasi sebagai tracking UNIT.');
      }

      const movementIds = [];
      for (const input of batch.inputs) {
        const quantity = Number(input.quantity);
        const stock = await ProductStock.findOne({
          productId: input.productId,
          warehouse: batch.warehouseId,
          currentStock: { $gte: quantity }
        }).session(session);
        if (!stock) {
          throw httpError(409, `Stok bahan ${input.productId} tidak mencukupi di gudang.`);
        }
        const balanceBefore = stock.currentStock;
        stock.currentStock -= quantity;
        stock.movements.push({
          quantity,
          type: 'out',
          referenceId: batch._id,
          referenceType: 'PrepBatch',
          movementType: 'PRODUCTION_OUT',
          prepBatchId: batch._id,
          reason: 'Prep batch production input',
          handledBy: idString(batch.preparedBy),
          date: new Date()
        });
        await stock.save({ session });
        const movement = await StockMovement.create([{
          productId: input.productId,
          productStockId: stock._id,
          warehouseId: batch.warehouseId,
          quantity,
          type: 'out',
          referenceId: batch._id,
          referenceType: 'PrepBatch',
          movementType: 'PRODUCTION_OUT',
          direction: 'OUT',
          unit: input.unit,
          reference: { prepBatchId: batch._id },
          idempotencyKey: `prep-batch-${batch._id}-input-${idString(input.productId)}`,
          balanceBefore,
          balanceAfter: stock.currentStock,
          reason: 'Prep batch production input',
          createdBy: idString(batch.preparedBy)
        }], { session });
        movementIds.push(movement[0]._id);
      }

      const outputQuantity = Number(batch.actualOutputQuantity);
      let outputStock = await ProductStock.findOne({
        productId: outputProduct._id,
        warehouse: batch.warehouseId
      }).session(session);
      if (!outputStock) {
        outputStock = new ProductStock({
          productId: outputProduct._id,
          category: outputProduct.category,
          warehouse: batch.warehouseId,
          currentStock: 0,
          minStock: 0
        });
      }
      const balanceBefore = outputStock.currentStock;
      outputStock.currentStock += outputQuantity;
      outputStock.movements.push({
        quantity: outputQuantity,
        type: 'in',
        referenceId: batch._id,
        referenceType: 'PrepBatch',
        movementType: 'PRODUCTION_IN',
        prepBatchId: batch._id,
        reason: 'Prep batch output',
        handledBy: idString(batch.preparedBy),
        date: new Date()
      });
      await outputStock.save({ session });
      const outputMovement = await StockMovement.create([{
        productId: outputProduct._id,
        productStockId: outputStock._id,
        warehouseId: batch.warehouseId,
        quantity: outputQuantity,
        type: 'in',
        referenceId: batch._id,
        referenceType: 'PrepBatch',
        movementType: 'PRODUCTION_IN',
        direction: 'IN',
        unit: batch.outputUnit,
        reference: { prepBatchId: batch._id },
        idempotencyKey: `prep-batch-${batch._id}-output`,
        balanceBefore,
        balanceAfter: outputStock.currentStock,
        reason: 'Prep batch output',
        createdBy: idString(batch.preparedBy)
      }], { session });
      movementIds.push(outputMovement[0]._id);

      const unitDocuments = Array.from({ length: batch.actualUnitCount }, () => ({
        prepBatchId: batch._id,
        prepDefinitionId: definition._id,
        productId: outputProduct._id,
        outletId: batch.outletId,
        warehouseId: batch.warehouseId,
        portionQuantity: definition.portionQuantity,
        portionUnit: definition.portionUnit,
        expiryAt: batch.expiryAt,
        status: 'IN_STOCK'
      }));
      const units = await PrepUnit.insertMany(unitDocuments, { session });
      batch.movementIds = movementIds;
      batch.postedAt = new Date();
      batch.postedBy = batch.approvedBy;
      batch.status = 'POSTED';
      await batch.save({ session });
      await PrepAuditEvent.create([{
        eventType: 'BATCH_POSTED',
        outletId: batch.outletId,
        actorId: batch.approvedBy,
        prepBatchId: batch._id,
        metadata: { movementIds, unitCount: units.length }
      }], { session });
      result = { batchId, status: 'POSTED', movementIds, unitCount: units.length };
    });
  } finally {
    await session.endSession();
  }
  return result;
}

async function consumePrepUnit(scanAttemptId) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const attempt = await PrepScanAttempt.findById(scanAttemptId).session(session);
      if (!attempt) throw httpError(404, 'Percobaan scan tidak ditemukan.');
      if (attempt.status === 'SYNCED' || attempt.status === 'REJECTED') {
        result = attempt.toObject();
        return;
      }
      attempt.status = 'PROCESSING';
      await attempt.save({ session });
      const unit = await PrepUnit.findById(attempt.prepUnitId).session(session);
      if (!unit || unit.labelVersion < 1) throw httpError(404, 'Unit prep tidak ditemukan.');
      const decoded = verifyPrepQrTokenForAttempt(attempt);
      if (unit.labelVersion !== decoded.labelVersion) throw httpError(409, 'Label QR sudah tidak berlaku.');
      if (unit.status !== 'IN_STOCK') throw httpError(409, `Unit prep tidak tersedia (${unit.status}).`);
      if (unit.expiryAt <= new Date()) throw httpError(409, 'Unit prep sudah kedaluwarsa.');
      if (idString(unit.outletId) !== idString(attempt.outletId)) {
        throw httpError(403, 'Unit prep berasal dari outlet lain.');
      }
      const order = await Order.findById(attempt.orderId).session(session);
      if (!order || order.status === 'Canceled') throw httpError(404, 'Order aktif tidak ditemukan.');
      const orderItem = order.items.id(attempt.orderItemId);
      if (!orderItem || orderItem.isCancelled || !orderItem.menuItem) {
        throw httpError(404, 'Item order aktif tidak ditemukan.');
      }
      if (idString(orderItem.outletId || order.outletId) !== idString(attempt.outletId)) {
        throw httpError(403, 'Order berasal dari outlet lain.');
      }
      const recipe = await Recipe.findOne({ menuItemId: orderItem.menuItem }).session(session);
      const matchingIngredients = getOrderItemIngredients(recipe, orderItem)
        .filter((entry) => idString(entry.productId) === idString(unit.productId));
      if (matchingIngredients.length === 0) {
        throw httpError(422, 'Produk prep tidak digunakan oleh resep item order ini.');
      }
      const product = await Product.findById(unit.productId).session(session);
      const definition = await PrepDefinition.findById(unit.prepDefinitionId).session(session);
      const requiredUnits = matchingIngredients.reduce((total, ingredient) =>
        total + getRequiredPrepUnitCount({
          recipeQuantity: ingredient.quantity,
          recipeUnit: ingredient.unit,
          product,
          portionQuantity: definition.portionQuantity,
          menuQuantity: Number(orderItem.quantity || 1)
        }), 0);
      const alreadyConsumed = await PrepUnit.countDocuments({
        productId: unit.productId,
        orderId: order._id,
        orderItemId: orderItem._id,
        status: 'CONSUMED'
      }).session(session);
      if (alreadyConsumed >= requiredUnits) {
        throw httpError(409, 'Jumlah unit prep untuk item order ini sudah terpenuhi.');
      }

      const stock = await ProductStock.findOne({
        productId: unit.productId,
        warehouse: unit.warehouseId,
        currentStock: { $gte: unit.portionQuantity }
      }).session(session);
      if (!stock) throw httpError(409, 'Stok unit prep tidak mencukupi.');
      const balanceBefore = stock.currentStock;
      stock.currentStock -= unit.portionQuantity;
      stock.movements.push({
        quantity: unit.portionQuantity,
        type: 'out',
        referenceId: order._id,
        referenceType: 'Order',
        movementType: 'SALE_PREP_CONSUMPTION',
        prepUnitId: unit._id,
        prepBatchId: unit.prepBatchId,
        orderItemId: orderItem._id,
        idempotencyKey: `prep-scan-${attempt._id}`,
        reason: 'Prep unit scanned for order',
        handledBy: idString(attempt.actorId),
        date: new Date()
      });
      await stock.save({ session });
      const movement = await StockMovement.create([{
        productId: unit.productId,
        productStockId: stock._id,
        warehouseId: unit.warehouseId,
        quantity: unit.portionQuantity,
        type: 'out',
        referenceId: order._id,
        referenceType: 'Order',
        movementType: 'SALE_PREP_CONSUMPTION',
        direction: 'OUT',
        unit: unit.portionUnit,
        reference: {
          prepBatchId: unit.prepBatchId,
          prepUnitId: unit._id,
          orderId: order._id,
          orderItemId: orderItem._id
        },
        idempotencyKey: `prep-scan-${attempt._id}`,
        deviceId: attempt.deviceId,
        balanceBefore,
        balanceAfter: stock.currentStock,
        reason: 'Prep unit scanned for order',
        createdBy: idString(attempt.actorId)
      }], { session });
      unit.status = 'CONSUMED';
      unit.consumedAt = new Date();
      unit.consumedBy = attempt.actorId;
      unit.orderId = order._id;
      unit.orderItemId = orderItem._id;
      unit.stockMovementId = movement[0]._id;
      await unit.save({ session });
      attempt.status = 'SYNCED';
      attempt.resultCode = 'SCAN_ACCEPTED';
      attempt.resultMessage = 'Unit prep berhasil dikonsumsi.';
      attempt.processedAt = new Date();
      await attempt.save({ session });
      await PrepAuditEvent.create([{
        eventType: 'SCAN_ACCEPTED',
        outletId: attempt.outletId,
        actorId: attempt.actorId,
        deviceId: attempt.deviceId,
        prepBatchId: unit.prepBatchId,
        prepUnitId: unit._id,
        orderId: order._id,
        orderItemId: orderItem._id,
        metadata: { scanAttemptId: attempt._id, movementId: movement[0]._id }
      }], { session });
      result = attempt.toObject();
    });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) {
      const attempt = await PrepScanAttempt.findById(scanAttemptId);
      if (attempt && !['SYNCED', 'REJECTED'].includes(attempt.status)) {
        attempt.status = 'REJECTED';
        attempt.resultCode = 'SCAN_REJECTED';
        attempt.resultMessage = error.message;
        attempt.processedAt = new Date();
        await attempt.save();
        await PrepAuditEvent.create({
          eventType: 'SCAN_REJECTED',
          outletId: attempt.outletId,
          actorId: attempt.actorId,
          deviceId: attempt.deviceId,
          prepUnitId: attempt.prepUnitId,
          orderItemId: attempt.orderItemId,
          reason: error.message,
          metadata: { scanAttemptId: attempt._id }
        });
        return attempt.toObject();
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return result;
}

function verifyPrepQrTokenForAttempt(attempt) {
  if (!attempt.qrTokenHash || !attempt.labelVersion) {
    throw httpError(422, 'Token scan tidak tersedia.');
  }
  return { labelVersion: attempt.labelVersion };
}

export async function processPrepInventoryJob(payload) {
  if (payload.action === 'post_batch') return postPrepBatch(payload.batchId);
  if (payload.action === 'process_scan') return consumePrepUnit(payload.scanAttemptId);
  throw new Error(`Unknown prep inventory action: ${payload.action}`);
}
