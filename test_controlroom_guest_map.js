'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ISOLATED_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcr-map-data-'));
process.env.PIXELCRAFT_DATA_DIR = ISOLATED_DATA_DIR;

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

function findBrowserExecutable() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  for (const bin of ['google-chrome', 'chromium', 'chrome', 'msedge']) {
    const res = spawnSync(cmd, [bin], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  }
  throw new Error('No headless browser found');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function httpRequest(port, method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = Object.assign({ Host: `127.0.0.1:${port}`, Connection: 'close' }, headers);
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, agent: false, headers: reqHeaders, timeout: 10000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout calling ${method} ${urlPath}`)));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await httpRequest(port, 'GET', '/api/health');
      if (r.status === 200) return;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Server did not become healthy');
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
      this.ws.addEventListener('message', ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        } else if (msg.method) {
          for (const fn of this.listeners) { try { fn(msg); } catch (_) {} }
        }
      });
    });
  }
  send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }
  onEvent(fn) {
    this.listeners.push(fn);
    return () => { const idx = this.listeners.indexOf(fn); if (idx >= 0) this.listeners.splice(idx, 1); };
  }
  async createPage() {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    await this.send('Page.enable', {}, sessionId);
    await this.send('Runtime.enable', {}, sessionId);
    return { browserContextId, targetId, sessionId };
  }
  async closeContext(ctx) {
    if (!ctx) return;
    await this.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId }).catch(() => {});
  }
  async evalJs(sessionId, expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (res.exceptionDetails) {
      const detail = (res.exceptionDetails.exception && (res.exceptionDetails.exception.description || res.exceptionDetails.exception.value)) || res.exceptionDetails.text;
      throw new Error(`JS Exception: ${detail}`);
    }
    return res.result ? res.result.value : undefined;
  }
  close() { if (this.ws) this.ws.close(); }
}

async function launchBrowser() {
  const exe = findBrowserExecutable();
  const port = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcr-map-cdp-'));
  const proc = spawn(exe, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu'
  ], { stdio: 'ignore' });
  const start = Date.now();
  while (Date.now() - start < 15000) {
    try {
      const ver = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}/json/version`, res => {
          let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d)));
        }).on('error', reject);
      });
      if (ver.webSocketDebuggerUrl) return { proc, wsUrl: ver.webSocketDebuggerUrl, userDataDir };
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Browser CDP startup timed out');
}

