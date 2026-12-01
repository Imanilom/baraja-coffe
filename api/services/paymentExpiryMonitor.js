import cron from 'node-cron';
import Payment from '../models/Payment.model.js';
import { Order } from '../models/order.model.js';
import { MenuItem } from '../models/MenuItem.model.js';
import MenuStock from '../models/modul_menu/MenuStock.model.js';
import Table from '../models/Table.model.js';
import Area from '../models/Area.model.js';
import Reservation from '../models/Reservation.model.js';
import mongoose from 'mongoose';

// Helper function untuk mendapatkan waktu WIB sekarang
// ✅ FIXED: Harus sama dengan order.model.js (manual +7 jam offset)
// Sebelumnya menggunakan toLocaleString() yang di server WIB menghasilkan waktu UTC sebenarnya,
// menyebabkan mismatch 7 jam dengan createdAtWIB yang disimpan di database.
const getWIBNow = () => {
    const now = new Date();
    return new Date(now.getTime() + (7 * 60 * 60 * 1000));
};

// Logger dengan level
const log = {
    info: (msg) => console.log(`ℹ️  [INFO] ${msg}`),
    success: (msg) => console.log(`✅ [SUCCESS] ${msg}`),
    warning: (msg) => console.log(`⚠️  [WARNING] ${msg}`),
    error: (msg, err) => console.error(`❌ [ERROR] ${msg}`, err || ''),
    debug: (msg) => console.log(`🔍 [DEBUG] ${msg}`)
};

/**
 * ✅ FIXED: Rollback stock untuk expired payment dengan tracking
 * Tambahkan flag stockRolledBack di order untuk prevent double rollback
 */
const rollbackStockForExpiredPayment = async (order, session = null) => {
    log.info(`Rolling back stock for expired payment - Order: ${order.order_id}`);

    try {
        // ✅ CRITICAL FIX: Cek apakah stock sudah pernah di-rollback
        if (order.stockRolledBack === true) {
            log.warning(`Stock already rolled back for order ${order.order_id}, skipping...`);
            return { alreadyRolledBack: true, success: true };
        }

        const rollbackResults = [];

        for (const item of order.items) {
            if (!item.menuItem) continue;

            try {
                // Rollback MenuStock
                const menuStock = await MenuStock.findOne({ menuItemId: item.menuItem })
                    .session(session);

                if (menuStock) {
                    const updateData = {
                        $inc: {
                            currentStock: item.quantity
                        }
                    };

                    // Tentukan apakah manual atau calculated stock
                    if (menuStock.manualStock !== null) {
                        updateData.$inc.manualStock = item.quantity;
                    } else {
                        updateData.$inc.calculatedStock = item.quantity;
                    }

                    await MenuStock.findByIdAndUpdate(menuStock._id, updateData, { session });
                    log.success(`Rolled back ${item.quantity} units to MenuStock for item ${item.menuItem}`);
                }

                // Rollback MenuItem availableStock
                const menuItem = await MenuItem.findByIdAndUpdate(
                    item.menuItem,
                    { $inc: { availableStock: item.quantity } },
                    { new: true, session }
                );

                if (menuItem) {
                    // Re-activate item jika stock sekarang > 0
                    if (menuItem.availableStock > 0 && !menuItem.isActive) {
                        await MenuItem.findByIdAndUpdate(
                            item.menuItem,
                            { isActive: true },
                            { session }
                        );
                        log.success(`Auto-reactivated menu item: ${menuItem.name}`);
                    }

                    rollbackResults.push({
                        menuItemId: item.menuItem,
                        name: menuItem.name,
                        quantity: item.quantity,
                        success: true
                    });
                }
            } catch (itemError) {
                log.error(`Failed to rollback item ${item.menuItem}:`, itemError.message);
                rollbackResults.push({
                    menuItemId: item.menuItem,
                    quantity: item.quantity,
                    success: false,
                    error: itemError.message
                });
            }
        }

        // ✅ CRITICAL: Tandai order bahwa stock sudah di-rollback
        await Order.findByIdAndUpdate(
            order._id,
            {
                stockRolledBack: true,
                stockRollbackAt: getWIBNow(),
                stockRollbackDetails: rollbackResults
            },
            { session }
        );

        log.success(`Stock rollback completed and marked for order ${order.order_id}`);
        return { success: true, results: rollbackResults };

    } catch (error) {
        log.error(`Failed to rollback stock for order ${order.order_id}:`, error.message);
        return { success: false, error: error.message };
    }
};

/**
 * ✅ FIXED: Bebaskan meja dengan retry mechanism
 */
