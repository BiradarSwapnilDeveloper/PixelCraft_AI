# PixelCraft AI - Privacy & Data Processing Inventory
**Document Version:** 1.0.0  
**Effective Date:** October 11, 2026  
**Classification:** Technical Source of Truth  
**Repository Branch:** `feature/advanced-cicd`

---

## 1. Scope & Verification Standards

This document establishes the technical source of truth for all data collection, browser versus server processing boundaries, storage mechanisms, retention schedules, and external third-party data transfers across the PixelCraft AI platform.

### Evidence Classification Legend
Every statement and behavior in this inventory is categorized into one of the following evidence tiers:
* **`[VERIFIED IN CODE]`**: Inspected directly in the local application source code with exact file and line references.
* **`[VERIFIED BY TEST]`**: Validated through programmatic unit/integration tests running against the actual codebase.
* **`[VERIFIED IN PRODUCTION]`**: Validated in a deployed production environment (e.g., live cloud database indexes, DNS, SSL termination).
* **`[PARTIALLY VERIFIED]`**: Partially supported by code, but subject to operational latency, schedule intervals, or external factors.
* **`[EXTERNAL PROVIDER PRACTICE]`**: Data handling governed by a third party's external privacy policy and terms.
* **`[UNVERIFIED]`**: Behavior depends on runtime environment variables or external infrastructure that cannot be inspected locally.

---

## 2. Tool-by-Tool Technical Inventory

### 2.1 Core Client-Side Utilities (Zero Server Upload)

The following tools execute **100% within the client browser's local sandbox**. No file bytes, image pixel arrays, or decrypted text payloads are transmitted across the network to PixelCraft AI servers or any third-party infrastructure.

| Tool Name | Source File | Technologies Used | Network Transmissions | Storage Medium | Retention & Cleanup | Evidence Tier |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Image Compressor** | `public/tools/image-compressor.html` | HTML5 Canvas, `canvas.toBlob()`, FileReader | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Image Filters** | `public/tools/image-filters.html` | Canvas 2D Context, CSS image-rendering | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Watermark Adder** | `public/tools/watermark-adder.html` | Canvas 2D Context, Font API | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Format Converter** | `public/tools/format-converter.html` | Canvas image encoders (JPEG, PNG, WebP) | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Smart Resize** | `public/tools/smart-resize.html` | Canvas dynamic aspect-ratio scaling | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **EXIF Viewer** | `public/tools/exif-viewer.html` | `exif-js` client-side binary parser | Optional link to Google Maps if user clicks coords | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Digital Fingerprint Wiper** | `public/tools/digital-fingerprint-wiper.html` | Canvas re-rasterization, Gaussian PRNU dithering, `piexif.js` (Zero user-tracing watermark) | None (0 bytes uploaded; optional consented usage telemetry strictly uses `/24` masked IP, 30d TTL) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Audio Steganography** | `public/tools/audio-steganography.html` | Web Audio API / PCM Spread-Spectrum + ISO-BMFF box muxing (`PX-AUD-*` / `PX-VID-*` integrity tag) | None (0 media bytes uploaded; disclosed non-content integrity/session tag retained up to 180d only when telemetry consent or signed-in security applies) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Decoy Steganography** | `public/tools/advanced-decoy.html` | Canvas ImageData LSB, CryptoJS AES-256 | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |
| **Images to PDF** | `public/tools/images-to-pdf.html` | `jspdf` browser bundle | None (0 requests) | Browser volatile RAM | Discarded on tab close/reload | `[VERIFIED IN CODE]` |

---

### 2.2 Server-Assisted & Network-Active Tools

The following tools transmit data to the PixelCraft AI backend server or third-party cloud APIs to perform operations that cannot be completed within browser JavaScript alone.

