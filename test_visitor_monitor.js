// Comprehensive Verification Suite: Returning Visitor & Total Monitor (main architecture)
// Run via: node test_visitor_monitor.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const sentTelegrams = [];
const notifiedGuestSet = new Set();
const serverTelemetryCalls = [];
let mockGeo = { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN', isp: 'Reliance Jio Infocomm Limited', asn: 'AS55836', lat: 18.5204, lon: 73.8567, geoPrecision: 'city' };
const origLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'axios') {
    return {
      post: async (url, payload) => {
        if (url.includes('api.telegram.org')) {
          sentTelegrams.push(payload);
          return { data: { ok: true } };
        }
        return { data: {} };
      },
      get: async () => ({ data: {} })
    };
  }
  if (request === 'express') {
    const noop = (req, res, next) => next && next();
    const expressStub = () => ({});
    expressStub.text = () => noop;
    expressStub.json = () => noop;
    return expressStub;
  }
  if (request === 'mongoose') {
    return {
      connection: { readyState: 1 },
      Schema: function() {},
      models: {},
      model: () => ({})
    };
  }
  if (request.endsWith('telegramAlert') || request.endsWith('telegramAlert.js')) {
    return {
      sendTelegramAlert: async (msg) => {
        sentTelegrams.push({ text: msg, kind: 'plain' });
        return true;
      },
      sendTelegramRuleAlert: async (ruleKey, msg, opts = {}) => {
        sentTelegrams.push({ text: msg, ruleKey, force: !!opts.force, kind: 'rule' });
        return true;
      },
      sendTelegramRuleAlertWithMap: async (ruleKey, msg, coords, opts = {}) => {
        sentTelegrams.push({ text: msg, ruleKey, coords, force: !!opts.force, kind: 'map' });
        return { ok: true };
      },
      resolveTelegramCredentials: async () => ({ token: 'test-token', chatId: '123456', source: 'test' })
    };
  }
  if (request.endsWith('telemetryStore') || request.endsWith('telemetryStore.js')) {
    return {
      resolveIpGeo: async () => mockGeo,
      hasRecentlyNotifiedGuest: (sid) => notifiedGuestSet.has(sid),
      markGuestSessionNotified: (sid) => { if (sid) notifiedGuestSet.add(sid); return true; },
      recordServerVisitTelemetry: async (payload) => { serverTelemetryCalls.push(payload); return { ok: true }; },
      getConfig: async () => ({ telegramRules: { guestVisit: true, returningVisitor: true, returningSummary: true } })
    };
  }
  return origLoad.apply(this, arguments);
};

process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.TELEGRAM_CHAT_ID = '123456';

const vmHelper = require('./utils/visitorMonitor');
const { registerVisitorMonitorRoutes } = require('./routes/visitorMonitorRoutes');

async function flushAsync() {
  for (let i = 0; i < 6; i++) {
    await new Promise(r => setImmediate(r));
    await new Promise(r => setTimeout(r, 10));
  }
}

function makeMockApp() {
  const routes = [];
  const register = (method, routePath, ...handlers) => routes.push({ method, routePath, handlers });
  return {
    get: (p, ...h) => register('GET', p, ...h),
    post: (p, ...h) => register('POST', p, ...h),
    async invoke(method, urlPath, { body = {}, query = {}, params = {}, headers = {}, isAdmin = false, user = null } = {}) {
      const route = routes.find(r => {
        if (r.method !== method) return false;
        if (r.routePath === urlPath) return true;
        if (r.routePath === '/api/admin/visitors/:id' && /^\/api\/admin\/visitors\/[a-fA-F0-9]{24}$/.test(urlPath)) {
          params.id = urlPath.split('/').pop();
          return true;
        }
        return false;
      });
      if (!route) throw new Error(`Route not found: ${method} ${urlPath}`);
      let statusCode = 200;
      let payload = null;
      const respHeaders = {};
      const cookies = {};
      const req = {
        method,
        path: urlPath,
        body,
        query,
        params,
        headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36', 'accept-language': 'en-IN', ...headers },
        session: isAdmin ? { isAdmin: true, adminLoggedInAt: Date.now() } : {},
        isAuthenticated: () => !!user,
        user,
        socket: { remoteAddress: headers['x-forwarded-for'] || '103.42.10.25' }
      };
      const res = {
        status(code) { statusCode = code; return this; },
        json(obj) { payload = obj; return this; },
        send(val) { payload = val; return this; },
        end() { return this; },
        setHeader(k, v) { respHeaders[k.toLowerCase()] = v; },
        cookie(k, v) { cookies[k] = v; }
      };
      for (const h of route.handlers) {
        let nextCalled = false;
        await h(req, res, () => { nextCalled = true; });
        if (!nextCalled) break;
      }
      return { statusCode, payload, headers: respHeaders, cookies };
    }
  };
}

