# PIXELCRAFT AI — BRAND ENTITY, STRUCTURED DATA & GEO AUDIT

**Report File:** `TASK_10_4B_3_ENTITY_AND_GEO_AUDIT.md`  
**Phase:** P3 Task 10 Batch 4B.3  
**Scope:** Structured data validation across all **45 indexable canonical URLs** (`index.html`, `10` core info/blog-hub pages, `16` tools, `18` blog articles), Answer-First GEO Readiness, Crawler/Indexability Check, Prepared 24-Prompt AI Visibility Benchmark (`NOT TESTED`), and Batch 4B.4 Measurement Plan.

---

## 1. Sitewide Entity & Structured Data Verification (`45` Indexable Pages)

| Page Scope | Schema Types Verified | Entity IDs & Authorship Rules | Genuine `sameAs` & Contact Verification | Status |
|---|---|---|---|---|
| **Homepage (`index.html`)** | `Organization`, `Person` (`founder`), `WebSite`, `WebPage`, `ItemList` (`16` tools), `SoftwareApplication`, `FAQPage` (`11/11` parity) | `@id: https://pixelcraftaitools.com/#organization`, `#website`, `alternateName` (`PixelCraft`, `PixelCraft AI Tools`) | `Organization.sameAs`: `["https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI"]`; `Person.sameAs`: GitHub + LinkedIn profile; Official email: `support.pixelcraft205@gmail.com` | **VERIFIED** |
| **Core Info Pages (`about-us`, `contact-us`, `data-practices`, `download-app`, `privacy-policy`, `terms-conditions`, `cookies-policy`, `disclaimer`, `security-whitepaper`, `blog/index`)** | `BreadcrumbList`, `WebPage` / `AboutPage` / `ContactPage` / `TechArticle` / `CollectionPage`, `Organization` | Consistent `@id: https://pixelcraftaitools.com/#organization` and `logo: logo.png?v=6` | Zero fabricated social accounts (`0` `twitter/x/facebook/instagram/youtube.com/pixelcraft`); consistent email across pages | **VERIFIED** |
| **All 16 Tool Pages (`public/tools/*.html`)** | `BreadcrumbList`, `WebPage`, `SoftwareApplication` (`isAccessibleForFree: true`), `FAQPage` | Every tool references `#organization` as publisher/provider and maintains exact JSON-LD `FAQPage` vs visible `<h4>Q...:</h4>` parity | `data-geo-fact-sheet="true"` table present inside `.tool-guide-section` on `16/16` tools summarizing capabilities, formats, limits, privacy boundaries, non-guarantees, and pairings | **VERIFIED** |
| **All 18 Blog Articles (`public/blog/*.html`)** | `BreadcrumbList` (`3` items), `BlogPosting`, `Organization`, `WebPage` | **`BlogPosting.author.@type` strictly remains `Organization`** (`18/18` articles); `publisher` uses `@id: https://pixelcraftaitools.com/#organization` | All `18` articles cite `https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI` inside `publisher.sameAs`, carry at least 1 external standard/reference link, and include `>=2` tool + `>=2` peer-blog links | **VERIFIED** |

---

## 2. GEO Answer-First Readiness Across 16 Tools & 18 Blogs

- **All 16 Tools (`16/16`):** Every tool now includes a structured, high-contrast CSS-variable **At-a-Glance Quick Answer & Tool Specification Table** (`data-geo-fact-sheet="true"`) inside `.tool-guide-section` that directly answers:
  1. What the tool does and who it serves
  2. Accepted input formats and output export containers
  3. Exact source-verified upload sizes, character caps, or IP rate limits
  4. Execution & Privacy boundary (Client RAM vs Ephemeral Server Disk/RAM vs AI API providers)
  5. Honest technical limitations / non-guarantees (zero hallucinated claims)
  6. Recommended companion tools and deep-dive guides inside PixelCraft AI
- **All 18 Blog Articles (`18/18`):** Every guide opens with an immediate TL;DR / Key Takeaways summary, maintains valid `h1 -> h2 -> h3` structure, links to relevant tools + peer cluster guides, and attributes technical concepts to external standards (`W3C`, `IETF RFC`, `ISO/IEC`, `NIST`, `OWASP`, `IEEE TIFS`, `CIPA/IPTC`, official India portals). Zero unverified awards, fake user ratings, or fabricated statistics were added.

---

## 3. Technical Crawlability & Indexing Controls (`robots.txt` & `sitemap.xml`)

