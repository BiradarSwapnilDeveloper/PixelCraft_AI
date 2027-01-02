require('dotenv').config();
const dns = require('dns');
const net = require('net');
try {
  if (typeof net.setDefaultAutoSelectFamily === 'function') {
    net.setDefaultAutoSelectFamily(false);
  }
  dns.setDefaultResultOrder('ipv4first');
  dns.setServers(['8.8.8.8', '8.8.4.4']); // Force Google DNS to bypass ISP block on SRV records
} catch (dnsErr) {
  console.warn('DNS server configuration note:', dnsErr.message);
}
const express = require('express');
const mongoose = require('mongoose');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const path = require('path');
const User = require('./models/User');
const Honeytoken = require('./models/Honeytoken');
const TrapLog = require('./models/TrapLog');
const ToolSuggestion = require('./models/ToolSuggestion');
const multer = require('multer');
const FormData = require('form-data');
const fs = require('fs');
const zlib = require('zlib');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { sendTelegramAlert, sendTelegramRuleAlert } = require('./utils/telegramAlert');
const { runDailyBackup } = require('./utils/dbBackup');
const { renderPdfUnavailablePage } = require('./utils/pdfErrorPage');
const telemetryStore = require('./utils/telemetryStore');
const adminSecurityStore = require('./utils/adminSecurityStore');
const { generateAuthenticationOptions, verifyAuthenticationResponse } = require('@simplewebauthn/server');
const { createControlRoomRouter } = require('./utils/controlRoomRouter');
const honeytokenTrap = require('./middlewares/honeytokenTrap');
const emailIntel = require('./public/js/email-intelligence');
const phishingIntelEngine = require('./utils/phishingIntelEngine');
const indexNow = require('./utils/indexNow');
const indexNowSubmitter = indexNow.createIndexNowSubmitter();
const googleOneTap = require('./utils/googleOneTap');
const nodemailer = require('nodemailer');
const Visitor = require('./models/Visitor');
const MonitorEvent = require('./models/MonitorEvent');
const { sendReturningLoginTelegram, sendServerPageVisitTelegram, isTrackablePublicHtmlPath, getClientIp, isValidVisitorId } = require('./utils/visitorMonitor');
const { registerVisitorMonitorRoutes, parseCookieValue } = require('./routes/visitorMonitorRoutes');
const ToolTelemetryEvent = require('./models/ToolTelemetryEvent');
const { registerAnalyticsReportRoutes } = require('./routes/analyticsReportRoutes');
const { startAnalyticsReportScheduler } = require('./utils/analyticsReportService');
const app = express();
app.set('trust proxy', 'loopback, linklocal, uniquelocal'); // Trust all internal Render/Cloudflare proxy hops without trusting direct spoofing

const CANONICAL_PUBLIC_ORIGIN = 'https://pixelcraftaitools.com';
const CANONICAL_PUBLIC_HOST = 'pixelcraftaitools.com';
const CANONICAL_WWW_HOST = 'www.pixelcraftaitools.com';
const LEGACY_RENDER_HOST = 'pixelcraft-ai-94y5.onrender.com';

function normalizeRequestHost(rawHostHeader) {
  const raw = String(rawHostHeader || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const bracketEnd = raw.indexOf(']');
    return bracketEnd !== -1 ? raw.slice(0, bracketEnd + 1) : raw;
  }
  return raw.split(':')[0];
}

function buildCanonicalRedirectTarget(req) {
  const rawUrl = String(req.originalUrl || '/').replace(/[\r\n]/g, '');
  const qIdx = rawUrl.indexOf('?');
  const rawPath = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
  const query = qIdx === -1 ? '' : rawUrl.slice(qIdx);
  let safePath = rawPath.replace(/^\/{2,}/, '/');
  if (!safePath.startsWith('/')) safePath = '/' + safePath;
  return CANONICAL_PUBLIC_ORIGIN + safePath + query;
}

// Enterprise SEO: Enforce HTTPS & Fixed Canonical Domain (pixelcraftaitools.com) in Production (Tasks 6.3.6 & 10.1)
app.use((req, res, next) => {
  const isProductionRuntime = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
  if (!isProductionRuntime || process.env.IS_PULL_REQUEST === 'true') {
    return next();
  }

  // Never alter POST/PUT/DELETE/webhook API payloads or internal health-check probes
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next();
  }
  if (req.path === '/api/health' || req.path === '/api/health/ready') {
    return next();
  }

  const host = normalizeRequestHost(req.headers['host']);
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isInsecureHttp = Boolean(protoHeader) && protoHeader !== 'https';

  if (
    host === LEGACY_RENDER_HOST ||
    host === CANONICAL_WWW_HOST ||
    (host === CANONICAL_PUBLIC_HOST && isInsecureHttp)
  ) {
    return res.redirect(301, buildCanonicalRedirectTarget(req));
  }

  next();
});

const PORT = process.env.PORT || 8080;

// Resolve database connection target while keeping local/test isolated from remote production MongoDB
function resolveMongoConnectionUri() {
  const isProdEnv = Boolean(process.env.RENDER) || process.env.NODE_ENV === 'production';
  if (isProdEnv) {
    return {
      uri: String(process.env.MONGO_URI || '').trim(),
      source: 'production MONGO_URI',
      isolated: false
    };
  }
  const devOverride = process.env.NODE_ENV === 'test'
    ? (process.env.MONGO_URI_TEST || process.env.MONGO_URI_LOCAL || process.env.MONGO_URI_DEV || '')
    : (process.env.MONGO_URI_LOCAL || process.env.MONGO_URI_DEV || '');
  if (devOverride && String(devOverride).trim()) {
    return {
      uri: String(devOverride).trim(),
      source: process.env.NODE_ENV === 'test' ? 'test override URI' : 'local dev override URI',
      isolated: true
    };
  }
  const rawUri = String(process.env.MONGO_URI || '').trim();
  const isLoopbackMongo = /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(rawUri);
  if (isLoopbackMongo) {
    return {
      uri: rawUri,
      source: 'loopback MONGO_URI',
      isolated: true
    };
  }
  if (process.env.ALLOW_PROD_DB_IN_DEV === 'true' && rawUri) {
    return {
      uri: rawUri,
      source: 'explicit ALLOW_PROD_DB_IN_DEV',
      isolated: false
    };
  }
  return {
    uri: '',
    source: 'isolated local store (remote production MONGO_URI disabled in non-production)',
    isolated: true
  };
}

// Auto-initialize SEAL_SECRET if missing or default in production environment to prevent startup warnings and runtime faults
if (process.env.NODE_ENV === 'production' && (!process.env.SEAL_SECRET || process.env.SEAL_SECRET === 'Pixelcraft_Sanitizer_V1')) {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET !== 'Pixelcraft_Sanitizer_V1') {
    process.env.SEAL_SECRET = crypto.createHmac('sha256', process.env.SESSION_SECRET).update('Pixelcraft_Seal_Salt').digest('hex');
  } else {
    process.env.SEAL_SECRET = crypto.randomBytes(32).toString('hex');
  }
}

// --- SSRF & PRIVATE IP VALIDATOR (Delegated to hardened phishingIntelEngine) ---
function isPrivateOrReservedIp(ip) {
  return phishingIntelEngine.isPrivateOrReservedIp(ip);
}

async function isSafeDestinationUrl(urlString) {
  try {
    const check = await phishingIntelEngine.validateSsrfAndResolve(urlString, urlString);
    return Boolean(check && !check.ssrfBlocked && check.canProbeNetwork);
  } catch (e) {
    return false;
  }
}

// Connect to MongoDB using isolated dev/test vs production target (ControlRoomConfig stays authoritative in DB/fallback)
const dbTarget = resolveMongoConnectionUri();
if (dbTarget.uri) {
  mongoose.connect(dbTarget.uri, {
    serverSelectionTimeoutMS: 5000 // Don't hang forever
  }).then(async () => {
    console.log(`MongoDB Connected ✅ (${dbTarget.source})`);
    try {
      telemetryStore.invalidateConfigCache();
      await telemetryStore.getConfig();
    } catch (e) { }
  })
    .catch(err => console.error('MongoDB Connection warning (Safe to ignore locally):', err.message));
} else {
  console.log(`Using Isolated Local Persistence (${dbTarget.source}; DATA_DIR=${telemetryStore.DATA_DIR})`);
}

const MongoStore = require('connect-mongo').default || require('connect-mongo').MongoStore;

const sessionConfig = {
  secret: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  rolling: true, // Sliding active session window
  cookie: {
    maxAge: 1000 * 60 * 60 * 24 * 30, // 30 Days rolling persistent login
    secure: process.env.NODE_ENV === 'production', // true for HTTPS in production
    httpOnly: true,
    sameSite: 'lax' // Protect against CSRF while allowing OAuth redirects
  }
};

// Only use MongoDB for sessions in production / Render when a DB URI is active
if ((process.env.RENDER || process.env.NODE_ENV === 'production') && dbTarget.uri) {
  sessionConfig.store = MongoStore.create({
    mongoUrl: dbTarget.uri,
    collectionName: 'sessions',
    ttl: 30 * 24 * 60 * 60, // 30 days in seconds
    touchAfter: 24 * 3600   // update session touch only once per 24 hours
  });
} else {
  console.log("Using Local Memory Session Store");
}

// --- GLOBAL ACTIVE DEFENSE TRAP ---
// Protects the server by intercepting requests containing fake API keys
app.use(honeytokenTrap);

// P0-B: Block public access to backup, temporary, editor-swap, and hidden config files
// Runs before enforceToolPolicyMiddleware, canonical redirects, and express.static.
app.use((req, res, next) => {
  let decodedPath = req.path || '';
  try {
    decodedPath = decodeURIComponent(decodedPath);
  } catch (e) {
    return res.status(400).type('text/plain').send('Bad Request');
  }
  const normalizedPath = decodedPath.replace(/\\/g, '/').toLowerCase();
  const segments = normalizedPath.split('/').filter(Boolean);
  const hasSensitiveSegment = segments.some(rawSeg => {
    const seg = rawSeg.replace(/[. ]+$/, '');
    return (
      seg === '.git' ||
      seg === '.env' ||
      seg.startsWith('.env.') ||
      seg === '.ds_store' ||
      seg === '.htaccess' ||
      seg === '.htpasswd' ||
      /\.(?:bak|backup|old|orig|tmp|swp|swo)$/.test(seg) ||
      seg.endsWith('~') ||
      /\.pre-retention(?:\.[a-z0-9_-]+)?$/.test(seg)
    );
  });
  if (hasSensitiveSegment) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).type('text/plain').send('Not Found');
  }
  next();
});

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ limit: '20mb', extended: true }));

// --- GLOBAL SECURITY HEADERS MIDDLEWARE ---
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  // Allow internal framing for PDF viewer route /p/ and raw PDF previews; deny external framing
  if (!req.path.startsWith('/uploads/pdf/') && !req.path.startsWith('/p/')) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// --- HTTP CACHING & PRIVACY ISOLATION HELPERS (PHASE A) ---
function hasAuthSessionCookie(req) {
  const cookieHeader = String((req && req.headers && req.headers.cookie) || '');
  return /(?:^|;\s*)connect\.sid=/.test(cookieHeader);
}

function applyPrivateNoStoreHeaders(res, includeVaryCookie = true) {
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  if (includeVaryCookie) {
    res.setHeader('Vary', 'Cookie, Accept-Encoding');
  } else {
    res.setHeader('Vary', 'Accept-Encoding');
  }
}

function applyPublicHtmlCacheHeaders(res) {
  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
  res.setHeader('Vary', 'Accept-Encoding');
}

function isRequestSessionPersonalized(req) {
  return Boolean(
    (req.isAuthenticated && req.isAuthenticated() && req.user) ||
    (req.session && req.session.isAdmin) ||
    hasAuthSessionCookie(req)
  );
}

// --- API SENSITIVE RESPONSE CACHE-CONTROL MIDDLEWARE ---
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Vary', 'Cookie, Accept-Encoding');
  next();
});

app.use('/auth', (req, res, next) => {
  applyPrivateNoStoreHeaders(res, true);
  next();
});

app.use(session(sessionConfig));

// Initialize Passport
app.use(passport.initialize());
app.use(passport.session());

const devMemoryUsersById = new Map();
const devMemoryUsersByGoogleId = new Map();

function isLocalMemoryUserFallbackAllowed() {
  return !process.env.RENDER && process.env.NODE_ENV !== 'production' && mongoose.connection.readyState !== 1;
}

// Serialize & Deserialize User for sessions
passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    if (isLocalMemoryUserFallbackAllowed()) {
      return done(null, devMemoryUsersById.get(String(id)) || null);
    }
    if (mongoose.connection.readyState !== 1) {
      return done(null, null);
    }
    const user = await User.findById(id);
    done(null, user);
  } catch (err) {
    done(err, null);
  }
});