#### Tool: PDF to Link (`public/tools/pdf-to-link.html`)
* **Endpoint:** `POST /api/upload-pdf` (`server.js:L1345-1353`) `[VERIFIED IN CODE]`
* **Data Collected:** User-uploaded PDF document (max 50MB).
* **Storage Location:** Persistent server disk storage at `public/uploads/pdf/<shortId>.pdf`. `[VERIFIED IN CODE]`
* **Database Storage:** Zero (0 bytes). File payloads, document contents, and text are NEVER written to MongoDB Atlas or database collections. `[VERIFIED IN CODE]`
* **Public Access:** File is accessible to anyone possessing the short link (`/p/:id`). `[VERIFIED IN CODE]`
* **Retention Mechanism:** Evaluated by `cleanupExpiredPdfs(maxAgeMs = 24 * 60 * 60 * 1000)` (`server.js:L1356-1385`). Files with `now - stats.mtimeMs > 24 hours` are unlinked with `fs.promises.unlink()`. `[VERIFIED IN CODE]`
* **Cleanup Schedule:** Runs once on server startup, and once every 60 minutes thereafter via `setInterval(..., 60 * 60 * 1000)`. `[VERIFIED IN CODE]`
* **Deletion Limitations & Exceptions:** `[PARTIALLY VERIFIED]`
  1. Because sweeps run hourly, an expired file may remain on disk for up to 24 hours and 59 minutes before the next scheduled pass.
  2. If the hosting container goes to sleep (e.g. Render inactivity spin-down), scheduled ticks pause until the server restarts.
  3. Operating system file locks (`EBUSY`) defer deletion to subsequent sweeps.
* **Third-Party Transfers:** None. `[VERIFIED IN CODE]`
* **Authentication Required:** No. `[VERIFIED IN CODE]`

#### Tool: AI Audio & Video Dubbing (`public/tools/ai-dubbing.html`)
* **Endpoint:** `POST /api/dub-media` (`server.js:L799-960`) `[VERIFIED IN CODE]`
* **Data Collected:** Audio or video file (max 20MB) + target language string.
* **Storage Location:**
  * In-memory buffer via `multer.memoryStorage()`. `[VERIFIED IN CODE]`
  * Ephemeral temp files in `os.tmpdir()` (`tempVideoPath`, `tempAudioPath`, `outputVideoPath`) for FFmpeg extraction and remuxing. `[VERIFIED IN CODE]`
* **Retention Mechanism:** Temporary files are **unlinked immediately** in `finally` blocks (`fs.unlinkSync()`) as soon as the response is returned. **Files are not stored for 24 hours.** `[VERIFIED IN CODE]`
* **Third-Party Recipients:**
  1. **Groq Inc. (USA):** Receives audio binary buffer for Whisper speech-to-text (`whisper-large-v3`) and transcript text for translation (`qwen/qwen3.8-27b`). `[VERIFIED IN CODE]`
  2. **Google TTS:** Receives translated text string chunks to generate synthesized speech base64 data. `[VERIFIED IN CODE]`
* **Deletion Limitations & Exceptions:** Unhandled container termination or power failures during FFmpeg processing could leave temp files in `os.tmpdir()` until OS boot cleanup. `[PARTIALLY VERIFIED]`
* **Authentication Required:** No. `[VERIFIED IN CODE]`

#### Tool: AI Captions & Transcript Studio (`public/tools/ai-captions.html`)
* **Endpoints:** `POST /api/tools/transcribe-media`, `POST /api/tools/burn-subtitles`, `GET /api/tools/captions-capabilities` (`server.js:L1609-1725`, `utils/captionEngine.js`) `[VERIFIED IN CODE]`
* **Data Collected:** Audio or video file (max 100MB / `MAX_MEDIA_SIZE_BYTES`), transcription/pacing options (`clean`/`verbatim`, `standard`/`short`), diarization toggle, visual OCR toggle, target translation language, optional custom vocabulary terms, and subtitle burn-in styling preferences (`fontSize`, `position`, `textColor`, `bgStyle`, `quality`).
* **Browser Pre-Processing & Fallback:** In browser (`public/tools/ai-captions.html`), `extractFastSpeechAudioForUpload()` may decode and compact audio locally via Web Audio `OfflineAudioContext` into mono PCM WAV (`<= 3.0MB`) in browser RAM when server FFmpeg is absent or >4MB uploads benefit on remote hosts. Burned-in video export falls back 100% locally to HTML5 Canvas + `MediaRecorder` when server FFmpeg is unavailable. `[VERIFIED IN CODE]`
* **Storage Location:**
  * Ephemeral disk upload directory (`os.tmpdir()/pixelcraft_captions_tmp`) via `multer.diskStorage()` + randomized FFmpeg scratch files in `os.tmpdir()` (`.ogg`/`.mp3`/`.flac`, `.csv`, `.ass`, keyframe video slices, resized 512p 1fps `.mp4`, and burned `.mp4` output). `[VERIFIED IN CODE]`
  * Inline base64 fast-path (`<= 10MB` `INLINE_FAST_PATH_BYTES` / adaptive 10–22s PTS-locked `16kHz` mono Opus/MP3/FLAC chunks with `silencedetect` VAD anchors) sent directly over HTTPS with zero persistent cloud file registration; oversized files (>10MB non-chunked / full visual video) use transient Gemini Files API upload (`ai.files.upload`). `[VERIFIED IN CODE]`
