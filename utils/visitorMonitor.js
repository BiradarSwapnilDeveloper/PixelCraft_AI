const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const telegramAlert = require('./telegramAlert');
const { sendTelegramAlert } = telegramAlert;

const SETTINGS_FILE = path.join(__dirname, '..', 'monitor-settings.json');

const DEFAULT_MONITOR_SETTINGS = {
  enableNewVisitorTelegram: true, // Alerts on Visit #1 (auto-deduped with telemetryStore Guest Visits; always alerts logged-in users)
  enableReturningTelegram: true,
  enableScrollSummaryTelegram: true,
  enableReturningLoginTelegram: true,
  ignoreBots: true,
  maskIpInTelegram: true,
  sessionTimeoutMinutes: 30,
  newTabReturnGapMinutes: 1,
  minReturnTelegramCooldownMinutes: 1,
  vipThresholdVisits: 5,
  minScrollForSummaryAlert: 15
};

let cachedSettings = null;
let lastTelegramDebug = null;

function recordTelegramDebug(entry = {}) {
  lastTelegramDebug = {
    at: new Date().toISOString(),
    kind: String(entry.kind || 'unknown'),
    status: String(entry.status || 'unknown'),
    reason: String(entry.reason || ''),
    visitorCode: String(entry.visitorCode || ''),
    visitCount: Number(entry.visitCount || 0)
  };
  return lastTelegramDebug;
}

function getLastTelegramDebug() {
  return lastTelegramDebug ? { ...lastTelegramDebug } : null;
}

function sanitizeMonitorSettings(input = {}) {
  const s = { ...DEFAULT_MONITOR_SETTINGS, ...(cachedSettings || {}) };
  const boolFields = [
    'enableNewVisitorTelegram',
    'enableReturningTelegram',
    'enableScrollSummaryTelegram',
    'enableReturningLoginTelegram',
    'ignoreBots',
    'maskIpInTelegram'
  ];
  for (const key of boolFields) {
    if (typeof input[key] === 'boolean') s[key] = input[key];
  }
  const numBounds = {
    sessionTimeoutMinutes: [5, 1440],
    newTabReturnGapMinutes: [0, 120],
    minReturnTelegramCooldownMinutes: [0, 1440],
    vipThresholdVisits: [2, 100],
    minScrollForSummaryAlert: [0, 100]
  };
  for (const [key, [min, max]] of Object.entries(numBounds)) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== '') {
      const val = Number(input[key]);
      if (Number.isFinite(val)) {
        s[key] = Math.round(Math.min(max, Math.max(min, val)));
      }
    }
  }
  return s;
}

function getMonitorSettings() {
  if (cachedSettings) return cachedSettings;
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      cachedSettings = sanitizeMonitorSettings(raw);
      return cachedSettings;
    }
  } catch (err) {
    console.warn('Monitor settings load fallback:', err.message);
  }
  cachedSettings = { ...DEFAULT_MONITOR_SETTINGS };
  return cachedSettings;
}

function updateMonitorSettings(patch = {}) {
  cachedSettings = sanitizeMonitorSettings(patch);
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(cachedSettings, null, 2), 'utf8');
  } catch (err) {
    console.warn('Monitor settings save warning:', err.message);
  }
  return cachedSettings;
}

// Escape HTML entities for safe Telegram HTML parse_mode
function escapeTgHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Neutralize CSV formula injection (Excel/Sheets DDE)
function safeCsvCell(value) {
  let str = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function isPrivateIp(ip) {
  if (!ip || !net.isIP(ip)) return true;
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some(n => isNaN(n) || n < 0 || n > 255)) return true;
    if (p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  if (lower.includes('::ffff:')) {
    const v4 = lower.split('::ffff:')[1];
    if (net.isIPv4(v4)) return isPrivateIp(v4);
  }
  return false;
}

function getClientIp(req) {
  let ip = req.headers['cf-connecting-ip']
    || req.headers['x-forwarded-for']
    || req.headers['x-real-ip']
    || (req.socket && req.socket.remoteAddress)
    || req.ip
    || '127.0.0.1';
  if (Array.isArray(ip)) ip = ip[0];
  ip = String(ip).split(',')[0].trim();
  if (ip === '::1' || ip === '::ffff:127.0.0.1') ip = '127.0.0.1';
  if (ip.startsWith('::ffff:')) {
    const maybeV4 = ip.slice(7);
    if (net.isIPv4(maybeV4)) ip = maybeV4;
  }
  return ip.slice(0, 64);
}

function maskIp(ip) {
  if (!ip || ip === 'Unknown') return 'Unknown';
  if (ip === '127.0.0.1') return '127.0.0.1';
  if (net.isIPv4(ip)) {
    return ip.replace(/\.\d+\.\d+$/, '.xxx.xxx');
  }
  if (net.isIPv6(ip)) {
    const parts = ip.split(':');
    return parts.slice(0, 3).join(':') + ':xxxx:xxxx';
  }
  return 'Hidden';
}

function getDisplayIp(ip, settings = getMonitorSettings()) {
  if (!ip) return 'Unknown';
  return settings.maskIpInTelegram ? maskIp(ip) : ip;
}

function parseUserAgent(uaRaw = '') {
  const ua = String(uaRaw || '').slice(0, 512);
  let deviceType = 'Desktop';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) deviceType = 'Tablet';
  else if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini|windows phone/i.test(ua)) deviceType = 'Mobile';

  let os = 'Unknown';
  if (/windows nt 10\.0/i.test(ua)) os = 'Windows 10/11';
  else if (/windows nt/i.test(ua)) os = 'Windows';
  else if (/android\s([\d.]+)/i.test(ua)) os = 'Android ' + ua.match(/android\s([\d.]+)/i)[1].split('.')[0];
  else if (/iphone|ipad|ipod/i.test(ua)) {
    const m = ua.match(/os\s([\d_]+)/i);
    os = 'iOS' + (m ? ' ' + m[1].split('_')[0] : '');
  } else if (/mac os x/i.test(ua)) os = 'macOS';
  else if (/cros/i.test(ua)) os = 'ChromeOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Unknown';
  if (/edg\/([\d.]+)/i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/firefox\/([\d.]+)/i.test(ua)) browser = 'Firefox';
  else if (/brave/i.test(ua)) browser = 'Brave';
  else if (/chrome\/([\d.]+)/i.test(ua) && !/edg|opr/i.test(ua)) browser = 'Chrome';
  else if (/safari\/([\d.]+)/i.test(ua) && !/chrome|crios|android/i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'cURL';
  else if (/python/i.test(ua)) browser = 'Python HTTP';

  return { deviceType, os, browser };
}

