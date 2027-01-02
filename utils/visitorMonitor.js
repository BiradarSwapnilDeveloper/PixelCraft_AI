const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const telegramAlert = require('./telegramAlert');
const { sendTelegramAlert } = telegramAlert;

const SETTINGS_FILE = path.join(__dirname, '..', 'monitor-settings.json');

const DEFAULT_MONITOR_SETTINGS = {
  enableNewVisitorTelegram: true, // Alerts on Visit #1 (auto-deduped with server GET & telemetryStore; always alerts logged-in users)
  enableReturningTelegram: true,
  enableScrollSummaryTelegram: true,
  enableReturningLoginTelegram: true,
  enableServerPageVisitTelegram: true, // Instant Telegram alert directly on server GET HTML page loads (works on every mobile visit, even before cookie banner)
  notifyEveryVisit: true, // Send Telegram on every revisit / refresh from the same mobile/device
  ignoreBots: true,
  maskIpInTelegram: true,
  sessionTimeoutMinutes: 30,
  newTabReturnGapMinutes: 0,
  minReturnTelegramCooldownMinutes: 0,
  vipThresholdVisits: 5,
  minScrollForSummaryAlert: 15
};

let cachedSettings = null;
let lastTelegramDebug = null;
const recentServerVisitBursts = new Map();
const recentServerVisitAlerts = new Map();
const recentServerIpAlerts = new Map();