const releaseTableForCanceledOrder = async (order, session = null, retryCount = 0) => {
    const MAX_RETRIES = 3;

    try {
        // Hanya untuk Dine-In dan Reservation
        if ((order.orderType !== 'Dine-In' && order.orderType !== 'Reservation') || !order.tableNumber || !order.outlet) {
            log.debug(`Skip table release: Order ${order.order_id} (type: ${order.orderType})`);
            return { skipped: true };
        }

        // ✅ CRITICAL FIX: Cek apakah table sudah pernah di-release untuk order ini
        if (order.tableReleased === true) {
            log.warning(`Table already released for order ${order.order_id}, skipping...`);
            return { alreadyReleased: true, success: true };
        }

        log.info(`Releasing table ${order.tableNumber} for order ${order.order_id}`);

        // Cari area berdasarkan outlet
        const areas = await Area.find({ outlet_id: order.outlet })
            .select('_id')
            .session(session)
            .lean();

        const areaIds = areas.map(area => area._id);

        if (areaIds.length === 0) {
            log.warning(`No areas found for outlet ${order.outlet}`);
            return { success: false, reason: 'No areas found' };
        }

        // Format table_number
        const cleanTableNumber = order.tableNumber
            .toUpperCase()
            .trim()
            .replace(/[^A-Z0-9-_]/g, ''); // Allow dash and underscore

        log.debug(`Searching table: ${cleanTableNumber} in ${areaIds.length} areas`);

        const table = await Table.findOne({
            table_number: cleanTableNumber,
            area_id: { $in: areaIds },
            is_active: true
        }).session(session);

        if (!table) {
            log.warning(`Table not found: ${cleanTableNumber} in outlet ${order.outlet}`);
            return { success: false, reason: 'Table not found' };
        }

        log.info(`Table found: ${table.table_number} (current status: ${table.status})`);

        const oldStatus = table.status;

        // Update table status
        const updateQuery = {
            status: 'available',
            is_available: true,
            updatedAt: getWIBNow()
        };

        // Add to status history
        if (!table.statusHistory) {
            table.statusHistory = [];
        }

        table.statusHistory.push({
            fromStatus: oldStatus,
            toStatus: 'available',
            updatedBy: 'System Auto-Release',
            notes: `Table auto-released due to order cancellation - Order: ${order.order_id}`,
            updatedAt: getWIBNow()
        });

        updateQuery.statusHistory = table.statusHistory;

        const result = await Table.findByIdAndUpdate(
            table._id,
            updateQuery,
            { session, new: true }
        );

        if (result) {
            // ✅ CRITICAL: Tandai order bahwa table sudah di-release
            await Order.findByIdAndUpdate(
                order._id,
                {
                    tableReleased: true,
                    tableReleasedAt: getWIBNow()
                },
                { session }
            );

            log.success(`Table ${result.table_number} released: ${oldStatus} → available`);
            return { success: true, table: result.table_number };
        } else {
            throw new Error(`Failed to update table ${table.table_number}`);
        }

    } catch (error) {
        log.error(`Error releasing table for order ${order.order_id}:`, error.message);

        // Retry mechanism
        if (retryCount < MAX_RETRIES) {
            log.info(`Retrying table release (${retryCount + 1}/${MAX_RETRIES})...`);
            await new Promise(resolve => setTimeout(resolve, 1000 * (retryCount + 1))); // Exponential backoff
            return releaseTableForCanceledOrder(order, session, retryCount + 1);
        }

        return { success: false, error: error.message, retriesExhausted: true };
    }
};

/**
 * Auto-complete paid OnProcess and Waiting orders before the WIB cutoff.
 */
const autoCompleteExpiredOnProcessOrders = async (customCutoffWIB = null) => {
    try {
        const now = getWIBNow();
        const cutoffTime = customCutoffWIB || new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
        );
        const eligibleStatuses = ['OnProcess', 'Waiting'];

        log.info(`Checking for paid OnProcess/Waiting orders before ${cutoffTime.toISOString()}...`);

        const candidateOrders = await Order.find({
            status: { $in: eligibleStatuses },
            createdAtWIB: { $lt: cutoffTime },
            openBillStatus: { $ne: 'active' }
        })
            .select('_id order_id status paymentStatus splitPaymentStatus')
            .lean();

        if (candidateOrders.length === 0) {
            log.success('No expired OnProcess/Waiting orders found');
            return { completedCount: 0, totalFound: 0 };
        }

        const candidateOrderIds = candidateOrders.map((order) => order.order_id).filter(Boolean);
        const paidOrderIds = candidateOrderIds.length
            ? await Payment.distinct('order_id', {
                order_id: { $in: candidateOrderIds },
                status: { $in: ['settlement', 'paid', 'capture', 'success'] }
            })
            : [];
        const paidOrderIdSet = new Set(paidOrderIds);
        const paidStatuses = new Set(['settlement', 'paid', 'capture', 'success']);
        const paidSplitStatuses = new Set(['completed', 'overpaid']);
        const ordersToComplete = candidateOrders.filter((order) => (
            paidOrderIdSet.has(order.order_id) ||
            paidStatuses.has(String(order.paymentStatus || '').toLowerCase()) ||
            paidSplitStatuses.has(String(order.splitPaymentStatus || '').toLowerCase())
        ));

        if (ordersToComplete.length === 0) {
            log.info(`Found ${candidateOrders.length} candidates, but none are paid yet.`);
            return { completedCount: 0, totalFound: candidateOrders.length };
        }

        const completedAt = getWIBNow();
        const orderIds = ordersToComplete.map((order) => order._id);

        const result = await Order.updateMany(
            {
                _id: { $in: orderIds },
                status: { $in: eligibleStatuses },
                createdAtWIB: { $lt: cutoffTime },
                openBillStatus: { $ne: 'active' }
            },
            {
                $set: {
                    status: 'Completed',
                    updatedAtWIB: completedAt,
                    cancellationReason: null,
                    autoCompletedAt: completedAt,
                    autoCompletedReason: 'Auto-completed paid OnProcess/Waiting order'
                }
            }
        );

        if (global.io) global.io.emit('refresh_workstation_data');

        log.success(`Completed ${result.modifiedCount} paid OnProcess/Waiting orders`);
        return { completedCount: result.modifiedCount, totalFound: ordersToComplete.length };

    } catch (error) {
        log.error('Error in autoCompleteExpiredOnProcessOrders:', error.message);
        return { error: error.message };
    }
};

