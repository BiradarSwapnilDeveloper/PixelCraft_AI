# PIXELCRAFT AI — TOPICAL AUTHORITY, INTERNAL LINK MAP & VISUAL SPECS

**Report File:** `TASK_10_4B_3_TOPICAL_AUTHORITY_AND_INTERNAL_LINK_MAP.md`  
**Phase:** P3 Task 10 Batch 4B.3 (GEO + Topical Authority + Brand Entity Optimization)  
**Scope:** Complete mapping of **all 16 Tools + all 18 Blogs + Core Trust Hubs (`data-practices.html`, `about-us.html`, `contact-us.html`, `download-app.html`, `security-whitepaper.html`)** grouped across **6 Thematic Authority Clusters (Clusters A–F)**.

---

## 1. Six Thematic Topical Authority Clusters (`A–F`)

| Cluster | Primary Domain Topic | Hub / Tool Pages (`16` Total Covered) | Pillar & Companion Blog Articles (`18` Total Covered) |
|---|---|---|---|
| **A. Image Optimization, Resizing & Visual Design** | File-size byte targeting, bicubic pixel resampling, raster codecs, palette quantization, visual watermarking | `image-compressor.html`, `smart-resize.html`, `format-converter.html`, `color-palette.html`, `watermark-adder.html` | `mastering-lossless-image-compression-for-web.html`, `passport-and-exam-photo-resizing-guide.html`, `color-palette-extraction-and-design-systems.html`, `image-watermarking-and-copyright-protection.html` |
| **B. Document Assembly, Exam Prep & Sharing** | Multi-photo scan merging, A4/Letter PDF layout, temporary 24h link sharing, QR matrix distribution | `images-to-pdf.html`, `pdf-to-link.html`, `qr-generator.html`, `smart-resize.html`, `image-compressor.html` | `compiling-scanned-images-to-pdf-documents.html`, `securing-pdfs-redaction-metadata-stripping-and-encryption.html`, `passport-and-exam-photo-resizing-guide.html` |
| **C. Browser Architecture & Steganographic Confidentiality** | Client-side sandbox vs server boundaries, AES-256-CBC/CTR + HMAC-SHA256, QIM audio steganography, decoy channels | `advanced-decoy.html`, `audio-steganography.html`, `watermark-adder.html` *(StegoMark)* | `browser-side-vs-server-side-file-processing.html`, `complete-guide-to-image-steganography.html`, `dual-password-steganography-plausible-deniability-guide.html`, `how-honeypots-and-canary-tokens-detect-breaches.html` |
| **D. Multilingual AI Video & Speech Workflows** | Speech transcription, SRT/VTT/ASS burn-in, 13 caption modes, 8-language voice dubbing, prompt boundary isolation | `ai-captions.html`, `ai-dubbing.html`, `smart-resize.html` *(Reels/YouTube covers)*, `format-converter.html` | `ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html`, `ai-voice-dubbing-and-speech-translation.html`, `understanding-ai-prompt-injection-attacks.html`, `browser-side-vs-server-side-file-processing.html` |
| **E. Metadata Privacy & Forensic Image Integrity** | EXIF/GPS/XMP extraction, JPEG/PNG strip & batch diff, PRNU sensor noise perturbation, EOF polyglot sanitization | `exif-viewer.html`, `digital-fingerprint-wiper.html`, `forensic-sanitizer.html`, `watermark-adder.html` | `exif-metadata-privacy-risks-and-removal.html`, `what-is-prnu-sensor-fingerprinting.html`, `image-polyglots-eof-payloads-and-forensic-sanitization.html`, `image-watermarking-and-copyright-protection.html` |
| **F. URL, QR & Phishing Defense** | Public Suffix `eTLD+1` inspection, Punycode IDN homographs, SSRF-guarded TLS/RDAP probes, Quishing & honeypots | `phishing-scanner.html`, `qr-generator.html`, `pdf-to-link.html`, `advanced-decoy.html` | `qr-code-security-quishing-and-malicious-redirects.html`, `the-dangers-of-phishing-and-homograph-attacks.html`, `how-honeypots-and-canary-tokens-detect-breaches.html`, `understanding-ai-prompt-injection-attacks.html` |