function pruneTimedMap(map, maxEntries = 3000, maxAgeMs = 60 * 1000) {
  if (map.size < maxEntries) return;
  const now = Date.now();
  for (const [k, ts] of map.entries()) {
    if (now - ts > maxAgeMs) map.delete(k);
  }
  if (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
}

function shouldSendServerVisitBurst(ip, pagePath, ua = '', windowMs = 3000) {
  const key = `${ip || 'unknown'}|${pagePath || '/'}|${String(ua || '').slice(0, 80)}`;
  const now = Date.now();
  const prev = recentServerVisitBursts.get(key);
  if (prev && (now - prev) < windowMs) return false;
  pruneTimedMap(recentServerVisitBursts, 3000, 30000);
  recentServerVisitBursts.set(key, now);
  return true;
}

function recordServerVisitAlertKey(visitorId, ip, pagePath) {
  const now = Date.now();
  pruneTimedMap(recentServerVisitAlerts, 3000, 60000);
  pruneTimedMap(recentServerIpAlerts, 3000, 60000);
  if (visitorId) recentServerVisitAlerts.set(`vid:${visitorId}|${pagePath || '/'}`, now);
  if (ip) {
    recentServerVisitAlerts.set(`ip:${ip}|${pagePath || '/'}`, now);
    recentServerIpAlerts.set(ip, now);
  }
}

function clearServerVisitAlertKey(visitorId, ip, pagePath) {
  if (visitorId) recentServerVisitAlerts.delete(`vid:${visitorId}|${pagePath || '/'}`);
  if (ip) {
    recentServerVisitAlerts.delete(`ip:${ip}|${pagePath || '/'}`);
    recentServerIpAlerts.delete(ip);
  }
}

function hasRecentServerAlert(visitorId, ip, pagePath, windowMs = 25000) {
  const now = Date.now();
  if (visitorId) {
    const ts = recentServerVisitAlerts.get(`vid:${visitorId}|${pagePath || '/'}`);
    if (ts && (now - ts) < windowMs) return true;
  }
  if (ip) {
    const ts = recentServerVisitAlerts.get(`ip:${ip}|${pagePath || '/'}`);
    if (ts && (now - ts) < windowMs) return true;
  }
  return false;
}

function hasRecentServerAlertForIp(ip, windowMs = 25000) {
  if (!ip) return false;
  const ts = recentServerIpAlerts.get(ip);
  return Boolean(ts && (Date.now() - ts) < windowMs);
}

function resetServerVisitDedupe() {
  recentServerVisitBursts.clear();
  recentServerVisitAlerts.clear();
  recentServerIpAlerts.clear();
}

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
    'enableServerPageVisitTelegram',
    'notifyEveryVisit',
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

function maskIpToSubnet(ip) {
  if (!ip || ip === 'Unknown') return 'Unknown';
  if (ip === '127.0.0.1') return '127.0.0.1';
  if (net.isIPv4(ip)) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  if (net.isIPv6(ip)) {
    const parts = ip.split(':').filter(Boolean);
    return parts.slice(0, 3).join(':') + '::/48';
  }
  return maskIp(ip);
}

function deriveServerVisitorId(maskedSubnet, uaInfo = {}, acceptLang = '') {
  const salt = process.env.SESSION_SECRET || process.env.MONGODB_URI || 'pixelcraft-srv-anon-v1';
  const raw = `${maskedSubnet || 'unknown'}|${uaInfo.deviceType || ''}|${uaInfo.os || ''}|${uaInfo.browser || ''}|${String(acceptLang || '').slice(0, 20).toLowerCase()}`;
  const digest = crypto.createHmac('sha256', String(salt)).update(raw).digest('hex').slice(0, 20);
  return `srv_${digest}`;
}

function isDatacenterOrCloudIsp(ispRaw = '', asnRaw = '') {
  const isp = String(ispRaw || '').trim();
  const asn = String(asnRaw || '').trim().toUpperCase();
  const combined = `${isp} ${asn}`.trim();
  if (!combined) return false;
  if (/\b(AS396982|AS14618|AS16509|AS14061|AS132203|AS45090|AS45102|AS37963|AS24940|AS16276|AS63949|AS20473|AS51167|AS12876|AS9009|AS212238|AS31898)\b/i.test(asn)) {
    return true;
  }
  if (/^google llc$/i.test(isp) || /google cloud|amazon\.com|amazon web services|amazon technologies|\baws\b|\bec2\b|digitalocean|byteplus|bytedance|tencent|alibaba|aliyun|oracle cloud|oracle corporation|hetzner|\bovh\b|ovhcloud|linode|akamai connected cloud|vultr|choopa|contabo|leaseweb|scaleway|m247|datacamp|clouvider|kamatera|microsoft corporation|microsoft azure|zenlayer|ionos/i.test(isp)) {
    return true;
  }
  return false;
}

function mapPagePathToTelemetryTool(rawPath = '/') {
  const p = sanitizePath(rawPath).toLowerCase();
  try {
    const { TOOLS, BY_ID } = require('./toolRegistry');
    if (p === '/' || p === '/index.html') return { toolId: 'site-homepage', toolName: (BY_ID['site-homepage'] && BY_ID['site-homepage'].name) || 'PixelCraft Homepage' };
    if (p === '/hub.html' || p === '/hub') return { toolId: 'site-hub', toolName: (BY_ID['site-hub'] && BY_ID['site-hub'].name) || 'Decentralized Tools Hub' };
    if (p.startsWith('/blog')) return { toolId: 'site-blog', toolName: (BY_ID['site-blog'] && BY_ID['site-blog'].name) || 'Research & Blog Hub' };
    if (p === '/contact-us.html' || p === '/contact-us') return { toolId: 'site-contact', toolName: (BY_ID['site-contact'] && BY_ID['site-contact'].name) || 'Contact & Inquiries' };
    if (p === '/about-us.html' || p === '/about-us') return { toolId: 'site-about', toolName: (BY_ID['site-about'] && BY_ID['site-about'].name) || 'About PixelCraft AI' };
    if (p === '/login.html' || p === '/login') return { toolId: 'site-auth', toolName: (BY_ID['site-auth'] && BY_ID['site-auth'].name) || 'Account & Login Portal' };
    if (p.startsWith('/tools/')) {
      const file = p.split('/').pop();
      const hit = Array.isArray(TOOLS) && TOOLS.find(t => t.file === file);
      if (hit) return { toolId: hit.toolId, toolName: hit.name };
    }
  } catch (e) {}
  return { toolId: 'site-general', toolName: 'Website Browsing' };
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
          asn: sanitizeShortText(g.asn || '', 32),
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
    const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,isp,as,lat,lon`, {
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
        asn: sanitizeShortText(String(data.as || '').split(' ')[0] || '', 32),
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

function isTrackablePublicHtmlPath(rawPath = '') {
  const p = sanitizePath(rawPath).toLowerCase();
  if (p.startsWith('/api/') || p.startsWith('/auth/') || p.startsWith('/controlroom') || p.startsWith('/p/')) return false;
  if (p === '/offline.html') return false;
  if (p === '/' || p === '/index.html' || p === '/hub.html' || p === '/login.html') return true;
  if (p === '/about-us.html' || p === '/contact-us.html' || p === '/download-app.html') return true;
  if (p === '/blog' || p === '/blog/' || (p.startsWith('/blog/') && p.endsWith('.html'))) return true;
  if (p.startsWith('/tools/') && p.endsWith('.html')) return true;
  return false;
}

async function sendServerPageVisitTelegram({ ip, pagePath = '/', ua = '', headers = {}, referer = 'Direct', visitorId = '', isAuthenticated = false, user = null, Visitor = null, MonitorEvent = null } = {}) {
  const settings = getMonitorSettings();
  const cleanPage = sanitizePath(pagePath);
  const cleanUa = sanitizeShortText(ua || headers['user-agent'] || 'Unknown', 512);
  const botCheck = detectBot(cleanUa, false, headers);
  const geo = await lookupGeoIp(ip).catch(() => null);
  const ispVal = (geo && geo.isp) || 'Unknown';
  const asnVal = (geo && geo.asn) || '';
  const isCloudBot = !botCheck.isBot && isDatacenterOrCloudIsp(ispVal, asnVal);
  const isBot = botCheck.isBot || isCloudBot;
  const botReason = botCheck.isBot
    ? botCheck.reason
    : (isCloudBot ? `Cloud/Datacenter: ${ispVal}${asnVal ? ' (' + asnVal + ')' : ''}` : '');

  // Tiny 3s guard only for duplicate speculative browser GETs — repeat mobile visits after 3s ALWAYS count & alert
  if (!shouldSendServerVisitBurst(ip, cleanPage, cleanUa, 3000)) {
    return false;
  }

  const { deviceType, os, browser } = parseUserAgent(cleanUa);
  const maskedSubnet = maskIpToSubnet(ip);
  const maskedShort = maskIp(ip);
  const acceptLang = sanitizeShortText(headers['accept-language'] || '', 40);
  const refSummary = sanitizeShortText(referer || headers.referer || 'Direct', 220) || 'Direct';
  const trafficSource = classifyTrafficSource(refSummary, '');
  const isInternalNav = trafficSource === 'Internal';
  const now = new Date();
  const todayKey = getIstDateKey(now);

  const resolvedVid = (visitorId && isValidVisitorId(visitorId))
    ? visitorId
    : deriveServerVisitorId(maskedSubnet, { deviceType, os, browser }, acceptLang);

  let visitorDoc = null;
  let isNewVisitor = false;
  let isNewReturnVisit = false;
  let gapMinutes = 0;
  let milestone = 0;

  if (Visitor) {
    try {
      const mongoose = require('mongoose');
      if (mongoose.connection && mongoose.connection.readyState === 1) {
        visitorDoc = await Visitor.findOne({ visitorId: resolvedVid });
        const locCity = (geo && geo.city) || (visitorDoc && visitorDoc.city) || 'Unknown';
        const locRegion = (geo && geo.region) || (visitorDoc && visitorDoc.region) || '';
        const locCountry = (geo && geo.country) || (visitorDoc && visitorDoc.country) || 'Unknown';
        const locCode = (geo && geo.countryCode) || (visitorDoc && visitorDoc.countryCode) || '';
        const locLat = (geo && Number.isFinite(Number(geo.lat))) ? Number(geo.lat) : (visitorDoc ? visitorDoc.lat : null);
        const locLon = (geo && Number.isFinite(Number(geo.lon))) ? Number(geo.lon) : (visitorDoc ? visitorDoc.lon : null);

        if (!visitorDoc) {
          isNewVisitor = true;
          const shortCode = generateShortCode(resolvedVid);
          const sessionId = generateSessionId();
          const firstSession = {
            sessionId,
            visitNumber: 1,
            isReturningSession: false,
            gapMinutes: 0,
            startedAt: now,
            lastSeenAt: now,
            durationSeconds: 0,
            activeSeconds: 0,
            maxScrollDepthPercent: 0,
            scrollEventsCount: 0,
            clicksCount: 0,
            pagesVisited: [cleanPage],
            toolsOpened: [],
            toolsCompleted: [],
            downloads: [],
            entryPage: cleanPage,
            exitPage: cleanPage,
            referrer: refSummary,
            trafficSource,
            utmSource: '',
            engagementType: 'No Interaction',
            engagementScore: 0,
            ip: maskedSubnet,
            maskedIp: maskedShort,
            city: locCity,
            country: locCountry,
            isp: ispVal,
            deviceType,
            os,
            browser,
            screenSize: ''
          };
          visitorDoc = new Visitor({
            visitorId: resolvedVid,
            shortCode,
            visitCount: 1,
            returnCount: 0,
            isReturning: false,
            totalPageViews: 1,
            activeDays: [todayKey],
            streakDays: 1,
            loyaltyTier: 'New',
            firstSeenAt: now,
            lastSeenAt: now,
            lastOnlineHeartbeatAt: now,
            lastSessionId: sessionId,
            ipAddress: maskedSubnet,
            maskedIp: maskedShort,
            ipHistory: [maskedSubnet],
            userAgent: cleanUa,
            deviceType,
            os,
            browser,
            language: acceptLang,
            firstReferrer: refSummary,
            lastReferrer: refSummary,
            trafficSource,
            firstPage: cleanPage,
            lastPage: cleanPage,
            topPages: [{ path: cleanPage, count: 1, maxScroll: 0, totalActiveSeconds: 0, lastAt: now }],
            city: locCity,
            region: locRegion,
            country: locCountry,
            countryCode: locCode,
            isp: ispVal,
            lat: locLat,
            lon: locLon,
            geoPrecision: (geo && geo.geoPrecision) || '',
            isBot,
            botReason,
            riskScore: isBot ? Math.max(85, botCheck.riskScore || 0) : (botCheck.riskScore || 0),
            consentStatus: visitorId ? 'accepted' : 'server_only',
            sessionHistory: [firstSession]
          });
          if (isAuthenticated && user) {
            visitorDoc.userId = user._id || user.id || null;
            visitorDoc.userName = sanitizeShortText(user.name || '', 80);
            visitorDoc.userEmail = sanitizeShortText(user.email || '', 120);
          }
          await visitorDoc.save();
        } else {
          const prevLastSeen = visitorDoc.lastSeenAt ? new Date(visitorDoc.lastSeenAt).getTime() : now.getTime();
          gapMinutes = Math.max(0, (now.getTime() - prevLastSeen) / 60000);
          const sessionGapFloor = Math.max(10, Number(settings.sessionTimeoutMinutes) || 30);
          const isReturnHit = (!isInternalNav && gapMinutes >= Math.max(10, Number(settings.newTabReturnGapMinutes) || 0)) || gapMinutes >= sessionGapFloor;

          visitorDoc.city = locCity;
          visitorDoc.region = locRegion;
          visitorDoc.country = locCountry;
          visitorDoc.countryCode = locCode;
          visitorDoc.isp = ispVal !== 'Unknown' ? ispVal : (visitorDoc.isp || 'Unknown');
          if (Number.isFinite(locLat) && Number.isFinite(locLon)) {
            visitorDoc.lat = locLat;
            visitorDoc.lon = locLon;
          }
          visitorDoc.ipAddress = visitorDoc.ipAddress && visitorDoc.consentStatus === 'accepted' ? visitorDoc.ipAddress : maskedSubnet;
          visitorDoc.maskedIp = maskedShort;
          visitorDoc.userAgent = cleanUa;
          visitorDoc.deviceType = deviceType;
          visitorDoc.os = os;
          visitorDoc.browser = browser;
          if (isBot && !visitorDoc.isBot) {
            visitorDoc.isBot = true;
            visitorDoc.botReason = botReason;
            visitorDoc.riskScore = Math.max(visitorDoc.riskScore || 0, 85);
          }
          if (isAuthenticated && user) {
            visitorDoc.userId = user._id || user.id || visitorDoc.userId;
            visitorDoc.userName = sanitizeShortText(user.name || visitorDoc.userName, 80);
            visitorDoc.userEmail = sanitizeShortText(user.email || visitorDoc.userEmail, 120);
          }
          if (!Array.isArray(visitorDoc.sessionHistory)) visitorDoc.sessionHistory = [];

          if (isReturnHit) {
            isNewReturnVisit = true;
            const prevReturnCount = visitorDoc.returnCount || 0;
            const roundedGap = Math.round(gapMinutes);
            visitorDoc.visitCount = (visitorDoc.visitCount || 1) + 1;
            visitorDoc.returnCount = visitorDoc.visitCount - 1;
            visitorDoc.isReturning = true;
            visitorDoc.lastReturnAt = now;
            visitorDoc.lastGapMinutes = roundedGap;
            visitorDoc.avgGapMinutes = prevReturnCount > 0
              ? Math.round(((visitorDoc.avgGapMinutes || 0) * prevReturnCount + roundedGap) / (prevReturnCount + 1))
              : roundedGap;
            if (!Array.isArray(visitorDoc.activeDays)) visitorDoc.activeDays = [];
            if (!visitorDoc.activeDays.includes(todayKey)) {
              visitorDoc.activeDays.push(todayKey);
              if (visitorDoc.activeDays.length > 90) visitorDoc.activeDays = visitorDoc.activeDays.slice(-90);
            }
            visitorDoc.streakDays = computeStreakDays(visitorDoc.activeDays);
            visitorDoc.loyaltyTier = classifyLoyaltyTier(visitorDoc.visitCount, settings.vipThresholdVisits);
            const sessionId = generateSessionId();
            visitorDoc.lastSessionId = sessionId;
            visitorDoc.sessionHistory.push({
              sessionId,
              visitNumber: visitorDoc.visitCount,
              isReturningSession: true,
              gapMinutes: roundedGap,
              startedAt: now,
              lastSeenAt: now,
              durationSeconds: 0,
              activeSeconds: 0,
              maxScrollDepthPercent: 0,
              scrollEventsCount: 0,
              clicksCount: 0,
              pagesVisited: [cleanPage],
              toolsOpened: [],
              toolsCompleted: [],
              downloads: [],
              entryPage: cleanPage,
              exitPage: cleanPage,
              referrer: refSummary,
              trafficSource: isInternalNav ? visitorDoc.trafficSource : trafficSource,
              utmSource: '',
              engagementType: 'No Interaction',
              engagementScore: visitorDoc.engagementScore || 0,
              ip: maskedSubnet,
              maskedIp: maskedShort,
              city: locCity,
              country: locCountry,
              isp: ispVal,
              deviceType,
              os,
              browser,
              screenSize: ''
            });
            if (visitorDoc.sessionHistory.length > 50) {
              visitorDoc.sessionHistory = visitorDoc.sessionHistory.slice(-50);
            }
            milestone = getMilestoneForVisit(visitorDoc.visitCount);
          } else {
            const curSess = visitorDoc.sessionHistory[visitorDoc.sessionHistory.length - 1];
            if (curSess) {
              curSess.lastSeenAt = now;
              curSess.exitPage = cleanPage;
              if (!Array.isArray(curSess.pagesVisited)) curSess.pagesVisited = [];
              if (!curSess.pagesVisited.includes(cleanPage) && curSess.pagesVisited.length < 25) {
                curSess.pagesVisited.push(cleanPage);
              }
            }
          }

          visitorDoc.totalPageViews = (visitorDoc.totalPageViews || 0) + 1;
          visitorDoc.lastSeenAt = now;
          visitorDoc.lastOnlineHeartbeatAt = now;
          visitorDoc.lastPage = cleanPage;
          if (!Array.isArray(visitorDoc.topPages)) visitorDoc.topPages = [];
          const pEntry = visitorDoc.topPages.find(p => p.path === cleanPage);
          if (pEntry) {
            pEntry.count = (pEntry.count || 0) + 1;
            pEntry.lastAt = now;
          } else {
            visitorDoc.topPages.push({ path: cleanPage, count: 1, maxScroll: 0, totalActiveSeconds: 0, lastAt: now });
          }
          if (visitorDoc.topPages.length > 40) visitorDoc.topPages = visitorDoc.topPages.slice(-40);
          visitorDoc.engagementScore = computeEngagementScore({
            visitCount: visitorDoc.visitCount || 1,
            avgScrollDepth: visitorDoc.avgScrollDepthPercent || 0,
            maxScrollDepth: visitorDoc.maxScrollDepthPercent || 0,
            totalActiveSeconds: visitorDoc.totalActiveSeconds || visitorDoc.totalTimeSpentSeconds || 0,
            totalPageViews: visitorDoc.totalPageViews || 1,
            toolsOpened: visitorDoc.toolsOpenedCount || 0,
            toolsCompleted: visitorDoc.toolsCompletedCount || 0,
            downloads: visitorDoc.downloadsCount || 0
          });
          await visitorDoc.save();
        }
      }
    } catch (dbErr) {
      console.warn('Server visitor persist warning:', dbErr && dbErr.message ? dbErr.message : dbErr);
    }
  }

  // Record MonitorEvent feed entry for Control Room Live Scroll Radar
  if (MonitorEvent && visitorDoc) {
    try {
      const evType = isBot ? 'bot_detected' : (isNewVisitor ? 'new_visitor' : (isNewReturnVisit ? (milestone > 0 ? 'milestone_loyalty' : 'returning_visitor') : 'page_view'));
      const summary = isBot
        ? `Filtered ${isCloudBot ? 'cloud crawler' : 'bot'} on ${cleanPage} (${ispVal})`
        : isNewVisitor
          ? `New visitor landed on ${cleanPage} (${trafficSource})`
          : isNewReturnVisit
            ? `Returned for Visit #${visitorDoc.visitCount} on ${cleanPage}`
            : `Opened ${cleanPage} (Visit #${visitorDoc.visitCount})`;
      await MonitorEvent.create({
        visitorId: visitorDoc.visitorId,
        shortCode: visitorDoc.shortCode,
        displayName: getVisitorDisplayName(visitorDoc),
        eventType: evType,
        visitNumber: visitorDoc.visitCount || 1,
        returnCount: visitorDoc.returnCount || 0,
        isReturning: Boolean(visitorDoc.isReturning),
        page: cleanPage,
        gapMinutes: Math.round(gapMinutes),
        scrollDepthPercent: visitorDoc.avgScrollDepthPercent || 0,
        city: visitorDoc.city || 'Unknown',
        country: visitorDoc.country || 'Unknown',
        deviceType,
        browser,
        maskedIp: maskedShort,
        isBot,
        summary
      });
    } catch (e) {}
  }

  // Suppress bot & cloud/datacenter crawler alerts from Telegram AND human Control Room Live Radar
  if (isBot && settings.ignoreBots) {
    recordTelegramDebug({
      kind: 'page_visit',
      status: 'skipped',
      reason: isCloudBot ? `cloud_crawler_suppressed (${ispVal})` : 'bot_suppressed',
      visitorCode: (visitorDoc && visitorDoc.shortCode) || 'BOT',
      visitCount: (visitorDoc && visitorDoc.visitCount) || 1
    });
    return false;
  }

  // Push real human visitor directly into telemetryStore Live Radar + Guest Visitors (Overview + 3D Earth)
  if (!isBot) {
    try {
      const telemetryStore = require('./telemetryStore');
      if (telemetryStore && typeof telemetryStore.recordServerVisitTelemetry === 'function') {
        const mapped = mapPagePathToTelemetryTool(cleanPage);
        const stableVid = (visitorDoc && visitorDoc.visitorId) || resolvedVid;
        const srvSessId = stableVid.startsWith('srv_') ? stableVid : `srv_${stableVid.slice(0, 28)}`;
        await telemetryStore.recordServerVisitTelemetry({
          sessionId: srvSessId,
          toolId: mapped.toolId,
          toolName: mapped.toolName,
          maskedIp: maskedSubnet,
          geo,
          deviceType,
          browser,
          os,
          referer: refSummary,
          isAuthenticated,
          userId: user && (user._id || user.id),
          userName: (user && user.name) || (visitorDoc && visitorDoc.userName) || '',
          userEmail: (user && user.email) || (visitorDoc && visitorDoc.userEmail) || '',
          headers
        });
      }
    } catch (e) {}
  }

  if (!settings.enableServerPageVisitTelegram) return false;

  // Record dedupe key immediately before sending so rapid /api/monitor/visit doesn't double-alert this exact page load
  recordServerVisitAlertKey(resolvedVid, ip, cleanPage);
  if (visitorId && visitorId !== resolvedVid) recordServerVisitAlertKey(visitorId, ip, cleanPage);

  const displayIp = getDisplayIp(ip, settings);
  const locObj = {
    city: (geo && geo.city) || (visitorDoc && visitorDoc.city) || 'Unknown',
    country: (geo && geo.country) || (visitorDoc && visitorDoc.country) || 'Unknown',
    countryCode: (geo && geo.countryCode) || (visitorDoc && visitorDoc.countryCode) || '',
    isp: ispVal !== 'Unknown' ? ispVal : ((visitorDoc && visitorDoc.isp) || 'Unknown'),
    lat: (geo && Number.isFinite(Number(geo.lat))) ? Number(geo.lat) : (visitorDoc ? visitorDoc.lat : null),
    lon: (geo && Number.isFinite(Number(geo.lon))) ? Number(geo.lon) : (visitorDoc ? visitorDoc.lon : null)
  };
  const { coords, mapLine } = buildMapLinks(locObj, {});
  const isReturning = Boolean(visitorDoc && ((visitorDoc.returnCount || 0) >= 1 || (visitorDoc.visitCount || 1) >= 2));
  const isWatchlisted = Boolean(visitorDoc && visitorDoc.isWatchlisted);
  const displayName = visitorDoc
    ? getVisitorDisplayName(visitorDoc)
    : (user && user.name ? sanitizeShortText(user.name, 80) : `${deviceType} Visitor`);
  const codePart = visitorDoc && visitorDoc.shortCode ? ` (<code>${escapeTgHtml(visitorDoc.shortCode)}</code>)` : '';
  const emailVal = (user && user.email) || (visitorDoc && visitorDoc.userEmail) || '';
  const linkedLine = emailVal ? `\n📧 <b>Account:</b> ${escapeTgHtml(emailVal)}` : '';

  const header = isReturning
    ? (isNewReturnVisit
      ? `🔁 <b>${isWatchlisted ? '⭐ WATCHLISTED • ' : ''}RETURNING VISITOR (#${visitorDoc.visitCount} • Returned ${visitorDoc.returnCount}x)</b>`
      : `📄 <b>${isWatchlisted ? '⭐ WATCHLISTED • ' : ''}PAGE VIEW (Returning Visit #${visitorDoc.visitCount})</b>`)
    : (isNewVisitor
      ? `🆕 <b>NEW WEBSITE VISIT (#1)${isAuthenticated ? ' • Logged-in' : ''}</b>`
      : `📄 <b>PAGE VIEW (Visit #${(visitorDoc && visitorDoc.visitCount) || 1})</b>`);

  const statsLine = visitorDoc
    ? (isReturning
      ? `\n📊 <b>Visits:</b> <b>${visitorDoc.visitCount}</b> (${visitorDoc.returnCount} returns) • Avg Scroll: <b>${Math.round(visitorDoc.avgScrollDepthPercent || 0)}%</b> • Tier: ${escapeTgHtml(visitorDoc.loyaltyTier || 'Returning')}`
      : `\n📊 <b>Visits:</b> 1 • <b>Pages:</b> ${visitorDoc.totalPageViews || 1}`)
    : '';

  const msg = `${header}\n\n` +
    `👤 <b>Visitor:</b> ${escapeTgHtml(displayName)}${codePart}${linkedLine}${statsLine}\n` +
    `📍 <b>Location:</b> ${buildLocationLine(locObj)}\n` +
    `🌐 <b>IP:</b> <code>${escapeTgHtml(displayIp)}</code>\n` +
    `📱 <b>Device:</b> ${escapeTgHtml(deviceType)} • ${escapeTgHtml(os)} • ${escapeTgHtml(browser)}\n` +
    `📄 <b>Page:</b> <code>${escapeTgHtml(cleanPage)}</code>\n` +
    `🔗 <b>Source:</b> ${escapeTgHtml(trafficSource)}${mapLine}\n` +
    `🕒 <b>Time:</b> ${escapeTgHtml(formatIstTimestamp(now))}`;

  const ruleKey = isReturning ? 'returningVisitor' : 'guestVisit';
  const force = Boolean(isAuthenticated || isWatchlisted);

  if (typeof telegramAlert.sendTelegramRuleAlertWithMap === 'function') {
    const res = await telegramAlert.sendTelegramRuleAlertWithMap(ruleKey, msg, coords, { force });
    const ok = Boolean(res && res.ok);
    if (ok) {
      recordTelegramDebug({
        kind: isReturning ? 'returning' : 'page_visit',
        status: 'sent',
        reason: isNewReturnVisit ? 'server_repeat_visit' : (isNewVisitor ? 'server_page_visit' : 'server_internal_page'),
        visitorCode: (visitorDoc && visitorDoc.shortCode) || 'LIVE',
        visitCount: (visitorDoc && visitorDoc.visitCount) || 1
      });
    } else {
      clearServerVisitAlertKey(resolvedVid, ip, cleanPage);
      if (visitorId && visitorId !== resolvedVid) clearServerVisitAlertKey(visitorId, ip, cleanPage);
      const failReason = res && res.ruleDisabled
        ? `${ruleKey}_rule_disabled`
        : ((res && res.textResult && res.textResult.error) || 'telegram_rejected');
      recordTelegramDebug({
        kind: isReturning ? 'returning' : 'page_visit',
        status: res && res.ruleDisabled ? 'skipped' : 'failed',
        reason: failReason,
        visitorCode: (visitorDoc && visitorDoc.shortCode) || 'LIVE',
        visitCount: (visitorDoc && visitorDoc.visitCount) || 1
      });
      console.warn(`⚠️ Server page-visit Telegram not sent (${cleanPage}): ${failReason}`);
    }
    return ok;
  }

  const ok = await sendTelegramAlert(msg);
  if (!ok) {
    clearServerVisitAlertKey(resolvedVid, ip, cleanPage);
    console.warn(`⚠️ Server page-visit Telegram failed (${cleanPage})`);
  }
  recordTelegramDebug({
    kind: isReturning ? 'returning' : 'page_visit',
    status: ok ? 'sent' : 'failed',
    reason: ok ? (isNewReturnVisit ? 'server_repeat_visit' : 'server_page_visit') : 'telegram_rejected',
    visitorCode: (visitorDoc && visitorDoc.shortCode) || 'LIVE',
    visitCount: (visitorDoc && visitorDoc.visitCount) || 1
  });
  return ok;
}

module.exports = {
  DEFAULT_MONITOR_SETTINGS,
  getMonitorSettings,
  updateMonitorSettings,
  sanitizeMonitorSettings,
  shouldSendServerVisitBurst,
  recordServerVisitAlertKey,
  clearServerVisitAlertKey,
  hasRecentServerAlert,
  hasRecentServerAlertForIp,
  resetServerVisitDedupe,
  isTrackablePublicHtmlPath,
  escapeTgHtml,
  safeCsvCell,
  isPrivateIp,
  getClientIp,
  maskIp,
  maskIpToSubnet,
  deriveServerVisitorId,
  isDatacenterOrCloudIsp,
  mapPagePathToTelemetryTool,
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
  sendServerPageVisitTelegram,
  sendVisitorDossierTelegram,
  sendDigestTelegram
};
