import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearCustomerDisplayState,
  getCustomerDisplayState,
  markCustomerDisplayPaid,
  setCustomerDisplayQrisState,
  setCustomerDisplayState
} from '../services/customerDisplayState.service.js';

test('customer display state is isolated per device and can be restored after refresh', () => {
  const state = setCustomerDisplayState('display-test-1', {
    status: 'payment',
    orderId: 'ORD-1',
    qrString: 'btn-qris-payload'
  });

  assert.equal(getCustomerDisplayState('display-test-1').orderId, 'ORD-1');
  assert.equal(getCustomerDisplayState('display-test-1').qrString, 'btn-qris-payload');
  assert.equal(getCustomerDisplayState('display-test-2').status, 'idle');
  assert.ok(state.updatedAt > 0);
});

test('clearing a customer display removes the previous order and payment data', () => {
  setCustomerDisplayState('display-test-clear', {
    status: 'payment',
    orderId: 'ORD-2',
    qrString: 'old-payload'
  });

  const cleared = clearCustomerDisplayState('display-test-clear', 'Terima kasih');
  assert.equal(cleared.status, 'idle');
  assert.equal(cleared.orderId, null);
  assert.equal(cleared.qrString, null);
  assert.equal(cleared.message, 'Terima kasih');
});

test('customer display QR remains available for 24 hours and then expires', () => {
  const startedAt = Date.now();
  const qrisState = setCustomerDisplayQrisState('display-test-expiry', {
    qrString: 'qris-payload',
    orderId: 'ORD-24H'
  });
  const lifetime = Date.parse(qrisState.expiresAt) - startedAt;

  assert.ok(lifetime > 24 * 60 * 60 * 1000 - 1000);
  assert.ok(lifetime <= 24 * 60 * 60 * 1000);

  setCustomerDisplayState('display-test-expiry', {
    expiresAt: new Date(Date.now() - 1).toISOString()
  });
  const expiredState = getCustomerDisplayState('display-test-expiry');
  assert.equal(expiredState.status, 'expired');
  assert.equal(expiredState.qrString, null);
});

test('paid customer display orders no longer restore the QR after refresh', () => {
  setCustomerDisplayQrisState('display-test-paid', {
    qrString: 'paid-qris-payload',
    orderId: 'ORD-PAID'
  });

  const paidStates = markCustomerDisplayPaid('ORD-PAID');
  const refreshedState = getCustomerDisplayState('display-test-paid');
  assert.equal(paidStates.length, 1);
  assert.equal(refreshedState.status, 'paid');
  assert.equal(refreshedState.qrString, null);
  assert.equal(refreshedState.expiresAt, null);
});
