# PIXELCRAFT AI — CONSOLIDATED P2 + P3 RELEASE AUDIT

**Date:** December 12, 2026  
**Branch:** `feature/task-8-1-1-p0-recovery`  
**Base HEAD Commit:** `e7678af` (`e7678afbcdfcaf6e5c366a50a6e8978a482025f3`)  
**Scope:** Combined READ-ONLY release audit of:
- **P2 Batch 1:** Security & Correctness
- **P2 Batch 2:** Backend Reliability & API Hardening
- **P2 Batch 3:** Performance, Core Web Vitals & Resource Optimization
- **P3 Batch 1:** Canonical Domain Recovery & Indexing Consistency

---

## Verdict: **READY FOR STAGING**

**(Conditional on strictly staging the 62 approved code, asset, and test files listed in Section 6 and excluding `data/telemetry_fallback.json` and the 13 `TASK_*.md` internal reports.)**

All **17 executed regression, security, SEO, and browser suites passed with zero failures** cleanly after all code/asset changes, zero P0 release blockers were found, and zero staged/committed/deployed mutations occurred during this read-only audit. Non-blocking security nuances, unverified local binaries (`ffmpeg` / `GROQ_API_KEY`), and post-deploy verification requirements are documented transparently below.

---

## 1. Git Inspection

Inspected prior to report creation (`git status --porcelain=v1`, `git diff --stat`, `git log -5`):

- **Current Branch:** `feature/task-8-1-1-p0-recovery`
- **Current HEAD:** `e7678af` (`release(p0+p1): recover public tool access, harden SSRF/scanner security, and ship SEO improvements`)
- **Staged Files:** `0`
- **Modified Tracked Files (Unstaged):** `55` (`54` application/asset/HTML changes + `1` local runtime file `data/telemetry_fallback.json`), `+1,704 / -768` text insertions/deletions across text diffs plus optimized `public/logo.jpg` and `public/og-image.png`. Note Git CRLF warning on `public/login.html` (`LF will be replaced by CRLF...`).
- **Untracked Files:** `20` prior to creating this report (`21` total once `TASK_10_2_P2_P3_CONSOLIDATED_RELEASE_AUDIT.md` is included):
  - `4` required application/vendor assets (`public/js/vendor/exif-reader.js`, `public/logo.png`, `public/logo.webp`, `public/og-image.jpg`)
  - `4` new automated regression suites (`test_task9_batch1_p1.js`, `test_task9_batch2_reliability.js`, `test_task9_batch3_perf.js`, `test_task10_batch1_domain.js`)
  - `13` engineering audit/report documents (`TASK_8_0_*` ×7, `TASK_8_1_1_*`, `TASK_9_0_*` ×2, `TASK_10_0_*`, `TASK_10_1_*`, `TASK_10_2_*`)

---

## 2. Full Code Review

### A. Backend & Mixed P2/P3 File: `server.js` (`898` lines changed)
Reviewed complete `git diff -- server.js` (`1,305` diff lines):

1. **P3 Batch 1 — Canonical Redirect Middleware (`L39-92`) & Blog Route (`L5047-5051`):**
   - Fixed target origin (`CANONICAL_PUBLIC_ORIGIN = 'https://pixelcraftaitools.com'`); never reflects untrusted `Host` or `X-Forwarded-Host`.
   - Single-hop `301` only when `(NODE_ENV === 'production' || RENDER) && IS_PULL_REQUEST !== 'true'` and method is `GET`/`HEAD`, excluding `/api/health` and `/api/health/ready`, matching exact `pixelcraft-ai-94y5.onrender.com`, case-normalized `www.pixelcraftaitools.com`, or plaintext `pixelcraftaitools.com`.
   - `buildCanonicalRedirectTarget(req)` strips CR/LF and collapses `^\/{2,}` to `/`, neutralizing scheme-relative open redirects (`//evil.example`).
   - `app.get(['/blog.html', '/blog', '/blog/'], ...)` preserves query strings in `301 -> /blog/index.html`.
   - Compatible with `localhost`, development mode, PR previews, `POST` APIs, and Render health checks.

