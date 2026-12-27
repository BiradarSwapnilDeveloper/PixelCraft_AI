'use strict';

const crypto = require('crypto');
const axios = require('axios');

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const DEFAULT_CLOCK_SKEW_SECONDS = 300;
const MIN_CACHE_SECONDS = 60;
const MAX_CACHE_SECONDS = 86400;
const DEFAULT_CACHE_SECONDS = 3600;
const MAX_TOKEN_LENGTH = 8192;

class GoogleTokenVerificationError extends Error {
  constructor(message, code = 'INVALID_TOKEN', statusCode = 401) {
    super(message);
    this.name = 'GoogleTokenVerificationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const jwksCache = {
  keys: [],
  fetchedAtMs: 0,
  expiresAtMs: 0,
  inFlight: null
};

function resetJwksCache() {
  jwksCache.keys = [];
  jwksCache.fetchedAtMs = 0;
  jwksCache.expiresAtMs = 0;
  jwksCache.inFlight = null;
}

function isValidGoogleClientId(clientId) {
  if (typeof clientId !== 'string') return false;
  const trimmed = clientId.trim();
  if (!trimmed) return false;
  if (trimmed === 'dummy-client-id-to-prevent-crash') return false;
  if (/replace_with|your[_-]?google[_-]?client/i.test(trimmed)) return false;
  return true;
}

function getConfiguredGoogleClientId(env = process.env) {
  const raw = env && env.GOOGLE_CLIENT_ID ? String(env.GOOGLE_CLIENT_ID).trim() : '';
  return isValidGoogleClientId(raw) ? raw : '';
}

function base64UrlToBuffer(segment) {
  if (typeof segment !== 'string' || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new GoogleTokenVerificationError('Malformed JWT base64url segment.', 'INVALID_TOKEN_FORMAT', 400);
  }
  const padLen = (4 - (segment.length % 4)) % 4;
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(padded, 'base64');
}

function decodeJsonSegment(segment, label) {
  try {
    const raw = base64UrlToBuffer(segment).toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Not a JSON object');
    }
    return parsed;
  } catch (err) {
    if (err instanceof GoogleTokenVerificationError) throw err;
    throw new GoogleTokenVerificationError(`Malformed JWT ${label}.`, 'INVALID_TOKEN_FORMAT', 400);
  }
}

function parseCacheMaxAgeSeconds(cacheControlHeader) {
  const header = String(cacheControlHeader || '');
  const match = /max-age\s*=\s*(\d+)/i.exec(header);
  if (!match) return DEFAULT_CACHE_SECONDS;
  const secs = Number(match[1]);
  if (!Number.isFinite(secs)) return DEFAULT_CACHE_SECONDS;
  return Math.max(MIN_CACHE_SECONDS, Math.min(MAX_CACHE_SECONDS, Math.floor(secs)));
}

async function defaultFetchJwks() {
  const response = await axios.get(GOOGLE_JWKS_URL, {
    timeout: 5000,
    headers: { Accept: 'application/json' },
    validateStatus: (status) => status >= 200 && status < 300
  });
  const maxAgeSeconds = parseCacheMaxAgeSeconds(response.headers && response.headers['cache-control']);
  const keys = response.data && Array.isArray(response.data.keys) ? response.data.keys : [];
  return { keys, maxAgeSeconds };
}

async function getGoogleJwks({ forceRefresh = false, fetchJwks = defaultFetchJwks, nowMs = Date.now() } = {}) {
  const usingCustomFetcher = fetchJwks !== defaultFetchJwks;
  if (!usingCustomFetcher && !forceRefresh && jwksCache.keys.length > 0 && nowMs < jwksCache.expiresAtMs) {
    return jwksCache.keys;
  }

  if (!usingCustomFetcher && jwksCache.inFlight) {
    return jwksCache.inFlight;
  }

  const loadPromise = (async () => {
    try {
      const result = await fetchJwks();
      const keys = result && Array.isArray(result.keys) ? result.keys : [];
      if (keys.length === 0) {
        throw new GoogleTokenVerificationError('Google JWKS returned no signing keys.', 'JWKS_FETCH_FAILED', 503);
      }
      if (!usingCustomFetcher) {
        const maxAgeSeconds = Number.isFinite(result.maxAgeSeconds)
          ? Math.max(MIN_CACHE_SECONDS, Math.min(MAX_CACHE_SECONDS, result.maxAgeSeconds))
          : DEFAULT_CACHE_SECONDS;
        jwksCache.keys = keys;
        jwksCache.fetchedAtMs = nowMs;
        jwksCache.expiresAtMs = nowMs + maxAgeSeconds * 1000;
      }
      return keys;
    } catch (err) {
      if (err instanceof GoogleTokenVerificationError) throw err;
      throw new GoogleTokenVerificationError('Failed to retrieve Google public signing keys.', 'JWKS_FETCH_FAILED', 503);
    } finally {
      if (!usingCustomFetcher) {
        jwksCache.inFlight = null;
      }
    }
  })();

  if (!usingCustomFetcher) {
    jwksCache.inFlight = loadPromise;
  }

  return loadPromise;
}

