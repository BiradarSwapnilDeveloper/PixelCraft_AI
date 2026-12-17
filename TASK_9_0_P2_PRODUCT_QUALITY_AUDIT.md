# PIXELCRAFT AI — TASK 9.0: P2 PRODUCT QUALITY & EVIDENCE AUDIT REPORT

**Date:** 2026-12-10  
**Audit Stage:** Phases A–E (Read-Only Inspection, Functional Testing, Performance Benchmarking & Security Regression) Complete  
**Execution Gate Status:** **AWAITING USER APPROVAL FOR PHASE F** — Zero application, configuration, or database files modified during audit.  
**Production Target:** https://pixelcraftaitools.com/ (`origin/main` at `e7678af`)

---

## 1. Executive Summary

This evidence-based P2 quality, reliability, performance, accessibility, and security audit evaluated the entire **PixelCraft AI** platform—its Node/Express backend (`server.js`), shared client framework (`public/js/utils.js`, `public/css/style.css`, `public/js/cookie-consent.js`), and all **16 production tools**—against an isolated local instance on Node `v24.13.1` and headless Chrome `158.0.8127.108` (`1280×800` Desktop and `375×812` Mobile).

### Key Takeaways
- **Core Access, SEO & P0 Security Baseline Intact:** Standalone P0 recovery (`45/45` PASS), Privacy Compliance (`12/12` PASS), Admin Hardening (`7/7` PASS), Phase 6 Security (`7/7` PASS), Retention (`8/8` PASS), Control Room v2 (`15/15` PASS), Consent Mode v2 (`8/8` PASS), GA4 Analytics (`10/10` PASS), Contact Intelligence (`12/12` PASS), and all four Python SEO/tool verification suites passed with exit code `0`. Anonymous public access to all 16 tools and `.bak` 404 blocking are verified intact.
- **No P0 Production Security Outages Found, but 1 Stored-EXIF DOM XSS & 11 High-Impact P1 Reliability/Functional Bugs Verified:**
  1. **P1 Stored-EXIF XSS in Forensic Sanitizer UI (`public/tools/forensic-sanitizer.html:671`):** Raw EXIF `Model` tag text (`t.alert` from `server.js:3982`) is interpolated unescaped into `item.innerHTML`.
  2. **P1 Wrong API Key Guard in AI Dubbing (`server.js:1532-1534, 1575`):** `/api/dub-media` requires `GEMINI_API_KEY` at entry even though all runtime dubbing calls use `GROQ_API_KEY` + Google TTS, while missing `fileFilter`, IP rate limits, `fetch` timeouts, and non-blocking FFmpeg (`execSync` blocks the Node event loop). Client UI (`public/tools/ai-dubbing.html:427, 463, 474, 506`) also advertises `50MB` vs server `20MB`, assumes JSON on `413`/`502`, and hardcodes original MIME/extension even when MP3 audio fallback is returned.
  3. **P1 Missing PDF Content Validation & Rate Limits (`server.js:3409-3423`) + Privacy Leakage (`public/tools/pdf-to-link.html:723`):** `/api/upload-pdf` returned `HTTP 200` on both a `0`-byte file and HTML `<script>` payloads renamed `.pdf` (verified empirically). Client sends the minted private short link to external `api.qrserver.com` instead of using bundled local `vendor/qr-code-styling.js`, and strictly checks `file.type === 'application/pdf'`.
  4. **P1 Transparent PNG Alpha Corruption & Top-Level CDN Crash (`public/tools/images-to-pdf.html:493, 724`):** `url.toLowerCase().includes('png')` is always `false` on `blob:` URLs (verified in Chrome), forcing transparent RGBA PNGs into JPEG encoding with solid black backgrounds. Also, top-level `new Sortable(...)` crashes initialization if `cdnjs` fails, and removed/cleared `blob:` URLs are never revoked.
  5. **P1 Race Condition & Leaks in Image Compressor (`public/tools/image-compressor.html:427, 556-625`):** `compressToTargetBytes` uses a fixed `100ms` timeout around async `canvas.toBlob()` (`compress()`) and reads potentially stale bytes, with no duplicate-click guard and unrevoked object URLs.
  6. **P1 Corrupt-Image Crash, Double Copy & Transparent PNG Export Defect (`public/tools/color-palette.html:342-343, 443, 470-482`):** `fileToImage(corruptFile)` rejects uncaught (`0` error toasts displayed in Chrome test), child `Copy` button bubbles to row click firing double copies, and PNG card export draws `#1e293b` text over transparent bottom strip.
  7. **P1 Phishing Scanner Test Mismatch When AI Key Active (`utils/phishingIntelEngine.js:2969`):** When `GEMINI_API_KEY` is active, AI `suggestedRiskScore` (`1`) overrides `verifiedSafeLock` (`0 -> 1`), causing `test_phishing_forensics_v4.js` (`103/104`) to fail strict `score === 0` check on Google OAuth URL (scores `0` cleanly when AI key is absent).
- **Top P2 Performance, Mobile & Accessibility Bottlenecks (Empirically Measured):**
  1. **`public/logo.jpg` is a `2.10 MB` (`2,202,137 B`, `1254×1254` PNG misnamed `.jpg`):** Loaded on **every single page** (`~89%` of total transferred bytes on lightweight tools; total ~`2.36–2.94 MB` per load).
  2. **Homepage Desktop CLS = `0.3048` (`> 0.25` Poor Core Web Vital):** Driven by late webfont layout shifts (`DIV#hero-sandbox-window`, `P.hero-subheadline`, `UL#nav-links` at `t ≈ 6.8s`) plus non-composited `left` animation on `.matrix-scan-beam` (`public/index.html:1053-1056`).
  3. **Slow Render-Blocking External CDNs:** `images-to-pdf.html` (`6,320.6 ms` Load / `5,852 ms` LCP), `smart-resize.html` (`3,591.9 ms` Desktop / `4,158.8 ms` Mobile Load despite local `vendor/jszip.min.js` existing), and `exif-viewer.html` (`2,532.4 ms` Load across 3 CDNs).
  4. **Duplicate `/api/auth/status` Calls (`public/js/utils.js:258, 519, 833`):** Every tool fires `2–3` redundant uncached auth fetches and Homepage fires `2` on load.
  5. **Global Express Error Handling & Monitoring Gap:** Zero `/api/health` route (`HTTP 404`), no global Express 4-argument error handler (Multer/JSON errors return raw HTML instead of JSON), and unawaited `Multer` writes run before rate limiting on `/api/tools/transcribe-media`.
  6. **Accessibility & Mobile Ergonomics:** `0` `:focus-visible` rules and `0` `@media (prefers-reduced-motion)` rules in `public/css/style.css`; `15/16` tools lack `aria-live` status regions; unlabelled inputs (`qr-generator` `13/79`, `exif-viewer` `9/10`, `audio-steganography` `6/7`, `advanced-decoy` `5/5`, `images-to-pdf` `4/4`, etc.); mobile tap targets `< 32px` (`qr-generator` `26`, `phishing-scanner` `9`, `homepage`/`format-converter`/`smart-resize` `6`, `watermark-adder` `5`).

---

## 2. Current Branch and Git Status

Verified via `git rev-parse` and `git status --porcelain`:
- **Active Branch:** `feature/task-8-1-1-p0-recovery`
- **HEAD Commit:** `e7678af` (synchronized with `origin/main` at `e7678af`)
- **Working Tree State (Before & After Phases A–E):**
  - `M data/telemetry_fallback.json` (pre-existing unstaged local runtime file — preserved untouched)
  - `?? TASK_8_0_*.md` (7 pre-existing untracked Task 8.0 audit files — preserved untouched)
  - `?? TASK_8_1_1_P0_PRODUCTION_RECOVERY_REPORT.md` (pre-existing — preserved untouched)
  - *(Note: Four temporary synthetic `.pdf` files created inside `public/uploads/pdf/` during the Phase C `/api/upload-pdf` test were removed immediately after verification; no tracked files or repo directories retain test artifacts.)*

---

## 3. All 16 Tools Audit Results

Environment baseline: All 16 tools execute **without mandatory authentication** (`requireLoginForTools: false`) unless individually configured via Control Room. Total asset weights include shared `utils.js` (`73,803 B`), `style.css` (`61,056 B`), `cookie-consent.js` (`17,071 B`), and `logo.jpg` (`2,202,137 B`).