---

## 2. Contextual Internal Link Graph Comparison (Before vs. After Batch 4B.3 — Excluding `<nav>` & `<footer>`)

*Note: Counts represent unique contextual source pages (`tools` & `blogs`) linking to each destination inside article/guide body content, measured cleanly via deterministic HTML parser before (`steps/5843`) and after Batch 4B.3 edits (`steps/5928`). Core Trust Hubs (`Core`) show how many of `[index, about-us, contact-us, download-app, data-practices, security-whitepaper]` link directly into each page.*

### 2.1 All 16 Tool Pages — Contextual Inbound Counts

| Tool Page (`public/tools/`) | Tier | Before (`Tools + Blogs = Total`) | After (`Tools + Blogs = Total`) | Core Hub Links (After) | Key Batch 4B.3 Links Added & Visitor Rationale |
|---|---|---:|---:|---:|---|
| `qr-generator.html` | **Tier 1** | `4 + 2 = 6` | **`5 + 4 = 9`** (`+3`) | `5` *(incl. `data-practices`)* | Added in `watermark-adder.html` (standalone QR Studio vs compact stamp), `browser-side...` & `compiling-scanned...` blogs, and `data-practices.html`. |
| `images-to-pdf.html` | **Tier 1** | `4 + 2 = 6` | **`6 + 4 = 10`** (`+4`) | `5` *(incl. `data-practices`)* | Added in `smart-resize.html` (combine exam photos/marks after resize), `watermark-adder.html` (watermark drafts then bundle PDF), `passport-and-exam...` & `browser-side...` blogs. |
| `format-converter.html` | **Tier 1** | `10 + 5 = 15` | **`10 + 5 = 15`** | `6` *(incl. `data-practices`)* | Already highest tool-inbound (`15`); strengthened bidirectional outbound links to `smart-resize`, `image-compressor`, `ai-captions`, & `ai-dubbing` covers. |
| `pdf-to-link.html` | **Tier 1** | `2 + 3 = 5` | **`3 + 6 = 9`** (`+4`) | `6` *(incl. `data-practices`)* | Added in `phishing-scanner.html` (verify unfamiliar shared URLs safely), `browser-side...`, `passport-and-exam...`, `the-dangers-of-phishing...` blogs, & `data-practices.html`. |
| `ai-dubbing.html` | **Tier 1** | `2 + 4 = 6` | **`4 + 4 = 8`** (`+2`) | `5` *(incl. `data-practices`)* | Added in `smart-resize.html` & `format-converter.html` for creators sizing/converting video covers + `data-practices.html`. |
| `watermark-adder.html` | **Tier 1** | `3 + 4 = 7` | **`6 + 4 = 10`** (`+3`) | `5` *(incl. `data-practices`)* | Added in `images-to-pdf.html` (mark drafts before merging), `exif-viewer.html` (inspect/embed XMP `dc:rights`), `qr-generator.html`, & `data-practices.html`. |
| `image-compressor.html` | Tier 2 | `7 + 6 = 13` | **`7 + 6 = 13`** | `6` | Fact Sheet reinforces linear Exam Workflow linking `smart-resize`, `format-converter`, & `images-to-pdf`. |
| `smart-resize.html` | Tier 2 | `7 + 2 = 9` | **`9 + 3 = 12`** (`+3`) | `5` | Added inbound from `images-to-pdf.html`, `ai-dubbing.html`, & `ai-captions-subtitles...` blog (`16:9`/`9:16` frame sizing). |
| `ai-captions.html` | Tier 2 | `2 + 3 = 5` | **`4 + 4 = 8`** (`+3`) | `5` | Added inbound from `smart-resize.html`, `format-converter.html`, `understanding-ai-prompt-injection-attacks.html`, & `data-practices.html`. |
| `exif-viewer.html` | Tier 2 | `5 + 8 = 13` | **`5 + 8 = 13`** | `6` | Fact Sheet clarifies Inspect + Strip/Batch role and points outward to PRNU & Polyglot guides + `watermark-adder.html`. |
| `color-palette.html` | Tier 2 | `2 + 4 = 6` | **`2 + 4 = 6`** | `5` | Added `data-practices.html` table link + verified 5/8/12/16 capability table. |
| `digital-fingerprint-wiper.html` | Tier 2 | `7 + 4 = 11` | **`7 + 4 = 11`** | `5` | Fact Sheet clearly connects to `exif-viewer.html`, `forensic-sanitizer.html`, PRNU guide, & Copyright Watermarking guide. |
| `forensic-sanitizer.html` | Tier 2 | `4 + 6 = 10` | **`4 + 6 = 10`** | `5` | Fact Sheet distinguishes server RAM EOF scan + HMAC seal vs local PRNU wiper + links `what-is-prnu...` & `image-polyglots...`. |
| `phishing-scanner.html` | Tier 2 | `2 + 5 = 7` | **`3 + 5 = 8`** (`+1`) | `5` | Added inbound from `pdf-to-link.html` (scan unfamiliar shared links before clicking) & `data-practices.html`. |
| `audio-steganography.html` | Tier 2 | `5 + 4 = 9` | **`5 + 4 = 9`** | `5` | Fact Sheet clarifies Active Audio QIM Mode vs dormant WCTSE/AVR server routes + links `advanced-decoy` & `ai-captions`. |
| `advanced-decoy.html` | Tier 2 | `5 + 3 = 8` | **`5 + 3 = 8`** | `6` | Fact Sheet clarifies AES-CTR Social Safe vs AES-CBC Ultra-HD + fast SHA-256 key derivation + links to Cluster C peers. |

