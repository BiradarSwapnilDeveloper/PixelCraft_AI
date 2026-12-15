'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const express = require('express');
const { spawn, spawnSync } = require('child_process');

const ISOLATED_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcr-email-data-'));
process.env.PIXELCRAFT_DATA_DIR = ISOLATED_DATA_DIR;

const adminMailer = require('./utils/adminMailer');
const { createControlRoomRouter } = require('./utils/controlRoomRouter');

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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcr-email-cdp-'));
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

  console.log('✉️ Starting Control Room Email Studio Regression Suite...\n');

  // 1. Unit tests for adminMailer
  try {
    assert.strictEqual(adminMailer.isValidEmailAddress('user.name+1@gmail.com'), true);
    assert.strictEqual(adminMailer.isValidEmailAddress('bad\r\nBcc:evil@x.com'), false);
    assert.strictEqual(adminMailer.isValidEmailAddress('not-an-email'), false);

    assert.strictEqual(adminMailer.sanitizeCtaUrl('javascript:alert(1)'), 'https://pixelcraftaitools.com/#tools');
    assert.strictEqual(adminMailer.sanitizeCtaUrl('data:text/html,<script>'), 'https://pixelcraftaitools.com/#tools');
    assert.strictEqual(adminMailer.sanitizeCtaUrl('/tools/image-compressor.html'), 'https://pixelcraftaitools.com/tools/image-compressor.html');

    for (const themeKey of Object.keys(adminMailer.EMAIL_THEMES)) {
      const rendered = adminMailer.buildBrandedAdminEmailHtml({
        to: 'preview-user@example.com',
        recipientName: '<script>alert(1)</script> Alex',
        subject: 'Welcome <img src=x onerror=alert(2)> to PixelCraft',
        message: 'Thank you for trying PixelCraft AI.\n\nHighlights:\n- Compress images under 20KB\n- Scan phishing URLs safely\n\nVisit https://pixelcraftaitools.com/#tools anytime.',
        templateTheme: themeKey,
        ctaLabel: 'Explore Tools <script>',
        ctaUrl: 'https://pixelcraftaitools.com/#tools',
        includeToolsShowcase: true
      });
      assert.strictEqual(rendered.theme, themeKey);
      assert(!rendered.html.includes('<script>'), `Raw script tag leaked in theme ${themeKey}`);
      assert(!rendered.html.includes('<img src=x'), `Raw unescaped img leaked in theme ${themeKey}`);
      assert(rendered.html.includes('&lt;script&gt;'), 'User angle brackets must be HTML escaped');
      assert(rendered.html.includes('✦'), `Styled bullet card markers missing in ${themeKey}`);
      assert(rendered.html.includes('https://pixelcraftaitools.com/tools/image-compressor.html'), 'Featured tools showcase missing links');
      assert(rendered.html.includes('https://pixelcraftaitools.com/#tools'), 'CTA URL missing');
    }

    const noShowcase = adminMailer.buildBrandedAdminEmailHtml({
      to: 'preview-user@example.com',
      subject: 'Simple Note',
      message: 'Hello plain message line.',
      includeToolsShowcase: false
    });
    assert(!noShowcase.html.includes('Featured Workspace Highlights'), 'Showcase should hide when disabled');

    // Premium personalization tokens, mobile responsive CSS rules, callout banner, signature & security bundle
    const premRendered = adminMailer.buildBrandedAdminEmailHtml({
      to: 'yazeed.demo@example.com',
      recipientName: 'Yazeed Hany',
      lastTool: 'Image Compressor',
      toolsUsed: 4,
      subject: 'Welcome {{firstName}} — Enjoy {{lastTool}}',
      greeting: 'Hi {{firstName}},',
      calloutText: 'Special notice for {{firstName}} — tried {{toolsUsed}} tools!',
      message: 'Thanks for using {{lastTool}} on PixelCraft AI.',
      toolBundle: 'security',
      senderName: 'Swapnil Biradar',
      senderRole: 'Founder, PixelCraft AI'
    });
    assert(premRendered.subject === 'Welcome Yazeed — Enjoy Image Compressor', 'Subject token interpolation failed');
    assert(premRendered.html.includes('Hi Yazeed,'), 'Greeting token interpolation failed');
    assert(premRendered.html.includes('Special notice for Yazeed — tried 4 tools!'), 'Callout banner missing or uninterpolated');
    assert(premRendered.html.includes('Swapnil Biradar'), 'Signature missing');
    assert(premRendered.html.includes('Forensic Sanitizer') && premRendered.html.includes('EXIF Data Viewer'), 'Security tool bundle missing');
    assert(premRendered.html.includes('@media only screen and (max-width: 600px)') && premRendered.html.includes('.pc-tool-col'), 'Responsive mobile email media query missing');
    pass('adminMailer validates addresses/URLs, escapes XSS, interpolates tokens, supports tool bundles/callout/signature & mobile CSS');
  } catch (e) { fail('adminMailer unit tests', e); }

  // 2. Isolated Router unit integration test (mock dispatchAdminEmail + fail-closed failure handling)
  let mockAppSrv = null;
  try {
    let dispatched = [];
    let shouldDeliver = true;
    const mockRouter = createControlRoomRouter({
      requireAdminSession: (req, res, next) => { req.session = { isAdmin: true }; next(); },
      User: {},
      Honeytoken: {},
      TrapLog: {},
      ToolSuggestion: {},
      runDailyBackup: async () => {},
      sendTelegramAlert: async () => true,
      isSafeDestinationUrl: () => true,
      getAdminLockouts: () => [],
      clearAdminLockout: () => true,
      dispatchAdminEmail: async (payload) => {
        dispatched.push(payload);
        return shouldDeliver
          ? { delivered: true, channel: 'mock-webhook', status: 'Mock Delivered' }
          : { delivered: false, channel: 'none', error: 'Mock transport down' };
      },
      rootDir: __dirname
    });

    const mockApp = express();
    mockApp.use(express.json());
    mockApp.use('/api/admin', mockRouter);
    const mockPort = await getFreePort();
    mockAppSrv = await new Promise(resolve => { const s = mockApp.listen(mockPort, '127.0.0.1', () => resolve(s)); });

    const badPrev = await httpRequest(mockPort, 'POST', '/api/admin/email/preview', {}, { message: '' });
    assert.strictEqual(badPrev.status, 400);

    const okPrev = await httpRequest(mockPort, 'POST', '/api/admin/email/preview', {}, {
      subject: 'Welcome Preview',
      message: 'Testing live UI preview.\n- Point A\n- Point B',
      templateTheme: 'inverted-light'
    });
    assert.strictEqual(okPrev.status, 200);
    const prevJson = JSON.parse(okPrev.body);
    assert.strictEqual(prevJson.success, true);
    assert.strictEqual(prevJson.theme, 'inverted-light');
    assert(prevJson.html.includes('Welcome Preview') && prevJson.html.includes('Point A'));
    assert.strictEqual(dispatched.length, 0, 'Preview must NEVER dispatch an email');

    const badSend = await httpRequest(mockPort, 'POST', '/api/admin/email/send', {}, { to: 'bad-email', subject: 'Hi', message: 'Body' });
    assert.strictEqual(badSend.status, 400);

    const okSend = await httpRequest(mockPort, 'POST', '/api/admin/email/send', {}, {
      to: 'recipient-test@example.com',
      recipientName: 'Test User',
      subject: 'Thanks for Choosing PixelCraft',
      message: 'Hello!\n- Fast tools\n- Zero clutter',
      templateTheme: 'emerald-aurora'
    });
    assert.strictEqual(okSend.status, 200);
    const sendJson = JSON.parse(okSend.body);
    assert.strictEqual(sendJson.success, true);
    assert.strictEqual(sendJson.delivered, true);
    assert.strictEqual(dispatched.length, 1);
    assert.strictEqual(dispatched[0].to, 'recipient-test@example.com');
    assert(dispatched[0].html.includes('Explore All 16 Free Tools'));

    shouldDeliver = false;
    const failSend = await httpRequest(mockPort, 'POST', '/api/admin/email/send', {}, {
      to: 'recipient-test@example.com',
      subject: 'Fail Check',
      message: 'Body'
    });
    assert.strictEqual(failSend.status, 502);
    const failJson = JSON.parse(failSend.body);
    assert.strictEqual(failJson.delivered, false);

    const histRes = await httpRequest(mockPort, 'GET', '/api/admin/email/history?limit=10');
    assert.strictEqual(histRes.status, 200);
    const histJson = JSON.parse(histRes.body);
    assert(Array.isArray(histJson.history) && histJson.history.length >= 1, 'Expected sent email logged in history');
    pass('Control Room router /email/preview, /email/send & /email/history validate cleanly, never leak sends, and track audit history');
  } catch (e) { fail('Router integration test', e); } finally {
    if (mockAppSrv) await new Promise(r => mockAppSrv.close(r));
  }

  // 3. Full server auth/CSRF + Headless Chrome Click-to-Email UI/UX test
  const port = await getFreePort();
  const adminKey = 'EmailStudioAdminSecret_2026!';
  const srvProc = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      NODE_ENV: 'development',
      ADMIN_PASSWORD: adminKey,
      SESSION_SECRET: 'test-session-secret-email-studio-64chars-0123456789abcdef',
      PIXELCRAFT_DATA_DIR: ISOLATED_DATA_DIR
    }),
    stdio: 'ignore'
  });

  let browser = null;
  let cdp = null;
  try {
    await waitForHealth(port);

    // Unauthenticated & CSRF enforcement
    const unauthPrev = await httpRequest(port, 'POST', '/api/admin/email/preview', {}, { message: 'hi' });
    assert.strictEqual(unauthPrev.status, 401);
    const unauthSend = await httpRequest(port, 'POST', '/api/admin/email/send', {}, { to: 'a@b.com', subject: 'hi', message: 'hi' });
    assert.strictEqual(unauthSend.status, 401);
    const unauthHist = await httpRequest(port, 'GET', '/api/admin/email/history');
    assert.strictEqual(unauthHist.status, 401);

    const loginRes = await httpRequest(port, 'POST', '/api/admin/login', {}, { password: adminKey });
    assert.strictEqual(loginRes.status, 200);
    const cookie = (loginRes.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
    const { csrfToken } = JSON.parse(loginRes.body);
    assert(cookie && csrfToken, 'Expected admin cookie & CSRF token');

    const noCsrfSend = await httpRequest(port, 'POST', '/api/admin/email/send', { Cookie: cookie, Origin: `http://127.0.0.1:${port}` }, { to: 'a@b.com', subject: 's', message: 'm' });
    assert.strictEqual(noCsrfSend.status, 403);

    const realPrev = await httpRequest(port, 'POST', '/api/admin/email/preview', {
      Cookie: cookie,
      'X-Admin-CSRF-Token': csrfToken,
      Origin: `http://127.0.0.1:${port}`
    }, {
      to: 'sample@example.com',
      subject: 'Hello World',
      message: 'Live UI test message\n- Item One',
      templateTheme: 'obsidian-cyan'
    });
    assert.strictEqual(realPrev.status, 200);
    assert(JSON.parse(realPrev.body).html.includes('Item One'));
    pass('Real server.js enforces 401 session auth and 403 CSRF on /api/admin/email/*');

    // Launch Headless Chrome & test full Click-to-Email Studio UX inside /admin
    browser = await launchBrowser();
    cdp = new CDPClient(browser.wsUrl);
    await cdp.connect();
    const page = await cdp.createPage();
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 860, deviceScaleFactor: 1, mobile: false }, page.sessionId);
      const pageErrors = [];
      let sendEndpointCalls = 0;

      // Enable CDP Fetch interception ONLY for overview (1 synthetic test user) and /email/send safety guard
      await cdp.send('Fetch.enable', {
        patterns: [
          { urlPattern: `*127.0.0.1:${port}/api/admin/overview*`, requestStage: 'Request' },
          { urlPattern: `*127.0.0.1:${port}/api/admin/email/send*`, requestStage: 'Request' }
        ]
      }, page.sessionId);
      cdp.onEvent(async (msg) => {
        if (msg.method === 'Runtime.exceptionThrown' && msg.sessionId === page.sessionId) {
          pageErrors.push(msg.params.exceptionDetails.text);
        }
        if (msg.method === 'Fetch.requestPaused' && msg.sessionId === page.sessionId) {
          const { requestId, request } = msg.params;
          if (request.url.includes('/api/admin/email/send')) {
            sendEndpointCalls++;
            await cdp.send('Fetch.abort', { requestId, reason: 'Aborted' }, page.sessionId).catch(() => {});
            return;
          }
          if (request.url.includes('/api/admin/overview')) {
            const mockOverview = {
              success: true,
              kpis: { registeredUsers: 1, bannedUsers: 0, liveUsersNow: 0, totalSessions: 1, totalActiveSeconds: 120 },
              cohorts: { activeLast24h: 1, returningRate: 100 },
              heatmap: Array.from({ length: 7 }, () => Array(24).fill(0)),
              hourlyWatch: Array(24).fill(0),
              hourlyEvents: Array(24).fill(0),
              anomalies: [],
              toolMatrix: [],
              journeys: [],
              blogAttribution: [],
              recentSignedInActivity: [{
                userId: '65f000000000000000000001',
                userName: 'Demo Creator',
                userEmail: 'demo.creator@gmail.com',
                toolId: 'image-compressor',
                toolName: 'Image Compressor',
                activeSeconds: 45,
                subFeatures: ['compress']
              }],
              recentGuestActivity: [],
              users: [{
                _id: '65f000000000000000000001',
                name: 'Demo Creator',
                email: 'demo.creator@gmail.com',
                powerScore: 82,
                activeTimeSpentSeconds: 240,
                totalTimeSpentSeconds: 300,
                loginCount: 3,
                logoutCount: 1,
                lastToolUsed: 'Image Compressor',
                lastLogin: new Date().toISOString(),
                isBanned: false,
                priorityTrace: false,
                tags: ['Tester']
              }]
            };
            const bodyB64 = Buffer.from(JSON.stringify(mockOverview), 'utf8').toString('base64');
            await cdp.send('Fetch.fulfillRequest', {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: bodyB64
            }, page.sessionId).catch(() => {});
            return;
          }
          await cdp.send('Fetch.continueRequest', { requestId }, page.sessionId).catch(() => {});
        }
      });

      // Visit /controlroommanage, sign in via admin login form, and wait for authenticated dashboard
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/controlroommanage` }, page.sessionId);
      await new Promise(r => setTimeout(r, 900));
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
      // Wait for external CDN scripts + init() + initial Overview KPI grid to render
      const ready = await cdp.evalJs(page.sessionId, `(async () => {
        for (let i = 0; i < 60; i++) {
          const el = document.querySelector('[data-view="users"]');
          const kpi = document.querySelector('#mc-stage .kpi-grid');
          if (el && kpi) return true;
          await new Promise(r => setTimeout(r, 250));
        }
        return false;
      })()`);
      assert.strictEqual(ready, true, 'Control Room dashboard did not finish bootstrapping in time');

      // Switch to Users Intelligence tab
      await cdp.evalJs(page.sessionId, `document.querySelector('[data-view="users"]').click()`);
      const usersReady = await cdp.evalJs(page.sessionId, `(async () => {
        for (let i = 0; i < 30; i++) {
          if (document.querySelector('#users-intel-tbody [data-compose-email="demo.creator@gmail.com"]')) return true;
          await new Promise(r => setTimeout(r, 150));
        }
        return false;
      })()`);
      assert.strictEqual(usersReady, true, 'User Intelligence table did not render synthetic user row');

      const emailBtnCoords = await cdp.evalJs(page.sessionId, `(() => {
        const btn = document.querySelector('#users-intel-tbody [data-compose-email="demo.creator@gmail.com"]');
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: btn.textContent.trim() };
      })()`);
      assert(emailBtnCoords && emailBtnCoords.text.includes('demo.creator@gmail.com'), 'Clickable Gmail pill missing in User Intelligence table');

      // Real mouse click on Gmail chip inside clickable <tr>
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: emailBtnCoords.x, y: emailBtnCoords.y, button: 'left', clickCount: 1 }, page.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: emailBtnCoords.x, y: emailBtnCoords.y, button: 'left', clickCount: 1 }, page.sessionId);
      await new Promise(r => setTimeout(r, 500));

      const studioState = await cdp.evalJs(page.sessionId, `({
        studioOpen: document.getElementById('email-studio-overlay').classList.contains('open'),
        dossierOpen: document.getElementById('dossier-drawer').classList.contains('open'),
        toVal: document.getElementById('es-to').value,
        nameVal: document.getElementById('es-name').value,
        iframeSrcLen: (document.getElementById('es-preview-frame').srcdoc || '').length,
        hasStyledBody: (document.getElementById('es-preview-frame').srcdoc || '').includes('✦')
      })`);
      assert.strictEqual(studioState.studioOpen, true, 'Clicking Gmail pill must open Email Studio');
      assert.strictEqual(studioState.dossierOpen, false, 'Clicking Gmail pill must NOT accidentally open Dossier drawer');
      assert.strictEqual(studioState.toVal, 'demo.creator@gmail.com');
      assert.strictEqual(studioState.nameVal, 'Demo Creator');
      assert(studioState.iframeSrcLen > 1000 && studioState.hasStyledBody, 'Live preview iframe must render styled UI/UX HTML');

      // Switch to Inverted Crisp Light theme and type custom message, verify live preview updates & no send call occurs
      await cdp.evalJs(page.sessionId, `(() => {
        document.querySelector('[data-es-theme="inverted-light"]').click();
        const ta = document.getElementById('es-message');
        ta.value = 'Custom admin welcome note!\\n\\nWhat is new:\\n- Faster compression targets\\n- Instant preview card';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('es-vp-mobile').click();
      })()`);
      await new Promise(r => setTimeout(r, 500));

      const updatedPreview = await cdp.evalJs(page.sessionId, `({
        mobileClass: document.getElementById('es-iframe-shell').classList.contains('mobile'),
        srcdoc: document.getElementById('es-preview-frame').srcdoc || ''
      })`);
      assert.strictEqual(updatedPreview.mobileClass, true, 'Mobile 375px preview toggle failed');
      assert(updatedPreview.srcdoc.includes('Custom admin welcome note!') && updatedPreview.srcdoc.includes('#eef2f6'), 'Inverted Light theme + custom message failed to update live preview');

      // Escape closes studio cleanly
      await cdp.send('Page.bringToFront', {}, page.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, page.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, page.sessionId);
      const closedOnEsc = await cdp.evalJs(page.sessionId, `!document.getElementById('email-studio-overlay').classList.contains('open')`);
      assert.strictEqual(closedOnEsc, true, 'Escape must close Email Studio modal');
      assert.strictEqual(sendEndpointCalls, 0, 'Email send must NOT trigger unless user explicitly clicks Send');
      assert.strictEqual(pageErrors.length, 0, `Browser exceptions occurred: ${pageErrors.join('; ')}`);
      pass('Headless Chrome Desktop: Gmail chip opens Email Studio (without opening Dossier), switches themes/custom UI preview live, mobile preview & Escape work');

      // Mobile Chrome Layout & Email Studio Tab Check (390x844)
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, page.sessionId);
      await new Promise(r => setTimeout(r, 250));

      const mobileShellState = await cdp.evalJs(page.sessionId, `(() => {
        const stageW = document.getElementById('mc-stage').getBoundingClientRect().width;
        const shellOverflow = document.documentElement.scrollWidth > window.innerWidth;
        const railOpenBefore = document.getElementById('mc-rail').classList.contains('mobile-open');
        document.getElementById('toggle-rail-btn').click();
        const railOpenAfter = document.getElementById('mc-rail').classList.contains('mobile-open');
        document.querySelector('[data-view="users"]').click();
        const railClosedOnNav = !document.getElementById('mc-rail').classList.contains('mobile-open');
        return { stageW, shellOverflow, railOpenBefore, railOpenAfter, railClosedOnNav };
      })()`);
      assert(mobileShellState.stageW >= 380, `Mobile stage compressed unexpectedly: ${mobileShellState.stageW}`);
      assert.strictEqual(mobileShellState.shellOverflow, false, 'Mobile Control Room horizontal overflow detected');
      assert.strictEqual(mobileShellState.railOpenBefore, false);
      assert.strictEqual(mobileShellState.railOpenAfter, true, 'Mobile hamburger drawer did not open');
      assert.strictEqual(mobileShellState.railClosedOnNav, true, 'Mobile drawer did not close on view selection');

      await new Promise(r => setTimeout(r, 300));
      await cdp.evalJs(page.sessionId, `document.querySelector('#users-intel-tbody [data-compose-email="demo.creator@gmail.com"]').click()`);
      await new Promise(r => setTimeout(r, 350));

      const mobStudio = await cdp.evalJs(page.sessionId, `(() => {
        const modal = document.getElementById('email-studio-modal');
        const mr = modal.getBoundingClientRect();
        document.querySelector('[data-es-mob-tab="preview"]').click();
        const previewDisp = getComputedStyle(document.querySelector('.es-preview-pane')).display;
        const editorDisp = getComputedStyle(document.querySelector('.es-editor-pane')).display;
        document.querySelector('[data-es-mob-tab="history"]').click();
        const histDisp = getComputedStyle(document.querySelector('.es-history-pane')).display;
        document.getElementById('es-close-btn').click();
        return { modalWidth: mr.width, previewDisp, editorDisp, histDisp, closed: !document.getElementById('email-studio-overlay').classList.contains('open') };
      })()`);
      assert(mobStudio.modalWidth >= 388, `Mobile Email Studio should span clean edge-to-edge mobile sheet, got ${mobStudio.modalWidth}`);
      assert.strictEqual(mobStudio.previewDisp, 'flex', 'Mobile Preview tab did not reveal preview pane');
      assert.strictEqual(mobStudio.editorDisp, 'none', 'Mobile Preview tab did not hide editor pane');
      assert.strictEqual(mobStudio.histDisp, 'flex', 'Mobile History tab did not reveal history pane');
      assert.strictEqual(mobStudio.closed, true);
      assert.strictEqual(sendEndpointCalls, 0);
      pass('Headless Chrome Mobile (390x844): un-compressed full-width Control Room, slide-over drawer, and crisp tabbed Email Studio verified');
    } finally {
      await cdp.closeContext(page);
    }
  } catch (e) {
    fail('Control Room Email Studio E2E test', e);
  } finally {
    if (cdp) cdp.close();
    if (browser) {
      try { browser.proc.kill('SIGTERM'); } catch (_) {}
      try { fs.rmSync(browser.userDataDir, { recursive: true, force: true }); } catch (_) {}
    }
    srvProc.kill('SIGTERM');
    try { fs.rmSync(ISOLATED_DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