| # | Tool Name & Route | Architecture | Input Formats | Output Formats | Documented / Enforced Limits | External APIs | Privacy Behaviour | Top Verified Defects / Limitations |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Image Compressor** `/tools/image-compressor.html` | 100% Client-Side (HTML5 Canvas + `toBlob` binary search) | PNG, JPG, WebP, browser-decodable images | JPG, WebP, PNG | Tab RAM / browser canvas limits; ~25–50KB target presets | None | Zero bytes uploaded | **P1:** `compressToTargetBytes` uses fixed `setTimeout(..., 100)` after async `toBlob` (stale size race) + no busy lock (`L556-625`). **P2:** `URL.createObjectURL` never revoked (`L427`, `urlsCreated: 3 / urlRevoked: 0`); `2/2` inputs unlabelled. |
| 2 | **Format Converter** `/tools/format-converter.html` | 100% Client-Side (HTML5 Canvas) | PNG, JPG, WebP, browser images | JPG, PNG, WebP, AVIF (browser-dependent) | Browser canvas limits | None | Zero bytes uploaded | **P2:** Synchronous double `toDataURL` + `atob` encoding (`L442, L466`); no browser support check when AVIF `toDataURL('image/avif')` silently falls back to PNG; `fileToImage` leaks `blob:` URL (`1/0`). |
| 3 | **QR Generator** `/tools/qr-generator.html` | 100% Client-Side (`qr-code-styling.js`, `jsQR.min.js`, `jszip.min.js`, Web Crypto AES-GCM-256, GIF89a) | 14 structured types, images/camera for scan, batch text lines (`<= 100`) | PNG (1024–4096px, A4 sheet), SVG, GIF, MP4/WebM, ZIP | Up to 100 batch items | Optional Google Fonts only | Zero QR payload uploaded (Scheduled pass fetches `HEAD /` clock only) | **P1/P2:** Largest HTML (`361.5 KB` / `192.5 KB` inline JS); `auditDecodedPayload` `HEAD /` lacks fetch timeout (`L5220`); batch preview/ZIP lack duplicate-click lock & leak CPU (`L5384-5433`); `26` mobile tap targets `<32px`; `13/79` inputs unlabelled; `decodeImageBlob` lacks `onerror` (`L5304`). |
| 4 | **Smart Resize** `/tools/smart-resize.html` | 100% Client-Side (Canvas + CDN JSZip/FileSaver) | JPG, PNG, WebP | PNG cards or `.ZIP` (`24` social/passport presets + custom px/cm/KB) | Browser canvas limits | `cdn.jsdelivr.net` (JSZip & FileSaver) | Zero bytes uploaded | **P2:** `3,591.9 ms` Desktop / `4,158.8 ms` Mobile load blocked by `cdn.jsdelivr.net`; ignores local `vendor/jszip.min.js`; `renderCards` + `btn-download-all` run 24 synchronous renders with no busy guard (`L461-520`); `6` mobile tap targets `<32px`. |
| 5 | **Images to PDF** `/tools/images-to-pdf.html` | 100% Client-Side (`jsPDF` + `SortableJS` via `cdnjs`) | JPG, PNG, WebP (multi-file) | Multi-page `.pdf` (A4/Letter/Auto + optional user password if supported by jsPDF build) | Browser RAM | `cdnjs.cloudflare.com` (blocking `<head>` scripts) | Zero bytes uploaded | **P1:** `url.toLowerCase().includes('png')` is always `false` on `blob:` URLs (`L724`), forcing transparent PNGs into JPEG black backgrounds! **P1:** Top-level `new Sortable(...)` crashes script if CDN fails (`L493`). **P2:** Worst Desktop load (`6,320.6 ms`, LCP `5,852 ms`); double drop listener (`setupDragDrop` + custom); `blob:` URLs never revoked on remove/clear; `4/4` inputs unlabelled. |
| 6 | **EXIF Viewer** `/tools/exif-viewer.html` | 100% Client-Side (`exifr` ESM, `ExifReader`, `piexifjs`, `Leaflet`, `exif-forensics.js`) | JPEG, PNG, WebP, HEIC/TIFF (partial via parsers) | JSON dossier, CSV tags, ELA PNG, recovered JPEG thumb, Motion MP4, sanitized IMG | Browser RAM | `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `unpkg.com` | Local analysis; user-initiated external link to `maps.google.com` or Leaflet map tiles | **P1:** Blocking top-level ESM `import` from `cdn.jsdelivr.net` (`L477`) breaks entire tool if CDN fails; `exif-forensics.js` parses `file` twice + `fetch(patched)` dataURL. **P2:** Slow load (`2,532.4 ms`, 17 reqs); `4` unrevoked export `blob:` URLs (`L1312, 1520, 1580, 1744, 1760`); `9/10` inputs unlabelled. |
| 7 | **Phishing Scanner** `/tools/phishing-scanner.html` | Server-Assisted (`server.js:3258-3375`, `utils/phishingIntelEngine.js`) + Client `jsQR.min.js` | URL strings (single <=2048c, batch <=15), QR image upload | Risk dossier JSON, CSV IOCs, Markdown brief, Batch triage table | URL <=2048c; Batch <=15 URLs/req; `20 req/min` default single (`5–120` config); `60/min` batch URLs | Optional Google Gemini (`aiEnabled`), live DNS/RDAP/TLS + SSRF-pinned manual HTTP probe | Sends URLs to backend & optional Gemini when enabled; SSRF-protected | **P1:** AI score jitter (`suggestedRiskScore: 1`) overrides `verifiedSafeLock` (`0->1`) failing `test_phishing_forensics_v4.js` (`L2969`). **P2:** Client `fetch` lacks `AbortController` timeout & checks `res.json()` before `res.ok` (`L639, L801`); `decodeQrFile` lacks `reader.onerror`/`img.onerror` (`L865`); batch UI does not pre-enforce server `15`-URL limit; `9` mobile tap targets `<32px`. |
| 8 | **AI Dubbing** `/tools/ai-dubbing.html` | Server-Assisted (`server.js:1519-1718`) + FFmpeg + Groq + Google TTS | Audio & Video (MP3, WAV, MP4, WebM) | Dubbed MP4 video or MP3 audio + source/translated transcript | **Buggy Mismatch:** Client says `50MB` (`L427`), server multer enforces `20MB` (`L1516`) | **Groq** (`whisper-large-v3`, `qwen/qwen3.8-27b`) + **Google TTS** | Streams media to server RAM/`os.tmpdir()` (`finally` unlinked), forwards audio/text to Groq & Google TTS | **P1:** Checks `GEMINI_API_KEY` instead of `GROQ_API_KEY` (`L1532` vs `1575`); synchronous `execSync` FFmpeg blocks Node event loop (`L1551, 1664`); zero rate limits; `fetch` lacks timeouts (`L1577, 1595`); UI reads `res.json()` before `res.ok` (`L463`) and hardcodes original MIME/ext (`L474, 506`). Client `1/1` unlabelled `<select>`. |
| 9 | **PDF to Link** `/tools/pdf-to-link.html` | Server Storage (`server.js:3409-3585`, `public/uploads/pdf/`) + external QR img | `.pdf` | Public `/p/:id` viewer + `/uploads/pdf/:file` + QR PNG | `50MB` multer limit; `24h` disk retention (hourly sweep; volatile on Render free disk restarts) | **`api.qrserver.com`** (unintended leak of generated URL!) | Anyone with link can view/download for 24h; `noindex, nofollow` headers | **P1 Privacy/Validation:** Sends minted private URL to `api.qrserver.com` (`L723`); server lacks `fileFilter`/`%PDF-` magic bytes & accepts `0`-byte or spoofed HTML `.pdf` with `200 OK`; zero IP upload rate limit; client rejects valid PDFs with blank MIME (`L657`), uses deprecated `execCommand('copy')` (`L743`), fake progress, no `res.ok` check (`L688`). |
| 10 | **Audio Steganography** `/tools/audio-steganography.html` | Hybrid: Client Web Audio LSB/DSSS + AES (`CryptoJS` CDN); Server WCTSE/AVR Python+FFmpeg routes (`L4265-4642`) | WAV/Audio (client) + MP4/MOV/WebM/ZIP (video) | Encrypted `.WAV` / `.MP4` + WhatsApp Armor `.ZIP` + extracted text | Audio RAM-bound; Server WCTSE/AVR `100MB` video cap | `cdnjs.cloudflare.com` (CryptoJS) | Client audio stays local; server video paths process in `tmp/wctse_uploads` & `uploads/avr_shield` | **P2:** `6` `URL.createObjectURL` vs `0` revokes; blocking `alert()` (`L1898`); unlabelled `6/7` inputs; `outline: none` without `:focus-visible`; `2` empty `<a id="btn-download-*">` without `href`/`role="button"`; WCTSE/AVR server routes lack upload rate limit & Multer JSON error wrapper (`server.js:4363+`). |
| 11 | **Watermark Adder** `/tools/watermark-adder.html` | 100% Client-Side (`watermark-engine.js`, local `jszip.min.js`, `qr-code-styling.js`) | JPG, PNG, WebP (multi-image batch) + logo image | PNG, JPEG, WebP + Batch `.ZIP` + Canary Forensic pack + Invisible StegoMark (Haar/DCT-QIM) | Images capped at `<= 5000px` native (`L3247`) to prevent tab OOM; `MAX_CLAIM_BYTES = 26` | None (fonts only if cached/inherited) | Zero bytes uploaded | **P2:** Heavy HTML (`192.5 KB`, `79.1 KB` inline JS + `22.9 KB` inline CSS); `5` mobile tap targets `<32px`; `1` inline image error/stress simulation synchronous CPU spike on high-res images. All `48/48` inputs properly labelled! |
| 12 | **Color Palette** `/tools/color-palette.html` | 100% Client-Side (Canvas median-cut/quantization) | PNG, JPG, WebP, browser images | Interactive HEX/RGB/WCAG rows + exported `color-palette.png` card | Browser RAM | None | Zero bytes uploaded | **P1:** Uncaught `fileToImage` rejection on corrupt files (`L342`, `0` error toast displayed!); double clipboard fire (child `Copy` button bubbles to row click, `L443-445`); PNG export with dark text over transparent bottom strip (`L470-482`); leaks `2` object URLs (`urlsCreated: 2, urlRevoked: 0`). |
| 13 | **Digital Fingerprint Wiper** `/tools/digital-fingerprint-wiper.html` | 100% Client-Side (Canvas + Gaussian Box-Muller noise + `piexifjs`) | JPG, PNG, WebP | Re-encoded PNG (`data:image/png`) | Browser RAM (uncapped canvas pixel loop!) | `cdnjs.cloudflare.com` (`piexifjs`) + Google Fonts | Zero bytes uploaded | **P2:** Silent no-op when `legalCheck` is unchecked & user clicks `btnProcess` (`L730`, verified in Chrome); missing `reader.onerror`/`img.onerror` (`L545`); uncapped pixel loop (`L767`) can freeze tab on `24MP+` DSLR images (`96M+` loop ops); `piexifjs` CDN SPOF (`<head>` blocking). |
| 14 | **Forensic Sanitizer** `/tools/forensic-sanitizer.html` | Server RAM (`server.js:3934-4263`, `Sharp`, `ExifReader`, HMAC-SHA256 dual EXIF+pixel seal) | JPG, PNG, WebP (`<= 50MB` multer) | Sanitized JPEG/PNG base64 + HMAC-SHA256 provenance verification | `50MB` multer limit | None | Processed strictly in server RAM; sealed with HMAC-SHA256 | **P1 XSS:** Unescaped `t.alert` (EXIF `Model` tag) rendered via `innerHTML` (`L671`)! **P1:** Aggressively unregisters ALL origin PWA Service Workers (`L525`)! **P2:** No `fileFilter`/Multer error wrapper/rate limit on server; `buffer.toString('hex')` doubles upload RAM (`L3951`); `fetch` lacks `AbortController` timeout (`L629, 726`); `btnVerify` lacks disabled busy lock (`L704`). |
| 15 | **Advanced Decoy** `/tools/advanced-decoy.html` | 100% Client-Side (Canvas LSB + AES via `CryptoJS` CDN) | PNG, JPEG (images) | Stego carrier PNG (`data:image/png`) + real/decoy plaintext decrypt | Payload capacity bounded by carrier pixel resolution & Lossless vs WhatsApp mode | `cdnjs.cloudflare.com` (`crypto-js`) | Zero bytes uploaded | **P2:** Missing `reader.onerror`/`img.onerror` on file upload (`L620-641`) so corrupt `.png` fails silently; blocks render in `<head>` on `cdnjs`; `5/5` inputs unlabelled; `8/8` buttons lack `type="button"`; `outline: none` without `:focus-visible`. |
| 16 | **AI Captions** `/tools/ai-captions.html` | Hybrid: Client Web Audio/WebCodecs pre-compaction + Server Gemini (`gemini-3.5-*`) & FFmpeg ASS burn-in (`server.js:1782-2030`) + Browser Canvas burn fallback | Audio & Video (MP4, MOV, WebM, MP3, WAV, M4A, OGG) up to `100MB` | `.SRT`, `.VTT`, `.TXT`, `.JSON`, burned-in `.MP4` (server) / `.WebM`/`.MP4` (browser) | `100MB` upload limit (`MAX_MEDIA_SIZE_BYTES`); Gemini inline fast-path `<=10MB` + Files API transient delete | **Google Gemini API** (`store: false` / transient `ai.files.delete()`) | Ephemeral scratch unlinked in `finally` + 30m orphan sweep (`server.js`) | **P2:** `handleCaptionUpload` writes up to `100MB` to `os.tmpdir()` BEFORE `checkPublicAiRateLimit` runs (`L1842+`); excluded from `scripts/verify_task6_3_7.py` checks; `2/17` inputs unlabelled; `outline: none` without `:focus-visible`. (*Positive:* Only tool with `aria-live`, real `XHR` upload progress, abort support, and responsive mobile tabs!) |

---

## 4. Functional Testing Results

Verified using automated Chrome CDP & HTTP probes (`phase_cde_audit.cjs` + `reverify_6_tools_and_cls.cjs` + `test_task8_1_1_p0_recovery.js` + `test_phishing_forensics_v4.js`) with synthetic fixtures in `os.tmpdir()`.

| Tool | Valid Input Result | Empty / Invalid / Corrupt Input | Format / Limit / Edge Case Behaviour | Output Integrity & Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Image Compressor** | Compresses `800×600` PNG (`927ms`); editor opens & updates stats. | Corrupt PNG triggers `.toast.error` cleanly. | **DEFECT:** Fixed `100ms` wait in `compressToTargetBytes` races async `toBlob`; `3` blob URLs created, `0` revoked. | **PASS (with P1 target-KB race)** |
| **Format Converter** | Loads `800×600` PNG & converts cleanly. | Corrupt PNG triggers `.toast.error` cleanly. | Re-encodes synchronously (`toDataURL` twice); lacks AVIF silent-PNG-fallback check; `1` blob URL leaked. | **PASS (with P2 UX/AVIF gaps)** |
| **QR Generator** | Generates live URL canvas QR (`zero console errs`), SVG + Batch ready. | Non-QR image in Scanner renders clean `No valid QR code detected` error. | `decodeImageBlob` lacks `onerror`; timed-pass `HEAD /` lacks timeout; batch ZIP lacks busy lock. | **PASS (with P2 edge-case gaps)** |
| **Smart Resize** | Loads `800×600` JPEG & initializes workspace. | Corrupt PNG triggers `.toast.error` cleanly. | Loads JSZip/FileSaver from external `jsdelivr` (`3.59s` Desktop / `4.16s` Mobile); no busy guard on `ZIP`. | **PASS (with P2 CDN/CPU issues)** |
| **Images to PDF** | Loads `alpha.png` + `sample.png`, `jsPDF` initialized (`2` cards). | Empty click validates cleanly (`Toast`). | **VERIFIED BUG:** `blob:` `img.src` never contains `'png'` (`blobSrcHasPngWord: false`), turning transparent PNGs black in PDF! Zero URL revocations on remove/clear. | **FAIL (Alpha PNG corruption bug)** |
| **EXIF Viewer** | Loads `800×600` JPEG (`844ms` parse), displays exact `800 × 600 px (0.5 MP)`, SHA-256 hash & binary analysis. | Corrupt fallback banner exists, **but** top-level `cdn.jsdelivr.net` ES module `import` breaks page completely offline. | `4` export buttons allocate `URL.createObjectURL` without revoking. | **PASS online / BLOCKED offline** |
| **Phishing Scanner** | Evaluates safe URL (`0` when no Gemini key) & blocks SSRF `[::ffff:169.254.169.254]` (`score: 100` in UI in `<1.1s`). | Empty submit displays error toast cleanly. | **DEFECTS:** `decodeQrFile` fails silently on corrupt image; when `GEMINI_API_KEY` active, Google OAuth scores `1` instead of `0`; client fetch has no timeout. | **PASS_WITH_DEFECTS (`103/104` v4 suite)** |
| **AI Dubbing** | Audio file upload opens workspace UI cleanly. | No-file `POST /api/dub-media` returns `400 No file uploaded`. | **DEFECTS:** Client allows `50MB`, server caps `20MB`; `POST /api/dub-media` fails checking `GEMINI_API_KEY` (`HTTP 500`) instead of `GROQ_API_KEY`; live dubbing **BLOCKED** offline/no Groq key. | **FAIL / PARTIAL (`BLOCKED` external API)** |
| **PDF to Link** | Valid `%PDF-1.4` returns `/p/bf7c00` (`92.6ms`) & `/p/:id` serves HTTP 200; non-PDF rejected client-side. | **CRITICAL DEFECT:** Server accepted `0`-byte `.pdf` (`200 OK`, `14.4ms`) & HTML `<script>` renamed `.pdf` (`200 OK`, `20.4ms`). | **PRIVACY DEFECT:** Verified network request sent `/p/bf7c00` URL externally to `api.qrserver.com`. | **FAIL (Validation & QR leak)** |
| **Audio Steganography** | Encodes `3.0s` WAV with `AuditSecret_90`, opens result card, switches to Decode & decrypts exact string (`10.0s` full UI flow). | Missing password/message shows error toast. | Client allocates `6` object URLs (`0` revoked); falls back to blocking `alert()` on share help; WCTSE/AVR video routes require Python/FFmpeg. | **PASS (audio roundtrip)** |
| **Watermark Adder** | `loadDemoSample()` opens studio (`#result-canvas` width `960`), Forensic Verify decodes Tier cards cleanly. | Missing file toast handled cleanly in upload handler. | Dense controls (`5` `<32px` mobile buttons), heavy HTML (`192.5 KB`), high-res canvas stress test blocks UI thread briefly. | **PASS** |
| **Color Palette** | Extracts dominant RGB/HEX swatches from `800×600` PNG (`#2A82DC`, etc.). | **VERIFIED BUG:** Uploading `corrupt.png` resulted in **`0` error toasts** (uncaught `fileToImage` rejection)! | Clicking child `Copy` triggers double clipboard write; PNG export draws dark text on transparent strip; `2` blob URLs leaked. | **FAIL (Corrupt file error swallowing & double-copy)** |
| **Digital Fingerprint Wiper** | Processes `800×600` PNG when consent checked (`btnDownload` visible `block`, `data:image/png` ready). | **VERIFIED BUG:** Clicking `btnProcess` with unchecked consent = silent no-op (`0` toasts). | Missing `reader.onerror`/`img.onerror` on corrupt upload; uncapped pixel loop (`O(W*H)` Box-Muller) risks freezing tab on huge DSLR photos. | **PASS (with silent-consent UX bug)** |
| **Forensic Sanitizer** | `/api/tools/forensic-sanitize` strips & returns sanitized base64 in `1028ms`; UI shows `btnDownload` (`Clean` threats); corrupt bytes fail closed (`422`); seal roundtrip passes (`T8.1.1`). | Corrupt upload returns HTTP `422` (`10ms`) cleanly. | **DEFECTS:** `t.alert` interpolated raw into `innerHTML` (`L671`); unregisters ALL Service Workers (`L525`); lacks Multer fileFilter/rate-limit/timeouts. | **PASS_WITH_DEFECTS (XSS & SW bug)** |
| **Advanced Decoy** | Encrypts `SecretReal_2026` + `Harmless shopping list` into `800×600` PNG (`Data Embedded Successfully!`, `btn-download` visible); roundtrip decrypt passes in `T8.1.1`. | Wrong file type rejected cleanly; lacks `img.onerror`/`reader.onerror` for broken `.png`. | Top-level CDN script blocks load; unlabelled inputs; zero focus outlines. | **PASS** |
| **AI Captions** | Loads `.wav`, displays filename & `Server FFmpeg MP4` engine pill, fetches `/api/tools/captions-capabilities` (`4.6ms`). | Missing `GEMINI_API_KEY` returns clean `500/503` JSON (`10.1ms`). Full STT & burn-in **PARTIAL / BLOCKED** without Gemini API key in isolated test mode. | Server writes `<=100MB` upload to `os.tmpdir()` BEFORE rate limit check; client SRT/VTT/TXT/JSON helpers & Canvas burn fallback verified in code & `T8.1.1`. | **PASS_PARTIAL (API key external)** |

