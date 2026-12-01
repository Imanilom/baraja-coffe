import mongoose from 'mongoose';
import { Order } from '../models/order.model.js';
import Payment from '../models/Payment.model.js';

const WIB_OFFSET_HOURS = 7;
const MAX_REPORT_DAYS = 366;

function formatWibDate(date) {
  return new Date(date.getTime() + WIB_OFFSET_HOURS * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

function parseDate(value, fieldName) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${fieldName} must use YYYY-MM-DD format`);
  }

  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day) {
    throw new Error(`${fieldName} is not a valid date`);
  }

  return parsed;
}

function getDateRange(query) {
  const today = formatWibDate(new Date());
  const startDate = query.startDate || query.endDate || today;
  const endDate = query.endDate || query.startDate || today;
  const start = parseDate(startDate, 'startDate');
  const end = parseDate(endDate, 'endDate');

  if (start > end) {
    throw new Error('startDate must be on or before endDate');
  }

  const dayCount = (end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000) + 1;
  if (dayCount > MAX_REPORT_DAYS) {
    throw new Error(`Date range cannot exceed ${MAX_REPORT_DAYS} days`);
  }

  const wibOffsetMs = WIB_OFFSET_HOURS * 60 * 60 * 1000;
  return {
    startDate,
    endDate,
    start: new Date(start.getTime() - wibOffsetMs),
    endExclusive: new Date(end.getTime() + 24 * 60 * 60 * 1000 - wibOffsetMs)
  };
}

function sendDateRangeError(res, error) {
  return res.status(400).json({
    success: false,
    message: error.message
  });
}

export async function getRevenue(req, res) {
  let dateRange;
  try {
    dateRange = getDateRange(req.query);
  } catch (error) {
    return sendDateRangeError(res, error);
  }

  try {
    const dailyRevenue = await Order.aggregate([
      {
        $match: {
          status: 'Completed',
          createdAt: { $gte: dateRange.start, $lt: dateRange.endExclusive }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$createdAt',
              timezone: '+07:00'
            }
          },
          totalRevenue: { $sum: '$grandTotal' },
          orderCount: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          date: '$_id',
          totalRevenue: 1,
          orderCount: 1
        }
      }
    ]);

    return res.json({
      success: true,
      data: {
        currency: 'IDR',
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        totalRevenue: dailyRevenue.reduce((total, day) => total + day.totalRevenue, 0),
        orderCount: dailyRevenue.reduce((total, day) => total + day.orderCount, 0),
        daily: dailyRevenue
      }
    });
  } catch (error) {
    console.error('[Baraja Store] Failed to load revenue report:', error);
    return res.status(500).json({ success: false, message: 'Failed to load revenue report' });
  }
}

export async function getSalesIncome(req, res) {
  let dateRange;
  try {
    dateRange = getDateRange(req.query);
  } catch (error) {
    return sendDateRangeError(res, error);
  }

  try {
    const dateFilter = {
      $or: [
        { paidAt: { $gte: dateRange.start, $lt: dateRange.endExclusive } },
        {
          $and: [
            { $or: [{ paidAt: null }, { paidAt: { $exists: false } }] },
            { createdAt: { $gte: dateRange.start, $lt: dateRange.endExclusive } }
          ]
        }
      ]
    };
    const incomeByMethod = await Payment.aggregate([
      {
        $match: {
          status: { $in: ['settlement', 'paid', 'partial'] },
          isAdjustment: { $ne: true },
          direction: { $ne: 'refund' },
          ...dateFilter
        }
      },
      {
        $group: {
          _id: { $ifNull: ['$method_type', '$method'] },
          totalIncome: { $sum: '$amount' },
          paymentCount: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          method: '$_id',
          totalIncome: 1,
          paymentCount: 1
        }
      }

    ]);

    return res.json({
      success: true,
      data: {
        currency: 'IDR',
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        totalIncome: incomeByMethod.reduce((total, item) => total + item.totalIncome, 0),
        paymentCount: incomeByMethod.reduce((total, item) => total + item.paymentCount, 0),
        byPaymentMethod: incomeByMethod
      }
    });
  } catch (error) {
    console.error('[Baraja Store] Failed to load sales income report:', error);
    return res.status(500).json({ success: false, message: 'Failed to load sales income report' });
  }
}

export async function getProductSales(req, res) {
  let dateRange;
  try {
    dateRange = getDateRange(req.query);
  } catch (error) {
    return sendDateRangeError(res, error);
  }

  const match = {
    status: 'Completed',
    createdAt: { $gte: dateRange.start, $lt: dateRange.endExclusive }
  };
  if (req.query.outlet) {
    if (!mongoose.Types.ObjectId.isValid(req.query.outlet)) {
      return res.status(400).json({ success: false, message: 'outlet must be a valid ID' });
    }
    match.outlet = new mongoose.Types.ObjectId(req.query.outlet);
  }
  if (req.query.excludeOrderType) {
    match.orderType = { $ne: String(req.query.excludeOrderType) };
  }

  try {
    const sales = await Order.aggregate([
      { $match: match },
      {
        $project: {
          allItems: {
            $concatArrays: [
              {
                $map: {
                  input: { $ifNull: ['$items', []] },
                  as: 'item',
                  in: {
                    type: 'regular',
                    menuItemId: '$$item.menuItem',
                    name: {
                      $ifNull: ['$$item.menuItemData.name', 'Produk tanpa nama']
                    },
                    category: { $ifNull: ['$$item.menuItemData.category', ''] },
                    quantity: { $ifNull: ['$$item.quantity', 0] },
                    subtotal: { $ifNull: ['$$item.subtotal', 0] },
                    addons: { $ifNull: ['$$item.addons', []] },
                    toppings: { $ifNull: ['$$item.toppings', []] },
                    isCancelled: { $eq: ['$$item.isCancelled', true] }
                  }
                }
              },
              {
                $map: {
                  input: { $ifNull: ['$customAmountItems', []] },
                  as: 'item',
                  in: {
                    type: 'custom',
                    menuItemId: null,
                    name: { $ifNull: ['$$item.name', 'Custom Item'] },
                    category: 'Custom Items',
                    quantity: 1,
                    subtotal: { $ifNull: ['$$item.amount', 0] },
                    addons: [],
                    toppings: [],
                    isCancelled: false
                  }
                }
              }
            ]
          }
        }
      },
      { $unwind: '$allItems' },
      { $match: { 'allItems.isCancelled': false } },
      {
        $group: {
          _id: {
            menuItemId: '$allItems.menuItemId',
            name: '$allItems.name',
            category: '$allItems.category',
            addons: '$allItems.addons',
            toppings: '$allItems.toppings'
          },
          quantity: { $sum: '$allItems.quantity' },
          subtotal: { $sum: '$allItems.subtotal' }
        }
      },
      {
        $project: {
          _id: 0,
          menuItemId: {
            $cond: [
              { $ifNull: ['$_id.menuItemId', false] },
              { $toString: '$_id.menuItemId' },
              null
            ]
          },
          productName: '$_id.name',
          category: '$_id.category',
          quantity: 1,
          subtotal: 1,
          addons: '$_id.addons',
          toppings: '$_id.toppings',
          recipeCostAvailable: { $ne: ['$_id.menuItemId', null] }
        }
      },
      { $sort: { productName: 1, menuItemId: 1 } }
    ]);

    return res.json({
      success: true,
      data: {
        currency: 'IDR',
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        totalQuantity: sales.reduce((total, item) => total + item.quantity, 0),
        totalSales: sales.reduce((total, item) => total + item.subtotal, 0),
        products: sales
      }
    });
  } catch (error) {
    console.error('[Baraja Store] Failed to load product sales report:', error);
    return res.status(500).json({ success: false, message: 'Failed to load product sales report' });
  }
}
