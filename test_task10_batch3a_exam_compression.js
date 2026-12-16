'use strict';

/**
 * Task 10, P3 Batch 3A — India Exam, Passport & 20KB–200KB Compression Regression Suite
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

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

function checkHeadingHierarchy(html, fileLabel) {
  const withoutScripts = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const headings = [...withoutScripts.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  const h1Count = headings.filter((m) => Number(m[1]) === 1).length;
  assert.strictEqual(h1Count, 1, `${fileLabel} must contain exactly 1 <h1> (found ${h1Count})`);
  for (let i = 0; i < headings.length - 1; i++) {
    const cur = Number(headings[i][1]);
    const nxt = Number(headings[i + 1][1]);
    assert(
      nxt <= cur + 1,
      `${fileLabel} heading skip H${cur} -> H${nxt}: "${stripTags(headings[i][2])}" -> "${stripTags(headings[i + 1][2])}"`
    );
  }
}

function checkInternalLinksResolve(html, fileRelPath) {
  const fileDir = path.dirname(path.join(PUBLIC_DIR, fileRelPath));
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
    // App routes served by Express
    if (clean === '/' || clean === '/auth/google' || clean.startsWith('/#')) continue;

    const targetPath = clean.startsWith('/')
      ? path.join(PUBLIC_DIR, clean.slice(1))
      : path.resolve(fileDir, clean);
    assert(
      fs.existsSync(targetPath),
      `${fileRelPath}: broken internal href "${href}" -> missing ${targetPath}`
    );
  }
}

function parseJsonLdGraph(html, fileLabel) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  assert(match, `${fileLabel}: missing JSON-LD script block`);
  const parsed = JSON.parse(match[1]);
  assert(Array.isArray(parsed['@graph']), `${fileLabel}: JSON-LD missing @graph array`);
  return parsed['@graph'];
}

function checkToolFaqParity(html, expectedCount, fileLabel) {
  const graph = parseJsonLdGraph(html, fileLabel);
  const faqNode = graph.find((item) => item['@type'] === 'FAQPage');
  assert(faqNode && Array.isArray(faqNode.mainEntity), `${fileLabel}: missing FAQPage JSON-LD`);
  const schemaQuestions = faqNode.mainEntity.map((q) => q.name.trim());
  const visibleQuestions = [...html.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/gi)]
    .map((m) => stripTags(m[1]))
    .filter((text) => /^Q\d+:/.test(text))
    .map((text) => text.slice(text.indexOf(':') + 1).trim());

  assert.strictEqual(
    schemaQuestions.length,
    expectedCount,
    `${fileLabel}: expected ${expectedCount} JSON-LD FAQs, found ${schemaQuestions.length}`
  );
  assert.strictEqual(
    visibleQuestions.length,
    expectedCount,
    `${fileLabel}: expected ${expectedCount} visible Q headings, found ${visibleQuestions.length}`
  );
  assert.deepStrictEqual(schemaQuestions, visibleQuestions, `${fileLabel}: FAQ parity mismatch`);
}

function checkMetaAndCanonical(html, expectedCanonical, fileLabel) {
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  assert(titleMatch, `${fileLabel}: missing <title>`);
  const title = decodeHtml(titleMatch[1].trim());
  assert(title.length >= 50 && title.length <= 60, `${fileLabel}: title length ${title.length} outside 50-60 ("${title}")`);

  const descMatch = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i);
  assert(descMatch, `${fileLabel}: missing meta description`);
  const desc = decodeHtml(descMatch[1].trim());
  assert(desc.length >= 140 && desc.length <= 160, `${fileLabel}: desc length ${desc.length} outside 140-160`);

  const canonMatch = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
  assert(canonMatch && canonMatch[1].trim() === expectedCanonical, `${fileLabel}: canonical mismatch`);

  const robotsMatch = html.match(/<meta\s+name=["']robots["']\s+content=["']([^"']+)["']/i);
  assert(robotsMatch && /index,\s*follow/i.test(robotsMatch[1]), `${fileLabel}: robots must allow index, follow`);
}

function run() {
  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  // 1. Smart Resize checks
  const smartResizeHtml = readPublic('tools/smart-resize.html');

  test('Smart Resize preserves all 25 PLATFORMS presets cleanly (7 govt + 18 social)', () => {
    const m = smartResizeHtml.match(/const PLATFORMS\s*=\s*(\[[\s\S]*?\]);/);
    assert(m, 'Missing const PLATFORMS array in smart-resize.html');
    const platforms = vm.runInNewContext(`(${m[1]})`);
    assert.strictEqual(platforms.length, 25, `Expected 25 presets, got ${platforms.length}`);
    const govt = platforms.filter((p) => p.category === 'govt');
    const social = platforms.filter((p) => p.category === 'social');
    assert.strictEqual(govt.length, 7, `Expected 7 govt presets, got ${govt.length}`);
    assert.strictEqual(social.length, 18, `Expected 18 social presets, got ${social.length}`);
  });

  test('Smart Resize still exports PNG individually and via JSZip batch export', () => {
    assert(smartResizeHtml.includes("c.toDataURL('image/png')"), 'Individual PNG export missing');
    assert(smartResizeHtml.includes("c.toDataURL('image/png').split(',')[1]"), 'Batch ZIP PNG export missing');
    assert(smartResizeHtml.includes('new JSZip()'), 'JSZip batch generation missing');
    assert(smartResizeHtml.includes('function resizeToCanvas('), 'resizeToCanvas function missing');
    assert(!smartResizeHtml.includes("c.toDataURL('image/jpeg')"), 'Output format must not be silently changed to JPEG');
  });

  test('Smart Resize contains visible PNG warning & contextual JPG/compression handoffs', () => {
    assert(smartResizeHtml.includes('id="png-export-notice"'), 'Missing pre-upload PNG export notice');
    assert(smartResizeHtml.includes('id="editor-format-handoff"'), 'Missing post-upload format handoff notice');
    assert(smartResizeHtml.includes('href="format-converter.html"'), 'Missing Format Converter handoff link');
    assert(smartResizeHtml.includes('href="image-compressor.html"'), 'Missing Image Compressor handoff link');
    assert(smartResizeHtml.includes('href="../blog/passport-and-exam-photo-resizing-guide.html"'), 'Missing exam guide link');
    assert(!smartResizeHtml.includes('passportindia.gov.in/AppOnlineProject/online/photoSpec'), 'Old broken 404 photoSpec link must be replaced');
    assert(smartResizeHtml.includes('https://www.passportindia.gov.in/psp/FaqApplicationForm'), 'Missing updated HTTP-200 passportindia.gov.in FAQ link');
  });

  test('Smart Resize metadata, heading hierarchy, internal links, and 11/11 FAQ parity are valid', () => {
    checkMetaAndCanonical(smartResizeHtml, 'https://pixelcraftaitools.com/tools/smart-resize.html', 'smart-resize.html');
    checkHeadingHierarchy(smartResizeHtml, 'smart-resize.html');
    checkInternalLinksResolve(smartResizeHtml, 'tools/smart-resize.html');
    checkToolFaqParity(smartResizeHtml, 11, 'smart-resize.html');
  });

  // 2. Image Compressor checks
  const compressorHtml = readPublic('tools/image-compressor.html');

  test('Image Compressor preserves compressToTargetBytes algorithm, presets, and format options', () => {
    assert(compressorHtml.includes('async function compressToTargetBytes(targetBytes, targetLabel)'), 'compressToTargetBytes missing');
    assert(compressorHtml.includes('data-kb="20"'), '20KB preset button missing');
    assert(compressorHtml.includes('data-kb="50"'), '50KB preset button missing');
    assert(compressorHtml.includes('data-kb="100"'), '100KB preset button missing');
    assert(compressorHtml.includes('data-kb="200"'), '200KB preset button missing');
    assert(compressorHtml.includes('<option value="image/jpeg">JPG</option>'), 'JPG format option missing');
    assert(compressorHtml.includes('<option value="image/webp">WebP</option>'), 'WebP format option missing');
    assert(compressorHtml.includes('<option value="image/png">PNG</option>'), 'PNG format option missing');
  });

  test('Image Compressor explains 20KB-200KB targets, PNG lossless behavior, dimension scaling, and handoffs', () => {
    assert(compressorHtml.includes('20KB, 50KB, 100KB &amp; 200KB'), '20KB-200KB guide heading missing');
    assert(compressorHtml.includes('lossless'), 'PNG lossless explanation missing');
    assert(compressorHtml.includes('visual complexity') || compressorHtml.includes('Varies by Image Content'), 'Content variance explanation missing');
    assert(compressorHtml.includes('href="smart-resize.html"'), 'Smart Resize link missing');
    assert(compressorHtml.includes('href="format-converter.html"'), 'Format Converter link missing');
    assert(compressorHtml.includes('href="../blog/passport-and-exam-photo-resizing-guide.html"'), 'Exam guide link missing');
  });

  test('Image Compressor metadata, heading hierarchy, internal links, and 8/8 FAQ parity are valid', () => {
    checkMetaAndCanonical(compressorHtml, 'https://pixelcraftaitools.com/tools/image-compressor.html', 'image-compressor.html');
    checkHeadingHierarchy(compressorHtml, 'image-compressor.html');
    checkInternalLinksResolve(compressorHtml, 'tools/image-compressor.html');
    checkToolFaqParity(compressorHtml, 8, 'image-compressor.html');
  });

  // 3. Passport & Exam Guide checks
  const guideHtml = readPublic('blog/passport-and-exam-photo-resizing-guide.html');

  test('Exam & Passport guide covers IBPS, UPSC, SSC, and Passport with qualified claims & official sources', () => {
    // IBPS
    assert(guideHtml.includes('200 &times; 230 px') || guideHtml.includes('200×230 px'), 'IBPS photo specs missing');
    assert(guideHtml.includes('140 &times; 60 px') || guideHtml.includes('140×60 px'), 'IBPS signature specs missing');
    assert(guideHtml.includes('240 &times; 240 px') || guideHtml.includes('240×240 px'), 'IBPS LTI specs missing');
    assert(guideHtml.includes('800 &times; 400 px') || guideHtml.includes('800×400 px'), 'IBPS handwritten declaration specs missing');
    assert(guideHtml.includes('https://www.ibps.in/'), 'Official IBPS URL missing');

    // UPSC
    assert(guideHtml.includes('upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf'), 'Official UPSC CAF PDF link missing');
    assert(guideHtml.includes('Triple Signature'), 'UPSC Triple Signature section missing');
    assert(guideHtml.includes('20–200 KB') && guideHtml.includes('350'), 'UPSC CAF KB/pixel bounds missing');
    assert(guideHtml.includes('unconfirmed / notice-dependent') || guideHtml.includes('cycle-specific'), 'UPSC cycle-specific qualification missing');

    // SSC
    assert(guideHtml.includes('https://ssc.gov.in/'), 'Official SSC URL missing');
    assert(guideHtml.includes('MySSC'), 'SSC OTR live photo workflow missing');
    assert(guideHtml.includes('Notice_of_CTGD_2026.pdf'), 'SSC official notice PDF link missing');
    assert(guideHtml.includes('unconfirmed for standard current exams'), 'SSC exceptional static upload qualification missing');

    // Passport
    assert(guideHtml.includes('https://www.passportindia.gov.in/psp/FaqApplicationForm'), 'Official Passport Seva FAQ URL missing');
    assert(guideHtml.includes('ApplicationformInstructionBooklet-V3.0.pdf'), 'Official Passport Seva Instruction Booklet link missing');
    assert(guideHtml.includes('https://mportal.passportindia.gov.in/gpsp'), 'Official Global Passport Seva link missing');
    assert(guideHtml.includes('channel-specific / unconfirmed'), 'Global Seva / VFS channel qualification missing');

    // Contextual tool links
    assert(guideHtml.includes('href="../tools/smart-resize.html"'), 'Missing Smart Resize tool link in blog guide');
    assert(guideHtml.includes('href="../tools/format-converter.html"'), 'Missing Format Converter tool link in blog guide');
    assert(guideHtml.includes('href="../tools/image-compressor.html"'), 'Missing Image Compressor tool link in blog guide');
  });

  test('Exam & Passport guide metadata, heading hierarchy, and internal links are valid', () => {
    checkMetaAndCanonical(guideHtml, 'https://pixelcraftaitools.com/blog/passport-and-exam-photo-resizing-guide.html', 'passport-and-exam-photo-resizing-guide.html');
    checkHeadingHierarchy(guideHtml, 'passport-and-exam-photo-resizing-guide.html');
    checkInternalLinksResolve(guideHtml, 'blog/passport-and-exam-photo-resizing-guide.html');
    assert(/"dateModified": "2026-12-1[2-6]"/.test(guideHtml), 'BlogPosting dateModified should be 2026-12-12 or later');
  });

  // 4. Anti-doorway, sitemap, and UPI guards
  test('No thin 20kb/50kb/100kb/200kb clone landing pages created and sitemap contains 45 canonical URLs', () => {
    const forbidden = [
      'compress-image-to-20kb.html',
      'compress-image-to-50kb.html',
      'compress-image-to-100kb.html',
      'compress-image-to-200kb.html'
    ];
    for (const f of forbidden) {
      assert(!fs.existsSync(path.join(PUBLIC_DIR, 'tools', f)), `Unexpected thin clone page: ${f}`);
      assert(!fs.existsSync(path.join(PUBLIC_DIR, f)), `Unexpected thin clone page at root: ${f}`);
    }
    const sitemapXml = readPublic('sitemap.xml');
    const urlCount = (sitemapXml.match(/<loc>/g) || []).length;
    assert.strictEqual(urlCount, 45, `Expected 45 canonical sitemap URLs, found ${urlCount}`);
  });

  test('QR Generator still contains zero UPI payment references', () => {
    const qrHtml = readPublic('tools/qr-generator.html');
    assert(!/\bupi\b/i.test(qrHtml), 'UPI reference detected in qr-generator.html');
    assert(!/upi:\/\//i.test(qrHtml), 'upi:// scheme detected in qr-generator.html');
  });

  console.log(`\nALL BATCH 3A CHECKS PASSED (${passed}/${passed})`);
}

run();
