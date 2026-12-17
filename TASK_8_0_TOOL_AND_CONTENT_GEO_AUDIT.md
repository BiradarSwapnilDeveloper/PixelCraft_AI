# TASK 8.0 — TOOL & CONTENT GEO AUDIT, BRAND KNOWLEDGE HUB, EVIDENCE LAB & STRUCTURED DATA BLUEPRINT

**Audit Date:** December 6, 2026  
**Scope:** All 16 Public Tool Pages, All 15 Blog Articles + Blog Index, Core Informational/Legal Pages, Brand Knowledge Hub (Stage G), Evidence Lab (Stage H), and Structured Data (Stage I)  
**Audit Standard:** Read-only inspection of `public/*.html`, `public/tools/*.html`, `public/blog/*.html`, `utils/toolRegistry.js`, and `server.js`  

---

## 1. Critical Content & Factual Integrity Findings (Stages F & I)

Before optimizing for AI citations, PixelCraft AI must eliminate factual contradictions and synthetic claims that violate E-E-A-T and PixelCraft's own [`docs/privacy-data-inventory.md`](file:///d:/AI%20tools%20Website/docs/privacy-data-inventory.md) Section 6 boundaries:

1. **Tool Count Discrepancy (15 vs 16 Tools):** `public/tools/` and `public/sitemap.xml` now host **16 tools** (`ai-captions.html` added Dec 2, 2026), yet `about-us.html` JSON-LD (`L87`), `security-whitepaper.html` JSON-LD (`L65`), and `blog/index.html` (`L133`: `All Research (15)`) still state 15 tools/articles. Meanwhile `index.html` (`L94`) lists non-existent `"Photo Filters & Enhancer"`, `manifest.json` (`L4`) lists `"Background Remover"`, and `docs/privacy-data-inventory.md` (`L33`) lists `public/tools/image-filters.html`.
2. **Server-vs-Client Factual Misrepresentations:**
   - **`pdf-to-link.html`:** Body and `FAQPage` JSON-LD claim *"AES-GCM encrypted document payload"* with key in URL `#fragment`, *"1 hour, 24 hours, or 1-time view"*, *"Zero-Knowledge"*, and *"128-bit UUIDv4 ($3.4 \times 10^{38}$ combinations)"*. Actual [`server.js`](file:///d:/AI%20tools%20Website/server.js#L3366-L3400) stores unencrypted PDFs at `public/uploads/pdf/<6-hex>.pdf` (3 bytes = $16.7\text{M}$ combinations) on `/p/:id` with an hourly 24-hour purge.
   - **`forensic-sanitizer.html`:** Body & JSON-LD claim `"100% browser-only client-side metadata stripping"` while JS (`L575`) posts to `POST /api/tools/forensic-sanitize` (`server.js:L3898`) for server-RAM `Sharp` + `ExifReader` processing.
   - **`audio-steganography.html`:** Frontend JS calls 0 APIs (100% browser-side today), yet `utils/toolRegistry.js` and `docs/privacy-data-inventory.md` describe it as `hybrid` (`WCTSE/AVR`) referencing unused `/api/tools/wctse/*` and `/api/tools/avr-shield/*` endpoints.
   - **`ai-dubbing.html`:** Copy describes ONNX/WebGPU/FastSpeech 2 and `"92% to over 99%"` accuracy; `server.js:L1504-1610` uses Groq `whisper-large-v3`, `qwen/qwen3.8-27b`, and `google-tts-api`.
   - **`format-converter.html`:** Copy/H3 promises HEIC conversion, while UI buttons only output PNG/JPG/WebP/AVIF and `handleFile()` (`L338`) warns HEIC only works natively on Apple/Safari.
   - **`qr-generator.html`:** Actual code (`L3177-3185`) **does** implement a client-side static `upi://pay` URI encoder alongside 14 other types. However, Task 8.0 policy warns against unsupported/false UPI functionality claims—claims must be strictly scoped to static client-side `upi://pay` string generation (or aligned with owner policy) without implying merchant KYC, dynamic UPI APIs, or payment processing.
3. **Synthetic "Enterprise Field Scenarios" & Fabricated Figures:** 14 of 16 tool pages contain invented enterprise stories (`$28,000/mo CloudFront`, `$3.2B hostile takeover`, `$500M M&A`, `$140M tech acquisition`, `45,000 passport scans/day`, `"100% of deceptive lookalike domains"`, `"99.8%"`, `"100% of proof theft eliminated"`). AI search engines increasingly penalize unverified synthetic case studies.
4. **Prohibited `"Zero-Knowledge"` Phrase:** Appears in **25 files** inside `public/` despite `docs/privacy-data-inventory.md` banning it.
5. **Global Login Wall on Tools:** Until `requireLoginForTools: false` is restored, all 16 tool audits below reflect **source HTML quality** vs **zero live crawler visibility (`302 -> /login.html`)**.

---

## 2. Complete 16-Tool GEO, AEO & Intent Audit

| # | Tool & URL | Main Topic & Execution | Primary & Secondary Search Intent Map | Words / H1 / H2s | Quality & AI Answer-Readiness | Evidence Availability | Missing Info & Factual Fixes Needed | Cannibalization Risk & Mitigation |
|---|---|---|---|---|---|---|---|---|
| 1 | **Image Compressor**<br>`/tools/image-compressor.html` | Target-KB & quality compression (`JPG`, `WebP`, `PNG`)<br>*100% Client-Side Canvas* | • How to compress image to 50KB/20KB/100KB<br>• Reduce photo size without quality loss<br>• Compress JPG/PNG/WebP privately in browser<br>• *Hinglish:* photo ka size kam kaise kare | 2,691 words<br>1 H1, 2 H2, 6 H3 | Good Hinglish + target-KB guide; lacks clean structured summary box & real file test data. | **None** (uses synthetic real-estate `$28k` case study). | Remove synthetic case studies & `"Zero-Knowledge"`; add real before/after KB + dimensions + browser test table via Evidence Lab; clarify Canvas outputs JPG/WebP/PNG (not AVIF encode). | **Medium** with `mastering-lossless-image-compression-for-web.html` & `smart-resize.html` (exam photos). Differentiate: Compressor = byte-size target KB; Resizer = pixel/cm dimensions; Blog = codec theory. |
| 2 | **Format Converter**<br>`/tools/format-converter.html` | Browser image transcoding (`PNG`, `JPG`, `WebP`, `AVIF`)<br>*100% Client-Side Canvas* | • Convert PNG to JPG / WebP to PNG / AVIF to JPG<br>• Batch convert image formats offline<br>• Preserve transparency when converting | 2,668 words<br>1 H1, 2 H2, 6 H3 | Strong codec comparison matrix; undermined by HEIC claims and `$184,000` synthetic story. | **None** | Clarify HEIC decode limitation (`L338`: Safari/Apple only unless `heic2any` added) & browser-dependent AVIF export; drop `"Zero-Knowledge"` & synthetic figures; add real transparency & browser-support matrix. | **Low-Medium** with `image-compressor.html` & `mastering-lossless-image-compression-for-web.html`. Link directly to Compressor for KB targets. |
| 3 | **QR Generator**<br>`/tools/qr-generator.html` | Static 15-type QR Studio + `jsQR` scanner + `AES-GCM` Vault + Batch ZIP<br>*100% Client-Side* | • Create QR code for website / link<br>• Generate QR code with logo free (PNG/SVG)<br>• Scan QR image safely (anti-quishing)<br>• *Policy check:* Static URL/Wi-Fi/vCard/UPI encoding | 4,884 words<br>1 H1, 12 H2, 27 H3 | **Highest structural depth** among all 16 tools; clean `BreadcrumbList` + 12 H2s; clear feature taxonomy. | Partial (`jsQR` scannability check mentioned, no published test suite). | Remove `"Zero-Knowledge"` (`H2` & prose); clarify UPI tab encodes static `upi://pay` string locally (no payment processing/verification—per owner policy); add Evidence Lab decoder test matrix. | **High** with `qr-code-security-quishing-and-malicious-redirects.html` (10,052 words!). Differentiate: Tool = interactive studio + quick how-to; Blog = quishing research & protocol deep dive. |
| 4 | **Smart Resize**<br>`/tools/smart-resize.html` | Pixel/cm/aspect resizing + Indian exam & social presets + ZIP<br>*100% Client-Side Canvas* | • Resize photo for UPSC/SSC/IBPS/Passport (`35x45mm`, `140x60px`)<br>• Change photo dimensions in pixels<br>• Resize signature for online forms | 3,522 words<br>1 H1, 2 H2, 6 H3 | Very strong India exam & DPI accuracy (`05/2024-CSP`, IBPS, SSC); marred by `$34,000` / `$600-$1200` synthetic story. | **None** | Purge synthetic marketing agency story & `"Zero-Knowledge"`; add real dimension/aspect-ratio test results; clarify DPI metadata note (`150 DPI` vs `300 DPI` physical print). | **Medium** with `passport-and-exam-photo-resizing-guide.html` & `image-compressor.html`. Blog covers exam rules; Tool handles pixel resampling + link to Compressor for KB limits. |
| 5 | **Images to PDF**<br>`/tools/images-to-pdf.html` | Multi-image drag-reorder to PDF (`A4`/`Letter`/`Auto`, margins)<br>*100% Client-Side `jsPDF`* | • Merge JPG/PNG images to PDF free<br>• Convert scanned photos to PDF offline<br>• Combine exam documents into single PDF | 2,394 words<br>1 H1, 4 H2, 5 H3 | Clear workflow & PDF internals; undermined by `$2,480` / `"100% legal privilege"` synthetic story. | **None** | Remove `"Zero-Knowledge"` & synthetic legal-firm story; document `jsPDF` memory limits for large multi-page batches & lossless vs JPEG re-encoding behavior. | **Medium** with `compiling-scanned-images-to-pdf-documents.html` & `pdf-to-link.html`. Link sequentially: Images $\rightarrow$ PDF $\rightarrow$ PDF-to-Link. |
| 6 | **EXIF Viewer**<br>`/tools/exif-viewer.html` | Inspect EXIF, GPS, Ghost Thumbnails, ELA, Binary Hex + Batch Strip<br>*100% Client-Side (`exifr`, `ExifReader`, `piexifjs`)* | • View photo EXIF metadata & GPS location online<br>• Check camera settings & lens info<br>• Inspect hidden data before sharing photos | 2,621 words<br>1 H1, 2 H2, 6 H3 | Rich forensics tabs (Ghost, AI X-Ray, ELA, Hex); uses CDN libs (`exifr`, `exifreader`, `leaflet`) affecting offline claim. | **None** | Remove `"Zero-Knowledge"`; explain limitations (social platforms like WhatsApp/Instagram strip EXIF; PNG/WebP differ from JPEG APP1 EXIF; Leaflet map tiles load OSM/external tiles if coords viewed). | **High** with `exif-metadata-privacy-risks-and-removal.html` & `forensic-sanitizer.html`. Clarify: EXIF Viewer = inspect/read; Sanitizer = server-RAM re-encode + seal; Wiper = PRNU noise. |
| 7 | **Phishing Scanner**<br>`/tools/phishing-scanner.html` | Heuristic URL inspection, Punycode/IDN, shortener unroll (3 hops), SSRF guard + optional HF LLM<br>*Server-Assisted (`/api/scan-link`)* | • Check if suspicious URL is phishing/safe<br>• Detect IDN homograph / lookalike domain<br>• Unmask shortened links safely without visiting | 2,528 words<br>1 H1, 2 H2, 7 H3 | Strong SSRF explanation; **overclaims** `"100% of deceptive lookalike domains"` and `"Levenshtein Fortune 500"` (actual code uses regex brand list `facebook|google|...` + optional HF API). | **None** | **Critical accuracy rewrite:** State exact heuristics implemented (`server.js:L3214-3285`), clarify regex vs true Levenshtein, disclose optional HF `zephyr-7b-beta` transmission when `HF_API_KEY` set, remove `"100%"` accuracy & `"$140M M&A / 8,000 nurses"` fiction, state explicit false positive/negative limitations. | **Medium** with `the-dangers-of-phishing-and-homograph-attacks.html` & QR Scanner. |
| 8 | **AI Dubbing**<br>`/tools/ai-dubbing.html` | Audio/video speech translation & dubbing (up to 20MB)<br>*Server-Assisted (`/api/dub-media`)* | • Free AI video dubbing online<br>• Translate Hindi/English video audio with AI voice<br>• Multilingual speech-to-speech translator | 2,214 words<br>1 H1, 2 H2, 7 H3 | **Severe technical mismatch:** Copy discusses FastSpeech 2/VITS & `"92% to >99%"` accuracy (`SEO_TASK_6_3_2` even said WebGPU/ONNX); actual backend calls Groq Whisper + Qwen + `google-tts-api`. | **None** | Rewrite architecture block to match real pipeline (FFmpeg extract $\rightarrow$ Groq `whisper-large-v3` $\rightarrow$ Groq `qwen/qwen3.8-27b` $\rightarrow$ `google-tts-api`, 20MB cap, immediate unlink); remove `"99% accuracy"` & `"$80-$250/min"` comparisons without source; fix `server.js:L1517` `GEMINI_API_KEY` check if unused. | **Medium** with `ai-voice-dubbing-and-speech-translation.html` & `ai-captions.html`. |
| 9 | **AI Captions** *(New 16th Tool)*<br>`/tools/ai-captions.html` | Speech transcription, diarization, translation & subtitle burn-in (`SRT`/`VTT`/`TXT`/`JSON`/`MP4`/`WebM`) up to 100MB<br>*Hybrid (`OfflineAudioContext`/Canvas + Server FFmpeg/Gemini API)* | • Free AI captions & SRT/VTT generator<br>• Hindi / Urdu / Hinglish video to text & subtitles<br>• Burn subtitles into video free without watermark | **676 words**<br>1 H1, 2 H2, 3 H3 | **Under-built for GEO & broken analytics:** Missing `cookie-consent.js`; Title (83c) & Desc (187c) truncated in SERPs; thin 676-word prose; lacks dedicated blog post. | **None** (shows `processingSeconds` in UI only). | **P0:** Add `cookie-consent.js`. **P1:** Shorten title ($\le60\text{c}$) & desc ($\le158\text{c}$); expand structured guide (audio vs visual mode, Hinglish/Roman Urdu support, Canvas vs FFmpeg fallback, Gemini `store=false` privacy); add `BreadcrumbList`; publish companion blog guide. | **Low** (unique feature vs AI Dubbing; link cross-tool between Dubbing & Captions). |
| 10 | **PDF to Link**<br>`/tools/pdf-to-link.html` | Upload PDF (up to 50MB) to generate temporary `/p/:id` link & QR<br>*Server 24h Disk Vault (`/api/upload-pdf`)* | • Convert PDF to shareable web link free<br>• Share large PDF on WhatsApp via link + QR<br>• Temporary PDF hosting URL | 2,488 words<br>1 H1, 2 H2, 5 H3 | **CRITICAL Factual Violation:** Body & `FAQPage` JSON-LD claim client-side AES-GCM `#fragment` keys, 1h/1-time TTL, and 128-bit UUIDv4; backend stores unencrypted `/uploads/pdf/<6-hex>.pdf` for 24h! | **None** | **P0 Rewrite:** Remove ALL false AES-GCM `#fragment`, 1h/1-time TTL, 128-bit UUID, and `"Zero-Knowledge"` claims! Match `data-practices.html` & `server.js`: unencrypted public link `/p/:id`, 50MB max, hourly 24h sweep (up to 24h59m retention). Recommend increasing shortId entropy from 3 bytes (`6 hex`) to $\ge16$ bytes (`128-bit`) in Task 8.1 security hardening. | **Low-Medium** with `securing-pdfs-redaction-metadata-stripping-and-encryption.html` & `images-to-pdf.html`. |
| 11 | **Audio Steganography**<br>`/tools/audio-steganography.html` | Hide AES-encrypted payloads in WAV (LSB) & MP4/MKV/WebM (`uuid`/`Void` boxes) + WhatsApp ZIP Armor<br>*100% Client-Side in current UI* | • Hide secret text in audio WAV or MP4 video<br>• Video steganography with plausible deniability<br>• WhatsApp-safe stego ZIP packaging | 2,801 words<br>1 H1, 2 H2, 7 H3 | Deep binary WAV/ISO-BMFF/EBML math; clear WhatsApp Document vs Gallery explanation. | **None** (cites theoretical `-96.3 dBFS`, `<350ms` unverified). | Reconcile `toolRegistry.js` & `docs/privacy-data-inventory.md` (either expose WCTSE/AVR server modes or classify UI as client-side + remove dead claims); remove `"Zero-Knowledge"` & `"military-grade"`; verify/test `<350ms` & `SNR` claims in Evidence Lab. | **Medium** with `complete-guide-to-image-steganography.html` & `advanced-decoy.html`. |
| 12 | **Watermark Adder**<br>`/tools/watermark-adder.html` | Text/Logo/QR visible watermarks + Haar/DCT-QIM invisible canary mode + Batch ZIP<br>*100% Client-Side Canvas* | • Add text or logo watermark to photos free<br>• Batch watermark product images without losing quality<br>• Embed & verify invisible creator watermark | 3,034 words<br>1 H1, 2 H2, 5 H3 | Strong alpha-blending & canary engine (`watermark-engine.js`); marred by `"100% of proof theft eliminated"` synthetic case study. | **None** | Remove `"Zero-Knowledge"` & `"100% proof theft eliminated"` claim; document actual resilience limits of invisible Haar/DCT-QIM under aggressive cropping/recompression via Evidence Lab. | **Low-Medium** with `image-watermarking-and-copyright-protection.html`. |
| 13 | **Color Palette**<br>`/tools/color-palette.html` | Extract 5/8/12/16 dominant colors via K-Means quantization, copy HEX, export PNG card<br>*100% Client-Side Canvas* | • Extract HEX color codes from image<br>• Get dominant brand color palette from photo/logo<br>• Color palette generator from image free | 2,307 words<br>1 H1, 2 H2, 8 H3 | Clean algorithmic prose; synthetic `"99.8%"` / `"100% of hardcoded hex"` case study claims; missing from homepage footer. | **None** | Replace synthetic case studies with real sample-image extraction demo + WCAG contrast explanation; verify actual K-Means vs median-cut alignment between page copy (`Median-Cut` vs code `kMeans`). | **Low** with `color-palette-extraction-and-design-systems.html`. |
| 14 | **Fingerprint Wiper**<br>`/tools/digital-fingerprint-wiper.html` | Scrub EXIF (`piexifjs`) + Canvas re-rasterize + Gaussian PRNU dithering + optional QIM<br>*100% Client-Side* | • Remove camera sensor fingerprint (PRNU) from photo<br>• Strip hidden device traces before sharing<br>• Anonymize image metadata & noise | 2,257 words<br>1 H1, 2 H2, 7 H3 | Strong conceptual PRNU coverage; marred by `"$3.2B hostile takeover"` fiction & `"99.8%"` unverified reduction claim. | **None** | Remove `"$3.2B"` fiction, `"99.8%"` unverified claim, and `"Zero-Knowledge"`; explicitly clarify limitations (statistical PRNU disruption ≠ cryptographic proof against all forensic correlation; `docs/privacy-data-inventory.md` Section 6 compliance). | **High** overlap with `forensic-sanitizer.html`, `exif-viewer.html`, & `what-is-prnu-sensor-fingerprinting.html`. Clarify comparison table: Wiper = client-side PRNU noise perturbation; Sanitizer = server-RAM binary/polyglot stripping + HMAC seal. |
| 15 | **Forensic Sanitizer**<br>`/tools/forensic-sanitizer.html` | Server-RAM Sharp/ExifReader polyglot/EOF/EXIF scan + sanitization + dual HMAC-SHA256 seal verify<br>*Server RAM (`/api/tools/forensic-sanitize`)* | • Remove hidden metadata & polyglot payloads from image<br>• Deep clean image file safely<br>• Verify PixelCraft cryptographic seal | 2,307 words<br>1 H1, 3 H2, 5 H3 | **CRITICAL Factual Error:** Claims `"100% browser-only client-side"` and `"HTML5 Canvas"` while executing server-side via `Sharp` + `ExifReader`! Also `"45,000 scans/day neo-bank"` fiction & `"100% of polyglot threats"` overclaim. | **None** | **P0 Rewrite:** Fix JSON-LD & body to accurately state *Server-Side Volatile RAM Processing via Sharp & ExifReader (zero disk write)*; remove `"100% of polyglot threats"` & neo-bank fiction; document HMAC seal limitation (requires same server `SEAL_SECRET` and checks `ImageDescription` / 40x40 pixel-domain bit grid). | **High** with `digital-fingerprint-wiper.html` & `exif-viewer.html`. Add clear 3-tool decision matrix. |
| 16 | **Advanced Decoy**<br>`/tools/advanced-decoy.html` | Dual-password image steganography (LSB/Haar/QIM + CryptoJS AES) + WhatsApp/Lossless modes<br>*100% Client-Side* | • Hide two messages in one image (decoy password)<br>• Dual-password steganography online<br>• Plausible deniability photo encryption | 2,652 words<br>1 H1, 2 H2, 8 H3 | Unique differentiation; claims `"AES-256-GCM"` & `"Zero-Knowledge"` & `"military-grade"`, whereas code uses `CryptoJS.AES` (AES-256-CBC by default, not WebCrypto GCM!). | **None** | Fix `"AES-256-GCM"` vs `CryptoJS.AES` accuracy (either migrate to WebCrypto AES-GCM or document exact `CryptoJS` cipher used); remove `"Zero-Knowledge"` & `"military-grade"`; clarify steganalysis & social-recompression caveats. | **Medium** with `audio-steganography.html` & `how-honeypots-and-canary-tokens-detect-breaches.html`. |

---

## 3. Blog Articles & Non-Tool Pages GEO Audit

### 3.1 Blog Hub (`/blog/index.html`) & 15 Articles (`/blog/*.html`)
All 15 blog posts return `200 OK` live, carry valid `BlogPosting` JSON-LD, include tool CTAs (`cta=True`), and link cleanly to 3 related tools each:
- **Flagship Deep Guide:** [`qr-code-security-quishing-and-malicious-redirects.html`](file:///d:/AI%20tools%20Website/public/blog/qr-code-security-quishing-and-malicious-redirects.html) (**10,052 words**, 12 H2s) — rich, comprehensive, but risks cannibalizing `qr-generator.html` unless focused on quishing security, QR matrix specs, and UTM measurement while `qr-generator.html` focuses on interactive creation + concise Q&A. Also uses `"Zero-Knowledge"` (4x) and has no `BreadcrumbList` or named author.
- **Standard 14 Articles:** 982–1,261 words each, 5–6 H2s each. Clean structural consistency (`Mastering Lossless Image Compression`, `Passport & Exam Photo Resizing Guide`, `EXIF Metadata Security`, `PRNU Sensor Fingerprinting`, `Phishing & Homograph Attacks`, `Browser-Side vs Server-Side Processing`, `Honeypots & Canary Tokens`, `PDF Security Guide`, `Compiling Scanned Images to PDF`, `AI Prompt Injection`, `Image Watermarking`, `Color Palette Extraction`, `AI Voice Dubbing`, `Complete Guide to Steganography`).
- **Gaps across all 15 blogs:**
  1. **Zero blog coverage for Tool #16 (`ai-captions.html`)** — `/blog/index.html` still displays `All Research (15)`.
  2. **Corporate/Anonymous Author Attribution:** All `BlogPosting` schemas set `"author": { "@type": "Organization", "name": "PixelCraft AI Security Research Team" }`. For Google E-E-A-T and AI citation authority, linking authored/reviewed technical guides to a real `Person` (`Biradar Swapnil`) with verifiable developer credentials improves entity trust.
  3. **Zero Original Visuals / Benchmarks:** None of the 15 articles embed real PixelCraft tool screenshots, Evidence Lab test outputs, or original diagrams—making them easily replaceable by generic AI summaries on publisher domains.
  4. **Prohibited `"Zero-Knowledge"` copy** appears across 10+ articles despite `docs/privacy-data-inventory.md`.
  5. **No `BreadcrumbList` JSON-LD** on `/blog/index.html` or any of the 15 articles.

### 3.2 Core Site, Legal & Utility Pages
| Page URL | Live Status | Words | Schema | Critical Issues & GEO Recommendations |
|---|---|---|---|---|
| `/` ([`public/index.html`](file:///d:/AI%20tools%20Website/public/index.html)) | `200 OK` | 3,241 | `WebSite`, `WebPage`, `SoftwareApplication`, `FAQPage` | **P1:** Priority tools (`image-compressor`, `format-converter`, `smart-resize`) buried at cards #14–#16; footer omits 5 tools; `SoftwareApplication.featureList` lists non-existent `"Photo Filters & Enhancer"` and omits `AI Captions`; missing `Organization` + `sameAs`. |
| `/about-us.html` | `200 OK` | 5,932 | `Organization`, `AboutPage` | **P0:** Inline GA4 + AdSense scripts fire BEFORE `cookie-consent.js`! **P1:** Contradicts tool count (`15` in schema vs `16` in body); uses `"Zero-Knowledge"`; zero `sameAs` links; ideal candidate to upgrade into Brand Knowledge Hub. |
| `/contact-us.html` | `200 OK` | 767 | `WebPage` | **P1:** LinkedIn link is broken (`https://linkedin.com/in/`); Email intelligence + Turnstile/Shield form is solid; add `ContactPage` schema & verified social handles. |
| `/data-practices.html` | `200 OK` | 2,109 | `WebPage` | Very strong transparency asset! Update tool table to remove any legacy references and align `ai-dubbing` (Groq vs Gemini) & `audio-steganography` (actual UI vs server WCTSE). |
| `/security-whitepaper.html` | `200 OK` | 9,757 | `TechArticle` | Title (77c) & Desc (161c) too long; `TechArticle` description still says `"15 client-side and ephemeral server tools"`; `TechArticle` `dateModified` (`2026-11-13`) stale relative to Dec 3 edits. |
| `/download-app.html` | `200 OK` | 1,814 | `WebPage` | `sw.js` only precaches `/`, `/index.html`, `/offline.html`, CSS/JS & 3 QR vendor scripts—and explicitly skips `/tools/` (`sw.js:L31`)! Claims that all client-side tools work offline after PWA install are inaccurate until `sw.js` caches local tool shells & replaces external CDN scripts on 6 tools. |
| `/offline.html` | `200 OK` | 217 | None | **P1:** Listed in `sitemap.xml`! Remove from `sitemap.xml` and add `<meta name="robots" content="noindex, follow">` (or `noindex, nofollow`). |
| `/privacy-policy.html`, `/terms-conditions.html`, `/cookies-policy.html`, `/disclaimer.html` | `200 OK` | 774–4,028 | `WebPage` | Good baseline compliance; audit `privacy-policy.html` & `disclaimer.html` for `"UPI"` / `"Zero-Knowledge"` consistency and Groq vs Gemini AI Dubbing disclosure. |
| `/hub.html`, `/login.html`, `/blog.html` | `200`/`200`/`301` | 799/59/7 | None/`WebPage`/None | Correctly excluded from `sitemap.xml`; `hub.html` & `login.html` carry `noindex, nofollow`; `blog.html` issues HTTP `301 -> /blog/index.html`. |

---

## 4. Stage G — PixelCraft Brand Knowledge Hub Plan

### Recommendation: Upgrade `/about-us.html` (Do NOT Duplicate at `/about-pixelcraft-ai/`)
Creating a second brand-overview page at `/about-pixelcraft-ai/` alongside the existing 5,932-word `/about-us.html` would **split link equity and cause direct cannibalization** on `"What is PixelCraft AI"`, `"Who built PixelCraft AI"`, and brand queries. Instead:
- **Keep canonical URL `https://pixelcraftaitools.com/about-us.html`** (already indexed, linked in every footer/navbar/settings drawer, and mapped to `Organization` + `AboutPage` schema).
- Optionally add a `301` redirect from `/about-pixelcraft-ai` and `/about-pixelcraft-ai/` $\rightarrow$ `/about-us.html` if external/PR references ever use that slug.
- **Upgrade `/about-us.html`** by trimming bloated marketing repetition and adding the missing factual Brand Knowledge Hub sections below (strictly verified facts only—zero invented company registration, awards, certifications, partnerships, user counts, or testimonials):

### Verified 15-Section Brand Knowledge Hub Architecture (`/about-us.html`)
1. **Entity Definition & Disambiguation Box (Top Summary):** One-paragraph definition distinguishing *PixelCraft AI (`pixelcraftaitools.com`)*—a free browser-first privacy, security, and media utility suite developed in India—from unrelated pixel-art generators or mobile apps sharing the "PixelCraft" name.
2. **Creator & Maintainer Profile:** Biradar Swapnil (`BiradarSwapnilDeveloper`), B.Tech student & Cloud/DevSecOps engineer based in Pune, India (JSPM University Pune), linking strictly to verified GitHub (`https://github.com/BiradarSwapnilDeveloper`), project repo (`https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI`), and verified LinkedIn (`https://www.linkedin.com/in/biradar-swapnil-a81b6734b`). *(No unverified credentials or corporate registration claims.)*
3. **Problems Solved (India + Global):** Exact KB/dimension compliance for Indian exam/government uploads (UPSC, SSC, IBPS, Passport), friction-free zero-upload image utilities, metadata/PRNU privacy awareness, safe URL triage, and multilingual audio/caption workflows.
4. **Canonical Directory of All 16 Active Tools:** Concise matrix grouping all 16 tools with direct links, execution mode (`Client-Side Browser RAM` vs `Server-Assisted Ephemeral` vs `Hybrid`), input/output formats, and size caps.
5. **Tool Categories:** Image Studio (Compressor, Format Converter, Smart Resize, Watermark Adder, Color Palette), Document Utilities (Images to PDF, PDF to Link), Privacy & Forensics (EXIF Viewer, Digital Fingerprint Wiper, Forensic Sanitizer), Steganography & Defense (Audio & Video Steganography, Advanced Decoy), Threat Intel (Phishing Scanner), AI Media (AI Dubbing, AI Captions & Transcript Studio), QR Studio (Custom QR Generator).
6. **How Client-Side Browser Processing Works:** Technical summary of HTML5 Canvas, Web Crypto API, TypedArrays, `OfflineAudioContext`, and local vendor JS—using approved terminology (*"Client-Side Browser-Sandboxed Architecture"*, never `"Zero-Knowledge"`).
7. **Privacy, Telemetry & Consent Model:** Exact summary linking to [`/data-practices.html`](https://pixelcraftaitools.com/data-practices.html), [`/privacy-policy.html`](https://pixelcraftaitools.com/privacy-policy.html), Google Consent Mode v2 (`cookie-consent.js`), GPC/DNT compliance, `/24` IP masking on consented guest telemetry, and Google AdSense monetization disclosure.
8. **Security Architecture & Honest Limitations:** SSRF IP validation on Phishing Scanner, temporary 24h unencrypted disk link behavior on PDF-to-Link, HMAC-SHA256 seal behavior on Forensic Sanitizer, and heuristic/cryptographic limitations—linking to [`/security-whitepaper.html`](https://pixelcraftaitools.com/security-whitepaper.html).
9. **Supported Formats & Known Browser Boundaries:** Clear support table (JPG/PNG/WebP/AVIF Canvas browser variance, Apple-only native HEIC decode, 100MB AI Captions limit, 20MB AI Dubbing limit, 50MB PDF-to-Link limit).
10. **Original Demonstrations & Benchmarks:** Direct links to **PixelCraft Evidence Lab (`/evidence-lab/`)** and official **YouTube tutorials** (once published).
11. **Official Documentation Hub:** Links to Security Whitepaper, Data Practices Inventory, Research Blog (`/blog/index.html`), and GitHub `README.md`.
12. **Official Channels & Verification Registry:** Exact list of verified active profiles only (with `sameAs` parity).
13. **Public Changelog (Release Notes):** Chronological summary grounded in real commits (Oct–Dec 2026: Consent Mode v2, SEO/canonical fixes, Next-Gen QR Studio, AI Captions & Transcript Studio, Control Room v2 telemetry privacy).
14. **Contact & Security Disclosure:** Link to `/contact-us.html`, `mailto:support.pixelcraft205@gmail.com`, and GitHub `SECURITY.md` disclosure process (explicitly stating no phone support).
15. **Policies & Safe Harbor Disclosures:** Links to Terms & Conditions, Cookies Policy, Disclaimer, and `ads.txt` transparency.

---

## 5. Stage H — PixelCraft Evidence Lab Strategy (`/evidence-lab/`)

### Why Evidence Lab Is PixelCraft's Highest-Value GEO Moat
Generic utility competitors (iLoveIMG, TinyPNG clones, SEO blogs) publish vague marketing claims (`"reduce up to 90%"`, `"100% safe"`). AI answer engines (Google AI Mode, ChatGPT Search, Perplexity, Copilot) strongly reward **primary-source empirical benchmarks with reproducible test methodology**. Publishing an isolated **`/evidence-lab/`** section (pure static HTML/CSS/asset pages + a lightweight read-only test harness script in `scripts/`, **zero changes to tool business logic**) establishes original citable evidence that no generic blog can copy.

### Strict Evidence Integrity Mandate
- **Publish ONLY tests actually executed against real commit SHAs.**
- **Zero fabricated percentages, dollar numbers, or synthetic timelines.**
- Every published benchmark card MUST display: `Test Date`, `Git Commit SHA`, `Tool Version / Route`, `Sample File Specs (exact dimensions, byte size, SHA-256 or source)`, `Test Environment (OS, Browser Version, CPU/RAM or Node/Sharp version)`, `Step-by-Step Reproducible Procedure`, `Measured Quantitative Outputs`, `Observed Limitations`, and `Visual/Hex/CLI Proof`.

### Proposed `/evidence-lab/` Architecture & 6 Core Tool Test Plans
**Route Structure (Isolated from `/tools/*.html` logic):**
- `/evidence-lab/index.html` — Lab methodology, disclosure policy, hardware/browser matrix, links to tool benchmark reports.
- `/evidence-lab/image-compression-benchmarks.html`
- `/evidence-lab/format-conversion-compatibility.html`
- `/evidence-lab/qr-decoding-error-correction.html`
- `/evidence-lab/smart-resize-accuracy.html`
- `/evidence-lab/metadata-forensic-sanitization.html`
- `/evidence-lab/phishing-url-heuristics-study.html`

| Benchmark Suite | Real Samples to Test (Public-Domain / Self-Captured) | Required Empirical Measurements | Limitations to Document Explicitly |
|---|---|---|---|
| **1. Image Compressor** | 3–5 self-captured / CC0 test photos (e.g., portrait JPEG 2.4MB `3000x4000`, scanned signature PNG `1200x500`, UI screenshot PNG `1920x1080`) tested across `20KB`, `50KB`, `100KB`, `200KB` presets & `JPG`/`WebP`/`PNG` | Exact input bytes, output bytes, computed `%` reduction, output pixel dimensions, binary-search iteration latency (ms), side-by-side 100% crop screenshots, exact browser + OS | PNG is lossless in Canvas `toBlob` (cannot hit `20KB` on large photos without downscaling/JPEG switch—document native resolution overflow alert behavior!). |
| **2. Format Converter** | Transparent PNG logo (with alpha), photo JPEG, WebP animation/static, AVIF sample across Chrome, Firefox, Edge, Safari | Input/output formats, file size delta, alpha channel preservation (`PNG -> JPG` white background fill vs `PNG -> WebP` alpha preserved), browser capability table (AVIF encode/decode availability) | `canvas.toDataURL('image/avif')` falls back or fails on browsers lacking native AVIF Canvas encoder; HEIC fails outside Apple/Safari unless decoded externally. |
| **3. QR Generator** | 6 test payloads (URL + UTM, Wi-Fi, vCard, Plain Text, plus UPI static string if retained) across ECC levels `L/M/Q/H`, with/without 20% center logo, SVG vs 1080px PNG | `jsQR` decode pass/fail, WCAG contrast ratio, quiet-zone compliance, real physical smartphone camera scan pass/fail across 3 QR readers | High density + oversized logo at ECC `L` fails decoding; SVG scale accuracy vs kinetic GIF compression edge cases. |
| **4. Smart Resize** | Portrait photo (`1200x1600`), wide landscape (`1920x1080`), signature (`800x300`) tested on UPSC, IBPS (`140x60`), SSC, 35x45mm Passport, and Instagram `4:5` | Exact exported pixel `width x height`, aspect-ratio crop behavior (`cover-fit`), file size (KB), visual sharpness inspection | Browser Canvas exports pixels (`px`) without rewriting JFIF/EXIF `300 DPI` header tags—explain clearly when portals check pixel dims vs DPI tag. |
| **5. Forensic Sanitizer & EXIF/PRNU** | Smartphone JPEG containing real GPS coords, camera Make/Model, thumbnail, plus synthetic appended EOF polyglot test bytes (`0xFFD9 + ASCII payload`) | Before/after `ExifReader` & CLI `exiftool` tag counts (e.g., `47 tags -> 1 tag` or `0 GPS`), EOF trailing byte inspection, `verify-seal` pass/fail before & after simulated messaging recompression | Server-side `Sharp` processing occurs in server RAM (`POST /api/tools/forensic-sanitize`), not browser; seal verification relies on `SEAL_SECRET` consistency; `ImageDescription` carries `Pixelcraft_Verified_<hash>`. |
| **6. Phishing Scanner** | Curated public educational test set: 10 known safe domains (including `.co.in`, `.gov.in`), 10 synthetic safe lookalikes (`g00gle`, `xn--` Punycode demo), 5 shortener redirect tests, 3 SSRF RFC1918 block tests (`127.0.0.1`, `169.254.169.254`) | Exact `riskScore` & `heuristics` flags triggered per URL class, false positives observed on benign deep subdomains/keywords, shortener hop resolution behavior | **Explicitly NO "% accuracy" claim:** Static regex heuristics cannot detect compromised legitimate domains, zero-day phishing on aged `.com` domains, or credential forms behind CAPTCHAs; optional Hugging Face `zephyr-7b-beta` requires `HF_API_KEY`. |

---

## 6. Stage I — Structured Data & Entity Identity Audit

### 6.1 Key Policy Context (2026)
- **Google `FAQPage` Rich Results Deprecated (Mid-2026):** Google phased out FAQ expandable rich results and FAQ Search Console reporting in mid-2026. Existing `FAQPage` JSON-LD across all 16 tools does **not** break anything and remains valid Schema.org semantic Q&A markup, **but should NOT be treated as a Google SERP rich-result driver**, and FAQ content must match visible on-page Q&A 1:1.
- **`Organization` + `sameAs` + `SoftwareApplication` Rules:** Must strictly reflect visible content; never fabricate `aggregateRating`, `review`, `award`, or paid `Offer` tiers.

### 6.2 Schema Findings Across Codebase (`0` JSON Syntax Errors, Several Semantic/Factual Gaps)
1. **Missing Homepage `Organization` Entity & `sameAs`:** `public/index.html` has `WebSite`, `WebPage`, `SoftwareApplication`, `FAQPage`, but **no `Organization` node** and **no `sameAs`**. `about-us.html` has `Organization`, also with **no `sameAs`** and with prohibited `"zero-knowledge"` in `description`.
2. **Inaccurate `SoftwareApplication` Metadata:**
   - `public/index.html:L94`: lists non-existent `"Photo Filters & Enhancer"` and omits `"AI Captions & Transcript Studio"`.
   - `public/forensic-sanitizer.html:L84`: lists `"Client-Side Processing"` even though `/api/tools/forensic-sanitize` runs on server RAM.
   - `public/audio-steganography.html:L84`: lists `"100% Client-Side Privacy (Zero Server Telemetry)"` (`utils.js` records consented telemetry!).
   - `public/pdf-to-link.html`: `FAQPage` JSON-LD falsely states AES-GCM fragment decryption.
3. **`BreadcrumbList` Coverage Gap:** Present ONLY on `qr-generator.html`. Missing on the other 15 tools, `/blog/index.html`, all 15 blog articles, and `/about-us.html` / `/security-whitepaper.html` / `/data-practices.html`.
4. **Missing Named `Person` Author/Founder Cross-Linking:** `about-us.html` declares `"founder": {"@type": "Person", "name": "Biradar Swapnil"}` without `@id`, `url`, or `sameAs`, and none of the 15 `BlogPosting` schemas link to an identifiable `Person` author/reviewer.

### 6.3 Recommended JSON-LD Blueprint (Ready for Task 8.1 — Not Applied Yet)

#### Example A: Unified Homepage `@graph` Addition (`Organization` + `WebSite` link)
```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://pixelcraftaitools.com/#organization",
      "name": "PixelCraft AI",
      "alternateName": "PixelCraft AI Tools",
      "url": "https://pixelcraftaitools.com/",
      "logo": {
        "@type": "ImageObject",
        "url": "https://pixelcraftaitools.com/logo.jpg?v=5"
      },
      "email": "support.pixelcraft205@gmail.com",
      "founder": {
        "@type": "Person",
        "@id": "https://pixelcraftaitools.com/#founder-biradar-swapnil",
        "name": "Biradar Swapnil",
        "sameAs": [
          "https://github.com/BiradarSwapnilDeveloper",
          "https://www.linkedin.com/in/biradar-swapnil-a81b6734b"
        ]
      },
      "sameAs": [
        "https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI"
        /* Add ONLY after owner verifies official brand LinkedIn, YouTube, X, Instagram, Reddit URLs */
      ],
      "description": "Free browser-based image, PDF, QR code, digital forensics, and AI media utilities engineered with client-side processing and ephemeral server-assisted workflows."
    }
  ]
}
```

#### Example B: Standard Tool Page `BreadcrumbList` + Verified `SoftwareApplication` (e.g., `forensic-sanitizer.html`)
```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "BreadcrumbList",
      "@id": "https://pixelcraftaitools.com/tools/forensic-sanitizer.html#breadcrumb",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://pixelcraftaitools.com/" },
        { "@type": "ListItem", "position": 2, "name": "Tools", "item": "https://pixelcraftaitools.com/#tools" },
        { "@type": "ListItem", "position": 3, "name": "Forensic Image Sanitizer", "item": "https://pixelcraftaitools.com/tools/forensic-sanitizer.html" }
      ]
    },
    {
      "@type": "SoftwareApplication",
      "name": "Forensic Image Sanitizer",
      "url": "https://pixelcraftaitools.com/tools/forensic-sanitizer.html",
      "operatingSystem": "Web Browser, Windows, macOS, Android, iOS",
      "applicationCategory": "SecurityApplication",
      "isAccessibleForFree": true,
      "publisher": { "@id": "https://pixelcraftaitools.com/#organization" },
      "offers": { "@type": "Offer", "price": "0", "priceCurrency": "INR" },
      "featureList": [
        "Server-RAM Image Re-Encoding via Sharp and ExifReader (Zero Disk Storage)",
        "EXIF, GPS, and EOF Trailing Byte Detection",
        "HMAC-SHA256 Sanitization Seal and Dual-Anchor Verification"
      ],
      "description": "Inspect and sanitize uploaded images in volatile server memory by stripping metadata and trailing EOF payloads, with optional HMAC-SHA256 seal verification."
    }
  ]
}
```
*(Note: Keep `offers.price: "0"` strictly aligned with the free public utility model; add `sameAs` social URLs **only** after the owner creates and verifies each account.)*
