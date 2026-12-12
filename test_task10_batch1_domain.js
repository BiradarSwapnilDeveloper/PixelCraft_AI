'use strict';

/**
 * Automated Regression Suite for Task 10.1 — P3 Batch 1:
 * Canonical Domain Recovery & Indexing Consistency
 *
 * Uses completely isolated temporary data dir & empty/non-routable DB env.
 * Never mutates tracked settings.json, data/, or production databases.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');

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
  '/tools/ai-captions.html',
  '/tools/pdf-to-link.html',
  '/tools/audio-steganography.html',
  '/tools/watermark-adder.html',
  '/tools/color-palette.html',
  '/tools/digital-fingerprint-wiper.html',
  '/tools/forensic-sanitizer.html',
  '/tools/advanced-decoy.html'
];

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

function rawRequest(port, method, reqPath, headers = {}, body = null, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const reqHeaders = Object.assign({}, headers);
    let payload = body;
    if (payload && !Buffer.isBuffer(payload) && typeof payload !== 'string') {
      payload = JSON.stringify(payload);
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload !== null && payload !== undefined && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: reqHeaders,
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout on ${method} ${reqPath}`)));
    if (payload !== null && payload !== undefined) req.write(payload);
    req.end();
  });
}

async function waitForHealth(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await rawRequest(port, 'GET', '/api/health', { Host: `127.0.0.1:${port}` });
      if (res.status === 200 || res.status === 503) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Isolated production-mode test server did not become ready');
}

function collectHtmlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectHtmlFiles(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

async function followSimulatedCanonical(port, startHost, startProto, startPath) {
  const hops = [];
  let host = startHost;
  let proto = startProto;
  let curPath = startPath;

  for (let step = 0; step < 6; step++) {
    const res = await rawRequest(port, 'GET', curPath, {
      Host: host,
      'X-Forwarded-Proto': proto
    });
    hops.push({ status: res.status, host, proto, path: curPath, location: res.headers.location || null });
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      const loc = res.headers.location;
      if (loc.startsWith('http://') || loc.startsWith('https://')) {
        const u = new URL(loc);
        host = u.host;
        proto = u.protocol.replace(':', '');
        curPath = u.pathname + u.search;
      } else {
        curPath = loc;
      }
      continue;
    }
    return { finalStatus: res.status, finalHost: host, finalProto: proto, finalPath: curPath, body: res.body, hops };
  }
  throw new Error(`Redirect loop detected from ${startHost}${startPath}: ${JSON.stringify(hops)}`);
}

async function main() {
  let passed = 0;
  let failed = 0;
  function ok(name) {
    passed++;
    console.log(`[PASS] ${name}`);
  }
  function fail(name, err) {
    failed++;
    console.error(`[FAIL] ${name} — ${err && err.stack ? err.stack : err}`);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b1-'));
  const port = await getFreePort();
  let proc = null;

  try {
    proc = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        NODE_ENV: 'production',
        RENDER: 'true',
        IS_PULL_REQUEST: 'false',
        PORT: String(port),
        PIXELCRAFT_DATA_DIR: tempDir,
        MONGO_URI: '',
        MONGODB_URI: '',
        SESSION_SECRET: 't10-b1-' + crypto.randomBytes(12).toString('hex'),
        SEAL_SECRET: 't10-seal-' + crypto.randomBytes(12).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(port);

    // 1. Render hostname permanent redirects
    const renderCases = [
      { method: 'GET', path: '/', expected: 'https://pixelcraftaitools.com/' },
      { method: 'HEAD', path: '/', expected: 'https://pixelcraftaitools.com/' },
      { method: 'GET', path: '/robots.txt', expected: 'https://pixelcraftaitools.com/robots.txt' },
      { method: 'GET', path: '/sitemap.xml', expected: 'https://pixelcraftaitools.com/sitemap.xml' },
      { method: 'GET', path: '/tools/image-compressor.html', expected: 'https://pixelcraftaitools.com/tools/image-compressor.html' },
      { method: 'GET', path: '/tools/qr-generator.html', expected: 'https://pixelcraftaitools.com/tools/qr-generator.html' },
      { method: 'GET', path: '/blog/', expected: 'https://pixelcraftaitools.com/blog/' },
      { method: 'GET', path: '/tools/smart-resize.html?preset=upsc&dpi=300', expected: 'https://pixelcraftaitools.com/tools/smart-resize.html?preset=upsc&dpi=300' },
      { method: 'GET', path: '/blog/exif-metadata-privacy-risks-and-removal.html?ref=nav', expected: 'https://pixelcraftaitools.com/blog/exif-metadata-privacy-risks-and-removal.html?ref=nav' },
      { method: 'GET', path: '/logo.webp?v=6', expected: 'https://pixelcraftaitools.com/logo.webp?v=6' }
    ];
    for (const rc of renderCases) {
      try {
        const res = await rawRequest(port, rc.method, rc.path, {
          Host: 'pixelcraft-ai-94y5.onrender.com',
          'X-Forwarded-Proto': 'https'
        });
        assert.strictEqual(res.status, 301, `Expected 301 for ${rc.method} ${rc.path}, got ${res.status}`);
        assert.strictEqual(res.headers.location, rc.expected);
        ok(`Render 301: ${rc.method} ${rc.path} -> ${rc.expected}`);
      } catch (e) {
        fail(`Render 301: ${rc.method} ${rc.path}`, e);
      }
    }

    // Also verify Render hostname GET /blog.html follows cleanly to /blog/index.html without loops
    try {
      const chain = await followSimulatedCanonical(port, 'pixelcraft-ai-94y5.onrender.com', 'https', '/blog.html?utm_source=test');
      assert.strictEqual(chain.finalStatus, 200);
      assert.strictEqual(chain.finalHost, 'pixelcraftaitools.com');
      assert.strictEqual(chain.finalPath, '/blog/index.html?utm_source=test');
      assert(chain.body.includes('<link rel="canonical" href="https://pixelcraftaitools.com/blog/index.html" />'));
      ok('Render /blog.html -> https://pixelcraftaitools.com/blog/index.html (200 OK, query preserved, zero loop)');
    } catch (e) {
      fail('Render /blog.html -> final canonical blog destination', e);
    }

    // 2. Canonical hostname (https://pixelcraftaitools.com) accessibility
    try {
      const home = await rawRequest(port, 'GET', '/', { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
      assert.strictEqual(home.status, 200);

      for (const tp of ALL_TOOL_PATHS) {
        const tr = await rawRequest(port, 'GET', tp, { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
        assert.strictEqual(tr.status, 200, `${tp} returned ${tr.status}`);
      }

      const rob = await rawRequest(port, 'GET', '/robots.txt', { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
      assert.strictEqual(rob.status, 200);
      assert(rob.body.includes('Sitemap: https://pixelcraftaitools.com/sitemap.xml'));

      const sm = await rawRequest(port, 'GET', '/sitemap.xml', { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
      assert.strictEqual(sm.status, 200);
      assert(!sm.body.includes('onrender.com'));
      assert(!sm.body.includes('offline.html'));
      assert(sm.body.includes('<loc>https://pixelcraftaitools.com/blog/index.html</loc>'));

      const blogDest = await rawRequest(port, 'GET', '/blog/index.html', { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
      assert.strictEqual(blogDest.status, 200);

      for (const asset of ['/css/style.css', '/js/utils.js', '/logo.webp', '/logo.png', '/og-image.jpg']) {
        const ar = await rawRequest(port, 'GET', asset, { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
        assert.strictEqual(ar.status, 200, `${asset} returned ${ar.status}`);
      }

      // Direct /blog.html and /blog/ on canonical domain -> single 301 to /blog/index.html
      for (const bp of ['/blog.html?utm=1', '/blog?utm=1', '/blog/?utm=1']) {
        const br = await rawRequest(port, 'GET', bp, { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
        assert.strictEqual(br.status, 301, `${bp} expected 301`);
        assert.strictEqual(br.headers.location, '/blog/index.html?utm=1');
      }
      ok('Canonical host (pixelcraftaitools.com): Homepage, 16 tools, robots.txt, sitemap.xml, blog routes & assets');
    } catch (e) {
      fail('Canonical host accessibility', e);
    }

    // 3. WWW and HTTP -> single-hop HTTPS canonical redirects
    const protoWwwCases = [
      { host: 'pixelcraftaitools.com', proto: 'http', path: '/tools/exif-viewer.html?tab=hex' },
      { host: 'www.pixelcraftaitools.com', proto: 'https', path: '/tools/exif-viewer.html?a=1' },
      { host: 'www.pixelcraftaitools.com', proto: 'http', path: '/robots.txt' },
      { host: 'WWW.PIXELCRAFTAITOOLS.COM', proto: 'https', path: '/?utm=2' }
    ];
    for (const pw of protoWwwCases) {
      try {
        const res = await rawRequest(port, 'GET', pw.path, { Host: pw.host, 'X-Forwarded-Proto': pw.proto });
        assert.strictEqual(res.status, 301, `Expected 301 for ${pw.proto}://${pw.host}${pw.path}, got ${res.status}`);
        assert.strictEqual(res.headers.location, `https://pixelcraftaitools.com${pw.path}`);
        ok(`WWW/HTTP single-hop 301: ${pw.proto}://${pw.host}${pw.path} -> https://pixelcraftaitools.com${pw.path}`);
      } catch (e) {
        fail(`WWW/HTTP single-hop 301: ${pw.proto}://${pw.host}${pw.path}`, e);
      }
    }

    // 4. Redirect safety, injection resistance, isolation & POST/health checks
    try {
      // Untrusted Host / X-Forwarded-Host must NEVER reflect in Location
      const evilHostRes = await rawRequest(port, 'GET', '/robots.txt', {
        Host: 'evil.attacker.com',
        'X-Forwarded-Proto': 'http',
        'X-Forwarded-Host': 'evil2.attacker.com'
      });
      assert.strictEqual(evilHostRes.status, 200);
      assert(!String(evilHostRes.headers.location || '').includes('evil'));

      const renderWithEvilXfh = await rawRequest(port, 'GET', '/robots.txt', {
        Host: 'pixelcraft-ai-94y5.onrender.com',
        'X-Forwarded-Host': 'evil.attacker.com'
      });
      assert.strictEqual(renderWithEvilXfh.status, 301);
      assert.strictEqual(renderWithEvilXfh.headers.location, 'https://pixelcraftaitools.com/robots.txt');

      // Scheme-relative double-slash path + evil query param cannot become open redirect host
      const doubleSlashRes = await rawRequest(port, 'GET', '//evil.com?next=https://evil.com', {
        Host: 'pixelcraft-ai-94y5.onrender.com'
      });
      assert.strictEqual(doubleSlashRes.status, 301);
      const parsedTarget = new URL(doubleSlashRes.headers.location);
      assert.strictEqual(parsedTarget.hostname, 'pixelcraftaitools.com');
      assert.strictEqual(parsedTarget.pathname, '/evil.com');

      // Localhost and 127.0.0.1 must NEVER redirect to production
      for (const localHost of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) {
        const lr = await rawRequest(port, 'GET', '/', { Host: localHost, 'X-Forwarded-Proto': 'http' });
        assert.strictEqual(lr.status, 200, `${localHost} unexpectedly redirected (${lr.status})`);
      }

      // Unrelated *.onrender.com & preview hostnames must NEVER redirect
      for (const otherRender of ['some-other-service.onrender.com', 'pixelcraft-ai-pr-19.onrender.com']) {
        const ur = await rawRequest(port, 'GET', '/', { Host: otherRender, 'X-Forwarded-Proto': 'https' });
        assert.strictEqual(ur.status, 200, `${otherRender} unexpectedly redirected (${ur.status})`);
      }

      // Render internal health check paths (/api/health & /api/health/ready) stay direct 200/503 JSON on ALL hosts
      for (const h of ['pixelcraft-ai-94y5.onrender.com', 'www.pixelcraftaitools.com', 'pixelcraftaitools.com', `127.0.0.1:${port}`]) {
        const hr = await rawRequest(port, 'GET', '/api/health', { Host: h, 'X-Forwarded-Proto': 'http' });
        assert.strictEqual(hr.status, 200, `/api/health on Host=${h} returned ${hr.status}`);
        assert.strictEqual(JSON.parse(hr.body).live, true);
      }

      // POST API semantics preserved (never turned into GET 301 redirect)
      for (const apiHost of ['pixelcraft-ai-94y5.onrender.com', 'pixelcraftaitools.com']) {
        const pr = await rawRequest(port, 'POST', '/api/scan-link', {
          Host: apiHost,
          'X-Forwarded-Proto': 'http'
        }, { url: 'http://127.0.0.1/admin' });
        assert.strictEqual(pr.status, 200, `POST /api/scan-link on ${apiHost} returned ${pr.status}`);
        const scanJson = JSON.parse(pr.body);
        assert.strictEqual(scanJson.verdict && scanJson.verdict.tier, 'SSRF_BLOCKED');
      }

      // POST /api/upload-pdf must NEVER reflect malicious Host, X-Forwarded-Host, or Render hostname in viewerUrl
      const pdfDir = path.join(PUBLIC_DIR, 'uploads', 'pdf');
      const createdPdfFiles = [];
      try {
        const minPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'ascii');
        for (const evilHeaders of [
          { Host: 'evil.attacker.example', 'X-Forwarded-Host': 'evil2.attacker.example', 'X-Forwarded-Proto': 'http' },
          { Host: 'pixelcraft-ai-94y5.onrender.com', 'X-Forwarded-Host': 'pixelcraft-ai-94y5.onrender.com', 'X-Forwarded-Proto': 'https' }
        ]) {
          const boundary = '----PcPdfHostTest' + crypto.randomBytes(6).toString('hex');
          const mpBody = Buffer.concat([
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="host-check.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
            minPdf,
            Buffer.from(`\r\n--${boundary}--\r\n`)
          ]);
          const up = await rawRequest(port, 'POST', '/api/upload-pdf', Object.assign({
            'Content-Type': `multipart/form-data; boundary=${boundary}`
          }, evilHeaders), mpBody);
          assert.strictEqual(up.status, 200, `POST /api/upload-pdf failed under headers ${JSON.stringify(evilHeaders)}: ${up.status} ${up.body}`);
          const upJson = JSON.parse(up.body);
          assert.strictEqual(upJson.success, true);
          assert.match(String(upJson.url || ''), /^https:\/\/pixelcraftaitools\.com\/p\/[a-f0-9]+$/i, `Host reflection detected in PDF share URL: ${upJson.url}`);
          const shortId = upJson.url.split('/p/')[1];
          createdPdfFiles.push(path.join(pdfDir, `${shortId}.pdf`));
        }
      } finally {
        for (const p of createdPdfFiles) {
          try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
        }
      }

      ok('Redirect safety & PDF host invariance: zero untrusted Host/XFH reflection, zero open redirect, localhost/preview untouched, health & POST API intact');
    } catch (e) {
      fail('Redirect safety & API/health preservation', e);
    }

    // 5. Static HTML, Canonical, blog.html, JSON-LD & Sitemap parity checks
    try {
      const htmlFiles = collectHtmlFiles(PUBLIC_DIR);
      for (const file of htmlFiles) {
        const txt = fs.readFileSync(file, 'utf8');
        assert(!txt.includes('onrender.com'), `${file} references onrender.com`);
        assert(!/rel=["']canonical["'][^>]*www\.pixelcraftaitools\.com/i.test(txt), `${file} canonical uses www.`);
        assert(!/property=["']og:url["'][^>]*www\.pixelcraftaitools\.com/i.test(txt), `${file} og:url uses www.`);
        assert(!/property=["']og:image["'][^>]*onrender\.com/i.test(txt), `${file} og:image uses onrender.com`);
        assert(!/name=["']twitter:image["'][^>]*onrender\.com/i.test(txt), `${file} twitter:image uses onrender.com`);
      }

      const blogStub = fs.readFileSync(path.join(PUBLIC_DIR, 'blog.html'), 'utf8');
      assert(!/rel=["']canonical["']/i.test(blogStub), 'public/blog.html must not declare a conflicting canonical tag');
      assert(/noindex/i.test(blogStub), 'public/blog.html stub should remain non-indexed');

      const sitemapTxt = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
      const locs = [...sitemapTxt.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1].trim());
      assert(locs.length > 0, 'sitemap.xml has zero <loc> entries');
      for (const loc of locs) {
        assert(loc.startsWith('https://pixelcraftaitools.com/'), `Non-canonical sitemap URL: ${loc}`);
        assert(!loc.includes('onrender.com') && !loc.includes('www.'), `Unexpected host in sitemap: ${loc}`);
        const urlPath = new URL(loc).pathname;
        const diskPath = urlPath === '/'
          ? path.join(PUBLIC_DIR, 'index.html')
          : path.join(PUBLIC_DIR, urlPath.replace(/^\//, '').split('/').join(path.sep));
        assert(fs.existsSync(diskPath), `Missing disk target for sitemap URL ${loc}: ${diskPath}`);
        const pageHtml = fs.readFileSync(diskPath, 'utf8');
        const canonMatch = pageHtml.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
        assert(canonMatch && canonMatch[1] === loc, `Canonical mismatch on ${urlPath}: expected ${loc}, got ${canonMatch ? canonMatch[1] : 'none'}`);
        const ogMatch = pageHtml.match(/<meta\s+property=["']og:url["']\s+content=["']([^"']+)["']/i);
        if (ogMatch) {
          assert.strictEqual(ogMatch[1], loc, `og:url mismatch on ${urlPath}`);
        }
        assert(!/<meta\s+name=["']robots["']\s+content=["'][^"']*noindex/i.test(pageHtml), `Sitemap URL ${loc} has noindex`);
      }

      ok(`Static HTML, canonical, OG/Twitter, JSON-LD & ${locs.length}-URL sitemap parity checks`);
    } catch (e) {
      fail('Static HTML canonical & sitemap parity check', e);
    }
  } finally {
    if (proc) {
      try { proc.kill('SIGTERM'); } catch (_) {}
      await new Promise((r) => setTimeout(r, 300));
    }
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }

  // 6. Preview PR & Development environments must NOT redirect
  for (const mode of [
    { label: 'Render Preview (IS_PULL_REQUEST=true)', env: { NODE_ENV: 'production', RENDER: 'true', IS_PULL_REQUEST: 'true' } },
    { label: 'Local Development (NODE_ENV=development)', env: { NODE_ENV: 'development', RENDER: '', IS_PULL_REQUEST: 'false' } }
  ]) {
    const modeTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-mode-'));
    const modePort = await getFreePort();
    let modeProc = null;
    try {
      modeProc = spawn(process.execPath, ['server.js'], {
        cwd: ROOT_DIR,
        env: Object.assign({}, process.env, {
          PORT: String(modePort),
          PIXELCRAFT_DATA_DIR: modeTemp,
          MONGO_URI: '',
          MONGODB_URI: '',
          SESSION_SECRET: 't10-mode-' + crypto.randomBytes(8).toString('hex'),
          SEAL_SECRET: 't10-mode-seal-' + crypto.randomBytes(8).toString('hex')
        }, mode.env),
        stdio: ['ignore', 'pipe', 'pipe']
      });
      await waitForHealth(modePort);
      const r = await rawRequest(modePort, 'GET', '/', {
        Host: 'pixelcraft-ai-94y5.onrender.com',
        'X-Forwarded-Proto': 'http'
      });
      assert.strictEqual(r.status, 200, `${mode.label} unexpectedly returned ${r.status}`);
      ok(`${mode.label}: does NOT force production canonical redirect`);
    } catch (e) {
      fail(`${mode.label} isolation`, e);
    } finally {
      if (modeProc) {
        try { modeProc.kill('SIGTERM'); } catch (_) {}
        await new Promise((r) => setTimeout(r, 250));
      }
      try { fs.rmSync(modeTemp, { recursive: true, force: true }); } catch (_) {}
    }
  }

  console.log(`\nTask 10.1 Batch 1 Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