---

## 5. Performance Benchmark Table

### Test Environment & Methodology
- **Hardware / OS:** `win32 10.0.26200 (x64)` • `13th Gen Intel(R) Core(TM) i5-13420H` (`12` logical cores) • `15.7 GB RAM`
- **Runtime / Browser:** `Node v24.13.1` • `Chrome/158.0.8127.108` (`--headless=new`)
- **Conditions:** Isolated local loopback server (`127.0.0.1`, `NODE_ENV=test`, local JSON persistence, external paid API keys blank). *Note: External CDN resources (`cdnjs`, `jsdelivr`, `unpkg`, `fonts.googleapis.com`) and third-party scripts fetched live over host network; local loopback latency eliminates WAN RTT for first-party assets.*
- **Server Startup Time:** **`5,610.9 ms`** (cold `spawn('node', ['server.js'])` until `/api/auth/status` returns `200`).

### 5.1 Page Load, Core Web Vitals & Mobile Layout Benchmarks

| Page | Desktop DCL (ms) | Desktop Load (ms) | Desktop LCP (ms) | Desktop CLS | Desktop Reqs / Transferred | Heap (MB) | Console / JS Errors | Mobile `375×812` Load / LCP (ms) | Mobile Overflow / Tap Targets `<32px` |
| :--- | ---: | ---: | ---: | ---: | :---: | ---: | :---: | :---: | :---: |
| **Homepage** (`/`) | 2,573.7 | 3,054.0 | 2,444.0 | **0.3048** | 10 / 2,480.2 KB | 0.94 | 0 / 0 | 3,303.2 / 2,664.0 | `0px` / **6** |
| **QR Generator** | 1,293.5 | 1,539.0 | 988.0 | 0.0083 | 13 / **2,943.0 KB** | **4.59** | 0 / 0 | 1,259.6 / 812.0 | `0px` / **26** |
| **Audio Stego** | 1,130.7 | 1,615.7 | 1,184.0 | 0 | 11 / 2,436.8 KB | 1.66 | 0 / 0 | 1,068.4 / 700.0 | `0px` / 1 |
| **Advanced Decoy** | 1,720.4 | 1,824.8 | 1,620.0 | 0 | 11 / 2,427.5 KB | 1.63 | 0 / 0 | 1,128.8 / 892.0 | `0px` / 1 |
| **Fingerprint Wiper** | 1,291.6 | 1,681.8 | 1,648.0 | 0.0102 | 12 / 2,383.4 KB | 1.25 | 0 / 0 | 1,267.0 / 1,084.0 | `0px` / 1 |
| **Forensic Sanitizer** | 369.6 | 730.0 | 376.0 | 0 | 10 / 2,368.6 KB | 1.14 | 0 / 0 | 670.8 / 368.0 | `0px` / 1 |
| **EXIF Viewer** | 2,223.1 | 2,532.4 | 2,168.0 | 0 | **17** / 2,577.2 KB | 2.13 | 0 / 0 | 1,464.7 / 1,020.0 | `0px` / 1 |
| **Phishing Scanner** | 725.9 | 780.6 | 748.0 | 0 | 13 / 2,555.8 KB | 1.77 | 0 / 0 | 647.3 / 584.0 | `0px` / **9** |
| **AI Dubbing** | 503.4 | 641.7 | 236.0 | 0 | 10 / 2,361.7 KB | 1.12 | 0 / 0 | 608.5 / 232.0 | `0px` / 1 |
| **AI Captions** | 429.9 | 591.7 | 464.0 | 0 | 11 / 2,465.3 KB | 1.26 | 0 / 0 | 714.3 / 488.0 | `0px` / 1 |
| **PDF to Link** | 346.3 | 779.4 | 356.0 | 0 | 10 / 2,371.1 KB | 1.11 | 0 / 0 | 730.3 / 312.0 | `0px` / 1 |
| **Images to PDF** | **6,136.5** | **6,320.6** | **5,852.0** | 0 | 12 / 2,473.0 KB | 2.83 | 0 / 0 | **3,538.7** / **3,168.0** | `0px` / 1 |
| **Image Compressor** | 438.8 | 526.0 | 276.0 | 0 | 10 / 2,368.2 KB | 1.14 | 0 / 0 | 661.2 / 212.0 | `0px` / 1 |
| **Format Converter** | 477.4 | 620.3 | 300.0 | 0 | 10 / 2,362.6 KB | 1.12 | 0 / 0 | 632.9 / 336.0 | `0px` / **6** |
| **Smart Resize** | 3,104.6 | **3,591.9** | 372.0 | 0 | 12 / 2,404.8 KB | 1.02 | 0 / 0 | **4,158.8** / 240.0 | `0px` / **6** |
| **Watermark Adder** | 524.1 | 604.1 | 412.0 | 0.0056 | 13 / 2,702.7 KB | 1.32 | 0 / 0 | 1,184.4 / 620.0 | `0px` / **5** |
| **Color Palette** | 209.4 | 645.0 | 216.0 | 0 | 10 / 2,359.6 KB | 1.13 | 0 / 0 | 675.2 / 208.0 | `0px` / 1 |