function makeMemoryModel() {
  let seq = 1;
  const store = [];
  const oid = () => (seq++).toString(16).padStart(24, '0');
  const wrap = (doc) => {
    if (!doc) return null;
    doc.save = async function() {
      if (!this._id) this._id = oid();
      const idx = store.findIndex(d => d._id === this._id);
      if (idx === -1) store.push(this); else store[idx] = this;
      return this;
    };
    return doc;
  };
  const match = (doc, q = {}) => {
    for (const [k, v] of Object.entries(q)) {
      if (k === '$or') { if (!v.some(s => match(doc, s))) return false; continue; }
      if (k === '$nor') { if (v.some(s => match(doc, s))) return false; continue; }
      if (k === '$and') { if (!v.every(s => match(doc, s))) return false; continue; }
      const dv = doc[k];
      if (v && typeof v === 'object' && !(v instanceof RegExp) && !(v instanceof Date)) {
        if ('$ne' in v && dv === v.$ne) return false;
        if ('$gte' in v) {
          const a = dv instanceof Date ? dv.getTime() : dv;
          const b = v.$gte instanceof Date ? v.$gte.getTime() : v.$gte;
          if (!(a >= b)) return false;
        }
        if ('$lt' in v) {
          const a = dv instanceof Date ? dv.getTime() : dv;
          const b = v.$lt instanceof Date ? v.$lt.getTime() : v.$lt;
          if (!(a < b)) return false;
        }
      } else if (v instanceof RegExp) {
        if (Array.isArray(dv)) { if (!dv.some(x => v.test(String(x)))) return false; }
        else if (!v.test(String(dv || ''))) return false;
      } else if (dv !== v) return false;
    }
    return true;
  };
  const cursor = (items) => {
    let arr = items.slice();
    const api = {
      select() { return api; },
      sort(s) {
        const e = Object.entries(s || {});
        arr.sort((a, b) => {
          for (const [f, dir] of e) {
            const av = a[f] instanceof Date ? a[f].getTime() : (a[f] || 0);
            const bv = b[f] instanceof Date ? b[f].getTime() : (b[f] || 0);
            if (av !== bv) return dir < 0 ? (bv - av) : (av - bv);
          }
          return 0;
        });
        return api;
      },
      skip(n) { arr = arr.slice(n); return api; },
      limit(n) { arr = arr.slice(0, n); return api; },
      lean() { return Promise.resolve(arr.map(x => JSON.parse(JSON.stringify(x)))); },
      then(r, j) { return Promise.resolve(arr).then(r, j); }
    };
    return api;
  };
  function Model(data) {
    Object.assign(this, { _id: oid(), sessionHistory: [], topPages: [], topTools: [], activeDays: [], ipHistory: [], tags: [] }, data);
    wrap(this);
  }
  Model.findOne = async (q) => wrap(store.find(d => match(d, q)) || null);
  Model.findById = (id) => {
    const found = wrap(store.find(d => d._id === id) || null);
    const p = Promise.resolve(found);
    p.lean = () => Promise.resolve(found ? JSON.parse(JSON.stringify(found)) : null);
    return p;
  };
  Model.find = (q = {}) => cursor(store.filter(d => match(d, q)));
  Model.countDocuments = async (q = {}) => store.filter(d => match(d, q)).length;
  Model.create = async (data) => { const m = new Model(data); await m.save(); return m; };
  Model.updateOne = async (q, u) => { const f = store.find(d => match(d, q)); if (f && u && u.$set) Object.assign(f, u.$set); };
  Model.findByIdAndUpdate = async (id, u) => { const f = store.find(d => d._id === id); if (!f) return null; if (u && u.$set) Object.assign(f, u.$set); return wrap(f); };
  Model.findByIdAndDelete = async (id) => { const i = store.findIndex(d => d._id === id); return i === -1 ? null : store.splice(i, 1)[0]; };
  Model.deleteMany = async (q = {}) => { let c = 0; for (let i = store.length - 1; i >= 0; i--) { if (match(store[i], q)) { store.splice(i, 1); c++; } } return { deletedCount: c }; };
  return Model;
}

