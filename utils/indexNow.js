'use strict';

const crypto = require('crypto');

const CANONICAL_HOST = 'pixelcraftaitools.com';
const CANONICAL_ORIGIN = `https://${CANONICAL_HOST}`;
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const KEY_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;
const BING_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;
const DISALLOWED_PATH_PREFIXES = ['/api/', '/auth/', '/p/', '/uploads/', '/controlroom', '/login', '/logout', '/admin'];
const DISALLOWED_EXACT_PATHS = new Set(['/hub.html', '/login.html', '/offline.html', '/blog.html', '/index.html']);

const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_URLS_PER_BATCH = 100;

/**
 * Resolve validated Bing Webmaster XML verification token from environment without storing secrets in code.
 */
function getBingVerificationToken(env = process.env) {
  const raw = String((env && env.BING_SITE_VERIFICATION) || '').trim();
  if (!BING_TOKEN_PATTERN.test(raw)) return null;
  return raw;
}

/**
 * Render valid BingSiteAuth.xml payload for a verified environment token.
 */
function buildBingSiteAuthXml(token) {
  return `<?xml version="1.0"?>\n<users>\n\t<user>${token}</user>\n</users>\n`;
}

/**
 * Return IndexNow readiness configuration while keeping submission disabled until explicitly enabled with a valid key.
 */
function getIndexNowConfig(env = process.env) {
  const enabled = String((env && env.INDEXNOW_ENABLED) || '').trim().toLowerCase() === 'true';
  const rawKey = String((env && env.INDEXNOW_KEY) || '').trim();
  const keyValid = KEY_PATTERN.test(rawKey);
  const key = enabled && keyValid ? rawKey : null;
  const host = CANONICAL_HOST;
  const keyLocation = key ? `${CANONICAL_ORIGIN}/${key}.txt` : null;

  return {
    enabled: Boolean(enabled && keyValid),
    configured: keyValid,
    host,
    key,
    keyLocation
  };
}

/**
 * Constant-time check verifying whether a requested static path matches `<INDEXNOW_KEY>.txt` when enabled.
 */
function matchesIndexNowKeyFile(reqPath, env = process.env) {
  const cfg = getIndexNowConfig(env);
  if (!cfg.enabled || !cfg.key) return false;
  const expectedPath = `/${cfg.key}.txt`;
  const actualPath = String(reqPath || '');
  const a = Buffer.from(actualPath, 'utf8');
  const b = Buffer.from(expectedPath, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Filter candidate URLs to canonical, indexable https://pixelcraftaitools.com URLs only.
 */
function filterCanonicalIndexableUrls(urls = []) {
  const seen = new Set();
  const accepted = [];
  const rejected = [];

  for (const raw of Array.isArray(urls) ? urls : []) {
    if (accepted.length >= MAX_URLS_PER_BATCH) {
      rejected.push({ url: String(raw || ''), reason: 'batch_limit_exceeded' });
      continue;
    }
    let parsed;
    try {
      const candidate = String(raw || '').trim();
      parsed = candidate.startsWith('/')
        ? new URL(candidate, CANONICAL_ORIGIN)
        : new URL(candidate);
    } catch (_) {
      rejected.push({ url: String(raw || ''), reason: 'invalid_url' });
      continue;
    }

    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== CANONICAL_HOST) {
      rejected.push({ url: parsed.toString(), reason: 'non_canonical_origin' });
      continue;
    }
    if (parsed.search || parsed.hash) {
      rejected.push({ url: parsed.toString(), reason: 'query_or_hash_not_canonical' });
      continue;
    }

    const pathname = parsed.pathname;
    if (
      DISALLOWED_EXACT_PATHS.has(pathname.toLowerCase()) ||
      DISALLOWED_PATH_PREFIXES.some(prefix => pathname.toLowerCase().startsWith(prefix))
    ) {
      rejected.push({ url: parsed.toString(), reason: 'non_indexable_route' });
      continue;
    }

    const canonical = `${CANONICAL_ORIGIN}${pathname}`;
    if (seen.has(canonical)) {
      rejected.push({ url: canonical, reason: 'duplicate_in_batch' });
      continue;
    }
    seen.add(canonical);
    accepted.push(canonical);
  }

  return { accepted, rejected };
}

/**
 * Create a rate-limited, fail-safe IndexNow submission helper with per-URL deduplication.
 */
function createIndexNowSubmitter({ fetchImpl = null, cooldownMs = DEFAULT_COOLDOWN_MS, timeoutMs = 8000 } = {}) {
  const recentSubmissions = new Map();

  function pruneExpired(now) {
    for (const [url, ts] of recentSubmissions.entries()) {
      if (now - ts >= cooldownMs) recentSubmissions.delete(url);
    }
  }

  async function submitUrls(urls, env = process.env) {
    const cfg = getIndexNowConfig(env);
    if (!cfg.enabled) {
      return {
        submitted: false,
        reason: 'indexnow_disabled',
        acceptedCount: 0,
        skippedCount: Array.isArray(urls) ? urls.length : 0
      };
    }

    const { accepted, rejected } = filterCanonicalIndexableUrls(urls);
    const now = Date.now();
    pruneExpired(now);

    const pending = [];
    const deduped = [];
    for (const url of accepted) {
      const last = recentSubmissions.get(url);
      if (last && (now - last < cooldownMs)) {
        deduped.push({ url, reason: 'cooldown_duplicate' });
      } else {
        pending.push(url);
      }
    }

    if (pending.length === 0) {
      return {
        submitted: false,
        reason: 'no_eligible_urls',
        acceptedCount: 0,
        rejected: rejected.concat(deduped)
      };
    }

    const activeFetch = fetchImpl || globalThis.fetch;
    if (typeof activeFetch !== 'function') {
      return {
        submitted: false,
        reason: 'fetch_unavailable',
        acceptedCount: 0,
        rejected
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
      const response = await activeFetch(INDEXNOW_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          host: cfg.host,
          key: cfg.key,
          keyLocation: cfg.keyLocation,
          urlList: pending
        }),
        signal: controller.signal
      });

      const ok = Boolean(response && (response.ok || response.status === 200 || response.status === 202));
      if (ok) {
        for (const u of pending) recentSubmissions.set(u, now);
      }

      return {
        submitted: ok,
        status: response ? response.status : 0,
        acceptedUrls: ok ? pending : [],
        rejected: rejected.concat(deduped)
      };
    } catch (err) {
      return {
        submitted: false,
        reason: 'provider_request_failed',
        error: err && err.message ? err.message : 'Request failed',
        acceptedCount: 0,
        rejected: rejected.concat(deduped)
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { submitUrls, recentSubmissions };
}

module.exports = {
  CANONICAL_HOST,
  CANONICAL_ORIGIN,
  getBingVerificationToken,
  buildBingSiteAuthXml,
  getIndexNowConfig,
  matchesIndexNowKeyFile,
  filterCanonicalIndexableUrls,
  createIndexNowSubmitter
};