/**
 * ✅ Auto-complete Workstation orders yang sudah lebih dari 2 jam (stuck)
 */
const autoCompleteWorkstationOrders = async () => {
    try {
        const now = getWIBNow();
        const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

        log.info(`Checking for workstation orders older than 2 hours...`);

        // Cari order yang memiliki item dengan kitchenStatus belum served
        // dan order tersebut dibuat lebih dari 2 jam yang lalu
        const pendingWorkstationOrders = await Order.find({
            "items.kitchenStatus": { $in: ['pending', 'printed', 'cooking', 'ready'] },
            createdAtWIB: { $lt: twoHoursAgo },
            status: { $ne: 'Canceled' } // Skip yang sudah dibatalkan
        }).lean();

        if (pendingWorkstationOrders.length === 0) {
            log.success(`No pending workstation orders found`);
            return { completedCount: 0, totalFound: 0 };
        }

        log.info(`Found ${pendingWorkstationOrders.length} orders with pending workstation items older than 2 hours`);

        const orderIds = pendingWorkstationOrders.map(order => order._id);

        // Update semua item yang masih stuck di workstation menjadi served
        const result = await Order.updateMany(
            { _id: { $in: orderIds } },
            {
                $set: {
                    "items.$[elem].kitchenStatus": "served",
                    "items.$[elem].isPrinted": true,
                    "items.$[elem].printedAt": getWIBNow(),
                    updatedAtWIB: getWIBNow()
                }
            },
            {
                arrayFilters: [{ "elem.kitchenStatus": { $in: ['pending', 'printed', 'cooking', 'ready'] } }]
            }
        );

        const eligibleOrders = pendingWorkstationOrders.filter((order) => (
            ['OnProcess', 'Waiting'].includes(order.status) &&
            order.openBillStatus !== 'active' &&
            order.order_id
        ));
        const paidWorkstationOrderIds = eligibleOrders.length
            ? await Payment.distinct('order_id', {
                order_id: { $in: eligibleOrders.map((order) => order.order_id) },
                status: { $in: ['settlement', 'paid', 'capture', 'success'] }
            })
            : [];
        const paidWorkstationOrderIdSet = new Set(paidWorkstationOrderIds);
        const readyToCompleteIds = eligibleOrders
            .filter((order) => (
                paidWorkstationOrderIdSet.has(order.order_id) ||
                ['settlement', 'paid', 'capture', 'success']
                    .includes(String(order.paymentStatus || '').toLowerCase()) ||
                ['completed', 'overpaid']
                    .includes(String(order.splitPaymentStatus || '').toLowerCase())
            ))
            .map((order) => order._id);

        let completedOrdersCount = 0;
        if (readyToCompleteIds.length > 0) {
            const completedAt = getWIBNow();
            const completedOrders = await Order.updateMany(
                {
                    _id: { $in: readyToCompleteIds },
                    status: { $in: ['OnProcess', 'Waiting'] },
                    openBillStatus: { $ne: 'active' }
                },
                {
                    $set: {
                        status: 'Completed',
                        updatedAtWIB: completedAt,
                        autoCompletedAt: completedAt,
                        autoCompletedReason: 'Auto-completed after 2h workstation timeout (paid)'
                    }
                }
            );
            completedOrdersCount = completedOrders.modifiedCount;
            log.success(`Auto-completed ${completedOrdersCount} paid orders after workstation 2h timeout`);
        }

        // Emit refresh event if io is available in global
        if (global.io) {
            global.io.emit('refresh_workstation_data');
        }

        log.success(`Auto-completed workstation items in ${result.modifiedCount} orders`);
        return {
            completedCount: result.modifiedCount,
            ordersCompletedCount: completedOrdersCount,
            totalFound: pendingWorkstationOrders.length
        };

    } catch (error) {
        log.error('Error in autoCompleteWorkstationOrders:', error.message);
        return { error: error.message };
    }
};


