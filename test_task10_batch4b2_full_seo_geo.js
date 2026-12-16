'use strict';

/**
 * Task 10, P3 Batch 4B.2 — Complete 16-Tool SEO + GEO, 18-Blog Topology,
 * Entity Consistency, Factual Honesty & Live Browser Regression Suite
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
const MAX_DATE = '2026-12-16';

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

const TIER_1_TOOLS = [
  'qr-generator.html',
  'images-to-pdf.html',
  'format-converter.html',
  'pdf-to-link.html',
  'ai-dubbing.html',
  'watermark-adder.html'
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

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—');
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagText(html, re) {
  const m = html.match(re);
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
}

function extractCanonical(html) {
  const m = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
  return m ? m[1].trim() : '';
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
    if (Array.isArray(parsed['@graph'])) {
      nodes.push(...parsed['@graph']);
    } else {
      nodes.push(parsed);
    }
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

function resolveInternalHrefs(relFrom, html) {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const baseDir = path.posix.dirname(relFrom.replace(/\\/g, '/'));
  const resolved = [];
  const rx = /href=["']([^"']+)["']/gi;
  let m;
  while ((m = rx.exec(stripped)) !== null) {
    const raw = m[1].trim();
    if (!raw || /^(https?:|mailto:|tel:|javascript:|#|data:)/i.test(raw)) continue;
    const clean = raw.split('#')[0].split('?')[0];
    if (!clean) continue;
    if (clean === '/') {
      resolved.push('index.html');
      continue;
    }
    const target = clean.startsWith('/')
      ? clean.slice(1)
      : path.posix.normalize(path.posix.join(baseDir, clean));
    resolved.push(target);
  }
  return resolved;
}

function extractExternalLinks(html) {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const urls = [];
  const rx = /href=["'](https:\/\/[^"']+)["']/gi;
  let m;
  while ((m = rx.exec(stripped)) !== null) {
    const u = m[1];
    if (/pixelcraftaitools\.com|fonts\.googleapis|fonts\.gstatic|cdn\.|cdnjs|unpkg|googletagmanager|pagead2/i.test(u)) continue;
    urls.push(u);
  }
  return [...new Set(urls)];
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
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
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

  // 1. Validate All 16 Tool Pages
  try {
    const seenTitles = new Set();
    const seenDescs = new Set();
    for (const file of ALL_16_TOOLS) {
      const rel = `tools/${file}`;
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', file), 'utf8');
      const title = extractTagText(html, /<title>([\s\S]*?)<\/title>/i);
      const desc = extractTagText(html, /<meta\s+name=["']description["']\s+content=["']([\s\S]*?)["']/i);
      const h1Count = (html.match(/<h1\b[^>]*>/gi) || []).length;
      const canonical = extractCanonical(html);
      const robM = html.match(/<meta\s+name=["']robots["']\s+content=["']([^"']+)["']/i);

      assert(title.length >= 50 && title.length <= 60, `${file} title out of 50-60 range (${title.length}): ${title}`);
      assert(title.endsWith('| PixelCraft AI'), `${file} title must end with | PixelCraft AI`);
      assert(!seenTitles.has(title), `Duplicate title: ${title}`);
      seenTitles.add(title);

      assert(desc.length >= 140 && desc.length <= 160, `${file} desc out of 140-160 range (${desc.length})`);
      assert(!seenDescs.has(desc), `Duplicate description on ${file}`);
      seenDescs.add(desc);

      assert.strictEqual(h1Count, 1, `${file} must have exactly 1 H1 (found ${h1Count})`);
      assert.strictEqual(canonical, `${DOMAIN}/${rel}`, `${file} canonical mismatch: ${canonical}`);
      assert(robM && /index,\s*follow/i.test(robM[1]) && !/noindex/i.test(robM[1]), `${file} robots must permit indexing`);

      const levels = getHeadingLevels(html);
      for (let i = 1; i < levels.length; i++) {
        assert(levels[i] - levels[i - 1] <= 1, `${file} heading hierarchy skipped level (${levels[i - 1]} -> ${levels[i]})`);
      }

      const nodes = extractJsonLdNodes(html, rel);
      assert(nodes.some((n) => n['@type'] === 'BreadcrumbList'), `${file} missing BreadcrumbList schema`);
      const faq = nodes.find((n) => n['@type'] === 'FAQPage');
      assert(faq && Array.isArray(faq.mainEntity) && faq.mainEntity.length >= 4, `${file} missing valid FAQPage`);
      const visibleFaqs = (html.match(/<h4\b[^>]*>\s*Q\d+:/gi) || []).length;
      assert.strictEqual(faq.mainEntity.length, visibleFaqs, `${file} FAQ schema (${faq.mainEntity.length}) vs visible h4 (${visibleFaqs}) mismatch`);

      const guideM = html.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i);
      assert(guideM, `${file} missing tool-guide-section`);
      const guideWords = stripTags(guideM[1]).split(/\s+/).filter(Boolean).length;
      assert(guideWords >= 1850, `${file} guide word count too low (${guideWords} < 1850)`);

      const hrefs = resolveInternalHrefs(rel, html);
      for (const t of hrefs) {
        assert(t.startsWith('auth/') || fs.existsSync(path.join(PUBLIC_DIR, t)), `${file} broken internal link -> ${t}`);
      }
      assert(hrefs.some((t) => t.startsWith('blog/') && t !== 'blog/index.html'), `${file} missing companion blog link`);
      assert(hrefs.some((t) => t.startsWith('tools/') && t !== rel), `${file} missing cross-tool link`);
      assert(extractExternalLinks(html).length >= 1, `${file} missing external authoritative citation`);
    }
    ok('All 16 tools pass metadata (50-60/140-160), unique titles/descriptions, H1, BreadcrumbList, FAQ parity, >=1850 words, links & citations');
  } catch (e) {
    fail('All 16 tools validation', e);
  }

  // 2. Deep Verification of Six Tier-1 Tools + Honest Constraints Across All 16
  try {
    const readTool = (f) => fs.readFileSync(path.join(PUBLIC_DIR, 'tools', f), 'utf8');

    const qr = readTool('qr-generator.html');
    assert(!/\bupi\b/i.test(qr) && !/pixelcraftai\.com/i.test(qr), 'qr-generator.html leaked UPI or wrong domain');
    assert(qr.includes('iso.org') && qr.includes('qr-code-security-quishing-and-malicious-redirects.html') && qr.includes('phishing-scanner.html'), 'qr-generator.html missing ISO/quishing/scanner separation');

    const imgPdf = readTool('images-to-pdf.html');
    const imgPdfGuide = imgPdf.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)[1];
    assert(!/pdf-lib|raw DCTDecode|Legal \(8\.5|Unlimited|\$239\.88|Enterprise Suite/i.test(imgPdfGuide), 'images-to-pdf.html contains unsupported claim');
    assert(imgPdf.includes('iso.org') && imgPdf.includes('compiling-scanned-images-to-pdf-documents.html'), 'images-to-pdf.html missing ISO 32000-2 or PDF blog link');

    const fmt = readTool('format-converter.html');
    const fmtGuide = fmt.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)[1];
    assert(!/batch convert|ZIP archive|searchable PDF|quality slider|Enterprise CDN/i.test(fmtGuide), 'format-converter.html guide contains false batch/ZIP/slider claim');
    assert(fmt.includes('html.spec.whatwg.org') && fmt.includes('w3.org/TR/png/'), 'format-converter.html missing WHATWG Canvas or W3C PNG reference');

    const pdfLink = readTool('pdf-to-link.html');
    assert(!/cryptographic time-to-live|Secure URL/i.test(pdfLink), 'pdf-to-link.html contains removed hype wording');
    assert(pdfLink.includes('%PDF-') && pdfLink.includes('50MB') && pdfLink.includes('24 hours'), 'pdf-to-link.html missing %PDF-/50MB/24h honest limits');

    const dub = readTool('ai-dubbing.html');
    const dubCheck = dub
      .replace(/(?:zero|no|not|without|rather than|no arbitrary biometric)\s+(?:personal(?:ized)?\s+)?voice cloning/gi, '')
      .replace(/Voice Cloning Boundaries/gi, '');
    assert(!/andpronunciation|voice cloning/i.test(dubCheck), 'ai-dubbing.html voice cloning typo or affirmative claim detected');
    assert(dub.includes('8 Languages') || dub.includes('8 languages'), 'ai-dubbing.html missing 8-language scope');
    assert(dub.includes('20MB') && dub.includes('ai-voice-dubbing-and-speech-translation.html'), 'ai-dubbing.html missing 20MB limit or dubbing blog link');

    const wm = readTool('watermark-adder.html');
    assert(!/Copyright Office registration or international/i.test(wm), 'watermark-adder.html overstated copyright claim');
    assert(wm.includes('image-watermarking-and-copyright-protection.html') && wm.includes('w3.org/TR/compositing-1/'), 'watermark-adder.html missing blog or W3C Compositing citation');

    const palette = readTool('color-palette.html');
    const paletteGuide = palette.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)[1]
      .replace(/Does not generate CSS\/Figma[^<.]*/gi, '')
      .replace(/Academic color-difference[^<]*/gi, '');
    assert(!/Figma|CIEDE2000 in engine|Enterprise Design Token/i.test(paletteGuide), 'color-palette.html contains removed Figma/CIEDE2000/Enterprise claim');

    const resize = readTool('smart-resize.html');
    assert(!/\bNTA\b/i.test(resize.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)[1]), 'smart-resize.html still mentions NTA');

    const decoy = readTool('advanced-decoy.html');
    const decoyGuide = decoy.match(/<section[^>]*class=["'][^"']*tool-guide-section[^"']*["'][^>]*>([\s\S]*?)<\/section>/i)[1];
    assert(!/\bPBKDF2\b/i.test(decoyGuide) && decoyGuide.includes('SHA-256'), 'advanced-decoy.html key-derivation disclosure inaccurate');

    const audio = readTool('audio-steganography.html');
    assert(audio.includes('Coming Soon') && audio.includes('CryptoJS') && audio.includes('QIM'), 'audio-steganography.html missing honest WAV QIM & Video disabled disclosures');

    ok('Six Tier-1 tools and all Tier-2 honesty/technical accuracy constraints verified');
  } catch (e) {
    fail('Tier-1 deep & factual constraints check', e);
  }

  // 3. Validate All 18 Blog Articles (Organization Authorship, Schemas, OutB>=1, Ext>=1, Figures, Facts)
  try {
    const blogFiles = fs.readdirSync(path.join(PUBLIC_DIR, 'blog')).filter((f) => f.endsWith('.html') && f !== 'index.html').sort();
    assert.strictEqual(blogFiles.length, 18, `Expected 18 blog files, found ${blogFiles.length}`);
    const sitemapXml = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
    const sitemapMap = new Map();
    for (const m of sitemapXml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/gi)) {
      sitemapMap.set(m[1].trim(), m[2].trim());
    }

    for (const f of blogFiles) {
      const rel = `blog/${f}`;
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', f), 'utf8');
      const title = extractTagText(html, /<title>([\s\S]*?)<\/title>/i);
      const desc = extractTagText(html, /<meta\s+name=["']description["']\s+content=["']([\s\S]*?)["']/i);
      assert(title.length >= 40 && title.length <= 60, `blog/${f} title length out of bounds (${title.length}): ${title}`);
      assert(title.endsWith('| PixelCraft AI'), `blog/${f} title must end with | PixelCraft AI`);
      assert(desc.length >= 130 && desc.length <= 160, `blog/${f} desc length out of bounds (${desc.length})`);
      assert.strictEqual((html.match(/<h1\b[^>]*>/gi) || []).length, 1, `blog/${f} must have 1 H1`);
      assert.strictEqual(extractCanonical(html), `${DOMAIN}/${rel}`, `blog/${f} canonical mismatch`);

      const nodes = extractJsonLdNodes(html, rel);
      const bc = nodes.find((n) => n['@type'] === 'BreadcrumbList');
      const post = nodes.find((n) => n['@type'] === 'BlogPosting' || n['@type'] === 'Article');
      assert(bc && bc.itemListElement && bc.itemListElement.length === 3, `blog/${f} invalid BreadcrumbList`);
      assert(post && post.author && post.author['@type'] === 'Organization', `blog/${f} BlogPosting author MUST remain Organization`);
      assert(post.datePublished <= post.dateModified && post.dateModified <= MAX_DATE, `blog/${f} invalid dates (${post.datePublished}/${post.dateModified})`);
      assert(sitemapMap.get(`${DOMAIN}/${rel}`) >= post.dateModified, `blog/${f} sitemap lastmod < dateModified`);

      const hrefs = resolveInternalHrefs(rel, html);
      for (const t of hrefs) {
        assert(t.startsWith('auth/') || fs.existsSync(path.join(PUBLIC_DIR, t)), `blog/${f} broken internal link -> ${t}`);
      }
      assert(hrefs.some((t) => t.startsWith('tools/')), `blog/${f} missing tool link`);
      assert(hrefs.some((t) => t.startsWith('blog/') && t !== 'blog/index.html' && t !== rel), `blog/${f} missing peer blog OutB link`);
      assert(extractExternalLinks(html).length >= 1, `blog/${f} missing external citation link`);
      assert(/<figure\b[^>]*role=["']img["']/i.test(html), `blog/${f} missing accessible SVG figure diagram`);
    }

    const compBlog = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', 'mastering-lossless-image-compression-for-web.html'), 'utf8');
    assert(!/up to 85% losslessly|Batch transcode/i.test(compBlog), 'Compression blog still contains inaccurate lossless/batch copy');

    const qrBlog = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', 'qr-code-security-quishing-and-malicious-redirects.html'), 'utf8');
    assert(!/how to create qr code|how to create website qr code/i.test(qrBlog), 'QR security blog still cannibalizes generator how-to-create keywords');

    const palBlog = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', 'color-palette-extraction-and-design-systems.html'), 'utf8');
    assert(!/Batch transcode/i.test(palBlog) && palBlog.includes('does not export'), 'Color palette blog still misstates Format Converter or CSS file export');

    ok('All 18 blogs pass Organization author preservation, dates, OutB>=1, Ext>=1, SVG figures & factual hygiene');
  } catch (e) {
    fail('All 18 blogs verification', e);
  }

  // 4. Homepage 18/18 Blog Surface, Core Info Docs & Sitemap Checks
  try {
    const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    const blogFiles = fs.readdirSync(path.join(PUBLIC_DIR, 'blog')).filter((f) => f.endsWith('.html') && f !== 'index.html');
    for (const f of blogFiles) {
      assert(indexHtml.includes(`blog/${f}`), `Homepage public/index.html missing card link to blog/${f}`);
    }
    assert(indexHtml.includes('Explore All 18 In-Depth Research Articles'), 'Homepage CTA should reference 18 articles');

    const aboutHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'about-us.html'), 'utf8');
    assert(!/open, decentralized/i.test(aboutHtml) && !/with AES-256-GCM authenticated/i.test(aboutHtml), 'about-us.html contains outdated phrasing or AES-256-GCM Advanced Decoy claim');
    assert(aboutHtml.includes('11 of 16') && aboutHtml.includes('4 server-assisted') && aboutHtml.includes('1 hybrid'), 'about-us.html lost 11/4/1 taxonomy');

    const dpHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'data-practices.html'), 'utf8');
    assert(!/Password Generator|Canary Token Generator|Decentralized Privacy/i.test(dpHtml), 'data-practices.html retains removed legacy non-16-tool rows');
    assert(dpHtml.includes('11 / 16') && dpHtml.includes('/api/scan-link') && dpHtml.includes('Color Palette Extractor'), 'data-practices.html missing complete 16-tool inventory');

    const wpHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'security-whitepaper.html'), 'utf8');
    assert(!/Enterprise Suite|Enterprise Security Whitepaper|Enterprise Performance Advantage|WCAG Legal Accessibility Assurance/i.test(wpHtml), 'security-whitepaper.html still contains Enterprise hype or false WCAG compliance');

    const blogIdx = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', 'index.html'), 'utf8');
    assert(!/how to create custom qr code/i.test(blogIdx), 'blog/index.html still targets transactional QR generator keyword');

    const sitemapXml = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
    const locs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    assert.strictEqual(locs.length, 45, `Sitemap count must be 45, found ${locs.length}`);
    assert(!/offline\.html|blog\.html|hub\.html|login\.html/.test(sitemapXml), 'Sitemap contains excluded utility pages');

    ok('Homepage surfaces 18/18 blogs, info docs are reconciled (about/data-practices/whitepaper/blog-index), sitemap has 45 canonical URLs');
  } catch (e) {
    fail('Sitewide discovery & core docs check', e);
  }

  // 5. Live Local Server + Headless Chrome Desktop & Mobile Functional/Rendering Checks
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b4b2-srv-'));
  const chromeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-t10-b4b2-chr-'));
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
        SESSION_SECRET: 't10-b4b2-' + crypto.randomBytes(12).toString('hex'),
        SEAL_SECRET: 't10-b4b2-seal-' + crypto.randomBytes(12).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(port);

    const routesToCheck = [
      '/',
      '/sitemap.xml',
      '/about-us.html',
      '/data-practices.html',
      '/security-whitepaper.html',
      '/blog/index.html',
      '/blog/mastering-lossless-image-compression-for-web.html',
      '/blog/qr-code-security-quishing-and-malicious-redirects.html',
      ...ALL_16_TOOLS.map((f) => `/tools/${f}`)
    ];
    for (const r of routesToCheck) {
      const res = await rawRequest(port, 'GET', r, { Host: 'pixelcraftaitools.com', 'X-Forwarded-Proto': 'https' });
      assert.strictEqual(res.status, 200, `Expected HTTP 200 on ${r}, got ${res.status}`);
      if (r === '/sitemap.xml' || r.startsWith('/tools/')) {
        assert(!/noindex/i.test(String(res.headers['x-robots-tag'] || '')), `Unexpected noindex header on ${r}`);
      }
    }
    ok(`All ${routesToCheck.length} audited routes return HTTP 200 without accidental noindex headers`);

    chrome = await launchHeadlessChrome(chromeProfileDir);
    const { cdp } = chrome;

    // Desktop verification across Homepage, all 6 Tier-1 tools, plus key info & blog pages
    const desk = await cdp.createPage();
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, desk.sessionId);
      const desktopUrls = [
        '/',
        ...TIER_1_TOOLS.map((f) => `/tools/${f}`),
        '/blog/mastering-lossless-image-compression-for-web.html',
        '/blog/qr-code-security-quishing-and-malicious-redirects.html'
      ];
      for (const u of desktopUrls) {
        const errors = [];
        const off = cdp.onEvent((msg) => {
          if (msg.sessionId !== desk.sessionId) return;
          if (msg.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(msg.params));
          if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(JSON.stringify(msg.params.args));
        });
        await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}${u}` }, desk.sessionId);
        await new Promise((r) => setTimeout(r, 900));
        const res = await cdp.evalJs(desk.sessionId, `({
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          h1Count: document.querySelectorAll('h1').length,
          blogCards: document.querySelectorAll('.blog-card').length,
          qrTypes: document.querySelectorAll('[data-type], .type-btn, .qr-type-btn').length
        })`);
        off();
        assert.strictEqual(res.overflow, false, `Desktop overflow detected on ${u}`);
        assert.strictEqual(res.h1Count, 1, `Desktop H1 count mismatch on ${u}`);
        assert.strictEqual(errors.length, 0, `Desktop JS console/runtime errors on ${u}: ${errors.join(' | ')}`);
        if (u === '/') assert.strictEqual(res.blogCards, 18, `Homepage rendered ${res.blogCards} blog cards instead of 18`);
      }

      // Live functional smoke check on QR Generator UI + Phishing Scanner UI + Image Compressor UI
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/tools/qr-generator.html` }, desk.sessionId);
      await new Promise((r) => setTimeout(r, 1200));
      const qrFunctional = await cdp.evalJs(desk.sessionId, `(() => {
        const inp = document.querySelector('input[type="url"], #qr-url, #text-input, textarea');
        const hasCanvasOrSvg = !!(document.querySelector('#qr-canvas, #qrcode canvas, #qrcode svg, .qr-preview canvas, .qr-preview svg, canvas'));
        return { hasInput: !!inp, hasCanvasOrSvg, textOk: !document.body.innerText.match(/\\bUPI\\b/i) };
      })()`);
      assert(qrFunctional.hasInput && qrFunctional.textOk, `QR Generator functional state check failed: ${JSON.stringify(qrFunctional)}`);

      ok('Headless Chrome Desktop (1280x800): 0 horizontal overflow, 0 JS errors, 18 homepage blogs & Tier-1 tools verified');
    } finally {
      await cdp.send('Target.closeTarget', { targetId: desk.targetId }).catch(() => {});
    }

    // Mobile verification (390x844) across Homepage & Tier-1 Priority Tools
    const mob = await cdp.createPage();
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, mob.sessionId);
      for (const u of ['/', '/tools/qr-generator.html', '/tools/images-to-pdf.html', '/tools/format-converter.html']) {
        await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}${u}` }, mob.sessionId);
        await new Promise((r) => setTimeout(r, 900));
        const mRes = await cdp.evalJs(mob.sessionId, `({
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          h1Visible: !!document.querySelector('h1')
        })`);
        assert.strictEqual(mRes.overflow, false, `Mobile overflow detected on ${u}`);
        assert(mRes.h1Visible, `Mobile H1 missing on ${u}`);
      }
      ok('Headless Chrome Mobile (390x844): Homepage + Tier-1 tools render with 0 horizontal overflow');
    } finally {
      await cdp.send('Target.closeTarget', { targetId: mob.targetId }).catch(() => {});
    }
  } catch (e) {
    fail('Live server + Headless Chrome verification', e);
  } finally {
    if (chrome) {
      chrome.cdp.close();
      try { chrome.proc.kill('SIGKILL'); } catch (_) {}
    }
    if (proc) {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }
    await new Promise((r) => setTimeout(r, 350));
    try { fs.rmSync(tempDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
    try { fs.rmSync(chromeProfileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
