import { createHash, randomUUID } from 'crypto';
import mongoose from 'mongoose';
import GoodsReceipt from '../models/modul_inventory/GoodsReceipt.model.js';
import GoodsReceiptItem from '../models/modul_inventory/GoodsReceiptItem.model.js';
import IntegrationEvent from '../models/modul_inventory/IntegrationEvent.model.js';
import IntegrationMapping from '../models/modul_inventory/IntegrationMapping.model.js';
import IntegrationOutboxEvent from '../models/modul_inventory/IntegrationOutboxEvent.model.js';
import StoreWasteIntegration from '../models/modul_inventory/StoreWasteIntegration.model.js';
import PurchaseReceiptBalance from '../models/modul_inventory/PurchaseReceiptBalance.model.js';
import Product from '../models/modul_market/Product.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import Supplier from '../models/modul_market/Supplier.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import { calibrateSingleMenuStockForAllWarehouses } from '../jobs/stockCalibration.job.js';

const RETRY_LIMIT = 10;

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const normalized = (value) => String(value || '').trim().toLowerCase();
const payloadHash = (payload) => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
const validQuantity = (value) => Number.isFinite(Number(value)) && Number(value) >= 0;

async function refreshMenuStockForProducts(productIds) {
  const ids = [...new Set(productIds.map((id) => id?.toString()).filter(Boolean))];
  if (!ids.length) return;
  const recipes = await Recipe.find({
    $or: [
      { 'baseIngredients.productId': { $in: ids } },
      { 'toppingOptions.ingredients.productId': { $in: ids } },
      { 'addonOptions.ingredients.productId': { $in: ids } }
    ]
  }).select('menuItemId').lean();
  const menuItemIds = [...new Set(recipes.map((recipe) => recipe.menuItemId?.toString()).filter(Boolean))];
  for (const menuItemId of menuItemIds) {
    const result = await calibrateSingleMenuStockForAllWarehouses(menuItemId);
    if (!result.success || result.warehouses?.some((warehouse) => warehouse.success === false)) {
      throw new Error(`Menu stock recalculation failed for menu item ${menuItemId}`);
    }
  }
}

function validateIncomingPayload(payload) {
  if (!payload || payload.event_type !== 'GOODS_RECEIPT_SUBMITTED' ||
      payload.source_system !== 'BARAJA_STORE' || !payload.event_id ||
      !payload.external_receipt_id || !payload.external_marketlist_id ||
      !Array.isArray(payload.items) || payload.items.length === 0) {
    throw httpError(400, 'Invalid goods receipt integration payload');
  }

  const itemIds = new Set();
  for (const item of payload.items) {
    if (!item.external_receipt_item_id || !item.external_product_id ||
        !item.external_purchase_id || !item.external_purchase_item_id ||
        !item.external_marketlist_item_id || !item.source_unit ||
        !validQuantity(item.purchased_qty) || Number(item.purchased_qty) <= 0 ||
        !validQuantity(item.previously_received_qty ?? 0) ||
        !validQuantity(item.received_qty) || !validQuantity(item.accepted_qty) ||
        !validQuantity(item.received_waste_qty ?? 0) ||
        !validQuantity(item.rejected_qty) ||
        Number(item.accepted_qty) + Number(item.received_waste_qty || 0) + Number(item.rejected_qty) >
          Number(item.received_qty) + 1e-9) {
      throw httpError(400, 'Goods receipt contains invalid item quantities or source references');
    }
    if (itemIds.has(item.external_receipt_item_id)) {
      throw httpError(400, 'Goods receipt contains duplicate item references');
    }
    itemIds.add(item.external_receipt_item_id);
  }
}

async function resolveProduct(externalProductId, session) {
  const mapping = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: externalProductId,
    isActive: true
  }).session(session);
  if (!mapping) throw httpError(422, `No active Amphitheater product mapping for Store product ${externalProductId}`);
  const product = await Product.findById(mapping.internalId).session(session);
  if (!product) throw httpError(422, `Mapped Amphitheater product ${mapping.internalId} does not exist`);
  return { product, mapping };
}

async function resolveWarehouse(externalLocationId, session) {
  if (!externalLocationId) return null;
  const mapping = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'WAREHOUSE',
    externalId: externalLocationId,
    isActive: true
  }).session(session);
  if (!mapping) return null;
  const warehouse = await Warehouse.findOne({ _id: mapping.internalId, isActive: true }).session(session);
  return warehouse || null;
}

