import { io } from '../index.js';
import {
    clearCustomerDisplayState,
    getCustomerDisplayState,
    setCustomerDisplayQrisState,
    setCustomerDisplayState
} from '../services/customerDisplayState.service.js';

export const syncCart = async (req, res) => {
    try {
        const { deviceId, cartItems, grandTotal, subTotal, tax, discount } = req.body;

        if (!deviceId) {
            return res.status(400).json({ success: false, message: 'deviceId is required' });
        }

        const state = setCustomerDisplayState(deviceId, {
            cartItems: Array.isArray(cartItems) ? cartItems : [],
            grandTotal: Number(grandTotal) || 0,
            subTotal: Number(subTotal) || 0,
            tax: Number(tax) || 0,
            discount: Number(discount) || 0,
            status: 'ordering',
            qrString: null,
            amount: null,
            orderId: null,
            referenceNo: null,
            provider: null,
            expiresAt: null,
            message: ''
        });
        const roomName = `customer_display_${deviceId}`;
        io.to(roomName).emit('cart_updated', state);

        res.status(200).json({ success: true, message: 'Cart synced to customer display' });
    } catch (error) {
        console.error('Error syncing cart:', error);
        res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
};

export const showQris = async (req, res) => {
    try {
        const { deviceId, qrString, amount, orderId, referenceNo, provider } = req.body;

        if (!deviceId || !qrString) {
            return res.status(400).json({ success: false, message: 'deviceId and qrString are required' });
        }

        const state = setCustomerDisplayQrisState(deviceId, {
            qrString,
            amount: Number(amount) || 0,
            orderId: orderId || null,
            referenceNo: referenceNo || null,
            provider: provider || 'QRIS',
            message: ''
        });
        const roomName = `customer_display_${deviceId}`;
        io.to(roomName).emit('qris_generated', state);

        res.status(200).json({ success: true, message: 'QRIS displayed to customer' });
    } catch (error) {
        console.error('Error showing QRIS:', error);
        res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
};

export const clearDisplay = async (req, res) => {
    try {
        const { deviceId, message } = req.body;
        
        if (!deviceId) {
            return res.status(400).json({ success: false, message: 'deviceId is required' });
        }

        const state = clearCustomerDisplayState(
            deviceId,
            message || 'Terima kasih atas pesanan Anda'
        );
        const roomName = `customer_display_${deviceId}`;
        io.to(roomName).emit('display_cleared', state);

        res.status(200).json({ success: true, message: 'Display cleared' });
    } catch (error) {
        console.error('Error clearing display:', error);
        res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
};

export const getDisplayState = async (req, res) => {
    const { deviceId } = req.params;
    if (!deviceId) {
        return res.status(400).json({ success: false, message: 'deviceId is required' });
    }

    return res.status(200).json({
        success: true,
        data: getCustomerDisplayState(deviceId)
    });
};
