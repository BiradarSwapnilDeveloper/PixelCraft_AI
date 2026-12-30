// Comprehensive Verification Suite: Returning Visitor & Total Monitor (main architecture)
// Run via: node test_visitor_monitor.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const sentTelegrams = [];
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
      sendTelegramRuleAlert: async (ruleKey, msg) => {
        sentTelegrams.push({ text: msg, ruleKey, kind: 'rule' });
        return true;
      },
      sendTelegramRuleAlertWithMap: async (ruleKey, msg, coords) => {
        sentTelegrams.push({ text: msg, ruleKey, coords, kind: 'map' });
        return { ok: true };
      },
      resolveTelegramCredentials: async () => ({ token: 'test-token', chatId: '123456', source: 'test' })
    };
  }
  if (request.endsWith('telemetryStore') || request.endsWith('telemetryStore.js')) {
    return {
      resolveIpGeo: async () => ({ city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN', isp: 'Reliance Jio', lat: 18.5204, lon: 73.8567, geoPrecision: 'city' })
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
      if (k === '$and') { if (!v.every(s => match(doc, s))) return false; continue; }
      const dv = doc[k];
      if (v && typeof v === 'object' && !(v instanceof RegExp) && !(v instanceof Date)) {
        if ('$ne' in v && dv === v.$ne) return false;
        if ('$gte' in v) {
          const a = dv instanceof Date ? dv.getTime() : dv;
          const b = v.$gte instanceof Date ? v.$gte.getTime() : v.$gte;
          if (!(a >= b)) return false;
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
    enableNewVisitorTelegram: false,
    enableReturningTelegram: true,
    enableScrollSummaryTelegram: true,
    minReturnTelegramCooldownMinutes: 0,
    ignoreBots: true,
    maskIpInTelegram: true
  });

  try {
    const vid = 'v_mainbranch0001';
    let sess1 = '';

    await test('First visit stores visitor with Geo coords and does NOT duplicate main Guest Visit Telegram alert', async () => {
      sentTelegrams.length = 0;
      const res = await app.invoke('POST', '/api/monitor/visit', {
        body: { visitorId: vid, page: '/', referrer: 'https://www.google.com/', isNewTabSession: true }
      });
      await flushAsync();
      assert.strictEqual(res.payload.visitCount, 1);
      assert.strictEqual(res.payload.returnCount, 0);
      sess1 = res.payload.sessionId;
      const vDoc = await Visitor.findOne({ visitorId: vid });
      assert.strictEqual(vDoc.city, 'Pune');
      assert.strictEqual(vDoc.lat, 18.5204);
      assert.strictEqual(sentTelegrams.length, 0, 'Duplicate new-visitor TG alert must stay off by default on main');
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

    await test('Returning visit fires Telegram Map Alert with prev scroll %, 3D Earth link, and coords', async () => {
      sentTelegrams.length = 0;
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

    await test('Admin endpoints enforce auth, return Vault-ready status, and neutralize CSV export', async () => {
      const unauth = await app.invoke('GET', '/api/admin/visitors/summary', { isAdmin: false });
      assert.strictEqual(unauth.statusCode, 401);
      const cfgRes = await app.invoke('GET', '/api/admin/monitor/settings', { isAdmin: true });
      assert.strictEqual(cfgRes.payload.telegramConfigured, true);
      const vDoc = await Visitor.findOne({ visitorId: vid });
      await app.invoke('POST', '/api/admin/visitors/update-meta', { isAdmin: true, body: { id: vDoc._id, alias: '=HYPERLINK("x")' } });
      const csv = await app.invoke('GET', '/api/admin/visitors/export', { isAdmin: true, query: { format: 'csv', filter: 'returning' } });
      assert.ok(csv.payload.includes("'=HYPERLINK"));
    });
  } finally {
    if (hadFile) fs.writeFileSync(settingsFile, origRaw, 'utf8');
    else if (fs.existsSync(settingsFile)) fs.unlinkSync(settingsFile);
  }

  await test('main Control Room files wire returning.js, returning.css, rail item, and valid JS syntax', () => {
    const dash = fs.readFileSync(path.join(__dirname, 'views', 'admin-dashboard.html'), 'utf8');
    assert.ok(dash.includes('/controlroom-assets/returning.css'));
    assert.ok(dash.includes('/controlroom-assets/returning.js'));
    assert.ok(dash.includes('data-view="returning"'));
    assert.strictEqual(dash.includes('sessionStorage'), false);

    const crJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'controlroom.js'), 'utf8');
    assert.ok(crJs.includes("viewKey === 'returning'"));
    assert.ok(crJs.includes('returningVisitor'));
    assert.ok(crJs.includes('returningSummary'));
    new vm.Script(crJs, { filename: 'controlroom.js' });

    const retJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'returning.js'), 'utf8');
    assert.strictEqual(retJs.includes('sessionStorage'), false);
    new vm.Script(retJs, { filename: 'returning.js' });

    const sw = fs.readFileSync(path.join(__dirname, 'public', 'sw.js'), 'utf8');
    assert.ok(sw.includes('pixelcraft-ai-cache-v11'));
  });

  console.log(`\n📊 Verification Summary: ${passed}/${total} Tests Passed.`);
  process.exit(passed === total ? 0 : 1);
}

run();
