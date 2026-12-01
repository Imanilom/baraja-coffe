import IntegrationMapping from '../models/modul_inventory/IntegrationMapping.model.js';
import Product from '../models/modul_market/Product.model.js';
import Supplier from '../models/modul_market/Supplier.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import {
  approveGoodsReceipt,
  getGoodsReceipt,
  ingestGoodsReceipt,
  listGoodsReceipts,
  postGoodsReceipt,
  rejectGoodsReceipt,
  recordStoreWaste,
  submitGoodsReceiptForApproval,
  verifyGoodsReceipt
} from '../services/receivingIntegration.service.js';

const respondError = (res, error) => {
  const statusCode = error.statusCode || (
    error.code === 11000 ? 409 :
      ['ValidationError', 'CastError'].includes(error.name) ? 400 : 500
  );
  return res.status(statusCode).json({
    success: false,
    message: error.message || 'Receiving integration request failed'
  });
};

export async function ingestReceipt(req, res) {
  try {
    const result = await ingestGoodsReceipt(req.body);
    if (!result.receipt) throw new Error('Receipt import completed without a receipt record');
    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      message: result.duplicate ? 'Receipt already imported' : 'Receipt imported',
      data: { receipt_id: result.receipt._id.toString(), status: result.receipt.status, duplicate: result.duplicate }
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function ingestWaste(req, res) {
  try {
    const result = await recordStoreWaste(req.body);
    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      message: result.duplicate ? 'Waste already synchronized' : 'Waste stock movement recorded',
      data: result
    });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function getReceipts(req, res) {
  try {
    const result = await listGoodsReceipts(req.query);
    return res.json({ success: true, data: result });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function getReceipt(req, res) {
  try {
    return res.json({ success: true, data: await getGoodsReceipt(req.params.id) });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function verifyReceipt(req, res) {
  try {
    const receipt = await verifyGoodsReceipt(req.params.id, req.body.items, req.user._id);
    return res.json({ success: true, data: receipt });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function submitForApproval(req, res) {
  try {
    const receipt = await submitGoodsReceiptForApproval(req.params.id, req.user._id);
    return res.json({ success: true, data: receipt });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function approveReceipt(req, res) {
  try {
    const receipt = await approveGoodsReceipt(req.params.id, req.user._id);
    return res.json({ success: true, data: receipt });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function rejectReceipt(req, res) {
  try {
    const receipt = await rejectGoodsReceipt(req.params.id, req.body.reason, req.user._id);
    return res.json({ success: true, data: receipt });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function postReceipt(req, res) {
  try {
    const receipt = await postGoodsReceipt(req.params.id, req.user._id);
    return res.json({ success: true, data: receipt });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function listMappings(req, res) {
  try {
    const query = { sourceSystem: 'BARAJA_STORE' };
    if (req.query.entityType) query.entityType = req.query.entityType;
    const mappings = await IntegrationMapping.find(query).sort({ entityType: 1, externalId: 1 }).lean();
    return res.json({ success: true, data: mappings });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function upsertMapping(req, res) {
  try {
    const {
      entityType,
      externalId,
      internalId,
      sourceUnit,
      inventoryUnit,
      conversionFactor
    } = req.body || {};
    if (!['PRODUCT', 'WAREHOUSE', 'SUPPLIER', 'UNIT'].includes(entityType) || !String(externalId || '').trim()) {
      return res.status(400).json({ success: false, message: 'Valid entityType and externalId are required' });
    }

    const factor = Number(conversionFactor ?? 1);
    if (!Number.isFinite(factor) || factor <= 0) {
      return res.status(400).json({ success: false, message: 'conversionFactor must be greater than zero' });
    }

    if (entityType === 'UNIT') {
      if (!String(inventoryUnit || '').trim()) {
        return res.status(400).json({ success: false, message: 'inventoryUnit is required for unit mappings' });
      }
    } else {
      if (!internalId) return res.status(400).json({ success: false, message: 'internalId is required' });
      const Model = entityType === 'PRODUCT' ? Product : entityType === 'WAREHOUSE' ? Warehouse : Supplier;
      const target = await Model.findById(internalId).select('_id isActive unit');
      if (!target || (entityType === 'WAREHOUSE' && !target.isActive)) {
        return res.status(422).json({ success: false, message: 'Mapped Amphitheater record is missing or inactive' });
      }
      if (entityType === 'PRODUCT' && inventoryUnit &&
          String(inventoryUnit).trim().toLowerCase() !== String(target.unit || '').trim().toLowerCase()) {
        return res.status(422).json({ success: false, message: 'Product inventoryUnit must match the Amphitheater product unit' });
      }
    }

    const externalKey = String(externalId).trim();
    if (entityType === 'PRODUCT') {
      const conflictingMapping = await IntegrationMapping.findOne({
        sourceSystem: 'BARAJA_STORE',
        entityType,
        internalId,
        isActive: true,
        externalId: { $ne: externalKey }
      }).lean();
      if (conflictingMapping) {
        return res.status(409).json({
          success: false,
          message: 'Amphitheater product is already mapped to another Store product'
        });
      }
    }

    const mapping = await IntegrationMapping.findOne({
      sourceSystem: 'BARAJA_STORE',
      entityType,
      externalId: externalKey
    }) || new IntegrationMapping({
      sourceSystem: 'BARAJA_STORE',
      entityType,
      externalId: externalKey
    });
    mapping.internalId = entityType === 'UNIT' ? undefined : internalId;
    mapping.sourceUnit = String(sourceUnit || '').trim();
    mapping.conversionFactor = factor;
    mapping.inventoryUnit = String(inventoryUnit || '').trim();
    mapping.isActive = true;
    await mapping.save();
    return res.status(200).json({ success: true, data: mapping });
  } catch (error) {
    return respondError(res, error);
  }
}

export async function deactivateMapping(req, res) {
  try {
    const mapping = await IntegrationMapping.findOneAndUpdate(
      { _id: req.params.id, sourceSystem: 'BARAJA_STORE' },
      { $set: { isActive: false } },
      { new: true }
    );
    if (!mapping) return res.status(404).json({ success: false, message: 'Integration mapping not found' });
    return res.json({ success: true, data: mapping });
  } catch (error) {
    return respondError(res, error);
  }
}