### 2.2 All 18 Blog Articles — Contextual Inbound Counts (Target: `>= 2` from Tools & `>= 2` from Peer Blogs)

| Blog Article (`public/blog/`) | Before (`Tools + Blogs = Total`) | After (`Tools + Blogs = Total`) | Key Batch 4B.3 Gap Closed |
|---|---:|---:|---|
| `image-watermarking-and-copyright-protection.html` | `1 + 4 = 5` | **`3 + 4 = 7`** | Raised `from_tools` (`1 -> 3`) via `exif-viewer.html` (voluntary XMP rights) & `digital-fingerprint-wiper.html` (contrasting attribution vs PRNU). |
| `what-is-prnu-sensor-fingerprinting.html` | `1 + 3 = 4` | **`3 + 3 = 6`** | Raised `from_tools` (`1 -> 3`) via `exif-viewer.html` & `forensic-sanitizer.html` explaining sensor noise vs EXIF/EOF bounds. |
| `ai-voice-dubbing-and-speech-translation.html` | `2 + 1 = 3` | **`2 + 2 = 4`** | Raised `from_blogs` (`1 -> 2`) via `understanding-ai-prompt-injection-attacks.html` & `ai-captions-subtitles...html` (fixed nested `<a>`). |
| `qr-code-security-quishing-and-malicious-redirects.html` | `2 + 1 = 3` | **`2 + 3 = 5`** | Raised `from_blogs` (`1 -> 3`) via `browser-side...` & `how-honeypots-and-canary-tokens-detect-breaches.html`. |
| `securing-pdfs-redaction-metadata-stripping-and-encryption.html` | `2 + 1 = 3` | **`3 + 3 = 6`** | Raised both `from_tools` (`images-to-pdf.html`) and `from_blogs` (`browser-side...`, `exif-metadata...`). |
| `understanding-ai-prompt-injection-attacks.html` | `2 + 1 = 3` | **`2 + 3 = 5`** | Raised `from_blogs` (`1 -> 3`) via `ai-captions-subtitles...html` & `the-dangers-of-phishing-and-homograph-attacks.html`. |
| `browser-side-vs-server-side-file-processing.html` | `6 + 6 = 12` | **`6 + 6 = 12`** | Plus added Core Hub inbound from `data-practices.html` (`core = 2`). |
| Remaining `11` blogs | Each `>= 2T / >= 2B` | **Each `>= 2T / >= 2B`** | Verified zero blogs below `4` contextual (`Tools+Blogs`) inbounds and zero broken links. |

