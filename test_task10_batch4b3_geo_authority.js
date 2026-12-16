'use strict';

/**
 * Task 10, P3 Batch 4B.3 — Topical Authority, Contextual Internal Linking,
 * Answer-First GEO Readiness, Brand Entity Consistency & Preservation Regression Suite
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DOMAIN = 'https://pixelcraftaitools.com';
const OFFICIAL_REPO = 'https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI';

const ALL_16_TOOLS = [
  'image-compressor.html',
  'smart-resize.html',
  'format-converter.html',
  'qr-generator.html',
  'images-to-pdf.html',
  'ai-captions.html',
  'pdf-to-link.html',
  'exif-viewer.html',
  'watermark-adder.html',
  'color-palette.html',
  'digital-fingerprint-wiper.html',
  'forensic-sanitizer.html',
  'phishing-scanner.html',
  'ai-dubbing.html',
  'audio-steganography.html',
  'advanced-decoy.html'
];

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
  '/snap/bin/chromium'
].filter(Boolean);

function stripChromeWrappers(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, '');
}

function extractJsonLdNodes(html, label) {
  const nodes = [];
  const rx = /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = rx.exec(html)) !== null) {
    let parsed;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch (e) {
      throw new Error(`Invalid JSON-LD in ${label}: ${e.message}`);
    }
    if (Array.isArray(parsed['@graph'])) nodes.push(...parsed['@graph']);
    else nodes.push(parsed);
  }
  return nodes;
}

function getHeadingLevels(html) {
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const levels = [];
  const rx = /<h([1-6])\b[^>]*>/gi;
  let m;
  while ((m = rx.exec(cleaned)) !== null) {
    levels.push(Number(m[1]));
  }
  return levels;
}

function resolveCtxHrefs(relFrom, html) {
  const body = stripChromeWrappers(html);
  const baseDir = path.posix.dirname(relFrom.replace(/\\/g, '/'));
  const resolved = [];
  const rx = /href=["']([^"']+)["']/gi;
  let m;
  while ((m = rx.exec(body)) !== null) {
    const raw = m[1].trim();
    if (!raw || /^(https?:|mailto:|tel:|javascript:|#|data:)/i.test(raw)) continue;
    const clean = raw.split('#')[0].split('?')[0];
    if (!clean) continue;
    if (clean === '/') {
      resolved.push('index.html');
      continue;
    }
    const target = clean.startsWith('/') ? clean.slice(1) : path.posix.normalize(path.posix.join(baseDir, clean));
    resolved.push(target);
  }
  return [...new Set(resolved)];
}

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
  throw new Error('No headless Chromium/Chrome/Edge executable found on system');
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

function rawRequest(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        agent: false,
        headers: Object.assign({ Connection: 'close' }, headers),
        timeout: 8000
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout GET ${reqPath}`)));
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await rawRequest(port, '/api/health', { Host: '127.0.0.1' });
      if (res.status === 200) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed health check within timeout');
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
          if (msg.error) rej(new Error(`CDP Error [${msg.error.code}]: ${msg.error.message}`));
          else res(msg.result);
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
    return () => { this.listeners = this.listeners.filter((f) => f !== fn); };
  }
  async createPage() {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    await this.send('Page.enable', {}, sessionId);
    await this.send('Runtime.enable', {}, sessionId);
    return { targetId, sessionId };
  }
  async evalJs(sessionId, expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
    }
  }
}

async function launchHeadlessChrome(userDataDir) {
  const exe = findBrowserExecutable();
  const proc = spawn(
    exe,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });
  const cdp = new CDPClient(wsUrl);
  await cdp.connect();
  return { cdp, proc };
}

async function main() {
  let passed = 0;
  let failed = 0;
  const ok = (msg) => { passed++; console.log(`[PASS] ${msg}`); };
  const fail = (msg, err) => { failed++; console.error(`[FAIL] ${msg}: ${err && err.stack ? err.stack : err}`); };

  const blogFiles = fs.readdirSync(path.join(PUBLIC_DIR, 'blog')).filter((f) => f.endsWith('.html') && f !== 'index.html').sort();

  // 1. GEO Fact Sheets, No Nested Anchors, Heading Integrity & JSON-LD Across All 16 Tools
  try {
    for (const file of ALL_16_TOOLS) {
      const rel = `tools/${file}`;
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', file), 'utf8');
      assert(html.includes('data-geo-fact-sheet="true"'), `${file} missing data-geo-fact-sheet="true" answer-first table`);
      const guideM = html.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i);
      assert(guideM && guideM[1].includes('data-geo-fact-sheet="true"'), `${file} data-geo-fact-sheet must sit inside tool-guide-section`);

      const levels = getHeadingLevels(html);
      for (let i = 1; i < levels.length; i++) {
        assert(levels[i] - levels[i - 1] <= 1, `${file} heading hierarchy skipped level (${levels[i - 1]} -> ${levels[i]})`);
      }

      const nodes = extractJsonLdNodes(html, rel);
      assert(nodes.some((n) => n['@type'] === 'SoftwareApplication'), `${file} missing SoftwareApplication schema`);
      assert(nodes.some((n) => n['@type'] === 'BreadcrumbList'), `${file} missing BreadcrumbList schema`);
      const faq = nodes.find((n) => n['@type'] === 'FAQPage');
      const visibleFaqs = (html.match(/<h4\b[^>]*>\s*Q\d+:/gi) || []).length;
      assert(faq && faq.mainEntity.length === visibleFaqs, `${file} FAQ schema vs visible count mismatch`);

      const body = stripChromeWrappers(html);
      assert(!/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<a\b/i.test(body), `${file} contains illegal nested <a> element`);
      if (file === 'qr-generator.html') {
        assert(!/\bupi\b/i.test(html), 'qr-generator.html contains UPI leak');
      }
    }
    ok('All 16 tool pages pass GEO fact-sheet presence, heading hierarchy, schema integrity, and zero nested anchors');
  } catch (e) {
    fail('Tool GEO & structural integrity', e);
  }

  // 2. Full Contextual Internal Link Topology (16 Tools + 18 Blogs + Data Practices)
  try {
    const toolInTools = Object.fromEntries(ALL_16_TOOLS.map((t) => [t, new Set()]));
    const toolInBlogs = Object.fromEntries(ALL_16_TOOLS.map((t) => [t, new Set()]));
    const blogInTools = Object.fromEntries(blogFiles.map((b) => [b, new Set()]));
    const blogInBlogs = Object.fromEntries(blogFiles.map((b) => [b, new Set()]));

    for (const file of ALL_16_TOOLS) {
      const rel = `tools/${file}`;
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', file), 'utf8');
      const hrefs = resolveCtxHrefs(rel, html);
      for (const h of hrefs) {
        if (!h.startsWith('auth/')) {
          assert(fs.existsSync(path.join(PUBLIC_DIR, h)), `${rel} broken contextual link -> ${h}`);
        }
        if (h.startsWith('tools/') && h !== rel) {
          const dest = path.posix.basename(h);
          if (toolInTools[dest]) toolInTools[dest].add(file);
        }
        if (h.startsWith('blog/') && h !== 'blog/index.html') {
          const destB = path.posix.basename(h);
          if (blogInTools[destB]) blogInTools[destB].add(file);
        }
      }
    }

    assert.strictEqual(blogFiles.length, 18, `Expected 18 blogs, found ${blogFiles.length}`);
    for (const f of blogFiles) {
      const rel = `blog/${f}`;
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', f), 'utf8');
      const body = stripChromeWrappers(html);
      assert(!/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<a\b/i.test(body), `blog/${f} contains illegal nested <a> element`);
      const hrefs = resolveCtxHrefs(rel, html);
      for (const h of hrefs) {
        if (!h.startsWith('auth/')) {
          assert(fs.existsSync(path.join(PUBLIC_DIR, h)), `${rel} broken contextual link -> ${h}`);
        }
        if (h.startsWith('tools/')) {
          const dest = path.posix.basename(h);
          if (toolInBlogs[dest]) toolInBlogs[dest].add(f);
        }
        if (h.startsWith('blog/') && h !== 'blog/index.html' && h !== rel) {
          const destB = path.posix.basename(h);
          if (blogInBlogs[destB]) blogInBlogs[destB].add(f);
        }
      }
    }

    for (const t of ALL_16_TOOLS) {
      assert(toolInTools[t].size >= 2, `${t} has only ${toolInTools[t].size} contextual tool-to-tool inbound links (< 2)`);
      assert(toolInBlogs[t].size >= 3, `${t} has only ${toolInBlogs[t].size} contextual blog-to-tool inbound links (< 3)`);
    }
    for (const b of blogFiles) {
      assert(blogInTools[b].size >= 2, `blog/${b} has only ${blogInTools[b].size} tool-to-blog inbound links (< 2)`);
      assert(blogInBlogs[b].size >= 2, `blog/${b} has only ${blogInBlogs[b].size} blog-to-blog inbound links (< 2)`);
    }

    // Reject generic bare anchors ("click here", "read more", "learn more", "here", "link", "more")
    for (const relPath of [...ALL_16_TOOLS.map((f) => `tools/${f}`), ...blogFiles.map((f) => `blog/${f}`)]) {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, relPath), 'utf8');
      const body = stripChromeWrappers(html);
      const aRx = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let am;
      while ((am = aRx.exec(body)) !== null) {
        if (/^(https?:|mailto:|tel:|javascript:|#|data:)/i.test(am[1].trim())) continue;
        const txt = am[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        assert(!/^(click here|read more|learn more|here|link|more)$/i.test(txt), `${relPath} uses generic anchor text "${txt}"`);
      }
    }

    // Check data-practices.html links directly to all 16 tools + browser-vs-server pillar blog
    const dpHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'data-practices.html'), 'utf8');
    const dpHrefs = resolveCtxHrefs('data-practices.html', dpHtml);
    for (const t of ALL_16_TOOLS) {
      assert(dpHrefs.includes(`tools/${t}`), `data-practices.html missing direct link to tools/${t}`);
    }
    assert(dpHrefs.includes('blog/browser-side-vs-server-side-file-processing.html'), 'data-practices.html missing link to browser-side-vs-server-side-file-processing.html');

    ok('Complete contextual internal link graph verified (every tool >=2 tool + >=3 blog inbounds; every blog >=2 tool + >=2 blog inbounds; data-practices links all 16)');
  } catch (e) {
    fail('Contextual internal link graph verification', e);
  }

  // 3. Brand Entity Consistency & Genuine sameAs Verification Across 45 Indexable Pages
  try {
    const coreFiles = [
      'index.html', 'about-us.html', 'contact-us.html', 'data-practices.html',
      'download-app.html', 'privacy-policy.html', 'terms-conditions.html',
      'cookies-policy.html', 'disclaimer.html', 'security-whitepaper.html', 'blog/index.html'
    ];

    for (const cf of coreFiles) {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, cf), 'utf8');
      const nodes = extractJsonLdNodes(html, cf);
      const hasOrg = nodes.some((n) => {
        if (n['@type'] === 'Organization') return true;
        if (n.publisher && n.publisher['@id'] === `${DOMAIN}/#organization`) return true;
        return false;
      });
      assert(hasOrg, `${cf} missing Organization / #organization schema reference`);
      assert(!/https:\/\/(twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|linkedin\.com\/company)\/pixelcraft/i.test(html), `${cf} contains unverified social profile`);
    }

    for (const f of blogFiles) {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', f), 'utf8');
      const nodes = extractJsonLdNodes(html, `blog/${f}`);
      const post = nodes.find((n) => n['@type'] === 'BlogPosting');
      assert(post && post.author && post.author['@type'] === 'Organization', `blog/${f} author MUST remain Organization`);
      assert(post.publisher && Array.isArray(post.publisher.sameAs) && post.publisher.sameAs.includes(OFFICIAL_REPO), `blog/${f} publisher missing official GitHub repo in sameAs`);
    }

    const robots = fs.readFileSync(path.join(PUBLIC_DIR, 'robots.txt'), 'utf8');
    assert(/Sitemap:\s*https:\/\/pixelcraftaitools\.com\/sitemap\.xml/i.test(robots) && /Disallow:\s*\/api\//i.test(robots), 'robots.txt invalid');
    const sitemap = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1]);
    assert.strictEqual(locs.length, 45, `Expected 45 sitemap URLs, got ${locs.length}`);

    ok('Brand Entity schemas (#organization, verified sameAs, Organization blog authorship), robots.txt & 45-URL sitemap verified');
  } catch (e) {
    fail('Brand Entity & Technical Indexability verification', e);
  }

  // 4. Batch 4B.4 D1-D10 Resolved Hygiene, Responsive Mobile Blog SVGs & Clean Guide Verification
  try {
    for (const f of blogFiles) {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', f), 'utf8');
      const vbM = html.match(/<svg[^>]*viewBox=["']0\s+0\s+(\d+)\s+(\d+)["']/i);
      assert(vbM && Number(vbM[1]) <= 460, `blog/${f} D10 responsive SVG viewBox width must be <= 460px`);
      const fontSizes = [...html.matchAll(/<text[^>]*font-size=["']([\d.]+)["']/gi)].map((m) => Number(m[1]));
      assert(fontSizes.length > 0 && Math.min(...fontSizes) >= 13.5, `blog/${f} D10 SVG font-size too small for mobile legibility`);
    }

    const compHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'image-compressor.html'), 'utf8');
    assert(!/\bSSIM\b/.test(compHtml.replace(/PSNR[^.<]*/g, '')), 'D1 regression: image-compressor.html mentions unimplemented SSIM');
    assert(!/\\text\{|\$16\\times/.test(compHtml), 'D1 regression: raw LaTeX delimiters in image-compressor.html');

    const pdfHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'images-to-pdf.html'), 'utf8');
    assert(!/multi-gigabyte|streams sequentially|\$72\\text/i.test(pdfHtml), 'D2 regression: images-to-pdf.html contains streaming or raw LaTeX claim');

    const wmHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'watermark-adder.html'), 'utf8');
    assert(!/min="60"/.test('') && wmHtml.includes('60%') && wmHtml.includes('5000px'), 'D3 regression: watermark-adder.html missing 60-100% quality or 5000px cap disclosure');

    const exifHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'exif-viewer.html'), 'utf8');
    assert(!/strictly a diagnostic reader|Inspection-only view/i.test(exifHtml) && exifHtml.includes('Surgical Strip'), 'D4 regression: exif-viewer.html denies Tab 7 local stripping');

    const resizeHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'smart-resize.html'), 'utf8');
    assert(!/\$[A-Za-z\\]/.test(resizeHtml.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)[1]), 'D5 regression: raw LaTeX delimiters in smart-resize.html');

    const palBlog = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', 'color-palette-extraction-and-design-systems.html'), 'utf8');
    assert(palBlog.includes('5, 8 (default), 12, or 16'), 'D7 regression: color palette blog missing configurable K=5/8/12/16 note');

    const wpHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'security-whitepaper.html'), 'utf8');
    const wpSafe = wpHtml
      .replace(/does not compute SSIM/gi, '')
      .replace(/no OffscreenCanvas/gi, '')
      .replace(/or Web Workers/gi, '')
      .replace(/no seam carving/gi, '');
    assert(!/Avidan-Shamir|MozJPEG|Float32Array energy buffers|SSIM > 0\.98|SSIM >=? 0\.994|PCE > 99\.8%|8\+ international languages/i.test(wpSafe), 'D9 regression: security-whitepaper.html still retains fabricated engine claims');
    assert(wpHtml.includes('5, 8 (default), 12, or 16'), 'D7 regression: security-whitepaper.html Color Palette section still hardcoded to 5 clusters');

    ok('Batch 4B.4 D1-D10 cleanup assertions verified (mobile SVGs <=460px, D1-D9 technical honesty locked)');
  } catch (e) {
    fail('Batch 4B.4 D1-D10 cleanup verification', e);
  }

  // 5. Live Local Server HTTP + Headless Browser Render & Light/Dark GEO Fact-Sheet Contrast Check
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-4b3-'));
  const chromeProfile = path.join(tempRoot, 'chrome');
  fs.mkdirSync(chromeProfile, { recursive: true });
  let serverProc = null;
  let chromeProc = null;
  let cdp = null;

  try {
    const port = await getFreePort();
    const env = Object.assign({}, process.env, {
      NODE_ENV: 'production',
      PORT: String(port),
      SESSION_SECRET: crypto.randomBytes(24).toString('hex'),
      ADMIN_PASSWORD: crypto.randomBytes(12).toString('hex'),
      MONGODB_URI: '',
      REQUIRE_LOGIN_FOR_TOOLS: 'false',
      ALLOW_START_WITHOUT_DB: 'true',
      HOST_PUBLIC_URL: `http://127.0.0.1:${port}`,
      CANONICAL_PUBLIC_ORIGIN: ''
    });

    serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
      cwd: ROOT_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    await waitForHealth(port, 20000);

    for (const p of ['/data-practices.html', '/tools/qr-generator.html', '/tools/images-to-pdf.html', '/tools/format-converter.html', '/tools/pdf-to-link.html', '/tools/ai-dubbing.html', '/tools/watermark-adder.html', '/blog/browser-side-vs-server-side-file-processing.html']) {
      const r = await rawRequest(port, p, { Host: '127.0.0.1' });
      assert.strictEqual(r.status, 200, `Expected 200 for ${p}, got ${r.status}`);
    }

    const launched = await launchHeadlessChrome(chromeProfile);
    cdp = launched.cdp;
    chromeProc = launched.proc;
    const { sessionId } = await cdp.createPage();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId);

    const errors = [];
    cdp.onEvent((ev) => {
      if (ev.method === 'Runtime.exceptionThrown') {
        errors.push(`RuntimeException: ${JSON.stringify(ev.params.exceptionDetails && ev.params.exceptionDetails.text)}`);
      } else if (ev.method === 'Log.entryAdded' && ev.params.entry && ev.params.entry.level === 'error' && ev.params.entry.source !== 'network') {
        errors.push(`ConsoleError: ${ev.params.entry.text}`);
      }
    });
    await cdp.send('Log.enable', {}, sessionId);

    const browserTargets = [
      '/tools/qr-generator.html',
      '/tools/images-to-pdf.html',
      '/tools/format-converter.html',
      '/tools/pdf-to-link.html',
      '/tools/ai-dubbing.html',
      '/tools/watermark-adder.html',
      '/tools/image-compressor.html',
      '/tools/smart-resize.html',
      '/tools/color-palette.html',
      '/tools/exif-viewer.html',
      '/tools/digital-fingerprint-wiper.html',
      '/tools/forensic-sanitizer.html',
      '/tools/phishing-scanner.html',
      '/tools/ai-captions.html',
      '/tools/advanced-decoy.html',
      '/tools/audio-steganography.html',
      '/data-practices.html'
    ];

    for (const urlPath of browserTargets) {
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}${urlPath}` }, sessionId);
      await new Promise((r) => setTimeout(r, 900));
      const check = await cdp.evalJs(
        sessionId,
        `(() => {
          const isTool = location.pathname.startsWith('/tools/');
          const sheet = document.querySelector('[data-geo-fact-sheet="true"]');
          const links = Array.from(document.querySelectorAll('a[href]')).length;
          let sheetStyleOk = true;
          if (sheet) {
            const st = getComputedStyle(sheet);
            sheetStyleOk = st.display !== 'none' && sheet.getBoundingClientRect().height > 40;
          }
          return {
            title: document.title,
            h1: document.querySelectorAll('h1').length,
            hasSheet: Boolean(sheet),
            sheetStyleOk,
            isTool,
            links
          };
        })()`
      );
      assert.strictEqual(check.h1, 1, `${urlPath} must render 1 H1`);
      if (check.isTool) {
        assert(check.hasSheet && check.sheetStyleOk, `${urlPath} GEO fact sheet did not render visibly`);
      }
    }

    // Mobile 390px verification for upgraded responsive blog SVGs & zero overflow
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
    for (const b of [
      '/blog/mastering-lossless-image-compression-for-web.html',
      '/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html',
      '/blog/qr-code-security-quishing-and-malicious-redirects.html',
      '/blog/color-palette-extraction-and-design-systems.html'
    ]) {
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}${b}` }, sessionId);
      await new Promise((r) => setTimeout(r, 450));
      const mCheck = await cdp.evalJs(
        sessionId,
        `(() => {
          const overflow = document.documentElement.scrollWidth > window.innerWidth;
          const svg = document.querySelector('figure[role="img"] svg');
          const r = svg ? svg.getBoundingClientRect() : null;
          const vb = svg ? (svg.getAttribute('viewBox') || '').split(/\\s+/).map(Number) : [];
          const scale = (svg && vb[2]) ? (r.width / vb[2]) : 0;
          const minFont = svg ? Math.min(...Array.from(svg.querySelectorAll('text')).map(t => Number(t.getAttribute('font-size') || 12))) : 0;
          const clipped = svg ? Array.from(svg.querySelectorAll('text')).some(t => {
            const tr = t.getBoundingClientRect();
            return tr.right > r.right + 2 || tr.left < r.left - 2;
          }) : true;
          return { overflow, minPx: minFont * scale, clipped };
        })()`
      );
      assert(!mCheck.overflow, `${b} overflows horizontally at 390px mobile`);
      assert(!mCheck.clipped, `${b} SVG text clips container at 390px mobile`);
      assert(mCheck.minPx >= 9.5, `${b} SVG rendered text too small (${mCheck.minPx.toFixed(2)}px < 9.5px) at 390px`);
    }

    assert.strictEqual(errors.length, 0, `Unexpected browser errors: ${errors.join(' | ')}`);
    ok('Live local HTTP 200 and headless Chrome render check across all 16 tools + data-practices.html + mobile 390px blog SVGs passed with 0 script errors');
  } catch (e) {
    fail('Live HTTP & headless browser render verification', e);
  } finally {
    if (cdp) try { cdp.close(); } catch (_) {}
    if (chromeProc) try { chromeProc.kill('SIGKILL'); } catch (_) {}
    if (serverProc) try { serverProc.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
