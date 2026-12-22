import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import btnQrisService from '../services/btnQris.service.js';

test('BTN QR generation sends the configured 24-hour validity period in its signed request', async () => {
  const originalPost = axios.post;
  const originalGetAccessToken = btnQrisService.getAccessToken;
  const originalSecretKey = btnQrisService.secretKey;
  const originalApiKey = btnQrisService.apiKey;
  const originalValidityMinutes = process.env.BTN_QR_VALIDITY_MINUTES;
  let request;

  process.env.BTN_QR_VALIDITY_MINUTES = '1440';
  btnQrisService.getAccessToken = async () => 'test-access-token';
  btnQrisService.secretKey = 'test-secret';
  btnQrisService.apiKey = 'test-partner';
  axios.post = async (url, body, options) => {
    request = { url, body, options };
    return { data: { responseCode: '2004700', qrContent: 'test-qr-content' } };
  };

  try {
    const response = await btnQrisService.generateQR(
      'TESTQR1000',
      1000,
      '0000000000000001'
    );

    assert.equal(response.qrContent, 'test-qr-content');
    assert.equal(request.body.amount.value, '1000.00');
    assert.match(request.body.validityPeriod, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/);

    const requestTimestamp = Date.parse(request.options.headers['X-TIMESTAMP']);
    const expiryTimestamp = Date.parse(request.body.validityPeriod);
    assert.ok(Math.abs(expiryTimestamp - requestTimestamp - 24 * 60 * 60 * 1000) < 2000);
    assert.equal(
      request.options.headers['X-SIGNATURE'],
      btnQrisService.generateHmacSignature(
        'POST',
        '/snap/v1/qr/qr-mpm-generate',
        'test-access-token',
        request.body,
        request.options.headers['X-TIMESTAMP']
      )
    );
  } finally {
    axios.post = originalPost;
    btnQrisService.getAccessToken = originalGetAccessToken;
    btnQrisService.secretKey = originalSecretKey;
    btnQrisService.apiKey = originalApiKey;
    if (originalValidityMinutes === undefined) {
      delete process.env.BTN_QR_VALIDITY_MINUTES;
    } else {
      process.env.BTN_QR_VALIDITY_MINUTES = originalValidityMinutes;
    }
  }
});