---

## 3. Cannibalization Cluster Review (`C1–C7`)

| Cluster ID | Verified Separation Enforced Across Batch 4B.3 Fact Sheets & Links | Residual Risk |
|---|---|---|
| **C1 (`qr-generator` vs `qr-code-security` blog vs `phishing-scanner`)** | `qr-generator` owns creation (`14` static modes, Bulk ZIP, SVG, Secret Vault); `phishing-scanner` owns live URL/SMS/QR threat triage; blog owns Quishing security concepts & cross-links cleanly. | Low |
| **C2 (`exif-viewer` vs `digital-fingerprint-wiper` vs `forensic-sanitizer`)** | Each Fact Sheet defines distinct boundary: `EXIF Viewer` = local tag inspection & fast JPEG/PNG Strip & Batch; `Digital Fingerprint Wiper` = local Canvas PRNU noise disruption; `Forensic Sanitizer` = server-RAM Sharp decode, EOF check, & HMAC seal. | Residual **D4** copy on `exif-viewer.html:1989` deferred cleanly. |
| **C3 (`image-compressor` vs `smart-resize` vs `passport-and-exam` blog)** | `Smart Resize` owns exact pixel dimensions & 25 preset cards (PNG output); `Format Converter` converts PNG to JPG; `Image Compressor` owns target KB byte reduction. | Low |
| **C4 (`image-compressor` vs `mastering-lossless` blog)** | Transactional compression tool vs engineering codecs/LCP explainer. | Residual **D6** light-mode contrast in blog table deferred. |
| **C5 (`ai-captions` vs `ai-dubbing`)** | `AI Captions` = `100MB`, `13` modes, `.SRT/.VTT/.TXT/.JSON` + subtitle burn-in; `AI Dubbing` = `20MB`, `8` languages spoken voiceover. | Low |
| **C6 (`audio-steganography` vs `advanced-decoy`)** | `Audio Stego` = 16-bit WAV QIM (`Active Audio Mode`); `Advanced Decoy` = PNG Dual-Channel AES-CTR/CBC plausible deniability. | Low |
| **C7 (`images-to-pdf` vs `pdf-to-link`)** | `Images to PDF` = browser-side multi-image PDF compilation (`A4`/`Letter`/`Auto`); `PDF to Link` = `50MB` `24h` temporary bearer link host. | Residual **D2** legacy claims in `images-to-pdf.html` deferred. |

---

## 4. Original Visual Diagrams Specification (§10 — For Future Approval; Existing SVGs Unchanged)

*Per Batch 4B.3 rules, **the 18 existing blog SVGs (`viewBox="0 0 720 ..."`) were NOT modified in this batch** (see Deferred Item **D9**). Below are concrete specifications for upgrading visual clarity on mobile (`<=390px`) and desktop in a future dedicated visual-asset batch:*

