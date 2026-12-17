# PIXELCRAFT AI — TASK 10.5 (BATCH 5): HIGH-TRAFFIC SCALABILITY, EDGE CDN & RELIABILITY AUDIT

**Audit Date:** December 14, 2026  
**Baseline Commit:** `a4933151e12fc47a5ed56ff2d602389a40b7d09a` (`main`)  
**Planning Horizon:** Preparing safely toward high-traffic scale (~`500,000` visits/day long-term target; strictly planning/baseline until measured capacity & infra upgrades are approved).  
**Audit Mode:** Read-only code, DNS, HTTP edge, database schema, and tool-weight inspection (zero production changes made).

---

## 1. Executive Scalability Reality Check

**Current production cannot sustain ~500,000 daily visits (~`6 req/s` average, ~`30–100+ req/s` burst plus heavy media uploads & telemetry pings) without architectural upgrades.** Direct inspection on December 14, 2026 identifies six measured infrastructure bottlenecks:

1. **Zero CDN Edge Caching Today (`cf-cache-status: DYNAMIC` on 100% of Routes):** DNS (`NS`) sits on Hostinger DNS-Parking (`atlas.dns-parking.com`), pointing `A` directly to Render Ingress (`216.24.57.1`). Render's built-in managed Cloudflare proxy passes **every** HTML page, CSS, JS, and WebP logo straight to Oregon (`gcp-us-west1-1`) as `cf-cache-status: DYNAMIC` (`380–1,841 ms` TTFB in Mumbai `BOM`).
2. **Single `plan: free` Render Web Service (`render.yaml`):** Free tier instances enforce cold sleep on inactivity, tight memory (`~512 MB` container cap), shared fractional CPU, and ephemeral local disk (wiping `public/uploads/pdf/*.pdf` on every deploy/restart).
3. **Synchronous Multi-Provider GeoIP Lookup Storm (`utils/telemetryStore.js:462-520`):** Without an edge proxy passing `cf-ipcity`, `recordTelemetryEvent` runs up to **4 serial HTTPS API calls** (`ipwho.is` -> `ipinfo.io` -> `get.geojs.io` -> `ipapi.co`, up to `2.5s` `Promise.race` blocking response) per new IP once the `2,000`-entry `ipGeoCache` rotates—at high traffic, external GeoIP APIs will throttle/ban the Render egress IP and stall telemetry endpoints.
4. **Unbatched MongoDB Heartbeat Write Amplification (`utils/telemetryStore.js:1061`, `utils.js:1473`):** Clients post `/api/telemetry/heartbeat` every `15s` when active; each event performs an immediate `ToolTelemetryEvent.create()` updating **6 MongoDB indexes**, and authenticated events mutate an unbounded `user.toolUsageHistory` embedded array (`models/User.js`). At 500k DAU, that equals ~**1.5M–4M writes/day** plus `16 MB` BSON document growth risk on heavy users.
5. **Compute & RAM Contention in the Web Process:** `Sharp` (`50 MB` images), `ffmpeg` subprocesses (`AI Captions`, `AI Dubbing`), Python `WCTSE`/`AVR-SHIELD`, and Express JSON parsing all share one Node process & container RAM ceiling.
6. **Non-Cluster Rate Limiters, Small PDF Token Space & Remaining External CDNs:** Over a dozen per-IP `new Map()` limiters reset on deploy and do not share state across replicas (`publicAiRateLimiterMap` at `server.js:2007` also lacks expiry pruning); `/api/upload-pdf` uses `crypto.randomBytes(3)` (`24-bit` IDs) on ephemeral container disk; and `5` client tools still depend on external CDNs (`cdnjs`, `unpkg`, `jsdelivr`) preventing full offline/edge reliability.

---

## 2. Task 5.1 — Verified Infrastructure & Origin Baseline (`Dec 14, 2026`)

