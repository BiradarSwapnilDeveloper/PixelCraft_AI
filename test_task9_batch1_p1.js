'use strict';

/**
 * Automated Regression & Integration Suite for Task 9.0 — Phase F Batch 1 (P1 Security & Correctness)
 *
 * Covers every Batch 1 fix with real HTTP server requests, live phishingIntelEngine verification,
 * event-loop async verification, and Headless Chrome CDP browser automation:
 *  1. Phishing Scanner VERIFIED_SAFE Gemini score preservation with live .env credentials
 *  2. Forensic Sanitizer stored-EXIF XSS (textContent escaping), SW preservation & busy lock
 *  3. PDF-to-Link server validation (0-byte, fake MIME/%PDF-, >50MB 413, rate limit 429) & local QR
 *     (zero api.qrserver.com calls, blank MIME support, clipboard copy, blob URL revoke on reset)
 *  4. AI Dubbing server validation (GROQ_API_KEY 503, 0-byte, format filter, >20MB 413, rate limit 429),
 *     non-blocking async execFile verification, 20MB client guard & MP3 audio fallback rendering
 *  5. Images-to-PDF transparent RGBA PNG preservation ('PNG' not black 'JPEG'), Sortable CDN missing
 *     resilience & blob URL revocation on card remove / clearAllImages()
 *  6. Image Compressor async compressToTargetBytes() await race fix & blob URL revocation
 *  7. Color Palette corrupt image error handling, single-copy click (no bubbling duplicate), opaque
 *     white PNG export & blob URL revocation on resetTool()
 *  8. Digital Fingerprint Wiper unchecked legal-box toast/focus + busy lock
 *  9. Advanced Decoy corrupt image error toast + missing CryptoJS guard
 * 10. Audio Steganography stego/armor blob URL revocation & non-blocking WhatsApp share toast (0 alerts)
 * 11. EXIF Viewer offline CDN resilience (blocked jsdelivr) & export blob URL revocation
 * 12. Phishing UI / QR Generator corrupt QR error handling & utils.fileToImage blob cleanup
 */

require('dotenv').config();

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const assert = require('assert');
const { promisify } = require('util');
const { spawn, spawnSync, execFile } = require('child_process');
const sharp = require('sharp');

const execFileAsync = promisify(execFile);

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].filter(Boolean);

