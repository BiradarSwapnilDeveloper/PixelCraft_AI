const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { exec } = require('child_process');
const telemetryStore = require('./telemetryStore');
const { TOOLS, BY_ID, resolveToolId } = require('./toolRegistry');
const phishingIntelEngine = require('./phishingIntelEngine');
const { buildBrandedAdminEmailHtml, validateAdminEmailInput } = require('./adminMailer');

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

  // 3b. On-demand IP Geolocation Lookup (City / Region / Country / ISP)
  router.get('/geo-lookup', async (req, res) => {
    try {
      const ip = String(req.query.ip || '').trim();
      if (!ip) return res.status(400).json({ error: 'ip query parameter required' });
      const location = await telemetryStore.resolveIpGeo(ip);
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
          telegramAlerts: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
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
        runExecCheck('ffmpeg -version'),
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

  router.get('/backups/download/:filename', (req, res) => {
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

  // 13. Telegram Test Ping
  router.post('/telegram/test', async (req, res) => {
    try {
      const ok = await sendTelegramAlert(`🛰️ <b>Control Room Test Ping</b>\n\nTriggered by Control Room Admin at ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`);
      res.json({ success: ok, message: ok ? 'Test alert delivered to Telegram!' : 'Telegram bot token or chat ID missing/invalid.' });
    } catch (err) {
      res.status(500).json({ error: 'Telegram test failed' });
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

  return router;
}

module.exports = { createControlRoomRouter };
