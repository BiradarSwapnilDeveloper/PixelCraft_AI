'use strict';

/**
 * Task 10, P3 Batch 4A — P0 SEO Discovery, Entity Alignment, Claims Cleanup,
 * Accessible 16-Tool Navbar, Tool Copy & Zero-CLS Regression Suite
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const { TOOLS } = require('./utils/toolRegistry');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const EXPECTED_PRIORITY_ORDER = [
  'tools/forensic-sanitizer.html',
  'tools/qr-generator.html',
  'tools/advanced-decoy.html',
  'tools/image-compressor.html',
  'tools/smart-resize.html',
  'tools/format-converter.html',
  'tools/images-to-pdf.html',
  'tools/ai-captions.html',
  'tools/pdf-to-link.html',
  'tools/exif-viewer.html',
  'tools/watermark-adder.html',
  'tools/color-palette.html',
  'tools/digital-fingerprint-wiper.html',
  'tools/phishing-scanner.html',
  'tools/ai-dubbing.html',
  'tools/audio-steganography.html'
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

function rawRequest(port, method, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        agent: false,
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

function walkHtmlFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkHtmlFiles(full));
    } else if (entry.name.endsWith('.html')) {
      results.push(full);
    }
  }
  return results.sort();
}

function extractJsonLdObjects(html, label) {
  const objects = [];
  const regex = /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed['@graph'])) {
        objects.push(...parsed['@graph']);
      } else {
        objects.push(parsed);
      }
    } catch (err) {
      throw new Error(`Invalid JSON-LD in ${label}: ${err.message}`);
    }
  }
  return objects;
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

  async createPage() {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    await this.send('Page.enable', {}, sessionId);
    await this.send('Runtime.enable', {}, sessionId);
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
      throw new Error(`Browser JS exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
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
    const timer = setTimeout(() => reject(new Error(`Chrome startup timeout:\n${logs}`)), 15000);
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

  const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const aboutHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'about-us.html'), 'utf8');
  const contactHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'contact-us.html'), 'utf8');
  const dataPracticesHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'data-practices.html'), 'utf8');
  const hubHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'hub.html'), 'utf8');
  const downloadHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'download-app.html'), 'utf8');
  const phishingHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'phishing-scanner.html'), 'utf8');
  const pdfLinkHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'pdf-to-link.html'), 'utf8');
  const qrHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'qr-generator.html'), 'utf8');

  // 1. JSON-LD validation across all 49 HTML files
  try {
    const allHtmlFiles = walkHtmlFiles(PUBLIC_DIR);
    assert.strictEqual(allHtmlFiles.length, 49, `Expected 49 public HTML files, got ${allHtmlFiles.length}`);
    for (const file of allHtmlFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(PUBLIC_DIR, file);
      if (rel !== 'offline.html' && rel !== 'blog.html' && rel !== 'hub.html') {
        const nodes = extractJsonLdObjects(content, rel);
        assert(nodes.length > 0, `No JSON-LD nodes in ${rel}`);
      } else {
        extractJsonLdObjects(content, rel);
      }
      assert(!/twitter:site/i.test(content), `Unexpected twitter:site tag found in ${rel}`);
      assert(!/instagram\.com\/pixelcraftai/i.test(content), `Unexpected unverified Instagram URL in ${rel}`);
    }
    ok('All public HTML pages parse valid JSON-LD and exclude unverified @PixelCraftAI / Instagram claims');
  } catch (e) {
    fail('Sitewide JSON-LD and unverified social tag check', e);
  }

  // 2. Homepage grid order & ItemList JSON-LD parity
  try {
    const gridSectionMatch = indexHtml.match(/<div class="tools-grid" id="tools-grid">([\s\S]*?)<\/section>/);
    assert(gridSectionMatch, 'Could not find #tools-grid section');
    const cardHrefs = [];
    const cardCats = [];
    const cardRegex = /<a\s+href="(tools\/[^"]+\.html)"[^>]*class="tool-card"\s+data-cat="([^"]+)"/g;
    let m;
    while ((m = cardRegex.exec(gridSectionMatch[1])) !== null) {
      cardHrefs.push(m[1]);
      cardCats.push(m[2]);
    }
    assert.deepStrictEqual(cardHrefs, EXPECTED_PRIORITY_ORDER, `Unexpected homepage tool order:\n${cardHrefs.join('\n')}`);
    assert.strictEqual(cardCats.filter((c) => c === 'edit').length, 4);
    assert.strictEqual(cardCats.filter((c) => c === 'convert').length, 4);
    assert.strictEqual(cardCats.filter((c) => c === 'ai').length, 3);
    assert.strictEqual(cardCats.filter((c) => c === 'security').length, 5);

    const nodes = extractJsonLdObjects(indexHtml, 'index.html');
    const itemList = nodes.find((n) => n['@type'] === 'ItemList' && String(n['@id'] || '').endsWith('#tools-list'));
    assert(itemList, 'Missing #tools-list ItemList schema');
    assert.strictEqual(itemList.numberOfItems, 16);
    const schemaHrefs = itemList.itemListElement
      .sort((a, b) => a.position - b.position)
      .map((item) => item.url.replace('https://pixelcraftaitools.com/', ''));
    assert.deepStrictEqual(schemaHrefs, EXPECTED_PRIORITY_ORDER, 'ItemList schema URLs must match homepage card priority order');
    ok('Homepage #tools-grid and #tools-list JSON-LD share exact 1..16 demand-prioritized order and category counts');
  } catch (e) {
    fail('Homepage grid order and ItemList parity', e);
  }

  // 3. Accessible 16-tool navigation menu static integrity
  try {
    const menuMatch = indexHtml.match(/<div class="nav-tools-mega" id="nav-tools-menu"[\s\S]*?<\/div>\s*<\/li>/);
    assert(menuMatch, 'Missing #nav-tools-menu inside #nav-links');
    assert(/<button[^>]*id="nav-tools-btn"[^>]*aria-expanded="false"[^>]*aria-controls="nav-tools-menu"[^>]*aria-haspopup="true"/.test(indexHtml), 'Missing accessible #nav-tools-btn attributes');
    const navLinks = [];
    const linkRe = /href="(tools\/[^"]+\.html)"/g;
    let m;
    while ((m = linkRe.exec(menuMatch[0])) !== null) {
      navLinks.push(m[1]);
    }
    const uniqueNav = new Set(navLinks);
    assert.strictEqual(navLinks.length, 16, `Expected 16 links in nav dropdown, got ${navLinks.length}`);
    assert.strictEqual(uniqueNav.size, 16, 'Duplicate tool links in nav dropdown');
    for (const tool of TOOLS) {
      assert(uniqueNav.has(`tools/${tool.file}`), `Missing ${tool.file} in nav dropdown`);
    }
    const firstHeadingMatch = indexHtml.match(/<h([1-6])\b/i);
    assert(firstHeadingMatch && firstHeadingMatch[1] === '1', `Expected <h1> to be the first heading in index.html, got <h${firstHeadingMatch ? firstHeadingMatch[1] : '?'}>`);
    ok('Homepage navbar dropdown menu exposes all 16 tools with accessible ARIA attributes and valid H1-first hierarchy');
  } catch (e) {
    fail('Accessible 16-tool nav menu static check', e);
  }

  // 4. Organization, WebSite, Claim Accuracy, FAQ Parity & Architecture Disclosures
  try {
    for (const [label, html] of [['index.html', indexHtml], ['about-us.html', aboutHtml], ['contact-us.html', contactHtml]]) {
      const nodes = extractJsonLdObjects(html, label);
      const org = nodes.find((n) => n['@type'] === 'Organization');
      assert(org, `Missing Organization schema in ${label}`);
      assert.deepStrictEqual(org.alternateName, ['PixelCraft', 'PixelCraft AI Tools'], `Organization alternateName mismatch in ${label}`);
      assert.deepStrictEqual(org.sameAs, ['https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI'], `Unexpected Organization sameAs in ${label}`);
      assert(org.description && org.description.includes('16 free browser-based'), `Organization description mismatch in ${label}`);
      assert(org.founder && org.founder.name === 'Biradar Swapnil', `Existing founder attribution must remain unchanged in ${label}`);
    }
    const ws = extractJsonLdObjects(indexHtml, 'index.html').find((n) => n['@type'] === 'WebSite');
    assert(ws && Array.isArray(ws.alternateName) && ws.alternateName.includes('PixelCraft'), 'WebSite alternateName missing PixelCraft');

    for (const badPattern of [/Enterprise Suite/i, /Enterprise-Grade/i, />0ms<\/strong>|Upload Latency|Offline Latency/i, /No usage limits or quotas/i, /standard statistical decoders/i, /\b16\+/, /WCAG-checked palettes/i, /Export HEX, RGB, and CSS/i, /Install PixelCraft AI offline/i, /airplane mode/i]) {
      assert(!badPattern.test(indexHtml), `Unsupported claim matched in index.html: ${badPattern}`);
    }

    // Color Palette card claims accurate HEX, RGB & PNG export only
    assert(indexHtml.includes('Copy HEX or RGB codes or export a PNG swatch card'), 'Homepage Color Palette card missing accurate copy');

    // FAQ JSON-LD vs Visible HTML full parity (11/11 questions and answers) & Phishing Scanner / 11-4-1 disclosures
    const faqSchema = extractJsonLdObjects(indexHtml, 'index.html').find((n) => n['@type'] === 'FAQPage');
    assert(faqSchema && faqSchema.mainEntity.length === 11, `Expected 11 FAQ schema entries, got ${faqSchema ? faqSchema.mainEntity.length : 0}`);
    const visFaqMatches = [...indexHtml.matchAll(/<div class="faq-item">\s*<button class="faq-q"[^>]*>\s*<span>([\s\S]*?)<\/span>[\s\S]*?<div class="faq-a">([\s\S]*?)<\/div>/g)];
    assert.strictEqual(visFaqMatches.length, 11, `Expected 11 visible FAQ items, got ${visFaqMatches.length}`);
    const normalizeText = (raw) => raw
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();

    for (let i = 0; i < 11; i++) {
      const schemaQ = normalizeText(faqSchema.mainEntity[i].name);
      const schemaA = normalizeText(faqSchema.mainEntity[i].acceptedAnswer.text);
      const visQ = normalizeText(visFaqMatches[i][1]);
      const visA = normalizeText(visFaqMatches[i][2]);
      assert.strictEqual(schemaQ, visQ, `FAQ Q${i + 1} question mismatch`);
      assert.strictEqual(schemaA, visA, `FAQ Q${i + 1} answer mismatch:\n  JSON: ${schemaA}\n  VIS : ${visA}`);
    }
    const q1Text = faqSchema.mainEntity[0].acceptedAnswer.text;
    const q2Text = faqSchema.mainEntity[1].acceptedAnswer.text;
    const q6Text = faqSchema.mainEntity[5].acceptedAnswer.text;
    const q9Text = faqSchema.mainEntity[8].acceptedAnswer.text;
    assert(q1Text.includes('11 of our 16 tools') && q1Text.includes('4 tools are server-assisted') && q1Text.includes('1 tool is active hybrid'), 'Q1 missing 11/4/1 active breakdown');
    assert(q1Text.includes('/api/scan-link') && q1Text.includes('/api/scan-link/batch'), 'Q1 missing Phishing Scanner server disclosure');
    assert(q1Text.includes('dormant /api/tools/wctse'), 'Q1 missing WCTSE/AVR dormant distinction');
    assert(q2Text.includes('15 URLs per batch') && q6Text.includes('2,048 characters'), 'Q2/Q6 missing Phishing Scanner limits');
    assert(q9Text.includes('public/sw.js excludes /tools/*.html'), 'Q9 missing sw.js exclusion disclosure');

    // Cross-page privacy, architecture & offline claim checks
    assert(!/\b16\+/.test(aboutHtml) && !/100% Private &amp; Client-Side/i.test(aboutHtml) && !/over 90%/i.test(aboutHtml) && !/with zero uploads/i.test(aboutHtml), 'Unsupported claim still present in about-us.html');
    assert(aboutHtml.includes('11 of 16') && aboutHtml.includes('4 server-assisted') && aboutHtml.includes('1 hybrid'), 'about-us.html missing reconciled 11/4/1 breakdown');
    assert(!/\b10\+ Tools\b/i.test(dataPracticesHtml) && dataPracticesHtml.includes('/api/scan-link') && dataPracticesHtml.includes('/api/scan-link/batch'), 'data-practices.html missing updated counts or scan-link endpoints');
    assert(!/POST \/api\/scan<\/span>/.test(dataPracticesHtml), 'data-practices.html still contains legacy /api/scan endpoint');
    assert(!/\b16\+/.test(hubHtml) && !/Enterprise Security &amp; Media Suite/i.test(hubHtml), 'Unsupported claim still present in hub.html');
    assert(!/\b0ms\b/i.test(downloadHtml) && !/Offline Ready|AES-256 Temp Host|in airplane mode/i.test(downloadHtml), 'Unsupported offline/AES-temp claim still present in download-app.html');
    assert(downloadHtml.includes('sw.js') && downloadHtml.includes('/tools/*.html'), 'download-app.html missing honest sw.js exclusion note');
    ok('Entity schemas, 11/11 FAQ parity, 11/4/1 architecture, Phishing Scanner, Color Palette & sw.js disclosures verified');
  } catch (e) {
    fail('Entity schema and unsupported claims check', e);
  }

  // 5. Tool-page copy fixes (Phishing Scanner, PDF to Link, QR non-regression)
  try {
    assert(phishingHtml.includes('<h1>Phishing Link &amp; Suspicious URL Scanner</h1>'), 'phishing-scanner.html H1 mismatch');
    assert(!/Law-Enforcement Grade/i.test(phishingHtml), 'phishing-scanner.html still contains jargon H1');
    assert(/id="quick-start-guide"/.test(phishingHtml), 'phishing-scanner.html missing #quick-start-guide');
    assert(phishingHtml.includes('qr-code-security-quishing-and-malicious-redirects.html'), 'phishing-scanner.html missing QR quishing guide link');
    assert(!/canary tripwires/i.test(phishingHtml), 'phishing-scanner.html still has inaccurate canary tripwire copy');

    assert(pdfLinkHtml.includes('Share PDFs via Temporary Web Link</h1>'), 'pdf-to-link.html H1 mismatch');
    assert(!/Share Documents via Secure URL|Secure temporary hosting|This secure link is active/i.test(pdfLinkHtml), 'pdf-to-link.html still contains misleading Secure URL wording');
    assert(pdfLinkHtml.includes('50MB') && pdfLinkHtml.includes('24 hours'), 'pdf-to-link.html missing honest limits');

    assert(!/\bupi\b/i.test(qrHtml.replace(/group|duplex|equip|occupied|pupil|stupid/gi, '')), 'Unexpected UPI text detected in qr-generator.html');
    ok('Phishing Scanner H1/#quick-start-guide and PDF-to-Link copy fixes verified with QR zero-UPI preserved');
  } catch (e) {
    fail('Tool-page copy fixes and non-regression check', e);
  }

  // 6. Live Server + Headless Chrome Desktop & Mobile Responsive / Nav / CLS Verification
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b4a-srv-'));
  const chromeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b4a-chr-'));
  const port = await getFreePort();
  let proc = null;
  let chrome = null;

  try {
    proc = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        NODE_ENV: 'production',
        RENDER: 'true',
        IS_PULL_REQUEST: 'false',
        PORT: String(port),
        PIXELCRAFT_DATA_DIR: tempDataDir,
        MONGO_URI: '',
        MONGODB_URI: '',
        SESSION_SECRET: 't10-b4a-' + crypto.randomBytes(12).toString('hex'),
        SEAL_SECRET: 't10-b4a-seal-' + crypto.randomBytes(12).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(port);

    // Verify sitemap stays crawlable (NO X-Robots-Tag: noindex) & all 16 tool routes return 200
    const sitemapRes = await rawRequest(port, 'GET', '/sitemap.xml', { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
    assert.strictEqual(sitemapRes.status, 200, `Expected sitemap HTTP 200, got ${sitemapRes.status}`);
    const xRobots = String(sitemapRes.headers['x-robots-tag'] || '');
    assert(!/noindex/i.test(xRobots), `/sitemap.xml must NOT emit X-Robots-Tag: noindex (got "${xRobots}")`);
    const locCount = (sitemapRes.body.match(/<loc>/g) || []).length;
    assert.strictEqual(locCount, 45, `Expected 45 sitemap URLs, got ${locCount}`);

    for (const rel of EXPECTED_PRIORITY_ORDER) {
      const r = await rawRequest(port, 'GET', '/' + rel, { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
      assert.strictEqual(r.status, 200, `Expected HTTP 200 on /${rel}, got ${r.status}`);
    }
    ok('/sitemap.xml remains indexable (no noindex header, 45 URLs) and all 16 tool routes return HTTP 200');

    chrome = await launchHeadlessChrome(chromeProfileDir);
    const { cdp } = chrome;

    // Desktop check (1280x800)
    const desk = await cdp.createPage();
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280, height: 800, deviceScaleFactor: 1, mobile: false
      }, desk.sessionId);

      const pageErrors = [];
      const consoleErrors = [];
      const off = cdp.onEvent((msg) => {
        if (msg.sessionId !== desk.sessionId) return;
        if (msg.method === 'Runtime.exceptionThrown') {
          pageErrors.push(JSON.stringify(msg.params));
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
          consoleErrors.push(JSON.stringify(msg.params.args));
        }
      });

      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          window.__clsScore = 0;
          try {
            new PerformanceObserver((list) => {
              for (const e of list.getEntries()) {
                if (!e.hadRecentInput) window.__clsScore += e.value;
              }
            }).observe({ type: 'layout-shift', buffered: true });
          } catch (_) {}
        `
      }, desk.sessionId);

      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, desk.sessionId);
      await new Promise((r) => setTimeout(r, 1500));

      const deskState = await cdp.evalJs(desk.sessionId, `(() => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth;
        const cards = [...document.querySelectorAll('#tools-grid .tool-card')].map(a => a.getAttribute('href'));
        return {
          overflow,
          cardsCount: cards.length,
          firstCard: cards[0],
          sixthCard: cards[5],
          lastCard: cards[15],
          cls: window.__clsScore || 0
        };
      })()`);

      // Real CDP Keyboard + Mouse Hover + Focusout interaction verification on #nav-tools-btn
      await cdp.send('Page.bringToFront', {}, desk.sessionId);
      await cdp.evalJs(desk.sessionId, `document.getElementById('nav-tools-btn').focus()`);
      const afterFocusDisplay = await cdp.evalJs(desk.sessionId, `getComputedStyle(document.getElementById('nav-tools-menu')).display`);
      assert.strictEqual(afterFocusDisplay, 'none', 'Focusing #nav-tools-btn alone must NOT visibly pop open menu via :focus-within');

      // Enter key opens menu
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, desk.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' }, desk.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, desk.sessionId);
      const afterEnter = await cdp.evalJs(desk.sessionId, `({ expanded: document.getElementById('nav-tools-btn').getAttribute('aria-expanded'), display: getComputedStyle(document.getElementById('nav-tools-menu')).display, links: document.querySelectorAll('#nav-tools-menu a[href^="tools/"]').length })`);
      assert.strictEqual(afterEnter.expanded, 'true');
      assert.notStrictEqual(afterEnter.display, 'none', 'Enter on #nav-tools-btn must visibly open menu');
      assert.strictEqual(afterEnter.links, 16);

      // Escape key closes menu BOTH in ARIA and visually (display === 'none') & restores focus to button
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, desk.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, desk.sessionId);
      const afterEsc = await cdp.evalJs(desk.sessionId, `({ expanded: document.getElementById('nav-tools-btn').getAttribute('aria-expanded'), display: getComputedStyle(document.getElementById('nav-tools-menu')).display, focused: document.activeElement === document.getElementById('nav-tools-btn') })`);
      assert.strictEqual(afterEsc.expanded, 'false');
      assert.strictEqual(afterEsc.display, 'none', 'Escape must visually close mega menu (display === none)');
      assert.strictEqual(afterEsc.focused, true);

      // Space key toggles open, second click closes even while hovered, focusout closes on blur
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }, desk.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: ' ' }, desk.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }, desk.sessionId);
      const afterSpace = await cdp.evalJs(desk.sessionId, `({ expanded: document.getElementById('nav-tools-btn').getAttribute('aria-expanded'), display: getComputedStyle(document.getElementById('nav-tools-menu')).display })`);
      assert.strictEqual(afterSpace.expanded, 'true');
      assert.notStrictEqual(afterSpace.display, 'none');

      // Moving focus outside #nav-tools-item closes menu
      await cdp.evalJs(desk.sessionId, `document.querySelector('a[href="#how-it-works"]').focus()`);
      const afterBlur = await cdp.evalJs(desk.sessionId, `({ expanded: document.getElementById('nav-tools-btn').getAttribute('aria-expanded'), display: getComputedStyle(document.getElementById('nav-tools-menu')).display })`);
      assert.strictEqual(afterBlur.expanded, 'false');
      assert.strictEqual(afterBlur.display, 'none');

      // Mouse hover opens, Escape closes even under pointer, mouseleave + click toggles cleanly
      const btnRect = await cdp.evalJs(desk.sessionId, `(() => { const r = document.getElementById('nav-tools-btn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: btnRect.x, y: btnRect.y }, desk.sessionId);
      const hoverDisplay = await cdp.evalJs(desk.sessionId, `getComputedStyle(document.getElementById('nav-tools-menu')).display`);
      assert.notStrictEqual(hoverDisplay, 'none', 'Mouse hover on desktop should open mega menu');
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, desk.sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, desk.sessionId);
      const escWhileHoverDisplay = await cdp.evalJs(desk.sessionId, `getComputedStyle(document.getElementById('nav-tools-menu')).display`);
      assert.strictEqual(escWhileHoverDisplay, 'none', 'Escape while hovering must still hide menu visually');
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 }, desk.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: btnRect.x, y: btnRect.y }, desk.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 }, desk.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 }, desk.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 }, desk.sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 }, desk.sessionId);
      const afterSecondClick = await cdp.evalJs(desk.sessionId, `({ expanded: document.getElementById('nav-tools-btn').getAttribute('aria-expanded'), display: getComputedStyle(document.getElementById('nav-tools-menu')).display })`);
      assert.strictEqual(afterSecondClick.expanded, 'false');
      assert.strictEqual(afterSecondClick.display, 'none', 'Second click on toggle button must close menu visually');

      off();
      assert.strictEqual(pageErrors.length, 0, `Desktop page exceptions: ${pageErrors.join('; ')}`);
      assert.strictEqual(consoleErrors.length, 0, `Desktop console errors: ${consoleErrors.join('; ')}`);
      assert.strictEqual(deskState.overflow, false, 'Desktop horizontal overflow detected');
      assert.strictEqual(deskState.cardsCount, 16);
      assert.strictEqual(deskState.firstCard, 'tools/forensic-sanitizer.html');
      assert.strictEqual(deskState.sixthCard, 'tools/format-converter.html');
      assert.strictEqual(deskState.lastCard, 'tools/audio-steganography.html');
      assert(deskState.cls < 0.05, `Desktop CLS too high: ${deskState.cls}`);
      ok(`Headless Chrome Desktop (1280x800): Enter/Space/Escape/hover/focusout/second-click close all pass with 0 overflow, 0 errors, CLS=${deskState.cls.toFixed(4)}`);
    } finally {
      await cdp.closeContext(desk);
    }

    // Mobile check (390x844)
    const mob = await cdp.createPage();
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390, height: 844, deviceScaleFactor: 2, mobile: true
      }, mob.sessionId);

      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, mob.sessionId);
      await new Promise((r) => setTimeout(r, 1400));

      const mobState = await cdp.evalJs(mob.sessionId, `(() => {
        const overflowClosed = document.documentElement.scrollWidth > window.innerWidth;
        const navToggle = document.getElementById('nav-toggle-btn');
        const navLinks = document.getElementById('nav-links');
        const navToolsBtn = document.getElementById('nav-tools-btn');
        const navToolsMenu = document.getElementById('nav-tools-menu');
        navToggle.click();
        const drawerOpen = navLinks.classList.contains('mobile-open');
        navToolsBtn.click();
        const subExpanded = navToolsBtn.getAttribute('aria-expanded');
        const subVisible = getComputedStyle(navToolsMenu).display !== 'none';
        const overflowOpen = document.documentElement.scrollWidth > window.innerWidth;
        const rect = navToolsMenu.getBoundingClientRect();
        return {
          overflowClosed,
          drawerOpen,
          subExpanded,
          subVisible,
          overflowOpen,
          menuRightWithinViewport: rect.right <= window.innerWidth + 1,
          menuLinks: navToolsMenu.querySelectorAll('a[href^="tools/"]').length
        };
      })()`);

      assert.strictEqual(mobState.overflowClosed, false, 'Mobile closed horizontal overflow detected');
      assert.strictEqual(mobState.drawerOpen, true, 'Mobile hamburger failed to open #nav-links');
      assert.strictEqual(mobState.subExpanded, 'true', 'Mobile Tools submenu failed to expand');
      assert.strictEqual(mobState.subVisible, true, 'Mobile Tools submenu remained hidden');
      assert.strictEqual(mobState.overflowOpen, false, 'Mobile open drawer caused horizontal overflow');
      assert.strictEqual(mobState.menuRightWithinViewport, true, 'Mobile Tools menu exceeded viewport right edge');
      assert.strictEqual(mobState.menuLinks, 16);
      ok('Headless Chrome Mobile (390x844): hamburger drawer + 16-tool submenu open cleanly with 0 horizontal overflow');
    } finally {
      await cdp.closeContext(mob);
    }
  } catch (e) {
    fail('Live server & headless Chrome verification', e);
  } finally {
    if (chrome) {
      chrome.cdp.close();
      try { chrome.chromeProc.kill('SIGKILL'); } catch (_) {}
    }
    if (proc) {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }
    await new Promise((r) => setTimeout(r, 350));
    try { fs.rmSync(tempDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
    try { fs.rmSync(chromeProfileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