function detectBot(uaRaw = '', isWebdriver = false, headers = {}) {
  const ua = String(uaRaw || '');
  if (!ua.trim()) return { isBot: true, reason: 'Empty User-Agent', riskScore: 80 };
  if (isWebdriver) return { isBot: true, reason: 'WebDriver Automation', riskScore: 85 };

  const botRegex = /googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|sogou|exabot|facebot|ia_archiver|semrushbot|ahrefsbot|mj12bot|dotbot|bytespider|gptbot|claudebot|anthropic-ai|ccbot|perplexitybot|applebot|uptimerobot|pingdom|statuscake|render\.com|healthcheck|lighthouse|gtmetrix|pagespeed|headlesschrome|phantomjs|puppeteer|playwright|selenium|curl\/|wget\/|python-requests|python-urllib|axios\/|node-fetch|go-http-client|scrapy|bot\b|crawler|spider/i;
  const match = ua.match(botRegex);
  if (match) {
    return { isBot: true, reason: `UA Match: ${match[0]}`, riskScore: 90 };
  }

  let riskScore = 0;
  let reasons = [];
  if (!headers['accept-language']) {
    riskScore += 20;
    reasons.push('Missing Accept-Language');
  }
  if (ua.length < 25) {
    riskScore += 25;
    reasons.push('Short User-Agent');
  }
  return { isBot: false, reason: reasons.join(', '), riskScore };
}

function classifyTrafficSource(referrerRaw = '', utmSource = '') {
  const utm = String(utmSource || '').trim().toLowerCase();
  if (utm) {
    if (/google|bing|yahoo|duckduck/i.test(utm)) return 'Search (UTM)';
    if (/twitter|x\.com|facebook|instagram|linkedin|reddit|youtube|whatsapp|telegram/i.test(utm)) return 'Social (UTM)';
    return `Campaign (${utm.slice(0, 20)})`;
  }
  const ref = String(referrerRaw || '').trim();
  if (!ref || ref === 'Direct') return 'Direct';
  try {
    const parsed = new URL(ref);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'pixelcraftaitools.com' || host.endsWith('.pixelcraftaitools.com') || host === 'localhost' || host === '127.0.0.1') {
      return 'Internal';
    }
    if (/google\.|bing\.|yahoo\.|duckduckgo\.|yandex\.|baidu\.|ecosia\./i.test(host)) return 'Organic Search';
    if (/facebook\.|fb\.com|instagram\.|twitter\.|x\.com|t\.co|linkedin\.|reddit\.|youtube\.|youtu\.be|pinterest\.|quora\.|telegram\.|whatsapp\./i.test(host)) return 'Social';
    if (/github\.com|gitlab\.com|stackoverflow\.com|dev\.to|medium\.com/i.test(host)) return 'Developer / Tech';
    return `Referral (${host.slice(0, 24)})`;
  } catch (e) {
    return 'Referral';
  }
}

function sanitizePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '/';
  const clean = rawPath.split('?')[0].split('#')[0].trim().slice(0, 140);
  if (!clean.startsWith('/')) return '/' + clean;
  return clean || '/';
}

function sanitizeShortText(val, maxLen = 120) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function clampNumber(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isValidVisitorId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

function generateVisitorId() {
  return 'v_' + crypto.randomBytes(12).toString('hex');
}

function generateShortCode(visitorId) {
  const hash = crypto.createHash('sha256').update(String(visitorId)).digest('hex').slice(0, 6).toUpperCase();
  return `VIS-${hash}`;
}

function generateSessionId() {
  return 's_' + crypto.randomBytes(8).toString('hex');
}

function getIstDateKey(date = new Date()) {
  try {
    return new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
  } catch (e) {
    return new Date(date).toISOString().slice(0, 10);
  }
}

function formatIstTimestamp(date = new Date()) {
  try {
    return new Date(date).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short'
    }) + ' IST';
  } catch (e) {
    return new Date(date).toISOString();
  }
}

