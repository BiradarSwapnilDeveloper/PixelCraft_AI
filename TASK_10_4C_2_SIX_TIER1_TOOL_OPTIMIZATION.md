# PIXELCRAFT AI — TASK 10 BATCH 4C.2: SIX TIER-1 TOOL OPTIMIZATION

**Audit & Edit Date:** December 21, 2026  
**Source Evidence:** Exact page-filtered GSC Web queries (`2026-10-08` to `2026-12-19`) + Post-4B (`2026-12-16` to `2026-12-19`)  
**Policy Applied:** Evidence-based optimization **only** — zero premature title churn on unindexed (`0/0`), newly indexed (`0/2`), or dork-only (`inurl:`) pages.

---

## 1. Six Tier-1 Tools Executive Summary Matrix

| # | Tool URL | 3m (C / I / Pos) | Post-4B (C / I / Pos) | Indexed? | Visible Non-Brand Query Evidence | Batch 4C.2 Action |
|---:|---|---:|---:|---|---|---|
| 1 | `/tools/qr-generator.html` | `0 / 13 / 7.9` | `0 / 13 / 7.9` | Yes (`Dec 17`) | **0 genuine QR queries** (`8/8` visible rows are `inurl:` dorks) | **HOLD title/meta** (re-measure Day 14) |
| 2 | `/tools/images-to-pdf.html` | `0 / 0 / —` | `0 / 0 / —` | **Requested `Dec 21`** | None yet (unindexed) | **HOLD title/meta** (companion blog LaTeX fixed) |
| 3 | `/tools/format-converter.html` | `0 / 0 / —` | `0 / 0 / —` | **Requested `Dec 21`** | None yet (unindexed) | **HOLD title/meta** (linked early in compression blog) |
| 4 | `/tools/pdf-to-link.html` | `0 / 0 / —` | `0 / 0 / —` | **Requested `Dec 21`** | None yet (unindexed) | **HOLD title/meta** |
| 5 | **`/tools/ai-dubbing.html`** | **`1 / 24 / 43.0`** | **`0 / 9 / 31.3`** | Yes (`Dec 17`) | **`speech to speech dubbing` (`0/5`, `72.4`), `multi-provider ai dubbing` (`0/2`, `71.0`), `speechify ai dubbing` (`0/1`, `74.0`)** | **OPTIMIZED (Title, Meta, OG/Twitter/JSON-LD, Intro, Card Fix)** |
| 6 | `/tools/watermark-adder.html` | `0 / 2 / 14.5` | `0 / 2 / 14.5` | Yes (`Dec 17`) | `No data` (anonymized) | **HOLD title/meta** (too early; indexed 4 days ago) |

---

## 2. Detailed Tool-by-Tool Analysis

### 2.1 QR Code Generator (`/tools/qr-generator.html`)
- **Current Title (`56c`):** `Free QR Code Generator: URL, WiFi, vCard | PixelCraft AI`
- **Current Desc (`150c`):** `Create custom QR codes with logos across 14 types: URL, GPS, vCard, WiFi, WhatsApp & events. Scan QR security, encrypt AES-256 & batch export PNG/SVG.`
- **Exact GSC Queries (`3m`):** `arts landing inurl:reel` (`0/3`, pos `2.0`), `arts landing inurl:video` (`0/2`, `11.5`), `arts landing inurl:thread` (`0/1`, `3.0`), `arts landing inurl:photo` (`0/1`, `12.0`), `the telephone museum inurl:reel` (`0/1`, `16.0`). Countries: US (`0/4`, `4.3`), CY (`0/1`), NZ (`0/1`), KG (`0/1`), UA (`0/1`). Devices: Desktop (`0/8`, `7.5`).
- **Cannibalization Check:** Companion blog `qr-code-security-quishing-and-malicious-redirects.html` (`0/46`, `8.6`) covers Quishing & ISO 18004 matrix math cleanly and links straight to `qr-generator.html` in its top callout. Zero harmful overlap.
- **Honesty & Scope Preserved:** 14 modes, static-only explanation, **0 UPI references** confirmed.
- **Decision:** **HOLD.** Zero genuine QR query rows exist yet (`Dec 17` index date). Existing title/description already lead with `Free QR Code Generator` + `14 types` + `WhatsApp` + `PNG/SVG` + `AES-256`.

### 2.2 Images to PDF (`/tools/images-to-pdf.html`)
- **Current Title (`55c`):** `Image to PDF Converter: JPG, PNG to PDF | PixelCraft AI`
- **Current Desc (`156c`):** `Convert JPG, PNG, and WebP photos into a clean A4, Letter, or Auto PDF in your browser. Drag to reorder pages with optional password lock & zero watermarks.`
- **Exact GSC Queries (`3m`):** `0` clicks / `0` impressions (was `URL unknown to Google` until `Request indexing` succeeded `Dec 21, 2026`).
- **Supporting Upgrade Applied Nearby:** Fixed raw LaTeX A4/Letter dimensions on companion guide `/blog/compiling-scanned-images-to-pdf-documents.html` (`L194`) and added link to `images-to-pdf.html` inside the new redaction-reconstruction FAQ on `securing-pdfs-redaction-metadata-stripping-and-encryption.html`.
- **Decision:** **HOLD** on tool title/meta until Googlebot indexes and collects real query impressions.