### 5.2 Measured Backend API Latency & Behaviour

| Endpoint / Scenario | HTTP Status | Latency (ms) | Response Size / Type | Verified Behaviour |
| :--- | :---: | ---: | :--- | :--- |
| `GET /api/auth/status` | `200` | 8.4 | `76 B` JSON | Reports `{ requireLoginForTools: false }` |
| `GET /api/site-config/public` | `200` | 4.1 | `71 B` JSON | Reports active public gating & broadcast |
| `GET /api/tools/captions-capabilities` | `200` | 4.6 | `243 B` JSON | Reports FFmpeg burn-in readiness |
| `GET /api/health` | **`404`** | 14.4 | `149 B` HTML | **Missing route:** returns default Express HTML 404 |
| `POST /api/scan-link` (empty) | `400` | 175.8 | `27 B` JSON | `"URL is required"` |
| `POST /api/scan-link` (`[::ffff:169.254.169.254]`) | `200` | 59.8 | `1,972 B` JSON | SSRF blocked (`riskScore: 100`, `ssrfBlocked: true`) |
| `POST /api/scan-link` (Google Auth URL, no AI key) | `200` | 5,602.0 | `4,207 B` JSON | `VERIFIED_SAFE` (`riskScore: 0`, full DNS/RDAP/TLS probe) |
| `POST /api/scan-link` (`> 2048` chars) | `400` | 16.7 | `57 B` JSON | Cleanly rejected |
| `POST /api/scan-link/batch` (`16` URLs) | `400` | 15.3 | `70 B` JSON | Enforces `15` URL limit |
| `POST /api/upload-pdf` (valid `%PDF-1.4`) | `200` | 92.6 | `56 B` JSON | Returns short URL `/p/<id>` |
| `POST /api/upload-pdf` (HTML `<script>` as `.pdf`) | **`200`** | 20.4 | `56 B` JSON | **Gap:** Accepted invalid HTML file as PDF |
| `POST /api/upload-pdf` (`0`-byte `.pdf`) | **`200`** | 14.4 | `56 B` JSON | **Gap:** Accepted empty 0-byte upload |
| `POST /api/dub-media` (no file) | `400` | 6.5 | `28 B` JSON | `"No file uploaded"` |
| `POST /api/dub-media` (valid WAV, no env keys) | `500` | 15.4 | `59 B` JSON | Wrong key message: `"GEMINI_API_KEY is not configured..."` |
| `POST /api/tools/forensic-sanitize` (800×600 PNG) | `200` | 1,028.0 | `21,323 B` JSON | Sharp re-encode + HMAC-SHA256 seal (`verified` roundtrip confirmed in `T8.1.1`) |
| `POST /api/tools/forensic-sanitize` (corrupt bytes) | `422` | 10.0 | `180 B` JSON | Fail-closed error response |
| `POST /api/tools/transcribe-media` (no env keys) | `500` | 10.1 | `59 B` JSON | Fails cleanly without leaking stack trace |