async function resolveSupplier(externalSupplierId, session) {
  if (!externalSupplierId) return null;
  const mapping = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'SUPPLIER',
    externalId: externalSupplierId,
    isActive: true
  }).session(session);
  if (!mapping) throw httpError(422, `No active Amphitheater supplier mapping for Store supplier ${externalSupplierId}`);
  const supplier = await Supplier.findById(mapping.internalId).session(session);
  if (!supplier) throw httpError(422, `Mapped Amphitheater supplier ${mapping.internalId} does not exist`);
  return supplier;
}

async function resolveUnit(externalUnitId, sourceUnit, product, session, productMapping = null) {
  if (productMapping?.inventoryUnit) {
    const conversionFactor = Number(productMapping.conversionFactor);
    if ((productMapping.sourceUnit && normalized(productMapping.sourceUnit) !== normalized(sourceUnit)) ||
        normalized(productMapping.inventoryUnit) !== normalized(product.unit) ||
        !Number.isFinite(conversionFactor) || conversionFactor <= 0) {
      throw httpError(422, `Invalid product unit mapping for Store product ${productMapping.externalId}`);
    }
    return {
      inventoryUnit: productMapping.inventoryUnit,
      conversionFactor
    };
  }

  if (externalUnitId) {
    const mapping = await IntegrationMapping.findOne({
      sourceSystem: 'BARAJA_STORE',
      entityType: 'UNIT',
      externalId: externalUnitId,
      isActive: true
    }).session(session);
    if (mapping && mapping.inventoryUnit) {
      return { inventoryUnit: mapping.inventoryUnit, conversionFactor: mapping.conversionFactor };
    }
  }
  if (normalized(sourceUnit) === normalized(product.unit)) {
    return { inventoryUnit: product.unit, conversionFactor: 1 };
  }
  return { inventoryUnit: '', conversionFactor: 1 };
}

async function ensurePurchaseBalance(item, session) {
  const filter = {
    sourceSystem: 'BARAJA_STORE',
    externalPurchaseItemId: item.external_purchase_item_id
  };
  let balance = await PurchaseReceiptBalance.findOne(filter).session(session);
  if (!balance) {
    balance = new PurchaseReceiptBalance({
      ...filter,
      purchasedQty: Number(item.purchased_qty),
      historicalReceivedQty: Number(item.previously_received_qty || 0)
    });
    await balance.save({ session });
    return balance;
  }
  if (Math.abs(balance.purchasedQty - Number(item.purchased_qty)) > 1e-9) {
    throw httpError(409, `Purchased quantity changed for Store purchase item ${item.external_purchase_item_id}`);
  }
  return balance;
}

async function buildReceiptItems(receipt, payload, session) {
  const prepared = [];
  for (const sourceItem of payload.items) {
    const { product, mapping } = await resolveProduct(sourceItem.external_product_id, session);
    const warehouse = await resolveWarehouse(payload.location?.external_location_id, session);
    const unit = await resolveUnit(
      sourceItem.external_unit_id,
      sourceItem.source_unit,
      product,
      session,
      mapping
    );
    const balance = await ensurePurchaseBalance(sourceItem, session);

    prepared.push({
      goodsReceiptId: receipt._id,
      source: {
        externalReceiptItemId: sourceItem.external_receipt_item_id,
        externalProductId: sourceItem.external_product_id,
        externalPurchaseId: sourceItem.external_purchase_id,
        externalPurchaseItemId: sourceItem.external_purchase_item_id,
        externalMarketlistItemId: sourceItem.external_marketlist_item_id,
        externalUnitId: sourceItem.external_unit_id || '',
        externalLocationId: payload.location?.external_location_id || ''
      },
      productId: product._id,
      warehouseId: warehouse?._id || null,
      purchasedQty: balance.purchasedQty,
      previouslyReceivedQty: balance.postedQty,
      remainingQty: Math.max(0, balance.purchasedQty - balance.historicalReceivedQty - balance.postedQty - balance.reservedQty),
      receivedQty: Number(sourceItem.received_qty),
      acceptedQty: Number(sourceItem.accepted_qty),
      receivedWasteQty: Number(sourceItem.received_waste_qty || 0),
      rejectedQty: Number(sourceItem.rejected_qty),
      sourceUnit: sourceItem.source_unit,
      inventoryUnit: unit.inventoryUnit,
      conversionFactor: unit.conversionFactor,
      notes: sourceItem.notes || ''
    });
  }
  return prepared;
}

