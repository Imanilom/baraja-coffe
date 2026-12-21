import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveQrisGateway } from '../utils/payment.utils.js';

test('respects an explicitly requested BTN QRIS gateway', () => {
  assert.equal(resolveQrisGateway('btn', 'midtrans', {
    btnQrisEnabled: true,
    midtransEnabled: true
  }), 'btn');
});

test('does not silently route explicit BTN QRIS payments to Midtrans when BTN is disabled', () => {
  assert.throws(() => resolveQrisGateway('btn', 'midtrans', {
    btnQrisEnabled: false,
    midtransEnabled: true
  }), /BTN QRIS sedang dinonaktifkan/);
});

test('uses the channel default when no gateway was explicitly requested', () => {
  assert.equal(resolveQrisGateway(null, 'midtrans', {
    btnQrisEnabled: true,
    midtransEnabled: true
  }), 'midtrans');
});