2. **P2 Batch 2 — Health, Error Handling, Pre-Multer Limiting & Memory Safety:**
   - `GET /api/health` and `GET /api/health/ready` (`L162-194` diff): Expose only `{ ok, live, ready, status, persistenceMode, checks: { app, database }, uptimeSeconds, timestamp }` — zero secrets, URIs, or file paths. Returns `503` on `/ready` when configured MongoDB is disconnected; `200` (`local-fallback`) when DB URI is absent.
   - `createIpWindowLimiter()`, `createUploadMiddleware()`, `registerOrphanDirSweep()` (`30m` interval `.unref()` cleanup on `captionUploadDir`, `wctseUploadDir`, `avrUploadDir`), `unlinkQuietly()`, `streamVideoAndCleanup()`, `sanitizeVideoEngineError()`.
   - Pre-Multer IP rate limiting enforced BEFORE disk writes on `/api/dub-media` (`10/15m`), `/api/tools/transcribe-media` & `/api/tools/burn-subtitles` (`limitPublicCaptionAi`), `/api/upload-pdf` (`15/10m`), `/api/tools/forensic-sanitize` (`20/10m`), `/api/tools/verify-seal` (`30/10m`), and all 8 `/api/tools/wctse/*` & `/api/tools/avr-shield/*` endpoints (`15/15m`, gated via `enforceToolPolicyMiddleware` mapped to `audio-steganography`).
   - `/api/upload-pdf`: Enforces `.pdf` MIME/ext filter + 50 MB limit + `hasValidPdfMagicHeader()` (`%PDF-`) + 0-byte rejection + disk cleanup on reject.
   - `/api/tools/forensic-sanitize`: Replaced full-buffer `.toString('hex')` copy with `detectTrailingPayloadAfterEof()` using native `Buffer.lastIndexOf()`. Preserves `sharp(buffer)` re-encoding and fail-closed HTTP `422` behavior.
   - Unmatched `/api/*` JSON `404` handler (`L5249-5254`), centralized 4-argument Express JSON error handler (`L5257-5322`), and `unhandledRejection` guard (`L5324-5329`).

3. **P2 Batch 1 — AI Dubbing Async & Validation (`L1660-1915`):**
   - Replaced blocking `execSync` with async `execFileAsync` (`runFfmpegAsync`), 0-byte guard, strict 20 MB upload cap, target language validation, `GROQ_API_KEY` explicit HTTP `503` check, and `fetchJsonWithTimeout` (`AbortController` timeouts: 45s transcription, 30s translation), plus `mediaMime` returned cleanly on MP3/MP4 responses.

### B. Security Engine & Frontend Assets
- **`utils/phishingIntelEngine.js` (`21` lines changed):** Preserves `riskScore === 0` (`suggestedRiskScore 0`) when `verifiedSafeLock` holds with zero blocklist/homograph/open-redirect triggers, preventing Gemini from inflating `VERIFIED_SAFE` scores on trusted URLs (e.g., `accounts.google.com`).
- **`public/js/phishing-forensics.js` (`48` lines changed):** Adds 45s/60s `AbortController` fetch timeouts, client-side 15-URL batch cap, safe `JSON` fallback parsing on non-OK HTTP responses, deferred (`1500ms`) Blob URL revocation on JSON/CSV export, and `FileReader`/`Image` `onerror` notifications (alongside prior TLS output XSS escaping).
- **`public/js/utils.js` (`73` lines changed):** Request deduplication & 5s cache window in `fetchUserSession()` (plus `force: true` on Settings Drawer, bfcache `pageshow`, and >15s tab `visibilitychange` — cuts initial load `/api/auth/status` calls to 1 without breaking dynamic Control Room updates), deferred Blob URL revocation in `downloadFile()`, and guaranteed cleanup in `fileToImage()`.
- **`public/css/style.css` (`6` lines changed):** Adds calibrated fallback font families (`"Inter Fallback"`, `"Outfit Fallback"`) and `min-width: 96px` on `.nav-logo` / auth buttons to curb typography CLS.
- **`public/sw.js` (`5` lines changed):** Bumps cache to `pixelcraft-ai-cache-v10`, caches `/js/vendor/exif-reader.js`, `/logo.webp`, `/logo.png`.