/**
 * ✅ Auto-activate Reserved orders 30 menit sebelum waktu target
 * Prioritas waktu target:
 * 1. food_serving_time (jika ada)
 * 2. reservation_date + reservation_time (fallback)
 */
const autoActivateReservedOrders = async () => {
    try {
        const now = getWIBNow();
        log.info(`[${now.toISOString()}] Checking for Reserved orders to activate...`);

        // Cari semua order dengan status Reserved dan tipe Reservation
        // ✅ IMPORTANT: Populate items.menuItem untuk data print yang lengkap
        const reservedOrders = await Order.find({
            status: 'Reserved',
            orderType: 'Reservation',
            reservation: { $exists: true, $ne: null }
        })
            .populate('reservation')
            .populate({
                path: 'items.menuItem',
                select: 'name price category mainCategory workstation imageURL'
            });

        if (reservedOrders.length === 0) {
            log.debug('No Reserved orders found for activation check');
            return { activatedCount: 0, totalFound: 0, skipped: 0 };
        }

        log.info(`Found ${reservedOrders.length} Reserved orders to check`);

        let activatedCount = 0;
        let skippedCount = 0;
        const activatedOrders = [];

        for (const order of reservedOrders) {
            try {
                const reservation = order.reservation;

                if (!reservation) {
                    log.warning(`Order ${order.order_id} has no reservation data, skipping...`);
                    skippedCount++;
                    continue;
                }

                // Tentukan waktu target (prioritas: food_serving_time)
                let targetTime;
                let targetSource = '';

                if (reservation.food_serving_time) {
                    // Prioritas 1: food_serving_time (sudah Date object)
                    targetTime = new Date(reservation.food_serving_time);
                    targetSource = 'food_serving_time';
                } else if (reservation.reservation_date && reservation.reservation_time) {
                    // Fallback: reservation_date + reservation_time
                    const resDate = new Date(reservation.reservation_date);
                    const [hours, minutes] = (reservation.reservation_time || '00:00').split(':');
                    resDate.setHours(parseInt(hours, 10), parseInt(minutes, 10), 0, 0);
                    targetTime = resDate;
                    targetSource = 'reservation_time';
                } else {
                    log.warning(`Order ${order.order_id} has no valid target time, skipping...`);
                    skippedCount++;
                    continue;
                }

                // Hitung waktu aktivasi (30 menit sebelum target)
                const activationTime = new Date(targetTime.getTime() - 30 * 60 * 1000);

                log.debug(`Order ${order.order_id}: Target=${targetTime.toISOString()} (${targetSource}), Activation=${activationTime.toISOString()}, Now=${now.toISOString()}`);

                // Jika sudah waktunya aktivasi (now >= activationTime)
                if (now >= activationTime) {
                    // Update order status ke OnProcess
                    order.status = 'OnProcess';
                    order.updatedAtWIB = now;

                    // Tambahkan note
                    const activationNote = `\n[${now.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}] Auto-activated: 30 menit sebelum ${targetSource} (${targetTime.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })})`;
                    order.notes = (order.notes || '') + activationNote;

                    await order.save();

                    activatedCount++;
                    activatedOrders.push({
                        orderId: order.order_id,
                        targetTime: targetTime.toISOString(),
                        targetSource,
                        activatedAt: now.toISOString()
                    });

                    log.success(`✅ Order ${order.order_id} activated: Reserved → OnProcess (${targetSource}: ${targetTime.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })})`);

                    // Emit socket event jika tersedia
                    if (typeof global.io !== 'undefined' && global.io) {
                        global.io.to('cashier_room').emit('order_status_updated', {
                            orderId: order._id,
                            order_id: order.order_id,
                            status: 'OnProcess',
                            updatedBy: 'System Auto-Activate',
                            timestamp: now
                        });

                        global.io.to('gro_room').emit('order_status_updated', {
                            orderId: order._id,
                            order_id: order.order_id,
                            status: 'OnProcess',
                            updatedBy: 'System Auto-Activate',
                            timestamp: now
                        });

                        global.io.to('kitchen_room').emit('order_status_updated', {
                            orderId: order._id,
                            order_id: order.order_id,
                            status: 'OnProcess',
                            updatedBy: 'System Auto-Activate',
                            timestamp: now
                        });

                        // 🖨️ TRIGGER IMMEDIATE PRINT untuk kitchen/bar
                        log.info(`🖨️ Triggering immediate print for activated order ${order.order_id}...`);

                        // Map order items untuk print
                        const orderItems = order.items.map(item => ({
                            menuItem: item.menuItem?._id || item.menuItem,
                            name: item.menuItem?.name || item.name || 'Unknown Item',
                            quantity: item.quantity || 1,
                            price: item.menuItem?.price || item.price || 0,
                            category: item.menuItem?.category || item.category || '',
                            mainCategory: item.menuItem?.mainCategory || item.mainCategory || '',
                            workstation: item.menuItem?.workstation || item.workstation || 'kitchen',
                            notes: item.notes || '',
                            addons: item.addons || [],
                            toppings: item.toppings || []
                        }));

                        // Trigger immediate print
                        try {
                            const { triggerImmediatePrint } = await import('../helpers/broadcast.helper.js');
                            await triggerImmediatePrint({
                                orderId: order.order_id,
                                tableNumber: order.tableNumber,
                                outletId: order.outlet,
                                source: 'Reservation Auto-Activate',
                                isAppOrder: false,
                                isWebOrder: false,
                                orderData: {
                                    items: orderItems,
                                    orderType: order.orderType,
                                    paymentMethod: order.paymentMethod || 'Cash'
                                }
                            });
                            log.success(`🖨️ Print triggered for order ${order.order_id}`);
                        } catch (printError) {
                            log.error(`Failed to trigger print for order ${order.order_id}:`, printError.message);
                        }
                    }
                } else {
                    log.debug(`Order ${order.order_id} not yet ready for activation. Will activate at ${activationTime.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`);
                    skippedCount++;
                }

            } catch (orderError) {
                log.error(`Error processing order ${order.order_id}:`, orderError.message);
                skippedCount++;
            }
        }

        log.success(`Auto-activate completed: ${activatedCount} activated, ${skippedCount} skipped, ${reservedOrders.length} total checked`);

        return {
            activatedCount,
            totalFound: reservedOrders.length,
            skipped: skippedCount,
            activatedOrders
        };

    } catch (error) {
        log.error('Error in autoActivateReservedOrders:', error.message);
        return { error: error.message };
    }
};

