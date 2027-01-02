const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const Module = require('module');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-reports-test-'));
process.env.PIXELCRAFT_DATA_DIR = tmpDir;
process.env.NODE_ENV = 'test';
delete process.env.ANALYTICS_TELEGRAM_BOT_TOKEN;
delete process.env.ANALYTICS_TELEGRAM_CHAT_ID;

const postedCalls = [];
let mockAxiosFail = false;

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'mongoose') {
    return {
      connection: { readyState: 1 },
      models: {},
      Schema: class Schema { index() {} },
      model: () => ({})
    };
  }
  if (request === 'axios') {
    return {
      post: async (url, data, cfg) => {
        postedCalls.push({ url, data, cfg });
        if (mockAxiosFail) {
          const err = new Error(`Failed hitting ${url}`);
          err.response = { data: { description: `Unauthorized for ${url}` } };
          throw err;
        }
        return { data: { ok: true, result: { message_id: 101 } } };
      },
      get: async () => ({ data: { ok: true, result: {} } })
    };
  }
  if (request === 'form-data') {
    return class MockFormData {
      constructor() { this.fields = []; }
      append(name, value, meta) { this.fields.push({ name, value, meta }); }
      getHeaders() { return { 'content-type': 'multipart/form-data; boundary=mock' }; }
    };
  }
  return origLoad.apply(this, arguments);
};

const { WORLD_COUNTRIES, computeWorldCoverage } = require('./utils/worldCountries');
const { generateAnalyticsPdf, pdfTextSafe } = require('./utils/analyticsPdfGenerator');
const reportService = require('./utils/analyticsReportService');
const { registerAnalyticsReportRoutes } = require('./routes/analyticsReportRoutes');

let passed = 0;
let total = 0;
async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (e) {
    console.error(`  ❌ [FAIL] ${name}: ${e.message}`);
  }
}

function makeMockApp() {
  const routes = {};
  const add = (m) => (p, ...hs) => { routes[`${m} ${p}`] = hs; };
  return {
    get: add('GET'),
    post: add('POST'),
    invoke: async (m, p, { isAdmin = false, query = {}, body = {} } = {}) => {
      const hs = routes[`${m} ${p}`];
      if (!hs) throw new Error(`Route missing: ${m} ${p}`);
      const req = { query, body, headers: {}, isAdmin, params: {} };
      const res = {
        statusCode: 200,
        headers: {},
        body: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(obj) { this.body = obj; return this; },
        send(b) { this.body = b; return this; }
      };
      for (const h of hs) {
        let nextCalled = false;
        await h(req, res, () => { nextCalled = true; });
        if (!nextCalled) break;
      }
      return res;
    }
  };
}

function verifyPdfXrefAndStreams(buf) {
  const latin = buf.toString('latin1');
  assert.ok(latin.startsWith('%PDF-1.4\n'), 'PDF must start with %PDF-1.4');
  assert.ok(latin.trimEnd().endsWith('%%EOF'), 'PDF must end with %%EOF');

  const xrefMatch = latin.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(xrefMatch, 'Missing startxref pointer');
  const startxref = parseInt(xrefMatch[1], 10);
  assert.strictEqual(latin.slice(startxref, startxref + 5), 'xref\n', 'startxref must point directly to xref table');

  const xrefSection = latin.slice(startxref).split('trailer')[0].trim().split('\n');
  const headerParts = xrefSection[1].split(' ');
  const count = parseInt(headerParts[1], 10);
  assert.ok(count >= 10, `Expected >=10 PDF objects, got ${count}`);
  for (let i = 1; i < count; i++) {
    const line = xrefSection[2 + i];
    const objOffset = parseInt(line.slice(0, 10), 10);
    assert.ok(latin.slice(objOffset, objOffset + 12).startsWith(`${i} 0 obj\n`), `Object ${i} offset mismatch at ${objOffset}`);
  }

  // Decompress every FlateDecode stream
  const decompressed = [];
  let idx = 0;
  while (true) {
    const sPos = latin.indexOf('stream\n', idx);
    if (sPos === -1) break;
    const ePos = latin.indexOf('\nendstream', sPos + 7);
    assert.ok(ePos > sPos, 'Unclosed stream');
    const slice = buf.subarray(sPos + 7, ePos);
    const out = zlib.inflateSync(slice).toString('latin1');
    decompressed.push(out);
    idx = ePos + 10;
  }
  assert.strictEqual(decompressed.length, 4, `Expected 4 decompressed page streams, got ${decompressed.length}`);
  return decompressed.join('\n');
}