function formatDuration(totalSeconds = 0) {
  const sec = Math.max(0, Math.round(totalSeconds || 0));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

function formatGap(minutes = 0) {
  const m = Math.max(0, Math.round(minutes || 0));
  if (m <= 0) return 'Just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
}

function computeStreakDays(activeDays = []) {
  if (!Array.isArray(activeDays) || activeDays.length === 0) return 1;
  const sorted = [...new Set(activeDays)].sort().reverse();
  let streak = 1;
  for (let i = 0; i < sorted.length - 1; i++) {
    const curr = new Date(sorted[i] + 'T00:00:00Z');
    const prev = new Date(sorted[i + 1] + 'T00:00:00Z');
    const diffDays = Math.round((curr - prev) / (24 * 60 * 60 * 1000));
    if (diffDays === 1) streak++;
    else if (diffDays > 1) break;
  }
  return streak;
}

function classifyEngagementType({ toolsCompletedCount = 0, toolsOpenedCount = 0, scrollDepthPercent = 0, activeSeconds = 0, visitCount = 1 }) {
  if (visitCount >= 5 && (toolsCompletedCount >= 1 || toolsOpenedCount >= 2 || scrollDepthPercent >= 60)) {
    return 'Power Returner';
  }
  if ((toolsCompletedCount >= 1 || toolsOpenedCount >= 3) && scrollDepthPercent >= 50) {
    return 'Deep User';
  }
  if (toolsOpenedCount >= 1 || toolsCompletedCount >= 1) {
    return 'Tool Used';
  }
  if (scrollDepthPercent >= 50 && activeSeconds >= 20) {
    return 'Explorer';
  }
  if (scrollDepthPercent >= 20) {
    return 'Scroll Only';
  }
  if (activeSeconds < 10 && scrollDepthPercent < 15) {
    return 'Bounce';
  }
  return 'No Interaction';
}

function computeEngagementScore({ visitCount = 1, avgScrollDepth = 0, maxScrollDepth = 0, totalActiveSeconds = 0, totalPageViews = 1, toolsOpened = 0, toolsCompleted = 0, downloads = 0 }) {
  const visitPts = Math.min(28, Math.log2(Math.max(1, visitCount) + 1) * 9);
  const scrollPts = Math.min(22, ((avgScrollDepth * 0.7) + (maxScrollDepth * 0.3)) * 0.22);
  const timePts = Math.min(18, Math.min(600, totalActiveSeconds) / 600 * 18);
  const pagePts = Math.min(12, Math.min(12, totalPageViews));
  const toolPts = Math.min(20, (toolsOpened * 2.5) + (toolsCompleted * 5) + (downloads * 4));
  return Math.round(Math.min(100, visitPts + scrollPts + timePts + pagePts + toolPts));
}

function classifyLoyaltyTier(visitCount = 1, vipThreshold = 5) {
  if (visitCount >= Math.max(10, vipThreshold * 2)) return 'Legend';
  if (visitCount >= vipThreshold) return 'VIP';
  if (visitCount >= 3) return 'Frequent';
  if (visitCount >= 2) return 'Returning';
  return 'New';
}

function getVisitorDisplayName(visitor) {
  if (!visitor) return 'Unknown Visitor';
  if (visitor.alias && visitor.alias.trim()) return visitor.alias.trim();
  if (visitor.userName && visitor.userName.trim()) return visitor.userName.trim();
  return visitor.shortCode || generateShortCode(visitor.visitorId || 'anon');
}

// Cached Geo-IP lookup (24h TTL, capped at 2000 entries, SSRF-safe)
const geoCache = new Map();
const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

async function lookupGeoIp(ip) {
  if (!ip || ip === '127.0.0.1' || isPrivateIp(ip)) {
    return { city: 'Local', region: '', country: 'Environment', countryCode: 'LC', isp: 'Localhost', lat: null, lon: null, geoPrecision: 'local' };
  }
  const cached = geoCache.get(ip);
  if (cached && (Date.now() - cached.ts < GEO_CACHE_TTL_MS)) {
    return cached.data;
  }
  // Prefer main's multi-provider Geo-IP engine when available
  try {
    const telemetryStore = require('./telemetryStore');
    if (telemetryStore && typeof telemetryStore.resolveIpGeo === 'function') {
      const g = await Promise.race([
        telemetryStore.resolveIpGeo(ip),
        new Promise(resolve => setTimeout(() => resolve(null), 2500))
      ]);
      if (g && (g.city || g.country || g.countryCode)) {
        const geo = {
          city: sanitizeShortText(g.city || 'Unknown', 60),
          region: sanitizeShortText(g.region || '', 60),
          country: sanitizeShortText(g.country || 'Unknown', 60),
          countryCode: sanitizeShortText(g.countryCode || '', 8),
          isp: sanitizeShortText(g.isp || 'Unknown', 80),
          lat: Number.isFinite(Number(g.lat)) ? Number(g.lat) : null,
          lon: Number.isFinite(Number(g.lon)) ? Number(g.lon) : null,
          geoPrecision: sanitizeShortText(g.geoPrecision || '', 24)
        };
        if (geoCache.size >= 2000) geoCache.delete(geoCache.keys().next().value);
        geoCache.set(ip, { ts: Date.now(), data: geo });
        return geo;
      }
    }
  } catch (e) {}

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,isp,lat,lon`, {
      signal: controller.signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.status === 'success') {
      const geo = {
        city: sanitizeShortText(data.city || 'Unknown', 60),
        region: sanitizeShortText(data.regionName || '', 60),
        country: sanitizeShortText(data.country || 'Unknown', 60),
        countryCode: sanitizeShortText(data.countryCode || '', 8),
        isp: sanitizeShortText(data.isp || 'Unknown', 80),
        lat: Number.isFinite(Number(data.lat)) ? Number(data.lat) : null,
        lon: Number.isFinite(Number(data.lon)) ? Number(data.lon) : null,
        geoPrecision: 'city'
      };
      if (geoCache.size >= 2000) {
        const firstKey = geoCache.keys().next().value;
        geoCache.delete(firstKey);
      }
      geoCache.set(ip, { ts: Date.now(), data: geo });
      return geo;
    }
    return null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function getMilestoneForVisit(visitCount) {
  const milestones = [3, 5, 10, 15, 25, 50, 100];
  return milestones.includes(visitCount) ? visitCount : 0;
}

function explainTelegramSkip(visitor, settings, kind) {
  if (settings.ignoreBots && visitor.isBot) return 'bot_suppressed';
  if (visitor.isWatchlisted) return ''; // Watchlisted visitors always alert immediately

  if (kind === 'new' && !settings.enableNewVisitorTelegram) return 'new_visitor_rule_disabled';
  if (kind === 'returning' && !settings.enableReturningTelegram) return 'returning_rule_disabled';
  if (kind === 'summary' && !settings.enableScrollSummaryTelegram) return 'summary_rule_disabled';

  if (kind === 'returning' && settings.minReturnTelegramCooldownMinutes > 0 && visitor.lastTelegramAlertAt) {
    const elapsedMin = (Date.now() - new Date(visitor.lastTelegramAlertAt).getTime()) / 60000;
    if (elapsedMin < settings.minReturnTelegramCooldownMinutes) {
      return `cooldown_active (${Math.max(1, Math.ceil(settings.minReturnTelegramCooldownMinutes - elapsedMin))}m left)`;
    }
  }
  return '';
}

function canSendTelegramForVisitor(visitor, settings, kind) {
  return explainTelegramSkip(visitor, settings, kind) === '';
}

function buildLocationLine(v) {
  const loc = [v.city || 'Unknown', v.country || 'Unknown'].filter(Boolean).join(', ');
  return `${escapeTgHtml(loc)} (${escapeTgHtml(v.isp || 'Unknown')})`;
}

function buildMapLinks(visitor, session = {}) {
  const hasCoords = Number.isFinite(Number(visitor.lat)) && Number.isFinite(Number(visitor.lon))
    && visitor.countryCode !== 'LC' && visitor.countryCode !== 'LOCAL';
  const coords = hasCoords ? { lat: Number(visitor.lat), lon: Number(visitor.lon) } : null;
  const earthLink = coords
    ? `https://pixelcraftaitools.com/controlroom-earth?lat=${encodeURIComponent(coords.lat)}&lon=${encodeURIComponent(coords.lon)}${session.sessionId ? `&sid=${encodeURIComponent(session.sessionId)}` : ''}`
    : 'https://pixelcraftaitools.com/controlroom-earth';
  const mapLine = coords
    ? `\n🗺️ <b>Map:</b> <a href="https://www.google.com/maps?q=${coords.lat},${coords.lon}">Google Maps</a> • <a href="https://www.openstreetmap.org/?mlat=${coords.lat}&mlon=${coords.lon}#map=12/${coords.lat}/${coords.lon}">OSM</a> • <a href="${escapeTgHtml(earthLink)}">3D Earth</a>`
    : `\n🗺️ <b>3D Earth:</b> <a href="${escapeTgHtml(earthLink)}">Open Live Earth</a>`;
  return { coords, mapLine };
}

async function sendNewVisitorTelegram(visitor, session, options = {}) {
  const settings = getMonitorSettings();
  const skipReason = explainTelegramSkip(visitor, settings, 'new');
  if (skipReason) {
    recordTelegramDebug({ kind: 'new', status: 'skipped', reason: skipReason, visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 1 });
    console.log(`ℹ️ Monitor Visit #1 alert skipped (${visitor.shortCode}): ${skipReason}`);
    return false;
  }

  const isAuthVisitor = Boolean(visitor.userId || visitor.userEmail);
  const telemetrySessionId = options.telemetrySessionId || '';
  let telemetryStore = null;
  try { telemetryStore = require('./telemetryStore'); } catch (e) {}

  // Avoid double-alerting guests if telemetryStore already sent Guest Visit + Map for this tab session
  if (!isAuthVisitor && !visitor.isWatchlisted && telemetrySessionId && telemetryStore && typeof telemetryStore.hasRecentlyNotifiedGuest === 'function') {
    if (telemetryStore.hasRecentlyNotifiedGuest(telemetrySessionId)) {
      recordTelegramDebug({ kind: 'new', status: 'skipped', reason: 'already_sent_by_guest_visit_rule', visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 1 });
      console.log(`ℹ️ Monitor Visit #1 alert skipped (${visitor.shortCode}): already_sent_by_guest_visit_rule`);
      return false;
    }
  }

  const displayIp = getDisplayIp(visitor.ipAddress, settings);
  const name = getVisitorDisplayName(visitor);
  const linkedLine = visitor.userEmail ? `\n📧 <b>Account:</b> ${escapeTgHtml(visitor.userEmail)}` : '';
  const botBadge = visitor.isBot ? ' [BOT]' : '';
  const authBadge = isAuthVisitor ? ' (Logged-in)' : '';
  const { coords, mapLine } = buildMapLinks(visitor, session);

  const msg = `🆕 <b>New Visitor Arrived${authBadge}${botBadge}</b>\n\n` +
    `👤 <b>Visitor:</b> ${escapeTgHtml(name)} (<code>${escapeTgHtml(visitor.shortCode)}</code>)${linkedLine}\n` +
    `📍 <b>Location:</b> ${buildLocationLine(visitor)}\n` +
    `🌐 <b>IP:</b> <code>${escapeTgHtml(displayIp)}</code>\n` +
    `📱 <b>Device:</b> ${escapeTgHtml(visitor.deviceType)} • ${escapeTgHtml(visitor.os)} • ${escapeTgHtml(visitor.browser)}\n` +
    `📄 <b>Landing Page:</b> <code>${escapeTgHtml(session.entryPage || visitor.firstPage)}</code>\n` +
    `🔗 <b>Source:</b> ${escapeTgHtml(visitor.trafficSource || 'Direct')}${mapLine}\n` +
    `🕒 <b>Time:</b> ${escapeTgHtml(formatIstTimestamp(session.startedAt || new Date()))}`;

  if (typeof telegramAlert.sendTelegramRuleAlertWithMap === 'function') {
    const res = await telegramAlert.sendTelegramRuleAlertWithMap('guestVisit', msg, coords, {
      force: Boolean(visitor.isWatchlisted || isAuthVisitor)
    });
    const ok = Boolean(res && res.ok);
    if (ok) {
      if (!isAuthVisitor && telemetrySessionId && telemetryStore && typeof telemetryStore.markGuestSessionNotified === 'function') {
        telemetryStore.markGuestSessionNotified(telemetrySessionId);
      }
      recordTelegramDebug({ kind: 'new', status: 'sent', reason: isAuthVisitor ? 'authenticated_visit_1' : 'guest_visit_1', visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 1 });
    } else {
      const failReason = res && res.ruleDisabled
        ? 'guestVisit_rule_disabled'
        : ((res && res.textResult && res.textResult.error) || 'telegram_rejected');
      recordTelegramDebug({ kind: 'new', status: res && res.ruleDisabled ? 'skipped' : 'failed', reason: failReason, visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 1 });
      console.warn(`⚠️ Monitor Visit #1 Telegram not sent (${visitor.shortCode}): ${failReason}`);
    }
    return ok;
  }

  const ok = await sendTelegramAlert(msg);
  if (ok && !isAuthVisitor && telemetrySessionId && telemetryStore && typeof telemetryStore.markGuestSessionNotified === 'function') {
    telemetryStore.markGuestSessionNotified(telemetrySessionId);
  }
  recordTelegramDebug({ kind: 'new', status: ok ? 'sent' : 'failed', reason: ok ? 'plain_sent' : 'telegram_rejected', visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 1 });
  if (!ok) console.warn(`⚠️ Monitor Visit #1 Telegram failed (${visitor.shortCode})`);
  return ok;
}

async function sendReturningVisitorTelegram(visitor, session, milestone = 0) {
  const settings = getMonitorSettings();
  const skipReason = explainTelegramSkip(visitor, settings, 'returning');
  if (skipReason) {
    recordTelegramDebug({ kind: 'returning', status: 'skipped', reason: skipReason, visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 1 });
    console.log(`ℹ️ Monitor returning alert skipped (${visitor.shortCode}): ${skipReason}`);
    return false;
  }

  const displayIp = getDisplayIp(visitor.ipAddress, settings);
  const name = getVisitorDisplayName(visitor);
  const watchPrefix = visitor.isWatchlisted ? '⭐ WATCHLISTED • ' : '';
  const isVip = visitor.visitCount >= settings.vipThresholdVisits;
  const header = milestone > 0
    ? `🏆 <b>${watchPrefix}LOYALTY MILESTONE: VISIT #${visitor.visitCount}!</b>`
    : isVip
      ? `🔥 <b>${watchPrefix}VIP RETURNING VISITOR (#${visitor.visitCount})</b>`
      : `🔁 <b>${watchPrefix}RETURNING VISITOR (#${visitor.visitCount})</b>`;

  // Previous completed session scroll info (if exists)
  const prevSessions = (visitor.sessionHistory || []).filter(s => s.sessionId !== session.sessionId);
  const lastPrev = prevSessions.length > 0 ? prevSessions[prevSessions.length - 1] : null;
  const prevScrollLine = lastPrev
    ? `<b>Prev Visit Scroll:</b> ${Math.round(lastPrev.maxScrollDepthPercent || 0)}% (${escapeTgHtml(formatDuration(lastPrev.activeSeconds || lastPrev.durationSeconds || 0))})`
    : `<b>Prev Visit Scroll:</b> ${Math.round(visitor.lastScrollDepthPercent || 0)}%`;

  const topToolNames = (visitor.topTools || [])
    .slice()
    .sort((a, b) => (b.completions * 2 + b.opens) - (a.completions * 2 + a.opens))
    .slice(0, 3)
    .map(t => t.name)
    .join(', ') || 'None yet';

  const linkedLine = visitor.userEmail ? `\n📧 <b>Account:</b> ${escapeTgHtml(visitor.userEmail)}` : '';
  const tagsLine = (visitor.tags && visitor.tags.length > 0)
    ? `\n🏷️ <b>Tags:</b> ${escapeTgHtml(visitor.tags.join(', '))}`
    : '';

  const { coords, mapLine } = buildMapLinks(visitor, session);

  const msg = `${header}\n\n` +
    `👤 <b>Visitor:</b> ${escapeTgHtml(name)} (<code>${escapeTgHtml(visitor.shortCode)}</code>)${linkedLine}${tagsLine}\n` +
    `🔢 <b>Visits:</b> <b>${visitor.visitCount}</b> (Returned <b>${visitor.returnCount}x</b>) | Streak: <b>${visitor.streakDays || 1}d</b>\n` +
    `⏱ <b>Gap:</b> Returned after <b>${escapeTgHtml(formatGap(session.gapMinutes))}</b>\n` +
    `📊 ${prevScrollLine}\n` +
    `📈 <b>Avg Scroll:</b> ${Math.round(visitor.avgScrollDepthPercent || 0)}% | <b>Max Ever:</b> ${Math.round(visitor.maxScrollDepthPercent || 0)}%\n` +
    `⏳ <b>Total Time:</b> ${escapeTgHtml(formatDuration(visitor.totalActiveSeconds || visitor.totalTimeSpentSeconds || 0))} | <b>Pages:</b> ${visitor.totalPageViews || 1}\n` +
    `🛠️ <b>Top Tools:</b> ${escapeTgHtml(topToolNames)}\n` +
    `🏅 <b>Score:</b> ${visitor.engagementScore || 0}/100 (${escapeTgHtml(visitor.loyaltyTier || 'Returning')})\n` +
    `📍 <b>Location:</b> ${buildLocationLine(visitor)}\n` +
    `🌐 <b>IP:</b> <code>${escapeTgHtml(displayIp)}</code>\n` +
    `📱 <b>Device:</b> ${escapeTgHtml(visitor.deviceType)} • ${escapeTgHtml(visitor.os)} • ${escapeTgHtml(visitor.browser)}\n` +
    `📄 <b>Entry Page:</b> <code>${escapeTgHtml(session.entryPage || visitor.lastPage)}</code>\n` +
    `🔗 <b>Source:</b> ${escapeTgHtml(session.trafficSource || visitor.trafficSource || 'Direct')}${mapLine}\n` +
    `🕒 <b>Time:</b> ${escapeTgHtml(formatIstTimestamp(session.startedAt || new Date()))}`;

  if (typeof telegramAlert.sendTelegramRuleAlertWithMap === 'function') {
    const res = await telegramAlert.sendTelegramRuleAlertWithMap('returningVisitor', msg, coords, {
      force: !!visitor.isWatchlisted
    });
    const ok = Boolean(res && res.ok);
    if (ok) {
      recordTelegramDebug({ kind: 'returning', status: 'sent', reason: milestone > 0 ? `milestone_${milestone}` : 'return_visit', visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 0 });
    } else {
      const failReason = res && res.ruleDisabled
        ? 'returningVisitor_rule_disabled'
        : ((res && res.textResult && res.textResult.error) || 'telegram_rejected');
      recordTelegramDebug({ kind: 'returning', status: res && res.ruleDisabled ? 'skipped' : 'failed', reason: failReason, visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 0 });
      console.warn(`⚠️ Monitor returning Telegram not sent (${visitor.shortCode}): ${failReason}`);
    }
    return ok;
  }
  const ok = await sendTelegramAlert(msg);
  recordTelegramDebug({ kind: 'returning', status: ok ? 'sent' : 'failed', reason: ok ? 'plain_sent' : 'telegram_rejected', visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 0 });
  if (!ok) console.warn(`⚠️ Monitor returning Telegram failed (${visitor.shortCode})`);
  return ok;
}

async function sendReturningSummaryTelegram(visitor, session) {
  const settings = getMonitorSettings();
  const skipReason = explainTelegramSkip(visitor, settings, 'summary');
  if (skipReason) {
    if (skipReason !== 'summary_rule_disabled') {
      recordTelegramDebug({ kind: 'summary', status: 'skipped', reason: skipReason, visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 0 });
    }
    return false;
  }
  if (!session.isReturningSession) return false;
  const scroll = Math.round(session.maxScrollDepthPercent || 0);
  const hasMeaningfulActivity = scroll >= settings.minScrollForSummaryAlert
    || (session.toolsOpened && session.toolsOpened.length > 0)
    || (session.toolsCompleted && session.toolsCompleted.length > 0)
    || (session.activeSeconds || 0) >= 20;
  if (!hasMeaningfulActivity && !visitor.isWatchlisted) return false;

  const name = getVisitorDisplayName(visitor);
  const pagesList = (session.pagesVisited || []).slice(0, 6).join(', ') || session.entryPage || '/';
  const toolsList = [
    ...(session.toolsCompleted || []).map(t => `✓ ${t}`),
    ...(session.toolsOpened || []).filter(t => !(session.toolsCompleted || []).includes(t))
  ].slice(0, 5).join(', ') || 'None';

  const msg = `📜 <b>Return Session Summary (Visit #${session.visitNumber || visitor.visitCount})</b>\n\n` +
    `👤 <b>Visitor:</b> ${escapeTgHtml(name)} (<code>${escapeTgHtml(visitor.shortCode)}</code>)\n` +
    `📏 <b>Scrolled:</b> <b>${scroll}%</b> (Avg: ${Math.round(visitor.avgScrollDepthPercent || 0)}% | Max: ${Math.round(visitor.maxScrollDepthPercent || 0)}%)\n` +
    `⏳ <b>Active Time:</b> ${escapeTgHtml(formatDuration(session.activeSeconds || session.durationSeconds || 0))} | <b>Clicks:</b> ${session.clicksCount || 0}\n` +
    `🎯 <b>Engagement:</b> ${escapeTgHtml(session.engagementType || visitor.engagementTier)} (${visitor.engagementScore || 0}/100)\n` +
    `📄 <b>Pages (${(session.pagesVisited || []).length}):</b> <code>${escapeTgHtml(pagesList)}</code>\n` +
    `🛠️ <b>Tools:</b> ${escapeTgHtml(toolsList)}\n` +
    `📍 <b>Location:</b> ${escapeTgHtml(visitor.city || 'Unknown')}, ${escapeTgHtml(visitor.country || 'Unknown')}\n` +
    `🕒 <b>Ended:</b> ${escapeTgHtml(formatIstTimestamp(new Date()))}`;

  if (typeof telegramAlert.sendTelegramRuleAlert === 'function') {
    const ok = await telegramAlert.sendTelegramRuleAlert('returningSummary', msg, {
      force: !!visitor.isWatchlisted
    });
    if (!ok) {
      console.warn(`⚠️ Monitor summary Telegram not sent (${visitor.shortCode})`);
      recordTelegramDebug({ kind: 'summary', status: 'failed', reason: 'summary_rule_or_telegram_rejected', visitorCode: visitor.shortCode, visitCount: visitor.visitCount || 0 });
    }
    return Boolean(ok);
  }
  return sendTelegramAlert(msg);
}

async function sendReturningLoginTelegram(user, loginMeta = {}, gapMinutes = 0) {
  const settings = getMonitorSettings();
  if (!settings.enableReturningLoginTelegram) return false;

  const displayIp = getDisplayIp(loginMeta.ip || user.lastLoginIp || 'Unknown', settings);
  const msg = `🔐 <b>Returning Registered User Login (#${user.loginCount})</b>\n\n` +
    `👤 <b>Name:</b> ${escapeTgHtml(user.name || 'User')}\n` +
    `📧 <b>Email:</b> ${escapeTgHtml(user.email || 'Unknown')}\n` +
    `⏱ <b>Gap:</b> Returned after <b>${escapeTgHtml(formatGap(gapMinutes))}</b>\n` +
    `📈 <b>Avg Scroll:</b> ${Math.round(user.avgScrollDepthPercent || 0)}% | <b>Tools Used:</b> ${user.toolsUsedCount || 0}\n` +
    `📍 <b>Location:</b> ${escapeTgHtml(loginMeta.city || user.city || 'Unknown')}, ${escapeTgHtml(loginMeta.country || user.country || 'Unknown')} (${escapeTgHtml(loginMeta.isp || user.isp || 'Unknown')})\n` +
    `🌐 <b>IP:</b> <code>${escapeTgHtml(displayIp)}</code>\n` +
    `📱 <b>Device:</b> ${escapeTgHtml(loginMeta.deviceType || user.deviceType || 'Unknown')} • ${escapeTgHtml(loginMeta.os || user.os || 'Unknown')} • ${escapeTgHtml(loginMeta.browser || user.browser || 'Unknown')}\n` +
    `🕒 <b>Time:</b> ${escapeTgHtml(formatIstTimestamp(new Date()))}`;

  return sendTelegramAlert(msg);
}

async function sendVisitorDossierTelegram(visitor) {
  const settings = getMonitorSettings();
  const displayIp = getDisplayIp(visitor.ipAddress, settings);
  const name = getVisitorDisplayName(visitor);
  const topPages = (visitor.topPages || []).slice().sort((a, b) => b.count - a.count).slice(0, 5)
    .map(p => `${p.path} (${p.count}x, ${Math.round(p.maxScroll || 0)}%)`).join('\n• ') || 'None';
  const topTools = (visitor.topTools || []).slice().sort((a, b) => (b.opens + b.completions) - (a.opens + a.completions)).slice(0, 5)
    .map(t => `${t.name} (${t.opens} opens, ${t.completions} done)`).join('\n• ') || 'None';

  const msg = `🗂️ <b>Control Room Visitor Dossier</b>\n\n` +
    `👤 <b>Visitor:</b> ${escapeTgHtml(name)} (<code>${escapeTgHtml(visitor.shortCode)}</code>)\n` +
    (visitor.userEmail ? `📧 <b>Linked Account:</b> ${escapeTgHtml(visitor.userEmail)}\n` : '') +
    `🔁 <b>Visits:</b> <b>${visitor.visitCount}</b> (${visitor.returnCount} returns) | <b>Tier:</b> ${escapeTgHtml(visitor.loyaltyTier)}\n` +
    `📏 <b>Scroll:</b> Last ${Math.round(visitor.lastScrollDepthPercent || 0)}% | Avg ${Math.round(visitor.avgScrollDepthPercent || 0)}% | Max ${Math.round(visitor.maxScrollDepthPercent || 0)}%\n` +
    `⏳ <b>Total Active:</b> ${escapeTgHtml(formatDuration(visitor.totalActiveSeconds || visitor.totalTimeSpentSeconds || 0))} | <b>Score:</b> ${visitor.engagementScore || 0}/100\n` +
    `📍 <b>Location:</b> ${buildLocationLine(visitor)}\n` +
    `🌐 <b>IP:</b> <code>${escapeTgHtml(displayIp)}</code>\n` +
    `📱 <b>Device:</b> ${escapeTgHtml(visitor.deviceType)} • ${escapeTgHtml(visitor.os)} • ${escapeTgHtml(visitor.browser)}\n` +
    `📅 <b>First Seen:</b> ${escapeTgHtml(formatIstTimestamp(visitor.firstSeenAt))}\n` +
    `🕒 <b>Last Seen:</b> ${escapeTgHtml(formatIstTimestamp(visitor.lastSeenAt))}\n\n` +
    `📄 <b>Top Pages:</b>\n• ${escapeTgHtml(topPages)}\n\n` +
    `🛠️ <b>Top Tools:</b>\n• ${escapeTgHtml(topTools)}` +
    (visitor.notes ? `\n\n📝 <b>Notes:</b> ${escapeTgHtml(visitor.notes)}` : '');

  return sendTelegramAlert(msg);
}

async function sendDigestTelegram(stats = {}, topReturners = []) {
  const lines = topReturners.slice(0, 10).map((v, i) => {
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
    const name = getVisitorDisplayName(v);
    return `${medal} <b>${escapeTgHtml(name)}</b> — <b>${v.visitCount} visits</b> (${v.returnCount} returns) • ${Math.round(v.avgScrollDepthPercent || 0)}% scroll • ${escapeTgHtml(v.city || 'Unknown')}`;
  }).join('\n') || 'No returning visitors recorded yet.';

  const msg = `📊 <b>PixelCraft AI — Returning Visitor Digest</b>\n\n` +
    `👥 <b>Unique Visitors:</b> ${stats.totalVisitors || 0}\n` +
    `🔁 <b>Returning Visitors:</b> ${stats.returningVisitors || 0} (<b>${stats.repeatRate || 0}%</b> repeat rate)\n` +
    `📈 <b>Total Return Visits:</b> ${stats.totalReturnVisits || 0}\n` +
    `🟢 <b>Online Now:</b> ${stats.onlineNow || 0}\n` +
    `📏 <b>Avg Scroll (Returners vs New):</b> ${stats.avgScrollReturning || 0}% vs ${stats.avgScrollNew || 0}%\n\n` +
    `🏆 <b>Top Returning Visitors:</b>\n${lines}\n\n` +
    `🕒 <b>Generated:</b> ${escapeTgHtml(formatIstTimestamp(new Date()))}`;

  return sendTelegramAlert(msg);
}

module.exports = {
  DEFAULT_MONITOR_SETTINGS,
  getMonitorSettings,
  updateMonitorSettings,
  sanitizeMonitorSettings,
  escapeTgHtml,
  safeCsvCell,
  isPrivateIp,
  getClientIp,
  maskIp,
  getDisplayIp,
  parseUserAgent,
  detectBot,
  classifyTrafficSource,
  sanitizePath,
  sanitizeShortText,
  clampNumber,
  isValidVisitorId,
  generateVisitorId,
  generateShortCode,
  generateSessionId,
  getIstDateKey,
  formatIstTimestamp,
  formatDuration,
  formatGap,
  computeStreakDays,
  classifyEngagementType,
  computeEngagementScore,
  classifyLoyaltyTier,
  getVisitorDisplayName,
  lookupGeoIp,
  getMilestoneForVisit,
  explainTelegramSkip,
  recordTelegramDebug,
  getLastTelegramDebug,
  canSendTelegramForVisitor,
  sendNewVisitorTelegram,
  sendReturningVisitorTelegram,
  sendReturningSummaryTelegram,
  sendReturningLoginTelegram,
  sendVisitorDossierTelegram,
  sendDigestTelegram
};