/**
 * ✅ Cleanup orphaned payments
 */
const cleanupOrphanedPayments = async () => {
    try {
        log.info('Cleaning up orphaned payments...');
        const protectedStatuses = [
            'orphaned',
            'settlement',
            'paid',
            'capture',
            'success',
            'Settlement',
            'Paid',
            'Capture',
            'Success',
            'SETTLEMENT',
            'PAID',
            'CAPTURE',
            'SUCCESS'
        ];
        const BATCH_SIZE = 500;
        const cursor = Payment.aggregate([
            {
                $match: {
                    order_id: { $exists: true, $nin: ['', null] },
                    status: { $nin: protectedStatuses }
                }
            },
            {
                $lookup: {
                    from: Order.collection.name,
                    localField: 'order_id',
                    foreignField: 'order_id',
                    as: 'matchingOrders'
                }
            },
            { $match: { matchingOrders: { $eq: [] } } },
            { $project: { _id: 1 } }
        ]).allowDiskUse(true).cursor({ batchSize: BATCH_SIZE });

        let batchIds = [];
        let cleanedCount = 0;
        const flushBatch = async () => {
            if (batchIds.length === 0) return;
            const result = await Payment.updateMany(
                {
                    _id: { $in: batchIds },
                    status: { $nin: protectedStatuses },
                    order_id: { $exists: true, $nin: ['', null] }
                },
                {
                    $set: {
                        status: 'orphaned',
                        notes: 'Order tidak ditemukan - payment di-mark as orphaned',
                        orphanedAt: getWIBNow()
                    }
                }
            );
            cleanedCount += result.modifiedCount;
            batchIds = [];
        };

        for await (const payment of cursor) {
            batchIds.push(payment._id);
            if (batchIds.length >= BATCH_SIZE) await flushBatch();
        }
        await flushBatch();

        log.success(`Marked ${cleanedCount} orphaned payments`);
        return { cleanedCount };

    } catch (error) {
        log.error('Error in cleanupOrphanedPayments:', error.message);
        return { error: error.message };
    }
};

/**
 * ✅ FIXED: Monitor expired payments dengan batch processing dan prevent double processing
 */
/**
 * ✅ FIXED: Monitor expired payments dengan batch processing dan prevent double processing
 * ✅ PERBAIKAN: Exclude Reservation orders dari auto-cancel
 */
