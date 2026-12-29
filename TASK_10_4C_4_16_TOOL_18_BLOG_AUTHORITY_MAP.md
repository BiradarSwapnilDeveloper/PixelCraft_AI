# PIXELCRAFT AI — BATCH 4C.4: 16-TOOL & 18-BLOG AUTHORITY SUPPORT MAP

**Audit Date:** December 21, 2026  
**Verified Coverage:** **16/16** tools (`data-geo-fact-sheet="true"`, FAQs `8–15`, external spec references `1–5`) + **18/18** blogs (`<figure role="img"><svg>` diagrams present, external references `1–12`).  
**Note on Inlink Counts:** Counts below reflect path-prefixed references (`/tools/...` and `/blog/...`) from `public/tools/*.html` and `public/blog/*.html` (`map34.json`) — sibling relative links without prefix are additional.

---

## 1. Six Tier-1 Priority Tools (Deep Authority & Promotion Support)

| # | Tool (`canonical`) | Main Topic & Primary Intent | Primary Supporting Blog(s) | Authoritative External Spec / Reference | Target Community / Channel | Research Asset Tie-In | GEO Fact Sheet / FAQs |
|---:|---|---|---|---|---|---|---|
| 1 | **QR Code Generator** (`/tools/qr-generator.html`) | Static 14-mode QR creation with logo & SVG export (**zero UPI**, never expires) | `qr-code-security-quishing-and-malicious-redirects.html` | ISO/IEC 18004 (`iso.org/standard/62021.html`) | AlternativeTo (`QRCode Monkey`), Product Hunt, indie business/print forums | Defanged quishing + Error Correction Level H demo | `Yes` / `15` FAQs / `3` ext refs |
| 2 | **Images to PDF** (`/tools/images-to-pdf.html`) | Local browser bundling of JPG/PNG scans into `A4`/`Letter`/Auto PDF (memory-bound, no watermarks) | `compiling-scanned-images-to-pdf-documents.html` | ISO 32000-2 PDF (`iso.org/standard/75839.html`) | AlternativeTo (`Smallpdf`/`iLovePDF`), SaaSHub, Indian student forums | India exam/document PDF rejection troubleshooting matrix | `Yes` / `9` FAQs / `1` ext ref |
| 3 | **Format Converter** (`/tools/format-converter.html`) | Local Canvas PNG/JPG/WebP/AVIF conversion | `mastering-lossless-image-compression-for-web.html` | AOMedia AVIF, Google WebP, WHATWG Canvas | DEV.to, DevHunt (`Tier B`), frontend/web-perf communities | Real 6-image Canvas PNG/JPG/WebP/AVIF byte benchmark | `Yes` / `8` FAQs / `5` ext refs |
| 4 | **PDF to Link** (`/tools/pdf-to-link.html`) | Temporary `<=50MB` PDF upload → `24h` auto-deleted shareable web link + QR | `securing-pdfs-redaction-metadata-stripping-and-encryption.html`, `compiling-scanned-images-to-pdf-documents.html` | ISO 32000-2 + explicit `24h` retention transparency | SaaSHub, Product Hunt, resume/portfolio-sharing communities | Safe temporary sharing vs encrypted cloud vault comparison | `Yes` / `13` FAQs / `2` ext refs |
| 5 | **AI Dubbing** (`/tools/ai-dubbing.html`) | Short-clip `<=20MB` audio/video dubbing across `8` languages (`Whisper + Qwen + TTS + FFmpeg`, no voice cloning) | `ai-voice-dubbing-and-speech-translation.html` | FFmpeg docs, W3C Web Audio | Multilingual creator & indie podcaster communities | Real 60s English↔Hindi clip latency & quality notes | `Yes` / `12` FAQs / `3` ext refs |
| 6 | **Watermark Adder** (`/tools/watermark-adder.html`) | Client-side batch text/logo copyright watermarking | `image-watermarking-and-copyright-protection.html` | W3C Canvas compositing, C2PA / IPTC copyright refs | AlternativeTo (`Watermarkly`), photographer & e-commerce seller groups | Visible diagonal watermark vs IPTC/C2PA ownership guide | `Yes` / `10` FAQs / `3` ext refs |

---

## 2. Remaining Ten Tools (Tier-2 Targeted Authority Support)

