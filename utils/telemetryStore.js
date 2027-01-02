const fs = require('fs');
const path = require('path');
const net = require('net');
const https = require('https');
const axios = require('axios');
const mongoose = require('mongoose');
const ipv4HttpsAgent = new https.Agent({ family: 4 });
const { TOOLS, SITE_PAGES, ALL_PAGES, BY_ID, resolveToolId, isSitePage } = require('./toolRegistry');
const ToolTelemetryEvent = require('../models/ToolTelemetryEvent');
const ControlRoomConfig = require('../models/ControlRoomConfig');
const AdminAuditLog = require('../models/AdminAuditLog');
const User = require('../models/User');

function resolveDataDir() {
  if (process.env.PIXELCRAFT_DATA_DIR && String(process.env.PIXELCRAFT_DATA_DIR).trim()) {
    return path.resolve(String(process.env.PIXELCRAFT_DATA_DIR).trim());
  }
  const isProdEnv = Boolean(process.env.RENDER) || process.env.NODE_ENV === 'production';
  if (!isProdEnv && process.env.ALLOW_TRACKED_DATA_DIR !== 'true') {
    return path.join(__dirname, '..', 'data', 'local-dev');
  }
  return path.join(__dirname, '..', 'data');
}

const DATA_DIR = resolveDataDir();
const TELEMETRY_FALLBACK_PATH = path.join(DATA_DIR, 'telemetry_fallback.json');
const CONFIG_FALLBACK_PATH = path.join(DATA_DIR, 'control-room-config.json');
const AUDIT_FALLBACK_PATH = path.join(DATA_DIR, 'audit_fallback.json');

const FORBIDDEN_TELEMETRY_KEYS = new Set([
  'filename', 'file_name', 'name', 'url', 'data', 'text', 'prompt',
  'secret', 'password', 'pass', 'token', 'file', 'email', 'phone', 'upi', 'payload'
]);

const ALLOWED_EVENT_TYPES = new Set([
  'session_start', 'heartbeat', 'feature_use', 'complete', 'download', 'error', 'session_end'
]);

// In-memory live radar & SSE subscribers
const liveToolSessions = new Map();
const recentEndedSessions = new Map();
const COOLING_EMBER_TTL_MS = 10 * 60 * 1000;
const sseClients = new Set();
const recentAnomalies = [];
const ipGeoCache = new Map();
const ipGeoInFlight = new Map();
const proxyCountryCache = new Map();
const proxyGeoHints = new Map();
const reverseGeoCache = new Map();
const IP_GEO_TTL_MS = 6 * 3600000;
const IP_GEO_RETRY_TTL_MS = 10 * 60000;
const COUNTRY_CENTROIDS = {
  IN: [20.5937, 78.9629], US: [39.8283, -98.5795], GB: [55.3781, -3.436], CA: [56.1304, -106.3468],
  AU: [-25.2744, 133.7751], DE: [51.1657, 10.4515], FR: [46.2276, 2.2137], JP: [36.2048, 138.2529],
  KR: [35.9078, 127.7669], SG: [1.3521, 103.8198], AE: [23.4241, 53.8478], SA: [23.8859, 45.0792],
  PK: [30.3753, 69.3451], BD: [23.685, 90.3563], LK: [7.8731, 80.7718], NP: [28.3949, 84.124],
  ID: [-0.7893, 113.9213], MY: [4.2105, 101.9758], PH: [12.8797, 121.774], TH: [15.87, 100.9925],
  VN: [14.0583, 108.2772], CN: [35.8617, 104.1954], HK: [22.3193, 114.1694], TW: [23.6978, 120.9605],
  BR: [-14.235, -51.9253], MX: [23.6345, -102.5528], AR: [-38.4161, -63.6167], CL: [-35.6751, -71.543],
  CO: [4.5709, -74.2973], ZA: [-30.5595, 22.9375], NG: [9.082, 8.6753], EG: [26.8206, 30.8025],
  KE: [-0.0236, 37.9062], MA: [31.7917, -7.0926], NL: [52.1326, 5.2913], BE: [50.5039, 4.4699],
  ES: [40.4637, -3.7492], IT: [41.8719, 12.5674], PT: [39.3999, -8.2245], CH: [46.8182, 8.2275],
  AT: [47.5162, 14.5501], SE: [60.1282, 18.6435], NO: [60.472, 8.4689], FI: [61.9241, 25.7482],
  DK: [56.2639, 9.5018], PL: [51.9194, 19.1451], UA: [48.3794, 31.1656], RO: [45.9432, 24.9668],
  TR: [38.9637, 35.2433], IL: [31.0461, 34.8516], RU: [61.524, 105.3188], NZ: [-40.9006, 174.886],
  IE: [53.1424, -7.6921], CZ: [49.8175, 15.473], GR: [39.0742, 21.8243], HU: [47.1625, 19.5033],
  QA: [25.3548, 51.1839], OM: [21.4735, 55.9754], KW: [29.3117, 47.4818],
  BH: [26.0667, 50.5577], IQ: [33.2232, 43.6793], IR: [32.4279, 53.688], PE: [-9.19, -75.0152]
};

function getCountryCentroid(countryCode) {
  const code = cleanStr(countryCode, 8).toUpperCase();
  const c = COUNTRY_CENTROIDS[code];
  return c ? { lat: c[0], lon: c[1], countryCode: code, geoPrecision: 'country_centroid' } : null;
}

const forwardGeoCache = new Map();
const REVERSE_GEO_TTL_MS = 12 * 3600000;
let regionDisplayNames = null;
try {
  regionDisplayNames = new Intl.DisplayNames(['en'], { type: 'region' });
} catch (e) { }

function normalizeCountryName(countryVal, codeVal) {
  const c = cleanStr(countryVal, 60);
  const code = cleanStr(codeVal || (c.length === 2 ? c : ''), 8).toUpperCase();
  if (c && c.length > 2) return c;
  if (code && /^[A-Z]{2}$/.test(code) && regionDisplayNames) {
    try {
      const full = regionDisplayNames.of(code);
      if (full && full !== code) return full;
    } catch (e) { }
  }
  return c || code;
}

function isGeoDetailed(geo) {
  if (!geo || typeof geo !== 'object') return false;
  if (geo.isPrivate || geo.masked) return true;
  return Boolean(cleanStr(geo.city, 60) && (cleanStr(geo.region, 60) || cleanStr(geo.country, 60)));
}
const GUEST_TELEMETRY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SECURITY_TELEMETRY_TTL_MS = 180 * 24 * 60 * 60 * 1000;
let fallbackEventsCache = null;
let fallbackConfigCache = null;
let fallbackAuditsCache = null;
let configLoadedFromDbAt = 0;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

function getIstTimeParts(date = new Date()) {
  const utcMs = date.getTime() + (date.getTimezoneOffset() * 60000);
  const istDate = new Date(utcMs + (5.5 * 3600000));
  return {
    hourIst: istDate.getHours(),
    dayOfWeek: istDate.getDay(),
    istIsoDate: istDate.toISOString().slice(0, 10)
  };
}

function cleanStr(val, maxLen = 64) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[\r\n\0]/g, ' ').trim().slice(0, maxLen);
}

const CLOUDFLARE_IPV4_CIDRS = [
  ['103.21.244.0', 22],
  ['103.22.200.0', 22],
  ['103.31.4.0', 22],
  ['104.16.0.0', 13],
  ['104.24.0.0', 14],
  ['108.162.192.0', 18],
  ['131.0.72.0', 22],
  ['141.101.64.0', 18],
  ['162.158.0.0', 15],
  ['172.64.0.0', 13],
  ['173.245.48.0', 20],
  ['188.114.96.0', 20],
  ['190.93.240.0', 20],
  ['197.234.240.0', 22],
  ['198.41.128.0', 17]
];

const CLOUDFLARE_IPV6_CIDRS = [
  ['2400:cb00::', 32],
  ['2405:8100::', 32],
  ['2405:b500::', 32],
  ['2606:4700::', 32],
  ['2803:f800::', 32],
  ['2a06:98c0::', 29],
  ['2c0f:f248::', 32]
];

const cloudflareEdgeBlockList = new net.BlockList();
for (const [netAddr, prefix] of CLOUDFLARE_IPV4_CIDRS) {
  cloudflareEdgeBlockList.addSubnet(netAddr, prefix, 'ipv4');
}
for (const [netAddr, prefix] of CLOUDFLARE_IPV6_CIDRS) {
  cloudflareEdgeBlockList.addSubnet(netAddr, prefix, 'ipv6');
}

function isCloudflareEdgeIp(rawIp) {
  const clean = cleanStr(rawIp, 64).replace(/^::ffff:/i, '').toLowerCase();
  const ver = net.isIP(clean);
  if (!ver) return false;
  return cloudflareEdgeBlockList.check(clean, ver === 6 ? 'ipv6' : 'ipv4');
}

function isPrivateProxyIp(rawIp) {
  const clean = cleanStr(rawIp, 64).replace(/^::ffff:/i, '').toLowerCase();
  if (!clean || !net.isIP(clean)) return false;
  return (
    clean === '::1' ||
    clean === '::' ||
    clean === '127.0.0.1' ||
    clean.startsWith('127.') ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    clean.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(clean) ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('fe80:')
  );
}

