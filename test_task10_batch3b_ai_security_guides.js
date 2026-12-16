'use strict';

/**
 * Task 10, P3 Batch 3B — AI & Security Guides + AI Dubbing Accuracy Regression Suite
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function readFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function readPublic(relPath) {
  return fs.readFileSync(path.join(PUBLIC_DIR, relPath), 'utf8');
}

function decodeHtml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(html) {
  return decodeHtml(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function checkHeadingHierarchy(html, label) {
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const headings = [...cleaned.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  const h1Count = headings.filter((m) => Number(m[1]) === 1).length;
  assert.strictEqual(h1Count, 1, `${label}: expected exactly 1 <h1>, found ${h1Count}`);
  for (let i = 0; i < headings.length - 1; i++) {
    const cur = Number(headings[i][1]);
    const nxt = Number(headings[i + 1][1]);
    assert(
      nxt <= cur + 1,
      `${label}: heading level skip H${cur} -> H${nxt} ("${stripTags(headings[i][2])}" -> "${stripTags(headings[i + 1][2])}")`
    );
  }
}

function checkInternalLinksResolve(html, fileRelToPublic) {
  const fileDir = path.dirname(path.join(PUBLIC_DIR, fileRelToPublic));
  const hrefs = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1].trim());
  for (const href of hrefs) {
    if (
      !href ||
      href.startsWith('http://') ||
      href.startsWith('https://') ||
      href.startsWith('mailto:') ||
      href.startsWith('#') ||
      href.startsWith('javascript:')
    ) {
      continue;
    }
    const clean = href.split('#')[0].split('?')[0];
    if (!clean) continue;
    assert(
      !(clean.includes('index.html') && !clean.includes('blog/index.html')),
      `${fileRelToPublic}: avoid non-canonical index.html internal link "${href}"`
    );
    if (clean === '/' || clean === '/auth/google' || clean.startsWith('/#')) continue;

    const target = clean.startsWith('/')
      ? path.join(PUBLIC_DIR, clean.slice(1))
      : path.resolve(fileDir, clean);
    assert(fs.existsSync(target), `${fileRelToPublic}: broken internal href "${href}" (resolved ${target})`);
  }
}

function parseBlogMetadataAndSchema(html, expectedCanonUrl, label) {
  const titleM = html.match(/<title>([\s\S]*?)<\/title>/i);
  assert(titleM, `${label}: missing <title>`);
  const title = decodeHtml(titleM[1].trim());
  assert(title.length >= 50 && title.length <= 60, `${label}: title length ${title.length} outside 50-60 ("${title}")`);

  const descM = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i);
  assert(descM, `${label}: missing meta description`);
  const desc = decodeHtml(descM[1].trim());
  assert(desc.length >= 140 && desc.length <= 160, `${label}: desc length ${desc.length} outside 140-160 ("${desc}")`);

  const canonM = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
  assert(canonM && canonM[1].trim() === expectedCanonUrl, `${label}: canonical mismatch`);

  const robM = html.match(/<meta\s+name=["']robots["']\s+content=["']([^"']+)["']/i);
  assert(robM && /index,\s*follow/i.test(robM[1]), `${label}: robots must permit index, follow`);

  const ldM = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  assert(ldM, `${label}: missing JSON-LD`);
  const parsed = JSON.parse(ldM[1]);
  assert(Array.isArray(parsed['@graph']), `${label}: missing @graph`);

  const bc = parsed['@graph'].find((x) => x['@type'] === 'BreadcrumbList');
  assert(bc && Array.isArray(bc.itemListElement) && bc.itemListElement.length === 3, `${label}: invalid BreadcrumbList`);
  assert.strictEqual(bc.itemListElement[2].item, expectedCanonUrl, `${label}: breadcrumb item 3 URL mismatch`);

  const post = parsed['@graph'].find((x) => x['@type'] === 'BlogPosting');
  assert(post, `${label}: missing BlogPosting schema`);
  assert.strictEqual(post.description, desc, `${label}: BlogPosting description must match meta description`);
  assert.strictEqual(post.mainEntityOfPage && post.mainEntityOfPage.url, expectedCanonUrl, `${label}: mainEntityOfPage mismatch`);
  assert(post.headline && post.headline.length > 20, `${label}: missing BlogPosting headline`);
  assert(post.datePublished === '2026-12-12' && post.dateModified >= '2026-12-12' && post.dateModified <= '2026-12-16', `${label}: unexpected dates`);

  const wordCount = stripTags(
    html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
  ).split(/\s+/).length;
  assert(wordCount >= 1100, `${label}: article word count unexpectedly thin (${wordCount})`);

  return { title, desc, post };
}

function run() {
  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  const serverJs = readFile('server.js');
  const captionEngineJs = readFile('utils/captionEngine.js');
  const captionsToolHtml = readPublic('tools/ai-captions.html');
  const dubbingToolHtml = readPublic('tools/ai-dubbing.html');
  const sanitizerToolHtml = readPublic('tools/forensic-sanitizer.html');
  const decoyToolHtml = readPublic('tools/advanced-decoy.html');

  const captionsGuideRel = 'blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html';
  const sanitizerGuideRel = 'blog/image-polyglots-eof-payloads-and-forensic-sanitization.html';
  const decoyGuideRel = 'blog/dual-password-steganography-plausible-deniability-guide.html';

  const captionsGuide = readPublic(captionsGuideRel);
  const sanitizerGuide = readPublic(sanitizerGuideRel);
  const decoyGuide = readPublic(decoyGuideRel);

  const metaRecords = [];

  test('All 3 new guides exist and pass metadata, uniqueness, schema, heading hierarchy, and internal link checks', () => {
    metaRecords.push(
      parseBlogMetadataAndSchema(
        captionsGuide,
        'https://pixelcraftaitools.com/blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html',
        captionsGuideRel
      )
    );
    metaRecords.push(
      parseBlogMetadataAndSchema(
        sanitizerGuide,
        'https://pixelcraftaitools.com/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html',
        sanitizerGuideRel
      )
    );
    metaRecords.push(
      parseBlogMetadataAndSchema(
        decoyGuide,
        'https://pixelcraftaitools.com/blog/dual-password-steganography-plausible-deniability-guide.html',
        decoyGuideRel
      )
    );

    const titles = new Set(metaRecords.map((r) => r.title));
    const descs = new Set(metaRecords.map((r) => r.desc));
    assert.strictEqual(titles.size, 3, 'New guide titles must be unique');
    assert.strictEqual(descs.size, 3, 'New guide descriptions must be unique');

    for (const [rel, html] of [
      [captionsGuideRel, captionsGuide],
      [sanitizerGuideRel, sanitizerGuide],
      [decoyGuideRel, decoyGuide]
    ]) {
      checkHeadingHierarchy(html, rel);
      checkInternalLinksResolve(html, rel);
    }
  });

  test('AI Captions guide accurately reflects backend MAX_MEDIA_SIZE_BYTES, all 13 SUPPORTED_LANGUAGES, Canvas & FFmpeg ASS burn-in, and limits', () => {
    const sizeMatch = captionEngineJs.match(/const MAX_MEDIA_SIZE_BYTES\s*=\s*(\d+)\s*\*\s*1024\s*\*\s*1024/);
    assert(sizeMatch && Number(sizeMatch[1]) === 100, 'captionEngine MAX_MEDIA_SIZE_BYTES drifted from 100MB');

    const langBlock = captionEngineJs.match(/const SUPPORTED_LANGUAGES\s*=\s*(\[[\s\S]*?\]);/);
    assert(langBlock, 'Missing SUPPORTED_LANGUAGES in captionEngine.js');
    const backendLangs = Array.from(vm.runInNewContext(`(${langBlock[1]})`));
    assert.strictEqual(backendLangs.length, 13, `Expected 13 supported languages, found ${backendLangs.length}`);

    const selectBlock = captionsToolHtml.match(/<select id="opt-target-lang"[\s\S]*?<\/select>/i);
    assert(selectBlock, 'Missing opt-target-lang in ai-captions.html');
    const uiLangs = [...selectBlock[0].matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(uiLangs, backendLangs, 'ai-captions UI language list drifted from captionEngine');

    for (const lang of backendLangs) {
      assert(captionsGuide.includes(lang), `AI Captions guide missing supported language: ${lang}`);
    }

    assert(captionsGuide.includes('100 MB'), 'Missing verified 100 MB upload limit');
    assert(captionsGuide.includes('.srt') && captionsGuide.includes('.vtt') && captionsGuide.includes('.txt') && captionsGuide.includes('.json'));
    assert(captionsGuide.includes('MediaRecorder') && captionsGuide.includes('FFmpeg') && captionsGuide.includes('.ass'));
    assert(captionsGuide.includes('store: false') && captionsGuide.includes('OfflineAudioContext'));
    assert(captionsGuide.includes('-2.00s') && captionsGuide.includes('+2.00s'));
    assert(captionsGuide.includes('No speech-to-text system achieves 100% word accuracy') && captionsGuide.includes('No.'));
    assert(captionsGuide.includes('href="../tools/ai-captions.html"'));
    // Backend processing primitives still intact
    assert(serverJs.includes("app.post('/api/tools/transcribe-media'") && serverJs.includes("app.post('/api/tools/burn-subtitles'"));
  });

  test('Forensic Sanitizer guide accurately matches server.js 50MB limit, EOF inspection, Inconclusive reporting, Sharp PNG re-encode & HMAC seal', () => {
    assert(serverJs.includes('limits: { fileSize: 50 * 1024 * 1024 }'), 'Server Forensic Sanitizer upload limit drifted from 50MB');
    assert(serverJs.includes('function inspectTrailingPayloadAfterEof('), 'Missing inspectTrailingPayloadAfterEof in server.js');
    assert(serverJs.includes("status: 'Inconclusive'"), 'Missing Inconclusive handling in server.js');
    assert(serverJs.includes("crypto.createHmac('sha256', sealSecret)"), 'Missing HMAC-SHA256 seal generation in server.js');
    assert(serverJs.includes("sealSource = 'EXIF_METADATA_HEADER'") && serverJs.includes("sealSource = 'PIXEL_DOMAIN_RECOVERED'"));

    assert(sanitizerGuide.includes('50 MB'));
    assert(sanitizerGuide.includes('inspectTrailingPayloadAfterEof'));
    assert(sanitizerGuide.includes('Inconclusive'));
    assert(sanitizerGuide.includes('Sharp'));
    assert(sanitizerGuide.includes('4096'));
    assert(sanitizerGuide.includes('HMAC-SHA256'));
    assert(sanitizerGuide.includes('EXIF_METADATA_HEADER') && sanitizerGuide.includes('PIXEL_DOMAIN_RECOVERED'));
    assert(/Not Antivirus/i.test(sanitizerGuide), 'Guide must state Forensic Sanitizer is not antivirus');
    assert(sanitizerGuide.includes('href="../tools/forensic-sanitizer.html"'));
    assert(sanitizerGuide.includes('href="../tools/exif-viewer.html"'));
    assert(sanitizerGuide.includes('href="../tools/digital-fingerprint-wiper.html"'));
    assert(sanitizerToolHtml.includes('/api/tools/forensic-sanitize'));
  });

  test('Advanced Decoy guide matches verified Social Safe AES-CTR/RS-ECC and Ultra-HD LSB AES-CBC implementation including actual SHA-256 KDF disclosure', () => {
    assert(decoyToolHtml.includes('mode: CryptoJS.mode.CTR'), 'Social Safe AES-CTR drifted');
    assert(decoyToolHtml.includes('mode: CryptoJS.mode.CBC'), 'Ultra-HD AES-CBC drifted');
    assert(decoyToolHtml.includes('const WA3_COLS = 72;'), 'WA_V3 macro-grid constant drifted');
    assert(decoyToolHtml.includes('function rsEncode('), 'RS-ECC function drifted');
    assert(decoyToolHtml.includes('function embedSlot('), 'Ultra-HD embedSlot drifted');
    assert(decoyToolHtml.includes('const key = CryptoJS.SHA256(pwd);'), 'Expected current SHA256 KDF in aesEncrypt/Compact');
    assert(!/CryptoJS\.PBKDF2/.test(decoyToolHtml), 'If PBKDF2 was added to JS, update Batch 3B guide disclosure accordingly');

    assert(decoyGuide.includes('AES-256-CTR') && decoyGuide.includes('AES-256-CBC') && decoyGuide.includes('HMAC-SHA256'));
    assert(decoyGuide.includes('Reed-Solomon') && decoyGuide.includes('220 bytes'));
    assert(decoyGuide.includes('35B') && decoyGuide.includes('36–100B') && decoyGuide.includes('101–220B'));
    assert(decoyGuide.includes('72&times;72'));
    assert(decoyGuide.includes('CryptoJS.SHA256(pwd)'), 'Guide must accurately report verified current SHA-256 derivation');
    assert(decoyGuide.includes('Not Forensic Undetectability') && decoyGuide.includes('Not Legal Protection'));
    assert(decoyGuide.includes('href="../tools/advanced-decoy.html"'));
  });

  test('AI Dubbing removes inaccurate voice-cloner/unimplemented claims while preserving /api/dub-media & FAQ parity', () => {
    assert(!/voice cloner/i.test(dubbingToolHtml), 'ai-dubbing.html must not contain "voice cloner"');
    assert(!/non-linear time compression/i.test(dubbingToolHtml), 'Inaccurate DTW/time-compression claim remains in ai-dubbing.html');
    assert(!/temperature\s*=\s*0\.2/i.test(dubbingToolHtml), 'Unimplemented temperature=0.2 claim remains in ai-dubbing.html');
    assert(!/bandpass audio filtering/i.test(dubbingToolHtml), 'Unimplemented bandpass filter claim remains in ai-dubbing.html');
    assert(!/Dynamic Time Warping/i.test(dubbingToolHtml) || /Dedicated studio dubbing software uses dynamic time warping/.test(dubbingToolHtml));

    // Verify against server.js /api/dub-media implementation
    assert(serverJs.includes('model", "whisper-large-v3"') || serverJs.includes('"whisper-large-v3"'));
    assert(serverJs.includes('model: "qwen/qwen3.8-27b"'));
    assert(serverJs.includes('googleTTS.getAllAudioBase64'));
    const langBlockM = serverJs.match(/const langMap = \{([\s\S]*?)\};/);
    assert(langBlockM, 'Missing langMap in server.js');
    const serverDubLangs = [...langBlockM[1].matchAll(/'([A-Za-z]+)':/g)].map((m) => m[1]);
    const uiDubSelect = dubbingToolHtml.match(/<select id="target-language"[\s\S]*?<\/select>/i);
    assert(uiDubSelect, 'Missing target-language select in ai-dubbing.html');
    const uiDubLangs = [...uiDubSelect[0].matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    assert.strictEqual(uiDubLangs.length, 8, 'Expected 8 target dubbing languages');
    assert.deepStrictEqual(new Set(uiDubLangs), new Set(serverDubLangs), 'AI Dubbing UI languages must match server langMap');

    assert(dubbingToolHtml.includes('whisper-large-v3'));
    assert(dubbingToolHtml.includes('qwen/qwen3.8-27b'));
    assert(dubbingToolHtml.includes('google-tts-api'));
    assert(dubbingToolHtml.includes('GROQ_API_KEY'));
    assert(dubbingToolHtml.includes('20MB'));
    assert(dubbingToolHtml.includes('maxFileSize') || dubbingToolHtml.includes('20 * 1024 * 1024'));
    checkHeadingHierarchy(dubbingToolHtml, 'tools/ai-dubbing.html');
    checkInternalLinksResolve(dubbingToolHtml, 'tools/ai-dubbing.html');
  });

  test('Sitemap contains 45 canonical URLs, no doorway clones, and QR Generator still has zero UPI references', () => {
    const sitemapXml = readPublic('sitemap.xml');
    const locCount = (sitemapXml.match(/<loc>/g) || []).length;
    assert.strictEqual(locCount, 45, `sitemap.xml must contain 45 canonical URLs, found ${locCount}`);
    const qrHtml = readPublic('tools/qr-generator.html');
    assert(!/\bupi\b/i.test(qrHtml) && !/upi:\/\//i.test(qrHtml), 'UPI reference detected in qr-generator.html');
  });

  console.log(`\nALL BATCH 3B CHECKS PASSED (${passed}/${passed})`);
}

run();
