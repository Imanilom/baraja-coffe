import assert from 'node:assert/strict';
import test from 'node:test';
import { snap } from '../utils/MidtransConfig.js';
import { createMidtransSnapTransaction } from '../validators/order.validator.js';
import AutoPromo from '../models/AutoPromo.model.js';
import AppConfig from '../models/AppConfig.model.js';
import { updateAppConfigs } from '../controllers/appconfig.controller.js';
import { processSelectedPromos } from '../helpers/promo.handler.js';

test('admin bulk config accepts gateway settings and rejects invalid values', async () => {
  const originalSetConfig = AppConfig.setConfig;
  const writes = [];
  AppConfig.setConfig = async (key, value) => {
    writes.push({ key, value });
    return { value };
  };
  const response = {
    statusCode: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };

  try {
    await updateAppConfigs({
      body: {
        settings: {
          midtransEnabled: true,
          btnQrisEnabled: true,
          cashierQrisGateway: 'midtrans',
          webOrderQrisGateway: 'btn'
        }
      },
      user: { username: 'admin' }
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(writes.length, 4);

    const invalidResponse = {
      statusCode: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.payload = payload;
        return this;
      }
    };
    await updateAppConfigs({
      body: { settings: { webOrderQrisGateway: 'unknown' } },
      user: { username: 'admin' }
    }, invalidResponse);
    assert.equal(invalidResponse.statusCode, 400);
    assert.equal(writes.length, 4);
  } finally {
    AppConfig.setConfig = originalSetConfig;
  }
});

test('Midtrans QRIS includes other_qris and accepts allowlisted callbacks', async () => {
  const originalCreateTransaction = snap.createTransaction;
  let transactionParameters;
  snap.createTransaction = async (parameters) => {
    transactionParameters = parameters;
    return { token: 'snap-token', redirect_url: 'https://app.sandbox.midtrans.com/snap' };
  };

  try {
    await createMidtransSnapTransaction(
      'order-1',
      120,
      { name: 'Customer' },
      'qris',
      {
        finish: 'https://order.barajacoffee.com/checkout/complete',
        error: 'https://order.barajacoffee.com/checkout/error',
        pending: 'https://order.barajacoffee.com/checkout/pending'
      }
    );

    assert.ok(transactionParameters.enabled_payments.includes('other_qris'));
    assert.equal(
      transactionParameters.callbacks.finish,
      'https://order.barajacoffee.com/checkout/complete'
    );
  } finally {
    snap.createTransaction = originalCreateTransaction;
  }
});

test('Midtrans rejects callback URLs outside Baraja HTTPS domains', async () => {
  const originalCreateTransaction = snap.createTransaction;
  let providerCalled = false;
  snap.createTransaction = async () => {
    providerCalled = true;
    return {};
  };

  try {
    await assert.rejects(
      createMidtransSnapTransaction(
        'order-2',
        120,
        { name: 'Customer' },
        'qris',
        'https://attacker.example/return'
      ),
      /allowed Baraja HTTPS domain/
    );
    assert.equal(providerCalled, false);
  } finally {
    snap.createTransaction = originalCreateTransaction;
  }
});

test('bundling combines split variants and uses addon-inclusive prices', async () => {
  const productA = '64b000000000000000000001';
  const productB = '64b000000000000000000002';
  const promo = {
    _id: '64b000000000000000000010',
    name: 'Paket Hemat',
    promoType: 'bundling',
    bundlePrice: 60,
    conditions: {
      bundleProducts: [
        { product: { _id: productA, name: 'Kopi', price: 15 }, quantity: 2 },
        { product: { _id: productB, name: 'Roti', price: 20 }, quantity: 1 }
      ]
    }
  };
  const originalFindById = AutoPromo.findById;
  AutoPromo.findById = () => ({
    populate() {
      return this;
    },
    session() {
      return Promise.resolve(promo);
    }
  });

  try {
    const result = await processSelectedPromos(
      [{ promoId: promo._id, promoType: 'bundling', bundleSets: 1 }],
      [
        { menuItem: productA, quantity: 1, price: 25 },
        {
          menuItem: productA,
          quantity: 1,
          price: 30,
          customDiscount: { isActive: true, discountAmount: 5 }
        },
        { menuItem: productB, quantity: 1, price: 20 }
      ],
      null,
      null
    );

    assert.equal(result.totalDiscount, 10);
    assert.equal(result.usedItems.find(item => item.menuItem.toString() === productA).quantityUsed, 2);
  } finally {
    AutoPromo.findById = originalFindById;
  }
});
