'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DOMAIN = 'https://pixelcraftaitools.com';
const MAX_ALLOWED_DATE = '2026-12-16';

let passed = 0;
let failed = 0;

function runCheck(name, fn) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractTitle(html) {
  const m = html.match(/<title>([^<]+)<\/title>/i);
  assert(m, 'Missing <title> tag');
  return decodeHtmlEntities(m[1].trim());
}

function extractMetaDescription(html) {
  const m = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)
    || html.match(/<meta\s+name='description'\s+content='([^']+)'/i)
    || html.match(/<meta\s+content="([^"]+)"\s+name="description"/i)
    || html.match(/<meta\s+content='([^']+)'\s+name='description'/i);
  assert(m, 'Missing <meta name="description">');
  return decodeHtmlEntities(m[1].trim());
}

function extractCanonical(html) {
  const m = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
  assert(m, 'Missing <link rel="canonical">');
  return m[1].trim();
}

function extractJsonLdBlocks(html, label) {
  const blocks = [];
  const regex = /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      blocks.push(JSON.parse(match[1].trim()));
    } catch (e) {
      throw new Error(`Invalid JSON-LD in ${label}: ${e.message}`);
    }
  }
  assert(blocks.length > 0, `No JSON-LD blocks found in ${label}`);
  return blocks;
}

function flattenJsonLdNodes(blocks) {
  const nodes = [];
  for (const b of blocks) {
    if (Array.isArray(b['@graph'])) {
      nodes.push(...b['@graph']);
    } else {
      nodes.push(b);
    }
  }
  return nodes;
}