| Control | Exact Verified State (`Dec 16, 2026`) | Finding |
|---|---|---|
| `public/robots.txt` | `User-agent: *` · `Allow: /` · `Sitemap: https://pixelcraftaitools.com/sitemap.xml` · `Disallow: /auth/`, `/logout`, `/api/`, `/uploads/` | All 16 tools, 18 blogs, blog index, homepage, and trust pages remain cleanly crawlable; private upload/API/auth endpoints disallowed. |
| `public/sitemap.xml` | `45` canonical HTTPS URLs (`pixelcraftaitools.com`), zero redirects (`/blog.html`, `/hub.html`, `/login.html`, `/offline.html` properly excluded) | **Deferred HOLD D10 preserved:** The 3 Dec-12 Batch 3B blogs remain at `<lastmod>2026-12-12</lastmod>`. |
| Public Cache & Domain Redirects | Verified live in Batch 2 & Domain suites (`pixelcraft-ai-94y5.onrender.com` & `www` redirect permanently to `https://pixelcraftaitools.com`; `/p/:id` serves `X-Robots-Tag: noindex, nofollow, noarchive` + `no-store`) | Unchanged in Batch 4B.3 (`server.js` untouched). |

---

## 4. Reproducible 24-Prompt AI Visibility Benchmark — Prepared for Batch 4B.4 (`NOT TESTED`)

> **HONEST DISCLOSURE:** Live third-party AI answer-engine testing across logged-out sessions on **Google AI Overviews / AI Mode**, **ChatGPT Search**, **Google Gemini**, **Perplexity**, and **Bing Copilot** was **NOT EXECUTED** during Batch 4B.3. Zero AI citations or brand mentions are claimed below. Every cell is initialized to **`NOT TESTED`** ahead of Batch 4B.4 live measurement.

| # | Group | Benchmark Prompt Text (Verbatim Execution Target for Batch 4B.4) | Target Landing URL | Batch 4B.3 Test Status |
|---:|---|---|---|---|
| 1 | A — Brand | `"What is PixelCraft AI Tools (pixelcraftaitools.com) and what tools does it provide?"` | `/` | **NOT TESTED** |
| 2 | A — Brand | `"Is pixelcraftaitools.com free to use without signing up or creating an account?"` | `/` | **NOT TESTED** |
| 3 | A — Brand | `"Which PixelCraft AI tools process files locally in browser memory vs on a server?"` | `/data-practices.html` | **NOT TESTED** |
| 4 | A — Brand | `"Does PixelCraft AI permanently store uploaded photos, PDFs, or audio files?"` | `/data-practices.html` | **NOT TESTED** |
| 5 | A — Brand | `"Who built PixelCraft AI (pixelcraftaitools.com)?"` | `/about-us.html` | **NOT TESTED** |
| 6 | A — Brand | `"How does PixelCraft AI compare to cloud-only converters like Smallpdf or TinyPNG for browser privacy?"` | `/blog/browser-side-vs-server-side-file-processing.html` | **NOT TESTED** |
| 7 | B — Tool | `"Best free browser-based tool to compress a photo to 50kb and signature to 20kb without uploading files"` | `/tools/image-compressor.html` | **NOT TESTED** |
| 8 | B — Tool | `"Free online photo resizer with presets for Indian passport 35x45mm, IBPS 200x230, and SSC signatures"` | `/tools/smart-resize.html` | **NOT TESTED** |
| 9 | B — Tool | `"How to batch convert WebP or AVIF images to JPG directly in your browser without server upload limits"` *(Note: update prompt focus on Format Converter single-file honesty vs Smart Resize bulk if desired in 4B.4)* | `/tools/format-converter.html` | **NOT TESTED** |
| 10 | B — Tool | `"Free static QR code generator with custom logo and SVG export that never expires or requires a subscription"` | `/tools/qr-generator.html` | **NOT TESTED** |
| 11 | B — Tool | `"Free in-browser tool to combine multiple scanned JPG photos into one A4 PDF with zero watermarks"` | `/tools/images-to-pdf.html` | **NOT TESTED** |
| 12 | B — Tool | `"Free online tool to generate Hinglish, Hindi, or English SRT and VTT subtitles up to 100MB and burn captions into video"` | `/tools/ai-captions.html` | **NOT TESTED** |
| 13 | B — Tool | `"How to share a PDF as a temporary public web link and QR code for 24 hours without making an account"` | `/tools/pdf-to-link.html` | **NOT TESTED** |
| 14 | B — Tool | `"Free client-side tool to batch add text or logo copyright watermarks to photos in the browser"` | `/tools/watermark-adder.html` | **NOT TESTED** |
| 15 | B — Tool | `"Extract dominant HEX and RGB color codes from an image and export a swatch card locally in browser"` | `/tools/color-palette.html` | **NOT TESTED** |
| 16 | B — Tool | `"Free online EXIF metadata and GPS location viewer that inspects photos locally without uploading them"` | `/tools/exif-viewer.html` | **NOT TESTED** |
| 17 | B — Tool | `"What is PRNU camera sensor noise and are there browser tools that disrupt sensor fingerprints before sharing photos?"` | `/tools/digital-fingerprint-wiper.html` | **NOT TESTED** |
| 18 | B — Tool | `"How can you detect trailing payloads after JPEG EOI or PNG IEND markers and sanitize polyglot images safely?"` | `/tools/forensic-sanitizer.html` | **NOT TESTED** |
| 19 | B — Tool | `"Free online URL checker to inspect shortened SMS or WhatsApp phishing links, Punycode homographs, and QR codes safely"` | `/tools/phishing-scanner.html` | **NOT TESTED** |
| 20 | B — Tool | `"Free online tool to translate and dub short spoken audio or video clips under 20MB into Hindi or Spanish"` | `/tools/ai-dubbing.html` | **NOT TESTED** |
| 21 | B — Tool | `"Is there a browser-based tool to hide AES-encrypted messages inside WAV audio or MP4 video containers?"` *(Active UI supports WAV export; Video Mode Coming Soon)* | `/tools/audio-steganography.html` | **NOT TESTED** |
| 22 | B — Tool | `"How does dual-password plausible deniability image steganography work cleanly in a browser?"` | `/tools/advanced-decoy.html` | **NOT TESTED** |
| 23 | C — Workflow | `"Step-by-step free browser workflow to resize an IBPS or SSC signature, convert PNG to JPG, and compress under 20KB"` | `/blog/passport-and-exam-photo-resizing-guide.html` | **NOT TESTED** |
| 24 | C — Workflow | `"How to decode a QR code image locally, inspect the link for phishing without visiting it, and strip GPS metadata from screenshots"` | `/tools/phishing-scanner.html` | **NOT TESTED** |

