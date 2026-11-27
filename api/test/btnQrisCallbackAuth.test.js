import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { btnQrisCallbackAuth } from '../middlewares/btnQrisCallbackAuth.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

function invokeAuth({ endpoint, externalId, channelId, partnerId, timestamp }) {
  const body = { originalPartnerReferenceNo: 'TEST-ORDER' };
  const bodyHash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const stringToSign = `POST:${endpoint}:${bodyHash}:${timestamp}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(stringToSign), privateKey).toString('base64');
  const headers = {
    'x-partner-id': partnerId,
    'x-timestamp': timestamp,
    'x-signature': signature,
    'x-external-id': externalId,
    'channel-id': channelId
  };
  const req = {
    body,
    get: (name) => headers[name.toLowerCase()]
  };
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  let nextCalled = false;

  btnQrisCallbackAuth(req, res, () => {
    nextCalled = true;
  });

  return { res, nextCalled };
}

test('accepts valid callback headers and signature for either supported path', () => {
  const previousEnv = {
    partnerId: process.env.BTN_CALLBACK_PARTNER_ID,
    oauthClientId: process.env.BTN_CALLBACK_OAUTH_CLIENT_ID,
    publicKey: process.env.BTN_CALLBACK_PUBLIC_KEY,
    signatureMode: process.env.BTN_CALLBACK_SIGNATURE_MODE,
    endpoint: process.env.BTN_CALLBACK_ENDPOINT
  };

  try {
    process.env.BTN_CALLBACK_PARTNER_ID = 'registered-callback-partner';
    process.env.BTN_CALLBACK_OAUTH_CLIENT_ID = 'callback-oauth-client';
    process.env.BTN_CALLBACK_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' });
    process.env.BTN_CALLBACK_SIGNATURE_MODE = 'RSA';
    process.env.BTN_CALLBACK_ENDPOINT = '/api/snap/v1/qr/qr-mpm-notify';

    for (const endpoint of [
      '/api/snap/v1/qr/qr-mpm-notify',
      '/snap/v1/qr/qr-mpm-notify'
    ]) {
      const { res, nextCalled } = invokeAuth({
        endpoint,
        externalId: '12345678901234',
        channelId: '00001',
        partnerId: 'callback-oauth-client',
        timestamp: new Date().toISOString()
      });

      assert.equal(nextCalled, true);
      assert.equal(res.statusCode, null);
    }
  } finally {
    for (const [key, value] of Object.entries({
      BTN_CALLBACK_PARTNER_ID: previousEnv.partnerId,
      BTN_CALLBACK_OAUTH_CLIENT_ID: previousEnv.oauthClientId,
      BTN_CALLBACK_PUBLIC_KEY: previousEnv.publicKey,
      BTN_CALLBACK_SIGNATURE_MODE: previousEnv.signatureMode,
      BTN_CALLBACK_ENDPOINT: previousEnv.endpoint
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('rejects invalid external ID and channel ID formats', () => {
  const previousEnv = {
    partnerId: process.env.BTN_CALLBACK_PARTNER_ID,
    publicKey: process.env.BTN_CALLBACK_PUBLIC_KEY,
    signatureMode: process.env.BTN_CALLBACK_SIGNATURE_MODE,
    endpoint: process.env.BTN_CALLBACK_ENDPOINT
  };

  try {
    process.env.BTN_CALLBACK_PARTNER_ID = 'registered-callback-partner';
    process.env.BTN_CALLBACK_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' });
    process.env.BTN_CALLBACK_SIGNATURE_MODE = 'RSA';
    process.env.BTN_CALLBACK_ENDPOINT = '/api/snap/v1/qr/qr-mpm-notify';

    const invalidExternalId = invokeAuth({
      endpoint: '/api/snap/v1/qr/qr-mpm-notify',
      externalId: 'invalid id',
      channelId: '00001',
      partnerId: 'registered-callback-partner',
      timestamp: new Date().toISOString()
    });
    assert.equal(invalidExternalId.nextCalled, false);
    assert.equal(invalidExternalId.res.statusCode, 400);

    const invalidChannelId = invokeAuth({
      endpoint: '/api/snap/v1/qr/qr-mpm-notify',
      externalId: '12345678901234',
      channelId: '123456',
      partnerId: 'registered-callback-partner',
      timestamp: new Date().toISOString()
    });
    assert.equal(invalidChannelId.nextCalled, false);
    assert.equal(invalidChannelId.res.statusCode, 400);
  } finally {
    if (previousEnv.partnerId === undefined) delete process.env.BTN_CALLBACK_PARTNER_ID;
    else process.env.BTN_CALLBACK_PARTNER_ID = previousEnv.partnerId;
    if (previousEnv.publicKey === undefined) delete process.env.BTN_CALLBACK_PUBLIC_KEY;
    else process.env.BTN_CALLBACK_PUBLIC_KEY = previousEnv.publicKey;
    if (previousEnv.signatureMode === undefined) delete process.env.BTN_CALLBACK_SIGNATURE_MODE;
    else process.env.BTN_CALLBACK_SIGNATURE_MODE = previousEnv.signatureMode;
    if (previousEnv.endpoint === undefined) delete process.env.BTN_CALLBACK_ENDPOINT;
    else process.env.BTN_CALLBACK_ENDPOINT = previousEnv.endpoint;
  }
});