const monitorExpiredPayments = async () => {
    let session;

    try {
        session = await mongoose.startSession();
        const now = new Date();

        log.info('Starting payment expiry monitor...');

        // ✅ FIX: Tambahkan filter untuk exclude payment yang sudah diproses DAN exclude reservasi
        const expiredPayments = await Payment.find({
            status: 'pending', // Hanya pending, karena expire sudah diproses
            expiry_time: { $exists: true, $ne: null },
            processedExpiry: { $ne: true } // ✅ NEW: Skip yang sudah diproses
        }).lean();

        if (expiredPayments.length === 0) {
            log.success(`No expired payments to process`);
            return {
                processedCount: 0,
                skippedCount: 0,
                errorCount: 0,
                totalChecked: 0
            };
        }

        log.info(`Found ${expiredPayments.length} pending payments to check for expiry`);

        let processedCount = 0;
        let skippedCount = 0;
        let errorCount = 0;
        let reservationSkippedCount = 0;

        // ✅ IMPROVEMENT: Process in batches untuk avoid memory issue
        const BATCH_SIZE = 10;
        for (let i = 0; i < expiredPayments.length; i += BATCH_SIZE) {
            const batch = expiredPayments.slice(i, i + BATCH_SIZE);

            await Promise.all(batch.map(async (payment) => {
                try {
                    // Parse expiry_time
                    let expiryDate;
                    if (typeof payment.expiry_time === 'string') {
                        expiryDate = new Date(payment.expiry_time.replace(' ', 'T'));
                    } else {
                        expiryDate = new Date(payment.expiry_time);
                    }

                    // Cek apakah sudah expired
                    if (expiryDate > now) {
                        skippedCount++;
                        return;
                    }

                    log.info(`Payment expired - Code: ${payment.payment_code}, Order: ${payment.order_id}`);

                    // Start transaction untuk order ini
                    await session.withTransaction(async () => {
                        // ✅ CRITICAL: Update payment dengan flag processedExpiry
                        await Payment.findByIdAndUpdate(
                            payment._id,
                            {
                                status: 'expire',
                                processedExpiry: true, // ✅ NEW: Tandai sudah diproses
                                expiredAt: getWIBNow()
                            },
                            { session }
                        );

                        // Cari order terkait
                        const order = await Order.findOne({ order_id: payment.order_id })
                            .populate('items.menuItem')
                            .session(session);

                        if (!order) {
                            log.warning(`Order not found: ${payment.order_id} - marking payment as orphaned`);

                            await Payment.findByIdAndUpdate(
                                payment._id,
                                {
                                    status: 'orphaned',
                                    notes: 'Order tidak ditemukan saat processing expired payment',
                                    orphanedAt: getWIBNow()
                                },
                                { session }
                            );

                            skippedCount++;
                            return;
                        }

                        // ✅ CRITICAL FIX: Skip reservasi - tidak boleh di-expire
                        if (order.orderType === 'Reservation') {
                            log.warning(`Skipping reservation order ${order.order_id} - reservations should not expire`);
                            skippedCount++;
                            return;
                        }

                        // Cek apakah ada payment lain yang sudah settlement
                        const hasSettledPayment = await Payment.findOne({
                            order_id: payment.order_id,
                            status: 'settlement'
                        }).session(session).lean();

                        if (hasSettledPayment) {
                            log.info(`Order ${payment.order_id} has settled payment, skipping cancellation`);
                            skippedCount++;
                            return;
                        }

                        // ✅ Rollback stock dengan tracking
                        const stockRollback = await rollbackStockForExpiredPayment(order, session);

                        if (stockRollback.alreadyRolledBack) {
                            log.info(`Stock already rolled back for order ${order.order_id}`);
                        } else if (stockRollback.success) {
                            log.success(`Stock rollback successful for order ${order.order_id}`);
                        } else {
                            log.error(`Stock rollback failed for order ${order.order_id}`);
                        }

                        // ✅ Release table dengan tracking
                        const tableRelease = await releaseTableForCanceledOrder(order, session);

                        if (tableRelease.alreadyReleased) {
                            log.info(`Table already released for order ${order.order_id}`);
                        } else if (tableRelease.success) {
                            log.success(`Table released for order ${order.order_id}`);
                        }

                        // Tentukan apakah order harus di-cancel
                        let shouldCancelOrder = true;

                        if (payment.paymentType === 'Down Payment' || payment.paymentType === 'Final Payment') {
                            const otherPendingPayments = await Payment.findOne({
                                order_id: payment.order_id,
                                _id: { $ne: payment._id },
                                status: 'pending'
                            }).session(session).lean();

                            if (otherPendingPayments) {
                                shouldCancelOrder = false;
                                log.info(`Order ${payment.order_id} has other pending payments, not canceling`);
                            }
                        }

                        if (shouldCancelOrder) {
                            await Order.findByIdAndUpdate(
                                order._id,
                                {
                                    status: 'Canceled',
                                    updatedAtWIB: getWIBNow(),
                                    cancellationReason: `Payment expired at ${expiryDate.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`,
                                    canceledBySystem: true,
                                    canceledAt: getWIBNow()
                                },
                                { session }
                            );

                            log.success(`Order ${order.order_id} auto-canceled due to payment expiry`);
                        }

                        processedCount++;
                    });

                } catch (error) {
                    errorCount++;
                    log.error(`Error processing payment ${payment.payment_code}:`, error.message);
                }
            }));
        }

        log.info(`\n📊 Payment Expiry Monitor Summary:`);
        log.success(`Processed: ${processedCount}`);
        log.info(`Skipped: ${skippedCount} (non-expired)`);
        log.info(`Reservation orders skipped: ${reservationSkippedCount}`);
        log.error(`Errors: ${errorCount}`);
        log.info(`Total Checked: ${expiredPayments.length}`);

        return {
            processedCount,
            skippedCount,
            reservationSkippedCount,
            errorCount,
            totalChecked: expiredPayments.length
        };

    } catch (error) {
        log.error('Error in monitorExpiredPayments:', error.message);
        return { error: error.message };
    } finally {
        if (session) {
            await session.endSession();
        }
    }
};
/**
 * ✅ Setup cron job untuk monitoring
 */