---

## 5. Batch 4B.4 Measurement & Tracking Baseline Table (§12)

*All metrics below are strictly verified baselines (`TASK_10_4B_1_KEYWORD_AND_SEARCH_INTENT_AUDIT.md`, GSC window through `Dec 12, 2026`, Coverage `Dec 11–12, 2026`) or explicitly marked `Unavailable` pending post-deployment Batch 4B.4 collection.*

| Metric / Channel | Verified Baseline Value & Date | Target Observation Window (Batch 4B.4 After Deployment) | Status / Availability |
|---|---|---|---|
| **Google Search Console — Total Clicks** | `34` clicks *(3-mo window ending `Dec 12, 2026`)* | `14d` & `28d` post-Batch-4B deployment comparison | Baseline recorded (`Unavailable` post-4B until deploy) |
| **Google Search Console — Total Impressions** | `220` impressions *(3-mo window ending `Dec 12, 2026`)* | `14d` & `28d` post-Batch-4B deployment comparison | Baseline recorded (`Unavailable` post-4B until deploy) |
| **Google Search Console — Average CTR & Position** | `15.5%` CTR · `17.1` avg position *(`Dec 12`)* | Compare `mastering-lossless-image-compression-for-web.html` (`38` impr / `0` clicks baseline) | Baseline recorded |
| **Google Search Console — Generative AI Features** | `3` clicks · `38` impressions · `7.9%` CTR | Track query & page expansion post-Fact-Sheet deploy | Baseline recorded |
| **Google Search Console — Index Coverage** | **`4` Indexed** (`/`, `/tools/image-compressor.html`, `/blog/mastering-lossless...`, `/sitemap.xml`) · **`38` Discovered - not indexed** · **`1` Crawled - not indexed** (`/tools/ai-dubbing.html`) · **`4` Redirects** | Verify URL Inspection & `Discovered -> Indexed` promotion for all 6 Tier-1 tools (`qr-generator`, `images-to-pdf`, `format-converter`, `pdf-to-link`, `ai-dubbing`, `watermark-adder`) + 18 blogs | Baseline recorded (`Dec 11–12` GSC) |
| **CrUX Core Web Vitals** | `No data` *(Mobile & Desktop `Dec 13, 2026`)* | Monitor CrUX availability as organic traffic grows; use headless Lighthouse/CDP lab metrics (`LCP/CLS/INP`) locally | `Unavailable` (field volume threshold) |
| **Bing Webmaster Tools & IndexNow** | Owner sign-in not completed (`BING_LOGIN_REQUIRED`); `BING_SITE_VERIFICATION`, `INDEXNOW_ENABLED`, & `INDEXNOW_KEY` unset locally | Connect Bing Webmaster Tools via GSC import or verification key, enable IndexNow submission hook, & capture Bing impressions/Copilot grounding citations | **`Unavailable` (`BING_LOGIN_REQUIRED`)** |
| **24-Prompt AI Visibility Suite** | `0/24` run (`NOT TESTED` in Batch 4B.1–4B.3) | Run full clean/logged-out sweep across Google AI Mode, ChatGPT Search, Gemini, Perplexity, & Bing Copilot post-deployment | **`NOT TESTED`** |