function parseSecChBrands(rawHeader) {
  const raw = cleanStr(rawHeader, 300);
  if (!raw) return [];
  const brands = [];
  const regex = /"([^"]+)";\s*v="([^"]+)"/g;
  let m;
  while ((m = regex.exec(raw)) !== null) {
    const brand = m[1].trim();
    const version = m[2].trim();
    if (!brand || /not.?a.?brand/i.test(brand) || /^chromium$/i.test(brand)) continue;
    brands.push({ brand, version });
  }
  return brands;
}

function normalizeClientHintsBrand(brands = []) {
  for (const item of brands) {
    const b = String(item.brand || '').toLowerCase();
    const v = String(item.version || '').split('.')[0];
    if (b.includes('brave')) return { browser: 'Brave', version: v };
    if (b.includes('edge') || b.includes('microsoft edge')) return { browser: 'Edge', version: v };
    if (b.includes('opera')) return { browser: 'Opera', version: v };
    if (b.includes('vivaldi')) return { browser: 'Vivaldi', version: v };
    if (b.includes('samsung')) return { browser: 'Samsung Internet', version: v };
    if (b.includes('google chrome') || b.includes('chrome')) return { browser: 'Chrome', version: v };
  }
  return null;
}

function resolveWindowsVersionLabel(platformVersion) {
  if (!platformVersion) return 'Windows';
  const major = parseInt(String(platformVersion).split('.')[0], 10);
  if (!Number.isFinite(major)) return 'Windows';
  if (major >= 13) return 'Windows 11';
  if (major >= 1) return 'Windows 10';
  return 'Windows';
}

function parseClientDevice(req, clientHints = null) {
  const headers = (req && req.headers) || {};
  const rawUa = cleanStr(headers['user-agent'], 300);
  const hints = clientHints && typeof clientHints === 'object' ? clientHints : {};

  let deviceType = 'Desktop';
  if (/ipad|tablet|playbook|silk/i.test(rawUa) || (/android/i.test(rawUa) && !/mobile/i.test(rawUa))) {
    deviceType = 'Tablet';
  } else if (
    hints.mobile === true ||
    cleanStr(headers['sec-ch-ua-mobile'], 10) === '?1' ||
    /mobile|android|iphone|ipod|blackberry|iemobile|opera mini/i.test(rawUa)
  ) {
    deviceType = 'Mobile';
  } else if (/curl|wget|python-requests|httpx|axios|postman|insomnia|go-http-client|node-fetch|undici|bot|crawler|spider/i.test(rawUa)) {
    deviceType = 'Script / Bot';
  }

  let browser = 'Unknown';
  let browserVersion = '';
  const extractUaVer = (rx) => {
    const m = rawUa.match(rx);
    return m && m[1] ? m[1].split('.')[0] : '';
  };

  if (/edg\//i.test(rawUa) || /\bedg\b/i.test(rawUa)) {
    browser = 'Edge';
    browserVersion = extractUaVer(/edg(?:a|ios)?\/([0-9.]+)/i);
  } else if (/opr\//i.test(rawUa) || /opera/i.test(rawUa)) {
    browser = 'Opera';
    browserVersion = extractUaVer(/(?:opr|opera)\/([0-9.]+)/i);
  } else if (/brave/i.test(rawUa)) {
    browser = 'Brave';
    browserVersion = extractUaVer(/chrome\/([0-9.]+)/i);
  } else if (/chrome|crios/i.test(rawUa)) {
    browser = 'Chrome';
    browserVersion = extractUaVer(/(?:chrome|crios)\/([0-9.]+)/i);
  } else if (/firefox|fxios/i.test(rawUa)) {
    browser = 'Firefox';
    browserVersion = extractUaVer(/(?:firefox|fxios)\/([0-9.]+)/i);
  } else if (/safari/i.test(rawUa)) {
    browser = 'Safari';
    browserVersion = extractUaVer(/version\/([0-9.]+)/i);
  } else if (/curl/i.test(rawUa)) browser = 'curl';
  else if (/python/i.test(rawUa)) browser = 'Python';
  else if (/postman/i.test(rawUa)) browser = 'Postman';
  else if (/axios|node-fetch|undici/i.test(rawUa)) browser = 'Node HTTP';

  // Client Hints override for reduced-UA Chrome/Edge/Brave
  const headerBrands = parseSecChBrands(headers['sec-ch-ua-full-version-list'] || headers['sec-ch-ua']);
  const jsBrands = Array.isArray(hints.brands) ? hints.brands : [];
  const chBrand = normalizeClientHintsBrand(jsBrands.length ? jsBrands : headerBrands);
  if (chBrand && deviceType !== 'Script / Bot') {
    browser = chBrand.browser;
    if (chBrand.version) browserVersion = chBrand.version;
  }

  let os = 'Unknown';
  let osVersion = '';
  if (/windows/i.test(rawUa)) os = 'Windows';
  else if (/android/i.test(rawUa)) {
    os = 'Android';
    osVersion = extractUaVer(/android\s+([0-9.]+)/i);
  } else if (/iphone|ipad|ipod/i.test(rawUa)) {
    os = 'iOS';
    osVersion = extractUaVer(/os\s+([0-9_]+)/i).replace(/_/g, '.');
  } else if (/mac os|macintosh/i.test(rawUa)) os = 'macOS';
  else if (/linux/i.test(rawUa)) os = 'Linux';

  const chPlatform = cleanStr(hints.platform || headers['sec-ch-ua-platform'], 40).replace(/["']/g, '');
  const chPlatformVer = cleanStr(hints.platformVersion || headers['sec-ch-ua-platform-version'], 40).replace(/["']/g, '');
  if (chPlatform) {
    if (/windows/i.test(chPlatform)) {
      os = resolveWindowsVersionLabel(chPlatformVer);
      osVersion = chPlatformVer;
    } else if (/android/i.test(chPlatform)) {
      os = 'Android';
      if (chPlatformVer) osVersion = chPlatformVer.split('.')[0];
    } else if (/mac/i.test(chPlatform)) {
      os = 'macOS';
      if (chPlatformVer) osVersion = chPlatformVer;
    } else if (/linux/i.test(chPlatform)) {
      os = 'Linux';
    }
  }

  const model = cleanStr(hints.model || headers['sec-ch-ua-model'], 64).replace(/["']/g, '');
  const arch = cleanStr(hints.architecture || headers['sec-ch-ua-arch'], 24).replace(/["']/g, '');
  const timezone = cleanStr(hints.timezone, 64);
  const screen = cleanStr(hints.screen, 32);

  const browserLabel = browserVersion ? `${browser} ${browserVersion}` : browser;
  const osLabel = (osVersion && !os.includes(osVersion) && !os.startsWith('Windows ')) ? `${os} ${osVersion}` : os;
  const extraParts = [model, arch].filter(Boolean);
  const summary = `${deviceType} • ${browserLabel} / ${osLabel}${extraParts.length ? ` (${extraParts.join(' • ')})` : ''}`;

  return {
    deviceType,
    browser,
    browserVersion,
    os,
    osVersion,
    model,
    arch,
    timezone,
    screen,
    clientVerified: Boolean(chPlatform || jsBrands.length || hints.timezone),
    summary,
    userAgent: rawUa || 'Unknown'
  };
}

function extractRightMostForwardedIp(headerValue) {
  if (typeof headerValue !== 'string' || !headerValue.trim()) return '';
  const candidates = headerValue
    .split(',')
    .map(s => cleanStr(s, 64).replace(/^::ffff:/i, ''))
    .filter(s => s && net.isIP(s));
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (!isPrivateProxyIp(candidates[i])) {
      return candidates[i];
    }
  }
  return candidates.length > 0 ? candidates[candidates.length - 1] : '';
}

function extractVerifiedClientIp(req, { strictCloudflare = true } = {}) {
  if (!req) return '';
  try {
    const socketRaw = (req.socket && req.socket.remoteAddress) || (req.connection && req.connection.remoteAddress) || '';
    const socketIp = cleanStr(socketRaw, 64).replace(/^::ffff:/i, '');
    const behindProxy = !socketIp || isPrivateProxyIp(socketIp);

    if (!behindProxy) {
      if (isCloudflareEdgeIp(socketIp) && req.headers) {
        const cfDirect = cleanStr(req.headers['cf-connecting-ip'] || req.headers['true-client-ip'], 64).replace(/^::ffff:/i, '');
        if (cfDirect && net.isIP(cfDirect) && !isPrivateProxyIp(cfDirect)) {
          return cfDirect;
        }
      }
      return socketIp;
    }

    const reqIpClean = req.ip ? cleanStr(req.ip, 64).replace(/^::ffff:/i, '') : '';
    const xffIp = req.headers ? extractRightMostForwardedIp(req.headers['x-forwarded-for']) : '';
    const xRealRaw = req.headers && typeof req.headers['x-real-ip'] === 'string'
      ? cleanStr(req.headers['x-real-ip'], 64).replace(/^::ffff:/i, '')
      : '';
    const xRealIp = (xRealRaw && net.isIP(xRealRaw) && !isPrivateProxyIp(xRealRaw)) ? xRealRaw : '';
    const verifiedHopIp = xffIp || xRealIp || (reqIpClean && net.isIP(reqIpClean) ? reqIpClean : '') || socketIp;

    if (req.headers) {
      const cfIp = cleanStr(req.headers['cf-connecting-ip'] || req.headers['true-client-ip'], 64).replace(/^::ffff:/i, '');
      const cfValid = cfIp && net.isIP(cfIp) && !isPrivateProxyIp(cfIp);
      if (cfValid && (!strictCloudflare || isCloudflareEdgeIp(verifiedHopIp))) {
        return cfIp;
      }
    }

    return verifiedHopIp || socketIp;
  } catch (e) {
    return (req && req.ip ? cleanStr(req.ip, 64).replace(/^::ffff:/i, '') : '') || '';
  }
}

function extractRateLimitClientIp(req) {
  return extractVerifiedClientIp(req, { strictCloudflare: true });
}

function extractClientIp(req) {
  if (!req) return '';
  try {
    const clean = extractVerifiedClientIp(req, { strictCloudflare: false });

    // Record proxy-supplied geo headers (Cloudflare / Vercel) as a weighted consensus hint without skipping ISP/ASN lookup.
    if (clean && net.isIP(clean) && req.headers) {
      const cfCity = cleanStr(req.headers['cf-ipcity'] || req.headers['x-vercel-ip-city'] || req.headers['x-geo-city'], 60);
      const cfRegion = cleanStr(req.headers['cf-region'] || req.headers['cf-region-code'] || req.headers['x-vercel-ip-country-region'], 60);
      const cfCountryRaw = cleanStr(req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'], 60);
      const cfCountryCode = cfCountryRaw.length === 2 ? cfCountryRaw.toUpperCase() : '';
      const cfCountry = normalizeCountryName(cfCountryRaw, cfCountryCode);
      const cfLat = parseFloat(req.headers['cf-iplatitude'] || req.headers['x-vercel-ip-latitude'] || '');
      const cfLon = parseFloat(req.headers['cf-iplongitude'] || req.headers['x-vercel-ip-longitude'] || '');
      const cfTimezone = cleanStr(req.headers['cf-timezone'] || req.headers['x-vercel-ip-timezone'], 64);

      if (cfCity || cfRegion || cfCountry) {
        if (proxyGeoHints.size > 2000) {
          const firstKey = proxyGeoHints.keys().next().value;
          if (firstKey) proxyGeoHints.delete(firstKey);
        }
        proxyGeoHints.set(clean, {
          city: cfCity,
          region: cfRegion,
          country: cfCountry,
          countryCode: cfCountryCode,
          lat: Number.isFinite(cfLat) ? cfLat : null,
          lon: Number.isFinite(cfLon) ? cfLon : null,
          timezone: cfTimezone
        });
      }
      if (cfCountry) {
        if (proxyCountryCache.size > 2000) {
          const firstKey = proxyCountryCache.keys().next().value;
          if (firstKey) proxyCountryCache.delete(firstKey);
        }
        proxyCountryCache.set(clean, { country: cfCountry, countryCode: cfCountryCode });
      }
    }
    return clean;
  } catch (e) {
    return '';
  }
}

function expandIpv6Groups(ip) {
  const clean = cleanStr(ip, 64).split('%')[0];
  if (!clean) return null;
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const zeros = Array(halves.length === 2 ? missing : 0).fill('0');
  return [...left, ...zeros, ...right].map(g => g.padStart(4, '0').toLowerCase()).slice(0, 8);
}

function maskIpAddress(rawIp) {
  const clean = cleanStr(rawIp, 64).replace(/^::ffff:/i, '');
  if (!clean) return '';
  if (/\/(24|48)$/.test(clean)) return clean;
  if (net.isIPv4(clean)) {
    const parts = clean.split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.0/24` : '';
  }
  if (net.isIPv6(clean)) {
    const groups = expandIpv6Groups(clean);
    if (!groups || groups.length < 3) return '::/48';
    const prefix = groups.slice(0, 3).map(g => g.replace(/^0+/, '') || '0').join(':');
    return prefix === '0:0:0' ? '::/48' : `${prefix}::/48`;
  }
  return '';
}

function isPrivacySignalBlocked(req) {
  if (!req || !req.headers) return false;
  const gpc = String(req.headers['sec-gpc'] || '').trim();
  const dnt = String(req.headers['dnt'] || '').trim();
  return gpc === '1' || dnt === '1';
}

function toFiniteCoord(val, min, max) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 1000) / 1000;
}

function inferGeoPrecision(geo) {
  if (!geo || typeof geo !== 'object') return '';
  if (geo.geoPrecision) return cleanStr(geo.geoPrecision, 24);
  if (geo.isPrivate) return 'private';
  if (cleanStr(geo.city, 60) && toFiniteCoord(geo.lat, -90, 90) !== null) return 'city';
  if (cleanStr(geo.region, 60)) return 'region';
  if (cleanStr(geo.country, 60) || cleanStr(geo.countryCode, 8)) return 'country';
  return geo.masked ? 'masked' : '';
}

function pickCompactGeo(geo, opts = {}) {
  if (!geo || typeof geo !== 'object') {
    return { city: '', region: '', country: '', countryCode: '', isp: '', label: '', lat: null, lon: null, timezone: '', geoPrecision: '' };
  }
  let lat = toFiniteCoord(geo.lat, -90, 90);
  let lon = toFiniteCoord(geo.lon, -180, 180);
  if (opts.roundForPrivacy && lat !== null && lon !== null) {
    lat = Math.round(lat * 100) / 100;
    lon = Math.round(lon * 100) / 100;
  }
  return {
    city: cleanStr(geo.city, 60),
    region: cleanStr(geo.region, 60),
    country: cleanStr(geo.country, 60),
    countryCode: cleanStr(geo.countryCode, 8).toUpperCase(),
    isp: cleanStr(geo.isp, 80),
    label: cleanStr(geo.label, 160),
    lat,
    lon,
    timezone: cleanStr(geo.timezone, 64),
    geoPrecision: inferGeoPrecision(Object.assign({}, geo, { lat, lon }))
  };
}

function classifyLocalOrTestIp(rawIp) {
  const origIp = cleanStr(rawIp, 64).replace(/^::ffff:/i, '');
  const isMaskedCidr = /\/(24|48)$/.test(origIp);
  const baseIp = origIp.replace(/\/(24|48)$/, '');
  if (!baseIp || (!isMaskedCidr && !net.isIP(baseIp))) {
    return {
      resolved: true,
      geo: { ip: origIp, city: '', region: '', country: '', countryCode: '', isp: '', label: 'Unknown Location', isPrivate: false, masked: isMaskedCidr }
    };
  }
  const lower = baseIp.toLowerCase();
  if (
    lower === '::1' ||
    lower === '::' ||
    lower === '0:0:0::' ||
    lower === '127.0.0.1' ||
    lower.startsWith('127.') ||
    lower.startsWith('10.') ||
    lower.startsWith('192.168.') ||
    lower.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower) ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80:')
  ) {
    return {
      resolved: true,
      geo: {
        ip: origIp,
        city: 'Localhost',
        region: 'Private LAN',
        country: 'Local Network',
        countryCode: 'LOCAL',
        isp: 'Loopback / Private Network',
        label: 'Localhost / Private Network',
        isPrivate: true,
        masked: isMaskedCidr
      }
    };
  }
  if (/^(203\.0\.113\.|198\.51\.100\.|192\.0\.2\.)/.test(lower)) {
    return {
      resolved: true,
      geo: {
        ip: origIp,
        city: 'Test Network',
        region: 'RFC 5737 Lab',
        country: 'Reserved Test Range',
        countryCode: 'TEST',
        isp: 'Documentation / Lab Block',
        label: 'Test Lab Network (RFC 5737)',
        isPrivate: true,
        masked: isMaskedCidr
      }
    };
  }
  if (isMaskedCidr) {
    return {
      resolved: true,
      geo: {
        ip: origIp,
        city: '',
        region: '',
        country: '',
        countryCode: '',
        isp: '',
        label: 'Masked Subnet',
        isPrivate: false,
        masked: true
      }
    };
  }
  return { resolved: false, cleanIp: baseIp };
}

function canonicalCityKey(city) {
  const norm = cleanStr(city, 60)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const aliases = {
    bombay: 'mumbai',
    bangalore: 'bengaluru',
    poona: 'pune',
    calcutta: 'kolkata',
    madras: 'chennai',
    'new delhi': 'delhi'
  };
  return aliases[norm] || norm;
}

function pickConsensusField(samples, field, keyNormalizer) {
  const buckets = new Map();
  for (const s of samples) {
    const val = cleanStr(s[field], 80);
    if (!val) continue;
    const key = keyNormalizer ? keyNormalizer(val) : val.toLowerCase();
    if (!key) continue;
    const weight = Number(s.weight || 1);
    const entry = buckets.get(key) || { score: 0, display: val, sources: [] };
    entry.score += weight;
    if (s.source) entry.sources.push(s.source);
    // Prefer full mixed-case non-abbreviated display string
    if (val.length > entry.display.length && entry.display.length <= 3) {
      entry.display = val;
    }
    buckets.set(key, entry);
  }
  const ranked = Array.from(buckets.values()).sort((a, b) => b.score - a.score);
  return {
    best: ranked[0] ? ranked[0].display : '',
    bestVotes: ranked[0] ? ranked[0].sources.length : 0,
    totalVotes: samples.filter(s => cleanStr(s[field], 80)).length,
    alternates: ranked.slice(1).map(r => r.display)
  };
}

async function resolveIpGeo(rawIp, opts = {}) {
  const pre = classifyLocalOrTestIp(rawIp);
  if (pre.resolved) return pre.geo;
  const cleanIp = pre.cleanIp;
  const forceRefresh = Boolean(opts && opts.forceRefresh);

  const cached = !forceRefresh ? ipGeoCache.get(cleanIp) : null;
  if (cached && cached.expiresAt > Date.now() && isGeoDetailed(cached.geo)) {
    return cached.geo;
  }
  if (cached && cached.expiresAt > Date.now() && cached.retryAfter && cached.retryAfter > Date.now()) {
    return cached.geo;
  }
  if (!forceRefresh && ipGeoInFlight.has(cleanIp)) {
    return ipGeoInFlight.get(cleanIp);
  }

  const job = (async () => {
    const samples = [];
    const proxyHint = proxyGeoHints.get(cleanIp);
    if (proxyHint && (proxyHint.city || proxyHint.region || proxyHint.country)) {
      samples.push({
        source: 'edge-proxy',
        weight: 1.25,
        city: proxyHint.city,
        region: proxyHint.region,
        country: proxyHint.country,
        countryCode: proxyHint.countryCode,
        isp: '',
        lat: proxyHint.lat,
        lon: proxyHint.lon,
        timezone: proxyHint.timezone
      });
    }

    if (process.env.NODE_ENV !== 'test') {
      const reqOpts = { timeout: 2300, httpsAgent: ipv4HttpsAgent };
      const encodedIp = encodeURIComponent(cleanIp);
      const tasks = [
        axios.get(`https://ipwho.is/${encodedIp}`, reqOpts).then(res => {
          const d = res.data;
          if (!d || d.success === false || (!d.city && !d.region && !d.country)) return null;
          return {
            source: 'ipwho.is',
            weight: 1.1,
            city: d.city,
            region: d.region,
            country: d.country,
            countryCode: d.country_code,
            isp: (d.connection && (d.connection.isp || d.connection.org)) || '',
            asn: (d.connection && d.connection.asn) ? `AS${d.connection.asn}` : '',
            lat: Number.isFinite(Number(d.latitude)) ? Number(d.latitude) : null,
            lon: Number.isFinite(Number(d.longitude)) ? Number(d.longitude) : null,
            timezone: (d.timezone && d.timezone.id) || ''
          };
        }).catch(() => null),
        axios.get(`https://ipinfo.io/${encodedIp}/json`, reqOpts).then(res => {
          const d = res.data;
          if (!d || d.bogon || (!d.city && !d.region && !d.country)) return null;
          const orgRaw = cleanStr(d.org, 100);
          const asnMatch = orgRaw.match(/^(AS\d+)\s*(.*)$/i);
          const locParts = String(d.loc || '').split(',');
          const lat = parseFloat(locParts[0]);
          const lon = parseFloat(locParts[1]);
          return {
            source: 'ipinfo.io',
            weight: 1.2,
            city: d.city,
            region: d.region,
            country: normalizeCountryName(d.country, d.country),
            countryCode: d.country,
            isp: asnMatch ? asnMatch[2] : orgRaw,
            asn: asnMatch ? asnMatch[1] : '',
            lat: Number.isFinite(lat) ? lat : null,
            lon: Number.isFinite(lon) ? lon : null,
            timezone: d.timezone || ''
          };
        }).catch(() => null),
        axios.get(`https://get.geojs.io/v1/ip/geo/${encodedIp}.json`, reqOpts).then(res => {
          const d = res.data;
          if (!d || (!d.city && !d.region && !d.country)) return null;
          const lat = parseFloat(d.latitude);
          const lon = parseFloat(d.longitude);
          return {
            source: 'geojs.io',
            weight: 1.0,
            city: d.city,
            region: d.region,
            country: d.country,
            countryCode: d.country_code,
            isp: d.organization_name || d.organization || '',
            asn: d.asn ? `AS${d.asn}` : '',
            lat: Number.isFinite(lat) ? lat : null,
            lon: Number.isFinite(lon) ? lon : null,
            timezone: d.timezone || ''
          };
        }).catch(() => null),
        axios.get(`https://ipapi.co/${encodedIp}/json/`, reqOpts).then(res => {
          const d = res.data;
          if (!d || d.error || (!d.country_name && !d.city)) return null;
          return {
            source: 'ipapi.co',
            weight: 1.0,
            city: d.city,
            region: d.region,
            country: d.country_name,
            countryCode: d.country_code,
            isp: d.org || '',
            asn: d.asn || '',
            lat: Number.isFinite(Number(d.latitude)) ? Number(d.latitude) : null,
            lon: Number.isFinite(Number(d.longitude)) ? Number(d.longitude) : null,
            timezone: d.timezone || ''
          };
        }).catch(() => null)
      ];

      const settled = await Promise.all(tasks);
      for (const item of settled) {
        if (item) samples.push(item);
      }
    }

    const cityVote = pickConsensusField(samples, 'city', canonicalCityKey);
    const regionVote = pickConsensusField(samples, 'region', v => v.toLowerCase());
    const codeVote = pickConsensusField(samples, 'countryCode', v => v.toUpperCase());
    const countryVote = pickConsensusField(samples, 'country', v => v.toLowerCase());

    const ispSample = samples.find(s => cleanStr(s.isp, 80)) || {};
    const asnSample = samples.find(s => cleanStr(s.asn, 24)) || {};
    const bestCityKey = cityVote.best ? canonicalCityKey(cityVote.best) : '';
    const coordSample = (bestCityKey && samples.find(s => Number.isFinite(s.lat) && Number.isFinite(s.lon) && canonicalCityKey(s.city) === bestCityKey))
      || samples.find(s => Number.isFinite(s.lat) && Number.isFinite(s.lon))
      || {};
    const tzSample = samples.find(s => cleanStr(s.timezone, 64)) || {};

    const countryCode = cleanStr(codeVote.best, 8).toUpperCase();
    let country = normalizeCountryName(countryVote.best, countryCode);
    if (!country && proxyCountryCache.has(cleanIp)) {
      const fb = proxyCountryCache.get(cleanIp);
      country = fb.country;
    }

    const geo = {
      ip: cleanIp,
      city: cityVote.best,
      region: regionVote.best,
      country,
      countryCode: countryCode || (proxyCountryCache.get(cleanIp)?.countryCode || ''),
      isp: cleanStr(ispSample.isp, 80),
      asn: cleanStr(asnSample.asn, 24),
      lat: coordSample.lat ?? null,
      lon: coordSample.lon ?? null,
      timezone: cleanStr(tzSample.timezone, 64),
      sources: samples.map(s => s.source),
      alternateCities: cityVote.alternates,
      confidence: cityVote.bestVotes >= 2
        ? `High (${cityVote.bestVotes}/${cityVote.totalVotes} providers agree)`
        : (cityVote.totalVotes === 1 ? 'Single-Source (ISP Gateway)' : 'Unavailable'),
      geoPrecision: (cityVote.best && coordSample.lat != null && coordSample.lon != null)
        ? 'city'
        : (regionVote.best ? 'region' : (country ? 'country' : 'unavailable')),
      label: cleanIp,
      isPrivate: false
    };

    const parts = [geo.city, geo.region, geo.country].filter(Boolean);
    if (parts.length > 0) {
      geo.label = parts.join(', ');
    } else {
      geo.label = process.env.NODE_ENV === 'test' ? 'Test Mode Geo Skipped' : 'Location Unavailable';
    }

    if (ipGeoCache.size > 2000) {
      const firstKey = ipGeoCache.keys().next().value;
      if (firstKey) ipGeoCache.delete(firstKey);
    }
    const detailed = isGeoDetailed(geo);
    ipGeoCache.set(cleanIp, {
      expiresAt: Date.now() + (detailed ? IP_GEO_TTL_MS : IP_GEO_RETRY_TTL_MS),
      retryAfter: detailed ? 0 : Date.now() + IP_GEO_RETRY_TTL_MS,
      geo
    });
    return geo;
  })();

  ipGeoInFlight.set(cleanIp, job);
  try {
    return await job;
  } finally {
    ipGeoInFlight.delete(cleanIp);
  }
}

async function reverseGeocodeCoords(rawLat, rawLon, accuracyMeters = null) {
  const lat = Number(rawLat);
  const lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = reverseGeoCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return Object.assign({}, cached.data, {
      accuracyMeters: Number.isFinite(Number(accuracyMeters)) ? Math.round(Number(accuracyMeters)) : cached.data.accuracyMeters
    });
  }

  let resolved = null;
  if (process.env.NODE_ENV !== 'test') {
    const reqOpts = { timeout: 2800, httpsAgent: ipv4HttpsAgent };
    try {
      const bdc = await axios.get(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&localityLanguage=en`,
        reqOpts
      );
      const d = bdc.data;
      if (d && (d.city || d.locality || d.principalSubdivision)) {
        const city = cleanStr(d.city || d.locality, 60);
        const locality = cleanStr(d.locality && d.locality !== city ? d.locality : '', 60);
        const region = cleanStr(d.principalSubdivision, 60);
        const countryCode = cleanStr(d.countryCode, 8).toUpperCase();
        const country = normalizeCountryName(d.countryName, countryCode);
        const parts = [locality, city, region, country].filter(Boolean);
        resolved = {
          city: city || locality,
          locality,
          region,
          country,
          countryCode,
          lat: Number(lat.toFixed(4)),
          lon: Number(lon.toFixed(4)),
          accuracyMeters: Number.isFinite(Number(accuracyMeters)) ? Math.round(Number(accuracyMeters)) : null,
          source: 'Device GPS/Wi-Fi',
          label: parts.join(', ')
        };
      }
    } catch (e) { }

    if (!resolved) {
      try {
        const nom = await axios.get(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=14`,
          Object.assign({}, reqOpts, { headers: { 'User-Agent': 'PixelCraftAI-ControlRoom/1.0' } })
        );
        const addr = nom.data && nom.data.address;
        if (addr) {
          const city = cleanStr(addr.city || addr.town || addr.village || addr.state_district || addr.county, 60);
          const locality = cleanStr(addr.suburb || addr.neighbourhood || '', 60);
          const region = cleanStr(addr.state, 60);
          const countryCode = cleanStr(addr.country_code, 8).toUpperCase();
          const country = normalizeCountryName(addr.country, countryCode);
          const parts = [locality && locality !== city ? locality : '', city, region, country].filter(Boolean);
          resolved = {
            city,
            locality,
            region,
            country,
            countryCode,
            lat: Number(lat.toFixed(4)),
            lon: Number(lon.toFixed(4)),
            accuracyMeters: Number.isFinite(Number(accuracyMeters)) ? Math.round(Number(accuracyMeters)) : null,
            source: 'Device GPS/Wi-Fi',
            label: parts.join(', ')
          };
        }
      } catch (e2) { }
    }
  }

  if (resolved) {
    if (reverseGeoCache.size > 500) {
      const firstKey = reverseGeoCache.keys().next().value;
      if (firstKey) reverseGeoCache.delete(firstKey);
    }
    reverseGeoCache.set(cacheKey, { expiresAt: Date.now() + REVERSE_GEO_TTL_MS, data: resolved });
  }
  return resolved;
}

async function forwardGeocodePlace({ city = '', region = '', country = '', countryCode = '' } = {}) {
  const cCity = cleanStr(city, 60);
  const cRegion = cleanStr(region, 60);
  const cCountry = normalizeCountryName(country, countryCode);
  const cCode = cleanStr(countryCode, 8).toUpperCase();
  const query = [cCity, cRegion, cCountry].filter(Boolean).join(', ');
  if (!query) {
    return cCode ? getCountryCentroid(cCode) : null;
  }

  const cacheKey = `${query.toLowerCase()}|${cCode}`;
  const cached = forwardGeoCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let coords = null;
  if (process.env.NODE_ENV !== 'test') {
    try {
      const resp = await axios.get(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`,
        { timeout: 2600, httpsAgent: ipv4HttpsAgent, headers: { 'User-Agent': 'PixelCraftAI-ControlRoom/1.0' } }
      );
      const first = Array.isArray(resp.data) ? resp.data[0] : null;
      const lat = first ? toFiniteCoord(first.lat, -90, 90) : null;
      const lon = first ? toFiniteCoord(first.lon, -180, 180) : null;
      if (lat !== null && lon !== null) {
        coords = {
          lat,
          lon,
          geoPrecision: cCity ? 'city' : (cRegion ? 'region' : 'country_centroid')
        };
      }
    } catch (e) { }
  }

  if (!coords && cCode) {
    coords = getCountryCentroid(cCode);
  }
  if (coords) {
    if (forwardGeoCache.size > 500) {
      const firstKey = forwardGeoCache.keys().next().value;
      if (firstKey) forwardGeoCache.delete(firstKey);
    }
    forwardGeoCache.set(cacheKey, { expiresAt: Date.now() + REVERSE_GEO_TTL_MS, data: coords });
  }
  return coords;
}

async function ensureGeoCoordinates(loc) {
  if (!loc || typeof loc !== 'object') return loc;
  if (loc.isPrivate || loc.countryCode === 'LOCAL' || loc.countryCode === 'TEST') return loc;
  const lat = toFiniteCoord(loc.lat, -90, 90);
  const lon = toFiniteCoord(loc.lon, -180, 180);
  if (lat !== null && lon !== null) {
    return Object.assign({}, loc, { lat, lon });
  }
  const resolved = await forwardGeocodePlace({
    city: loc.city,
    region: loc.region,
    country: loc.country,
    countryCode: loc.countryCode
  });
  if (resolved && resolved.lat !== null && resolved.lon !== null) {
    return Object.assign({}, loc, {
      lat: resolved.lat,
      lon: resolved.lon,
      geoPrecision: loc.geoPrecision || resolved.geoPrecision || 'city'
    });
  }
  return loc;
}

async function buildGeoMap(ipList = []) {
  const unique = [...new Set(ipList.map(x => cleanStr(x, 64)).filter(Boolean))].slice(0, 25);
  const map = new Map();
  await Promise.all(unique.map(async ip => {
    map.set(ip, await resolveIpGeo(ip));
  }));
  return map;
}

function sanitizeTelemetryInput(raw = {}, req = null) {
  const safe = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (!FORBIDDEN_TELEMETRY_KEYS.has(k.toLowerCase())) {
      safe[k] = v;
    }
  }

  const toolId = resolveToolId(safe.toolId || safe.toolName || safe.tool);
  if (!toolId || !BY_ID[toolId]) return null;
  const toolDef = BY_ID[toolId];
  const isPageVisit = !!(toolDef && toolDef.isSitePage);

  const eventType = ALLOWED_EVENT_TYPES.has(safe.eventType) ? safe.eventType : 'feature_use';
  const sessionId = cleanStr(safe.sessionId, 80) || `anon_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const activeDeltaSeconds = Math.min(300, Math.max(0, Math.round(Number(safe.activeDeltaSeconds || safe.activeSeconds || 0) || 0)));
  const idleDeltaSeconds = Math.min(300, Math.max(0, Math.round(Number(safe.idleDeltaSeconds || safe.idleSeconds || 0) || 0)));
  const latencyMs = Math.min(600000, Math.max(0, Math.round(Number(safe.latencyMs || 0) || 0)));

  const now = new Date();
  const { hourIst, dayOfWeek } = getIstTimeParts(now);

  const prevResolved = safe.previousToolId ? resolveToolId(safe.previousToolId) : '';
  const sourceBlog = cleanStr(safe.sourceBlog, 120).replace(/[^a-zA-Z0-9._/-]/g, '');
  const forensicId = cleanStr(safe.forensicId, 120).replace(/[^a-zA-Z0-9._:-]/g, '');
  const rawIp = cleanStr(safe.ipAddress || extractClientIp(req), 64);

  const isAuth = !!(req && req.isAuthenticated && req.isAuthenticated() && req.user);
  const userId = isAuth ? req.user._id : null;
  const isSecurityContext = !!(isAuth || forensicId);
  const ipMasked = Boolean(rawIp && !isSecurityContext);
  const ipAddress = ipMasked ? (maskIpAddress(rawIp) || '') : rawIp;
  const geo = pickCompactGeo(safe.geo);

  const out = {
    sessionId,
    isAuthenticated: isAuth,
    userId,
    userEmail: isAuth ? cleanStr(req.user.email, 120) : '',
    userName: isAuth ? cleanStr(req.user.name, 80) : '',
    priorityTrace: isAuth ? !!req.user.priorityTrace : false,
    toolId,
    toolName: toolDef.name,
    eventType,
    subFeature: cleanStr(safe.subFeature, 120),
    mode: cleanStr(safe.mode, 64),
    outputFormat: cleanStr(safe.outputFormat, 32).toLowerCase(),
    sizeBucket: cleanStr(safe.sizeBucket, 32),
    forensicId,
    ipAddress,
    ipMasked,
    geo,
    activeDeltaSeconds,
    idleDeltaSeconds,
    latencyMs,
    errorCategory: cleanStr(safe.errorCategory, 64),
    sourceBlog: sourceBlog && sourceBlog !== 'unknown' ? sourceBlog : '',
    previousToolId: prevResolved && prevResolved !== toolId ? prevResolved : '',
    hourIst,
    dayOfWeek,
    deviceType: ['desktop', 'tablet', 'mobile'].includes(safe.deviceType) ? safe.deviceType : 'desktop',
    browser: cleanStr(safe.browser, 40) || 'Unknown',
    os: cleanStr(safe.os, 40) || 'Unknown',
    viewport: cleanStr(safe.viewport, 24),
    isIdle: !!safe.isIdle,
    timestamp: now
  };
  Object.defineProperty(out, '_rawIp', { value: rawIp, enumerable: false, configurable: true });
  return out;
}

// --- Fallback Load/Save Helpers ---
function loadFallbackEvents() {
  if (fallbackEventsCache) {
    const nowMs = Date.now();
    fallbackEventsCache = fallbackEventsCache.filter(ev => !ev.expiresAt || new Date(ev.expiresAt).getTime() > nowMs);
    return fallbackEventsCache;
  }
  try {
    if (fs.existsSync(TELEMETRY_FALLBACK_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TELEMETRY_FALLBACK_PATH, 'utf8'));
      const nowMs = Date.now();
      fallbackEventsCache = Array.isArray(parsed)
        ? parsed.filter(ev => !ev.expiresAt || new Date(ev.expiresAt).getTime() > nowMs)
        : [];
    } else {
      fallbackEventsCache = [];
    }
  } catch (e) {
    fallbackEventsCache = [];
  }
  return fallbackEventsCache;
}

function saveFallbackEvent(evt) {
  const list = loadFallbackEvents();
  list.push(evt);
  if (list.length > 5000) {
    fallbackEventsCache = list.slice(-5000);
  }
  try {
    ensureDataDir();
    fs.writeFileSync(TELEMETRY_FALLBACK_PATH, JSON.stringify(fallbackEventsCache), 'utf8');
  } catch (e) {
    // non-fatal
  }
}

function maskTelegramToken(raw) {
  const s = String(raw || '').replace(/["']/g, '').trim();
  if (!s) return '';
  if (s.length <= 10) return '••••••';
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

function sanitizeConfigForClient(cfg) {
  if (!cfg || typeof cfg !== 'object') return cfg;
  const clone = Object.assign({}, cfg);
  const rawSec = Object.assign({
    sudoModeEnabled: true,
    sudoGraceMinutes: 5,
    idleLockMinutes: 15,
    panicFrozen: false,
    panicFrozenAt: null,
    panicFrozenReason: '',
    autoPromptPasskey: false,
    requirePrecisionCity: false,
    telegramBotToken: '',
    telegramChatId: ''
  }, cfg.adminSecurity || {});

  const storedToken = String(rawSec.telegramBotToken || '').replace(/["']/g, '').trim();
  const storedChatId = String(rawSec.telegramChatId || '').replace(/["']/g, '').trim();
  delete rawSec.telegramBotToken;

  clone.adminSecurity = Object.assign({}, rawSec, {
    telegramTokenStoredInVault: Boolean(storedToken),
    telegramTokenMasked: maskTelegramToken(storedToken),
    telegramChatId: storedChatId
  });
  return clone;
}

function buildDefaultConfig() {
  const toolPolicies = {};
  TOOLS.forEach(t => {
    toolPolicies[t.toolId] = {
      accessMode: 'public',
      maintenanceMessage: `${t.name} is temporarily undergoing maintenance. Please check back shortly.`,
      rateLimitPerMin: t.executionMode === 'server' ? 20 : 60,
      enabled: true
    };
  });
  return {
    key: 'global',
    requireLoginForTools: false,
    toolPolicies,
    phishingBlocklist: [],
    phishingAllowlist: [],
    siteBroadcast: {
      enabled: false,
      scope: 'all',
      severity: 'info',
      message: '',
      expiresAt: null
    },
    telegramRules: {
      newSignup: true,
      honeytokenTrigger: true,
      highErrorSpike: true,
      highMemory: true,
      dailyBackup: true,
      adminAction: false,
      adminLoginSuccess: true,
      passkeyEvent: true,
      guestVisit: true,
      returningVisitor: true,
      returningSummary: true
    },
    adminSecurity: {
      sudoModeEnabled: true,
      sudoGraceMinutes: 5,
      idleLockMinutes: 15,
      panicFrozen: false,
      panicFrozenAt: null,
      panicFrozenReason: '',
      autoPromptPasskey: false,
      requirePrecisionCity: false,
      telegramBotToken: '',
      telegramChatId: ''
    },
    alertsConfig: {
      highErrorThresholdPerHour: 15,
      highRateAbusePerMin: 25
    },
    gscSummary: {
      importedAt: null,
      sourceLabel: '',
      totals: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
      pages: [],
      topQueries: []
    },
    updatedAt: new Date().toISOString()
  };
}

function invalidateConfigCache() {
  fallbackConfigCache = null;
  configLoadedFromDbAt = 0;
}

async function getRawConfigInternal() {
  const defaults = buildDefaultConfig();
  if (fallbackConfigCache && configLoadedFromDbAt > 0 && (Date.now() - configLoadedFromDbAt < 10000)) {
    return fallbackConfigCache;
  }
  if (isDbConnected()) {
    try {
      let doc = await ControlRoomConfig.findOne({ key: 'global' }).lean();
      if (!doc) {
        doc = await ControlRoomConfig.create(defaults);
        doc = doc.toObject();
      }
      const mergedPolicies = Object.assign({}, defaults.toolPolicies);
      if (doc.toolPolicies) {
        const entries = doc.toolPolicies instanceof Map ? Array.from(doc.toolPolicies.entries()) : Object.entries(doc.toolPolicies);
        for (const [k, v] of entries) {
          if (BY_ID[k]) mergedPolicies[k] = Object.assign({}, defaults.toolPolicies[k], v);
        }
      }
      const resolved = Object.assign({}, defaults, doc, {
        toolPolicies: mergedPolicies,
        telegramRules: Object.assign({}, defaults.telegramRules, doc.telegramRules || {}),
        adminSecurity: Object.assign({}, defaults.adminSecurity, doc.adminSecurity || {})
      });
      resolved.requireLoginForTools = typeof resolved.requireLoginForTools === 'boolean' ? resolved.requireLoginForTools : false;
      fallbackConfigCache = resolved;
      configLoadedFromDbAt = Date.now();
      return resolved;
    } catch (e) {
      // fall through to file fallback
    }
  }

  if (!fallbackConfigCache) {
    try {
      if (fs.existsSync(CONFIG_FALLBACK_PATH)) {
        fallbackConfigCache = JSON.parse(fs.readFileSync(CONFIG_FALLBACK_PATH, 'utf8'));
      }
    } catch (e) {
      fallbackConfigCache = null;
    }
  }
  const merged = Object.assign({}, defaults, fallbackConfigCache || {});
  merged.requireLoginForTools = typeof merged.requireLoginForTools === 'boolean' ? merged.requireLoginForTools : false;
  merged.toolPolicies = Object.assign({}, defaults.toolPolicies, (fallbackConfigCache && fallbackConfigCache.toolPolicies) || {});
  merged.telegramRules = Object.assign({}, defaults.telegramRules, (fallbackConfigCache && fallbackConfigCache.telegramRules) || {});
  merged.adminSecurity = Object.assign({}, defaults.adminSecurity, (fallbackConfigCache && fallbackConfigCache.adminSecurity) || {});
  return merged;
}

async function getConfig() {
  const raw = await getRawConfigInternal();
  return sanitizeConfigForClient(raw);
}

async function getRawTelegramOverrides() {
  const raw = await getRawConfigInternal();
  const sec = (raw && raw.adminSecurity) || {};
  return {
    botToken: String(sec.telegramBotToken || '').replace(/["']/g, '').trim(),
    chatId: String(sec.telegramChatId || '').replace(/["']/g, '').trim()
  };
}

async function updateConfig(patch = {}) {
  const current = await getRawConfigInternal();
  const next = Object.assign({}, current);

  if (typeof patch.requireLoginForTools === 'boolean') {
    next.requireLoginForTools = patch.requireLoginForTools;
  }

  if (patch.toolPolicies && typeof patch.toolPolicies === 'object') {
    next.toolPolicies = Object.assign({}, current.toolPolicies);
    for (const [toolId, pol] of Object.entries(patch.toolPolicies)) {
      if (!BY_ID[toolId] || !pol || typeof pol !== 'object') continue;
      const mode = ['public', 'login_required', 'maintenance'].includes(pol.accessMode) ? pol.accessMode : (current.toolPolicies[toolId]?.accessMode || 'public');
      next.toolPolicies[toolId] = {
        accessMode: mode,
        maintenanceMessage: cleanStr(pol.maintenanceMessage ?? current.toolPolicies[toolId]?.maintenanceMessage, 400),
        rateLimitPerMin: Math.min(1000, Math.max(1, Number(pol.rateLimitPerMin ?? current.toolPolicies[toolId]?.rateLimitPerMin ?? 30) || 30)),
        enabled: pol.enabled !== undefined ? !!pol.enabled : (current.toolPolicies[toolId]?.enabled ?? true)
      };
    }
  }

  if (Array.isArray(patch.phishingBlocklist)) {
    next.phishingBlocklist = [...new Set(patch.phishingBlocklist.map(d => cleanStr(d, 120).toLowerCase()).filter(Boolean))].slice(0, 500);
  }
  if (Array.isArray(patch.phishingAllowlist)) {
    next.phishingAllowlist = [...new Set(patch.phishingAllowlist.map(d => cleanStr(d, 120).toLowerCase()).filter(Boolean))].slice(0, 500);
  }
  if (patch.siteBroadcast && typeof patch.siteBroadcast === 'object') {
    next.siteBroadcast = {
      enabled: !!patch.siteBroadcast.enabled,
      scope: cleanStr(patch.siteBroadcast.scope || 'all', 64) || 'all',
      severity: ['info', 'warning', 'critical'].includes(patch.siteBroadcast.severity) ? patch.siteBroadcast.severity : 'info',
      message: cleanStr(patch.siteBroadcast.message, 300),
      expiresAt: patch.siteBroadcast.expiresAt ? new Date(patch.siteBroadcast.expiresAt) : null
    };
  }
  if (patch.telegramRules && typeof patch.telegramRules === 'object') {
    next.telegramRules = Object.assign({}, current.telegramRules, {
      newSignup: patch.telegramRules.newSignup !== undefined ? !!patch.telegramRules.newSignup : current.telegramRules.newSignup,
      honeytokenTrigger: patch.telegramRules.honeytokenTrigger !== undefined ? !!patch.telegramRules.honeytokenTrigger : current.telegramRules.honeytokenTrigger,
      highErrorSpike: patch.telegramRules.highErrorSpike !== undefined ? !!patch.telegramRules.highErrorSpike : current.telegramRules.highErrorSpike,
      highMemory: patch.telegramRules.highMemory !== undefined ? !!patch.telegramRules.highMemory : current.telegramRules.highMemory,
      dailyBackup: patch.telegramRules.dailyBackup !== undefined ? !!patch.telegramRules.dailyBackup : current.telegramRules.dailyBackup,
      adminAction: patch.telegramRules.adminAction !== undefined ? !!patch.telegramRules.adminAction : current.telegramRules.adminAction,
      adminLoginSuccess: patch.telegramRules.adminLoginSuccess !== undefined ? !!patch.telegramRules.adminLoginSuccess : (current.telegramRules.adminLoginSuccess !== false),
      passkeyEvent: patch.telegramRules.passkeyEvent !== undefined ? !!patch.telegramRules.passkeyEvent : (current.telegramRules.passkeyEvent !== false),
      guestVisit: patch.telegramRules.guestVisit !== undefined ? !!patch.telegramRules.guestVisit : (current.telegramRules.guestVisit !== false),
      returningVisitor: patch.telegramRules.returningVisitor !== undefined ? !!patch.telegramRules.returningVisitor : (current.telegramRules.returningVisitor !== false),
      returningSummary: patch.telegramRules.returningSummary !== undefined ? !!patch.telegramRules.returningSummary : (current.telegramRules.returningSummary !== false)
    });
  }
  if (patch.adminSecurity && typeof patch.adminSecurity === 'object') {
    const prevSec = current.adminSecurity || buildDefaultConfig().adminSecurity;
    const p = patch.adminSecurity;
    next.adminSecurity = {
      sudoModeEnabled: p.sudoModeEnabled !== undefined ? !!p.sudoModeEnabled : (prevSec.sudoModeEnabled !== false),
      sudoGraceMinutes: p.sudoGraceMinutes !== undefined ? Math.min(60, Math.max(1, Number(p.sudoGraceMinutes) || 5)) : (prevSec.sudoGraceMinutes || 5),
      idleLockMinutes: p.idleLockMinutes !== undefined ? Math.min(120, Math.max(0, Number(p.idleLockMinutes) || 0)) : (prevSec.idleLockMinutes ?? 15),
      panicFrozen: p.panicFrozen !== undefined ? !!p.panicFrozen : !!prevSec.panicFrozen,
      panicFrozenAt: p.panicFrozenAt !== undefined ? p.panicFrozenAt : (prevSec.panicFrozenAt || null),
      panicFrozenReason: p.panicFrozenReason !== undefined ? cleanStr(p.panicFrozenReason, 200) : (prevSec.panicFrozenReason || ''),
      autoPromptPasskey: p.autoPromptPasskey !== undefined ? !!p.autoPromptPasskey : !!prevSec.autoPromptPasskey,
      requirePrecisionCity: p.requirePrecisionCity !== undefined ? !!p.requirePrecisionCity : !!prevSec.requirePrecisionCity,
      telegramBotToken: p.clearTelegramOverride
        ? ''
        : (typeof p.telegramBotToken === 'string' && p.telegramBotToken.trim()
          ? p.telegramBotToken.replace(/["']/g, '').trim().slice(0, 200)
          : (prevSec.telegramBotToken || '')),
      telegramChatId: p.clearTelegramOverride
        ? ''
        : (p.telegramChatId !== undefined
          ? String(p.telegramChatId || '').replace(/["']/g, '').trim().slice(0, 64)
          : (prevSec.telegramChatId || ''))
    };
  }
  if (patch.alertsConfig && typeof patch.alertsConfig === 'object') {
    next.alertsConfig = {
      highErrorThresholdPerHour: Math.min(1000, Math.max(1, Number(patch.alertsConfig.highErrorThresholdPerHour || 15))),
      highRateAbusePerMin: Math.min(1000, Math.max(5, Number(patch.alertsConfig.highRateAbusePerMin || 25)))
    };
  }
  if (patch.gscSummary && typeof patch.gscSummary === 'object') {
    next.gscSummary = patch.gscSummary;
  }

  next.requireLoginForTools = typeof next.requireLoginForTools === 'boolean' ? next.requireLoginForTools : false;
  next.updatedAt = new Date();
  fallbackConfigCache = next;
  configLoadedFromDbAt = isDbConnected() ? Date.now() : 0;

  try {
    ensureDataDir();
    fs.writeFileSync(CONFIG_FALLBACK_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch (e) { }

  if (isDbConnected()) {
    try {
      const { _id, __v, ...dbSetPayload } = next;
      await ControlRoomConfig.findOneAndUpdate(
        { key: 'global' },
        { $set: dbSetPayload },
        { upsert: true, new: true }
      );
    } catch (e) {
      console.error('[telemetryStore] updateConfig Mongo write failed:', e && e.message);
    }
  }

  return sanitizeConfigForClient(next);
}

// --- SSE Broadcasting ---
function addSseClient(res) {
  sseClients.add(res);
  res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now(), liveCount: getLiveSessions().length })}\n\n`);
  const keepalive = setInterval(() => {
    try {
      res.write(`:keepalive ${Date.now()}\n\n`);
    } catch (e) {
      clearInterval(keepalive);
      sseClients.delete(res);
    }
  }, 20000);
  res.on('close', () => {
    clearInterval(keepalive);
    sseClients.delete(res);
  });
}

function broadcastSseEvent(eventName, data) {
  if (sseClients.size === 0) return;
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (e) {
      sseClients.delete(client);
    }
  }
}

// --- Live Radar Tracking ---
function updateLiveRadar(evt) {
  const existing = liveToolSessions.get(evt.sessionId);
  const nowMs = Date.now();
  const base = existing && existing.toolId === evt.toolId
    ? existing
    : {
        sessionId: evt.sessionId,
        isAuthenticated: evt.isAuthenticated,
        userId: evt.userId ? String(evt.userId) : null,
        userEmail: evt.userEmail || 'Guest Visitor',
        userName: evt.userName || 'Anonymous Session',
        priorityTrace: evt.priorityTrace,
        toolId: evt.toolId,
        toolName: evt.toolName,
        subFeature: evt.subFeature || '',
        mode: evt.mode || '',
        activeSeconds: 0,
        idleSeconds: 0,
        eventsCount: 0,
        deviceType: evt.deviceType,
        browser: evt.browser,
        os: evt.os,
        viewport: evt.viewport,
        ipAddress: evt.ipAddress || '',
        ipMasked: !!evt.ipMasked,
        location: evt.geo && evt.geo.label ? Object.assign({ ip: evt.ipAddress || '', masked: !!evt.ipMasked }, evt.geo) : null,
        sourceBlog: evt.sourceBlog || '',
        previousToolId: evt.previousToolId || '',
        startedAt: nowMs,
        lastPingAt: nowMs,
        isIdle: false
      };

  base.isAuthenticated = evt.isAuthenticated || base.isAuthenticated;
  if (evt.userId) base.userId = String(evt.userId);
  if (evt.userEmail) base.userEmail = evt.userEmail;
  if (evt.userName) base.userName = evt.userName;
  if (evt.ipAddress) {
    if (!evt.ipMasked || !base.ipAddress || base.ipMasked) {
      base.ipAddress = evt.ipAddress;
      base.ipMasked = !!evt.ipMasked;
    }
  }
  if (evt.geo && (evt.geo.label || evt.geo.city) && (!base.location || isGeoDetailed(evt.geo) || !isGeoDetailed(base.location))) {
    base.location = Object.assign({ ip: base.ipAddress || '', masked: !!base.ipMasked }, evt.geo);
  }
  base.priorityTrace = evt.priorityTrace || base.priorityTrace;
  if (evt.subFeature) base.subFeature = evt.subFeature;
  if (evt.mode) base.mode = evt.mode;
  base.activeSeconds += evt.activeDeltaSeconds;
  base.idleSeconds += evt.idleDeltaSeconds;
  base.eventsCount += 1;
  base.lastPingAt = nowMs;
  base.isIdle = evt.isIdle;

  if (evt.eventType === 'session_end') {
    liveToolSessions.delete(evt.sessionId);
    if (base && base.location && toFiniteCoord(base.location.lat, -90, 90) !== null && toFiniteCoord(base.location.lon, -180, 180) !== null) {
      recentEndedSessions.set(evt.sessionId, Object.assign({}, base, { endedAt: nowMs }));
      if (recentEndedSessions.size > 300) {
        const oldestKey = recentEndedSessions.keys().next().value;
        if (oldestKey) recentEndedSessions.delete(oldestKey);
      }
    }
  } else {
    liveToolSessions.set(evt.sessionId, base);
  }
}

function getLiveSessions() {
  const cutoff = Date.now() - 120000;
  const active = [];
  for (const [sid, s] of liveToolSessions.entries()) {
    if (s.lastPingAt < cutoff) {
      liveToolSessions.delete(sid);
      if (s && s.location && toFiniteCoord(s.location.lat, -90, 90) !== null && toFiniteCoord(s.location.lon, -180, 180) !== null) {
        recentEndedSessions.set(sid, Object.assign({}, s, { endedAt: s.lastPingAt }));
      }
    } else {
      active.push(Object.assign({}, s, {
        secondsAgo: Math.max(0, Math.round((Date.now() - s.lastPingAt) / 1000)),
        isSitePage: !!(BY_ID[s.toolId] && BY_ID[s.toolId].isSitePage)
      }));
    }
  }
  active.sort((a, b) => b.lastPingAt - a.lastPingAt);
  // Deduplicate so one visitor visiting multiple pages appears as ONE row in Live Radar
  const seenKeys = new Set();
  const deduped = [];
  for (const s of active) {
    const key = s.userId
      ? `uid:${s.userId}`
      : `guest:${s.ipAddress || 'none'}|${s.deviceType || ''}|${s.browser || ''}|${s.os || ''}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(s);
  }
  return deduped;
}

function getCoolingEmbers() {
  const now = Date.now();
  const embers = [];
  for (const [sid, s] of recentEndedSessions.entries()) {
    const ageMs = now - (s.endedAt || 0);
    if (ageMs > COOLING_EMBER_TTL_MS || ageMs < 0) {
      recentEndedSessions.delete(sid);
    } else {
      embers.push({
        sessionId: sid,
        toolId: s.toolId,
        toolName: s.toolName,
        isSitePage: !!(BY_ID[s.toolId] && BY_ID[s.toolId].isSitePage),
        endedAt: new Date(s.endedAt).toISOString(),
        ageSeconds: Math.round(ageMs / 1000),
        heat: Math.max(0, 1 - ageMs / COOLING_EMBER_TTL_MS),
        lat: toFiniteCoord(s.location?.lat, -90, 90),
        lon: toFiniteCoord(s.location?.lon, -180, 180),
        city: s.location?.city || '',
        country: s.location?.country || '',
        countryCode: s.location?.countryCode || ''
      });
    }
  }
  return embers.filter(e => e.lat !== null && e.lon !== null);
}

function getLiveSessionStats() {
  const all = getLiveSessions();
  const toolSessions = all.filter(s => !s.isSitePage);
  const siteSessions = all.filter(s => s.isSitePage);
  return {
    total: all.length,
    tools: toolSessions.length,
    website: siteSessions.length,
    sessions: all
  };
}

// --- Anomaly Detection ---
const recentToolErrors = new Map();
function checkAnomalies(evt, cfg, sendTelegramAlert) {
  if (evt.eventType !== 'error') return;
  const now = Date.now();
  const bucket = (recentToolErrors.get(evt.toolId) || []).filter(ts => now - ts < 3600000);
  bucket.push(now);
  recentToolErrors.set(evt.toolId, bucket);

  const threshold = (cfg && cfg.alertsConfig && cfg.alertsConfig.highErrorThresholdPerHour) || 15;
  if (bucket.length === threshold) {
    const alert = {
      id: `anom_${Date.now()}`,
      severity: 'warning',
      toolId: evt.toolId,
      toolName: evt.toolName,
      message: `Error spike detected on ${evt.toolName}: ${bucket.length} errors in the last hour (${evt.errorCategory || 'processing_failed'}).`,
      timestamp: new Date().toISOString()
    };
    recentAnomalies.unshift(alert);
    if (recentAnomalies.length > 50) recentAnomalies.pop();
    broadcastSseEvent('alert', alert);
    if (sendTelegramAlert && cfg?.telegramRules?.highErrorSpike) {
      sendTelegramAlert(`⚠️ <b>Tool Error Spike Alert</b>\n\n<b>Tool:</b> ${evt.toolName}\n<b>Count (1h):</b> ${bucket.length}\n<b>Category:</b> ${evt.errorCategory || 'processing_failed'}`).catch(() => {});
    }
  }
}

// --- Guest Visit Telegram Formatter, Deduplication & Interactive Map Dispatcher ---
const notifiedGuestSessions = new Map();
const GUEST_TELEGRAM_COOLDOWN_MS = 30 * 60 * 1000;

function resetGuestNotificationCache() {
  notifiedGuestSessions.clear();
}

function shouldNotifyGuestSession(sessionId, cooldownMs = GUEST_TELEGRAM_COOLDOWN_MS) {
  const sid = cleanStr(sessionId, 80);
  if (!sid) return false;
  const now = Date.now();
  const prev = notifiedGuestSessions.get(sid);
  if (prev && (now - prev) < cooldownMs) {
    return false;
  }
  if (notifiedGuestSessions.size >= 2000) {
    for (const [k, ts] of notifiedGuestSessions.entries()) {
      if ((now - ts) >= cooldownMs) notifiedGuestSessions.delete(k);
    }
    if (notifiedGuestSessions.size >= 2000) {
      const oldest = notifiedGuestSessions.keys().next().value;
      if (oldest) notifiedGuestSessions.delete(oldest);
    }
  }
  notifiedGuestSessions.set(sid, now);
  return true;
}

function hasRecentlyNotifiedGuest(sessionId, windowMs = 2 * 60 * 1000) {
  const sid = cleanStr(sessionId, 80);
  if (!sid) return false;
  const prev = notifiedGuestSessions.get(sid);
  return Boolean(prev && (Date.now() - prev) < windowMs);
}

function markGuestSessionNotified(sessionId) {
  const sid = cleanStr(sessionId, 80);
  if (!sid) return false;
  notifiedGuestSessions.set(sid, Date.now());
  return true;
}

function escapeTelegramHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function countryCodeToFlag(code) {
  const cc = cleanStr(code, 4).toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
  try {
    return String.fromCodePoint(...cc.split('').map(ch => 127397 + ch.charCodeAt(0)));
  } catch (e) {
    return '🌐';
  }
}

function extractSafeRefererSummary(req) {
  const rawRef = req && req.headers ? cleanStr(req.headers.referer || req.headers.referrer, 300) : '';
  if (!rawRef) return '';
  try {
    const parsed = new URL(rawRef);
    const reqHost = req && req.headers ? String(req.headers.host || '').split(':')[0].toLowerCase() : '';
    const refHost = String(parsed.hostname || '').toLowerCase();
    if (reqHost && refHost === reqHost) {
      return parsed.pathname || '/';
    }
    return `${refHost}${parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : ''}`.slice(0, 100);
  } catch (e) {
    return rawRef.split(/[?#]/)[0].slice(0, 100);
  }
}

function resolvePublicBaseOrigin(req) {
  if (req && req.headers && req.headers.host) {
    const protoRaw = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim().toLowerCase();
    const proto = protoRaw === 'http' || protoRaw === 'https' ? protoRaw : 'https';
    const cleanHost = String(req.headers.host).replace(/[^a-zA-Z0-9.:[\]-]/g, '');
    if (cleanHost) return `${proto}://${cleanHost}`;
  }
  return 'https://pixelcraftaitools.com';
}

function formatGuestVisitTelegramPayload({ evt = {}, req = null, geoRes = null, isTestSample = false, sampleNote = '' } = {}) {
  const mergedGeo = Object.assign({}, evt.geo || {}, geoRes || {});
  const countryCode = cleanStr(mergedGeo.countryCode, 8).toUpperCase();
  const flag = countryCodeToFlag(countryCode);
  const locParts = [mergedGeo.city, mergedGeo.region, mergedGeo.country].filter(Boolean);
  const locationLabel = cleanStr(mergedGeo.label, 160) || locParts.join(', ') || 'Location Unavailable';
  const ispParts = [cleanStr(mergedGeo.isp, 80), cleanStr(mergedGeo.asn, 24)].filter(Boolean);
  const ispLabel = ispParts.length > 1
    ? `${ispParts[0]} (${ispParts[1]})`
    : (ispParts[0] || 'Unknown ISP');

  const rawLat = toFiniteCoord(mergedGeo.lat, -90, 90);
  const rawLon = toFiniteCoord(mergedGeo.lon, -180, 180);
  const isLocalOrTestOnly = Boolean(mergedGeo.isPrivate || countryCode === 'LOCAL' || countryCode === 'TEST') && !isTestSample;
  const hasCoords = rawLat !== null && rawLon !== null && !isLocalOrTestOnly;
  const coords = hasCoords ? { lat: rawLat, lon: rawLon } : null;

  const parsedDev = req ? parseClientDevice(req) : null;
  const deviceSummary = parsedDev && parsedDev.summary
    ? parsedDev.summary
    : `${evt.deviceType || 'desktop'} • ${evt.browser || 'Unknown'} / ${evt.os || 'Unknown'}`;
  const uaRaw = (parsedDev && parsedDev.userAgent) || cleanStr(req && req.headers && req.headers['user-agent'], 220) || '';
  const acceptLang = req && req.headers ? cleanStr(req.headers['accept-language'], 80) : '';

  const isWebPage = isSitePage(evt.toolId);
  const visitKind = isWebPage ? '🌐 Website Page' : '🔧 Tool Page';
  const sourceRef = evt.sourceBlog
    ? `📰 Blog: ${evt.sourceBlog}`
    : (evt.previousToolId
      ? `🔀 Previous: ${BY_ID[evt.previousToolId]?.shortName || evt.previousToolId}`
      : (extractSafeRefererSummary(req) ? `🔗 Referrer: ${extractSafeRefererSummary(req)}` : '🔗 Direct Visit'));

  const ipDisplay = evt.ipAddress || 'Unknown';
  const ipTag = evt.ipMasked ? ' (Masked Subnet)' : (evt.forensicId ? ' (Forensic)' : '');
  const timeIst = new Date(evt.timestamp || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'medium'
  });

  const baseOrigin = resolvePublicBaseOrigin(req);
  const earthLink = coords
    ? `${baseOrigin}/controlroom-earth?lat=${encodeURIComponent(coords.lat)}&lon=${encodeURIComponent(coords.lon)}${evt.sessionId ? `&sid=${encodeURIComponent(evt.sessionId)}` : ''}`
    : `${baseOrigin}/controlroom-earth`;

  const lines = [
    isTestSample ? '🧪 <b>Guest Visit Alert + Map (Test Preview)</b>' : '🧭 <b>New Guest Visit on PixelCraft AI</b>',
    sampleNote ? `<i>${escapeTelegramHtml(sampleNote)}</i>` : '',
    '',
    `📄 <b>Page / Tool:</b> ${escapeTelegramHtml(evt.toolName || evt.toolId || 'Website')} (${visitKind})`,
    evt.subFeature || evt.mode ? `🎛️ <b>Activity:</b> ${escapeTelegramHtml([evt.mode, evt.subFeature].filter(Boolean).join(' • '))}` : '',
    `🚦 <b>Entry Source:</b> ${escapeTelegramHtml(sourceRef)}`,
    `🆔 <b>Session ID:</b> <code>${escapeTelegramHtml(evt.sessionId || '-')}</code>`,
    `🌐 <b>IP Address:</b> <code>${escapeTelegramHtml(ipDisplay)}</code>${escapeTelegramHtml(ipTag)}`,
    `📍 <b>Location:</b> ${flag} ${escapeTelegramHtml(locationLabel)}${countryCode && countryCode !== 'LOCAL' && countryCode !== 'TEST' ? ` (${escapeTelegramHtml(countryCode)})` : ''}`,
    mergedGeo.timezone ? `🕰️ <b>Visitor TZ:</b> ${escapeTelegramHtml(mergedGeo.timezone)}` : '',
    mergedGeo.confidence ? `🎯 <b>Geo Accuracy:</b> ${escapeTelegramHtml(mergedGeo.confidence)}` : (mergedGeo.geoPrecision ? `🎯 <b>Precision:</b> ${escapeTelegramHtml(mergedGeo.geoPrecision)}` : ''),
    `📡 <b>ISP / Network:</b> ${escapeTelegramHtml(ispLabel)}`,
    `💻 <b>Device:</b> ${escapeTelegramHtml(deviceSummary)}`,
    evt.viewport ? `🖥️ <b>Viewport:</b> ${escapeTelegramHtml(evt.viewport)}` : '',
    acceptLang ? `🗣️ <b>Language:</b> ${escapeTelegramHtml(acceptLang)}` : '',
    `🕒 <b>Time (IST):</b> ${escapeTelegramHtml(timeIst)}`,
    coords
      ? `🗺️ <b>Map:</b> <a href="https://www.google.com/maps?q=${coords.lat},${coords.lon}">Google Maps</a> • <a href="https://www.openstreetmap.org/?mlat=${coords.lat}&mlon=${coords.lon}#map=12/${coords.lat}/${coords.lon}">OpenStreetMap</a> • <a href="${escapeTelegramHtml(earthLink)}">3D Live Earth</a>\n📌 <b>Coords:</b> <code>${coords.lat}, ${coords.lon}</code>`
      : `🗺️ <b>Map:</b> Unavailable (Private / Localhost network) • <a href="${escapeTelegramHtml(earthLink)}">Open 3D Earth</a>`,
    uaRaw && uaRaw !== 'Unknown' ? `🧾 <b>User-Agent:</b> <code>${escapeTelegramHtml(uaRaw.slice(0, 140))}</code>` : ''
  ].filter(line => line !== '');

  return {
    html: lines.join('\n'),
    coords,
    locationLabel
  };
}

async function notifyGuestVisitTelegram({ evt, req = null, geoRes = null, isTestSample = false, sampleNote = '', options = {} } = {}) {
  const isTestOrIsolated = process.env.NODE_ENV === 'test' || (Boolean(process.env.PIXELCRAFT_DATA_DIR) && !options.forceTelegram);
  if (isTestOrIsolated && !options.allowTelegramInTest) {
    return { ok: false, skippedInTest: true };
  }
  try {
    let enrichedGeo = geoRes ? Object.assign({}, geoRes) : (evt && evt.geo ? Object.assign({}, evt.geo) : null);
    if (enrichedGeo && !enrichedGeo.isPrivate && (toFiniteCoord(enrichedGeo.lat, -90, 90) === null || toFiniteCoord(enrichedGeo.lon, -180, 180) === null)) {
      enrichedGeo = await ensureGeoCoordinates(enrichedGeo).catch(() => enrichedGeo);
    }
    const payload = formatGuestVisitTelegramPayload({ evt, req, geoRes: enrichedGeo, isTestSample, sampleNote });
    const telegramAlert = require('./telegramAlert');
    const res = await telegramAlert.sendTelegramRuleAlertWithMap('guestVisit', payload.html, payload.coords, {
      allowInTest: Boolean(options.allowTelegramInTest),
      force: Boolean(options.forceTelegram),
      botToken: options.botToken || '',
      chatId: options.chatId || ''
    });
    return Object.assign({}, res, { coords: payload.coords, locationLabel: payload.locationLabel });
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Guest Telegram dispatch failed' };
  }
}

// --- Main Telemetry Recorder ---
async function recordTelemetryEvent(rawBody, req, options = {}) {
  if (isPrivacySignalBlocked(req)) {
    const optOutSid = rawBody && rawBody.sessionId ? cleanStr(rawBody.sessionId, 80) : '';
    if (optOutSid) liveToolSessions.delete(optOutSid);
    return { ok: true, optedOut: true, reason: 'privacy_signal' };
  }

  if (req && req.isAuthenticated && req.isAuthenticated() && req.user && req.user.telemetryOptOut) {
    const optOutSid = rawBody && rawBody.sessionId ? cleanStr(rawBody.sessionId, 80) : '';
    if (optOutSid) liveToolSessions.delete(optOutSid);
    return { ok: true, optedOut: true };
  }

  const evt = sanitizeTelemetryInput(rawBody, req);
  if (!evt) return { ok: false, error: 'Invalid or unknown toolId' };

  let resolvedGeoFull = null;
  const rawIpForGeo = evt._rawIp || (!evt.ipMasked ? evt.ipAddress : '');
  if (rawIpForGeo && !isGeoDetailed(evt.geo)) {
    try {
      const geoRes = await Promise.race([
        resolveIpGeo(rawIpForGeo),
        new Promise(resolve => setTimeout(() => resolve(null), 2500))
      ]);
      if (geoRes) {
        const hasResolvedFields = Boolean(geoRes.isPrivate || geoRes.city || geoRes.region || geoRes.country || geoRes.countryCode || (geoRes.lat != null && geoRes.lon != null));
        if (hasResolvedFields) {
          resolvedGeoFull = geoRes;
          const compactRes = pickCompactGeo(geoRes, { roundForPrivacy: Boolean(evt.ipMasked) });
          const merged = Object.assign({}, evt.geo);
          for (const [k, v] of Object.entries(compactRes)) {
            if (v !== '' && v !== null && v !== undefined) merged[k] = v;
          }
          evt.geo = merged;
        } else if (!evt.geo || (!evt.geo.city && !evt.geo.region && !evt.geo.country && !evt.geo.countryCode && !evt.geo.label)) {
          resolvedGeoFull = geoRes;
          evt.geo = pickCompactGeo(geoRes, { roundForPrivacy: Boolean(evt.ipMasked) });
        }
      }
    } catch (e) { }
  }

  updateLiveRadar(evt);

  const ttlMs = (evt.isAuthenticated || evt.forensicId) ? SECURITY_TELEMETRY_TTL_MS : GUEST_TELEMETRY_TTL_MS;
  const expiresAt = new Date(Date.now() + ttlMs);

  const dbDoc = {
    sessionId: evt.sessionId,
    isAuthenticated: evt.isAuthenticated,
    userId: evt.userId,
    toolId: evt.toolId,
    toolName: evt.toolName,
    eventType: evt.eventType,
    subFeature: evt.subFeature,
    mode: evt.mode,
    outputFormat: evt.outputFormat,
    sizeBucket: evt.sizeBucket,
    activeDeltaSeconds: evt.activeDeltaSeconds,
    idleDeltaSeconds: evt.idleDeltaSeconds,
    latencyMs: evt.latencyMs,
    errorCategory: evt.errorCategory,
    sourceBlog: evt.sourceBlog,
    previousToolId: evt.previousToolId,
    hourIst: evt.hourIst,
    dayOfWeek: evt.dayOfWeek,
    deviceType: evt.deviceType,
    browser: evt.browser,
    os: evt.os,
    viewport: evt.viewport,
    forensicId: evt.forensicId || '',
    ipAddress: evt.ipAddress || '',
    ipMasked: !!evt.ipMasked,
    geo: evt.geo || pickCompactGeo(null),
    timestamp: evt.timestamp,
    expiresAt
  };

  if (isDbConnected()) {
    try {
      await ToolTelemetryEvent.create(dbDoc);
    } catch (e) {
      saveFallbackEvent(dbDoc);
    }
  } else {
    saveFallbackEvent(dbDoc);
  }

  // Update signed-in User telemetry cleanly without inflating history rows on every heartbeat
  if (evt.isAuthenticated && evt.userId && isDbConnected()) {
    try {
      const user = await User.findById(evt.userId);
      if (user) {
        const totalDelta = evt.activeDeltaSeconds + evt.idleDeltaSeconds;
        user.totalTimeSpentSeconds = (user.totalTimeSpentSeconds || 0) + totalDelta;
        user.activeTimeSpentSeconds = (user.activeTimeSpentSeconds || 0) + evt.activeDeltaSeconds;
        user.lastActiveAt = evt.timestamp;
        user.lastToolUsed = evt.toolName;
        if (evt.ipAddress) user.lastIp = evt.ipAddress;
        if (evt.geo && (evt.geo.city || evt.geo.region || evt.geo.country)) {
          if (evt.geo.city) user.city = evt.geo.city;
          if (evt.geo.region) user.region = evt.geo.region;
          if (evt.geo.country) user.country = normalizeCountryName(evt.geo.country, evt.geo.countryCode);
          if (evt.geo.countryCode) user.countryCode = evt.geo.countryCode;
          if (evt.geo.isp) user.isp = evt.geo.isp;
          if (toFiniteCoord(evt.geo.lat, -90, 90) !== null && toFiniteCoord(evt.geo.lon, -180, 180) !== null) {
            user.lastLat = Number(evt.geo.lat);
            user.lastLon = Number(evt.geo.lon);
            user.lastGeoPrecision = evt.geo.geoPrecision || (evt.geo.city ? 'city' : 'region');
          }
        }
        user.lastDeviceSummary = {
          deviceType: evt.deviceType,
          browser: evt.browser,
          os: evt.os,
          viewport: evt.viewport
        };

        if (!Array.isArray(user.toolUsageHistory)) user.toolUsageHistory = [];
        let entry = user.toolUsageHistory.find(
          h => h.sessionId === evt.sessionId && (h.toolId === evt.toolId || h.toolName === evt.toolName)
        );

        const isEngagingEvent = evt.eventType === 'complete' || evt.eventType === 'download' || evt.eventType === 'feature_use';
        if (!entry) {
          const initialEngaged = isEngagingEvent || evt.activeDeltaSeconds >= 5;
          user.toolUsageHistory.push({
            sessionId: evt.sessionId,
            toolId: evt.toolId,
            toolName: evt.toolName,
            usedAt: evt.timestamp,
            startedAt: evt.timestamp,
            endedAt: evt.timestamp,
            durationSeconds: totalDelta,
            activeSeconds: evt.activeDeltaSeconds,
            idleSeconds: evt.idleDeltaSeconds,
            hourIst: evt.hourIst,
            subFeatures: evt.subFeature ? [evt.subFeature] : [],
            mode: evt.mode || '',
            outputFormat: evt.outputFormat || '',
            forensicId: evt.forensicId || '',
            ipAddress: evt.ipAddress || '',
            completedCount: evt.eventType === 'complete' ? 1 : 0,
            downloadCount: evt.eventType === 'download' ? 1 : 0,
            errorCount: evt.eventType === 'error' ? 1 : 0,
            deviceType: evt.deviceType,
            browser: evt.browser,
            os: evt.os
          });
          if (initialEngaged) {
            user.toolsUsedCount = (user.toolsUsedCount || 0) + 1;
          }
          if (user.toolUsageHistory.length > 250) {
            user.toolUsageHistory = user.toolUsageHistory.slice(-250);
          }
        } else {
          const wasEngaged = (entry.completedCount || 0) > 0 || (entry.downloadCount || 0) > 0 || (Array.isArray(entry.subFeatures) && entry.subFeatures.length > 0) || (entry.activeSeconds || 0) >= 5;
          entry.endedAt = evt.timestamp;
          entry.durationSeconds = (entry.durationSeconds || 0) + totalDelta;
          entry.activeSeconds = (entry.activeSeconds || 0) + evt.activeDeltaSeconds;
          entry.idleSeconds = (entry.idleSeconds || 0) + evt.idleDeltaSeconds;
          if (evt.subFeature && !entry.subFeatures.includes(evt.subFeature) && entry.subFeatures.length < 30) {
            entry.subFeatures.push(evt.subFeature);
          }
          if (evt.mode) entry.mode = evt.mode;
          if (evt.outputFormat) entry.outputFormat = evt.outputFormat;
          if (evt.forensicId) entry.forensicId = evt.forensicId;
          if (evt.ipAddress) entry.ipAddress = evt.ipAddress;
          if (evt.eventType === 'complete') entry.completedCount = (entry.completedCount || 0) + 1;
          if (evt.eventType === 'download') entry.downloadCount = (entry.downloadCount || 0) + 1;
          if (evt.eventType === 'error') entry.errorCount = (entry.errorCount || 0) + 1;
          const isNowEngaged = (entry.completedCount || 0) > 0 || (entry.downloadCount || 0) > 0 || (Array.isArray(entry.subFeatures) && entry.subFeatures.length > 0) || (entry.activeSeconds || 0) >= 5;
          if (!wasEngaged && isNowEngaged) {
            user.toolsUsedCount = (user.toolsUsedCount || 0) + 1;
          }
        }

        await user.save();
      }
    } catch (err) {
      // non-fatal
    }
  }

  broadcastSseEvent('telemetry', {
    sessionId: evt.sessionId,
    isAuthenticated: evt.isAuthenticated,
    userId: evt.userId ? String(evt.userId) : null,
    userName: evt.userName || (evt.isAuthenticated ? 'User' : 'Guest'),
    userEmail: evt.userEmail || 'Guest',
    priorityTrace: evt.priorityTrace,
    toolId: evt.toolId,
    toolName: evt.toolName,
    isSitePage: isSitePage(evt.toolId),
    eventType: evt.eventType,
    subFeature: evt.subFeature,
    mode: evt.mode,
    outputFormat: evt.outputFormat,
    activeDeltaSeconds: evt.activeDeltaSeconds,
    errorCategory: evt.errorCategory,
    hourIst: evt.hourIst,
    deviceType: evt.deviceType,
    browser: evt.browser,
    os: evt.os,
    ipAddress: evt.ipAddress || '',
    ipMasked: !!evt.ipMasked,
    forensicId: evt.forensicId || '',
    geo: evt.geo ? pickCompactGeo(evt.geo, { roundForPrivacy: Boolean(evt.ipMasked) }) : null,
    timestamp: evt.timestamp.toISOString()
  });

  try {
    const cfg = await getConfig();
    checkAnomalies(evt, cfg, options.sendTelegramAlert);
    const guestAlertsEnabled = !(cfg && cfg.telegramRules && cfg.telegramRules.guestVisit === false);
    if (!evt.isAuthenticated && evt.eventType === 'session_start' && guestAlertsEnabled) {
      const canDispatchGuestTg = (process.env.NODE_ENV !== 'test' && !process.env.PIXELCRAFT_DATA_DIR) || options.allowTelegramInTest;
      if (canDispatchGuestTg && shouldNotifyGuestSession(evt.sessionId)) {
        let skipGuestAlert = false;
        try {
          const visitorMonitor = require('./visitorMonitor');
          const ipForCheck = rawIpForGeo || (req ? extractClientIp(req) : '') || evt.ipAddress;
          if (visitorMonitor && typeof visitorMonitor.hasRecentServerAlertForIp === 'function' && visitorMonitor.hasRecentServerAlertForIp(ipForCheck)) {
            skipGuestAlert = true;
          }
          if (!skipGuestAlert && visitorMonitor && typeof visitorMonitor.isDatacenterOrCloudIsp === 'function') {
            const gCheck = resolvedGeoFull || evt.geo || {};
            if (visitorMonitor.isDatacenterOrCloudIsp(gCheck.isp, gCheck.asn)) {
              skipGuestAlert = true;
            }
          }
        } catch (e) {}
        if (!skipGuestAlert && isDbConnected() && !options.allowTelegramInTest) {
          try {
            const priorStarts = await ToolTelemetryEvent.countDocuments({ sessionId: evt.sessionId, eventType: 'session_start' });
            if (priorStarts > 1) skipGuestAlert = true;
          } catch (e) {}
        }
        if (!skipGuestAlert) {
          const guestJob = notifyGuestVisitTelegram({
            evt,
            req,
            geoRes: resolvedGeoFull,
            options
          }).catch(() => {});
          if (options.awaitGuestTelegram) {
            await guestJob;
          }
        }
      }
    }
  } catch (e) { }

  return { ok: true, evt };
}

async function recordServerVisitTelemetry({
  sessionId,
  toolId = 'site-homepage',
  toolName = 'PixelCraft Homepage',
  maskedIp = '',
  geo = null,
  deviceType = 'desktop',
  browser = 'Unknown',
  os = 'Unknown',
  referer = '',
  isAuthenticated = false,
  userId = null,
  userName = '',
  userEmail = '',
  headers = {}
} = {}) {
  try {
    if (isPrivacySignalBlocked({ headers })) return { ok: true, optedOut: true };
    const sid = cleanStr(sessionId, 80);
    if (!sid) return { ok: false, error: 'Missing sessionId' };
    const canonicalToolId = (BY_ID[toolId] && BY_ID[toolId].toolId) || 'site-general';
    const canonicalToolName = (BY_ID[canonicalToolId] && BY_ID[canonicalToolId].name) || cleanStr(toolName, 80) || 'Website Browsing';
    const now = new Date();
    const nowMs = now.getTime();
    if (!global.__pcLastServerHitBySid) {
      global.__pcLastServerHitBySid = new Map();
    }
    const hitMap = global.__pcLastServerHitBySid;
    let activeDeltaSeconds = 0;
    const prevHitMs = hitMap.get(sid);
    if (prevHitMs) {
      const gapSec = Math.round((nowMs - prevHitMs) / 1000);
      if (gapSec >= 2 && gapSec <= 300) {
        activeDeltaSeconds = gapSec;
      } else if (gapSec > 300 && gapSec <= 1800) {
        activeDeltaSeconds = 300;
      }
    }
    hitMap.set(sid, nowMs);
    if (hitMap.size > 5000) {
      const cutoff = nowMs - 1800 * 1000;
      for (const [k, v] of hitMap.entries()) {
        if (v < cutoff) hitMap.delete(k);
      }
    }
    const { hourIst, dayOfWeek } = getIstTimeParts(now);
    const compactGeo = geo ? pickCompactGeo(geo, { roundForPrivacy: true }) : pickCompactGeo(null);
    const safeDevice = String(deviceType || 'desktop').toLowerCase();
    const normDevice = safeDevice.includes('mobile') ? 'mobile' : (safeDevice.includes('tablet') ? 'tablet' : 'desktop');

    const evt = {
      sessionId: sid,
      isAuthenticated: Boolean(isAuthenticated),
      userId: userId || null,
      userName: cleanStr(userName, 80) || (isAuthenticated ? 'User' : 'Guest Visitor'),
      userEmail: cleanStr(userEmail, 120) || (isAuthenticated ? 'User' : 'Guest'),
      priorityTrace: false,
      toolId: canonicalToolId,
      toolName: canonicalToolName,
      eventType: activeDeltaSeconds > 0 ? 'heartbeat' : 'session_start',
      subFeature: 'server_visit',
      mode: '',
      outputFormat: '',
      sizeBucket: '',
      activeDeltaSeconds,
      idleDeltaSeconds: 0,
      latencyMs: 0,
      errorCategory: '',
      sourceBlog: '',
      previousToolId: '',
      hourIst,
      dayOfWeek,
      deviceType: normDevice,
      browser: cleanStr(browser, 40) || 'Unknown',
      os: cleanStr(os, 40) || 'Unknown',
      viewport: '',
      forensicId: '',
      ipAddress: cleanStr(maskedIp, 64),
      ipMasked: true,
      geo: compactGeo,
      timestamp: now,
      isIdle: false
    };

    updateLiveRadar(evt);

    const ttlMs = isAuthenticated ? SECURITY_TELEMETRY_TTL_MS : GUEST_TELEMETRY_TTL_MS;
    const dbDoc = {
      sessionId: evt.sessionId,
      isAuthenticated: evt.isAuthenticated,
      userId: evt.userId,
      toolId: evt.toolId,
      toolName: evt.toolName,
      eventType: evt.eventType,
      subFeature: evt.subFeature,
      mode: evt.mode,
      outputFormat: evt.outputFormat,
      sizeBucket: evt.sizeBucket,
      activeDeltaSeconds,
      idleDeltaSeconds: 0,
      latencyMs: 0,
      errorCategory: '',
      sourceBlog: '',
      previousToolId: '',
      hourIst: evt.hourIst,
      dayOfWeek: evt.dayOfWeek,
      deviceType: evt.deviceType,
      browser: evt.browser,
      os: evt.os,
      viewport: '',
      forensicId: '',
      ipAddress: evt.ipAddress,
      ipMasked: true,
      geo: compactGeo,
      timestamp: now,
      expiresAt: new Date(Date.now() + ttlMs)
    };

    if (isDbConnected()) {
      try {
        await ToolTelemetryEvent.create(dbDoc);
      } catch (e) {
        saveFallbackEvent(dbDoc);
      }
    } else {
      saveFallbackEvent(dbDoc);
    }

    broadcastSseEvent('telemetry', {
      sessionId: evt.sessionId,
      isAuthenticated: evt.isAuthenticated,
      userId: evt.userId ? String(evt.userId) : null,
      userName: evt.userName,
      userEmail: evt.userEmail,
      priorityTrace: false,
      toolId: evt.toolId,
      toolName: evt.toolName,
      isSitePage: isSitePage(evt.toolId),
      eventType: evt.eventType,
      subFeature: evt.subFeature,
      mode: '',
      outputFormat: '',
      activeDeltaSeconds: 0,
      errorCategory: '',
      hourIst: evt.hourIst,
      deviceType: evt.deviceType,
      browser: evt.browser,
      os: evt.os,
      ipAddress: evt.ipAddress,
      ipMasked: true,
      forensicId: '',
      geo: compactGeo,
      timestamp: now.toISOString()
    });
    return { ok: true, evt };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'recordServerVisitTelemetry failed' };
  }
}

// --- Admin Audit Logging ---
async function logAdminAudit(entry) {
  const doc = {
    action: cleanStr(entry.action, 80) || 'ADMIN_ACTION',
    targetType: cleanStr(entry.targetType || 'system', 40),
    targetId: cleanStr(entry.targetId || '', 120),
    summary: cleanStr(entry.summary, 400) || 'Administrative action executed',
    details: entry.details || {},
    ipAddress: cleanStr(entry.ipAddress || 'unknown', 64),
    timestamp: new Date()
  };

  if (!fallbackAuditsCache) {
    try {
      if (fs.existsSync(AUDIT_FALLBACK_PATH)) {
        fallbackAuditsCache = JSON.parse(fs.readFileSync(AUDIT_FALLBACK_PATH, 'utf8'));
      } else {
        fallbackAuditsCache = [];
      }
    } catch (e) {
      fallbackAuditsCache = [];
    }
  }
  fallbackAuditsCache.unshift(doc);
  if (fallbackAuditsCache.length > 500) fallbackAuditsCache = fallbackAuditsCache.slice(0, 500);
  try {
    ensureDataDir();
    fs.writeFileSync(AUDIT_FALLBACK_PATH, JSON.stringify(fallbackAuditsCache, null, 2), 'utf8');
  } catch (e) { }

  if (isDbConnected()) {
    try {
      await AdminAuditLog.create(doc);
    } catch (e) { }
  }
  broadcastSseEvent('audit', doc);
  return doc;
}

async function getAuditLogs(limit = 100, filter = {}) {
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
  const query = {};
  if (filter && filter.targetType) query.targetType = cleanStr(filter.targetType, 40);
  if (filter && filter.action) query.action = cleanStr(filter.action, 80);

  if (isDbConnected()) {
    try {
      const logs = await AdminAuditLog.find(query).sort({ timestamp: -1 }).limit(safeLimit).lean();
      if (logs.length > 0 || Object.keys(query).length > 0) return logs;
    } catch (e) { }
  }
  if (!fallbackAuditsCache) {
    try {
      if (fs.existsSync(AUDIT_FALLBACK_PATH)) {
        fallbackAuditsCache = JSON.parse(fs.readFileSync(AUDIT_FALLBACK_PATH, 'utf8'));
      } else {
        fallbackAuditsCache = [];
      }
    } catch (e) {
      fallbackAuditsCache = [];
    }
  }
  let list = fallbackAuditsCache;
  if (query.targetType) list = list.filter(item => item.targetType === query.targetType);
  if (query.action) list = list.filter(item => item.action === query.action);
  return list.slice(0, safeLimit);
}

// --- Range Cutoff Helper ---
function getRangeCutoff(range = '7d') {
  const now = Date.now();
  if (range === '24h') return new Date(now - 24 * 3600000);
  if (range === '7d') return new Date(now - 7 * 24 * 3600000);
  if (range === '30d') return new Date(now - 30 * 24 * 3600000);
  return null;
}

async function fetchEvents(filter = {}, range = '7d', limit = 15000) {
  const cutoff = getRangeCutoff(range);
  const query = Object.assign({}, filter);
  if (cutoff) query.timestamp = { $gte: cutoff };

  if (isDbConnected()) {
    try {
      return await ToolTelemetryEvent.find(query).sort({ timestamp: -1 }).limit(limit).lean();
    } catch (e) { }
  }

  const all = loadFallbackEvents();
  return all.filter(ev => {
    if (cutoff && new Date(ev.timestamp) < cutoff) return false;
    if (filter.toolId && ev.toolId !== filter.toolId) return false;
    if (filter.userId && String(ev.userId) !== String(filter.userId)) return false;
    if (filter.forensicId && String(ev.forensicId || '') !== String(filter.forensicId)) return false;
    return true;
  }).slice(-limit).reverse();
}

function summarizeSessionGroups(events) {
  const sessions = new Map();
  for (const ev of events) {
    const key = `${ev.sessionId}::${ev.toolId}`;
    let s = sessions.get(key);
    if (!s) {
      s = {
        sessionId: ev.sessionId,
        toolId: ev.toolId,
        toolName: ev.toolName,
        isAuthenticated: !!ev.isAuthenticated,
        userId: ev.userId ? String(ev.userId) : null,
        startedAt: ev.timestamp,
        endedAt: ev.timestamp,
        activeSeconds: 0,
        idleSeconds: 0,
        hourIst: ev.hourIst ?? 0,
        subFeatures: new Set(),
        modes: new Set(),
        outputFormats: new Set(),
        forensicIds: new Set(),
        completions: 0,
        downloads: 0,
        errors: 0,
        deviceType: ev.deviceType || 'desktop',
        browser: ev.browser || 'Unknown',
        os: ev.os || 'Unknown',
        ipAddress: ev.ipAddress || '',
        ipMasked: !!ev.ipMasked,
        geo: pickCompactGeo(ev.geo),
        sourceBlog: ev.sourceBlog || '',
        previousToolId: ev.previousToolId || ''
      };
      sessions.set(key, s);
    }
    if (new Date(ev.timestamp) < new Date(s.startedAt)) s.startedAt = ev.timestamp;
    if (new Date(ev.timestamp) > new Date(s.endedAt)) s.endedAt = ev.timestamp;
    s.activeSeconds += (ev.activeDeltaSeconds || 0);
    s.idleSeconds += (ev.idleDeltaSeconds || 0);
    if (ev.subFeature) s.subFeatures.add(ev.subFeature);
    if (ev.mode) s.modes.add(ev.mode);
    if (ev.outputFormat) s.outputFormats.add(ev.outputFormat);
    if (ev.forensicId) s.forensicIds.add(ev.forensicId);
    if (ev.ipAddress && (!s.ipAddress || (s.ipMasked && !ev.ipMasked))) {
      s.ipAddress = ev.ipAddress;
      s.ipMasked = !!ev.ipMasked;
    }
    if (ev.geo && (ev.geo.label || ev.geo.city || ev.geo.country) && (!s.geo.label || (isGeoDetailed(ev.geo) && !isGeoDetailed(s.geo)))) {
      s.geo = pickCompactGeo(ev.geo);
    }
    if (ev.eventType === 'complete') s.completions++;
    if (ev.eventType === 'download') s.downloads++;
    if (ev.eventType === 'error') s.errors++;
    if (ev.sourceBlog && !s.sourceBlog) s.sourceBlog = ev.sourceBlog;
    if (ev.previousToolId && !s.previousToolId) s.previousToolId = ev.previousToolId;
  }
  return Array.from(sessions.values()).map(s => Object.assign({}, s, {
    subFeatures: Array.from(s.subFeatures),
    modes: Array.from(s.modes),
    outputFormats: Array.from(s.outputFormats),
    forensicIds: Array.from(s.forensicIds),
    totalSeconds: s.activeSeconds + s.idleSeconds
  }));
}

function resolveSessionLocation(s, geoMap) {
  const mapped = s && s.ipAddress && geoMap ? (geoMap.get(s.ipAddress) || null) : null;
  if (mapped && isGeoDetailed(mapped) && (!s?.geo || !isGeoDetailed(s.geo))) {
    return Object.assign({}, mapped, { masked: !!(s && s.ipMasked) || !!mapped.masked });
  }
  if (s && s.geo && (s.geo.label || s.geo.city || s.geo.country)) {
    const normCountry = normalizeCountryName(s.geo.country, s.geo.countryCode);
    const labelParts = [s.geo.city, s.geo.region, normCountry].filter(Boolean);
    return {
      ip: s.ipAddress || '',
      city: s.geo.city || '',
      region: s.geo.region || '',
      country: normCountry,
      countryCode: s.geo.countryCode || '',
      isp: s.geo.isp || '',
      lat: toFiniteCoord(s.geo.lat, -90, 90),
      lon: toFiniteCoord(s.geo.lon, -180, 180),
      timezone: cleanStr(s.geo.timezone, 64),
      geoPrecision: inferGeoPrecision(s.geo),
      label: labelParts.length ? labelParts.join(', ') : s.geo.label,
      isPrivate: !!(s.ipAddress && classifyLocalOrTestIp(s.ipAddress).geo?.isPrivate),
      masked: !!s.ipMasked
    };
  }
  return mapped ? Object.assign({}, mapped, { masked: !!(s && s.ipMasked) || !!mapped.masked }) : null;
}

function topCounts(mapObj, limit = 15) {
  return Object.entries(mapObj)
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

// --- Overview Analytics ---
async function computeOverviewAnalytics(range = '7d') {
  const [events, cfg] = await Promise.all([
    fetchEvents({}, range, 25000),
    getConfig()
  ]);
  const liveSessions = getLiveSessions();
  const liveToolSessions_ = liveSessions.filter(s => !s.isSitePage);
  const liveWebsiteSessions = liveSessions.filter(s => s.isSitePage);
  const sessions = summarizeSessionGroups(events);

  let users = [];
  if (isDbConnected()) {
    try {
      users = await User.find({}).select('_id name email avatar loginCount logoutCount toolsUsedCount totalTimeSpentSeconds activeTimeSpentSeconds isBanned lastLogin lastActiveAt lastToolUsed lastIp createdAt priorityTrace restrictedTools tags toolUsageHistory').lean();
    } catch (e) { users = []; }
  }

  const userMap = new Map(users.map(u => [String(u._id), u]));

  // 7x24 IST heatmap (dayOfWeek 0..6 x hourIst 0..23)
  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));
  const hourlyWatch = Array(24).fill(0);
  const hourlyEvents = Array(24).fill(0);
  const toolStatsMap = {};
  const journeyMap = {};
  const blogAttrMap = {};
  let guestSessions = 0;
  let signedInSessions = 0;

  TOOLS.forEach(t => {
    toolStatsMap[t.toolId] = {
      toolId: t.toolId,
      name: t.name,
      shortName: t.shortName,
      icon: t.icon,
      category: t.category,
      executionMode: t.executionMode,
      accessMode: cfg.toolPolicies?.[t.toolId]?.accessMode || 'public',
      sessions: 0,
      signedInSessions: 0,
      guestSessions: 0,
      activeSeconds: 0,
      idleSeconds: 0,
      completions: 0,
      downloads: 0,
      errors: 0,
      liveUsers: 0
    };
  });

  liveSessions.forEach(ls => {
    if (toolStatsMap[ls.toolId]) toolStatsMap[ls.toolId].liveUsers++;
  });

  // Build site-page live session breakdown for overview card
  const sitePageLiveCounts = {};
  liveWebsiteSessions.forEach(ls => {
    sitePageLiveCounts[ls.toolId] = (sitePageLiveCounts[ls.toolId] || 0) + 1;
  });

  let totalActiveSec = 0;
  let totalIdleSec = 0;
  let totalCompletions = 0;
  let totalDownloads = 0;
  let totalErrors = 0;

  for (const ev of events) {
    const h = Math.min(23, Math.max(0, Number(ev.hourIst ?? 0)));
    const d = Math.min(6, Math.max(0, Number(ev.dayOfWeek ?? 0)));
    const act = ev.activeDeltaSeconds || 0;
    const idl = ev.idleDeltaSeconds || 0;
    heatmap[d][h] += (act > 0 ? act : 10);
    hourlyWatch[h] += act;
    hourlyEvents[h] += 1;
    totalActiveSec += act;
    totalIdleSec += idl;
    if (ev.eventType === 'complete') totalCompletions++;
    if (ev.eventType === 'download') totalDownloads++;
    if (ev.eventType === 'error') totalErrors++;
  }

  for (const s of sessions) {
    if (s.isAuthenticated) signedInSessions++;
    else guestSessions++;

    if (s.sourceBlog && toolStatsMap[s.toolId]) {
      const bKey = `${s.sourceBlog} -> ${s.toolId}`;
      if (!blogAttrMap[bKey]) blogAttrMap[bKey] = { sourceBlog: s.sourceBlog, toolId: s.toolId, toolName: toolStatsMap[s.toolId].name, count: 0 };
      blogAttrMap[bKey].count++;
    }
    if (s.previousToolId && toolStatsMap[s.previousToolId] && toolStatsMap[s.toolId]) {
      const jKey = `${s.previousToolId}->${s.toolId}`;
      if (!journeyMap[jKey]) {
        journeyMap[jKey] = {
          fromId: s.previousToolId,
          fromName: toolStatsMap[s.previousToolId].shortName,
          toId: s.toolId,
          toName: toolStatsMap[s.toolId].shortName,
          count: 0
        };
      }
      journeyMap[jKey].count++;
    }

    const ts = toolStatsMap[s.toolId];
    if (!ts) continue;
    ts.sessions++;
    if (s.isAuthenticated) ts.signedInSessions++;
    else ts.guestSessions++;
    ts.activeSeconds += s.activeSeconds;
    ts.idleSeconds += s.idleSeconds;
    ts.completions += s.completions;
    ts.downloads += s.downloads;
    ts.errors += s.errors;
  }

  // Merge legacy User.toolUsageHistory entries not already represented in ToolTelemetryEvent
  if (users.length > 0) {
    const seenSessionKeys = new Set(
      sessions.filter(s => s.userId).map(s => `${s.userId}::${s.sessionId}::${s.toolId}`)
    );
    users.forEach(u => {
      const uid = String(u._id);
      (u.toolUsageHistory || []).forEach(h => {
        const tid = resolveToolId(h.toolId || h.toolName);
        if (!tid || !toolStatsMap[tid]) return;
        if (h.sessionId && seenSessionKeys.has(`${uid}::${h.sessionId}::${tid}`)) return;
        toolStatsMap[tid].sessions++;
        toolStatsMap[tid].signedInSessions++;
        toolStatsMap[tid].activeSeconds += (h.activeSeconds ?? h.durationSeconds ?? 0);
      });
    });
  }

  const toolMatrix = Object.values(toolStatsMap).map(t => ({
    ...t,
    avgActiveSeconds: t.sessions ? Math.round(t.activeSeconds / t.sessions) : 0,
    errorRate: (t.completions + t.errors) > 0 ? Number(((t.errors / (t.completions + t.errors)) * 100).toFixed(1)) : 0
  })).sort((a, b) => b.activeSeconds - a.activeSeconds || b.sessions - a.sessions);

  // Power Users Score (0-100) + Cohort Retention
  const nowMs = Date.now();
  let activeLast24h = 0;
  let activeLast7d = 0;
  let returningUsers = 0;
  const enrichedUsers = users.map(u => {
    const activeSec = u.activeTimeSpentSeconds || u.totalTimeSpentSeconds || 0;
    const logins = u.loginCount || 1;
    const toolsCount = u.toolsUsedCount || (u.toolUsageHistory ? u.toolUsageHistory.length : 0);
    const uniqueTools = new Set((u.toolUsageHistory || []).map(h => resolveToolId(h.toolId || h.toolName)).filter(Boolean)).size;
    const powerScore = Math.min(100, Math.round(
      Math.min(40, (activeSec / 60) * 1.2) +
      Math.min(25, logins * 3) +
      Math.min(20, uniqueTools * 4) +
      Math.min(15, toolsCount * 1.5)
    ));
    const lastTs = new Date(u.lastActiveAt || u.lastLogin || u.createdAt).getTime();
    if (nowMs - lastTs <= 24 * 3600000) activeLast24h++;
    if (nowMs - lastTs <= 7 * 24 * 3600000) activeLast7d++;
    if (logins > 1) returningUsers++;
    return {
      _id: u._id,
      name: u.name,
      email: u.email,
      avatar: u.avatar,
      loginCount: logins,
      logoutCount: u.logoutCount || 0,
      toolsUsedCount: toolsCount,
      totalTimeSpentSeconds: u.totalTimeSpentSeconds || 0,
      activeTimeSpentSeconds: activeSec,
      lastLogin: u.lastLogin,
      lastActiveAt: u.lastActiveAt,
      lastToolUsed: u.lastToolUsed || '',
      isBanned: !!u.isBanned,
      priorityTrace: !!u.priorityTrace,
      tags: u.tags || [],
      restrictedTools: u.restrictedTools || [],
      powerScore
    };
  });

  const geoMap = await buildGeoMap([
    ...sessions.slice(0, 35).filter(s => !isGeoDetailed(s.geo)).map(s => s.ipAddress),
    ...users.slice(0, 20).map(u => u.lastIp)
  ]);

  const recentSignedInActivity = sessions
    .filter(s => s.isAuthenticated && s.userId && userMap.has(s.userId))
    .slice(0, 20)
    .map(s => {
      const u = userMap.get(s.userId);
      const effIp = s.ipAddress || u.lastIp || '';
      return {
        userId: s.userId,
        userName: u.name,
        userEmail: u.email,
        toolId: s.toolId,
        toolName: s.toolName,
        activeSeconds: s.activeSeconds,
        ipAddress: effIp,
        ipMasked: !!s.ipMasked,
        location: resolveSessionLocation({ ...s, ipAddress: effIp }, geoMap),
        subFeatures: s.subFeatures.slice(0, 4),
        endedAt: s.endedAt
      };
    });

  const recentGuestActivity = sessions
    .filter(s => !s.isAuthenticated)
    .sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt))
    .slice(0, 35)
    .map(s => ({
      sessionId: s.sessionId,
      toolId: s.toolId,
      toolName: s.toolName,
      activeSeconds: s.activeSeconds,
      idleSeconds: s.idleSeconds,
      completions: s.completions,
      downloads: s.downloads,
      errors: s.errors,
      ipAddress: s.ipAddress || '',
      ipMasked: !!s.ipMasked,
      location: resolveSessionLocation(s, geoMap),
      forensicIds: s.forensicIds || [],
      subFeatures: (s.subFeatures || []).slice(0, 5),
      deviceType: s.deviceType,
      browser: s.browser,
      os: s.os,
      sourceBlog: s.sourceBlog,
      previousToolId: s.previousToolId,
      startedAt: s.startedAt,
      endedAt: s.endedAt
    }));

  return {
    range,
    kpis: {
      registeredUsers: users.length,
      bannedUsers: users.filter(u => u.isBanned).length,
      liveUsersNow: liveSessions.length,
      liveToolsNow: liveToolSessions_.length,
      liveWebsiteNow: liveWebsiteSessions.length,
      totalSessions: sessions.length,
      signedInSessions,
      guestSessions,
      totalActiveSeconds: totalActiveSec,
      totalIdleSeconds: totalIdleSec,
      totalCompletions,
      totalDownloads,
      totalErrors
    },
    cohorts: {
      activeLast24h,
      activeLast7d,
      returningRate: users.length ? Math.round((returningUsers / users.length) * 100) : 0
    },
    hourlyWatch,
    hourlyEvents,
    heatmap,
    toolMatrix,
    journeys: Object.values(journeyMap).sort((a, b) => b.count - a.count).slice(0, 12),
    blogAttribution: Object.values(blogAttrMap).sort((a, b) => b.count - a.count).slice(0, 12),
    anomalies: recentAnomalies.slice(0, 15),
    recentSignedInActivity,
    recentGuestActivity,
    users: enrichedUsers,
    gscSummary: cfg.gscSummary || null,
    sitePageLiveCounts
  };
}

// --- Per-Tool Analytics ---
async function computeToolAnalytics(toolId, range = '7d') {
  const canonical = resolveToolId(toolId);
  if (!canonical || !BY_ID[canonical]) return null;
  const toolMeta = BY_ID[canonical];

  const [events, cfg] = await Promise.all([
    fetchEvents({ toolId: canonical }, range, 15000),
    getConfig()
  ]);

  const sessions = summarizeSessionGroups(events);
  const liveOnTool = getLiveSessions().filter(s => s.toolId === canonical);

  const hourlyWatch = Array(24).fill(0);
  const hourlyRuns = Array(24).fill(0);
  const subFeatureCounts = {};
  const modeCounts = {};
  const formatCounts = {};
  const sizeBucketCounts = {};
  const deviceCounts = {};
  const browserCounts = {};
  const osCounts = {};
  const errorMatrix = {};
  const blogCounts = {};
  const nextToolCounts = {};

  let totalActive = 0;
  let totalIdle = 0;
  let completions = 0;
  let downloads = 0;
  let errors = 0;
  let latencySum = 0;
  let latencyCount = 0;

  const userAgg = new Map();

  for (const ev of events) {
    const h = Math.min(23, Math.max(0, Number(ev.hourIst ?? 0)));
    const act = ev.activeDeltaSeconds || 0;
    const idl = ev.idleDeltaSeconds || 0;
    hourlyWatch[h] += act;
    if (ev.eventType === 'complete' || ev.eventType === 'session_start') hourlyRuns[h] += 1;

    totalActive += act;
    totalIdle += idl;
    if (ev.eventType === 'complete') completions++;
    if (ev.eventType === 'download') downloads++;
    if (ev.eventType === 'error') {
      errors++;
      const errKey = `${ev.errorCategory || 'processing_failed'} | ${ev.browser || 'Unknown'} (${ev.os || 'Unknown'})`;
      errorMatrix[errKey] = (errorMatrix[errKey] || 0) + 1;
    }
    if (ev.latencyMs > 0) {
      latencySum += ev.latencyMs;
      latencyCount++;
    }
    if (ev.subFeature && (ev.eventType === 'feature_use' || ev.eventType === 'complete' || ev.eventType === 'download')) {
      subFeatureCounts[ev.subFeature] = (subFeatureCounts[ev.subFeature] || 0) + 1;
    }
    if (ev.outputFormat && (ev.eventType === 'complete' || ev.eventType === 'download')) {
      formatCounts[ev.outputFormat] = (formatCounts[ev.outputFormat] || 0) + 1;
    }
    if (ev.sizeBucket && ev.sizeBucket !== 'unknown' && (ev.eventType === 'complete' || ev.eventType === 'download')) {
      sizeBucketCounts[ev.sizeBucket] = (sizeBucketCounts[ev.sizeBucket] || 0) + 1;
    }
  }

  for (const s of sessions) {
    s.modes.forEach(m => {
      modeCounts[m] = (modeCounts[m] || 0) + 1;
    });
    if (s.sourceBlog) {
      blogCounts[s.sourceBlog] = (blogCounts[s.sourceBlog] || 0) + 1;
    }
    deviceCounts[s.deviceType] = (deviceCounts[s.deviceType] || 0) + 1;
    browserCounts[s.browser] = (browserCounts[s.browser] || 0) + 1;
    osCounts[s.os] = (osCounts[s.os] || 0) + 1;

    if (s.isAuthenticated && s.userId) {
      let ua = userAgg.get(s.userId);
      if (!ua) {
        ua = { userId: s.userId, runs: 0, activeSeconds: 0, completions: 0, downloads: 0, lastUsed: s.endedAt, topFeatures: new Set() };
        userAgg.set(s.userId, ua);
      }
      ua.runs++;
      ua.activeSeconds += s.activeSeconds;
      ua.completions += s.completions;
      ua.downloads += s.downloads;
      if (new Date(s.endedAt) > new Date(ua.lastUsed)) ua.lastUsed = s.endedAt;
      s.subFeatures.forEach(f => ua.topFeatures.add(f));
    }
  }

  // Hydrate signed-in user info
  let usersById = new Map();
  if (isDbConnected() && userAgg.size > 0) {
    try {
      const ids = Array.from(userAgg.keys()).filter(id => /^[a-fA-F0-9]{24}$/.test(id));
      const docs = await User.find({ _id: { $in: ids } }).select('name email avatar isBanned priorityTrace').lean();
      usersById = new Map(docs.map(d => [String(d._id), d]));
    } catch (e) { }
  }

  const topUsers = Array.from(userAgg.values()).map(ua => {
    const u = usersById.get(ua.userId) || {};
    return {
      userId: ua.userId,
      name: u.name || 'Signed-In User',
      email: u.email || ua.userId,
      avatar: u.avatar || '',
      isBanned: !!u.isBanned,
      priorityTrace: !!u.priorityTrace,
      runs: ua.runs,
      activeSeconds: ua.activeSeconds,
      completions: ua.completions,
      downloads: ua.downloads,
      lastUsed: ua.lastUsed,
      topFeatures: Array.from(ua.topFeatures).slice(0, 6)
    };
  }).sort((a, b) => b.activeSeconds - a.activeSeconds || b.runs - a.runs).slice(0, 25);

  const recentIpGeoMap = await buildGeoMap(sessions.slice(0, 40).filter(s => !isGeoDetailed(s.geo)).map(s => s.ipAddress));
  const recentSessions = sessions.slice(0, 40).map(s => {
    const u = s.userId ? usersById.get(s.userId) : null;
    return {
      ...s,
      userName: u ? u.name : (s.isAuthenticated ? 'Signed-In User' : 'Guest Visitor'),
      userEmail: u ? u.email : 'Anonymous',
      location: resolveSessionLocation(s, recentIpGeoMap)
    };
  });

  // Check next tools navigated to from this tool (deduplicated once per session transition)
  const allRangeEvents = await fetchEvents({}, range, 10000);
  const allRangeSessions = summarizeSessionGroups(allRangeEvents);
  allRangeSessions.forEach(s => {
    if (s.previousToolId === canonical && BY_ID[s.toolId]) {
      nextToolCounts[BY_ID[s.toolId].shortName] = (nextToolCounts[BY_ID[s.toolId].shortName] || 0) + 1;
    }
  });

  const gscPageMatch = (cfg.gscSummary?.pages || []).find(p =>
    p.page && (p.page.includes(toolMeta.file) || p.page.includes(canonical))
  ) || null;

  return {
    tool: toolMeta,
    policy: cfg.toolPolicies?.[canonical] || { accessMode: 'public', rateLimitPerMin: 30, enabled: true },
    range,
    kpis: {
      liveUsersNow: liveOnTool.length,
      totalSessions: sessions.length,
      signedInSessions: sessions.filter(s => s.isAuthenticated).length,
      guestSessions: sessions.filter(s => !s.isAuthenticated).length,
      totalActiveSeconds: totalActive,
      totalIdleSeconds: totalIdle,
      avgActiveSeconds: sessions.length ? Math.round(totalActive / sessions.length) : 0,
      completions,
      downloads,
      errors,
      avgLatencyMs: latencyCount ? Math.round(latencySum / latencyCount) : 0,
      errorRate: (completions + errors) > 0 ? Number(((errors / (completions + errors)) * 100).toFixed(1)) : 0
    },
    hourlyWatch,
    hourlyRuns,
    subFeatures: topCounts(subFeatureCounts, 25),
    modes: topCounts(modeCounts, 15),
    outputFormats: topCounts(formatCounts, 12),
    sizeBuckets: topCounts(sizeBucketCounts, 10),
    devices: topCounts(deviceCounts, 5),
    browsers: topCounts(browserCounts, 8),
    osList: topCounts(osCounts, 8),
    errorMatrix: topCounts(errorMatrix, 15),
    blogSources: topCounts(blogCounts, 10),
    nextTools: topCounts(nextToolCounts, 8),
    liveSessions: liveOnTool,
    topUsers,
    recentSessions,
    gscPageStats: gscPageMatch
  };
}

// --- User 360° Dossier ---
async function computeUserDossier(userId) {
  if (!isDbConnected() || !/^[a-fA-F0-9]{24}$/.test(String(userId))) return null;
  const user = await User.findById(userId).lean();
  if (!user) return null;

  const events = await fetchEvents({ userId: user._id }, 'all', 5000);
  const sessions = summarizeSessionGroups(events);
  const hourlyActivity = Array(24).fill(0);
  const toolBreakdownMap = {};
  const subFeatureMap = {};
  const journeyChains = [];

  for (const ev of events) {
    const h = Math.min(23, Math.max(0, Number(ev.hourIst ?? 0)));
    hourlyActivity[h] += (ev.activeDeltaSeconds || 0) + (ev.eventType === 'session_start' ? 5 : 0);
    if (ev.subFeature && (ev.eventType === 'feature_use' || ev.eventType === 'complete' || ev.eventType === 'download')) {
      const k = `${BY_ID[ev.toolId]?.shortName || ev.toolName}: ${ev.subFeature}`;
      subFeatureMap[k] = (subFeatureMap[k] || 0) + 1;
    }
  }

  for (const s of sessions) {
    if (s.previousToolId && BY_ID[s.previousToolId] && BY_ID[s.toolId]) {
      journeyChains.push({
        from: BY_ID[s.previousToolId].shortName,
        to: BY_ID[s.toolId].shortName,
        timestamp: s.startedAt
      });
    }
    if (!toolBreakdownMap[s.toolId]) {
      toolBreakdownMap[s.toolId] = {
        toolId: s.toolId,
        toolName: s.toolName,
        icon: BY_ID[s.toolId]?.icon || '🔧',
        sessions: 0,
        activeSeconds: 0,
        idleSeconds: 0,
        completions: 0,
        downloads: 0,
        errors: 0,
        lastUsed: s.endedAt
      };
    }
    const tb = toolBreakdownMap[s.toolId];
    tb.sessions++;
    tb.activeSeconds += s.activeSeconds;
    tb.idleSeconds += s.idleSeconds;
    tb.completions += s.completions;
    tb.downloads += s.downloads;
    tb.errors += s.errors;
    if (new Date(s.endedAt) > new Date(tb.lastUsed)) tb.lastUsed = s.endedAt;
  }

  // Include legacy history entries not already represented in ToolTelemetryEvent
  if (Array.isArray(user.toolUsageHistory)) {
    const seenSessionKeys = new Set(sessions.map(s => `${s.sessionId}::${s.toolId}`));
    user.toolUsageHistory.forEach(h => {
      const tid = resolveToolId(h.toolId || h.toolName) || h.toolName || 'unknown';
      if (h.sessionId && seenSessionKeys.has(`${h.sessionId}::${tid}`)) return;
      if (!toolBreakdownMap[tid]) {
        toolBreakdownMap[tid] = {
          toolId: tid,
          toolName: BY_ID[tid]?.name || h.toolName || tid,
          icon: BY_ID[tid]?.icon || '🔧',
          sessions: 0,
          activeSeconds: 0,
          idleSeconds: 0,
          completions: h.completedCount || 0,
          downloads: h.downloadCount || 0,
          errors: h.errorCount || 0,
          lastUsed: h.endedAt || h.usedAt
        };
      }
      toolBreakdownMap[tid].sessions++;
      toolBreakdownMap[tid].activeSeconds += (h.activeSeconds ?? h.durationSeconds ?? 0);
      toolBreakdownMap[tid].idleSeconds += (h.idleSeconds ?? 0);
    });
  }

  const toolBreakdown = Object.values(toolBreakdownMap).sort((a, b) => b.activeSeconds - a.activeSeconds || b.sessions - a.sessions);
  const liveSession = getLiveSessions().find(ls => ls.userId === String(user._id)) || null;

  const activeSec = user.activeTimeSpentSeconds || toolBreakdown.reduce((acc, t) => acc + t.activeSeconds, 0);
  const powerScore = Math.min(100, Math.round(
    Math.min(40, (activeSec / 60) * 1.2) +
    Math.min(25, (user.loginCount || 1) * 3) +
    Math.min(20, toolBreakdown.length * 4) +
    Math.min(15, (user.toolsUsedCount || 0) * 1.5)
  ));

  const recentDosList = sessions.length > 0 ? sessions.slice(0, 60) : (user.toolUsageHistory || []).slice(-60).reverse();
  const loginHistRecent = Array.isArray(user.loginHistory) ? user.loginHistory.slice(-15).reverse() : [];
  const dosGeoMap = await buildGeoMap([
    user.lastIp || '',
    user.lastLoginIp || '',
    ...loginHistRecent.map(lh => lh.ip || ''),
    ...recentDosList.map(s => s.ipAddress || '')
  ]);
  const enrichedDosRecent = recentDosList.map(s => Object.assign({}, s, {
    location: s.ipAddress ? (dosGeoMap.get(s.ipAddress) || null) : null
  }));

  let lastLocation = user.lastIp ? (dosGeoMap.get(user.lastIp) || null) : null;
  if (!lastLocation && (user.city || user.country || (user.lastLat != null && user.lastLon != null))) {
    lastLocation = {
      ip: user.lastIp || '',
      city: user.city || '',
      region: user.region || '',
      country: user.country || '',
      countryCode: user.countryCode || '',
      isp: user.isp || '',
      lat: toFiniteCoord(user.lastLat, -90, 90),
      lon: toFiniteCoord(user.lastLon, -180, 180),
      geoPrecision: user.lastGeoPrecision || '',
      label: [user.city, user.region, user.country].filter(Boolean).join(', ') || 'Unknown'
    };
  }
  lastLocation = await ensureGeoCoordinates(lastLocation);

  const loginIp = user.lastLoginIp || (loginHistRecent[0] && loginHistRecent[0].ip) || user.lastIp || '';
  let lastLoginLocation = loginIp ? (dosGeoMap.get(loginIp) || null) : null;
  if (!lastLoginLocation && loginHistRecent[0]) {
    const lh0 = loginHistRecent[0];
    lastLoginLocation = {
      ip: lh0.ip || '',
      city: lh0.city || user.city || '',
      region: lh0.region || user.region || '',
      country: lh0.country || user.country || '',
      countryCode: lh0.countryCode || user.countryCode || '',
      isp: lh0.isp || user.isp || '',
      lat: toFiniteCoord(lh0.lat, -90, 90),
      lon: toFiniteCoord(lh0.lon, -180, 180),
      timezone: lh0.timezone || '',
      geoPrecision: lh0.geoPrecision || '',
      label: [lh0.city || user.city, lh0.region || user.region, lh0.country || user.country].filter(Boolean).join(', ')
    };
  }
  lastLoginLocation = await ensureGeoCoordinates(lastLoginLocation || lastLocation);

  const loginLocations = loginHistRecent.map(lh => {
    const resolved = lh.ip ? (dosGeoMap.get(lh.ip) || null) : null;
    const lat = toFiniteCoord(lh.lat, -90, 90) ?? toFiniteCoord(resolved && resolved.lat, -90, 90);
    const lon = toFiniteCoord(lh.lon, -180, 180) ?? toFiniteCoord(resolved && resolved.lon, -180, 180);
    const city = lh.city || (resolved && resolved.city) || '';
    const region = lh.region || (resolved && resolved.region) || '';
    const country = lh.country || (resolved && resolved.country) || '';
    return {
      loginAt: lh.loginAt,
      ip: lh.ip || '',
      deviceType: lh.deviceType || '',
      browser: lh.browser || '',
      os: lh.os || '',
      city,
      region,
      country,
      countryCode: lh.countryCode || (resolved && resolved.countryCode) || '',
      isp: lh.isp || (resolved && resolved.isp) || '',
      lat,
      lon,
      isPrivate: Boolean(resolved && resolved.isPrivate),
      geoPrecision: lh.geoPrecision || (resolved && resolved.geoPrecision) || '',
      label: [city, region, country].filter(Boolean).join(', ') || (resolved && resolved.label) || ''
    };
  });

  return {
    user,
    lastLocation,
    lastLoginLocation,
    loginLocations,
    powerScore,
    liveSession,
    hourlyActivity,
    toolBreakdown,
    topSubFeatures: topCounts(subFeatureMap, 25),
    journeyChains: journeyChains.slice(0, 20),
    recentSessions: enrichedDosRecent
  };
}

async function purgeUserTelemetry(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return { deletedDocs: 0, scrubbedFallback: 0 };
  let deletedDocs = 0;

  if (isDbConnected() && /^[a-fA-F0-9]{24}$/.test(uid)) {
    try {
      const res = await ToolTelemetryEvent.deleteMany({ userId: uid });
      deletedDocs = res && res.deletedCount ? res.deletedCount : 0;
    } catch (e) { }
  }

  const list = loadFallbackEvents();
  const before = list.length;
  fallbackEventsCache = list.filter(ev => String(ev.userId || '') !== uid);
  const scrubbedFallback = before - fallbackEventsCache.length;
  if (scrubbedFallback > 0) {
    try {
      ensureDataDir();
      fs.writeFileSync(TELEMETRY_FALLBACK_PATH, JSON.stringify(fallbackEventsCache), 'utf8');
    } catch (e) { }
  }

  for (const [sid, sess] of liveToolSessions.entries()) {
    if (String(sess.userId || '') === uid) {
      liveToolSessions.delete(sid);
    }
  }

  return { deletedDocs, scrubbedFallback };
}

async function lookupForensicAttribution({ forensicId = '', toolHint = '', fileTimestamp = null } = {}) {
  const cleanId = cleanStr(forensicId, 120).replace(/[^a-zA-Z0-9._:-]/g, '');
  const resolvedHint = toolHint ? resolveToolId(toolHint) : null;
  let matchedEvent = null;
  let matchedBy = 'none';
  let userDoc = null;
  let probableCandidates = [];

  const hydrateUser = async (uid) => {
    if (!isDbConnected() || !uid || !/^[a-fA-F0-9]{24}$/.test(String(uid))) return null;
    try {
      return await User.findById(uid).select('_id name email avatar lastIp lastLogin lastActiveAt lastToolUsed loginCount logoutCount isBanned isPro proPlan proExpiresAt priorityTrace lastDeviceSummary createdAt').lean();
    } catch (e) {
      return null;
    }
  };

  if (cleanId) {
    const events = await fetchEvents({ forensicId: cleanId }, 'all', 20);
    if (events.length > 0) {
      // Prefer authenticated event or complete/download event if multiple exist
      matchedEvent = events.find(e => e.isAuthenticated && e.userId) || events[0];
      matchedBy = 'exact_forensic_id';
      if (matchedEvent.userId) {
        userDoc = await hydrateUser(matchedEvent.userId);
      }
    }

    // Fallback check inside User.toolUsageHistory
    if (!matchedEvent && isDbConnected()) {
      try {
        const u = await User.findOne({ 'toolUsageHistory.forensicId': cleanId })
          .select('_id name email avatar lastIp lastLogin lastActiveAt lastToolUsed loginCount logoutCount isBanned priorityTrace lastDeviceSummary createdAt toolUsageHistory')
          .lean();
        if (u) {
          const hist = (u.toolUsageHistory || []).find(h => h.forensicId === cleanId);
          matchedBy = 'user_history_forensic_id';
          matchedEvent = hist ? {
            forensicId: cleanId,
            toolId: hist.toolId,
            toolName: hist.toolName,
            timestamp: hist.endedAt || hist.usedAt,
            sessionId: hist.sessionId,
            ipAddress: hist.ipAddress || u.lastIp || '',
            deviceType: hist.deviceType || 'desktop',
            browser: hist.browser || 'Unknown',
            os: hist.os || 'Unknown',
            isAuthenticated: true,
            userId: u._id
          } : null;
          userDoc = {
            _id: u._id,
            name: u.name,
            email: u.email,
            avatar: u.avatar,
            lastIp: u.lastIp || '',
            lastLogin: u.lastLogin,
            lastActiveAt: u.lastActiveAt,
            lastToolUsed: u.lastToolUsed,
            loginCount: u.loginCount,
            logoutCount: u.logoutCount,
            isBanned: u.isBanned,
            priorityTrace: u.priorityTrace,
            lastDeviceSummary: u.lastDeviceSummary,
            createdAt: u.createdAt
          };
        }
      } catch (e) { }
    }
  }

  // Fallback window match by embedded creation timestamp (if file had embedded ts but pre-upgrade DB had no forensicId)
  if (!matchedEvent && fileTimestamp) {
    const tsMs = Number(fileTimestamp);
    if (!Number.isNaN(tsMs) && tsMs > 1000000000000) {
      const from = new Date(tsMs - 180000);
      const to = new Date(tsMs + 180000);
      let pool = [];
      if (isDbConnected()) {
        try {
          const q = { timestamp: { $gte: from, $lte: to } };
          if (resolvedHint) q.toolId = resolvedHint;
          pool = await ToolTelemetryEvent.find(q).sort({ timestamp: -1 }).limit(30).lean();
        } catch (e) { }
      } else {
        pool = loadFallbackEvents().filter(ev => {
          const t = new Date(ev.timestamp).getTime();
          if (t < from.getTime() || t > to.getTime()) return false;
          if (resolvedHint && ev.toolId !== resolvedHint) return false;
          return true;
        });
      }

      const grouped = summarizeSessionGroups(pool);
      for (const s of grouped.slice(0, 5)) {
        const u = s.userId ? await hydrateUser(s.userId) : null;
        probableCandidates.push({
          sessionId: s.sessionId,
          toolId: s.toolId,
          toolName: s.toolName,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          ipAddress: s.ipAddress || (u && u.lastIp) || '',
          deviceType: s.deviceType,
          browser: s.browser,
          os: s.os,
          isAuthenticated: s.isAuthenticated,
          user: u
        });
      }
      if (probableCandidates.length > 0 && matchedBy === 'none') {
        matchedBy = 'timestamp_window';
      }
    }
  }

  const targetIp = cleanStr(matchedEvent?.ipAddress || (userDoc && userDoc.lastIp) || '', 64);
  let sameIpUsers = [];
  if (targetIp && isDbConnected()) {
    try {
      const ipUsers = await User.find({
        $or: [{ lastIp: targetIp }, { 'toolUsageHistory.ipAddress': targetIp }]
      }).select('_id name email avatar lastIp lastLogin lastActiveAt isBanned').limit(10).lean();
      sameIpUsers = ipUsers.filter(x => !userDoc || String(x._id) !== String(userDoc._id));
    } catch (e) { }
  }

  const attrGeoMap = await buildGeoMap([
    targetIp,
    (userDoc && userDoc.lastIp) || '',
    ...probableCandidates.map(c => c.ipAddress || '')
  ]);

  return {
    found: !!matchedEvent,
    matchedBy,
    forensicId: cleanId,
    event: matchedEvent ? {
      forensicId: matchedEvent.forensicId || cleanId,
      toolId: matchedEvent.toolId,
      toolName: matchedEvent.toolName,
      timestamp: matchedEvent.timestamp,
      sessionId: matchedEvent.sessionId,
      ipAddress: matchedEvent.ipAddress || (userDoc && userDoc.lastIp) || '',
      location: (matchedEvent.ipAddress || (userDoc && userDoc.lastIp)) ? (attrGeoMap.get(matchedEvent.ipAddress || userDoc.lastIp) || null) : null,
      deviceType: matchedEvent.deviceType || 'desktop',
      browser: matchedEvent.browser || 'Unknown',
      os: matchedEvent.os || 'Unknown',
      viewport: matchedEvent.viewport || '',
      isAuthenticated: !!matchedEvent.isAuthenticated
    } : null,
    user: userDoc ? Object.assign({}, userDoc, {
      lastLocation: userDoc.lastIp ? (attrGeoMap.get(userDoc.lastIp) || null) : null
    }) : null,
    sameIpUsers: sameIpUsers.map(su => Object.assign({}, su, {
      lastLocation: su.lastIp ? (attrGeoMap.get(su.lastIp) || null) : null
    })),
    probableCandidates: probableCandidates.map(c => Object.assign({}, c, {
      location: c.ipAddress ? (attrGeoMap.get(c.ipAddress) || null) : null
    }))
  };
}

async function computeGuestTrace({ sessionId = '', ipAddress = '' } = {}) {
  const sid = cleanStr(sessionId, 80);
  const ip = cleanStr(ipAddress, 64);
  if (!sid && !ip) return null;

  let sessionEvents = [];
  let ipEvents = [];

  if (isDbConnected()) {
    try {
      if (sid) {
        sessionEvents = await ToolTelemetryEvent.find({ sessionId: sid }).sort({ timestamp: 1 }).limit(500).lean();
      }
      if (ip) {
        ipEvents = await ToolTelemetryEvent.find({ ipAddress: ip }).sort({ timestamp: -1 }).limit(500).lean();
      }
    } catch (e) { }
  }

  if (sessionEvents.length === 0 && ipEvents.length === 0) {
    const all = loadFallbackEvents();
    if (sid) sessionEvents = all.filter(ev => ev.sessionId === sid).slice(-500);
    if (ip) ipEvents = all.filter(ev => String(ev.ipAddress || '') === ip).slice(-500).reverse();
  }

  const effectiveIp = ip || (sessionEvents.find(e => e.ipAddress)?.ipAddress) || '';
  if (!ip && effectiveIp) {
    if (isDbConnected()) {
      try {
        ipEvents = await ToolTelemetryEvent.find({ ipAddress: effectiveIp }).sort({ timestamp: -1 }).limit(500).lean();
      } catch (e) { }
    } else {
      ipEvents = loadFallbackEvents().filter(ev => String(ev.ipAddress || '') === effectiveIp).slice(-500).reverse();
    }
  }

  // Primary event stream (prefer specific sessionId if supplied; otherwise all events for that IP)
  const primaryEvents = sid ? (sessionEvents.length > 0 ? sessionEvents : ipEvents) : ipEvents;
  const sortedAsc = [...primaryEvents].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  const subFeatureCounts = {};
  const forensicSet = new Set();
  let totalActive = 0;
  let totalIdle = 0;
  let completions = 0;
  let downloads = 0;
  let errors = 0;

  for (const ev of sortedAsc) {
    totalActive += (ev.activeDeltaSeconds || 0);
    totalIdle += (ev.idleDeltaSeconds || 0);
    if (ev.eventType === 'complete') completions++;
    if (ev.eventType === 'download') downloads++;
    if (ev.eventType === 'error') errors++;
    if (ev.forensicId) forensicSet.add(ev.forensicId);
    if (ev.subFeature && (ev.eventType === 'feature_use' || ev.eventType === 'complete' || ev.eventType === 'download')) {
      const k = `${BY_ID[ev.toolId]?.shortName || ev.toolName}: ${ev.subFeature}`;
      subFeatureCounts[k] = (subFeatureCounts[k] || 0) + 1;
    }
  }

  const toolBreakdown = summarizeSessionGroups(sortedAsc);
  const firstEv = sortedAsc[0] || {};
  const lastEv = sortedAsc[sortedAsc.length - 1] || {};
  const liveMatch = getLiveSessions().find(ls => (sid && ls.sessionId === sid) || (effectiveIp && ls.ipAddress === effectiveIp)) || null;

  const sameIpSessions = summarizeSessionGroups(ipEvents)
    .filter(s => !sid || s.sessionId !== sid)
    .sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt))
    .slice(0, 20);

  const isForensicContext = forensicSet.size > 0;
  const isMaskedSession = toolBreakdown.length > 0
    ? toolBreakdown.every(t => !!t.ipMasked) && !isForensicContext
    : /\/(24|48)$/.test(effectiveIp);

  // Security Privacy Boundary: cross-linking anonymous guest IPs to registered accounts is strictly restricted to unmasked forensic investigations
  let sameIpUsers = [];
  if (effectiveIp && isForensicContext && !isMaskedSession && isDbConnected()) {
    try {
      sameIpUsers = await User.find({
        $or: [{ lastIp: effectiveIp }, { 'toolUsageHistory.ipAddress': effectiveIp }]
      }).select('_id name email avatar lastIp lastLogin lastActiveAt lastToolUsed isBanned').limit(10).lean();
    } catch (e) { }
  }

  const hasCoords = g => g && toFiniteCoord(g.lat, -90, 90) !== null && toFiniteCoord(g.lon, -180, 180) !== null;
  const storedGeoEv = sortedAsc.find(e => e.geo && isGeoDetailed(e.geo) && hasCoords(e.geo))
    || sortedAsc.find(e => e.geo && hasCoords(e.geo))
    || sortedAsc.find(e => e.geo && isGeoDetailed(e.geo))
    || sortedAsc.find(e => e.geo && (e.geo.label || e.geo.city || e.geo.country));
  let effectiveLocation = storedGeoEv
    ? resolveSessionLocation({ ipAddress: effectiveIp, ipMasked: isMaskedSession, geo: storedGeoEv.geo }, null)
    : null;
  if (liveMatch && liveMatch.location && (!effectiveLocation || (!hasCoords(effectiveLocation) && hasCoords(liveMatch.location)))) {
    effectiveLocation = Object.assign({}, effectiveLocation || {}, liveMatch.location);
  }
  if (effectiveIp && (!effectiveLocation || !isGeoDetailed(effectiveLocation) || (!effectiveLocation.isPrivate && !hasCoords(effectiveLocation))) && !isMaskedSession) {
    const ipGeo = await resolveIpGeo(effectiveIp);
    const hasUsefulIpGeo = Boolean(ipGeo && (ipGeo.isPrivate || ipGeo.city || ipGeo.region || ipGeo.country || ipGeo.countryCode || hasCoords(ipGeo)));
    if (hasUsefulIpGeo) {
      effectiveLocation = ipGeo;
    } else if (!effectiveLocation) {
      effectiveLocation = ipGeo;
    }
  }
  if (effectiveLocation) {
    effectiveLocation = await ensureGeoCoordinates(effectiveLocation);
  }

  // Collect distinct mappable locations seen across events for multi-point trail pins
  const geoPoints = [];
  const seenCoordKeys = new Set();
  const pushGeoPoint = (loc, meta = {}) => {
    if (!loc || loc.isPrivate) return;
    const lat = toFiniteCoord(loc.lat, -90, 90);
    const lon = toFiniteCoord(loc.lon, -180, 180);
    if (lat === null || lon === null) return;
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    if (seenCoordKeys.has(key)) return;
    seenCoordKeys.add(key);
    geoPoints.push(Object.assign({
      lat,
      lon,
      city: loc.city || '',
      region: loc.region || '',
      country: loc.country || '',
      countryCode: loc.countryCode || '',
      isp: loc.isp || '',
      label: loc.label || [loc.city, loc.region, loc.country].filter(Boolean).join(', '),
      geoPrecision: loc.geoPrecision || ''
    }, meta));
  };
  if (effectiveLocation) {
    pushGeoPoint(effectiveLocation, { primary: true, timestamp: lastEv.timestamp || firstEv.timestamp || null, toolName: lastEv.toolName || '' });
  }
  for (const ev of sortedAsc) {
    if (ev.geo && hasCoords(ev.geo)) {
      pushGeoPoint(ev.geo, { primary: false, timestamp: ev.timestamp, toolName: ev.toolName || '' });
    }
    if (geoPoints.length >= 12) break;
  }

  return {
    summary: {
      sessionId: sid || firstEv.sessionId || '',
      ipAddress: effectiveIp,
      ipMasked: isMaskedSession,
      correlationRestricted: !isForensicContext || isMaskedSession,
      location: effectiveLocation,
      firstSeen: firstEv.timestamp || null,
      lastSeen: lastEv.timestamp || null,
      totalActiveSeconds: totalActive,
      totalIdleSeconds: totalIdle,
      totalEvents: sortedAsc.length,
      toolsVisitedCount: new Set(sortedAsc.map(e => e.toolId)).size,
      completions,
      downloads,
      errors,
      deviceType: lastEv.deviceType || firstEv.deviceType || 'desktop',
      browser: lastEv.browser || firstEv.browser || 'Unknown',
      os: lastEv.os || firstEv.os || 'Unknown',
      viewport: lastEv.viewport || firstEv.viewport || '',
      sourceBlog: sortedAsc.find(e => e.sourceBlog)?.sourceBlog || ''
    },
    geoPoints,
    liveSession: liveMatch ? Object.assign({}, liveMatch, { location: effectiveLocation }) : null,
    forensicIds: Array.from(forensicSet),
    topSubFeatures: topCounts(subFeatureCounts, 25),
    toolBreakdown,
    timeline: [...sortedAsc].reverse().slice(0, 100),
    sameIpSessions,
    sameIpUsers
  };
}

module.exports = {
  TOOLS,
  BY_ID,
  resolveToolId,
  isPrivateProxyIp,
  isCloudflareEdgeIp,
  extractClientIp,
  extractRateLimitClientIp,
  parseClientDevice,
  maskIpAddress,
  isPrivacySignalBlocked,
  resolveIpGeo,
  reverseGeocodeCoords,
  forwardGeocodePlace,
  ensureGeoCoordinates,
  getCountryCentroid,
  buildGeoMap,
  sanitizeTelemetryInput,
  recordTelemetryEvent,
  purgeUserTelemetry,
  lookupForensicAttribution,
  computeGuestTrace,
  getConfig,
  updateConfig,
  getRawTelegramOverrides,
  maskTelegramToken,
  invalidateConfigCache,
  buildDefaultConfig,
  DATA_DIR,
  addSseClient,
  broadcastSseEvent,
  getLiveSessions,
  getCoolingEmbers,
  getLiveSessionStats,
  logAdminAudit,
  getAuditLogs,
  computeOverviewAnalytics,
  computeToolAnalytics,
  computeUserDossier,
  fetchEvents,
  loadFallbackEvents,
  isDbConnected,
  toFiniteCoord,
  normalizeCountryName,
  pickCompactGeo,
  summarizeSessionGroups,
  resolveSessionLocation,
  isSitePage,
  formatGuestVisitTelegramPayload,
  notifyGuestVisitTelegram,
  recordServerVisitTelemetry,
  hasRecentlyNotifiedGuest,
  markGuestSessionNotified,
  resetGuestNotificationCache
};
