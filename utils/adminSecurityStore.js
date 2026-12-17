const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const AdminPasskey = require('../models/AdminPasskey');
const telemetryStore = require('./telemetryStore');

const PASSKEYS_FALLBACK_PATH = path.join(telemetryStore.DATA_DIR, 'admin_passkeys.json');

const PRODUCTION_RP_HOSTS = new Set([
  'pixelcraftaitools.com',
  'www.pixelcraftaitools.com',
  'pixelcraft-ai-94y5.onrender.com'
]);

const LOCAL_RP_HOSTS = new Set(['localhost', '127.0.0.1']);

// In-memory active session registry & remote kill-switch set (keyed by SHA-256 hash of req.sessionID)
const activeAdminSessions = new Map();
const revokedSessionHashes = new Set();
const MAX_ADMIN_SESSION_AGE_MS = 2 * 60 * 60 * 1000;

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

function ensureDataDir() {
  const dir = telemetryStore.DATA_DIR;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function cleanLabel(str, maxLen = 80) {
  return String(str ?? '')
    .replace(/[\r\n\0<>]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function hashSessionId(rawSessionId) {
  if (!rawSessionId || typeof rawSessionId !== 'string') return '';
  return crypto.createHash('sha256').update(rawSessionId).digest('hex');
}

function getExtraAllowedRpIds() {
  const raw = String(process.env.WEBAUTHN_RP_ID || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw.split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

function resolveWebAuthnContext(req) {
  const rawHost = String((req && (req.get('host') || req.headers?.host)) || '').trim().toLowerCase();
  if (!rawHost) {
    return { valid: false, error: 'Missing Host header for WebAuthn verification.' };
  }

  let hostname = rawHost;
  let port = '';
  if (rawHost.startsWith('[')) {
    const endIdx = rawHost.indexOf(']');
    hostname = endIdx !== -1 ? rawHost.slice(0, endIdx + 1) : rawHost;
    port = endIdx !== -1 ? rawHost.slice(endIdx + 1) : '';
  } else if (rawHost.includes(':')) {
    const idx = rawHost.lastIndexOf(':');
    hostname = rawHost.slice(0, idx);
    port = rawHost.slice(idx);
  }

  const extraRpIds = getExtraAllowedRpIds();
  const isProdHost = PRODUCTION_RP_HOSTS.has(hostname);
  const isLocalHost = LOCAL_RP_HOSTS.has(hostname);
  const isCustomAllowed = extraRpIds.has(hostname);

  if (!isProdHost && !isLocalHost && !isCustomAllowed) {
    return {
      valid: false,
      error: `Host "${hostname}" is not an authorized WebAuthn Relying Party domain.`
    };
  }

  const forwardedProto = String((req.headers && req.headers['x-forwarded-proto']) || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = forwardedProto === 'https' || req.secure || isProdHost ? 'https' : 'http';
  const origin = `${proto}://${hostname}${port}`;

  const expectedOrigins = new Set([origin]);
  if (isProdHost) {
    expectedOrigins.add(`https://${hostname}`);
    expectedOrigins.add('https://pixelcraftaitools.com');
    expectedOrigins.add('https://www.pixelcraftaitools.com');
  }
  if (isLocalHost) {
    expectedOrigins.add(`http://${hostname}${port}`);
    expectedOrigins.add(`https://${hostname}${port}`);
  }
  if (process.env.WEBAUTHN_ORIGIN) {
    String(process.env.WEBAUTHN_ORIGIN)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .forEach(o => expectedOrigins.add(o));
  }

  return {
    valid: true,
    rpName: 'PixelCraft AI Control Room',
    rpID: hostname,
    origin,
    expectedOrigins: Array.from(expectedOrigins),
    isLoopbackIpLiteral: hostname === '127.0.0.1'
  };
}

// --- Passkey File Fallback Helpers ---
function loadFallbackPasskeys() {
  try {
    if (!fs.existsSync(PASSKEYS_FALLBACK_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(PASSKEYS_FALLBACK_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveFallbackPasskeys(list) {
  try {
    ensureDataDir();
    fs.writeFileSync(PASSKEYS_FALLBACK_PATH, JSON.stringify(list, null, 2), 'utf8');
  } catch (e) { }
}

async function listPasskeys({ rpId = null, includeRevoked = false } = {}) {
  let docs = [];
  if (isDbConnected()) {
    try {
      const q = {};
      if (rpId) q.rpId = rpId;
      if (!includeRevoked) q.revoked = false;
      docs = await AdminPasskey.find(q).sort({ createdAt: -1 }).lean();
      return docs;
    } catch (e) { }
  }
  docs = loadFallbackPasskeys();
  return docs
    .filter(d => (!rpId || d.rpId === rpId) && (includeRevoked || !d.revoked))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

async function findPasskeyByCredentialId(credentialId, { rpId = null } = {}) {
  const cid = String(credentialId || '').trim();
  if (!cid) return null;
  if (isDbConnected()) {
    try {
      const q = { credentialId: cid, revoked: false };
      if (rpId) q.rpId = rpId;
      return await AdminPasskey.findOne(q).lean();
    } catch (e) { }
  }
  const all = loadFallbackPasskeys();
  return all.find(d => d.credentialId === cid && !d.revoked && (!rpId || d.rpId === rpId)) || null;
}

async function saveNewPasskey(record) {
  const payload = {
    credentialId: String(record.credentialId || '').trim(),
    publicKeyB64: String(record.publicKeyB64 || '').trim(),
    counter: Math.max(0, Number(record.counter || 0)),
    transports: Array.isArray(record.transports) ? record.transports.slice(0, 8) : [],
    deviceType: String(record.deviceType || 'singleDevice').slice(0, 32),
    backedUp: Boolean(record.backedUp),
    aaguid: String(record.aaguid || '').slice(0, 64),
    fmt: String(record.fmt || 'none').slice(0, 32),
    rpId: String(record.rpId || 'localhost').toLowerCase().slice(0, 120),
    label: cleanLabel(record.label || 'Authorized Device', 80) || 'Authorized Device',
    deviceKind: ['laptop', 'mobile', 'tablet', 'security-key', 'unknown'].includes(record.deviceKind)
      ? record.deviceKind
      : 'laptop',
    os: cleanLabel(record.os || '', 64),
    browser: cleanLabel(record.browser || '', 64),
    registeredIp: cleanLabel(record.registeredIp || '', 64),
    registeredLocation: cleanLabel(record.registeredLocation || '', 160),
    lastUsedAt: new Date(),
    lastUsedIp: cleanLabel(record.registeredIp || '', 64),
    lastUsedLocation: cleanLabel(record.registeredLocation || '', 160),
    cloningSuspected: false,
    revoked: false,
    createdAt: new Date()
  };

  if (isDbConnected()) {
    const doc = await AdminPasskey.create(payload);
    return doc.toObject();
  }

  const all = loadFallbackPasskeys();
  const filtered = all.filter(d => d.credentialId !== payload.credentialId);
  const localDoc = Object.assign({ _id: crypto.randomBytes(12).toString('hex') }, payload);
  filtered.unshift(localDoc);
  saveFallbackPasskeys(filtered);
  return localDoc;
}

async function updatePasskeyUsage(credentialId, updates = {}) {
  const cid = String(credentialId || '').trim();
  if (!cid) return null;

  const setObj = {
    counter: Math.max(0, Number(updates.counter || 0)),
    lastUsedAt: updates.lastUsedAt || new Date(),
    lastUsedIp: cleanLabel(updates.lastUsedIp || '', 64),
    lastUsedLocation: cleanLabel(updates.lastUsedLocation || '', 160)
  };
  if (updates.deviceType) setObj.deviceType = String(updates.deviceType).slice(0, 32);
  if (updates.backedUp !== undefined) setObj.backedUp = Boolean(updates.backedUp);

  if (isDbConnected()) {
    try {
      return await AdminPasskey.findOneAndUpdate(
        { credentialId: cid },
        { $set: setObj },
        { new: true }
      ).lean();
    } catch (e) { }
  }

  const all = loadFallbackPasskeys();
  const idx = all.findIndex(d => d.credentialId === cid);
  if (idx !== -1) {
    all[idx] = Object.assign({}, all[idx], setObj);
    saveFallbackPasskeys(all);
    return all[idx];
  }
  return null;
}

async function flagPasskeyCloning(credentialId) {
  const cid = String(credentialId || '').trim();
  if (!cid) return null;
  if (isDbConnected()) {
    try {
      return await AdminPasskey.findOneAndUpdate(
        { credentialId: cid },
        { $set: { cloningSuspected: true, revoked: true } },
        { new: true }
      ).lean();
    } catch (e) { }
  }
  const all = loadFallbackPasskeys();
  const idx = all.findIndex(d => d.credentialId === cid);
  if (idx !== -1) {
    all[idx].cloningSuspected = true;
    all[idx].revoked = true;
    saveFallbackPasskeys(all);
    return all[idx];
  }
  return null;
}

async function renamePasskey(idOrCredId, label) {
  const target = String(idOrCredId || '').trim();
  const clean = cleanLabel(label, 80);
  if (!target || !clean) return null;

  if (isDbConnected()) {
    try {
      const q = /^[a-fA-F0-9]{24}$/.test(target)
        ? { $or: [{ _id: target }, { credentialId: target }], revoked: false }
        : { credentialId: target, revoked: false };
      return await AdminPasskey.findOneAndUpdate(q, { $set: { label: clean } }, { new: true }).lean();
    } catch (e) { }
  }
  const all = loadFallbackPasskeys();
  const idx = all.findIndex(d => !d.revoked && (String(d._id) === target || d.credentialId === target));
  if (idx !== -1) {
    all[idx].label = clean;
    saveFallbackPasskeys(all);
    return all[idx];
  }
  return null;
}

async function revokePasskey(idOrCredId) {
  const target = String(idOrCredId || '').trim();
  if (!target) return null;

  if (isDbConnected()) {
    try {
      const q = /^[a-fA-F0-9]{24}$/.test(target)
        ? { $or: [{ _id: target }, { credentialId: target }] }
        : { credentialId: target };
      return await AdminPasskey.findOneAndUpdate(q, { $set: { revoked: true } }, { new: true }).lean();
    } catch (e) { }
  }
  const all = loadFallbackPasskeys();
  const idx = all.findIndex(d => String(d._id) === target || d.credentialId === target);
  if (idx !== -1) {
    all[idx].revoked = true;
    saveFallbackPasskeys(all);
    return all[idx];
  }
  return null;
}

function sanitizePasskeyForUi(doc) {
  if (!doc) return null;
  const cid = String(doc.credentialId || '');
  const maskedCid = cid.length > 14 ? `${cid.slice(0, 6)}...${cid.slice(-6)}` : cid;
  return {
    id: String(doc._id || cid),
    credentialId: cid,
    credentialIdMasked: maskedCid,
    label: doc.label || 'Authorized Device',
    deviceKind: doc.deviceKind || 'laptop',
    os: doc.os || '',
    browser: doc.browser || '',
    rpId: doc.rpId || '',
    deviceType: doc.deviceType || 'singleDevice',
    backedUp: Boolean(doc.backedUp),
    counter: Number(doc.counter || 0),
    transports: Array.isArray(doc.transports) ? doc.transports : [],
    registeredIp: doc.registeredIp || '',
    registeredLocation: doc.registeredLocation || '',
    lastUsedAt: doc.lastUsedAt || null,
    lastUsedIp: doc.lastUsedIp || '',
    lastUsedLocation: doc.lastUsedLocation || '',
    cloningSuspected: Boolean(doc.cloningSuspected),
    revoked: Boolean(doc.revoked),
    createdAt: doc.createdAt || null
  };
}

// --- Active Admin Session Registry ---
function pruneExpiredAdminSessions() {
  const now = Date.now();
  for (const [hash, rec] of activeAdminSessions.entries()) {
    if (revokedSessionHashes.has(hash) || (now - (rec.loggedInAt || 0) > MAX_ADMIN_SESSION_AGE_MS)) {
      activeAdminSessions.delete(hash);
    }
  }
  if (revokedSessionHashes.size > 500) {
    const arr = Array.from(revokedSessionHashes);
    revokedSessionHashes.clear();
    arr.slice(-200).forEach(h => revokedSessionHashes.add(h));
  }
}

function registerAdminSession(req, meta = {}) {
  const sid = req && req.sessionID;
  if (!sid) return null;
  pruneExpiredAdminSessions();
  const hash = hashSessionId(sid);
  revokedSessionHashes.delete(hash);

  const now = Date.now();
  const record = {
    sessionHash: hash,
    shortId: hash.slice(0, 10),
    authMethod: meta.authMethod || 'password',
    passkeyLabel: cleanLabel(meta.passkeyLabel || '', 80),
    ipAddress: cleanLabel(meta.ipAddress || '', 64),
    locationLabel: cleanLabel(meta.locationLabel || '', 160),
    verifiedLocationLabel: cleanLabel(meta.verifiedLocationLabel || '', 160),
    isp: cleanLabel(meta.isp || '', 80),
    deviceSummary: cleanLabel(meta.deviceSummary || '', 120),
    deviceType: cleanLabel(meta.deviceType || 'Desktop', 32),
    loggedInAt: now,
    lastSeenAt: now,
    deskLocked: false,
    sudoVerifiedAt: meta.sudoVerifiedAt || now
  };
  activeAdminSessions.set(hash, record);
  return record;
}

function touchAdminSession(req, updates = {}) {
  const sid = req && req.sessionID;
  if (!sid) return;
  const hash = hashSessionId(sid);
  if (revokedSessionHashes.has(hash)) return;
  const existing = activeAdminSessions.get(hash);
  const now = Date.now();
  if (!existing) {
    if (req.session && req.session.isAdmin) {
      activeAdminSessions.set(hash, Object.assign({
        sessionHash: hash,
        shortId: hash.slice(0, 10),
        authMethod: req.session.adminAuthMethod || 'password',
        passkeyLabel: req.session.adminPasskeyLabel || '',
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown',
        locationLabel: req.session.adminLocationLabel || '',
        verifiedLocationLabel: req.session.adminVerifiedLocationLabel || '',
        isp: req.session.adminIsp || '',
        deviceSummary: req.session.adminDeviceSummary || '',
        deviceType: req.session.adminDeviceType || 'Desktop',
        loggedInAt: req.session.adminLoggedInAt || now,
        lastSeenAt: now,
        deskLocked: Boolean(req.session.adminDeskLocked),
        sudoVerifiedAt: req.session.adminSudoVerifiedAt || 0
      }, updates));
    }
    return;
  }
  Object.assign(existing, { lastSeenAt: now }, updates);
}

function isSessionRevoked(rawSessionId) {
  if (!rawSessionId) return false;
  return revokedSessionHashes.has(hashSessionId(rawSessionId));
}

function removeAdminSession(rawSessionId) {
  if (!rawSessionId) return;
  const hash = hashSessionId(rawSessionId);
  activeAdminSessions.delete(hash);
  revokedSessionHashes.add(hash);
}

function listActiveAdminSessions(currentRawSessionId) {
  pruneExpiredAdminSessions();
  const currentHash = hashSessionId(currentRawSessionId || '');
  return Array.from(activeAdminSessions.values())
    .filter(rec => !revokedSessionHashes.has(rec.sessionHash))
    .map(rec => ({
      shortId: rec.shortId,
      sessionHash: rec.sessionHash,
      isCurrent: rec.sessionHash === currentHash,
      authMethod: rec.authMethod,
      passkeyLabel: rec.passkeyLabel,
      ipAddress: rec.ipAddress,
      locationLabel: rec.locationLabel,
      verifiedLocationLabel: rec.verifiedLocationLabel,
      isp: rec.isp,
      deviceSummary: rec.deviceSummary,
      deviceType: rec.deviceType,
      loggedInAt: new Date(rec.loggedInAt).toISOString(),
      lastSeenAt: new Date(rec.lastSeenAt).toISOString(),
      deskLocked: Boolean(rec.deskLocked)
    }))
    .sort((a, b) => (a.isCurrent === b.isCurrent ? new Date(b.lastSeenAt) - new Date(a.lastSeenAt) : (a.isCurrent ? -1 : 1)));
}

function revokeOtherAdminSessions(currentRawSessionId) {
  const currentHash = hashSessionId(currentRawSessionId || '');
  let count = 0;
  for (const hash of Array.from(activeAdminSessions.keys())) {
    if (hash !== currentHash) {
      revokedSessionHashes.add(hash);
      activeAdminSessions.delete(hash);
      count++;
    }
  }
  return count;
}

function revokeSessionByHash(targetHash) {
  const clean = String(targetHash || '').trim();
  if (!clean) return false;
  revokedSessionHashes.add(clean);
  return activeAdminSessions.delete(clean);
}

function getDefaultAdminSecurity() {
  return {
    sudoModeEnabled: true,
    sudoGraceMinutes: 5,
    idleLockMinutes: 15,
    panicFrozen: false,
    panicFrozenAt: null,
    panicFrozenReason: '',
    autoPromptPasskey: false,
    requirePrecisionCity: false
  };
}

function isSudoVerified(req, secCfg = {}) {
  if (secCfg && secCfg.sudoModeEnabled === false) return true;
  if (!req || !req.session || !req.session.adminSudoVerifiedAt) return false;
  const graceMs = Math.max(1, Math.min(60, Number(secCfg.sudoGraceMinutes || 5))) * 60 * 1000;
  return (Date.now() - Number(req.session.adminSudoVerifiedAt)) <= graceMs;
}

function inferDeviceKind(device = {}, transports = []) {
  const dt = String(device.deviceType || '').toLowerCase();
  const os = String(device.os || '').toLowerCase();
  if (Array.isArray(transports) && transports.includes('usb') && !transports.includes('internal')) {
    return 'security-key';
  }
  if (dt === 'mobile' || os.includes('android') || os.includes('ios')) return 'mobile';
  if (dt === 'tablet') return 'tablet';
  return 'laptop';
}

module.exports = {
  resolveWebAuthnContext,
  listPasskeys,
  findPasskeyByCredentialId,
  saveNewPasskey,
  updatePasskeyUsage,
  flagPasskeyCloning,
  renamePasskey,
  revokePasskey,
  sanitizePasskeyForUi,
  registerAdminSession,
  touchAdminSession,
  isSessionRevoked,
  removeAdminSession,
  listActiveAdminSessions,
  revokeOtherAdminSessions,
  revokeSessionByHash,
  getDefaultAdminSecurity,
  isSudoVerified,
  inferDeviceKind,
  cleanLabel,
  hashSessionId
};