function findMatchingRsaJwk(keys, kid) {
  return keys.find((key) =>
    key &&
    key.kid === kid &&
    key.kty === 'RSA' &&
    (!key.use || key.use === 'sig') &&
    (!key.alg || key.alg === 'RS256')
  ) || null;
}

async function verifyGoogleIdToken(idToken, expectedClientId, options = {}) {
  if (!isValidGoogleClientId(expectedClientId)) {
    throw new GoogleTokenVerificationError('Google Client ID is not configured.', 'MISSING_CLIENT_ID', 503);
  }
  if (typeof idToken !== 'string') {
    throw new GoogleTokenVerificationError('Google credential token is required.', 'INVALID_TOKEN_FORMAT', 400);
  }
  const trimmedToken = idToken.trim();
  if (trimmedToken.length < 20 || trimmedToken.length > MAX_TOKEN_LENGTH) {
    throw new GoogleTokenVerificationError('Invalid Google credential length.', 'INVALID_TOKEN_FORMAT', 400);
  }

  const parts = trimmedToken.split('.');
  if (parts.length !== 3) {
    throw new GoogleTokenVerificationError('Invalid JWT structure.', 'INVALID_TOKEN_FORMAT', 400);
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJsonSegment(headerB64, 'header');
  if (header.alg !== 'RS256') {
    throw new GoogleTokenVerificationError('Unsupported JWT signing algorithm.', 'UNSUPPORTED_ALG', 401);
  }
  if (typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new GoogleTokenVerificationError('Missing JWT key ID.', 'UNKNOWN_KEY_ID', 401);
  }

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const clockSkewSec = Number.isFinite(options.clockSkewSeconds)
    ? Math.max(0, options.clockSkewSeconds)
    : DEFAULT_CLOCK_SKEW_SECONDS;
  const fetchJwks = typeof options.fetchJwks === 'function' ? options.fetchJwks : defaultFetchJwks;

  let keys = await getGoogleJwks({ forceRefresh: false, fetchJwks, nowMs });
  let jwk = findMatchingRsaJwk(keys, header.kid);

  if (!jwk && fetchJwks === defaultFetchJwks && (nowMs - jwksCache.fetchedAtMs) >= MIN_CACHE_SECONDS * 1000) {
    keys = await getGoogleJwks({ forceRefresh: true, fetchJwks, nowMs });
    jwk = findMatchingRsaJwk(keys, header.kid);
  }

  if (!jwk) {
    throw new GoogleTokenVerificationError('Google signing key not recognized.', 'UNKNOWN_KEY_ID', 401);
  }

  let signatureVerified = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const sigBuffer = base64UrlToBuffer(signatureB64);
    signatureVerified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      publicKey,
      sigBuffer
    );
  } catch (err) {
    signatureVerified = false;
  }

  if (!signatureVerified) {
    throw new GoogleTokenVerificationError('Invalid Google credential signature.', 'INVALID_SIGNATURE', 401);
  }

  const payload = decodeJsonSegment(payloadB64, 'payload');

  if (typeof payload.iss !== 'string' || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
    throw new GoogleTokenVerificationError('Untrusted Google token issuer.', 'INVALID_ISSUER', 401);
  }

  const expectedAud = expectedClientId.trim();
  const audMatches = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedAud)
    : payload.aud === expectedAud;
  if (!audMatches) {
    throw new GoogleTokenVerificationError('Google token audience mismatch.', 'INVALID_AUDIENCE', 401);
  }

  if (payload.azp !== undefined && payload.azp !== expectedAud) {
    throw new GoogleTokenVerificationError('Google token authorized party mismatch.', 'INVALID_AUDIENCE', 401);
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255) {
    throw new GoogleTokenVerificationError('Missing Google account subject.', 'INVALID_SUBJECT', 401);
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || nowSec >= payload.exp + clockSkewSec) {
    throw new GoogleTokenVerificationError('Google credential has expired.', 'TOKEN_EXPIRED', 401);
  }

  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + clockSkewSec) {
    throw new GoogleTokenVerificationError('Google credential issued-at timestamp is invalid.', 'TOKEN_NOT_YET_VALID', 401);
  }

  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSec + clockSkewSec) {
      throw new GoogleTokenVerificationError('Google credential is not valid yet.', 'TOKEN_NOT_YET_VALID', 401);
    }
  }

  const rawEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!rawEmail || !rawEmail.includes('@') || rawEmail.length > 320) {
    throw new GoogleTokenVerificationError('Google credential does not contain a valid email.', 'INVALID_EMAIL', 401);
  }

  if (payload.email_verified !== true) {
    throw new GoogleTokenVerificationError('Google account email is not verified.', 'UNVERIFIED_EMAIL', 401);
  }

  const fallbackName = rawEmail.split('@')[0] || 'Google User';
  const displayName = typeof payload.name === 'string' && payload.name.trim()
    ? payload.name.trim()
    : (typeof payload.given_name === 'string' && payload.given_name.trim() ? payload.given_name.trim() : fallbackName);
  const avatar = typeof payload.picture === 'string' && /^https?:\/\//i.test(payload.picture.trim())
    ? payload.picture.trim()
    : '';

  return {
    googleId: payload.sub.trim(),
    email: rawEmail,
    emailVerified: true,
    name: displayName,
    avatar,
    givenName: typeof payload.given_name === 'string' ? payload.given_name.trim() : '',
    familyName: typeof payload.family_name === 'string' ? payload.family_name.trim() : ''
  };
}