### C. Image Binary Optimization & HTML Pages (`50` HTML files + `5` image binaries)
- **Verified Image Formats & Dimensions (`sharp` inspection):**
  - `public/logo.jpg`: **2,202,137 -> 19,121 bytes** (`jpeg`, `512x512`)
  - `public/logo.png` *(new)*: **11,454 bytes** (`png`, `192x192`) — favicon / JSON-LD `ImageObject`
  - `public/logo.webp` *(new)*: **3,622 bytes** (`webp`, `192x192`) — navbar/footer UI with explicit `width`/`height`
  - `public/og-image.jpg` *(new)*: **63,893 bytes** (`jpeg`, `1200x630`) — matches `og:image:type="image/jpeg"` (`1200x630`)
  - `public/og-image.png`: **504,482 -> 300,176 bytes** (`png`, `1200x630`)
- **Non-blocking Fonts & Layout Shift (`public/index.html`, `public/hub.html`, `public/login.html`, `public/offline.html`, blog, legal, and tools):** Uses `media="print" onload="this.media='all'"` + `<noscript>`, homepage `@font-face` metric overrides + `.hero-left` (`min-height: 410px`) + `#hero-sandbox-window` (`min-height: 440px`) + GPU-composited `transform: translateX(...)` scan beam.
- **Tool Functional & Privacy Fixes:**
  - `ai-dubbing.html`: Aligned client size limit to `20MB` (matching backend & FAQs), added busy lock, `AbortController`, DOM `<video>`/`<audio>` construction using `data.mediaMime` so audio-fallback renders playable `<audio>` + `.mp3` download.
  - `pdf-to-link.html`: Replaced `api.qrserver.com` external call with offline local `../js/vendor/qr-code-styling.js`, accepted `.pdf` extensions with empty MIME, added 0-byte guard, async `navigator.clipboard`, FAQ/doc parity, and tracked Blob revocation.
  - `forensic-sanitizer.html`: Removed aggressive Service Worker unregistration loop, neutralized potential Stored-EXIF XSS in threat list via `textContent` DOM nodes, added fetch timeout & verify busy lock.
  - `images-to-pdf.html`: Preserved transparent PNG/WebP alpha (`'PNG'` vs black `'JPEG'`), deferred Sortable/jsPDF with safe initialization, added 0-byte/image error handling and Blob URL cleanup.
  - `image-compressor.html`, `color-palette.html`, `exif-viewer.html`, `smart-resize.html`, `digital-fingerprint-wiper.html`, `audio-steganography.html`, `advanced-decoy.html`, `qr-generator.html`: Verified async `compressToTargetBytes()` race fix, opaque white PNG palette export + single-click copy, local `vendor/exif-reader.js` offline fallback, bundled `vendor/jszip.min.js` in Smart Resize, toast replacement for blocking `alert()`, legal-checkbox validation/focus, and object URL lifecycle cleanup.
- **Asset Reference Integrity Check:** `0` remaining references to `og-image.png`, `api.qrserver.com`, or unintended `onrender.com` across `public/` & `views/`. Static HTML asset scanner confirmed `0` broken local scripts/stylesheets/images (the 2 `hero-banner.jpg` matches in `format-converter.html` and `mastering-lossless-image-compression-for-web.html` are HTML-escaped `<picture>` code examples). **Minor consistency note:** `utils/pdfErrorPage.js` (`L262`, `L1417`, `L1727`) still references `/logo.jpg?v=5`, which remains valid because `public/logo.jpg` exists as an optimized 19 KB JPEG.
- **`public/blog.html` (`1` line removed):** Removed duplicate `<link rel="canonical" ...>` tag from the `noindex, follow` redirect stub (`0` duplicate canonicals sitewide).

---

## 3. Untracked Files Classification (`21` Total on Disk)

