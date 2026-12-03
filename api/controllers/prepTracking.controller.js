import { orderQueue } from '../queues/order.queue.js';
import {
  approvePrepBatch,
  createPrepBatch,
  createPrepDefinition,
  createPrepScanAttempt,
  enqueuePrepBatchPosting,
  getPrepBatchUnits,
  getPrepScanAttempt,
  listOrdersForPrepScan,
  listPrepBatches,
  listPrepDefinitions,
  submitPrepBatch
} from '../services/prepTracking.service.js';

function respondError(next, error) {
  if (!error.statusCode && error.name === 'ValidationError') error.statusCode = 422;
  if (!error.statusCode && error.code === 11000) error.statusCode = 409;
  if (!error.statusCode) console.error('[Prep tracking] Request failed:', error);
  next(error);
}

export async function getPrepDefinitions(req, res, next) {
  try {
    const data = await listPrepDefinitions({
      outletId: req.query.outletId,
      user: req.user
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function postPrepDefinition(req, res, next) {
  try {
    const data = await createPrepDefinition({
      outletId: req.body.outletId,
      user: req.user,
      body: req.body
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function getPrepBatches(req, res, next) {
  try {
    const data = await listPrepBatches({
      outletId: req.query.outletId,
      status: req.query.status,
      user: req.user
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function getPrepOrders(req, res, next) {
  try {
    const data = await listOrdersForPrepScan({
      outletId: req.query.outletId,
      user: req.user
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function postPrepBatch(req, res, next) {
  try {
    const data = await createPrepBatch({
      outletId: req.body.outletId,
      user: req.user,
      body: req.body
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function submitPrepBatchForApproval(req, res, next) {
  try {
    const data = await submitPrepBatch({
      batchId: req.params.batchId,
      user: req.user,
      body: req.body
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function approveOrRejectPrepBatch(req, res, next) {
  try {
    const data = await approvePrepBatch({
      batchId: req.params.batchId,
      user: req.user,
      decision: req.body.decision,
      reason: req.body.reason
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function postApprovedPrepBatch(req, res, next) {
  try {
    const data = await enqueuePrepBatchPosting({
      batchId: req.params.batchId,
      user: req.user,
      queue: orderQueue
    });
    res.status(data.status === 'POSTED' ? 200 : 202).json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function getPrepBatchLabels(req, res, next) {
  try {
    const data = await getPrepBatchUnits({
      batchId: req.params.batchId,
      user: req.user
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function postPrepScan(req, res, next) {
  try {
    const data = await createPrepScanAttempt({
      user: req.user,
      body: req.body,
      queue: orderQueue
    });
    res.status(data.attempt.status === 'PENDING_SYNC' ? 202 : 200)
      .json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}

export async function getPrepScan(req, res, next) {
  try {
    const data = await getPrepScanAttempt({
      attemptId: req.params.attemptId,
      user: req.user
    });
    res.json({ success: true, data });
  } catch (error) {
    respondError(next, error);
  }
}