| Component | Current Verified State | Measured Evidence / File Reference |
|---|---|---|
| **Authoritative DNS** | **Hostinger DNS** (`hyperion.dns-parking.com`, `atlas.dns-parking.com`), SOA `2026121001` | `pixelcraftaitools.com A -> 216.24.57.1`; `www CNAME -> pixelcraft-ai-94y5.onrender.com -> gcp-us-west1-1.origin.onrender.com.cdn.cloudflare.net` (`216.24.57.16/18`). |
| **Compute Hosting** | Render Web Service (`render.yaml`, `plan: free`, `node:20.18.2-alpine3.21` + `ffmpeg` in `Dockerfile`) | Live origin `gcp-us-west1-1` (Oregon US-West). Cold-container / uncached live TTFB from Mumbai (`BOM`): **`380–1,841 ms`**. |
| **Origin HTTP Stack** | Express `5.2.1` (`server.js`), `express.json({ limit: '20mb' })`, `multer` (`20MB` dub, `50MB` sanitize/PDF, `100MB` captions/video) | No `compression()` middleware in `package.json`/`server.js` (edge handles `br`, origin sends raw HTML e.g. `357 KB` `qr-generator.html`). Emits **`X-Powered-By: Express`** and duplicate **`Vary: Accept-Encoding, Accept-Encoding`**. |
| **Edge Cache Headers** | `cf-cache-status: DYNAMIC` observed across `/`, `/tools/*.html`, `/css/style.css?v=2`, `/js/utils.js`, `/logo.webp?v=6`, `/og-image.jpg`, `/sitemap.xml` | Origin `Cache-Control` headers ARE valid (`s-maxage=300, swr=600` for anonymous HTML; `max-age=604800` for logo/OG; `no-store` for `/api/*`, `/auth/*`, `/login.html`, `/hub.html`, cookie sessions), **but Render's pass-through proxy never caches them (`DYNAMIC`)**. |
| **Database & Sessions** | Mongoose `9.12.2` + `connect-mongo` (`touchAfter: 24h`, `ttl: 30d`), `ControlRoomConfig` `10s` RAM cache | Single `mongoose.connect(dbTarget.uri, { serverSelectionTimeoutMS: 5000 })`; no explicit `maxPoolSize`/`minPoolSize`/`socketTimeoutMS`. Local fallback JSON (`audit_fallback.json`, `telemetry_fallback.json`). |
| **Health & Lifecycle** | `GET /api/health`, `/api/health/ready`, graceful `SIGTERM`/`SIGINT` (`5s` force drain), `unhandledRejection` fatal vs operational isolation | Live `/api/health` (`Dec 14`): `200 OK`, `persistenceMode: mongodb`, `checks: { app: ok, database: connected }`. |

---

## 3. Task 5.2 — Cloudflare Edge Optimization Plan (Why Dynamic + Safe Cache Rules)

### Why HTML & Assets Currently Return `cf-cache-status: DYNAMIC`
DNS (`Resolve-DnsName`) proves `pixelcraftaitools.com` points Hostinger `A` directly to Render (`216.24.57.1`), **not** through a customer-controlled Cloudflare proxy zone. Render's internal Cloudflare ingress forwards every web service request dynamically to Oregon.