export const setupPaymentExpiryMonitor = () => {
    log.info('🚀 Setting up payment expiry monitoring system...\n');

    // Payment expiry check - setiap 5 menit
    cron.schedule('*/5 * * * *', async () => {
        log.info(`[${getWIBNow().toISOString()}] Running payment expiry monitor...`);
        await monitorExpiredPayments();
    });
    log.success('Payment expiry monitor started - Running every 5 minutes');

    // Auto-complete paid orders that were created before today's WIB date boundary.
    cron.schedule('0 0 * * *', async () => {
        log.info(`[${getWIBNow().toISOString()}] Running midnight auto-complete for paid orders...`);
        await autoCompleteExpiredOnProcessOrders();
    }, {
        timezone: 'Asia/Jakarta'
    });
    log.success('Paid order midnight auto-complete monitor started - Running daily at 00:00 WIB');

    // Catch paid orders from the late-night shift after the outlet closes.
    cron.schedule('30 3 * * *', async () => {
        const nowWIB = getWIBNow();
        log.info(`[${nowWIB.toISOString()}] Running after-close auto-complete for paid orders...`);
        await autoCompleteExpiredOnProcessOrders(nowWIB);
    }, {
        timezone: 'Asia/Jakarta'
    });
    log.success('Paid order after-close auto-complete monitor started - Running daily at 03:30 WIB');

    // Auto-complete Workstation items - setiap jam (menit ke 0)
    cron.schedule('0 * * * *', async () => {
        log.info(`[${getWIBNow().toISOString()}] Running auto-complete for workstation items...`);
        await autoCompleteWorkstationOrders();
    });
    log.success('Workstation auto-complete monitor started - Running every hour');

    // Cleanup orphaned payments - setiap hari jam 02:00 WIB
    cron.schedule('0 2 * * *', async () => {
        log.info(`[${getWIBNow().toISOString()}] Running orphaned payments cleanup...`);
        await cleanupOrphanedPayments();
    }, {
        timezone: 'Asia/Jakarta'
    });
    log.success('Orphaned payments cleanup started - Running daily at 02:00 WIB\n');

    // ✅ NEW: Auto-activate Reserved orders - setiap 1 menit
    cron.schedule('* * * * *', async () => {
        log.info(`[${getWIBNow().toISOString()}] Running auto-activate for Reserved orders...`);
        await autoActivateReservedOrders();
    });
    log.success('Reserved orders auto-activate monitor started - Running every 1 minute');

    // ✅ IMPORTANT: Jangan jalankan initial check saat startup
    // Karena bisa menyebabkan double processing
    log.info('✅ Cron jobs initialized. Initial checks will run on schedule.');
};

/**
 * ✅ Manual trigger functions
 */
export const triggerPaymentExpiryCheck = async () => {
    log.info('🔄 Manual trigger: Payment expiry check');
    const result = await monitorExpiredPayments();
    return { success: true, message: 'Payment expiry check completed', result };
};

export const triggerOnProcessAutoComplete = async (cutoffWIB = null) => {
    log.info('🔄 Manual trigger: OnProcess auto-complete');
    const result = await autoCompleteExpiredOnProcessOrders(cutoffWIB);
    return {
        success: true,
        message: 'OnProcess auto-complete check completed',
        result
    };
};

export const triggerCleanupOrphanedPayments = async () => {
    log.info('🔄 Manual trigger: Cleanup orphaned payments');
    const result = await cleanupOrphanedPayments();
    return {
        success: true,
        message: 'Orphaned payments cleanup completed',
        result
    };
};

export const triggerWorkstationAutoComplete = async () => {
    log.info('🔄 Manual trigger: Workstation auto-complete');
    const result = await autoCompleteWorkstationOrders();
    return {
        success: true,
        message: 'Workstation auto-complete check completed',
        result
    };
};

export const triggerActivateReservedOrders = async () => {
    log.info('🔄 Manual trigger: Auto-activate Reserved orders');
    const result = await autoActivateReservedOrders();
    return {
        success: true,
        message: 'Reserved orders auto-activate completed',
        result
    };
};

/**
 * ✅ API endpoints
 */
export async function manualActivateReservedOrders(req, res) {
    try {
        const result = await autoActivateReservedOrders();
        res.status(200).json({
            success: true,
            message: 'Reserved orders auto-activate completed successfully',
            data: result
        });
    } catch (error) {
        log.error('Error in manual activate reserved:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to auto-activate reserved orders',
            error: error.message
        });
    }
};