function resolvePublicHref(fromHtmlPath, href) {
  if (/^https?:\/\//i.test(href)) {
    assert(href.startsWith(DOMAIN), `Unexpected external URL where internal expected: ${href}`);
    const rel = href.slice(DOMAIN.length) || '/';
    if (rel === '/') return path.join(PUBLIC_DIR, 'index.html');
    return path.join(PUBLIC_DIR, rel.replace(/^\//, ''));
  }
  const clean = href.split('#')[0].split('?')[0];
  if (clean.startsWith('/')) {
    if (clean === '/') return path.join(PUBLIC_DIR, 'index.html');
    return path.join(PUBLIC_DIR, clean.replace(/^\//, ''));
  }
  return path.resolve(path.dirname(fromHtmlPath), clean);
}

console.log('=== P3 Task 10 Batch 3C: Technical SEO & Indexing Regression Suite ===\n');

const sitemapXml = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
const urlEntries = [];
const urlBlockRegex = /<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>[\s\S]*?<\/url>/g;
let urlMatch;
while ((urlMatch = urlBlockRegex.exec(sitemapXml)) !== null) {
  urlEntries.push({ loc: urlMatch[1].trim(), lastmod: urlMatch[2].trim() });
}

runCheck('Sitemap contains exactly 45 unique canonical URLs without legacy/excluded entries', () => {
  assert.strictEqual(urlEntries.length, 45, `Expected 45 sitemap URLs, got ${urlEntries.length}`);
  const locs = urlEntries.map((u) => u.loc);
  const uniqueLocs = new Set(locs);
  assert.strictEqual(uniqueLocs.size, 45, 'Duplicate URLs found in sitemap.xml');

  for (const entry of urlEntries) {
    assert(entry.loc.startsWith(`${DOMAIN}/`), `Non-canonical domain in sitemap: ${entry.loc}`);
    assert(!entry.loc.includes('onrender.com'), `Render hostname leaked into sitemap: ${entry.loc}`);
    assert(!entry.loc.endsWith('/blog.html'), `Legacy /blog.html in sitemap: ${entry.loc}`);
    assert(!entry.loc.endsWith('/offline.html'), `offline.html should not be in sitemap: ${entry.loc}`);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(entry.lastmod), `Invalid lastmod date format: ${entry.lastmod}`);
    assert(entry.lastmod <= MAX_ALLOWED_DATE, `Future lastmod date ${entry.lastmod} on ${entry.loc}`);
    const diskPath = resolvePublicHref(path.join(PUBLIC_DIR, 'index.html'), entry.loc);
    assert(fs.existsSync(diskPath), `Sitemap target missing on disk: ${entry.loc} -> ${diskPath}`);
  }

  const requiredBatch3B = [
    `${DOMAIN}/blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html`,
    `${DOMAIN}/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html`,
    `${DOMAIN}/blog/dual-password-steganography-plausible-deniability-guide.html`,
  ];
  for (const expectedUrl of requiredBatch3B) {
    assert(uniqueLocs.has(expectedUrl), `Missing Batch 3B guide in sitemap.xml: ${expectedUrl}`);
  }
});

runCheck('Blog hub (public/blog/index.html) integrates all 18 articles and avoids voice cloning claims', () => {
  const blogIndexPath = path.join(PUBLIC_DIR, 'blog', 'index.html');
  const html = fs.readFileSync(blogIndexPath, 'utf8');
  assert(html.includes('All Research (18)'), 'Filter badge must show All Research (18)');

  const postsGridSection = html.slice(html.indexOf('id="posts-grid"'));
  const cardMatches = [...postsGridSection.matchAll(/<a\s+href=["']([^"']+\.html)["']\s+class=["']blog-card["']/g)];
  assert.strictEqual(cardMatches.length, 18, `Expected 18 .blog-card entries in #posts-grid, got ${cardMatches.length}`);

  const hrefs = cardMatches.map((m) => m[1]);
  assert.strictEqual(new Set(hrefs).size, 18, 'Duplicate article cards found in public/blog/index.html');
  for (const href of hrefs) {
    const resolved = resolvePublicHref(blogIndexPath, href);
    assert(fs.existsSync(resolved), `Blog card href missing on disk: ${href}`);
  }

  for (const slug of [
    'ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html',
    'image-polyglots-eof-payloads-and-forensic-sanitization.html',
    'dual-password-steganography-plausible-deniability-guide.html',
  ]) {
    assert(hrefs.includes(slug), `Missing card link for ${slug} in public/blog/index.html`);
  }

  assert(!/30\+\s*(?:regional\s*)?(?:languages|dialects)/i.test(postsGridSection), 'Stale 30+ dialects/languages claim in blog index');
  assert(!/clone voices/i.test(postsGridSection), 'Unsupported voice cloning claim in blog index');
});

runCheck('Contextual internal links between tools, Batch 3B guides, and companion blogs resolve cleanly', () => {
  const expectedLinks = [
    ['public/tools/ai-captions.html', '../blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html'],
    ['public/tools/forensic-sanitizer.html', '../blog/image-polyglots-eof-payloads-and-forensic-sanitization.html'],
    ['public/tools/exif-viewer.html', '../blog/image-polyglots-eof-payloads-and-forensic-sanitization.html'],
    ['public/tools/digital-fingerprint-wiper.html', '../blog/image-polyglots-eof-payloads-and-forensic-sanitization.html'],
    ['public/tools/advanced-decoy.html', '../blog/dual-password-steganography-plausible-deniability-guide.html'],
    ['public/tools/audio-steganography.html', '../blog/dual-password-steganography-plausible-deniability-guide.html'],
    ['public/blog/ai-voice-dubbing-and-speech-translation.html', 'ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html'],
    ['public/blog/ai-voice-dubbing-and-speech-translation.html', '/tools/ai-captions.html'],
    ['public/blog/exif-metadata-privacy-risks-and-removal.html', 'image-polyglots-eof-payloads-and-forensic-sanitization.html'],
    ['public/blog/what-is-prnu-sensor-fingerprinting.html', 'image-polyglots-eof-payloads-and-forensic-sanitization.html'],
    ['public/blog/complete-guide-to-image-steganography.html', 'dual-password-steganography-plausible-deniability-guide.html'],
    ['public/blog/browser-side-vs-server-side-file-processing.html', 'ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html'],
    ['public/blog/browser-side-vs-server-side-file-processing.html', 'image-polyglots-eof-payloads-and-forensic-sanitization.html'],
  ];

  for (const [relFile, expectedHref] of expectedLinks) {
    const absFile = path.join(ROOT, relFile);
    const html = fs.readFileSync(absFile, 'utf8');
    assert(html.includes(`href="${expectedHref}"`) || html.includes(`href='${expectedHref}'`), `Missing link ${expectedHref} in ${relFile}`);
    const resolved = resolvePublicHref(absFile, expectedHref);
    assert(fs.existsSync(resolved), `Broken link target ${expectedHref} from ${relFile} -> ${resolved}`);
  }
});

runCheck('Homepage (public/index.html) JSON-LD ItemList covers all 16 real tools with zero fabricated ratings/cloning claims', () => {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  const blocks = extractJsonLdBlocks(html, 'public/index.html');
  const nodes = flattenJsonLdNodes(blocks);

  const org = nodes.find((n) => n['@type'] === 'Organization');
  const website = nodes.find((n) => n['@type'] === 'WebSite');
  const webpage = nodes.find((n) => n['@type'] === 'WebPage');
  const itemList = nodes.find((n) => n['@type'] === 'ItemList' && n['@id'] === `${DOMAIN}/#tools-list`);

  assert(org && org.url === `${DOMAIN}/`, 'Missing valid Organization schema');
  assert(website && website.url === `${DOMAIN}/`, 'Missing valid WebSite schema');
  assert(webpage && webpage.mainEntity && webpage.mainEntity['@id'] === `${DOMAIN}/#tools-list`, 'WebPage.mainEntity should reference #tools-list');
  assert(itemList, 'Missing homepage #tools-list ItemList schema');
  assert.strictEqual(itemList.numberOfItems, 16, `Expected 16 tools in ItemList, got ${itemList.numberOfItems}`);
  assert(Array.isArray(itemList.itemListElement) && itemList.itemListElement.length === 16, 'Expected 16 itemListElement entries');

  const seenUrls = new Set();
  itemList.itemListElement.forEach((entry, idx) => {
    assert.strictEqual(entry.position, idx + 1, `Invalid position at ItemList index ${idx}`);
    assert(entry.name && entry.url && entry.url.startsWith(`${DOMAIN}/tools/`), `Invalid tool item: ${JSON.stringify(entry)}`);
    assert(!seenUrls.has(entry.url), `Duplicate tool URL in ItemList: ${entry.url}`);
    seenUrls.add(entry.url);
    const disk = resolvePublicHref(indexPath, entry.url);
    assert(fs.existsSync(disk), `ItemList tool URL missing on disk: ${entry.url}`);
  });

  const allJson = JSON.stringify(blocks);
  assert(!/aggregateRating|reviewCount/i.test(allJson), 'Unexpected aggregateRating/reviewCount in homepage JSON-LD');
  assert(!html.includes("'voice clone'"), "Homepage tool card still contains 'voice clone' search keyword");
  assert(!/Translate and clone voices/i.test(html), 'Homepage AI Dubbing card/spotlight still claims voice cloning');
});

runCheck('All 18 blog articles have valid BlogPosting + BreadcrumbList schema, canonical parity, and accurate sitemap lastmod', () => {
  const blogDir = path.join(PUBLIC_DIR, 'blog');
  const blogFiles = fs.readdirSync(blogDir).filter((f) => f.endsWith('.html') && f !== 'index.html');
  assert.strictEqual(blogFiles.length, 18, `Expected 18 blog article files, got ${blogFiles.length}`);

  const sitemapMap = new Map(urlEntries.map((u) => [u.loc, u.lastmod]));

  for (const file of blogFiles) {
    const filePath = path.join(blogDir, file);
    const html = fs.readFileSync(filePath, 'utf8');
    const canonical = extractCanonical(html);
    assert.strictEqual(canonical, `${DOMAIN}/blog/${file}`, `Canonical mismatch on blog/${file}: ${canonical}`);

    const blocks = extractJsonLdBlocks(html, `blog/${file}`);
    const nodes = flattenJsonLdNodes(blocks);
    const posting = nodes.find((n) => n['@type'] === 'BlogPosting' || n['@type'] === 'Article');
    const breadcrumb = nodes.find((n) => n['@type'] === 'BreadcrumbList');

    assert(posting, `Missing BlogPosting schema in blog/${file}`);
    assert(breadcrumb && Array.isArray(breadcrumb.itemListElement) && breadcrumb.itemListElement.length >= 3, `Invalid BreadcrumbList in blog/${file}`);
    assert(posting.headline && posting.description, `Missing headline/description in blog/${file}`);

    const mainId = typeof posting.mainEntityOfPage === 'string'
      ? posting.mainEntityOfPage
      : (posting.mainEntityOfPage && (posting.mainEntityOfPage.url || posting.mainEntityOfPage['@id']));
    assert(mainId && mainId.startsWith(canonical), `mainEntityOfPage (${mainId}) must match canonical (${canonical}) in blog/${file}`);

    assert(/^\d{4}-\d{2}-\d{2}$/.test(posting.datePublished), `Invalid datePublished in blog/${file}`);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(posting.dateModified), `Invalid dateModified in blog/${file}`);
    assert(posting.datePublished <= posting.dateModified, `datePublished > dateModified in blog/${file}`);
    assert(posting.dateModified <= MAX_ALLOWED_DATE, `Future dateModified in blog/${file}`);

    const sitemapLastmod = sitemapMap.get(canonical);
    assert(sitemapLastmod, `blog/${file} missing from sitemap.xml`);
    assert(sitemapLastmod >= posting.dateModified, `sitemap lastmod (${sitemapLastmod}) < dateModified (${posting.dateModified}) on blog/${file}`);
  }
});

runCheck('Legal & info pages have unique titles (50-60 chars), meta descriptions (140-160 chars), and no false hype', () => {
  const legalFiles = [
    'about-us.html',
    'contact-us.html',
    'cookies-policy.html',
    'data-practices.html',
    'disclaimer.html',
    'privacy-policy.html',
    'terms-conditions.html',
    'security-whitepaper.html',
  ];

  const titles = new Set();
  const descs = new Set();

  for (const file of legalFiles) {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
    const title = extractTitle(html);
    const desc = extractMetaDescription(html);

    assert(title.length >= 50 && title.length <= 60, `${file} title length ${title.length} outside [50,60]: "${title}"`);
    assert(desc.length >= 140 && desc.length <= 160, `${file} description length ${desc.length} outside [140,160]: "${desc}"`);
    assert(!titles.has(title), `Duplicate title on ${file}`);
    assert(!descs.has(desc), `Duplicate meta description on ${file}`);
    titles.add(title);
    descs.add(desc);
  }

  const privacyHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'privacy-policy.html'), 'utf8');
  assert(!/zero data retention/i.test(extractMetaDescription(privacyHtml)), 'privacy-policy.html meta description should not claim blanket zero data retention');

  const termsHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'terms-conditions.html'), 'utf8');
  assert(!/Official enterprise Terms/i.test(extractMetaDescription(termsHtml)), 'terms-conditions.html meta description should not claim enterprise hype');
});

runCheck('Advanced Decoy crypto accuracy, no misleading PBKDF2 / voice-clone claims, and zero UPI in QR Generator', () => {
  const decoyPath = path.join(PUBLIC_DIR, 'tools', 'advanced-decoy.html');
  const decoyHtml = fs.readFileSync(decoyPath, 'utf8');
  assert(!/PBKDF2/i.test(decoyHtml), 'advanced-decoy.html must not contain inaccurate PBKDF2 claims');
  assert(decoyHtml.includes('CryptoJS.SHA256(pwd)') && decoyHtml.includes('function aesEncryptCompact(') && decoyHtml.includes('function embedSlot('), 'advanced-decoy.html JS crypto functions must remain intact');

  const decoyJsonLd = flattenJsonLdNodes(extractJsonLdBlocks(decoyHtml, 'advanced-decoy.html'));
  const faqPage = decoyJsonLd.find((n) => n['@type'] === 'FAQPage');
  assert(faqPage && Array.isArray(faqPage.mainEntity) && faqPage.mainEntity.length === 11, 'advanced-decoy.html must preserve all 11 FAQ items');

  const privacyHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'privacy-policy.html'), 'utf8');
  const decoyPrivacyMatch = privacyHtml.match(/<li><strong>Advanced Decoy Steganography:<\/strong>[\s\S]*?<\/li>/i);
  assert(decoyPrivacyMatch, 'Missing Advanced Decoy Steganography item in privacy-policy.html');
  assert(!/PBKDF2/i.test(decoyPrivacyMatch[0]), 'privacy-policy.html Advanced Decoy entry must not contain inaccurate PBKDF2 claims');

  const aboutHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'about-us.html'), 'utf8');
  assert(!/like our Dual-Password Decoy Steganography[\s\S]{0,280}PBKDF2/i.test(aboutHtml), 'about-us.html must not attribute PBKDF2 to Dual-Password Decoy Steganography');

  const downloadHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'download-app.html'), 'utf8');
  assert(!/Dual-payload image steganography[\s\S]{0,160}PBKDF2/i.test(downloadHtml), 'download-app.html must not attribute PBKDF2 to Advanced Decoy');

  const dubbingBlogHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'blog', 'ai-voice-dubbing-and-speech-translation.html'), 'utf8');
  assert(!/buffers audio samples locally/i.test(dubbingBlogHtml), 'ai-voice-dubbing blog still claims local audio buffering for PixelCraft tool');
  assert(!/Hindi,\s*Tamil,\s*Telugu/i.test(dubbingBlogHtml), 'ai-voice-dubbing blog still claims Tamil/Telugu for PixelCraft tool');
  assert(!/30\+\s*(?:regional\s*)?(?:languages|dialects)/i.test(dubbingBlogHtml), 'ai-voice-dubbing blog still claims 30+ languages/dialects');

  const whitepaperHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'security-whitepaper.html'), 'utf8');
  assert(!/AI Voice Cloning/i.test(whitepaperHtml), 'security-whitepaper.html must not contain AI Voice Cloning heading/nav link');

  const qrHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'tools', 'qr-generator.html'), 'utf8');
  assert(!/upi:\/\/|Indian UPI|VPA \/ UPI|Razorpay/i.test(qrHtml), 'qr-generator.html must not contain UPI functionality');
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