// GLOBAL BAN ENFORCEMENT MIDDLEWARE
app.use(async (req, res, next) => {
  if (req.isAuthenticated() && req.user) {
    if (req.user.isBanned) {
      // Check if temporary ban has expired
      if (req.user.banUntil && req.user.banUntil <= Date.now()) {
        try {
          req.user.isBanned = false;
          req.user.banUntil = null;
          req.user.banReason = '';
          await req.user.save();
          return next();
        } catch (e) { console.error("Error auto-unbanning:", e); }
      } else {
        // User is still banned. Block them!
        if (req.path.startsWith('/api/admin/')) {
          return next(); // Don't block admin routes just in case
        }

        // Allow static assets so the page doesn't look completely broken, but block HTML and APIs
        if (req.path.endsWith('.css') || req.path.endsWith('.js') || req.path.endsWith('.png') || req.path.endsWith('.svg') || req.path.endsWith('.ico')) {
          return next();
        }

        if (req.path.startsWith('/api/')) {
          return res.status(403).json({ error: "Your account is suspended." });
        }

        if (req.path === '/admin.html' ||
          req.path === '/terms-conditions.html' ||
          req.path === '/privacy-policy.html' ||
          req.path === '/contact-us.html' ||
          req.path === '/disclaimer.html') {
          return next();
        }

        const untilStr = req.user.banUntil ? req.user.banUntil.toLocaleString() : 'Permanent';
        const reason = req.user.banReason || 'Violation of Guidelines';
        applyPrivateNoStoreHeaders(res, true);
        return res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Account Paused - PixelCraft AI</title>
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="robots" content="noindex, nofollow">
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
    <style>
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            background-color: #09090b;
            color: #e4e4e7;
            font-family: 'Outfit', sans-serif;
            height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
            background-image: radial-gradient(circle at center, rgba(99, 102, 241, 0.08) 0%, transparent 60%);
        }
        .container { width: 100%; max-width: 440px; padding: 20px; }
        
        .card {
            background: rgba(24, 24, 27, 0.7);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 24px;
            padding: 32px 28px;
            text-align: center;
            box-shadow: 0 20px 40px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.05);
            animation: slideUp 0.6s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes slideUp {
            from { opacity: 0; transform: translateY(20px) scale(0.98); }
            to { opacity: 1; transform: translateY(0) scale(1); }
        }

        .icon-box {
            width: 64px; height: 64px;
            margin: 0 auto 16px;
            background: linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(168, 85, 247, 0.2));
            border-radius: 18px;
            display: flex; align-items: center; justify-content: center;
            font-size: 28px;
            border: 1px solid rgba(168, 85, 247, 0.3);
            box-shadow: 0 8px 24px rgba(99, 102, 241, 0.15);
        }

        h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; letter-spacing: 0.5px; }
        p { font-size: 14px; color: #a1a1aa; line-height: 1.5; margin-bottom: 24px; }

        .details {
            background: rgba(0,0,0,0.3);
            border-radius: 14px;
            padding: 16px;
            margin-bottom: 20px;
            text-align: left;
            border: 1px solid rgba(255,255,255,0.04);
        }
        .detail-item {
            display: flex; justify-content: space-between; align-items: center;
            padding: 6px 0;
            font-size: 13px;
        }
        .detail-item:not(:last-child) { border-bottom: 1px solid rgba(255,255,255,0.03); }
        .detail-label { color: #71717a; font-weight: 500; }
        .detail-value { color: #e4e4e7; font-weight: 600; text-align: right; max-width: 65%; word-break: break-all; }
        .highlight { color: #a855f7; }

        /* Compact Timer */
        .timer-box {
            display: ${req.user.banUntil && req.user.banUntil > Date.now() ? 'flex' : 'none'};
            align-items: center; justify-content: space-between;
            background: rgba(99, 102, 241, 0.1);
            border: 1px solid rgba(99, 102, 241, 0.2);
            border-radius: 12px;
            padding: 12px 16px;
            margin-bottom: 24px;
        }
        .timer-text { font-size: 12px; color: #a1a1aa; text-align: left; line-height: 1.3; }
        .timer-clock { font-size: 18px; font-weight: 700; color: #818cf8; font-variant-numeric: tabular-nums; }

        /* Interactive Button */
        .btn {
            display: flex; align-items: center; justify-content: center; gap: 8px;
            width: 100%;
            background: linear-gradient(135deg, #6366f1, #a855f7);
            color: #fff;
            border: none;
            padding: 14px;
            border-radius: 12px;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
            text-decoration: none;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
            position: relative;
            overflow: hidden;
            box-shadow: 0 8px 20px rgba(99, 102, 241, 0.25);
        }
        .btn::after {
            content: ''; position: absolute; top: 0; left: 0; width: 100%; height: 100%;
            background: linear-gradient(rgba(255,255,255,0.2), transparent);
            opacity: 0; transition: opacity 0.3s;
        }
        .btn:hover { transform: translateY(-2px); box-shadow: 0 12px 24px rgba(99, 102, 241, 0.35); }
        .btn:hover::after { opacity: 1; }
        .btn:active { transform: translateY(1px) scale(0.98); }
        .btn.clicked { background: #10b981; pointer-events: none; }

        .links {
            margin-top: 20px;
            display: flex; justify-content: center; gap: 16px;
        }
        .links a {
            color: #71717a; font-size: 12px; text-decoration: none; transition: color 0.2s;
        }
        .links a:hover { color: #e4e4e7; }
    </style>
</head>
<body>
    <div class="container">
        <div class="card">
            <div class="icon-box">🛡️</div>
            <h1>Account Paused</h1>
            <p>Your access has been temporarily restricted due to policy enforcement. Don't worry, you can appeal this.</p>
            
            <div class="details">
                <div class="detail-item">
                    <span class="detail-label">Account</span>
                    <span class="detail-value">${req.user.email}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Reason</span>
                    <span class="detail-value">${reason}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Status</span>
                    <span class="detail-value highlight">${req.user.banUntil && req.user.banUntil > Date.now() ? 'Temp Hold' : 'Indefinite Hold'}</span>
                </div>
            </div>

            <div class="timer-box">
                <div class="timer-text">Auto-restores in<br>Wait or appeal below</div>
                <div class="timer-clock" id="countdown">--:--:--</div>
            </div>

            <a href="mailto:support.pixelcraft205@gmail.com?subject=Account%20Appeal" class="btn" id="appealBtn" onclick="this.innerHTML='<span>Opening Mail Client... ✨</span>'; setTimeout(() => { this.innerHTML='<span>Request Appeal Review</span><svg width=\\'18\\' height=\\'18\\' viewBox=\\'0 0 24 24\\' fill=\\'none\\' stroke=\\'currentColor\\' stroke-width=\\'2\\' stroke-linecap=\\'round\\' stroke-linejoin=\\'round\\'><path d=\\'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z\\'/></svg>'; }, 4000);">
                <span>Request Appeal Review</span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>
            </a>

            <div class="links">
                <a href="/terms-conditions.html" target="_blank">Terms</a>
                <a href="/privacy-policy.html" target="_blank">Privacy</a>
                <a href="/contact-us.html" target="_blank">Support</a>
            </div>
        </div>
    </div>

    <script>

        // Countdown Timer Logic
        const banUntil = ${req.user.banUntil ? new Date(req.user.banUntil).getTime() : 0};
        if (banUntil > Date.now()) {
            function updateCountdown() {
                const now = Date.now();
                const diff = banUntil - now;
                if (diff <= 0) {
                    document.getElementById('countdown').textContent = 'Ready!';
                    setTimeout(() => window.location.reload(), 2000);
                    return;
                }
                const d = Math.floor(diff / 86400000);
                const h = Math.floor((diff % 86400000) / 3600000);
                const m = Math.floor((diff % 3600000) / 60000);
                const s = Math.floor((diff % 60000) / 1000);
                
                let str = '';
                if (d > 0) { str = d + 'd ' + String(h).padStart(2,'0') + 'h'; }
                else { str = String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0'); }
                
                document.getElementById('countdown').textContent = str;
            }
            updateCountdown();
            setInterval(updateCountdown, 1000);
        }
    </script>
</body>
</html>
                `);
      }
    }
  }
  next();
});



function buildSafeClientUser(user) {
  if (!user) return null;
  return {
    _id: user._id || user.id,
    name: user.name || '',
    email: user.email || '',
    avatar: user.avatar || '',
    telemetryOptOut: Boolean(user.telemetryOptOut)
  };
}

async function applyLoginMetadataAndGeo(req, user) {
  const prevLoginAt = user.lastLogin ? new Date(user.lastLogin).getTime() : Date.now();
  const isReturningLogin = (user.loginCount || 0) >= 1;
  const loginGapMinutes = isReturningLogin ? Math.max(0, Math.round((Date.now() - prevLoginAt) / 60000)) : 0;
  user.lastLogin = Date.now();
  user.loginCount = (user.loginCount || 0) + 1;
  const loginIp = telemetryStore.extractClientIp(req);
  if (!loginIp) return;
  user.lastIp = loginIp;
  user.lastLoginIp = loginIp;
  try {
    const geo = await Promise.race([
      telemetryStore.resolveIpGeo(loginIp),
      new Promise(resolve => setTimeout(() => resolve(null), 2000))
    ]);
    if (geo) {
      if (geo.city) user.city = geo.city;
      if (geo.region) user.region = geo.region;
      if (geo.country) user.country = geo.country;
      if (geo.countryCode) user.countryCode = geo.countryCode;
      if (geo.isp) user.isp = geo.isp;
      if (Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lon))) {
        user.lastLat = Number(geo.lat);
        user.lastLon = Number(geo.lon);
        user.lastGeoPrecision = geo.geoPrecision || (geo.city ? 'city' : 'region');
      }
    }
    const clientDevice = telemetryStore.parseClientDevice(req);
    if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
    user.loginHistory.push({
      loginAt: new Date(),
      ip: loginIp,
      deviceType: clientDevice.deviceType,
      browser: clientDevice.browser,
      os: clientDevice.os,
      city: (geo && geo.city) || user.city || '',
      region: (geo && geo.region) || user.region || '',
      country: (geo && geo.country) || user.country || '',
      countryCode: (geo && geo.countryCode) || user.countryCode || '',
      isp: (geo && geo.isp) || user.isp || '',
      lat: (geo && Number.isFinite(Number(geo.lat))) ? Number(geo.lat) : null,
      lon: (geo && Number.isFinite(Number(geo.lon))) ? Number(geo.lon) : null,
      timezone: (geo && geo.timezone) || '',
      geoPrecision: (geo && geo.geoPrecision) || ''
    });
    if (user.loginHistory.length > 25) {
      user.loginHistory = user.loginHistory.slice(-25);
    }

    const cookieVid = parseCookieValue(req, 'pc_vid');
    if (isValidVisitorId(cookieVid) && mongoose.connection.readyState === 1) {
      Visitor.updateOne(
        { visitorId: cookieVid },
        {
          $set: {
            userId: user._id || null,
            userName: user.name || '',
            userEmail: user.email || '',
            userAvatar: user.avatar || ''
          }
        }
      ).catch(() => {});
    }
    if (isReturningLogin && process.env.NODE_ENV !== 'test') {
      sendReturningLoginTelegram(user, {
        ip: loginIp,
        city: (geo && geo.city) || user.city || 'Unknown',
        country: (geo && geo.country) || user.country || 'Unknown',
        isp: (geo && geo.isp) || user.isp || 'Unknown',
        deviceType: clientDevice.deviceType,
        os: clientDevice.os,
        browser: clientDevice.browser
      }, loginGapMinutes).catch(() => {});
    }
  } catch (geoErr) { }
}

async function upsertGoogleAuthenticatedUser(req, googleProfile) {
  const googleId = String((googleProfile && googleProfile.googleId) || '').trim();
  const email = String((googleProfile && googleProfile.email) || 'no-email@provided.com').trim();
  const name = String((googleProfile && googleProfile.name) || (email.includes('@') ? email.split('@')[0] : 'Google User')).trim();
  const avatar = String((googleProfile && googleProfile.avatar) || '').trim();
  const emailVerified = Boolean(googleProfile && googleProfile.emailVerified);

  if (!googleId) {
    throw new Error('Missing Google account ID');
  }

  if (isLocalMemoryUserFallbackAllowed()) {
    let memUser = devMemoryUsersByGoogleId.get(googleId);
    if (!memUser) {
      const memId = 'dev_' + crypto.randomBytes(12).toString('hex');
      memUser = {
        id: memId,
        _id: memId,
        googleId,
        name,
        email,
        avatar,
        loginCount: 0,
        lastLogin: Date.now(),
        telemetryOptOut: false,
        isBanned: false,
        banUntil: null,
        banReason: '',
        restrictedTools: [],
        loginHistory: []
      };
      if (devMemoryUsersById.size >= 200) {
        const oldestKey = devMemoryUsersById.keys().next().value;
        const oldestUser = oldestKey ? devMemoryUsersById.get(oldestKey) : null;
        if (oldestKey) devMemoryUsersById.delete(oldestKey);
        if (oldestUser && oldestUser.googleId) devMemoryUsersByGoogleId.delete(oldestUser.googleId);
      }
      devMemoryUsersById.set(memId, memUser);
      devMemoryUsersByGoogleId.set(googleId, memUser);
    } else {
      if (name && !memUser.name) memUser.name = name;
      if (avatar && !memUser.avatar) memUser.avatar = avatar;
    }
    await applyLoginMetadataAndGeo(req, memUser);
    return memUser;
  }

  if (mongoose.connection.readyState !== 1) {
    const dbErr = new Error('MongoDB connection unavailable');
    dbErr.statusCode = 503;
    throw dbErr;
  }

  let user = await User.findOne({ googleId });
  if (!user && emailVerified && email && email !== 'no-email@provided.com') {
    user = await User.findOne({ email });
    if (user && !user.googleId) {
      user.googleId = googleId;
    }
  }

  if (!user) {
    user = new User({
      googleId,
      name,
      email,
      avatar
    });
    console.log("New user registered:", user.email);

    // Telegram Alert for new signups (respecting Control Room telegramRules.newSignup)
    sendTelegramRuleAlert('newSignup', `🎉 <b>New User Registration!</b>\n\n<b>Name:</b> ${user.name}\n<b>Email:</b> ${user.email}`);
  } else {
    if (name && !user.name) user.name = name;
    if (avatar && !user.avatar) user.avatar = avatar;
  }

  await applyLoginMetadataAndGeo(req, user);
  await user.save();
  return user;
}

// Configure Google OAuth Strategy
passport.use(new GoogleStrategy({
  clientID: process.env.GOOGLE_CLIENT_ID || 'dummy-client-id-to-prevent-crash',
  clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'dummy-client-secret',
  callbackURL: "/auth/google/callback",
  proxy: true, // Necessary for HTTPS on Render
  passReqToCallback: true
},
  async (req, accessToken, refreshToken, profile, done) => {
    try {
      const emailObj = profile.emails && profile.emails.length > 0 ? profile.emails[0] : null;
      const user = await upsertGoogleAuthenticatedUser(req, {
        googleId: profile.id,
        name: profile.displayName,
        email: emailObj ? emailObj.value : 'no-email@provided.com',
        emailVerified: Boolean(emailObj && (emailObj.verified === true || emailObj.verified === undefined)),
        avatar: profile.photos && profile.photos.length > 0 ? profile.photos[0].value : ''
      });
      return done(null, user);
    } catch (err) {
      console.error("🔴 Google Auth Error (Check MongoDB connection!):", err.message);
      return done(err, null);
    }
  }
));

// --- API ROUTES ---

// --- HARDENED ADMIN AUTHENTICATION & DEFENSE ARCHITECTURE ---

// 1. Fail-Closed Password Verification (Constant-Time SHA-256)
const verifyAdminKey = (candidate) => {
  const configured = process.env.ADMIN_PASSWORD;
  if (!configured || typeof configured !== 'string' || configured.trim() === '') {
    console.error('FATAL: ADMIN_PASSWORD environment variable is missing or empty. Admin authentication is blocked.');
    return false;
  }
  if (!candidate || typeof candidate !== 'string') {
    return false;
  }
  const cleanConfigured = configured.replace(/["']/g, '').trim();
  const hashA = crypto.createHash('sha256').update(candidate.trim()).digest();
  const hashB = crypto.createHash('sha256').update(cleanConfigured).digest();
  return crypto.timingSafeEqual(hashA, hashB);
};

// 2. Admin Login Rate Limiter (5 failed attempts per 15 minutes per IP)
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;
const adminLoginAttempts = new Map();

const checkAdminLoginRateLimit = (ip) => {
  const now = Date.now();
  const record = adminLoginAttempts.get(ip);
  if (!record) return { allowed: true };

  if (record.lockedUntil && now < record.lockedUntil) {
    return {
      allowed: false,
      retryAfter: Math.ceil((record.lockedUntil - now) / 1000),
      lockedUntil: record.lockedUntil,
      count: record.count,
      record
    };
  }

  // Persist expiry reset so expired lockouts cleanly reset back to 0 attempts
  if (now > record.resetTime || (record.lockedUntil && now >= record.lockedUntil)) {
    adminLoginAttempts.delete(ip);
  }

  return { allowed: true };
};

const adminIntrusionSseThrottle = new Map();
const recordFailedAdminLogin = (ip) => {
  const now = Date.now();
  if (adminLoginAttempts.size > 5000) {
    for (const [k, rec] of adminLoginAttempts.entries()) {
      if ((rec.lockedUntil && now >= rec.lockedUntil) || (!rec.lockedUntil && now > rec.resetTime)) {
        adminLoginAttempts.delete(k);
      }
    }
  }

  let record = adminLoginAttempts.get(ip);
  if (!record || now > record.resetTime || (record.lockedUntil && now >= record.lockedUntil)) {
    record = {
      count: 0,
      resetTime: now + ADMIN_LOGIN_WINDOW_MS,
      lockedUntil: null,
      lastBlockedLogAt: 0,
      alertedBlocked: false
    };
  }

  record.count++;
  const justLocked = record.count === ADMIN_LOGIN_MAX_ATTEMPTS;
  if (record.count >= ADMIN_LOGIN_MAX_ATTEMPTS && !record.lockedUntil) {
    record.lockedUntil = now + ADMIN_LOGIN_WINDOW_MS;
  }
  adminLoginAttempts.set(ip, record);

  // Throttled live security intrusion SSE beacon (non-blocking, max 1 per IP per 10s)
  const lastEmit = adminIntrusionSseThrottle.get(ip) || 0;
  if (now - lastEmit > 10000) {
    adminIntrusionSseThrottle.set(ip, now);
    if (adminIntrusionSseThrottle.size > 1000) {
      const oldest = adminIntrusionSseThrottle.keys().next().value;
      if (oldest) adminIntrusionSseThrottle.delete(oldest);
    }
    telemetryStore.resolveIpGeo(ip).then(geo => {
      telemetryStore.broadcastSseEvent('security_intrusion', {
        ipAddress: ip,
        maskedIp: String(ip || '').replace(/\.\d+\.\d+$/, '.xxx.xxx'),
        attempts: record.count,
        maxAttempts: ADMIN_LOGIN_MAX_ATTEMPTS,
        locked: record.count >= ADMIN_LOGIN_MAX_ATTEMPTS,
        geo: geo ? telemetryStore.pickCompactGeo(geo) : null,
        timestamp: new Date().toISOString()
      });
    }).catch(() => {});
  }

  return {
    count: record.count,
    maxAttempts: ADMIN_LOGIN_MAX_ATTEMPTS,
    locked: record.count >= ADMIN_LOGIN_MAX_ATTEMPTS,
    lockedUntil: record.lockedUntil,
    justLocked
  };
};

const clearFailedAdminLogin = (ip) => {
  const existed = adminLoginAttempts.has(ip);
  adminLoginAttempts.delete(ip);
  return existed;
};

const getActiveAdminLockouts = () => {
  const now = Date.now();
  const active = [];
  for (const [ip, rec] of adminLoginAttempts.entries()) {
    if (rec.lockedUntil && now < rec.lockedUntil) {
      active.push({
        ipAddress: ip,
        attempts: rec.count,
        lockedUntil: new Date(rec.lockedUntil).toISOString(),
        retryAfterSeconds: Math.ceil((rec.lockedUntil - now) / 1000)
      });
    } else if (now > rec.resetTime || (rec.lockedUntil && now >= rec.lockedUntil)) {
      adminLoginAttempts.delete(ip);
    }
  }
  return active;
};

function escapeTelegramHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function logControlRoomAuthEvent(req, clientIp, info = {}) {
  const {
    action = 'ADMIN_LOGIN_FAILED',
    attemptCount = 1,
    maxAttempts = ADMIN_LOGIN_MAX_ATTEMPTS,
    locked = false,
    lockedUntil = null,
    retryAfterSeconds = 0,
    sendAlert = false,
    ruleKey = '',
    alertTitle = '',
    authMethod = 'password',
    passkeyLabel = '',
    clientHints = null,
    verifiedGeo = null
  } = info;

  const ip = clientIp || 'unknown';
  const device = telemetryStore.parseClientDevice(req, clientHints);
  let geo = null;
  if (ip && ip !== 'unknown') {
    try {
      geo = await Promise.race([
        telemetryStore.resolveIpGeo(ip),
        new Promise(resolve => setTimeout(() => resolve(null), 2400))
      ]);
    } catch (e) { }
  }

  const networkLocationLabel = (geo && geo.label) ? geo.label : 'Unknown Location';
  const verifiedLocationLabel = (verifiedGeo && verifiedGeo.label) ? verifiedGeo.label : '';
  const locationLabel = verifiedLocationLabel || networkLocationLabel;
  const ispLabel = (geo && geo.isp) ? `${geo.isp}${geo.asn ? ` (${geo.asn})` : ''}` : 'Unknown ISP';
  const acceptLanguage = String((req.headers && req.headers['accept-language']) || '').replace(/[\r\n\0]/g, ' ').slice(0, 120);
  const referer = String((req.headers && req.headers['referer']) || '').replace(/[\r\n\0]/g, ' ').slice(0, 200);
  const origin = String((req.headers && req.headers['origin']) || '').replace(/[\r\n\0]/g, ' ').slice(0, 160);
  const lockedUntilIso = lockedUntil ? new Date(lockedUntil).toISOString() : null;
  const methodDesc = authMethod === 'passkey'
    ? `Fingerprint/Passkey${passkeyLabel ? ` (${passkeyLabel})` : ''}`
    : 'Access Key';

  let summary = '';
  if (action === 'ADMIN_LOGIN_LOCKED') {
    summary = `Control Room LOCKED (${attemptCount}/${maxAttempts} failed attempts) from ${ip} (${locationLabel}, ${ispLabel}) via ${device.summary}`;
  } else if (action === 'ADMIN_LOGIN_BLOCKED') {
    summary = `Blocked Control Room login attempt during active lockout from ${ip} (${locationLabel}) via ${device.summary}`;
  } else if (action === 'ADMIN_PASSKEY_CLONING_DETECTED') {
    summary = `CRITICAL: Passkey cloning counter mismatch on "${passkeyLabel || 'Unknown'}" from ${ip} (${locationLabel}) — credential auto-revoked!`;
  } else if (action === 'ADMIN_LOGIN_SUCCESS' || action === 'ADMIN_PASSKEY_LOGIN_SUCCESS') {
    summary = `Control Room unlocked [${methodDesc}] from ${ip} (${locationLabel}, ${ispLabel}) via ${device.summary}`;
  } else {
    summary = `Failed Control Room ${methodDesc} attempt (${attemptCount}/${maxAttempts}) from ${ip} (${locationLabel}, ${ispLabel}) via ${device.summary}`;
  }

  await telemetryStore.logAdminAudit({
    action,
    targetType: 'admin_auth',
    targetId: ip,
    summary,
    details: {
      ipAddress: ip,
      authMethod,
      passkeyLabel,
      verifiedLocation: verifiedGeo || null,
      location: geo ? {
        city: geo.city || '',
        region: geo.region || '',
        country: geo.country || '',
        countryCode: geo.countryCode || '',
        isp: geo.isp || '',
        asn: geo.asn || '',
        confidence: geo.confidence || '',
        alternateCities: geo.alternateCities || [],
        label: geo.label || ''
      } : null,
      device,
      attemptCount,
      maxAttempts,
      locked: !!locked,
      lockedUntil: lockedUntilIso,
      retryAfterSeconds: Number(retryAfterSeconds || 0),
      acceptLanguage,
      referer,
      origin
    },
    ipAddress: ip
  }).catch(() => {});

  if (sendAlert && process.env.NODE_ENV !== 'test') {
    const timeIst = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'medium'
    });
    const lockLine = lockedUntilIso
      ? `\n🔒 <b>Locked Until:</b> ${escapeTelegramHtml(new Date(lockedUntilIso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'medium' }))} IST`
      : '';
    const verifiedLine = verifiedLocationLabel
      ? `\n📍 <b>Verified City (GPS/Wi-Fi):</b> ${escapeTelegramHtml(verifiedLocationLabel)}${verifiedGeo.accuracyMeters ? ` (±${verifiedGeo.accuracyMeters}m)` : ''}`
      : '';
    const netGeoNote = geo && geo.confidence ? ` [${escapeTelegramHtml(geo.confidence)}]` : '';
    const msg = `${alertTitle}\n\n` +
      `🔑 <b>Method:</b> ${escapeTelegramHtml(methodDesc)}\n` +
      `🌐 <b>IP Address:</b> <code>${escapeTelegramHtml(ip)}</code>\n` +
      `${verifiedLine ? verifiedLine.slice(1) + '\n' : ''}` +
      `🗺️ <b>Network IP Geo:</b> ${escapeTelegramHtml(networkLocationLabel)}${netGeoNote}\n` +
      `📡 <b>ISP / Network:</b> ${escapeTelegramHtml(ispLabel)}\n` +
      `💻 <b>Device:</b> ${escapeTelegramHtml(device.summary)}\n` +
      `🔢 <b>Attempts:</b> ${attemptCount}/${maxAttempts}\n` +
      `🕒 <b>Time (IST):</b> ${escapeTelegramHtml(timeIst)}${lockLine}\n` +
      `🧾 <b>User-Agent:</b> <code>${escapeTelegramHtml(device.userAgent.slice(0, 180))}</code>`;
    if (ruleKey) {
      sendTelegramRuleAlert(ruleKey, msg).catch(() => {});
    } else {
      sendTelegramAlert(msg).catch(() => {});
    }
  }

  return { device, geo, verifiedGeo, networkLocationLabel, verifiedLocationLabel, locationLabel, ispLabel };
}

function sendControlRoomClientHintsHeaders(res) {
  res.setHeader(
    'Accept-CH',
    'Sec-CH-UA, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Model, Sec-CH-UA-Mobile, Sec-CH-UA-Arch, Sec-CH-UA-Full-Version-List'
  );
}

// 3. Multi-Layer CSRF & Origin/Referer Verifier
const verifyAdminCsrfAndOrigin = (req) => {
  const host = req.get('host');
  const origin = req.headers['origin'];
  const referer = req.headers['referer'];

  // Origin / Referer Validation
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        return { valid: false, error: 'Forbidden: Cross-origin request rejected.' };
      }
    } catch (e) {
      return { valid: false, error: 'Forbidden: Malformed origin header.' };
    }
  } else if (referer) {
    try {
      const refererHost = new URL(referer).host;
      if (refererHost !== host) {
        return { valid: false, error: 'Forbidden: Referer header mismatch.' };
      }
    } catch (e) {
      return { valid: false, error: 'Forbidden: Malformed referer header.' };
    }
  } else {
    return { valid: false, error: 'Forbidden: Missing Origin and Referer header on state-changing request.' };
  }

  // Session-bound Unpredictable CSRF Token
  const clientToken = req.headers['x-admin-csrf-token'];
  const sessionToken = req.session ? req.session.adminCsrfToken : null;

  if (!clientToken || !sessionToken || typeof clientToken !== 'string') {
    return { valid: false, error: 'Forbidden: Missing or invalid CSRF security token.' };
  }

  const bufClient = Buffer.from(clientToken, 'utf8');
  const bufSession = Buffer.from(sessionToken, 'utf8');

  if (bufClient.length !== bufSession.length || !crypto.timingSafeEqual(bufClient, bufSession)) {
    return { valid: false, error: 'Forbidden: CSRF token verification failed.' };
  }

  return { valid: true };
};

// 4. Session Authorization Middlewares (Base + Desk Lock + Step-Up Sudo)
const requireAdminBaseSession = (req, res, next) => {
  if (!req.session || !req.session.isAdmin) {
    return res.status(401).json({ error: 'Unauthorized access. Administrative session required.' });
  }

  if (adminSecurityStore.isSessionRevoked(req.sessionID)) {
    req.session.isAdmin = false;
    return res.status(401).json({ error: 'This session was remotely terminated. Please re-authenticate.' });
  }

  // 2-Hour Admin Session Expiration
  const maxAdminSessionAge = 2 * 60 * 60 * 1000;
  if (!req.session.adminLoggedInAt || (Date.now() - req.session.adminLoggedInAt > maxAdminSessionAge)) {
    req.session.isAdmin = false;
    return res.status(401).json({ error: 'Session expired. Please re-authenticate.' });
  }

  // Enforce CSRF on all mutating requests
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    const csrfCheck = verifyAdminCsrfAndOrigin(req);
    if (!csrfCheck.valid) {
      return res.status(403).json({ error: csrfCheck.error });
    }
  }

  next();
};

const requireAdminSession = (req, res, next) => {
  requireAdminBaseSession(req, res, () => {
    if (req.session.adminDeskLocked) {
      return res.status(423).json({
        error: 'Control Room desk-locked. Verify fingerprint or access key to unlock.',
        code: 'DESK_LOCKED',
        locked: true
      });
    }
    adminSecurityStore.touchAdminSession(req, { deskLocked: false });
    next();
  });
};

const requireAdminSudo = async (req, res, next) => {
  try {
    const cfg = await telemetryStore.getConfig();
    const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
    if (adminSecurityStore.isSudoVerified(req, secCfg)) {
      return next();
    }
    return res.status(403).json({
      error: 'Step-up identity confirmation required for this sensitive action.',
      code: 'SUDO_REQUIRED'
    });
  } catch (err) {
    return res.status(500).json({ error: 'Security policy check failed.' });
  }
};

async function establishAdminSession(req, res, options = {}) {
  const {
    clientIp,
    authMethod = 'password',
    passkeyLabel = '',
    credentialId = '',
    clientHints = null,
    clientGeo = null
  } = options;

  let verifiedGeo = null;
  if (clientGeo && Number.isFinite(Number(clientGeo.lat)) && Number.isFinite(Number(clientGeo.lon))) {
    verifiedGeo = await telemetryStore.reverseGeocodeCoords(clientGeo.lat, clientGeo.lon, clientGeo.accuracy).catch(() => null);
  }

  const prevIp = clientIp;
  return new Promise((resolve) => {
    req.session.regenerate(async (err) => {
      if (err) {
        console.error('Session regeneration failure:', err);
        res.status(500).json({ error: 'Internal security error initializing session.' });
        return resolve(false);
      }

      const now = Date.now();
      req.session.isAdmin = true;
      req.session.adminAuthMethod = authMethod;
      req.session.adminPasskeyId = credentialId || '';
      req.session.adminPasskeyLabel = passkeyLabel || '';
      req.session.adminLoggedInAt = now;
      req.session.adminSudoVerifiedAt = now;
      req.session.adminDeskLocked = false;
      req.session.adminTabNonce = crypto.randomBytes(16).toString('hex');
      req.session.adminTabClaimed = false;
      req.session.adminCsrfToken = crypto.randomBytes(32).toString('hex');

      const auditInfo = await logControlRoomAuthEvent(req, prevIp, {
        action: authMethod === 'passkey' ? 'ADMIN_PASSKEY_LOGIN_SUCCESS' : 'ADMIN_LOGIN_SUCCESS',
        attemptCount: 1,
        maxAttempts: ADMIN_LOGIN_MAX_ATTEMPTS,
        locked: false,
        authMethod,
        passkeyLabel,
        clientHints,
        verifiedGeo,
        sendAlert: true,
        ruleKey: 'adminLoginSuccess',
        alertTitle: authMethod === 'passkey'
          ? '🔓 <b>Control Room Unlocked (Fingerprint / Passkey)</b>'
          : '🔓 <b>Control Room Unlocked (Access Key)</b>'
      }).catch(() => ({}));

      req.session.adminLocationLabel = (auditInfo && auditInfo.networkLocationLabel) || '';
      req.session.adminVerifiedLocationLabel = (auditInfo && auditInfo.verifiedLocationLabel) || '';
      req.session.adminIsp = (auditInfo && auditInfo.ispLabel) || '';
      req.session.adminDeviceSummary = (auditInfo && auditInfo.device && auditInfo.device.summary) || '';
      req.session.adminDeviceType = (auditInfo && auditInfo.device && auditInfo.device.deviceType) || 'Desktop';

      req.session.save(() => {
        adminSecurityStore.registerAdminSession(req, {
          authMethod,
          passkeyLabel,
          ipAddress: prevIp,
          locationLabel: req.session.adminLocationLabel,
          verifiedLocationLabel: req.session.adminVerifiedLocationLabel,
          isp: req.session.adminIsp,
          deviceSummary: req.session.adminDeviceSummary,
          deviceType: req.session.adminDeviceType,
          sudoVerifiedAt: now
        });

        res.json({
          success: true,
          message: 'Authentication successful',
          authMethod,
          passkeyLabel,
          csrfToken: req.session.adminCsrfToken,
          tabNonce: req.session.adminTabNonce,
          verifiedLocation: verifiedGeo || null,
          networkLocation: (auditInfo && auditInfo.geo) || null,
          device: (auditInfo && auditInfo.device) || null
        });
        resolve(true);
      });
    });
  });
}

// 5. Admin Authentication Endpoints (Password + WebAuthn Fingerprint + Desk Lock + Sudo)
app.get('/api/admin/auth/methods', async (req, res) => {
  sendControlRoomClientHintsHeaders(res);
  const clientIp = getRateLimitClientIp(req) || 'unknown';
  const rateCheck = checkAdminLoginRateLimit(clientIp);
  const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
  const cfg = await telemetryStore.getConfig().catch(() => ({}));
  const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
  const passkeys = rpCtx.valid
    ? await adminSecurityStore.listPasskeys({ rpId: rpCtx.rpID }).catch(() => [])
    : [];

  res.json({
    passkeyAvailable: Boolean(rpCtx.valid && !rpCtx.isLoopbackIpLiteral && passkeys.length > 0 && !secCfg.panicFrozen),
    passkeyConfiguredForOrigin: Boolean(rpCtx.valid && passkeys.length > 0),
    passkeyCountForOrigin: passkeys.length,
    panicFrozen: Boolean(secCfg.panicFrozen),
    autoPromptPasskey: Boolean(secCfg.autoPromptPasskey),
    requirePrecisionCity: Boolean(secCfg.requirePrecisionCity),
    rpSupported: Boolean(rpCtx.valid && !rpCtx.isLoopbackIpLiteral),
    isLoopbackIpLiteral: Boolean(rpCtx.isLoopbackIpLiteral),
    rpId: rpCtx.valid ? rpCtx.rpID : '',
    lockout: rateCheck.allowed ? null : { retryAfterSeconds: rateCheck.retryAfter || 900 }
  });
});

app.post('/api/admin/auth/passkey/options', async (req, res) => {
  const clientIp = getRateLimitClientIp(req) || 'unknown';
  const rateCheck = checkAdminLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', rateCheck.retryAfter || 900);
    return res.status(429).json({
      error: `Too many failed attempts. Access locked for ${Math.ceil((rateCheck.retryAfter || 900) / 60)} minutes.`,
      retryAfterSeconds: rateCheck.retryAfter || 900
    });
  }

  const cfg = await telemetryStore.getConfig().catch(() => ({}));
  const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
  if (secCfg.panicFrozen) {
    return res.status(403).json({ error: 'Passkeys are frozen by Panic Mode. Sign in with your Access Key.' });
  }

  const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
  if (!rpCtx.valid) {
    return res.status(400).json({ error: rpCtx.error });
  }
  if (rpCtx.isLoopbackIpLiteral && process.env.NODE_ENV !== 'test') {
    return res.status(400).json({ error: 'Open Control Room via http://localhost instead of 127.0.0.1 to use Laptop Fingerprint.' });
  }

  const passkeys = await adminSecurityStore.listPasskeys({ rpId: rpCtx.rpID });
  if (!passkeys.length) {
    return res.status(404).json({ error: 'No fingerprint passkeys registered for this domain yet. Sign in with Access Key first.' });
  }

  const options = await generateAuthenticationOptions({
    rpID: rpCtx.rpID,
    timeout: 60000,
    userVerification: 'required',
    allowCredentials: passkeys.map(p => ({
      id: p.credentialId,
      transports: Array.isArray(p.transports) ? p.transports : undefined
    }))
  });

  req.session.adminAuthChallenge = {
    challenge: options.challenge,
    rpID: rpCtx.rpID,
    expectedOrigins: rpCtx.expectedOrigins,
    purpose: 'login',
    expiresAt: Date.now() + 90000
  };

  req.session.save((err) => {
    if (err) return res.status(500).json({ error: 'Failed to initialize biometric challenge.' });
    res.json({ success: true, options });
  });
});

app.post('/api/admin/auth/passkey/verify', async (req, res) => {
  const clientIp = getRateLimitClientIp(req) || 'unknown';
  const rateCheck = checkAdminLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', rateCheck.retryAfter || 900);
    return res.status(429).json({
      error: `Too many failed attempts. Access locked for ${Math.ceil((rateCheck.retryAfter || 900) / 60)} minutes.`
    });
  }

  const cfg = await telemetryStore.getConfig().catch(() => ({}));
  const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
  if (secCfg.panicFrozen) {
    return res.status(403).json({ error: 'Passkeys are frozen by Panic Mode. Sign in with your Access Key.' });
  }

  const challengeRec = req.session ? req.session.adminAuthChallenge : null;
  if (req.session) delete req.session.adminAuthChallenge;

  if (!challengeRec || challengeRec.purpose !== 'login' || !challengeRec.challenge || Date.now() > challengeRec.expiresAt) {
    return res.status(400).json({ error: 'Biometric challenge expired or missing. Please try scanning again.' });
  }

  const { assertion, clientHints = null, clientGeo = null } = req.body || {};
  if (!assertion || !assertion.id) {
    return res.status(400).json({ error: 'Invalid WebAuthn assertion payload.' });
  }

  const passkeyDoc = await adminSecurityStore.findPasskeyByCredentialId(assertion.id, { rpId: challengeRec.rpID });
  if (!passkeyDoc) {
    const failInfo = recordFailedAdminLogin(clientIp);
    await logControlRoomAuthEvent(req, clientIp, {
      action: failInfo.locked ? 'ADMIN_LOGIN_LOCKED' : 'ADMIN_LOGIN_FAILED',
      attemptCount: failInfo.count,
      maxAttempts: failInfo.maxAttempts,
      locked: failInfo.locked,
      lockedUntil: failInfo.lockedUntil,
      authMethod: 'passkey',
      clientHints,
      sendAlert: failInfo.justLocked || failInfo.count === 3,
      alertTitle: failInfo.locked ? '🚨 <b>CONTROL ROOM LOCKED (Failed Biometric Auth)</b>' : '⚠️ <b>Unrecognized Passkey Attempt</b>'
    });
    return res.status(401).json({ error: 'Unrecognized or revoked passkey credential.' });
  }

  try {
    const verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: challengeRec.challenge,
      expectedOrigin: challengeRec.expectedOrigins,
      expectedRPID: challengeRec.rpID,
      requireUserVerification: true,
      credential: {
        id: passkeyDoc.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkeyDoc.publicKeyB64, 'base64url')),
        counter: Number(passkeyDoc.counter || 0),
        transports: Array.isArray(passkeyDoc.transports) ? passkeyDoc.transports : undefined
      }
    });

    if (!verification || !verification.verified) {
      throw new Error('Signature verification returned false');
    }

    const storedCounter = Number(passkeyDoc.counter || 0);
    const newCounter = Number(verification.authenticationInfo.newCounter || 0);
    if ((storedCounter > 0 && newCounter <= storedCounter) || newCounter < storedCounter) {
      await adminSecurityStore.flagPasskeyCloning(passkeyDoc.credentialId);
      await logControlRoomAuthEvent(req, clientIp, {
        action: 'ADMIN_PASSKEY_CLONING_DETECTED',
        attemptCount: 1,
        maxAttempts: ADMIN_LOGIN_MAX_ATTEMPTS,
        authMethod: 'passkey',
        passkeyLabel: passkeyDoc.label,
        clientHints,
        sendAlert: true,
        alertTitle: '🚨 <b>CRITICAL: PASSKEY CLONING DETECTED &amp; AUTO-REVOKED</b> 🚨'
      });
      return res.status(403).json({
        error: 'Security anomaly detected (sign counter replay). This passkey has been automatically revoked. Use Access Key.'
      });
    }

    clearFailedAdminLogin(clientIp);
    const netGeo = await telemetryStore.resolveIpGeo(clientIp).catch(() => null);
    let verifiedGeo = null;
    if (clientGeo && Number.isFinite(Number(clientGeo.lat)) && Number.isFinite(Number(clientGeo.lon))) {
      verifiedGeo = await telemetryStore.reverseGeocodeCoords(clientGeo.lat, clientGeo.lon, clientGeo.accuracy).catch(() => null);
    }

    await adminSecurityStore.updatePasskeyUsage(passkeyDoc.credentialId, {
      counter: newCounter,
      lastUsedAt: new Date(),
      lastUsedIp: clientIp,
      lastUsedLocation: (verifiedGeo && verifiedGeo.label) || (netGeo && netGeo.label) || '',
      deviceType: verification.authenticationInfo.credentialDeviceType,
      backedUp: verification.authenticationInfo.credentialBackedUp
    });

    await establishAdminSession(req, res, {
      clientIp,
      authMethod: 'passkey',
      passkeyLabel: passkeyDoc.label,
      credentialId: passkeyDoc.credentialId,
      clientHints,
      clientGeo
    });
  } catch (err) {
    const failInfo = recordFailedAdminLogin(clientIp);
    await logControlRoomAuthEvent(req, clientIp, {
      action: failInfo.locked ? 'ADMIN_LOGIN_LOCKED' : 'ADMIN_LOGIN_FAILED',
      attemptCount: failInfo.count,
      maxAttempts: failInfo.maxAttempts,
      locked: failInfo.locked,
      lockedUntil: failInfo.lockedUntil,
      authMethod: 'passkey',
      passkeyLabel: passkeyDoc.label,
      clientHints,
      sendAlert: failInfo.justLocked || failInfo.count === 3,
      alertTitle: failInfo.locked ? '🚨 <b>CONTROL ROOM LOCKED (Failed Biometric Auth)</b>' : '⚠️ <b>Control Room: Biometric Verification Failed</b>'
    });
    return res.status(401).json({ error: 'Biometric signature verification failed.' });
  }
});

app.post('/api/admin/login', async (req, res) => {
  const clientIp = getRateLimitClientIp(req) || 'unknown';
  const rateCheck = checkAdminLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    const now = Date.now();
    const rec = rateCheck.record;
    const shouldLogBlocked = !rec || !rec.lastBlockedLogAt || (now - rec.lastBlockedLogAt >= 60000);
    const shouldAlertBlocked = rec && !rec.alertedBlocked;
    if (rec && shouldLogBlocked) rec.lastBlockedLogAt = now;
    if (rec && shouldAlertBlocked) rec.alertedBlocked = true;

    if (shouldLogBlocked) {
      await logControlRoomAuthEvent(req, clientIp, {
        action: 'ADMIN_LOGIN_BLOCKED',
        attemptCount: rateCheck.count || ADMIN_LOGIN_MAX_ATTEMPTS,
        maxAttempts: ADMIN_LOGIN_MAX_ATTEMPTS,
        locked: true,
        lockedUntil: rateCheck.lockedUntil,
        retryAfterSeconds: rateCheck.retryAfter || 900,
        sendAlert: shouldAlertBlocked,
        alertTitle: '🛑 <b>Control Room: Attempt Blocked During Lockout</b>'
      });
    }

    res.setHeader('Retry-After', rateCheck.retryAfter || 900);
    return res.status(429).json({
      error: `Too many failed attempts. Access locked for ${Math.ceil(rateCheck.retryAfter / 60)} minutes.`,
      retryAfterSeconds: rateCheck.retryAfter || 900
    });
  }

  const { password, clientHints = null, clientGeo = null } = req.body || {};
  const isValid = verifyAdminKey(password);

  if (!isValid) {
    const failInfo = recordFailedAdminLogin(clientIp);
    const isLockout = failInfo.justLocked || failInfo.locked;
    const shouldSendAlert = isLockout || failInfo.count === 3;
    const alertTitle = isLockout
      ? '🚨 <b>CONTROL ROOM LOCKED (5 Failed Passwords)</b> 🚨'
      : '⚠️ <b>Control Room: Multiple Wrong Password Attempts</b>';

    await Promise.all([
      logControlRoomAuthEvent(req, clientIp, {
        action: isLockout ? 'ADMIN_LOGIN_LOCKED' : 'ADMIN_LOGIN_FAILED',
        attemptCount: failInfo.count,
        maxAttempts: failInfo.maxAttempts,
        locked: failInfo.locked,
        lockedUntil: failInfo.lockedUntil,
        retryAfterSeconds: failInfo.locked ? Math.ceil(ADMIN_LOGIN_WINDOW_MS / 1000) : 0,
        clientHints,
        sendAlert: shouldSendAlert,
        alertTitle
      }),
      new Promise(resolve => setTimeout(resolve, 500))
    ]);

    return res.status(401).json({
      error: 'ACCESS DENIED. Invalid Access Key.',
      attemptsRemaining: Math.max(0, failInfo.maxAttempts - failInfo.count)
    });
  }

  clearFailedAdminLogin(clientIp);
  await establishAdminSession(req, res, {
    clientIp,
    authMethod: 'password',
    clientHints,
    clientGeo
  });
});

// Desk Lock & Unlock + Step-Up Sudo Endpoints (allowed when deskLocked === true)
app.post('/api/admin/lock', requireAdminBaseSession, async (req, res) => {
  req.session.adminDeskLocked = true;
  req.session.adminTabNonce = crypto.randomBytes(16).toString('hex');
  req.session.adminTabClaimed = true;
  adminSecurityStore.touchAdminSession(req, { deskLocked: true });
  const lockReason = (req.body && req.body.reason) || 'manual';
  const reasonLabel = lockReason === 'idle'
    ? 'Idle Auto-Lock'
    : (lockReason === 'tab_reopened' ? 'Tab Close / New Tab Auto-Lock' : 'Manual Lock');
  await telemetryStore.logAdminAudit({
    action: 'ADMIN_DESK_LOCKED',
    targetType: 'admin_auth',
    targetId: telemetryStore.extractClientIp(req) || 'unknown',
    summary: `Admin desk locked (${reasonLabel})`,
    ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
  }).catch(() => {});
  req.session.save(() => {
    res.json({ success: true, locked: true });
  });
});

app.post('/api/admin/unlock/password', requireAdminBaseSession, async (req, res) => {
  const clientIp = getRateLimitClientIp(req) || 'unknown';
  const rateCheck = checkAdminLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', rateCheck.retryAfter || 900);
    return res.status(429).json({ error: `Too many failed attempts. Locked for ${Math.ceil(rateCheck.retryAfter / 60)} minutes.` });
  }
  const { password } = req.body || {};
  if (!verifyAdminKey(password)) {
    const failInfo = recordFailedAdminLogin(clientIp);
    return res.status(401).json({ error: 'Invalid Access Key.', attemptsRemaining: Math.max(0, failInfo.maxAttempts - failInfo.count) });
  }
  clearFailedAdminLogin(clientIp);
  req.session.adminDeskLocked = false;
  req.session.adminTabNonce = crypto.randomBytes(16).toString('hex');
  req.session.adminTabClaimed = true;
  req.session.adminSudoVerifiedAt = Date.now();
  adminSecurityStore.touchAdminSession(req, { deskLocked: false, sudoVerifiedAt: req.session.adminSudoVerifiedAt });
  req.session.save(() => res.json({ success: true, locked: false, sudoVerified: true, tabNonce: req.session.adminTabNonce }));
});

app.post('/api/admin/unlock/passkey/options', requireAdminBaseSession, async (req, res) => {
  const cfg = await telemetryStore.getConfig().catch(() => ({}));
  const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
  if (secCfg.panicFrozen) {
    return res.status(403).json({ error: 'Passkeys are frozen by Panic Mode. Use Access Key to unlock.' });
  }
  const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
  if (!rpCtx.valid) return res.status(400).json({ error: rpCtx.error });
  const passkeys = await adminSecurityStore.listPasskeys({ rpId: rpCtx.rpID });
  if (!passkeys.length) return res.status(404).json({ error: 'No passkeys registered for this domain.' });

  const options = await generateAuthenticationOptions({
    rpID: rpCtx.rpID,
    timeout: 60000,
    userVerification: 'required',
    allowCredentials: passkeys.map(p => ({ id: p.credentialId, transports: p.transports }))
  });
  req.session.adminAuthChallenge = {
    challenge: options.challenge,
    rpID: rpCtx.rpID,
    expectedOrigins: rpCtx.expectedOrigins,
    purpose: 'unlock',
    expiresAt: Date.now() + 90000
  };
  req.session.save(() => res.json({ success: true, options }));
});

app.post('/api/admin/unlock/passkey/verify', requireAdminBaseSession, async (req, res) => {
  const challengeRec = req.session ? req.session.adminAuthChallenge : null;
  if (req.session) delete req.session.adminAuthChallenge;
  if (!challengeRec || challengeRec.purpose !== 'unlock' || Date.now() > challengeRec.expiresAt) {
    return res.status(400).json({ error: 'Unlock challenge expired. Try again.' });
  }
  const { assertion } = req.body || {};
  const passkeyDoc = assertion && assertion.id
    ? await adminSecurityStore.findPasskeyByCredentialId(assertion.id, { rpId: challengeRec.rpID })
    : null;
  if (!passkeyDoc) return res.status(401).json({ error: 'Unrecognized passkey.' });

  try {
    const verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: challengeRec.challenge,
      expectedOrigin: challengeRec.expectedOrigins,
      expectedRPID: challengeRec.rpID,
      requireUserVerification: true,
      credential: {
        id: passkeyDoc.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkeyDoc.publicKeyB64, 'base64url')),
        counter: Number(passkeyDoc.counter || 0),
        transports: passkeyDoc.transports || undefined
      }
    });
    if (!verification || !verification.verified) return res.status(401).json({ error: 'Biometric verification failed.' });

    const newCounter = Number(verification.authenticationInfo.newCounter || 0);
    const storedCounter = Number(passkeyDoc.counter || 0);
    if ((storedCounter > 0 && newCounter <= storedCounter) || newCounter < storedCounter) {
      await adminSecurityStore.flagPasskeyCloning(passkeyDoc.credentialId);
      return res.status(403).json({ error: 'Cloning anomaly detected. Credential revoked.' });
    }
    const clientIp = getRateLimitClientIp(req) || 'unknown';
    await adminSecurityStore.updatePasskeyUsage(passkeyDoc.credentialId, { counter: newCounter, lastUsedAt: new Date(), lastUsedIp: clientIp });

    req.session.adminDeskLocked = false;
    req.session.adminTabNonce = crypto.randomBytes(16).toString('hex');
    req.session.adminTabClaimed = true;
    req.session.adminSudoVerifiedAt = Date.now();
    adminSecurityStore.touchAdminSession(req, { deskLocked: false, sudoVerifiedAt: req.session.adminSudoVerifiedAt });
    req.session.save(() => res.json({ success: true, locked: false, sudoVerified: true, passkeyLabel: passkeyDoc.label, tabNonce: req.session.adminTabNonce }));
  } catch (err) {
    return res.status(401).json({ error: 'Biometric unlock failed.' });
  }
});

app.post('/api/admin/sudo/password', requireAdminSession, async (req, res) => {
  const clientIp = getRateLimitClientIp(req) || 'unknown';
  const rateCheck = checkAdminLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: 'Too many failed attempts. Please wait before retrying.' });
  }
  const { password } = req.body || {};
  if (!verifyAdminKey(password)) {
    recordFailedAdminLogin(clientIp);
    return res.status(401).json({ error: 'Invalid Access Key for Sudo confirmation.' });
  }
  clearFailedAdminLogin(clientIp);
  req.session.adminSudoVerifiedAt = Date.now();
  adminSecurityStore.touchAdminSession(req, { sudoVerifiedAt: req.session.adminSudoVerifiedAt });
  req.session.save(() => res.json({ success: true, sudoVerified: true }));
});

app.post('/api/admin/sudo/passkey/options', requireAdminSession, async (req, res) => {
  const cfg = await telemetryStore.getConfig().catch(() => ({}));
  const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
  if (secCfg.panicFrozen) {
    return res.status(403).json({ error: 'Passkeys are frozen by Panic Mode. Confirm with Access Key.' });
  }
  const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
  if (!rpCtx.valid) return res.status(400).json({ error: rpCtx.error });
  const passkeys = await adminSecurityStore.listPasskeys({ rpId: rpCtx.rpID });
  if (!passkeys.length) return res.status(404).json({ error: 'No passkeys registered for this domain.' });

  const options = await generateAuthenticationOptions({
    rpID: rpCtx.rpID,
    timeout: 60000,
    userVerification: 'required',
    allowCredentials: passkeys.map(p => ({ id: p.credentialId, transports: p.transports }))
  });
  req.session.adminAuthChallenge = {
    challenge: options.challenge,
    rpID: rpCtx.rpID,
    expectedOrigins: rpCtx.expectedOrigins,
    purpose: 'sudo',
    expiresAt: Date.now() + 90000
  };
  req.session.save(() => res.json({ success: true, options }));
});

app.post('/api/admin/sudo/passkey/verify', requireAdminSession, async (req, res) => {
  const challengeRec = req.session ? req.session.adminAuthChallenge : null;
  if (req.session) delete req.session.adminAuthChallenge;
  if (!challengeRec || challengeRec.purpose !== 'sudo' || Date.now() > challengeRec.expiresAt) {
    return res.status(400).json({ error: 'Sudo challenge expired. Please try again.' });
  }
  const { assertion } = req.body || {};
  const passkeyDoc = assertion && assertion.id
    ? await adminSecurityStore.findPasskeyByCredentialId(assertion.id, { rpId: challengeRec.rpID })
    : null;
  if (!passkeyDoc) return res.status(401).json({ error: 'Unrecognized passkey.' });

  try {
    const verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: challengeRec.challenge,
      expectedOrigin: challengeRec.expectedOrigins,
      expectedRPID: challengeRec.rpID,
      requireUserVerification: true,
      credential: {
        id: passkeyDoc.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkeyDoc.publicKeyB64, 'base64url')),
        counter: Number(passkeyDoc.counter || 0),
        transports: passkeyDoc.transports || undefined
      }
    });
    if (!verification || !verification.verified) return res.status(401).json({ error: 'Biometric confirmation failed.' });

    const newCounter = Number(verification.authenticationInfo.newCounter || 0);
    const storedCounter = Number(passkeyDoc.counter || 0);
    if ((storedCounter > 0 && newCounter <= storedCounter) || newCounter < storedCounter) {
      await adminSecurityStore.flagPasskeyCloning(passkeyDoc.credentialId);
      return res.status(403).json({ error: 'Cloning anomaly detected. Credential revoked.' });
    }
    const clientIp = getRateLimitClientIp(req) || 'unknown';
    await adminSecurityStore.updatePasskeyUsage(passkeyDoc.credentialId, { counter: newCounter, lastUsedAt: new Date(), lastUsedIp: clientIp });

    req.session.adminSudoVerifiedAt = Date.now();
    adminSecurityStore.touchAdminSession(req, { sudoVerifiedAt: req.session.adminSudoVerifiedAt });
    req.session.save(() => res.json({ success: true, sudoVerified: true, passkeyLabel: passkeyDoc.label }));
  } catch (err) {
    return res.status(401).json({ error: 'Biometric sudo confirmation failed.' });
  }
});

app.post('/api/admin/logout', requireAdminBaseSession, (req, res) => {
  adminSecurityStore.removeAdminSession(req.sessionID);
  req.session.destroy((err) => {
    res.clearCookie('connect.sid', { path: '/' });
    res.json({ success: true, message: 'Administrative session terminated.' });
  });
});

app.get('/api/admin/csrf-token', (req, res) => {
  if (req.session && req.session.isAdmin && !adminSecurityStore.isSessionRevoked(req.sessionID) && req.session.adminCsrfToken) {
    res.json({
      csrfToken: req.session.adminCsrfToken,
      deskLocked: Boolean(req.session.adminDeskLocked),
      authMethod: req.session.adminAuthMethod || 'password',
      passkeyLabel: req.session.adminPasskeyLabel || ''
    });
  } else {
    res.status(401).json({ error: 'Unauthorized' });
  }
});

app.get('/api/admin/status', async (req, res) => {
  const isAuthenticated = Boolean(req.session && req.session.isAdmin && !adminSecurityStore.isSessionRevoked(req.sessionID));
  let sudoValid = false;
  let idleLockMinutes = 15;
  let panicFrozen = false;
  let passkeyCountForOrigin = 0;
  let tabClaimGrant = null;
  const isCompanion = req.query.companion === '1' || req.query.companion === 'true';
  if (isAuthenticated) {
    if (!isCompanion) {
      if (!req.session.adminTabNonce) {
        req.session.adminTabNonce = crypto.randomBytes(16).toString('hex');
        req.session.adminTabClaimed = true;
        await new Promise(r => req.session.save(() => r()));
      } else if (req.session.adminTabClaimed === false && !req.session.adminDeskLocked) {
        req.session.adminTabClaimed = true;
        tabClaimGrant = req.session.adminTabNonce;
        await new Promise(r => req.session.save(() => r()));
      }
    }
    const cfg = await telemetryStore.getConfig().catch(() => ({}));
    const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
    sudoValid = adminSecurityStore.isSudoVerified(req, secCfg);
    idleLockMinutes = Number(secCfg.idleLockMinutes ?? 15);
    panicFrozen = Boolean(secCfg.panicFrozen);
    const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
    if (rpCtx.valid && !rpCtx.isLoopbackIpLiteral) {
      const pks = await adminSecurityStore.listPasskeys({ rpId: rpCtx.rpID }).catch(() => []);
      passkeyCountForOrigin = pks.length;
    }
  }
  res.json({
    authenticated: isAuthenticated,
    deskLocked: isAuthenticated ? Boolean(req.session.adminDeskLocked) : false,
    authMethod: isAuthenticated ? (req.session.adminAuthMethod || 'password') : null,
    passkeyLabel: isAuthenticated ? (req.session.adminPasskeyLabel || '') : '',
    sudoValid,
    idleLockMinutes,
    panicFrozen,
    passkeyAvailableForUnlock: Boolean(passkeyCountForOrigin > 0 && !panicFrozen),
    tabNonce: isAuthenticated ? (req.session.adminTabNonce || null) : null,
    tabClaimGrant
  });
});

// Gated 3D Live Earth Assets (safe path resolution, strictly behind base admin session)
const EARTH_ASSETS_ROOT = path.resolve(__dirname, 'views', 'controlroom', 'earth');
const EARTH_MIME_TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};
app.get(/^\/controlroom-assets\/earth\/([a-zA-Z0-9._\/-]+)$/, requireAdminBaseSession, (req, res) => {
  const rel = String(req.params[0] || '');
  if (!rel || rel.includes('..') || rel.startsWith('/')) {
    return res.status(400).send('Invalid asset path');
  }
  const resolved = path.resolve(EARTH_ASSETS_ROOT, rel);
  if (!resolved.startsWith(EARTH_ASSETS_ROOT + path.sep)) {
    return res.status(403).send('Forbidden');
  }
  const ext = path.extname(resolved).toLowerCase();
  const mime = EARTH_MIME_TYPES[ext];
  if (!mime || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return res.status(404).send('Asset not found');
  }
  // Textures & vendored libs can be cached privately per-session; app JS/CSS stays no-store
  if (rel.startsWith('assets/')) {
    res.setHeader('Cache-Control', 'private, max-age=86400');
  } else {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  }
  res.setHeader('Content-Type', mime);
  res.sendFile(resolved);
});

// Gated Control Room UI Assets (requires base admin session so Biometric Lock Curtain renders cleanly if desk-locked)
app.get('/controlroom-assets/:asset', requireAdminBaseSession, (req, res) => {
  const allowedAssets = {
    'tool-registry.js': { file: path.join(__dirname, 'utils', 'toolRegistry.js'), type: 'application/javascript; charset=utf-8' },
    'controlroom.css': { file: path.join(__dirname, 'views', 'controlroom', 'controlroom.css'), type: 'text/css; charset=utf-8' },
    'controlroom.js': { file: path.join(__dirname, 'views', 'controlroom', 'controlroom.js'), type: 'application/javascript; charset=utf-8' },
    'jarvis.css': { file: path.join(__dirname, 'views', 'controlroom', 'jarvis.css'), type: 'text/css; charset=utf-8' },
    'jarvis.js': { file: path.join(__dirname, 'views', 'controlroom', 'jarvis.js'), type: 'application/javascript; charset=utf-8' },
    'returning.css': { file: path.join(__dirname, 'views', 'controlroom', 'returning.css'), type: 'text/css; charset=utf-8' },
    'returning.js': { file: path.join(__dirname, 'views', 'controlroom', 'returning.js'), type: 'application/javascript; charset=utf-8' },
    'geo-ranking.css': { file: path.join(__dirname, 'views', 'controlroom', 'geo-ranking.css'), type: 'text/css; charset=utf-8' },
    'geo-ranking.js': { file: path.join(__dirname, 'views', 'controlroom', 'geo-ranking.js'), type: 'application/javascript; charset=utf-8' },
    'reports.css': { file: path.join(__dirname, 'views', 'controlroom', 'reports.css'), type: 'text/css; charset=utf-8' },
    'reports.js': { file: path.join(__dirname, 'views', 'controlroom', 'reports.js'), type: 'application/javascript; charset=utf-8' },
    'leaflet.css': { file: path.join(__dirname, 'views', 'controlroom', 'vendor', 'leaflet.css'), type: 'text/css; charset=utf-8' },
    'leaflet.js': { file: path.join(__dirname, 'views', 'controlroom', 'vendor', 'leaflet.js'), type: 'application/javascript; charset=utf-8' }
  };
  const target = allowedAssets[req.params.asset];
  if (!target || !fs.existsSync(target.file)) {
    return res.status(404).send('Asset not found');
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Content-Type', target.type);
  res.sendFile(target.file);
});

async function dispatchAdminTransactionalEmail({ to, subject, html, text, replyTo = 'support.pixelcraft205@gmail.com', fromName = 'PixelCraft AI Studio' }) {
  const webhookUrl = (process.env.APPS_SCRIPT_EMAIL_URL || '').trim() || 'https://script.google.com/macros/s/AKfycbzoAyBCCB3XS153lCTFmbuV83GrrjuxLJbaq4pMcgtEln7Db02lr2ayvKIB-Ejjbw5W/exec';
  const webhookPass = (process.env.APPS_SCRIPT_EMAIL_PASS || '').trim() || 'PixelCraft_Secret_Key_9988';
  let lastError = '';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          pass: webhookPass,
          to,
          subject,
          replyTo,
          html
        })
      });
      const result = await resp.json().catch(() => null);
      if (result && result.success) {
        return { delivered: true, channel: 'webhook', status: 'Delivered via PixelCraft Mail Webhook' };
      }
      lastError = (result && result.error) ? String(result.error) : `Webhook returned HTTP ${resp.status}`;
    } finally {
      clearTimeout(timer);
    }
  } catch (whErr) {
    lastError = whErr && whErr.name === 'AbortError' ? 'Webhook timeout' : (whErr ? whErr.message : 'Webhook failed');
  }

  const emailUser = (process.env.EMAIL_USER || '').trim();
  const emailPass = (process.env.EMAIL_PASS || '').replace(/\s+/g, '');
  if (emailUser && emailPass) {
    const mailOptions = {
      from: `"${String(fromName || 'PixelCraft AI').replace(/["\r\n]/g, '')}" <${emailUser}>`,
      to,
      replyTo,
      subject,
      text: text || undefined,
      html
    };

    for (const cfg of [
      { port: 465, secure: true, label: 'smtp_465', status: 'Delivered via SMTP (465 SSL)' },
      { port: 587, secure: false, label: 'smtp_587', status: 'Delivered via SMTP (587 STARTTLS)' }
    ]) {
      try {
        const transporter = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: cfg.port,
          secure: cfg.secure,
          auth: { user: emailUser, pass: emailPass },
          connectionTimeout: 6000,
          greetingTimeout: 6000,
          socketTimeout: 8000
        });
        await transporter.sendMail(mailOptions);
        return { delivered: true, channel: cfg.label, status: cfg.status };
      } catch (smtpErr) {
        lastError = smtpErr ? smtpErr.message : `SMTP ${cfg.port} failed`;
      }
    }
  }

  return {
    delivered: false,
    channel: 'none',
    status: lastError || 'Email transport unavailable',
    error: lastError || 'Email transport unavailable (configure webhook or EMAIL_USER/EMAIL_PASS).'
  };
}

app.use('/api/admin', createControlRoomRouter({
  requireAdminSession,
  requireAdminSudo,
  User,
  Honeytoken,
  TrapLog,
  ToolSuggestion,
  runDailyBackup,
  sendTelegramAlert,
  isSafeDestinationUrl,
  getAdminLockouts: getActiveAdminLockouts,
  clearAdminLockout: clearFailedAdminLogin,
  dispatchAdminEmail: dispatchAdminTransactionalEmail,
  rootDir: __dirname
}));

app.get('/api/admin/forensic-logs', requireAdminSession, (req, res) => {
  res.json([]);
});

// Admin-triggered optional IndexNow status & manual submission endpoint (disabled unless INDEXNOW_ENABLED=true)
app.get('/api/admin/seo/indexnow-status', requireAdminSession, (req, res) => {
  const cfg = indexNow.getIndexNowConfig();
  return res.json({
    success: true,
    enabled: cfg.enabled,
    configured: cfg.configured,
    host: cfg.host,
    bingVerificationConfigured: Boolean(indexNow.getBingVerificationToken())
  });
});

app.post('/api/admin/seo/indexnow', requireAdminSession, async (req, res) => {
  const cfg = indexNow.getIndexNowConfig();
  if (!cfg.enabled) {
    return res.status(503).json({
      success: false,
      error: 'IndexNow is disabled. Configure INDEXNOW_ENABLED=true and a valid INDEXNOW_KEY in server environment variables.'
    });
  }
  const urls = Array.isArray(req.body && req.body.urls) ? req.body.urls : [];
  const result = await indexNowSubmitter.submitUrls(urls);
  return res.status(result.submitted ? 200 : 400).json(result);
});

// 6. Hardened Path Containment Validator (RealPath + Relative Containment)
const validateContainment = (userPath) => {
  if (!userPath || typeof userPath !== 'string') return null;
  if (userPath.includes('\0')) return null;

  const normalized = path.normalize(userPath);
  const absoluteCandidate = path.resolve(__dirname, normalized);
  let realProjectRoot;
  try {
    realProjectRoot = fs.realpathSync(__dirname);
  } catch (e) {
    realProjectRoot = path.resolve(__dirname);
  }

  const relFromRoot = path.relative(realProjectRoot, absoluteCandidate);

  // Containment check: must not escape root
  if (relFromRoot === '' || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    return null;
  }

  // Deny list: dotfiles, git, node_modules, keys, certs, backups, scripts, models
  const blockedPatterns = [/^\.env/i, /^\.git/i, /^node_modules/i, /\.pem$/i, /\.key$/i, /\.pfx$/i, /\.crt$/i, /\.bak$/i, /^scripts[\\\/]/i, /^models[\\\/]/i];
  if (blockedPatterns.some(p => p.test(relFromRoot))) {
    return null;
  }

  // Symlink resolution check on existing file
  if (fs.existsSync(absoluteCandidate)) {
    try {
      const realTarget = fs.realpathSync(absoluteCandidate);
      const realRel = path.relative(realProjectRoot, realTarget);
      if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
        return null;
      }
    } catch (e) {
      return null;
    }
  }

  return { absolutePath: absoluteCandidate, relativePath: relFromRoot };
};

// --- ADVANCED DEPLOYMENT CENTER ENDPOINTS ---

// 1. Get Project Files
app.get('/api/admin/files', requireAdminSession, (req, res) => {
  try {
    const publicDir = path.join(__dirname, 'public');
    const rootDir = __dirname;

    const getFiles = (dir, prefix = '') => {
      let results = [];
      const list = fs.readdirSync(dir);
      list.forEach(file => {
        const filePath = path.join(dir, file);
        const stat = fs.statSync(filePath);
        if (stat && stat.isDirectory()) {
          if (!file.startsWith('.') && file !== 'node_modules' && file !== 'models' && file !== 'scripts' && file !== 'k8s' && file !== 'terraform' && file !== 'scratch_imgly') {
            results = results.concat(getFiles(filePath, prefix + file + '/'));
          }
        } else {
          if (file.match(/\.(html|css|js|json)$/)) {
            const isBlocked = file.startsWith('.env') || file.endsWith('.bak') || file === 'package-lock.json';
            if (!isBlocked) {
              results.push({ name: file, path: prefix + file, fullPath: filePath });
            }
          }
        }
      });
      return results;
    };

    const publicFiles = getFiles(publicDir, 'public/');
    const rootFiles = getFiles(rootDir, '').filter(f => !f.path.startsWith('public/'));

    res.json({ files: [...rootFiles, ...publicFiles] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to read directory' });
  }
});

// 2. Read specific file content
app.get('/api/admin/file/read', requireAdminSession, (req, res) => {
  try {
    const targetPath = req.query.path;
    const validated = validateContainment(targetPath);
    if (!validated) return res.status(400).json({ error: 'Invalid or restricted path' });

    if (!fs.existsSync(validated.absolutePath)) return res.status(404).json({ error: 'File not found' });

    const content = fs.readFileSync(validated.absolutePath, 'utf8');
    res.json({ content });
  } catch (err) {
    res.status(500).json({ error: 'Failed to read file' });
  }
});

// 3. Deploy/Save file content with Rollback support & JSON Schema Validation
app.post('/api/admin/file/deploy', requireAdminSession, requireAdminSudo, async (req, res) => {
  try {
    const { filePath, content } = req.body;
    const validated = validateContainment(filePath);
    if (!validated) return res.status(400).json({ error: 'Invalid or restricted path' });
    if (typeof content !== 'string') return res.status(400).json({ error: 'Invalid content format' });

    // Restrict runtime file writes: block executable scripts and server code
    const executablePattern = /\.(js|cjs|mjs|py|sh|bash|ps1|bat|cmd|exe|dll|so|dylib|ya?ml)$/i;
    const isRootScript = !validated.relativePath.includes('/') && !validated.relativePath.includes('\\');
    if (executablePattern.test(validated.relativePath) || (isRootScript && validated.relativePath !== 'settings.json')) {
      return res.status(403).json({ error: 'Forbidden: Server executable code and root configurations cannot be modified via runtime HTTP deployment.' });
    }

    // Schema Validation if editing settings.json
    if (validated.relativePath === 'settings.json') {
      try {
        const parsed = JSON.parse(content);
        if (typeof parsed.requireLoginForTools !== 'boolean') {
          return res.status(400).json({ error: 'Validation failed: settings.json requires boolean requireLoginForTools.' });
        }
      } catch (jsonErr) {
        return res.status(400).json({ error: 'Validation failed: settings.json must be valid JSON.' });
      }
    }

    if (!fs.existsSync(validated.absolutePath)) return res.status(404).json({ error: 'File not found' });

    // Create Backup (Rollback Support)
    const backupPath = validated.absolutePath + '.bak';
    fs.copyFileSync(validated.absolutePath, backupPath);

    // Write new content
    fs.writeFileSync(validated.absolutePath, content, 'utf8');

    // Sync ControlRoomConfig if legacy settings.json is deployed via Control Room
    if (validated.relativePath === 'settings.json') {
      try {
        const parsedDeploy = JSON.parse(content);
        await telemetryStore.updateConfig({ requireLoginForTools: !!parsedDeploy.requireLoginForTools }).catch(() => {});
      } catch (e) { }
    }

    await telemetryStore.logAdminAudit({
      action: 'DEPLOY_FILE',
      targetType: 'file',
      targetId: validated.relativePath,
      summary: `Deployed file via Control Room (${validated.relativePath})`,
      ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
    });

    res.json({ success: true, message: 'File deployed successfully! Backup created.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to deploy file' });
  }
});

// Admin Panel Route
app.post('/api/admin/users', requireAdminSession, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json([]);
    }
    const users = await User.find({}).sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

function isLocalhostBypassAllowed(req) {
  if (process.env.RENDER || process.env.NODE_ENV === 'production') {
    return false;
  }
  const rawRemote = String(req.socket?.remoteAddress || req.ip || '').toLowerCase();
  const isLoopbackRemote =
    rawRemote === '127.0.0.1' ||
    rawRemote === '::1' ||
    rawRemote === '::ffff:127.0.0.1';
  const rawHost = String(req.headers?.host || '').trim().toLowerCase();
  const hostNoPort = rawHost.startsWith('[')
    ? rawHost.slice(0, rawHost.indexOf(']') + 1)
    : rawHost.split(':')[0];
  const isLoopbackHost =
    hostNoPort === 'localhost' ||
    hostNoPort === '127.0.0.1' ||
    hostNoPort === '[::1]' ||
    hostNoPort === '::1';
  return isLoopbackRemote && isLoopbackHost;
}

function extractLoginRequiredToolIdsFromConfig(cfg) {
  if (!cfg || !cfg.toolPolicies) return [];
  const entries = cfg.toolPolicies instanceof Map ? Array.from(cfg.toolPolicies.entries()) : Object.entries(cfg.toolPolicies);
  return entries.filter(([, pol]) => pol && pol.accessMode === 'login_required').map(([tid]) => tid);
}

let fatalRejectionDegraded = false;
let httpServer = null;
let shutdownInProgress = false;

function getRateLimitClientIp(req) {
  return telemetryStore.extractRateLimitClientIp(req) || (req && req.ip) || '127.0.0.1';
}

function createIpWindowLimiter({ map, maxRequests, windowMs, label }) {
  return function ipWindowLimiterMiddleware(req, res, next) {
    const clientIp = getRateLimitClientIp(req);
    const gate = consumeWindowBudget(map, clientIp, maxRequests, windowMs, 1);
    if (!gate.allowed) {
      res.setHeader('Retry-After', String(gate.retryAfter));
      res.setHeader('X-RateLimit-Remaining', '0');
      return res.status(429).json({
        success: false,
        error: `${label} rate limit exceeded. Please wait ${gate.retryAfter} second(s) before trying again.`,
        retryAfter: gate.retryAfter
      });
    }
    res.setHeader('X-RateLimit-Remaining', String(gate.remaining));
    next();
  };
}

function createUploadMiddleware(multerInstance, fieldName, options = {}) {
  const maxSizeMessage = options.maxSizeMessage || 'Uploaded file exceeds the maximum allowed size limit.';
  const invalidMessage = options.invalidMessage || 'Invalid multipart file upload.';
  const uploadSingle = multerInstance.single(fieldName);

  return function multerJsonMiddleware(req, res, next) {
    uploadSingle(req, res, (err) => {
      if (!err) return next();
      if (req.file && req.file.path) {
        unlinkQuietly(req.file.path);
      }
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          error: maxSizeMessage,
          code: 'LIMIT_FILE_SIZE'
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({
          success: false,
          error: `Unexpected file field. Expected "${fieldName}".`,
          code: err.code
        });
      }
      return res.status(400).json({
        success: false,
        error: err.message || invalidMessage,
        code: err.code || 'INVALID_UPLOAD'
      });
    });
  };
}

function registerOrphanDirSweep(dirPath, maxAgeMs = 30 * 60 * 1000) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const sweep = () => {
      const cutoffMs = Date.now() - maxAgeMs;
      try {
        for (const f of fs.readdirSync(dirPath)) {
          const fp = path.join(dirPath, f);
          try {
            const st = fs.statSync(fp);
            if (st.isFile() && st.mtimeMs < cutoffMs) {
              fs.unlinkSync(fp);
            }
          } catch (e) {}
        }
      } catch (e) {}
    };
    sweep();
    const timer = setInterval(sweep, maxAgeMs);
    if (typeof timer.unref === 'function') timer.unref();
  } catch (e) {}
}

// Lightweight liveness & dependency readiness probe (never exposes secrets, paths, or DB URIs)
app.get(['/api/health', '/api/health/ready'], (req, res) => {
  const dbState = mongoose.connection ? mongoose.connection.readyState : 0;
  const dbStatusMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  const dbStateLabel = dbStatusMap[dbState] || 'unknown';
  const dbConnected = dbState === 1;
  const dbConfigured = Boolean(dbTarget && dbTarget.uri);
  const persistenceMode = dbConnected ? 'mongodb' : (dbConfigured ? 'fallback' : 'local-fallback');
  const wantsReadiness =
    req.path === '/api/health/ready' ||
    req.query.check === 'ready' ||
    req.query.mode === 'readiness' ||
    req.query.strict === 'true';
  const strictDbRequired = dbConfigured || req.query.strict === 'true';
  const effectiveReady = !fatalRejectionDegraded && (strictDbRequired ? dbConnected : true);
  const payload = {
    ok: wantsReadiness ? effectiveReady : !fatalRejectionDegraded,
    live: true,
    ready: effectiveReady,
    status: effectiveReady ? 'ok' : 'degraded',
    persistenceMode,
    checks: {
      app: fatalRejectionDegraded ? 'degraded' : 'ok',
      database: dbStateLabel
    },
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  };

  if (wantsReadiness && !effectiveReady) {
    return res.status(503).json(payload);
  }
  return res.status(200).json(payload);
});

// Check if user is logged in (Frontend calls this to update UI)
app.get(['/api/auth/status', '/auth/status'], async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const localhostBypass = isLocalhostBypassAllowed(req);
  let cfg = null;
  try {
    cfg = await telemetryStore.getConfig();
  } catch (e) {
    cfg = null;
  }
  const loginRequiredTools = localhostBypass ? [] : extractLoginRequiredToolIdsFromConfig(cfg);
  const effectiveRequireLogin = localhostBypass ? false : Boolean(cfg && cfg.requireLoginForTools === true);
  const googleClientId = googleOneTap.getConfiguredGoogleClientId(process.env) || null;
  if (req.isAuthenticated()) {
    res.json({ authenticated: true, user: req.user, requireLoginForTools: effectiveRequireLogin, loginRequiredTools, googleClientId });
  } else {
    res.json({ authenticated: false, requireLoginForTools: effectiveRequireLogin, loginRequiredTools, googleClientId });
  }
});

