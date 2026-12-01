import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Order } from '../models/order.model.js';
import { getProductSales } from '../controllers/barajaStore.controller.js';

const mongo = await MongoMemoryServer.create();

try {
  await mongoose.connect(mongo.getUri());
  const menuItemId = new mongoose.Types.ObjectId();
  await Order.create([
    {
      order_id: 'PRODUCT-SALES-1',
      user: 'Test',
      status: 'Completed',
      orderType: 'Dine-In',
      totalBeforeDiscount: 80000,
      totalAfterDiscount: 80000,
      grandTotal: 80000,
      source: 'Cashier',
      createdAt: new Date('2026-11-02T03:00:00.000Z'),
      items: [
        {
          menuItem: menuItemId,
          menuItemData: { name: 'Kopi Susu', category: 'Minuman' },
          quantity: 2,
          subtotal: 50000,
          addons: [{ name: 'Ukuran', options: [{ label: 'Large' }] }],
          toppings: []
        },
        {
          menuItem: menuItemId,
          menuItemData: { name: 'Kopi Susu', category: 'Minuman' },
          quantity: 1,
          subtotal: 25000,
          addons: [{ name: 'Ukuran', options: [{ label: 'Large' }] }],
          toppings: []
        },
        {
          menuItem: new mongoose.Types.ObjectId(),
          menuItemData: { name: 'Dibatalkan' },
          quantity: 1,
          subtotal: 20000,
          isCancelled: true
        }
      ],
      customAmountItems: [{ name: 'Custom charge', amount: 5000 }]
    },
    {
      order_id: 'PRODUCT-SALES-2',
      user: 'Test',
      status: 'Pending',
      orderType: 'Dine-In',
      totalBeforeDiscount: 10000,
      totalAfterDiscount: 10000,
      grandTotal: 10000,
      source: 'Cashier',
      createdAt: new Date('2026-11-02T03:00:00.000Z'),
      items: [{
        menuItem: new mongoose.Types.ObjectId(),
        menuItemData: { name: 'Belum selesai' },
        quantity: 1,
        subtotal: 10000
      }]
    }
  ]);

  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  await getProductSales({
    query: { startDate: '2026-11-02', endDate: '2026-11-02' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.totalQuantity, 4);
  assert.equal(response.body.data.totalSales, 80000);
  const coffeeSales = response.body.data.products.filter((item) => item.menuItemId);
  const coffee = coffeeSales[0];
  assert.equal(coffee.menuItemId, menuItemId.toString());
  assert.equal(coffee.productName, 'Kopi Susu');
  assert.equal(coffeeSales.reduce((sum, item) => sum + item.quantity, 0), 3);
  assert.equal(coffeeSales.reduce((sum, item) => sum + item.subtotal, 0), 75000);
  assert.equal(coffee.recipeCostAvailable, true);
  const custom = response.body.data.products.find((item) => !item.menuItemId);
  assert.equal(custom.productName, 'Custom charge');
  assert.equal(custom.recipeCostAvailable, false);

  console.log('Baraja Store product sales API checks passed');
} finally {
  await mongoose.disconnect();
  await mongo.stop();
}