| File | Category | Action for Staging |
|---|---|---|
| `public/js/vendor/exif-reader.js` (131,188 B) | Required application asset (local EXIF vendor fallback + SW v10) | **INCLUDE (Stage)** |
| `public/logo.png` (11,454 B) | Required application asset (192x192 PNG favicon + JSON-LD logo + SW v10) | **INCLUDE (Stage)** |
| `public/logo.webp` (3,622 B) | Required application asset (192x192 WebP UI logo + SW v10) | **INCLUDE (Stage)** |
| `public/og-image.jpg` (63,893 B) | Required application asset (1200x630 JPEG Open Graph / Twitter card) | **INCLUDE (Stage)** |
| `test_task9_batch1_p1.js` (66,064 B) | Required regression test (Batch 1 P1 + live Gemini score + CDP) | **INCLUDE (Stage)** |
| `test_task9_batch2_reliability.js` (39,466 B) | Required regression test (Batch 2 health/Multer/rate limits/Forensic) | **INCLUDE (Stage)** |
| `test_task9_batch3_perf.js` (31,363 B) | Required regression test (Batch 3 CWV/CLS/auth dedup/offline vendor) | **INCLUDE (Stage)** |
| `test_task10_batch1_domain.js` (19,509 B) | Required regression test (P3 Batch 1 Render/www 301s & sitemap parity) | **INCLUDE (Stage)** |
| `TASK_8_0_AI_CRAWLER_ACCESSIBILITY_MATRIX.md` | Documentation / internal audit report (pre-existing excluded pattern) | **EXCLUDE (Preserve locally)** |
| `TASK_8_0_AI_SEARCH_GEO_MASTER_AUDIT.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_8_0_AI_VISIBILITY_MEASUREMENT_PLAN.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_8_0_BRAND_AND_SOCIAL_AUTHORITY_AUDIT.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_8_0_COMPETITOR_AND_MARKET_RESEARCH.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_8_0_IMPLEMENTATION_ROADMAP.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_8_0_TOOL_AND_CONTENT_GEO_AUDIT.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_8_1_1_P0_PRODUCTION_RECOVERY_REPORT.md` | Documentation / internal audit report | **EXCLUDE (Preserve locally)** |
| `TASK_9_0_P2_PRODUCT_QUALITY_AUDIT.md` | Documentation / internal report | **EXCLUDE (Preserve locally)** |
| `TASK_9_0_P2_BATCH_3_PERFORMANCE_REPORT.md` | Documentation / internal report | **EXCLUDE (Preserve locally)** |
| `TASK_10_0_P3_GLOBAL_DISCOVERABILITY_AUDIT.md` | Documentation / internal report | **EXCLUDE (Preserve locally)** |
| `TASK_10_1_P3_BATCH_1_DOMAIN_RECOVERY_REPORT.md` | Documentation / internal report | **EXCLUDE (Preserve locally)** |
| `TASK_10_2_P2_P3_CONSOLIDATED_RELEASE_AUDIT.md` | Documentation / this release audit report | **EXCLUDE (Preserve locally)** |

Zero temporary/junk files exist among untracked entries.

---

## 4. Regression Testing Results

All suites below executed freshly after all edits (`0` failures across all `17` completed commands; `1` standalone suite marked `BLOCKED` honestly):