### 5.3 Top Verified Performance Bottlenecks
1. **Unoptimized `public/logo.jpg` (`2,202,137 B` / `2.15 MB` transferred per load):** Actually a `1254×1254` PNG misnamed `.jpg` served via navbar `<img src="/logo.jpg?v=5">` and `<link rel="icon">` on every single HTML page (~`89%` of total page weight on most tools). *(Note: `public/og-image.png` is also a `504 KB`, `1024×1024` JPEG misnamed `.png`, mismatched with `1200×630` OpenGraph dimensions.)*
2. **Homepage Desktop CLS (`0.3048`):** Caused by `0.2947` + `0.0325` layout shift at `t ≈ 6.8–7.0s` when `fonts.googleapis.com` webfont (`Outfit`/`Inter`) swaps and `DIV#hero-sandbox-window` / `P.hero-subheadline` / `UL#nav-links` reflow, plus infinite non-composited `left` animation on `.matrix-scan-beam` (`public/index.html:1053-1056`).
3. **Synchronous Render-Blocking External CDN Scripts (`11` blocking `<head>` scripts across HTML files):** Noticeably drives `6.32s` load (`5.85s` LCP) on `images-to-pdf.html`, `3.59–4.16s` load on `smart-resize.html` (which ignores already-hosted local `/js/vendor/jszip.min.js`!), and `2.53s` load on `exif-viewer.html`.
4. **Redundant `/api/auth/status` Requests (`public/js/utils.js:258, 519, 833`):** `injectSettingsDrawer()` + `DOMContentLoaded` + immediate tool-route execution trigger `2–3` uncached auth API calls per navigation.
5. **Cold Server Startup Latency (`5,610.9 ms`):** Measured even with local JSON fallback persistence; caused automated startup poll loops under contention (`8s`) to flirt with timeouts.

---

## 6. Security and Privacy Regression Results

| Security / Privacy Control | Verification Method | Result | Evidence |
| :--- | :--- | :---: | :--- |
| **SSRF IPv4 / IPv6 / IPv4-Mapped Blocking** | `test_phishing_forensics_v4.js` + `test_phase6_security.js` + live Chrome/API probe | **PASS** | Loopback (`::1`, `127.0.0.1`, `0177.0.0.1`, `0x7f000001`), mapped IPv6 (`[::ffff:169.254.169.254]`, `[::ffff:a9fe:a9fe]`, `0:0:0:0:0:ffff:7f00:0001`), link-local `fe80::1`, ULAs `fc00::1`, metadata hosts all score `100` (`ssrfBlocked: true`). |
| **DNS Rebinding / TOCTOU & Manual Redirects** | Mocked DNS + `http/https.request` checks (`test_phishing_forensics_v4.js`) | **PASS** | Sockets use pinned validated IP, `agent: false` bypasses `HTTP_PROXY`, redirects revalidate each hop manually (incl. RDAP). |
| **Scanner Endpoint & AI Rate Limiting** | Live HTTP burst (`test_phishing_forensics_v4.js`, `test_phase6_security.js`) | **PASS** | `/api/scan-link`, `/api/scan-link/batch`, and Gemini quota fallback enforce `429 + Retry-After`; batch capped at `15` URLs with concurrency `3`. |
| **TLS Output XSS (`phishing-forensics.js`)** | `test_phishing_forensics_v4.js` | **PASS** | Escapes `tls.authorizationError` and `tls.validFrom`. |
| **Forensic Sanitizer EXIF Alert XSS** | Static inspection (`forensic-sanitizer.html:671`, `server.js:3982`) | **FAIL (P1)** | `t.alert` (containing raw EXIF `Model` string) inserted directly into `innerHTML` without HTML escaping! |
| **PDF Upload Content Validation** | Live API test (`phase_cde_audit.cjs`) | **FAIL (P1)** | `POST /api/upload-pdf` accepted `0`-byte & HTML `<script>` spoofed as `.pdf` (`200 OK`). (`upload-pdf` also lacks rate limiting.) |
| **Backup & Hidden Config File Protection** | HTTP probes + `test_task8_1_1_p0_recovery.js` Suite B | **PASS** | `/tools/qr-generator.html.bak`, `/index.html.pre-retention.bak`, `/.env`, `/.git/config` return `404` + `no-store`. |
| **Public Access & DB Isolation** | `test_task8_1_1_p0_recovery.js` Suite A (`45/45` standalone) | **PASS** | Non-localhost `requireLoginForTools=false` preserved; `RENDER=true` enforces non-localhost policy; non-prod isolates away from remote `MONGO_URI`. |
| **Google Consent Mode v2 & Telemetry Privacy** | `test_cookie_consent_lifecycle.js` (`8/8`) + `T8.1.1` Suite C + `test_controlroom_v2.js` (`15/15`) | **PASS** | GA4/AdSense blocked until explicit Accept; `/24` & `/48` IP masking, DNT/GPC suppression, and zero PII in `test_ga4_events.js` (`10/10`). |
| **Mixed Content (`http://` assets)** | Static scan of `46` HTML files | **PASS** | `0` non-localhost insecure `http://` refs. |
| **PDF-to-Link External QR Privacy Leak** | Headless Chrome Network listener | **FAIL (P1)** | `pdf-to-link.html:723` leaks minted short link to `api.qrserver.com`. |