* **Retention Mechanism:** Local temp uploads, Opus/MP3/FLAC/CSV/ASS/segment scratch files, and FFmpeg output `.mp4` files are **unlinked immediately** in `finally` / `res`/`stream` completion handlers (`unlinkQuietly` / `fs.promises.unlink()`), backed by a startup and 30-minute orphan sweep (`sweepOrphanCaptionFiles`, `> 30 * 60 * 1000` ms) in `server.js`. Stateless SSE calls (`gemini-3.5-flash-lite` primary + Flash fallbacks) and optional `store: false` Interactions calls are used, and any Gemini Files API upload is explicitly deleted via `ai.files.delete()` in `finally`. Zero media bytes are stored in MongoDB. `[VERIFIED IN CODE]`
* **Third-Party Recipients:**
  1. **Google LLC — Gemini API (`v1beta` REST & `@google/genai`):** Receives transient 16kHz audio chunks (or sampled 640p 1fps video / Files API upload when visual context is enabled) for speech transcription, acoustic timestamp alignment, speaker diarization, summarization, and translation (`gemini-3.5-transcribe` with `store: false`, `gemini-3.5-flash-lite`, `gemini-flash-lite-latest`, `gemini-3.5-flash`). `[VERIFIED IN CODE]`
* **Authentication Required:** No (unless toggled by Control Room maintenance/login policy; localhost dev bypass excluded). `[VERIFIED IN CODE]`

#### Tool: Forensic Image Sanitizer (`public/tools/forensic-sanitizer.html`)
* **Endpoints:** `POST /api/tools/forensic-sanitize` and `POST /api/tools/verify-seal` (`server.js:L1762-1887`) `[VERIFIED IN CODE]`
* **Data Collected:** Raw user image file uploaded via multipart `FormData`.
* **Storage Location:** Server volatile memory (`multer.memoryStorage()`). Processed via `Sharp` and `ExifReader`. `[VERIFIED IN CODE]`
* **Retention Mechanism:** In-memory request lifecycle only. Sanitized output returned as base64 JPEG/PNG. Never written to server disk. `[VERIFIED IN CODE]`
* **Third-Party Transfers:** None. `[VERIFIED IN CODE]`
* **Deletion Limitations & Exceptions:** Memory buffer dereferenced by Node.js garbage collection upon response completion. `[VERIFIED IN CODE]`
* **Authentication Required:** No. `[VERIFIED IN CODE]`

#### Tool: Phishing & Threat Link Scanner (`public/tools/phishing-scanner.html`)
* **Endpoint:** `POST /api/scan-link` (`server.js:L1210-1275`) `[VERIFIED IN CODE]`
* **Data Collected:** Target URL string submitted by user.
* **Storage Location:** In-memory processing buffer. Not written to database or persistent disk. `[VERIFIED IN CODE]`
* **Processing Workflow:** Backend runs regex heuristics for homograph punycode, typosquatting, raw IP routing, and TLD reputation. URL shorteners are unmasked via `fetch(target, { method: 'HEAD' })`. `[VERIFIED IN CODE]`
* **Third-Party Recipients:** If `process.env.HF_API_KEY` is present, the URL and heuristic score are sent to **Hugging Face Inference API** for contextual threat analysis. `[VERIFIED IN CODE]`
* **Retention Mechanism:** Ephemeral; discarded upon response delivery. `[VERIFIED IN CODE]`
* **Authentication Required:** No. `[VERIFIED IN CODE]`

