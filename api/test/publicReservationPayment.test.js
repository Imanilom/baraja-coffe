import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePublicReservationPayment } from '../utils/publicReservationPayment.js';

test('a reservation without menu items charges the fixed booking deposit', () => {
  assert.deepEqual(calculatePublicReservationPayment(0), {
    foodTotal: 0,
    taxAmount: 0,
    grandTotal: 100000,
    downPaymentAmount: 100000,
    remainingAmount: 0
  });
});

test('a reservation with menu items charges 30 percent of food before tax', () => {
  assert.deepEqual(calculatePublicReservationPayment(100000), {
    foodTotal: 100000,
    taxAmount: 10000,
    grandTotal: 110000,
    downPaymentAmount: 30000,
    remainingAmount: 80000
  });
});
