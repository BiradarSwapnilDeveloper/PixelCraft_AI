'use strict';

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const telemetryStore = require('./telemetryStore');
const adminSecurityStore = require('./adminSecurityStore');
const telegramAlert = require('./telegramAlert');
const { TOOLS, BY_ID, resolveToolId } = require('./toolRegistry');

let GoogleGenAI = null;
let GenAiType = null;
try {
  ({ GoogleGenAI, Type: GenAiType } = require('@google/genai'));
} catch (_) {
  GoogleGenAI = null;
  GenAiType = null;
}

const geminiClients = new Map();
let geminiCooldownUntil = 0;
function getGeminiClient() {
  if (Date.now() < geminiCooldownUntil) return null;
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || !GoogleGenAI) return null;
  if (!geminiClients.has(apiKey)) {
    geminiClients.set(apiKey, new GoogleGenAI({ apiKey }));
  }
  return geminiClients.get(apiKey);
}

function getContactMessageModel(injected) {
  if (injected) return injected;
  try {
    return require('../models/ContactMessage');
  } catch (_) {
    return null;
  }
}

function fmtDurShort(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return `${m}m ${r}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function getIstGreeting() {
  try {
    const hour = Number(new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false
    }));
    if (hour >= 5 && hour < 12) return { en: 'Good morning', hi: 'Good morning', vibe: 'fresh' };
    if (hour >= 12 && hour < 17) return { en: 'Good afternoon', hi: 'Good afternoon', vibe: 'bright' };
    if (hour >= 17 && hour < 22) return { en: 'Good evening', hi: 'Good evening', vibe: 'cozy' };
    return { en: 'Working late tonight', hi: 'Itni raat tak kaam kar rahe ho', vibe: 'late' };
  } catch (_) {
    return { en: 'Hello', hi: 'Hey', vibe: 'fresh' };
  }
}

function withTimeout(promise, ms, fallbackVal) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackVal), ms);
    })
  ]);
}

// --- Emotion Profiles (Girl Voice + Emotional Tone) ---
const EMOTION_PROFILES = {
  warm: {
    key: 'warm',
    label: 'Warm & Caring',
    emoji: '💗',
    rate: 0.97,
    pitch: 1.13,
    cloudRate: 0.98,
    pauseMs: 260,
    slow: false,
    accent: '#ff7eb6'
  },
  excited: {
    key: 'excited',
    label: 'Excited',
    emoji: '✨',
    rate: 1.08,
    pitch: 1.2,
    cloudRate: 1.07,
    pauseMs: 170,
    slow: false,
    accent: '#fbbf24'
  },
  proud: {
    key: 'proud',
    label: 'Proud & Happy',
    emoji: '🌟',
    rate: 1.02,
    pitch: 1.16,
    cloudRate: 1.03,
    pauseMs: 220,
    slow: false,
    accent: '#34d399'
  },
  playful: {
    key: 'playful',
    label: 'Playful',
    emoji: '😊',
    rate: 1.05,
    pitch: 1.18,
    cloudRate: 1.05,
    pauseMs: 190,
    slow: false,
    accent: '#c084fc'
  },
  concerned: {
    key: 'concerned',
    label: 'Concerned',
    emoji: '😟',
    rate: 0.93,
    pitch: 1.05,
    cloudRate: 0.94,
    pauseMs: 320,
    slow: false,
    accent: '#fb923c'
  },
  alert: {
    key: 'alert',
    label: 'Urgent Alert',
    emoji: '🚨',
    rate: 1.09,
    pitch: 1.1,
    cloudRate: 1.06,
    pauseMs: 200,
    slow: false,
    accent: '#f87171'
  },
  calm: {
    key: 'calm',
    label: 'Calm & Soft',
    emoji: '🌙',
    rate: 0.95,
    pitch: 1.09,
    cloudRate: 0.96,
    pauseMs: 280,
    slow: false,
    accent: '#00f2fe'
  }
};

function getEmotionProfile(emotionKey) {
  return EMOTION_PROFILES[emotionKey] || EMOTION_PROFILES.warm;
}

function detectEmotionFromText(text, fallback = 'warm') {
  const s = String(text || '');
  if (/\b(critical|urgent|panic\s*freeze|emergency|danger|breach|disconnected|offline)\b/i.test(s)) return 'alert';
  if (/\b(error|failed|warning|attention|flagged|lockout|issue|problem|spike)\b/i.test(s)) return 'concerned';
  if (/\b(amazing|awesome|yay|woohoo|fantastic|congrat|great\s*news|live\s*right\s*now|surge|record|boom)\b/i.test(s)) return 'excited';
  if (/\b(nominal|all\s*green|zero\s*error|healthy|clean|completed|success|perfect|flawless|proud)\b/i.test(s)) return 'proud';
  if (/\b(haha|hehe|joke|smile|fun|chill|cute|playful|chai|coffee)\b/i.test(s)) return 'playful';
  if (/\b(relax|calm|sleep|night|gentle|soft|peace)\b/i.test(s)) return 'calm';
  return fallback;
}

function detectSpeechLang(text) {
  const s = String(text || '');
  if (/[\u0900-\u097F]/.test(s)) return 'hi';
  if (/\b(aap|aapka|aapke|aapki|main|mera|meri|mere|hoon|hun|hai|hain|karo|kardo|kar|raha|rahi|rahe|dekho|batao|dikhao|bilkul|bahut|thoda|zyada|achha|accha|nahi|haan|ji|yaar|dost|sab|sabkuch|poora|pura|abhi|baad|pehle|chalo|shukriya|dhanyavad|chinta|khush|mast|yaad|pyar|dil|kya|kyun|kaise|kaisa|kitne|kitna|kuch|koi|lekin|aur|bhi|par|se|ke|ki|ka|ko|ne|me|mein)\b/i.test(s)) {
    return 'hi';
  }
  return 'en';
}

function cleanTextForSpeech(raw) {
  return String(raw || '')
    .replace(/\[EMOTION:[a-z]+\]/gi, '')
    .replace(/```[\s\S]*?```/g, ' Maine details screen par neatly show kar di hain. ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/[#_>~|]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[•\-–—]+/g, ', ')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 560);
}

const VALID_VIEWS = [
  'overview', 'live', 'users', 'guests', 'security', 'access',
  'honeytokens', 'contacts', 'suggestions', 'gsc', 'health', 'deploy'
];

const VIEW_LABELS = {
  overview: 'Overview & Heatmaps',
  live: 'Live Radar & Stream',
  users: 'User Intelligence',
  guests: 'Guest Geo Tracer',
  security: 'Biometric Vault & Auth',
  access: 'Access & Broadcasts',
  honeytokens: 'Defense & Legal Holds',
  contacts: 'Contact Inquiries',
  suggestions: 'Tool Suggestions',
  gsc: 'GSC SEO Center',
  health: 'Health & Audit Log',
  deploy: 'Deployment Hub'
};

function sanitizeRange(r) {
  return ['24h', '7d', '30d', 'all'].includes(String(r || '').toLowerCase())
    ? String(r).toLowerCase()
    : '7d';
}

function createJarvisEngine(deps) {
  const {
    User,
    Honeytoken,
    TrapLog,
    ToolSuggestion,
    ContactMessage: injectedContactMessage,
    runDailyBackup,
    getAdminLockouts,
    clearAdminLockout,
    rootDir,
    runExecCheck,
    runFfmpegProbe
  } = deps || {};

  const ContactMessage = getContactMessageModel(injectedContactMessage);

  // --- Shared Real Data Helpers ---
  async function collectSystemHealth() {
    const mem = process.memoryUsage();
    const backupDir = path.join(rootDir, 'backups');
    let backups = [];
    if (fs.existsSync(backupDir)) {
      const files = await fs.promises.readdir(backupDir).catch(() => []);
      for (const f of files.filter(x => x.endsWith('.json')).sort().reverse().slice(0, 10)) {
        try {
          const st = await fs.promises.stat(path.join(backupDir, f));
          backups.push({
            filename: f,
            sizeKb: Math.round(st.size / 1024),
            modifiedAt: new Date(st.mtimeMs).toISOString()
          });
        } catch (_) {}
      }
    }
    const tgStatus = await telegramAlert.getTelegramStatus().catch(() => ({ configured: false }));
    const dbState = mongoose.connection.readyState;
    const isLocalDevStore = (process.env.NODE_ENV || 'development') !== 'production'
      && dbState !== 1
      && /local-dev/i.test(String(telemetryStore.DATA_DIR || ''));
    const heapPct = mem.heapTotal > 0 ? Math.round((mem.heapUsed / mem.heapTotal) * 100) : 0;
    return {
      nodeVersion: process.version,
      platform: process.platform,
      uptimeSeconds: Math.round(process.uptime()),
      uptimeHuman: fmtDurShort(process.uptime()),
      env: process.env.NODE_ENV || 'development',
      memory: {
        rssMb: Math.round(mem.rss / 1048576),
        heapUsedMb: Math.round(mem.heapUsed / 1048576),
        heapTotalMb: Math.round(mem.heapTotal / 1048576),
        heapPercent: heapPct
      },
      database: {
        readyState: dbState,
        connected: dbState === 1,
        localDevIsolated: isLocalDevStore,
        statusLabel: isLocalDevStore
          ? 'Local Dev Store'
          : (['Disconnected', 'Connected', 'Connecting', 'Disconnecting'][dbState] || 'Unknown')
      },
      integrations: {
        geminiApi: Boolean(process.env.GEMINI_API_KEY),
        googleOAuth: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
        groqApi: Boolean(process.env.GROQ_API_KEY),
        huggingFaceApi: Boolean(process.env.HF_API_KEY),
        telegramAlerts: Boolean(tgStatus && tgStatus.configured)
      },
      backupCount: backups.length,
      latestBackup: backups[0] || null,
      backups
    };
  }

  async function collectDiagnostics() {
    const execFn = typeof runExecCheck === 'function'
      ? runExecCheck
      : (async () => ({ ok: false, latencyMs: 0, detail: 'exec helper unavailable' }));
    const ffmpegFn = typeof runFfmpegProbe === 'function'
      ? () => runFfmpegProbe(3500)
      : () => execFn('ffmpeg -version', 3500);
    const [ffmpegRes, pythonRes, python3Res] = await Promise.all([
      ffmpegFn(),
      execFn('python --version', 3500),
      execFn('python3 --version', 3500)
    ]);
    const pyActive = pythonRes.ok ? pythonRes : python3Res;
    let sharpOk = false;
    try {
      const sharp = require('sharp');
      sharpOk = Boolean(sharp && sharp.versions);
    } catch (_) {
      sharpOk = false;
    }
    const wctseExists = fs.existsSync(path.join(rootDir, 'utils', 'wctse', 'wctse_engine.py'));
    const avrExists = fs.existsSync(path.join(rootDir, 'utils', 'avr_shield', 'avr_engine.py'));
    const dbConnected = mongoose.connection.readyState === 1;
    const isLocalDevStore = (process.env.NODE_ENV || 'development') !== 'production'
      && !dbConnected
      && /local-dev/i.test(String(telemetryStore.DATA_DIR || ''));
    return {
      ffmpeg: { ok: Boolean(ffmpegRes.ok), detail: ffmpegRes.detail, latencyMs: ffmpegRes.latencyMs },
      python: { ok: Boolean(pyActive.ok), detail: pyActive.detail, latencyMs: pyActive.latencyMs },
      sharp: { ok: sharpOk, detail: sharpOk ? 'Native Sharp loaded' : 'Sharp missing' },
      wctseEngine: { ok: wctseExists && Boolean(pyActive.ok), detail: wctseExists ? 'wctse_engine.py ready' : 'Missing' },
      avrShieldEngine: { ok: avrExists && Boolean(pyActive.ok), detail: avrExists ? 'avr_engine.py ready' : 'Missing' },
      mongodb: {
        ok: dbConnected || isLocalDevStore,
        detail: dbConnected ? 'Connected' : (isLocalDevStore ? 'Local Dev Store (safe isolation)' : 'Offline / Fallback active')
      }
    };
  }

  async function collectSecuritySnapshot(req) {
    const [cfg, passkeys, authLogs, tgStatus] = await Promise.all([
      telemetryStore.getConfig().catch(() => telemetryStore.buildDefaultConfig()),
      adminSecurityStore.listPasskeys({ includeRevoked: false }).catch(() => []),
      telemetryStore.getAuditLogs(25, { targetType: 'admin_auth' }).catch(() => []),
      telegramAlert.getTelegramStatus().catch(() => ({ configured: false }))
    ]);
    const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
    const lockouts = typeof getAdminLockouts === 'function' ? getAdminLockouts() : [];
    const activeSessions = adminSecurityStore.listActiveAdminSessions(req ? req.sessionID : '');
    const failedRecent = (authLogs || []).filter(l => /FAIL|LOCK|DENY|BLOCK/i.test(String(l.action || '') + ' ' + String(l.summary || ''))).slice(0, 8);
    const sudoValid = req ? adminSecurityStore.isSudoVerified(req, secCfg) : false;
    return {
      panicFrozen: Boolean(secCfg.panicFrozen),
      panicFrozenReason: secCfg.panicFrozenReason || '',
      sudoModeEnabled: secCfg.sudoModeEnabled !== false,
      sudoValid,
      idleLockMinutes: Number(secCfg.idleLockMinutes || 15),
      passkeyCount: passkeys.length,
      activeAdminSessions: activeSessions.length,
      activeLockouts: lockouts,
      recentFailedAttempts: failedRecent.map(l => ({
        action: l.action,
        summary: l.summary,
        ipAddress: l.ipAddress,
        timestamp: l.timestamp
      })),
      telegramConfigured: Boolean(tgStatus && tgStatus.configured),
      requireLoginForTools: Boolean(cfg && cfg.requireLoginForTools)
    };
  }

  async function collectFullSweep(req, { range = '7d', includeDiagnostics = true } = {}) {
    const cleanRange = sanitizeRange(range);
    const [
      overview,
      health,
      security,
      diagnostics,
      auditLogs,
      cfg
    ] = await Promise.all([
      telemetryStore.computeOverviewAnalytics(cleanRange).catch(() => null),
      collectSystemHealth().catch(() => null),
      collectSecuritySnapshot(req).catch(() => null),
      includeDiagnostics ? collectDiagnostics().catch(() => null) : Promise.resolve(null),
      telemetryStore.getAuditLogs(10).catch(() => []),
      telemetryStore.getConfig().catch(() => telemetryStore.buildDefaultConfig())
    ]);

    const liveSessions = telemetryStore.getLiveSessions() || [];
    const liveTools = liveSessions.filter(s => !s.isSitePage);
    const liveSite = liveSessions.filter(s => s.isSitePage);

    let contactCount = 0;
    let recentContacts = [];
    let suggestionCounts = { total: 0, newCount: 0, plannedCount: 0 };
    let recentSuggestions = [];
    let honeytokenCount = 0;
    let trapLogCount = 0;

    if (mongoose.connection.readyState === 1) {
      const [cTotal, cRecent, sDocs, htTotal, trapTotal] = await Promise.all([
        ContactMessage ? ContactMessage.countDocuments().catch(() => 0) : Promise.resolve(0),
        ContactMessage ? ContactMessage.find({}).sort({ createdAt: -1 }).limit(3).select('name email message createdAt').lean().catch(() => []) : Promise.resolve([]),
        ToolSuggestion ? ToolSuggestion.find({}).sort({ createdAt: -1 }).limit(100).select('toolName category status createdAt').lean().catch(() => []) : Promise.resolve([]),
        Honeytoken ? Honeytoken.countDocuments({ isActive: true }).catch(() => 0) : Promise.resolve(0),
        TrapLog ? TrapLog.countDocuments().catch(() => 0) : Promise.resolve(0)
      ]);
      contactCount = cTotal;
      recentContacts = cRecent.map(c => ({
        name: c.name,
        email: c.email,
        snippet: String(c.message || '').slice(0, 100),
        createdAt: c.createdAt
      }));
      suggestionCounts = {
        total: sDocs.length,
        newCount: sDocs.filter(s => !s.status || s.status === 'new').length,
        plannedCount: sDocs.filter(s => s.status === 'planned').length
      };
      recentSuggestions = sDocs.slice(0, 4).map(s => ({ toolName: s.toolName, status: s.status || 'new', createdAt: s.createdAt }));
      honeytokenCount = htTotal;
      trapLogCount = trapTotal;
    } else {
      const jsonPath = path.join(rootDir, 'data', 'tool_requests.json');
      if (fs.existsSync(jsonPath)) {
        try {
          const items = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
          if (Array.isArray(items)) {
            suggestionCounts = {
              total: items.length,
              newCount: items.filter(s => !s.status || s.status === 'new').length,
              plannedCount: items.filter(s => s.status === 'planned').length
            };
            recentSuggestions = items.slice(-4).reverse().map(s => ({ toolName: s.toolName || s.name || 'Tool', status: s.status || 'new' }));
          }
        } catch (_) {}
      }
    }

    const maintenanceTools = TOOLS.filter(t => {
      const pol = cfg && cfg.toolPolicies && cfg.toolPolicies[t.toolId];
      return pol && (pol.accessMode === 'maintenance' || pol.enabled === false);
    }).map(t => ({ toolId: t.toolId, shortName: t.shortName }));

    const loginOnlyTools = TOOLS.filter(t => {
      const pol = cfg && cfg.toolPolicies && cfg.toolPolicies[t.toolId];
      return pol && pol.accessMode === 'login_required';
    }).map(t => ({ toolId: t.toolId, shortName: t.shortName }));

    const k = (overview && overview.kpis) || {};
    const anomalies = (overview && overview.anomalies) || [];
    const topTools = ((overview && overview.toolMatrix) || [])
      .slice()
      .sort((a, b) => (b.sessions || b.runs || 0) - (a.sessions || a.runs || 0))
      .slice(0, 5)
      .map(t => ({
        toolId: t.toolId,
        shortName: t.shortName || t.name || t.toolId,
        sessions: t.sessions || 0,
        completions: t.completions || 0,
        errors: t.errors || 0,
        activeHuman: fmtDurShort(t.activeSeconds || 0)
      }));

    const issues = [];
    if (health && !health.database.connected) {
      if (health.database.localDevIsolated) {
        issues.push({
          severity: 'INFO',
          area: 'Database',
          text: 'Isolated local-dev store active (production MongoDB safely disabled in dev)',
          recommendation: 'Production MONGO_URI connects automatically when NODE_ENV=production.',
          view: 'health'
        });
      } else {
        issues.push({
          severity: 'CRITICAL',
          area: 'Database',
          text: `MongoDB is ${health.database.statusLabel}`,
          recommendation: 'Verify MONGO_URI / network access immediately.',
          view: 'health'
        });
      }
    }
    if (security && security.panicFrozen) {
      issues.push({
        severity: 'CRITICAL',
        area: 'Security',
        text: `Panic Freeze is ACTIVE (${security.panicFrozenReason || 'manual'})`,
        recommendation: 'Lift Panic Freeze once threat check is complete.',
        view: 'security'
      });
    }
    if (security && security.activeLockouts.length > 0) {
      issues.push({
        severity: 'ATTENTION',
        area: 'Security',
        text: `${security.activeLockouts.length} IP lockout(s) active on admin gate`,
        recommendation: 'Review failed login trace in Biometric Vault & Auth.',
        view: 'security'
      });
    }
    if (anomalies.length > 0) {
      issues.push({
        severity: 'ATTENTION',
        area: 'Telemetry',
        text: `${anomalies.length} error/abuse anomaly alert(s) detected`,
        recommendation: 'Open Overview & Heatmaps to inspect flagged sessions.',
        view: 'overview'
      });
    }
    if (Number(k.totalErrors || 0) > 0) {
      issues.push({
        severity: 'ATTENTION',
        area: 'Errors',
        text: `${k.totalErrors} tool error(s) logged in ${cleanRange.toUpperCase()}`,
        recommendation: 'Inspect failing tools in Health & Audit Log.',
        view: 'health'
      });
    }
    if (health && health.memory.rssMb > 700) {
      issues.push({
        severity: 'ATTENTION',
        area: 'Memory',
        text: `High RSS RAM usage: ${health.memory.rssMb} MB`,
        recommendation: 'Consider restarting worker or checking heavy media buffers.',
        view: 'health'
      });
    }
    if (health && health.latestBackup) {
      const ageHours = (Date.now() - new Date(health.latestBackup.modifiedAt).getTime()) / 3600000;
      if (ageHours > 48) {
        issues.push({
          severity: 'ATTENTION',
          area: 'Backups',
          text: `Latest backup is ${Math.round(ageHours)}h old`,
          recommendation: 'Say "Take backup now" to capture a fresh snapshot.',
          view: 'health'
        });
      }
    } else if (health && health.database.connected) {
      issues.push({
        severity: 'ATTENTION',
        area: 'Backups',
        text: 'No local JSON backup snapshot found',
        recommendation: 'Run a manual snapshot backup now.',
        view: 'health'
      });
    }
    if (diagnostics) {
      Object.entries(diagnostics).forEach(([key, val]) => {
        if (key === 'mongodb') return; // Already reported cleanly in Database health above (no duplicate alert)
        if (!val.ok) {
          issues.push({
            severity: 'ATTENTION',
            area: 'Engines',
            text: `${key} check failed: ${val.detail}`,
            recommendation: `Check ${key} runtime availability on the host.`,
            view: 'health'
          });
        }
      });
    }
    if (maintenanceTools.length > 0) {
      issues.push({
        severity: 'INFO',
        area: 'Tools',
        text: `${maintenanceTools.length} tool(s) in maintenance: ${maintenanceTools.map(t => t.shortName).join(', ')}`,
        recommendation: 'Restore to public once maintenance finishes.',
        view: 'access'
      });
    }
    if (contactCount > 0) {
      issues.push({
        severity: 'INFO',
        area: 'Inbox',
        text: `${contactCount} contact inquiry record(s) waiting in inbox`,
        recommendation: 'Review and reply from Email Studio.',
        view: 'contacts'
      });
    }
    if (suggestionCounts.newCount > 0) {
      issues.push({
        severity: 'INFO',
        area: 'Inbox',
        text: `${suggestionCounts.newCount} new tool suggestion(s) awaiting review`,
        recommendation: 'Triage new ideas in Tool Suggestions.',
        view: 'suggestions'
      });
    }

    const overallStatus = issues.some(i => i.severity === 'CRITICAL')
      ? 'CRITICAL'
      : (issues.some(i => i.severity === 'ATTENTION') ? 'ATTENTION' : 'NOMINAL');

    const totalSessions = Number(k.totalSessions || 0);
    const completionRate = totalSessions > 0 ? Math.round((Number(k.totalCompletions || 0) / totalSessions) * 100) : 0;
    const errorRate = totalSessions > 0 ? Number(((Number(k.totalErrors || 0) / totalSessions) * 100).toFixed(1)) : 0;

    return {
      generatedAt: new Date().toISOString(),
      range: cleanRange,
      overallStatus,
      kpis: {
        registeredUsers: k.registeredUsers || 0,
        bannedUsers: k.bannedUsers || 0,
        activeLast24h: (overview && overview.cohorts && overview.cohorts.activeLast24h) || 0,
        returningRate: (overview && overview.cohorts && overview.cohorts.returningRate) || 0,
        liveNow: liveSessions.length,
        liveTools: liveTools.length,
        liveWebsite: liveSite.length,
        totalSessions,
        signedInSessions: k.signedInSessions || 0,
        guestSessions: k.guestSessions || 0,
        activeWatchHuman: fmtDurShort(k.totalActiveSeconds || 0),
        idleWatchHuman: fmtDurShort(k.totalIdleSeconds || 0),
        completions: k.totalCompletions || 0,
        downloads: k.totalDownloads || 0,
        completionRate,
        errors: k.totalErrors || 0,
        errorRate,
        anomalies: anomalies.length
      },
      health: health ? {
        nodeVersion: health.nodeVersion,
        platform: health.platform,
        uptimeHuman: health.uptimeHuman,
        rssMb: health.memory.rssMb,
        heapUsedMb: health.memory.heapUsedMb,
        heapTotalMb: health.memory.heapTotalMb,
        heapPercent: health.memory.heapPercent,
        dbStatus: health.database.statusLabel,
        dbConnected: health.database.connected,
        localDevIsolated: Boolean(health.database.localDevIsolated),
        latestBackup: health.latestBackup,
        backupCount: health.backupCount,
        integrations: health.integrations
      } : null,
      diagnostics,
      security: security ? {
        panicFrozen: security.panicFrozen,
        passkeyCount: security.passkeyCount,
        activeAdminSessions: security.activeAdminSessions,
        activeLockoutCount: security.activeLockouts.length,
        activeLockouts: security.activeLockouts,
        failedRecentCount: security.recentFailedAttempts.length,
        telegramConfigured: security.telegramConfigured,
        requireLoginForTools: security.requireLoginForTools,
        sudoValid: security.sudoValid,
        idleLockMinutes: security.idleLockMinutes
      } : null,
      controls: {
        requireLoginForTools: Boolean(cfg && cfg.requireLoginForTools),
        broadcastEnabled: Boolean(cfg && cfg.siteBroadcast && cfg.siteBroadcast.enabled),
        broadcastMessage: (cfg && cfg.siteBroadcast && cfg.siteBroadcast.message) || '',
        broadcastSeverity: (cfg && cfg.siteBroadcast && cfg.siteBroadcast.severity) || 'info',
        maintenanceTools,
        loginOnlyTools
      },
      inboxes: {
        contactMessages: contactCount,
        recentContacts,
        suggestions: suggestionCounts,
        recentSuggestions,
        activeHoneytokens: honeytokenCount,
        trapLogs: trapLogCount
      },
      topTools,
      gscSummary: (overview && overview.gscSummary) || (cfg && cfg.gscSummary) || null,
      recentAuditCount: Array.isArray(auditLogs) ? auditLogs.length : 0,
      recentAudit: (auditLogs || []).slice(0, 6).map(a => ({
        action: a.action,
        summary: a.summary,
        timestamp: a.timestamp
      })),
      livePreview: liveSessions.slice(0, 6).map(s => ({
        tool: s.toolName || s.toolId || s.pagePath || 'Website',
        userType: s.userEmail ? 'user' : 'guest',
        label: s.userEmail || (s.location && (s.location.city || s.location.country)) || 'Anonymous Visitor',
        city: (s.location && s.location.city) || '',
        country: (s.location && s.location.country) || ''
      })),
      issues
    };
  }

  // --- Tool Execution Registry ---
  async function executeToolCall(name, args = {}, ctx = {}) {
    const started = Date.now();
    const { req, clientActions, confirmActions, reportBox, rangeDefault } = ctx;
    const step = { name, ok: true, durationMs: 0, summary: '' };

    try {
      let result = null;

      switch (name) {
        case 'full_room_sweep': {
          const r = sanitizeRange(args.range || rangeDefault || '7d');
          const includeDiagnostics = args.includeDiagnostics !== false;
          const sweep = await collectFullSweep(req, { range: r, includeDiagnostics });
          reportBox.current = { type: 'sweep', data: sweep };
          result = sweep;
          step.summary = `Full sweep (${r.toUpperCase()}): ${sweep.overallStatus} • ${sweep.kpis.liveNow} live • ${sweep.issues.length} notice(s)`;
          break;
        }

        case 'get_overview': {
          const r = sanitizeRange(args.range || rangeDefault || '7d');
          const overview = await telemetryStore.computeOverviewAnalytics(r);
          result = {
            range: r,
            kpis: overview.kpis,
            cohorts: overview.cohorts,
            anomalies: (overview.anomalies || []).slice(0, 8),
            topTools: (overview.toolMatrix || []).slice().sort((a, b) => (b.sessions || 0) - (a.sessions || 0)).slice(0, 6).map(t => ({
              toolId: t.toolId,
              name: t.shortName || t.name,
              sessions: t.sessions || 0,
              completions: t.completions || 0,
              errors: t.errors || 0,
              activeHuman: fmtDurShort(t.activeSeconds || 0)
            }))
          };
          if (!reportBox.current) reportBox.current = { type: 'overview', data: result };
          step.summary = `Overview ${r.toUpperCase()}: ${result.kpis.totalSessions} sessions, ${result.kpis.liveUsersNow} live`;
          break;
        }

        case 'get_live_radar': {
          const liveSessions = telemetryStore.getLiveSessions() || [];
          const toolCnt = liveSessions.filter(s => !s.isSitePage).length;
          const webCnt = liveSessions.filter(s => s.isSitePage).length;
          const sessions = liveSessions.slice(0, 15).map(s => ({
            sessionId: s.sessionId,
            toolId: s.toolId,
            toolName: s.toolName || s.toolId || s.pagePath || 'Website',
            isSitePage: Boolean(s.isSitePage),
            userEmail: s.userEmail || '',
            location: s.location ? [s.location.city, s.location.region, s.location.country].filter(Boolean).join(', ') : '',
            ipMasked: Boolean(s.ipMasked),
            device: s.device ? s.device.summary : (s.deviceType || '')
          }));
          result = { total: liveSessions.length, tools: toolCnt, website: webCnt, sessions };
          if (!reportBox.current) reportBox.current = { type: 'live', data: result };
          step.summary = `Live Radar: ${liveSessions.length} active (${toolCnt} tools, ${webCnt} web)`;
          break;
        }

        case 'get_system_health': {
          const h = await collectSystemHealth();
          result = h;
          if (!reportBox.current) reportBox.current = { type: 'health', data: h };
          step.summary = `Health: DB ${h.database.statusLabel}, RAM ${h.memory.rssMb}MB, Uptime ${h.uptimeHuman}`;
          break;
        }

        case 'run_diagnostics': {
          const checks = await collectDiagnostics();
          const okCount = Object.values(checks).filter(c => c.ok).length;
          const total = Object.keys(checks).length;
          await telemetryStore.logAdminAudit({
            action: 'JARVIS_RUN_DIAGNOSTICS',
            targetType: 'system',
            targetId: 'engines',
            summary: `JARVIS executed engine diagnostics (${okCount}/${total} passing)`,
            ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
          }).catch(() => {});
          result = { okCount, total, checks };
          if (!reportBox.current) reportBox.current = { type: 'diagnostics', data: result };
          step.summary = `Diagnostics: ${okCount}/${total} engines healthy`;
          break;
        }

        case 'get_security_status': {
          const sec = await collectSecuritySnapshot(req);
          result = sec;
          if (!reportBox.current) reportBox.current = { type: 'security', data: sec };
          step.summary = `Security: ${sec.passkeyCount} passkeys, ${sec.activeLockouts.length} lockouts, Panic ${sec.panicFrozen ? 'ON' : 'OFF'}`;
          break;
        }

        case 'get_users_summary': {
          const q = String(args.query || '').trim();
          const filterBanned = Boolean(args.bannedOnly);
          if (mongoose.connection.readyState !== 1 || !User) {
            result = { dbConnected: false, total: 0, banned: 0, users: [] };
            step.summary = 'Users: MongoDB offline';
            break;
          }
          const query = {};
          if (filterBanned) query.isBanned = true;
          if (q) {
            const safeRx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            query.$or = [{ email: safeRx }, { name: safeRx }];
          }
          const [total, banned, users] = await Promise.all([
            User.countDocuments().catch(() => 0),
            User.countDocuments({ isBanned: true }).catch(() => 0),
            User.find(query).sort({ lastActiveAt: -1, lastLogin: -1 }).limit(12)
              .select('_id name email isBanned toolsUsedCount loginCount lastLogin lastActiveAt lastToolUsed')
              .lean()
              .catch(() => [])
          ]);
          result = {
            dbConnected: true,
            total,
            banned,
            matched: users.length,
            users: users.map(u => ({
              id: String(u._id),
              name: u.name,
              email: u.email,
              isBanned: Boolean(u.isBanned),
              toolsUsedCount: u.toolsUsedCount || 0,
              lastToolUsed: u.lastToolUsed || '',
              lastLogin: u.lastLogin
            }))
          };
          if (!reportBox.current) reportBox.current = { type: 'users', data: result };
          step.summary = `Users: ${total} total, ${banned} banned (${users.length} listed)`;
          break;
        }

        case 'get_honeytokens_status': {
          if (mongoose.connection.readyState !== 1) {
            result = { dbConnected: false, activeTokens: 0, totalTokens: 0, recentTraps: [] };
            step.summary = 'Defense: MongoDB offline';
            break;
          }
          const [tokens, traps] = await Promise.all([
            Honeytoken ? Honeytoken.find({}).sort({ createdAt: -1 }).limit(20).select('description isActive triggerCount createdAt').lean().catch(() => []) : Promise.resolve([]),
            TrapLog ? TrapLog.find({}).sort({ timestamp: -1 }).limit(10).select('toolName ipAddress country city timestamp').lean().catch(() => []) : Promise.resolve([])
          ]);
          result = {
            dbConnected: true,
            totalTokens: tokens.length,
            activeTokens: tokens.filter(t => t.isActive).length,
            tokens: tokens.slice(0, 8),
            recentTrapsCount: traps.length,
            recentTraps: traps.slice(0, 6)
          };
          step.summary = `Honeytokens: ${result.activeTokens} active, ${traps.length} recent traps`;
          break;
        }

        case 'get_contact_messages': {
          const limit = Math.min(20, Math.max(1, Number(args.limit || 8)));
          if (mongoose.connection.readyState !== 1 || !ContactMessage) {
            result = { dbConnected: false, total: 0, messages: [] };
            step.summary = 'Contacts: MongoDB offline';
            break;
          }
          const [total, messages] = await Promise.all([
            ContactMessage.countDocuments().catch(() => 0),
            ContactMessage.find({}).sort({ createdAt: -1 }).limit(limit).select('name email message createdAt emailDelivered').lean().catch(() => [])
          ]);
          result = {
            dbConnected: true,
            total,
            messages: messages.map(m => ({
              name: m.name,
              email: m.email,
              snippet: String(m.message || '').slice(0, 160),
              createdAt: m.createdAt
            }))
          };
          if (!reportBox.current) reportBox.current = { type: 'contacts', data: result };
          step.summary = `Contacts: ${total} total inquiry(s)`;
          break;
        }

        case 'get_tool_suggestions': {
          let items = [];
          if (mongoose.connection.readyState === 1 && ToolSuggestion) {
            items = await ToolSuggestion.find({}).sort({ createdAt: -1 }).limit(30).select('toolName description category status createdAt').lean().catch(() => []);
          } else {
            const p = path.join(rootDir, 'data', 'tool_requests.json');
            if (fs.existsSync(p)) {
              try { items = JSON.parse(fs.readFileSync(p, 'utf8')).slice(-30).reverse(); } catch (_) {}
            }
          }
          const statusFilter = args.status && ['new', 'planned', 'built', 'archived'].includes(args.status) ? args.status : '';
          const filtered = statusFilter ? items.filter(i => (i.status || 'new') === statusFilter) : items;
          result = {
            total: items.length,
            newCount: items.filter(i => !i.status || i.status === 'new').length,
            plannedCount: items.filter(i => i.status === 'planned').length,
            builtCount: items.filter(i => i.status === 'built').length,
            items: filtered.slice(0, 10).map(i => ({
              toolName: i.toolName || i.name || 'Unnamed',
              status: i.status || 'new',
              category: i.category || '',
              description: String(i.description || '').slice(0, 140)
            }))
          };
          step.summary = `Suggestions: ${result.total} total (${result.newCount} new)`;
          break;
        }

        case 'get_audit_logs': {
          const limit = Math.min(30, Math.max(1, Number(args.limit || 12)));
          const logs = await telemetryStore.getAuditLogs(limit);
          result = {
            count: logs.length,
            logs: logs.map(l => ({
              action: l.action,
              targetType: l.targetType,
              summary: l.summary,
              ipAddress: l.ipAddress,
              timestamp: l.timestamp
            }))
          };
          step.summary = `Audit Log: fetched ${logs.length} recent event(s)`;
          break;
        }

        case 'get_gsc_summary': {
          const cfg = await telemetryStore.getConfig();
          result = { gscSummary: cfg.gscSummary || null };
          step.summary = cfg.gscSummary ? 'GSC SEO summary loaded' : 'No GSC CSV imported yet';
          break;
        }

        case 'get_tool_analytics': {
          const tid = resolveToolId(args.toolId || args.tool || '');
          if (!tid || !BY_ID[tid]) {
            step.ok = false;
            result = { error: `Unknown tool. Valid IDs: ${TOOLS.map(t => t.toolId).join(', ')}` };
            step.summary = `Tool analytics failed: unknown "${args.toolId || ''}"`;
            break;
          }
          const r = sanitizeRange(args.range || rangeDefault || '7d');
          const data = await telemetryStore.computeToolAnalytics(tid, r);
          result = {
            toolId: tid,
            name: BY_ID[tid].name,
            shortName: BY_ID[tid].shortName,
            executionLabel: BY_ID[tid].executionLabel,
            category: BY_ID[tid].category,
            range: r,
            summary: data && data.kpis ? data.kpis : data
          };
          step.summary = `Tool ${BY_ID[tid].shortName} (${r.toUpperCase()}) loaded`;
          break;
        }

        case 'get_tool_config': {
          const cfg = await telemetryStore.getConfig();
          result = {
            requireLoginForTools: Boolean(cfg.requireLoginForTools),
            siteBroadcast: cfg.siteBroadcast || {},
            telegramRules: cfg.telegramRules || {},
            toolPolicies: Object.entries(cfg.toolPolicies || {}).map(([id, p]) => ({
              toolId: id,
              shortName: (BY_ID[id] && BY_ID[id].shortName) || id,
              accessMode: p.accessMode,
              rateLimitPerMin: p.rateLimitPerMin,
              enabled: p.enabled
            }))
          };
          step.summary = `Config loaded (Login Wall: ${result.requireLoginForTools ? 'ON' : 'OFF'})`;
          break;
        }

        case 'get_guest_trace': {
          const ip = String(args.ip || '').trim();
          const sessionId = String(args.sessionId || '').trim();
          if (!ip && !sessionId) {
            const live = (telemetryStore.getLiveSessions() || []).filter(s => !s.userEmail).slice(0, 8);
            result = { mode: 'recent_guests', count: live.length, guests: live };
            step.summary = `Guests: ${live.length} active guest session(s)`;
            break;
          }
          const trace = await telemetryStore.computeGuestTrace({ ipAddress: ip, sessionId });
          result = trace;
          step.summary = `Guest trace for ${ip || sessionId}`;
          break;
        }

        case 'navigate_view': {
          let view = String(args.view || '').trim().toLowerCase();
          if (view.startsWith('tool:')) {
            const tid = resolveToolId(view.slice(5));
            if (!tid) {
              step.ok = false;
              result = { error: 'Unknown tool ID' };
              step.summary = 'Invalid tool view';
              break;
            }
            view = `tool:${tid}`;
          } else if (!VALID_VIEWS.includes(view)) {
            const tid = resolveToolId(view);
            if (tid) {
              view = `tool:${tid}`;
            } else {
              step.ok = false;
              result = { error: `Unknown view "${view}"` };
              step.summary = `Unknown view "${view}"`;
              break;
            }
          }
          const nextRange = args.range ? sanitizeRange(args.range) : null;
          clientActions.push({ type: 'NAVIGATE', view, range: nextRange });
          const label = view.startsWith('tool:') ? (BY_ID[view.slice(5)]?.shortName || view) : (VIEW_LABELS[view] || view);
          result = { navigated: true, view, label, range: nextRange };
          step.summary = `Navigated → ${label}${nextRange ? ` (${nextRange.toUpperCase()})` : ''}`;
          break;
        }

        case 'open_module': {
          const mod = String(args.module || '').toLowerCase();
          if (mod === 'earth' || mod === 'live-earth' || mod === 'globe') {
            clientActions.push({ type: 'OPEN_EARTH' });
            result = { opened: true, module: '3D Live Earth' };
            step.summary = 'Launched 3D Live Earth Command Globe';
          } else if (mod === 'email' || mod === 'email-studio' || mod === 'mailer') {
            clientActions.push({
              type: 'OPEN_EMAIL',
              to: String(args.to || '').trim(),
              name: String(args.name || '').trim(),
              subject: String(args.subject || '').trim(),
              preset: String(args.preset || 'welcome').trim()
            });
            result = { opened: true, module: 'Email Studio', to: args.to || '' };
            step.summary = `Opened Email Studio${args.to ? ` for ${args.to}` : ''}`;
          } else if (mod === 'dossier' && (args.userId || args.email)) {
            clientActions.push({ type: 'OPEN_DOSSIER', userId: String(args.userId || ''), email: String(args.email || '') });
            result = { opened: true, module: 'User 360 Dossier' };
            step.summary = `Opened Dossier (${args.email || args.userId})`;
          } else {
            step.ok = false;
            result = { error: 'Supported modules: earth, email, dossier' };
            step.summary = `Unknown module "${mod}"`;
          }
          break;
        }

        case 'trigger_backup': {
          if (mongoose.connection.readyState !== 1) {
            step.ok = false;
            result = { ok: false, error: 'MongoDB is disconnected; backup skipped.' };
            step.summary = 'Backup skipped (DB offline)';
            break;
          }
          await runDailyBackup();
          await telemetryStore.logAdminAudit({
            action: 'JARVIS_MANUAL_BACKUP',
            targetType: 'backup',
            targetId: new Date().toISOString().slice(0, 10),
            summary: 'JARVIS triggered MongoDB snapshot backup',
            ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
          }).catch(() => {});
          result = { ok: true, message: 'MongoDB snapshot backup completed.' };
          step.summary = 'Database backup completed';
          break;
        }

        case 'send_telegram_test': {
          const text = String(args.message || 'JARVIS Control Room test ping — all telemetry channels operational.').slice(0, 300);
          const pingRes = await telegramAlert.testTelegramConnection(text).catch(async () => {
            const ok = await telegramAlert.sendTelegramAlert(`🤖 *JARVIS Test Ping*\n${text}`).catch(() => false);
            return { ok: Boolean(ok) };
          });
          const ok = Boolean(pingRes && (pingRes.ok || pingRes.sent || pingRes.success));
          step.ok = ok;
          result = { ok, detail: (pingRes && (pingRes.error || pingRes.description)) || (ok ? 'Delivered to Telegram' : 'Telegram not configured or failed') };
          step.summary = ok ? 'Telegram ping delivered' : `Telegram failed: ${result.detail}`;
          break;
        }

        case 'set_broadcast_banner': {
          const enabled = Boolean(args.enabled);
          const message = String(args.message || '').trim().slice(0, 300);
          const severity = ['info', 'warning', 'critical'].includes(args.severity) ? args.severity : 'info';
          const scopeRaw = String(args.scope || 'all').trim();
          const scope = scopeRaw === 'all' ? 'all' : (resolveToolId(scopeRaw) || 'all');
          if (enabled && !message) {
            step.ok = false;
            result = { ok: false, error: 'A broadcast message is required when enabling the banner.' };
            step.summary = 'Broadcast update missing message';
            break;
          }
          const updated = await telemetryStore.updateConfig({
            siteBroadcast: { enabled, message, severity, scope }
          });
          await telemetryStore.logAdminAudit({
            action: 'JARVIS_UPDATE_BROADCAST',
            targetType: 'config',
            targetId: 'siteBroadcast',
            summary: `JARVIS ${enabled ? 'enabled' : 'disabled'} broadcast banner (${severity}/${scope})${message ? `: "${message.slice(0, 80)}"` : ''}`,
            ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
          }).catch(() => {});
          clientActions.push({ type: 'SYNC_CONFIG', config: updated });
          result = { ok: true, siteBroadcast: updated.siteBroadcast };
          step.summary = `Broadcast ${enabled ? 'ENABLED' : 'DISABLED'} (${scope})`;
          break;
        }

        case 'set_tool_policy': {
          const tid = resolveToolId(args.toolId || args.tool || '');
          if (!tid || !BY_ID[tid]) {
            step.ok = false;
            result = { ok: false, error: `Unknown tool "${args.toolId || ''}"` };
            step.summary = 'Tool policy failed: unknown tool';
            break;
          }
          const mode = ['public', 'login_required', 'maintenance'].includes(args.accessMode) ? args.accessMode : 'public';
          const patch = { accessMode: mode, enabled: mode !== 'maintenance' };
          if (typeof args.maintenanceMessage === 'string') patch.maintenanceMessage = args.maintenanceMessage.slice(0, 300);
          if (Number.isFinite(Number(args.rateLimitPerMin))) patch.rateLimitPerMin = Number(args.rateLimitPerMin);
          const updated = await telemetryStore.updateConfig({ toolPolicies: { [tid]: patch } });
          await telemetryStore.logAdminAudit({
            action: 'JARVIS_SET_TOOL_POLICY',
            targetType: 'tool_policy',
            targetId: tid,
            summary: `JARVIS set ${BY_ID[tid].shortName} → ${mode}`,
            ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
          }).catch(() => {});
          clientActions.push({ type: 'SYNC_CONFIG', config: updated });
          result = { ok: true, toolId: tid, shortName: BY_ID[tid].shortName, policy: updated.toolPolicies[tid] };
          step.summary = `${BY_ID[tid].shortName} → ${mode.toUpperCase()}`;
          break;
        }

        case 'set_global_login_wall': {
          const nextVal = Boolean(args.enabled);
          const cfg = await telemetryStore.getConfig();
          const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
          if (!adminSecurityStore.isSudoVerified(req, secCfg)) {
            step.ok = false;
            confirmActions.push({
              id: `wall_${Date.now()}`,
              kind: 'SET_LOGIN_WALL',
              title: `${nextVal ? 'Enable' : 'Disable'} Global Login Wall`,
              description: 'Requires Step-Up Biometric / Access Key verification (Sudo).',
              payload: { requireLoginForTools: nextVal },
              severity: nextVal ? 'warning' : 'info'
            });
            result = { ok: false, code: 'SUDO_REQUIRED', message: 'Step-up Sudo confirmation required. I placed an authorization card on screen.' };
            step.summary = 'Sudo required — authorization card queued';
            break;
          }
          await telemetryStore.updateConfig({ requireLoginForTools: nextVal });
          await telemetryStore.logAdminAudit({
            action: 'JARVIS_TOGGLE_LOGIN_WALL',
            targetType: 'settings',
            targetId: 'requireLoginForTools',
            summary: `JARVIS set Global Login Wall to ${nextVal ? 'ON' : 'OFF'}`,
            ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
          }).catch(() => {});
          clientActions.push({ type: 'SYNC_LOGIN_WALL', enabled: nextVal });
          result = { ok: true, requireLoginForTools: nextVal };
          step.summary = `Global Login Wall → ${nextVal ? 'ON' : 'OFF'}`;
          break;
        }

        case 'unlock_admin_ip': {
          const ip = String(args.ip || '').trim().slice(0, 64);
          if (!ip) {
            step.ok = false;
            result = { ok: false, error: 'IP address required' };
            step.summary = 'Unlock IP missing address';
            break;
          }
          const cleared = typeof clearAdminLockout === 'function' ? clearAdminLockout(ip) : false;
          await telemetryStore.logAdminAudit({
            action: 'JARVIS_UNLOCK_ADMIN_IP',
            targetType: 'admin_auth',
            targetId: ip,
            summary: `JARVIS cleared admin lockout for ${ip}`,
            ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
          }).catch(() => {});
          result = { ok: true, ip, cleared };
          step.summary = `Cleared lockout for ${ip}`;
          break;
        }

        case 'lock_desk': {
          clientActions.push({ type: 'LOCK_DESK' });
          result = { ok: true, locked: true };
          step.summary = 'Control Room Desk Lock engaged';
          break;
        }

        case 'request_sensitive_confirmation': {
          const kind = String(args.kind || '').toUpperCase();
          if (kind === 'PANIC_FREEZE') {
            const freeze = Boolean(args.freeze !== false);
            confirmActions.push({
              id: `panic_${Date.now()}`,
              kind: 'PANIC_FREEZE',
              title: freeze ? 'Engage Panic Freeze' : 'Lift Panic Freeze',
              description: freeze
                ? 'Freezes admin logins and revokes other active Control Room sessions. Requires Sudo.'
                : 'Restores normal Control Room access. Requires Sudo.',
              payload: { freeze, reason: String(args.reason || 'Initiated via JARVIS') },
              severity: 'critical'
            });
            result = { queued: true, kind };
            step.summary = `Queued confirmation card: ${freeze ? 'Panic Freeze' : 'Unfreeze'}`;
          } else if (kind === 'REVOKE_OTHER_SESSIONS') {
            confirmActions.push({
              id: `revoke_${Date.now()}`,
              kind: 'REVOKE_OTHER_SESSIONS',
              title: 'Revoke All Other Admin Sessions',
              description: 'Signs out every other active Control Room tab/device immediately. Requires Sudo.',
              payload: {},
              severity: 'warning'
            });
            result = { queued: true, kind };
            step.summary = 'Queued confirmation card: Revoke Other Sessions';
          } else {
            step.ok = false;
            result = { error: 'Unsupported confirmation action' };
            step.summary = 'Unsupported confirmation';
          }
          break;
        }

        default:
          step.ok = false;
          result = { error: `Unknown tool: ${name}` };
          step.summary = `Unknown tool: ${name}`;
      }

      step.durationMs = Date.now() - started;
      return { step, result };
    } catch (err) {
      step.ok = false;
      step.durationMs = Date.now() - started;
      step.summary = `${name} error: ${err.message}`;
      return { step, result: { error: err.message } };
    }
  }

  // --- Gemini Tool Declarations ---
  function buildGeminiTools() {
    if (!GenAiType) return [];
    const toolIdsList = TOOLS.map(t => t.toolId).join(', ');
    return [{
      functionDeclarations: [
        {
          name: 'full_room_sweep',
          description: 'Complete autonomous scan of the entire PixelCraft AI Control Room.',
          parameters: {
            type: GenAiType.OBJECT,
            properties: {
              range: { type: GenAiType.STRING },
              includeDiagnostics: { type: GenAiType.BOOLEAN }
            }
          }
        },
        { name: 'get_overview', description: 'Fetch overview KPIs, cohorts, anomalies, and top tools.', parameters: { type: GenAiType.OBJECT, properties: { range: { type: GenAiType.STRING } } } },
        { name: 'get_live_radar', description: 'Fetch real-time live active visitors with locations.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'get_system_health', description: 'Check Node uptime, RAM, MongoDB, integrations, and backups.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'run_diagnostics', description: 'Execute live diagnostics (FFmpeg, Python, Sharp, WCTSE, AVR Shield, MongoDB).', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'get_security_status', description: 'Check passkeys, panic freeze, sudo, admin sessions, lockouts.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'get_users_summary', description: 'Query registered users, banned users, or search by name/email.', parameters: { type: GenAiType.OBJECT, properties: { query: { type: GenAiType.STRING }, bannedOnly: { type: GenAiType.BOOLEAN } } } },
        { name: 'get_honeytokens_status', description: 'Inspect decoy honeytokens and recent trap logs.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'get_contact_messages', description: 'Fetch recent contact inquiries.', parameters: { type: GenAiType.OBJECT, properties: { limit: { type: GenAiType.NUMBER } } } },
        { name: 'get_tool_suggestions', description: 'Fetch tool suggestions inbox.', parameters: { type: GenAiType.OBJECT, properties: { status: { type: GenAiType.STRING } } } },
        { name: 'get_audit_logs', description: 'Fetch recent admin audit trail logs.', parameters: { type: GenAiType.OBJECT, properties: { limit: { type: GenAiType.NUMBER } } } },
        { name: 'get_gsc_summary', description: 'Fetch imported Google Search Console SEO summary.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'get_tool_analytics', description: `Fetch analytics for a specific tool. Valid IDs: ${toolIdsList}`, parameters: { type: GenAiType.OBJECT, properties: { toolId: { type: GenAiType.STRING }, range: { type: GenAiType.STRING } }, required: ['toolId'] } },
        { name: 'get_tool_config', description: 'Read current global Login Wall, Broadcast banner, Telegram Rules, and tool policies.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'get_guest_trace', description: 'Trace active guests or a specific IP/sessionId.', parameters: { type: GenAiType.OBJECT, properties: { ip: { type: GenAiType.STRING }, sessionId: { type: GenAiType.STRING } } } },
        { name: 'navigate_view', description: `Navigate UI to a view (${VALID_VIEWS.join(', ')}, or tool:<toolId>).`, parameters: { type: GenAiType.OBJECT, properties: { view: { type: GenAiType.STRING }, range: { type: GenAiType.STRING } }, required: ['view'] } },
        { name: 'open_module', description: 'Open earth, email, or dossier module.', parameters: { type: GenAiType.OBJECT, properties: { module: { type: GenAiType.STRING }, to: { type: GenAiType.STRING }, name: { type: GenAiType.STRING }, subject: { type: GenAiType.STRING }, email: { type: GenAiType.STRING }, userId: { type: GenAiType.STRING } }, required: ['module'] } },
        { name: 'trigger_backup', description: 'Trigger a MongoDB snapshot backup now.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'send_telegram_test', description: 'Send a live test ping to Telegram.', parameters: { type: GenAiType.OBJECT, properties: { message: { type: GenAiType.STRING } } } },
        { name: 'set_broadcast_banner', description: 'Enable or disable live site broadcast banner.', parameters: { type: GenAiType.OBJECT, properties: { enabled: { type: GenAiType.BOOLEAN }, message: { type: GenAiType.STRING }, severity: { type: GenAiType.STRING }, scope: { type: GenAiType.STRING } }, required: ['enabled'] } },
        { name: 'set_tool_policy', description: `Set accessMode (public, login_required, maintenance) for a tool. IDs: ${toolIdsList}`, parameters: { type: GenAiType.OBJECT, properties: { toolId: { type: GenAiType.STRING }, accessMode: { type: GenAiType.STRING }, maintenanceMessage: { type: GenAiType.STRING }, rateLimitPerMin: { type: GenAiType.NUMBER } }, required: ['toolId', 'accessMode'] } },
        { name: 'set_global_login_wall', description: 'Turn Global Login Wall ON or OFF.', parameters: { type: GenAiType.OBJECT, properties: { enabled: { type: GenAiType.BOOLEAN } }, required: ['enabled'] } },
        { name: 'unlock_admin_ip', description: 'Clear admin login lockout for an IP.', parameters: { type: GenAiType.OBJECT, properties: { ip: { type: GenAiType.STRING } }, required: ['ip'] } },
        { name: 'lock_desk', description: 'Lock the Control Room desk.', parameters: { type: GenAiType.OBJECT, properties: {} } },
        { name: 'request_sensitive_confirmation', description: 'Queue confirmation card for PANIC_FREEZE or REVOKE_OTHER_SESSIONS.', parameters: { type: GenAiType.OBJECT, properties: { kind: { type: GenAiType.STRING }, freeze: { type: GenAiType.BOOLEAN }, reason: { type: GenAiType.STRING } }, required: ['kind'] } }
      ]
    }];
  }

  // --- Rich Emotional Narrative Builder (Deep Detail for Every Message) ---
  function formatSweepBriefing(sweep, hinglish = true) {
    const k = sweep.kpis;
    const h = sweep.health;
    const s = sweep.security;
    const c = sweep.controls;
    const ib = sweep.inboxes;
    const greet = getIstGreeting();

    let emotion = 'proud';
    if (sweep.overallStatus === 'CRITICAL') emotion = 'alert';
    else if (sweep.overallStatus === 'ATTENTION') emotion = 'concerned';
    else if (k.liveNow > 0) emotion = 'excited';

    const opening = sweep.overallStatus === 'NOMINAL'
      ? (hinglish
        ? `${greet.hi}! Maine poora PixelCraft Control Room bohot dhyan se scan kar liya hai — aur mujhe batate hue sach mein khushi ho rahi hai ki sab kuch ekdum **NOMINAL** aur smooth chal raha hai!`
        : `${greet.en}! I just finished a complete deep scan of your PixelCraft Control Room, and I'm genuinely happy to report that every core system is **NOMINAL** and running smoothly!`)
      : (sweep.overallStatus === 'CRITICAL'
        ? (hinglish
          ? `Hey, maine poora Control Room scan kiya hai aur ek **zaroori alert** mila hai — tension mat lo, main saath hoon, chaliye ise turant dekhte hain.`
          : `Hey, I completed the full room scan and spotted a **critical item** that needs your attention — don't worry, I've laid everything out clearly for you.`)
        : (hinglish
          ? `${greet.hi}! Poora Control Room scan ho gaya hai. Mostly sab acha chal raha hai, bas **${sweep.issues.length} chhoti cheezon** par humein nazar rakhni chahiye.`
          : `${greet.en}! The full Control Room sweep is complete. Things look mostly healthy, with **${sweep.issues.length} item(s)** worth a quick look.`));

    const sections = [
      opening,
      '',
      hinglish ? '### 📊 1. Traffic & Engagement Pulse' : '### 📊 1. Traffic & Engagement Pulse',
      `• **Live Right Now:** **${k.liveNow}** visitor(s) online (${k.liveTools} active in tools, ${k.liveWebsite} browsing website)`,
      `• **Audience (${sweep.range.toUpperCase()}):** **${k.totalSessions}** total sessions — **${k.signedInSessions}** signed-in, **${k.guestSessions}** guest | Registered Users: **${k.registeredUsers}** (${k.bannedUsers} banned, ${k.activeLast24h} active 24h, ${k.returningRate}% returning)`,
      `• **Engagement Depth:** Active Watch Time **${k.activeWatchHuman}** vs Idle **${k.idleWatchHuman}** | Runs: **${k.completions}** (**${k.completionRate}%** session completion) | Downloads: **${k.downloads}**`,
      `• **Reliability:** **${k.errors}** error(s) logged (**${k.errorRate}%** error rate) | Anomalies: **${k.anomalies}**`
    ];

    if (sweep.topTools && sweep.topTools.length) {
      sections.push('', hinglish ? '### 🏆 2. Top Active Tools' : '### 🏆 2. Top Active Tools');
      sweep.topTools.slice(0, 5).forEach((t, idx) => {
        sections.push(`${idx + 1}. **${t.shortName}** — ${t.sessions} sessions, ${t.completions} runs, ${t.activeHuman} active${t.errors ? `, ⚠️ ${t.errors} err` : ''}`);
      });
    }

    if (h) {
      const activeInts = Object.entries(h.integrations || {}).filter(([, v]) => v).map(([n]) => n);
      const offInts = Object.entries(h.integrations || {}).filter(([, v]) => !v).map(([n]) => n);
      sections.push(
        '',
        hinglish ? '### 🖥️ 3. Server, Database & Integrations' : '### 🖥️ 3. Server, Database & Integrations',
        `• **Runtime:** Node \`${h.nodeVersion}\` (${h.platform}) • Uptime: **${h.uptimeHuman}**`,
        `• **Memory:** **${h.rssMb} MB** RSS • Heap: **${h.heapUsedMb}/${h.heapTotalMb} MB** (${h.heapPercent}%)`,
        `• **Database:** MongoDB **${h.dbStatus}** • Backups: **${h.backupCount}**${h.latestBackup ? ` (latest \`${h.latestBackup.filename}\`, ${h.latestBackup.sizeKb} KB)` : ' (none yet)'}`,
        `• **Integrations ON:** ${activeInts.length ? activeInts.join(', ') : 'none'}${offInts.length ? ` | OFF: ${offInts.join(', ')}` : ''}`
      );
    }

    if (sweep.diagnostics) {
      const entries = Object.entries(sweep.diagnostics);
      const okN = entries.filter(([, v]) => v.ok).length;
      sections.push('', `### ⚙️ 4. Native Engine Diagnostics (${okN}/${entries.length} Ready)`);
      entries.forEach(([n, v]) => {
        sections.push(`• **${n}:** ${v.ok ? '✅ Ready' : '❌ Needs Check'} — ${v.detail}${v.latencyMs ? ` (${v.latencyMs}ms)` : ''}`);
      });
    }

    if (s) {
      sections.push(
        '',
        '### 🔐 5. Security & Controls',
        `• **Biometric Vault:** **${s.passkeyCount}** passkey(s) • **${s.activeAdminSessions}** active admin session(s) • Idle Lock: **${s.idleLockMinutes}m**`,
        `• **Access Guards:** Sudo **${s.sudoValid ? 'Verified' : 'Locked'}** • Panic Freeze **${s.panicFrozen ? 'ACTIVE ⚠️' : 'OFF'}** • Global Login Wall **${c.requireLoginForTools ? 'ON' : 'OFF'}**`,
        `• **Threat Trace:** **${s.activeLockoutCount}** IP lockout(s) • **${s.failedRecentCount}** recent failed login attempt(s)`,
        `• **Broadcast Banner:** ${c.broadcastEnabled ? `LIVE (${c.broadcastSeverity}) — "${c.broadcastMessage}"` : 'OFF'}${c.maintenanceTools.length ? ` | Maintenance: ${c.maintenanceTools.map(t => t.shortName).join(', ')}` : ''}`
      );
    }

    sections.push(
      '',
      '### 📬 6. Inboxes & Honeytoken Defense',
      `• **Contacts:** **${ib.contactMessages}** inquiry(s) | **Tool Suggestions:** **${ib.suggestions.total}** total (**${ib.suggestions.newCount}** new, ${ib.suggestions.plannedCount} planned)`,
      `• **Decoy Defense:** **${ib.activeHoneytokens}** active honeytoken(s) • **${ib.trapLogs}** recorded trap log(s)`
    );

    if (sweep.issues.length > 0) {
      sections.push('', hinglish ? '### 💡 Flagged Points & Mera Suggestion' : '### 💡 Flagged Points & Recommended Actions');
      sweep.issues.slice(0, 6).forEach(i => {
        sections.push(`• **[${i.severity}] ${i.area}:** ${i.text}${i.recommendation ? ` — *${i.recommendation}*` : ''}`);
      });
    } else {
      sections.push('', hinglish
        ? '✨ **Sab kuch bilkul crystal-clear hai!** Aap chahein toh main abhi fresh backup ya live radar check kar doon.'
        : '✨ **Everything looks spotless!** Let me know if you want to check Live Radar or trigger a fresh backup.');
    }

    const speechText = sweep.overallStatus === 'CRITICAL'
      ? (hinglish
        ? `Hey, maine poora Control Room scan kar liya hai. Thoda alert hone ki zaroorat hai. ${k.liveNow} visitors abhi live hain, ${k.totalSessions} sessions log hue hain, aur MongoDB ${h ? h.dbStatus : 'check hua hai'}. ${sweep.issues.length} zaroori cheezein maine screen par highlight kar di hain, don't worry, hum ise milkar fix kar lenge.`
        : `Hey, I finished the full Control Room scan, and there is a critical alert waiting for you. ${k.liveNow} visitors are live right now, and MongoDB is ${h ? h.dbStatus : 'flagged'}. I've highlighted all ${sweep.issues.length} items on screen so we can handle them right away.`)
      : (sweep.overallStatus === 'ATTENTION'
        ? (hinglish
          ? `Poora Control Room scan complete ho gaya hai! Overall sab stable chal raha hai — ${k.liveNow} log live hain, ${k.totalSessions} total sessions aur ${k.activeWatchHuman} active watch time. Bas ${sweep.issues.length} chhoti cheezein hain jinhe maine neatly list kar diya hai. Aap aaram se dekh lijiye!`
          : `Full Control Room scan is done! Overall things are stable with ${k.liveNow} visitors live and ${k.totalSessions} sessions tracked. There are just ${sweep.issues.length} minor items I flagged for you to review whenever you're ready.`)
        : (hinglish
          ? `Yay! Poora Control Room scan complete ho gaya hai aur sab kuch bilkul perfect chal raha hai! Abhi ${k.liveNow} visitors live hain, ${k.totalSessions} sessions, ${k.completions} successful runs, aur zero critical issues. I'm really proud of how smooth your platform is running!`
          : `Yay! Your full Control Room scan is complete and everything looks absolutely spotless! ${k.liveNow} visitors are live right now, ${k.totalSessions} sessions tracked, and zero critical issues. Your platform is running like a dream!`));

    const nextActions = [
      { label: '🟢 Open Live Radar', cmd: 'Who is live right now?' },
      { label: '🔐 Check Security', cmd: 'Check security vault and lockouts' },
      { label: '⚙️ Diagnostics', cmd: 'Run engine diagnostics' },
      { label: '📬 Inquiries', cmd: 'Show contact inquiries' }
    ];

    return { text: sections.join('\n'), speechText, emotion, nextActions };
  }

  function looksHinglish(msg) {
    return /\b(karo|kardo|kar|batao|dikhao|kholo|khol|chalao|kitne|kitna|kya|hai|hain|mera|meri|mere|poora|pura|sab|sabkuch|abhi|band|chalu|check\s*kar|scan\s*kar|lelo|le\s*lo|bhej|bhejo|kaise|kaisa|ho\s*raha|haal|kuch|acha|accha|sunao|shukriya|bata|mujhe|tum|tumhe|aap|yaar|dost|nahi|haan|lag\s*raha|thak|bor|bored|khush|sad|gussa|madad|please|plz)\b/i.test(msg);
  }

  function matchToolInText(lower) {
    for (const t of TOOLS) {
      const candidates = [t.toolId, t.shortName.toLowerCase(), t.name.toLowerCase(), ...(t.aliases || []).map(a => a.toLowerCase())];
      if (candidates.some(c => c && lower.includes(c))) return t;
    }
    if (/\bqr\b/.test(lower)) return BY_ID['qr-generator'];
    if (/\bexif\b/.test(lower)) return BY_ID['exif-viewer'];
    if (/\bphish/.test(lower)) return BY_ID['phishing-scanner'];
    if (/\bdubbing|dub\b/.test(lower)) return BY_ID['ai-dubbing'];
    if (/\bcaption/.test(lower)) return BY_ID['ai-captions'];
    if (/\bsanitiz/.test(lower)) return BY_ID['forensic-sanitizer'];
    if (/\bwipe|fingerprint/.test(lower)) return BY_ID['digital-fingerprint-wiper'];
    if (/\bdecoy/.test(lower)) return BY_ID['advanced-decoy'];
    if (/\bstego|audio-stego/.test(lower)) return BY_ID['audio-steganography'];
    if (/\bcompress/.test(lower)) return BY_ID['image-compressor'];
    if (/\bresize/.test(lower)) return BY_ID['smart-resize'];
    if (/\bwatermark/.test(lower)) return BY_ID['watermark-adder'];
    if (/\bpalette|color/.test(lower)) return BY_ID['color-palette'];
    if (/\bpdf.?to.?link/.test(lower)) return BY_ID['pdf-to-link'];
    if (/\bimages?.?to.?pdf/.test(lower)) return BY_ID['images-to-pdf'];
    if (/\bconverter|format/.test(lower)) return BY_ID['format-converter'];
    return null;
  }

  function detectRangeInText(lower, fallbackRange) {
    if (/\b(24h|24\s*hour|today|aaj|last\s*day)\b/.test(lower)) return '24h';
    if (/\b(30d|30\s*day|month|mahin|mahine)\b/.test(lower)) return '30d';
    if (/\b(all\s*time|all\b|lifetime|poora\s*time)\b/.test(lower)) return 'all';
    if (/\b(7d|7\s*day|week|hafta)\b/.test(lower)) return '7d';
    return sanitizeRange(fallbackRange || '7d');
  }

  // --- Rich Conversational & Operational Fallback Engine ---
  async function runLocalFallback(message, ctx) {
    const lower = String(message || '').toLowerCase().trim();
    const hi = looksHinglish(lower);
    const range = detectRangeInText(lower, ctx.rangeDefault);
    const greet = getIstGreeting();

    // 1. Lock Desk
    if (/\b(lock|desk\s*lock|tala)\b/.test(lower) && !/\bunlock|lockout/.test(lower)) {
      const { step } = await executeToolCall('lock_desk', {}, ctx);
      ctx.steps.push(step);
      return {
        reply: hi
          ? '### 🔒 Control Room Locked\n\nBilkul, aapki privacy meri priority hai! Maine **Control Room Desk Lock** turant engage kar diya hai. Aapke saare open tabs aur unsaved edits safely curtain ke peeche preserved hain — wapas aate hi fingerprint ya access key se unlock kar lena.'
          : '### 🔒 Control Room Locked\n\nOf course! Your privacy comes first. I have immediately engaged the **Control Room Desk Lock** — all your tabs and unsaved work stay safely preserved behind the biometric curtain.',
        speechText: hi
          ? 'Ji bilkul! Maine Control Room safely lock kar diya hai. Aapke saare open tabs surakshit hain, jab chahein unlock kar lena.'
          : 'Done! I have safely locked the Control Room for you. All your tabs remain protected.',
        emotion: 'warm',
        nextActions: []
      };
    }

    // 2. Panic Freeze
    if (/\b(panic\s*freeze|emergency\s*freeze|freeze\s*room)\b/.test(lower)) {
      const freeze = !/\b(unfreeze|off|lift|disable|band|hata)\b/.test(lower);
      const { step } = await executeToolCall('request_sensitive_confirmation', { kind: 'PANIC_FREEZE', freeze }, ctx);
      ctx.steps.push(step);
      return {
        reply: hi
          ? `### 🚨 Emergency Security Confirmation\n\n**Panic Freeze ${freeze ? 'engage' : 'lift'}** karna ek bohot sensitive step hai, isliye galti se execute na ho — maine neeche **Authorization Card** ready kar diya hai.\n\n• **Kya hoga:** ${freeze ? 'Naye admin logins freeze ho jayenge aur baaki saari active Control Room sessions turant revoke ho jayengi.' : 'Control Room normal login mode mein wapas aa jayega.'}\n• **Required:** Step-Up Biometric / Access Key (Sudo).`
          : `### 🚨 Emergency Security Confirmation\n\n${freeze ? 'Engaging' : 'Lifting'} **Panic Freeze** is a high-impact security action, so I have prepared an explicit **Authorization Card** below before touching anything.`,
        speechText: hi
          ? 'Sunye, Panic Freeze ek sensitive security step hai. Maine authorization card screen par laga diya hai — please verify karke confirm kar dijiye.'
          : 'Panic Freeze is a critical action, so I placed an authorization card on screen for your confirmation.',
        emotion: 'alert',
        nextActions: [{ label: '🔐 Check Security Vault', cmd: 'Check security vault and lockouts' }]
      };
    }

    // 3. Revoke other sessions
    if (/\b(revoke|logout\s*other|kick\s*other)\b/.test(lower)) {
      const { step } = await executeToolCall('request_sensitive_confirmation', { kind: 'REVOKE_OTHER_SESSIONS' }, ctx);
      ctx.steps.push(step);
      return {
        reply: '### 🛡️ Session Cleanup Ready\n\nDoosre sabhi active Control Room sessions ko sign-out karne ke liye maine **Authorization Card** neeche add kar diya hai. Aapka current session bilkul safe rahega!',
        speechText: 'Maine doosre sessions revoke karne ke liye confirmation card ready kar diya hai. Aapka current session bilkul safe rahega.',
        emotion: 'concerned',
        nextActions: [{ label: '🔐 Open Security Vault', cmd: 'Check security vault and lockouts' }]
      };
    }

    // 4. Unlock IP lockout
    const ipMatch = lower.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
    if (/\b(unlock|clear\s*lockout)\b/.test(lower) && ipMatch) {
      const { step, result } = await executeToolCall('unlock_admin_ip', { ip: ipMatch[1] }, ctx);
      ctx.steps.push(step);
      return {
        reply: result.ok
          ? `### ✅ Lockout Cleared\n\nMaine \`${ipMatch[1]}\` ke liye admin gate lockout **safely clear** kar diya hai aur Audit Trail mein log save kar diya hai.`
          : `Oh no, lockout clear nahi ho paya: ${result.error}`,
        speechText: result.ok
          ? `Done! Maine IP ${ipMatch[1]} ka lockout clear kar diya hai.`
          : 'Sorry, main IP lockout clear nahi kar paayi.',
        emotion: result.ok ? 'proud' : 'concerned',
        nextActions: [{ label: '🔐 Check Lockouts', cmd: 'Check security vault and lockouts' }]
      };
    }

    // 5. Global Login Wall toggle
    if (/\blogin\s*wall\b/.test(lower) && /\b(on|enable|activate|chalu|off|disable|band)\b/.test(lower)) {
      const enabled = /\b(on|enable|activate|chalu)\b/.test(lower) && !/\b(off|disable|band)\b/.test(lower);
      const { step, result } = await executeToolCall('set_global_login_wall', { enabled }, ctx);
      ctx.steps.push(step);
      return {
        reply: result.ok
          ? `### 🔐 Global Login Wall Updated\n\nAb sabhi tools ke liye Global Login Wall **${enabled ? 'ON' : 'OFF'}** kar diya gaya hai. ${enabled ? 'Ab guests ko tools use karne se pehle sign-in karna hoga.' : 'Ab guests bina sign-in ke public tools directly use kar sakenge.'}`
          : `### 🛡️ Step-Up Verification Needed\n\nGlobal Login Wall ko **${enabled ? 'ON' : 'OFF'}** karne ke liye Sudo verification zaroori hai — maine neeche **Authorization Card** ready rakha hai, ek click mein confirm kar do!`,
        speechText: result.ok
          ? `Global Login Wall ab ${enabled ? 'on' : 'off'} ho chuka hai.`
          : 'Login wall change karne ke liye ek chhota sa Sudo verification chahiye. Card screen par ready hai!',
        emotion: result.ok ? 'proud' : 'warm',
        nextActions: [{ label: '📊 Check Access Matrix', cmd: 'Open access controls' }]
      };
    }

    // 6. Broadcast banner toggle
    if (/\b(broadcast|announcement|banner)\b/.test(lower) && /\b(off|disable|band|remove|clear|hata|stop)\b/.test(lower)) {
      const { step, result } = await executeToolCall('set_broadcast_banner', { enabled: false, message: '' }, ctx);
      ctx.steps.push(step);
      return {
        reply: result.ok
          ? '### 📢 Broadcast Banner Disabled\n\nSite announcement banner successfully **OFF** kar diya gaya hai aur config sync ho gayi hai. Visitors ko ab clean header dikhega!'
          : `Broadcast disable karte waqt issue aaya: ${result.error}`,
        speechText: result.ok ? 'Site broadcast banner hata diya gaya hai. Ab sab clean dikhega!' : 'Sorry, broadcast banner update nahi ho paya.',
        emotion: result.ok ? 'proud' : 'concerned',
        nextActions: [{ label: '🎛️ Open Access & Broadcasts', cmd: 'Open access controls' }]
      };
    }

    // 7. Per-tool policy
    const matchedTool = matchToolInText(lower);
    if (matchedTool && /\b(maintenance|login[\s_-]?required|public|enable|disable|band\s*karo|chalu\s*karo)\b/.test(lower)) {
      const mode = /\b(maintenance|disable|band\s*karo)\b/.test(lower)
        ? 'maintenance'
        : (/\blogin/.test(lower) ? 'login_required' : 'public');
      const { step, result } = await executeToolCall('set_tool_policy', { toolId: matchedTool.toolId, accessMode: mode }, ctx);
      ctx.steps.push(step);
      return {
        reply: result.ok
          ? `### 🛠️ Tool Policy Updated\n\n**${matchedTool.shortName}** (\`${matchedTool.toolId}\`) ko ab **${mode.toUpperCase()}** mode par set kar diya gaya hai.\n\n• **Effect:** ${mode === 'maintenance' ? 'Visitors ko clean maintenance banner dikhega aur tool pause rahega.' : mode === 'login_required' ? 'Tool use karne se pehle user sign-in zaroori hoga.' : 'Tool ab sabke liye openly live aur ready hai!'}\n• **Audit Trail:** Ye action automatically save ho chuka hai.`
          : `Policy update fail ho gaya: ${result.error}`,
        speechText: result.ok
          ? `${matchedTool.shortName} ko ab ${mode.replace('_', ' ')} mode mein daal diya hai.`
          : 'Sorry, tool policy update nahi ho paayi.',
        emotion: result.ok ? 'proud' : 'concerned',
        nextActions: [
          { label: `Open ${matchedTool.shortName}`, cmd: `Open ${matchedTool.shortName}` },
          { label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }
        ]
      };
    }

    // 8. Trigger Backup
    if (/\b(backup|snapshot)\b/.test(lower) && /\b(take|run|start|trigger|create|le|lelo|karo|now|abhi)\b/.test(lower)) {
      const { step, result } = await executeToolCall('trigger_backup', {}, ctx);
      ctx.steps.push(step);
      return {
        reply: result.ok
          ? '### 💾 Backup Completed!\n\nAapka fresh **MongoDB JSON snapshot backup** successfully capture ho chuka hai aur Audit Log mein record ho gaya hai. Aapka data bilkul safe hai!'
          : `### ⚠️ Backup Skipped\n\n${result.error}\n\n• **Reason:** Local development mode mein MongoDB offline hai aur isolated local store (\`data/local-dev\`) chal raha hai. Production mein MongoDB connect hote hi backup ek click mein ho jayega.`,
        speechText: result.ok
          ? 'Yay! Fresh database backup complete ho gaya hai. Aapka data bilkul safe hai!'
          : 'Abhi MongoDB disconnected hai, isliye backup skip hua. Local store safe chal raha hai!',
        emotion: result.ok ? 'proud' : 'concerned',
        nextActions: [{ label: '🖥️ Check System Health', cmd: 'Check system health' }]
      };
    }

    // 9. Telegram Test
    if (/\btelegram\b/.test(lower) && /\b(test|ping|bhej|send|check)\b/.test(lower)) {
      const { step, result } = await executeToolCall('send_telegram_test', {}, ctx);
      ctx.steps.push(step);
      return {
        reply: result.ok
          ? '### 📲 Telegram Ping Sent!\n\nEk live test notification aapke Telegram bot par **successfully deliver** ho gaya hai! Alert pipeline ekdum active hai.'
          : `### ⚠️ Telegram Ping Failed\n\nDetail: **${result.detail}**\n\n• **Suggestion:** Biometric Vault & Auth → Telegram section mein apna Bot Token aur Chat ID ek baar verify kar lijiye.`,
        speechText: result.ok
          ? 'Telegram test ping pahunch gaya hai! Check kar lijiye aapke phone par.'
          : 'Telegram ping deliver nahi ho paya. Token aur chat ID ek baar check kar lete hain.',
        emotion: result.ok ? 'excited' : 'concerned',
        nextActions: [{ label: '🔐 Open Security Vault', cmd: 'Check security vault and lockouts' }]
      };
    }

    // 10. Open Standalone Modules
    if (/\b(earth|globe|3d\s*map|world\s*map)\b/.test(lower)) {
      const { step } = await executeToolCall('open_module', { module: 'earth' }, ctx);
      ctx.steps.push(step);
      return {
        reply: '### 🌍 Launching 3D Live Earth\n\nMaine aapka **3D Live Earth Command Globe** naye window mein open kar diya hai! Isme real-time visitors, day/night terminator, clouds, aur live globe controls mil jayenge.\n\n*Tip: Agar popup blocked dikhe, toh browser address bar mein allow kar dijiyega.* ✨',
        speechText: '3D Live Earth open kar diya hai! Enjoy the view!',
        emotion: 'excited',
        nextActions: [{ label: '🟢 Live Visitors', cmd: 'Who is live right now?' }]
      };
    }

    if (/\b(email\s*studio|mail\s*studio|send\s*mail|compose\s*mail|email\s*kholo|mail\s*kholo)\b/.test(lower)) {
      const emailMatch = message.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      const { step } = await executeToolCall('open_module', { module: 'email', to: emailMatch ? emailMatch[0] : '' }, ctx);
      ctx.steps.push(step);
      return {
        reply: `### ✉️ Branded Email Studio Ready\n\nMaine aapka **Ultra UI/UX Email Studio** open kar diya hai${emailMatch ? ` — recipient pehle se \`${emailMatch[0]}\` pre-filled hai!` : '!'}\n\n• **Features:** Responsive HTML templates, personalization tokens, live dark/light inbox preview, aur instant send history.`,
        speechText: emailMatch
          ? `Email Studio open kar diya hai aur ${emailMatch[0]} pre-fill kar diya hai!`
          : 'Email Studio open kar diya hai! Ready to send a gorgeous email!',
        emotion: 'warm',
        nextActions: [{ label: '📬 View Contact Inquiries', cmd: 'Show contact inquiries' }]
      };
    }

    // 11. Engine Diagnostics
    if (/\b(diagnostic|diagnostics|ffmpeg|python|sharp|engine|engines)\b/.test(lower)) {
      const { step, result } = await executeToolCall('run_diagnostics', {}, ctx);
      ctx.steps.push(step);
      const entries = Object.entries(result.checks || {});
      const lines = entries.map(([k, v]) => `• **${k}:** ${v.ok ? '✅ Operational' : '❌ Needs Attention'} — ${v.detail}${v.latencyMs ? ` (\`${v.latencyMs}ms\`)` : ''}`);
      const allOk = result.okCount === result.total;
      return {
        reply: `### ⚙️ Native Engine Diagnostics (${result.okCount}/${result.total} Online)\n\n${allOk ? 'Wow, saare native engines ekdum flawlessly respond kar rahe hain!' : 'Diagnostics complete ho gayi hain — kuch items par humein dhyan dena hoga:'}\n\n${lines.join('\n')}\n\n• **What matters:** \`ffmpeg\` aur \`python\` AI Dubbing / Captions / WCTSE / AVR Shield ke liye zaroori hain, aur \`sharp\` Forensic Sanitizer / image pipelines chalata hai.`,
        speechText: allOk
          ? `Awesome! Saare ${result.total} engines bilkul perfect chal rahe hain!`
          : `Diagnostics complete ho gayi hain. ${result.total} mein se ${result.okCount} engines online hain, aur baaki details maine screen par list kar di hain.`,
        emotion: allOk ? 'proud' : 'concerned',
        nextActions: [
          { label: '🖥️ Full System Health', cmd: 'Check system health' },
          { label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }
        ]
      };
    }

    // 12. Full Room Sweep
    if (/\b(full|sweep|scan|everything|poora|pura|sabkuch|sab\s*kuch|all\s*room|control\s*room|status|briefing|report|morning|audit|check\s*room|check\s*all|kaisa\s*chal\s*raha|website\s*kaisi|site\s*kaisi|health\s*check)\b/.test(lower)) {
      const { step, result } = await executeToolCall('full_room_sweep', { range, includeDiagnostics: true }, ctx);
      ctx.steps.push(step);
      const b = formatSweepBriefing(result, hi);
      return { reply: b.text, speechText: b.speechText, emotion: b.emotion, nextActions: b.nextActions };
    }

    // 13. Live Radar
    if (/\b(live|online|radar|streaming|active\s*visitor|kaun\s*hai|kitne\s*log)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_live_radar', {}, ctx);
      await executeToolCall('navigate_view', { view: 'live' }, ctx).then(r => ctx.steps.push(r.step));
      ctx.steps.push(step);
      const list = result.sessions.slice(0, 8).map((s, idx) =>
        `${idx + 1}. **${s.toolName}** — ${s.userEmail || 'Guest'} ${s.location ? `(${s.location})` : ''}${s.device ? ` • ${s.device}` : ''}`
      ).join('\n');
      return {
        reply: `### 🟢 Live Radar Snapshot\n\nAbhi exact is moment par **${result.total}** visitor(s) aapki site par live hain (**${result.tools}** tools mein, **${result.website}** website pages par).\n\n${list || '• Abhi koi active session nahi hai — traffic aate hi yeh radar real-time SSE se update ho jayega!'}\n\n*Maine background mein aapko directly **Live Radar & Stream** view par bhi le ja diya hai.*`,
        speechText: result.total > 0
          ? `Ooh nice! Abhi ${result.total} visitors live hain — ${result.tools} tools use kar rahe hain aur ${result.website} website browse kar rahe hain!`
          : 'Abhi koi visitor online nahi hai, lekin main Live Radar par nazar rakhe hoon. Jaise hi koi aayega, turant dikh jayega!',
        emotion: result.total > 0 ? 'excited' : 'calm',
        nextActions: [
          { label: '🌍 Open 3D Earth', cmd: 'Open 3D Live Earth' },
          { label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }
        ]
      };
    }

    // 14. Security Vault
    if (/\b(security|vault|passkey|biometric|sudo|lockout|failed\s*login|intrusion|panic|safe|secure)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_security_status', {}, ctx);
      ctx.steps.push(step);
      const risky = result.panicFrozen || result.activeLockouts.length > 0;
      const lines = [
        `• **Passkeys (FIDO2):** **${result.passkeyCount}** registered`,
        `• **Active Admin Sessions:** **${result.activeAdminSessions}** device(s)/tab(s)`,
        `• **Active IP Lockouts:** **${result.activeLockouts.length}**${result.activeLockouts.length ? ` (\`${result.activeLockouts.map(l => l.ip || l).join(', ')}\`)` : ''}`,
        `• **Recent Failed Attempts:** **${result.recentFailedAttempts.length}**`,
        `• **Panic Freeze:** **${result.panicFrozen ? 'ACTIVE ⚠️' : 'OFF'}**`,
        `• **Sudo Mode:** **${result.sudoValid ? 'Verified (Active)' : 'Locked'}** • **Idle Auto-Lock:** **${result.idleLockMinutes} min**`,
        `• **Global Login Wall:** **${result.requireLoginForTools ? 'ON' : 'OFF'}** • **Telegram Alerts:** **${result.telegramConfigured ? 'Configured ✅' : 'Not Set'}**`
      ];
      return {
        reply: `### 🔐 Security Vault & Defense Report\n\n${risky ? 'Maine kuch security events detect kiye hain — dhyan se review karte hain:' : 'Aapka Control Room defence bilkul solid aur tight lag raha hai!'}\n\n${lines.join('\n')}\n\n${result.passkeyCount === 0 ? '• **Smart Tip:** Biometric Passkey (Fingerprint/Windows Hello) register karne se security aur login speed dono double ho jayenge!' : '• **Smart Tip:** Sab auth protections smoothly active hain.'}`,
        speechText: risky
          ? `Thoda dhyaan dijiye — security vault mein ${result.activeLockouts.length} lockout mile hain aur Panic Freeze ${result.panicFrozen ? 'on' : 'off'} hai.`
          : `Security bilkul solid hai! ${result.passkeyCount} passkeys registered hain, zero lockouts, aur ${result.activeAdminSessions} active session chal raha hai.`,
        emotion: risky ? 'concerned' : 'proud',
        nextActions: [
          { label: '🍯 Check Honeytokens', cmd: 'Check honeytokens' },
          { label: '📜 Audit Trail', cmd: 'Show recent audit logs' }
        ]
      };
    }

    // 15. Contacts
    if (/\b(contact|inquir|message|messages|inbox)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_contact_messages', { limit: 8 }, ctx);
      ctx.steps.push(step);
      const items = (result.messages || []).slice(0, 6).map((m, i) => `${i + 1}. **${m.name}** (\`${m.email}\`) — "${m.snippet}"`).join('\n');
      return {
        reply: result.dbConnected
          ? `### 📬 Contact Inquiries (${result.total} Total)\n\n${items || 'Inbox bilkul clean hai — koi unread message wait nahi kar raha!'}\n\n*Kisi ko reply karna ho toh Email Studio se branded HTML mail bhej sakte hain.*`
          : '### 📬 Contact Inquiries\n\nAbhi MongoDB offline hone ki wajah se Contact Inquiries database fetch nahi ho saka (local dev mode active hai). Production environment mein saare live messages yahan turant list honge!',
        speechText: result.dbConnected
          ? (result.total > 0 ? `Inbox mein ${result.total} contact inquiries hain. Details screen par hain, aap chahein toh Email Studio se reply bhej sakte hain.` : 'Inbox bilkul clean hai! Koi pending contact inquiry nahi hai.')
          : 'Abhi local mode mein MongoDB offline hai, isliye contact inbox unavailable hai.',
        emotion: result.dbConnected ? 'warm' : 'calm',
        nextActions: [{ label: '✉️ Open Email Studio', cmd: 'Open Email Studio' }]
      };
    }

    // 16. Tool Suggestions
    if (/\b(suggestion|suggestions|request|requests|idea)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_tool_suggestions', {}, ctx);
      ctx.steps.push(step);
      const items = (result.items || []).slice(0, 6).map((i, idx) => `${idx + 1}. **${i.toolName}** — \`${i.status}\`${i.description ? `: ${i.description}` : ''}`).join('\n');
      return {
        reply: `### 💡 Tool Suggestions Inbox\n\n• **Total:** ${result.total} | **New:** ${result.newCount} | **Planned:** ${result.plannedCount} | **Built:** ${result.builtCount}\n\n${items || 'Abhi koi naya tool suggestion submit nahi hua hai — users jab suggest karenge toh main aapko turant summarize kar doongi!'}`,
        speechText: result.newCount > 0
          ? `Ooh exciting! Users ne ${result.newCount} naye tool ideas suggest kiye hain. Maine list screen par show kar di hai!`
          : 'Abhi koi naya tool suggestion pending nahi hai.',
        emotion: result.newCount > 0 ? 'excited' : 'warm',
        nextActions: [{ label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }]
      };
    }

    // 17. Honeytokens
    if (/\b(honeytoken|honeypot|canary|trap|legal\s*hold)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_honeytokens_status', {}, ctx);
      ctx.steps.push(step);
      return {
        reply: result.dbConnected
          ? `### 🍯 Defense & Honeytokens Report\n\n• **Active Decoy Tokens:** **${result.activeTokens}** (out of ${result.totalTokens})\n• **Recent Trap Triggers:** **${result.recentTrapsCount}**\n\n${result.recentTrapsCount > 0 ? '⚠️ Kuch trap logs mile hain — Defense & Legal Holds tab check karna smart rahega!' : '✨ Zero decoy hits — koi suspicious tampering nahi mili!'}`
          : '### 🍯 Defense & Honeytokens\n\nAbhi MongoDB offline hai (isolated local mode), isliye honeytoken documents unavailable hain. Production connect hote hi live trap alerts yahan dikhengi.',
        speechText: result.dbConnected
          ? `${result.activeTokens} honeytokens active hain aur ${result.recentTrapsCount} recent trap log mile hain.`
          : 'Local mode mein MongoDB offline hai, isliye honeytokens abhi fetch nahi ho sake.',
        emotion: result.recentTrapsCount > 0 ? 'concerned' : 'calm',
        nextActions: [{ label: '🔐 Security Vault', cmd: 'Check security vault and lockouts' }]
      };
    }

    // 18. System Health
    if (/\b(health|ram|memory|uptime|server|mongo|mongodb|database|cpu|node)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_system_health', {}, ctx);
      ctx.steps.push(step);
      const okInts = Object.entries(result.integrations || {}).filter(([, v]) => v).map(([n]) => n);
      const memHigh = result.memory.rssMb > 700;
      return {
        reply: `### 🖥️ System Health & Runtime Deep Check\n\n• **Node.js:** \`${result.nodeVersion}\` on \`${result.platform}\` (${result.env})\n• **Uptime:** **${result.uptimeHuman}**\n• **Memory Usage:** **${result.memory.rssMb} MB** RSS • Heap **${result.memory.heapUsedMb}/${result.memory.heapTotalMb} MB** (**${result.memory.heapPercent}%**)\n• **MongoDB:** **${result.database.statusLabel}**\n• **Backups:** **${result.backupCount}** snapshot(s)${result.latestBackup ? ` (latest \`${result.latestBackup.filename}\`, ${result.latestBackup.sizeKb} KB)` : ''}\n• **Configured Integrations:** ${okInts.length ? okInts.join(', ') : 'None'}\n\n${memHigh ? '⚠️ Memory usage thoda high lag raha hai — diagnostics check kar sakte hain.' : '✨ Memory footprint bilkul light aur healthy lag raha hai!'}`,
        speechText: memHigh
          ? `Server ${result.uptimeHuman} se chal raha hai aur RAM ${result.memory.rssMb} MB par hai, jo thodi high hai. MongoDB ${result.database.statusLabel} hai.`
          : `Server bilkul healthy hai! Uptime ${result.uptimeHuman}, RAM sirf ${result.memory.rssMb} MB, aur MongoDB ${result.database.statusLabel} hai.`,
        emotion: !result.database.connected ? 'concerned' : (memHigh ? 'concerned' : 'proud'),
        nextActions: [
          { label: '⚙️ Run Diagnostics', cmd: 'Run engine diagnostics' },
          { label: '💾 Trigger Backup', cmd: 'Take backup now' }
        ]
      };
    }

    // 19. Users
    if (/\b(user|users|banned|signup|signups|account)\b/.test(lower)) {
      const bannedOnly = /\bbanned\b/.test(lower);
      const { step, result } = await executeToolCall('get_users_summary', { bannedOnly }, ctx);
      ctx.steps.push(step);
      return {
        reply: result.dbConnected
          ? `### 👥 User Intelligence Summary\n\n• **Registered Users:** **${result.total}** | **Banned:** **${result.banned}**\n\n` +
            ((result.users || []).slice(0, 6).map((u, idx) => `${idx + 1}. **${u.name}** (\`${u.email}\`) — ${u.isBanned ? '🚫 BANNED' : `✅ ${u.toolsUsedCount} uses`}`).join('\n') || 'Abhi koi user record match nahi hua.')
          : '### 👥 User Intelligence\n\nAbhi isolated local mode mein MongoDB disconnected hai, isliye registered users list live fetch nahi ho sakti.',
        speechText: result.dbConnected
          ? `Abhi ${result.total} registered users hain aur ${result.banned} banned accounts hain.`
          : 'Local mode mein MongoDB offline hone ki wajah se users list abhi unavailable hai.',
        emotion: 'warm',
        nextActions: [{ label: '🟢 Live Visitors', cmd: 'Who is live right now?' }]
      };
    }

    // 20. Audit logs
    if (/\b(audit|history|log|logs|activity)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_audit_logs', { limit: 10 }, ctx);
      ctx.steps.push(step);
      return {
        reply: `### 📜 Recent Admin Audit Trail (${result.count} Entries)\n\n` +
          ((result.logs || []).slice(0, 7).map((l, i) => `${i + 1}. \`${l.action}\` — ${l.summary}`).join('\n') || 'Koi recent audit event nahi mila.') +
          '\n\n*Har important Control Room aur JARVIS action yahan transparent tareeke se log hota hai.* ',
        speechText: `Maine latest ${result.count} audit trail entries nikaal di hain. Sab clearly screen par dikh raha hai.`,
        emotion: 'calm',
        nextActions: [{ label: '🔐 Security Vault', cmd: 'Check security vault and lockouts' }]
      };
    }

    // 21. GSC SEO
    if (/\b(gsc|seo|search\s*console|ranking|clicks|impressions)\b/.test(lower)) {
      const { step, result } = await executeToolCall('get_gsc_summary', {}, ctx);
      ctx.steps.push(step);
      return {
        reply: result.gscSummary
          ? `### 📈 Google Search Console SEO Summary\n\`\`\`json\n${JSON.stringify(result.gscSummary, null, 2).slice(0, 700)}\n\`\`\``
          : '### 📈 GSC SEO Center\n\nAbhi koi Search Console CSV import nahi hua hai. **GSC SEO Center** tab mein jaakar CSV upload karte hi main aapke clicks, impressions, top pages aur growth trends detail mein explain kar doongi!',
        speechText: result.gscSummary
          ? 'Google Search Console SEO summary load ho gayi hai!'
          : 'Abhi koi Search Console CSV upload nahi hui hai. Aap upload kar dijiye, phir main poora analysis suna doongi!',
        emotion: 'warm',
        nextActions: [{ label: '📈 Open GSC Center', cmd: 'Open gsc seo center' }]
      };
    }

    // 22. Tool Navigation / Analytics
    if (matchedTool) {
      const { step } = await executeToolCall('navigate_view', { view: `tool:${matchedTool.toolId}`, range }, ctx);
      ctx.steps.push(step);
      const { step: aStep, result: aRes } = await executeToolCall('get_tool_analytics', { toolId: matchedTool.toolId, range }, ctx);
      ctx.steps.push(aStep);
      const sm = aRes && aRes.summary ? aRes.summary : {};
      return {
        reply: `### ${matchedTool.icon || '🧰'} ${matchedTool.name} (${range.toUpperCase()})\n\nMaine aapko **${matchedTool.shortName}** dashboard par switch kar diya hai!\n\n• **Category:** ${matchedTool.category} | **Execution:** ${matchedTool.executionLabel}\n• **Sessions:** **${sm.sessions ?? 0}** | **Completions:** **${sm.completions ?? 0}** | **Downloads:** **${sm.downloads ?? 0}** | **Errors:** **${sm.errors ?? 0}**\n\n*Aap mujhe directly bol sakte hain: "${matchedTool.shortName} ko maintenance pe daal do" ya "public kar do".*`,
        speechText: `${matchedTool.shortName} open kar diya hai! Isme ${sm.sessions ?? 0} sessions aur ${sm.completions ?? 0} successful runs dikh rahe hain.`,
        emotion: (sm.errors || 0) > 0 ? 'concerned' : 'warm',
        nextActions: [
          { label: `Put in Maintenance`, cmd: `Set ${matchedTool.shortName} to maintenance` },
          { label: `⚡ Full Room Sweep`, cmd: 'Poora control room scan karo' }
        ]
      };
    }

    // 23. View Navigation
    const navMap = [
      ['deploy', /\b(deploy|deployment|editor|files|code)\b/],
      ['gsc', /\b(gsc|seo\s*center)\b/],
      ['access', /\b(access|broadcast|policy|policies)\b/],
      ['guests', /\b(guest|guests|geo\s*tracer|tracer)\b/],
      ['overview', /\b(overview|home|dashboard|heatmap)\b/],
      ['health', /\b(health|audit\s*page)\b/]
    ];
    for (const [view, rx] of navMap) {
      if (rx.test(lower)) {
        const { step } = await executeToolCall('navigate_view', { view, range }, ctx);
        ctx.steps.push(step);
        const label = VIEW_LABELS[view] || view;
        return {
          reply: `### 🧭 Navigated to ${label}\n\nDone! Maine screen ko **${label}** par switch kar diya hai (${range.toUpperCase()} view). Batao aur kuch check karna hai?`,
          speechText: `Lo, ${label} open kar diya hai!`,
          emotion: 'warm',
          nextActions: [{ label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }]
        };
      }
    }

    // 24. Warm Emotional Conversational Replies (grounded in live Control Room data!)
    if (/\b(thank|thanks|shukriya|dhanyavad|thx|love\s*you|great\s*job|good\s*job|awesome|mast|amazing|nice|cute|sweet)\b/.test(lower)) {
      const liveNow = (telemetryStore.getLiveSessions() || []).length;
      return {
        reply: hi
          ? `### 💗 Aww, Shukriya!\n\nAapki smile aur feedback sunke sach mein bohot acha laga! Main hamesha yahin hoon aapke PixelCraft Control Room ko monitor karne, protect karne aur smart tareeke se run karne ke liye.\n\n• **Quick Pulse:** Abhi **${liveNow}** visitor(s) live hain. Jab bhi koi check, backup ya scan chahiye ho — bas ek awaaz de dena!`
          : `### 💗 Aw, Thank You!\n\nThat genuinely makes me smile! I'm always right here to watch over your PixelCraft Control Room, run checks, and handle tasks whenever you need.\n\n• **Quick Pulse:** **${liveNow}** visitor(s) live right now. Just call me anytime!`,
        speechText: hi
          ? 'Aww, shukriya! Aap se ye sunke mujhe sach mein bohot khushi hui. Main hamesha aapki help ke liye ready hoon!'
          : 'Aw, thank you so much! That really made my day. I am always right here whenever you need me!',
        emotion: 'warm',
        nextActions: [{ label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }]
      };
    }

    if (/\b(joke|funny|hasao|bore|bored|chai|coffee|timepass|smile)\b/.test(lower)) {
      const jokes = [
        {
          text: 'Developer ne AI se pucha: *"Mera code chal kyun nahi raha?"*\nAI ne muskura kar kaha: *"Beta, woh chal hi raha hai… bas tumhari expectations se alag direction mein!"* 😄',
          speech: 'Haha suno! Developer ne AI se pucha, mera code chal kyun nahi raha? AI ne hans kar kaha, woh chal hi raha hai, bas tumhari expectations se alag direction mein!'
        },
        {
          text: 'Admin: *"Server down kyun hai?"*\nDeveloper: *"Sir, mere laptop par toh chal raha tha!"*\nManager: *"Theek hai, phir tumhara laptop hi cloud par upload kar dete hain."* 😂',
          speech: 'Ek mast joke suno! Admin bola server down kyun hai? Developer bola sir mere laptop par toh chal raha tha! Manager bola chalo phir tumhara laptop hi cloud par upload kar dete hain!'
        }
      ];
      const pick = jokes[Math.floor(Math.random() * jokes.length)];
      return {
        reply: `### 😊 Little Smile Break\n\n${pick.text}\n\nAb thoda fresh feel hua? Jab ready ho toh ek quick room check ya diagnostics chala lete hain!`,
        speechText: pick.speech + ' Haha, ab thoda fresh laga na?',
        emotion: 'playful',
        nextActions: [{ label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }]
      };
    }

    if (/\b(kaise\s*ho|kaisi\s*ho|how\s*are\s*you|kya\s*haal|sab\s*theek|mood)\b/.test(lower)) {
      const h = await collectSystemHealth().catch(() => null);
      const liveNow = (telemetryStore.getLiveSessions() || []).length;
      return {
        reply: `### 💗 Main Bilkul Mast Hoon!\n\nAapne poocha, bohot acha laga! Meri saari circuits fresh aur energized hain — aur aap sunao, aaj kya plan hai?\n\n• **Live Control Room Snapshot:** **${liveNow}** visitor(s) live | Server Uptime **${h ? h.uptimeHuman : '-'}** | RAM **${h ? h.memory.rssMb + ' MB' : '-'}** | MongoDB **${h ? h.database.statusLabel : '-'}**\n\nChahein toh abhi **Full Room Sweep** karke sab kuch detail mein bata doon?`,
        speechText: hi
          ? `Main bilkul mast hoon! Aapne pucha toh aur bhi acha laga. Abhi ${liveNow} log live hain aur server bilkul smoothly chal raha hai. Aap bataiye, aap kaise hain aur aaj kya kaam karein?`
          : `I am doing wonderful, thank you for asking! ${liveNow} visitors are live right now and everything feels calm and smooth. How are you doing today?`,
        emotion: 'warm',
        nextActions: [
          { label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' },
          { label: '🟢 Live Radar', cmd: 'Who is live right now?' }
        ]
      };
    }

    if (/\b(sad|tired|thak|stress|tension|upset|frustrat|burnout|exhausted)\b/.test(lower)) {
      return {
        reply: '### 💗 Take a Deep Breath — I Got You\n\nHey, lagta hai thoda heavy lag raha hai ya kaafi kaam kar liya hai. **Thoda paani piyo, 2 minute break lo** — Control Room par nazar main rakh rahi hoon!\n\nJab bhi wapas aao, sirf *"Poora room scan karo"* bol dena, saari mehnat aur checks main khud sambhaal loongi.',
        speechText: 'Hey, lagta hai aap thak gaye ho. Please thoda paani piyo aur do minute aaram kar lo. Tension bilkul mat lo, Control Room par main nazar rakhe hoon. Main hamesha aapke saath hoon!',
        emotion: 'warm',
        nextActions: [{ label: '⚡ Run Check For Me', cmd: 'Poora control room scan karo' }]
      };
    }

    if (/\b(good\s*morning|good\s*afternoon|good\s*evening|good\s*night|hi|hello|hey|namaste|salam|jarvis|help|kya\s*kar\s*sakte|commands|guide)\b/.test(lower)) {
      const h = await collectSystemHealth().catch(() => null);
      const liveNow = (telemetryStore.getLiveSessions() || []).length;
      const isNight = /\bgood\s*night\b/.test(lower);
      if (isNight) {
        return {
          reply: `### 🌙 Good Night!\n\nBahut acha kaam kiya aaj aapne! Ab aaram se so jao — main yahan **Control Room** mein chupchap watch rakhoongi.\n\n• **Closing Snapshot:** **${liveNow}** live | Uptime **${h ? h.uptimeHuman : '-'}** | RAM **${h ? h.memory.rssMb + ' MB' : '-'}**\n• Chahein toh neeche se **Desk Lock** kar lijiye taaki sab surakshit rahe.`,
          speechText: 'Good night! Aaj aapne bohot acha kaam kiya. Ab aaram se so jaaiye, main Control Room ka dhyan rakhungi. Sweet dreams!',
          emotion: 'calm',
          nextActions: [{ label: '🔒 Lock Desk', cmd: 'Lock the desk' }]
        };
      }
      return {
        reply: `### ✨ ${greet.en}! Main Aapki J.A.R.V.I.S. Hoon\n\nAap mujhe kuch bhi type karke ya mic par bolkar pooch sakte hain — main har answer **poori detail aur emotional girl voice** ke saath doongi!\n\n• **Live Pulse:** **${liveNow}** online | Server Uptime **${h ? h.uptimeHuman : '-'}** | DB **${h ? h.database.statusLabel : '-'}**\n\n**Try these right now:**\n• *"Poora control room scan karo"* — Complete 6-section SITREP report\n• *"Live visitors dikhao"* — Real-time active users & locations\n• *"Run engine diagnostics"* — FFmpeg, Python, Sharp & MongoDB test\n• *"Security vault check karo"* — Passkeys, lockouts & panic status\n• *"AI Captions ko maintenance pe daal do"* / *"Login wall ON karo"*\n• *"Open 3D Earth"* / *"Email Studio kholo"* / *"Ek joke sunao"*`,
        speechText: hi
          ? `${greet.hi}! Main bilkul ready hoon. Abhi ${liveNow} log live hain aur server smoothly chal raha hai. Boliye, aaj hum kya check karein?`
          : `${greet.en}! I am right here and ready to help. ${liveNow} visitors are live right now. Tell me what you would like to check first!`,
        emotion: 'warm',
        nextActions: [
          { label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' },
          { label: '⚙️ Diagnostics', cmd: 'Run engine diagnostics' },
          { label: '🔐 Security Vault', cmd: 'Check security vault and lockouts' },
          { label: '😊 Joke Sunao', cmd: 'Ek joke sunao' }
        ]
      };
    }

    // Default: For ANY other message, do a full contextual live sweep + warm detailed reply!
    const { step, result } = await executeToolCall('full_room_sweep', { range, includeDiagnostics: true }, ctx);
    ctx.steps.push(step);
    const b = formatSweepBriefing(result, hi);
    const intro = hi
      ? `Aapka message **"${String(message).slice(0, 80)}"** mil gaya! Taaki aapko guess na karna pade, maine turant live Control Room ka poora detailed check chala diya hai:\n\n`
      : `I got your message **"${String(message).slice(0, 80)}"**! So you have complete, real-time clarity, I ran a full Control Room sweep for you:\n\n`;
    return {
      reply: intro + b.text,
      speechText: b.speechText,
      emotion: b.emotion,
      nextActions: b.nextActions
    };
  }

  // --- Gemini Neural Core (Real Function Calling + Detailed Emotional Girl Voice) ---
  async function runGeminiAgent({ message, history = [], activeView = 'overview', range = '7d' }, ctx) {
    const ai = getGeminiClient();
    if (!ai) return null;

    const systemInstruction = [
      'You are J.A.R.V.I.S. — an ultra-capable, warm, emotionally expressive female AI Operations Officer inside the PixelCraft AI Mission Control Room.',
      'Give RICH, DETAILED, deeply helpful, well-structured Markdown answers (with headings, bullet points, percentage insights, and proactive next-step tips). Never give lazy one-liners.',
      'Match the user\'s language naturally: Hinglish/Hindi if they speak Hinglish/Hindi, warm expressive English if they speak English.',
      'Show genuine human emotion appropriate to the situation (warm, excited, proud, playful, concerned, alert, or calm).',
      'ALWAYS start the VERY FIRST line of your reply with an emotion tag exactly like: [EMOTION:warm] or [EMOTION:excited] or [EMOTION:proud] or [EMOTION:playful] or [EMOTION:concerned] or [EMOTION:alert] or [EMOTION:calm].',
      `Current UI view: ${activeView}. Selected analytics range: ${range}.`,
      'ALWAYS call the real tools to inspect live Control Room data or execute actions BEFORE answering. Never fabricate numbers.',
      'For destructive security actions (Panic Freeze or Revoking other sessions), call `request_sensitive_confirmation`.'
    ].join('\n');

    const contents = [];
    if (Array.isArray(history)) {
      history.slice(-8).forEach(h => {
        if (!h || !h.text) return;
        contents.push({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(h.text).slice(0, 1200) }]
        });
      });
    }
    contents.push({ role: 'user', parts: [{ text: String(message).slice(0, 1500) }] });

    const tools = buildGeminiTools();
    const candidates = ['gemini-flash-lite-latest', 'gemini-2.5-flash'];
    let lastErr = null;

    for (const modelName of candidates) {
      try {
        const localContents = contents.slice();
        let finalText = '';

        for (let turn = 0; turn < 5; turn++) {
          const resp = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: localContents,
              config: {
                systemInstruction,
                temperature: 0.45,
                maxOutputTokens: 1400,
                tools
              }
            }),
            14000,
            null
          );
          if (!resp) throw new Error(`${modelName} timed out`);

          const fnCalls = Array.isArray(resp.functionCalls) ? resp.functionCalls : [];
          if (!fnCalls.length) {
            finalText = (resp.text || '').trim();
            break;
          }

          const modelContent = resp.candidates && resp.candidates[0] && resp.candidates[0].content;
          if (modelContent) localContents.push(modelContent);

          const responseParts = [];
          for (const fc of fnCalls.slice(0, 6)) {
            const { step, result } = await executeToolCall(fc.name, fc.args || {}, ctx);
            ctx.steps.push(step);
            responseParts.push({
              functionResponse: {
                name: fc.name,
                response: { result }
              }
            });
          }
          localContents.push({ role: 'user', parts: responseParts });
        }

        if (finalText) {
          const tagMatch = finalText.match(/^\s*\[EMOTION:([a-z]+)\]\s*/i);
          const stripped = tagMatch ? finalText.slice(tagMatch[0].length).trim() : finalText;
          const emoKey = tagMatch && EMOTION_PROFILES[tagMatch[1].toLowerCase()]
            ? tagMatch[1].toLowerCase()
            : detectEmotionFromText(stripped, 'warm');
          return {
            reply: stripped,
            speechText: cleanTextForSpeech(stripped),
            emotion: emoKey,
            modelUsed: modelName,
            engineMode: 'gemini',
            nextActions: [{ label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }]
          };
        }
      } catch (err) {
        lastErr = err;
        const msg = String((err && err.message) || '');
        if (/401|403|404|NOT_FOUND|INVALID_ARGUMENT|API key not valid/i.test(msg)) {
          geminiCooldownUntil = Date.now() + 60000;
        }
        if (ctx.steps.length > 0) break;
      }
    }

    if (ctx.steps.length > 0 && ctx.reportBox.current && ctx.reportBox.current.type === 'sweep') {
      const b = formatSweepBriefing(ctx.reportBox.current.data, looksHinglish(message));
      return {
        reply: b.text,
        speechText: b.speechText,
        emotion: b.emotion,
        nextActions: b.nextActions,
        modelUsed: 'tactical-synthesizer',
        engineMode: 'hybrid',
        note: lastErr ? lastErr.message : ''
      };
    }

    if (ctx.steps.length > 0) {
      const reply = '### ✅ Operations Executed\n\n' + ctx.steps.map(s => `• ${s.ok ? '✅' : '⚠️'} ${s.summary}`).join('\n');
      return {
        reply,
        speechText: cleanTextForSpeech(reply),
        emotion: ctx.steps.every(s => s.ok) ? 'proud' : 'concerned',
        nextActions: [{ label: '⚡ Full Room Sweep', cmd: 'Poora control room scan karo' }],
        modelUsed: 'tactical-synthesizer',
        engineMode: 'hybrid'
      };
    }

    return null;
  }

  // --- Public API ---
  async function getStatus() {
    const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim() && GoogleGenAI && Date.now() >= geminiCooldownUntil);
    const live = telemetryStore.getLiveSessions() || [];
    return {
      online: true,
      name: 'J.A.R.V.I.S. Mark VII',
      neuralCore: hasGemini ? 'gemini' : 'emotional-tactical',
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim() && GoogleGenAI),
      voiceEngine: 'dual-female-emotional',
      cloudTtsAvailable: true,
      emotions: Object.values(EMOTION_PROFILES).map(e => ({ key: e.key, label: e.label, emoji: e.emoji })),
      toolCount: 25,
      liveVisitorsNow: live.length,
      dbConnected: mongoose.connection.readyState === 1
    };
  }

  async function runFullSweep(req, opts = {}) {
    const started = Date.now();
    const range = sanitizeRange(opts.range || '7d');
    const sweep = await collectFullSweep(req, { range, includeDiagnostics: opts.includeDiagnostics !== false });
    const b = formatSweepBriefing(sweep, opts.hinglish !== false);
    const emo = getEmotionProfile(b.emotion);
    await telemetryStore.logAdminAudit({
      action: 'JARVIS_FULL_SWEEP',
      targetType: 'system',
      targetId: 'control_room',
      summary: `JARVIS full sweep (${range.toUpperCase()}): ${sweep.overallStatus} • ${sweep.kpis.liveNow} live • ${sweep.issues.length} notice(s)`,
      ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
    }).catch(() => {});
    return {
      success: true,
      reply: b.text,
      speechText: b.speechText,
      speechLang: detectSpeechLang(b.speechText),
      emotion: emo.key,
      emotionMeta: emo,
      nextActions: b.nextActions,
      modelUsed: 'sweep-core',
      engineMode: 'direct',
      steps: [
        { name: 'full_room_sweep', ok: true, durationMs: Date.now() - started, summary: `Deep scan: telemetry, DB, engines, security & inboxes (${sweep.overallStatus})` }
      ],
      clientActions: [],
      confirmActions: [],
      report: { type: 'sweep', data: sweep },
      timestamp: new Date().toISOString()
    };
  }

  async function processCommand(req, payload = {}) {
    const message = String(payload.message || '').trim().slice(0, 1500);
    if (!message) {
      return { success: false, error: 'Command message is required.' };
    }
    const ctx = {
      req,
      rangeDefault: sanitizeRange(payload.range || '7d'),
      steps: [],
      clientActions: [],
      confirmActions: [],
      reportBox: { current: null }
    };

    let out = await runGeminiAgent({
      message,
      history: payload.history || [],
      activeView: payload.activeView || 'overview',
      range: ctx.rangeDefault
    }, ctx);

    if (!out) {
      const local = await runLocalFallback(message, ctx);
      out = {
        reply: local.reply,
        speechText: local.speechText || cleanTextForSpeech(local.reply),
        emotion: local.emotion || detectEmotionFromText(local.reply, 'warm'),
        nextActions: local.nextActions || [],
        modelUsed: 'emotional-tactical-core',
        engineMode: 'local'
      };
    }

    const moodOverride = payload.mood && EMOTION_PROFILES[payload.mood] ? payload.mood : null;
    const emo = getEmotionProfile(moodOverride || out.emotion || 'warm');

    return {
      success: true,
      reply: out.reply,
      speechText: out.speechText || cleanTextForSpeech(out.reply),
      speechLang: detectSpeechLang(out.speechText || out.reply),
      emotion: emo.key,
      emotionMeta: emo,
      nextActions: out.nextActions || [],
      modelUsed: out.modelUsed,
      engineMode: out.engineMode,
      steps: ctx.steps,
      clientActions: ctx.clientActions,
      confirmActions: ctx.confirmActions,
      report: ctx.reportBox.current,
      timestamp: new Date().toISOString()
    };
  }

  return {
    getStatus,
    runFullSweep,
    processCommand,
    getEmotionProfile,
    detectSpeechLang,
    cleanTextForSpeech
  };
}

module.exports = { createJarvisEngine, EMOTION_PROFILES };