#### Tool: Next-Gen QR Code Studio (`public/tools/qr-generator.html`)
* **Execution Mode:** 100% Client-side browser execution via `qr-code-styling.js`, `jsQR.min.js`, `jszip.min.js`, pure-JS GIF89a encoder, and W3C Web Crypto API (`PBKDF2` + `AES-GCM-256`). Zero server uploads and zero external API calls. `[VERIFIED IN CODE]`
* **Optional Permission Notice:** In Geo Location mode, clicking *Use Current GPS* requests optional browser geolocation (`navigator.geolocation` with `enableHighAccuracy: true`) strictly in local browser RAM to pre-fill Latitude/Longitude; users can decline permission anytime and enter coordinates manually with zero transmission to any server. `[VERIFIED IN CODE]`
* **Capabilities Covered:** 15 static payload encoders (URL + inline UTM tags, Wi-Fi, vCard 3.0, Social, PDF link, Multi-URL `hub.html#`, Optional Browser-Gated Scheduled Time Passes, App, WhatsApp, SMS, Email, Phone, UPI, Geo, Event, Plain Text), 82+ styles (Social, 32+ Fantasy scenic worlds, sculpted 3D relief, watercolor/oil paintings, blueprints/diagrams, custom uploaded photo scenes & Funny cards), 22 illustrated frames (clean frameless None default), optional uploaded logo dominant color quantization, local camera/image QR decoding (`Permissions-Policy: camera=(self), geolocation=(self)`), Batch ZIP packaging, GIF/MP4/WebM kinetic export, and encrypted `PCQR1:` secret QR vaults. `[VERIFIED IN CODE]`
* **Storage Location:** Volatile browser RAM only (optional user style presets saved strictly locally in browser `localStorage` under `pc_qr_presets`; Scheduled Passes sync countdown clock cleanly via header-only `HEAD /` without transmitting URL hash payloads). `[VERIFIED IN CODE]`
* **Third-Party Recipients:** None. `[VERIFIED IN CODE]`
* **Authentication Required:** No. `[VERIFIED IN CODE]`

---

## 3. User Accounts, Sessions & Security Logging

### 3.1 User Authentication (`models/User.js` & `server.js`)
* **Provider:** Google OAuth 2.0 via Passport.js (`server.js:L319-350`). `[VERIFIED IN CODE]`
* **Persisted Fields:**
  * `googleId`: Unique Google identifier string.
  * `name`: Profile display name.
  * `email`: Primary account email address.
  * `avatar`: Public Google profile photo URL.
  * `toolsUsedCount`: Integer counter.
  * `loginCount`, `logoutCount`: Integer counters.
  * `totalTimeSpentSeconds`, `activeTimeSpentSeconds`: Engagement duration counters.
  * `createdAt`, `lastLogin`, `lastActiveAt`, `lastToolUsed`, `lastIp`: Timestamps, last tool ID, and security IP address.
  * `isBanned`, `banUntil`, `banReason`, `restrictedTools`, `warningHistory`, `banHistory`, `telemetryOptOut`: Security, moderation, and user privacy opt-out controls.
  * `toolUsageHistory`: Capped rolling array (up to 250 entries) of `{ sessionId, toolId, toolName, usedAt, durationSeconds, activeSeconds, idleSeconds, subFeatures, mode, outputFormat, forensicId, ipAddress, deviceType, browser }` retained on active account until user erasure via `POST /api/user/delete`.
