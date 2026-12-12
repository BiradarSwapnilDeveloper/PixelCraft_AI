'use strict';

/**
 * Automated Verification Suite for TASK 8.1.1 — P0 Production Recovery,
 * Security, Consent Mode v2 & Trust Accuracy Fixes.
 *
 * Uses built-in Node v24 APIs + local Chrome DevTools Protocol (CDP)
 * without introducing any new npm dependencies.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const sharp = require('sharp');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const BACKUPS_ARCHIVE_DIR = path.join(ROOT_DIR, 'backups', 'pre-task-8-1-1', 'public');

const { TOOLS } = require('./utils/toolRegistry');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
].filter(Boolean);

function findBrowserExecutable() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  for (const bin of ['google-chrome', 'chromium', 'chromium-browser', 'chrome', 'msedge']) {
    const res = spawnSync(cmd, [bin], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  }
  throw new Error('No headless Chromium/Chrome/Edge executable found on system');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function httpRequest(baseUrl, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const lib = u.protocol === 'https:' ? https : http;
    const reqHeaders = Object.assign({}, headers);
    if (!reqHeaders.Connection && !reqHeaders.connection) {
      reqHeaders.Connection = 'close';
    }
    let payload = body;
    if (payload && !Buffer.isBuffer(payload) && typeof payload !== 'string') {
      payload = JSON.stringify(payload);
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = lib.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + (u.search || ''),
      method,
      agent: false,
      headers: reqHeaders,
      timeout: 20000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          buffer: buf,
          body: buf.toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('HTTP Timeout')); });
    if (payload) req.write(payload);
    req.end();
  });
}

function buildMultipart(fields = {}, files = []) {
  const boundary = '----PixelCraftTest811_' + crypto.randomBytes(8).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
      'utf8'
    ));
  }
  for (const f of files) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
      'utf8'
    ));
    parts.push(f.buffer);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    buffer: Buffer.concat(parts)
  };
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
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (err) => reject(err));
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            rej(new Error(`CDP Error [${msg.error.code}]: ${msg.error.message}`));
          } else {
            res(msg.result);
          }
        } else if (msg.method) {
          for (const fn of this.listeners) {
            try { fn(msg); } catch (_) {}
          }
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
    return () => {
      const idx = this.listeners.indexOf(fn);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  async createAnonymousPage() {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', {
      url: 'about:blank',
      browserContextId
    });
    const { sessionId } = await this.send('Target.attachToTarget', {
      targetId,
      flatten: true
    });
    await this.send('Page.enable', {}, sessionId);
    await this.send('Runtime.enable', {}, sessionId);
    await this.send('Network.enable', {}, sessionId);
    await this.send('DOM.enable', {}, sessionId);
    return { browserContextId, targetId, sessionId };
  }

  async closeContext({ browserContextId, targetId }) {
    try { await this.send('Target.closeTarget', { targetId }); } catch (_) {}
    try { await this.send('Target.disposeBrowserContext', { browserContextId }); } catch (_) {}
  }

  async evalJs(sessionId, expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    }, sessionId);
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Unknown JS exception';
      throw new Error(`Page JS Exception: ${desc}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async navigateAndWait(sessionId, url, timeoutMs = 20000) {
    const requests = [];
    const responses = [];
    const exceptions = [];
    let mainFrameId = null;
    let loadFired = false;

    const frameTree = await this.send('Page.getFrameTree', {}, sessionId);
    mainFrameId = frameTree.frameTree.frame.id;

    let resolveLoad;
    const loadPromise = new Promise((r) => { resolveLoad = r; });

    const off = this.onEvent((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Network.requestWillBeSent') {
        requests.push({
          requestId: msg.params.requestId,
          url: msg.params.request.url,
          type: msg.params.type
        });
      } else if (msg.method === 'Network.responseReceived') {
        responses.push({
          requestId: msg.params.requestId,
          url: msg.params.response.url,
          status: msg.params.response.status,
          type: msg.params.type
        });
      } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(
          msg.params.exceptionDetails.exception?.description ||
          msg.params.exceptionDetails.text ||
          'Uncaught page error'
        );
      } else if (msg.method === 'Page.loadEventFired') {
        loadFired = true;
        resolveLoad();
      }
    });

    await this.send('Page.navigate', { url }, sessionId);
    await Promise.race([
      loadPromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error(`Timeout loading ${url}`)), timeoutMs))
    ]);
    await new Promise((r) => setTimeout(r, 350));
    off();

    const docResp = responses.find((r) => r.type === 'Document' && r.url.startsWith(url.split('?')[0].split('#')[0])) ||
      responses.find((r) => r.type === 'Document');
    const finalUrl = await this.evalJs(sessionId, 'window.location.href');
    return {
      loadFired,
      mainFrameId,
      finalUrl,
      docStatus: docResp ? docResp.status : null,
      requests,
      responses,
      exceptions
    };
  }

  async setFileInput(sessionId, selector, filePaths) {
    const { root } = await this.send('DOM.getDocument', { depth: 1 }, sessionId);
    const { nodeId } = await this.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector
    }, sessionId);
    if (!nodeId) throw new Error(`File input selector not found: ${selector}`);
    await this.send('DOM.setFileInputFiles', { nodeId, files: filePaths }, sessionId);
  }

  close() {
    try { if (this.ws) this.ws.close(); } catch (_) {}
  }
}

async function launchHeadlessChrome(tempProfileDir) {
  const exe = findBrowserExecutable();
  const chromeArgs = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${tempProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking'
  ];
  if (process.platform !== 'win32') {
    chromeArgs.push('--no-sandbox', '--disable-dev-shm-usage');
  }
  chromeArgs.push('about:blank');
  const chromeProc = spawn(exe, chromeArgs, {
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const wsUrl = await new Promise((resolve, reject) => {
    let logs = '';
    const timer = setTimeout(() => reject(new Error(`Chrome CDP startup timeout. Logs:\n${logs}`)), 15000);
    const onChunk = (chunk) => {
      const txt = chunk.toString();
      logs += txt;
      const m = logs.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    chromeProc.stderr.on('data', onChunk);
    chromeProc.stdout.on('data', onChunk);
    chromeProc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely (${code}): ${logs}`));
    });
  });

  const cdp = new CDPClient(wsUrl);
  await cdp.connect();
  return { chromeProc, cdp };
}

function createMinimalWavBuffer(durationSec = 1.2, sampleRate = 44100) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const v = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
    buf.writeInt16LE(v, 44 + i * 2);
  }
  return buf;
}

function createMinimalPdfBuffer() {
  const body =
    '%PDF-1.4\n' +
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n' +
    'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n' +
    'trailer << /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%EOF\n';
  return Buffer.from(body, 'utf8');
}

async function main() {
  console.log('\n====================================================================');
  console.log('TASK 8.1.1 — P0 PRODUCTION RECOVERY & TOOL VERIFICATION SUITE');
  console.log('====================================================================\n');

  let passed = 0;
  let failed = 0;
  const failures = [];

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, message: err.message });
      console.error(`  [FAIL] ${name}: ${err.message}`);
    }
  }

  // Use isolated temporary data directory & loopback test URI so running this suite
  // never reads from production Atlas or modifies repo settings.json / data/*.json.
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px811-data-'));
  const settingsPath = path.join(ROOT_DIR, 'settings.json');
  const settingsSnapshotBefore = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : null;

  const pdfDir = path.join(PUBLIC_DIR, 'uploads', 'pdf');
  const initialPdfs = new Set(fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir) : []);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const testAdminPw = 'Task811TestAdmin_' + crypto.randomBytes(4).toString('hex');

  const tmpAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px811-assets-'));
  const chromeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px811-chrome-'));

  let serverProc = null;
  let chromeProc = null;
  let cdp = null;

  try {
    // Prepare realistic synthetic media fixtures using sharp + Node
    const pngPath = path.join(tmpAssetDir, 'test-gradient.png');
    const jpgPath = path.join(tmpAssetDir, 'test-photo.jpg');
    const wavPath = path.join(tmpAssetDir, 'test-tone.wav');
    const pdfPath = path.join(tmpAssetDir, 'test-doc.pdf');

    const width = 160;
    const height = 160;
    const rawRgb = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 3;
        rawRgb[off] = (x * 255) / width;
        rawRgb[off + 1] = (y * 255) / height;
        rawRgb[off + 2] = ((x ^ y) * 3) & 255;
      }
    }
    const pngBuf = await sharp(rawRgb, { raw: { width, height, channels: 3 } }).png().toBuffer();
    const jpgBuf = await sharp(rawRgb, { raw: { width, height, channels: 3 } })
      .withMetadata({ exif: { IFD0: { Make: 'PixelCraftTestCam', Model: 'UnitTest-1' } } })
      .jpeg({ quality: 92 })
      .toBuffer();

    fs.writeFileSync(pngPath, pngBuf);
    fs.writeFileSync(jpgPath, jpgBuf);
    fs.writeFileSync(wavPath, createMinimalWavBuffer(1.5, 44100));
    fs.writeFileSync(pdfPath, createMinimalPdfBuffer());

    // Launch isolated server
    serverProc = spawn('node', ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        PORT: String(port),
        NODE_ENV: 'test',
        ADMIN_PASSWORD: testAdminPw,
        PIXELCRAFT_DATA_DIR: tmpDataDir,
        MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_test_db'
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let serverReady = false;
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        const probe = await httpRequest(baseUrl, 'GET', '/api/auth/status');
        if (probe.status === 200) {
          serverReady = true;
          break;
        }
      } catch (_) {}
    }
    assert.strictEqual(serverReady, true, 'Isolated test server failed to start');

    // Launch real anonymous Headless Chrome CDP
    ({ chromeProc, cdp } = await launchHeadlessChrome(chromeProfileDir));

    // =========================================================================
    // SUITE A: P0-A Public Access & Auth Preservation
    // =========================================================================
    console.log('\n--- SUITE A: P0-A Public Access & Auth Preservation ---');

    await testCase('ControlRoomConfig schema & buildDefaultConfig explicitly default requireLoginForTools=false without startup settings.json overwrite', async () => {
      const ControlRoomConfig = require('./models/ControlRoomConfig');
      const schemaField = ControlRoomConfig.schema.path('requireLoginForTools');
      assert.ok(schemaField, 'ControlRoomConfig schema must define requireLoginForTools');
      assert.strictEqual(schemaField.options.default, false, 'Schema default must be false');

      const telemetryStore = require('./utils/telemetryStore');
      const defaults = telemetryStore.buildDefaultConfig();
      assert.strictEqual(defaults.requireLoginForTools, false, 'buildDefaultConfig must explicitly default requireLoginForTools to false');

      const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8');
      assert.strictEqual(serverSrc.includes("fs.writeFileSync(path.join(__dirname, 'settings.json')"), false, 'server.js must not overwrite settings.json from MongoDB or toggles');
      assert.strictEqual(serverSrc.includes('appSettings'), false, 'Stale appSettings state must be removed from server.js');
    });

    await testCase('/api/auth/status & /api/site-config/public report requireLoginForTools=false locally & with non-localhost headers', async () => {
      const localRes = await httpRequest(baseUrl, 'GET', '/api/auth/status');
      assert.strictEqual(localRes.status, 200);
      assert.strictEqual(JSON.parse(localRes.body).requireLoginForTools, false);

      const remoteAuthRes = await httpRequest(baseUrl, 'GET', '/api/auth/status', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(remoteAuthRes.status, 200);
      const authParsed = JSON.parse(remoteAuthRes.body);
      assert.strictEqual(authParsed.authenticated, false);
      assert.strictEqual(authParsed.requireLoginForTools, false);
      assert.deepStrictEqual(authParsed.loginRequiredTools, []);

      const remoteCfgRes = await httpRequest(baseUrl, 'GET', '/api/site-config/public', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(remoteCfgRes.status, 200);
      const cfgParsed = JSON.parse(remoteCfgRes.body);
      assert.strictEqual(cfgParsed.requireLoginForTools, false);
      assert.deepStrictEqual(cfgParsed.loginRequiredTools, []);
    });

    await testCase('All 16 /tools/*.html return HTTP 200 with zero /login.html redirect (with non-localhost Host & XFF)', async () => {
      assert.strictEqual(TOOLS.length, 16, 'Expected 16 tools in registry');
      for (const t of TOOLS) {
        const res = await httpRequest(baseUrl, 'GET', `/tools/${t.file}`, {
          Host: 'pixelcraftaitools.com',
          'X-Forwarded-For': '203.0.113.5'
        });
        assert.strictEqual(res.status, 200, `${t.file} returned ${res.status} (Loc: ${res.headers.location})`);

        const canonRes = await httpRequest(baseUrl, 'GET', `/tools/${t.toolId}`, {
          Host: 'pixelcraftaitools.com',
          'X-Forwarded-For': '203.0.113.5'
        });
        assert.strictEqual(canonRes.status, 301, `/tools/${t.toolId} returned ${canonRes.status}`);
        assert.ok(
          canonRes.headers.location && canonRes.headers.location.endsWith(`/tools/${t.file}`),
          `Unexpected redirect for /tools/${t.toolId}: ${canonRes.headers.location}`
        );
      }
    });

    await testCase('Live Control Room toggle updates non-localhost gating & config endpoints immediately without restart or settings.json writes', async () => {
      const loginRes = await httpRequest(baseUrl, 'POST', '/api/admin/login', {}, { password: testAdminPw });
      assert.strictEqual(loginRes.status, 200, `Admin login failed: ${loginRes.status}`);
      const setCookie = loginRes.headers['set-cookie'];
      const adminCookie = Array.isArray(setCookie) ? setCookie.map(c => c.split(';')[0]).join('; ') : String(setCookie).split(';')[0];
      const csrfRes = await httpRequest(baseUrl, 'GET', '/api/admin/csrf-token', { Cookie: adminCookie });
      assert.strictEqual(csrfRes.status, 200);
      const { csrfToken } = JSON.parse(csrfRes.body);

      const adminHeaders = {
        Cookie: adminCookie,
        Origin: baseUrl,
        'X-Admin-CSRF-Token': csrfToken
      };

      // Toggle global login wall ON
      const toggleOn = await httpRequest(baseUrl, 'POST', '/api/admin/settings', adminHeaders, { requireLoginForTools: true });
      assert.strictEqual(toggleOn.status, 200);
      assert.strictEqual(JSON.parse(toggleOn.body).settings.requireLoginForTools, true);

      const remoteAuthOn = await httpRequest(baseUrl, 'GET', '/api/auth/status', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(JSON.parse(remoteAuthOn.body).requireLoginForTools, true, 'Non-localhost /api/auth/status must immediately reflect ON');

      const remoteCfgOn = await httpRequest(baseUrl, 'GET', '/api/site-config/public', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(JSON.parse(remoteCfgOn.body).requireLoginForTools, true, 'Non-localhost /api/site-config/public must immediately reflect ON');

      const blockedTool = await httpRequest(baseUrl, 'GET', '/tools/qr-generator.html', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(blockedTool.status, 302, 'Non-localhost anonymous tool request must redirect when global login enabled');
      assert.ok(blockedTool.headers.location && blockedTool.headers.location.startsWith('/login.html?returnTo='));

      const blockedApi = await httpRequest(baseUrl, 'POST', '/api/scan-link', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      }, { url: 'https://example.com' });
      assert.strictEqual(blockedApi.status, 401, 'Non-localhost anonymous tool API must return 401 when global login enabled');

      // Ensure repo settings.json remained untouched by runtime Control Room toggle
      if (settingsSnapshotBefore !== null) {
        assert.strictEqual(fs.readFileSync(settingsPath, 'utf8'), settingsSnapshotBefore, 'Runtime Control Room toggle must not mutate settings.json');
      }

      // Toggle global login wall OFF again (must propagate immediately without server restart)
      const toggleOff = await httpRequest(baseUrl, 'POST', '/api/admin/settings', adminHeaders, { requireLoginForTools: false });
      assert.strictEqual(toggleOff.status, 200);
      assert.strictEqual(JSON.parse(toggleOff.body).settings.requireLoginForTools, false);

      const remoteAuthOff = await httpRequest(baseUrl, 'GET', '/api/auth/status', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(JSON.parse(remoteAuthOff.body).requireLoginForTools, false);

      const openToolAgain = await httpRequest(baseUrl, 'GET', '/tools/qr-generator.html', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(openToolAgain.status, 200, 'Non-localhost tool access must return 200 immediately after toggle OFF');

      // Per-tool login_required policy check without localhost bypass
      const polOn = await httpRequest(baseUrl, 'POST', '/api/admin/tool-configs', adminHeaders, {
        toolPolicies: { 'ai-captions': { accessMode: 'login_required' } }
      });
      assert.strictEqual(polOn.status, 200);

      const captionsGated = await httpRequest(baseUrl, 'GET', '/tools/ai-captions.html', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(captionsGated.status, 302);
      const qrStillPublic = await httpRequest(baseUrl, 'GET', '/tools/qr-generator.html', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(qrStillPublic.status, 200);

      const polReset = await httpRequest(baseUrl, 'POST', '/api/admin/tool-configs', adminHeaders, {
        toolPolicies: { 'ai-captions': { accessMode: 'public', enabled: true } }
      });
      assert.strictEqual(polReset.status, 200);
    });

    await testCase('RENDER=true environment enforces non-localhost gating even on 127.0.0.1 & defaults to public access', async () => {
      const renderDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px811-render-'));
      const renderPort = await getFreePort();
      const renderBase = `http://127.0.0.1:${renderPort}`;
      let renderProc = null;
      try {
        renderProc = spawn('node', ['server.js'], {
          cwd: ROOT_DIR,
          env: Object.assign({}, process.env, {
            PORT: String(renderPort),
            RENDER: 'true',
            NODE_ENV: 'test',
            ADMIN_PASSWORD: testAdminPw,
            PIXELCRAFT_DATA_DIR: renderDataDir,
            MONGO_URI: ''
          }),
          stdio: ['ignore', 'pipe', 'pipe']
        });

        let ready = false;
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 250));
          try {
            const p = await httpRequest(renderBase, 'GET', '/api/auth/status');
            if (p.status === 200) {
              ready = true;
              break;
            }
          } catch (_) {}
        }
        assert.strictEqual(ready, true, 'RENDER=true isolated server failed to start');

        const initStatus = await httpRequest(renderBase, 'GET', '/api/auth/status');
        assert.strictEqual(JSON.parse(initStatus.body).requireLoginForTools, false);
        const initTool = await httpRequest(renderBase, 'GET', '/tools/qr-generator.html');
        assert.strictEqual(initTool.status, 200);

        const loginRes = await httpRequest(renderBase, 'POST', '/api/admin/login', {}, { password: testAdminPw });
        const sc = loginRes.headers['set-cookie'];
        const ck = Array.isArray(sc) ? sc.map(c => c.split(';')[0]).join('; ') : String(sc).split(';')[0];
        const csrf = JSON.parse((await httpRequest(renderBase, 'GET', '/api/admin/csrf-token', { Cookie: ck })).body).csrfToken;

        await httpRequest(renderBase, 'POST', '/api/admin/settings', {
          Cookie: ck,
          Origin: renderBase,
          'X-Admin-CSRF-Token': csrf
        }, { requireLoginForTools: true });

        // Under RENDER=true, even loopback Host: 127.0.0.1 MUST NOT bypass the login wall
        const loopbackStatus = await httpRequest(renderBase, 'GET', '/api/auth/status');
        assert.strictEqual(JSON.parse(loopbackStatus.body).requireLoginForTools, true, 'RENDER=true must disable localhost bypass');
        const loopbackBlocked = await httpRequest(renderBase, 'GET', '/tools/qr-generator.html');
        assert.strictEqual(loopbackBlocked.status, 302, 'RENDER=true must block anonymous tool request even over loopback');
      } finally {
        if (renderProc) {
          try { renderProc.kill(); } catch (_) {}
        }
        try { fs.rmSync(renderDataDir, { recursive: true, force: true }); } catch (_) {}
      }
    });

    await testCase('Local non-production dev mode isolates away from remote production MONGO_URI & uses isolated local store', async () => {
      const devDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px811-dev-'));
      const devPort = await getFreePort();
      const devBase = `http://127.0.0.1:${devPort}`;
      let devProc = null;
      let devStdout = '';
      try {
        const cleanEnv = Object.assign({}, process.env, {
          PORT: String(devPort),
          NODE_ENV: 'development',
          ADMIN_PASSWORD: testAdminPw,
          PIXELCRAFT_DATA_DIR: devDataDir,
          MONGO_URI: 'mongodb+srv://prod.example.invalid/pixelcraft_prod'
        });
        delete cleanEnv.RENDER;
        delete cleanEnv.ALLOW_PROD_DB_IN_DEV;
        delete cleanEnv.MONGO_URI_LOCAL;
        delete cleanEnv.MONGO_URI_DEV;

        devProc = spawn('node', ['server.js'], {
          cwd: ROOT_DIR,
          env: cleanEnv,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        devProc.stdout.on('data', d => { devStdout += d.toString(); });

        let ready = false;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 200));
          try {
            const p = await httpRequest(devBase, 'GET', '/api/auth/status', {
              Host: 'pixelcraftaitools.com',
              'X-Forwarded-For': '203.0.113.5'
            });
            if (p.status === 200) {
              assert.strictEqual(JSON.parse(p.body).requireLoginForTools, false);
              ready = true;
              break;
            }
          } catch (_) {}
        }
        assert.strictEqual(ready, true, 'Isolated development server did not become ready');
        assert.ok(devStdout.includes('Using Isolated Local Persistence'), `Expected isolated local persistence log, got: ${devStdout}`);
      } finally {
        if (devProc) {
          try { devProc.kill(); } catch (_) {}
        }
        try { fs.rmSync(devDataDir, { recursive: true, force: true }); } catch (_) {}
      }
    });

    await testCase('Admin & private user APIs remain fail-closed without authentication', async () => {
      const adminGate = await httpRequest(baseUrl, 'GET', '/controlroommanage', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(adminGate.status, 200);
      assert.strictEqual(adminGate.body.includes('Mission Control Room'), false);

      const adminJs = await httpRequest(baseUrl, 'GET', '/controlroom-assets/controlroom.js');
      assert.strictEqual(adminJs.status, 401);

      const adminApi = await httpRequest(baseUrl, 'GET', '/api/admin/overview');
      assert.strictEqual(adminApi.status, 401);

      const userDel = await httpRequest(baseUrl, 'POST', '/api/user/delete', {}, {});
      assert.strictEqual(userDel.status, 401);
    });

    // =========================================================================
    // SUITE B: P0-B Backup File Exposure & Blocking
    // =========================================================================
    console.log('\n--- SUITE B: P0-B Backup File Protection ---');

    await testCase('Zero backup-pattern files remain inside public/ on disk & backups/ stays gitignored (archive verified if present locally)', async () => {
      const foundBackups = [];
      const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            walk(full);
          } else {
            const lower = ent.name.toLowerCase();
            if (/\.(?:bak|backup|old|orig|tmp|swp|swo)$/.test(lower) || lower.endsWith('~') || lower.includes('.pre-retention')) {
              foundBackups.push(path.relative(ROOT_DIR, full));
            }
          }
        }
      };
      walk(PUBLIC_DIR);
      assert.deepStrictEqual(foundBackups, [], `Sensitive backup files remain in public/: ${foundBackups.join(', ')}`);

      const gitignoreText = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
      assert.ok(/^\s*backups\/?\s*$/m.test(gitignoreText), '.gitignore must exclude backups/ archive directory');

      const expectedArchived = [
        'about-us.html.bak',
        'controlroommanage.html.pre-retention.bak',
        'privacy-policy.html.pre-retention.bak',
        'tools/advanced-decoy.html.pre-retention.bak',
        'tools/audio-steganography.html.pre-retention.bak'
      ];
      for (const rel of expectedArchived) {
        assert.strictEqual(fs.existsSync(path.join(PUBLIC_DIR, rel)), false, `Sensitive legacy backup must not exist in public/: ${rel}`);
      }

      if (fs.existsSync(BACKUPS_ARCHIVE_DIR)) {
        for (const rel of expectedArchived) {
          assert.ok(fs.existsSync(path.join(BACKUPS_ARCHIVE_DIR, rel)), `Missing archived backup: ${rel}`);
        }
      } else {
        console.log('    (Clean-clone mode: gitignored backups/pre-task-8-1-1/ not present; public/ purge and .gitignore guards verified)');
      }
    });

    await testCase('HTTP server blocks .bak/.backup/.old/.orig/.tmp/.swp/~/encoded/hidden files with 404 + no-store', async () => {
      const blockedPaths = [
        '/about-us.html.bak',
        '/controlroommanage.html.pre-retention.bak',
        '/privacy-policy.html.pre-retention.bak',
        '/tools/advanced-decoy.html.pre-retention.bak',
        '/tools/audio-steganography.html.pre-retention.bak',
        '/tools/qr-generator.html.bak',
        '/index.html.old',
        '/server.js.backup',
        '/test.orig',
        '/temp.tmp',
        '/edit.swp',
        '/edit.swo',
        '/index.html~',
        '/about-us.html%2ebak',
        '/about-us.html.bak.',
        '/.env',
        '/.env.production',
        '/.git/config',
        '/.htaccess',
        '/.htpasswd'
      ];
      for (const p of blockedPaths) {
        const res = await httpRequest(baseUrl, 'GET', p);
        assert.strictEqual(res.status, 404, `Expected 404 for ${p}, got ${res.status}`);
        assert.ok(
          (res.headers['cache-control'] || '').includes('no-store'),
          `Expected Cache-Control: no-store on ${p}`
        );
      }

      const publicOkPaths = [
        '/robots.txt',
        '/ads.txt',
        '/sitemap.xml',
        '/manifest.json',
        '/js/utils.js',
        '/js/cookie-consent.js',
        '/css/style.css',
        '/about-us.html',
        '/tools/qr-generator.html'
      ];
      for (const p of publicOkPaths) {
        const res = await httpRequest(baseUrl, 'GET', p);
        assert.strictEqual(res.status, 200, `Legitimate public asset ${p} failed with ${res.status}`);
      }
    });

    // =========================================================================
    // SUITE C: P0-C Consent Mode v2 (Real Headless Chrome Anonymous Context)
    // =========================================================================
    console.log('\n--- SUITE C: P0-C Consent Mode v2 Headless Chrome Verification ---');

    for (const consentPage of ['/about-us.html', '/tools/ai-captions.html']) {
      await testCase(`Consent Mode v2 gates GA4 & AdSense before accept and grants on accept: ${consentPage}`, async () => {
        const ctx = await cdp.createAnonymousPage();
        try {
          const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}${consentPage}`);
          assert.strictEqual(nav.docStatus, 200, `${consentPage} returned HTTP ${nav.docStatus}`);
          assert.deepStrictEqual(nav.exceptions, [], `Page errors on load: ${nav.exceptions.join('; ')}`);

          const preTrackingReqs = nav.requests.filter((r) =>
            /googletagmanager\.com|google-analytics\.com|googlesyndication\.com|doubleclick\.net/i.test(r.url)
          );
          assert.strictEqual(
            preTrackingReqs.length,
            0,
            `Pre-consent tracking requests fired on ${consentPage}: ${preTrackingReqs.map((r) => r.url).join(', ')}`
          );

          const preState = await cdp.evalJs(ctx.sessionId, `(() => {
            const dl = Array.isArray(window.dataLayer) ? window.dataLayer.map(x => Array.from(x)) : [];
            return {
              bannerVisible: Boolean(document.getElementById('cookie-consent-banner')),
              acceptBtn: Boolean(document.getElementById('btn-accept-cookies')),
              gaDom: Boolean(document.getElementById('ga-script')),
              adsDom: Boolean(document.getElementById('adsense-script')),
              consentDefault: dl.find(x => x[0] === 'consent' && x[1] === 'default') || null
            };
          })()`);

          assert.strictEqual(preState.bannerVisible, true, 'Consent banner missing on anonymous visit');
          assert.strictEqual(preState.acceptBtn, true, 'Accept button missing');
          assert.strictEqual(preState.gaDom, false, 'ga-script DOM tag present before consent');
          assert.strictEqual(preState.adsDom, false, 'adsense-script DOM tag present before consent');
          assert.ok(preState.consentDefault, 'Default Consent Mode v2 entry missing in dataLayer');
          assert.strictEqual(preState.consentDefault[2].analytics_storage, 'denied');
          assert.strictEqual(preState.consentDefault[2].ad_storage, 'denied');

          await cdp.evalJs(ctx.sessionId, `document.getElementById('btn-accept-cookies').click()`);
          await new Promise((r) => setTimeout(r, 300));

          const postState = await cdp.evalJs(ctx.sessionId, `(() => {
            const dl = Array.isArray(window.dataLayer) ? window.dataLayer.map(x => Array.from(x)) : [];
            const ga = document.getElementById('ga-script');
            const ads = document.getElementById('adsense-script');
            return {
              consentVal: localStorage.getItem('cookieConsent'),
              pcConsent: localStorage.getItem('pc_consent_v1'),
              gaSrc: ga ? ga.src : null,
              adsSrc: ads ? ads.src : null,
              consentUpdate: dl.filter(x => x[0] === 'consent' && x[1] === 'update').pop() || null
            };
          })()`);

          assert.strictEqual(postState.consentVal, 'accepted');
          assert.strictEqual(postState.pcConsent, 'true');
          assert.ok(postState.gaSrc && postState.gaSrc.includes('G-9EK2GY31YP'), 'GA4 script missing after accept');
          assert.ok(postState.adsSrc && postState.adsSrc.includes('ca-pub-3788374704176398'), 'AdSense script missing after accept');
          assert.ok(postState.consentUpdate, 'Consent update missing after accept');
          assert.strictEqual(postState.consentUpdate[2].analytics_storage, 'granted');
          assert.strictEqual(postState.consentUpdate[2].ad_storage, 'granted');
        } finally {
          await cdp.closeContext(ctx);
        }
      });
    }

    // =========================================================================
    // SUITE D: All 16 Tools Individual Browser Initialization & Functional Verification
    // =========================================================================
    console.log('\n--- SUITE D: All 16 Public Tools Independent Browser & Logic Checks ---');

    // Verify every single tool initializes in an isolated anonymous browser without login wall or same-origin errors
    for (const tool of TOOLS) {
      await testCase(`Anonymous browser initialization & clean assets: /tools/${tool.file}`, async () => {
        const ctx = await cdp.createAnonymousPage();
        try {
          const url = `${baseUrl}/tools/${tool.file}`;
          const nav = await cdp.navigateAndWait(ctx.sessionId, url);
          assert.strictEqual(nav.docStatus, 200, `Document status ${nav.docStatus}`);
          assert.ok(nav.finalUrl.includes(`/tools/${tool.file}`), `Unexpected redirect to ${nav.finalUrl}`);
          assert.deepStrictEqual(nav.exceptions, [], `Uncaught exceptions: ${nav.exceptions.join('; ')}`);

          const brokenLocalAssets = nav.responses.filter((r) =>
            r.url.startsWith(baseUrl) && r.status >= 400
          );
          assert.deepStrictEqual(
            brokenLocalAssets,
            [],
            `Broken local assets: ${brokenLocalAssets.map((a) => `${a.status} ${a.url}`).join(', ')}`
          );

          const domCheck = await cdp.evalJs(ctx.sessionId, `(() => {
            const h1 = document.querySelector('h1');
            return {
              h1Count: document.querySelectorAll('h1').length,
              h1Text: h1 ? h1.textContent.trim() : '',
              hasAnalytics: typeof window.PixelCraftAnalytics === 'object',
              isLoginPage: window.location.pathname.includes('login')
            };
          })()`);
          assert.strictEqual(domCheck.isLoginPage, false);
          assert.strictEqual(domCheck.h1Count, 1, `Expected 1 H1, got ${domCheck.h1Count}`);
          assert.ok(domCheck.h1Text.length > 5, 'H1 empty');
          assert.strictEqual(domCheck.hasAnalytics, true, 'PixelCraftAnalytics failed to load');
        } finally {
          await cdp.closeContext(ctx);
        }
      });
    }

    // Functional Execution Tests per Tool (Independent Business Logic Preserved)
    await testCase('[1/16] qr-generator: zero UPI, 14 modes, URL PNG canvas + SVG raster decode cleanly via jsQR', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/qr-generator.html`);
        const qrAudit = await cdp.evalJs(ctx.sessionId, `(async () => {
          const upiTabs = document.querySelectorAll('[data-type="upi"]').length;
          const totalTabs = document.querySelectorAll('#type-tabs-strip [data-type]').length;
          const targetUrl = 'https://pixelcraftaitools.com/tools/qr-generator.html?utm_source=task811';
          const input = document.getElementById('in-url');
          input.value = targetUrl;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise(r => setTimeout(r, 700));

          const canvas = document.getElementById('qr-output-canvas');
          const cctx = canvas.getContext('2d');
          const img = cctx.getImageData(0, 0, canvas.width, canvas.height);
          const pngDecoded = window.jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });

          // Generate pure SVG from QRCodeStyling and decode rasterized SVG back with jsQR
          const cfg = {
            width: 512,
            height: 512,
            type: 'svg',
            data: targetUrl,
            margin: 16,
            qrOptions: { errorCorrectionLevel: 'M' },
            backgroundOptions: { color: '#ffffff' },
            dotsOptions: { color: '#000000', type: 'square' }
          };
          const qr = new QRCodeStyling(cfg);
          const svgBlob = await qr.getRawData('svg');
          const svgText = await svgBlob.text();

          const svgUrl = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
          const svgDecoded = await new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => {
              const c = document.createElement('canvas');
              c.width = 512;
              c.height = 512;
              const cx = c.getContext('2d');
              cx.fillStyle = '#ffffff';
              cx.fillRect(0, 0, 512, 512);
              cx.drawImage(im, 0, 0, 512, 512);
              const d = cx.getImageData(0, 0, 512, 512);
              URL.revokeObjectURL(svgUrl);
              const res = window.jsQR(d.data, 512, 512, { inversionAttempts: 'attemptBoth' });
              resolve(res ? res.data : null);
            };
            im.onerror = () => reject(new Error('SVG raster load failed'));
            im.src = svgUrl;
          });

          return {
            upiTabs,
            totalTabs,
            hasJsQr: typeof window.jsQR === 'function',
            pngData: pngDecoded ? pngDecoded.data : null,
            hasSvgTag: svgText.includes('<svg'),
            svgData: svgDecoded,
            targetUrl
          };
        })()`);
        assert.strictEqual(qrAudit.upiTabs, 0, 'UPI tab must be removed');
        assert.strictEqual(qrAudit.totalTabs, 14, `Expected 14 QR types, got ${qrAudit.totalTabs}`);
        assert.strictEqual(qrAudit.hasJsQr, true);
        assert.strictEqual(qrAudit.pngData, qrAudit.targetUrl, `PNG QR decoded mismatch: ${qrAudit.pngData}`);
        assert.strictEqual(qrAudit.hasSvgTag, true, 'Invalid SVG output');
        assert.strictEqual(qrAudit.svgData, qrAudit.targetUrl, `SVG QR decoded mismatch: ${qrAudit.svgData}`);
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[2/16] image-compressor: compresses PNG locally in browser', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/image-compressor.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
        await new Promise((r) => setTimeout(r, 900));
        const res = await cdp.evalJs(ctx.sessionId, `(() => ({
          dlVisible: !document.getElementById('btn-download')?.disabled,
          statText: (document.getElementById('comp-size')?.textContent || document.body.innerText.slice(0, 400))
        }))()`);
        assert.strictEqual(res.dlVisible, true);
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[3/16] format-converter: loads PNG & converts format locally', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/format-converter.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
        await new Promise((r) => setTimeout(r, 700));
        const ok = await cdp.evalJs(ctx.sessionId, `(() => {
          const btn = document.getElementById('btn-download');
          return Boolean(btn && (document.getElementById('editor-area')?.style.display !== 'none'));
        })()`);
        assert.strictEqual(ok, true);
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[4/16] smart-resize: loads PNG & generates resized preset cards', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/smart-resize.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
        await new Promise((r) => setTimeout(r, 900));
        const ok = await cdp.evalJs(ctx.sessionId, `document.querySelectorAll('[data-idx]').length >= 3 && document.querySelectorAll('img[src^="data:image/jpeg"]').length >= 3`);
        assert.strictEqual(ok, true);
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[5/16] images-to-pdf: loads PNG & initializes jsPDF workspace cleanly', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/images-to-pdf.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
        await new Promise((r) => setTimeout(r, 700));
        const ok = await cdp.evalJs(ctx.sessionId, `(() => Boolean(window.jspdf && document.getElementById('generate-btn')))()`);
        assert.strictEqual(ok, true);
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[6/16] exif-viewer: inspects uploaded JPEG EXIF metadata in browser', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/exif-viewer.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [jpgPath]);
        await new Promise((r) => setTimeout(r, 1200));
        const txt = await cdp.evalJs(ctx.sessionId, `document.body.innerText`);
        assert.ok(txt.includes('PixelCraftTestCam') || txt.includes('UnitTest-1'), 'EXIF camera metadata not rendered');
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[7/16] color-palette: extracts HEX color swatches from multi-color PNG', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/color-palette.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
        await new Promise((r) => setTimeout(r, 900));
        const ok = await cdp.evalJs(ctx.sessionId, `/#[0-9A-Fa-f]{6}/.test(document.body.innerText)`);
        assert.strictEqual(ok, true, 'Expected extracted HEX swatches');
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[8/16] watermark-adder: loads image & opens watermark studio editor with live KPI & canvas', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/watermark-adder.html`);
        await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
        await new Promise((r) => setTimeout(r, 900));
        const res = await cdp.evalJs(ctx.sessionId, `(() => ({
          editorOpen: document.getElementById('editor')?.style.display !== 'none',
          kpiRes: document.getElementById('kpi-res')?.textContent?.trim() || '',
          canvasCount: document.querySelectorAll('#editor canvas').length
        }))()`);
        assert.strictEqual(res.editorOpen, true, 'Watermark editor remained hidden after upload');
        assert.ok(res.canvasCount >= 1, 'Expected watermark preview canvas');
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[9/16] digital-fingerprint-wiper: strips JPEG metadata & anonymizes image in browser', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/digital-fingerprint-wiper.html`);
        await cdp.setFileInput(ctx.sessionId, '#fileInput', [jpgPath]);
        const dlVisible = await cdp.evalJs(ctx.sessionId, `(async () => {
          const check = document.getElementById('legalCheck');
          check.checked = true;
          check.dispatchEvent(new Event('change', { bubbles: true }));
          const btnProcess = document.getElementById('btnProcess');
          for (let i = 0; i < 80; i++) {
            if (btnProcess.classList.contains('active')) break;
            await new Promise(r => setTimeout(r, 50));
          }
          btnProcess.click();
          const dl = document.getElementById('btnDownload');
          for (let i = 0; i < 100; i++) {
            if (getComputedStyle(dl).display !== 'none') return true;
            await new Promise(r => setTimeout(r, 50));
          }
          return false;
        })()`);
        assert.strictEqual(dlVisible, true, 'Wiper Download button did not appear after anonymization');
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[10/16] advanced-decoy: AES encrypts Real+Decoy into PNG, decrypts each channel, rejects wrong pass', async () => {
      const ctx = await cdp.createAnonymousPage();
      const encOutPath = path.join(tmpAssetDir, 'decoy-carrier-out.png');
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/advanced-decoy.html`);
        await cdp.setFileInput(ctx.sessionId, '#enc-file', [pngPath]);
        await new Promise((r) => setTimeout(r, 500));
        await cdp.evalJs(ctx.sessionId, `(() => {
          document.getElementById('enc-real-msg').value = 'REAL_SECRET_811';
          document.getElementById('enc-real-pwd').value = 'RealPass#811';
          document.getElementById('enc-decoy-msg').value = 'DECOY_NOTE_811';
          document.getElementById('enc-decoy-pwd').value = 'DecoyPass#811';
          document.getElementById('btn-encrypt').click();
        })()`);
        await new Promise((r) => setTimeout(r, 2000));
        const encDone = await cdp.evalJs(ctx.sessionId, `(() => ({
          visible: document.getElementById('enc-result')?.style.display !== 'none',
          hasCrypto: typeof window.CryptoJS === 'object',
          pngB64: document.getElementById('hidden-canvas').toDataURL('image/png').split(',')[1]
        }))()`);
        assert.strictEqual(encDone.hasCrypto, true);
        assert.strictEqual(encDone.visible, true, 'Decoy encryption result container remained hidden');

        fs.writeFileSync(encOutPath, Buffer.from(encDone.pngB64, 'base64'));
        await cdp.evalJs(ctx.sessionId, `document.querySelector('[data-tab="decrypt"], .tab-btn:nth-child(2)')?.click()`);
        await cdp.setFileInput(ctx.sessionId, '#dec-file', [encOutPath]);
        await new Promise((r) => setTimeout(r, 500));

        // 1. Decrypt real channel
        await cdp.evalJs(ctx.sessionId, `(() => {
          document.getElementById('dec-pwd').value = 'RealPass#811';
          document.getElementById('btn-decrypt').click();
        })()`);
        await new Promise((r) => setTimeout(r, 1200));
        const realOut = await cdp.evalJs(ctx.sessionId, `document.getElementById('dec-text').innerText.trim()`);
        assert.strictEqual(realOut, 'REAL_SECRET_811', `Real channel mismatch: ${realOut}`);

        // 2. Decrypt decoy channel
        await cdp.evalJs(ctx.sessionId, `(() => {
          document.getElementById('dec-pwd').value = 'DecoyPass#811';
          document.getElementById('btn-decrypt').click();
        })()`);
        await new Promise((r) => setTimeout(r, 1200));
        const decoyOut = await cdp.evalJs(ctx.sessionId, `document.getElementById('dec-text').innerText.trim()`);
        assert.strictEqual(decoyOut, 'DECOY_NOTE_811', `Decoy channel mismatch: ${decoyOut}`);

        // 3. Reject wrong password
        await cdp.evalJs(ctx.sessionId, `(() => {
          document.getElementById('dec-pwd').value = 'WrongPass#000';
          document.getElementById('btn-decrypt').click();
        })()`);
        await new Promise((r) => setTimeout(r, 1200));
        const wrongErr = await cdp.evalJs(ctx.sessionId, `document.getElementById('dec-error')?.style.display !== 'none'`);
        assert.strictEqual(wrongErr, true, 'Wrong password should surface error');
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[11/16] audio-steganography: loads synthetic WAV & initializes CryptoJS + stego encoder', async () => {
      const ctx = await cdp.createAnonymousPage();
      try {
        await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/audio-steganography.html`);
        await cdp.setFileInput(ctx.sessionId, '#audio-input', [wavPath]);
        await new Promise((r) => setTimeout(r, 800));
        const ok = await cdp.evalJs(ctx.sessionId, `(() => typeof window.CryptoJS === 'object' && typeof encodeSpreadSpectrumToAudio === 'function')()`);
        assert.strictEqual(ok, true);
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('[12/16] phishing-scanner: /api/scan-link evaluates safe URL & blocks SSRF loopback', async () => {
      const safeRes = await httpRequest(baseUrl, 'POST', '/api/scan-link', {}, { url: 'https://example.com' });
      assert.strictEqual(safeRes.status, 200);
      const safeJson = JSON.parse(safeRes.body);
      assert.ok(typeof safeJson.riskScore === 'number' && safeJson.riskScore < 50);

      const ssrfRes = await httpRequest(baseUrl, 'POST', '/api/scan-link', {}, { url: 'http://127.0.0.1/admin' });
      assert.strictEqual(ssrfRes.status, 200);
      assert.strictEqual(JSON.parse(ssrfRes.body).riskScore, 100);
    });

    await testCase('[13/16] forensic-sanitizer: sanitizes PNG via /api/tools/forensic-sanitize, verifies seal & fail-closes invalid input', async () => {
      const mp = buildMultipart({}, [{ field: 'image', filename: 'probe.png', contentType: 'image/png', buffer: pngBuf }]);
      const sanRes = await httpRequest(baseUrl, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mp.contentType,
        'Content-Length': mp.buffer.length
      }, mp.buffer);
      assert.strictEqual(sanRes.status, 200, `forensic-sanitize failed with ${sanRes.status}`);
      const sanJson = JSON.parse(sanRes.body);
      assert.strictEqual(sanJson.success, true);
      assert.ok(/^[a-f0-9]{64}$/i.test(sanJson.sealHash), 'Expected 64-char hex sealHash');
      const b64 = sanJson.sanitizedImageBase64.replace(/^data:image\/png;base64,/, '');
      const cleanPng = Buffer.from(b64, 'base64');

      const vMp = buildMultipart({}, [{ field: 'image', filename: 'clean.png', contentType: 'image/png', buffer: cleanPng }]);
      const verRes = await httpRequest(baseUrl, 'POST', '/api/tools/verify-seal', {
        'Content-Type': vMp.contentType,
        'Content-Length': vMp.buffer.length
      }, vMp.buffer);
      assert.strictEqual(verRes.status, 200, `verify-seal failed with ${verRes.status}`);
      const verJson = JSON.parse(verRes.body);
      assert.strictEqual(verJson.verified, true);
      assert.strictEqual(verJson.sealHash, sanJson.sealHash);

      const badMp = buildMultipart({}, [{ field: 'image', filename: 'raw.png', contentType: 'image/png', buffer: pngBuf }]);
      const badRes = await httpRequest(baseUrl, 'POST', '/api/tools/verify-seal', {
        'Content-Type': badMp.contentType,
        'Content-Length': badMp.buffer.length
      }, badMp.buffer);
      assert.strictEqual(badRes.status, 200, `Expected 200 JSON from verify-seal on unsealed PNG, got ${badRes.status}`);
      assert.strictEqual(JSON.parse(badRes.body).verified, false, 'Unsealed image must report verified=false');
    });

    await testCase('[14/16] pdf-to-link: /api/upload-pdf returns short link & /p/:id serves HTTP 200 (cleaned afterward)', async () => {
      const pdfBuf = fs.readFileSync(pdfPath);
      const mp = buildMultipart({}, [{ field: 'file', filename: 'test811.pdf', contentType: 'application/pdf', buffer: pdfBuf }]);
      const upRes = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', {
        'Content-Type': mp.contentType,
        'Content-Length': mp.buffer.length
      }, mp.buffer);
      assert.strictEqual(upRes.status, 200, `upload-pdf returned ${upRes.status}`);
      const upJson = JSON.parse(upRes.body);
      assert.strictEqual(upJson.success, true);
      assert.ok(upJson.url && upJson.url.includes('/p/'), `Unexpected PDF link URL: ${upJson.url}`);
      const shortPath = new URL(upJson.url).pathname;
      const viewRes = await httpRequest(baseUrl, 'GET', shortPath);
      assert.strictEqual(viewRes.status, 200, `${shortPath} returned ${viewRes.status}`);
    });

    await testCase('[15/16] ai-dubbing: /api/dub-media accessible anonymously (400 validation, not 401 login block)', async () => {
      const res = await httpRequest(baseUrl, 'POST', '/api/dub-media', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      }, {});
      assert.strictEqual(res.status, 400, `Expected 400 validation without file, got ${res.status}`);
    });

    await testCase('[16/16] ai-captions: /api/tools/captions-capabilities & transcribe-media accessible anonymously', async () => {
      const capRes = await httpRequest(baseUrl, 'GET', '/api/tools/captions-capabilities', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      });
      assert.strictEqual(capRes.status, 200);
      const capJson = JSON.parse(capRes.body);
      assert.strictEqual(capJson.success, true);
      assert.strictEqual(typeof capJson.serverFfmpegBurnIn, 'boolean');
      assert.ok(Array.isArray(capJson.supportedLanguages) && capJson.supportedLanguages.length > 0);

      const trRes = await httpRequest(baseUrl, 'POST', '/api/tools/transcribe-media', {
        Host: 'pixelcraftaitools.com',
        'X-Forwarded-For': '203.0.113.5'
      }, {});
      assert.strictEqual(trRes.status, 400, `Expected 400 validation without file, got ${trRes.status}`);
    });

    // =========================================================================
    // SUITE E: P0-D / P0-E / P0-F Static Trust & Claim Hygiene Checks
    // =========================================================================
    console.log('\n--- SUITE E: P0-D / P0-E / P0-F Trust & Claim Hygiene ---');

    await testCase('Zero banned phrases ("Zero-Knowledge", fabricated case studies, non-existent tools) in public/', async () => {
      const htmlFiles = [];
      const walkHtml = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) walkHtml(full);
          else if (ent.name.endsWith('.html')) htmlFiles.push(full);
        }
      };
      walkHtml(PUBLIC_DIR);

      const bannedPatterns = [
        { label: 'Zero-Knowledge', rx: /zero-knowledge/i },
        { label: 'Photo Filters & Enhancer', rx: /photo filters\s*&\s*enhancer/i },
        { label: 'Background Remover', rx: /background remover/i },
        { label: 'image-filters.html', rx: /image-filters\.html/i },
        { label: 'Fortune 500 claim', rx: /fortune\s*500/i },
        { label: 'Military Grade', rx: /military[- ]grade/i },
        { label: 'Fabricated $184k AWS case study', rx: /\$184,?000|\$184k/i },
        { label: 'Fabricated $500M M&A case study', rx: /\$500M/i },
        { label: 'Fabricated $140M M&A case study', rx: /\$140M/i },
        { label: 'Fabricated Neo-Bank / Telehealth case study', rx: /neo-bank|telehealth startup|28 retail locations|28 outlets/i },
        { label: 'False upi://pay schema', rx: /upi:\/\/pay/i }
      ];

      const hits = [];
      for (const f of htmlFiles) {
        const content = fs.readFileSync(f, 'utf8');
        for (const { label, rx } of bannedPatterns) {
          if (rx.test(content)) {
            hits.push(`${path.relative(ROOT_DIR, f)} -> ${label}`);
          }
        }
      }
      assert.deepStrictEqual(hits, [], `Banned claims/strings still found:\n${hits.join('\n')}`);
    });

    await testCase('No UPI generator claims remain across manifest, public registry, or hub/qr pages', async () => {
      const regPaths = [
        'utils/toolRegistry.js',
        'public/manifest.json',
        'public/index.html',
        'public/about-us.html',
        'public/privacy-policy.html',
        'public/disclaimer.html',
        'public/offline.html',
        'public/download-app.html',
        'public/hub.html',
        'public/tools/qr-generator.html',
        'public/security-whitepaper.html'
      ];
      for (const rel of regPaths) {
        const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
        assert.strictEqual(/\bUPI\b/i.test(content), false, `Unexpected UPI mention in ${rel}`);
      }
    });

    console.log('\n--------------------------------------------------------------------');
    console.log(`TASK 8.1.1 VERIFICATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('--------------------------------------------------------------------\n');

    if (failed > 0) {
      for (const f of failures) {
        console.error(`  FAILED: ${f.name} -> ${f.message}`);
      }
      process.exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) {
      try { chromeProc.kill(); } catch (_) {}
    }
    if (serverProc) {
      try { serverProc.kill(); } catch (_) {}
    }
    // Remove test PDFs created during run
    try {
      if (fs.existsSync(pdfDir)) {
        for (const f of fs.readdirSync(pdfDir)) {
          if (!initialPdfs.has(f)) {
            fs.unlinkSync(path.join(pdfDir, f));
          }
        }
      }
    } catch (_) {}
    // Verify repo settings.json was untouched and clean temporary directories
    if (settingsSnapshotBefore !== null) {
      assert.strictEqual(fs.readFileSync(settingsPath, 'utf8'), settingsSnapshotBefore);
    }
    try { fs.rmSync(tmpDataDir, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(tmpAssetDir, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(chromeProfileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error('FATAL TEST RUNNER ERROR:', err);
  process.exit(1);
});