---

## 7. Frontend Quality Findings

- **Keyboard Accessibility & Focus States (`public/css/style.css` + Tool CSS):** `0` `:focus-visible` rules exist in global `style.css`; `7` tool pages set `outline: none` / `outline: 0` on inputs/buttons without visible keyboard focus indicators (`advanced-decoy`, `ai-captions`, `ai-dubbing`, `audio-steganography`, `images-to-pdf`, `pdf-to-link`, `qr-generator`).
- **Reduced Motion Support:** `0` `@media (prefers-reduced-motion: reduce)` rules across `public/css/style.css` (`61.0 KB`). Continuous animations like `.matrix-scan-beam` run unconditionally.
- **Form Labelling & Interactive Semantics:** Unlabelled inputs/selects/textareas (`<label for>`, nested label, or `aria-label` missing): `qr-generator` (`13/79`), `exif-viewer` (`9/10`), `audio-steganography` (`6/7`), `advanced-decoy` (`5/5`), `images-to-pdf` (`4/4`), `image-compressor` (`2/2`), `phishing-scanner` (`2/5`), `ai-captions` (`2/17`), `ai-dubbing` (`1/1`), `pdf-to-link` (`1/1`), `color-palette` (`1/1`). In `audio-steganography.html` (`x2`) and `pdf-to-link.html` (`x1`), `<a>` download/open triggers are rendered with empty `#` or omitted `href`.
- **Screen Reader Status Announcements (`aria-live`):** Only **`1/16`** tools (`ai-captions.html`) implements `aria-live`; `15/16` rely solely on transient `.toast` elements or silent DOM swaps.
- **Mobile Responsiveness (`375×812` Viewport):** All `17` benchmarked pages had `0px` horizontal overflow on initial load. However, undersized tap targets (`< 32px`) remain on `qr-generator.html` (`26`), `phishing-scanner.html` (`9`), `index.html` (`6`), `format-converter.html` (`6`), `smart-resize.html` (`6`), and `watermark-adder.html` (`5`). Global `--text-light` in `style.css` (`#94a3b8` light / `#64748b` dark) falls below `4.5:1` contrast if applied to body/help text (`--text-muted` `#64748b`/`#94a3b8` is marginal at small font sizes).
- **Missing `<img>` Dimensions:** `65` `<img>` tags across `46` HTML files lack explicit `width`/`height` attributes.
- **Aggressive SW Unregistration (`forensic-sanitizer.html:525-531`):** Unregisters ALL origin PWA Service Workers (`public/sw.js`), even though `sw.js:30` ALREADY excludes `/api/`, `/tools/`, `/login-wall`, and `/controlroommanage`.
- **Unprotected Network `fetch` Calls & Missing Timers/Busy Locks:** Zero `AbortController` timeouts across fetch-calling tools (`forensic-sanitizer`, `pdf-to-link`, `ai-dubbing`, `phishing-forensics`, `qr-generator` `HEAD /`, `exif-forensics`). Blocking `window.alert()` still appears in `audio-steganography.html:1898`.

---

## 8. Backend Reliability Findings

1. **No Global Express Error Handler & Unwrapped Multer Uploads (`server.js`):** Routes using `dubUpload`, `uploadPdfAdvanced`, `uploadMemory`, `wctseUpload`, `avrUpload` do not wrap `.single(...)` in custom callbacks, and `server.js` lacks a 4-argument `(err, req, res, next)` error handler + `process.on('unhandledRejection')`. Oversized (`LIMIT_FILE_SIZE`) or bad multipart uploads return Express HTML 500 pages instead of structured JSON.
2. **Event-Loop Blocking & Wrong Env-Var Guard on `/api/dub-media` (`server.js:1532, 1551, 1575, 1664`):** Requires `GEMINI_API_KEY` instead of `GROQ_API_KEY`; runs synchronous `execSync('ffmpeg ...')` locking the single-threaded Node process for all concurrent users; external Groq & Google TTS `fetch()` calls lack `AbortController` timeouts; zero per-IP rate limit.
3. **Temp Disk DoS Order on `/api/tools/transcribe-media` (`server.js:1842`):** `handleCaptionUpload` streams up to `100MB` onto `os.tmpdir()` BEFORE IP rate-limiting checks execute.
4. **In-Memory Memory Doubling & Unbounded Buffer Risk (`server.js:3934, 3951`):** `/api/tools/forensic-sanitize` loads `<= 50MB` via `multer.memoryStorage()` and runs `buffer.toString('hex')` (`~2x` RAM string allocation = ~`150MB` peak per concurrent request) inside Render Free tier's tight RAM envelope, with no `fileFilter` or rate limit.
5. **Stream Abort Cleanup Gap (`server.js:4576-4580`):** WCTSE/AVR embed routes clean `outputPath` on `readStream.on('close', ...)` without explicit `error` / `res.on('close')` stream destruction guarantees and run Python subprocesses (`runAvrShieldCommand`) with no per-IP upload rate limit.
6. **Missing Health Check Route (`GET /api/health`):** Returns `404` HTML error, giving Render/uptime monitors no lightweight dependency-free JSON health probe.
7. **Server Shutdown / Graceful Cleanup & Test Timing:** Cold startup takes `5.61s`; under heavy parallel test load, `test_task8_1_1_p0_recovery.js` hit `ECONNRESET` and an 8s server-ready timeout until re-run standalone (`45/45` PASS).
8. **Evidence-Based Documentation Drift (`docs/privacy-data-inventory.md`, `public/index.html:155`, `scripts/`):**
   - `public/index.html:155` FAQPage schema still states *"No usage limits or quotas are enforced"*, contradicting enforced limits (`20MB`/`50MB`/`100MB` caps and scanner/AI rate limits).
   - `docs/privacy-data-inventory.md` retains outdated branch metadata (`feature/advanced-cicd`), old `server.js` line numbers, stale notes claiming Forensic Sanitizer returns base64 instead of `PDF-to-Link` external QR ping (`qrserver.com`), omits `Color Palette`, lists `Smart Resize` twice (`L33, L36`), and refers to `exif-js` rather than `exifr`/`ExifReader`/`piexifjs`.
   - `scripts/verify_task6_3_7.py` checks only `15` tools (omits `ai-captions.html`); `public/blog.html` & `public/blog/index.html` trigger a duplicate canonical note in `verify_indexing_technical_issues.py`.

---

## 9. Bugs Discovered (Prioritized Classification)

