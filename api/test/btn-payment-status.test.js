import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Order } from '../models/order.model.js';
import Payment from '../models/Payment.model.js';
import Reservation from '../models/Reservation.model.js';
import btnQrisService from '../services/btnQris.service.js';
import { generateBtnQris, queryBtnPayment } from '../controllers/btnPayment.controller.js';
import { validateAndNormalizePaymentDetails } from '../utils/payment.utils.js';

const mongo = await MongoMemoryServer.create();
const originalGenerateQR = btnQrisService.generateQR;
const originalQueryPayment = btnQrisService.queryPayment;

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

const createCashierOrder = (orderId) => Order.create({
  order_id: orderId,
  user: 'Test Cashier',
  status: 'Waiting',
  payments: [{ paymentMethod: 'QRIS', amount: 100, status: 'pending' }],
  orderType: 'Take Away',
  grandTotal: 100,
  totalBeforeDiscount: 100,
  totalAfterDiscount: 100,
  source: 'Cashier',
  paymentMethod: 'QRIS'
});

const createBtnPayment = (orderId, paymentCode, transactionId) => Payment.create({
  order_id: orderId,
  payment_code: paymentCode,
  transaction_id: transactionId,
  method: 'BTN_QRIS',
  method_type: 'BTN',
  status: 'pending',
  paymentType: 'Full',
  amount: 100,
  totalAmount: 100,
  remainingAmount: 100
});

