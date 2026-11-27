import crypto from 'crypto';

const CALLBACK_ENDPOINT = '/api/snap/v1/qr/qr-mpm-notify';
const CALLBACK_ENDPOINT_ALIAS = '/snap/v1/qr/qr-mpm-notify';
const TIMESTAMP_TOLERANCE_MS = 300_000;

function getCallbackConfig() {
  const signatureMode = (process.env.BTN_CALLBACK_SIGNATURE_MODE || 'RSA').toUpperCase();
  const allowedPartnerIds = [
    process.env.BTN_CALLBACK_PARTNER_ID,
    process.env.BTN_CALLBACK_OAUTH_CLIENT_ID
  ].map((partnerId) => partnerId?.trim()).filter(Boolean);
  const endpoint = process.env.BTN_CALLBACK_ENDPOINT || CALLBACK_ENDPOINT;

  if (allowedPartnerIds.length === 0 || !endpoint || !['RSA', 'HMAC'].includes(signatureMode)) return null;

  if (signatureMode === 'RSA') {
    const publicKey = process.env.BTN_CALLBACK_PUBLIC_KEY?.replace(/\\n/g, '\n').trim();
    return publicKey ? { signatureMode, allowedPartnerIds, endpoint, publicKey } : null;
  }

  const secretKey = process.env.BTN_CALLBACK_SECRET_KEY?.trim();
  return secretKey ? { signatureMode, allowedPartnerIds, endpoint, secretKey } : null;
}

function isValidTimestamp(timestamp) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)) {
    return false;
  }
  const timestampMs = Date.parse(timestamp);
  return Number.isFinite(timestampMs) && Math.abs(Date.now() - timestampMs) <= TIMESTAMP_TOLERANCE_MS;
}

function signaturesMatch(expected, received) {
  const expectedBytes = Buffer.from(expected, 'base64');
  const receivedBytes = Buffer.from(received, 'base64');
  return expectedBytes.length > 0 && expectedBytes.length === receivedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, receivedBytes);
}

function verifySignature(req, config, timestamp, signature) {
  const bodyHash = crypto.createHash('sha256')
    .update(JSON.stringify(req.body ?? {}))
    .digest('hex');
  const endpoints = [...new Set([config.endpoint, CALLBACK_ENDPOINT, CALLBACK_ENDPOINT_ALIAS])];

  if (config.signatureMode === 'RSA') {
    const signatureBytes = Buffer.from(signature, 'base64');
    return endpoints.some((endpoint) => {
      const stringToSign = `POST:${endpoint}:${bodyHash}:${timestamp}`;
      return crypto.verify('RSA-SHA256', Buffer.from(stringToSign), config.publicKey, signatureBytes);
    });
  }

  const authorization = req.get('authorization') || '';
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return false;

  return endpoints.some((endpoint) => {
    const stringToSign = `POST:${endpoint}:${tokenMatch[1]}:${bodyHash}:${timestamp}`;
    const expectedSignature = crypto.createHmac('sha512', config.secretKey)
      .update(stringToSign)
      .digest('base64');
    return signaturesMatch(expectedSignature, signature);
  });
}

export function btnQrisCallbackAuth(req, res, next) {
  const config = getCallbackConfig();
  if (!config) {
    return res.status(500).json({
      responseCode: '5005200',
      responseMessage: 'Callback authentication is not configured'
    });
  }

  const partnerId = (req.get('x-partner-id') || '').trim();
  const timestamp = (req.get('x-timestamp') || '').trim();
  const signature = (req.get('x-signature') || '').trim();
  const externalId = (req.get('x-external-id') || '').trim();
  const channelId = (req.get('channel-id') || '').trim();

  if (!/^[A-Za-z0-9_-]{1,36}$/.test(externalId) || !/^\d{1,5}$/.test(channelId)) {
    return res.status(400).json({ responseCode: '4005202', responseMessage: 'Invalid callback headers' });
  }

  if (!config.allowedPartnerIds.includes(partnerId) || !isValidTimestamp(timestamp) || !signature) {
    return res.status(401).json({ responseCode: '4015200', responseMessage: 'Unauthorized' });
  }

  try {
    if (!verifySignature(req, config, timestamp, signature)) {
      return res.status(401).json({ responseCode: '4015200', responseMessage: 'Unauthorized' });
    }
  } catch (error) {
    console.error('[BTN QRIS callback auth] Signature verification failed:', error.message);
    return res.status(401).json({ responseCode: '4015200', responseMessage: 'Unauthorized' });
  }

  return next();
}