### Safe Edge Migration & Cache Rules Plan (Requires Owner DNS/Cloudflare Approval)
1. **Put `pixelcraftaitools.com` behind an owner-managed Cloudflare Zone** (transferring NS from `dns-parking.com` -> Cloudflare Free DNS, `SSL/TLS: Full (Strict)`, `A/CNAME` proxied `Orange Cloud` pointing to Render's origin hostname `pixelcraft-ai-94y5.onrender.com`).
2. **Exact Cache Rule #1 — Bypass Sensitive & Personalized Traffic (Always First Priority):**
   - **Match:** Hostname = `pixelcraftaitools.com` AND (`URI Path starts with /api/` OR `/auth/` OR `/p/` OR `/uploads/` OR `/controlroommanage` OR `URI Path equals /logout` OR `/login.html` OR `/hub.html` OR `Cookie contains connect.sid=`)
   - **Action:** **Bypass Cache** (`Eligible for cache = false`). Preserves P0/Batch 2 security & privacy isolation 100%.
3. **Exact Cache Rule #2 — Immutable / Versioned Static Assets (`logo.*`, `og-image.*`, `/js/*`, `/css/*`, `/icons/*`, fonts):**
   - **Action:** **Eligible for Cache**, Respect Origin `Cache-Control` (serve cached edge asset cleanly from Mumbai/Singapore/EU/US PoPs in `< 40 ms`).
4. **Exact Cache Rule #3 — Anonymous Public HTML (`/` + `/tools/*.html` + `/blog/*.html` + legal docs):**
   - **Prerequisite:** Already guarded by `server.js:5357-5389` (`no-store` when `connect.sid` cookie exists; `public, max-age=0, s-maxage=300, stale-while-revalidate=600` + `Vary: Accept-Encoding` when anonymous; zero user-specific data inside HTML!).
   - **Action:** **Eligible for Cache**, Respect Origin `s-maxage=300` (5-minute edge TTL + 10-minute background revalidation -> absorbs >95% of viral/crawler traffic at edge with zero origin load!).
   - **Cache Invalidation Note:** On Control Room `requireLoginForTools` toggle (`true`), either purge Cloudflare cache via API webhook or wait <= `300s` (`s-maxage=300`), noting `/api/auth/status` stays uncached (`no-store`) and enforces immediate live runtime gate via `enforceClientToolLoginWall` alongside server enforcement once purged!
5. **Origin Header Hygiene Fix (Zero Edge Side-Effect):**
   - Remove duplicate `Vary: Accept-Encoding` setting in `server.js` (so Cloudflare doesn't see `Accept-Encoding, Accept-Encoding`) and add `app.disable('x-powered-by')` + Express `compression()` for clean origin-to-edge compressed payloads.

---

## 4. Tasks 5.3, 5.4 & 5.5 — Backend Bottlenecks, 16-Tool Load Profile & Upload Reliability

### 4.1 Critical Code Bottlenecks Observed (`server.js` & `telemetryStore.js`)

| Severity | Finding & Location | Impact Under High Traffic (`50k–500k DAU`) | Safe Remediation |
|---|---|---|---|
| **P0** | **`resolveIpGeo` synchronous external cascade (`telemetryStore.js:425-535`, `1014-1020`)** | `ipGeoCache` max `2,000` entries -> constant eviction under traffic spikes -> up to 4 serial `axios.get` external HTTP calls blocking telemetry responses & exhausting outbound sockets/quotas. | Read Cloudflare edge headers (`cf-ipcity`, `cf-region`, `cf-ipcountry`) automatically once proxied; move GeoIP lookup strictly async/offline (`maxmind-db` / GeoLite2 in-memory lookup `O(1)` microseconds, zero external HTTP wait!) and expand LRU cache cleanly. |
| **P0** | **15-second heartbeat unbatched DB write (`utils.js:1473`, `telemetryStore.js:1061`)** | Every active tab sends `/api/telemetry/heartbeat` every `15s`, writing 1 MongoDB doc + 6 index updates each, plus growing `User.toolUsageHistory` array (`User.js:4-26`). | Sample/aggregate heartbeats (`30s–60s` or flush on `pagehide`/milestone), buffer non-auth telemetry in memory batches (`insertMany` every 2–5s), and cap/roll `User.toolUsageHistory` (last 100 entries) so User docs never hit BSON `16 MB`. |
| **P1** | **Web-Process Media Compute (`server.js:1788, 2110, 4484, 4830`)** | `Sharp` 50MB raw buffer expansion (`~150–300 MB` RSS per concurrent decode), `ffmpeg` (`AI Dubbing` / `AI Captions`), and Python `WCTSE`/`AVR` run inside the same Node instance. `2–3` simultaneous uploads on `512 MB` RAM will crash Node (`OOM`). | Bound concurrent media/Sharp jobs via explicit semaphore (e.g. max `2` concurrent heavy `ffmpeg`/`Sharp` jobs -> HTTP `503 Busy, retry shortly` before memory exhaustion), stream uploads directly rather than full base64 responses where possible, and isolate worker Tier on paid multi-worker/queue when traffic warrants. |
| **P1** | **`publicAiRateLimiterMap` lacks bucket pruning (`server.js:2007-2026`)** | Unlike `consumeWindowBudget` (`server.js:3452`, prunes >5,000), `publicAiRateLimiterMap`, `telemetryIpLimiter`, `adminLoginAttempts`, and `contactRateLimiter` never purge expired IP keys—slow RAM leak under distributed traffic. | Route all IP rate limiters through bounded `consumeWindowBudget` (`LRU/TTL sweep`), and prepare optional Redis rate-limit store adapter for multi-instance deployment. |
| **P1** | **Ephemeral `24-bit` local PDF storage (`server.js:3650-3727`)** | `crypto.randomBytes(3)` (`16.7M` IDs -> collision risk grows cleanly above thousands of uploads) saved to container disk (`/public/uploads/pdf/`) and lost on Render restarts/redeploys. | Increase ID entropy (`crypto.randomBytes(12)` base64url / hex `96-bit`) without breaking `/p/:id` regex; plan S3/R2 object storage (`presigned / stream`) once persistent multi-instance horizontal scaling begins. |
| **P2** | **CORS / `trust proxy` / Multer & `sw.js` Offline Resilience** | `5` client tools load external CDNs (`crypto-js`, `piexifjs`, `leaflet`, `jspdf`, `Sortable`), `qr-generator.html` is `354.7 KB` raw (`85.6 KB` br), and `public/sw.js:34` skips caching `/tools/`. | Vendor `crypto-js` (`node_modules/crypto-js` already present locally!), `piexifjs`, `jspdf`, `Sortable`, `katex` safely under `public/js/vendor/` so `100%` of client tools become zero-CDN & resilient; keep external `leaflet` map tiles progressive only. |

### 4.2 Independent Load Profile Across All 16 Tools

| Execution Group | Tools Covered | CPU / Memory Bottleneck Location | Concurrency & Scaling Implication |
|---|---|---|---|
| **100% Client-Side Static (`10` tools)** | `image-compressor`, `format-converter`, `qr-generator`, `smart-resize`, `images-to-pdf`, `exif-viewer`, `watermark-adder`, `color-palette`, `digital-fingerprint-wiper`, `advanced-decoy` | **Zero server compute!** Server only delivers static HTML/CSS/JS/vendor assets; heavy CPU/RAM runs inside user's browser sandbox. | **Scales toward `500k+ DAU` easily at low cost once Cloudflare Edge + SW cache serve HTML/static assets (`HIT`) and external CDNs are vendored locally!** Telemetry ping batching is the only server-write bottleneck for these 10 tools. |
| **Server Security & Triage (`2` tools)** | `phishing-scanner`, `pdf-to-link` | Scanner waits on external DNS/RDAP/TLS + optional Gemini (capped by `SCAN_BATCH_CONCURRENCY` & per-IP/global budgets); `pdf-to-link` buffers up to `50 MB` to local disk + `hasValidPdfMagicHeader`. | Needs `12B+` PDF IDs + external S3/R2 bucket for multi-replica PDF persistence; scanner is already concurrency-bounded (`Batch 1/P0`). |
| **Heavy Server Media / Image RAM (`4` tools)** | `forensic-sanitizer` (`50MB` Sharp), `ai-dubbing` (`20MB` FFmpeg+Groq+TTS), `ai-captions` (`100MB` Gemini+FFmpeg), `audio-steganography` video (`100MB` Python/FFmpeg) | Highest origin CPU/RAM consumption per request; `Sharp` raw image decode + FFmpeg transcoding directly contend for web event loop / `512 MB` RAM. | Cannot share free single instance at high upload rates: requires explicit server **in-flight job concurrency caps** + **Render Standard/Pro RAM upgrade** + separated worker tier once server-tool QPS grows. |

---

## 5. Tasks 5.6 & 5.7 — Database Scalability, Backups & Observability Plan

### 5.1 MongoDB Schema & Query Assessment
* **Good Existing Foundations:**
  * `ToolTelemetryEvent`: Has `expiresAt` TTL (`180d` auth/forensic, `30d` guest) + 5 compound indexes (`toolId+timestamp`, `userId+timestamp`, `sessionId+toolId`, `forensicId+timestamp`, `hourIst+toolId`).
  * `TrapLog`: Has `expiresAt` (`180d`) TTL with `partialFilterExpression: { legalHold: { $ne: true } }`.
  * `connect-mongo` uses `touchAfter: 24 * 3600` (avoids unnecessary session writes on static/API hits).
* **Observed Scaling Gaps (`Batch 5 Fixes`):**
  1. **Telemetry Write Overhead:** Index write multiplier (`6` indexes $\times$ every 15s heartbeat) + unbounded `User.toolUsageHistory` array (`models/User.js`). Recommend heartbeat batching (`>= 45s` or buffered flush) + capping `toolUsageHistory` array (`$slice: -100`).
  2. **Database Backup Truncation (`utils/dbBackup.js:30`):** Hardcodes `.limit(1000)` per collection inside a single JSON memory string written to ephemeral disk (`backups/`), and `server.js:5441` triggers `runDailyBackup` cleanly every 24h without alerting if collection exceeds 1,000 docs (silently drops users/telemetry > 1,000!) + JSON stringify RAM spike! Real production backups must rely on **MongoDB Atlas Continuous/Scheduled Cloud Snapshots**, not in-app `1,000`-row JSON dumps.
  3. **Admin Query Indexing & Pool Config:** Explicitly configure Mongoose `maxPoolSize: 20` (tuned to Atlas tier M0/M10+ limits so web instances don't exhaust Atlas M0 `500` connection cap!), `minPoolSize: 2`, `serverSelectionTimeoutMS: 5000`, `socketTimeoutMS: 30000`, and verify index coverage on `/api/admin` user search (`email`, `createdAt`, `lastActiveAt`).

### 5.2 Observability & Alerting Baseline
* **Already Present:** `GET /api/health` + `/api/health/ready` (`503` on degraded DB/fatal state), hourly RAM check (`>85%` & `>450MB` Telegram alert), hourly anomaly error-spike check (`15` errors/h in `telemetryStore.js:976`), redacted logs (`redactLogText`).
* **Missing for Scale:**
  1. Request latency histogram (`p50`, `p95`, `p99` per route group, exposed only inside Admin authenticated `/api/admin/metrics`, zero public PII).
  2. HTTP `5xx` rate & active `ffmpeg`/`Sharp` concurrency gauge (`inFlightMediaJobs`, `rejectedBusy429_503`).
  3. External health uptime monitor (e.g., UptimeRobot / Cloudflare Healthcheck hitting `/api/health/ready` every `1–5` min, alerting instantly on `503`/timeout).

---

## 6. Tasks 5.8, 5.9 & 5.10 — Safe Load-Testing Protocol, Capacity Model & DR Checklist

### 6.1 Safe Isolated Load-Testing Protocol (NEVER Run Against Production)
All load tests (`autocannon` / `k6` in isolated `127.0.0.1` test process or disposable staging container) must measure baseline **before** and **after** Batch 5 changes:
- **Phase L1 (Static & Public HTML Throughput):** Ramp `10 -> 50 -> 200` RPS over `/` and `/tools/image-compressor.html` with & without simulated Cloudflare edge cache bypass — record `p50/p95/p99`, CPU%, RSS MB, and error rate (`0%` target).
- **Phase L2 (Telemetry & Auth Concurrency):** Simulate `50 -> 200` RPS `/api/auth/status` + `/api/telemetry/event` verifying zero outbound GeoIP stalls (`<= 15 ms` p95 local JSON/DB response) & bounded Map sizes.
- **Phase L3 (Media Upload Burst):** `5 -> 15` concurrent `POST /api/tools/forensic-sanitize` (`5–20 MB` PNGs) verifying memory ceiling protection (`max in-flight` cap returns clean `503 JSON`, `0` OOM crashes, `0` leaked temp files).

### 6.2 Realistic Capacity Milestones Toward 500,000 Visits/Day
*(Engineering estimates based on architecture only — final capacity requires measured load test data in Phase L1–L3.)*
- **500,000 visits/day** $\approx$ `~5.8 visits/sec` daily average, `~20–40 visits/sec` India evening/exam-result burst ($\approx 80–200$ HTTP asset/API req/s without edge caching).
- **Step 1 (Unlocked for Free/Low Cost via Batch 5A–5B):** Owner Cloudflare Proxy (Edge caching static assets + `s-maxage=300` anonymous HTML) + zero external GeoIP HTTP stalls + origin `compression()` + vendored client JS offloads **~90% of requests for all 10 client-side tools** at the edge.
- **Step 2 (~10k–100k DAU Growth Tier):** Render **Starter / Standard** (`>= 2 GB RAM`, always-on, zero cold start) + **MongoDB Atlas M10** (dedicated IOPS & native snapshots) + heartbeat sampling (`45–60s` or milestone-only) + `max in-flight` semaphore on `Sharp`/`FFmpeg`.
- **Step 3 (~100k–500k+ DAU High-Scale Tier):** Multi-instance horizontal Node web workers behind Cloudflare + **Redis** shared rate-limiter & session/config cache + **Cloudflare R2 / S3** ephemeral `24h` lifecycle bucket replacing local `/uploads/pdf` disk + dedicated background worker tier for `AI Captions`, `AI Dubbing`, and `WCTSE/AVR`.

### 6.3 Disaster Recovery & Production Checklist (Task 5.10)
- **DevSecOps Integrity:** Preserve all 4 jobs of `.github/workflows/devsecops.yml` (`TruffleHog`, `Trivy`, `Anchore SBOM`, `Snyk`, Gemini review, Render hook + `/api/health` readiness check).
- **Rollback Plan:** Fast Render rollback to prior known-good image (`a493315`) + verified MongoDB Atlas snapshot restore (note `dbBackup.js` `1000`-doc limit must not be mistaken for full production backup!).

---

## 7. Prioritized Batch 5 Implementation Plan (Awaiting Approval)

- **Batch 5A (P0 — Zero-Cost Reliability & Latency Eliminations in Repo):**
  1. Eliminate blocking 4-provider external GeoIP cascade in `utils/telemetryStore.js` (non-blocking async enrichment or local GeoLite / header-first, `ipGeoCache` bounded safely), and add TTL eviction across ALL rate-limiter `Map`s (`publicAiRateLimiterMap`, `telemetryIpLimiter`, etc.).
  2. Add Express `compression()`, `app.disable('x-powered-by')`, fix duplicate `Vary: Accept-Encoding`, add explicit Mongoose connection pool config (`maxPoolSize`/`socketTimeoutMS`), increase `/api/upload-pdf` ID entropy (`12` bytes), and cap `User.toolUsageHistory` growth.
  3. Add explicit `Sharp` / `FFmpeg` in-flight concurrency limiter (`503 JSON` graceful backpressure before OOM) + admin-only `p95`/concurrency/error telemetry metrics.
  4. Reduce unnecessary `15s` telemetry DB write amplification (milestone-driven / batched writes / longer heartbeat interval).
- **Batch 5B (P1 — Owner-Approved Edge CDN, Offline Asset Vendoring & Isolated Load Testing):**
  1. Vendor remaining local JS dependencies (`crypto-js`, `piexifjs`, `jspdf`, `Sortable`, `katex`) & test offline PWA reliability.
  2. Execute Phases L1–L3 isolated load test benchmark (`127.0.0.1`), producing measured `p50/p95/p99` & RAM ceiling report.
  3. Provide step-by-step Cloudflare DNS + Cache Rules setup guide for owner execution on Hostinger/Cloudflare (zero unapproved DNS modifications).
