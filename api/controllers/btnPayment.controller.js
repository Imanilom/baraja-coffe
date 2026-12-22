import crypto from 'crypto';
import btnQrisService from '../services/btnQris.service.js';
import { Order } from '../models/order.model.js';
// import OrderWeb from '../models/OrderWeb.model.js'; // Model ini tidak ada
import Payment from '../models/Payment.model.js';
import { normalizeBtnPartnerReferenceNo } from '../utils/btnQrisReference.js';
import { getBtnQrisExpiryTime } from '../utils/btnQrisExpiry.js';
import { syncBtnPaymentStatus } from '../services/btnPaymentStatus.service.js';

const isBtnTransactionNotFound = (error) =>
  error?.response?.data?.responseCode === '4045101';

const pendingQueryResponse = (res, data = null) => res.status(200).json({
  success: true,
  status: 'PENDING',
  statusDesc: data?.responseMessage || 'Transaction not paid yet',
  data
});

async function findBtnPayment(orderId, partnerReferenceNo, referenceNo) {
  const btnPaymentMethods = {
    $or: [
      { method: 'BTN_QRIS' },
      { method: /^qris$/i, method_type: /btn/i }
    ]
  };
  const orderReferences = [
    { payment_code: partnerReferenceNo },
    { order_id: String(orderId) }
  ];
  if (referenceNo) {
    const referencePayment = await Payment.findOne({
      $and: [
        btnPaymentMethods,
        { transaction_id: referenceNo },
        { $or: orderReferences }
      ]
    });
    return referencePayment;
  }
  return Payment.findOne({
    $and: [
      btnPaymentMethods,
      { $or: orderReferences }
    ]
  }).sort({ createdAt: -1 });
}

export const generateBtnCallbackPartnerId = async (req, res) => {
  let partnerId;
  do {
    partnerId = crypto.randomUUID();
  } while (partnerId.toLowerCase() === process.env.BTN_API_KEY?.toLowerCase());

  return res.status(201).json({
    success: true,
    data: {
      partnerId,
      environmentVariable: 'BTN_CALLBACK_PARTNER_ID',
      note: 'Register this callback partner ID with BTN and set it as BTN_CALLBACK_PARTNER_ID. Keep BTN_API_KEY unchanged for Baraja requests to BTN.'
    }
  });
};

export const getBtnCallbackPartnerId = (req, res) => {
  const partnerId = process.env.BTN_CALLBACK_PARTNER_ID;
  if (!partnerId) {
    return res.status(503).json({
      success: false,
      message: 'BTN callback partner ID is not configured'
    });
  }

  return res.status(200).json({
    success: true,
    data: { partnerId }
  });
};

