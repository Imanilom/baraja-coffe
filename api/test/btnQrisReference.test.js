import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBtnPartnerReferenceNo } from '../utils/btnQrisReference.js';

test('normalizes BTN partner references to uppercase alphanumeric SNAP format', () => {
  assert.equal(normalizeBtnPartnerReferenceNo('order-abc_123'), 'ORDERABC123');
  assert.equal(normalizeBtnPartnerReferenceNo('  ref-001  '), 'REF001');
  assert.equal(normalizeBtnPartnerReferenceNo('---'), '');
});

test('limits BTN partner references to 40 characters', () => {
  assert.equal(normalizeBtnPartnerReferenceNo('a'.repeat(45)), 'A'.repeat(40));
});
