import mongoose from 'mongoose';
import Payment from '../models/Payment.model.js';
import { Order } from '../models/order.model.js';
import Reservation from '../models/Reservation.model.js';

const terminalStatuses = new Set([
  'settlement',
  'capture',
  'paid',
  'refund',
  'cancel',
  'expire',
  'deny'
]);

const transactionStatusMap = {
  '00': { payment: 'settlement', orderPayment: 'completed' },
  '04': { payment: 'refund', orderPayment: 'refunded' },
  '05': { payment: 'cancel', orderPayment: 'failed' },
  '06': { payment: 'cancel', orderPayment: 'failed' }
};

const mapStoredPaymentStatus = (status) => {
  const normalized = String(status || '').toLowerCase();
  if (['settlement', 'capture', 'paid'].includes(normalized)) {
    return { payment: normalized, orderPayment: 'completed' };
  }
  if (normalized === 'refund') return { payment: normalized, orderPayment: 'refunded' };
  if (['cancel', 'expire', 'deny'].includes(normalized)) {
    return { payment: normalized, orderPayment: 'failed' };
  }
  return null;
};

const isQrisPayment = (payment) => [
  'qris',
  'btn_qris',
  'midtrans',
  'midtrans_snap'
].includes(String(payment?.paymentMethod || '').trim().toLowerCase());

export async function syncBtnPaymentStatus(paymentId, transactionStatus, rawPayload = {}) {
  let mappedStatus = transactionStatusMap[String(transactionStatus || '')];
  if (!mappedStatus) return null;

  let payment = await Payment.findById(paymentId);
  if (!payment) return null;

  const currentStatus = String(payment.status || '').toLowerCase();
  const canRefundSettledPayment =
    currentStatus === 'settlement' && mappedStatus.payment === 'refund';
  if (terminalStatuses.has(currentStatus) && !canRefundSettledPayment) {
    if (currentStatus !== mappedStatus.payment) {
      mappedStatus = mapStoredPaymentStatus(currentStatus);
      if (!mappedStatus) return null;
    }
  }
  if (!terminalStatuses.has(currentStatus) || canRefundSettledPayment) {
    payment.status = mappedStatus.payment;
    if (mappedStatus.payment === 'settlement') payment.paidAt = new Date();
    payment.raw_response = {
      ...(payment.raw_response && typeof payment.raw_response === 'object'
        ? payment.raw_response
        : {}),
      [rawPayload.source === 'query' ? 'query_verified' : 'callback_payload']: rawPayload.data || rawPayload,
      status_synchronized_at: new Date()
    };
    await payment.save();
  }

  const paymentOrderId = String(payment.order_id || '');
  const orderFilter = mongoose.Types.ObjectId.isValid(paymentOrderId)
    ? { $or: [{ order_id: paymentOrderId }, { _id: paymentOrderId }] }
    : { order_id: paymentOrderId };
  const order = await Order.findOne(orderFilter);
  if (!order) return { payment, order: null };

  const paymentAmount = Number(payment.amount) || 0;
  const matchingSubPaymentIndex = (order.payments || []).findIndex((subPayment) =>
    isQrisPayment(subPayment) &&
    subPayment.status === 'pending' &&
    Math.abs((Number(subPayment.amount) || 0) - paymentAmount) < 1
  );
  const fallbackSubPaymentIndex = matchingSubPaymentIndex < 0
    ? (order.payments || []).findIndex((subPayment) =>
      isQrisPayment(subPayment) && subPayment.status === 'pending'
    )
    : matchingSubPaymentIndex;
  if (fallbackSubPaymentIndex >= 0) {
    const subPayment = order.payments[fallbackSubPaymentIndex];
    subPayment.status = mappedStatus.orderPayment;
    if (mappedStatus.orderPayment === 'completed') subPayment.processedAt = new Date();
  }

  const subPayments = order.payments || [];
  const totalPaid = subPayments
    .filter((subPayment) => subPayment.status === 'completed')
    .reduce((sum, subPayment) => sum + (Number(subPayment.amount) || 0), 0);
  if (subPayments.length && totalPaid >= Number(order.grandTotal || 0)) {
    order.paymentStatus = 'Settlement';
    order.status = 'Completed';
  } else if (totalPaid > 0) {
    order.paymentStatus = 'Partial';
  } else if (mappedStatus.orderPayment === 'failed' || mappedStatus.orderPayment === 'refunded') {
    order.paymentStatus = 'Failed';
    order.status = 'Canceled';
  } else {
    order.paymentStatus = 'Pending';
  }

  if (!subPayments.length) {
    if (mappedStatus.orderPayment === 'completed') {
      order.paymentStatus = paymentAmount >= Number(order.grandTotal || 0)
        ? 'Settlement'
        : 'Partial';
      if (order.paymentStatus === 'Settlement') order.status = 'Completed';
    } else if (mappedStatus.orderPayment === 'failed' || mappedStatus.orderPayment === 'refunded') {
      order.paymentStatus = 'Failed';
      order.status = 'Canceled';
    }
  }

  await order.save();
  if (mappedStatus.payment === 'settlement' && order.orderType === 'Reservation' && order.reservation) {
    await Reservation.updateOne(
      { _id: order.reservation, status: 'pending' },
      {
        $set: {
          status: 'confirmed',
          confirm_by: {
            employee_id: null,
            employee_name: 'System (BTN QRIS)',
            confirmed_at: new Date()
          }
        }
      }
    );
  }
  return { payment, order };
}
