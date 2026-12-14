'use strict';

/**
 * Task 10, P3 Batch 2 — Caching, Bing/IndexNow Readiness, Brand Standardization & SEO Regression Suite
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const indexNow = require('./utils/indexNow');

const ROOT_DIR = __dirname;
const TOOLS = [
  'advanced-decoy.html',
  'ai-captions.html',
  'ai-dubbing.html',
  'audio-steganography.html',
  'color-palette.html',
  'digital-fingerprint-wiper.html',
  'exif-viewer.html',
  'forensic-sanitizer.html',
  'format-converter.html',
  'image-compressor.html',
  'images-to-pdf.html',
  'pdf-to-link.html',
  'phishing-scanner.html',
  'qr-generator.html',
  'smart-resize.html',
  'watermark-adder.html'
];

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function rawRequest(port, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: Object.assign({ Connection: 'close' }, headers),
        timeout: 8000
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout calling ${method} ${reqPath}`)));
    if (body) req.write(body);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await rawRequest(port, 'GET', '/api/health', { Host: '127.0.0.1' });
      if (res.status === 200) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not become healthy in time');
}

function varyIncludes(varyHeader, token) {
  return String(varyHeader || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .includes(token.toLowerCase());
}

async function main() {
  let passed = 0;
  let failed = 0;

  function ok(label) {
    passed++;
    console.log(`[PASS] ${label}`);
  }
  function fail(label, err) {
    failed++;
    console.error(`[FAIL] ${label} — ${err && err.stack ? err.stack : err}`);
  }

  // =========================================================================
  // 1. Unit tests for utils/indexNow.js
  // =========================================================================
  try {
    assert.strictEqual(indexNow.getIndexNowConfig({}).enabled, false);
    assert.strictEqual(indexNow.getIndexNowConfig({ INDEXNOW_ENABLED: 'false', INDEXNOW_KEY: 'a1b2c3d4e5f6' }).enabled, false);
    assert.strictEqual(indexNow.getIndexNowConfig({ INDEXNOW_ENABLED: 'true', INDEXNOW_KEY: 'short' }).enabled, false);
    const validKey = 'a1b2c3d4e5f67890a1b2c3d4e5f67890';
    const enabledCfg = indexNow.getIndexNowConfig({ INDEXNOW_ENABLED: 'true', INDEXNOW_KEY: validKey });
    assert.strictEqual(enabledCfg.enabled, true);
    assert.strictEqual(enabledCfg.host, 'pixelcraftaitools.com');
    assert.strictEqual(enabledCfg.keyLocation, `https://pixelcraftaitools.com/${validKey}.txt`);
    assert.strictEqual(indexNow.matchesIndexNowKeyFile(`/${validKey}.txt`, { INDEXNOW_ENABLED: 'true', INDEXNOW_KEY: validKey }), true);
    assert.strictEqual(indexNow.matchesIndexNowKeyFile('/wrongkey12345678.txt', { INDEXNOW_ENABLED: 'true', INDEXNOW_KEY: validKey }), false);
    assert.strictEqual(indexNow.matchesIndexNowKeyFile(`/${validKey}.txt`, { INDEXNOW_ENABLED: 'false', INDEXNOW_KEY: validKey }), false);
    ok('IndexNow config & constant-time keyfile matcher disabled by default and strict when enabled');
  } catch (e) {
    fail('IndexNow config & keyfile matcher unit check', e);
  }

  try {
    assert.strictEqual(indexNow.getBingVerificationToken({}), null);
    assert.strictEqual(indexNow.getBingVerificationToken({ BING_SITE_VERIFICATION: 'bad<script>' }), null);
    const tok = 'AABBCCDD11223344AABBCCDD11223344';
    assert.strictEqual(indexNow.getBingVerificationToken({ BING_SITE_VERIFICATION: tok }), tok);
    const xml = indexNow.buildBingSiteAuthXml(tok);
    assert(xml.includes(`<user>${tok}</user>`));
    ok('Bing verification token validation and XML rendering work safely');
  } catch (e) {
    fail('Bing XML verification helper', e);
  }

  try {
    const filtered = indexNow.filterCanonicalIndexableUrls([
      'https://pixelcraftaitools.com/',
      '/tools/ai-captions.html',
      'https://pixelcraft-ai-94y5.onrender.com/tools/ai-captions.html',
      'http://pixelcraftaitools.com/tools/image-compressor.html',
      'https://pixelcraftaitools.com/login.html',
      'https://pixelcraftaitools.com/hub.html',
      'https://pixelcraftaitools.com/controlroom',
      'https://pixelcraftaitools.com/p/abc123',
      'https://pixelcraftaitools.com/offline.html',
      'https://pixelcraftaitools.com/tools/ai-captions.html?ref=dup',
      'https://pixelcraftaitools.com/tools/ai-captions.html'
    ]);
    assert.deepStrictEqual(filtered.accepted, [
      'https://pixelcraftaitools.com/',
      'https://pixelcraftaitools.com/tools/ai-captions.html'
    ]);
    assert.strictEqual(filtered.rejected.length, 9);
    ok('filterCanonicalIndexableUrls accepts only canonical public indexable URLs and rejects Render/private/query routes');
  } catch (e) {
    fail('filterCanonicalIndexableUrls filtering rules', e);
  }

  try {
    let calls = 0;
    const submitter = indexNow.createIndexNowSubmitter({
      cooldownMs: 60000,
      fetchImpl: async (_url, opts) => {
        calls++;
        const payload = JSON.parse(opts.body);
        assert.strictEqual(payload.host, 'pixelcraftaitools.com');
        return { ok: true, status: 202 };
      }
    });
    const envOn = { INDEXNOW_ENABLED: 'true', INDEXNOW_KEY: 'a1b2c3d4e5f67890a1b2c3d4e5f67890' };
    const disabledRes = await submitter.submitUrls(['https://pixelcraftaitools.com/'], {});
    assert.strictEqual(disabledRes.submitted, false);
    assert.strictEqual(disabledRes.reason, 'indexnow_disabled');
    assert.strictEqual(calls, 0);

    const first = await submitter.submitUrls(['https://pixelcraftaitools.com/tools/ai-captions.html'], envOn);
    assert.strictEqual(first.submitted, true);
    assert.strictEqual(calls, 1);

    const second = await submitter.submitUrls(['https://pixelcraftaitools.com/tools/ai-captions.html'], envOn);
    assert.strictEqual(second.submitted, false);
    assert.strictEqual(second.reason, 'no_eligible_urls');
    assert.strictEqual(calls, 1);

    const failingSubmitter = indexNow.createIndexNowSubmitter({
      fetchImpl: async () => {
        throw new Error('upstream timeout');
      }
    });
    const failRes = await failingSubmitter.submitUrls(['https://pixelcraftaitools.com/'], envOn);
    assert.strictEqual(failRes.submitted, false);
    assert.strictEqual(failRes.reason, 'provider_request_failed');
    ok('IndexNow submitter deduplicates URLs inside cooldown and fails gracefully on network errors');
  } catch (e) {
    fail('IndexNow submitter cooldown & graceful error handling', e);
  }

  // =========================================================================
  // 2. HTTP Cache Policy, Static Assets & Private Isolation (Public Mode)
  // =========================================================================
  const tempDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b2-pub-'));
  const port1 = await getFreePort();
  let proc1 = null;

  try {
    proc1 = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        NODE_ENV: 'production',
        RENDER: 'true',
        IS_PULL_REQUEST: 'false',
        PORT: String(port1),
        PIXELCRAFT_DATA_DIR: tempDir1,
        MONGO_URI: '',
        MONGODB_URI: '',
        SESSION_SECRET: 't10-b2-' + crypto.randomBytes(12).toString('hex'),
        SEAL_SECRET: 't10-seal-' + crypto.randomBytes(12).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(port1);

    const canonHdr = { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' };

    // Homepage caching & ETag 304 revalidation
    try {
      const home = await rawRequest(port1, 'GET', '/', canonHdr);
      assert.strictEqual(home.status, 200);
      const cc = String(home.headers['cache-control'] || '');
      assert(cc.includes('public'), `Expected public Cache-Control on /, got: ${cc}`);
      assert(cc.includes('s-maxage=300'), `Expected s-maxage=300 on /, got: ${cc}`);
      assert(cc.includes('stale-while-revalidate=600'), `Expected SWR=600 on /, got: ${cc}`);
      assert(!cc.includes('no-store'), `Homepage should not emit no-store: ${cc}`);
      assert(!varyIncludes(home.headers.vary, 'cookie'), `Homepage should not Vary: Cookie, got: ${home.headers.vary}`);
      const etag = home.headers.etag;
      assert(etag, 'Homepage should emit an ETag');
      const reval = await rawRequest(port1, 'GET', '/', Object.assign({ 'If-None-Match': etag }, canonHdr));
      assert.strictEqual(reval.status, 304, `Expected 304 on ETag revalidation, got ${reval.status}`);
      ok('Homepage / receives public SWR cache policy without Vary: Cookie and supports 304 ETag revalidation');
    } catch (e) {
      fail('Homepage cache headers & ETag revalidation', e);
    }

    // All 16 anonymous tool pages
    try {
      for (const tool of TOOLS) {
        const res = await rawRequest(port1, 'GET', `/tools/${tool}`, canonHdr);
        assert.strictEqual(res.status, 200, `Expected 200 on /tools/${tool}`);
        const cc = String(res.headers['cache-control'] || '');
        assert(cc.includes('public') && cc.includes('s-maxage=300'), `Unexpected Cache-Control on /tools/${tool}: ${cc}`);
        assert(!cc.includes('no-store'), `/tools/${tool} still emitted no-store: ${cc}`);
        assert(!varyIncludes(res.headers.vary, 'cookie'), `/tools/${tool} still varied on Cookie: ${res.headers.vary}`);
      }
      ok('All 16 anonymous public tool pages receive public s-maxage=300 caching without Vary: Cookie');
    } catch (e) {
      fail('Public caching headers across all 16 tool pages', e);
    }

    // Public blog, whitepaper, sitemap, robots, assets
    try {
      const blogSlash = await rawRequest(port1, 'GET', '/blog/', canonHdr);
      assert.strictEqual(blogSlash.status, 301, `Expected 301 on /blog/, got ${blogSlash.status}`);
      assert(String(blogSlash.headers.location || '').endsWith('/blog/index.html'));

      const pubRoutes = [
        '/blog/index.html',
        '/blog/ai-voice-dubbing-and-speech-translation.html',
        '/security-whitepaper.html',
        '/download-app.html',
        '/robots.txt',
        '/sitemap.xml'
      ];
      for (const p of pubRoutes) {
        const res = await rawRequest(port1, 'GET', p, canonHdr);
        assert.strictEqual(res.status, 200, `Expected 200 on ${p}`);
        const cc = String(res.headers['cache-control'] || '');
        assert(cc.includes('public'), `Expected public Cache-Control on ${p}, got ${cc}`);
        assert(!varyIncludes(res.headers.vary, 'cookie'), `Expected no Vary: Cookie on ${p}, got ${res.headers.vary}`);
      }

      const sw = await rawRequest(port1, 'GET', '/sw.js', canonHdr);
      assert.strictEqual(sw.status, 200);
      assert(String(sw.headers['cache-control'] || '').includes('must-revalidate'));

      const css = await rawRequest(port1, 'GET', '/css/style.css', canonHdr);
      assert.strictEqual(css.status, 200);
      assert(String(css.headers['cache-control'] || '').includes('max-age=3600'));

      const logo = await rawRequest(port1, 'GET', '/logo.webp', canonHdr);
      assert.strictEqual(logo.status, 200);
      assert(String(logo.headers['cache-control'] || '').includes('max-age=604800'));

      ok('Public blogs, whitepaper, robots/sitemap, service worker, CSS/JS, and logo cache policies verified');
    } catch (e) {
      fail('Public routes & static asset cache headers', e);
    }

    // Private / session / admin / API no-store isolation
    try {
      for (const priv of ['/login.html', '/hub.html', '/api/auth/status', '/api/health', '/controlroommanage', '/login-wall']) {
        const res = await rawRequest(port1, 'GET', priv, canonHdr);
        const cc = String(res.headers['cache-control'] || '').toLowerCase();
        assert(cc.includes('no-store'), `Expected no-store on ${priv}, got Cache-Control=${cc}`);
      }

      // Cookie-carrying tool request must remain private no-store + Vary: Cookie
      const sessTool = await rawRequest(port1, 'GET', '/tools/image-compressor.html', Object.assign({
        Cookie: 'connect.sid=s%3Asimulated_session_cookie_value.signature'
      }, canonHdr));
      const sessCc = String(sessTool.headers['cache-control'] || '').toLowerCase();
      assert(sessCc.includes('no-store'), `Cookie request should get no-store, got: ${sessCc}`);
      assert(varyIncludes(sessTool.headers.vary, 'cookie'), `Cookie request should include Vary: Cookie, got: ${sessTool.headers.vary}`);

      // IndexNow & Bing disabled by default / admin endpoints auth-protected
      const bingUnset = await rawRequest(port1, 'GET', '/BingSiteAuth.xml', canonHdr);
      assert.strictEqual(bingUnset.status, 404);
      const adminIdxStatus = await rawRequest(port1, 'GET', '/api/admin/seo/indexnow-status', canonHdr);
      assert(adminIdxStatus.status === 401 || adminIdxStatus.status === 403, `Expected 401/403 on indexnow-status, got ${adminIdxStatus.status}`);
      const adminIdxPost = await rawRequest(
        port1,
        'POST',
        '/api/admin/seo/indexnow',
        Object.assign({ 'Content-Type': 'application/json' }, canonHdr),
        JSON.stringify({ urls: ['https://pixelcraftaitools.com/'] })
      );
      assert(adminIdxPost.status === 401 || adminIdxPost.status === 403, `Expected 401/403 on indexnow POST, got ${adminIdxPost.status}`);

      ok('Login, Hub, Control Room, APIs, Cookie-bearing requests remain no-store & Admin IndexNow endpoints stay auth-protected');
    } catch (e) {
      fail('Private/session isolation & disabled IndexNow guards', e);
    }
  } finally {
    if (proc1 && !proc1.killed) proc1.kill('SIGTERM');
    fs.rmSync(tempDir1, { recursive: true, force: true });
  }

  // =========================================================================
  // 3. HTTP Server #2: Login-Gated Policy Isolation + Active Bing/IndexNow Keyfiles
  // =========================================================================
  const tempDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b2-priv-'));
  const port2 = await getFreePort();
  const testBingTok = 'F1E2D3C4B5A697887766554433221100';
  const testIdxKey = 'deadbeefcafebabe1234567890abcdef';
  let proc2 = null;

  try {
    fs.writeFileSync(
      path.join(tempDir2, 'control-room-config.json'),
      JSON.stringify({ requireLoginForTools: true, toolPolicies: {} }, null, 2),
      'utf8'
    );
    proc2 = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        NODE_ENV: 'production',
        RENDER: 'true',
        IS_PULL_REQUEST: 'false',
        PORT: String(port2),
        PIXELCRAFT_DATA_DIR: tempDir2,
        MONGO_URI: '',
        MONGODB_URI: '',
        BING_SITE_VERIFICATION: testBingTok,
        INDEXNOW_ENABLED: 'true',
        INDEXNOW_KEY: testIdxKey,
        SESSION_SECRET: 't10-b2-2-' + crypto.randomBytes(12).toString('hex'),
        SEAL_SECRET: 't10-seal-2-' + crypto.randomBytes(12).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(port2);

    const canonHdr = { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' };
    try {
      const gated = await rawRequest(port2, 'GET', '/tools/ai-captions.html', canonHdr);
      assert(gated.status === 302 || gated.status === 401 || gated.status === 403, `Expected gate on login-required tool, got ${gated.status}`);
      const gatedCc = String(gated.headers['cache-control'] || '').toLowerCase();
      assert(gatedCc.includes('no-store'), `Gated tool response must remain no-store, got: ${gatedCc}`);
      assert(varyIncludes(gated.headers.vary, 'cookie'), `Gated tool response must Vary: Cookie, got: ${gated.headers.vary}`);

      const bingXml = await rawRequest(port2, 'GET', '/BingSiteAuth.xml', canonHdr);
      assert.strictEqual(bingXml.status, 200);
      assert(bingXml.body.includes(`<user>${testBingTok}</user>`));

      const keyTxt = await rawRequest(port2, 'GET', `/${testIdxKey}.txt`, canonHdr);
      assert.strictEqual(keyTxt.status, 200);
      assert.strictEqual(keyTxt.body.trim(), testIdxKey);

      const wrongTxt = await rawRequest(port2, 'GET', '/nottherightkey12345.txt', canonHdr);
      assert.strictEqual(wrongTxt.status, 404);

      ok('Login-gated tools remain non-cacheable with Vary: Cookie, and Bing/IndexNow verification routes validate keys');
    } catch (e) {
      fail('Login-gated tool isolation & Bing/IndexNow active keyfile verification', e);
    }
  } finally {
    if (proc2 && !proc2.killed) proc2.kill('SIGTERM');
    fs.rmSync(tempDir2, { recursive: true, force: true });
  }

  // =========================================================================
  // 4. Static SEO, Branding, Metadata Uniqueness & Link Integrity Audits
  // =========================================================================
  try {
    const seenTitles = new Set();
    const seenDescs = new Set();
    for (const tool of TOOLS) {
      const filePath = path.join(ROOT_DIR, 'public', 'tools', tool);
      const html = fs.readFileSync(filePath, 'utf8');

      const tMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
      assert(tMatch, `Missing <title> in ${tool}`);
      const title = decodeHtmlEntities(tMatch[1].trim());
      assert(title.endsWith('| PixelCraft AI'), `Title must end with "| PixelCraft AI" in ${tool}: ${title}`);
      assert(title.length >= 50 && title.length <= 60, `Title length out of [50,60] in ${tool}: ${title.length} (${title})`);
      assert(!seenTitles.has(title), `Duplicate title found in ${tool}: ${title}`);
      seenTitles.add(title);

      const dMatch = html.match(/<meta\s+name=["']description["']\s+content=["']([\s\S]*?)["']/i);
      assert(dMatch, `Missing meta description in ${tool}`);
      const desc = decodeHtmlEntities(dMatch[1].trim());
      assert(desc.length >= 140 && desc.length <= 160, `Description length out of [140,160] in ${tool}: ${desc.length}`);
      assert(!seenDescs.has(desc), `Duplicate meta description found in ${tool}`);
      seenDescs.add(desc);

      const canon = `https://pixelcraftaitools.com/tools/${tool}`;
      assert(html.includes(`<link rel="canonical" href="${canon}"`), `Missing exact canonical in ${tool}`);
      assert(/<meta\s+property=["']og:title["'][^>]*PixelCraft AI["']/i.test(html), `Missing PixelCraft AI in og:title of ${tool}`);
      assert(/<meta\s+name=["']twitter:title["'][^>]*PixelCraft AI["']/i.test(html), `Missing PixelCraft AI in twitter:title of ${tool}`);

      const h1s = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) || [];
      assert.strictEqual(h1s.length, 1, `Expected single <h1> in ${tool}, found ${h1s.length}`);

      assert(/"author"\s*:\s*\{\s*"@id"\s*:\s*"https:\/\/pixelcraftaitools\.com\/#organization"/.test(html), `Missing SoftwareApplication author in ${tool}`);

      // Verify all internal relative HTML href targets resolve on disk
      const hrefMatches = [...html.matchAll(/href=["']([^"']+\.html(?:#[^"']*)?)["']/gi)];
      for (const hm of hrefMatches) {
        const cleanHref = hm[1].split('#')[0].split('?')[0];
        if (/^https?:\/\//i.test(cleanHref)) continue;
        const resolved = cleanHref.startsWith('/')
          ? path.join(ROOT_DIR, 'public', cleanHref.slice(1))
          : path.resolve(path.dirname(filePath), cleanHref);
        assert(fs.existsSync(resolved), `Broken internal link "${hm[1]}" in ${tool} -> missing ${resolved}`);
      }
    }
    ok('All 16 tools pass PixelCraft AI brand consistency, unique metadata lengths, SoftwareApplication author, and valid internal links');
  } catch (e) {
    fail('All-16 tool brand/metadata/link audit', e);
  }

  try {
    const qrHtml = fs.readFileSync(path.join(ROOT_DIR, 'public', 'tools', 'qr-generator.html'), 'utf8');
    assert(!/\bupi\b/i.test(qrHtml) && !/upi:\/\//i.test(qrHtml), 'qr-generator.html must not contain removed UPI functionality');

    const capsHtml = fs.readFileSync(path.join(ROOT_DIR, 'public', 'tools', 'ai-captions.html'), 'utf8');
    const capsBlogs = new Set([...capsHtml.matchAll(/\.\.\/blog\/([a-z0-9-]+\.html)/gi)].map((m) => m[1]));
    assert(capsBlogs.size >= 3, `Expected >= 3 blog links from ai-captions.html, got ${capsBlogs.size}`);

    const blogIndex = fs.readFileSync(path.join(ROOT_DIR, 'public', 'blog', 'index.html'), 'utf8');
    for (const tool of TOOLS) {
      assert(blogIndex.includes(`../tools/${tool}`), `blog/index.html missing contextual link to ../tools/${tool}`);
    }
    assert(blogIndex.includes('../download-app.html'), 'blog/index.html missing link to ../download-app.html');

    const blogStub = fs.readFileSync(path.join(ROOT_DIR, 'public', 'blog.html'), 'utf8');
    assert(blogStub.includes('<meta name="viewport"'), 'blog.html missing mobile viewport meta tag');
    assert(blogStub.includes('noindex'), 'blog.html must retain noindex meta');
    assert(!blogStub.includes('rel="canonical"'), 'blog.html stub must not emit a duplicate canonical tag');
    assert(blogStub.includes('/blog/index.html'), 'blog.html missing meta-refresh target /blog/index.html');

    const whitepaper = fs.readFileSync(path.join(ROOT_DIR, 'public', 'security-whitepaper.html'), 'utf8');
    const wpTitle = whitepaper.match(/<title>([\s\S]*?)<\/title>/i);
    assert(wpTitle && wpTitle[1].includes('| PixelCraft AI'), 'security-whitepaper.html missing PixelCraft AI title');

    const sitemap = fs.readFileSync(path.join(ROOT_DIR, 'public', 'sitemap.xml'), 'utf8');
    const locs = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    assert.strictEqual(locs.length, 45, `Expected 45 URLs in sitemap.xml, found ${locs.length}`);
    assert(!locs.some((u) => u.includes('onrender.com') || u.includes('offline.html')));
    const aiCaptionsMod = sitemap.match(/<loc>https:\/\/pixelcraftaitools\.com\/tools\/ai-captions\.html<\/loc><lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/);
    assert(aiCaptionsMod && aiCaptionsMod[1] >= '2026-12-12', 'Expected ai-captions.html sitemap lastmod >= 2026-12-12');

    ok('QR no-UPI guard, AI Captions blog outreach, Blog Hub 16-tool coverage, blog.html viewport, Whitepaper brand & Sitemap parity verified');
  } catch (e) {
    fail('Cross-site link graph, QR compliance, blog.html viewport & sitemap audit', e);
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