* **Non-Content Feature Telemetry (`models/ToolTelemetryEvent.js`):**
  * Records non-content feature & security attribution metadata (`toolId`, `eventType`, `subFeature`, `mode`, `outputFormat`, `sizeBucket`, `forensicId`, `ipAddress`, `ipMasked`, `geo`, `activeDeltaSeconds`, `idleDeltaSeconds`, `hourIst`, `deviceType`, `browser`, `os`). Raw image/PDF bytes, filenames, URLs scanned, QR secrets, and passwords are strictly stripped and never stored.
  * **Strict Consent & Signal Enforcement:** Unauthenticated guest telemetry requires explicit opt-in consent (`cookieConsent=accepted` or `pc_consent_v1=true`) prior to session creation or transmission (`public/js/utils.js`), and both client and server (`utils/telemetryStore.js`) automatically honor Global Privacy Control (`Sec-GPC: 1` / `navigator.globalPrivacyControl`), Do Not Track (`DNT: 1`), `pc_telemetry_optout`, and user account `telemetryOptOut` (`POST /api/user/telemetry-preference`).
  * **IP Minimization & Tiered Retention:** For normal guest usage telemetry (`!isAuthenticated && !forensicId`, including Next-Gen QR Studio and Digital Fingerprint Wiper), raw IP addresses are truncated in RAM to **`/24` (IPv4)** or **`/48` (IPv6)** subnets (`ipMasked: true`) prior to persistence and retained for a **30-Day** rolling TTL (`expiresAt`); approximate city/region/country/ISP (`geo`) is resolved transiently in memory during ingest (`https://ipwho.is` / `https://ipapi.co` over HTTPS TLS or reverse-proxy headers) and the raw guest IP is discarded immediately without persistence. Unmasked attribution IPs and Same-IP registered-account correlation apply strictly to authenticated account security, honeytoken traps (`TrapLog`), and explicitly disclosed integrity/provenance exports (`forensicId` on Audio/Video Steganography & Forensic Sanitizer) under the **180-Day** security TTL. `[VERIFIED IN CODE]`
* **Fields NEVER Persisted:** Passwords, Google OAuth `accessToken`, Google OAuth `refreshToken`. `[VERIFIED IN CODE]`
* **Session Cookie:** `connect.sid`. Configured with `maxAge: 30 * 24 * 60 * 60 * 1000` (**30 Days rolling persistent cookie**) in `server.js:L36` and backed by MongoDB `connect-mongo`. `[VERIFIED IN CODE]`
* **Logout Destruction:** `GET /logout` and `GET /auth/switch-account` call `req.logout()`, `req.session.destroy()`, and `res.clearCookie('connect.sid')`. `[VERIFIED IN CODE]`
* **Account Deletion:** Both self-service (`POST /api/user/delete`) and administrative (`POST /api/admin/delete-user`) endpoints delete the `User` record via `User.findByIdAndDelete`, cascade-purge associated `ToolTelemetryEvent` documents via `telemetryStore.purgeUserTelemetry`, and terminate any active session. `[VERIFIED IN CODE]`

### 3.2 Security Honeypots & Active Defense Logs (`models/TrapLog.js`)
* **Trigger:** Traps requests containing canary API keys or decoy credentials via `middlewares/honeytokenTrap.js`. `[VERIFIED IN CODE]`
* **Persisted Fields:** `tokenId`, `ipAddress`, `location`, `isp`, `userAgent`, `method`, `endpoint`, `payloadSent`, `timestamp`, `expiresAt`, `legalHold`, `legalHoldReason`. `[VERIFIED IN CODE]`
* **Data Sanitization:** Keys matching `/password|pass|secret|token|key|auth|cookie|session|credential|admin/i` are redacted to `[REDACTED]`. Strings exceeding 500 characters are truncated. `[VERIFIED IN CODE]`
* **Third-Party Transmissions:**
  * Attacker IP is queried against `https://ipwho.is/{ip}` over encrypted HTTPS TLS for OSINT location/ISP (`middlewares/honeytokenTrap.js`). `[VERIFIED IN CODE]`
  * Notification with masked IP (`.xxx.xxx`) is sent to administrator via Telegram Bot API. `[VERIFIED IN CODE]`
* **Retention Schedule:** **180 Days** default rolling window per Indian CERT-In Direction 2(iv). Enforced by MongoDB TTL index on `expiresAt`. `[VERIFIED IN CODE]` & `[VERIFIED BY TEST]`
* **Legal Hold Exception:** When `legalHold: true`, `expiresAt` is set to `null`, suspending TTL auto-deletion during active investigations. `[VERIFIED IN CODE]` & `[VERIFIED BY TEST]`

---

## 4. Cookies & Consent Management (`public/js/cookie-consent.js`)