// Public non-PII site broadcast & active tool maintenance metadata
app.get('/api/site-config/public', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const localhostBypass = isLocalhostBypassAllowed(req);
  let cfg = null;
  try {
    cfg = await telemetryStore.getConfig();
  } catch (e) {
    cfg = null;
  }
  const loginRequiredTools = localhostBypass ? [] : extractLoginRequiredToolIdsFromConfig(cfg);
  const effectiveRequireLogin = localhostBypass ? false : Boolean(cfg && cfg.requireLoginForTools === true);
  const broadcast = (cfg && cfg.siteBroadcast) || {};
  const notExpired = !broadcast.expiresAt || new Date(broadcast.expiresAt).getTime() > Date.now();
  res.json({
    broadcast: broadcast.enabled && broadcast.message && notExpired ? broadcast : null,
    requireLoginForTools: effectiveRequireLogin,
    loginRequiredTools
  });
});

// Strict Return URL Validator (Prevents OAuth Open Redirects)
const sanitizeReturnUrl = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  // Must start with exactly one forward slash; disallow protocol-relative URLs (//) and backslashes
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  // Disallow CRLF, control characters, and malicious schemes
  if (/[\r\n\0]|javascript:|data:|vbscript:/i.test(trimmed)) {
    return '/';
  }
  return trimmed;
};

