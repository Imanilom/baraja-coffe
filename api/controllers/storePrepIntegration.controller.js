import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { orderQueue } from '../queues/order.queue.js';
import { Outlet } from '../models/Outlet.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import {
  approvePrepBatch,
  createPrepBatch,
  enqueuePrepBatchPosting,
  getPrepBatchUnits,
  listPrepBatches,
  listPrepDefinitions,
  submitPrepBatch
} from '../services/prepTracking.service.js';

function getStoreActor(req) {
  const actorId = req.get('x-store-actor-id');
  if (!mongoose.Types.ObjectId.isValid(actorId)) {
    throw Object.assign(new Error('Identitas pengguna Baraja Store tidak valid.'), {
      statusCode: 401
    });
  }
  return {
    _id: new mongoose.Types.ObjectId(actorId),
    role: { name: 'admin' },
    outlet: []
  };
}

async function respond(req, res, operation, statusCode = 200) {
  try {
    const user = getStoreActor(req);
    const data = await operation(user);
    return res.status(statusCode).json({ success: true, data });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Integrasi prep Baraja Store gagal.'
    });
  }
}

export async function getPrepWorkspace(req, res) {
  return respond(req, res, async () => {
    const [outlets, warehouses] = await Promise.all([
      Outlet.find({ isActive: true })
        .select('_id name prepTracking.enabled')
        .sort({ name: 1 })
        .lean(),
      Warehouse.find({ isActive: true })
        .select('_id name code type')
        .sort({ name: 1 })
        .lean()
    ]);
    return { outlets, warehouses };
  });
}

export async function getPrepDefinitions(req, res) {
  return respond(req, res, (user) => listPrepDefinitions({
    outletId: req.query.outletId,
    user
  }));
}

export async function getPrepBatches(req, res) {
  return respond(req, res, (user) => listPrepBatches({
    outletId: req.query.outletId,
    status: req.query.status,
    user
  }));
}

export async function createPrepBatchForStore(req, res) {
  return respond(req, res, (user) => createPrepBatch({
    outletId: req.body?.outletId,
    user,
    body: req.body || {}
  }), 201);
}

export async function submitPrepBatchForStore(req, res) {
  return respond(req, res, (user) => submitPrepBatch({
    batchId: req.params.batchId,
    user,
    body: req.body || {}
  }));
}

export async function decidePrepBatchForStore(req, res) {
  return respond(req, res, (user) => approvePrepBatch({
    batchId: req.params.batchId,
    user,
    decision: req.body?.decision,
    reason: req.body?.reason
  }));
}

export async function postPrepBatchForStore(req, res) {
  return respond(req, res, (user) => enqueuePrepBatchPosting({
    batchId: req.params.batchId,
    user,
    queue: orderQueue
  }));
}

export async function getPrepBatchLabelsForStore(req, res) {
  return respond(req, res, async (user) => {
    const units = await getPrepBatchUnits({
      batchId: req.params.batchId,
      user
    });
    return Promise.all(units.map(async ({ qrToken, ...unit }) => ({
      ...unit,
      qrDataUrl: await QRCode.toDataURL(qrToken, {
        width: 220,
        margin: 1,
        errorCorrectionLevel: 'M'
      })
    })));
  });
}