| # | Tool (`canonical`) | Main Topic & Primary Intent | Primary Supporting Blog(s) | Authoritative External Reference | Target Community / Channel | Research Asset Tie-In | GEO / FAQs / Ext |
|---:|---|---|---|---|---|---|---|
| 7 | **Image Compressor** (`/tools/image-compressor.html`) | Local byte-target compression (`20KB–200KB`) | `mastering-lossless-image-compression-for-web.html`, `passport-and-exam-photo-resizing-guide.html` | W3C PNG, `web.dev` LCP | AlternativeTo (`TinyPNG`), Indian exam aspirant communities | 6-image `20KB/50KB/100KB/200KB` Canvas benchmark | `Yes` / `8` / `3` |
| 8 | **Smart Resize** (`/tools/smart-resize.html`) | 25 exam/passport/social resize presets (PNG export + JPG handoff) | `passport-and-exam-photo-resizing-guide.html` | Official `UPSC`, `SSC`, `IBPS`, `Passport Seva` PDFs | Indian exam prep & cyber café forums | Official dimension/KB verification checklist | `Yes` / `11` / `5` |
| 9 | **AI Captions** (`/tools/ai-captions.html`) | Hybrid `<=100MB` transcription (`13` modes incl. Hindi/Urdu/Roman Urdu) + `SRT`/`VTT`/`TXT`/`JSON` + burn-in | `ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html` | W3C WebVTT, W3C WAI Captions | Creator communities (Shorts/Reels/educators) | Real Hinglish code-switched accuracy & timing test | `Yes` / `8` / `2` |
| 10 | **Phishing Scanner** (`/tools/phishing-scanner.html`) | Server-assisted URL triage (`15`-URL batch, `DNS`/`TLS`/`RDAP`/`jsQR` + optional Gemini) | `the-dangers-of-phishing-and-homograph-attacks.html`, `qr-code-security-quishing-and-malicious-redirects.html` | `cybercrime.gov.in`, RFC 3492/5890, Unicode TR36, RFC 9083 | Cyber-hygiene & consumer-safety communities | 10 defanged SMS/WhatsApp/QR attack pattern guide | `Yes` / `9` / `4` |
| 11 | **EXIF Viewer** (`/tools/exif-viewer.html`) | Local GPS/EXIF/IPTC/XMP inspection + fast EXIF strip | `exif-metadata-privacy-risks-and-removal.html` | CIPA EXIF / IPTC Photo Metadata | Privacy/OSINT forums, DevHunt (`Tier B`) | Synthetic GPS-tagged JPEG inspection walkthrough | `Yes` / `8` / `3` |
| 12 | **Digital Fingerprint Wiper** (`/tools/digital-fingerprint-wiper.html`) | Local metadata clean + frequency-domain PRNU disruption | `what-is-prnu-sensor-fingerprinting.html` | IEEE TIFS PRNU DOI (`10.1109/TIFS.2006.873602`) | Privacy researchers, DEV.to technical cross-post | PRNU vs EXIF explanation article | `Yes` / `9` / `1` |
| 13 | **Forensic Sanitizer** (`/tools/forensic-sanitizer.html`) | Server-RAM `Sharp` re-encode + EOF marker check + `HMAC-SHA256` seal (not AV) | `image-polyglots-eof-payloads-and-forensic-sanitization.html` | W3C PNG, OWASP File Upload Cheat Sheet, Sharp docs | **Hacker News**, AppSec/DEV.to communities | Harmless synthetic polyglot `hexdump`/`pngcheck` lab | `Yes` / `9` / `3` |
| 14 | **Audio Steganography** (`/tools/audio-steganography.html`) | Local WAV/MP4 AES container embedding + ZIP armor UI | `complete-guide-to-image-steganography.html` | RIFF/WAVE, ISO BMFF, NIST AES / WebCrypto | Cryptography & CTF learning communities | Social-compression survivability comparison | `Yes` / `9` / `3` |
| 15 | **Advanced Decoy** (`/tools/advanced-decoy.html`) | Dual-password plausible deniability image steganography | `dual-password-steganography-plausible-deniability-guide.html` | NIST FIPS 197 (AES), WebCrypto, Reed-Solomon | InfoSec education *(already cited in Google Grounding exploratory check!)* | Honest cryptographic limits (`SHA-256` KDF, no "undetectable" claim) | `Yes` / `11` / `2` |
| 16 | **Color Palette** (`/tools/color-palette.html`) | Local k-means HEX/RGB copy + PNG swatch strip export | `color-palette-extraction-and-design-systems.html` | W3C CSS Color Level 4 | AlternativeTo (`Coolors`), UI/design beginner communities | Clean palette swatch accessibility pairing note | `Yes` / `9` / `2` |

---

## 3. All 18 Blog Articles — Authority & Editorial Interest Map