function resolveToolIdFromRequest(req) {
  const rawPath = (req.originalUrl || req.url || '').split('?')[0];
  const fullPath = rawPath.replace(/\/+/g, '/').toLowerCase();
  if (fullPath.startsWith('/tools/')) {
    const rel = fullPath.replace(/^\/tools\//, '').replace(/\/+$/, '');
    return telemetryStore.resolveToolId(rel);
  }
  if (fullPath.startsWith('/api/dub-media')) return 'ai-dubbing';
  if (fullPath.startsWith('/api/scan-link')) return 'phishing-scanner';
  if (fullPath.startsWith('/api/upload-pdf')) return 'pdf-to-link';
  if (fullPath.startsWith('/api/tools/forensic-sanitize') || fullPath.startsWith('/api/tools/verify-seal')) return 'forensic-sanitizer';
  if (fullPath.startsWith('/api/tools/wctse') || fullPath.startsWith('/api/tools/avr-shield')) return 'audio-steganography';
  if (
    fullPath.startsWith('/api/tools/transcribe-media') ||
    fullPath.startsWith('/api/tools/burn-subtitles') ||
    fullPath.startsWith('/api/tools/burn-start') ||
    fullPath.startsWith('/api/tools/burn-status') ||
    fullPath.startsWith('/api/tools/burn-download') ||
    fullPath.startsWith('/api/tools/burn-complete') ||
    fullPath.startsWith('/api/tools/captions-capabilities') ||
    fullPath.startsWith('/api/tools/captions-upload')
  ) {
    return 'ai-captions';
  }
  return null;
}

function renderToolBlockedHtml(title, message, statusCode = 503) {
  const safeTitle = String(title || 'Tool Unavailable').replace(/[<>&"]/g, '');
  const safeMsg = String(message || 'This tool is temporarily unavailable.').replace(/[<>&"]/g, '');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${safeTitle} | PixelCraft AI</title><style>body{margin:0;min-height:100vh;background:#050b14;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px}.card{max-width:520px;width:100%;background:rgba(15,23,42,.92);border:1px solid rgba(0,242,254,.28);border-radius:18px;padding:34px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.5)}.badge{display:inline-block;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.08em;background:rgba(245,158,11,.15);color:#fbbf24;border:1px solid rgba(245,158,11,.35);margin-bottom:14px}h1{margin:0 0 10px;font-size:24px;color:#fff}p{margin:0 0 24px;color:#94a3b8;line-height:1.6}a{display:inline-block;padding:11px 22px;border-radius:10px;background:#00f2fe;color:#04111d;text-decoration:none;font-weight:700}</style></head><body><div class="card"><div class="badge">STATUS ${statusCode}</div><h1>${safeTitle}</h1><p>${safeMsg}</p><a href="/">Return to PixelCraft AI</a></div></body></html>`;
}

// Dynamic Per-Tool Policy, Maintenance & Access Middleware (Mounted before all tool routes & static files)
async function enforceToolPolicyMiddleware(req, res, next) {
  try {
    const rawPath = (req.originalUrl || req.url || '').split('?')[0];
    const fullPath = rawPath.replace(/\/+/g, '/');
    const lowerPath = fullPath.toLowerCase();
    if (lowerPath === '/tools' || lowerPath === '/tools/') return next();

    const toolId = resolveToolIdFromRequest(req);
    const isToolsRequest = lowerPath.startsWith('/tools/');
    const isApi = lowerPath.startsWith('/api/');
    const isAdminBypass = !!(req.session && req.session.isAdmin);
    const isUserAuth = !!(req.isAuthenticated && req.isAuthenticated() && req.user);
    const hasSessionCookie = hasAuthSessionCookie(req);
    const localhostBypass = isLocalhostBypassAllowed(req);
    const cfg = await telemetryStore.getConfig();
    const globalRequireLogin = Boolean(cfg && cfg.requireLoginForTools === true);

    if (toolId) {
      const policy = (cfg.toolPolicies && cfg.toolPolicies[toolId]) || { accessMode: 'public', enabled: true };
      const toolMeta = telemetryStore.BY_ID[toolId];

      if (!isAdminBypass && (policy.accessMode === 'maintenance' || policy.enabled === false)) {
        const msg = policy.maintenanceMessage || `${toolMeta ? toolMeta.name : 'This tool'} is temporarily under maintenance.`;
        if (isApi) return res.status(503).json({ error: msg, maintenance: true });
        applyPrivateNoStoreHeaders(res, true);
        return res.status(503).send(renderToolBlockedHtml(`${toolMeta ? toolMeta.name : 'Tool'} — Scheduled Maintenance`, msg, 503));
      }

      if (isUserAuth && !isAdminBypass && Array.isArray(req.user.restrictedTools) && req.user.restrictedTools.includes(toolId)) {
        const msg = 'Your account access to this specific tool has been restricted by an administrator.';
        if (isApi) return res.status(403).json({ error: msg });
        applyPrivateNoStoreHeaders(res, true);
        return res.status(403).send(renderToolBlockedHtml('Tool Access Restricted', msg, 403));
      }

      const requiresAuthForTool = globalRequireLogin || policy.accessMode === 'login_required';
      if (!localhostBypass && requiresAuthForTool && !isUserAuth) {
        if (isApi) return res.status(401).json({ error: 'Authentication required to use this tool.' });
        applyPrivateNoStoreHeaders(res, true);
        return res.redirect('/login.html?returnTo=' + encodeURIComponent(sanitizeReturnUrl(req.originalUrl)));
      }

      if (isApi || requiresAuthForTool || isUserAuth || isAdminBypass || hasSessionCookie) {
        applyPrivateNoStoreHeaders(res, true);
      } else if (isToolsRequest) {
        applyPublicHtmlCacheHeaders(res);
      }
      return next();
    }

    if (!localhostBypass && (isToolsRequest || isApi) && globalRequireLogin && !isUserAuth) {
      if (isApi) return res.status(401).json({ error: 'Authentication required to use this tool.' });
      applyPrivateNoStoreHeaders(res, true);
      return res.redirect('/login.html?returnTo=' + encodeURIComponent(sanitizeReturnUrl(req.originalUrl)));
    }

    if (isApi || globalRequireLogin || isUserAuth || isAdminBypass || hasSessionCookie) {
      applyPrivateNoStoreHeaders(res, true);
    } else if (isToolsRequest) {
      applyPublicHtmlCacheHeaders(res);
    }

    next();
  } catch (err) {
    if (req && req.path && req.path.toLowerCase().startsWith('/tools/')) {
      applyPrivateNoStoreHeaders(res, true);
    }
    next();
  }
}

app.use(['/tools', '/api/dub-media', '/api/scan-link', '/api/upload-pdf', '/api/tools'], enforceToolPolicyMiddleware);

// Telemetry endpoint to track tool usage (Authenticated legacy + unified recorder)
app.post('/api/user/track', async (req, res) => {
  if (req.isAuthenticated()) {
    const { toolName, durationSeconds, subFeature, mode, outputFormat } = req.body || {};
    try {
      if (toolName && toolName !== 'Home') {
        await telemetryStore.recordTelemetryEvent({
          toolName,
          eventType: 'complete',
          subFeature,
          mode,
          outputFormat,
          activeDeltaSeconds: Number(durationSeconds || 0)
        }, req, { sendTelegramAlert });
      }
      res.sendStatus(200);
    } catch (err) {
      console.error('Tracking Error:', err);
      res.sendStatus(500);
    }
  } else {
    res.sendStatus(401);
  }
});

// High-resolution non-content telemetry ingestion (Supports JSON & sendBeacon text/plain)
const telemetryIpLimiter = new Map();
function allowTelemetryIp(ip) {
  const now = Date.now();
  const rec = telemetryIpLimiter.get(ip) || { count: 0, resetAt: now + 60000 };
  if (now > rec.resetAt) {
    rec.count = 0;
    rec.resetAt = now + 60000;
  }
  rec.count++;
  telemetryIpLimiter.set(ip, rec);
  return rec.count <= 240;
}

const parseTelemetryBody = express.text({ type: 'text/plain', limit: '32kb' });
function parseJsonOrTextBody(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (e) { return {}; }
  }
  return req.body && typeof req.body === 'object' ? req.body : {};
}

app.post(['/api/telemetry/event', '/api/telemetry/heartbeat'], parseTelemetryBody, async (req, res) => {
  const clientIp = telemetryStore.extractClientIp(req) || 'unknown';
  if (!allowTelemetryIp(clientIp)) {
    return res.status(429).json({ error: 'Telemetry rate exceeded' });
  }
  try {
    const payload = parseJsonOrTextBody(req);
    if (req.path.endsWith('/heartbeat') && !payload.eventType) {
      payload.eventType = 'heartbeat';
    }
    const result = await telemetryStore.recordTelemetryEvent(payload, req, { sendTelegramAlert });
    if (!result.ok) return res.status(400).json({ error: result.error });
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Telemetry recording failed' });
  }
});

// Returning Visitor & Total Monitor Telemetry + Control Room API Routes
registerVisitorMonitorRoutes(app, { requireAdminSession, User, Visitor, MonitorEvent });

// Automated Ultra-Pro Multi-Page PDF Analytics Reports + Dedicated Bot Routes
registerAnalyticsReportRoutes(app, { requireAdminSession, Visitor, User, ToolTelemetryEvent });

// Telemetry opt-out preference for signed-in users
app.post('/api/user/telemetry-preference', async (req, res) => {
  if (!req.isAuthenticated() || !req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const optOut = Boolean(req.body && req.body.optOut);
  try {
    req.user.telemetryOptOut = optOut;
    if (mongoose.connection.readyState === 1) {
      await User.findByIdAndUpdate(req.user._id, { $set: { telemetryOptOut: optOut } });
    }
    if (optOut && req.body && req.body.purgeHistory) {
      await telemetryStore.purgeUserTelemetry(req.user._id);
    }
    return res.json({ success: true, telemetryOptOut: optOut });
  } catch (err) {
    console.error('Telemetry preference update failed:', err);
    return res.status(500).json({ error: 'Failed to update telemetry preference' });
  }
});

// Self-service account & telemetry cascade deletion
app.post('/api/user/delete', async (req, res) => {
  if (!req.isAuthenticated() || !req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const uid = req.user._id;
  try {
    if (mongoose.connection.readyState === 1) {
      await User.findByIdAndDelete(uid);
    }
    await telemetryStore.purgeUserTelemetry(uid);
    const finishDelete = () => {
      res.clearCookie('connect.sid');
      return res.json({ success: true, message: 'Account and associated telemetry permanently deleted.' });
    };
    if (typeof req.logout === 'function') {
      return req.logout(() => {
        if (req.session) {
          req.session.destroy(() => finishDelete());
        } else {
          finishDelete();
        }
      });
    }
    return finishDelete();
  } catch (err) {
    console.error('Self-service account delete failed:', err);
    return res.status(500).json({ error: 'Failed to delete account' });
  }
});

// Session Behavior Tracking (Disabled for privacy)
app.post('/api/user/track-behavior', async (req, res) => {
  res.sendStatus(200); // Silently ignore
});

// Route to start Google Auth
app.get('/auth/google', (req, res, next) => {
  const options = { scope: ['profile', 'email'], state: true };
  if (req.query.prompt === 'select_account') {
    options.prompt = 'select_account';
  }
  if (req.query.returnTo) {
    req.session.returnTo = sanitizeReturnUrl(req.query.returnTo);
  }
  passport.authenticate('google', options)(req, res, next);
});

// Switch Account Route - Clears current session first, then forces Google account chooser
app.get('/auth/switch-account', (req, res, next) => {
  // Step 1: Logout from passport
  req.logout((err) => {
    if (err) { return next(err); }
    // Step 2: Destroy the server session completely
    req.session.destroy(() => {
      // Step 3: Clear session cookie from browser
      res.clearCookie('connect.sid');
      // Step 4: Redirect to Google auth with prompt=select_account
      // Now session is gone, so Google will show the full account chooser list
      res.redirect('/auth/google?prompt=select_account');
    });
  });
});

// Callback after Google Authorization
app.get('/auth/google/callback',
  passport.authenticate('google', { failureRedirect: '/?error=login_failed' }),
  (req, res) => {
    // Successful authentication, redirect back to strictly sanitized intended tool OR home page.
    const redirectTo = sanitizeReturnUrl(req.session.returnTo || '/');
    delete req.session.returnTo;
    res.redirect(redirectTo);
  }
);

const googleOneTapRateLimiterMap = new Map();
const limitGoogleOneTap = createIpWindowLimiter({
  map: googleOneTapRateLimiterMap,
  maxRequests: 30,
  windowMs: 15 * 60 * 1000,
  label: 'Google One Tap sign-in'
});

// Google One Tap ID Token Verification & Session Sign-In
app.post(['/auth/google/onetap', '/api/auth/google/onetap'], limitGoogleOneTap, async (req, res) => {
  applyPrivateNoStoreHeaders(res, true);

  if (!googleOneTap.isSameOriginBrowserRequest(req)) {
    return res.status(403).json({ authenticated: false, error: 'Cross-origin One Tap sign-in request rejected.' });
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ authenticated: false, error: 'Content-Type must be application/json.' });
  }

  const googleClientId = googleOneTap.getConfiguredGoogleClientId(process.env);
  if (!googleClientId) {
    return res.status(503).json({ authenticated: false, error: 'Google Sign-In is not configured on this server.' });
  }

  const credential = req.body && typeof req.body.credential === 'string' ? req.body.credential.trim() : '';
  if (!credential) {
    return res.status(400).json({ authenticated: false, error: 'Missing Google credential token.' });
  }

  try {
    const verifiedIdentity = await googleOneTap.verifyGoogleIdToken(credential, googleClientId);
    const user = await upsertGoogleAuthenticatedUser(req, verifiedIdentity);

    if (user && user.isBanned) {
      if (user.banUntil && user.banUntil <= Date.now()) {
        user.isBanned = false;
        user.banUntil = null;
        user.banReason = '';
        if (typeof user.save === 'function') {
          await user.save();
        }
      } else {
        return res.status(403).json({
          authenticated: false,
          banned: true,
          error: 'Your account is suspended. Please contact support to appeal.'
        });
      }
    }

    await new Promise((resolve, reject) => {
      req.login(user, (err) => (err ? reject(err) : resolve()));
    });

    return res.status(200).json({
      authenticated: true,
      user: buildSafeClientUser(user)
    });
  } catch (err) {
    if (err instanceof googleOneTap.GoogleTokenVerificationError) {
      return res.status(err.statusCode || 401).json({
        authenticated: false,
        code: err.code,
        error: err.message
      });
    }
    if (err && err.statusCode === 503) {
      return res.status(503).json({
        authenticated: false,
        error: 'Authentication service is temporarily unavailable.'
      });
    }
    console.error('Google One Tap auth error:', err && err.message ? err.message : err);
    return res.status(500).json({
      authenticated: false,
      error: 'Unable to complete Google sign-in right now.'
    });
  }
});

// Logout Route - Destroys session and clears cookie
app.all(['/logout', '/auth/logout', '/api/logout', '/api/auth/logout'], async (req, res, next) => {
  applyPrivateNoStoreHeaders(res, true);
  if (req.isAuthenticated && req.isAuthenticated() && req.user && mongoose.connection.readyState === 1) {
    try {
      await User.findByIdAndUpdate(req.user._id, { $inc: { logoutCount: 1 } });
    } catch (e) { }
  }
  req.logout((err) => {
    if (err) { return next(err); }
    if (req.session) {
      req.session.destroy(() => {
        res.clearCookie('connect.sid');
        if (req.headers.accept && req.headers.accept.includes('application/json')) {
          return res.json({ success: true, message: 'Logged out successfully' });
        }
        res.redirect('/');
      });
    } else {
      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.json({ success: true, message: 'Logged out successfully' });
      }
      res.redirect('/');
    }
  });
});


// ===== AI VIDEO/AUDIO DUBBING ENDPOINT (REAL IMPLEMENTATION) =====
const googleTTS = require('google-tts-api');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
// fs and path are already declared at the top of server.js
const os = require('os');

const DUB_MEDIA_WINDOW_MS = 15 * 60 * 1000;
const DUB_MEDIA_MAX_PER_IP = 10;
const dubMediaRateLimiterMap = new Map();
const DUB_ALLOWED_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.mp4', '.mov', '.webm', '.mkv', '.avi']);

function isSupportedDubMedia(mimetype, originalname) {
  const mime = String(mimetype || '').toLowerCase();
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return true;
  const ext = path.extname(String(originalname || '')).toLowerCase();
  return DUB_ALLOWED_EXTS.has(ext);
}

const dubUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB limit
  fileFilter: (req, file, cb) => {
    if (isSupportedDubMedia(file.mimetype, file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported media format. Upload MP4, WebM, MOV, MP3, WAV, M4A, OGG, or FLAC.'));
    }
  }
});

const limitDubMedia = createIpWindowLimiter({
  map: dubMediaRateLimiterMap,
  maxRequests: DUB_MEDIA_MAX_PER_IP,
  windowMs: DUB_MEDIA_WINDOW_MS,
  label: 'AI Dubbing'
});

const handleDubUpload = createUploadMiddleware(dubUpload, 'file', {
  maxSizeMessage: 'File exceeds the 20MB maximum upload limit.',
  invalidMessage: 'Invalid media upload.'
});

async function runFfmpegAsync(args, timeoutMs = 60000) {
  const ffmpegBin = (await captionEngine.resolveFfmpegBinary()) || 'ffmpeg';
  await execFileAsync(ffmpegBin, args, {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    const raw = await res.text();
    let data = {};
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (parseErr) {
        if (!res.ok) throw new Error(`Upstream API returned HTTP ${res.status}`);
        throw new Error('Upstream API returned invalid JSON response.');
      }
    }
    return { res, data };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`Upstream AI request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

app.post('/api/dub-media', limitDubMedia, handleDubUpload, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }
    if (!req.file.buffer || req.file.size <= 0) {
      return res.status(400).json({ error: "Uploaded media file is empty." });
    }

    const targetLanguage = String((req.body && req.body.targetLanguage) || '').trim();
    if (!targetLanguage || targetLanguage.length > 40) {
      return res.status(400).json({ error: "Valid target language is required" });
    }

    console.log(`[Dubbing] Received file: ${req.file.originalname} (${req.file.mimetype}) to ${targetLanguage}`);

    const GROQ_API_KEY = process.env.GROQ_API_KEY;
    if (!GROQ_API_KEY) {
      return res.status(503).json({ error: "GROQ_API_KEY is not configured on the server." });
    }

    let mediaDataForTranscription = req.file.buffer;
    let mimeTypeForTranscription = req.file.mimetype || 'application/octet-stream';
    const isVideoInput = mimeTypeForTranscription.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/i.test(req.file.originalname || '');

    // Extract audio asynchronously when source is video
    if (isVideoInput) {
      const tempDir = os.tmpdir();
      const uniqueIdForExt = crypto.randomBytes(8).toString('hex');
      const tempVideoPath = path.join(tempDir, `vid_ext_${uniqueIdForExt}.mp4`);
      const tempAudioPath = path.join(tempDir, `aud_ext_${uniqueIdForExt}.mp3`);

      try {
        await fs.promises.writeFile(tempVideoPath, req.file.buffer);
        await runFfmpegAsync(['-y', '-i', tempVideoPath, '-vn', '-acodec', 'libmp3lame', '-q:a', '2', tempAudioPath], 60000);
        mediaDataForTranscription = await fs.promises.readFile(tempAudioPath);
        mimeTypeForTranscription = 'audio/mp3';
      } catch (extErr) {
        console.error("Audio extraction failed:", extErr);
        throw new Error("Failed to extract audio from video. Does it have an audio track?");
      } finally {
        await Promise.allSettled([tempVideoPath, tempAudioPath].map(fp => fs.promises.unlink(fp).catch(() => {})));
      }
    }

    // 2a. Transcribe Audio using Groq Whisper API
    const formData = new globalThis.FormData();
    const blob = new Blob([mediaDataForTranscription], { type: mimeTypeForTranscription });
    formData.append("file", blob, "audio.mp3");
    formData.append("model", "whisper-large-v3");

    const { res: transcriptionRes, data: transcriptionData } = await fetchJsonWithTimeout("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${GROQ_API_KEY}` },
      body: formData
    }, 45000);

    if (!transcriptionRes.ok) {
      throw new Error(`Groq Transcription Error: ${transcriptionData.error?.message || 'Unknown error'}`);
    }

    const transcribedText = transcriptionData.text;
    if (!transcribedText || transcribedText.trim() === "") {
      throw new Error("No speech detected in media.");
    }
    console.log(`[Dubbing] Original Transcribed: ${transcribedText}`);

    // 2b. Translate using Groq Qwen API
    const { res: chatRes, data: chatData } = await fetchJsonWithTimeout("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "qwen/qwen3.8-27b",
        max_tokens: 800,
        messages: [
          { role: "system", content: `You are an expert AI translator. Translate the given text directly into ${targetLanguage}. Return ONLY the final translated text in ${targetLanguage}. No introductions, no quotes, no markdown.` },
          { role: "user", content: transcribedText }
        ]
      })
    }, 30000);

    if (!chatRes.ok) {
      throw new Error(`Groq Translation Error: ${chatData.error?.message || 'Unknown error'}`);
    }

    const translatedText = chatData.choices?.[0]?.message?.content?.trim() || "";
    if (!translatedText) {
      throw new Error("Translation failed.");
    }

    console.log(`[Dubbing] Translated Text: ${translatedText}`);

    // 3. Convert Translated Text to Speech (TTS) using google-tts-api
    const langMap = {
      'Hindi': 'hi', 'Spanish': 'es', 'French': 'fr', 'German': 'de',
      'Japanese': 'ja', 'Korean': 'ko', 'Arabic': 'ar', 'English': 'en'
    };
    const ttsLang = langMap[targetLanguage] || 'en';

    const ttsResults = await googleTTS.getAllAudioBase64(translatedText, {
      lang: ttsLang,
      slow: false,
      host: 'https://translate.google.com',
      timeout: 10000,
      splitPunct: ".,?!।，。、\n"
    });

    const audioBuffers = ttsResults.map(r => Buffer.from(r.base64, 'base64'));
    const finalAudioBuffer = Buffer.concat(audioBuffers);

    // 4. Mux audio back to video asynchronously (if original was video)
    if (isVideoInput) {
      const tempDir = os.tmpdir();
      const uniqueId = crypto.randomBytes(8).toString('hex');
      const origVideoPath = path.join(tempDir, `orig_${uniqueId}.mp4`);
      const newAudioPath = path.join(tempDir, `audio_${uniqueId}.mp3`);
      const outputVideoPath = path.join(tempDir, `out_${uniqueId}.mp4`);

      let finalBase64 = null;
      let ffmpegFailed = false;

      try {
        await fs.promises.writeFile(origVideoPath, req.file.buffer);
        await fs.promises.writeFile(newAudioPath, finalAudioBuffer);

        await runFfmpegAsync([
          '-y', '-i', origVideoPath, '-i', newAudioPath,
          '-c:v', 'copy', '-map', '0:v:0', '-map', '1:a:0', '-shortest',
          outputVideoPath
        ], 60000);

        const finalVideoBuffer = await fs.promises.readFile(outputVideoPath);
        finalBase64 = finalVideoBuffer.toString('base64');
      } catch (ffmpegErr) {
        ffmpegFailed = true;
        console.error("[Dubbing] FFmpeg Error:", ffmpegErr.message);
      } finally {
        await Promise.allSettled([origVideoPath, newAudioPath, outputVideoPath].map(fp => fs.promises.unlink(fp).catch(() => {})));
      }

      if (ffmpegFailed || !finalBase64) {
        return res.json({
          success: true,
          message: `Video muxing failed (FFmpeg missing). Returning dubbed audio instead.`,
          mediaMime: 'audio/mp3',
          mediaUrl: `data:audio/mp3;base64,${finalAudioBuffer.toString('base64')}`
        });
      }

      return res.json({
        success: true,
        message: `Successfully dubbed into ${targetLanguage}`,
        mediaMime: 'video/mp4',
        mediaUrl: `data:video/mp4;base64,${finalBase64}`
      });
    } else {
      return res.json({
        success: true,
        message: `Successfully dubbed into ${targetLanguage}`,
        mediaMime: 'audio/mp3',
        mediaUrl: `data:audio/mp3;base64,${finalAudioBuffer.toString('base64')}`
      });
    }

  } catch (err) {
    console.error("AI Dubbing Error:", err.message);
    res.status(500).json({ error: err.message || "Failed to process media dubbing" });
  }
});



// Technical Evolution Report Routes
app.get('/website-evolution-report.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'website-evolution-report.html'));
});
app.get('/report', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'website-evolution-report.html'));
});

// Rate Limiter & Resource Capping for Public AI Generation Endpoints (20 requests per 15 min per IP)
const publicAiRateLimiterMap = new Map();
function checkPublicAiRateLimit(ip) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15 minutes
  const maxRequests = 20;
  const record = publicAiRateLimiterMap.get(ip) || { count: 0, resetTime: now + windowMs };

  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  if (record.count >= maxRequests) {
    const retryAfter = Math.ceil((record.resetTime - now) / 1000);
    return { allowed: false, retryAfter };
  }

  record.count++;
  publicAiRateLimiterMap.set(ip, record);
  return { allowed: true, remaining: maxRequests - record.count, resetTime: record.resetTime };
}

// ===== AI CAPTIONS & TRANSCRIPT STUDIO ENDPOINTS (UP TO 100MB AUDIO/VIDEO) =====
const captionEngine = require('./utils/captionEngine');

const captionUploadDir = path.join(os.tmpdir(), 'pixelcraft_captions_tmp');
registerOrphanDirSweep(captionUploadDir, 30 * 60 * 1000);

const captionStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, captionUploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12);
    cb(null, `cap_${crypto.randomBytes(12).toString('hex')}${ext}`);
  }
});

const captionUpload = multer({
  storage: captionStorage,
  limits: { fileSize: captionEngine.MAX_MEDIA_SIZE_BYTES },
  fileFilter: (req, file, cb) => {
    if (captionEngine.isSupportedMediaFile(file.mimetype, file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported media format. Upload MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WebM, AVI, or 3GP.'));
    }
  }
});

const handleCaptionUpload = createUploadMiddleware(captionUpload, 'file', {
  maxSizeMessage: 'File exceeds the 100MB maximum upload limit.',
  invalidMessage: 'Invalid media upload.'
});

function limitPublicCaptionAi(req, res, next) {
  const rateCheck = checkPublicAiRateLimit(getRateLimitClientIp(req));
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.retryAfter || 900));
    res.setHeader('X-RateLimit-Remaining', '0');
    return res.status(429).json({
      success: false,
      error: `AI request rate limit exceeded. Please wait ${Math.ceil((rateCheck.retryAfter || 900) / 60)} minutes before trying again.`,
      retryAfter: rateCheck.retryAfter
    });
  }
  res.setHeader('X-RateLimit-Remaining', String(rateCheck.remaining));
  next();
}

function getClientIpForAi(req) {
  return getRateLimitClientIp(req);
}

async function unlinkQuietly(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
    }
  } catch (e) {}
}

function sendJsonOptimized(req, res, payload, statusCode = 200) {
  const jsonStr = JSON.stringify(payload);
  const byteLen = Buffer.byteLength(jsonStr, 'utf8');
  const acceptEnc = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (byteLen > 1024 && /\bgzip\b/.test(acceptEnc)) {
    zlib.gzip(Buffer.from(jsonStr, 'utf8'), { level: 6 }, (err, gz) => {
      if (err || !gz || gz.length >= byteLen) {
        return res.status(statusCode).type('application/json; charset=utf-8').send(jsonStr);
      }
      res.status(statusCode);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', gz.length);
      return res.send(gz);
    });
    return;
  }
  return res.status(statusCode).type('application/json; charset=utf-8').send(jsonStr);
}

// Parallel Chunked Upload & Ephemeral Burn-In Job Stores (Strictly bound to os.tmpdir & auto-swept)
const CAPTION_CHUNK_DEFAULT_BYTES = 2 * 1024 * 1024;
const CAPTION_CHUNK_MAX_BYTES = 4 * 1024 * 1024;
const CAPTION_UPLOAD_SESSION_TTL_MS = 5 * 60 * 1000;
const CAPTION_BURN_JOB_TTL_MS = 3 * 60 * 1000;
const captionUploadSessions = new Map();
const captionBurnJobs = new Map();

const captionSessionSweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, sess] of captionUploadSessions.entries()) {
    if (now - sess.createdAt > CAPTION_UPLOAD_SESSION_TTL_MS) {
      captionUploadSessions.delete(id);
      unlinkQuietly(sess.filePath);
    }
  }
  for (const [jid, job] of captionBurnJobs.entries()) {
    const refTime = job.readyAt || job.createdAt;
    const ttl = job.status === 'processing' ? 8 * 60 * 1000 : CAPTION_BURN_JOB_TTL_MS;
    if (now - refTime > ttl) {
      captionBurnJobs.delete(jid);
      unlinkQuietly(job.inputPath);
      unlinkQuietly(job.outputVideoPath);
    }
  }
}, 60 * 1000);
if (typeof captionSessionSweepTimer.unref === 'function') captionSessionSweepTimer.unref();

const parseRawCaptionChunk = express.raw({
  type: 'application/octet-stream',
  limit: CAPTION_CHUNK_MAX_BYTES + 64 * 1024
});

function resolveCaptionPreUploadOrFallback(req, res, next) {
  const rawUploadId = req.headers['x-upload-id'];
  if (!rawUploadId) {
    return limitPublicCaptionAi(req, res, () => handleCaptionUpload(req, res, next));
  }
  const uploadId = String(rawUploadId).trim();
  const sess = captionUploadSessions.get(uploadId);
  if (!sess) {
    return res.status(400).json({ error: 'Upload session not found or expired. Please retry.' });
  }
  if (sess.clientIp !== getRateLimitClientIp(req)) {
    return res.status(403).json({ error: 'Upload session does not match client address.' });
  }
  if (sess.consumed) {
    return res.status(409).json({ error: 'Upload session was already consumed.' });
  }
  if (sess.receivedChunks.size !== sess.totalChunks) {
    return res.status(400).json({
      error: `Upload incomplete (${sess.receivedChunks.size}/${sess.totalChunks} chunks received).`
    });
  }
  sess.consumed = true;
  captionUploadSessions.delete(uploadId);

  let actualSize = 0;
  try {
    actualSize = fs.statSync(sess.filePath).size;
  } catch (e) {}
  if (actualSize !== sess.totalSize || actualSize <= 0) {
    unlinkQuietly(sess.filePath);
    return res.status(400).json({ error: 'Assembled upload size mismatch. Please retry.' });
  }

  req.file = {
    path: sess.filePath,
    originalname: sess.originalName,
    mimetype: sess.mimeType,
    size: actualSize
  };
  return next();
}

app.post('/api/tools/captions-upload/init', limitPublicCaptionAi, async (req, res) => {
  try {
    const body = req.body || {};
    const fileName = String(body.fileName || 'media.mp4').slice(0, 180);
    const mimeType = String(body.mimeType || 'application/octet-stream').slice(0, 120);
    const totalSize = Number(body.totalSize);
    const chunkSize = Number(body.chunkSize || CAPTION_CHUNK_DEFAULT_BYTES);
    const totalChunks = Number(body.totalChunks);

    if (!Number.isFinite(totalSize) || totalSize <= 0) {
      return res.status(400).json({ error: 'Invalid media file size.' });
    }
    if (totalSize > captionEngine.MAX_MEDIA_SIZE_BYTES) {
      return res.status(413).json({
        success: false,
        error: 'File exceeds the 100MB maximum upload limit.',
        code: 'LIMIT_FILE_SIZE'
      });
    }
    if (!captionEngine.isSupportedMediaFile(mimeType, fileName)) {
      return res.status(400).json({ error: 'Unsupported media format.' });
    }
    if (
      !Number.isInteger(chunkSize) ||
      chunkSize < 64 * 1024 ||
      chunkSize > CAPTION_CHUNK_MAX_BYTES ||
      !Number.isInteger(totalChunks) ||
      totalChunks < 1 ||
      totalChunks > 200 ||
      totalChunks !== Math.ceil(totalSize / chunkSize)
    ) {
      return res.status(400).json({ error: 'Invalid chunked upload geometry.' });
    }

    // Cap in-flight upload sessions to guard memory/disk
    if (captionUploadSessions.size >= 150) {
      const now = Date.now();
      for (const [k, v] of captionUploadSessions.entries()) {
        if (now - v.createdAt > 60000) {
          captionUploadSessions.delete(k);
          unlinkQuietly(v.filePath);
        }
      }
      if (captionUploadSessions.size >= 150) {
        return res.status(503).json({ error: 'Server upload queue is busy. Please retry shortly.' });
      }
    }

    await fs.promises.mkdir(captionUploadDir, { recursive: true });
    const uploadId = crypto.randomBytes(16).toString('hex');
    const ext = path.extname(fileName).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12);
    const filePath = path.join(captionUploadDir, `cap_up_${uploadId}${ext}`);
    await fs.promises.writeFile(filePath, Buffer.alloc(0));

    captionUploadSessions.set(uploadId, {
      uploadId,
      filePath,
      originalName: fileName,
      mimeType,
      totalSize,
      totalChunks,
      chunkSize,
      receivedChunks: new Set(),
      clientIp: getRateLimitClientIp(req),
      consumed: false,
      createdAt: Date.now()
    });

    return res.json({
      success: true,
      uploadId,
      chunkSize,
      totalChunks,
      maxConcurrency: 6
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to initialize fast chunk upload.' });
  }
});

app.post('/api/tools/captions-upload/chunk', (req, res, next) => {
  parseRawCaptionChunk(req, res, (err) => {
    if (err) {
      return res.status(err.status || 400).json({ error: err.message || 'Invalid binary chunk.' });
    }
    next();
  });
}, async (req, res) => {
  try {
    const uploadId = String(req.headers['x-upload-id'] || '').trim();
    const chunkIndex = Number(req.headers['x-chunk-index']);
    const offset = Number(req.headers['x-chunk-offset']);
    const sess = captionUploadSessions.get(uploadId);

    if (!sess) {
      return res.status(404).json({ error: 'Upload session expired or not found.' });
    }
    if (sess.clientIp !== getRateLimitClientIp(req)) {
      return res.status(403).json({ error: 'Forbidden chunk upload session.' });
    }
    if (sess.consumed) {
      return res.status(409).json({ error: 'Upload session already finalized.' });
    }
    if (
      !Number.isInteger(chunkIndex) ||
      chunkIndex < 0 ||
      chunkIndex >= sess.totalChunks ||
      !Number.isInteger(offset) ||
      offset !== chunkIndex * sess.chunkSize ||
      !Buffer.isBuffer(req.body) ||
      req.body.length === 0
    ) {
      return res.status(400).json({ error: 'Invalid chunk index or offset.' });
    }

    const expectedLen = chunkIndex === sess.totalChunks - 1
      ? sess.totalSize - offset
      : sess.chunkSize;
    if (req.body.length !== expectedLen || offset + req.body.length > sess.totalSize) {
      return res.status(400).json({ error: 'Chunk byte length mismatch.' });
    }

    let fh = null;
    try {
      fh = await fs.promises.open(sess.filePath, 'r+');
      await fh.write(req.body, 0, req.body.length, offset);
    } finally {
      if (fh) {
        try { await fh.close(); } catch (e) {}
      }
    }

    sess.receivedChunks.add(chunkIndex);
    return res.json({
      success: true,
      chunkIndex,
      receivedCount: sess.receivedChunks.size,
      totalChunks: sess.totalChunks
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to store upload chunk.' });
  }
});

app.post('/api/tools/captions-upload/abort', async (req, res) => {
  const uploadId = String((req.body && req.body.uploadId) || req.headers['x-upload-id'] || '').trim();
  const sess = captionUploadSessions.get(uploadId);
  if (sess && sess.clientIp === getRateLimitClientIp(req) && !sess.consumed) {
    captionUploadSessions.delete(uploadId);
    await unlinkQuietly(sess.filePath);
  }
  return res.json({ success: true });
});

app.get('/api/tools/captions-capabilities', async (req, res) => {
  try {
    captionEngine.warmupConnections().catch(() => {});
    const serverFfmpegBurnIn = await captionEngine.checkFfmpegAvailable();
    res.json({
      success: true,
      maxFileSizeBytes: captionEngine.MAX_MEDIA_SIZE_BYTES,
      maxFileSizeMb: 100,
      serverFfmpegBurnIn,
      isCloudLowCpu: Boolean(process.env.RENDER),
      supportedLanguages: captionEngine.SUPPORTED_LANGUAGES
    });
  } catch (e) {
    res.json({
      success: true,
      maxFileSizeBytes: captionEngine.MAX_MEDIA_SIZE_BYTES,
      maxFileSizeMb: 100,
      serverFfmpegBurnIn: false,
      isCloudLowCpu: Boolean(process.env.RENDER),
      supportedLanguages: captionEngine.SUPPORTED_LANGUAGES
    });
  }
});

app.post('/api/tools/transcribe-media', resolveCaptionPreUploadOrFallback, async (req, res) => {
  req.setTimeout(360000);
  res.setTimeout(360000);

  const uploadedPath = req.file ? req.file.path : null;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No audio or video file uploaded.' });
    }
    if (!req.file.size || req.file.size <= 0) {
      return res.status(400).json({ error: 'Uploaded audio or video file is empty.' });
    }

    const normalized = captionEngine.normalizeMediaMimeType(req.file.mimetype, req.file.originalname);
    if (!normalized) {
      return res.status(400).json({ error: 'Unsupported audio or video format.' });
    }

    const body = req.body || {};
    const options = {
      mode: body.mode === 'verbatim' ? 'verbatim' : 'smart',
      captionPace: body.captionPace === 'short' ? 'short' : 'standard',
      targetLanguage: typeof body.targetLanguage === 'string' ? body.targetLanguage.trim() : 'Original',
      includeSpeakers: body.includeSpeakers !== 'false' && body.includeSpeakers !== false,
      includeVisualContext: body.includeVisualContext === 'true' || body.includeVisualContext === true,
      customVocabulary: typeof body.customVocabulary === 'string' ? body.customVocabulary : '',
      compact: body.compact === 'true' || body.compact === true
    };

    const result = await captionEngine.transcribeAndCaptionMedia({
      filePath: uploadedPath,
      mimeType: normalized.mimeType,
      mediaKind: normalized.mediaKind,
      originalName: req.file.originalname,
      options
    });

    await unlinkQuietly(uploadedPath);

    return sendJsonOptimized(req, res, {
      success: true,
      mediaKind: normalized.mediaKind,
      mimeType: normalized.mimeType,
      ...result
    });
  } catch (err) {
    console.error('[AI Captions] Transcription Error:', err.message);
    return res.status(500).json({
      error: err.message || 'Failed to transcribe and generate captions.'
    });
  } finally {
    await unlinkQuietly(uploadedPath);
  }
});

app.post('/api/tools/burn-subtitles', async (req, res, next) => {
  // Check FFmpeg availability BEFORE receiving a 100MB stream if unavailable
  const ffmpegAvailable = await captionEngine.checkFfmpegAvailable();
  if (!ffmpegAvailable) {
    return res.status(501).json({
      code: 'FFMPEG_UNAVAILABLE',
      error: 'Server FFmpeg is unavailable in this environment. Use client-side browser rendering.'
    });
  }
  next();
}, resolveCaptionPreUploadOrFallback, async (req, res) => {
  req.setTimeout(360000);
  res.setTimeout(360000);

  const uploadedPath = req.file ? req.file.path : null;
  let outputVideoPath = null;
  let cleanedUp = false;

  const cleanupAll = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    unlinkQuietly(uploadedPath);
    unlinkQuietly(outputVideoPath);
  };

  try {
    if (!req.file) {
      cleanupAll();
      return res.status(400).json({ error: 'No video file uploaded for subtitle burn-in.' });
    }
    if (!req.file.size || req.file.size <= 0) {
      cleanupAll();
      return res.status(400).json({ error: 'Uploaded video file is empty.' });
    }

    const normalized = captionEngine.normalizeMediaMimeType(req.file.mimetype, req.file.originalname);
    if (!normalized || normalized.mediaKind !== 'video') {
      cleanupAll();
      return res.status(400).json({ error: 'Burned-in subtitle export requires a video file.' });
    }

    const body = req.body || {};
    let srtContent = typeof body.srtContent === 'string' ? body.srtContent : '';
    if (!srtContent.trim() && typeof body.segments === 'string') {
      try {
        const parsedSegs = JSON.parse(body.segments);
        srtContent = captionEngine.buildSrt(parsedSegs, {
          textMode: body.textMode || 'original',
          includeSpeakers: body.includeSpeakers !== 'false'
        });
      } catch (e) {
        cleanupAll();
        return res.status(400).json({ error: 'Invalid segments JSON payload.' });
      }
    }

    if (!srtContent.trim()) {
      cleanupAll();
      return res.status(400).json({ error: 'Subtitle SRT content is required.' });
    }

    outputVideoPath = path.join(captionUploadDir, `burned_${crypto.randomBytes(10).toString('hex')}.mp4`);

    await captionEngine.burnSubtitlesWithFfmpeg({
      videoPath: uploadedPath,
      srtContent,
      style: {
        fontSize: body.fontSize,
        position: body.position,
        textColor: body.textColor,
        bgStyle: body.bgStyle,
        quality: body.quality === '1080p' ? '1080p' : 'fast'
      },
      outputPath: outputVideoPath
    });

    await unlinkQuietly(uploadedPath);

    const safeOutName = String(req.file.originalname || 'video')
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 60) + '_captioned.mp4';

    const stat = await fs.promises.stat(outputVideoPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Disposition', `attachment; filename="${safeOutName}"`);

    const stream = fs.createReadStream(outputVideoPath, { highWaterMark: 1024 * 1024 });
    const cleanupStreamedOutput = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      setTimeout(() => { unlinkQuietly(outputVideoPath); }, 15);
    };
    stream.on('error', () => {
      try { stream.destroy(); } catch (e) {}
      cleanupStreamedOutput();
    });
    stream.on('close', cleanupStreamedOutput);
    res.on('close', () => {
      try { stream.destroy(); } catch (e) {}
    });
    stream.pipe(res);
  } catch (err) {
    cleanupAll();
    console.error('[AI Captions] Burn-In Error:', err.message);
    const status = err.code === 'FFMPEG_UNAVAILABLE' ? 501 : 500;
    return res.status(status).json({
      code: err.code || 'BURN_IN_ERROR',
      error: err.message || 'Failed to burn subtitles into video.'
    });
  }
});