| ID | Severity | Area / File | Description |
| :--- | :---: | :--- | :--- |
| **B-01** | **P1** | `public/tools/forensic-sanitizer.html:671` | **Stored-EXIF DOM XSS:** Unescaped `t.alert` (EXIF `Model` tag from `server.js:3982`) inserted via `innerHTML`. |
| **B-02** | **P1** | `server.js:1532,1551,1575` & `ai-dubbing.html` | **AI Dubbing Broken Key Check, Blocking FFmpeg & UI Mismatches:** Server checks `GEMINI_API_KEY` instead of `GROQ_API_KEY`; `execSync` blocks Node loop; `fetch` lacks timeout; client claims `50MB` vs `20MB` server cap, mis-parses non-JSON errors, hardcodes original MIME/ext on MP3 fallback. |
| **B-03** | **P1** | `server.js:3409-3423` & `pdf-to-link.html:657,723` | **PDF Validation Bypass & Privacy Leak:** Server accepts `0`-byte & HTML spoofed `.pdf` (`HTTP 200`); zero upload rate limit; client sends private short URL to external `api.qrserver.com`; rejects PDFs with blank browser `file.type`. |
| **B-04** | **P1** | `public/tools/images-to-pdf.html:493,724` | **Transparent PNG Corruption & CDN Crash:** `url.toLowerCase().includes('png')` is always `false` on `blob:` URLs -> converts RGBA PNGs into black-background JPEGs; top-level `new Sortable()` crashes tool if CDN fails; unrevoked object URLs. |
| **B-05** | **P1** | `public/tools/color-palette.html:342,443,470` | **Uncaught Corrupt-File Crash & Double Copy:** Uncaught `fileToImage` rejection fails silently (`0` toast); child `Copy` bubbles to row click firing double copy; dark text over transparent strip in PNG export; leaked blob URLs. |
| **B-06** | **P1** | `public/tools/image-compressor.html:556-625` | **Target-KB Async Race & Leaks:** Fixed `100ms` delay races `canvas.toBlob()` reading stale bytes; no click lock; object URLs never revoked. |
| **B-07** | **P1** | `utils/phishingIntelEngine.js:2969` | **AI Score Jitter Breaks `VERIFIED_SAFE` Exact-Zero Determinism:** When `GEMINI_API_KEY` is set, AI score `1` overrides deterministic `0` on `accounts.google.com` (`test_phishing_forensics_v4.js` `103/104`). |
| **B-08** | **P1** | `public/tools/exif-viewer.html:477` | **Blocking CDN ES Module SPOF:** Top-level static `import` from `cdn.jsdelivr.net` bricks entire page if CDN is unreachable/blocked. |
| **B-09** | **P1** | `server.js` (Routes + Global) | **Missing Global Express Error Handler & Unwrapped Multer:** `LIMIT_FILE_SIZE` / malformed JSON / bad multipart return raw HTML errors instead of clean JSON. |
| **B-10** | **P2** | `public/logo.jpg` & `public/og-image.png` | **Massive Image Misnaming & Bloat:** `logo.jpg` is `2.10 MB` (`1254×1254` PNG) loaded on every page; `og-image.png` is `504 KB` (`1024×1024` JPEG vs declared `1200×630` PNG). |
| **B-11** | **P2** | `public/index.html:1053` + Fonts/Hero | **Homepage Desktop CLS `0.3048`:** Late font swap reflows hero/navbar (`0.2947`) + non-composited `left` keyframes on `.matrix-scan-beam`. |
| **B-12** | **P2** | `public/tools/smart-resize.html` & `images-to-pdf.html` | **Redundant Blocking CDNs & Unthrottled Loops:** `smart-resize` waits `3.6–4.2s` for `jsdelivr` despite local `vendor/jszip.min.js`; `renderCards`/ZIP lack busy locks. |
| **B-13** | **P2** | `public/js/utils.js:258,519,611,833` | **Redundant Auth Requests & Shared `fileToImage` URL Leak:** `fetchUserSession` fires 2–3 times per load; global `fileToImage` never revokes `URL.createObjectURL`. |
| **B-14** | **P2** | `forensic-sanitizer.html:525,629,704` | **SW Nuke + Missing Timeouts/Busy Lock:** Unregisters PWA SW needlessly; no `AbortController` timeouts; `btnVerify` can double-submit. |
| **B-15** | **P2** | `digital-fingerprint-wiper.html:730`, `advanced-decoy.html:620`, `audio-steganography.html` | **Silent Validation / Missing `onerror` / Leaks:** Unchecked consent silently ignores clicks; missing `img.onerror`/`reader.onerror`; unrevoked WAV blobs; blocking `alert()`. |
| **B-16** | **P2** | `public/css/style.css` + Tool HTMLs | **A11y & Mobile Ergonomics:** Zero `:focus-visible`, zero `prefers-reduced-motion`, `outline:none` overrides, `15/16` missing `aria-live`, unlabelled inputs, small `<32px` mobile buttons. |
| **B-17** | **P2** | `server.js:1842,3951` & Missing `/api/health` | **Reliability Hardening:** Missing `/api/health`; `transcribe-media` writes `100MB` to disk pre-ratelimit; `forensic-sanitize` doubles RAM via `.toString('hex')` & lacks rate limit. |
| **B-18** | **P3** | Docs & Tool Test Scripts | `docs/privacy-data-inventory.md` stale lines/branch refs; `index.html:155` quota text contradiction; `verify_task6_3_7.py` omits `ai-captions`; monolithic inline tool HTMLs. |

---

## 10. Fixes Implemented

**None yet.** Per Task 9.0 execution gate (*"First complete the read-only audit and present the findings and proposed fixes. Do not make code changes until the audit findings and implementation plan are documented. Then wait for approval before implementing fixes."*), zero source or configuration edits have been applied.

---

## 11. Files Modified

- **Workspace source files modified:** None.
- **Report added:** `TASK_9_0_P2_PRODUCT_QUALITY_AUDIT.md` (this audit report).
- **Pre-existing working tree preserved untouched:** `M data/telemetry_fallback.json` and 8 `TASK_8_*.md` reports.

---

## 12. Tests Executed and Exact Results

| Test Suite / Command | Passed | Failed / Blocked | Exact Status & Notes |
| :--- | :---: | :---: | :--- |
| `python scripts/verify_all_tools.py` | 16/16 tools | 0 | **PASS** (`EXIT=0`) — Word counts (`1,850–3,183` guide words), guide section, footers. |
| `python scripts/verify_all_seo.py` | 46 pages | 0 | **PASS** (`EXIT=0`) — Title `<=60c`, Desc `<=160c`, 0 duplicates, 0 heading skips, 0 missing `alt`. |
| `python scripts/verify_task6_3_7.py` | 15/15 tools | 0 | **PASS** (`EXIT=0`) — FAQ schema parity (`ai-captions.html` omitted from script list). |
| `python scripts/verify_indexing_technical_issues.py` | 42 sitemap URLs | 0 | **PASS** (`EXIT=0`) — Flags duplicate canonical note for `blog.html` & `blog/index.html`. |
| `python scripts/check_broken_links.py` (+ Node root-aware verify) | 46 files | 0 real missing | Script warns 116 false positives due to leading `/` Windows `os.path.join` quirk; root-aware Node audit = **0 missing local files**, **3** empty `href="#"` interactive elements. |
| `node test_privacy_compliance.js` | 12/12 | 0 | **PASS** |
| `node test_admin_hardening.js` | 7/7 | 0 | **PASS** |
| `node test_phase6_security.js` | 7/7 | 0 | **PASS** |
| `node test_retention_suite.js` | 8/8 | 0 | **PASS** |
| `node test_controlroom_v2.js` | 15/15 | 0 | **PASS** |
| `node scripts/test_cookie_consent_lifecycle.js` | 8/8 | 0 | **PASS** |
| `node scripts/test_ga4_events.js` | 10/10 | 0 | **PASS** |
| `node test_contact_and_typo.js` | 12/12 | 0 | **PASS** |
| `node test_phishing_forensics_v4.js` | 103 | **1 FAIL** | **FAIL (`103/104`):** Google Auth real URL scored `1` instead of `0` due to active `.env` Gemini score jitter overriding `verifiedSafeLock` (`L2969`). |
| `node test_ssrf_and_prod.js` | 0 | **BLOCKED/FAIL** | `ECONNREFUSED 127.0.0.1:8080` — Script requires an externally started server on `:8080` (runtime SSRF verified instead in `v4` & `phase6`). |
| `node test_task8_1_1_p0_recovery.js` (Chained run under load) | 43 | 2 FAIL | Transient `ECONNRESET` & 8s dev-server readiness timeout under CPU contention (`EXIT=1`). |
| `node test_task8_1_1_p0_recovery.js` (Standalone isolated run) | **45/45** | **0 FAIL** | **PASS (`EXIT=0`)** after isolated run. |
| Custom CDP Benchmark & Edge-Case Harness (`phase_cde_audit.cjs` + `reverify_6_tools_and_cls.cjs`) | 34 page loads + 18 API + 16 tool checks | Recorded above | Confirmed `2.15MB` `logo.jpg` bottleneck, `0.3048` Homepage CLS, `images-to-pdf` alpha bug, `color-palette` silent corrupt failure, `upload-pdf` 0-byte/HTML accept, `pdf-to-link` QR leak, `ai-dubbing` key mismatch (`ai-dubbing` & `ai-captions` full cloud STT **PARTIAL/BLOCKED** without paid keys). |