async function run() {
  console.log('🧪 Running Ultra-Pro PDF Analytics Report & Dedicated Bot Test Suite...\n');

  const now = new Date();
  const sampleVisitors = [
    {
      shortCode: 'VIS-IND01', alias: 'Swapnil Mobile', userName: 'Swapnil', visitCount: 12, returnCount: 11,
      isReturning: true, totalPageViews: 28, totalActiveSeconds: 420, avgScrollDepthPercent: 68, maxScrollDepthPercent: 95,
      loyaltyTier: 'Legend', consentStatus: 'accepted', trafficSource: 'Direct', deviceType: 'Mobile', browser: 'Chrome',
      city: 'Nanded', country: 'India', countryCode: 'IN', lat: 19.16, lon: 77.31, lastSeenAt: now, toolsOpenedCount: 4, downloadsCount: 2,
      topPages: [{ path: '/', count: 10, maxScroll: 95 }, { path: '/tools/image-compressor.html', count: 6, maxScroll: 80 }],
      topTools: [{ name: 'Image Compressor', opens: 6, completions: 4, downloads: 2 }],
      sessionHistory: [{ startedAt: now, isReturningSession: true }]
    },
    {
      shortCode: 'VIS-CN01', visitCount: 2, returnCount: 1,
      isReturning: true, totalPageViews: 4, totalActiveSeconds: 85, avgScrollDepthPercent: 40, maxScrollDepthPercent: 55,
      loyaltyTier: 'Returning', consentStatus: 'pending', trafficSource: 'Organic Search', deviceType: 'Desktop', browser: 'Chrome',
      city: 'Beijing', country: 'China', countryCode: 'CN', lat: 39.90, lon: 116.40, lastSeenAt: now, toolsOpenedCount: 1, downloadsCount: 0,
      topPages: [{ path: '/tools/pdf-to-link.html', count: 2, maxScroll: 55 }],
      topTools: [{ name: 'PDF to Link', opens: 2, completions: 1, downloads: 0 }],
      sessionHistory: [{ startedAt: now, isReturningSession: false }]
    },
    {
      shortCode: 'VIS-US01', visitCount: 1, returnCount: 0,
      isReturning: false, totalPageViews: 1, totalActiveSeconds: 20, avgScrollDepthPercent: 15, maxScrollDepthPercent: 15,
      loyaltyTier: 'New', consentStatus: 'rejected', trafficSource: 'Social', deviceType: 'Desktop', browser: 'Edge',
      city: 'San Jose', country: 'USA', countryCode: 'US', lat: 37.33, lon: -121.88, lastSeenAt: now, toolsOpenedCount: 0, downloadsCount: 0,
      topPages: [{ path: '/', count: 1, maxScroll: 15 }], topTools: [],
      sessionHistory: [{ startedAt: now, isReturningSession: false }]
    }
  ];

  const makeModel = (rows) => ({
    find: () => {
      const q = {
        select: () => q,
        sort: () => q,
        limit: () => q,
        lean: async () => rows
      };
      return q;
    },
    countDocuments: async () => 5
  });

  const mockDeps = {
    Visitor: makeModel(sampleVisitors),
    User: { countDocuments: async () => 7 },
    ToolTelemetryEvent: makeModel([
      { sessionId: 'srv_demo1', toolName: 'Homepage', ipAddress: '152.56.xxx.xxx', geo: { city: 'Nanded', country: 'India' }, activeDeltaSeconds: 32, deviceType: 'mobile', browser: 'Chrome', timestamp: now }
    ])
  };

  try {
    await test('worldCountries lists exactly 195 unique UN nations and resolves aliases', () => {
      assert.strictEqual(WORLD_COUNTRIES.length, 195);
      const codes = new Set(WORLD_COUNTRIES.map(c => c[0]));
      assert.strictEqual(codes.size, 195);
      const cov = computeWorldCoverage([
        { country: 'USA', countryCode: '' },
        { country: 'India', countryCode: 'IN' },
        { country: 'UAE', countryCode: 'AE' }
      ]);
      assert.strictEqual(cov.visitedCount, 3);
      assert.strictEqual(cov.unvisitedCount, 192);
      assert.strictEqual(cov.regions.length, 5);
    });

    await test('pdfTextSafe escapes PDF delimiters and strips unsupported emoji safely', () => {
      const cleaned = pdfTextSafe('🔥 Top (City) — Nanded\\India → 100% ✓');
      assert.strictEqual(cleaned.includes('🔥'), false);
      assert.ok(cleaned.includes('\\(City\\)'));
      assert.ok(cleaned.includes('\\\\'));
      assert.ok(cleaned.includes('->'));
    });

    await test('buildReportData aggregates weekly report with delta comparisons & world map pins', async () => {
      const data = await reportService.buildReportData('weekly', mockDeps);
      assert.strictEqual(data.period, 'weekly');
      assert.strictEqual(data.summary.totalVisitors, 3);
      assert.strictEqual(data.summary.returningVisitors, 2);
      assert.strictEqual(data.consentCounts.accepted, 1);
      assert.strictEqual(data.consentCounts.rejected, 1);
      assert.strictEqual(data.consentCounts.pending, 1);
      assert.strictEqual(data.world.visitedCount, 3);
      assert.ok(data.geoPins.length === 3);
      assert.strictEqual(data.highlights.topCity.city, 'Nanded');
      assert.ok(data.comparison && typeof data.comparison.visitsDelta === 'number');
    });

    await test('generateAnalyticsPdf produces valid 4-page compressed vector PDF with exact xref offsets', async () => {
      const data = await reportService.buildReportData('monthly', mockDeps);
      const pdf = generateAnalyticsPdf(data);
      assert.strictEqual(pdf.pages, 4);
      assert.ok(pdf.sizeBytes > 3000, `PDF unexpectedly small: ${pdf.sizeBytes} bytes`);
      const text = verifyPdfXrefAndStreams(pdf.buffer);
      assert.ok(text.includes('PIXELCRAFT AI'));
      assert.ok(text.includes('Nanded'));
      assert.ok(text.includes('Beijing'));
      assert.ok(text.includes('WORLD COVERAGE'));
      assert.ok(text.includes('TOP RETURNING VISITORS LEADERBOARD'));
      assert.ok(text.includes('RECENT GUEST SESSIONS'));
      assert.ok(text.includes('PAGE 4 / 4'));
    });

    await test('Settings validate bot token/chat ID, never leak raw secrets, and sendReportPdfToBot dispatches multipart PDF', async () => {
      assert.throws(() => reportService.updateSettings({ botToken: 'bad-token' }));
      assert.throws(() => reportService.updateSettings({ chatId: '@mybotname' }));

      const saved = reportService.updateSettings({
        botToken: '123456789:ABCDEFGHijklmnopQRSTUVWXYZ_123456',
        chatId: '987654321',
        sendHourIst: 8,
        autoDaily: true,
        autoWeekly: true,
        autoMonthly: true
      });
      assert.strictEqual(saved.bot.dedicatedConfigured, true);
      assert.strictEqual(JSON.stringify(saved).includes('ABCDEFGHijklmnop'), false, 'Raw bot token must NEVER appear in API payload');

      const sendRes = await reportService.sendReportPdfToBot('daily', mockDeps, { trigger: 'manual' });
      assert.strictEqual(sendRes.ok, true);
      assert.strictEqual(postedCalls.length, 1);
      assert.ok(postedCalls[0].url.endsWith('/sendDocument'));
      const docField = postedCalls[0].data.fields.find(f => f.name === 'document');
      assert.ok(docField && docField.meta.contentType === 'application/pdf');
      assert.ok(Buffer.isBuffer(docField.value) && docField.value.subarray(0, 5).toString() === '%PDF-');

      // Token must be redacted if Telegram rejects
      mockAxiosFail = true;
      const failTest = await reportService.testAnalyticsBot();
      mockAxiosFail = false;
      assert.strictEqual(failTest.ok, false);
      assert.strictEqual(failTest.error.includes('ABCDEFGHijklmnop'), false, 'Bot token must be redacted in errors');
    });

    await test('Report HTTP routes enforce admin auth and stream application/pdf inline/attachment', async () => {
      const app = makeMockApp();
      const requireAdminSession = (req, res, next) => req.isAdmin ? next() : res.status(401).json({ error: 'Unauthorized' });
      registerAnalyticsReportRoutes(app, { requireAdminSession, ...mockDeps });

      const unauth = await app.invoke('GET', '/api/admin/reports/pdf', { isAdmin: false, query: { period: 'daily' } });
      assert.strictEqual(unauth.statusCode, 401);

      const pdfRes = await app.invoke('GET', '/api/admin/reports/pdf', { isAdmin: true, query: { period: 'weekly', download: '1' } });
      assert.strictEqual(pdfRes.statusCode, 200);
      assert.strictEqual(pdfRes.headers['Content-Type'], 'application/pdf');
      assert.ok(String(pdfRes.headers['Content-Disposition']).includes('attachment;'));
      assert.ok(Buffer.isBuffer(pdfRes.body) && pdfRes.body.subarray(0, 8).toString('latin1') === '%PDF-1.4');
    });

    await test('reports.js renders cleanly in DOM sandbox without sessionStorage & HTML/server wiring is intact', async () => {
      const repJs = fs.readFileSync(path.join(__dirname, 'views', 'controlroom', 'reports.js'), 'utf8');
      assert.strictEqual(repJs.includes('sessionStorage'), false);
      new vm.Script(repJs, { filename: 'reports.js' });

      const makeEl = (id = '') => ({
        id, innerHTML: '', textContent: '', value: '', checked: false, src: '', dataset: {},
        style: {}, querySelectorAll() { return []; }, onclick: null, onchange: null
      });
      const els = new Map();
      const getEl = (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
      const ctx = {
        window: null,
        document: { getElementById: getEl },
        console,
        setTimeout: () => 0,
        Date, Math, JSON, Array, Number, String, Boolean, encodeURIComponent, parseInt
      };
      ctx.window = ctx;
      ctx.PixelCraftControlRoom = {
        toast() {},
        csrfHeaders: (h) => h || {},
        apiJson: async () => reportService.getPublicSettingsPayload()
      };
      vm.runInNewContext(repJs, ctx, { filename: 'reports.js' });
      await ctx.PixelCraftReportsHub.renderView();
      assert.ok(getEl('mc-stage').innerHTML.includes('Automated PDF Analytics Reports Hub'));
      assert.ok(getEl('mc-stage').innerHTML.includes('ANALYTICS_TELEGRAM_BOT_TOKEN'));
      assert.ok(getEl('rp-preview-frame').src.includes('/api/admin/reports/pdf?period=daily'));

      const dash = fs.readFileSync(path.join(__dirname, 'views', 'admin-dashboard.html'), 'utf8');
      assert.ok(dash.includes('/controlroom-assets/reports.css'));
      assert.ok(dash.includes('/controlroom-assets/reports.js'));
      assert.ok(dash.includes('data-view="reports"'));

      const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
      assert.ok(serverJs.includes('registerAnalyticsReportRoutes'));
      assert.ok(serverJs.includes('startAnalyticsReportScheduler'));
      assert.ok(serverJs.includes("'reports.js'"));
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\n📊 Analytics Report Verification Summary: ${passed}/${total} Tests Passed.`);
  process.exit(passed === total ? 0 : 1);
}

run();