| # | Blog Article (`public/blog/...`) | Supporting Tool(s) | SVG / Ext Refs | Original Research / Editorial Angle | Relevant Community / External Platform |
|---:|---|---|---:|---|---|
| 1 | `ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html` | `ai-captions`, `ai-dubbing` | `SVG` / `3` ext | Real Hinglish `SRT` vs `VTT` timing & burn-in benchmark | Creator forums, DEV.to web-media |
| 2 | `ai-voice-dubbing-and-speech-translation.html` | `ai-dubbing`, `ai-captions` | `SVG` / `3` ext | Speech pipeline tradeoffs (Whisper + Qwen + TTS + FFmpeg) | Indie creator & AI localization readers |
| 3 | `browser-side-vs-server-side-file-processing.html` | Pillar linking `10+` tools | `SVG` / `1` ext | Reference architecture (`11` client / `4` server / `1` hybrid) | **Hacker News**, SaaSHub/Product Hunt trust link |
| 4 | `color-palette-extraction-and-design-systems.html` | `color-palette`, `watermark-adder` | `SVG` / `3` ext | Median-cut / k-means quantization visual walkthrough | Frontend/design education blogs |
| 5 | `compiling-scanned-images-to-pdf-documents.html` | `images-to-pdf`, `pdf-to-link` | `SVG` / `3` ext | Mobile scan-to-A4 PDF memory & margin guide | Student & office productivity communities |
| 6 | `complete-guide-to-image-steganography.html` | `audio-steganography`, `advanced-decoy` | `SVG` / `1` ext | LSB fragility vs social-platform recompression | CTF & CS student study groups |
| 7 | `dual-password-steganography-plausible-deniability-guide.html` | `advanced-decoy` | `SVG` / `2` ext | Realistic duress-layer threat model & limits | InfoSec & cryptography education blogs |
| 8 | `exif-metadata-privacy-risks-and-removal.html` | `exif-viewer`, `forensic-sanitizer` | `SVG` / `3` ext | Photo GPS leak case patterns & verification steps | Consumer privacy & OSINT educators |
| 9 | `how-honeypots-and-canary-tokens-detect-breaches.html` | `phishing-scanner`, `advanced-decoy` | `SVG` / `3` ext | Defensive deception primer citing MITRE ATT&CK / NIST | Blue-team & AppSec learner communities |
| 10 | `image-polyglots-eof-payloads-and-forensic-sanitization.html` | `forensic-sanitizer`, `exif-viewer` | `SVG` / `3` ext | **Flagship DEV.to #1:** `EOI`/`IEND` forward parsing + `Sharp` | **DEV.to, Hashnode, AppSec** *(cited on Bing AIO + Google Grounding!)* |
| 11 | `image-watermarking-and-copyright-protection.html` | `watermark-adder`, `color-palette` | `SVG` / `4` ext | Visible vs metadata copyright protection limits | Photography & e-commerce seller forums |
| 12 | `mastering-lossless-image-compression-for-web.html` | `image-compressor`, `format-converter` | `SVG` / `4` ext | **Flagship DEV.to #3:** Canvas PNG/WebP/AVIF real byte benchmark | **DEV.to, Hashnode, web-perf** *(highest GSC impressions!)* |
| 13 | `passport-and-exam-photo-resizing-guide.html` | `smart-resize`, `image-compressor`, `format-converter`, `images-to-pdf` | `SVG` / `12` ext | Official `UPSC`/`SSC`/`IBPS`/`Passport Seva` verified spec guide | Indian student forums & exam resource hubs |
| 14 | `qr-code-security-quishing-and-malicious-redirects.html` | `qr-generator`, `phishing-scanner` | `SVG` / `3` ext | ISO/IEC 18004 anatomy + quishing defense checklist | Security awareness trainers & IT admins |
| 15 | `securing-pdfs-redaction-metadata-stripping-and-encryption.html` | `pdf-to-link`, `images-to-pdf` | `SVG` / `1` ext | Visual blackout vs true redaction + temporary sharing limits | Legal/HR/privacy-conscious office readers |
| 16 | `the-dangers-of-phishing-and-homograph-attacks.html` | `phishing-scanner`, `qr-generator` | `SVG` / `3` ext | Punycode (`xn--`), confusable scripts & RFC 3492/5890 | India SMS/WhatsApp consumer-safety educators |
| 17 | `understanding-ai-prompt-injection-attacks.html` | `phishing-scanner` (security pillar) | `SVG` / `1` ext | OWASP LLM Top 10 prompt-injection taxonomy | AI engineering & AppSec study groups |
| 18 | `what-is-prnu-sensor-fingerprinting.html` | `digital-fingerprint-wiper`, `exif-viewer` | `SVG` / `1` ext | **Flagship DEV.to #2:** PRNU vs EXIF technical explainer | **DEV.to, Hashnode**, privacy-research readers |

*(Note: All internal links use canonical paths; zero unrelated cross-links or artificial loops proposed; zero existing high-performing pages rewritten in this batch.)*