---

## 13. Remaining Issues & External Conditions

1. **Paid External APIs Not Live-Exercised in Offline/Keyless Test Mode:** End-to-end cloud transcription/dubbing quality with live Groq (`whisper-large-v3`, LLM translation), Google TTS, and live Gemini Files API (`gemini-3.5-*`) requires live API credentials and outbound vendor quota; only server validation, error handling, capabilities checks, and client fallbacks/exports were tested in isolated keyless mode.
2. **Pre-Existing Local Working Tree Files:** `data/telemetry_fallback.json` and 8 `TASK_8_*.md` reports remain untouched as required.
3. **Render Free Tier Ephemeral Constraints:** `/p/:id` PDF vault & `/tmp` capacity remain subject to Render Free instance restarts and 512MB RAM limits regardless of application code.

---

## 14. Recommended P2 Priorities (Proposed Phase F Implementation Plan — Awaiting Approval)

When approved, implement strictly low-risk, reversible fixes grouped into 4 focused batches without altering core algorithms, URLs, SEO copy, or security policies:

### Batch 1: P1 Critical Correctness & Security Fixes
1. **XSS Fix (`public/tools/forensic-sanitizer.html`):** Escape `t.type`, `t.status`, `t.alert` via safe text/HTML escaper before inserting into `innerHTML` (`L670-672`); remove aggressive origin Service Worker unregistration (`L525`) since `sw.js` already bypasses `/api/` and `/tools/`; add `AbortController` timeouts + `btnVerify` busy guard.
2. **PDF Validation & Privacy Fix (`server.js` + `public/tools/pdf-to-link.html`):** Add `fileFilter`, `%PDF-` magic-byte header verification, `size > 0` check, and IP upload rate limit to `/api/upload-pdf` (deleting invalid temp file cleanly); replace `api.qrserver.com` call in `pdf-to-link.html` with local `../js/vendor/qr-code-styling.js`; relax `file.type` check to allow `.pdf` extension + empty browser MIME, use `navigator.clipboard.writeText`, and add `res.ok` + timeout guards.
3. **AI Dubbing Route & UI Alignment (`server.js` + `public/tools/ai-dubbing.html`):** Check `process.env.GROQ_API_KEY` (not `GEMINI_API_KEY`); switch synchronous `execSync` FFmpeg calls to async `execFile` / `spawn` with timeouts; add `AbortController` timeouts on Groq/TTS fetches and rate limiting; align `ai-dubbing.html` UI limit (`20MB`), add `res.ok` error parsing & timeout, and set output player/download MIME/extension from returned data URL (`mp3` vs `mp4`).
4. **Images-to-PDF, Compressor, Color Palette & Fingerprint Wiper Client Bugs:**
   - `images-to-pdf.html`: Track original MIME (`imgObj.file.type`) instead of checking `.includes('png')` on `blob:` URLs so transparent PNGs stay `'PNG'`; guard missing `Sortable` CDN cleanly (`typeof Sortable !== 'undefined'`), remove duplicate drop handler, and revoke object URLs on remove/clear.
   - `image-compressor.html`: Fix async race in `compressToTargetBytes` by awaiting exact promise resolution from `compress()` instead of `setTimeout(..., 100)`, lock presets while running, and revoke `origImg.src`.
   - `color-palette.html`: Wrap `fileToImage(file)` in `try/catch` with error toast, stop click propagation (`event.stopPropagation()`) on `Copy` buttons so clipboard doesn't fire twice, guard empty `extractedColors` and paint crisp dark/light card background before text in PNG export, revoke object URLs.
   - `digital-fingerprint-wiper.html`, `advanced-decoy.html`, `audio-steganography.html`: Show error toast when clicking process with unchecked legal checkbox; add `reader.onerror` / `img.onerror` feedback; fix safe dimension/loop guard or `URL.revokeObjectURL`; replace `alert()` in `audio-steganography.html` with non-blocking modal/toast; guard `fileToImage` / `decodeQrFile` errors in `phishing-forensics.js` and `qr-generator.html`.
5. **Phishing `VERIFIED_SAFE` Determinism (`utils/phishingIntelEngine.js`):** Preserve `finalScore = 0` when deterministic `verifiedSafeLock` holds (keep AI reasoning narrative while preventing +/- jitter from changing `0` to `1`).

### Batch 2: Backend Reliability Hardening (`server.js`)
6. Add `GET /api/health` (`200 { ok: true, uptime }`), wrap Multer upload routes cleanly to return JSON `413`/`400` on `MulterError` (instead of Express HTML errors), add global 4-arg Express error handler, move rate-limit checks before disk writes on `/api/tools/transcribe-media`, replace full-buffer `.toString('hex')` scan in `forensic-sanitize` with efficient `Buffer.indexOf()` EOCD/trailer pattern search, and add IP rate limit on WCTSE/AVR endpoints.

### Batch 3: P2 Performance & Core Web Vitals Wins
7. **Eliminate `2.10 MB` Logo Bloat & Fix `og-image.png`:** Resize/recompress `/logo.jpg` cleanly (e.g., proper crisp `192×192` optimized asset cutting ~`2.05 MB` per page load across all 46 pages!) and optimize `og-image.png`.
8. **Fix Homepage `0.3048` CLS:** Replace `@keyframes scanBeam` `left` animation with GPU-composited `transform: translateX(...)`; reserve explicit dimensions / `min-height` on hero metrics & navbar right-controls so webfont/JS hydration doesn't shift Hero or `#nav-links`.
9. **Eliminate Redundant Blocking Scripts & Duplicate Calls:** Deduplicate `fetchUserSession()` via shared in-flight promise in `public/js/utils.js`; switch `smart-resize.html` from external `cdn.jsdelivr.net` `JSZip` to local `../js/vendor/jszip.min.js` + `downloadFile` (zero FileSaver dependency!), and host/defer `Sortable` / `piexifjs` / `CryptoJS` fallbacks cleanly without breaking offline UI initialization.

### Batch 4: Accessibility, Mobile & Documentation Hygiene
10. Add global `:focus-visible` ring and `@media (prefers-reduced-motion: reduce)` in `public/css/style.css`; replace raw `outline: none` where missing focus styles; add explicit `<label for>` / `aria-label` on unlabelled inputs; add `aria-live="polite"` feedback region in `utils.js` toast system so all 16 tools announce status to screen readers; add explicit `type="button"` and `>= 36–40px` mobile touch targets on tight toolbar pills; update `public/index.html:155` quota text, `docs/privacy-data-inventory.md`, and `scripts/verify_task6_3_7.py` (`16` tools) to match verified reality.

---

## 15. Suggested P3 Roadmap

1. **Extract Monolithic Inline JS/CSS into Cacheable Versioned Bundles:** Move `qr-generator.html` (`192.5 KB` inline JS), `watermark-adder.html` (`79.1 KB` JS + `22.9 KB` CSS), `ai-captions.html` (`30.7 KB` CSS), `audio-steganography.html` (`49.4 KB` JS), and `advanced-decoy.html` (`46.9 KB` JS) into external modules with cache headers to reduce HTML parse time and enable cross-navigation caching.
2. **Full Offline Vendor Mirroring:** Vendor `jsPDF`, `exifr`, `exifreader`, `piexifjs`, and `CryptoJS` locally under `public/js/vendor/` and add to `sw.js` precache so every client-side tool (especially `EXIF Viewer` and `Images to PDF`) genuinely works 100% offline as advertised.
3. **Web Worker Offloading:** Move PRNU Box-Muller noise (`Digital Fingerprint Wiper`), JPEG ELA pixel diffs (`EXIF Viewer`), and GIF89a/Stego encoding (`QR Studio`, `Watermark Adder`, `Audio Steganography`) into Web Workers so UI remains responsive at 60fps on multi-megapixel inputs.
4. **Externalize Ephemeral PDF Vault (S3/R2 Object Storage):** Migrate `/p/:id` PDF storage off volatile container disk to pre-signed cloud object storage with lifecycle 24h auto-expiration if multi-instance scaling is planned.
5. **Unified CI Gate Expansion:** Include `ai-captions.html`, headless functional edge-case assertions, and Core Web Vitals budgets (`LCP < 2.5s`, `CLS < 0.1`) directly inside `.github/workflows/devsecops.yml`.