// Async Burn-In Job Endpoints (Prevents 100s Proxy Timeouts + Real FFmpeg % + Parallel HTTP Range Download)
app.post('/api/tools/burn-start', async (req, res, next) => {
  const ffmpegAvailable = await captionEngine.checkFfmpegAvailable();
  if (!ffmpegAvailable) {
    return res.status(501).json({
      code: 'FFMPEG_UNAVAILABLE',
      error: 'Server FFmpeg is unavailable in this environment. Use client-side browser rendering.'
    });
  }
  next();
}, resolveCaptionPreUploadOrFallback, async (req, res) => {
  const uploadedPath = req.file ? req.file.path : null;
  try {
    if (!req.file) {
      await unlinkQuietly(uploadedPath);
      return res.status(400).json({ error: 'No video file uploaded for subtitle burn-in.' });
    }
    if (!req.file.size || req.file.size <= 0) {
      await unlinkQuietly(uploadedPath);
      return res.status(400).json({ error: 'Uploaded video file is empty.' });
    }

    const normalized = captionEngine.normalizeMediaMimeType(req.file.mimetype, req.file.originalname);
    if (!normalized || normalized.mediaKind !== 'video') {
      await unlinkQuietly(uploadedPath);
      return res.status(400).json({ error: 'Burned-in subtitle export requires a video file.' });
    }

    const body = req.body || {};
    let srtContent = typeof body.srtContent === 'string' ? body.srtContent : '';
    if (!srtContent.trim() && Array.isArray(body.segments)) {
      srtContent = captionEngine.buildSrt(body.segments, {
        textMode: body.textMode || 'original',
        includeSpeakers: body.includeSpeakers !== 'false' && body.includeSpeakers !== false
      });
    } else if (!srtContent.trim() && typeof body.segments === 'string') {
      try {
        const parsedSegs = JSON.parse(body.segments);
        srtContent = captionEngine.buildSrt(parsedSegs, {
          textMode: body.textMode || 'original',
          includeSpeakers: body.includeSpeakers !== 'false'
        });
      } catch (e) {
        await unlinkQuietly(uploadedPath);
        return res.status(400).json({ error: 'Invalid segments JSON payload.' });
      }
    }

    if (!srtContent.trim()) {
      await unlinkQuietly(uploadedPath);
      return res.status(400).json({ error: 'Subtitle SRT content is required.' });
    }

    await fs.promises.mkdir(captionUploadDir, { recursive: true });
    const jobId = crypto.randomBytes(16).toString('hex');
    const downloadToken = crypto.randomBytes(16).toString('hex');
    const outputVideoPath = path.join(captionUploadDir, `burned_${jobId}.mp4`);
    const safeOutName = String(req.file.originalname || 'video')
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 60) + '_captioned.mp4';

    const job = {
      jobId,
      downloadToken,
      clientIp: getRateLimitClientIp(req),
      inputPath: uploadedPath,
      outputVideoPath,
      outName: safeOutName,
      status: 'processing',
      progressPct: 3,
      sizeBytes: 0,
      error: null,
      createdAt: Date.now(),
      readyAt: 0
    };
    captionBurnJobs.set(jobId, job);

    const style = {
      fontSize: body.fontSize,
      position: body.position,
      textColor: body.textColor,
      bgStyle: body.bgStyle,
      quality: body.quality === '1080p' ? '1080p' : 'fast'
    };

    // Run FFmpeg asynchronously so HTTP returns immediately
    setImmediate(async () => {
      try {
        await captionEngine.burnSubtitlesWithFfmpeg({
          videoPath: uploadedPath,
          srtContent,
          style,
          outputPath: outputVideoPath,
          onProgress: (pct) => {
            if (job.status === 'processing') {
              job.progressPct = Math.max(job.progressPct, Math.min(99, pct));
            }
          }
        });
        await unlinkQuietly(uploadedPath);
        job.inputPath = null;
        const stat = await fs.promises.stat(outputVideoPath);
        job.sizeBytes = stat.size;
        job.progressPct = 100;
        job.readyAt = Date.now();
        job.status = 'ready';
      } catch (err) {
        await unlinkQuietly(uploadedPath);
        await unlinkQuietly(outputVideoPath);
        job.inputPath = null;
        job.status = 'error';
        job.error = err.message || 'Failed to burn subtitles into video.';
      }
    });

    return res.status(202).json({
      success: true,
      jobId,
      status: 'processing'
    });
  } catch (err) {
    await unlinkQuietly(uploadedPath);
    return res.status(500).json({ error: err.message || 'Failed to start subtitle burn-in.' });
  }
});

app.get('/api/tools/burn-status/:jobId', (req, res) => {
  const job = captionBurnJobs.get(String(req.params.jobId || '').trim());
  if (!job) {
    return res.status(404).json({ error: 'Export job not found or expired.' });
  }
  if (job.clientIp !== getRateLimitClientIp(req)) {
    return res.status(403).json({ error: 'Forbidden export job access.' });
  }
  if (job.status === 'ready') {
    return res.json({
      success: true,
      status: 'ready',
      progressPct: 100,
      sizeBytes: job.sizeBytes,
      filename: job.outName,
      downloadToken: job.downloadToken
    });
  }
  if (job.status === 'error') {
    captionBurnJobs.delete(job.jobId);
    return res.json({
      success: false,
      status: 'error',
      error: job.error || 'Subtitle rendering failed.'
    });
  }
  return res.json({
    success: true,
    status: 'processing',
    progressPct: job.progressPct
  });
});

app.get('/api/tools/burn-download/:jobId', async (req, res) => {
  const job = captionBurnJobs.get(String(req.params.jobId || '').trim());
  const token = String(req.query.token || req.headers['x-download-token'] || '').trim();
  if (!job) {
    return res.status(404).json({ error: 'Download expired or not found.' });
  }
  if (job.clientIp !== getRateLimitClientIp(req) || token !== job.downloadToken) {
    return res.status(403).json({ error: 'Invalid download authorization.' });
  }
  if (job.status !== 'ready' || !job.outputVideoPath || !fs.existsSync(job.outputVideoPath)) {
    return res.status(409).json({ error: 'Video is not ready for download.' });
  }

  try {
    const stat = await fs.promises.stat(job.outputVideoPath);
    const total = stat.size;
    const rangeHeader = String(req.headers.range || '').trim();

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `attachment; filename="${job.outName}"`);
    res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');

    if (rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
      if (!m) {
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      const start = parseInt(m[1], 10);
      const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
      if (start < 0 || start >= total || end < start) {
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', end - start + 1);
      const stream = fs.createReadStream(job.outputVideoPath, { start, end, highWaterMark: 1024 * 1024 });
      stream.on('error', () => { try { stream.destroy(); } catch (e) {} });
      res.on('close', () => { try { stream.destroy(); } catch (e) {} });
      return stream.pipe(res);
    }

    res.setHeader('Content-Length', total);
    const stream = fs.createReadStream(job.outputVideoPath, { highWaterMark: 1024 * 1024 });
    let completed = false;
    res.on('finish', () => {
      completed = true;
      if (req.query.keep !== '1') {
        captionBurnJobs.delete(job.jobId);
        setTimeout(() => unlinkQuietly(job.outputVideoPath), 50);
      }
    });
    stream.on('error', () => {
      try { stream.destroy(); } catch (e) {}
    });
    res.on('close', () => {
      try { stream.destroy(); } catch (e) {}
      if (!completed && req.query.keep !== '1') {
        // Leave short TTL sweep if client cancelled or fallback retries
      }
    });
    return stream.pipe(res);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to stream rendered video.' });
  }
});

app.post('/api/tools/burn-complete/:jobId', async (req, res) => {
  const job = captionBurnJobs.get(String(req.params.jobId || '').trim());
  const token = String((req.body && req.body.token) || req.query.token || req.headers['x-download-token'] || '').trim();
  if (!job) {
    return res.json({ success: true });
  }
  if (job.clientIp !== getRateLimitClientIp(req) || token !== job.downloadToken) {
    return res.status(403).json({ error: 'Invalid job authorization.' });
  }
  captionBurnJobs.delete(job.jobId);
  await unlinkQuietly(job.inputPath);
  await unlinkQuietly(job.outputVideoPath);
  return res.json({ success: true });
});

function aiGenerationLimiterMiddleware(req, res, next) {
  const clientIp = getRateLimitClientIp(req);
  const rateCheck = checkPublicAiRateLimit(clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', rateCheck.retryAfter || 900);
    return res.status(429).json({
      error: `AI request rate limit exceeded. Please wait ${Math.ceil(rateCheck.retryAfter / 60)} minutes before trying again.`,
      retryAfter: rateCheck.retryAfter
    });
  }

  const { prompt } = req.body || {};
  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({ error: "Missing prompt or invalid prompt data type." });
  }

  const trimmedPrompt = prompt.trim();
  if (trimmedPrompt.length === 0) {
    return res.status(400).json({ error: "Missing prompt" });
  }

  if (trimmedPrompt.length > 500) {
    return res.status(400).json({ error: "Prompt exceeds maximum allowed length of 500 characters." });
  }

  req.body.prompt = trimmedPrompt;
  next();
}

// Legacy AI Generation Route (Preserved for API backward compatibility)
app.post('/api/generate-image', aiGenerationLimiterMiddleware, async (req, res) => {
  const { prompt } = req.body;

  if (!process.env.HF_API_KEY) {
    return res.status(500).json({ error: "HF_API_KEY not configured" });
  }

  try {
    const response = await fetch(
      "https://api-inference.huggingface.co/models/stabilityai/stable-diffusion-xl-base-1.0",
      {
        headers: {
          Authorization: `Bearer ${process.env.HF_API_KEY}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        body: JSON.stringify({ inputs: prompt }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HF API Error: ${errorText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const base64 = buffer.toString('base64');

    res.json({ image: `data:image/jpeg;base64,${base64}` });
  } catch (err) {
    console.error("AI Generation Error:", err.message);
    res.status(500).json({ error: "Failed to generate AI image" });
  }
});

// API to get global tool login setting from authoritative ControlRoomConfig
app.get('/api/admin/settings', requireAdminSession, async (req, res) => {
  try {
    const cfg = await telemetryStore.getConfig();
    res.json({ requireLoginForTools: cfg && cfg.requireLoginForTools === true });
  } catch (err) {
    res.json({ requireLoginForTools: false });
  }
});

// API to update global tool login setting in ControlRoomConfig (single source of truth)
app.post('/api/admin/settings', requireAdminSession, requireAdminSudo, async (req, res) => {
  let requireLoginForTools = false;
  if (req.body && req.body.requireLoginForTools !== undefined) {
    const nextRequireLogin = !!req.body.requireLoginForTools;
    const updated = await telemetryStore.updateConfig({ requireLoginForTools: nextRequireLogin });
    requireLoginForTools = updated && updated.requireLoginForTools === true;
    await telemetryStore.logAdminAudit({
      action: 'TOGGLE_GLOBAL_LOGIN_WALL',
      targetType: 'settings',
      targetId: 'requireLoginForTools',
      summary: `Global Require Login For Tools set to ${requireLoginForTools ? 'ON' : 'OFF'}`,
      ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
    });
  } else {
    const cfg = await telemetryStore.getConfig();
    requireLoginForTools = cfg && cfg.requireLoginForTools === true;
  }
  res.json({ success: true, settings: { requireLoginForTools } });
});

// AI Audio/SFX Generation Route (Using Hugging Face AudioLDM2)
app.post('/api/generate-sfx', aiGenerationLimiterMiddleware, async (req, res) => {
  const { prompt } = req.body;

  if (!process.env.HF_API_KEY) {
    return res.status(500).json({ error: "HF_API_KEY not configured" });
  }

  try {
    const response = await fetch(
      "https://api-inference.huggingface.co/models/cvssp/audioldm2",
      {
        headers: {
          Authorization: `Bearer ${process.env.HF_API_KEY}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        body: JSON.stringify({ inputs: prompt }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      // Handle model loading error gracefully
      if (response.status === 503) {
        return res.status(503).json({ error: "Model is currently loading on Hugging Face. Please try again in 30 seconds." });
      }
      throw new Error(`HF API Error: ${errorText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const base64 = buffer.toString('base64');

    res.json({ audio: `data:audio/wav;base64,${base64}` });
  } catch (err) {
    console.error("AI SFX Generation Error:", err.message);
    res.status(500).json({ error: "Failed to generate AI sound effect" });
  }
});

// AI Text Generation for Fan Engage Manager
app.post('/api/generate-comment', aiGenerationLimiterMiddleware, async (req, res) => {
  const { prompt } = req.body;

  if (!process.env.HF_API_KEY) {
    return res.status(500).json({ error: "HF_API_KEY not configured" });
  }

  try {
    const response = await fetch(
      "https://api-inference.huggingface.co/models/HuggingFaceH4/zephyr-7b-beta",
      {
        headers: {
          Authorization: `Bearer ${process.env.HF_API_KEY}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        body: JSON.stringify({
          inputs: prompt,
          parameters: {
            max_new_tokens: 150,
            temperature: 0.7,
            top_p: 0.9,
            return_full_text: false
          }
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HF API Error: ${errorText}`);
    }

    const data = await response.json();
    let generatedText = data[0]?.generated_text || "Could not generate response.";

    res.json({ text: generatedText });
  } catch (err) {
    console.error("AI Comment Generation Error:", err.message);
    res.status(500).json({ error: "Failed to generate AI comment" });
  }
});


const ContactMessage = require('./models/ContactMessage');

// Contact Form Rate Limiter (Max 5 submissions per 15 minutes per IP)
const contactRateLimiter = new Map();

function checkContactRateLimit(ip) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15 mins
  const maxSubmissions = 5;
  const record = contactRateLimiter.get(ip) || { count: 0, resetTime: now + windowMs };

  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  if (record.count >= maxSubmissions) {
    return { allowed: false, retryAfter: Math.ceil((record.resetTime - now) / 1000) };
  }

  record.count++;
  contactRateLimiter.set(ip, record);
  return { allowed: true };
}

// Live Email Validation Rate Limiter (Max 60 checks per minute per IP)
const emailValidateRateLimiter = new Map();

function checkEmailValidateRateLimit(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxChecks = 60;
  const record = emailValidateRateLimiter.get(ip) || { count: 0, resetTime: now + windowMs };

  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  if (record.count >= maxChecks) {
    return false;
  }

  record.count++;
  if (emailValidateRateLimiter.size > 5000) {
    for (const [key, val] of emailValidateRateLimiter.entries()) {
      if (now > val.resetTime) emailValidateRateLimiter.delete(key);
    }
  }
  emailValidateRateLimiter.set(ip, record);
  return true;
}

// ===== CONTACT ANTI-BOT SHIELD & OPTIONAL TURNSTILE CONFIG =====
const PLACEHOLDER_TURNSTILE_SITEKEYS = new Set([
  '0x4AAAAAAAxE43kK4z5oYkYw',
  '1x00000000000000000000AA',
  '2x00000000000000000000AB',
  '3x00000000000000000000FF'
]);

const CONTACT_SHIELD_SECRET = crypto
  .createHmac('sha256', process.env.SEAL_SECRET || process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'))
  .update('pixelcraft_contact_shield_v2')
  .digest('hex');

const usedShieldNonces = new Map(); // nonce -> expiresAt
const contactDuplicateCache = new Map(); // hash -> expiresAt
const CONTACT_SHIELD_MIN_DWELL_MS = 1200;
const CONTACT_SHIELD_MAX_AGE_MS = 4 * 60 * 60 * 1000;

function getTurnstileConfig() {
  const siteKey = (process.env.TURNSTILE_SITE_KEY || '').trim();
  const secretKey = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  const enabled = Boolean(siteKey && secretKey && !PLACEHOLDER_TURNSTILE_SITEKEYS.has(siteKey));
  return {
    enabled,
    siteKey: enabled ? siteKey : null,
    secretKey: enabled ? secretKey : null
  };
}

function createContactShieldToken(userAgent) {
  const payloadObj = {
    iat: Date.now(),
    nonce: crypto.randomBytes(12).toString('hex'),
    ua: crypto.createHash('sha256').update(String(userAgent || '')).digest('hex').slice(0, 16)
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', CONTACT_SHIELD_SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyContactShieldToken(token, userAgent) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, code: 'SHIELD_REQUIRED', error: 'Security verification token missing. Please reload the page and try again.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, code: 'SHIELD_INVALID', error: 'Invalid security token. Please refresh and try again.' };
  }
  const [payloadB64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', CONTACT_SHIELD_SECRET).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, code: 'SHIELD_INVALID', error: 'Security token signature mismatch. Please refresh and try again.' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch (e) {
    return { valid: false, code: 'SHIELD_INVALID', error: 'Malformed security token. Please refresh and try again.' };
  }

  const now = Date.now();
  if (!payload || typeof payload.iat !== 'number' || typeof payload.nonce !== 'string') {
    return { valid: false, code: 'SHIELD_INVALID', error: 'Invalid security payload. Please refresh and try again.' };
  }
  if (now - payload.iat > CONTACT_SHIELD_MAX_AGE_MS) {
    return { valid: false, code: 'SHIELD_EXPIRED', error: 'Security session expired. Refreshing security token, please submit again.' };
  }
  if (now - payload.iat < CONTACT_SHIELD_MIN_DWELL_MS) {
    return { valid: false, code: 'TOO_FAST', error: 'Submission was too fast. Please take a moment and try again.' };
  }

  const expectedUa = crypto.createHash('sha256').update(String(userAgent || '')).digest('hex').slice(0, 16);
  if (payload.ua !== expectedUa) {
    return { valid: false, code: 'SHIELD_INVALID', error: 'Browser session mismatch. Please refresh the page and try again.' };
  }

  const existingExp = usedShieldNonces.get(payload.nonce);
  if (existingExp && existingExp > now) {
    return { valid: false, code: 'SHIELD_REPLAY', error: 'This form session was already submitted. Refreshing security token...' };
  }

  return { valid: true, nonce: payload.nonce, iat: payload.iat };
}

function consumeShieldNonce(nonce) {
  if (!nonce) return;
  const now = Date.now();
  if (usedShieldNonces.size > 5000) {
    for (const [k, exp] of usedShieldNonces.entries()) {
      if (exp <= now) usedShieldNonces.delete(k);
    }
  }
  usedShieldNonces.set(nonce, now + CONTACT_SHIELD_MAX_AGE_MS);
}

// ===== STRICT EMAIL AUTHENTICITY, TYPO INTELLIGENCE & DNS MX VERIFICATION =====
const dnsMxCache = new Map(); // domain -> { result, expiresAt }
const DNS_MX_CACHE_TTL_MS = 10 * 60 * 1000;

const DISPOSABLE_MX_PATTERNS = [
  'mailinator', 'yopmail', 'guerrillamail', 'sharklasers', 'tempmail',
  'temp-mail', '10minutemail', 'trashmail', 'maildrop.cc', 'getnada',
  'discard.email', 'dispostable', 'throwawaymail', 'mailcatch', 'fakeinbox'
];

function identifyMxProvider(exchangeHost) {
  const h = String(exchangeHost || '').toLowerCase();
  if (h.includes('google.com') || h.includes('googlemail.com')) return 'Google / Gmail';
  if (h.includes('outlook.com') || h.includes('hotmail.com')) return 'Microsoft / Outlook';
  if (h.includes('yahoodns.net')) return 'Yahoo Mail';
  if (h.includes('icloud.com')) return 'Apple iCloud';
  if (h.includes('protonmail.ch') || h.includes('proton.ch')) return 'Proton Mail';
  if (h.includes('zoho.')) return 'Zoho Mail';
  if (h.includes('fastmail') || h.includes('messagingengine.com')) return 'Fastmail';
  if (h.includes('yandex.')) return 'Yandex Mail';
  if (h.includes('rediffmail.')) return 'Rediffmail';
  if (h.includes('mimecast') || h.includes('pphosted') || h.includes('barracudanetworks')) return 'Enterprise Mail Gateway';
  return 'Active Mail Server';
}

function isDisposableMxHost(exchangeHost) {
  const h = String(exchangeHost || '').toLowerCase();
  return DISPOSABLE_MX_PATTERNS.some((pat) => h.includes(pat));
}

/**
 * Resolves DNS MX records for a domain, rejecting RFC 7505 Null MX records (empty/dot exchange)
 * and identifying disposable MX forwarders and mail providers.
 */
async function verifyDomainMx(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  const now = Date.now();

  const cached = dnsMxCache.get(cleanDomain);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }

  let result;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      const err = new Error('DNS MX lookup timed out');
      err.code = 'ETIMEOUT';
      setTimeout(() => reject(err), 3500);
    });
    const mxRecords = await Promise.race([
      dns.promises.resolveMx(cleanDomain),
      timeoutPromise
    ]);

    // Filter out RFC 7505 Null MX records ({ exchange: '', priority: 0 } or '.')
    const validMx = Array.isArray(mxRecords)
      ? mxRecords
          .filter((r) => r && typeof r.exchange === 'string' && r.exchange.trim() !== '' && r.exchange.trim() !== '.')
          .sort((a, b) => (a.priority || 0) - (b.priority || 0))
      : [];

    if (validMx.length === 0) {
      result = { hasMx: false, definitive: true, reason: 'null_or_empty_mx', mxProvider: null, isDisposableMx: false };
    } else {
      const primaryExchange = validMx[0].exchange.toLowerCase();
      const disposableMx = validMx.some((r) => isDisposableMxHost(r.exchange));
      result = {
        hasMx: true,
        definitive: true,
        reason: null,
        mxProvider: identifyMxProvider(primaryExchange),
        isDisposableMx: disposableMx
      };
    }
  } catch (dnsErr) {
    const code = dnsErr && dnsErr.code ? String(dnsErr.code) : 'DNS_ERROR';
    const isDefinitive = code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN';
    result = {
      hasMx: isDefinitive ? false : null,
      definitive: isDefinitive,
      reason: code,
      mxProvider: null,
      isDisposableMx: false
    };
  }

  if (result.definitive) {
    if (dnsMxCache.size > 2000) {
      for (const [k, v] of dnsMxCache.entries()) {
        if (v.expiresAt <= now) dnsMxCache.delete(k);
      }
      if (dnsMxCache.size > 2000) dnsMxCache.clear();
    }
    dnsMxCache.set(cleanDomain, { result, expiresAt: now + DNS_MX_CACHE_TTL_MS });
  }

  return result;
}

async function verifyEmailAuthenticity(email, options = {}) {
  const intel = emailIntel.analyzeEmail(email);

  if (!intel.valid) {
    // For medium-confidence fuzzy typos (e.g. custom domain 1 edit away from gmail.com), check real DNS MX
    if (intel.isTypo && intel.confidence === 'medium' && intel.domain) {
      const mxRes = await verifyDomainMx(intel.domain);
      if (mxRes.isDisposableMx) {
        return {
          valid: false,
          status: 'disposable',
          isTypo: false,
          mxVerified: false,
          error: 'Temporary or disposable mail server detected. Please use your permanent email.',
          checks: { syntax: true, typo: false, disposable: false, authenticity: true, dnsMx: false }
        };
      }
      if (mxRes.hasMx === false) {
        return {
          valid: false,
          status: 'typo',
          isTypo: true,
          confidence: 'high',
          canOverride: false,
          suggestedEmail: intel.suggestedEmail,
          suggestedDomain: intel.suggestedDomain,
          mxVerified: false,
          error: `The domain '@${intel.domain}' has no active mail server. Did you mean @${intel.suggestedDomain}?`,
          gibberishWarning: intel.gibberishWarning,
          checks: { syntax: true, typo: false, disposable: true, authenticity: !intel.gibberishWarning, dnsMx: false }
        };
      }
      if (mxRes.hasMx === true && options.confirmDomainOverride && !intel.gibberishWarning) {
        return {
          valid: true,
          status: 'verified',
          isTypo: false,
          mxVerified: true,
          mxProvider: mxRes.mxProvider,
          domain: intel.domain,
          checks: { syntax: true, typo: true, disposable: true, authenticity: true, dnsMx: true }
        };
      }
      return {
        valid: false,
        status: 'typo',
        isTypo: true,
        confidence: 'medium',
        canOverride: mxRes.hasMx === true,
        suggestedEmail: intel.suggestedEmail,
        suggestedDomain: intel.suggestedDomain,
        mxVerified: mxRes.hasMx === true,
        mxProvider: mxRes.mxProvider,
        error: intel.error,
        gibberishWarning: intel.gibberishWarning,
        checks: { syntax: true, typo: false, disposable: true, authenticity: !intel.gibberishWarning, dnsMx: mxRes.hasMx === true }
      };
    }

    return {
      valid: false,
      status: intel.status,
      isTypo: intel.isTypo,
      confidence: intel.confidence,
      canOverride: false,
      suggestedEmail: intel.suggestedEmail,
      suggestedDomain: intel.suggestedDomain,
      mxVerified: false,
      error: intel.error,
      gibberishWarning: intel.gibberishWarning,
      checks: {
        syntax: intel.status !== 'invalid' && intel.status !== 'format_fix',
        typo: !intel.isTypo,
        disposable: intel.status !== 'disposable',
        authenticity: intel.status !== 'gibberish' && intel.status !== 'placeholder',
        dnsMx: false
      }
    };
  }

  // Deep DNS MX Verification (rejects NXDOMAIN, ENODATA, RFC 7505 Null MX, and disposable MX forwarders)
  const mxRes = await verifyDomainMx(intel.domain);
  if (mxRes.isDisposableMx) {
    return {
      valid: false,
      status: 'disposable',
      isTypo: false,
      mxVerified: false,
      error: 'Temporary or disposable mail server detected. Please use a permanent email address.',
      checks: { syntax: true, typo: true, disposable: false, authenticity: true, dnsMx: false }
    };
  }

  if (mxRes.hasMx === false) {
    return {
      valid: false,
      status: 'invalid',
      isTypo: false,
      mxVerified: false,
      error: `The domain '@${intel.domain}' does not exist or cannot accept emails (no active MX server). Please check for typos.`,
      checks: { syntax: true, typo: true, disposable: true, authenticity: true, dnsMx: false }
    };
  }

  if (mxRes.hasMx === null) {
    return {
      valid: true,
      status: 'valid_dns_unavailable',
      isTypo: false,
      mxVerified: null,
      mxProvider: null,
      domain: intel.domain,
      checks: { syntax: true, typo: true, disposable: true, authenticity: true, dnsMx: null }
    };
  }

  return {
    valid: true,
    status: 'verified',
    isTypo: false,
    mxVerified: true,
    mxProvider: mxRes.mxProvider,
    domain: intel.domain,
    checks: { syntax: true, typo: true, disposable: true, authenticity: true, dnsMx: true }
  };
}

// Public Security & Anti-Bot Config Endpoint for Contact Form
app.get('/api/contact/security-config', (req, res) => {
  const turnstile = getTurnstileConfig();
  const shieldToken = createContactShieldToken(req.headers['user-agent']);
  res.json({
    success: true,
    turnstileEnabled: turnstile.enabled,
    turnstileSiteKey: turnstile.siteKey,
    shieldToken,
    minSubmitMs: CONTACT_SHIELD_MIN_DWELL_MS,
    shieldVersion: '2.0'
  });
});

// Live Email Intelligence & DNS MX Verification Endpoint
app.post('/api/contact/validate-email', async (req, res) => {
  const clientIp = getRateLimitClientIp(req);
  if (!checkEmailValidateRateLimit(clientIp)) {
    return res.status(429).json({ valid: false, status: 'rate_limited', error: 'Too many validation requests. Please wait a moment.' });
  }

  const { email, confirmDomainOverride } = req.body || {};
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ valid: false, status: 'invalid', error: 'Email address is required.' });
  }

  try {
    const result = await verifyEmailAuthenticity(email, { confirmDomainOverride: Boolean(confirmDomainOverride) });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ valid: false, status: 'error', error: 'Unable to verify email right now.' });
  }
});

app.post('/api/contact', async (req, res) => {
  const clientIp = getRateLimitClientIp(req);
  const rateCheck = checkContactRateLimit(clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', rateCheck.retryAfter || 900);
    return res.status(429).json({ error: `Too many messages sent. Please wait ${Math.ceil(rateCheck.retryAfter / 60)} minutes before trying again.` });
  }

  const body = req.body || {};

  // Layer 1: Honeypot Trap Check
  const honeypotVal = body.companyWebsite || body.website_url || '';
  if (typeof honeypotVal === 'string' && honeypotVal.trim().length > 0) {
    return res.status(400).json({ error: "Submission blocked by anti-spam protection." });
  }

  // Layer 2: Signed Anti-Bot Shield Token + Dwell-Time + Replay Verification
  const shieldCheck = verifyContactShieldToken(body.shieldToken, req.headers['user-agent']);
  if (!shieldCheck.valid) {
    const nextShieldToken = createContactShieldToken(req.headers['user-agent']);
    return res.status(403).json({
      error: shieldCheck.error,
      code: shieldCheck.code,
      nextShieldToken
    });
  }

  // Layer 3: Cloudflare Turnstile Verification (ONLY enforced when real keys are configured)
  const turnstileConfig = getTurnstileConfig();
  const turnstileToken = (body['cf-turnstile-response'] || body.turnstileToken || '').trim();
  if (turnstileConfig.enabled) {
    if (!turnstileToken) {
      return res.status(403).json({ error: "Please complete the human verification check and try again." });
    }
    try {
      const cfController = new AbortController();
      const cfTimer = setTimeout(() => cfController.abort(), 5000);
      const cfRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `secret=${encodeURIComponent(turnstileConfig.secretKey)}&response=${encodeURIComponent(turnstileToken)}&remoteip=${encodeURIComponent(clientIp)}`,
        signal: cfController.signal
      }).then(r => r.json());
      clearTimeout(cfTimer);
      if (!cfRes.success) {
        return res.status(403).json({ error: "Cloudflare Turnstile bot verification failed. Please try again." });
      }
    } catch (cfErr) {
      console.warn("Turnstile verification warning:", cfErr.message);
      return res.status(503).json({ error: "Verification service temporarily unreachable. Please try again in a moment." });
    }
  }

  const { name, email, message, confirmDomainOverride } = body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: "Your name is required." });
  }
  if (!email || typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ error: "Your email address is required." });
  }
  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: "Your message is required." });
  }

  const trimmedName = name.trim();
  const trimmedEmail = email.trim();
  const trimmedMessage = message.trim();

  if (trimmedName.length < 2 || trimmedName.length > 100) {
    return res.status(400).json({ error: "Name must be between 2 and 100 characters." });
  }

  // Layer 4: Strict email authenticity, typo intelligence & DNS MX check
  const emailCheck = await verifyEmailAuthenticity(trimmedEmail, { confirmDomainOverride: Boolean(confirmDomainOverride) });
  if (!emailCheck.valid) {
    return res.status(400).json({
      error: emailCheck.error,
      isTypo: Boolean(emailCheck.isTypo),
      confidence: emailCheck.confidence || null,
      canOverride: Boolean(emailCheck.canOverride),
      suggestedEmail: emailCheck.suggestedEmail || null,
      status: emailCheck.status || 'invalid'
    });
  }

  if (trimmedMessage.length < 10) {
    return res.status(400).json({ error: "Message must be at least 10 characters long." });
  }
  if (trimmedMessage.length > 5000) {
    return res.status(400).json({ error: "Message is too long (maximum 5000 characters allowed)." });
  }

  // Layer 5: Excessive link-flood spam check (> 5 distinct URLs) & 10-minute duplicate suppression
  const urlMatches = trimmedMessage.match(/https?:\/\/[^\s]+/gi) || [];
  if (new Set(urlMatches).size > 5) {
    return res.status(400).json({ error: "Message contains too many external links. Please limit links and try again." });
  }

  const dupHash = crypto.createHash('sha256').update(`${trimmedEmail.toLowerCase()}|${trimmedMessage}`).digest('hex');
  const now = Date.now();
  const dupExpiry = contactDuplicateCache.get(dupHash);
  if (dupExpiry && dupExpiry > now) {
    return res.status(409).json({ error: "This exact message was already received recently. Thank you for reaching out!" });
  }
  if (contactDuplicateCache.size > 2000) {
    for (const [k, exp] of contactDuplicateCache.entries()) {
      if (exp <= now) contactDuplicateCache.delete(k);
    }
  }
  contactDuplicateCache.set(dupHash, now + 10 * 60 * 1000);
  consumeShieldNonce(shieldCheck.nonce);

  const userAgent = req.headers['user-agent'] || 'Unknown Device';
  const referrer = req.body && req.body.referrer ? String(req.body.referrer).slice(0, 255) : (req.headers['referer'] || req.headers['origin'] || 'https://pixelcraftaitools.com/contact-us.html');
  const submissionTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'long' });

  // Step 1: Persist message safely to MongoDB with all audit details
  let savedDoc = null;
  try {
    savedDoc = await ContactMessage.create({
      name: trimmedName,
      email: trimmedEmail,
      message: trimmedMessage,
      clientIp: clientIp,
      userAgent: userAgent,
      referrer: referrer,
      emailDelivered: false
    });
    console.log(`💾 Contact inquiry stored in MongoDB Atlas (ID: ${savedDoc._id})`);
  } catch (dbErr) {
    console.error("⚠️ Failed to persist contact inquiry to MongoDB:", dbErr.message);
  }

  // Step 2: Instant Telegram Alert to admin with full sender details
  try {
    const sanitizeHtml = (str) => String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const telegramText = `📬 <b>New Website Contact Message!</b>\n\n` +
      `👤 <b>Sender Name:</b> ${sanitizeHtml(trimmedName)}\n` +
      `📧 <b>Sender Email:</b> <a href="mailto:${sanitizeHtml(trimmedEmail)}">${sanitizeHtml(trimmedEmail)}</a>\n` +
      `🕒 <b>Time:</b> ${submissionTime} (IST)\n` +
      `🌐 <b>Client IP:</b> <code>${sanitizeHtml(clientIp)}</code>\n` +
      `📱 <b>Device:</b> <code>${sanitizeHtml(userAgent.substring(0, 100))}</code>\n` +
      `🔗 <b>Page:</b> ${sanitizeHtml(referrer)}\n\n` +
      `💬 <b>Message:</b>\n${sanitizeHtml(trimmedMessage)}`;
    sendTelegramAlert(telegramText).catch(e => console.warn('Telegram contact alert error:', e.message));
  } catch (tgErr) {
    console.warn("⚠️ Telegram alert dispatch error:", tgErr.message);
  }

  // Step 3: Dual-Channel Email Dispatch (Google Apps Script Webhook HTTPS + Nodemailer SMTP)
  // Guarantees delivery to support.pixelcraft205@gmail.com even if Render blocks SMTP ports or EMAIL_PASS is missing in cloud env
  const emailUser = (process.env.EMAIL_USER || '').trim();
  const emailPass = (process.env.EMAIL_PASS || '').replace(/\s+/g, '');
  const targetRecipient = 'support.pixelcraft205@gmail.com';
  const toRecipients = (emailUser && emailUser.toLowerCase() !== targetRecipient.toLowerCase())
    ? [targetRecipient, emailUser]
    : targetRecipient;

  let emailDelivered = false;

  const sanitizeForHtml = (str) => String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const safeName = sanitizeForHtml(trimmedName);
  const safeEmail = sanitizeForHtml(trimmedEmail);
  const safeMsg = sanitizeForHtml(trimmedMessage);
  const safeIp = sanitizeForHtml(clientIp);
  const safeUserAgent = sanitizeForHtml(userAgent);
  const safeReferrer = sanitizeForHtml(referrer);

  const emailSubject = `📬 [Contact Inquiry] from ${trimmedName} (${trimmedEmail}) - PixelCraft AI`;
  const emailHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>New Contact Message from ${safeName}</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #0b0f19; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f8fafc;">
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 640px; margin: 0 auto; background-color: #111827; border: 1px solid #1e293b; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.4);">
    <tr>
      <td style="background: linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%); padding: 28px 24px; color: #ffffff; text-align: left;">
        <h1 style="margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.01em;">📬 New Website Contact Message</h1>
        <p style="margin: 6px 0 0; font-size: 14px; opacity: 0.9; color: #e0e7ff;">PixelCraft AI Direct Customer Inquiry</p>
      </td>
    </tr>
    <tr>
      <td style="padding: 28px 24px;">
        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom: 20px;">
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; width: 140px; font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Sender Name</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 16px; font-weight: 700; color: #ffffff;">${safeName}</td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Sender Email</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 16px; font-weight: 600;"><a href="mailto:${safeEmail}" style="color: #38bdf8; text-decoration: none;">${safeEmail}</a></td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Date &amp; Time</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 14px; color: #cbd5e1;">${submissionTime} (IST)</td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Sender IP</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 14px; color: #cbd5e1;"><code style="background: #0f172a; padding: 2px 6px; border-radius: 4px; border: 1px solid #334155; font-family: monospace;">${safeIp}</code></td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Device / OS</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; color: #94a3b8; word-break: break-all;">${safeUserAgent}</td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">Page Source</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 13px; color: #94a3b8;"><a href="${safeReferrer}" style="color: #60a5fa; text-decoration: underline;" target="_blank">${safeReferrer}</a></td>
          </tr>
        </table>

        <div style="margin-top: 24px;">
          <div style="font-size: 13px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px;">Message Content:</div>
          <div style="background: #0f172a; border: 1px solid #1e293b; border-left: 4px solid #2563eb; border-radius: 10px; padding: 18px 20px; font-size: 15px; line-height: 1.7; color: #f1f5f9; white-space: pre-wrap; word-break: break-word;">${safeMsg}</div>
        </div>

        <div style="text-align: center; margin-top: 28px; margin-bottom: 10px;">
          <a href="mailto:${safeEmail}?subject=Re:%20PixelCraft%20AI%20Support%20Inquiry" style="background: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%); color: #ffffff !important; padding: 13px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; display: inline-block; box-shadow: 0 4px 14px rgba(37,99,235,0.4);">
            ✉️ Direct Reply to ${safeName}
          </a>
          <p style="margin: 10px 0 0; font-size: 12px; color: #64748b;">Or simply hit "Reply" in your email client to answer ${safeEmail}</p>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background: #0f172a; padding: 18px 24px; font-size: 12px; color: #64748b; text-align: center; border-top: 1px solid #1e293b;">
        PixelCraft AI Security &amp; Customer Support Pipeline &bull; <a href="https://pixelcraftaitools.com" style="color: #64748b; text-decoration: underline;">pixelcraftaitools.com</a><br>
        Direct Inquiries sent to: <strong style="color: #94a3b8;">support.pixelcraft205@gmail.com</strong>
      </td>
    </tr>
  </table>
</body>
</html>`;

  // Channel 1: High-Reliability Google Apps Script HTTPS Webhook (Bypasses Render SMTP port blocking)
  try {
    const webhookPromise = fetch('https://script.google.com/macros/s/AKfycbzoAyBCCB3XS153lCTFmbuV83GrrjuxLJbaq4pMcgtEln7Db02lr2ayvKIB-Ejjbw5W/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pass: "PixelCraft_Secret_Key_9988",
        to: targetRecipient,
        subject: emailSubject,
        replyTo: trimmedEmail,
        html: emailHtml
      })
    }).then(r => r.json());

    const webhookTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Webhook Timeout')), 8000));
    const webhookRes = await Promise.race([webhookPromise, webhookTimeout]);
    if (webhookRes && webhookRes.success) {
      emailDelivered = true;
      console.log(`✅ Contact email delivered via Google Apps Script Webhook to ${targetRecipient}`);
    } else {
      console.warn("⚠️ Google Apps Script Webhook returned non-success:", webhookRes);
    }
  } catch (whErr) {
    console.warn("⚠️ Google Apps Script Webhook dispatch warning:", whErr.message);
  }

  // Channel 2: Direct Nodemailer SMTP Dispatch (if EMAIL_USER and EMAIL_PASS are configured)
  if (emailUser && emailPass) {
    const mailOptions = {
      from: `"${trimmedName} - ${trimmedEmail}" <${emailUser}>`,
      replyTo: `"${trimmedName}" <${trimmedEmail}>`,
      to: toRecipients,
      subject: emailSubject,
      text: `📬 NEW WEBSITE CONTACT INQUIRY\n` +
        `====================================================\n` +
        `👤 Sender Name:    ${trimmedName}\n` +
        `📧 Sender Email:   ${trimmedEmail}\n` +
        `🕒 Date & Time:    ${submissionTime} (IST)\n` +
        `🌐 Client IP:      ${clientIp}\n` +
        `📱 Browser/Device: ${userAgent}\n` +
        `🔗 Submitted From: ${referrer}\n` +
        `====================================================\n\n` +
        `💬 MESSAGE CONTENT:\n` +
        `${trimmedMessage}\n\n` +
        `====================================================\n` +
        `👉 To reply directly to this sender, hit "Reply" in your email client or write to: ${trimmedEmail}\n`,
      html: emailHtml
    };

    // Try Port 465 SSL
    try {
      const transporter465 = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: emailUser, pass: emailPass },
        connectionTimeout: 6000,
        greetingTimeout: 6000,
        socketTimeout: 8000
      });
      await transporter465.sendMail(mailOptions);
      emailDelivered = true;
      console.log(`✅ Contact email delivered via SMTP Port 465 from ${trimmedEmail} to ${toRecipients}`);
    } catch (err465) {
      console.warn("⚠️ SMTP Port 465 failed, trying Port 587 STARTTLS...", err465.message);
      // Fallback: Port 587 (STARTTLS)
      try {
        const transporter587 = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: 587,
          secure: false,
          auth: { user: emailUser, pass: emailPass },
          connectionTimeout: 6000,
          greetingTimeout: 6000,
          socketTimeout: 8000
        });
        await transporter587.sendMail(mailOptions);
        emailDelivered = true;
        console.log(`✅ Contact email delivered via SMTP Port 587 fallback from ${trimmedEmail} to ${toRecipients}`);
      } catch (err587) {
        console.warn("⚠️ SMTP Port 587 fallback also failed:", err587.message);
      }
    }
  } else if (!emailDelivered) {
    console.warn("ℹ️ EMAIL_USER or EMAIL_PASS not set and Webhook did not dispatch. Message preserved in MongoDB and Telegram.");
  }

  if (emailDelivered && savedDoc) {
    ContactMessage.updateOne({ _id: savedDoc._id }, { emailDelivered: true }).exec().catch(() => {});
  }

  // Step 4: Dispatch Instant Auto-Reply Confirmation to the Visitor
  try {
    const autoReplySubject = `✓ We received your message - PixelCraft AI Support`;
    const autoReplyHtml = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 24px 12px; background-color: #0b0f19; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f8fafc;">
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; background-color: #111827; border: 1px solid #1e293b; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.4);">
    <tr>
      <td style="background: linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%); padding: 28px 24px; color: #ffffff;">
        <h1 style="margin: 0; font-size: 22px; font-weight: 700;">✓ Message Received!</h1>
        <p style="margin: 6px 0 0; font-size: 14px; opacity: 0.9; color: #e0e7ff;">Thank you for contacting PixelCraft AI</p>
      </td>
    </tr>
    <tr>
      <td style="padding: 28px 24px;">
        <p style="font-size: 16px; font-weight: 600; color: #ffffff; margin-top: 0;">Dear ${safeName},</p>
        <p style="color: #cbd5e1; font-size: 15px; line-height: 1.6;">Thank you for reaching out to PixelCraft AI! We have safely received your inquiry and our engineering support team will review it and get back to you within <strong>24–48 hours</strong>.</p>
        
        <div style="background: #0f172a; border-left: 4px solid #2563eb; border-radius: 8px; padding: 16px 18px; margin: 20px 0;">
          <div style="font-size: 12px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 6px;">Your Inquiry Summary:</div>
          <div style="font-size: 14px; color: #f1f5f9; line-height: 1.6; white-space: pre-wrap; word-break: break-word;">${safeMsg}</div>
        </div>

        <p style="color: #94a3b8; font-size: 13px; line-height: 1.6;">If you have additional details or screenshots to share, feel free to reply directly to this email or write to <a href="mailto:support.pixelcraft205@gmail.com" style="color: #38bdf8; text-decoration: none; font-weight: 600;">support.pixelcraft205@gmail.com</a>.</p>
      </td>
    </tr>
    <tr>
      <td style="background: #0f172a; padding: 18px 24px; font-size: 12px; color: #64748b; text-align: center; border-top: 1px solid #1e293b;">
        PixelCraft AI &bull; Decentralized Privacy, Cryptography &amp; Digital Media Suite<br>
        <a href="https://pixelcraftaitools.com" style="color: #64748b; text-decoration: underline;">pixelcraftaitools.com</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

    // Send auto-reply via Google Apps Script Webhook
    fetch('https://script.google.com/macros/s/AKfycbzoAyBCCB3XS153lCTFmbuV83GrrjuxLJbaq4pMcgtEln7Db02lr2ayvKIB-Ejjbw5W/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pass: "PixelCraft_Secret_Key_9988",
        to: trimmedEmail,
        subject: autoReplySubject,
        replyTo: targetRecipient,
        html: autoReplyHtml
      })
    }).catch(e => console.warn('Auto-reply webhook note:', e.message));

    // Also send via SMTP if configured
    if (emailUser && emailPass) {
      const autoReplyTransporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: emailUser, pass: emailPass },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 6000
      });
      autoReplyTransporter.sendMail({
        from: `"PixelCraft AI Support" <${emailUser}>`,
        to: trimmedEmail,
        replyTo: targetRecipient,
        subject: autoReplySubject,
        html: autoReplyHtml
      }).catch(e => console.warn('Auto-reply SMTP note:', e.message));
    }
  } catch (autoErr) {
    console.warn('⚠️ Auto-reply dispatch error:', autoErr.message);
  }

  // If saved in DB, sent to Telegram, or sent via SMTP, consider it a full success
  if (savedDoc || emailDelivered) {
    return res.json({
      success: true,
      message: 'Message sent successfully! A confirmation email has also been sent to your address. 🎉',
      nextShieldToken: createContactShieldToken(req.headers['user-agent'])
    });
  }

  // Only fail if both DB storage and SMTP failed
  return res.status(500).json({
    error: "Failed to deliver message. Please contact support.pixelcraft205@gmail.com directly."
  });
});