async function run() {
  console.log('🧪 Running Returning Visitor & Total Monitor Suite (main branch)...\n');
  let passed = 0, total = 0;
  async function test(name, fn) {
    total++;
    try { await fn(); console.log(`  ✅ [PASS] ${name}`); passed++; }
    catch (e) { console.error(`  ❌ [FAIL] ${name}:`, e.message); }
  }

  await test('Utility helpers: IP mask, UA parse, bot check, CSV neutralization, HTML escape', () => {
    assert.strictEqual(vmHelper.maskIp('103.42.88.19'), '103.42.xxx.xxx');
    assert.strictEqual(vmHelper.detectBot('Googlebot/2.1').isBot, true);
    assert.strictEqual(vmHelper.safeCsvCell('=SUM(1,1)'), `"'=SUM(1,1)"`);
    assert.strictEqual(vmHelper.escapeTgHtml('<script>&</script>'), '&lt;script&gt;&amp;&lt;/script&gt;');
    assert.strictEqual(vmHelper.getMilestoneForVisit(5), 5);
  });

  const app = makeMockApp();
  const Visitor = makeMemoryModel();
  const MonitorEvent = makeMemoryModel();
  const User = makeMemoryModel();
  const requireAdminSession = (req, res, next) => req.session && req.session.isAdmin ? next() : res.status(401).json({ error: 'Unauthorized' });
  registerVisitorMonitorRoutes(app, { requireAdminSession, User, Visitor, MonitorEvent });

  const settingsFile = path.join(__dirname, 'monitor-settings.json');
  const hadFile = fs.existsSync(settingsFile);
  const origRaw = hadFile ? fs.readFileSync(settingsFile, 'utf8') : null;
  vmHelper.updateMonitorSettings({
    enableNewVisitorTelegram: true,
    enableReturningTelegram: true,
    enableScrollSummaryTelegram: true,
    enableServerPageVisitTelegram: true,
    notifyEveryVisit: true,
    newTabReturnGapMinutes: 0,
    minReturnTelegramCooldownMinutes: 0,
    ignoreBots: true,
    maskIpInTelegram: true
  });

  try {
    const vid = 'v_mainbranch0001';
    let sess1 = '';

    await test('Defaults enable instant server GET alerts, every-visit alerts, and 0-min gap/cooldown', () => {
      assert.strictEqual(vmHelper.DEFAULT_MONITOR_SETTINGS.enableNewVisitorTelegram, true);
      assert.strictEqual(vmHelper.DEFAULT_MONITOR_SETTINGS.enableServerPageVisitTelegram, true);
      assert.strictEqual(vmHelper.DEFAULT_MONITOR_SETTINGS.notifyEveryVisit, true);
      assert.strictEqual(vmHelper.DEFAULT_MONITOR_SETTINGS.newTabReturnGapMinutes, 0);
      assert.strictEqual(vmHelper.DEFAULT_MONITOR_SETTINGS.minReturnTelegramCooldownMinutes, 0);
      assert.strictEqual(vmHelper.sanitizeMonitorSettings({ newTabReturnGapMinutes: 0 }).newTabReturnGapMinutes, 0);
      assert.strictEqual(vmHelper.isTrackablePublicHtmlPath('/'), true);
      assert.strictEqual(vmHelper.isTrackablePublicHtmlPath('/tools/image-compressor.html'), true);
      assert.strictEqual(vmHelper.isTrackablePublicHtmlPath('/controlroom'), false);
      assert.strictEqual(vmHelper.isTrackablePublicHtmlPath('/api/monitor/visit'), false);
    });

    await test('Instant server GET persists real mobile visit to Visitor, MonitorEvent & telemetryStore, merges srv_ to pc_vid, and skips bots/3s burst', async () => {
      sentTelegrams.length = 0;
      serverTelemetryCalls.length = 0;
      vmHelper.resetServerVisitDedupe();
      const mobileUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36';
      const botOk = await vmHelper.sendServerPageVisitTelegram({
        ip: '103.42.10.25', pagePath: '/', ua: 'Googlebot/2.1', headers: { 'user-agent': 'Googlebot/2.1' }, Visitor, MonitorEvent
      });
      assert.strictEqual(botOk, false, 'Bots must be suppressed');
      assert.strictEqual(serverTelemetryCalls.length, 0, 'Bots must NOT enter human Live Radar');

      // Cloud/datacenter crawler with fake Chrome UA must be suppressed
      mockGeo = { city: 'Boardman', region: 'Oregon', country: 'United States', countryCode: 'US', isp: 'Amazon.com Inc', asn: 'AS16509', lat: 45.83, lon: -119.7, geoPrecision: 'city' };
      const cloudOk = await vmHelper.sendServerPageVisitTelegram({
        ip: '54.202.10.5', pagePath: '/', ua: mobileUa, headers: { 'user-agent': mobileUa, 'accept-language': 'en-US' }, Visitor, MonitorEvent
      });
      assert.strictEqual(cloudOk, false, 'AWS/cloud crawlers must be filtered out of Telegram');
      assert.strictEqual(serverTelemetryCalls.length, 0, 'Cloud crawlers must NOT enter human Live Radar');

      // Restore residential ISP
      mockGeo = { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN', isp: 'Reliance Jio Infocomm Limited', asn: 'AS55836', lat: 18.5204, lon: 73.8567, geoPrecision: 'city' };
      const firstOk = await vmHelper.sendServerPageVisitTelegram({
        ip: '103.42.10.25', pagePath: '/', ua: mobileUa, headers: { 'user-agent': mobileUa, 'accept-language': 'en-IN' }, Visitor, MonitorEvent
      });
      assert.strictEqual(firstOk, true, 'Real mobile GET / must fire Telegram immediately');
      assert.strictEqual(sentTelegrams.filter(m => m.kind === 'map').length, 1);
      assert.strictEqual(serverTelemetryCalls.length, 1, 'Real mobile GET / must populate telemetryStore Live Radar & Guest Visitors');
      assert.strictEqual(serverTelemetryCalls[0].maskedIp, '103.42.10.0/24');

      const burstOk = await vmHelper.sendServerPageVisitTelegram({
        ip: '103.42.10.25', pagePath: '/', ua: mobileUa, headers: { 'user-agent': mobileUa, 'accept-language': 'en-IN' }, Visitor, MonitorEvent
      });
      assert.strictEqual(burstOk, false, 'Duplicate speculative GET within 3s must be ignored');

      // Immediate /api/monitor/visit from same page load promotes srv_ doc to v_srvdedupe0001 without double-counting or double-alerting
      sentTelegrams.length = 0;
      const beforeCount = await Visitor.countDocuments({ isBot: { $ne: true } });
      const visitRes = await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: 'v_srvdedupe0001', page: '/', isNewTabSession: true }
      });
      await flushAsync();
      const afterCount = await Visitor.countDocuments({ isBot: { $ne: true } });
      assert.strictEqual(afterCount, beforeCount, 'srv_ -> pc_vid promotion must NOT create a duplicate Visitor row');
      assert.strictEqual(visitRes.payload.visitCount, 1);
      assert.strictEqual(sentTelegrams.length, 0, 'Must dedupe immediate /api/monitor/visit against server GET alert');
      assert.strictEqual(vmHelper.getLastTelegramDebug().reason, 'deduped_with_server_page_visit');
      vmHelper.resetServerVisitDedupe();
    });

    await test('Cloud/datacenter ISP classifier flags scrapers and preserves real residential ISPs', () => {
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Google LLC', 'AS396982'), true);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Amazon.com Inc', 'AS16509'), true);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('DigitalOcean LLC', ''), true);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Byteplus Pte. Ltd.', ''), true);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Shenzhen Tencent Computer Systems Company Limited', ''), true);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Reliance Jio Infocomm Limited', 'AS55836'), false);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Telecom Armenia OJSC', ''), false);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Telconet S.A', ''), false);
      assert.strictEqual(vmHelper.isDatacenterOrCloudIsp('Google Fiber Inc.', 'AS16591'), false);
    });

    await test('Server GET repeat visit increments returnCount on Direct reopen, NOT on Internal navigation', async () => {
      vmHelper.resetServerVisitDedupe();
      const rUa = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/130.0 Mobile Safari/537.36';
      const rIp = '152.56.6.44';
      await vmHelper.sendServerPageVisitTelegram({ ip: rIp, pagePath: '/', ua: rUa, headers: { 'user-agent': rUa, 'accept-language': 'en-IN' }, referer: 'Direct', Visitor, MonitorEvent });
      const srvId = vmHelper.deriveServerVisitorId(vmHelper.maskIpToSubnet(rIp), vmHelper.parseUserAgent(rUa), 'en-IN');
      let doc = await Visitor.findOne({ visitorId: srvId });
      assert.strictEqual(doc.visitCount, 1);
      assert.strictEqual(doc.returnCount, 0);

      // Internal click within same visit must NOT inflate returnCount
      vmHelper.resetServerVisitDedupe();
      await vmHelper.sendServerPageVisitTelegram({ ip: rIp, pagePath: '/tools/color-palette.html', ua: rUa, headers: { 'user-agent': rUa, 'accept-language': 'en-IN' }, referer: 'https://pixelcraftaitools.com/', Visitor, MonitorEvent });
      doc = await Visitor.findOne({ visitorId: srvId });
      assert.strictEqual(doc.visitCount, 1);
      assert.strictEqual(doc.returnCount, 0);
      assert.strictEqual(doc.totalPageViews, 2);

      // Direct reopen after 11m MUST increment visitCount=2, returnCount=1
      doc.lastSeenAt = new Date(Date.now() - 11 * 60 * 1000);
      await doc.save();
      vmHelper.resetServerVisitDedupe();
      sentTelegrams.length = 0;
      await vmHelper.sendServerPageVisitTelegram({ ip: rIp, pagePath: '/', ua: rUa, headers: { 'user-agent': rUa, 'accept-language': 'en-IN' }, referer: 'Direct', Visitor, MonitorEvent });
      doc = await Visitor.findOne({ visitorId: srvId });
      assert.strictEqual(doc.visitCount, 2);
      assert.strictEqual(doc.returnCount, 1);
      assert.strictEqual(doc.isReturning, true);
      assert.ok(sentTelegrams.some(m => m.text.includes('RETURNING VISITOR (#2')));
    });

    await test('telemetryStore guest alerts restricted to session_start with 2-min live cutoff & dynamic backup summary', () => {
      const tsCode = fs.readFileSync(path.join(__dirname, 'utils', 'telemetryStore.js'), 'utf8');
      assert.ok(tsCode.includes("evt.eventType === 'session_start' && guestAlertsEnabled"));
      assert.ok(tsCode.includes('Date.now() - 120000'));
      assert.ok(tsCode.includes('async function recordServerVisitTelemetry'));
      const bkCode = fs.readFileSync(path.join(__dirname, 'utils', 'dbBackup.js'), 'utf8');
      assert.ok(bkCode.includes('snapshotSummary'));
    });

    await test('First guest visit sends Map alert when telemetryStore did not notify yet, and marks session notified', async () => {
      sentTelegrams.length = 0;
      notifiedGuestSet.clear();
      vmHelper.resetServerVisitDedupe();
      const res = await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: vid, telemetrySessionId: 'pcs_fresh_guest_1', page: '/', referrer: 'https://www.google.com/', isNewTabSession: true }
      });
      await flushAsync();
      assert.strictEqual(res.payload.visitCount, 1);
      assert.strictEqual(res.payload.returnCount, 0);
      sess1 = res.payload.sessionId;
      const vDoc = await Visitor.findOne({ visitorId: vid });
      assert.strictEqual(vDoc.city, 'Pune');
      assert.strictEqual(vDoc.lat, 18.5204);
      const mapAlerts = sentTelegrams.filter(m => m.kind === 'map' && m.ruleKey === 'guestVisit');
      assert.strictEqual(mapAlerts.length, 1, 'Expected 1 Visit #1 Map alert for fresh guest');
      assert.ok(mapAlerts[0].text.includes('New Visitor Arrived'));
      assert.ok(mapAlerts[0].text.includes('controlroom-earth'));
      assert.strictEqual(notifiedGuestSet.has('pcs_fresh_guest_1'), true, 'Expected telemetrySessionId to be marked notified');
      assert.strictEqual(vmHelper.getLastTelegramDebug().status, 'sent');
    });

    await test('Guest Visit #1 skips duplicate alert when telemetryStore already notified, and records diagnostic', async () => {
      sentTelegrams.length = 0;
      vmHelper.resetServerVisitDedupe();
      notifiedGuestSet.add('pcs_already_sent_2');
      await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: 'v_dedupeguest002', telemetrySessionId: 'pcs_already_sent_2', page: '/', isNewTabSession: true }
      });
      await flushAsync();
      assert.strictEqual(sentTelegrams.length, 0, 'Must not duplicate guestVisit alert already sent by telemetryStore');
      const dbg = vmHelper.getLastTelegramDebug();
      assert.strictEqual(dbg.status, 'skipped');
      assert.strictEqual(dbg.reason, 'already_sent_by_guest_visit_rule');
    });

    await test('Logged-in user Visit #1 ALWAYS sends Map alert even when guest rule already fired', async () => {
      sentTelegrams.length = 0;
      vmHelper.resetServerVisitDedupe();
      notifiedGuestSet.add('pcs_auth_user_3');
      await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: 'v_authuser000003', telemetrySessionId: 'pcs_auth_user_3', page: '/', isNewTabSession: true },
        user: { _id: 'u_123', name: 'Swapnil', email: 'swapnil@example.com' }
      });
      await flushAsync();
      const mapAlerts = sentTelegrams.filter(m => m.kind === 'map' && m.ruleKey === 'guestVisit');
      assert.strictEqual(mapAlerts.length, 1, 'Authenticated Visit #1 must always alert');
      assert.strictEqual(mapAlerts[0].force, true);
      assert.ok(mapAlerts[0].text.includes('Logged-in'));
      assert.ok(mapAlerts[0].text.includes('swapnil@example.com'));
      assert.strictEqual(vmHelper.getLastTelegramDebug().reason, 'authenticated_visit_1');
    });

    await test('Multi-page deltas accumulate accurately without double-counting or fake return count', async () => {
      await app.invoke('POST', '/api/monitor/heartbeat', {
        body: { visitorId: vid, sessionId: sess1, page: '/', maxScrollDepthPercent: 60, activeSecondsDelta: 15, durationSecondsDelta: 18, clicksDelta: 2, scrollEventsDelta: 5 }
      });
      const nav = await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: vid, sessionId: sess1, page: '/tools/image-compressor.html', isNewTabSession: false }
      });
      assert.strictEqual(nav.payload.isNewSession, false);
      assert.strictEqual(nav.payload.returnCount, 0);
      await app.invoke('POST', '/api/monitor/leave', {
        body: { visitorId: vid, sessionId: sess1, page: '/tools/image-compressor.html', maxScrollDepthPercent: 85, activeSecondsDelta: 25, durationSecondsDelta: 28, clicksDelta: 3, scrollEventsDelta: 6 }
      });
      const vDoc = await Visitor.findOne({ visitorId: vid });
      assert.strictEqual(vDoc.totalActiveSeconds, 40);
      assert.strictEqual(vDoc.maxScrollDepthPercent, 85);
    });

    await test('Same-mobile rapid refresh alerts when notifyEveryVisit is ON and server GET did not fire', async () => {
      sentTelegrams.length = 0;
      vmHelper.resetServerVisitDedupe();
      const refresh = await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: vid, sessionId: sess1, page: '/tools/image-compressor.html', isNewTabSession: false }
      });
      await flushAsync();
      assert.strictEqual(refresh.payload.isNewSession, false);
      assert.strictEqual(sentTelegrams.filter(m => m.ruleKey === 'returningVisitor').length, 1, 'Same-mobile refresh must send Telegram when notifyEveryVisit is true');
    });

    await test('Returning visit fires Telegram Map Alert with prev scroll %, 3D Earth link, and coords', async () => {
      sentTelegrams.length = 0;
      vmHelper.resetServerVisitDedupe();
      const vDoc = await Visitor.findOne({ visitorId: vid });
      vDoc.lastSeenAt = new Date(Date.now() - 60 * 60 * 1000);
      await vDoc.save();
      const ret = await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: vid, page: '/tools/pdf-to-link.html', isNewTabSession: true }
      });
      await flushAsync();
      assert.strictEqual(ret.payload.visitCount, 2);
      assert.strictEqual(ret.payload.returnCount, 1);
      const mapAlerts = sentTelegrams.filter(m => m.kind === 'map' && m.ruleKey === 'returningVisitor');
      assert.strictEqual(mapAlerts.length, 1, 'Expected 1 Returning Visitor Map alert');
      assert.ok(mapAlerts[0].text.includes('RETURNING VISITOR (#2)'));
      assert.ok(mapAlerts[0].text.includes('85%'));
      assert.ok(mapAlerts[0].text.includes('controlroom-earth'));
      assert.strictEqual(mapAlerts[0].coords.lat, 18.5204);

      sentTelegrams.length = 0;
      await app.invoke('POST', '/api/monitor/leave', {
        body: { visitorId: vid, sessionId: ret.payload.sessionId, page: '/tools/pdf-to-link.html', maxScrollDepthPercent: 94, activeSecondsDelta: 30, durationSecondsDelta: 35, clicksDelta: 2, scrollEventsDelta: 7 }
      });
      await flushAsync();
      assert.ok(sentTelegrams.some(m => m.ruleKey === 'returningSummary' && m.text.includes('94%')));
    });

    await test('Cooldown & bot skip diagnostics explain why an alert was suppressed', () => {
      const s = { ...vmHelper.DEFAULT_MONITOR_SETTINGS, ignoreBots: true, minReturnTelegramCooldownMinutes: 5 };
      assert.strictEqual(vmHelper.explainTelegramSkip({ isBot: true }, s, 'returning'), 'bot_suppressed');
      assert.ok(vmHelper.explainTelegramSkip({ isBot: false, lastTelegramAlertAt: new Date() }, s, 'returning').startsWith('cooldown_active'));
      assert.strictEqual(vmHelper.explainTelegramSkip({ isBot: false, isWatchlisted: true, lastTelegramAlertAt: new Date() }, s, 'returning'), '');
    });

    await test('Admin endpoints enforce auth, expose lastTelegramDebug + controlRoomRules + Vault-ready status, and neutralize CSV export', async () => {
      const unauth = await app.invoke('GET', '/api/admin/visitors/summary', { isAdmin: false });
      assert.strictEqual(unauth.statusCode, 401);
      const cfgRes = await app.invoke('GET', '/api/admin/monitor/settings', { isAdmin: true });
      assert.strictEqual(cfgRes.payload.telegramConfigured, true);
      assert.ok(cfgRes.payload.lastTelegramDebug && cfgRes.payload.lastTelegramDebug.status);
      assert.strictEqual(cfgRes.payload.controlRoomRules.guestVisit, true);
      assert.strictEqual(cfgRes.payload.controlRoomRules.returningVisitor, true);
      const vDoc = await Visitor.findOne({ visitorId: vid });
      await app.invoke('POST', '/api/admin/visitors/update-meta', { isAdmin: true, body: { id: vDoc._id, alias: '=HYPERLINK("x")' } });
      const csv = await app.invoke('GET', '/api/admin/visitors/export', { isAdmin: true, query: { format: 'csv', filter: 'returning' } });
      assert.ok(csv.payload.includes("'=HYPERLINK"));
    });

    await test('Global geo intelligence API enforces auth, aggregates cities/countries, handles range & exclude cleanly', async () => {
      const unauthGeo = await app.invoke('GET', '/api/admin/visitors/geo/intelligence', { isAdmin: false });
      assert.strictEqual(unauthGeo.statusCode, 401);

      const allGeo = await app.invoke('GET', '/api/admin/visitors/geo/intelligence', { isAdmin: true, query: { range: 'all' } });
      assert.strictEqual(allGeo.statusCode, 200);
      assert.strictEqual(allGeo.payload.ok, true);
      assert.ok(allGeo.payload.totals.uniqueVisitors >= 1);
      assert.ok(Array.isArray(allGeo.payload.cities) && allGeo.payload.cities.length >= 1);
      assert.ok(Array.isArray(allGeo.payload.countries) && allGeo.payload.countries.length >= 1);
      assert.ok(allGeo.payload.highlights && allGeo.payload.highlights.topCity);

      const todayGeo = await app.invoke('GET', '/api/admin/visitors/geo/intelligence', { isAdmin: true, query: { range: 'today' } });
      assert.strictEqual(todayGeo.statusCode, 200);
      assert.strictEqual(todayGeo.payload.ok, true);

      const firstCity = allGeo.payload.cities[0].city;
      const exclGeo = await app.invoke('GET', '/api/admin/visitors/geo/intelligence', { isAdmin: true, query: { range: 'all', exclude: firstCity } });
      assert.strictEqual(exclGeo.statusCode, 200);
      assert.strictEqual(exclGeo.payload.cities.some(c => c.city === firstCity), false);
    });
  } finally {
    if (hadFile) fs.writeFileSync(settingsFile, origRaw, 'utf8');
    else if (fs.existsSync(settingsFile)) fs.unlinkSync(settingsFile);
  }

  await test('main Control Room files, server GET hook, cache-busted utils.js, and sw v13 are wired cleanly', () => {
    const dash = fs.readFileSync(path.join(__dirname, 'views', 'admin-dashboard.html'), 'utf8');
    assert.ok(dash.includes('/controlroom-assets/returning.css'));
    assert.ok(dash.includes('/controlroom-assets/returning.js'));
    assert.ok(dash.includes('/controlroom-assets/geo-ranking.css'));
    assert.ok(dash.includes('/controlroom-assets/geo-ranking.js'));
    assert.ok(dash.includes('data-view="returning"'));
    assert.ok(dash.includes('data-view="georanking"'));
    assert.strictEqual(dash.includes('sessionStorage'), false);

    const crJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'controlroom.js'), 'utf8');
    assert.ok(crJs.includes("viewKey === 'returning'"));
    assert.ok(crJs.includes("viewKey === 'georanking'"));
    assert.ok(crJs.includes('returningVisitor'));
    assert.ok(crJs.includes('returningSummary'));
    new vm.Script(crJs, { filename: 'controlroom.js' });

    const retJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'returning.js'), 'utf8');
    assert.strictEqual(retJs.includes('sessionStorage'), false);
    assert.ok(retJs.includes('LAST VISIT ALERT DIAGNOSTIC'));
    assert.ok(retJs.includes('enableServerPageVisitTelegram'));
    assert.ok(retJs.includes('notifyEveryVisit'));
    new vm.Script(retJs, { filename: 'returning.js' });

    const geoJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'geo-ranking.js'), 'utf8');
    assert.strictEqual(geoJs.includes('sessionStorage'), false);
    assert.ok(geoJs.includes('/api/admin/visitors/geo/intelligence'));
    new vm.Script(geoJs, { filename: 'geo-ranking.js' });

    const utilsJs = fs.readFileSync(path.join(__dirname, 'public', 'js', 'utils.js'), 'utf8');
    assert.ok(utilsJs.includes('startMonitorIfAllowed'));
    assert.ok(utilsJs.includes('telemetrySessionId'));
    assert.ok(utilsJs.includes('pc:consent-accepted'));
    assert.ok(utilsJs.includes('pc:auth-changed'));
    new vm.Script(utilsJs, { filename: 'utils.js' });

    const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('js/utils.js?v=13'));

    const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    assert.ok(serverJs.includes('sendServerPageVisitTelegram'));
    assert.ok(serverJs.includes("rel === 'js/utils.js'"));

    const sw = fs.readFileSync(path.join(__dirname, 'public', 'sw.js'), 'utf8');
    assert.ok(sw.includes('pixelcraft-ai-cache-v13'));
  });

  await test('returning.js and geo-ranking.js execute cleanly in DOM sandbox (no NaN reqId, rows render, search & consent work)', async () => {
    const retJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'returning.js'), 'utf8');
    const geoJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'geo-ranking.js'), 'utf8');

    const makeEl = (id = '') => ({
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      dataset: {},
      style: {},
      classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
      querySelectorAll() { return []; },
      addEventListener() {},
      appendChild() {},
      focus() {},
      setSelectionRange() {},
      onclick: null,
      oninput: null,
      onchange: null
    });

    const els = new Map();
    const getEl = (id) => {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    };
    const sandboxDoc = {
      getElementById: (id) => getEl(id),
      createElement: () => makeEl(''),
      body: { appendChild() {} },
      activeElement: null
    };

    const calls = [];
    const ctx = {
      window: null,
      document: sandboxDoc,
      console,
      setTimeout: (fn, ms) => (ms >= 2000 ? 0 : setTimeout(fn, 0)),
      clearTimeout,
      setInterval: () => 0,
      clearInterval,
      requestAnimationFrame: (fn) => fn(),
      URLSearchParams,
      AbortController,
      Date,
      Math,
      JSON,
      encodeURIComponent,
      decodeURIComponent,
      Promise
    };
    ctx.window = ctx;
    ctx.PixelCraftControlRoom = {
      toast() {},
      csrfHeaders: (h) => h || {},
      apiJson: async (url) => {
        calls.push(url);
        if (url.startsWith('/api/admin/visitors/summary')) {
          return {
            success: true,
            stats: {
              totalVisitors: 2, returningVisitors: 1, newVisitors: 1, repeatRate: 50,
              totalVisits: 3, totalReturnVisits: 1, onlineNow: 1,
              dayCounts: { today: 2, yesterday: 0, daybefore: 0 },
              consentCounts: { accepted: 1, rejected: 0, pending: 1 }
            }
          };
        }
        if (url.startsWith('/api/admin/visitors/list')) {
          const isChina = url.includes('search=china');
          const rows = isChina
            ? [{ _id: 'c1', shortCode: 'VIS-CN1', displayName: 'Beijing Guest', visitCount: 1, returnCount: 0, city: 'Beijing', country: 'China', consentStatus: 'pending', deviceType: 'Desktop', browser: 'Chrome' }]
            : [
                { _id: 'v1', shortCode: 'VIS-1', displayName: 'User One', visitCount: 2, returnCount: 1, city: 'Nanded', country: 'India', consentStatus: 'accepted', deviceType: 'Mobile', browser: 'Chrome' },
                { _id: 'c1', shortCode: 'VIS-CN1', displayName: 'Beijing Guest', visitCount: 1, returnCount: 0, city: 'Beijing', country: 'China', consentStatus: 'pending', deviceType: 'Desktop', browser: 'Chrome' }
              ];
          return { success: true, visitors: rows, total: rows.length, page: 1, totalPages: 1 };
        }
        if (url.startsWith('/api/admin/visitors/geo/intelligence')) {
          return {
            ok: true,
            totals: { uniqueVisitors: 2, totalVisits: 3, returnVisits: 1, returningVisitors: 1, returnRate: 50, totalCities: 2, visitedCountries: 2, onlineNow: 1, avgScrollDepth: 10 },
            cities: [
              { city: 'Nanded', country: 'India', countryCode: 'IN', uniqueVisitors: 1, totalVisits: 2, returnVisits: 1, avgScrollDepth: 20, avgDurationSeconds: 15, sharePercent: 66.7, onlineNow: 1, topDevice: 'Mobile', topBrowser: 'Chrome' },
              { city: 'Beijing', country: 'China', countryCode: 'CN', uniqueVisitors: 1, totalVisits: 1, returnVisits: 0, avgScrollDepth: 0, avgDurationSeconds: 0, sharePercent: 33.3, onlineNow: 0, topDevice: 'Desktop', topBrowser: 'Chrome' }
            ],
            countries: [
              { country: 'India', countryCode: 'IN', uniqueVisitors: 1, totalVisits: 2, returnVisits: 1, cityCount: 1, topCity: 'Nanded', topCityVisits: 2, avgScrollDepth: 20, avgDurationSeconds: 15, sharePercent: 66.7 },
              { country: 'China', countryCode: 'CN', uniqueVisitors: 1, totalVisits: 1, returnVisits: 0, cityCount: 1, topCity: 'Beijing', topCityVisits: 1, avgScrollDepth: 0, avgDurationSeconds: 0, sharePercent: 33.3 }
            ],
            highlights: { topCity: { city: 'Nanded', countryCode: 'IN', totalVisits: 2, uniqueVisitors: 1 } }
          };
        }
        return {};
      }
    };

    vm.runInNewContext(retJs, ctx, { filename: 'returning.js' });
    vm.runInNewContext(geoJs, ctx, { filename: 'geo-ranking.js' });

    await ctx.PixelCraftReturningMonitor.renderView();
    assert.ok(getEl('rv-match-count').textContent.includes('2 visitors'), `Expected 2 visitors badge, got: ${getEl('rv-match-count').textContent}`);
    assert.ok(getEl('rv-tbody').innerHTML.includes('VIS-1'), 'Expected VIS-1 row to render in #rv-tbody');
    assert.ok(getEl('rv-tbody').innerHTML.includes('Accepted'), 'Expected Accepted consent badge to render');
    assert.strictEqual(getEl('rv-tbody').innerHTML.includes('Loading leaderboard...'), false, 'Leaderboard must not stay stuck loading');

    // Trigger search input for "china"
    getEl('rv-search').oninput({ target: { value: 'china' } });
    await new Promise(r => setTimeout(r, 20));
    assert.ok(getEl('rv-match-count').textContent.includes('1 visitor'), `Expected 1 visitor match for china, got: ${getEl('rv-match-count').textContent}`);
    assert.ok(getEl('rv-tbody').innerHTML.includes('Beijing'));

    // Verify geo-ranking renders cleanly and persists shell across data updates
    await ctx.PixelCraftGeoRanking.renderView();
    assert.ok(getEl('gr-hero-slot').innerHTML.includes('Nanded'));
    assert.ok(getEl('gr-body-slot').innerHTML.includes('Beijing'));
    assert.ok(calls.some(u => u.startsWith('/api/admin/visitors/geo/intelligence')));
  });

  console.log(`\n📊 Verification Summary: ${passed}/${total} Tests Passed.`);
  process.exit(passed === total ? 0 : 1);
}

run();