### 2.3 Format Converter (`/tools/format-converter.html`)
- **Current Title (`58c`):** `Online File Format Converter: JPG PNG WebP | PixelCraft AI`
- **Current Desc (`158c`):** `Convert images one by one between PNG, JPG, WebP, and AVIF in browser Canvas. White-fills transparent PNGs for JPG and saves locally with zero server uploads.`
- **Exact GSC Queries (`3m`):** `0` clicks / `0` impressions (`Discovered - not indexed` → `Request indexing` succeeded `Dec 21, 2026`).
- **Supporting Upgrade Applied Nearby:** Added early contextual link to `format-converter.html` in the Quick Summary box of `#2` blog `mastering-lossless-image-compression-for-web.html` (`38` impr). Single-file honesty, transparency white-fill, and no thin combination pages preserved.
- **Decision:** **HOLD** on tool title/meta pending indexing.

### 2.4 PDF to Link (`/tools/pdf-to-link.html`)
- **Current Title (`56c`):** `PDF to Link: Share PDF via Link, QR Code | PixelCraft AI`
- **Current Desc (`148c`):** `Convert PDF files into shareable web links and QR codes instantly. Share resumes, guides, and documents easily with automatic 24-hour privacy purge.`
- **Exact GSC Queries (`3m`):** `0` clicks / `0` impressions (`URL unknown to Google` → `Request indexing` succeeded `Dec 21, 2026`).
- **Future Note (`Day 14` Candidate, NOT edited now):** Once indexed, verify whether mentioning `"50MB"` directly inside the meta description (`148c` → `~156c`) adds clarity without claiming permanent hosting.
- **Decision:** **HOLD** pending indexing.

### 2.5 AI Dubbing (`/tools/ai-dubbing.html`) — **OPTIMIZED IN BATCH 4C.2**
- **Exact GSC Evidence:** **`1` click / `24` impr (`4.2%` CTR, 3m avg pos `43.0`; Post-4B `0/9` avg pos **`31.3`**!)**. Countries: US (`0/6`, `73.8`), DE (`0/2`, `67.5`). Devices: Desktop (`0/6`, `74.0`), Mobile (`0/2`, `67.0`). Visible queries (all genuine non-branded!):
  - `speech to speech dubbing` — `0/5`, pos **`72.4`**
  - `multi-provider ai dubbing` — `0/2`, pos **`71.0`**
  - `speechify ai dubbing` — `0/1`, pos **`74.0`**
- **Gap Identified:** Neither `<title>` nor `<meta name="description">` nor the hero intro paragraph mentioned **`speech-to-speech`**, even though it was the **#1 visible commercial query (`5/8` visible impr!)**; additionally, related-tool card `L596` still described Image Compressor inaccurately as *"Losslessly optimize high-resolution media with client-side WebAssembly."*
- **Implemented Changes (`public/tools/ai-dubbing.html`):**
  - **Title (`56c → 55c`):** `AI Dubbing Tool: Translate Audio & Video | PixelCraft AI` → **`AI Dubbing Tool: Speech-to-Speech Video | PixelCraft AI`** (synced `<title>`, `og:title`, `twitter:title`, JSON-LD `WebPage.name`).
  - **Meta Description (`145c → 153c`):** `Translate and dub spoken audio or video up to 20MB across 8 languages (English, Hindi, Spanish, French, German, Japanese, Korean, Arabic) online.` → **`Speech-to-speech AI dubbing for audio & video (max 20MB) in English, Hindi, Spanish, French, German, Japanese, Korean & Arabic. Free, no signup required.`** (synced `og:description`, `twitter:description`, JSON-LD `WebPage.description` + `SoftwareApplication.description`).
  - **Hero Intro (`L306`):** Added `(speech-to-speech AI dubbing)` naturally alongside verified `20MB`, `8 languages`, `Groq Whisper`, `Qwen`, `Google TTS`, `FFmpeg`, and zero voice cloning disclosures.
  - **Related Tool Card Fix (`L596`):** Replaced `"Losslessly optimize high-resolution media with client-side WebAssembly."` → `"Compress JPG, PNG, and WebP photos toward 20KB–200KB limits locally in browser Canvas."`
- **Supporting Blog Fix:** Fixed raw `$F_0$` LaTeX in `/blog/ai-voice-dubbing-and-speech-translation.html` (`L196`).
- **Cannibalization Check:** Blog `ai-voice-dubbing-and-speech-translation.html` (`0/2`, pos `10.0`) explains neural concepts; tool `ai-dubbing.html` owns transactional dubbing (`speech-to-speech`, `20MB`, `8 languages`, `no voice cloning`). Clean separation maintained.

### 2.6 Watermark Adder (`/tools/watermark-adder.html`)
- **Current Title (`55c`):** `Add Watermark to Image: Text, Logo & QR | PixelCraft AI`
- **Current Desc (`158c`):** `Add text, brand logo, QR, or invisible copyright watermarks to photos locally in browser RAM. Customize opacity, tile grid, or batch copies with zero uploads.`
- **Exact GSC Queries (`3m`):** `0` clicks / `2` impr (`pos 14.5`); Queries/Countries/Devices all `No data` (anonymized).
- **Decision:** **HOLD.** Too little data (`2` impr, indexed `Dec 17`). Honest disclosures (`5000px` cap, XMP `dc:rights`, no legal copyright guarantee) preserved.