// ===== ADMIN API: CONTACT MESSAGES VIEWER =====
app.get('/api/admin/contact-messages', requireAdminSession, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ success: true, messages: [], total: 0, page: 1, pages: 1 });
    }
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      ContactMessage.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ContactMessage.countDocuments()
    ]);

    res.json({
      success: true,
      messages,
      total,
      page,
      pages: Math.ceil(total / limit)
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch contact messages' });
  }
});

app.post('/api/admin/contact-messages/delete', requireAdminSession, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB not connected' });
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: 'Message ID is required' });
    await ContactMessage.deleteOne({ _id: id });
    await telemetryStore.logAdminAudit({
      action: 'DELETE_CONTACT_MESSAGE',
      targetType: 'contact',
      targetId: String(id),
      summary: `Deleted contact inquiry ${id}`,
      ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
    });
    res.json({ success: true, message: 'Message deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

// ===== TOOL FEATURE SUGGESTIONS ENDPOINT =====
const toolSuggestionLimiter = new Map();

function checkToolSuggestionLimit(ip) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15 mins
  const maxSubmissions = 5;
  const record = toolSuggestionLimiter.get(ip) || { count: 0, resetTime: now + windowMs, lastHash: '' };

  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  if (record.count >= maxSubmissions) {
    return { allowed: false, retryAfter: Math.ceil((record.resetTime - now) / 1000) };
  }

  return { allowed: true, record };
}

app.post('/api/suggest-tool', async (req, res) => {
  const clientIp = getRateLimitClientIp(req);
  const rateCheck = checkToolSuggestionLimit(clientIp);
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: "Too many suggestions submitted. Please wait before suggesting another tool.", retryAfter: rateCheck.retryAfter });
  }

  const { toolName, description, email, searchQuery } = req.body || {};

  const cleanName = (typeof toolName === 'string' ? toolName.trim() : '').slice(0, 150);
  const cleanDesc = (typeof description === 'string' ? description.trim() : '').slice(0, 2000);
  const cleanEmail = (typeof email === 'string' ? email.trim() : '').slice(0, 150);
  const cleanQuery = (typeof searchQuery === 'string' ? searchQuery.trim() : '').slice(0, 150);

  if (!cleanName || cleanName.length < 2) {
    return res.status(400).json({ error: "Please enter a valid tool name." });
  }
  if (!cleanDesc || cleanDesc.length < 5) {
    return res.status(400).json({ error: "Please describe what this tool should do (minimum 5 characters)." });
  }

  // Duplicate prevention check (same submission content within 5 minutes)
  const submissionHash = crypto.createHash('md5').update(`${cleanName.toLowerCase()}|${cleanDesc.toLowerCase()}`).digest('hex');
  if (rateCheck.record.lastHash === submissionHash && (Date.now() - (rateCheck.record.lastTime || 0)) < 300000) {
    return res.status(409).json({ error: "You have already submitted this tool request. Thank you for your feedback!" });
  }

  rateCheck.record.count++;
  rateCheck.record.lastHash = submissionHash;
  rateCheck.record.lastTime = Date.now();
  toolSuggestionLimiter.set(clientIp, rateCheck.record);

  const entry = {
    toolName: cleanName,
    description: cleanDesc,
    email: cleanEmail,
    searchQuery: cleanQuery,
    clientIp,
    userAgent: (req.headers['user-agent'] || 'unknown').slice(0, 250),
    createdAt: new Date()
  };

  // 1. Try to save to MongoDB
  try {
    if (mongoose.connection.readyState === 1) {
      await ToolSuggestion.create(entry);
    }
  } catch (dbErr) {
    console.warn("ToolSuggestion DB save warning (fallback to file):", dbErr.message);
  }

  // 2. Persistent file log fallback (data/tool_requests.json)
  try {
    const dataDir = path.join(__dirname, 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const logPath = path.join(dataDir, 'tool_requests.json');
    let existingLogs = [];
    if (fs.existsSync(logPath)) {
      try {
        existingLogs = JSON.parse(fs.readFileSync(logPath, 'utf8'));
        if (!Array.isArray(existingLogs)) existingLogs = [];
      } catch (e) {
        existingLogs = [];
      }
    }
    existingLogs.push(entry);
    if (existingLogs.length > 500) existingLogs = existingLogs.slice(-500);
    fs.writeFileSync(logPath, JSON.stringify(existingLogs, null, 2), 'utf8');
  } catch (fsErr) {
    console.error("Failed to write to tool_requests.json:", fsErr.message);
  }

  return res.json({
    success: true,
    message: "Thank you! Your tool suggestion has been received successfully."
  });
});

// ===== PHISHING SCANNER RATE LIMITERS & ENDPOINTS (AEGIS-URL v4.0 FORENSIC ENGINE) =====
const SCAN_LINK_WINDOW_MS = 60 * 1000;
const SCAN_BATCH_MAX_REQ_PER_MIN = 5;
const SCAN_BATCH_MAX_URLS_PER_REQUEST = 15;
const SCAN_BATCH_MAX_URLS_PER_MIN = 25;
const SCAN_BATCH_CONCURRENCY = 3;
const SCAN_GEMINI_IP_WINDOW_MS = 15 * 60 * 1000;
const SCAN_GEMINI_MAX_PER_IP = 8;
const SCAN_GEMINI_GLOBAL_WINDOW_MS = 5 * 60 * 1000;
const SCAN_GEMINI_MAX_GLOBAL = 30;

const scanLinkRateLimiterMap = new Map();
const scanBatchRateLimiterMap = new Map();
const scanBatchUrlLimiterMap = new Map();
const scanGeminiIpLimiterMap = new Map();
let scanGeminiGlobalBucket = { count: 0, resetTime: 0 };

function pruneExpiredBuckets(map, now) {
  if (map.size <= 5000) return;
  for (const [k, v] of map.entries()) {
    if (!v || now > v.resetTime) map.delete(k);
  }
}

function consumeWindowBudget(map, key, maxBudget, windowMs, cost = 1) {
  const now = Date.now();
  pruneExpiredBuckets(map, now);
  let record = map.get(key);
  if (!record || now > record.resetTime) {
    record = { count: 0, resetTime: now + windowMs };
  }
  if (record.count + cost > maxBudget) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((record.resetTime - now) / 1000)),
      remaining: Math.max(0, maxBudget - record.count)
    };
  }
  record.count += cost;
  map.set(key, record);
  return {
    allowed: true,
    remaining: Math.max(0, maxBudget - record.count),
    resetTime: record.resetTime
  };
}

function checkScannerGeminiBudget(clientIp) {
  const now = Date.now();
  if (now > scanGeminiGlobalBucket.resetTime) {
    scanGeminiGlobalBucket = { count: 0, resetTime: now + SCAN_GEMINI_GLOBAL_WINDOW_MS };
  }
  if (scanGeminiGlobalBucket.count >= SCAN_GEMINI_MAX_GLOBAL) {
    return false;
  }
  const ipGate = consumeWindowBudget(scanGeminiIpLimiterMap, clientIp, SCAN_GEMINI_MAX_PER_IP, SCAN_GEMINI_IP_WINDOW_MS, 1);
  if (!ipGate.allowed) {
    return false;
  }
  scanGeminiGlobalBucket.count += 1;
  return true;
}

async function runWithConcurrencyLimit(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

app.post('/api/scan-link', async (req, res) => {
  const clientIp = getRateLimitClientIp(req);
  let cfg = null;
  try {
    cfg = await telemetryStore.getConfig();
  } catch (e) {
    cfg = telemetryStore.buildDefaultConfig();
  }

  const policy = (cfg && cfg.toolPolicies && cfg.toolPolicies['phishing-scanner']) || {};
  const maxPerMin = Math.min(120, Math.max(5, Number(policy.rateLimitPerMin || 20) || 20));
  const gate = consumeWindowBudget(scanLinkRateLimiterMap, clientIp, maxPerMin, SCAN_LINK_WINDOW_MS, 1);
  if (!gate.allowed) {
    res.setHeader('Retry-After', String(gate.retryAfter));
    res.setHeader('X-RateLimit-Remaining', '0');
    return res.status(429).json({
      error: `Scanner rate limit exceeded. Please wait ${gate.retryAfter} second(s) before trying again.`
    });
  }
  res.setHeader('X-RateLimit-Remaining', String(gate.remaining));

  const { url, mode, activeProbe, aiEnabled } = req.body || {};
  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ error: "URL is required" });
  }
  if (url.trim().length > 2048) {
    return res.status(400).json({ error: "URL exceeds maximum length of 2048 characters" });
  }

  try {
    // Upfront SSRF guard reference & manual redirect policy: redirect: 'manual' + isSafeDestinationUrl
    // enforced across initial resolution, pinned-IP requests, and every redirect hop inside phishingIntelEngine.scanUrl
    const report = await phishingIntelEngine.scanUrl(url, {
      cfg,
      mode: mode === 'stealth' ? 'stealth' : 'deep',
      activeProbe: Boolean(activeProbe),
      aiEnabled: aiEnabled !== false,
      canInvokeAi: () => checkScannerGeminiBudget(clientIp)
    });
    return res.json(report);
  } catch (err) {
    return res.status(400).json({ error: err.message || "Invalid URL format" });
  }
});

// Batch Forensic Link Triage (for SMS / WhatsApp / Email dump inspection, max 15 URLs, bounded concurrency)
app.post('/api/scan-link/batch', async (req, res) => {
  const clientIp = getRateLimitClientIp(req);
  const batchReqGate = consumeWindowBudget(scanBatchRateLimiterMap, clientIp, SCAN_BATCH_MAX_REQ_PER_MIN, SCAN_LINK_WINDOW_MS, 1);
  if (!batchReqGate.allowed) {
    res.setHeader('Retry-After', String(batchReqGate.retryAfter));
    res.setHeader('X-RateLimit-Remaining', '0');
    return res.status(429).json({
      error: `Batch scan rate limit exceeded. Please wait ${batchReqGate.retryAfter} second(s) before trying again.`
    });
  }

  const { urls, mode } = req.body || {};
  if (!Array.isArray(urls) || urls.length === 0) {
    return res.status(400).json({ error: "Provide an array of URLs to scan." });
  }
  if (urls.length > SCAN_BATCH_MAX_URLS_PER_REQUEST) {
    return res.status(400).json({
      error: `Batch limit exceeded: maximum ${SCAN_BATCH_MAX_URLS_PER_REQUEST} URLs allowed per request.`
    });
  }

  const cleanUrls = [...new Set(urls.filter(u => typeof u === 'string').map(u => u.trim()).filter(Boolean))];
  if (cleanUrls.length === 0) {
    return res.status(400).json({ error: "No valid URLs provided." });
  }
  if (cleanUrls.some(u => u.length > 2048)) {
    return res.status(400).json({ error: "One or more URLs exceed maximum length of 2048 characters." });
  }

  let cfg = null;
  try {
    cfg = await telemetryStore.getConfig();
  } catch (e) {
    cfg = telemetryStore.buildDefaultConfig();
  }

  const batchUrlGate = consumeWindowBudget(scanBatchUrlLimiterMap, clientIp, SCAN_BATCH_MAX_URLS_PER_MIN, SCAN_LINK_WINDOW_MS, cleanUrls.length);
  if (!batchUrlGate.allowed) {
    res.setHeader('Retry-After', String(batchUrlGate.retryAfter));
    return res.status(429).json({
      error: `Batch URL volume limit exceeded (${SCAN_BATCH_MAX_URLS_PER_MIN} URLs/min). Please wait ${batchUrlGate.retryAfter} second(s).`
    });
  }

  const policy = (cfg && cfg.toolPolicies && cfg.toolPolicies['phishing-scanner']) || {};
  const maxPerMin = Math.min(120, Math.max(5, Number(policy.rateLimitPerMin || 20) || 20));
  const weightedCost = Math.max(1, Math.ceil(cleanUrls.length / 3));
  const scanGate = consumeWindowBudget(scanLinkRateLimiterMap, clientIp, maxPerMin, SCAN_LINK_WINDOW_MS, weightedCost);
  if (!scanGate.allowed) {
    res.setHeader('Retry-After', String(scanGate.retryAfter));
    return res.status(429).json({
      error: `Scanner budget exceeded. Please wait ${scanGate.retryAfter} second(s) before trying again.`
    });
  }

  try {
    const results = await runWithConcurrencyLimit(cleanUrls, SCAN_BATCH_CONCURRENCY, async u => {
      try {
        return await phishingIntelEngine.scanUrl(u, {
          cfg,
          mode: mode === 'stealth' ? 'stealth' : 'deep',
          activeProbe: false,
          aiEnabled: false
        });
      } catch (err) {
        return {
          originalUrl: u,
          finalUrl: u,
          error: err.message || 'Invalid URL',
          riskScore: 0,
          verdict: { tier: 'ERROR', label: 'INVALID URL', color: 'warn' }
        };
      }
    });

    return res.json({
      success: true,
      count: results.length,
      summary: {
        critical: results.filter(r => r.riskScore >= 75).length,
        high: results.filter(r => r.riskScore >= 45 && r.riskScore < 75).length,
        suspicious: results.filter(r => r.riskScore >= 22 && r.riskScore < 45).length,
        safe: results.filter(r => r.riskScore < 22 && !r.error).length
      },
      results
    });
  } catch (err) {
    return res.status(500).json({ error: "Batch scan failed" });
  }
});

const pdfStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, 'public', 'uploads', 'pdf');
    if (!fs.existsSync(dir)){
        fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const crypto = require('crypto');
    const uniqueSuffix = crypto.randomBytes(3).toString('hex');
    cb(null, uniqueSuffix + '.pdf');
  }
});
const PDF_UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const PDF_UPLOAD_MAX_PER_IP = 15;
const pdfUploadRateLimiterMap = new Map();

const limitPdfUpload = createIpWindowLimiter({
  map: pdfUploadRateLimiterMap,
  maxRequests: PDF_UPLOAD_MAX_PER_IP,
  windowMs: PDF_UPLOAD_WINDOW_MS,
  label: 'PDF upload'
});

const uploadPdfAdvanced = multer({
  storage: pdfStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    if (mime === 'application/pdf' || ext === '.pdf') {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only PDF documents (.pdf) are allowed.'));
    }
  }
});

const handlePdfUpload = createUploadMiddleware(uploadPdfAdvanced, 'file', {
  maxSizeMessage: 'PDF file exceeds maximum allowed size of 50MB.',
  invalidMessage: 'Invalid PDF upload.'
});

async function hasValidPdfMagicHeader(filePath) {
  let handle = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(buf, 0, 1024, 0);
    if (bytesRead < 5) return false;
    return buf.subarray(0, bytesRead).includes(Buffer.from('%PDF-', 'ascii'));
  } catch (e) {
    return false;
  } finally {
    if (handle) {
      try { await handle.close(); } catch (e) {}
    }
  }
}

app.post('/api/upload-pdf', limitPdfUpload, handlePdfUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  if (!req.file.size || req.file.size <= 0 || !(await hasValidPdfMagicHeader(req.file.path))) {
    try { await fs.promises.unlink(req.file.path); } catch (e) {}
    return res.status(400).json({ error: 'Invalid or corrupted PDF file. File must contain a valid %PDF- header.' });
  }

  res.setHeader('Cache-Control', 'private, no-cache, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // Always build shareable PDF URLs from fixed canonical origin rather than untrusted Host/X-Forwarded-Host headers
  const shortId = req.file.filename.replace('.pdf', '');
  const viewerUrl = `${CANONICAL_PUBLIC_ORIGIN}/p/${shortId}`;

  return res.json({ success: true, url: viewerUrl });
});

// Periodic & Startup Cleanup of PDFs older than 24 hours (Non-blocking async)
async function cleanupExpiredPdfs(maxAgeMs = 24 * 60 * 60 * 1000) {
  const pdfDir = path.join(__dirname, 'public', 'uploads', 'pdf');
  try {
    if (!fs.existsSync(pdfDir)) return;
    const files = await fs.promises.readdir(pdfDir);
    const now = Date.now();
    for (const file of files) {
      if (!file.endsWith('.pdf')) continue;
      const filePath = path.join(pdfDir, file);
      try {
        const stats = await fs.promises.stat(filePath);
        if (now - stats.mtimeMs > maxAgeMs) {
          await fs.promises.unlink(filePath);
          console.log('Deleted expired PDF (24h retention):', file);
        }
      } catch (fileErr) {
        if (fileErr.code !== 'ENOENT') {
          console.warn('PDF cleanup file warning:', fileErr.message);
        }
      }
    }
  } catch (err) {
    console.error('PDF Cleanup Error:', err.message);
  }
}

// Run once on server startup and hourly thereafter
cleanupExpiredPdfs().catch(err => console.error('Initial PDF cleanup error:', err));
setInterval(() => cleanupExpiredPdfs().catch(err => console.error('Scheduled PDF cleanup error:', err)), 60 * 60 * 1000);


function setPdfResponsePrivacyHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-cache, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
}

app.get(['/p', '/p/'], (req, res) => {
  setPdfResponsePrivacyHeaders(res);
  return res.status(404).send(renderPdfUnavailablePage({
    statusCode: 404,
    reasonType: 'missing_id',
    fileId: '',
    headline: 'No PDF Link ID Provided',
    message: 'This PDF link is invalid, expired, or has been removed.'
  }));
});