export async function ingestGoodsReceipt(payload) {
  validateIncomingPayload(payload);
  const hash = payloadHash(payload);
  let event = await IntegrationEvent.findOneAndUpdate(
    { eventId: payload.event_id },
    {
      $setOnInsert: {
        eventId: payload.event_id,
        eventType: payload.event_type,
        sourceSystem: payload.source_system,
        externalReceiptId: payload.external_receipt_id,
        payloadHash: hash,
        status: 'received'
      }
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  if (event.payloadHash !== hash) {
    throw httpError(409, 'Integration event ID was already used with a different payload');
  }

  if (event.status === 'processed') {
    const receipt = await GoodsReceipt.findOne({
      'source.system': 'BARAJA_STORE',
      'source.externalReceiptId': payload.external_receipt_id
    });
    return { receipt, duplicate: true };
  }

  const now = new Date();
  event = await IntegrationEvent.findOneAndUpdate(
    {
      _id: event._id,
      $or: [
        { status: { $in: ['received', 'failed'] } },
        { status: 'processing', leaseUntil: { $lte: now } }
      ]
    },
    {
      $set: { status: 'processing', leaseUntil: new Date(now.getTime() + 30000), lastError: '' },
      $inc: { attempts: 1 }
    },
    { new: true }
  );
  if (!event) throw httpError(409, 'This integration event is already being processed');

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      let receipt = await GoodsReceipt.findOne({
        'source.system': 'BARAJA_STORE',
        'source.externalReceiptId': payload.external_receipt_id
      }).session(session);
      if (receipt && !['submitted', 'rejected'].includes(receipt.status)) {
        throw httpError(409, `Goods receipt cannot be updated in status ${receipt.status}`);
      }
      const supplier = await resolveSupplier(payload.external_supplier_id, session);

      if (!receipt) {
        receipt = new GoodsReceipt({
          receiptNumber: `GR-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`,
          source: {
            system: 'BARAJA_STORE',
            externalReceiptId: payload.external_receipt_id,
            externalMarketlistId: payload.external_marketlist_id,
            externalSupplierId: payload.external_supplier_id || '',
            supplierId: supplier?._id || null,
            externalPurchaseIds: payload.external_purchase_ids || []
          },
          status: 'submitted',
          receivedAt: payload.received_at ? new Date(payload.received_at) : new Date(),
          notes: payload.notes || '',
          history: [{ action: 'received_from_store', notes: `Store receipt ${payload.receipt_number || ''}` }]
        });
        await receipt.save({ session });
      } else {
        receipt.source.externalMarketlistId = payload.external_marketlist_id;
        receipt.source.externalSupplierId = payload.external_supplier_id || '';
        receipt.source.supplierId = supplier?._id || null;
        receipt.source.externalPurchaseIds = payload.external_purchase_ids || [];
        receipt.status = 'submitted';
        receipt.rejectionReason = '';
        receipt.verifiedBy = null;
        receipt.approvedBy = null;
        receipt.approvedAt = undefined;
        receipt.receivedAt = payload.received_at ? new Date(payload.received_at) : receipt.receivedAt;
        receipt.notes = payload.notes || '';
        receipt.history.push({ action: 'updated_from_store', notes: `Store receipt ${payload.receipt_number || ''}` });
        await receipt.save({ session });
        await GoodsReceiptItem.deleteMany({ goodsReceiptId: receipt._id }).session(session);
      }

      const preparedItems = await buildReceiptItems(receipt, payload, session);
      await GoodsReceiptItem.insertMany(preparedItems, { session });
      result = { receipt, duplicate: false };
    });
    await IntegrationEvent.updateOne(
      { _id: event._id },
      { $set: { status: 'processed', processedAt: new Date(), leaseUntil: null, lastError: '' } }
    );
    return result;
  } catch (error) {
    await IntegrationEvent.updateOne(
      { _id: event._id },
      { $set: { status: 'failed', leaseUntil: null, lastError: error.message.slice(0, 500) } }
    );
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function recordStoreWaste(payload) {
  const quantity = Number(payload?.quantity);
  if (!payload || payload.event_type !== 'STOCK_WASTE_RECORDED' ||
      payload.source_system !== 'BARAJA_STORE' || !payload.event_id ||
      !payload.external_waste_id || !payload.external_product_id ||
      !payload.external_location_id || !String(payload.source_unit || '').trim() ||
      !Number.isFinite(quantity) || quantity <= 0 ||
      !Number.isFinite(new Date(payload.wasted_at).getTime())) {
    throw httpError(400, 'Invalid stock waste integration payload');
  }

  const stablePayload = { ...payload, event_id: undefined };
  const hash = payloadHash(stablePayload);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const existing = await StoreWasteIntegration.findOne({
        sourceSystem: 'BARAJA_STORE',
        externalWasteId: String(payload.external_waste_id)
      }).session(session);
      if (existing) {
        if (existing.payloadHash !== hash) {
          throw httpError(409, 'This Store waste ID was already synchronized with different details');
        }
        result = { waste: existing, duplicate: true };
        return;
      }

      const productMapping = await IntegrationMapping.findOne({
        sourceSystem: 'BARAJA_STORE',
        entityType: 'PRODUCT',
        externalId: String(payload.external_product_id),
        isActive: true
      }).session(session);
      if (!productMapping) {
        throw httpError(422, `No active Amphitheater product mapping for Store product ${payload.external_product_id}`);
      }
      const product = await Product.findById(productMapping.internalId).session(session);
      if (!product) throw httpError(422, 'Mapped Amphitheater product does not exist');

      const warehouse = await resolveWarehouse(String(payload.external_location_id), session);
      if (!warehouse) {
        throw httpError(422, `No active Amphitheater warehouse mapping for Store location ${payload.external_location_id}`);
      }

      const unit = await resolveUnit(
        payload.external_unit_id,
        payload.source_unit,
        product,
        session,
        productMapping
      );
      if (!unit.inventoryUnit || !Number.isFinite(Number(unit.conversionFactor)) || unit.conversionFactor <= 0) {
        throw httpError(422, `No compatible inventory unit mapping for Store unit ${payload.source_unit}`);
      }
      const inventoryQuantity = quantity * Number(unit.conversionFactor);
      const stock = await ProductStock.findOne({
        productId: product._id,
        warehouse: warehouse._id
      }).session(session);
      if (!stock) throw httpError(409, `No stock record exists for ${product.name} in ${warehouse.name}`);
      const balanceBefore = Number(stock.currentStock) || 0;
      if (balanceBefore + 1e-9 < inventoryQuantity) {
        throw httpError(409, `Insufficient stock for ${product.name} in ${warehouse.name}`);
      }

      const [waste] = await StoreWasteIntegration.create([{
        sourceSystem: 'BARAJA_STORE',
        externalWasteId: String(payload.external_waste_id),
        eventId: String(payload.event_id),
        payloadHash: hash,
        productId: product._id,
        warehouseId: warehouse._id,
        quantity: inventoryQuantity,
        unit: unit.inventoryUnit,
        stockBalance: balanceBefore - inventoryQuantity
      }], { session });

      const updatedStock = await ProductStock.findOneAndUpdate(
        {
          _id: stock._id,
          currentStock: { $gte: inventoryQuantity }
        },
        {
          $inc: { currentStock: -inventoryQuantity },
          $push: {
            movements: {
              quantity: inventoryQuantity,
              type: 'out',
              referenceId: waste._id,
              notes: `Baraja Store waste ${payload.external_waste_id}: ${payload.reason || ''}`,
              sourceWarehouse: warehouse._id,
              handledBy: 'BARAJA_STORE',
              date: new Date(payload.wasted_at)
            }
          }
        },
        { new: true, session }
      );
      if (!updatedStock) throw httpError(409, `Insufficient stock for ${product.name} in ${warehouse.name}`);

      const [movement] = await StockMovement.create([{
        date: new Date(payload.wasted_at),
        productId: product._id,
        productStockId: updatedStock._id,
        warehouseId: warehouse._id,
        quantity: inventoryQuantity,
        type: 'out',
        referenceId: waste._id,
        referenceType: 'Adjustment',
        movementType: 'WASTE',
        direction: 'OUT',
        unit: unit.inventoryUnit,
        reference: {
          sourceType: 'BARAJA_STORE_WASTE',
          sourceId: waste._id,
          externalWasteId: String(payload.external_waste_id)
        },
        balanceBefore,
        balanceAfter: updatedStock.currentStock,
        notes: `Baraja Store waste: ${payload.reason || ''}${payload.notes ? ` | ${payload.notes}` : ''}`,
        createdBy: 'BARAJA_STORE'
      }], { session });
      waste.movementId = movement._id;
      waste.stockBalance = updatedStock.currentStock;
      await waste.save({ session });
      result = { waste, duplicate: false };
    });
    await refreshMenuStockForProducts([result.waste.productId]);
    return {
      duplicate: result.duplicate,
      movement_id: result.waste.movementId?.toString() || null,
      stock_balance: result.waste.stockBalance,
      quantity: result.waste.quantity,
      unit: result.waste.unit
    };
  } catch (error) {
    if (error.code === 11000) {
      const existing = await StoreWasteIntegration.findOne({
        sourceSystem: 'BARAJA_STORE',
        externalWasteId: String(payload.external_waste_id)
      });
      if (existing?.payloadHash === hash) {
        return {
          duplicate: true,
          movement_id: existing.movementId?.toString() || null,
          stock_balance: existing.stockBalance,
          quantity: existing.quantity,
          unit: existing.unit
        };
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function listGoodsReceipts({ status, page = 1, limit = 25 } = {}) {
  const query = status ? { status } : {};
  const pageNumber = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 25));
  const [receipts, total] = await Promise.all([
    GoodsReceipt.find(query)
      .sort({ receivedAt: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .populate('submittedBy', 'name')
      .lean(),
    GoodsReceipt.countDocuments(query)
  ]);
  return { receipts, total, page: pageNumber, limit: pageSize };
}

export async function getGoodsReceipt(receiptId) {
  const receipt = await GoodsReceipt.findById(receiptId)
    .populate('submittedBy verifiedBy approvedBy postedBy', 'name')
    .lean();
  if (!receipt) throw httpError(404, 'Goods receipt not found');
  const items = await GoodsReceiptItem.find({ goodsReceiptId: receipt._id })
    .populate('productId', 'name sku unit')
    .populate('warehouseId', 'name code')
    .populate('movementId')
    .sort({ createdAt: 1 })
    .lean();
  return { ...receipt, items };
}

function validateVerificationItems(items, receiptItems) {
  if (!Array.isArray(items) || items.length !== receiptItems.length) {
    throw httpError(400, 'Verification must include every receipt item');
  }
  const byId = new Map(receiptItems.map((item) => [item._id.toString(), item]));
  const seen = new Set();
  return items.map((input) => {
    const item = byId.get(String(input.item_id));
    if (!item || seen.has(item._id.toString())) throw httpError(400, 'Invalid or duplicate receipt item');
    seen.add(item._id.toString());

    const acceptedQty = Number(input.accepted_qty);
    const rejectedQty = Number(input.rejected_qty);
    const conversionFactor = Number(input.conversion_factor ?? item.conversionFactor);
    const warehouseId = input.warehouse_id || item.warehouseId?.toString();
    const inventoryUnit = String(input.inventory_unit || item.inventoryUnit || '').trim();
    if (!validQuantity(acceptedQty) || !validQuantity(rejectedQty) ||
        acceptedQty + rejectedQty + Number(item.receivedWasteQty || 0) > item.receivedQty + 1e-9 ||
        !Number.isFinite(conversionFactor) || conversionFactor <= 0 ||
        !warehouseId || !mongoose.Types.ObjectId.isValid(warehouseId) || !inventoryUnit) {
      throw httpError(400, `Invalid quantities, warehouse, or unit for item ${item._id}`);
    }
    return { item, acceptedQty, rejectedQty, conversionFactor, warehouseId, inventoryUnit, notes: input.notes };
  });
}

export async function verifyGoodsReceipt(receiptId, inputs, actorId) {
  const session = await mongoose.startSession();
  try {
    let updatedReceipt;
    await session.withTransaction(async () => {
      const receipt = await GoodsReceipt.findById(receiptId).session(session);
      if (!receipt) throw httpError(404, 'Goods receipt not found');
      if (!['submitted', 'rejected'].includes(receipt.status)) {
        throw httpError(409, `Goods receipt cannot be verified in status ${receipt.status}`);
      }
      const receiptItems = await GoodsReceiptItem.find({ goodsReceiptId: receipt._id }).session(session);
      const updates = validateVerificationItems(inputs, receiptItems);
      const acceptedTotals = new Map();
      const balances = new Map();
      for (const update of updates) {
        const warehouse = await Warehouse.findOne({ _id: update.warehouseId, isActive: true }).session(session);
        if (!warehouse) throw httpError(422, `Warehouse ${update.warehouseId} is missing or inactive`);
        update.warehouse = warehouse;
        const purchaseItemId = update.item.source.externalPurchaseItemId;
        acceptedTotals.set(purchaseItemId, (acceptedTotals.get(purchaseItemId) || 0) + update.acceptedQty);
        if (!balances.has(purchaseItemId)) {
          const balance = await PurchaseReceiptBalance.findOne({
            sourceSystem: 'BARAJA_STORE',
            externalPurchaseItemId: purchaseItemId
          }).session(session);
          if (!balance) throw httpError(409, `Purchase balance is missing for item ${update.item._id}`);
          balances.set(purchaseItemId, balance);
        }
      }
      for (const [purchaseItemId, acceptedQty] of acceptedTotals) {
        const balance = balances.get(purchaseItemId);
        const available = balance.purchasedQty - balance.historicalReceivedQty - balance.postedQty - balance.reservedQty;
        if (acceptedQty > available + 1e-9) {
          throw httpError(409, `Accepted quantity exceeds outstanding purchase quantity for item ${purchaseItemId}`);
        }
      }
      for (const update of updates) {
        const balance = balances.get(update.item.source.externalPurchaseItemId);
        const available = balance.purchasedQty - balance.historicalReceivedQty - balance.postedQty - balance.reservedQty;
        update.item.warehouseId = update.warehouse._id;
        update.item.acceptedQty = update.acceptedQty;
        update.item.rejectedQty = update.rejectedQty;
        update.item.approvedAcceptedQty = update.acceptedQty;
        update.item.conversionFactor = update.conversionFactor;
        update.item.inventoryUnit = update.inventoryUnit;
        update.item.previouslyReceivedQty = balance.postedQty;
        update.item.remainingQty = Math.max(0, available);
        if (update.notes !== undefined) update.item.notes = update.notes;
        await update.item.save({ session });
      }

      receipt.status = 'verified';
      receipt.verifiedBy = actorId;
      receipt.history.push({ action: 'verified', performedBy: actorId });
      await receipt.save({ session });
      await queueStatusCallback(receipt, 'verified', updates.map((update) => update.item), session);
      updatedReceipt = receipt;
    });
    return updatedReceipt;
  } finally {
    await session.endSession();
  }
}

export async function submitGoodsReceiptForApproval(receiptId, actorId) {
  const session = await mongoose.startSession();
  try {
    let updatedReceipt;
    await session.withTransaction(async () => {
      const receipt = await GoodsReceipt.findById(receiptId).session(session);
      if (!receipt) throw httpError(404, 'Goods receipt not found');
      if (receipt.status !== 'verified') throw httpError(409, 'Only verified receipts can be submitted for approval');
      receipt.status = 'pending_approval';
      receipt.history.push({ action: 'submitted_for_approval', performedBy: actorId });
      await receipt.save({ session });
      await queueStatusCallback(receipt, 'pending_approval', undefined, session);
      updatedReceipt = receipt;
    });
    return updatedReceipt;
  } finally {
    await session.endSession();
  }
}

export async function approveGoodsReceipt(receiptId, actorId) {
  const session = await mongoose.startSession();
  try {
    let updatedReceipt;
    let items;
    await session.withTransaction(async () => {
      const receipt = await GoodsReceipt.findById(receiptId).session(session);
      if (!receipt) throw httpError(404, 'Goods receipt not found');
      if (receipt.status !== 'pending_approval') throw httpError(409, 'Only pending receipts can be approved');
      if (receipt.verifiedBy && receipt.verifiedBy.toString() === actorId.toString()) {
        throw httpError(403, 'The verifier cannot approve the same receipt');
      }
      items = await GoodsReceiptItem.find({ goodsReceiptId: receipt._id }).session(session);
      for (const item of items) {
        const acceptedQty = item.acceptedQty;
        if (acceptedQty <= 0) continue;
        const balance = await PurchaseReceiptBalance.findOneAndUpdate(
          {
            sourceSystem: 'BARAJA_STORE',
            externalPurchaseItemId: item.source.externalPurchaseItemId,
            $expr: {
              $lte: [
                { $add: ['$historicalReceivedQty', '$postedQty', '$reservedQty', acceptedQty] },
                '$purchasedQty'
              ]
            }
          },
          { $inc: { reservedQty: acceptedQty } },
          { new: true, session }
        );
        if (!balance) throw httpError(409, `Purchase quantity is no longer available for item ${item._id}`);
        item.approvedAcceptedQty = acceptedQty;
        await item.save({ session });
      }
      receipt.status = 'approved';
      receipt.approvedBy = actorId;
      receipt.approvedAt = new Date();
      receipt.history.push({ action: 'approved', performedBy: actorId });
      await receipt.save({ session });
      await queueStatusCallback(receipt, 'approved', items, session);
      updatedReceipt = receipt;
    });
    return updatedReceipt;
  } finally {
    await session.endSession();
  }
}

export async function rejectGoodsReceipt(receiptId, reason, actorId) {
  if (!String(reason || '').trim()) throw httpError(400, 'A rejection reason is required');
  const session = await mongoose.startSession();
  try {
    let updatedReceipt;
    await session.withTransaction(async () => {
      const receipt = await GoodsReceipt.findById(receiptId).session(session);
      if (!receipt) throw httpError(404, 'Goods receipt not found');
      if (receipt.status !== 'pending_approval') throw httpError(409, 'Only pending receipts can be rejected');
      receipt.status = 'rejected';
      receipt.rejectionReason = String(reason).trim();
      receipt.history.push({ action: 'rejected', performedBy: actorId, notes: receipt.rejectionReason });
      await receipt.save({ session });
      const items = await GoodsReceiptItem.find({ goodsReceiptId: receipt._id }).session(session);
      await queueStatusCallback(receipt, 'rejected', items, session);
      updatedReceipt = receipt;
    });
    return updatedReceipt;
  } finally {
    await session.endSession();
  }
}

async function queueStatusCallback(receipt, status, suppliedItems, session) {
  const items = suppliedItems || await GoodsReceiptItem.find({ goodsReceiptId: receipt._id }).session(session || null);
  const payload = {
    external_receipt_id: receipt.source.externalReceiptId,
    receipt_id: receipt._id.toString(),
    status,
    posted_at: status === 'posted' ? (receipt.postedAt || new Date()) : undefined,
    items: items.map((item) => ({
      external_receipt_item_id: item.source.externalReceiptItemId,
      posted_qty: item.postedQty || 0,
      movement_id: item.movementId?.toString() || null
    }))
  };
  await IntegrationOutboxEvent.create([{
    eventId: randomUUID(),
    eventType: `GOODS_RECEIPT_${status.toUpperCase()}`,
    goodsReceiptId: receipt._id,
    payload,
    status: 'pending'
  }], session ? { session } : undefined);
}

export async function postGoodsReceipt(receiptId, actorId) {
  const session = await mongoose.startSession();
  try {
    let updatedReceipt;
    let affectedProductIds = [];
    await session.withTransaction(async () => {
      const receipt = await GoodsReceipt.findById(receiptId).session(session);
      if (!receipt) throw httpError(404, 'Goods receipt not found');
      if (receipt.status === 'posted') {
        const postedItems = await GoodsReceiptItem.find({ goodsReceiptId: receipt._id })
          .select('productId')
          .session(session);
        affectedProductIds = postedItems.map((item) => item.productId);
        updatedReceipt = receipt;
        return;
      }
      if (receipt.status !== 'approved') throw httpError(409, 'Only approved receipts can be posted');

      const items = await GoodsReceiptItem.find({ goodsReceiptId: receipt._id }).session(session);
      affectedProductIds = items.map((item) => item.productId);
      for (const item of items) {
        const acceptedQty = item.approvedAcceptedQty;
        if (acceptedQty <= 0) {
          item.postedQty = 0;
          await item.save({ session });
          continue;
        }
        if (!item.warehouseId || !item.inventoryUnit || item.conversionFactor <= 0) {
          throw httpError(422, `Receipt item ${item._id} is missing a verified warehouse or unit conversion`);
        }

        const balance = await PurchaseReceiptBalance.findOneAndUpdate(
          {
            sourceSystem: 'BARAJA_STORE',
            externalPurchaseItemId: item.source.externalPurchaseItemId,
            reservedQty: { $gte: acceptedQty },
            $expr: {
              $lte: [
                { $add: ['$historicalReceivedQty', '$postedQty', acceptedQty] },
                '$purchasedQty'
              ]
            }
          },
          { $inc: { reservedQty: -acceptedQty, postedQty: acceptedQty } },
          { new: true, session }
        );
        if (!balance) throw httpError(409, `Purchase balance changed before posting item ${item._id}`);

        const quantity = acceptedQty * item.conversionFactor;
        let stock = await ProductStock.findOne({
          productId: item.productId,
          warehouse: item.warehouseId
        }).session(session);
        const balanceBefore = stock?.currentStock || 0;
        const movementEntry = {
          quantity,
          type: 'in',
          referenceId: receipt._id,
          notes: `Goods receipt ${receipt.receiptNumber}`,
          destinationWarehouse: item.warehouseId,
          handledBy: actorId.toString()
        };
        if (stock) {
          stock = await ProductStock.findOneAndUpdate(
            { _id: stock._id },
            { $inc: { currentStock: quantity }, $push: { movements: movementEntry } },
            { new: true, session }
          );
        } else {
          [stock] = await ProductStock.create([{
            productId: item.productId,
            currentStock: quantity,
            warehouse: item.warehouseId,
            movements: [movementEntry]
          }], { session });
        }

        const [movement] = await StockMovement.create([{
          date: new Date(),
          productId: item.productId,
          productStockId: stock._id,
          warehouseId: item.warehouseId,
          quantity,
          type: 'in',
          referenceId: receipt._id,
          referenceType: 'GoodsReceipt',
          movementType: 'GOODS_RECEIPT',
          direction: 'IN',
          unit: item.inventoryUnit,
          reference: {
            sourceType: 'GOODS_RECEIPT',
            sourceId: receipt._id,
            sourceItemId: item._id,
            externalReceiptId: receipt.source.externalReceiptId
          },
          balanceBefore,
          balanceAfter: stock.currentStock,
          notes: item.notes || `Goods receipt ${receipt.receiptNumber}`,
          createdBy: actorId.toString()
        }], { session });
        item.postedQty = quantity;
        item.movementId = movement._id;
        await item.save({ session });
      }

      receipt.status = 'posted';
      receipt.postedBy = actorId;
      receipt.postedAt = new Date();
      receipt.history.push({ action: 'posted', performedBy: actorId });
      await receipt.save({ session });
      await queueStatusCallback(receipt, 'posted', items, session);
      updatedReceipt = receipt;
    });
    await refreshMenuStockForProducts(affectedProductIds);
    return updatedReceipt;
  } finally {
    await session.endSession();
  }
}

export async function processOneOutboxEvent() {
  const now = new Date();
  const event = await IntegrationOutboxEvent.findOneAndUpdate(
    {
      attempts: { $lt: RETRY_LIMIT },
      nextAttemptAt: { $lte: now },
      $or: [
        { status: { $in: ['pending', 'failed'] }, leaseUntil: { $lte: now } },
        { status: 'processing', leaseUntil: { $lte: now } },
        { status: { $in: ['pending', 'failed'] }, leaseUntil: null }
      ]
    },
    {
      $set: { status: 'processing', leaseUntil: new Date(now.getTime() + 30000) },
      $inc: { attempts: 1 }
    },
    { sort: { createdAt: 1 }, new: true }
  );
  if (!event) return false;

  try {
    const baseUrl = process.env.BARAJA_STORE_API_URL;
    const secret = process.env.BARAJA_STORE_INTEGRATION_SECRET;
    if (!baseUrl || !secret) throw new Error('Store callback URL or shared secret is not configured');
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/v1/integration/receiving-status`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${secret}`
      },
      body: JSON.stringify(event.payload),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Store returned HTTP ${response.status}`);
    await IntegrationOutboxEvent.updateOne(
      { _id: event._id },
      { $set: { status: 'delivered', deliveredAt: new Date(), leaseUntil: null, lastError: '' } }
    );
  } catch (error) {
    const delay = Math.min(15 * 60 * 1000, 1000 * (2 ** Math.min(event.attempts, 10)));
    await IntegrationOutboxEvent.updateOne(
      { _id: event._id },
      {
        $set: {
          status: 'failed',
          leaseUntil: null,
          lastError: error.message.slice(0, 500),
          nextAttemptAt: new Date(Date.now() + delay)
        }
      }
    );
    console.error(`[Receiving callback] Event ${event.eventId} failed: ${error.message}`);
  }
  return true;
}

export function startReceivingIntegrationWorker() {
  if (!process.env.BARAJA_STORE_API_URL || !process.env.BARAJA_STORE_INTEGRATION_SECRET) {
    console.warn('[Receiving integration] Callback worker disabled; Store URL and shared secret are required');
    return;
  }
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await processOneOutboxEvent();
    } catch (error) {
      console.error(`[Receiving callback] Outbox worker error: ${error.message}`);
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
}

export { httpError };