export const generateBtnQris = async (req, res) => {
  try {
    const { orderId, amount, testMode } = req.body;
    const amountValue = Number(amount);

    if (!orderId || !Number.isFinite(amountValue) || amountValue <= 0) {
      return res.status(400).json({
        success: false,
        message: 'orderId and a positive amount are required'
      });
    }

    let order;
    if (testMode !== true) {
      const OrderModel = Order;
      const orderIdValue = String(orderId);
      const orderFilter = /^[a-f\d]{24}$/i.test(orderIdValue)
        ? { $or: [{ _id: orderIdValue }, { order_id: orderIdValue }] }
        : { order_id: orderIdValue };
      order = await OrderModel.findOne(orderFilter).select('_id order_id');
      if (!order) {
        return res.status(404).json({
          success: false,
          message: 'Order not found for BTN QRIS payment'
        });
      }
    }

    let partnerReferenceNo;
    if (testMode === true) {
      const baseUrl = process.env.BTN_BASE_URL || 'https://devapi.btn.co.id';
      if (new URL(baseUrl).hostname !== 'devapi.btn.co.id') {
        return res.status(403).json({
          success: false,
          message: 'Test QR generation is only available with the BTN sandbox'
        });
      }

      if (typeof orderId !== 'string' || !/^TEST[A-Z0-9]{1,36}$/.test(orderId)) {
        return res.status(400).json({
          success: false,
          message: 'Test orderId must start with TEST and contain only uppercase letters and digits'
        });
      }
      partnerReferenceNo = orderId;
    } else {
      // Convert orderId to string in case it's ObjectId
      partnerReferenceNo = normalizeBtnPartnerReferenceNo(orderId);
      if (!partnerReferenceNo) {
        return res.status(400).json({
          success: false,
          message: 'orderId must contain at least one letter or digit'
        });
      }
    }

    // Call BTN Service to generate QR
    const result = await btnQrisService.generateQR(partnerReferenceNo, amountValue);

    // Note: The response usually contains qrContent, referenceNo, etc.
    // Example response structure from BTN (based on docs):
    // {
    //   "responseCode": "2004700",
    //   "responseMessage": "Request has been processed successfully",
    //   "referenceNo": "2020102977770000000009",
    //   "partnerReferenceNo": "2020102900000000000001",
    //   "qrContent": "00020101021226650013ID.CO.BTN...",
    //   ...
    // }

    if (result.responseCode && result.responseCode.startsWith('200')) {
      if (testMode === true) {
        return res.status(200).json({
          success: true,
          testMode: true,
          data: {
            qrString: result.qrContent,
            referenceNo: result.referenceNo,
            amount: amountValue,
            rawResponse: result
          }
        });
      }

      const expiryTime = getBtnQrisExpiryTime();

      // Keep the internal order reference separate from BTN's sanitized partner reference.
      const payment = await Payment.findOneAndUpdate(
        {
          order_id: order.order_id,
          method: 'BTN_QRIS',
          status: 'pending'
        },
        {
          $set: {
            payment_code: partnerReferenceNo,
            transaction_id: result.referenceNo,
            method_type: 'BTN',
            paymentType: 'Full',
            amount: amountValue,
            totalAmount: amountValue,
            remainingAmount: amountValue,
            expiry_time: expiryTime,
            raw_response: result
          },
          $setOnInsert: {
            order_id: order.order_id,
            method: 'BTN_QRIS',
            status: 'pending'
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // Update the order with payment reference so we know it's pending BTN QRIS
      await Order.findOneAndUpdate(
        { _id: order._id },
        {
          $set: {
            status: 'Pending',
            paymentStatus: 'Pending',
            paymentMethod: 'QRIS',
            'paymentDetails.referenceNo': result.referenceNo,
            'paymentDetails.qrContent': result.qrContent
          },
          $addToSet: { payment_ids: payment._id }
        },
        { new: true }
      );

      return res.status(200).json({
        success: true,
        data: {
          qrString: result.qrContent,
          referenceNo: result.referenceNo,
          amount: amountValue,
          expiry_time: expiryTime,
          rawResponse: result
        }
      });
    } else {
      return res.status(400).json({
        success: false,
        message: result.responseMessage || 'Failed to generate QRIS',
        data: result
      });
    }

  } catch (error) {
    console.error('Error generating BTN QRIS:', error);
    const btnError = error.response?.data;
    if (btnError) {
      return res.status(502).json({
        success: false,
        message: btnError.responseMessage || 'BTN QR generation failed',
        data: btnError
      });
    }
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const queryBtnPayment = async (req, res) => {
  try {
    const { orderId, referenceNo } = req.body;

    if (!orderId) {
      return res.status(400).json({ success: false, message: 'orderId is required' });
    }

    const partnerReferenceNo = normalizeBtnPartnerReferenceNo(orderId);
    if (!partnerReferenceNo) {
      return res.status(400).json({
        success: false,
        message: 'orderId must contain at least one letter or digit'
      });
    }

    let result;
    let queryReferenceNo = referenceNo || null;
    try {
      result = await btnQrisService.queryPayment(partnerReferenceNo, queryReferenceNo);
    } catch (error) {
      if (!isBtnTransactionNotFound(error) || !referenceNo) throw error;
      try {
        queryReferenceNo = null;
        result = await btnQrisService.queryPayment(partnerReferenceNo, null);
      } catch (retryError) {
        if (isBtnTransactionNotFound(retryError)) {
          return pendingQueryResponse(res, retryError.response?.data);
        }
        throw retryError;
      }
    }

    if (result?.responseCode === '4045101') {
      return pendingQueryResponse(res, result);
    }

    // 00 - Success, 01 - Initiated, 02 - Paying, 03 - Pending, etc.
    if (result.responseCode && result.responseCode.startsWith('200')) {
      const transactionStatus = String(result.latestTransactionStatus || '');
      if (['00', '04', '05', '06'].includes(transactionStatus)) {
        const payment = await findBtnPayment(orderId, partnerReferenceNo, queryReferenceNo);
        if (payment) {
          await syncBtnPaymentStatus(payment._id, transactionStatus, {
            source: 'query',
            data: result
          });
        }
      }
      return res.status(200).json({
        success: true,
        status: transactionStatus, // "00" is success
        statusDesc: result.transactionStatusDesc,
        data: result
      });
    } else {
      return res.status(400).json({
        success: false,
        message: result.responseMessage || 'Failed to query payment status',
        data: result
      });
    }
  } catch (error) {
    const btnError = error.response?.data;
    if (isBtnTransactionNotFound(error)) {
      return pendingQueryResponse(res, btnError);
    }
    console.error('Error querying BTN payment:', error);
    if (btnError) {
      return res.status(502).json({
        success: false,
        message: btnError.responseMessage || 'BTN payment status query failed',
        data: btnError
      });
    }
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const cancelBtnPayment = async (req, res) => {
  try {
    const { originalPartnerReferenceNo, amount, reason, generateTime, terminalId, originalReferenceNo } = req.body;

    if (!originalPartnerReferenceNo || !amount || !reason || !generateTime) {
      return res.status(400).json({ success: false, message: 'Missing required parameters' });
    }

    const partnerReferenceNo = normalizeBtnPartnerReferenceNo(originalPartnerReferenceNo);
    if (!partnerReferenceNo) {
      return res.status(400).json({
        success: false,
        message: 'originalPartnerReferenceNo is invalid'
      });
    }

    const result = await btnQrisService.cancelPayment(
      partnerReferenceNo,
      amount,
      reason,
      generateTime,
      terminalId,
      originalReferenceNo
    );

    if (result.responseCode && result.responseCode.startsWith('200')) {
      return res.status(200).json({ success: true, data: result });
    } else {
      return res.status(400).json({ success: false, message: result.responseMessage || 'Failed to cancel payment', data: result });
    }
  } catch (error) {
    console.error('Error canceling BTN payment:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const refundBtnPayment = async (req, res) => {
  try {
    const { originalPartnerReferenceNo, partnerRefundNo, refundAmount, reason, generateTime, terminalId, originalReferenceNo } = req.body;

    if (!originalPartnerReferenceNo || !partnerRefundNo || !refundAmount || !reason || !generateTime) {
      return res.status(400).json({ success: false, message: 'Missing required parameters' });
    }

    const partnerReferenceNo = normalizeBtnPartnerReferenceNo(originalPartnerReferenceNo);
    if (!partnerReferenceNo) {
      return res.status(400).json({
        success: false,
        message: 'originalPartnerReferenceNo is invalid'
      });
    }

    const result = await btnQrisService.refundPayment(
      partnerReferenceNo,
      partnerRefundNo.toString(),
      refundAmount,
      reason,
      generateTime,
      terminalId,
      originalReferenceNo
    );

    if (result.responseCode && result.responseCode.startsWith('200')) {
      return res.status(200).json({ success: true, data: result });
    } else {
      return res.status(400).json({ success: false, message: result.responseMessage || 'Failed to refund payment', data: result });
    }
  } catch (error) {
    console.error('Error refunding BTN payment:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};
