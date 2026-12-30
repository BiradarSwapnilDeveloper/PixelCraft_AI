const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const os = require('os');
const { exec, execFile } = require('child_process');
const telemetryStore = require('./telemetryStore');
const adminSecurityStore = require('./adminSecurityStore');
const telegramAlert = require('./telegramAlert');
const { generateRegistrationOptions, verifyRegistrationResponse } = require('@simplewebauthn/server');
const { TOOLS, BY_ID, resolveToolId } = require('./toolRegistry');
const phishingIntelEngine = require('./phishingIntelEngine');
const { buildBrandedAdminEmailHtml, validateAdminEmailInput } = require('./adminMailer');
const earthTelemetry = require('./earthTelemetry');
const { createJarvisEngine } = require('./jarvisEngine');
let googleTTS = null;
try { googleTTS = require('google-tts-api'); } catch (_) { googleTTS = null; }

function findBundledFfmpegCandidates() {
  const candidates = [];
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  candidates.push('ffmpeg');
  try {
    const ffmpegStatic = require('ffmpeg-static');
    if (ffmpegStatic) candidates.push(ffmpegStatic);
  } catch (_) {}
  if (process.platform === 'win32') {
    const pyRoot = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python');
    try {
      if (fs.existsSync(pyRoot)) {
        for (const dir of fs.readdirSync(pyRoot)) {
          const binDir = path.join(pyRoot, dir, 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries');
          if (fs.existsSync(binDir)) {
            for (const exe of fs.readdirSync(binDir)) {
              if (exe.endsWith('.exe') && exe.startsWith('ffmpeg')) {
                candidates.push(path.join(binDir, exe));
              }
            }
          }
        }
      }
    } catch (_) {}
  }
  return candidates;
}

function runFfmpegProbe(timeoutMs = 3500) {
  const candidates = findBundledFfmpegCandidates();
  return new Promise(resolve => {
    const start = Date.now();
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        return resolve({ ok: false, latencyMs: Date.now() - start, detail: 'FFmpeg not found in PATH or Python imageio_ffmpeg' });
      }
      const bin = candidates[idx++];
      execFile(bin, ['-version'], { timeout: timeoutMs }, (err, stdout, stderr) => {
        if (!err && (stdout || stderr)) {
          const first = String(stdout || stderr).split('\n')[0].trim().slice(0, 90);
          const src = bin === 'ffmpeg' ? 'PATH' : path.basename(bin);
          return resolve({ ok: true, latencyMs: Date.now() - start, detail: `${first} (${src})` });
        }
        tryNext();
      });
    };
    tryNext();
  });
}

function runExecCheck(cmd, timeoutMs = 4000) {
  return new Promise(resolve => {
    const start = Date.now();
    exec(cmd, { timeout: timeoutMs }, (err, stdout, stderr) => {
      const ms = Date.now() - start;
      if (err) {
        resolve({ ok: false, latencyMs: ms, detail: (stderr || err.message || 'Not available').split('\n')[0].slice(0, 140) });
      } else {
        resolve({ ok: true, latencyMs: ms, detail: (stdout || stderr || 'OK').split('\n')[0].slice(0, 140) });
      }
    });
  });
}

function parseCsvRows(csvText) {
  const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length < 2) return [];
  const splitLine = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]).map(h => h.toLowerCase());
  return lines.slice(1).map(line => {
    const vals = splitLine(line);
    const row = {};
    headers.forEach((h, idx) => { row[h] = vals[idx] || ''; });
    return row;
  });
}

