'use strict';

/**
 * Automated Verification & Functional Regression Suite for Task 9.0 — Phase F Batch 3
 * (Performance, Core Web Vitals & Resource Optimization)
 *
 * Uses completely isolated temporary data dir & non-existent loopback MongoDB URI.
 * Never mutates tracked settings.json, data/, or production databases.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const sharp = require('sharp');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const ALL_TOOL_PATHS = [
  '/tools/image-compressor.html',
  '/tools/format-converter.html',
  '/tools/qr-generator.html',
  '/tools/smart-resize.html',
  '/tools/images-to-pdf.html',
  '/tools/exif-viewer.html',
  '/tools/phishing-scanner.html',
  '/tools/ai-dubbing.html',
  '/tools/pdf-to-link.html',
  '/tools/audio-steganography.html',
  '/tools/watermark-adder.html',
  '/tools/color-palette.html',
  '/tools/digital-fingerprint-wiper.html',
  '/tools/forensic-sanitizer.html',
  '/tools/advanced-decoy.html',
  '/tools/ai-captions.html'
];

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  for (const bin of ['google-chrome', 'chromium', 'chrome', 'msedge']) {
    const r = spawnSync('where', [bin], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout) {
      const f = r.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (f && fs.existsSync(f)) return f;
    }
  }
  throw new Error('No Chromium executable found');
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

function httpGet(baseUrl, reqPath) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname + (u.search || ''), timeout: 10000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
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
      const i = this.listeners.indexOf(fn);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }
  async evalJs(sessionId, expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS eval error');
    }
    return r.result ? r.result.value : undefined;
  }
  close() {
    try { if (this.ws) this.ws.close(); } catch (_) {}
  }
}

async function launchChrome(profileDir) {
  const exe = findBrowserExecutable();
  const proc = spawn(exe, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let logs = '';
    const t = setTimeout(() => reject(new Error('Chrome startup timeout\n' + logs)), 15000);
    const onData = (d) => {
      logs += d.toString();
      const m = logs.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', (c) => { clearTimeout(t); reject(new Error('Chrome exit ' + c + '\n' + logs)); });
  });
  const cdp = new CDPClient(wsUrl);
  await cdp.connect();
  return { proc, cdp };
}

function collectHtmlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectHtmlFiles(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

async function navigateAndWait(cdp, sessionId, url, timeoutMs = 15000) {
  let loaded = false;
  const off = cdp.onEvent((msg) => {
    if (msg.sessionId === sessionId && msg.method === 'Page.loadEventFired') loaded = true;
  });
  await cdp.send('Page.navigate', { url }, sessionId);
  const start = Date.now();
  while (!loaded && Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 100));
  }
  off();
  await new Promise((r) => setTimeout(r, 250));
}

async function waitForServer(baseUrl) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await httpGet(baseUrl, '/api/health');
      if (res.status === 200 || res.status === 503) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server failed to start within timeout');
}

async function main() {
  let passed = 0;
  let failed = 0;
  function ok(name, detail = '') {
    passed++;
    console.log(`[PASS] ${name}${detail ? ' — ' + detail : ''}`);
  }
  function fail(name, err) {
    failed++;
    console.error(`[FAIL] ${name} — ${err && err.stack ? err.stack : err}`);
  }

  // 1. Static asset & metadata checks
  try {
    const logoWebp = await sharp(path.join(PUBLIC_DIR, 'logo.webp')).metadata();
    const logoPng = await sharp(path.join(PUBLIC_DIR, 'logo.png')).metadata();
    const logoJpg = await sharp(path.join(PUBLIC_DIR, 'logo.jpg')).metadata();
    const ogJpg = await sharp(path.join(PUBLIC_DIR, 'og-image.jpg')).metadata();
    const ogPng = await sharp(path.join(PUBLIC_DIR, 'og-image.png')).metadata();

    assert.strictEqual(logoWebp.format, 'webp');
    assert.strictEqual(logoWebp.width, 192);
    assert.strictEqual(logoWebp.height, 192);
    assert(fs.statSync(path.join(PUBLIC_DIR, 'logo.webp')).size < 15000);

    assert.strictEqual(logoPng.format, 'png');
    assert.strictEqual(logoPng.width, 192);
    assert.strictEqual(logoPng.height, 192);
    assert(fs.statSync(path.join(PUBLIC_DIR, 'logo.png')).size < 25000);

    assert.strictEqual(logoJpg.format, 'jpeg');
    assert.strictEqual(logoJpg.width, 512);
    assert.strictEqual(logoJpg.height, 512);
    assert(fs.statSync(path.join(PUBLIC_DIR, 'logo.jpg')).size < 30000);

    assert.strictEqual(ogJpg.format, 'jpeg');
    assert.strictEqual(ogJpg.width, 1200);
    assert.strictEqual(ogJpg.height, 630);
    assert(fs.statSync(path.join(PUBLIC_DIR, 'og-image.jpg')).size < 100000);

    assert.strictEqual(ogPng.format, 'png');
    assert.strictEqual(ogPng.width, 1200);
    assert.strictEqual(ogPng.height, 630);

    assert(fs.existsSync(path.join(PUBLIC_DIR, 'js', 'vendor', 'exif-reader.js')));
    ok('1. Optimized image formats, dimensions & local exif-reader vendor verified');
  } catch (e) {
    fail('1. Optimized image formats, dimensions & local exif-reader vendor verified', e);
  }

  try {
    const htmlFiles = collectHtmlFiles(PUBLIC_DIR);
    assert(htmlFiles.length >= 45, `Expected >=45 html files, got ${htmlFiles.length}`);
    const leftoverLogo = [];
    const leftoverOg = [];
    const badOgType = [];
    for (const file of htmlFiles) {
      const txt = fs.readFileSync(file, 'utf8');
      if (txt.includes('logo.jpg')) leftoverLogo.push(path.relative(ROOT_DIR, file));
      if (txt.includes('og-image.png')) leftoverOg.push(path.relative(ROOT_DIR, file));
      if (txt.includes('og-image.jpg') && txt.includes('og:image:type') && !txt.includes('content="image/jpeg"') && !txt.includes("content='image/jpeg'")) {
        badOgType.push(path.relative(ROOT_DIR, file));
      }
    }
    assert.deepStrictEqual(leftoverLogo, [], `Leftover logo.jpg refs: ${leftoverLogo.join(', ')}`);
    assert.deepStrictEqual(leftoverOg, [], `Leftover og-image.png refs: ${leftoverOg.join(', ')}`);
    assert.deepStrictEqual(badOgType, [], `Mismatched og:image:type: ${badOgType.join(', ')}`);

    const swSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
    assert(swSrc.includes('pixelcraft-ai-cache-v10'), 'sw.js cache version missing');
    assert(swSrc.includes('/logo.webp'), 'sw.js /logo.webp missing');
    assert(swSrc.includes('/logo.png'), 'sw.js /logo.png missing');
    assert(swSrc.includes('/js/vendor/exif-reader.js'), 'sw.js exif-reader missing');
    ok('2. HTML asset references (45 files), OG metadata types & Service Worker v10 verified');
  } catch (e) {
    fail('2. HTML asset references (45 files), OG metadata types & Service Worker v10 verified', e);
  }

  // Start isolated server & Chrome
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-b3-'));
  const dataDir = path.join(tempRoot, 'data');
  const chromeProfile = path.join(tempRoot, 'chrome');
  const fixtureDir = path.join(tempRoot, 'fixtures');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(chromeProfile, { recursive: true });
  fs.mkdirSync(fixtureDir, { recursive: true });

  // Create fixture images for E2E tool tests
  const png600 = path.join(fixtureDir, 'sample-600x400.png');
  await sharp({
    create: { width: 600, height: 400, channels: 4, background: { r: 24, g: 130, b: 220, alpha: 1 } }
  }).png().toFile(png600);

  const jpgExif = path.join(fixtureDir, 'sample-exif.jpg');
  await sharp({
    create: { width: 320, height: 240, channels: 3, background: { r: 60, g: 180, b: 90 } }
  })
    .withMetadata({ exif: { IFD0: { Make: 'PixelCraftCam', Model: 'PC-9000', Software: 'PixelCraftTest' } } })
    .jpeg({ quality: 90 })
    .toFile(jpgExif);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT_DIR,
    env: Object.assign({}, process.env, {
      NODE_ENV: 'test',
      PORT: String(port),
      HOST: '127.0.0.1',
      PIXELCRAFT_DATA_DIR: dataDir,
      MONGODB_URI: 'mongodb://127.0.0.1:27099/pixelcraft_b3_isolated',
      MONGO_URI: 'mongodb://127.0.0.1:27099/pixelcraft_b3_isolated',
      SESSION_SECRET: 'b3-test-' + crypto.randomBytes(12).toString('hex')
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeObj = null;
  try {
    await waitForServer(baseUrl);

    // 3. HTTP route & public auth status checks across Homepage + all 16 tools + new assets
    try {
      const authRes = await httpGet(baseUrl, '/api/auth/status');
      assert.strictEqual(authRes.status, 200);
      const authJson = JSON.parse(authRes.body);
      assert.strictEqual(authJson.requireLoginForTools, false);

      const routes = ['/', '/login.html', '/hub.html', '/security-whitepaper.html', '/data-practices.html', '/logo.webp', '/logo.png', '/logo.jpg', '/og-image.jpg', '/og-image.png', '/js/vendor/exif-reader.js', ...ALL_TOOL_PATHS];
      for (const r of routes) {
        const res = await httpGet(baseUrl, r);
        assert.strictEqual(res.status, 200, `${r} returned ${res.status}`);
      }
      ok('3. Isolated server HTTP 200 across Homepage, 16 tools, assets & requireLoginForTools=false');
    } catch (e) {
      fail('3. Isolated server HTTP 200 across Homepage, 16 tools, assets & requireLoginForTools=false', e);
    }

    chromeObj = await launchChrome(chromeProfile);
    const { cdp } = chromeObj;

    // 4. Homepage CLS (desktop & mobile), logo naturalWidth, matrix-scan-beam transform, Consent Mode & auth dedup + refresh
    try {
      for (const vp of [
        { name: 'desktop', width: 1440, height: 900, mobile: false },
        { name: 'mobile', width: 390, height: 844, mobile: true }
      ]) {
        const ctx = await cdp.send('Target.createBrowserContext');
        const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });

        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Network.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: vp.width, height: vp.height, deviceScaleFactor: vp.mobile ? 2 : 1, mobile: vp.mobile
        }, sessionId);
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `
            window.__b3Cls = 0;
            new PerformanceObserver((list) => {
              for (const e of list.getEntries()) {
                if (!e.hadRecentInput) window.__b3Cls += e.value;
              }
            }).observe({ type: 'layout-shift', buffered: true });
          `
        }, sessionId);

        let authCalls = 0;
        const exceptions = [];
        const off = cdp.onEvent((msg) => {
          if (msg.sessionId !== sessionId) return;
          if (msg.method === 'Network.requestWillBeSent') {
            if ((msg.params.request.url || '').includes('/api/auth/status')) authCalls++;
          } else if (msg.method === 'Runtime.exceptionThrown') {
            exceptions.push(msg.params.exceptionDetails.text);
          }
        });

        await cdp.send('Page.navigate', { url: baseUrl + '/' }, sessionId);
        await new Promise((r) => setTimeout(r, 1500));

        const info = await cdp.evalJs(sessionId, `(() => {
          const imgs = Array.from(document.querySelectorAll('img'));
          const brokenImgs = imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => i.src);
          const logoImgs = imgs.filter(i => (i.getAttribute('src') || '').includes('logo.webp'));
          const beam = document.querySelector('.matrix-scan-beam');
          const beamStyle = beam ? getComputedStyle(beam) : null;
          const dl = Array.isArray(window.dataLayer) ? window.dataLayer : [];
          const hasDefaultDenied = dl.some(item => {
            const arr = Array.isArray(item) ? item : (item && typeof item.length === 'number' ? Array.from(item) : null);
            return arr && arr[0] === 'consent' && arr[1] === 'default' && arr[2] && arr[2].ad_storage === 'denied' && arr[2].analytics_storage === 'denied';
          });
          return {
            cls: Number((window.__b3Cls || 0).toFixed(4)),
            brokenImgs,
            logoCount: logoImgs.length,
            logoNaturalWidth: logoImgs[0] ? logoImgs[0].naturalWidth : 0,
            beamAnim: beamStyle ? beamStyle.animationName : null,
            hasDefaultDenied
          };
        })()`);

        assert.strictEqual(exceptions.length, 0, `Homepage ${vp.name} JS exceptions: ${exceptions.join('; ')}`);
        assert.deepStrictEqual(info.brokenImgs, [], `Broken images: ${info.brokenImgs}`);
        assert(info.logoNaturalWidth >= 192, `Logo did not decode properly (${info.logoNaturalWidth})`);
        assert(info.cls <= 0.02, `Homepage ${vp.name} CLS too high: ${info.cls}`);
        assert.strictEqual(info.beamAnim, 'scanBeam');
        assert.strictEqual(info.hasDefaultDenied, true, 'Consent Mode v2 default denied missing');
        assert.strictEqual(authCalls, 1, `Expected 1 /api/auth/status call on ${vp.name} boot, got ${authCalls}`);

        // Save optional visual inspection screenshots if SAVE_SCREENSHOTS_DIR is provided
        if (process.env.SAVE_SCREENSHOTS_DIR) {
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
          fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOTS_DIR, `home_${vp.name}_after.png`), Buffer.from(shot.data, 'base64'));
        }

        // Verify explicit settings drawer refresh triggers a fresh /api/auth/status (not indefinitely cached!)
        await cdp.evalJs(sessionId, `(() => { const b = document.getElementById('settings-toggle-btn'); if (b) b.click(); })()`);
        await new Promise((r) => setTimeout(r, 400));
        assert.strictEqual(authCalls, 2, `Expected settings drawer force-refresh to trigger /api/auth/status (got ${authCalls})`);

        off();
        await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      }
      ok('4. Homepage Desktop+Mobile CLS<=0.02, transform beam, Consent Mode v2, auth dedup (1 boot -> 2 on force refresh)');
    } catch (e) {
      fail('4. Homepage Desktop+Mobile CLS<=0.02, transform beam, Consent Mode v2, auth dedup (1 boot -> 2 on force refresh)', e);
    }

    // 4b. All 16 tools browser smoke: zero runtime exceptions, zero broken images, logo decoded, 1 auth call per load
    try {
      for (const toolPath of ALL_TOOL_PATHS) {
        const ctx = await cdp.send('Target.createBrowserContext');
        const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Network.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);

        let authCalls = 0;
        const exceptions = [];
        const off = cdp.onEvent((msg) => {
          if (msg.sessionId !== sessionId) return;
          if (msg.method === 'Network.requestWillBeSent' && (msg.params.request.url || '').includes('/api/auth/status')) authCalls++;
          if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails.text);
        });

        await navigateAndWait(cdp, sessionId, baseUrl + toolPath);

        const info = await cdp.evalJs(sessionId, `(() => {
          const imgs = Array.from(document.querySelectorAll('img'));
          const broken = imgs
            .filter(i => {
              const attr = i.getAttribute('src');
              return attr && attr.trim() !== '' && i.complete && i.naturalWidth === 0;
            })
            .map(i => i.src);
          const logo = imgs.find(i => (i.getAttribute('src') || '').includes('logo.webp'));
          return { broken, logoWidth: logo ? logo.naturalWidth : 0 };
        })()`);

        assert.strictEqual(exceptions.length, 0, `${toolPath} exceptions: ${exceptions.join('; ')}`);
        assert.deepStrictEqual(info.broken, [], `${toolPath} broken imgs: ${info.broken.join(', ')}`);
        assert(info.logoWidth >= 192, `${toolPath} logo not decoded (${info.logoWidth})`);
        assert.strictEqual(authCalls, 1, `${toolPath} expected 1 /api/auth/status, got ${authCalls}`);

        off();
        await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      }
      ok('4b. All 16 tool pages browser smoke: 0 exceptions, 0 broken images, logo decoded, 1 /api/auth/status each');
    } catch (e) {
      fail('4b. All 16 tool pages browser smoke: 0 exceptions, 0 broken images, logo decoded, 1 /api/auth/status each', e);
    }

    // 5. Smart Resize: local JSZip (zero jsdelivr CDN) + batch resize + valid ZIP bytes
    try {
      const ctx = await cdp.send('Target.createBrowserContext');
      const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('DOM.enable', {}, sessionId);
      await cdp.send('Network.enable', {}, sessionId);

      const cdnHits = [];
      const off = cdp.onEvent((msg) => {
        if (msg.sessionId === sessionId && msg.method === 'Network.requestWillBeSent') {
          const u = msg.params.request.url || '';
          if (u.includes('jsdelivr') || u.includes('cloudflare')) cdnHits.push(u);
        }
      });

      await cdp.send('Page.navigate', { url: baseUrl + '/tools/smart-resize.html' }, sessionId);
      await new Promise((r) => setTimeout(r, 1200));

      const doc = await cdp.send('DOM.getDocument', {}, sessionId);
      const inputNode = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#file-input' }, sessionId);
      await cdp.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [png600] }, sessionId);
      await new Promise((r) => setTimeout(r, 1500));

      const zipInfo = await cdp.evalJs(sessionId, `(async () => {
        let capturedBlob = null;
        const origCreate = URL.createObjectURL;
        const revoked = [];
        const origRevoke = URL.revokeObjectURL;
        URL.revokeObjectURL = (u) => { revoked.push({ u, t: performance.now() }); return origRevoke.call(URL, u); };
        URL.createObjectURL = (b) => { capturedBlob = b; return origCreate.call(URL, b); };
        const clickT = performance.now();
        document.getElementById('btn-download-all').click();
        const deadline = Date.now() + 8000;
        while (!capturedBlob && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
        if (!capturedBlob) return { err: 'no blob generated' };
        const ab = await capturedBlob.arrayBuffer();
        const u8 = new Uint8Array(ab);
        const immediateRevoke = revoked.some(x => (x.t - clickT) < 500);
        await new Promise(r => setTimeout(r, 1700));
        return {
          hasJSZip: typeof window.JSZip === 'function',
          cards: document.querySelectorAll('#sizes-grid > *').length,
          size: u8.length,
          sig0: u8[0],
          sig1: u8[1],
          immediateRevoke,
          revokedAfterWait: revoked.length
        };
      })()`);

      assert.deepStrictEqual(cdnHits, [], `Unexpected CDN requests on smart-resize: ${cdnHits.join(', ')}`);
      assert.strictEqual(zipInfo.hasJSZip, true);
      assert(zipInfo.cards > 5, `Expected resize cards, got ${zipInfo.cards}`);
      assert.strictEqual(zipInfo.sig0, 0x50, 'ZIP magic P missing');
      assert.strictEqual(zipInfo.sig1, 0x4b, 'ZIP magic K missing');
      assert(zipInfo.size > 1000, 'ZIP unexpectedly tiny');
      assert.strictEqual(zipInfo.immediateRevoke, false, 'ZIP URL revoked prematurely');
      assert(zipInfo.revokedAfterWait >= 1, 'ZIP URL was not revoked after delay');

      off();
      await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      ok('5. Smart Resize local JSZip offline-capable ZIP generation + deferred URL cleanup verified');
    } catch (e) {
      fail('5. Smart Resize local JSZip offline-capable ZIP generation + deferred URL cleanup verified', e);
    }

    // 6. Images to PDF: deferred Sortable drag-and-drop init + jsPDF %PDF output
    try {
      const ctx = await cdp.send('Target.createBrowserContext');
      const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('DOM.enable', {}, sessionId);

      await navigateAndWait(cdp, sessionId, baseUrl + '/tools/images-to-pdf.html');

      const doc = await cdp.send('DOM.getDocument', {}, sessionId);
      const inputNode = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#file-input' }, sessionId);
      await cdp.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [png600, png600] }, sessionId);
      await new Promise((r) => setTimeout(r, 1200));

      const pdfInfo = await cdp.evalJs(sessionId, `(async () => {
        const grid = document.getElementById('image-grid');
        const hasSortable = typeof window.Sortable === 'function';
        const sortableActive = hasSortable && Boolean(window.Sortable.get(grid));
        let pdfBytes = null;
        const origCreate = URL.createObjectURL;
        URL.createObjectURL = (b) => {
          if (b && b.type === 'application/pdf') {
            b.arrayBuffer().then(ab => { pdfBytes = new Uint8Array(ab); });
          }
          return origCreate.call(URL, b);
        };
        document.getElementById('generate-btn').click();
        const deadline = Date.now() + 8000;
        while (!pdfBytes && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
        const header = pdfBytes ? String.fromCharCode(pdfBytes[0], pdfBytes[1], pdfBytes[2], pdfBytes[3], pdfBytes[4]) : null;
        return {
          hasSortable,
          sortableType: typeof window.Sortable,
          sortableActive,
          thumbs: grid.children.length,
          size: pdfBytes ? pdfBytes.length : 0,
          header
        };
      })()`);

      assert.strictEqual(pdfInfo.hasSortable, true, `Sortable missing (typeof=${pdfInfo.sortableType})`);
      assert.strictEqual(pdfInfo.sortableActive, true, 'Sortable instance not attached after defer');
      assert.strictEqual(pdfInfo.thumbs, 2);
      assert.strictEqual(pdfInfo.header, '%PDF-');

      await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      ok('6. Images to PDF deferred Sortable + jsPDF valid %PDF- generation verified');
    } catch (e) {
      fail('6. Images to PDF deferred Sortable + jsPDF valid %PDF- generation verified', e);
    }

    // 7. EXIF Viewer: offline-blocked external CDNs still extract EXIF via local vendor/exif-reader.js
    try {
      const ctx = await cdp.send('Target.createBrowserContext');
      const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('DOM.enable', {}, sessionId);
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }, sessionId);

      const off = cdp.onEvent(async (msg) => {
        if (msg.sessionId === sessionId && msg.method === 'Fetch.requestPaused') {
          try {
            await cdp.send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'Failed' }, sessionId);
          } catch (_) {}
        }
      });

      await cdp.send('Page.navigate', { url: baseUrl + '/tools/exif-viewer.html' }, sessionId);
      await new Promise((r) => setTimeout(r, 1200));

      const doc = await cdp.send('DOM.getDocument', {}, sessionId);
      const inputNode = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#file-input' }, sessionId);
      await cdp.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [jpgExif] }, sessionId);
      await new Promise((r) => setTimeout(r, 1500));

      const exifInfo = await cdp.evalJs(sessionId, `(() => {
        const text = document.getElementById('exif-grid') ? document.getElementById('exif-grid').innerText : '';
        return {
          hasExifReader: typeof window.ExifReader === 'object',
          hasMake: text.includes('PixelCraftCam'),
          hasModel: text.includes('PC-9000')
        };
      })()`);

      assert.strictEqual(exifInfo.hasExifReader, true, 'Local ExifReader not loaded');
      assert.strictEqual(exifInfo.hasMake, true, 'EXIF Make PixelCraftCam not extracted when CDNs offline');
      assert.strictEqual(exifInfo.hasModel, true, 'EXIF Model PC-9000 not extracted when CDNs offline');

      off();
      await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      ok('7. EXIF Viewer offline fallback using local vendor/exif-reader.js verified');
    } catch (e) {
      fail('7. EXIF Viewer offline fallback using local vendor/exif-reader.js verified', e);
    }

    // 8. QR Generator kinetic video URL cleanup & beforeunload cleanup check + phishing-forensics deferred export revoke
    try {
      const qrSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'qr-generator.html'), 'utf8');
      assert(qrSrc.includes('function revokeKvVideoUrl'), 'qr-generator.html missing revokeKvVideoUrl');
      assert(qrSrc.includes("window.addEventListener('beforeunload', () => revokeKvVideoUrl(true))"), 'qr-generator.html missing beforeunload revoke');

      const pfSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'phishing-forensics.js'), 'utf8');
      const revokeMatches = pfSrc.match(/setTimeout\(\(\) => \{\s*try \{\s*URL\.revokeObjectURL\(blobUrl\);\s*\} catch \(_\) \{\}\s*\}, 1500\)/g) || [];
      assert(revokeMatches.length >= 2, `phishing-forensics.js expected 2 deferred blobUrl revokes, got ${revokeMatches.length}`);

      const capSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'ai-captions.html'), 'utf8');
      assert(capSrc.includes("window.addEventListener('beforeunload', cleanupMediaUrls)"), 'ai-captions.html missing beforeunload cleanupMediaUrls');

      const exifSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'exif-viewer.html'), 'utf8');
      assert(exifSrc.includes("window.addEventListener('beforeunload'"), 'exif-viewer.html missing beforeunload cleanup');

      ok('8. Object URL cleanup guards & deferred download revocation verified across QR, Phishing, Captions, EXIF');
    } catch (e) {
      fail('8. Object URL cleanup guards & deferred download revocation verified across QR, Phishing, Captions, EXIF', e);
    }
  } finally {
    if (chromeObj) {
      try { chromeObj.cdp.close(); } catch (_) {}
      try { chromeObj.proc.kill('SIGTERM'); } catch (_) {}
    }
    try { serverProc.kill('SIGTERM'); } catch (_) {}
    await new Promise((r) => setTimeout(r, 400));
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\nBatch 3 Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
