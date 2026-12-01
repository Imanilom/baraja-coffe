import crypto from 'crypto';
import jwt from 'jsonwebtoken';

const TOKEN_ISSUER = 'baraja-store';
const TOKEN_AUDIENCE = 'baraja-store-api';
const ACCESS_TOKEN_TTL_SECONDS = 900;
const ALLOWED_SCOPES = [
  'store:revenue:read',
  'store:sales-income:read',
  'store:product-sales:read'
];

function getOAuthConfig() {
  const clientId = process.env.BARAJA_STORE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.BARAJA_STORE_OAUTH_CLIENT_SECRET;
  const tokenSecret = process.env.BARAJA_STORE_OAUTH_TOKEN_SECRET;

  if (!clientId || !clientSecret || clientSecret.length < 32 ||
    !tokenSecret || tokenSecret.length < 32) {
    return null;
  }

  return { clientId, clientSecret, tokenSecret };
}

function credentialsMatch(expected, received) {
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return expectedBytes.length === receivedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, receivedBytes);
}

export function issueBarajaStoreAccessToken(req, res) {
  const config = getOAuthConfig();
  if (!config) {
    console.error('[Baraja Store OAuth] OAuth credentials are not configured');
    return res.status(503).json({
      error: 'server_error',
      error_description: 'Baraja Store OAuth is not configured'
    });
  }

  if (req.body?.grant_type !== 'client_credentials') {
    return res.status(400).json({
      error: 'unsupported_grant_type',
      error_description: 'grant_type must be client_credentials'
    });
  }

  const authorization = req.get('authorization') || '';
  const basicCredentials = authorization.match(/^Basic\s+([A-Za-z0-9+/]+=*)$/i);
  if (!basicCredentials) {
    res.set('WWW-Authenticate', 'Basic realm="Baraja Store OAuth", charset="UTF-8"');
    return res.status(401).json({ error: 'invalid_client' });
  }

  const decodedCredentials = Buffer.from(basicCredentials[1], 'base64').toString('utf8');
  const separatorIndex = decodedCredentials.indexOf(':');
  if (separatorIndex < 1) {
    return res.status(401).json({ error: 'invalid_client' });
  }

  const clientId = decodedCredentials.slice(0, separatorIndex);
  const clientSecret = decodedCredentials.slice(separatorIndex + 1);
  if (!credentialsMatch(config.clientId, clientId) ||
    !credentialsMatch(config.clientSecret, clientSecret)) {
    res.set('WWW-Authenticate', 'Basic realm="Baraja Store OAuth", charset="UTF-8"');
    return res.status(401).json({ error: 'invalid_client' });
  }

  if (req.body.scope !== undefined && typeof req.body.scope !== 'string') {
    return res.status(400).json({
      error: 'invalid_scope',
      error_description: 'scope must be a space-separated string'
    });
  }

  const requestedScopes = req.body.scope === undefined
    ? ALLOWED_SCOPES
    : req.body.scope.trim().split(/\s+/).filter(Boolean);
  const scopes = [...new Set(requestedScopes)];
  if (!scopes.length || scopes.some(scope => !ALLOWED_SCOPES.includes(scope))) {
    return res.status(400).json({
      error: 'invalid_scope',
      error_description: 'Requested scope is not supported'
    });
  }

  const scope = scopes.join(' ');
  const accessToken = jwt.sign(
    { scope },
    config.tokenSecret,
    {
      algorithm: 'HS256',
      subject: config.clientId,
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS
    }
  );

  return res.status(200).json({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    scope
  });
}

export function requireBarajaStoreScope(requiredScope) {
  return (req, res, next) => {
    const config = getOAuthConfig();
    if (!config) {
      console.error('[Baraja Store OAuth] OAuth credentials are not configured');
      return res.status(503).json({
        success: false,
        message: 'Baraja Store OAuth is not configured'
      });
    }

    const authorization = req.get('authorization') || '';
    const bearerToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!bearerToken) {
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ success: false, message: 'Bearer token is required' });
    }

    try {
      const claims = jwt.verify(bearerToken, config.tokenSecret, {
        algorithms: ['HS256'],
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE
      });

      const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
      if (claims.sub !== config.clientId || !scopes.includes(requiredScope)) {
        return res.status(403).json({ success: false, message: 'Insufficient token scope' });
      }

      return next();
    } catch (error) {
      if (error.name === 'TokenExpiredError' || error.name === 'JsonWebTokenError') {
        res.set('WWW-Authenticate', 'Bearer error="invalid_token"');
        return res.status(401).json({ success: false, message: 'Invalid or expired access token' });
      }

      console.error('[Baraja Store OAuth] Access token validation failed:', error.message);
      return res.status(500).json({ success: false, message: 'Failed to validate access token' });
    }
  };
}