* **Essential Cookies:**
  * `connect.sid`: HTTP-only session cookie for authenticated Google login. Duration: **30 Days (Rolling)**. `[VERIFIED IN CODE]`
  * `localStorage.cookieConsent`: Stores `'accepted'` or `'rejected'`. Duration: Persistent in browser local storage. `[VERIFIED IN CODE]`
  * `localStorage.pc_consent_v1`: Stores `'true'` or `'false'`. Duration: Persistent in browser local storage. `[VERIFIED IN CODE]`
* **Analytics Cookies (Optional):**
  * `_ga`, `_gid`, `_ga_*`: Google Analytics (ID: `G-9EK2GY31YP`). Blocked until user clicks "Accept All". `[VERIFIED IN CODE]`
* **Advertising Cookies (Optional):**
  * `__gads`, `__gpi`: Google AdSense (Client: `ca-pub-3788374704176398`). Blocked until user clicks "Accept All". `[VERIFIED IN CODE]`

---

## 5. Third-Party Provider Data Matrix

| Provider | Purpose | Data Transmitted | Legal Basis / Policy Reference |
| :--- | :--- | :--- | :--- |
| **Google LLC (Gemini API, USA)** | AI Captions Speech Transcription, Diarization & Translation (`gemini-3.5-transcribe`, `gemini-3.5-flash-lite`) | Transient 16kHz audio chunks / sampled video & caption options (`store: false`, `ai.files.delete()` cleanup) | User action initiating AI Captions `[VERIFIED IN CODE]` / `[EXTERNAL PROVIDER PRACTICE]` |
| **Groq Inc. (USA)** | Whisper Audio Transcription & LLM Translation | Raw audio media stream and transcript text strings | User consent upon initiating AI Dubbing `[EXTERNAL PROVIDER PRACTICE]` |
| **Google LLC (USA)** | Text-to-Speech (Google TTS API) | Translated text strings | User consent upon initiating AI Dubbing `[EXTERNAL PROVIDER PRACTICE]` |
| **Hugging Face Inc. (USA)** | Optional Phishing Threat Reasoning (`zephyr-7b-beta`) & AudioLDM2 (SFX) | Heuristic URL threat summaries when `HF_API_KEY` is configured | Ephemeral server inference `[EXTERNAL PROVIDER PRACTICE]` |
| **Direct Email (SMTP)** | Contact form message delivery | Name, email address, message payload | Legitimate interest for responding to inquiries `[VERIFIED IN CODE]` |
| **Google LLC (USA)** | Google Analytics (GA4) | Aggregated site interaction metrics, anonymized IP | User consent via Cookie Consent Banner `[EXTERNAL PROVIDER PRACTICE]` |
| **Google LLC (USA)** | Google AdSense | Advertising personalization cookies and device metadata | User consent via Cookie Consent Banner `[EXTERNAL PROVIDER PRACTICE]` |
| **Telegram FZ-LLC** | Admin incident alerts & registration notifications | Admin notification text with masked IP (`.xxx.xxx`) and user email | Legitimate security and operational monitoring `[EXTERNAL PROVIDER PRACTICE]` |
| **ipwho.is / ipapi.co (HTTPS TLS)** | Geolocation enrichment for honeypot intrusions & transient session Geo | Security trap / consented session IP over encrypted HTTPS only | Legitimate security interest under CERT-In forensics & 6h server RAM cache `[EXTERNAL PROVIDER PRACTICE]` |

---

## 6. Prohibited Terminology & Marketing Boundaries

To prevent misleading claims, the following terms are **prohibited across all PixelCraft AI documentation and marketing**:
1. ❌ **"Zero-Knowledge"** when describing standard client-side browser execution. (Use: *"Client-Side Browser-Sandboxed Architecture"*).
2. ❌ **"100% Anonymous"** or **"Guaranteed Anonymity"**. (Use: *"Metadata Removal with Statistical Disruption"*).
3. ❌ **"Files never leave your device"** on network-assisted tools (Forensic Sanitizer, AI Dubbing, AI Captions & Transcript Studio, PDF-to-Link, Phishing Scanner).
4. ❌ **"Guaranteed Immediate Deletion"** when referring to cron jobs or TTL monitors. (Use: *"Scheduled 24-Hour Purge Window"* or *"Automated TTL Monitor"*).
5. ❌ **"Immune to Law Enforcement"** or absolute cryptographic guarantees.