| Command | Scope | Outcome |
|---|---|---|
| `node test_task10_batch1_domain.js` | Render 301s, single-hop WWW/HTTP, open-redirect guards, health & POST APIs, preview/dev isolation, blog redirect, 42-URL sitemap parity | **PASS (20/20)** |
| `node test_task9_batch1_p1.js` | Live Gemini `VERIFIED_SAFE` score, async FFmpeg, PDF/Dubbing validation, rate limits, CDP checks across tools | **PASS (22/22)** |
| `node test_task9_batch2_reliability.js` | `/api/health` & `/ready`, Multer JSON & 4-arg error middleware, pre-Multer rate limits, 24MB `Buffer.lastIndexOf`, WCTSE/AVR gating | **PASS (14/14)** |
| `node test_task9_batch3_perf.js` | Optimized images, SW v10, Desktop+Mobile `CLS <= 0.02`, auth dedup, 16-tool browser smoke, offline JSZip & ExifReader | **PASS (9/9)** |
| `node test_task8_1_1_p0_recovery.js` | P0 public access, `.bak` 404 blocking, Consent Mode v2 (Headless Chrome), all 16 tools browser & functional logic, trust claims | **PASS (45/45)** |
| `node test_phishing_forensics_v4.js` | AEGIS-URL v4.0, IPv4/IPv6/mapped/compressed/expanded/DNS rebinding, RDAP redirects, rate/batch limits, TLS XSS | **PASS (104/104)** |
| `node test_phase6_security.js` | Deploy path blocking, OAuth open redirect, SSRF, AI rate limits, no-store headers, HMAC seal, cookie security | **PASS (7/7)** |
| `node test_admin_hardening.js` | Timing-safe admin key, 5-attempt lockout, CSRF/origin validation, path traversal, schema & view leakage | **PASS (7/7)** |
| `node test_controlroom_v2.js` | 16-tool registry, telemetry sanitizer, proxy IP extractor, admin auth, live radar, maintenance 503, IP masking, DNT/GPC | **PASS (15/15)** |
| `node test_privacy_compliance.js` | `docs/privacy-data-inventory.md` & tool/legal disclosure parity | **PASS (12/12)** |
| `node test_retention_suite.js` | 24h PDF purge, 180-day TrapLog TTL & legalHold exemption, session config | **PASS (8/8)** |
| `node test_contact_and_typo.js` | Contact form email typo intelligence & Turnstile localhost guard | **PASS (12/12)** |
| `python scripts/verify_all_seo.py` | Titles (<=60), descriptions (<=160), duplicates, H1-H4 hierarchy, `/download-app.html` links, image `alt`s across 46 pages | **PASS (`EXIT_SEO=0`)** |
| `python scripts/verify_all_tools.py` | Guide word counts, guide sections & footers across all 16 tools | **PASS (`16/16`, `EXIT_TOOLS=0`)** |
| `python scripts/verify_indexing_technical_issues.py` | 42 sitemap URLs vs 46 public HTML files, duplicate canonicals (`0`), `/index.html` links (`0`) | **PASS (`EXIT_IDX=0`)** |
| `python scripts/verify_task6_3_7.py` | Tool metadata, H1 & FAQ Schema parity across 15 tools | **PASS (`EXIT_637=0`)** |
| `python scripts/check_broken_links.py` | Script exits `0` (`EXIT_LINKS=0`); prints `116` false-positive relative path hits on root `/blog/index.html`, `/auth/google` Express routes, and `3` JS-populated `href="#"` placeholders (verified `0` real broken static assets) | **PASS with false-positive parser caveats** |
| `node test_ssrf_and_prod.js` | Standalone check targeting independently started `http://localhost:8080` + live `https://google.com` lookup | **BLOCKED (Requires external server on `:8080` + live internet DNS; SSRF/headers already covered in isolated runs above)** |

---

## 5. Previously Known Limitations & Technical Findings

Verified honestly against current workspace state and code:

1. **FFmpeg & `GROQ_API_KEY` Not Verified Locally (Blocked Live Dubbing / Burn-In E2E):**
   - Local environment check confirmed `FFMPEG=MISSING` in Windows `PATH` and `GROQ_API_KEY=MISSING` in `.env` (`GEMINI_API_KEY=SET`).
   - Additionally, `render.yaml` (`runtime: node`, `buildCommand: npm install`) lists `MONGO_URI`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and `SEAL_SECRET`, but does not provision `ffmpeg` or declare `GROQ_API_KEY` — verify both are present in Render production environment settings, otherwise `/api/dub-media` returns HTTP `503` (missing key) or audio-only fallback (`ffmpeg` missing).
2. **WCTSE / AVR-SHIELD Full Video Execution Not Verified Locally:**
   - Python `3.13.3` and Python libs (`cv2`, `numpy`, `scipy`) are installed (`WCTSE_AVR_DEPS=FOUND`), whereas full video encode/transcode requires `ffmpeg` (`MISSING` locally). Authentication, tool-policy gating (`audio-steganography`), `15/15m` pre-Multer rate limiting, upload size/format validation, and temp stream cleanup all passed.
3. **Standalone `test_ssrf_and_prod.js` Requires External `:8080` Server & Live DNS:**
   - Not runnable standalone without pre-starting a server on `localhost:8080` and querying `https://google.com`. Equivalent SSRF and security-header coverage passed in isolated servers (`test_phishing_forensics_v4.js` `104/104`, `test_phase6_security.js` `7/7`).
4. **Forensic Sanitizer Fake-EOF Marker Blind Spot (`server.js:4172-4198`):**
   - `detectTrailingPayloadAfterEof()` uses `buffer.lastIndexOf(JPEG_EOF_BYTES)` / `buffer.lastIndexOf(PNG_IEND_BYTES)`. An attacker appending a hidden payload followed by a second fake `0xFFD9` or `IEND` chunk evades the informational `"Malware/Steganography: Found"` diagnostic alert (reported as `"Clean"`). **Sanitized downloaded output remains safe** because `sharp(buffer)` (`L4294-4322`) re-encodes raw pixel buffers into a fresh PNG container, stripping all trailing bytes.