function normalizeHostWithDefaultPort(rawHost, protocol) {
  const host = String(rawHost || '').trim().toLowerCase();
  if (!host) return '';
  if (host.startsWith('[')) {
    const endBracket = host.indexOf(']');
    if (endBracket === -1) return host;
    const hostname = host.slice(0, endBracket + 1);
    const portPart = host.slice(endBracket + 1);
    if ((protocol === 'https:' && portPart === ':443') || (protocol === 'http:' && portPart === ':80')) {
      return hostname;
    }
    return host;
  }
  const colonIdx = host.indexOf(':');
  if (colonIdx === -1) return host;
  const port = host.slice(colonIdx + 1);
  if ((protocol === 'https:' && port === '443') || (protocol === 'http:' && port === '80')) {
    return host.slice(0, colonIdx);
  }
  return host;
}

function isSameOriginBrowserRequest(req) {
  if (!req || !req.headers) return false;
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  const sourceHeader = originHeader || refererHeader;
  if (!sourceHeader) {
    return true;
  }

  let parsedSource;
  try {
    parsedSource = new URL(sourceHeader);
  } catch (e) {
    return false;
  }

  if (parsedSource.protocol !== 'https:' && parsedSource.protocol !== 'http:') {
    return false;
  }

  const trustedHost = typeof req.get === 'function' ? req.get('host') : req.headers.host;
  const rawHostHeader = String(trustedHost || '').split(',')[0].trim();
  if (!rawHostHeader) return false;

  const sourceHost = normalizeHostWithDefaultPort(parsedSource.host, parsedSource.protocol);
  const targetHost = normalizeHostWithDefaultPort(rawHostHeader, parsedSource.protocol);
  return Boolean(sourceHost && targetHost && sourceHost === targetHost);
}

module.exports = {
  GOOGLE_JWKS_URL,
  GoogleTokenVerificationError,
  isValidGoogleClientId,
  getConfiguredGoogleClientId,
  verifyGoogleIdToken,
  isSameOriginBrowserRequest,
  resetJwksCache
};