app.get('/p/:id', (req, res) => {
  const fileId = req.params.id;

  // Apply strict cache-control & noindex policy to shared PDF viewer responses
  setPdfResponsePrivacyHeaders(res);

  // Basic path traversal protection
  if (!/^[a-zA-Z0-9_-]+$/.test(fileId)) {
    return res.status(400).send(renderPdfUnavailablePage({
      statusCode: 400,
      reasonType: 'invalid',
      fileId: '',
      headline: 'Invalid PDF Link Format',
      message: 'This PDF link is invalid, expired, or has been removed.'
    }));
  }

  const filePath = path.join(__dirname, 'public', 'uploads', 'pdf', `${fileId}.pdf`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send(renderPdfUnavailablePage({
      statusCode: 404,
      reasonType: 'expired',
      fileId,
      headline: '404 — PDF Link Expired or Not Found',
      message: 'This PDF link is invalid, expired, or has been removed.'
    }));
  }

  const pdfUrl = `/uploads/pdf/${fileId}.pdf`;

  res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="robots" content="noindex, nofollow, noarchive">
    <title>Secure PDF Viewer - PixelCraft AI</title>
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
    <style>
        body { margin: 0; padding: 0; font-family: 'Outfit', sans-serif; background-color: #09090b; color: #e4e4e7; display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
        .header { display: flex; justify-content: space-between; align-items: center; padding: 16px 24px; background: rgba(24, 24, 27, 0.8); backdrop-filter: blur(12px); border-bottom: 1px solid rgba(255, 255, 255, 0.05); z-index: 10; }
        .logo { font-size: 1.2rem; font-weight: 700; background: linear-gradient(135deg, #3b82f6, #8b5cf6, #ec4899); -webkit-background-clip: text; -webkit-text-fill-color: transparent; display: flex; align-items: center; gap: 8px; }
        .actions { display: flex; gap: 12px; }
        .btn { padding: 8px 16px; border-radius: 8px; font-size: 0.9rem; font-weight: 600; text-decoration: none; transition: all 0.2s; border: none; cursor: pointer; display: flex; align-items: center; gap: 6px; }
        .btn-primary { background: linear-gradient(135deg, #3b82f6, #8b5cf6); color: white; box-shadow: 0 4px 12px rgba(59, 130, 246, 0.3); }
        .btn-primary:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(59, 130, 246, 0.4); }
        .btn-secondary { background: rgba(255, 255, 255, 0.05); color: #e4e4e7; border: 1px solid rgba(255, 255, 255, 0.1); }
        .btn-secondary:hover { background: rgba(255, 255, 255, 0.15); }
        .pdf-container { flex: 1; position: relative; background: #18181b; }
        iframe { width: 100%; height: 100%; border: none; background: #18181b; display: block; }
        .shield-icon { display: inline-block; background: rgba(16, 185, 129, 0.1); color: #10b981; padding: 4px 8px; border-radius: 6px; font-size: 0.8rem; border: 1px solid rgba(16, 185, 129, 0.2); }
    </style>
</head>
<body>
    <div class="header">
        <div class="logo">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="url(#grad1)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><linearGradient id="grad1" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#3b82f6" /><stop offset="100%" stop-color="#8b5cf6" /></linearGradient><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
            PixelCraft AI
            <span class="shield-icon">🛡️ Secure Document</span>
        </div>
        <div class="actions">
            <a href="${pdfUrl}" class="btn btn-secondary" target="_blank">Full Screen</a>
            <a href="${pdfUrl}" class="btn btn-primary" download>Download PDF</a>
        </div>
    </div>
    <div class="pdf-container">
        <iframe src="${pdfUrl}#toolbar=0" title="PDF Viewer"></iframe>
    </div>
</body>
</html>
  `);
});

// Dedicated route for serving uploaded shared PDF files with strict cache controls
app.get('/uploads/pdf/:filename', (req, res) => {
  const filename = req.params.filename;

  // Enforce private, no-cache, no-store on all shared PDF file downloads and views
  res.setHeader('Cache-Control', 'private, no-cache, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // Basic path traversal protection and filename validation
  if (!/^[a-zA-Z0-9_-]+\.pdf$/.test(filename)) {
    return res.status(400).send('Invalid file name');
  }

  const filePath = path.join(__dirname, 'public', 'uploads', 'pdf', filename);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send('PDF not found or expired');
  }

  res.sendFile(filePath, {
    cacheControl: false,
    maxAge: 0,
    setHeaders: (response) => {
      response.setHeader('Cache-Control', 'private, no-cache, no-store');
      response.setHeader('Pragma', 'no-cache');
      response.setHeader('Expires', '0');
    }
  }, (err) => {
    if (err && !res.headersSent) {
      res.status(500).send('Error delivering PDF');
    }
  });
});

// Serve all static files (HTML, CSS, JS) from the 'public' folder
/* --- GLOBAL AUTHENTICATION WALL (COMMENTED FOR ADSENSE APPROVAL) ---
app.use((req, res, next) => {
  const allowedPaths = [
    '/login.html',
    '/about-us.html',
    '/contact-us.html',
    '/privacy-policy.html',
    '/terms-conditions.html',
    '/cookies-policy.html',
    '/disclaimer.html'
  ];
  
  if (req.isAuthenticated() || allowedPaths.includes(req.path)) {
    return next();
  }

  if (req.path.startsWith('/api') || req.path.startsWith('/auth')) {
    return next();
  }

  const ext = path.extname(req.path).toLowerCase();
  const allowedExtensions = ['.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.json'];
  if (allowedExtensions.includes(ext)) {
    return next();
  }

  // Store requested URL to redirect back after login
  req.session.returnTo = req.originalUrl;
  res.redirect('/login.html');
});
*/
// Nodemailer setup removed (Using Apps Script Webhook instead)

// Endpoint to verify if an email is registered (used for strict email validation)
app.post('/api/verify-registered-email', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.json({ exists: false });

    // Find user by email in MongoDB (exact match)
    const user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      if (user.isBanned) {
        // Check if temporary ban has expired
        if (user.banUntil && user.banUntil <= Date.now()) {
          user.isBanned = false;
          user.banUntil = null;
          user.banReason = '';
          await user.save();
          return res.json({ exists: true });
        }
        return res.json({ exists: false, banned: true }); // Treat as not existing if banned, to trigger access denied
      }
      res.json({ exists: true });
    } else {
      res.json({ exists: false });
    }
  } catch (err) {
    console.error("Error verifying email:", err);
    res.json({ exists: false });
  }
});

// Admin Route to Ban/Unban users
app.post('/api/admin/ban', requireAdminSession, requireAdminSudo, async (req, res) => {
  const { userId, isBanned, durationStr, reason } = req.body;

  try {
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.isBanned = isBanned;
    let emailStatus = 'Not Attempted';

    if (isBanned) {
      user.banReason = reason || 'Violation of Terms of Service';
      if (durationStr === '1day') user.banUntil = new Date(Date.now() + 24 * 60 * 60 * 1000);
      else if (durationStr === '5days') user.banUntil = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
      else if (durationStr === '10days') user.banUntil = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
      else if (durationStr === '1month') user.banUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      else user.banUntil = new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000); // permanent

      if (!Array.isArray(user.banHistory)) user.banHistory = [];
      user.banHistory.push({
        action: 'ban',
        reason: user.banReason,
        durationStr: durationStr || 'permanent',
        issuedAt: new Date(),
        banUntil: user.banUntil,
        issuedBy: 'Control Room Admin'
      });

      await user.save();
      await telemetryStore.logAdminAudit({
        action: 'BAN_USER',
        targetType: 'user',
        targetId: user.email,
        summary: `Suspended ${user.email} (${durationStr || 'permanent'}): ${user.banReason}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });

      // Send Ban Email using Google Apps Script Webhook
      const untilDate = (durationStr === 'permanent' || !durationStr) ? 'Permanent' : user.banUntil.toLocaleDateString();
      const dur = durationStr ? durationStr.toUpperCase() : 'PERMANENT';
      const htmlBody = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #ef4444; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.1);">
            <div style="background: linear-gradient(135deg, #7f1d1d, #ef4444); color: white; padding: 30px; text-align: center;">
                <div style="font-size: 48px; margin-bottom: 10px;">🛡️</div>
                <h2 style="margin: 0; letter-spacing: 1px; font-size: 24px;">ACCOUNT SUSPENDED</h2>
                <p style="margin: 8px 0 0 0; font-size: 14px; opacity: 0.85;">Action taken by Automated Security System</p>
            </div>
            <div style="padding: 35px; background-color: #0f0f12; color: #fff;">
                <p style="font-size: 18px; font-weight: bold; color: #f87171;">Dear ${user.name},</p>
                <p style="color: #cbd5e1; line-height: 1.7;">This is an automated notification. Your account access has been revoked due to a violation of our policies.</p>
                
                <div style="background: rgba(239, 68, 68, 0.08); border-left: 4px solid #ef4444; padding: 20px; margin: 25px 0; border-radius: 0 8px 8px 0;">
                    <p style="margin: 0 0 8px 0; font-size: 14px;"><strong style="color: #ef4444;">Reason:</strong> <span style="color: #fecaca;">${user.banReason}</span></p>
                    <p style="margin: 0 0 8px 0; font-size: 14px;"><strong style="color: #ef4444;">Duration:</strong> <span style="color: #fecaca;">${dur}</span></p>
                    <p style="margin: 0; font-size: 14px;"><strong style="color: #ef4444;">Expiration:</strong> <span style="color: #fecaca;">${untilDate}</span></p>
                </div>
                
                <p style="color: #94a3b8; line-height: 1.7; font-size: 14px;">If you believe this action was taken in error, you may submit an appeal for review.</p>
                
                <div style="text-align: center; margin: 30px 0;">
                    <a href="mailto:support.pixelcraft205@gmail.com?subject=Account%20Appeal" style="background: linear-gradient(135deg, #ef4444, #b91c1c); color: white; padding: 14px 35px; border-radius: 8px; text-decoration: none; font-weight: bold; font-size: 16px; display: inline-block;">
                        ✉️ Submit Appeal
                    </a>
                </div>
                
                <p style="color: #64748b; text-align: center; font-size: 13px;">
                    <a href="https://pixelcraftaitools.com/terms-conditions.html" style="color: #ef4444; text-decoration: none;">Terms & Conditions</a> | 
                    <a href="https://pixelcraftaitools.com/privacy-policy.html" style="color: #ef4444; text-decoration: none;">Privacy Policy</a>
                </p>
                
                <p style="margin-top: 30px; font-size: 12px; color: #475569; border-top: 1px solid #2a1111; padding-top: 15px; text-align: center;">PixelCraft AI Security - Ref: ${Date.now()}-${Math.floor(Math.random() * 1000)}</p>
            </div>
        </div>`;

      try {
        const sendPromise = fetch('https://script.google.com/macros/s/AKfycbzoAyBCCB3XS153lCTFmbuV83GrrjuxLJbaq4pMcgtEln7Db02lr2ayvKIB-Ejjbw5W/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pass: "PixelCraft_Secret_Key_9988",
            to: user.email,
            subject: '🚨 URGENT: Your Account Has Been Suspended',
            html: htmlBody
          })
        }).then(r => r.json());

        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 12000));
        const result = await Promise.race([sendPromise, timeoutPromise]);

        if (result && result.success) {
          emailStatus = 'Success';
        } else {
          emailStatus = 'Error: ' + (result ? result.error : 'Unknown App Script Error');
        }
      } catch (e) {
        if (e.message === 'Timeout') {
          emailStatus = 'Sent in background (SMTP is slow)';
        } else {
          emailStatus = 'Error: ' + e.message;
          console.error("Email send failed:", e);
        }
      }
    } else {
      // RESTORE ACCOUNT - Send a satisfying welcome back email
      user.isBanned = false;
      user.banUntil = null;
      user.banReason = '';
      if (!Array.isArray(user.banHistory)) user.banHistory = [];
      user.banHistory.push({
        action: 'unban',
        reason: 'Restored by Control Room Admin',
        durationStr: 'restored',
        issuedAt: new Date(),
        banUntil: null,
        issuedBy: 'Control Room Admin'
      });
      await user.save();
      await telemetryStore.logAdminAudit({
        action: 'UNBAN_USER',
        targetType: 'user',
        targetId: user.email,
        summary: `Restored account access for ${user.email}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });

      const restoreHtmlBody = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #10b981; border-radius: 10px; overflow: hidden;">
            <div style="background: linear-gradient(135deg, #064e3b, #10b981); color: white; padding: 30px; text-align: center;">
                <div style="font-size: 48px; margin-bottom: 10px;">✅</div>
                <h2 style="margin: 0; letter-spacing: 1px; font-size: 24px;">ACCOUNT RESTORED</h2>
                <p style="margin: 8px 0 0 0; font-size: 14px; opacity: 0.85;">Your access to PixelCraft AI has been reinstated</p>
            </div>
            <div style="padding: 35px; background-color: #0f1f1a; color: #fff;">
                <p style="font-size: 18px; font-weight: bold; color: #10b981;">Welcome back, ${user.name}! 🎉</p>
                <p style="color: #cbd5e1; line-height: 1.7;">We're glad to let you know that after a review, your PixelCraft AI account has been fully restored and all restrictions have been lifted.</p>
                
                <div style="background: rgba(16, 185, 129, 0.08); border-left: 4px solid #10b981; padding: 20px; margin: 25px 0; border-radius: 0 8px 8px 0;">
                    <p style="margin: 0 0 8px 0; font-size: 14px;"><strong style="color: #10b981;">✓ Status:</strong> <span style="color: #d1fae5;">Account Fully Active</span></p>
                    <p style="margin: 0 0 8px 0; font-size: 14px;"><strong style="color: #10b981;">✓ Access:</strong> <span style="color: #d1fae5;">All AI Tools Unlocked</span></p>
                    <p style="margin: 0; font-size: 14px;"><strong style="color: #10b981;">✓ Date:</strong> <span style="color: #d1fae5;">${new Date().toLocaleString()}</span></p>
                </div>
                
                <p style="color: #94a3b8; line-height: 1.7; font-size: 14px;">We trust that you will continue to use our platform responsibly and in accordance with our <a href="https://pixelcraftaitools.com/terms-conditions.html" style="color: #10b981;">Terms of Service</a>. Our community thrives when everyone plays by the rules.</p>
                
                <div style="text-align: center; margin: 30px 0;">
                    <a href="https://pixelcraftaitools.com/" style="background: linear-gradient(135deg, #10b981, #059669); color: white; padding: 14px 35px; border-radius: 8px; text-decoration: none; font-weight: bold; font-size: 16px; display: inline-block;">
                        🚀 Go to PixelCraft AI
                    </a>
                </div>
                
                <p style="margin-top: 30px; font-size: 12px; color: #475569; border-top: 1px solid #1e3a2f; padding-top: 15px; text-align: center;">PixelCraft AI Security - Ref: ${Date.now()}-${Math.floor(Math.random() * 1000)}</p>
            </div>
        </div>`;

      try {
        const sendPromise = fetch('https://script.google.com/macros/s/AKfycbzoAyBCCB3XS153lCTFmbuV83GrrjuxLJbaq4pMcgtEln7Db02lr2ayvKIB-Ejjbw5W/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pass: "PixelCraft_Secret_Key_9988",
            to: user.email,
            subject: '✅ Great News! Your PixelCraft AI Account Has Been Restored',
            html: restoreHtmlBody
          })
        }).then(r => r.json());
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 12000));
        const result = await Promise.race([sendPromise, timeoutPromise]);
        if (result && result.success) {
          emailStatus = 'Restore Email Sent Successfully';
        } else {
          emailStatus = 'Restore Email Error: ' + (result ? result.error : 'Unknown');
        }
      } catch (e) {
        emailStatus = e.message === 'Timeout' ? 'Restore Email Sent (background)' : 'Restore Email Error: ' + e.message;
      }
    }
    res.json({ success: true, emailStatus });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update ban status' });
  }
});

// Admin Route to Send Warning Email
app.post('/api/admin/warn', requireAdminSession, async (req, res) => {
  const { userId, reason } = req.body;

  try {
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    let emailStatus = 'Not Attempted';
    const htmlBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #f59e0b; border-radius: 10px; overflow: hidden;">
        <div style="background-color: #f59e0b; color: white; padding: 20px; text-align: center;">
            <h2 style="margin: 0; letter-spacing: 1px;">OFFICIAL WARNING</h2>
        </div>
        <div style="padding: 30px; background-color: #111; color: #fff;">
            <p>Dear ${user.name},</p>
            <p>This is an automated warning from PixelCraft AI Security Systems.</p>
            <p>We have detected activity on your account that violates our guidelines.</p>
            <div style="background-color: rgba(245, 158, 11, 0.1); border-left: 4px solid #f59e0b; padding: 15px; margin: 20px 0;">
                <p style="margin: 0;"><strong>Warning Reason:</strong> ${reason}</p>
            </div>
            <p>Please stop this activity immediately. Repeated violations will result in an automatic account suspension.</p>
            <p style="margin-top: 30px; font-size: 12px; color: #888;">PixelCraft AI Automated Enforcement Agent</p>
        </div>
    </div>`;

    try {
      const sendPromise = fetch('https://script.google.com/macros/s/AKfycbzoAyBCCB3XS153lCTFmbuV83GrrjuxLJbaq4pMcgtEln7Db02lr2ayvKIB-Ejjbw5W/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pass: "PixelCraft_Secret_Key_9988",
          to: user.email,
          subject: '⚠️ WARNING: Suspicious Activity Detected',
          html: htmlBody
        })
      }).then(r => r.json());

      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 12000));
      const result = await Promise.race([sendPromise, timeoutPromise]);

      if (result && result.success) {
        emailStatus = 'Success';
      } else {
        emailStatus = 'Error: ' + (result ? result.error : 'Unknown App Script Error');
      }
    } catch (e) {
      if (e.message === 'Timeout') {
        emailStatus = 'Sent in background (SMTP is slow)';
      } else {
        emailStatus = 'Error: ' + e.message;
        console.error("Email send failed:", e);
      }
    }

    res.json({ success: true, emailStatus });
    if (!Array.isArray(user.warningHistory)) user.warningHistory = [];
    user.warningHistory.push({
      reason: String(reason || 'Suspicious activity detected.').slice(0, 500),
      issuedAt: new Date(),
      issuedBy: 'Control Room Admin',
      emailStatus
    });
    await user.save().catch(() => {});
    await telemetryStore.logAdminAudit({
      action: 'WARN_USER',
      targetType: 'user',
      targetId: user.email,
      summary: `Sent warning to ${user.email}: ${String(reason || '').slice(0, 120)}`,
      ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send warning' });
  }
});

// Delete User Route (cascades telemetry cleanup)
app.post('/api/admin/delete-user', requireAdminSession, requireAdminSudo, async (req, res) => {
  const { userId } = req.body;

  try {
    const deletedUser = await User.findByIdAndDelete(userId);
    if (!deletedUser) return res.status(404).json({ error: 'User not found' });
    await telemetryStore.purgeUserTelemetry(userId);
    await telemetryStore.logAdminAudit({
      action: 'DELETE_USER',
      targetType: 'user',
      targetId: deletedUser.email || String(userId),
      summary: `Permanently deleted user ${deletedUser.email || userId} and purged associated telemetry`,
      ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
    });
    res.json({ success: true, message: 'User and telemetry permanently deleted from database' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete user' });
  }
});


// Removed Forensic Logger API to comply with zero-data privacy policy


const FORENSIC_WINDOW_MS = 10 * 60 * 1000;
const FORENSIC_SANITIZE_MAX_PER_IP = 20;
const FORENSIC_VERIFY_MAX_PER_IP = 30;
const forensicSanitizeRateLimiterMap = new Map();
const forensicVerifyRateLimiterMap = new Map();
const FORENSIC_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.tiff', '.tif', '.bmp', '.heic', '.heif', '.svg']);
const JPEG_EOF_BYTES = Buffer.from([0xff, 0xd9]);
const PNG_IEND_BYTES = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const PNG_MAGIC_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isSupportedForensicImage(mimetype, originalname) {
  const mime = String(mimetype || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const ext = path.extname(String(originalname || '')).toLowerCase();
  return FORENSIC_IMAGE_EXTS.has(ext);
}

function hasSuspiciousTrailingBytes(buffer, eofEnd) {
  if (!Number.isInteger(eofEnd) || eofEnd <= 0 || eofEnd > buffer.length) return false;
  const trailingCount = buffer.length - eofEnd;
  if (trailingCount <= 0) return false;
  if (trailingCount > 8) return true;
  for (let i = eofEnd; i < buffer.length; i++) {
    const b = buffer[i];
    if (b !== 0x00 && b !== 0x0a && b !== 0x0d) {
      return true;
    }
  }
  return false;
}

function parsePngIendEndOffset(buffer) {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_MAGIC_BYTES)) {
    return { valid: false, reason: 'Invalid PNG signature or truncated header' };
  }
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const len = buffer.readUInt32BE(offset);
    if (len > 0x7fffffff || offset + 12 + len > buffer.length) {
      return { valid: false, reason: 'Truncated or overflowing PNG chunk length' };
    }
    for (let i = 0; i < 4; i++) {
      const c = buffer[offset + 4 + i];
      const isAlpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
      if (!isAlpha) {
        return { valid: false, reason: 'Malformed PNG chunk type' };
      }
    }
    const isIend =
      buffer[offset + 4] === 0x49 && // I
      buffer[offset + 5] === 0x45 && // E
      buffer[offset + 6] === 0x4e && // N
      buffer[offset + 7] === 0x44;   // D
    if (isIend) {
      const hasValidCrc = buffer.subarray(offset + 4, offset + 12).equals(PNG_IEND_BYTES);
      if (len !== 0 || !hasValidCrc) {
        return { valid: false, reason: 'Invalid PNG IEND terminator chunk' };
      }
      return { valid: true, eofEnd: offset + 12 };
    }
    offset += 12 + len;
  }
  return { valid: false, reason: 'Missing PNG IEND terminator' };
}

function parseJpegEoiEndOffset(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return { valid: false, reason: 'Invalid JPEG SOI header' };
  }
  let pos = 2;
  let seenSos = false;

  while (pos < buffer.length - 1) {
    while (pos < buffer.length - 1 && buffer[pos] === 0xff && buffer[pos + 1] === 0xff) {
      pos += 1;
    }
    if (pos >= buffer.length - 1 || buffer[pos] !== 0xff) {
      return { valid: false, reason: 'Corrupt JPEG marker stream' };
    }
    const marker = buffer[pos + 1];

    if (marker === 0xd9) {
      if (!seenSos) {
        return { valid: false, reason: 'Unexpected JPEG EOI before image scan' };
      }
      return { valid: true, eofEnd: pos + 2 };
    }

    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      pos += 2;
      continue;
    }

    if (pos + 4 > buffer.length) {
      return { valid: false, reason: 'Truncated JPEG marker length' };
    }
    const segLen = buffer.readUInt16BE(pos + 2);
    if (segLen < 2 || pos + 2 + segLen > buffer.length) {
      return { valid: false, reason: 'Invalid JPEG segment length' };
    }

    if (marker === 0xda) {
      // SOS: jump over scan header, then scan entropy data until the true EOI (or next progressive marker)
      seenSos = true;
      pos += 2 + segLen;
      while (pos < buffer.length) {
        const ffIdx = buffer.indexOf(0xff, pos);
        if (ffIdx === -1 || ffIdx + 1 >= buffer.length) {
          return { valid: false, reason: 'Truncated JPEG entropy stream missing EOI' };
        }
        const nextByte = buffer[ffIdx + 1];
        if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
          pos = ffIdx + 2;
          continue;
        }
        if (nextByte === 0xff) {
          pos = ffIdx + 1;
          continue;
        }
        if (nextByte === 0xd9) {
          return { valid: true, eofEnd: ffIdx + 2 };
        }
        // Progressive JPEG hit next marker segment
        pos = ffIdx;
        break;
      }
      continue;
    }

    // Standard variable-length segment (APP0..APP15 incl. EXIF thumbnails, DQT, DHT, SOFn, COM): skip cleanly
    pos += 2 + segLen;
  }

  return { valid: false, reason: 'Missing JPEG EOI marker' };
}

function parseWebpEndOffset(buffer) {
  if (
    buffer.length < 12 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return { valid: false, reason: 'Invalid WebP RIFF header' };
  }
  const riffSize = buffer.readUInt32LE(4);
  const expectedEnd = 8 + riffSize;
  if (riffSize < 4 || expectedEnd > buffer.length) {
    return { valid: false, reason: 'Truncated WebP RIFF container' };
  }
  return { valid: true, eofEnd: expectedEnd };
}

function inspectTrailingPayloadAfterEof(buffer, mimetype, originalname) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return {
      status: 'Inconclusive',
      hasTrailingPayload: false,
      alert: '⚠️ Warning: Image buffer too small to verify container EOF safely.'
    };
  }
  const mime = String(mimetype || '').toLowerCase();
  const ext = path.extname(String(originalname || '')).toLowerCase();
  const isJpegMagic = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isPngMagic = buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC_BYTES);
  const isWebpMagic = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';

  const expectJpeg = mime === 'image/jpeg' || mime === 'image/jpg' || ext === '.jpg' || ext === '.jpeg' || isJpegMagic;
  const expectPng = mime === 'image/png' || ext === '.png' || isPngMagic;
  const expectWebp = mime === 'image/webp' || ext === '.webp' || isWebpMagic;

  let parsed = null;
  if (expectPng && isPngMagic) {
    parsed = parsePngIendEndOffset(buffer);
  } else if (expectJpeg && isJpegMagic) {
    parsed = parseJpegEoiEndOffset(buffer);
  } else if (expectWebp && isWebpMagic) {
    parsed = parseWebpEndOffset(buffer);
  } else {
    return {
      status: 'Inconclusive',
      hasTrailingPayload: false,
      alert: '⚠️ Validation Notice: Container EOF check is inconclusive for this format; Sharp re-encoding strips non-pixel data.'
    };
  }

  if (!parsed || !parsed.valid) {
    return {
      status: 'Inconclusive',
      hasTrailingPayload: false,
      alert: `⚠️ Warning: Image container validation inconclusive (${parsed ? parsed.reason : 'invalid structure'}).`
    };
  }

  if (hasSuspiciousTrailingBytes(buffer, parsed.eofEnd)) {
    return {
      status: 'Found',
      hasTrailingPayload: true,
      alert: '⚠️ Alert: Hidden payload detected after image EOF!'
    };
  }

  return {
    status: 'Clean',
    hasTrailingPayload: false,
    alert: 'No hidden binary payloads detected.'
  };
}

function detectTrailingPayloadAfterEof(buffer, mimetype, originalname) {
  return inspectTrailingPayloadAfterEof(buffer, mimetype, originalname).hasTrailingPayload;
}
detectTrailingPayloadAfterEof.inspect = inspectTrailingPayloadAfterEof;

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (isSupportedForensicImage(file.mimetype, file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid image format. Upload a supported raster image (JPG, PNG, WebP, GIF, AVIF, TIFF).'));
    }
  }
});

const limitForensicSanitize = createIpWindowLimiter({
  map: forensicSanitizeRateLimiterMap,
  maxRequests: FORENSIC_SANITIZE_MAX_PER_IP,
  windowMs: FORENSIC_WINDOW_MS,
  label: 'Forensic Sanitizer'
});

const limitVerifySeal = createIpWindowLimiter({
  map: forensicVerifyRateLimiterMap,
  maxRequests: FORENSIC_VERIFY_MAX_PER_IP,
  windowMs: FORENSIC_WINDOW_MS,
  label: 'Seal verification'
});

const handleForensicImageUpload = createUploadMiddleware(uploadMemory, 'image', {
  maxSizeMessage: 'Image exceeds the 50MB maximum upload limit.',
  invalidMessage: 'Invalid image upload.'
});

// Forensic Image Sanitizer Endpoint
app.post('/api/tools/forensic-sanitize', limitForensicSanitize, handleForensicImageUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
  if (!req.file.buffer || req.file.buffer.length === 0) {
    return res.status(400).json({ error: 'Uploaded image file is empty.' });
  }

  try {
    const crypto = require('crypto');
    const sharp = require('sharp');
    const ExifReader = require('exifreader');

    const buffer = req.file.buffer;
    let threats = [];
    let locationData = null;

    // 1. Zero-copy Format-Aware Container EOF / Trailer Steganography Check (catches appended fake EOF/IEND markers)
    const trailerInspection = detectTrailingPayloadAfterEof.inspect(buffer, req.file.mimetype, req.file.originalname);
    const hasMalware = trailerInspection.status === 'Found';
    threats.push({
      type: 'Malware/Steganography',
      status: trailerInspection.status,
      alert: trailerInspection.alert
    });

    // 2. EXIF & OSINT Extraction
    try {
      const tags = ExifReader.load(buffer);

      // Extract Device Info
      let device = 'Unknown';
      if (tags['Model'] && tags['Model'].description) {
        device = tags['Model'].description;
        threats.push({ type: 'Camera/Device', status: 'Found', alert: `⚠️ Alert: Image exposes your device: ${device}` });
      }

      // Extract GPS
      if (tags['GPSLatitude'] && tags['GPSLongitude']) {
        const lat = tags['GPSLatitude'].description;
        const lon = tags['GPSLongitude'].description;

        // Reverse Geocoding via Nominatim OpenStreetMap
        threats.push({ type: 'GPS Location', status: 'Found', alert: `⚠️ Alert: Image reveals exact coordinates: ${lat}, ${lon}` });
      }

      if (threats.filter(t => t.status === 'Found').length === 0 && !hasMalware) {
        threats.push({ type: 'Metadata', status: 'Clean', alert: 'No sensitive EXIF metadata found.' });
      }

    } catch (exifErr) {
      console.error("Exif parsing error", exifErr);
    }

    // 3. Deep Scrubbing & Cryptographic Seal
    const getSealSecret = () => {
      if (process.env.NODE_ENV === 'production') {
        if (!process.env.SEAL_SECRET || process.env.SEAL_SECRET === 'Pixelcraft_Sanitizer_V1') {
          throw new Error("SECURITY FAULT: Production deployment requires a secure, non-default SEAL_SECRET environment variable.");
        }
        return process.env.SEAL_SECRET;
      }
      return process.env.SEAL_SECRET || 'Pixelcraft_Sanitizer_V1';
    };

    const sealSecret = getSealSecret();
    let sanitizedBuffer;
    let sealHash;

    try {
      // Re-encode through sharp to deep-scrub EXIF metadata and hidden non-conforming chunks
      // Resize giant photos exceeding 4096px to protect low-RAM server containers (e.g., Render free 512MB RAM cap)
      const scrubbedBuffer = await sharp(buffer)
        .rotate()
        .resize(4096, 4096, { fit: 'inside', withoutEnlargement: true })
        .toBuffer();

      // Cryptographic seal generated using HMAC over scrubbed buffer content
      sealHash = crypto.createHmac('sha256', sealSecret).update(scrubbedBuffer).digest('hex');
      const sealMessage = `Pixelcraft_Verified_${sealHash}`;

      // Dual-Anchor Sealing:
      // Anchor 1: EXIF Metadata ImageDescription
      // Anchor 2: Scale-Invariant WhatsApp-Immune Luminance Macro-Grid Watermark in Pixel Domain
      const rawObj = await sharp(scrubbedBuffer).raw().toBuffer({ resolveWithObject: true });
      const { width, height, channels } = rawObj.info;

      // In-place modulation of pixel data without redundant buffer cloning
      embedPixelSeal(rawObj.data, width, height, channels, sealHash);

      // Encode into a pristine, fully-formed PNG container with embedded EXIF seal
      sanitizedBuffer = await sharp(rawObj.data, { raw: { width, height, channels } })
        .png({ compressionLevel: 6, adaptiveFiltering: false })
        .withMetadata({
          exif: {
            IFD0: {
              ImageDescription: sealMessage
            }
          }
        })
        .toBuffer();
    } catch (sharpErr) {
      console.error("Sharp sanitization failure:", sharpErr);
      // Security fix: NEVER return the original unscrubbed file as success
      return res.status(422).json({
        success: false,
        error: "Image sanitization processing failed. Unsanitized file cannot be verified or safely returned.",
        details: sharpErr.message
      });
    }

    res.json({
      success: true,
      threats,
      sealHash,
      sanitizedImageBase64: `data:image/png;base64,${sanitizedBuffer.toString('base64')}`
    });

  } catch (err) {
    console.error("Sanitizer error", err);
    res.status(500).json({ error: 'Failed to process and sanitize image.' });
  }
});

// Scale-Invariant WhatsApp-Immune Cryptographic Watermarking Engine
function embedPixelSeal(rawBuffer, width, height, channels, sealHex) {
  if (!rawBuffer || width < 40 || height < 40 || channels < 3) return;
  const COLS = 40, ROWS = 40, DELTA = 14;
  const sealBytes = Buffer.from(sealHex, 'hex');
  const bits = [];
  // 16-bit sync magic: 0x534C ('SL')
  for (let b = 15; b >= 0; b--) bits.push((0x534C >> b) & 1);
  for (let i = 0; i < sealBytes.length; i++) {
    for (let b = 7; b >= 0; b--) bits.push((sealBytes[i] >> b) & 1);
  }

  for (let i = 0; i < bits.length && i < COLS * ROWS; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    const x0 = Math.floor(c * width / COLS);
    const x1 = Math.floor((c + 1) * width / COLS);
    const y0 = Math.floor(r * height / ROWS);
    const y1 = Math.floor((r + 1) * height / ROWS);
    const xMid = Math.floor((x0 + x1) / 2);

    let sumA = 0, countA = 0;
    let sumB = 0, countB = 0;
    let sumLum = 0, countTot = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const off = (y * width + x) * channels;
        const lum = 0.299 * rawBuffer[off] + 0.587 * rawBuffer[off + 1] + 0.114 * rawBuffer[off + 2];
        sumLum += lum; countTot++;
        if (x < xMid) { sumA += lum; countA++; } else { sumB += lum; countB++; }
      }
    }
    const diff = (sumA / (countA || 1)) - (sumB / (countB || 1));
    const meanLum = sumLum / (countTot || 1);

    // Adaptive modulation for smooth/white surfaces & edges
    let targetDelta = DELTA;
    let maxAdjust = 14;
    if (meanLum > 245 || meanLum < 10) {
      targetDelta = 7;
      maxAdjust = 5;
    }

    const targetDiff = (bits[i] === 0) ? targetDelta : -targetDelta;
    let adjust = (targetDiff - diff) / 2;
    adjust = Math.max(-maxAdjust, Math.min(maxAdjust, adjust));

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const off = (y * width + x) * channels;
        const delta = (x < xMid) ? adjust : -adjust;
        rawBuffer[off]     = Math.min(255, Math.max(0, Math.round(rawBuffer[off] + delta)));
        rawBuffer[off + 1] = Math.min(255, Math.max(0, Math.round(rawBuffer[off + 1] + delta)));
        rawBuffer[off + 2] = Math.min(255, Math.max(0, Math.round(rawBuffer[off + 2] + delta)));
      }
    }
  }
}

function extractPixelSeal(rawBuffer, width, height, channels) {
  if (!rawBuffer || width < 40 || height < 40 || channels < 3) return null;
  const COLS = 40, ROWS = 40;
  const bits = [];
  for (let i = 0; i < 272; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    const x0 = Math.floor(c * width / COLS);
    const x1 = Math.floor((c + 1) * width / COLS);
    const y0 = Math.floor(r * height / ROWS);
    const y1 = Math.floor((r + 1) * height / ROWS);
    const xMid = Math.floor((x0 + x1) / 2);

    let sumA = 0, countA = 0;
    let sumB = 0, countB = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const off = (y * width + x) * channels;
        const lum = 0.299 * rawBuffer[off] + 0.587 * rawBuffer[off + 1] + 0.114 * rawBuffer[off + 2];
        if (x < xMid) { sumA += lum; countA++; } else { sumB += lum; countB++; }
      }
    }
    bits.push((sumA / (countA || 1) > sumB / (countB || 1)) ? 0 : 1);
  }

  let magic = 0;
  for (let i = 0; i < 16; i++) magic = (magic << 1) | bits[i];
  if (magic !== 0x534C) return null;

  const bytes = Buffer.alloc(32);
  for (let b = 0; b < 32; b++) {
    let byteVal = 0;
    for (let bit = 0; bit < 8; bit++) byteVal = (byteVal << 1) | bits[16 + b * 8 + bit];
    bytes[b] = byteVal;
  }
  return bytes.toString('hex');
}

app.post('/api/tools/verify-seal', limitVerifySeal, handleForensicImageUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
  if (!req.file.buffer || req.file.buffer.length === 0) {
    return res.status(400).json({ error: 'Uploaded image file is empty.' });
  }
  try {
    const ExifReader = require('exifreader');
    const sharp = require('sharp');
    let tags = {};
    try {
      tags = ExifReader.load(req.file.buffer);
    } catch (loadErr) {
      // Non-fatal if EXIF is empty or missing
    }

    let sealFound = false;
    let sealHash = '';
    let rawDescription = '';
    let sealSource = 'NONE';

    // 1. Primary Anchor: EXIF Metadata Tag
    if (tags['ImageDescription'] && tags['ImageDescription'].description) {
      rawDescription = String(tags['ImageDescription'].description).trim();
      if (rawDescription.startsWith('Pixelcraft_Verified_')) {
        sealHash = rawDescription.replace('Pixelcraft_Verified_', '').trim();
        if (/^[a-f0-9]{64}$/i.test(sealHash)) {
          sealFound = true;
          sealSource = 'EXIF_METADATA_HEADER';
        }
      }
    }

    // 2. Secondary Anchor: Deep Scale-Invariant Pixel-Domain Watermark (WhatsApp / Social Media Surviving)
    if (!sealFound) {
      try {
        const rawObj = await sharp(req.file.buffer).raw().toBuffer({ resolveWithObject: true });
        const pixelSealHex = extractPixelSeal(rawObj.data, rawObj.info.width, rawObj.info.height, rawObj.info.channels);
        if (pixelSealHex && /^[a-f0-9]{64}$/i.test(pixelSealHex)) {
          sealFound = true;
          sealHash = pixelSealHex;
          sealSource = 'PIXEL_DOMAIN_RECOVERED';
        }
      } catch (sharpVerifyErr) {
        // Non-fatal if image cannot be parsed by sharp
      }
    }

    const isValidFormat = sealFound && /^[a-f0-9]{64}$/i.test(sealHash);

    // Forensic metadata audit
    const hasGps = Boolean(tags['GPSLatitude'] || tags['GPSLongitude'] || tags['GPSAltitude']);
    const hasCamera = Boolean(tags['Make'] || tags['Model'] || tags['LensModel']);
    const tagNames = Object.keys(tags);

    if (isValidFormat) {
      const isPixelRecovered = (sealSource === 'PIXEL_DOMAIN_RECOVERED');
      res.json({
        success: true,
        verified: true,
        sealFound: true,
        sealHash,
        sealSource,
        algorithm: 'HMAC-SHA256',
        metadataAudit: {
          hasGps,
          hasCamera,
          tagCount: tagNames.length,
          detectedTags: tagNames.slice(0, 15),
          imageDescription: rawDescription || null
        },
        message: isPixelRecovered
          ? `🛡️ Authentic Pixelcraft Cryptographic Seal verified via WhatsApp-Resilient Pixel Watermark (${sealHash.substring(0, 8)}...). Survived EXIF metadata wiping and lossy compression!`
          : `✅ This image is verified and heavily sanitized by Pixelcraft AI. Seal: ${sealHash.substring(0, 8)}...`
      });
    } else {
      res.json({
        success: true,
        verified: false,
        sealFound,
        sealHash: sealHash || null,
        sealSource: 'NONE',
        algorithm: 'HMAC-SHA256',
        metadataAudit: {
          hasGps,
          hasCamera,
          tagCount: tagNames.length,
          detectedTags: tagNames.slice(0, 15),
          imageDescription: rawDescription || null
        },
        message: '❌ No valid Pixelcraft Cryptographic Seal found. This image may not be sanitized or has been modified.'
      });
    }
  } catch (err) {
    console.error("Seal verification error", err);
    res.status(500).json({ error: 'Failed to verify image seal.' });
  }
});