5. **Client IP Extraction on Multi-Proxy / Direct Render Hits (`utils/telemetryStore.js:151-188` vs `server.js:37`):**
   - `server.js:37` sets `app.set('trust proxy', 'loopback, linklocal, uniquelocal')`, yet `getRateLimitClientIp()` delegates to `telemetryStore.extractClientIp(req)`. When behind private/loopback proxy hops, `extractClientIp()` trusts `cf-connecting-ip` / `true-client-ip` first, or falls back to the **left-most** non-private IP in `x-forwarded-for`. Behind Cloudflare edge this resolves cleanly via `cf-connecting-ip`; however, direct hits reaching Render bypassing Cloudflare (such as `POST` APIs on `onrender.com`) could spoof `CF-Connecting-IP` or left-most `X-Forwarded-For` to bypass per-IP rate limits. *(Pre-existing behavior; non-blocking for staging, recommended for post-release hardening to rely on Express right-most trusted `req.ip` when Cloudflare headers aren't authenticated.)*
6. **Global `unhandledRejection` Recovery (`server.js:5324-5329`):**
   - Logs only `reason.message` without `reason.stack` and prevents Node v24 termination on unhandled rejections without toggling readiness state. Non-blocking, though logging full stacks is advisable in a future cleanup.
7. **Post-`/api/upload-pdf` Link Host Construction (`server.js:3641`):**
   - Uses `${req.protocol}://${req.get('host')}/p/${shortId}`. Safe for same-origin `pixelcraftaitools.com` usage; if a direct `POST` hits `pixelcraft-ai-94y5.onrender.com`, the returned link uses that host (though opening `GET /p/:id` on `onrender.com` immediately `301`-redirects to `https://pixelcraftaitools.com/p/:id`).
8. **SEO & Live Indexing Warnings:**
   - `verify_all_seo.py`, `verify_all_tools.py`, and `verify_indexing_technical_issues.py` report `0` errors (`0` duplicate canonicals).
   - Live `https://pixelcraft-ai-94y5.onrender.com/` continues serving HTTP `200 OK` in production until these local P2 + P3 Batch 1 changes are committed, pushed, and deployed.
   - `scripts/check_broken_links.py` emits false positives on root-relative `/blog/index.html` and Express routes (`/auth/google`) due to `os.path.join` behavior.

---

## 6. Final File-by-File Staging Proposal

### A. Stage — Modified Tracked Application, Asset & HTML Files (`54` files)

**Backend & Engine (`2`):**
- `server.js` *(Mixed P2 Batch 1, P2 Batch 2 & P3 Batch 1 — reviewed in full)*
- `utils/phishingIntelEngine.js` *(P2 Batch 1)*

**Frontend Scripts, Styles, Service Worker & Binary Images (`6`):**
- `public/js/phishing-forensics.js`
- `public/js/utils.js`
- `public/css/style.css`
- `public/sw.js`
- `public/logo.jpg`
- `public/og-image.png`

**Core / Stub / Legal HTML Pages (`14`):**
- `public/index.html` *(P2 Batch 3)*
- `public/blog.html` *(P3 Batch 1 canonical stub fix)*
- `public/hub.html`, `public/login.html`, `public/offline.html` *(P2 Batch 3)*
- `public/about-us.html`, `public/contact-us.html`, `public/cookies-policy.html`, `public/data-practices.html`, `public/disclaimer.html`, `public/download-app.html`, `public/privacy-policy.html`, `public/security-whitepaper.html`, `public/terms-conditions.html` *(P2 Batch 3)*

**Blog Hub & Articles (`16`):**
- `public/blog/index.html`
- `public/blog/ai-voice-dubbing-and-speech-translation.html`
- `public/blog/browser-side-vs-server-side-file-processing.html`
- `public/blog/color-palette-extraction-and-design-systems.html`
- `public/blog/compiling-scanned-images-to-pdf-documents.html`
- `public/blog/complete-guide-to-image-steganography.html`
- `public/blog/exif-metadata-privacy-risks-and-removal.html`
- `public/blog/how-honeypots-and-canary-tokens-detect-breaches.html`
- `public/blog/image-watermarking-and-copyright-protection.html`
- `public/blog/mastering-lossless-image-compression-for-web.html`
- `public/blog/passport-and-exam-photo-resizing-guide.html`
- `public/blog/qr-code-security-quishing-and-malicious-redirects.html`
- `public/blog/securing-pdfs-redaction-metadata-stripping-and-encryption.html`
- `public/blog/the-dangers-of-phishing-and-homograph-attacks.html`
- `public/blog/understanding-ai-prompt-injection-attacks.html`
- `public/blog/what-is-prnu-sensor-fingerprinting.html`

**All 16 Tool Pages (`16`):**
- `public/tools/advanced-decoy.html`
- `public/tools/ai-captions.html`
- `public/tools/ai-dubbing.html`
- `public/tools/audio-steganography.html`
- `public/tools/color-palette.html`
- `public/tools/digital-fingerprint-wiper.html`
- `public/tools/exif-viewer.html`
- `public/tools/forensic-sanitizer.html`
- `public/tools/format-converter.html`
- `public/tools/image-compressor.html`
- `public/tools/images-to-pdf.html`
- `public/tools/pdf-to-link.html`
- `public/tools/phishing-scanner.html`
- `public/tools/qr-generator.html`
- `public/tools/smart-resize.html`
- `public/tools/watermark-adder.html`

### B. Stage — Untracked Required Assets & Regression Suites (`8` files)
- `public/js/vendor/exif-reader.js`
- `public/logo.png`
- `public/logo.webp`
- `public/og-image.jpg`
- `test_task9_batch1_p1.js`
- `test_task9_batch2_reliability.js`
- `test_task9_batch3_perf.js`
- `test_task10_batch1_domain.js`

**Total Proposed Stage Set:** **`62` files** (`54` modified tracked + `8` new untracked assets & test suites).

### C. Exclude from Staging (`14` files — Preserve Locally Untouched)
- **`1` Local Runtime State File:** `data/telemetry_fallback.json` *(40 localhost test records)*
- **`13` Engineering / Audit Reports:**
  - `TASK_8_0_AI_CRAWLER_ACCESSIBILITY_MATRIX.md`
  - `TASK_8_0_AI_SEARCH_GEO_MASTER_AUDIT.md`
  - `TASK_8_0_AI_VISIBILITY_MEASUREMENT_PLAN.md`
  - `TASK_8_0_BRAND_AND_SOCIAL_AUTHORITY_AUDIT.md`
  - `TASK_8_0_COMPETITOR_AND_MARKET_RESEARCH.md`
  - `TASK_8_0_IMPLEMENTATION_ROADMAP.md`
  - `TASK_8_0_TOOL_AND_CONTENT_GEO_AUDIT.md`
  - `TASK_8_1_1_P0_PRODUCTION_RECOVERY_REPORT.md`
  - `TASK_9_0_P2_PRODUCT_QUALITY_AUDIT.md`
  - `TASK_9_0_P2_BATCH_3_PERFORMANCE_REPORT.md`
  - `TASK_10_0_P3_GLOBAL_DISCOVERABILITY_AUDIT.md`
  - `TASK_10_1_P3_BATCH_1_DOMAIN_RECOVERY_REPORT.md`
  - `TASK_10_2_P2_P3_CONSOLIDATED_RELEASE_AUDIT.md`

*(Arithmetic check: `54 + 1 = 55` modified tracked files; `8 + 13 = 21` untracked files on disk including this report.)*

### D. Post-Deploy Verification Checklist & Recommended Pre-Deploy Dashboard Check
- Before promoting to Render live traffic, confirm `GROQ_API_KEY`, `GEMINI_API_KEY`, and `ffmpeg` availability in Render Dashboard / production container if AI Dubbing or video steganography execution is expected live.
- Immediately after any future approved deployment, run the live `curl` checks documented in `TASK_10_1_P3_BATCH_1_DOMAIN_RECOVERY_REPORT.md` Section 13 to confirm `https://pixelcraft-ai-94y5.onrender.com/` returns HTTP `301 -> https://pixelcraftaitools.com/`, `https://pixelcraftaitools.com/api/health` returns `200`, and `/blog.html` -> `301 /blog/index.html`.

---

**Final Verdict:** **READY FOR STAGING** — waiting for explicit user approval before running any `git add`, commit, merge, or deployment action.