function createControlRoomRouter(deps) {
  const {
    requireAdminSession,
    requireAdminSudo,
    User,
    Honeytoken,
    TrapLog,
    ToolSuggestion,
    runDailyBackup,
    sendTelegramAlert,
    isSafeDestinationUrl,
    getAdminLockouts,
    clearAdminLockout,
    dispatchAdminEmail,
    rootDir
  } = deps;

  const router = express.Router();
  router.use(requireAdminSession);
  const sudoCheck = typeof requireAdminSudo === 'function' ? requireAdminSudo : ((req, res, next) => next());

  // 1. Real-Time SSE Telemetry Stream
  router.get('/live-stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (res.flushHeaders) res.flushHeaders();
    telemetryStore.addSseClient(res);
  });

  // 2. Global Overview & Cross-Tool Matrix
  router.get('/overview', async (req, res) => {
    try {
      const range = ['24h', '7d', '30d', 'all'].includes(req.query.range) ? req.query.range : '7d';
      const data = await telemetryStore.computeOverviewAnalytics(range);
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Failed to compute overview analytics: ' + err.message });
    }
  });

  // 3. Live Active Radar (with cached IP Geo location)
  router.get('/live-radar', async (req, res) => {
    try {
      const liveSessions = telemetryStore.getLiveSessions();
      const needsGeo = loc => !loc || (!loc.isPrivate && !loc.masked && !(loc.city && (loc.region || loc.country)));
      const missingGeoIps = liveSessions.filter(s => needsGeo(s.location) && !s.ipMasked && s.ipAddress).map(s => s.ipAddress);
      const geoMap = missingGeoIps.length ? await telemetryStore.buildGeoMap(missingGeoIps) : new Map();
      const enriched = liveSessions.map(s => {
        const mapped = s.ipAddress ? (geoMap.get(s.ipAddress) || null) : null;
        const bestLoc = (mapped && mapped.city) ? mapped : (s.location || mapped);
        return Object.assign({}, s, { location: bestLoc });
      });
      const toolSessions = enriched.filter(s => !s.isSitePage);
      const websiteSessions = enriched.filter(s => s.isSitePage);
      res.json({
        success: true,
        timestamp: Date.now(),
        sessions: enriched,
        stats: {
          total: enriched.length,
          tools: toolSessions.length,
          website: websiteSessions.length
        }
      });
    } catch (err) {
      const fallback = telemetryStore.getLiveSessions();
      res.json({
        success: true,
        timestamp: Date.now(),
        sessions: fallback,
        stats: {
          total: fallback.length,
          tools: fallback.filter(s => !s.isSitePage).length,
          website: fallback.filter(s => s.isSitePage).length
        }
      });
    }
  });

  // 3b. On-demand IP Geolocation Lookup (Multi-Provider Consensus)
  router.get('/geo-lookup', async (req, res) => {
    try {
      const ip = String(req.query.ip || '').trim();
      if (!ip) return res.status(400).json({ error: 'ip query parameter required' });
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const location = await telemetryStore.resolveIpGeo(ip, { forceRefresh });
      res.json({ success: true, location });
    } catch (err) {
      res.status(500).json({ error: 'Geo lookup failed' });
    }
  });

  // 4. Dedicated Single-Tool Analytics
  router.get('/tools/:toolId/analytics', async (req, res) => {
    try {
      const range = ['24h', '7d', '30d', 'all'].includes(req.query.range) ? req.query.range : '7d';
      const data = await telemetryStore.computeToolAnalytics(req.params.toolId, range);
      if (!data) return res.status(404).json({ error: 'Unknown tool ID' });
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Failed to compute tool analytics: ' + err.message });
    }
  });

  // 5. Per-Tool Access Controls, Site Broadcast, Phishing Lists & Telegram Rules
  router.get('/tool-configs', async (req, res) => {
    try {
      const config = await telemetryStore.getConfig();
      res.json({ success: true, config, tools: TOOLS });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load control room configuration' });
    }
  });

  router.post('/tool-configs', async (req, res) => {
    try {
      const updated = await telemetryStore.updateConfig(req.body || {});
      await telemetryStore.logAdminAudit({
        action: 'UPDATE_CONFIG',
        targetType: 'config',
        targetId: 'global',
        summary: 'Updated Control Room policy / broadcast / security configuration',
        details: { keys: Object.keys(req.body || {}) },
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, config: updated });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update configuration' });
    }
  });

  // 6. User 360 Dossier, Meta & Force Logout
  router.get('/users/:id/dossier', async (req, res) => {
    try {
      const dossier = await telemetryStore.computeUserDossier(req.params.id);
      if (!dossier) return res.status(404).json({ error: 'User dossier not found or DB offline' });
      res.json({ success: true, ...dossier });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch user dossier' });
    }
  });

  router.post('/users/:id/meta', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'MongoDB not connected' });
      }
      const user = await User.findById(req.params.id);
      if (!user) return res.status(404).json({ error: 'User not found' });

      const { adminNotes, tags, restrictedTools, priorityTrace } = req.body || {};
      if (typeof adminNotes === 'string') user.adminNotes = adminNotes.slice(0, 2000);
      if (Array.isArray(tags)) user.tags = [...new Set(tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean))].slice(0, 15);
      if (Array.isArray(restrictedTools)) {
        user.restrictedTools = [...new Set(restrictedTools.map(t => resolveToolId(t)).filter(Boolean))];
      }
      if (priorityTrace !== undefined) user.priorityTrace = !!priorityTrace;

      await user.save();
      await telemetryStore.logAdminAudit({
        action: 'UPDATE_USER_META',
        targetType: 'user',
        targetId: user.email,
        summary: `Updated metadata/restrictions for ${user.email}`,
        details: { tags: user.tags, restrictedTools: user.restrictedTools, priorityTrace: user.priorityTrace },
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, user });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update user metadata' });
    }
  });

  router.post('/users/:id/force-logout', async (req, res) => {
    try {
      const targetUserId = String(req.params.id || '');
      if (!/^[a-fA-F0-9]{24}$/.test(targetUserId)) {
        return res.status(400).json({ error: 'Invalid user ID' });
      }

      let destroyedCount = 0;
      // 1. Purge from MongoDB sessions collection if present
      if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
        try {
          const sessionsCol = mongoose.connection.db.collection('sessions');
          const result = await sessionsCol.deleteMany({ session: { $regex: targetUserId } });
          destroyedCount += result.deletedCount || 0;
        } catch (e) { }
      }

      // 2. Purge from express-session MemoryStore if active
      if (req.sessionStore && typeof req.sessionStore.all === 'function') {
        await new Promise(resolve => {
          req.sessionStore.all((err, sessionsObj) => {
            if (!err && sessionsObj) {
              const entries = Object.entries(sessionsObj);
              let pending = entries.length;
              if (pending === 0) return resolve();
              entries.forEach(([sid, sess]) => {
                const passportUser = sess && sess.passport && sess.passport.user;
                if (passportUser && String(passportUser) === targetUserId) {
                  req.sessionStore.destroy(sid, () => {
                    destroyedCount++;
                    if (--pending === 0) resolve();
                  });
                } else {
                  if (--pending === 0) resolve();
                }
              });
            } else {
              resolve();
            }
          });
        });
      }

      await telemetryStore.logAdminAudit({
        action: 'FORCE_LOGOUT_USER',
        targetType: 'user',
        targetId: targetUserId,
        summary: `Forced session termination (${destroyedCount} sessions purged)`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });

      res.json({ success: true, destroyedCount, message: `Terminated ${destroyedCount} active session(s).` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to terminate user sessions' });
    }
  });

  // 7. PDF-to-Link Live Vault Manager
  router.get('/pdfs', async (req, res) => {
    try {
      const pdfDir = path.join(rootDir, 'public', 'uploads', 'pdf');
      if (!fs.existsSync(pdfDir)) return res.json({ success: true, files: [] });
      const entries = await fs.promises.readdir(pdfDir);
      const maxAgeMs = 24 * 60 * 60 * 1000;
      const now = Date.now();
      const files = [];
      for (const file of entries) {
        if (!file.endsWith('.pdf')) continue;
        const stats = await fs.promises.stat(path.join(pdfDir, file));
        const id = file.replace(/\.pdf$/, '');
        const ageMs = now - stats.mtimeMs;
        const remainingMs = Math.max(0, maxAgeMs - ageMs);
        files.push({
          id,
          filename: file,
          sizeBytes: stats.size,
          createdAt: new Date(stats.mtimeMs).toISOString(),
          expiresAt: new Date(stats.mtimeMs + maxAgeMs).toISOString(),
          remainingMinutes: Math.round(remainingMs / 60000),
          viewerPath: `/p/${id}`
        });
      }
      files.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      res.json({ success: true, files });
    } catch (err) {
      res.status(500).json({ error: 'Failed to list stored PDFs' });
    }
  });

  router.post('/pdfs/delete', async (req, res) => {
    try {
      const id = String((req.body && req.body.id) || '').trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return res.status(400).json({ error: 'Invalid PDF ID format' });
      }
      const target = path.join(rootDir, 'public', 'uploads', 'pdf', `${id}.pdf`);
      if (!fs.existsSync(target)) {
        return res.status(404).json({ error: 'PDF file not found or already purged' });
      }
      await fs.promises.unlink(target);
      await telemetryStore.logAdminAudit({
        action: 'FORCE_DELETE_PDF',
        targetType: 'pdf',
        targetId: id,
        summary: `Force-revoked hosted PDF /p/${id}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, message: `PDF /p/${id} permanently deleted.` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete PDF' });
    }
  });

  // 8. Admin Phishing Scanner Sandbox Test
  router.post('/phishing/test', async (req, res) => {
    try {
      const rawUrl = String((req.body && req.body.url) || '').trim();
      if (!rawUrl) return res.status(400).json({ error: 'URL is required' });
      const cfg = await telemetryStore.getConfig();
      const report = await phishingIntelEngine.scanUrl(rawUrl, { cfg, mode: 'deep', skipAi: true });
      res.json({
        success: true,
        domain: report.domain,
        finalUrl: report.finalUrl,
        riskScore: report.riskScore,
        verdict: report.verdict,
        heuristics: report.heuristics,
        signals: report.signals
      });
    } catch (err) {
      res.status(400).json({ error: err.message || 'Invalid URL format' });
    }
  });

  // 9. Honeytoken Generator & Manager
  router.get('/honeytokens', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.json({ success: true, dbConnected: false, tokens: [], recentTraps: [] });
      }
      const [tokens, recentTraps] = await Promise.all([
        Honeytoken.find({}).sort({ createdAt: -1 }).lean(),
        TrapLog.find({}).sort({ timestamp: -1 }).limit(30).lean()
      ]);
      res.json({ success: true, dbConnected: true, tokens, recentTraps });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load honeytokens' });
    }
  });

  router.post('/honeytokens', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'MongoDB not connected' });
      }
      const desc = String((req.body && req.body.description) || '').trim().slice(0, 200);
      if (desc.length < 3) return res.status(400).json({ error: 'Description must be at least 3 characters.' });
      const prefix = String((req.body && req.body.prefix) || 'pk_canary').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'pk_canary';
      const tokenValue = `${prefix}_${crypto.randomBytes(16).toString('hex')}`;
      const doc = await Honeytoken.create({ tokenValue, description: desc, isActive: true });
      await telemetryStore.logAdminAudit({
        action: 'CREATE_HONEYTOKEN',
        targetType: 'honeytoken',
        targetId: String(doc._id),
        summary: `Generated decoy honeytoken: ${desc}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, token: doc });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create honeytoken' });
    }
  });

  router.post('/honeytokens/toggle', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB not connected' });
      const { id, isActive } = req.body || {};
      if (!/^[a-fA-F0-9]{24}$/.test(String(id || ''))) return res.status(400).json({ error: 'Invalid honeytoken ID' });
      const doc = await Honeytoken.findByIdAndUpdate(id, { isActive: !!isActive }, { new: true });
      if (!doc) return res.status(404).json({ error: 'Honeytoken not found' });
      await telemetryStore.logAdminAudit({
        action: 'TOGGLE_HONEYTOKEN',
        targetType: 'honeytoken',
        targetId: String(doc._id),
        summary: `${doc.isActive ? 'Activated' : 'Deactivated'} honeytoken (${doc.description})`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, token: doc });
    } catch (err) {
      res.status(500).json({ error: 'Failed to toggle honeytoken' });
    }
  });

  // 10. Tool Suggestions Inbox
  router.get('/suggestions', async (req, res) => {
    try {
      let items = [];
      if (mongoose.connection.readyState === 1) {
        items = await ToolSuggestion.find({}).sort({ createdAt: -1 }).limit(200).lean();
      } else {
        const jsonPath = path.join(rootDir, 'data', 'tool_requests.json');
        if (fs.existsSync(jsonPath)) {
          items = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).reverse();
        }
      }
      res.json({ success: true, suggestions: items });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch tool suggestions' });
    }
  });

  router.post('/suggestions/update', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB required for updating suggestions' });
      const { id, status, adminNote } = req.body || {};
      if (!/^[a-fA-F0-9]{24}$/.test(String(id || ''))) return res.status(400).json({ error: 'Invalid suggestion ID' });
      const allowed = ['new', 'planned', 'built', 'archived'];
      const update = {};
      if (allowed.includes(status)) update.status = status;
      if (typeof adminNote === 'string') update.adminNote = adminNote.slice(0, 1000);
      const doc = await ToolSuggestion.findByIdAndUpdate(id, update, { new: true });
      if (!doc) return res.status(404).json({ error: 'Suggestion not found' });
      await telemetryStore.logAdminAudit({
        action: 'UPDATE_SUGGESTION',
        targetType: 'suggestion',
        targetId: String(doc._id),
        summary: `Updated tool suggestion "${doc.toolName}" -> ${doc.status}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, suggestion: doc });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update suggestion' });
    }
  });

  router.post('/suggestions/delete', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB required' });
      const { id } = req.body || {};
      if (!/^[a-fA-F0-9]{24}$/.test(String(id || ''))) return res.status(400).json({ error: 'Invalid suggestion ID' });
      const doc = await ToolSuggestion.findByIdAndDelete(id);
      if (!doc) return res.status(404).json({ error: 'Suggestion not found' });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete suggestion' });
    }
  });

  // 11. System Health, Native Engine Diagnostics & Backups
  router.get('/system-health', async (req, res) => {
    try {
      const mem = process.memoryUsage();
      const backupDir = path.join(rootDir, 'backups');
      let backups = [];
      if (fs.existsSync(backupDir)) {
        const files = await fs.promises.readdir(backupDir);
        for (const f of files.filter(x => x.endsWith('.json')).sort().reverse()) {
          const st = await fs.promises.stat(path.join(backupDir, f));
          backups.push({
            filename: f,
            sizeKb: Math.round(st.size / 1024),
            modifiedAt: new Date(st.mtimeMs).toISOString()
          });
        }
      }
      const tgStatus = await telegramAlert.getTelegramStatus().catch(() => ({ configured: false }));
      res.json({
        success: true,
        runtime: {
          nodeVersion: process.version,
          platform: process.platform,
          uptimeSeconds: Math.round(process.uptime()),
          env: process.env.NODE_ENV || 'development',
          memory: {
            rssMb: Math.round(mem.rss / 1048576),
            heapUsedMb: Math.round(mem.heapUsed / 1048576),
            heapTotalMb: Math.round(mem.heapTotal / 1048576)
          }
        },
        database: {
          readyState: mongoose.connection.readyState,
          statusLabel: ['Disconnected', 'Connected', 'Connecting', 'Disconnecting'][mongoose.connection.readyState] || 'Unknown'
        },
        integrations: {
          googleOAuth: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
          groqApi: Boolean(process.env.GROQ_API_KEY),
          huggingFaceApi: Boolean(process.env.HF_API_KEY),
          geminiApi: Boolean(process.env.GEMINI_API_KEY),
          telegramAlerts: Boolean(tgStatus && tgStatus.configured),
          sealSecretCustom: Boolean(process.env.SEAL_SECRET && process.env.SEAL_SECRET !== 'Pixelcraft_Sanitizer_V1')
        },
        backups
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to inspect system health' });
    }
  });

  router.post('/run-diagnostics', async (req, res) => {
    try {
      const [ffmpegRes, pythonRes, python3Res] = await Promise.all([
        runFfmpegProbe(3500),
        runExecCheck('python --version'),
        runExecCheck('python3 --version')
      ]);
      const pyActive = pythonRes.ok ? pythonRes : python3Res;

      let sharpOk = false;
      try {
        const sharp = require('sharp');
        sharpOk = !!(sharp && sharp.versions);
      } catch (e) { sharpOk = false; }

      const wctseExists = fs.existsSync(path.join(rootDir, 'utils', 'wctse', 'wctse_engine.py'));
      const avrExists = fs.existsSync(path.join(rootDir, 'utils', 'avr_shield', 'avr_engine.py'));

      await telemetryStore.logAdminAudit({
        action: 'RUN_ENGINE_DIAGNOSTICS',
        targetType: 'system',
        targetId: 'engines',
        summary: `Diagnostics executed (FFmpeg: ${ffmpegRes.ok}, Python: ${pyActive.ok}, Sharp: ${sharpOk})`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });

      res.json({
        success: true,
        checks: {
          ffmpeg: ffmpegRes,
          python: pyActive,
          sharp: { ok: sharpOk, detail: sharpOk ? 'Sharp native imaging module loaded' : 'Sharp missing' },
          wctseEngine: { ok: wctseExists && pyActive.ok, detail: wctseExists ? 'utils/wctse/wctse_engine.py ready' : 'Missing' },
          avrShieldEngine: { ok: avrExists && pyActive.ok, detail: avrExists ? 'utils/avr_shield/avr_engine.py ready' : 'Missing' },
          mongodb: { ok: mongoose.connection.readyState === 1, detail: mongoose.connection.readyState === 1 ? 'Connected' : 'Offline / Fallback active' }
        }
      });
    } catch (err) {
      res.status(500).json({ error: 'Diagnostics execution failed' });
    }
  });

  router.post('/backups/trigger', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'MongoDB is disconnected; backup skipped.' });
      }
      await runDailyBackup();
      await telemetryStore.logAdminAudit({
        action: 'MANUAL_BACKUP_TRIGGER',
        targetType: 'backup',
        targetId: new Date().toISOString().slice(0, 10),
        summary: 'Manually triggered MongoDB snapshot backup',
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, message: 'Database snapshot completed.' });
    } catch (err) {
      res.status(500).json({ error: 'Backup failed: ' + err.message });
    }
  });

  router.get('/backups/download/:filename', sudoCheck, (req, res) => {
    try {
      const fn = String(req.params.filename || '').trim();
      if (!/^[a-zA-Z0-9._-]+\.json$/.test(fn)) {
        return res.status(400).json({ error: 'Invalid backup filename' });
      }
      const backupDir = path.join(rootDir, 'backups');
      const target = path.resolve(backupDir, fn);
      if (!target.startsWith(path.resolve(backupDir) + path.sep) || !fs.existsSync(target)) {
        return res.status(404).json({ error: 'Backup file not found' });
      }
      res.download(target, fn);
    } catch (err) {
      res.status(500).json({ error: 'Failed to download backup' });
    }
  });

  // 12. GSC CSV Importer
  router.get('/gsc/summary', async (req, res) => {
    const cfg = await telemetryStore.getConfig();
    res.json({ success: true, gscSummary: cfg.gscSummary || null });
  });

  router.post('/gsc/import', async (req, res) => {
    try {
      const { type, csvText, label } = req.body || {};
      if (!csvText || typeof csvText !== 'string') {
        return res.status(400).json({ error: 'CSV content is required' });
      }
      const rows = parseCsvRows(csvText);
      if (rows.length === 0) {
        return res.status(400).json({ error: 'Could not parse CSV rows. Ensure header + rows exist.' });
      }

      const cfg = await telemetryStore.getConfig();
      const current = cfg.gscSummary || { totals: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 }, pages: [], topQueries: [] };

      const num = (v) => parseFloat(String(v || '0').replace(/[%,]/g, '')) || 0;

      if (type === 'pages' || rows[0]['top pages'] !== undefined || rows[0]['page'] !== undefined) {
        const pages = rows.map(r => {
          const pageUrl = r['top pages'] || r['page'] || r['url'] || '';
          const matchedToolId = resolveToolId(pageUrl);
          return {
            page: pageUrl,
            toolId: matchedToolId || '',
            clicks: num(r['clicks']),
            impressions: num(r['impressions']),
            ctr: num(r['ctr']),
            position: num(r['position'])
          };
        }).slice(0, 200);
        const clicks = pages.reduce((s, p) => s + p.clicks, 0);
        const impressions = pages.reduce((s, p) => s + p.impressions, 0);
        current.pages = pages;
        current.totals = {
          clicks,
          impressions,
          ctr: impressions ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
          avgPosition: pages.length ? Number((pages.reduce((s, p) => s + p.position, 0) / pages.length).toFixed(1)) : 0
        };
      } else {
        current.topQueries = rows.map(r => ({
          query: r['top queries'] || r['query'] || Object.values(r)[0] || '',
          clicks: num(r['clicks']),
          impressions: num(r['impressions']),
          ctr: num(r['ctr']),
          position: num(r['position'])
        })).slice(0, 200);
      }

      current.importedAt = new Date().toISOString();
      current.sourceLabel = String(label || 'Control Room CSV Upload').slice(0, 100);

      const updated = await telemetryStore.updateConfig({ gscSummary: current });
      await telemetryStore.logAdminAudit({
        action: 'IMPORT_GSC_CSV',
        targetType: 'seo',
        targetId: type || 'auto',
        summary: `Imported ${rows.length} GSC rows (${current.sourceLabel})`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, gscSummary: updated.gscSummary });
    } catch (err) {
      res.status(500).json({ error: 'Failed to import GSC CSV' });
    }
  });

  // 13. Telegram Test Ping & Diagnostics
  router.post('/telegram/test', async (req, res) => {
    try {
      const { botToken, chatId } = req.body || {};
      const result = await telegramAlert.testTelegramConnection({
        botToken: botToken || '',
        chatId: chatId || '',
        sendTestMessage: true
      });
      const status = await telegramAlert.getTelegramStatus();
      res.json({
        success: Boolean(result && result.ok),
        ok: Boolean(result && result.ok),
        botUsername: (result && result.botUsername) || '',
        source: (result && result.source) || status.source,
        error: (result && result.error) || '',
        hint: (result && result.hint) || '',
        message: result && result.ok
          ? `Test alert delivered to Telegram${result.botUsername ? ` via ${result.botUsername}` : ''}!`
          : ((result && (result.hint || result.error)) || 'Telegram bot token or chat ID missing/invalid.'),
        status
      });
    } catch (err) {
      res.status(500).json({ error: 'Telegram test failed: ' + err.message });
    }
  });

  router.post('/telegram/test-guest', async (req, res) => {
    try {
      const { botToken = '', chatId = '' } = req.body || {};
      const ip = telemetryStore.extractClientIp(req) || '127.0.0.1';
      let geo = await Promise.race([
        telemetryStore.resolveIpGeo(ip).catch(() => null),
        new Promise(resolve => setTimeout(() => resolve(null), 2400))
      ]);
      const dev = telemetryStore.parseClientDevice(req);
      const hasLiveCoords = Boolean(
        geo &&
        !geo.isPrivate &&
        telemetryStore.toFiniteCoord(geo.lat, -90, 90) !== null &&
        telemetryStore.toFiniteCoord(geo.lon, -180, 180) !== null
      );
      let sampleNote = '';
      if (!hasLiveCoords) {
        sampleNote = 'Localhost / Private IP detected — using sample Pune coordinates for Telegram Map preview.';
        geo = {
          city: 'Pune',
          region: 'Maharashtra',
          country: 'India',
          countryCode: 'IN',
          isp: (geo && geo.isp) || 'Control Room Local Test',
          asn: (geo && geo.asn) || '',
          lat: 18.52,
          lon: 73.86,
          timezone: 'Asia/Kolkata',
          confidence: 'Test Sample Map Preview',
          label: 'Pune, Maharashtra, India',
          isPrivate: false
        };
      }
      const fakeEvt = {
        sessionId: 'pcs_test_' + Date.now().toString(36),
        isAuthenticated: false,
        toolId: 'site-homepage',
        toolName: 'PixelCraft Homepage',
        eventType: 'session_start',
        ipAddress: telemetryStore.maskIpAddress(ip) || ip,
        ipMasked: !/^127\.|^::1$/.test(ip),
        geo,
        deviceType: (dev && dev.deviceType ? dev.deviceType.toLowerCase() : 'desktop'),
        browser: (dev && dev.browser) || 'Browser',
        os: (dev && dev.os) || 'OS',
        viewport: '1440x900',
        timestamp: new Date()
      };
      const result = await telemetryStore.notifyGuestVisitTelegram({
        evt: fakeEvt,
        req,
        geoRes: geo,
        isTestSample: true,
        sampleNote,
        options: {
          forceTelegram: true,
          botToken,
          chatId
        }
      });
      const mapSent = Boolean(result && result.locationResult && result.locationResult.ok);
      const errMsg = (result && result.textResult && (result.textResult.hint || result.textResult.error))
        || (result && result.error)
        || 'Telegram guest visit test failed.';
      res.json({
        success: Boolean(result && result.ok),
        ok: Boolean(result && result.ok),
        mapSent,
        coords: result && result.coords ? result.coords : null,
        message: result && result.ok
          ? (mapSent
            ? `Guest Visit Dossier + Interactive Telegram Map sent (${result.locationLabel || 'Map'})!`
            : `Guest Visit Dossier sent to Telegram (Map skipped: ${(result.locationResult && result.locationResult.error) || 'no coordinates'}).`)
          : errMsg
      });
    } catch (err) {
      res.status(500).json({ error: 'Telegram guest test failed: ' + err.message });
    }
  });

  // 14. Admin Audit Logs
  router.get('/audit-logs', async (req, res) => {
    try {
      const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 120));
      const filter = {};
      if (req.query.targetType) filter.targetType = String(req.query.targetType);
      if (req.query.action) filter.action = String(req.query.action);
      const logs = await telemetryStore.getAuditLogs(limit, filter);
      res.json({ success: true, logs });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load audit logs' });
    }
  });

  // 14b. Control Room Login Intrusion & Lockout Trace
  router.get('/security/login-attempts', async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 80));
      const logs = await telemetryStore.getAuditLogs(limit, { targetType: 'admin_auth' });
      const activeLockouts = typeof getAdminLockouts === 'function' ? getAdminLockouts() : [];
      res.json({ success: true, logs, activeLockouts });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load control room login trace' });
    }
  });

  router.post('/security/unlock-ip', async (req, res) => {
    try {
      const ip = String((req.body && req.body.ip) || '').trim().slice(0, 64);
      if (!ip) return res.status(400).json({ error: 'IP address is required' });
      const cleared = typeof clearAdminLockout === 'function' ? clearAdminLockout(ip) : false;
      await telemetryStore.logAdminAudit({
        action: 'UNLOCK_ADMIN_IP',
        targetType: 'admin_auth',
        targetId: ip,
        summary: `Cleared Control Room login lockout for ${ip}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, cleared, message: `Lockout cleared for ${ip}` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to clear IP lockout' });
    }
  });

  // 14c. Biometric Passkey Vault, Active Admin Sessions, Sudo, Panic Freeze & Precision Context
  router.get('/security/live-context', async (req, res) => {
    try {
      const ip = telemetryStore.extractClientIp(req) || 'unknown';
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const [networkGeo, rpCtx] = await Promise.all([
        telemetryStore.resolveIpGeo(ip, { forceRefresh }).catch(() => null),
        Promise.resolve(adminSecurityStore.resolveWebAuthnContext(req))
      ]);
      const device = telemetryStore.parseClientDevice(req);
      res.json({
        success: true,
        ip,
        networkGeo,
        verifiedLocationLabel: (req.session && req.session.adminVerifiedLocationLabel) || '',
        device,
        rpId: rpCtx.valid ? rpCtx.rpID : '',
        rpSupported: Boolean(rpCtx.valid && !rpCtx.isLoopbackIpLiteral),
        isLoopbackIpLiteral: Boolean(rpCtx.isLoopbackIpLiteral)
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to inspect live network & device context' });
    }
  });

  router.post('/location/verify', async (req, res) => {
    try {
      const { lat, lon, accuracy, clientHints } = req.body || {};
      const verifiedGeo = await telemetryStore.reverseGeocodeCoords(lat, lon, accuracy);
      const device = telemetryStore.parseClientDevice(req, clientHints);
      if (verifiedGeo && verifiedGeo.label && req.session) {
        req.session.adminVerifiedLocationLabel = verifiedGeo.label;
      }
      if (device && device.summary && req.session) {
        req.session.adminDeviceSummary = device.summary;
        req.session.adminDeviceType = device.deviceType;
      }
      adminSecurityStore.touchAdminSession(req, {
        verifiedLocationLabel: verifiedGeo ? verifiedGeo.label : undefined,
        deviceSummary: device ? device.summary : undefined,
        deviceType: device ? device.deviceType : undefined
      });
      res.json({ success: true, verifiedGeo, device });
    } catch (err) {
      res.status(400).json({ error: 'Failed to verify device coordinates' });
    }
  });

  router.get('/security/vault', async (req, res) => {
    try {
      const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
      const ip = telemetryStore.extractClientIp(req) || 'unknown';
      const [cfg, allPasskeys, tgStatus, networkGeo] = await Promise.all([
        telemetryStore.getConfig(),
        adminSecurityStore.listPasskeys({ includeRevoked: false }),
        telegramAlert.getTelegramStatus(),
        telemetryStore.resolveIpGeo(ip).catch(() => null)
      ]);
      const secCfg = (cfg && cfg.adminSecurity) || adminSecurityStore.getDefaultAdminSecurity();
      const graceMs = Math.max(1, Math.min(60, Number(secCfg.sudoGraceMinutes || 5))) * 60 * 1000;
      const sudoAge = req.session && req.session.adminSudoVerifiedAt ? (Date.now() - req.session.adminSudoVerifiedAt) : Infinity;
      const sudoValid = adminSecurityStore.isSudoVerified(req, secCfg);

      res.json({
        success: true,
        passkeys: allPasskeys.map(adminSecurityStore.sanitizePasskeyForUi),
        sessions: adminSecurityStore.listActiveAdminSessions(req.sessionID),
        preferences: secCfg,
        telegramRules: (cfg && cfg.telegramRules) || {},
        telegram: tgStatus,
        sudo: {
          enabled: secCfg.sudoModeEnabled !== false,
          valid: sudoValid,
          remainingSeconds: sudoValid && secCfg.sudoModeEnabled !== false ? Math.max(0, Math.round((graceMs - sudoAge) / 1000)) : 0
        },
        currentContext: {
          ip,
          networkGeo,
          verifiedLocationLabel: (req.session && req.session.adminVerifiedLocationLabel) || '',
          device: telemetryStore.parseClientDevice(req),
          rpId: rpCtx.valid ? rpCtx.rpID : '',
          rpSupported: Boolean(rpCtx.valid && !rpCtx.isLoopbackIpLiteral),
          isLoopbackIpLiteral: Boolean(rpCtx.isLoopbackIpLiteral),
          authMethod: (req.session && req.session.adminAuthMethod) || 'password',
          passkeyLabel: (req.session && req.session.adminPasskeyLabel) || ''
        }
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load Biometric Vault: ' + err.message });
    }
  });

  router.post('/security/passkeys/register/options', sudoCheck, async (req, res) => {
    try {
      const rpCtx = adminSecurityStore.resolveWebAuthnContext(req);
      if (!rpCtx.valid) return res.status(400).json({ error: rpCtx.error });
      if (rpCtx.isLoopbackIpLiteral && process.env.NODE_ENV !== 'test') {
        return res.status(400).json({ error: 'Open Control Room via http://localhost instead of 127.0.0.1 to register Laptop Fingerprint.' });
      }

      const existing = await adminSecurityStore.listPasskeys({ rpId: rpCtx.rpID });
      const { authenticatorAttachment } = req.body || {};
      const authenticatorSelection = {
        residentKey: 'preferred',
        userVerification: 'required'
      };
      if (authenticatorAttachment === 'platform' || authenticatorAttachment === 'cross-platform') {
        authenticatorSelection.authenticatorAttachment = authenticatorAttachment;
      }

      const options = await generateRegistrationOptions({
        rpName: rpCtx.rpName,
        rpID: rpCtx.rpID,
        userName: 'controlroom@pixelcraftaitools.com',
        userDisplayName: 'PixelCraft Control Room Admin',
        timeout: 60000,
        attestationType: 'none',
        excludeCredentials: existing.map(p => ({
          id: p.credentialId,
          transports: Array.isArray(p.transports) ? p.transports : undefined
        })),
        authenticatorSelection
      });

      req.session.adminRegisterChallenge = {
        challenge: options.challenge,
        rpID: rpCtx.rpID,
        expectedOrigins: rpCtx.expectedOrigins,
        expiresAt: Date.now() + 90000
      };
      req.session.save(() => res.json({ success: true, options, rpID: rpCtx.rpID }));
    } catch (err) {
      res.status(500).json({ error: 'Failed to generate WebAuthn registration options: ' + err.message });
    }
  });

  router.post('/security/passkeys/register/verify', async (req, res) => {
    try {
      const challengeRec = req.session ? req.session.adminRegisterChallenge : null;
      if (req.session) delete req.session.adminRegisterChallenge;
      if (!challengeRec || !challengeRec.challenge || Date.now() > challengeRec.expiresAt) {
        return res.status(400).json({ error: 'Passkey registration challenge expired. Please try again.' });
      }

      const { attestation, label, clientHints, clientGeo } = req.body || {};
      if (!attestation || !attestation.id) {
        return res.status(400).json({ error: 'Invalid attestation payload.' });
      }

      const verification = await verifyRegistrationResponse({
        response: attestation,
        expectedChallenge: challengeRec.challenge,
        expectedOrigin: challengeRec.expectedOrigins,
        expectedRPID: challengeRec.rpID,
        requireUserVerification: true
      });

      if (!verification || !verification.verified || !verification.registrationInfo) {
        return res.status(400).json({ error: 'Biometric passkey verification failed.' });
      }

      const regInfo = verification.registrationInfo;
      const cred = regInfo.credential;
      const ip = telemetryStore.extractClientIp(req) || 'unknown';
      const device = telemetryStore.parseClientDevice(req, clientHints);
      const netGeo = await telemetryStore.resolveIpGeo(ip).catch(() => null);
      let verifiedGeo = null;
      if (clientGeo && Number.isFinite(Number(clientGeo.lat)) && Number.isFinite(Number(clientGeo.lon))) {
        verifiedGeo = await telemetryStore.reverseGeocodeCoords(clientGeo.lat, clientGeo.lon, clientGeo.accuracy).catch(() => null);
      }

      const locationLabel = (verifiedGeo && verifiedGeo.label) || (netGeo && netGeo.label) || '';
      const defaultLabel = `${device.os || 'Device'} (${device.browser || 'Browser'})`;
      const transports = (attestation.response && Array.isArray(attestation.response.transports))
        ? attestation.response.transports
        : (Array.isArray(cred.transports) ? cred.transports : []);

      const saved = await adminSecurityStore.saveNewPasskey({
        credentialId: cred.id,
        publicKeyB64: Buffer.from(cred.publicKey).toString('base64url'),
        counter: Number(cred.counter || 0),
        transports,
        deviceType: regInfo.credentialDeviceType || 'singleDevice',
        backedUp: Boolean(regInfo.credentialBackedUp),
        aaguid: regInfo.aaguid || '',
        fmt: regInfo.fmt || 'none',
        rpId: challengeRec.rpID,
        label: adminSecurityStore.cleanLabel(label || defaultLabel, 80) || defaultLabel,
        deviceKind: adminSecurityStore.inferDeviceKind(device, transports),
        os: device.os,
        browser: device.browserVersion ? `${device.browser} ${device.browserVersion}` : device.browser,
        registeredIp: ip,
        registeredLocation: locationLabel
      });

      req.session.adminSudoVerifiedAt = Date.now();
      adminSecurityStore.touchAdminSession(req, { sudoVerifiedAt: req.session.adminSudoVerifiedAt });

      await telemetryStore.logAdminAudit({
        action: 'ADD_ADMIN_PASSKEY',
        targetType: 'admin_auth',
        targetId: saved.label,
        summary: `Registered biometric passkey "${saved.label}" for ${saved.rpId} from ${ip}`,
        details: { rpId: saved.rpId, os: saved.os, browser: saved.browser, location: locationLabel },
        ipAddress: ip
      });

      telegramAlert.sendTelegramRuleAlert(
        'passkeyEvent',
        `🔑 <b>New Biometric Passkey Registered</b>\n\n` +
        `📱 <b>Device Label:</b> ${saved.label}\n` +
        `🌐 <b>Domain (rpID):</b> <code>${saved.rpId}</code>\n` +
        `📍 <b>Location:</b> ${locationLabel || 'Unknown'}\n` +
        `💻 <b>Device:</b> ${device.summary}\n` +
        `🧾 <b>IP:</b> <code>${ip}</code>`
      );

      res.json({
        success: true,
        passkey: adminSecurityStore.sanitizePasskeyForUi(saved),
        message: `Biometric passkey "${saved.label}" registered!`
      });
    } catch (err) {
      res.status(400).json({ error: 'Passkey registration error: ' + err.message });
    }
  });

  router.patch('/security/passkeys/:id', async (req, res) => {
    try {
      const label = adminSecurityStore.cleanLabel(req.body && req.body.label, 80);
      if (label.length < 2) return res.status(400).json({ error: 'Device label must be at least 2 characters.' });
      const updated = await adminSecurityStore.renamePasskey(req.params.id, label);
      if (!updated) return res.status(404).json({ error: 'Passkey not found' });
      await telemetryStore.logAdminAudit({
        action: 'RENAME_ADMIN_PASSKEY',
        targetType: 'admin_auth',
        targetId: updated.credentialId,
        summary: `Renamed passkey to "${updated.label}"`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({ success: true, passkey: adminSecurityStore.sanitizePasskeyForUi(updated) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to rename passkey' });
    }
  });

  router.delete('/security/passkeys/:id', sudoCheck, async (req, res) => {
    try {
      const revoked = await adminSecurityStore.revokePasskey(req.params.id);
      if (!revoked) return res.status(404).json({ error: 'Passkey not found' });
      const ip = telemetryStore.extractClientIp(req) || 'unknown';
      await telemetryStore.logAdminAudit({
        action: 'REVOKE_ADMIN_PASSKEY',
        targetType: 'admin_auth',
        targetId: revoked.label || revoked.credentialId,
        summary: `Revoked biometric passkey "${revoked.label}" (${revoked.rpId})`,
        ipAddress: ip
      });
      telegramAlert.sendTelegramRuleAlert(
        'passkeyEvent',
        `🗑️ <b>Biometric Passkey Revoked</b>\n\n📱 <b>Device:</b> ${revoked.label}\n🌐 <b>Domain:</b> <code>${revoked.rpId}</code>\n🧾 <b>By IP:</b> <code>${ip}</code>`
      );
      res.json({ success: true, message: `Revoked passkey "${revoked.label}"` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to revoke passkey' });
    }
  });

  router.post('/security/preferences', sudoCheck, async (req, res) => {
    try {
      const body = req.body || {};
      const patch = {};
      if (body.adminSecurity && typeof body.adminSecurity === 'object') {
        const safeSec = {};
        ['sudoModeEnabled', 'sudoGraceMinutes', 'idleLockMinutes', 'autoPromptPasskey', 'requirePrecisionCity'].forEach(k => {
          if (body.adminSecurity[k] !== undefined) safeSec[k] = body.adminSecurity[k];
        });
        patch.adminSecurity = safeSec;
      }
      if (body.telegramRules && typeof body.telegramRules === 'object') {
        patch.telegramRules = body.telegramRules;
      }
      const updated = await telemetryStore.updateConfig(patch);
      await telemetryStore.logAdminAudit({
        action: 'UPDATE_SECURITY_POLICY',
        targetType: 'admin_auth',
        targetId: 'security_vault',
        summary: 'Updated Biometric Sudo / Idle Lock / Telegram Security Preferences',
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });
      res.json({
        success: true,
        preferences: updated.adminSecurity,
        telegramRules: updated.telegramRules
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update security preferences' });
    }
  });

  router.post('/security/panic-freeze', sudoCheck, async (req, res) => {
    try {
      const { freeze, reason = '', kickOtherSessions = true } = req.body || {};
      const nextFrozen = Boolean(freeze);
      const updated = await telemetryStore.updateConfig({
        adminSecurity: {
          panicFrozen: nextFrozen,
          panicFrozenAt: nextFrozen ? new Date().toISOString() : null,
          panicFrozenReason: nextFrozen ? adminSecurityStore.cleanLabel(reason || 'Manual Emergency Freeze', 200) : ''
        }
      });

      let kickedCount = 0;
      if (nextFrozen && kickOtherSessions) {
        kickedCount = adminSecurityStore.revokeOtherAdminSessions(req.sessionID);
      }

      const ip = telemetryStore.extractClientIp(req) || 'unknown';
      await telemetryStore.logAdminAudit({
        action: nextFrozen ? 'PANIC_FREEZE_ENABLED' : 'PANIC_FREEZE_DISABLED',
        targetType: 'admin_auth',
        targetId: 'panic_freeze',
        summary: nextFrozen
          ? `Emergency Panic Freeze ENABLED (all passkeys frozen, ${kickedCount} other sessions kicked)`
          : 'Emergency Panic Freeze lifted (passkeys re-enabled)',
        ipAddress: ip
      });

      if (process.env.NODE_ENV !== 'test') {
        telegramAlert.sendTelegramAlert(
          nextFrozen
            ? `🚨 <b>EMERGENCY PANIC FREEZE ACTIVATED</b> 🚨\n\nAll Control Room passkeys are now frozen (Access Key-only mode).\n🛑 <b>Other Sessions Terminated:</b> ${kickedCount}\n🧾 <b>Triggered by IP:</b> <code>${ip}</code>`
            : `✅ <b>Panic Freeze Lifted</b>\n\nRegistered biometric passkeys are active again.\n🧾 <b>By IP:</b> <code>${ip}</code>`
        ).catch(() => {});
      }

      res.json({
        success: true,
        panicFrozen: nextFrozen,
        kickedCount,
        preferences: updated.adminSecurity,
        message: nextFrozen
          ? `Panic Freeze active: all passkeys disabled (${kickedCount} other session(s) terminated).`
          : 'Panic Freeze lifted: passkeys re-enabled.'
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to toggle Panic Freeze' });
    }
  });

  router.post('/security/sessions/revoke-others', sudoCheck, async (req, res) => {
    try {
      const count = adminSecurityStore.revokeOtherAdminSessions(req.sessionID);
      const ip = telemetryStore.extractClientIp(req) || 'unknown';
      await telemetryStore.logAdminAudit({
        action: 'REVOKE_OTHER_ADMIN_SESSIONS',
        targetType: 'admin_auth',
        targetId: 'sessions',
        summary: `Terminated ${count} other active Control Room session(s)`,
        ipAddress: ip
      });
      res.json({
        success: true,
        revokedCount: count,
        sessions: adminSecurityStore.listActiveAdminSessions(req.sessionID),
        message: `Terminated ${count} other active Control Room session(s).`
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to terminate other sessions' });
    }
  });

  router.post('/security/sessions/revoke', sudoCheck, async (req, res) => {
    try {
      const targetHash = String((req.body && req.body.sessionHash) || '').trim();
      if (!targetHash) return res.status(400).json({ error: 'sessionHash is required' });
      if (targetHash === adminSecurityStore.hashSessionId(req.sessionID)) {
        return res.status(400).json({ error: 'Use Terminate Session button to end your current session.' });
      }
      const revoked = adminSecurityStore.revokeSessionByHash(targetHash);
      res.json({
        success: true,
        revoked,
        sessions: adminSecurityStore.listActiveAdminSessions(req.sessionID)
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to terminate session' });
    }
  });

  router.post('/security/telegram/detect-chat', async (req, res) => {
    try {
      const { botToken = '' } = req.body || {};
      const detected = await telegramAlert.detectTelegramChatId({ botToken });
      if (!detected || !detected.ok) {
        return res.status(400).json({
          success: false,
          ok: false,
          botUsername: (detected && detected.botUsername) || '',
          error: (detected && (detected.hint || detected.error)) || 'Could not detect Chat ID.',
          details: detected || null
        });
      }
      return res.json({
        success: true,
        ok: true,
        botUsername: detected.botUsername || '',
        chatId: detected.chatId,
        chats: detected.chats || [],
        message: `Detected Chat ID ${detected.chatId}${detected.chats && detected.chats[0] && detected.chats[0].username ? ` (${detected.chats[0].username})` : ''} for ${detected.botUsername || 'bot'}!`
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to auto-detect Telegram Chat ID.' });
    }
  });

  router.post('/security/telegram/config', sudoCheck, async (req, res) => {
    try {
      const { botToken = '', chatId = '', clearOverride = false, testBeforeSave = true } = req.body || {};
      if (clearOverride) {
        await telemetryStore.updateConfig({ adminSecurity: { clearTelegramOverride: true } });
        const status = await telegramAlert.getTelegramStatus();
        return res.json({ success: true, status, message: 'Cleared Vault Telegram override; reverted to .env / Render variables.' });
      }

      const cleanTok = String(botToken || '').replace(/["']/g, '').trim();
      const cleanChat = String(chatId || '').replace(/["']/g, '').trim();

      const existingRaw = await telemetryStore.getRawTelegramOverrides();
      const effectiveTok = cleanTok || existingRaw.botToken || String(process.env.TELEGRAM_BOT_TOKEN || '').replace(/["']/g, '').trim();
      const effectiveChat = cleanChat || existingRaw.chatId || String(process.env.TELEGRAM_CHAT_ID || '').replace(/["']/g, '').trim();

      if (!effectiveTok || !effectiveChat) {
        return res.status(400).json({ error: 'Both Bot Token and Chat ID are required.' });
      }

      let testResult = null;
      if (testBeforeSave) {
        testResult = await telegramAlert.testTelegramConnection({
          botToken: effectiveTok,
          chatId: effectiveChat,
          sendTestMessage: true,
          testMessage: `✅ <b>PixelCraft Control Room Telegram Linked!</b>\n\nAlerts are now verified and active for Security, Passkeys, Backups & Intrusion Trace.`
        });
        if (!testResult.ok) {
          return res.status(400).json({
            success: false,
            error: testResult.hint || testResult.error || 'Telegram verification failed',
            details: testResult
          });
        }
      }

      await telemetryStore.updateConfig({
        adminSecurity: {
          telegramBotToken: cleanTok || undefined,
          telegramChatId: effectiveChat
        }
      });

      const status = await telegramAlert.getTelegramStatus();
      await telemetryStore.logAdminAudit({
        action: 'UPDATE_TELEGRAM_CONFIG',
        targetType: 'admin_auth',
        targetId: status.chatIdMasked || 'telegram',
        summary: `Configured & verified Telegram alerts${testResult && testResult.botUsername ? ` (${testResult.botUsername})` : ''}`,
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });

      res.json({
        success: true,
        status,
        testResult,
        message: `Telegram connected & verified${testResult && testResult.botUsername ? ` (${testResult.botUsername})` : ''}!`
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save Telegram configuration: ' + err.message });
    }
  });

  // 15. Guest Session & IP 360° Tracer
  router.get('/guests/trace', async (req, res) => {
    try {
      const sessionId = String(req.query.sessionId || '').trim();
      const ipAddress = String(req.query.ip || '').trim();
      if (!sessionId && !ipAddress) {
        return res.status(400).json({ error: 'Provide sessionId or ip query parameter' });
      }
      const trace = await telemetryStore.computeGuestTrace({ sessionId, ipAddress });
      res.json({ success: true, ...trace });
    } catch (err) {
      res.status(500).json({ error: 'Failed to trace guest session: ' + err.message });
    }
  });

  // 16. Forensic Media Origin & Creator Attribution Lookup
  router.post('/forensic/lookup', async (req, res) => {
    try {
      const { forensicId = '', toolHint = '', fileTimestamp = null } = req.body || {};
      if (!forensicId && !fileTimestamp) {
        return res.status(400).json({ error: 'Provide a forensicId or embedded fileTimestamp to look up.' });
      }
      const result = await telemetryStore.lookupForensicAttribution({ forensicId, toolHint, fileTimestamp });
      if (result.found) {
        await telemetryStore.logAdminAudit({
          action: 'FORENSIC_ATTRIBUTION_LOOKUP',
          targetType: 'media',
          targetId: result.forensicId || String(fileTimestamp),
          summary: `Matched media signature to ${result.user ? result.user.email : 'Guest Session'} (${result.event?.toolName || toolHint || 'unknown tool'})`,
          ipAddress: telemetryStore.extractClientIp(req)
        });
      }
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ error: 'Failed to look up forensic attribution: ' + err.message });
    }
  });

  // 16. Telemetry Export (JSON / CSV)
  router.get('/export/telemetry', async (req, res) => {
    try {
      const toolId = req.query.toolId ? resolveToolId(req.query.toolId) : null;
      const userId = req.query.userId && /^[a-fA-F0-9]{24}$/.test(req.query.userId) ? req.query.userId : null;
      const range = ['24h', '7d', '30d', 'all'].includes(req.query.range) ? req.query.range : '30d';
      const format = req.query.format === 'csv' ? 'csv' : 'json';

      const filter = {};
      if (toolId) filter.toolId = toolId;
      if (userId) filter.userId = userId;

      const events = await telemetryStore.fetchEvents(filter, range, 5000);

      if (format === 'csv') {
        const headers = ['timestamp', 'toolId', 'toolName', 'eventType', 'subFeature', 'mode', 'outputFormat', 'activeDeltaSeconds', 'idleDeltaSeconds', 'hourIst', 'deviceType', 'browser', 'os', 'isAuthenticated'];
        const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = [headers.join(',')].concat(
          events.map(e => headers.map(h => esc(e[h])).join(','))
        ).join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="pixelcraft_telemetry_${toolId || 'all'}_${Date.now()}.csv"`);
        return res.send(csv);
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="pixelcraft_telemetry_${toolId || 'all'}_${Date.now()}.json"`);
      res.send(JSON.stringify(events, null, 2));
    } catch (err) {
      res.status(500).json({ error: 'Failed to export telemetry' });
    }
  });

  // 17. Branded Control Room Email Composer (Live Preview, Sent History & Send)
  router.get('/email/history', async (req, res) => {
    try {
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 25));
      const logs = await telemetryStore.getAuditLogs(limit, { targetType: 'email' });
      return res.json({ success: true, history: logs || [] });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to load email history' });
    }
  });

  router.post('/email/preview', (req, res) => {
    try {
      const body = req.body || {};
      const candidate = Object.assign({}, body, {
        to: String(body.to || '').trim() || 'preview@pixelcraftaitools.com',
        subject: String(body.subject || '').trim() || 'Thanks for Choosing PixelCraft AI',
        message: String(body.message || '').trim()
      });
      if (!candidate.message) {
        return res.status(400).json({ error: 'Message content cannot be empty.' });
      }
      const rendered = buildBrandedAdminEmailHtml(candidate);
      return res.json({
        success: true,
        html: rendered.html,
        text: rendered.text,
        theme: rendered.theme,
        subject: rendered.subject
      });
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Failed to render email preview' });
    }
  });

  router.post('/email/send', async (req, res) => {
    try {
      const checked = validateAdminEmailInput(req.body || {});
      if (!checked.valid) {
        return res.status(400).json({ error: checked.error });
      }
      if (typeof dispatchAdminEmail !== 'function') {
        return res.status(503).json({ error: 'Admin email dispatcher is not configured.' });
      }

      const rendered = buildBrandedAdminEmailHtml(Object.assign({}, req.body || {}, checked.data));
      const delivery = await dispatchAdminEmail({
        to: rendered.to,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        replyTo: 'support.pixelcraft205@gmail.com',
        fromName: 'PixelCraft AI Studio'
      });

      const delivered = Boolean(delivery && delivery.delivered);
      await telemetryStore.logAdminAudit({
        action: delivered ? 'SEND_ADMIN_EMAIL' : 'SEND_ADMIN_EMAIL_FAILED',
        targetType: 'email',
        targetId: rendered.to,
        summary: delivered
          ? `Sent branded Control Room email to ${rendered.to}: ${rendered.subject}`
          : `Failed sending Control Room email to ${rendered.to}: ${(delivery && (delivery.error || delivery.status)) || 'Unknown error'}`,
        details: {
          subject: rendered.subject,
          theme: rendered.theme,
          channel: (delivery && delivery.channel) || 'none',
          delivered,
          recipientName: rendered.data.recipientName || '',
          toolBundle: rendered.data.toolBundle || 'popular',
          includeToolsShowcase: rendered.data.includeToolsShowcase !== false,
          calloutText: rendered.data.calloutText || '',
          ctaLabel: rendered.data.ctaLabel || '',
          ctaUrl: rendered.data.ctaUrl || '',
          senderName: rendered.data.senderName || '',
          senderRole: rendered.data.senderRole || '',
          messageSnapshot: String(rendered.data.message || '').slice(0, 1200)
        },
        ipAddress: telemetryStore.extractClientIp(req) || 'unknown'
      });

      if (!delivered) {
        return res.status(502).json({
          success: false,
          delivered: false,
          error: (delivery && (delivery.error || delivery.status)) || 'Email delivery failed across configured transports.'
        });
      }

      return res.json({
        success: true,
        delivered: true,
        to: rendered.to,
        subject: rendered.subject,
        theme: rendered.theme,
        channel: delivery.channel || 'webhook',
        emailStatus: delivery.status || 'Email sent successfully'
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to send email: ' + err.message });
    }
  });

  // ==========================================================
  // 17. 3D LIVE EARTH COMMAND GLOBE ENDPOINTS (100% Real-Time)
  // ==========================================================
  router.get('/earth/snapshot', async (req, res) => {
    try {
      const data = await earthTelemetry.computeEarthSnapshot({
        range: req.query.range,
        segment: req.query.segment,
        toolId: req.query.toolId,
        TrapLog,
        User
      });
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Failed to build Live Earth snapshot: ' + err.message });
    }
  });

  router.get('/earth/replay', async (req, res) => {
    try {
      const data = await earthTelemetry.computeEarthReplay({
        bucketMinutes: req.query.bucket,
        TrapLog
      });
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Failed to build 24h replay data: ' + err.message });
    }
  });

  router.get('/earth/country/:code', async (req, res) => {
    try {
      const data = await earthTelemetry.computeCountryBriefing({
        countryCode: req.params.code,
        range: req.query.range,
        TrapLog
      });
      if (!data) return res.status(400).json({ error: 'Invalid ISO country code' });
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load country briefing: ' + err.message });
    }
  });

  router.get('/earth/jumps', async (req, res) => {
    try {
      const data = await earthTelemetry.computeEntityJumps({
        userId: req.query.userId,
        forensicId: req.query.forensicId,
        range: req.query.range
      });
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Failed to trace geo jumps: ' + err.message });
    }
  });

  router.get('/earth/search', async (req, res) => {
    try {
      const data = await earthTelemetry.searchEarthEntities({
        q: req.query.q,
        User,
        TrapLog
      });
      res.json({ success: true, ...data });
    } catch (err) {
      res.status(500).json({ error: 'Earth search failed: ' + err.message });
    }
  });

  router.get('/earth/geo-fallback', (req, res) => {
    const centroid = earthTelemetry.getCountryCentroid(req.query.countryCode);
    if (!centroid) return res.status(404).json({ success: false, error: 'Unknown country centroid' });
    res.json({ success: true, ...centroid });
  });

  router.get('/earth/iss', async (req, res) => {
    try {
      const data = await earthTelemetry.getRealTimeIssPosition();
      res.json({ success: true, ...data });
    } catch (err) {
      res.json({ success: true, available: false });
    }
  });

  router.get('/earth/clouds', async (req, res) => {
    try {
      const result = await earthTelemetry.getRealTimeCloudMosaic();
      if (!result.ok) {
        return res.status(503).json({ success: false, isFallback: true, error: 'Live satellite cloud feed unavailable' });
      }
      if (req.query.meta === '1') {
        return res.json({ success: true, capturedAt: result.capturedAt, source: result.source, isFallback: false });
      }
      res.setHeader('Content-Type', result.contentType || 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=900');
      res.setHeader('X-Cloud-Captured-At', String(result.capturedAt || ''));
      res.setHeader('X-Cloud-Source', String(result.source || ''));
      return res.send(result.buffer);
    } catch (err) {
      return res.status(503).json({ success: false, isFallback: true });
    }
  });

  // ==========================================================
  // 18. J.A.R.V.I.S. AI OPERATIONS OFFICER (Real Control Room Core)
  // ==========================================================
  const jarvisEngine = createJarvisEngine({
    User,
    Honeytoken,
    TrapLog,
    ToolSuggestion,
    runDailyBackup,
    getAdminLockouts,
    clearAdminLockout,
    rootDir,
    runExecCheck,
    runFfmpegProbe
  });

  router.get('/jarvis/status', async (req, res) => {
    try {
      const status = await jarvisEngine.getStatus();
      res.json({ success: true, ...status });
    } catch (err) {
      res.status(500).json({ success: false, error: 'JARVIS status check failed: ' + err.message });
    }
  });

  router.post('/jarvis/sweep', async (req, res) => {
    try {
      const body = req.body || {};
      const out = await jarvisEngine.runFullSweep(req, {
        range: body.range || '7d',
        includeDiagnostics: body.includeDiagnostics !== false,
        hinglish: Boolean(body.hinglish)
      });
      res.json(out);
    } catch (err) {
      res.status(500).json({ success: false, error: 'JARVIS full sweep failed: ' + err.message });
    }
  });

  router.post('/jarvis/command', async (req, res) => {
    try {
      const out = await jarvisEngine.processCommand(req, req.body || {});
      if (!out.success) {
        return res.status(400).json(out);
      }
      res.json(out);
    } catch (err) {
      res.status(500).json({ success: false, error: 'JARVIS command failed: ' + err.message });
    }
  });

  // Real Cloud Female Voice TTS Endpoint (FAST single-chunk + LRU cache + multi-segment fallback)
  const ttsChunkCache = new Map();
  const TTS_CACHE_MAX = 120;
  function getTtsCached(key) {
    if (!ttsChunkCache.has(key)) return null;
    const val = ttsChunkCache.get(key);
    ttsChunkCache.delete(key);
    ttsChunkCache.set(key, val);
    return val;
  }
  function setTtsCached(key, val) {
    if (ttsChunkCache.size >= TTS_CACHE_MAX) {
      const oldest = ttsChunkCache.keys().next().value;
      if (oldest !== undefined) ttsChunkCache.delete(oldest);
    }
    ttsChunkCache.set(key, val);
  }

  router.post('/jarvis/tts', async (req, res) => {
    try {
      if (!googleTTS) {
        return res.status(503).json({ success: false, error: 'Cloud TTS module unavailable.' });
      }
      const rawText = String((req.body && req.body.text) || '').trim();
      const single = Boolean(req.body && req.body.single);
      const cleaned = jarvisEngine.cleanTextForSpeech(rawText, single ? 240 : 4500);
      if (!cleaned) {
        return res.status(400).json({ success: false, error: 'Speech text is required.' });
      }
      const reqLang = String((req.body && req.body.lang) || '').toLowerCase();
      const lang = (reqLang === 'hi' || reqLang.startsWith('hi'))
        ? 'hi'
        : ((reqLang === 'en' || reqLang.startsWith('en')) ? 'en' : jarvisEngine.detectSpeechLang(cleaned));
      const emotionMeta = jarvisEngine.getEmotionProfile(String((req.body && req.body.emotion) || 'warm'));

      if (single || cleaned.length <= 195) {
        const chunkText = cleaned.slice(0, 195);
        const cacheKey = `${lang}:${emotionMeta.slow ? 1 : 0}:${chunkText}`;
        let base64 = getTtsCached(cacheKey);
        if (!base64) {
          base64 = await googleTTS.getAudioBase64(chunkText, {
            lang,
            slow: Boolean(emotionMeta.slow),
            host: 'https://translate.google.com',
            timeout: 7000
          });
          if (base64) setTtsCached(cacheKey, base64);
        }
        return res.json({
          success: true,
          lang,
          emotion: emotionMeta.key,
          playbackRate: emotionMeta.cloudRate || 1.0,
          pauseMs: 0,
          base64,
          segments: base64 ? [base64] : []
        });
      }

      const segments = await googleTTS.getAllAudioBase64(cleaned, {
        lang,
        slow: Boolean(emotionMeta.slow),
        host: 'https://translate.google.com',
        timeout: 10000,
        splitPunct: ',.?!;।:\n'
      });

      return res.json({
        success: true,
        lang,
        emotion: emotionMeta.key,
        playbackRate: emotionMeta.cloudRate || 1.0,
        pauseMs: 0,
        segments: (segments || []).map(s => s.base64)
      });
    } catch (err) {
      return res.status(502).json({ success: false, error: 'Cloud female TTS failed: ' + err.message });
    }
  });

  return router;
}

module.exports = { createControlRoomRouter };
