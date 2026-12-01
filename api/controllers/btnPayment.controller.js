import crypto from 'crypto';
import btnQrisService from '../services/btnQris.service.js';
import { Order } from '../models/order.model.js';
// import OrderWeb from '../models/OrderWeb.model.js'; // Model ini tidak ada
import Payment from '../models/Payment.model.js';
import { normalizeBtnPartnerReferenceNo } from '../utils/btnQrisReference.js';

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

    if (!orderId || !amount) {
      return res.status(400).json({ success: false, message: 'orderId and amount are required' });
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
    const result = await btnQrisService.generateQR(partnerReferenceNo, amount);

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
            amount,
            rawResponse: result
          }
        });
      }

      // Keep the internal order reference separate from BTN's sanitized partner reference.
      const payment = new Payment({
        order_id: order.order_id,
        payment_code: partnerReferenceNo,
        transaction_id: result.referenceNo,
        method: 'BTN_QRIS',
        status: 'pending',
        paymentType: 'Full',
        amount: parseFloat(amount),
        totalAmount: parseFloat(amount),
        remainingAmount: parseFloat(amount),
        raw_response: result
      });
      await payment.save();

      // Update the order with payment reference so we know it's pending BTN QRIS
      await Order.findOneAndUpdate(
        { _id: order._id },
        {
          $set: {
            paymentStatus: 'pending',
            paymentMethod: 'BTN_QRIS',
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
          amount: amount,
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

    const result = await btnQrisService.queryPayment(partnerReferenceNo, referenceNo);

    // 00 - Success, 01 - Initiated, 02 - Paying, 03 - Pending, etc.
    if (result.responseCode && result.responseCode.startsWith('200')) {
      return res.status(200).json({
        success: true,
        status: result.latestTransactionStatus, // "00" is success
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
    console.error('Error querying BTN payment:', error);
    const btnError = error.response?.data;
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