| Priority | Target Article URL | Visual Concept & User Value | Proposed Filename & Dimensions | Required On-Graphic Text Labels | Mobile, Light/Dark & Accessibility Spec |
|---|---|---|---|---|---|
| 1 | `/blog/passport-and-exam-photo-resizing-guide.html` | **3-Step Exam Asset Pipeline Diagram:** Why Smart Resize PNG -> Format Converter JPG -> Image Compressor KB avoids rejection | `img/exam-resize-convert-compress-flow.webp` (`800×420`, fallback SVG w/ >=18px viewBox text) | `1. Smart Resize (Pixels & Crop)` · `2. PNG -> JPG (#FFF Fill)` · `3. Compressor (20KB–50KB)` | Responsive `max-width: 100%; height: auto`, minimum `>= 14px` effective font at `390px` viewport, `alt` + `<figcaption>`, explicit `width`/`height` for zero CLS. |
| 2 | `/blog/browser-side-vs-server-side-file-processing.html` | **Execution Taxonomy Diagram:** Local Browser RAM (`11`) vs Ephemeral Server/RAM (`4`) vs Active Hybrid (`1`) | `img/pixelcraft-execution-tiers.webp` (`800×420`) | `11 Local Browser RAM` · `4 Server-Assisted` · `1 Active Hybrid` · `Dormant Routes` | Use CSS variables or high-contrast dark container (`>=7:1`), `role="img"`, concise `<title>` & `<desc>`. |
| 3 | `/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html` | **JPEG EOI (`0xFFD9`) & PNG `IEND` Container Anatomy:** Appended Payload Detection & Sharp Pixel Normalization | `img/eof-polyglot-anatomy.webp` (`800×420`) | `SOI/IHDR Header` · `Pixel Scanlines` · `EOI / IEND Marker` · `Trailing Payload` | Avoid scaling `720px` wide text below `12px` at `375px` width (use 2-column vertical mobile stack in SVG `<style>` media query). |
| 4 | `/blog/dual-password-steganography-plausible-deniability-guide.html` | **Dual-Channel Steganography Key Split:** Password A -> Benign Decoy; Password B -> Real Channel inside One PNG | `img/dual-channel-stego-diagram.webp` (`800×420`) | `PNG Carrier` · `SHA-256 Key A / Key B` · `AES + HMAC + ECC` | Clear contrast on both themes, explicit limitation note (`Lossy re-compression breaks payload`). |
| 5 | `/blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html` | **Hybrid Captions Routing Flowchart:** Local `OfflineAudioContext` Extraction -> Gemini `store:false` -> Sidecar vs Canvas/FFmpeg Burn-In | `img/ai-captions-hybrid-pipeline.webp` (`800×420`) | `<=100MB Media` · `Gemini Transcribe` · `.SRT / .VTT` · `Canvas or FFmpeg Burn` | Stacked layout on `<600px` screens for scannability. |
| 6 | `/blog/qr-code-security-quishing-and-malicious-redirects.html` | **Quishing Inspection Workflow:** Static Offline QR vs Open-Redirect Lure inspected via local `jsQR` + Server `AEGIS-URL` | `img/quishing-defense-flow.webp` (`800×420`) | `Decode Offline (jsQR)` · `Inspect Domain & Punycode` · `Check Redirects in Sandbox` | Explicit warning never to auto-follow unknown shortened QR URLs in main browser. |

---

## 5. India & Global Search Strategy Summary (§11)

- **India (`>99%` of baseline GSC share):** Prioritize instant clarity around `20KB`, `50KB`, `100KB`, `200KB` file-size targeting, `UPSC / SSC / IBPS / Passport` dimensions with honest `PNG -> JPG` handoff links (`Smart Resize -> Format Converter -> Image Compressor -> Images to PDF`), Hindi/Hinglish/Roman Urdu caption workflows (`100MB`, zero watermarks in `AI Captions`), short `8`-language clip dubbing (`AI Dubbing`), and SMS/WhatsApp/QR link safety (`Phishing Scanner`, zero banking/payment modes in `QR Generator`). Keep primary `<title>` / `H1` in crisp standard English while retaining targeted India/Hinglish answers in FAQs.
- **Global (`en-US`, `en-GB`, `EU`):** Emphasize verifiable client-side browser privacy (`0 bytes uploaded` for `11/16` tools, open `data-practices.html` disclosure links, `W3C / IETF / ISO / CIPA / IEEE / OWASP` citations), Core Web Vitals codec trade-offs (`WebP`, `AVIF`, `PNG`), and structured Answer-First Fact Sheets (`data-geo-fact-sheet="true"`) across all `16` tools so Google AI Overviews, ChatGPT Search, Gemini, Perplexity, and Bing Copilot extract accurate parameters without conflating local tools with server-assisted routes.