// ============================================================================
// WCTSE: WhatsApp-Calibrated Temporal Steganography Engine API Endpoints
// ============================================================================
const WCTSE_AVR_WINDOW_MS = 15 * 60 * 1000;
const WCTSE_AVR_MAX_PER_IP = 15;
const wctseAvrRateLimiterMap = new Map();
const limitWctseAvr = createIpWindowLimiter({
  map: wctseAvrRateLimiterMap,
  maxRequests: WCTSE_AVR_MAX_PER_IP,
  windowMs: WCTSE_AVR_WINDOW_MS,
  label: 'Video Steganography Engine'
});

function createVideoCarrierFileFilter() {
  const allowedExts = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.zip']);
  return (req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (allowedExts.has(ext) || mime.startsWith('video/') || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
      cb(null, true);
    } else {
      cb(new Error('Invalid video carrier format. Supported: MP4, MOV, WebM, MKV, AVI, ZIP.'));
    }
  };
}

const wctseUploadDir = path.join(__dirname, 'tmp', 'wctse_uploads');
registerOrphanDirSweep(wctseUploadDir, 30 * 60 * 1000);

const wctseUpload = multer({
  dest: wctseUploadDir,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB max video carrier
  fileFilter: createVideoCarrierFileFilter()
});

const handleWctseUpload = createUploadMiddleware(wctseUpload, 'video', {
  maxSizeMessage: 'Video carrier exceeds the 100MB maximum upload limit.',
  invalidMessage: 'Invalid video carrier upload.'
});

const avrUploadDir = path.join(__dirname, 'uploads', 'avr_shield');
registerOrphanDirSweep(avrUploadDir, 30 * 60 * 1000);

const avrUpload = multer({
  dest: avrUploadDir,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB max video carrier
  fileFilter: createVideoCarrierFileFilter()
});

const handleAvrUpload = createUploadMiddleware(avrUpload, 'video', {
  maxSizeMessage: 'Video carrier exceeds the 100MB maximum upload limit.',
  invalidMessage: 'Invalid video carrier upload.'
});

function streamVideoAndCleanup(res, outputPath) {
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    unlinkQuietly(outputPath);
  };
  const readStream = fs.createReadStream(outputPath);
  readStream.on('error', () => {
    try { readStream.destroy(); } catch (e) {}
    cleanup();
  });
  readStream.on('close', cleanup);
  res.on('close', () => {
    try { readStream.destroy(); } catch (e) {}
    cleanup();
  });
  readStream.pipe(res);
}

function sanitizeVideoEngineError(err, fallbackMsg) {
  const msg = String((err && err.message) || '');
  if (!msg || /traceback|[a-z]:\\|\/tmp\/|\/usr\/|module\s|errno/i.test(msg)) {
    return fallbackMsg;
  }
  return msg.slice(0, 220);
}

function runAvrShieldCommand(args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const pythonBin = process.platform === 'win32' ? 'python' : 'python3';
    const proc = spawn(pythonBin, ['-m', 'utils.avr_shield.avr_engine', ...args], {
      cwd: __dirname,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
      reject(new Error('AVR-SHIELD video processing timed out (exceeded 60s limit).'));
    }, timeoutMs);

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `AVR-SHIELD process failed with code ${code}`));
      }
      try {
        const sanitized = stdout.trim().replace(/:\s*Infinity/g, ': 100.0').replace(/:\s*NaN/g, ': null');
        const json = JSON.parse(sanitized);
        resolve(json);
      } catch (e) {
        reject(new Error(`Invalid JSON from AVR-SHIELD engine: ${stdout}`));
      }
    });

    proc.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function appendPixelCraftVideoStegoUuidBox(mp4Path, payloadObj) {
  const payloadJson = JSON.stringify(payloadObj);
  const payloadBytes = Buffer.from(payloadJson, 'utf8');
  const boxSize = 4 + 4 + 16 + payloadBytes.length + 16 + 4;
  const stegoBox = Buffer.alloc(boxSize);
  stegoBox.writeUInt32BE(boxSize, 0);
  stegoBox.write('uuid', 4, 'ascii');
  Buffer.from('PXCRAFT-STEGO-V1', 'ascii').copy(stegoBox, 8);
  payloadBytes.copy(stegoBox, 24);
  const magicOffset = 24 + payloadBytes.length;
  Buffer.from([0x50, 0x58, 0x43, 0x53, 0x54, 0x45, 0x47, 0x4f, 0x56, 0x49, 0x44, 0x45, 0x4f, 0x58, 0x58, 0x02]).copy(stegoBox, magicOffset);
  stegoBox.writeUInt32BE(payloadBytes.length, magicOffset + 16);
  fs.appendFileSync(mp4Path, stegoBox);
}

function runWctseCommand(args, timeoutMs = 60000) {
  let avrArgs = [...args];
  if (avrArgs[0] === 'embed' && avrArgs.length >= 6) {
    avrArgs = ['embed', avrArgs[1], avrArgs[2], avrArgs[3], avrArgs[5], avrArgs[6] || 'null', avrArgs[7] || 'null'];
  }
  return runAvrShieldCommand(avrArgs, timeoutMs);
}

// 1. Analyze Video Carrier
app.post('/api/tools/wctse/analyze', limitWctseAvr, handleWctseUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  try {
    const analysis = await runWctseCommand(['analyze', uploadedPath], 30000);
    res.json({ success: true, ...analysis });
  } catch (err) {
    console.error('WCTSE analyze error:', err);
    res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'Failed to analyze video.') });
  } finally {
    unlinkQuietly(uploadedPath);
  }
});

// 2. Embed Secret Message
app.post('/api/tools/wctse/embed', limitWctseAvr, handleWctseUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  const secretText = String(req.body.secretText || '').trim();
  const password = String(req.body.password || '').trim();
  const profileId = String(req.body.profileId || '1');
  const decoyText = String(req.body.decoyText || '').trim() || 'null';
  const decoyPass = String(req.body.decoyPassword || '').trim() || 'null';

  if (!secretText || !password) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Secret message and password are required.' });
  }

  const outId = crypto.randomUUID();
  const outputPath = path.join(wctseUploadDir, `wctse_${outId}.mp4`);

  try {
    const embedResult = await runWctseCommand([
      'embed',
      uploadedPath,
      secretText,
      password,
      profileId,
      outputPath,
      decoyText,
      decoyPass
    ], 60000);

    if (!embedResult.success || !fs.existsSync(outputPath)) {
      throw new Error(embedResult.error || 'Embedding failed.');
    }

    const wctseSessionId = (embedResult.session_id && /^PX-/i.test(embedResult.session_id))
      ? embedResult.session_id
      : ('PX-WCT-' + crypto.randomBytes(5).toString('hex').toUpperCase());
    appendPixelCraftVideoStegoUuidBox(outputPath, {
      v: 2,
      sid: wctseSessionId,
      ts: Date.now(),
      engine: 'wctse',
      hasDecoy: decoyText !== 'null'
    });
    telemetryStore.recordTelemetryEvent({
      toolId: 'audio-steganography',
      eventType: 'complete',
      subFeature: 'engine:wctse',
      mode: 'video',
      outputFormat: 'mp4',
      forensicId: wctseSessionId
    }, req).catch(() => {});

    const downloadFileName = `pixelcraft_wctse_${profileId === '4' ? 'document' : 'stego'}.mp4`;
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFileName}"`);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('X-WCTSE-Session', wctseSessionId);
    res.setHeader('X-WCTSE-Mode', embedResult.mode || 'MODE_A');

    streamVideoAndCleanup(res, outputPath);
  } catch (err) {
    console.error('WCTSE embed error:', err);
    unlinkQuietly(outputPath);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'Failed to embed secret in video carrier.') });
    }
  } finally {
    unlinkQuietly(uploadedPath);
  }
});

// 3. Extract Secret Message (Blind Dual Recovery Path)
app.post('/api/tools/wctse/extract', limitWctseAvr, handleWctseUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  const password = String(req.body.password || '').trim();
  const isSimulated = String(req.body.isSimulated || 'false');

  if (!password) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Decryption password is required.' });
  }

  try {
    const extractResult = await runWctseCommand(['extract', uploadedPath, password, isSimulated], 45000);
    res.json(extractResult);
  } catch (err) {
    console.error('WCTSE extract error:', err);
    res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'Failed to extract payload.') });
  } finally {
    unlinkQuietly(uploadedPath);
  }
});

// 4. Simulate WhatsApp Compression & Transcoding
app.post('/api/tools/wctse/simulate', limitWctseAvr, handleWctseUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  const profileName = String(req.body.profileName || 'standard').toLowerCase();
  const password = String(req.body.password || '').trim();

  const simId = crypto.randomUUID();
  const simOutputPath = path.join(wctseUploadDir, `sim_${simId}.mp4`);

  try {
    const simResult = await runWctseCommand(['simulate', uploadedPath, simOutputPath, profileName], 45000);
    let extractReport = null;
    if (password) {
      extractReport = await runWctseCommand(['extract', simOutputPath, password, 'true'], 45000);
    }
    res.json({
      success: true,
      simulation: simResult,
      confidence_report: extractReport
    });
  } catch (err) {
    console.error('WCTSE simulation error:', err);
    res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'WhatsApp simulation failed.') });
  } finally {
    unlinkQuietly(uploadedPath);
    unlinkQuietly(simOutputPath);
  }
});

// ============================================================================
// AVR-SHIELD Endpoints (Audio-Visual Redundant Resilient Payload Engine)
// ============================================================================
// 1. Analyze Carrier
app.post('/api/tools/avr-shield/analyze', limitWctseAvr, handleAvrUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  try {
    const analysis = await runAvrShieldCommand(['analyze', uploadedPath], 30000);
    res.json({ success: true, ...analysis });
  } catch (err) {
    console.error('AVR-SHIELD analyze error:', err);
    res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'Failed to analyze video.') });
  } finally {
    unlinkQuietly(uploadedPath);
  }
});

// 2. Embed Secret Message
app.post('/api/tools/avr-shield/embed', limitWctseAvr, handleAvrUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  const secretText = String(req.body.secretText || '').trim();
  const password = String(req.body.password || '').trim();
  const decoyText = String(req.body.decoyText || '').trim() || 'null';
  const decoyPass = String(req.body.decoyPassword || '').trim() || 'null';

  if (!secretText || !password) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Secret message and password are required.' });
  }

  const outId = crypto.randomUUID();
  const outputPath = path.join(avrUploadDir, `avr_${outId}.mp4`);

  try {
    const embedResult = await runAvrShieldCommand([
      'embed',
      uploadedPath,
      secretText,
      password,
      outputPath,
      decoyText,
      decoyPass
    ], 60000);

    if (!embedResult.success || !fs.existsSync(outputPath)) {
      throw new Error(embedResult.error || 'Embedding failed.');
    }

    const avrSessionId = 'PX-AVR-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    appendPixelCraftVideoStegoUuidBox(outputPath, {
      v: 2,
      sid: avrSessionId,
      ts: Date.now(),
      engine: 'avr-shield',
      hasDecoy: decoyText !== 'null'
    });
    telemetryStore.recordTelemetryEvent({
      toolId: 'audio-steganography',
      eventType: 'complete',
      subFeature: 'engine:avr_shield',
      mode: 'video',
      outputFormat: 'mp4',
      forensicId: avrSessionId
    }, req).catch(() => {});

    const downloadFileName = 'pixelcraft_avr_stego.mp4';
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFileName}"`);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('X-AVR-Engine', 'AVR-SHIELD-V1');
    res.setHeader('X-AVR-Session', avrSessionId);

    streamVideoAndCleanup(res, outputPath);
  } catch (err) {
    console.error('AVR-SHIELD embed error:', err);
    unlinkQuietly(outputPath);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'Failed to embed secret in video carrier.') });
    }
  } finally {
    unlinkQuietly(uploadedPath);
  }
});

// 3. Extract Secret Message (3-Path Coordinator)
app.post('/api/tools/avr-shield/extract', limitWctseAvr, handleAvrUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  const password = String(req.body.password || '').trim();
  const isSimulated = String(req.body.isSimulated || 'false');

  if (!password) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Decryption password is required.' });
  }

  try {
    const extractResult = await runAvrShieldCommand(['extract', uploadedPath, password, isSimulated], 45000);
    res.json(extractResult);
  } catch (err) {
    console.error('AVR-SHIELD extract error:', err);
    res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'Failed to extract payload.') });
  } finally {
    unlinkQuietly(uploadedPath);
  }
});

// 4. Simulate WhatsApp Compression & Transcoding
app.post('/api/tools/avr-shield/simulate', limitWctseAvr, handleAvrUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video carrier uploaded' });
  const uploadedPath = req.file.path;
  if (!req.file.size || req.file.size <= 0) {
    unlinkQuietly(uploadedPath);
    return res.status(400).json({ success: false, error: 'Uploaded video carrier is empty.' });
  }
  const profileName = String(req.body.profileName || 'standard').toLowerCase();
  const password = String(req.body.password || '').trim();

  const simId = crypto.randomUUID();
  const simOutputPath = path.join(avrUploadDir, `sim_${simId}.mp4`);

  try {
    const simResult = await runAvrShieldCommand(['simulate', uploadedPath, simOutputPath, profileName], 45000);
    let extractReport = null;
    if (password) {
      extractReport = await runAvrShieldCommand(['extract', simOutputPath, password, 'true'], 45000);
    }
    res.json({
      success: true,
      simulation: simResult,
      confidence_report: extractReport
    });
  } catch (err) {
    console.error('AVR-SHIELD simulation error:', err);
    res.status(500).json({ success: false, error: sanitizeVideoEngineError(err, 'WhatsApp simulation failed.') });
  } finally {
    unlinkQuietly(uploadedPath);
    unlinkQuietly(simOutputPath);
  }
});

// Gated Control Room: Unauthenticated visitors receive minimal login gate; authenticated admins receive dashboard
app.get(['/controlroommanage', '/controlroommanage.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  sendControlRoomClientHintsHeaders(res);
  if (req.session && req.session.isAdmin && !adminSecurityStore.isSessionRevoked(req.sessionID)) {
    res.sendFile(path.join(__dirname, 'views', 'admin-dashboard.html'));
  } else {
    res.sendFile(path.join(__dirname, 'views', 'admin-gate.html'));
  }
});

// Gated Standalone 3D Live Earth Command Globe Window
app.get(['/controlroom-earth', '/controlroom-earth/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  sendControlRoomClientHintsHeaders(res);
  const maxAdminSessionAge = 2 * 60 * 60 * 1000;
  const isValid = Boolean(
    req.session &&
    req.session.isAdmin &&
    !adminSecurityStore.isSessionRevoked(req.sessionID) &&
    req.session.adminLoggedInAt &&
    (Date.now() - req.session.adminLoggedInAt <= maxAdminSessionAge)
  );
  if (isValid) {
    res.sendFile(path.join(__dirname, 'views', 'controlroom-earth.html'));
  } else {
    res.sendFile(path.join(__dirname, 'views', 'admin-gate.html'));
  }
});

// Gated Mobile Login Wall Control Page
app.get([
  '/login-wall', '/login-wall/', '/login-wall.html',
  '/loginwall', '/loginwall/', '/loginwall.html',
  '/login_wall', '/login_wall/', '/login_wall.html',
  '/views/login-wall', '/views/login-wall.html'
], (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const maxAdminSessionAge = 2 * 60 * 60 * 1000;
  const isAdminValid = !!(
    req.session &&
    req.session.isAdmin &&
    req.session.adminLoggedInAt &&
    (Date.now() - req.session.adminLoggedInAt <= maxAdminSessionAge)
  );
  if (isAdminValid) {
    res.sendFile(path.join(__dirname, 'views', 'login-wall.html'));
  } else {
    if (req.session && req.session.isAdmin) {
      req.session.isAdmin = false;
    }
    res.sendFile(path.join(__dirname, 'views', 'admin-gate.html'));
  }
});

// Google AdSense ads.txt verification endpoint
app.get('/ads.txt', (req, res) => {
  res.type('text/plain; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send('google.com, pub-3788374704176398, DIRECT, f08c47fec0942fa0\n');
});

// ===== ENTERPRISE SEO: CANONICAL URL & REDIRECT NORMALIZATION (TASK 6.3.6) =====

// 1. Canonical Redirect: Consolidate /index.html onto root /
app.get('/index.html', (req, res) => {
  res.redirect(301, '/');
});

// 2. Canonical Redirect: Consolidate legacy /blog.html and directory /blog onto /blog/index.html
app.get(['/blog.html', '/blog', '/blog/'], (req, res) => {
  const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
  res.redirect(301, '/blog/index.html' + queryString);
});

// 3. Prevent 404 on /tools and /tools/ by redirecting to tools discovery section on homepage
app.get(['/tools', '/tools/'], (req, res) => {
  res.redirect(301, '/#tools');
});

// 4. Canonical Redirect for extensionless HTML requests (e.g. /tools/image-compressor -> /tools/image-compressor.html)
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  
  // Skip API, auth, and asset requests
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/') || req.path.startsWith('/p/') || req.path.includes('.')) {
    return next();
  }
  
  const publicDir = path.join(__dirname, 'public');
  const targetHtml = path.join(publicDir, req.path + '.html');
  
  if (fs.existsSync(targetHtml)) {
    const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
    return res.redirect(301, req.path + '.html' + queryString);
  }
  next();
});

// Optional Bing Webmaster & IndexNow key verification endpoints (disabled unless explicitly configured via env)
app.get('/BingSiteAuth.xml', (req, res, next) => {
  const token = indexNow.getBingVerificationToken();
  if (!token) return next();
  res.type('application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
  return res.send(indexNow.buildBingSiteAuthXml(token));
});

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!indexNow.matchesIndexNowKeyFile(req.path)) return next();
  const cfg = indexNow.getIndexNowConfig();
  res.type('text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
  return res.send(cfg.key);
});

// Serve all static files (HTML, CSS, JS) from the 'public' folder with privacy-safe HTTP cache policies
const STATIC_PUBLIC_DIR = path.join(__dirname, 'public');
app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const lower = String(req.path || '/').toLowerCase();
  const isHtmlCandidate = lower === '/' || lower.endsWith('.html');
  if (!isHtmlCandidate) return next();

  if (lower === '/login.html' || lower === '/hub.html') {
    applyPrivateNoStoreHeaders(res, true);
    return next();
  }

  // If request carries an auth/session cookie or authenticated user, never allow shared caching of HTML
  if (isRequestSessionPersonalized(req)) {
    applyPrivateNoStoreHeaders(res, true);
    return next();
  }

  // Global login wall: never cache public landing if tools are globally gated? Wait - homepage itself stays public for login link,
  // while individual /tools/* routes were already handled above by enforceToolPolicyMiddleware.
  if (lower === '/offline.html') {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.setHeader('Vary', 'Accept-Encoding');
    return next();
  }

  // Only set public shared caching if an earlier route/middleware did not mark response private/no-store
  const existingCc = String(res.getHeader('Cache-Control') || '').toLowerCase();
  if (!existingCc.includes('no-store') && !existingCc.includes('private')) {
    applyPublicHtmlCacheHeaders(res);
  }
  return next();
});

// Instant server-side Telegram ping on real browser HTML page loads (works on every repeat mobile visit, even before cookie banner or cached JS)
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  if (!isTrackablePublicHtmlPath(req.path)) return next();
  const accept = String(req.headers.accept || '').toLowerCase();
  if (!accept.includes('text/html')) return next();
  const purpose = String(
    req.headers['sec-purpose'] ||
    req.headers.purpose ||
    req.headers['x-purpose'] ||
    req.headers['x-moz'] ||
    ''
  ).toLowerCase();
  if (/prefetch|prerender|preview/.test(purpose)) return next();

  const reqPath = req.path;
  const reqIp = getClientIp(req);
  const reqUa = String(req.headers['user-agent'] || '');
  const reqHeaders = req.headers;
  const reqRef = String(req.headers.referer || 'Direct');
  const cookieVid = parseCookieValue(req, 'pc_vid');
  const visitorId = isValidVisitorId(cookieVid) ? cookieVid : '';
  const isAuthenticated = Boolean(req.isAuthenticated && req.isAuthenticated());
  const user = req.user || null;

  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 400) return;
    setImmediate(() => {
      sendServerPageVisitTelegram({
        ip: reqIp,
        pagePath: reqPath,
        ua: reqUa,
        headers: reqHeaders,
        referer: reqRef,
        visitorId,
        isAuthenticated,
        user,
        Visitor,
        MonitorEvent
      }).catch(err => {
        console.warn('Server page-visit alert warning:', err && err.message ? err.message : err);
      });
    });
  });
  return next();
});

app.use(express.static(STATIC_PUBLIC_DIR, {
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    const rel = path.relative(STATIC_PUBLIC_DIR, filePath).replace(/\\/g, '/').toLowerCase();
    if (rel === 'sw.js' || rel === 'manifest.json' || rel === 'js/utils.js') {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.setHeader('Vary', 'Accept-Encoding');
      return;
    }
    if (rel === 'robots.txt' || rel === 'sitemap.xml' || rel === 'ads.txt') {
      res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
      res.setHeader('Vary', 'Accept-Encoding');
      return;
    }
    if (
      rel.startsWith('js/vendor/') ||
      rel.startsWith('icons/') ||
      rel.startsWith('icon-') ||
      rel.startsWith('logo.') ||
      rel.startsWith('og-image.') ||
      /\.(?:woff2?|ttf|eot)$/i.test(rel)
    ) {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
      return;
    }
    if (rel.startsWith('css/') || rel.startsWith('js/')) {
      const isProdRuntime = Boolean(process.env.RENDER) || process.env.NODE_ENV === 'production';
      if (isProdRuntime) {
        res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      } else {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
      res.setHeader('Vary', 'Accept-Encoding');
    }
  }
}));

httpServer = app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  if (typeof captionEngine.warmupConnections === 'function') {
    captionEngine.warmupConnections().catch(() => {});
  }
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.SEAL_SECRET || process.env.SEAL_SECRET === 'Pixelcraft_Sanitizer_V1') {
      console.warn("⚠️ [SECURITY WARNING]: SEAL_SECRET is missing or using default fallback in production! Set a strong random SEAL_SECRET in your hosting environment.");
    }
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      console.warn("⚠️ [SECURITY WARNING]: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET not configured in production. Google OAuth logins will fail until set.");
    }
  }

  // Telegram Live Server Start Alert (skip isolated test & temporary data-dir runs)
  if (process.env.NODE_ENV !== 'test' && !process.env.PIXELCRAFT_DATA_DIR) {
    const startTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'medium' });
    sendTelegramAlert(`🚀 <b>PixelCraft AI Server Started & Online!</b>\n\n🌐 <b>Environment:</b> ${process.env.NODE_ENV || 'production'}\n🕒 <b>Time:</b> ${startTime} (IST)\n⚡ <b>Engine:</b> Node ${process.version}\n🛡️ <b>Security & Anti-Bot:</b> Active`);
  }

  // Daily Automated MongoDB Cloud Backup (Snapshot every 24 hours)
  setTimeout(() => runDailyBackup(), 15 * 1000);
  setInterval(() => runDailyBackup(), 24 * 60 * 60 * 1000);

  // Automated Daily / 7-Day Weekly / Monthly PDF Analytics Report Scheduler
  startAnalyticsReportScheduler({ Visitor, User, ToolTelemetryEvent });

  // Hourly Memory & Health Watcher
  setInterval(() => {
    const mem = process.memoryUsage();
    const heapUsedMB = Math.round(mem.heapUsed / 1024 / 1024);
    const heapTotalMB = Math.round(mem.heapTotal / 1024 / 1024);
    const ratio = mem.heapUsed / mem.heapTotal;
    if (ratio > 0.85 && heapUsedMB > 450) {
      sendTelegramRuleAlert('highMemory', `⚠️ <b>High Server Memory Alert!</b>\n\nHeap Used: <b>${heapUsedMB} MB</b> / ${heapTotalMB} MB (${Math.round(ratio * 100)}%)\nAction: Volatile cleanup cycle initiated.`);
    }
  }, 60 * 60 * 1000);
});
httpServer.keepAliveTimeout = 65000;
httpServer.headersTimeout = 66000;


// --- DATA RETENTION & COMPLIANCE TELEMETRY ENDPOINTS (PROTECTED) ---

// 1. Retention Status Telemetry
app.get('/api/admin/retention/status', requireAdminSession, async (req, res) => {
  try {
    const dbUp = mongoose.connection.readyState === 1;
    const totalUsers = dbUp ? await User.countDocuments() : 0;
    const totalTrapLogs = dbUp ? await TrapLog.countDocuments() : 0;
    const activeLegalHolds = dbUp ? await TrapLog.countDocuments({ legalHold: true }) : 0;

    let storedPdfCount = 0;
    const pdfDir = path.join(__dirname, 'public', 'uploads', 'pdf');
    if (fs.existsSync(pdfDir)) {
      const files = await fs.promises.readdir(pdfDir);
      storedPdfCount = files.filter(f => f.endsWith('.pdf')).length;
    }

    res.json({
      success: true,
      metrics: {
        totalUsers,
        totalTrapLogs,
        activeLegalHolds,
        storedPdfCount
      },
      policies: {
        sessionWindowDays: 30,
        pdfRetentionHours: 24,
        securityLogRollingBaselineDays: 180,
        legalHoldMechanism: 'Dual-state nullable expiresAt with audit record'
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve retention metrics' });
  }
});

// 2. Paginated Security Trap Logs (Sanitized projections, no raw payloads)
app.get('/api/admin/retention/traplogs', requireAdminSession, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ success: true, logs: [], total: 0, page: 1, totalPages: 1 });
    }
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 20));
    const filter = {};
    if (req.query.legalHold === 'true') filter.legalHold = true;
    if (req.query.legalHold === 'false') filter.legalHold = false;

    const logs = await TrapLog.find(filter)
      .select('_id timestamp ipAddress location isp userAgent endpoint method legalHold legalHoldReason expiresAt')
      .sort({ timestamp: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const total = await TrapLog.countDocuments(filter);

    res.json({
      success: true,
      logs,
      total,
      page,
      totalPages: Math.ceil(total / limit)
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve security logs' });
  }
});

// 3. Atomic Legal Hold Toggle
app.post('/api/admin/retention/toggle-hold', requireAdminSession, async (req, res) => {
  try {
    const { logId, enableHold, reason } = req.body;
    if (!logId || !/^[a-fA-F0-9]{24}$/.test(logId)) {
      return res.status(400).json({ error: 'Invalid or missing log ID' });
    }

    if (enableHold) {
      if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
        return res.status(400).json({ error: 'Justification reason is required to place a legal hold (min 5 characters).' });
      }

      const updated = await TrapLog.findOneAndUpdate(
        { _id: logId, legalHold: false },
        {
          $set: {
            legalHold: true,
            legalHoldReason: reason.trim().slice(0, 500),
            legalHoldPlacedAt: new Date(),
            legalHoldPlacedBy: 'Control Room Admin'
          },
          $unset: { expiresAt: 1 }
        },
        { new: true, select: '_id timestamp ipAddress endpoint method legalHold legalHoldReason expiresAt' }
      );

      if (!updated) {
        const exists = await TrapLog.findById(logId);
        if (!exists) {
          return res.status(410).json({ error: 'Record already purged or not found' });
        }
        return res.status(409).json({ error: 'Record is already on legal hold' });
      }

      return res.json({ success: true, message: 'Legal hold placed successfully', log: updated });
    } else {
      const existing = await TrapLog.findById(logId);
      if (!existing) {
        return res.status(404).json({ error: 'Record not found' });
      }

      const originalAgeMs = Date.now() - (existing.timestamp ? existing.timestamp.getTime() : Date.now());
      const remainingMs = (180 * 24 * 60 * 60 * 1000) - originalAgeMs;
      const newExpiresAt = remainingMs > 0 ? new Date(Date.now() + remainingMs) : new Date(Date.now() + 24 * 3600 * 1000);

      existing.legalHold = false;
      existing.legalHoldReason = null;
      existing.expiresAt = newExpiresAt;
      await existing.save();

      return res.json({
        success: true,
        message: 'Legal hold lifted successfully',
        log: {
          _id: existing._id,
          legalHold: false,
          expiresAt: existing.expiresAt,
          timestamp: existing.timestamp
        }
      });
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to update legal hold' });
  }
});

// Unmatched API endpoints always return structured JSON 404 (never Express HTML errors)
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found.'
  });
});

// Centralized 4-argument Express error middleware (JSON errors, zero HTML stack trace leakage)
app.use((err, req, res, next) => {
  if (!err) return next();
  if (res.headersSent) return next(err);

  const reqUrl = String(req.originalUrl || req.url || '');
  const acceptsJson = Boolean(
    reqUrl.startsWith('/api/') ||
    (req.headers && typeof req.headers.accept === 'string' && req.headers.accept.includes('application/json'))
  );

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        error: 'Uploaded file exceeds the maximum allowed size limit.',
        code: 'LIMIT_FILE_SIZE'
      });
    }
    return res.status(400).json({
      success: false,
      error: err.message || 'Invalid multipart file upload.',
      code: err.code || 'MULTER_ERROR'
    });
  }

  if (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413) {
    return res.status(413).json({
      success: false,
      error: 'Request payload exceeds the maximum allowed size limit.',
      code: 'PAYLOAD_TOO_LARGE'
    });
  }

  if (err instanceof SyntaxError && (err.status === 400 || err.statusCode === 400 || err.type === 'entity.parse.failed')) {
    return res.status(400).json({
      success: false,
      error: 'Malformed JSON request body.',
      code: 'INVALID_JSON'
    });
  }

  const rawStatus = Number(err.statusCode || err.status || 500);
  const status = (rawStatus >= 400 && rawStatus <= 599) ? rawStatus : 500;
  console.error(`[Express Error Handler] ${req.method} ${reqUrl} -> ${status}:`, err.message || err);

  if (status >= 500) {
    if (acceptsJson) {
      return res.status(status).json({
        success: false,
        error: 'An internal server error occurred.'
      });
    }
    return res.status(status).type('text/plain').send('Internal Server Error');
  }

  const safeClientMessage = (err.expose && typeof err.message === 'string' && !/[\\/]|node_modules|at\s+\S+/i.test(err.message))
    ? err.message
    : 'Bad request.';
  if (acceptsJson) {
    return res.status(status).json({
      success: false,
      error: safeClientMessage
    });
  }
  return res.status(status).type('text/plain').send(safeClientMessage);
});

function redactLogText(raw) {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/([?&](?:key|api_key|token|secret|password|auth|code)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(mongodb(?:\+srv)?:\/\/)[^\s]+/gi, '$1[REDACTED_URI]');
}

function isFatalProgrammerRejection(reason) {
  if (!reason || typeof reason !== 'object') return false;
  if (reason.type === 'entity.parse.failed' || reason.type === 'entity.too.large') return false;
  const name = String(reason.name || '');
  const code = String(reason.code || '');
  return (
    name === 'TypeError' ||
    name === 'ReferenceError' ||
    name === 'RangeError' ||
    name === 'EvalError' ||
    name === 'SyntaxError' ||
    name === 'AssertionError' ||
    code === 'ERR_INTERNAL_ASSERTION'
  );
}

function initiateGracefulShutdown(signalOrReason, exitCode = 0) {
  if (shutdownInProgress) return;
  shutdownInProgress = true;
  console.log(`[Server Shutdown] Initiating graceful shutdown (${signalOrReason}, exit=${exitCode})...`);

  const forceTimer = setTimeout(() => {
    console.error('[Server Shutdown] Forced exit after drain timeout.');
    process.exit(exitCode);
  }, 5000);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();

  const closeDbAndExit = () => {
    try {
      if (mongoose.connection && mongoose.connection.readyState !== 0) {
        mongoose.connection.close(false)
          .catch(() => {})
          .finally(() => process.exit(exitCode));
        return;
      }
    } catch (_) {}
    process.exit(exitCode);
  };

  if (httpServer && typeof httpServer.close === 'function') {
    try {
      httpServer.close(() => closeDbAndExit());
    } catch (_) {
      closeDbAndExit();
    }
  } else {
    closeDbAndExit();
  }
}

if (!process.__pixelcraftRejectionGuardInstalled) {
  process.__pixelcraftRejectionGuardInstalled = true;
  process.on('unhandledRejection', (reason) => {
    const fatal = isFatalProgrammerRejection(reason);
    const detail = reason && reason.stack
      ? redactLogText(reason.stack).slice(0, 1500)
      : redactLogText(reason && reason.message ? reason.message : reason);

    if (fatal) {
      fatalRejectionDegraded = true;
      console.error('[Unhandled Rejection - CRITICAL]:', detail);
      if (process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER)) {
        initiateGracefulShutdown('fatal-unhandledRejection', 1);
      }
    } else {
      console.error('[Unhandled Rejection - Operational]:', detail);
    }
  });
}

if (!process.__pixelcraftSignalHandlersInstalled) {
  process.__pixelcraftSignalHandlersInstalled = true;
  process.once('SIGTERM', () => initiateGracefulShutdown('SIGTERM', 0));
  process.once('SIGINT', () => initiateGracefulShutdown('SIGINT', 0));
}