try {
  await mongoose.connect(mongo.getUri());

  const gatewayPayment = validateAndNormalizePaymentDetails({
    method: 'QRIS',
    provider: 'btn_qris',
    status: 'settlement',
    amount: 100
  }, false, 'Cashier');
  assert.equal(gatewayPayment.status, 'pending');
  assert.equal(gatewayPayment.method, 'QRIS');

  const splitPayments = validateAndNormalizePaymentDetails([
    { method: 'Cash', amount: 30 },
    { method: 'QRIS', provider: 'midtrans', amount: 60 },
    { method: 'Bank Transfer', amount: 10 }
  ], true, 'Cashier');
  assert.deepEqual(splitPayments.map((payment) => payment.status), ['settlement', 'pending', 'settlement']);
  assert.equal(splitPayments[2].method, 'Bank Transfer');
  assert.equal(validateAndNormalizePaymentDetails({
    method: 'Bank Transfer',
    amount: 100
  }, false, 'Cashier').method, 'Bank Transfer');

  const generatedOrderId = 'BTN-GENERATE-1';
  const generatedOrder = await createCashierOrder(generatedOrderId);
  const generationStartedAt = Date.now();
  btnQrisService.generateQR = async () => ({
    responseCode: '2004700',
    responseMessage: 'Success',
    referenceNo: 'BTN-REF-GENERATED',
    qrContent: 'qr-content'
  });
  const generateResponse = makeResponse();
  await generateBtnQris({
    body: { orderId: generatedOrderId, amount: 100 }
  }, generateResponse);
  assert.equal(generateResponse.statusCode, 200);
  const generatedPayment = await Payment.findOne({ order_id: generatedOrderId });
  const generatedOrderAfter = await Order.findById(generatedOrder._id);
  assert.equal(generatedPayment.status, 'pending');
  assert.equal(generatedPayment.method, 'BTN_QRIS');
  const expiryTime = Date.parse(generatedPayment.expiry_time);
  assert.ok(expiryTime >= generationStartedAt + 24 * 60 * 60 * 1000 - 1000);
  assert.ok(expiryTime <= Date.now() + 24 * 60 * 60 * 1000);
  assert.equal(generateResponse.body.data.expiry_time, generatedPayment.expiry_time);
  assert.equal(generatedOrderAfter.paymentMethod, 'QRIS');
  assert.equal(generatedOrderAfter.paymentStatus, 'Pending');
  assert.equal(generatedOrderAfter.status, 'Pending');

  const duplicateGenerateResponse = makeResponse();
  await generateBtnQris({
    body: { orderId: generatedOrderId, amount: 100 }
  }, duplicateGenerateResponse);
  assert.equal(duplicateGenerateResponse.statusCode, 200);
  assert.equal(await Payment.countDocuments({ order_id: generatedOrderId }), 1);

  const settledOrderId = 'BTN-QUERY-SUCCESS';
  const settledOrder = await createCashierOrder(settledOrderId);
  const settledPayment = await createBtnPayment(settledOrderId, 'BTNQUERYSUCCESS', 'BTN-REF-SUCCESS');
  btnQrisService.queryPayment = async () => ({
    responseCode: '2004700',
    latestTransactionStatus: '00',
    transactionStatusDesc: 'Success'
  });
  const settledResponse = makeResponse();
  await queryBtnPayment({
    body: { orderId: settledOrderId, referenceNo: 'BTN-REF-SUCCESS' }
  }, settledResponse);
  assert.equal(settledResponse.statusCode, 200);
  assert.equal((await Payment.findById(settledPayment._id)).status, 'settlement');
  const settledOrderAfter = await Order.findById(settledOrder._id);
  assert.equal(settledOrderAfter.paymentStatus, 'Settlement');
  assert.equal(settledOrderAfter.status, 'Completed');
  assert.equal(settledOrderAfter.payments[0].status, 'completed');

  const reservationId = new mongoose.Types.ObjectId();
  await Reservation.collection.insertOne({
    _id: reservationId,
    status: 'pending'
  });
  const reservationOrderId = 'BTN-RESERVATION-QUERY';
  const reservationOrder = await Order.create({
    order_id: reservationOrderId,
    user: 'Test Guest',
    status: 'Pending',
    payments: [{ paymentMethod: 'QRIS', amount: 100, status: 'pending' }],
    orderType: 'Reservation',
    grandTotal: 100,
    totalBeforeDiscount: 100,
    totalAfterDiscount: 100,
    source: 'Web',
    paymentMethod: 'QRIS',
    reservation: reservationId
  });
  const reservationPayment = await createBtnPayment(
    reservationOrderId,
    'BTNRESERVATIONQUERY',
    'BTN-REF-RESERVATION'
  );
  const reservationQueryResponse = makeResponse();
  await queryBtnPayment({
    body: { orderId: reservationOrderId, referenceNo: 'BTN-REF-RESERVATION' }
  }, reservationQueryResponse);
  assert.equal(reservationQueryResponse.statusCode, 200);
  assert.equal((await Reservation.findById(reservationId)).status, 'confirmed');
  assert.equal((await Payment.findById(reservationPayment._id)).status, 'settlement');
  assert.equal((await Order.findById(reservationOrder._id)).paymentStatus, 'Settlement');

  const failedOrderId = 'BTN-QUERY-FAILED';
  const failedOrder = await createCashierOrder(failedOrderId);
  const failedPayment = await createBtnPayment(failedOrderId, 'BTNQUERYFAILED', 'BTN-REF-FAILED');
  btnQrisService.queryPayment = async () => ({
    responseCode: '2004700',
    latestTransactionStatus: '06',
    transactionStatusDesc: 'Failed'
  });
  const failedResponse = makeResponse();
  await queryBtnPayment({ body: { orderId: failedOrderId } }, failedResponse);
  assert.equal(failedResponse.statusCode, 200);
  assert.equal((await Payment.findById(failedPayment._id)).status, 'cancel');
  const failedOrderAfter = await Order.findById(failedOrder._id);
  assert.equal(failedOrderAfter.paymentStatus, 'Failed');
  assert.equal(failedOrderAfter.status, 'Canceled');
  assert.equal(failedOrderAfter.payments[0].status, 'failed');

  const canceledOrderId = 'BTN-QUERY-CANCELED';
  const canceledOrder = await createCashierOrder(canceledOrderId);
  const canceledPayment = await createBtnPayment(canceledOrderId, 'BTNQUERYCANCELED', 'BTN-REF-CANCELED');
  btnQrisService.queryPayment = async () => ({
    responseCode: '2004700',
    latestTransactionStatus: '05',
    transactionStatusDesc: 'Canceled'
  });
  const canceledResponse = makeResponse();
  await queryBtnPayment({ body: { orderId: canceledOrderId } }, canceledResponse);
  assert.equal(canceledResponse.statusCode, 200);
  assert.equal((await Payment.findById(canceledPayment._id)).status, 'cancel');
  assert.equal((await Order.findById(canceledOrder._id)).payments[0].status, 'failed');

  const refundedOrderId = 'BTN-QUERY-REFUNDED';
  const refundedOrder = await createCashierOrder(refundedOrderId);
  const refundedPayment = await createBtnPayment(refundedOrderId, 'BTNQUERYREFUNDED', 'BTN-REF-REFUNDED');
  btnQrisService.queryPayment = async () => ({
    responseCode: '2004700',
    latestTransactionStatus: '04',
    transactionStatusDesc: 'Refunded'
  });
  const refundedResponse = makeResponse();
  await queryBtnPayment({ body: { orderId: refundedOrderId } }, refundedResponse);
  assert.equal(refundedResponse.statusCode, 200);
  assert.equal((await Payment.findById(refundedPayment._id)).status, 'refund');
  assert.equal((await Order.findById(refundedOrder._id)).payments[0].status, 'refunded');

  const mismatchedReferenceOrderId = 'BTN-QUERY-MISMATCH';
  await createCashierOrder(mismatchedReferenceOrderId);
  const mismatchedReferencePayment = await createBtnPayment(
    mismatchedReferenceOrderId,
    'BTNQUERYMISMATCH',
    'BTN-REF-ACTUAL'
  );
  btnQrisService.queryPayment = async () => ({
    responseCode: '2004700',
    latestTransactionStatus: '00',
    transactionStatusDesc: 'Success'
  });
  const mismatchedReferenceResponse = makeResponse();
  await queryBtnPayment({
    body: { orderId: mismatchedReferenceOrderId, referenceNo: 'BTN-REF-STALE' }
  }, mismatchedReferenceResponse);
  assert.equal(mismatchedReferenceResponse.statusCode, 200);
  assert.equal((await Payment.findById(mismatchedReferencePayment._id)).status, 'pending');

  const retryOrderId = 'BTN-QUERY-RETRY';
  const retryOrder = await createCashierOrder(retryOrderId);
  const retryPayment = await createBtnPayment(retryOrderId, 'BTNQUERYRETRY', 'BTN-REF-ACTUAL');
  let retryCount = 0;
  btnQrisService.queryPayment = async (_partnerReferenceNo, referenceNo) => {
    retryCount += 1;
    if (referenceNo) {
      const error = new Error('Transaction Not Found');
      error.response = { data: { responseCode: '4045101' } };
      throw error;
    }
    return {
      responseCode: '2004700',
      latestTransactionStatus: '00',
      transactionStatusDesc: 'Success'
    };
  };
  const retryResponse = makeResponse();
  await queryBtnPayment({
    body: { orderId: retryOrderId, referenceNo: 'BTN-REF-STALE' }
  }, retryResponse);
  assert.equal(retryCount, 2);
  assert.equal(retryResponse.statusCode, 200);
  assert.equal((await Payment.findById(retryPayment._id)).status, 'settlement');
  assert.equal((await Order.findById(retryOrder._id)).paymentStatus, 'Settlement');

  btnQrisService.queryPayment = async () => {
    const error = new Error('Transaction Not Found');
    error.response = {
      data: {
        responseCode: '4045101',
        responseMessage: 'Transaction Not Found'
      }
    };
    throw error;
  };
  const pendingResponse = makeResponse();
  await queryBtnPayment({
    body: { orderId: 'BTN-NOT-PAID', referenceNo: 'STALE-REFERENCE' }
  }, pendingResponse);
  assert.equal(pendingResponse.statusCode, 200);
  assert.equal(pendingResponse.body.status, 'PENDING');
} finally {
  btnQrisService.generateQR = originalGenerateQR;
  btnQrisService.queryPayment = originalQueryPayment;
  await mongoose.disconnect();
  await mongo.stop();
}

console.log('BTN payment status checks passed');