export const manualCheckExpiredPayments = async (req, res) => {
    try {
        const result = await monitorExpiredPayments();
        res.status(200).json({
            success: true,
            message: 'Payment expiry check completed successfully',
            data: result
        });
    } catch (error) {
        log.error('Error in manual check:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to check expired payments',
            error: error.message
        });
    }
};

export const manualTriggerOnProcessComplete = async (req, res) => {
    try {
        const result = await autoCompleteExpiredOnProcessOrders();
        res.status(200).json({
            success: true,
            message: 'OnProcess auto-complete check completed successfully',
            data: result
        });
    } catch (error) {
        log.error('Error in OnProcess auto-complete:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to auto-complete OnProcess orders',
            error: error.message
        });
    }
};

export const manualTriggerCleanupOrphaned = async (req, res) => {
    try {
        const result = await cleanupOrphanedPayments();
        res.status(200).json({
            success: true,
            message: 'Orphaned payments cleanup completed successfully',
            data: result
        });
    } catch (error) {
        log.error('Error in cleanup orphaned:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to cleanup orphaned payments',
            error: error.message
        });
    }
};

/**
 * ✅ Force reset table status
 */
export const forceResetTableStatus = async (req, res) => {
    const session = await mongoose.startSession();

    try {
        await session.withTransaction(async () => {
            const { tableNumber } = req.params;
            const { outletId } = req.body;

            if (!outletId) {
                throw new Error('Outlet ID is required');
            }

            log.info(`Force resetting table ${tableNumber} for outlet ${outletId}`);

            // Cari areas untuk outlet
            const areas = await Area.find({ outlet_id: outletId })
                .session(session)
                .lean();

            const areaIds = areas.map(area => area._id);

            if (areaIds.length === 0) {
                throw new Error(`No areas found for outlet ${outletId}`);
            }

            // Format dan cari order aktif
            const cleanTableNumber = tableNumber
                .toUpperCase()
                .trim()
                .replace(/[^A-Z0-9-_]/g, '');

            const activeOrders = await Order.find({
                tableNumber: cleanTableNumber,
                outlet: outletId,
                status: { $in: ['Pending', 'Waiting', 'OnProcess', 'Reserved'] }
            }).session(session);

            log.info(`Found ${activeOrders.length} active orders for table ${cleanTableNumber}`);

            // Batalkan semua order aktif + rollback stock
            for (const order of activeOrders) {
                await rollbackStockForExpiredPayment(order, session);

                await Order.findByIdAndUpdate(
                    order._id,
                    {
                        status: 'Canceled',
                        updatedAtWIB: getWIBNow(),
                        cancellationReason: 'Table force reset by system',
                        canceledBySystem: true,
                        canceledAt: getWIBNow()
                    },
                    { session }
                );

                log.success(`Cancelled order: ${order.order_id}`);
            }

            // Reset status meja
            const table = await Table.findOne({
                table_number: cleanTableNumber,
                area_id: { $in: areaIds },
                is_active: true
            }).session(session);

            if (!table) {
                throw new Error(`Table ${tableNumber} not found`);
            }

            const oldStatus = table.status;

            if (!table.statusHistory) {
                table.statusHistory = [];
            }

            table.statusHistory.push({
                fromStatus: oldStatus,
                toStatus: 'available',
                updatedBy: 'System Force Reset',
                notes: `Table force reset - ${activeOrders.length} orders cancelled and stock rolled back`,
                updatedAt: getWIBNow()
            });

            await Table.findByIdAndUpdate(
                table._id,
                {
                    status: 'available',
                    is_available: true,
                    updatedAt: getWIBNow(),
                    statusHistory: table.statusHistory
                },
                { session }
            );

            log.success(`Table ${cleanTableNumber} force reset completed. Status: ${oldStatus} → available`);

            res.json({
                success: true,
                message: `Table ${cleanTableNumber} berhasil direset ke status available. ${activeOrders.length} orders dibatalkan dan stock dikembalikan.`,
                data: {
                    table: {
                        table_number: table.table_number,
                        old_status: oldStatus,
                        new_status: 'available'
                    },
                    cancelled_orders: activeOrders.length,
                    stock_rollback: activeOrders.length > 0
                }
            });
        });

    } catch (error) {
        log.error('Error force resetting table:', error.message);
        res.status(500).json({
            success: false,
            message: 'Error resetting table status',
            error: error.message
        });
    } finally {
        await session.endSession();
    }
};

export default {
    setupPaymentExpiryMonitor,
    triggerPaymentExpiryCheck,
    triggerOnProcessAutoComplete,
    triggerCleanupOrphanedPayments,
    triggerActivateReservedOrders,
    triggerWorkstationAutoComplete,
    manualCheckExpiredPayments,
    manualTriggerOnProcessComplete,
    manualTriggerCleanupOrphaned,
    manualActivateReservedOrders,
    forceResetTableStatus
};
