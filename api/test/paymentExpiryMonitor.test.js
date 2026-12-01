import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Payment from '../models/Payment.model.js';
import { Order } from '../models/order.model.js';

const mongo = await MongoMemoryServer.create();
await mongoose.connect(mongo.getUri());
const {
  triggerOnProcessAutoComplete,
  triggerWorkstationAutoComplete,
  triggerCleanupOrphanedPayments
} = await import('../services/paymentExpiryMonitor.js');

const addOrder = async ({
  orderId,
  status,
  createdAtWIB,
  paymentStatus,
  splitPaymentStatus,
  openBillStatus = 'closed',
  kitchenStatus
}) => {
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({
    _id,
    order_id: orderId,
    status,
    createdAtWIB,
    paymentStatus,
    splitPaymentStatus,
    openBillStatus,
    items: kitchenStatus ? [{ kitchenStatus, isPrinted: false }] : []
  });
  return _id;
};

const addPayment = async (orderId, status) => {
  await Payment.collection.insertOne({ order_id: orderId, status });
};

test('midnight and custom cutoff only complete paid, eligible orders', async () => {
  const cutoff = new Date('2026-12-01T00:00:00.000Z');
  const expiredAt = new Date(cutoff.getTime() - 1);
  const notExpiredAt = new Date(cutoff.getTime() + 1);

  const paidOnProcessId = await addOrder({
    orderId: 'AUTO-PAID-ONPROCESS',
    status: 'OnProcess',
    createdAtWIB: expiredAt
  });
  await addPayment('AUTO-PAID-ONPROCESS', 'settlement');
  const paidWaitingId = await addOrder({
    orderId: 'AUTO-PAID-WAITING',
    status: 'Waiting',
    createdAtWIB: expiredAt,
    paymentStatus: 'PAID'
  });
  const splitPaidId = await addOrder({
    orderId: 'AUTO-SPLIT-PAID',
    status: 'OnProcess',
    createdAtWIB: expiredAt,
    splitPaymentStatus: 'overpaid'
  });
  const pendingId = await addOrder({
    orderId: 'AUTO-PENDING',
    status: 'Pending',
    createdAtWIB: expiredAt
  });
  await addPayment('AUTO-PENDING', 'settlement');
  const unpaidWaitingId = await addOrder({
    orderId: 'AUTO-UNPAID-WAITING',
    status: 'Waiting',
    createdAtWIB: expiredAt
  });
  const activeOpenBillId = await addOrder({
    orderId: 'AUTO-ACTIVE-OPEN-BILL',
    status: 'Waiting',
    createdAtWIB: expiredAt,
    openBillStatus: 'active'
  });
  await addPayment('AUTO-ACTIVE-OPEN-BILL', 'paid');
  const futurePaidId = await addOrder({
    orderId: 'AUTO-FUTURE-PAID',
    status: 'OnProcess',
    createdAtWIB: notExpiredAt
  });
  await addPayment('AUTO-FUTURE-PAID', 'capture');

  const result = await triggerOnProcessAutoComplete(cutoff);
  assert.equal(result.result.completedCount, 3);

  for (const id of [paidOnProcessId, paidWaitingId, splitPaidId]) {
    assert.equal((await Order.findById(id).lean()).status, 'Completed');
  }
  for (const id of [pendingId, unpaidWaitingId, activeOpenBillId, futurePaidId]) {
    assert.notEqual((await Order.findById(id).lean()).status, 'Completed');
  }
});

test('workstation timeout completes only paid non-open OnProcess/Waiting orders', async () => {
  const createdAtWIB = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const paidOnProcessId = await addOrder({
    orderId: 'WS-PAID-ONPROCESS',
    status: 'OnProcess',
    createdAtWIB,
    kitchenStatus: 'ready'
  });
  await addPayment('WS-PAID-ONPROCESS', 'capture');
  const paidSplitId = await addOrder({
    orderId: 'WS-PAID-SPLIT',
    status: 'Waiting',
    createdAtWIB,
    splitPaymentStatus: 'completed',
    kitchenStatus: 'cooking'
  });
  const unpaidWaitingId = await addOrder({
    orderId: 'WS-UNPAID-WAITING',
    status: 'Waiting',
    createdAtWIB,
    kitchenStatus: 'ready'
  });
  const openBillId = await addOrder({
    orderId: 'WS-OPEN-BILL',
    status: 'OnProcess',
    createdAtWIB,
    openBillStatus: 'active',
    kitchenStatus: 'ready'
  });
  await addPayment('WS-OPEN-BILL', 'paid');
  const pendingId = await addOrder({
    orderId: 'WS-PENDING',
    status: 'Pending',
    createdAtWIB,
    kitchenStatus: 'ready'
  });
  await addPayment('WS-PENDING', 'paid');

  const result = await triggerWorkstationAutoComplete();
  assert.equal(result.result.ordersCompletedCount, 2);
  for (const id of [paidOnProcessId, paidSplitId]) {
    assert.equal((await Order.findById(id).lean()).status, 'Completed');
  }
  for (const id of [unpaidWaitingId, openBillId, pendingId]) {
    assert.notEqual((await Order.findById(id).lean()).status, 'Completed');
  }
});

test('orphan cleanup batches missing orders without changing paid payments', async () => {
  const validOrderId = 'CLEANUP-VALID-ORDER';
  await addOrder({
    orderId: validOrderId,
    status: 'Completed',
    createdAtWIB: new Date()
  });
  await addPayment(validOrderId, 'pending');
  await addPayment('CLEANUP-ORPHAN-PENDING', 'pending');
  const protectedStatuses = ['settlement', 'paid', 'capture', 'success', 'Settlement', 'PAID'];
  for (const status of protectedStatuses) {
    await addPayment(`CLEANUP-ORPHAN-${status}`, status);
  }

  const result = await triggerCleanupOrphanedPayments();
  assert.equal(result.result.cleanedCount, 1);
  assert.equal((await Payment.findOne({ order_id: validOrderId }).lean()).status, 'pending');
  assert.equal((await Payment.findOne({ order_id: 'CLEANUP-ORPHAN-PENDING' }).lean()).status, 'orphaned');
  for (const status of protectedStatuses) {
    assert.equal(
      (await Payment.findOne({ order_id: `CLEANUP-ORPHAN-${status}` }).lean()).status,
      status
    );
  }
});

test.after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
