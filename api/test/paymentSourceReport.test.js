import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Order } from '../models/order.model.js';
import Payment from '../models/Payment.model.js';
import dailyProfitController from '../controllers/report/sales.report.controller.js';

const mongo = await MongoMemoryServer.create();

const makeResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

const createOrder = (orderId, { source, orderType, tableNumber = '', status = 'Completed', createdAt }) =>
  Order.create({
    order_id: orderId,
    user: 'Payment source test',
    source,
    orderType,
    tableNumber,
    status,
    items: [],
    grandTotal: 1000,
    totalBeforeDiscount: 1000,
    totalAfterDiscount: 1000,
    createdAt
  });

const createPayment = (orderId, amount, paidAt, overrides = {}) => Payment.create({
  order_id: orderId,
  method: 'QRIS',
  method_type: 'BTN',
  status: 'settlement',
  paymentType: 'Full',
  amount,
  paidAt,
  ...overrides
});

try {
  await mongoose.connect(mongo.getUri());

  const paidAt = new Date('2026-12-21T04:30:00.000Z');
  const oldOrderDate = new Date('2026-12-20T04:30:00.000Z');
  const reservationId = new mongoose.Types.ObjectId();

  await Promise.all([
    createOrder('SOURCE-RESERVATION', {
      source: 'Web',
      orderType: 'Reservation',
      tableNumber: 'T-1',
      status: 'Pending',
      createdAt: oldOrderDate
    }),
    createOrder('SOURCE-CASHIER', {
      source: 'Cashier',
      orderType: 'Dine-In',
      tableNumber: 'T-2'
    }),
    createOrder('SOURCE-TABLE', {
      source: 'App',
      orderType: 'Dine-In',
      tableNumber: 'T-3'
    }),
    createOrder('SOURCE-OTHER', {
      source: 'App',
      orderType: 'Pickup'
    })
  ]);
  await Order.updateOne(
    { order_id: 'SOURCE-RESERVATION' },
    { $set: { reservation: reservationId } }
  );

  await Promise.all([
    createPayment('SOURCE-RESERVATION', 300, paidAt, { paymentType: 'Down Payment' }),
    createPayment('SOURCE-CASHIER', 1000, paidAt),
    createPayment('SOURCE-TABLE', 500, paidAt),
    createPayment('SOURCE-OTHER', 200, paidAt),
    createPayment('SOURCE-CASHIER', 900, paidAt, { status: 'pending' }),
    createPayment('SOURCE-CASHIER', 50, paidAt, { isAdjustment: true })
  ]);

  const response = makeResponse();
  await dailyProfitController.getSalesSummary({
    query: { startDate: '2026-12-21', endDate: '2026-12-21' }
  }, response);

  assert.equal(response.statusCode, 200);
  const bySource = new Map(response.body.data.moneyInBySource.map((item) => [item.source, item]));
  assert.equal(bySource.get('reservation').amount, 300);
  assert.equal(bySource.get('cashier').amount, 1000);
  assert.equal(bySource.get('table').amount, 500);
  assert.equal(bySource.get('other').amount, 200);
  assert.equal(bySource.get('cashier').paymentCount, 1);
  assert.equal(bySource.get('cashier').orderCount, 1);
} finally {
  await mongoose.disconnect();
  await mongo.stop();
}