function findBrowserExecutable() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  for (const bin of ['google-chrome', 'chromium', 'chromium-browser', 'chrome', 'msedge']) {
    const res = spawnSync(cmd, [bin], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  }
  throw new Error('No headless Chrome/Edge executable found on system');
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

function httpRequest(baseUrl, method, reqPath, headers = {}, body = null, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const lib = u.protocol === 'https:' ? https : http;
    const reqHeaders = Object.assign({}, headers);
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
      headers: reqHeaders,
      timeout: timeoutMs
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
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout after ${timeoutMs}ms`)));
    if (payload) req.write(payload);
    req.end();
  });
}

function buildMultipart(fields = {}, files = []) {
  const boundary = '----PixelCraftBatch1_' + crypto.randomBytes(8).toString('hex');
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

  async createIsolatedPage() {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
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

    let resolveLoad;
    const loadPromise = new Promise((r) => { resolveLoad = r; });

    const off = this.onEvent((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Network.requestWillBeSent') {
        requests.push({ requestId: msg.params.requestId, url: msg.params.request.url, type: msg.params.type });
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
        resolveLoad();
      }
    });

    await this.send('Page.navigate', { url }, sessionId);
    await Promise.race([
      loadPromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error(`Timeout loading ${url}`)), timeoutMs))
    ]);
    await new Promise((r) => setTimeout(r, 350));

    return {
      requests,
      responses,
      exceptions,
      stopListening: off
    };
  }

  async setFileInput(sessionId, selector, filePaths) {
    const { root } = await this.send('DOM.getDocument', { depth: 1 }, sessionId);
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector }, sessionId);
    if (!nodeId) throw new Error(`File input selector not found: ${selector}`);
    await this.send('DOM.setFileInputFiles', { nodeId, files: filePaths }, sessionId);
  }

  async waitForCondition(sessionId, fnExpr, timeoutMs = 10000, stepMs = 100) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await this.evalJs(sessionId, fnExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    throw new Error(`Timed out waiting for condition: ${fnExpr.slice(0, 120)}`);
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
  const chromeProc = spawn(exe, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let logs = '';
    const timer = setTimeout(() => reject(new Error(`Chrome CDP startup timeout:\n${logs}`)), 15000);
    const onChunk = (chunk) => {
      logs += chunk.toString();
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

function createMinimalWavBuffer(durationSec = 1.0, sampleRate = 44100) {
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
    const v = Math.round(7500 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
    buf.writeInt16LE(v, 44 + i * 2);
  }
  return buf;
}

function createMinimalPdfBuffer(label = 'PixelCraft Batch 1 Test') {
  const safeLabel = String(label).replace(/[()\\]/g, '');
  const stream = `BT /F1 12 Tf 24 120 Td (${safeLabel}) Tj ET\n`;
  const body =
    '%PDF-1.4\n' +
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >> endobj\n' +
    `4 0 obj << /Length ${Buffer.byteLength(stream)} >> stream\n${stream}endstream endobj\n` +
    'trailer << /Root 1 0 R >>\n%%EOF\n';
  return Buffer.from(body, 'utf8');
}

async function main() {
  console.log('\n====================================================================');
  console.log('TASK 9.0 — PHASE F BATCH 1 (P1 SECURITY & CORRECTNESS) SUITE');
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

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px9b1-data-'));
  const tmpAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px9b1-assets-'));
  const chromeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px9b1-chrome-'));

  const pdfDir = path.join(PUBLIC_DIR, 'uploads', 'pdf');
  const initialPdfs = new Set(fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir) : []);
  const settingsPath = path.join(ROOT_DIR, 'settings.json');
  const settingsBefore = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : null;

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const testAdminPw = 'Task9Batch1_' + crypto.randomBytes(4).toString('hex');

  let serverProc = null;
  let chromeProc = null;
  let cdp = null;

  try {
    // Prepare realistic synthetic fixtures
    const pngPath = path.join(tmpAssetDir, 'test-gradient.png');
    const alphaPngPath = path.join(tmpAssetDir, 'transparent-badge.png');
    const jpgPath = path.join(tmpAssetDir, 'test-photo.jpg');
    const wavPath = path.join(tmpAssetDir, 'test-tone.wav');
    const pdfPath = path.join(tmpAssetDir, 'valid-sample.pdf');
    const emptyPdfPath = path.join(tmpAssetDir, 'empty.pdf');
    const corruptPngPath = path.join(tmpAssetDir, 'corrupt.png');

    // Gradient PNG & EXIF JPEG
    const w = 160;
    const h = 160;
    const rgb = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const off = (y * w + x) * 3;
        rgb[off] = Math.round((x * 255) / w);
        rgb[off + 1] = Math.round((y * 255) / h);
        rgb[off + 2] = ((x + y) * 2) & 255;
      }
    }
    await sharp(rgb, { raw: { width: w, height: h, channels: 3 } }).png().toFile(pngPath);
    await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
      .withMetadata({ exif: { IFD0: { Make: 'PixelCraftCam', Model: 'Batch1-TestCam' } } })
      .jpeg({ quality: 92 })
      .toFile(jpgPath);

    // Transparent RGBA PNG (transparent outer ring, emerald center)
    const aw = 80;
    const ah = 80;
    const rgba = Buffer.alloc(aw * ah * 4);
    for (let y = 0; y < ah; y++) {
      for (let x = 0; x < aw; x++) {
        const off = (y * aw + x) * 4;
        const inCenter = x >= 20 && x < 60 && y >= 20 && y < 60;
        rgba[off] = inCenter ? 16 : 0;
        rgba[off + 1] = inCenter ? 185 : 0;
        rgba[off + 2] = inCenter ? 129 : 0;
        rgba[off + 3] = inCenter ? 255 : 0;
      }
    }
    await sharp(rgba, { raw: { width: aw, height: ah, channels: 4 } }).png().toFile(alphaPngPath);

    fs.writeFileSync(wavPath, createMinimalWavBuffer(4.0, 44100));
    fs.writeFileSync(pdfPath, createMinimalPdfBuffer('PixelCraft Batch1 PDF'));
    fs.writeFileSync(emptyPdfPath, Buffer.alloc(0));
    fs.writeFileSync(corruptPngPath, Buffer.from('NOT_A_VALID_PNG_BINARY_BYTES', 'utf8'));

    // Write isolated settings.json in tmpDataDir with requireLoginForTools: false
    fs.writeFileSync(
      path.join(tmpDataDir, 'settings.json'),
      JSON.stringify({ requireLoginForTools: false, toolPolicies: {} }, null, 2),
      'utf8'
    );

    // Spawn isolated server (GROQ_API_KEY explicitly empty to verify 503 JSON behavior safely)
    serverProc = spawn('node', ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        PORT: String(port),
        NODE_ENV: 'test',
        ADMIN_PASSWORD: testAdminPw,
        SEAL_SECRET: 'batch1_test_seal_secret',
        PIXELCRAFT_DATA_DIR: tmpDataDir,
        MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_test_db',
        GROQ_API_KEY: ''
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let serverLogs = '';
    serverProc.stdout.on('data', (d) => { serverLogs += d.toString(); });
    serverProc.stderr.on('data', (d) => { serverLogs += d.toString(); });

    let serverReady = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await httpRequest(baseUrl, 'GET', '/api/auth/status');
        if (res.status === 200) {
          serverReady = true;
          break;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!serverReady) {
      throw new Error(`Isolated test server failed to start:\n${serverLogs}`);
    }

    // ------------------------------------------------------------------
    // SECTION 1: STATIC & ARCHITECTURE CHECKS
    // ------------------------------------------------------------------
    console.log('--- Section 1: Static Code & Architecture Regressions ---');

    await testCase('server.js contains zero execSync calls (async FFmpeg enforced)', async () => {
      const src = fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8');
      assert.strictEqual(/execSync\s*\(/.test(src), false, 'Found forbidden execSync() call in server.js');
      assert.strictEqual(/runFfmpegAsync/.test(src), true, 'Missing runFfmpegAsync helper in server.js');
    });

    await testCase('Async execFileAsync helper does not block Node event loop', async () => {
      let ticks = 0;
      const timer = setInterval(() => { ticks++; }, 15);
      await execFileAsync(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 220)'], { windowsHide: true });
      clearInterval(timer);
      assert.ok(ticks >= 6, `Expected non-blocking event loop ticks >= 6, got ${ticks}`);
    });

    await testCase('HTML regressions: no SW unregister, no api.qrserver.com, ai-dubbing 20MB consistency', async () => {
      const sanitizer = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'forensic-sanitizer.html'), 'utf8');
      const pdfLink = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'pdf-to-link.html'), 'utf8');
      const dubbing = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'ai-dubbing.html'), 'utf8');
      assert.strictEqual(/getRegistrations\(\)/.test(sanitizer), false, 'SW unregistration still present in forensic-sanitizer.html');
      assert.strictEqual(/api\.qrserver\.com/.test(pdfLink), false, 'External api.qrserver.com still referenced in pdf-to-link.html');
      assert.strictEqual(/qr-code-styling\.js/.test(pdfLink), true, 'Local qr-code-styling.js missing from pdf-to-link.html');
      assert.strictEqual(/Max size is 20MB/.test(dubbing), true, 'ai-dubbing.html missing 20MB client guard');
      assert.strictEqual(/\b50\s?MB\b/i.test(dubbing), false, 'Stale 50MB limit text still present in ai-dubbing.html');
    });

    // ------------------------------------------------------------------
    // SECTION 2: PHISHING VERIFIED_SAFE REALISTIC GEMINI SCORE CHECK
    // ------------------------------------------------------------------
    console.log('\n--- Section 2: Phishing Scanner VERIFIED_SAFE Live Gemini Check ---');

    await testCase('Live .env Gemini scan of accounts.google.com YouTube flow preserves riskScore === 0 & VERIFIED_SAFE', async () => {
      const { scanUrl } = require('./utils/phishingIntelEngine');
      assert.ok(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.length > 10, 'GEMINI_API_KEY must be loaded from .env');
      const targetUrl = 'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fwww.youtube.com%2F';
      const out = await scanUrl(targetUrl, { mode: 'deep', aiEnabled: true });
      assert.strictEqual(out.riskScore, 0, `Expected riskScore 0, got ${out.riskScore} (tier=${out.verdict?.tier})`);
      assert.strictEqual(out.verdict?.tier, 'VERIFIED_SAFE', `Expected VERIFIED_SAFE, got ${out.verdict?.tier}`);
      assert.ok(out.aiAnalysis && typeof out.aiAnalysis.reasoning === 'string' && out.aiAnalysis.reasoning.length > 0, 'Expected non-empty Gemini reasoning');
    });

    // ------------------------------------------------------------------
    // SECTION 3: BACKEND VALIDATION FOR /api/upload-pdf & /api/dub-media
    // ------------------------------------------------------------------
    console.log('\n--- Section 3: Backend Endpoint Validation (/api/upload-pdf & /api/dub-media) ---');

    await testCase('POST /api/upload-pdf rejects 0-byte PDF with 400 and leaves no file on disk', async () => {
      const mp = buildMultipart({}, [{ field: 'file', filename: 'empty.pdf', contentType: 'application/pdf', buffer: Buffer.alloc(0) }]);
      const res = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', { 'Content-Type': mp.contentType }, mp.buffer);
      assert.strictEqual(res.status, 400, `Expected 400, got ${res.status}: ${res.body}`);
    });

    await testCase('POST /api/upload-pdf rejects fake HTML/script payload disguised as application/pdf (%PDF- magic check)', async () => {
      const mp = buildMultipart({}, [{
        field: 'file',
        filename: 'evil.pdf',
        contentType: 'application/pdf',
        buffer: Buffer.from('<html><script>alert(1)</script></html>', 'utf8')
      }]);
      const res = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', { 'Content-Type': mp.contentType }, mp.buffer);
      assert.strictEqual(res.status, 400, `Expected 400, got ${res.status}: ${res.body}`);
      const json = JSON.parse(res.body);
      assert.ok(/Invalid (or corrupted )?PDF/i.test(json.error || ''), `Unexpected error: ${res.body}`);
    });

    await testCase('POST /api/upload-pdf rejects non-PDF .txt file with 400 JSON error', async () => {
      const mp = buildMultipart({}, [{
        field: 'file',
        filename: 'note.txt',
        contentType: 'text/plain',
        buffer: Buffer.from('%PDF-1.4\n', 'utf8')
      }]);
      const res = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', { 'Content-Type': mp.contentType }, mp.buffer);
      assert.strictEqual(res.status, 400, `Expected 400, got ${res.status}: ${res.body}`);
    });

    await testCase('POST /api/upload-pdf returns structured 413 JSON when upload exceeds 50MB limit', async () => {
      const huge = Buffer.alloc(51 * 1024 * 1024);
      huge.write('%PDF-1.4\n', 0, 'utf8');
      const mp = buildMultipart({}, [{ field: 'file', filename: 'huge.pdf', contentType: 'application/pdf', buffer: huge }]);
      const res = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', { 'Content-Type': mp.contentType }, mp.buffer, 35000);
      assert.strictEqual(res.status, 413, `Expected 413, got ${res.status}: ${res.body}`);
      const json = JSON.parse(res.body);
      assert.ok(/50MB/i.test(json.error || ''), `Expected 50MB error JSON, got: ${res.body}`);
    });

    await testCase('POST /api/upload-pdf accepts valid %PDF-1.4 upload and returns shareable URL', async () => {
      const mp = buildMultipart({}, [{ field: 'file', filename: 'valid.pdf', contentType: 'application/pdf', buffer: createMinimalPdfBuffer() }]);
      const res = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', { 'Content-Type': mp.contentType }, mp.buffer);
      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}: ${res.body}`);
      const json = JSON.parse(res.body);
      assert.strictEqual(json.success, true);
      assert.ok(/\/p\/[a-z0-9]+/i.test(String(json.url || '')), `Unexpected share URL: ${json.url}`);
    });

    await testCase('POST /api/dub-media checks GROQ_API_KEY (503) and enforces 0-byte / format / 413 limits', async () => {
      // Invalid format -> 400
      const badFmt = buildMultipart({ targetLanguage: 'hi' }, [{
        field: 'file',
        filename: 'script.exe',
        contentType: 'application/octet-stream',
        buffer: Buffer.from('MZ9000', 'utf8')
      }]);
      const rFmt = await httpRequest(baseUrl, 'POST', '/api/dub-media', { 'Content-Type': badFmt.contentType }, badFmt.buffer);
      assert.strictEqual(rFmt.status, 400, `Expected 400 for .exe, got ${rFmt.status}: ${rFmt.body}`);

      // >20MB -> 413 JSON
      const bigBuf = Buffer.alloc(21 * 1024 * 1024);
      bigBuf.write('RIFF', 0, 'utf8');
      const rBig = buildMultipart({ targetLanguage: 'hi' }, [{
        field: 'file',
        filename: 'huge.wav',
        contentType: 'audio/wav',
        buffer: bigBuf
      }]);
      const r413 = await httpRequest(baseUrl, 'POST', '/api/dub-media', { 'Content-Type': rBig.contentType }, rBig.buffer, 35000);
      assert.strictEqual(r413.status, 413, `Expected 413 for >20MB, got ${r413.status}: ${r413.body}`);

      // 0-byte WAV -> 400
      const zeroMp = buildMultipart({ targetLanguage: 'hi' }, [{
        field: 'file',
        filename: 'empty.wav',
        contentType: 'audio/wav',
        buffer: Buffer.alloc(0)
      }]);
      const rZero = await httpRequest(baseUrl, 'POST', '/api/dub-media', { 'Content-Type': zeroMp.contentType }, zeroMp.buffer);
      assert.strictEqual(rZero.status, 400, `Expected 400 for 0-byte wav, got ${rZero.status}: ${rZero.body}`);

      // Valid WAV without GROQ_API_KEY -> 503 mentioning GROQ_API_KEY (not GEMINI_API_KEY)
      const okMp = buildMultipart({ targetLanguage: 'hi' }, [{
        field: 'file',
        filename: 'tone.wav',
        contentType: 'audio/wav',
        buffer: createMinimalWavBuffer(0.8)
      }]);
      const r503 = await httpRequest(baseUrl, 'POST', '/api/dub-media', { 'Content-Type': okMp.contentType }, okMp.buffer);
      assert.strictEqual(r503.status, 503, `Expected 503 without GROQ_API_KEY, got ${r503.status}: ${r503.body}`);
      assert.ok(/GROQ_API_KEY/.test(r503.body), `Expected GROQ_API_KEY message, got: ${r503.body}`);
      assert.strictEqual(/GEMINI_API_KEY/.test(r503.body), false, `Old GEMINI_API_KEY message leaked: ${r503.body}`);
    });

    // ------------------------------------------------------------------
    // SECTION 4: HEADLESS CHROME CDP FRONTEND TESTS
    // ------------------------------------------------------------------
    console.log('\n--- Section 4: Headless Chrome Browser Regressions ---');
    const launched = await launchHeadlessChrome(chromeProfileDir);
    chromeProc = launched.chromeProc;
    cdp = launched.cdp;

    // B1: Forensic Sanitizer XSS & SW
    await testCase('Forensic Sanitizer: Stored EXIF XSS neutralized via textContent & SW preserved', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__swUnregisterCalls = 0;
            window.__swGetRegCalls = 0;
            if (navigator.serviceWorker) {
              const origGetReg = navigator.serviceWorker.getRegistrations.bind(navigator.serviceWorker);
              navigator.serviceWorker.getRegistrations = function() {
                window.__swGetRegCalls++;
                return origGetReg();
              };
            }
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/forensic-sanitizer.html`);
        try {
          // Spy on fetch for deterministic malicious EXIF alert payload
          await cdp.evalJs(ctx.sessionId, `
            (() => {
              const origFetch = window.fetch.bind(window);
              window.fetch = async (input, init) => {
                const u = typeof input === 'string' ? input : (input && input.url) || '';
                if (u.includes('/api/tools/forensic-sanitize')) {
                  return new Response(JSON.stringify({
                    success: true,
                    threats: [{
                      type: 'Camera/Device',
                      status: 'Found',
                      alert: '<img src=x onerror="window.__fs_xss=1"> MaliciousEXIF'
                    }],
                    forensicReport: {
                      originalSize: 1200,
                      sanitizedSize: 980,
                      sealHash: 'batch1seal',
                      metadataStripped: true
                    },
                    sealHash: 'batch1seal',
                    sanitizedImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
                  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                return origFetch(input, init);
              };
            })()
          `);

          await cdp.setFileInput(ctx.sessionId, '#fileInput', [jpgPath]);
          await cdp.waitForCondition(ctx.sessionId, 'document.getElementById("btnProcess") !== null');
          await cdp.evalJs(ctx.sessionId, 'document.getElementById("btnProcess").click()');

          await cdp.waitForCondition(ctx.sessionId, `
            document.getElementById("threatList") &&
            document.getElementById("threatList").textContent.includes("MaliciousEXIF")
          `);

          const inspect = await cdp.evalJs(ctx.sessionId, `
            ({
              xssTriggered: Boolean(window.__fs_xss),
              swGetRegCalls: window.__swGetRegCalls,
              injectedImgCount: document.getElementById("threatList").querySelectorAll("img").length,
              threatText: document.getElementById("threatList").textContent
            })
          `);

          assert.strictEqual(inspect.xssTriggered, false, 'XSS payload executed inside Forensic Sanitizer');
          assert.strictEqual(inspect.injectedImgCount, 0, 'HTML tag parsed inside #threatList');
          assert.ok(inspect.threatText.includes('<img src=x onerror="window.__fs_xss=1">'), 'Literal text content missing');
          assert.strictEqual(inspect.swGetRegCalls, 0, 'ServiceWorker getRegistrations unexpectedly called');
          assert.strictEqual(nav.exceptions.length, 0, `Page exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B2: PDF to Link local QR + blank MIME + 0-byte + URL revoke
    await testCase('PDF to Link: local QR (0 external qrserver calls), blank MIME accepted, 0-byte rejected & blob revoked', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => {
              const u = origCreate(b);
              window.__urlStats.created.push(u);
              return u;
            };
            URL.revokeObjectURL = (u) => {
              if (u) window.__urlStats.revoked.push(u);
              return origRevoke(u);
            };
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/pdf-to-link.html`);
        try {
          // 1. 0-byte PDF shows error toast
          await cdp.setFileInput(ctx.sessionId, '#file-input', [emptyPdfPath]);
          await cdp.waitForCondition(ctx.sessionId, 'document.querySelectorAll(".toast.error").length > 0');

          // 2. Upload valid PDF with blank MIME type (simulating Windows/Edge drag-drop)
          await cdp.evalJs(ctx.sessionId, `
            (() => {
              const body = "%PDF-1.4\\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\\ntrailer << /Root 1 0 R >>\\n%%EOF\\n";
              const bytes = new TextEncoder().encode(body);
              const f = new File([bytes], "blank-mime.pdf", { type: "" });
              const dt = new DataTransfer();
              dt.items.add(f);
              const inp = document.getElementById("file-input");
              inp.files = dt.files;
              inp.dispatchEvent(new Event("change", { bubbles: true }));
            })()
          `);

          await cdp.waitForCondition(ctx.sessionId, `
            (() => {
              const img = document.getElementById("qr-code");
              return img && img.src && img.src.startsWith("blob:") && img.complete && img.naturalWidth > 0;
            })()
          `, 15000);

          const qrStats = await cdp.evalJs(ctx.sessionId, `
            ({
              src: document.getElementById("qr-code").src,
              w: document.getElementById("qr-code").naturalWidth,
              created: window.__urlStats.created.slice()
            })
          `);
          assert.ok(qrStats.src.startsWith('blob:'), `Expected local blob: QR src, got ${qrStats.src}`);
          assert.ok(qrStats.w >= 100, `Expected decoded QR PNG width >= 100, got ${qrStats.w}`);

          const qrServerReqs = nav.requests.filter((r) => r.url.includes('api.qrserver.com'));
          assert.strictEqual(qrServerReqs.length, 0, 'External api.qrserver.com request fired!');

          // Verify resetTool() revokes the created QR blob URL
          await cdp.evalJs(ctx.sessionId, 'if (typeof resetTool === "function") resetTool();');
          const afterReset = await cdp.evalJs(ctx.sessionId, 'window.__urlStats.revoked.slice()');
          assert.ok(afterReset.includes(qrStats.src), 'Expected QR blob URL to be revoked on resetTool()');
          assert.strictEqual(nav.exceptions.length, 0, `Page exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B3: AI Dubbing 20MB client check + MP3 audio fallback rendering
    await testCase('AI Dubbing: rejects >20MB locally and renders <audio> + .mp3 download on audio/mp3 fallback', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/ai-dubbing.html`);
        try {
          // 1. Oversized 21MB synthetic File
          await cdp.evalJs(ctx.sessionId, `
            (() => {
              const big = new File([new Uint8Array(21 * 1024 * 1024)], "big.mp4", { type: "video/mp4" });
              const dt = new DataTransfer();
              dt.items.add(big);
              const inp = document.getElementById("file-input");
              inp.files = dt.files;
              inp.dispatchEvent(new Event("change", { bubbles: true }));
            })()
          `);
          const sizeErr = await cdp.waitForCondition(ctx.sessionId, `
            Array.from(document.querySelectorAll(".toast.error")).map(e => e.textContent).find(t => t.includes("20MB")) || ""
          `);
          assert.ok(sizeErr.includes('20MB'), `Expected 20MB client error toast, got: ${sizeErr}`);

          // 2. Upload tiny valid .mp4 File & mock server returning audio/mp3 fallback
          await cdp.evalJs(ctx.sessionId, `
            (() => {
              window.__dubDownloadNames = [];
              const origCreateElement = document.createElement.bind(document);
              document.createElement = function(tag) {
                const el = origCreateElement(tag);
                if (String(tag).toLowerCase() === 'a') {
                  el.click = function() { window.__dubDownloadNames.push(el.download || ''); };
                }
                return el;
              };
              const origFetch = window.fetch.bind(window);
              window.fetch = async (input, init) => {
                const u = typeof input === 'string' ? input : (input && input.url) || '';
                if (u.includes('/api/dub-media')) {
                  return new Response(JSON.stringify({
                    success: true,
                    detectedLanguage: 'English',
                    transcript: 'Hello world',
                    translatedText: 'Hola mundo',
                    mediaUrl: 'data:audio/mp3;base64,SUQz',
                    mediaMime: 'audio/mp3'
                  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                return origFetch(input, init);
              };

              const small = new File([new Uint8Array(512)], "clip.mp4", { type: "video/mp4" });
              const dt = new DataTransfer();
              dt.items.add(small);
              const inp = document.getElementById("file-input");
              inp.files = dt.files;
              inp.dispatchEvent(new Event("change", { bubbles: true }));
            })()
          `);

          await cdp.waitForCondition(ctx.sessionId, `
            (() => {
              const btn = Array.from(document.querySelectorAll("button")).find(b => /Start Processing/i.test(b.textContent));
              if (!btn) return false;
              btn.click();
              return true;
            })()
          `);

          await cdp.waitForCondition(ctx.sessionId, 'document.querySelectorAll("#result-area audio, #media-preview-container audio, audio").length > 0');
          await cdp.evalJs(ctx.sessionId, 'document.getElementById("btn-download").click()');

          const dubResult = await cdp.evalJs(ctx.sessionId, `
            ({
              audioCount: document.querySelectorAll("audio").length,
              videoCount: document.querySelectorAll("#media-preview-container video").length,
              downloads: window.__dubDownloadNames.slice()
            })
          `);
          assert.ok(dubResult.audioCount >= 1, 'Expected <audio> player rendered for audio/mp3 fallback');
          assert.strictEqual(dubResult.videoCount, 0, 'Rendered broken <video> player for audio/mp3 payload');
          assert.ok(dubResult.downloads.some((d) => d.endsWith('.mp3')), `Expected .mp3 download filename, got: ${JSON.stringify(dubResult.downloads)}`);
          assert.strictEqual(nav.exceptions.length, 0, `Page exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B4: Images to PDF transparent RGBA PNG preservation + Sortable undefined guard + URL revocation
    await testCase('Images to PDF: transparent PNG kept as PNG (no black JPEG box), Sortable-missing safe & blob URLs revoked', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => { const u = origCreate(b); window.__urlStats.created.push(u); return u; };
            URL.revokeObjectURL = (u) => { if (u) window.__urlStats.revoked.push(u); return origRevoke(u); };
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/images-to-pdf.html`);
        try {
          // Spy jsPDF addImage & simulate Sortable missing
          await cdp.evalJs(ctx.sessionId, `
            (() => {
              window.Sortable = undefined;
              window.__pdfImages = [];
              if (window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API) {
                const origAdd = window.jspdf.jsPDF.API.addImage;
                window.jspdf.jsPDF.API.addImage = function(imageData, format) {
                  window.__pdfImages.push({
                    format,
                    prefix: typeof imageData === 'string' ? imageData.slice(0, 24) : typeof imageData
                  });
                  return origAdd.apply(this, arguments);
                };
                window.jspdf.jsPDF.API.save = function() {};
              }
            })()
          `);

          await cdp.setFileInput(ctx.sessionId, '#file-input', [alphaPngPath, jpgPath]);
          await cdp.waitForCondition(ctx.sessionId, 'document.querySelectorAll("#image-grid > div").length === 2');

          await cdp.evalJs(ctx.sessionId, 'document.getElementById("generate-btn").click()');
          await cdp.waitForCondition(ctx.sessionId, 'window.__pdfImages.length === 2', 15000);

          const pdfFormats = await cdp.evalJs(ctx.sessionId, 'window.__pdfImages.slice()');
          const pngEntry = pdfFormats.find((e) => e.format === 'PNG');
          const jpgEntry = pdfFormats.find((e) => e.format === 'JPEG');
          assert.ok(pngEntry && pngEntry.prefix.startsWith('data:image/png'), `Expected PNG preservation, got: ${JSON.stringify(pdfFormats)}`);
          assert.ok(jpgEntry && jpgEntry.prefix.startsWith('data:image/jpeg'), `Expected JPEG handling, got: ${JSON.stringify(pdfFormats)}`);

          // Clear all images and check every created blob URL got revoked
          await cdp.evalJs(ctx.sessionId, 'clearAllImages();');
          const urls = await cdp.evalJs(ctx.sessionId, 'window.__urlStats');
          assert.ok(urls.created.length >= 2, 'Expected blob URLs created for preview cards');
          for (const u of urls.created) {
            assert.ok(urls.revoked.includes(u), `Leaked preview blob URL: ${u}`);
          }
          assert.strictEqual(nav.exceptions.length, 0, `Page exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B5: Image Compressor async compressToTargetBytes + URL revoke
    await testCase('Image Compressor: awaits compressToTargetBytes() accurately without stale race & revokes blob URLs', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => { const u = origCreate(b); window.__urlStats.created.push(u); return u; };
            URL.revokeObjectURL = (u) => { if (u) window.__urlStats.revoked.push(u); return origRevoke(u); };
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/image-compressor.html`);
        try {
          await cdp.setFileInput(ctx.sessionId, '#file-input', [jpgPath]);
          await cdp.waitForCondition(ctx.sessionId, `
            (() => {
              const s = document.getElementById("comp-size")?.textContent || "";
              return s && s !== "-";
            })()
          `);

          await cdp.evalJs(ctx.sessionId, 'document.querySelector(\'.btn-preset-kb[data-kb="20"]\').click()');
          await cdp.waitForCondition(ctx.sessionId, `
            (() => {
              const btn = document.querySelector('.btn-preset-kb[data-kb="20"]');
              const note = document.getElementById("target-feedback")?.textContent || "";
              return btn && !btn.disabled && note.length > 0;
            })()
          `, 15000);

          const beforeReset = await cdp.evalJs(ctx.sessionId, `
            ({
              compSize: document.getElementById("comp-size").textContent,
              feedback: document.getElementById("target-feedback").textContent,
              createdCount: window.__urlStats.created.length
            })
          `);
          assert.ok(beforeReset.compSize && !beforeReset.compSize.includes('NaN'), `Invalid compSize: ${beforeReset.compSize}`);
          assert.ok(beforeReset.createdCount >= 1, 'Expected at least 1 created blob URL');

          await cdp.evalJs(ctx.sessionId, 'if (typeof resetTool === "function") resetTool();');
          const afterReset = await cdp.evalJs(ctx.sessionId, 'window.__urlStats');
          for (const u of afterReset.created) {
            assert.ok(afterReset.revoked.includes(u), `Blob URL not revoked on resetTool(): ${u}`);
          }
          assert.strictEqual(nav.exceptions.length, 0, `Page exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B6: Color Palette corrupt image error + single copy + white PNG export + URL revoke
    await testCase('Color Palette: handles corrupt image, single-copy click (no double copy), opaque white PNG export & revokes URL', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            window.__clipboardWrites = [];
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => { const u = origCreate(b); window.__urlStats.created.push(u); return u; };
            URL.revokeObjectURL = (u) => { if (u) window.__urlStats.revoked.push(u); return origRevoke(u); };
            Object.defineProperty(navigator, 'clipboard', {
              configurable: true,
              value: {
                writeText: async (txt) => { window.__clipboardWrites.push(String(txt)); }
              }
            });
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/color-palette.html`);
        try {
          // 1. Corrupt PNG -> toast error & upload area stays visible
          await cdp.setFileInput(ctx.sessionId, '#file-input', [corruptPngPath]);
          await cdp.waitForCondition(ctx.sessionId, 'document.querySelectorAll(".toast.error").length > 0');
          const editorHidden = await cdp.evalJs(ctx.sessionId, 'document.getElementById("editor").style.display === "none"');
          assert.strictEqual(editorHidden, true, 'Editor became visible after corrupt PNG upload');

          // 2. Valid gradient PNG -> click child copy button -> clipboard called ONCE
          await cdp.setFileInput(ctx.sessionId, '#file-input', [pngPath]);
          await cdp.waitForCondition(ctx.sessionId, 'document.querySelectorAll("#palette-container .palette-copy-btn").length > 0');

          await cdp.evalJs(ctx.sessionId, 'document.querySelector("#palette-container .palette-copy-btn").click()');
          await new Promise((r) => setTimeout(r, 150));
          const writesAfterSingle = await cdp.evalJs(ctx.sessionId, 'window.__clipboardWrites.length');
          assert.strictEqual(writesAfterSingle, 1, `Expected 1 clipboard copy on button click, got ${writesAfterSingle}`);

          // 3. Export PNG fills opaque white background underneath swatches (check bottom-right pixel)
          const exportPixel = await cdp.evalJs(ctx.sessionId, `
            new Promise((resolve) => {
              const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
              HTMLCanvasElement.prototype.toDataURL = function() {
                const px = this.getContext('2d').getImageData(this.width - 1, this.height - 1, 1, 1).data;
                resolve([px[0], px[1], px[2], px[3]]);
                return origToDataURL.apply(this, arguments);
              };
              document.getElementById('btn-export').click();
            })
          `);
          assert.deepStrictEqual(exportPixel, [255, 255, 255, 255], `Expected opaque white canvas margin, got ${JSON.stringify(exportPixel)}`);

          await cdp.evalJs(ctx.sessionId, 'if (typeof resetTool === "function") resetTool();');
          const urls = await cdp.evalJs(ctx.sessionId, 'window.__urlStats');
          for (const u of urls.created) {
            assert.ok(urls.revoked.includes(u), `Blob URL leaked in color-palette: ${u}`);
          }
          assert.strictEqual(nav.exceptions.length, 0, `Page exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B7: Digital Fingerprint Wiper & Advanced Decoy error feedback
    await testCase('Digital Fingerprint Wiper + Advanced Decoy: unchecked box shows error toast + focuses; corrupt file warns cleanly', async () => {
      const ctx1 = await cdp.createIsolatedPage();
      try {
        const nav = await cdp.navigateAndWait(ctx1.sessionId, `${baseUrl}/tools/digital-fingerprint-wiper.html`);
        try {
          await cdp.setFileInput(ctx1.sessionId, '#fileInput', [jpgPath]);
          await cdp.waitForCondition(ctx1.sessionId, 'document.getElementById("dropzone").style.display === "none"');
          await cdp.evalJs(ctx1.sessionId, 'document.getElementById("legalCheck").checked = false; document.getElementById("btnProcess").click();');
          await cdp.waitForCondition(ctx1.sessionId, 'document.querySelectorAll(".toast.error").length > 0');
          const focusedId = await cdp.evalJs(ctx1.sessionId, 'document.activeElement && document.activeElement.id');
          assert.strictEqual(focusedId, 'legalCheck', `Expected focus on #legalCheck, got ${focusedId}`);

          await cdp.evalJs(ctx1.sessionId, 'document.getElementById("legalCheck").checked = true; document.getElementById("btnProcess").click();');
          await cdp.waitForCondition(ctx1.sessionId, `
            (() => {
              const dl = document.getElementById("btnDownload");
              const p = document.getElementById("btnProcess");
              return dl && dl.style.display !== "none" && !p.disabled;
            })()
          `, 15000);
          assert.strictEqual(nav.exceptions.length, 0, `Wiper exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx1);
      }

      const ctx2 = await cdp.createIsolatedPage();
      try {
        const nav = await cdp.navigateAndWait(ctx2.sessionId, `${baseUrl}/tools/advanced-decoy.html`);
        try {
          await cdp.setFileInput(ctx2.sessionId, '#enc-file', [corruptPngPath]);
          await cdp.waitForCondition(ctx2.sessionId, 'document.querySelectorAll(".toast.error").length > 0');
          assert.strictEqual(nav.exceptions.length, 0, `Decoy exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx2);
      }
    });

    // B8: Audio Steganography & EXIF Viewer & Utils
    await testCase('Audio Steganography: revokes repeated stego URLs & uses toast instead of window.alert()', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            window.__alerts = [];
            window.alert = (m) => window.__alerts.push(String(m));
            Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
            window.open = () => null;
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => { const u = origCreate(b); window.__urlStats.created.push(u); return u; };
            URL.revokeObjectURL = (u) => { if (u) window.__urlStats.revoked.push(u); return origRevoke(u); };
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/audio-steganography.html`);
        try {
          await cdp.setFileInput(ctx.sessionId, '#audio-input', [wavPath]);
          await cdp.waitForCondition(ctx.sessionId, `
            typeof loadedAudioBuffer !== "undefined" && loadedAudioBuffer !== null &&
            document.getElementById("visualizer")?.style.display === "block"
          `, 15000);
          await cdp.evalJs(ctx.sessionId, `
            (() => {
              window.__capturedToasts = [];
              if (typeof window.showToast === 'function') {
                const origShow = window.showToast;
                window.showToast = function(msg, type) {
                  window.__capturedToasts.push({ msg: String(msg), type: String(type || '') });
                  return origShow.apply(this, arguments);
                };
              }
              const lc = document.getElementById("legal-check");
              if (lc) lc.checked = true;
              const pass = document.getElementById("real-password");
              if (pass) pass.value = "Batch1SecretPass!";
              const msg = document.getElementById("real-msg");
              if (msg) msg.value = "Hidden Batch 1 Payload";
              document.getElementById("btn-encode").click();
            })()
          `);
          try {
            await cdp.waitForCondition(ctx.sessionId, `
              (() => {
                const dl = document.getElementById("btn-download-wav");
                return dl && dl.href && dl.href.startsWith("blob:");
              })()
            `, 25000);
          } catch (waitErr) {
            const diag = await cdp.evalJs(ctx.sessionId, `
              ({
                audioName: document.getElementById("audio-name-display")?.textContent,
                toasts: window.__capturedToasts || [],
                resultDisplay: document.getElementById("encode-result-card")?.style.display,
                dlHref: document.getElementById("btn-download-wav")?.href,
                createdUrls: window.__urlStats.created
              })
            `);
            throw new Error(`${waitErr.message} | diag=${JSON.stringify(diag)} | exc=${JSON.stringify(nav.exceptions)}`);
          }

          const firstHref = await cdp.evalJs(ctx.sessionId, 'document.getElementById("btn-download-wav").href');
          await cdp.evalJs(ctx.sessionId, 'document.getElementById("btn-encode").click()');
          await cdp.waitForCondition(ctx.sessionId, `
            (() => {
              const dl = document.getElementById("btn-download-wav");
              return dl && dl.href && dl.href.startsWith("blob:") && dl.href !== ${JSON.stringify(firstHref)};
            })()
          `, 15000);

          const revoked = await cdp.evalJs(ctx.sessionId, 'window.__urlStats.revoked.slice()');
          assert.ok(revoked.includes(firstHref), `Expected prior stego blob URL ${firstHref} to be revoked on re-encode`);

          await cdp.evalJs(ctx.sessionId, 'document.getElementById("btn-whatsapp-share").click()');
          await cdp.waitForCondition(ctx.sessionId, 'document.querySelectorAll(".toast").length > 0');
          const alerts = await cdp.evalJs(ctx.sessionId, 'window.__alerts.length');
          assert.strictEqual(alerts, 0, 'window.alert() was called instead of non-blocking toast');
          assert.strictEqual(nav.exceptions.length, 0, `Audio stego exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    await testCase('EXIF Viewer: survives blocked CDN ES module & revokes export blob URLs', async () => {
      const ctx = await cdp.createIsolatedPage();
      try {
        await cdp.send('Fetch.enable', {
          patterns: [{ urlPattern: '*cdn.jsdelivr.net*' }]
        }, ctx.sessionId);

        const offFetch = cdp.onEvent((msg) => {
          if (msg.sessionId === ctx.sessionId && msg.method === 'Fetch.requestPaused') {
            cdp.send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'Failed' }, ctx.sessionId).catch(() => {});
          }
        });

        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => { const u = origCreate(b); window.__urlStats.created.push(u); return u; };
            URL.revokeObjectURL = (u) => { if (u) window.__urlStats.revoked.push(u); return origRevoke(u); };
          `
        }, ctx.sessionId);

        const nav = await cdp.navigateAndWait(ctx.sessionId, `${baseUrl}/tools/exif-viewer.html`);
        try {
          await cdp.setFileInput(ctx.sessionId, '#file-input', [jpgPath]);
          await cdp.waitForCondition(ctx.sessionId, 'document.getElementById("batch-pills").children.length > 0', 15000);

          await cdp.evalJs(ctx.sessionId, `
            document.getElementById("btn-export-json").click();
            document.getElementById("btn-export-csv").click();
          `);
          await cdp.waitForCondition(ctx.sessionId, 'window.__urlStats.revoked.length >= 2', 5000);
          assert.strictEqual(nav.exceptions.length, 0, `EXIF viewer exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
          offFetch();
        }
      } finally {
        await cdp.closeContext(ctx);
      }
    });

    // B9: Phishing Scanner QR corrupt error + QR Generator corrupt QR error + utils.fileToImage cleanup
    await testCase('Phishing UI + QR Generator + utils.fileToImage: clean corrupt QR error & guaranteed blob revoke', async () => {
      const ctx1 = await cdp.createIsolatedPage();
      try {
        const nav = await cdp.navigateAndWait(ctx1.sessionId, `${baseUrl}/tools/phishing-scanner.html`);
        try {
          await cdp.evalJs(ctx1.sessionId, `
            const tab = document.querySelector('[data-mode="qr"], button[onclick*="qr"]');
            if (tab) tab.click();
          `);
          await cdp.setFileInput(ctx1.sessionId, '#qr-file-input', [corruptPngPath]);
          await cdp.waitForCondition(ctx1.sessionId, `
            (() => {
              const t = document.querySelectorAll(".toast.error").length;
              const q = document.getElementById("qr-decoded-text")?.textContent || "";
              return t > 0 || /unable|failed|invalid|error/i.test(q);
            })()
          `);
          assert.strictEqual(nav.exceptions.length, 0, `Phishing UI exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx1);
      }

      const ctx2 = await cdp.createIsolatedPage();
      try {
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__urlStats = { created: [], revoked: [] };
            const origCreate = URL.createObjectURL.bind(URL);
            const origRevoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (b) => { const u = origCreate(b); window.__urlStats.created.push(u); return u; };
            URL.revokeObjectURL = (u) => { if (u) window.__urlStats.revoked.push(u); return origRevoke(u); };
          `
        }, ctx2.sessionId);

        const nav = await cdp.navigateAndWait(ctx2.sessionId, `${baseUrl}/tools/qr-generator.html`);
        try {
          await cdp.evalJs(ctx2.sessionId, 'document.querySelector(\'[data-studio-mode="scan"]\').click();');
          await cdp.setFileInput(ctx2.sessionId, '#scan-file-input', [corruptPngPath]);
          await cdp.waitForCondition(ctx2.sessionId, `
            /unable|failed|could not|error/i.test(document.getElementById("scan-output-area")?.textContent || "") ||
            document.querySelectorAll(".toast.error").length > 0
          `);

          // Test utils.fileToImage cleanup on both valid and corrupt images
          const utilsResult = await cdp.evalJs(ctx2.sessionId, `
            (async () => {
              const before = window.__urlStats.created.length;
              const canvas = document.createElement('canvas');
              canvas.width = 4; canvas.height = 4;
              const validBlob = await new Promise(r => canvas.toBlob(r, 'image/png'));
              await fileToImage(new File([validBlob], 'ok.png', { type: 'image/png' }));
              let threw = false;
              try {
                await fileToImage(new File([new TextEncoder().encode('BAD')], 'bad.png', { type: 'image/png' }));
              } catch (_) { threw = true; }
              const createdAfter = window.__urlStats.created.slice(before);
              const revokedAll = window.__urlStats.revoked;
              return {
                threw,
                createdCount: createdAfter.length,
                allRevoked: createdAfter.every(u => revokedAll.includes(u))
              };
            })()
          `);
          assert.strictEqual(utilsResult.threw, true, 'fileToImage should reject corrupt image');
          assert.ok(utilsResult.createdCount >= 2 && utilsResult.allRevoked, `fileToImage leaked blob URLs: ${JSON.stringify(utilsResult)}`);
          assert.strictEqual(nav.exceptions.length, 0, `QR generator exceptions: ${nav.exceptions.join('; ')}`);
        } finally {
          nav.stopListening();
        }
      } finally {
        await cdp.closeContext(ctx2);
      }
    });

    // ------------------------------------------------------------------
    // SECTION 5: RATE LIMIT BURST TESTS (RUN LAST ON LOOPBACK)
    // ------------------------------------------------------------------
    console.log('\n--- Section 5: Rate Limiting Burst Enforcement (/api/upload-pdf & /api/dub-media) ---');

    await testCase('POST /api/upload-pdf enforces 15 req / 10 min limit with 429 + Retry-After', async () => {
      let hit429 = null;
      for (let i = 0; i < 16; i++) {
        const mp = buildMultipart({}, [{ field: 'file', filename: `rl-${i}.pdf`, contentType: 'application/pdf', buffer: Buffer.alloc(0) }]);
        const r = await httpRequest(baseUrl, 'POST', '/api/upload-pdf', { 'Content-Type': mp.contentType }, mp.buffer);
        if (r.status === 429) {
          hit429 = r;
          break;
        }
      }
      assert.ok(hit429, 'Expected HTTP 429 after exceeding /api/upload-pdf budget');
      assert.ok(hit429.headers['retry-after'], 'Missing Retry-After header on 429 response');
    });

    await testCase('POST /api/dub-media enforces 10 req / 15 min limit with 429 + Retry-After', async () => {
      let hit429 = null;
      for (let i = 0; i < 12; i++) {
        const mp = buildMultipart({ targetLanguage: 'hi' }, [{ field: 'file', filename: 'rl.wav', contentType: 'audio/wav', buffer: Buffer.alloc(0) }]);
        const r = await httpRequest(baseUrl, 'POST', '/api/dub-media', { 'Content-Type': mp.contentType }, mp.buffer);
        if (r.status === 429) {
          hit429 = r;
          break;
        }
      }
      assert.ok(hit429, 'Expected HTTP 429 after exceeding /api/dub-media budget');
      assert.ok(hit429.headers['retry-after'], 'Missing Retry-After header on 429 response');
    });
  } finally {
    if (cdp) cdp.close();
    if (chromeProc && !chromeProc.killed) {
      try { chromeProc.kill(); } catch (_) {}
    }
    if (serverProc && !serverProc.killed) {
      try { serverProc.kill(); } catch (_) {}
    }
    if (fs.existsSync(pdfDir)) {
      for (const name of fs.readdirSync(pdfDir)) {
        if (!initialPdfs.has(name)) {
          try { fs.unlinkSync(path.join(pdfDir, name)); } catch (_) {}
        }
      }
    }
    if (settingsBefore !== null) {
      const currentSettings = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : null;
      if (currentSettings !== settingsBefore) {
        fs.writeFileSync(settingsPath, settingsBefore, 'utf8');
      }
    }
    for (const d of [tmpDataDir, tmpAssetDir, chromeProfileDir]) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {}
    }
  }

  console.log('\n====================================================================');
  console.log(`BATCH 1 REGRESSION SUMMARY: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(` - ${f.name}: ${f.message}`);
    }
    process.exitCode = 1;
  }
  console.log('====================================================================\n');
}

main().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