async function main() {
  let passed = 0;
  let failed = 0;
  const pass = (msg) => { passed++; console.log(`  ✅ [PASS] ${msg}`); };
  const fail = (msg, err) => { failed++; console.error(`  ❌ [FAIL] ${msg}:`, err && err.stack ? err.stack : err); };

  console.log('🗺️ Starting Control Room Guest Map & Satellite Verification Suite...\n');

  const port = await getFreePort();
  const adminKey = 'GuestMapAdminSecret_2026!';
  const srvProc = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      NODE_ENV: 'test',
      ADMIN_PASSWORD: adminKey,
      SESSION_SECRET: 'test-session-secret-guest-map-64chars-0123456789abcdef',
      PIXELCRAFT_DATA_DIR: ISOLATED_DATA_DIR,
      MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_test_db'
    }),
    stdio: 'ignore'
  });

  let browser = null;
  let cdp = null;
  try {
    await waitForHealth(port);

    // 1. Vendored Leaflet assets gated behind admin auth
    const unauthJs = await httpRequest(port, 'GET', '/controlroom-assets/leaflet.js');
    assert.strictEqual(unauthJs.status, 401);
    const unauthCss = await httpRequest(port, 'GET', '/controlroom-assets/leaflet.css');
    assert.strictEqual(unauthCss.status, 401);

    const loginRes = await httpRequest(port, 'POST', '/api/admin/login', {}, { password: adminKey });
    assert.strictEqual(loginRes.status, 200);
    const cookie = (loginRes.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
    assert(cookie, 'Admin session cookie required');

    const authJs = await httpRequest(port, 'GET', '/controlroom-assets/leaflet.js', { Cookie: cookie });
    assert.strictEqual(authJs.status, 200);
    assert(authJs.body.includes('Leaflet'), 'Vendored leaflet.js must load cleanly');
    const authCss = await httpRequest(port, 'GET', '/controlroom-assets/leaflet.css', { Cookie: cookie });
    assert.strictEqual(authCss.status, 200);
    assert(authCss.body.includes('.leaflet-container'), 'Vendored leaflet.css must load cleanly');
    pass('Leaflet JS & CSS assets are served securely behind admin auth');

    // 2. Guest telemetry with city coordinates + fallback centroid resolution
    const sidCoords = 'guest_map_pune_' + Date.now();
    await httpRequest(port, 'POST', '/api/telemetry/event', {
      'X-Forwarded-For': '49.36.128.45'
    }, {
      sessionId: sidCoords,
      toolId: 'qr-generator',
      eventType: 'complete',
      activeDeltaSeconds: 22,
      geo: {
        city: 'Pune',
        region: 'Maharashtra',
        country: 'India',
        countryCode: 'IN',
        isp: 'Jio Fiber',
        lat: 18.5204,
        lon: 73.8567,
        label: 'Pune, Maharashtra, India'
      }
    });
    const tracePune = JSON.parse((await httpRequest(port, 'GET', `/api/admin/guests/trace?sessionId=${encodeURIComponent(sidCoords)}`, { Cookie: cookie })).body);
    assert.strictEqual(tracePune.summary.location.city, 'Pune');
    assert(Math.abs(tracePune.summary.location.lat - 18.52) < 0.02, 'Guest trace must preserve lat');
    assert(Math.abs(tracePune.summary.location.lon - 73.857) < 0.02, 'Guest trace must preserve lon');
    assert(Array.isArray(tracePune.geoPoints) && tracePune.geoPoints.length >= 1, 'Guest trace must return geoPoints array');

    const sidFallback = 'guest_map_centroid_' + Date.now();
    await httpRequest(port, 'POST', '/api/telemetry/event', {
      'X-Forwarded-For': '49.36.128.90'
    }, {
      sessionId: sidFallback,
      toolId: 'image-compressor',
      eventType: 'session_start',
      geo: {
        country: 'India',
        countryCode: 'IN',
        label: 'India'
      }
    });
    const traceCentroid = JSON.parse((await httpRequest(port, 'GET', `/api/admin/guests/trace?sessionId=${encodeURIComponent(sidFallback)}`, { Cookie: cookie })).body);
    assert(traceCentroid.summary.location.lat !== null && traceCentroid.summary.location.lon !== null, 'Country fallback must resolve centroid coordinates when lat/lon missing');
    pass('Guest trace API preserves exact coordinates and resolves country centroid fallback');

    // 3. Headless Chrome Browser UI/UX Verification
    browser = await launchBrowser();
    cdp = new CDPClient(browser.wsUrl);
    await cdp.connect();
    const page = await cdp.createPage();
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 860, deviceScaleFactor: 1, mobile: false }, page.sessionId);
      const pageErrors = [];

      // Intercept external tile requests so Headless Chrome doesn't hang or wait on remote tile servers, while verifying exact Google tile URLs!
      const requestedTileUrls = [];
      await cdp.send('Fetch.enable', {
        patterns: [
          { urlPattern: `*127.0.0.1:${port}/api/admin/overview*`, requestStage: 'Request' },
          { urlPattern: `*127.0.0.1:${port}/api/admin/users/*/dossier*`, requestStage: 'Request' },
          { urlPattern: '*://mt*.google.com/vt/*', requestStage: 'Request' },
          { urlPattern: '*://maps.google.com/*', requestStage: 'Request' }
        ]
      }, page.sessionId);

      // 1x1 transparent PNG bytes
      const dummyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

      cdp.onEvent(async (msg) => {
        if (msg.method === 'Runtime.exceptionThrown' && msg.sessionId === page.sessionId) {
          pageErrors.push(msg.params.exceptionDetails.text);
        }
        if (msg.method === 'Fetch.requestPaused' && msg.sessionId === page.sessionId) {
          const { requestId, request } = msg.params;
          if (request.url.includes('google.com/vt/')) {
            requestedTileUrls.push(request.url);
            await cdp.send('Fetch.fulfillRequest', {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'image/png' }],
              body: dummyPngB64
            }, page.sessionId).catch(() => {});
            return;
          }
          if (request.url.includes('maps.google.com/')) {
            requestedTileUrls.push(request.url);
            await cdp.send('Fetch.fulfillRequest', {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
              body: Buffer.from('<html><body>Google Embed Mock</body></html>', 'utf8').toString('base64')
            }, page.sessionId).catch(() => {});
            return;
          }
          if (request.url.includes('/api/admin/overview')) {
            const mockOverview = {
              success: true,
              range: '7d',
              kpis: { registeredUsers: 1, bannedUsers: 0, liveUsersNow: 1, liveToolsNow: 1, liveWebsiteNow: 0, totalSessions: 2, signedInSessions: 1, guestSessions: 1, totalActiveSeconds: 180 },
              cohorts: { activeLast24h: 1, activeLast7d: 1, returningRate: 100 },
              heatmap: Array.from({ length: 7 }, () => Array(24).fill(0)),
              hourlyWatch: Array(24).fill(0),
              hourlyEvents: Array(24).fill(0),
              anomalies: [],
              toolMatrix: [],
              journeys: [],
              blogAttribution: [],
              recentSignedInActivity: [{
                userId: '65f000000000000000000099',
                userName: 'Swapnil Tester',
                userEmail: 'swapnil.tester@gmail.com',
                toolId: 'qr-generator',
                toolName: 'QR Generator',
                activeSeconds: 95,
                location: { city: 'Pune', region: 'Maharashtra', country: 'India', lat: 18.5204, lon: 73.8567, label: 'Pune, Maharashtra, India' },
                subFeatures: ['payload:url']
              }],
              recentGuestActivity: [{
                sessionId: sidCoords,
                toolId: 'qr-generator',
                toolName: 'QR Code Studio',
                activeSeconds: 22,
                idleSeconds: 2,
                completions: 1,
                downloads: 0,
                errors: 0,
                ipAddress: '49.36.128.0/24',
                ipMasked: true,
                location: { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN', isp: 'Jio Fiber', lat: 18.52, lon: 73.86, label: 'Pune, Maharashtra, India', geoPrecision: 'city' },
                forensicIds: [],
                subFeatures: ['payload:upi'],
                deviceType: 'desktop',
                browser: 'Chrome',
                os: 'Windows',
                endedAt: new Date().toISOString()
              }],
              users: [{
                _id: '65f000000000000000000099',
                name: 'Swapnil Tester',
                email: 'swapnil.tester@gmail.com',
                powerScore: 88,
                activeTimeSpentSeconds: 95,
                totalTimeSpentSeconds: 120,
                loginCount: 2,
                logoutCount: 0,
                lastToolUsed: 'QR Generator',
                lastLogin: new Date().toISOString(),
                isBanned: false,
                priorityTrace: false,
                tags: []
              }]
            };
            await cdp.send('Fetch.fulfillRequest', {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: Buffer.from(JSON.stringify(mockOverview), 'utf8').toString('base64')
            }, page.sessionId).catch(() => {});
            return;
          }
          if (request.url.includes('/api/admin/users/65f000000000000000000099/dossier')) {
            const mockDossier = {
              success: true,
              powerScore: 88,
              user: {
                _id: '65f000000000000000000099',
                googleId: 'g-123456',
                name: 'Swapnil Tester',
                email: 'swapnil.tester@gmail.com',
                createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
                lastLogin: new Date().toISOString(),
                lastIp: '49.36.128.45',
                lastLoginIp: '49.36.128.45',
                loginCount: 2,
                logoutCount: 0,
                toolsUsedCount: 3,
                activeTimeSpentSeconds: 95,
                totalTimeSpentSeconds: 120,
                lastDeviceSummary: { deviceType: 'desktop', browser: 'Chrome', os: 'Windows' }
              },
              lastLocation: { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN', isp: 'Jio Fiber', lat: 18.5204, lon: 73.8567, geoPrecision: 'city', label: 'Pune, Maharashtra, India' },
              lastLoginLocation: { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN', isp: 'Jio Fiber', lat: 18.5204, lon: 73.8567, geoPrecision: 'city', label: 'Pune, Maharashtra, India' },
              loginLocations: [
                { city: 'Pune', region: 'Maharashtra', country: 'India', lat: 18.5204, lon: 73.8567, geoPrecision: 'city', label: 'Pune, Maharashtra, India', ip: '49.36.128.45', loginAt: new Date().toISOString() },
                { city: 'Mumbai', region: 'Maharashtra', country: 'India', lat: 19.076, lon: 72.8777, geoPrecision: 'city', label: 'Mumbai, Maharashtra, India', ip: '103.50.10.20', loginAt: new Date(Date.now() - 86400000).toISOString() }
              ],
              hourlyActivity: Array(24).fill(5),
              toolBreakdown: [],
              topSubFeatures: [],
              journeyChains: [],
              recentSessions: []
            };
            await cdp.send('Fetch.fulfillRequest', {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: Buffer.from(JSON.stringify(mockDossier), 'utf8').toString('base64')
            }, page.sessionId).catch(() => {});
            return;
          }
          await cdp.send('Fetch.continueRequest', { requestId }, page.sessionId).catch(() => {});
        }
      });

      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/controlroommanage` }, page.sessionId);
      await new Promise(r => setTimeout(r, 700));
      const loggedIn = await cdp.evalJs(page.sessionId, `(async () => {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: ${JSON.stringify(adminKey)} })
        });
        return res.ok;
      })()`);
      assert.strictEqual(loggedIn, true, 'Admin gate browser login failed');

      await cdp.send('Page.reload', {}, page.sessionId);
      const ready = await cdp.evalJs(page.sessionId, `(async () => {
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('[data-view="guests"]') && document.querySelector('#mc-stage .kpi-grid') && typeof window.L !== 'undefined') return true;
          await new Promise(r => setTimeout(r, 200));
        }
        return false;
      })()`);
      assert.strictEqual(ready, true, 'Control Room dashboard & Leaflet failed to initialize');

      // Navigate to Guest Geo Tracer view and click the guest user row
      await cdp.evalJs(page.sessionId, `document.querySelector('[data-view="guests"]').click()`);
      const guestRowCoords = await cdp.evalJs(page.sessionId, `(async () => {
        for (let i = 0; i < 30; i++) {
          const row = document.querySelector('[data-trace-guest-sid="${sidCoords}"]');
          if (row) {
            const r = row.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
          await new Promise(r => setTimeout(r, 150));
        }
        return null;
      })()`);
      assert(guestRowCoords, 'Guest user row not rendered in Guest Geo Tracer');

      // Real mouse click on guest row
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: guestRowCoords.x, y: guestRowCoords.y, button: 'left', clickCount: 1 }, page.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: guestRowCoords.x, y: guestRowCoords.y, button: 'left', clickCount: 1 }, page.sessionId);

      // Wait for guest map to mount inside drawer
      const mapBoot = await cdp.evalJs(page.sessionId, `(async () => {
        for (let i = 0; i < 40; i++) {
          const host = document.getElementById('dos-guest-map-host');
          const card = host && host.querySelector('.cr-map-card');
          const canvas = host && host.querySelector('.leaflet-container');
          const pin = host && host.querySelector('.cr-map-pin');
          if (card && canvas && pin) {
            await new Promise(r => setTimeout(r, 350));
            const rect = canvas.getBoundingClientRect();
            return {
              drawerOpen: document.getElementById('dossier-drawer').classList.contains('open'),
              mode: card.dataset.mapMode,
              zoom: Number(card.dataset.mapZoomLevel),
              readout: host.querySelector('[data-map-zoom-readout]').textContent.trim(),
              sliderVal: Number(host.querySelector('.cr-map-zoom-slider').value),
              coordsText: host.querySelector('[data-map-coords-text]').textContent.trim(),
              extHref: host.querySelector('[data-map-ext-link]').getAttribute('href'),
              width: rect.width,
              height: rect.height
            };
          }
          await new Promise(r => setTimeout(r, 150));
        }
        return null;
      })()`);

      assert(mapBoot && mapBoot.drawerOpen, 'Drawer did not open on guest click');
      assert(mapBoot.width > 300 && mapBoot.height >= 240, `Map canvas size invalid: ${mapBoot.width}x${mapBoot.height}`);
      assert.strictEqual(mapBoot.mode, 'satellite', 'Default map mode should be Satellite View');
      assert.strictEqual(mapBoot.zoom, 14, 'City precision guest pin should start at zoom 14');
      assert.strictEqual(mapBoot.readout, 'Z14');
      assert(mapBoot.coordsText.includes('18.52') && mapBoot.coordsText.includes('73.857'), `Unexpected coords text: ${mapBoot.coordsText}`);
      assert(mapBoot.extHref.includes('google.com/maps'), 'External Google Maps link missing');
      assert(requestedTileUrls.some(u => u.includes('lyrs=y')), 'Expected Google Hybrid Satellite tile requests (lyrs=y)');
      pass('Clicking a guest user opens trace drawer with interactive Google Satellite map & exact pin');

      // Test Zoom In (+), Zoom Out (-), Slider, Re-center, and Boundary clamping
      const zoomCheck = await cdp.evalJs(page.sessionId, `(async () => {
        const host = document.getElementById('dos-guest-map-host');
        const zin = host.querySelector('[data-map-zoom="in"]');
        const zout = host.querySelector('[data-map-zoom="out"]');
        const slider = host.querySelector('.cr-map-zoom-slider');
        const recenter = host.querySelector('[data-map-recenter]');

        zin.click();
        await new Promise(r => setTimeout(r, 150));
        zin.click();
        await new Promise(r => setTimeout(r, 250));
        const afterZoomIn = {
          attr: Number(host.querySelector('.cr-map-card').dataset.mapZoomLevel),
          leafletZoom: host.__pcMap.map.getZoom(),
          readout: host.querySelector('[data-map-zoom-readout]').textContent.trim()
        };

        zout.click();
        await new Promise(r => setTimeout(r, 150));
        zout.click();
        await new Promise(r => setTimeout(r, 150));
        zout.click();
        await new Promise(r => setTimeout(r, 250));
        const afterZoomOut = {
          attr: Number(host.querySelector('.cr-map-card').dataset.mapZoomLevel),
          leafletZoom: host.__pcMap.map.getZoom(),
          readout: host.querySelector('[data-map-zoom-readout]').textContent.trim()
        };

        slider.value = '6';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 250));
        const afterSlider = {
          attr: Number(host.querySelector('.cr-map-card').dataset.mapZoomLevel),
          leafletZoom: host.__pcMap.map.getZoom()
        };

        // Clamp bounds check
        slider.value = '20';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 200));
        const atMaxDisabled = zin.disabled;

        slider.value = '2';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 200));
        const atMinDisabled = zout.disabled;

        recenter.click();
        await new Promise(r => setTimeout(r, 250));
        const afterRecenter = Number(host.querySelector('.cr-map-card').dataset.mapZoomLevel);

        return { afterZoomIn, afterZoomOut, afterSlider, atMaxDisabled, atMinDisabled, afterRecenter };
      })()`);

      assert.strictEqual(zoomCheck.afterZoomIn.leafletZoom, 16, 'Zoom In (+) failed to reach 16');
      assert.strictEqual(zoomCheck.afterZoomIn.readout, 'Z16');
      assert.strictEqual(zoomCheck.afterZoomOut.leafletZoom, 13, 'Zoom Out (-) failed to reach 13');
      assert.strictEqual(zoomCheck.afterZoomOut.readout, 'Z13');
      assert.strictEqual(zoomCheck.afterSlider.leafletZoom, 6, 'Zoom slider failed to set zoom 6');
      assert.strictEqual(zoomCheck.atMaxDisabled, true, 'Zoom In button must disable at maxZoom 20');
      assert.strictEqual(zoomCheck.atMinDisabled, true, 'Zoom Out button must disable at minZoom 2');
      assert.strictEqual(zoomCheck.afterRecenter, 14, 'Re-center must restore ideal zoom 14');

      // Real CDP mouse wheel zoom in & zoom out check on map canvas
      const mapCenter = await cdp.evalJs(page.sessionId, `(() => {
        const r = document.querySelector('#dos-guest-map-host .cr-map-canvas').getBoundingClientRect();
        return { x: r.left + 60, y: r.top + r.height - 50 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mapCenter.x, y: mapCenter.y, deltaX: 0, deltaY: -180 }, page.sessionId);
      await new Promise(r => setTimeout(r, 450));
      const wheelZoomIn = await cdp.evalJs(page.sessionId, `document.getElementById('dos-guest-map-host').__pcMap.map.getZoom()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mapCenter.x, y: mapCenter.y, deltaX: 0, deltaY: 180 }, page.sessionId);
      await new Promise(r => setTimeout(r, 450));
      const wheelZoomOut = await cdp.evalJs(page.sessionId, `document.getElementById('dos-guest-map-host').__pcMap.map.getZoom()`);
      assert(wheelZoomIn > 14, `Expected wheel zoom in > 14, got ${wheelZoomIn}`);
      assert(wheelZoomOut < wheelZoomIn, `Expected wheel zoom out < ${wheelZoomIn}, got ${wheelZoomOut}`);
      pass('Zoom In (+), Zoom Out (-), Mouse Wheel Zoom, Range Slider, Bounds Clamping, and Re-center all work cleanly');

      // Test Satellite Labels toggle, Roadmap, Terrain, Google Embed & Expand Modal
      const modeCheck = await cdp.evalJs(page.sessionId, `(async () => {
        const host = document.getElementById('dos-guest-map-host');
        host.querySelector('[data-map-labels-btn]').click();
        await new Promise(r => setTimeout(r, 150));
        const pureSatLabel = host.querySelector('[data-map-layer-label]').textContent.trim();

        host.querySelector('[data-map-mode-btn="roadmap"]').click();
        await new Promise(r => setTimeout(r, 150));
        const roadmapMode = host.querySelector('.cr-map-card').dataset.mapMode;
        const roadmapZoom = host.__pcMap.map.getZoom();

        host.querySelector('[data-map-mode-btn="terrain"]').click();
        await new Promise(r => setTimeout(r, 150));
        const terrainMode = host.querySelector('.cr-map-card').dataset.mapMode;

        host.querySelector('[data-map-mode-btn="embed"]').click();
        await new Promise(r => setTimeout(r, 200));
        const embedActive = host.querySelector('.cr-map-stage').classList.contains('embed-active');
        const embedSrc = host.querySelector('.cr-map-embed-frame').getAttribute('src') || '';

        host.querySelector('[data-map-mode-btn="satellite"]').click();
        await new Promise(r => setTimeout(r, 150));

        host.querySelector('[data-map-expand-btn]').click();
        await new Promise(r => setTimeout(r, 300));
        const modalOpen = document.getElementById('cr-map-modal-overlay').classList.contains('open');
        const modalCanvasH = document.querySelector('#cr-map-modal-host .leaflet-container').getBoundingClientRect().height;
        return { pureSatLabel, roadmapMode, roadmapZoom, terrainMode, embedActive, embedSrc, modalOpen, modalCanvasH };
      })()`);

      assert.strictEqual(modeCheck.pureSatLabel, 'Google Pure Satellite');
      assert.strictEqual(modeCheck.roadmapMode, 'roadmap');
      assert.strictEqual(modeCheck.roadmapZoom, 14, 'Switching view mode must preserve zoom');
      assert.strictEqual(modeCheck.terrainMode, 'terrain');
      assert.strictEqual(modeCheck.embedActive, true);
      assert(modeCheck.embedSrc.includes('maps.google.com/maps') && modeCheck.embedSrc.includes('output=embed'));
      assert.strictEqual(modeCheck.modalOpen, true, 'Expand button must open fullscreen map modal');
      assert(modeCheck.modalCanvasH >= 380, `Expanded modal map should be tall, got ${modeCheck.modalCanvasH}`);
      assert(requestedTileUrls.some(u => u.includes('lyrs=s')), 'Expected Pure Satellite tiles (lyrs=s)');
      assert(requestedTileUrls.some(u => u.includes('lyrs=m')), 'Expected Google Map roadmap tiles (lyrs=m)');
      assert(requestedTileUrls.some(u => u.includes('lyrs=p')), 'Expected Google Terrain tiles (lyrs=p)');
      pass('Satellite (Hybrid/Pure), Google Map, Terrain, Native Google Embed, and Expanded Modal all work');

      // Escape closes expanded modal while keeping guest drawer open, then second Escape closes drawer
      await cdp.send('Page.bringToFront', {}, page.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, page.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, page.sessionId);
      const escOne = await cdp.evalJs(page.sessionId, `({
        modalOpen: document.getElementById('cr-map-modal-overlay').classList.contains('open'),
        drawerOpen: document.getElementById('dossier-drawer').classList.contains('open')
      })`);
      assert.strictEqual(escOne.modalOpen, false, 'First Escape must close expanded map modal');
      assert.strictEqual(escOne.drawerOpen, true, 'First Escape must preserve guest drawer');

      // Test Signed-In User Dossier Sign-In Location Map & Login History hops
      await cdp.evalJs(page.sessionId, `document.querySelector('[data-view="users"]').click()`);
      await new Promise(r => setTimeout(r, 350));
      await cdp.evalJs(page.sessionId, `document.querySelector('#users-intel-tbody [data-uid="65f000000000000000000099"]').click()`);
      const userMapState = await cdp.evalJs(page.sessionId, `(async () => {
        for (let i = 0; i < 40; i++) {
          const host = document.getElementById('dos-user-map-host');
          const hopBtns = host ? host.querySelectorAll('[data-map-hop-idx]') : [];
          if (host && host.__pcMap && hopBtns.length >= 2) {
            await new Promise(r => setTimeout(r, 300));
            const firstCoords = host.querySelector('[data-map-coords-text]').textContent.trim();
            hopBtns[1].click();
            await new Promise(r => setTimeout(r, 250));
            const secondCoords = host.querySelector('[data-map-coords-text]').textContent.trim();
            return { firstCoords, secondCoords, hopCount: hopBtns.length };
          }
          await new Promise(r => setTimeout(r, 150));
        }
        return null;
      })()`);
      assert(userMapState && userMapState.hopCount >= 2, 'User dossier map must show sign-in location and login history hops');
      assert(userMapState.firstCoords.includes('18.52') && userMapState.secondCoords.includes('19.07'), 'Clicking login history hop must move map to Mumbai');
      pass('Signed-In User Dossier also displays exact Sign-In location map & clickable login history pins');

      // Mobile Viewport (390x844) layout verification
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, page.sessionId);
      await new Promise(r => setTimeout(r, 300));
      const mobCheck = await cdp.evalJs(page.sessionId, `({
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        mapWidth: document.querySelector('#dos-user-map-host .leaflet-container').getBoundingClientRect().width
      })`);
      assert.strictEqual(mobCheck.overflow, false, 'Mobile viewport must not horizontally overflow');
      assert(mobCheck.mapWidth >= 260, `Mobile map width unexpectedly small: ${mobCheck.mapWidth}`);
      assert.strictEqual(pageErrors.length, 0, `Browser exceptions occurred: ${pageErrors.join('; ')}`);
      pass('Mobile Chrome (390x844) layout renders drawer map cleanly with zero JS exceptions');
    } finally {
      await cdp.closeContext(page);
    }
  } catch (e) {
    fail('Guest Map E2E Suite', e);
  } finally {
    if (cdp) cdp.close();
    if (browser) {
      try { browser.proc.kill('SIGTERM'); } catch (_) {}
      try { fs.rmSync(browser.userDataDir, { recursive: true, force: true }); } catch (_) {}
    }
    srvProc.kill('SIGTERM');
    try { fs.rmSync(ISOLATED_DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\n📊 Guest Map Suite Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
