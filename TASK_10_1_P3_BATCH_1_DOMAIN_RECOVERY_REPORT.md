# PIXELCRAFT AI — TASK 10.1
# P3 BATCH 1: CANONICAL DOMAIN RECOVERY & INDEXING CONSISTENCY REPORT

**Date:** December 12, 2026  
**Branch:** `feature/task-8-1-1-p0-recovery`  
**Base HEAD Commit:** `e7678af`  
**Deployment Status:** **LOCAL-ONLY (UNCOMMITTED / UNSTAGED / NOT DEPLOYED)** — All fixes verified locally in isolated production-mode tests. Live `https://pixelcraft-ai-94y5.onrender.com/` remains unredirected until committed, pushed, and deployed to Render.

---

## 1. Executive Summary

Task 10.1 (P3 Batch 1) resolved the critical duplicate-domain indexing exposure identified during the Task 10.0 P3 Global Discoverability Audit without altering production configuration, Git history, or pre-existing P2 Batch 1–3 modifications:

1. **Duplicate Render Hostname Consolidation (`301` Single-Hop):** Updated the global production redirect middleware in `server.js` (`L39-92`) so `GET` and `HEAD` requests hitting the exact legacy Render host `pixelcraft-ai-94y5.onrender.com`, `www.pixelcraftaitools.com`, or plaintext `http://pixelcraftaitools.com` permanently redirect in a single `301` hop to `https://pixelcraftaitools.com` with full path and query string preserved.
2. **Untrusted Header & Loop Hardening:** Replaced direct interpolation of `req.headers['host']` in redirect construction with a fixed `CANONICAL_PUBLIC_ORIGIN = 'https://pixelcraftaitools.com'`, CRLF stripping, leading multi-slash normalization (`^\/{2,}` -> `/`), and exact host matching (`normalizeRequestHost()`). Exempted non-`GET`/`HEAD` requests, `/api/health`, `/api/health/ready`, `localhost`/dev runs (`NODE_ENV !== 'production'` and `!process.env.RENDER`), PR previews (`IS_PULL_REQUEST === 'true'`), and unrelated `*.onrender.com` hostnames.
3. **Blog Duplicate-Canonical Resolution:** Removed the redundant `<link rel="canonical" ...>` tag from the non-indexed redirect stub `public/blog.html` while keeping `<meta name="robots" content="noindex, follow" />` and updating `server.js` (`L5047-5051`) to preserve query parameters during the `301` consolidation of `/blog.html`, `/blog`, and `/blog/` -> `/blog/index.html`.
4. **Full Verification Pass:** New Batch 1 domain suite `test_task10_batch1_domain.js` passed `20/20`, all 3 Python SEO/tool/indexing checks passed (`EXIT_SEO=0`, `EXIT_TOOLS=0`, `EXIT_IDX=0` with `0` duplicate canonicals), and all P0/P1/P2, privacy, retention, Control Room v2, and phishing security suites passed (`0` failures across all 14 executed commands).

---

## 2. Initial Root Cause

1. **Missing Render Hostname & Host Header Trust (`server.js` prior to Batch 1):**
   - The previous HTTPS/www middleware only checked `process.env.NODE_ENV === 'production'`, `proto !== 'https'`, and `host.startsWith('www.')`.
   - Requests to `pixelcraft-ai-94y5.onrender.com` over HTTPS satisfied both checks (`proto === 'https'` and not `www.`), allowing Render's default `.onrender.com` hostname to serve `200 OK` across the homepage, `robots.txt`, tool pages, and assets.
   - `http://www.pixelcraftaitools.com` required two hops (first HTTPS/www handling or untrusted `Host` reflection) because the target origin was previously built dynamically from `req.headers['host']`.
2. **Blog Stub Canonical Warning (`public/blog.html`):**
   - `public/blog.html` contained `<meta name="robots" content="noindex, follow" />`, `<meta http-equiv="refresh" content="0; url=/blog/index.html" />`, and `<link rel="canonical" href="https://pixelcraftaitools.com/blog/index.html" />`.
   - Static auditing in `scripts/verify_indexing_technical_issues.py` flagged `public/blog.html` and `public/blog/index.html` under `Canonicals with multiple source files`, and `server.js` (`L5048`) dropped query strings when redirecting `/blog.html`, `/blog`, or `/blog/`.

---

## 3. Existing Git Branch and HEAD

Captured via read-only `git` inspection after final edits:

- **Branch:** `feature/task-8-1-1-p0-recovery`
- **HEAD Commit:** `e7678af`
- **Pre-Task-10.1 Workspace State:** `STAGED=0`, `MODIFIED_UNSTAGED=54`, `UNTRACKED=18` (all P2 Batch 1–3 changes and reports preserved intact).
- **Post-Task-10.1 Workspace State:** `STAGED=0`, `MODIFIED_UNSTAGED=55` (`+public/blog.html`; `server.js` was already modified in P2 Batch 1/2), `UNTRACKED=20` (`+test_task10_batch1_domain.js`, `+TASK_10_1_P3_BATCH_1_DOMAIN_RECOVERY_REPORT.md` after report creation).

---

## 4. Files Modified and Created

### Modified in Task 10.1 (P3 Batch 1)
- `server.js` (also carries preserved P2 Batch 1 & Batch 2 changes):
  - `L39-92`: Fixed canonical origin constants (`CANONICAL_PUBLIC_ORIGIN`, `CANONICAL_PUBLIC_HOST`, `CANONICAL_WWW_HOST`, `LEGACY_RENDER_HOST`), `normalizeRequestHost()`, `buildCanonicalRedirectTarget(req)`, and single-hop `301` canonical middleware.
  - `L5047-5051`: Updated `app.get(['/blog.html', '/blog', '/blog/'], ...)` to preserve query parameters in `res.redirect(301, '/blog/index.html' + queryString)`.
- `public/blog.html`:
  - Removed conflicting `<link rel="canonical" ...>` tag from the `noindex, follow` redirect stub (`L1-16`).

### Created in Task 10.1 (P3 Batch 1)
- `test_task10_batch1_domain.js`: Dedicated 20-check automated domain, redirect-safety, preview/dev isolation, static canonical/OG/Twitter/JSON-LD check, and 42-URL sitemap parity regression suite.
- `TASK_10_1_P3_BATCH_1_DOMAIN_RECOVERY_REPORT.md`: This report.

### Explicitly Untouched
- All 16 tool pages, blog articles, `public/robots.txt`, `public/sitemap.xml`, `data/telemetry_fallback.json`, `.env`, Render config (`render.yaml`), GitHub workflow (`.github/workflows/devsecops.yml`), and all P0/P1/P2 code and reports were preserved without regression.

---

## 5. Exact Redirect Implementation

From `server.js` (`L39-92`):

```javascript
const CANONICAL_PUBLIC_ORIGIN = 'https://pixelcraftaitools.com';
const CANONICAL_PUBLIC_HOST = 'pixelcraftaitools.com';
const CANONICAL_WWW_HOST = 'www.pixelcraftaitools.com';
const LEGACY_RENDER_HOST = 'pixelcraft-ai-94y5.onrender.com';

function normalizeRequestHost(rawHostHeader) {
  const raw = String(rawHostHeader || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const bracketEnd = raw.indexOf(']');
    return bracketEnd !== -1 ? raw.slice(0, bracketEnd + 1) : raw;
  }
  return raw.split(':')[0];
}

function buildCanonicalRedirectTarget(req) {
  const rawUrl = String(req.originalUrl || '/').replace(/[\r\n]/g, '');
  const qIdx = rawUrl.indexOf('?');
  const rawPath = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
  const query = qIdx === -1 ? '' : rawUrl.slice(qIdx);
  let safePath = rawPath.replace(/^\/{2,}/, '/');
  if (!safePath.startsWith('/')) safePath = '/' + safePath;
  return CANONICAL_PUBLIC_ORIGIN + safePath + query;
}

// Enterprise SEO: Enforce HTTPS & Fixed Canonical Domain (pixelcraftaitools.com) in Production (Tasks 6.3.6 & 10.1)
app.use((req, res, next) => {
  const isProductionRuntime = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
  if (!isProductionRuntime || process.env.IS_PULL_REQUEST === 'true') {
    return next();
  }

  // Never alter POST/PUT/DELETE/webhook API payloads or internal health-check probes
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next();
  }
  if (req.path === '/api/health' || req.path === '/api/health/ready') {
    return next();
  }

  const host = normalizeRequestHost(req.headers['host']);
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isInsecureHttp = Boolean(protoHeader) && protoHeader !== 'https';

  if (
    host === LEGACY_RENDER_HOST ||
    host === CANONICAL_WWW_HOST ||
    (host === CANONICAL_PUBLIC_HOST && isInsecureHttp)
  ) {
    return res.redirect(301, buildCanonicalRedirectTarget(req));
  }

  next();
});
```

And blog consolidation (`server.js` `L5047-5051`):

```javascript
// 2. Canonical Redirect: Consolidate legacy /blog.html and directory /blog onto /blog/index.html
app.get(['/blog.html', '/blog', '/blog/'], (req, res) => {
  const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
  res.redirect(301, '/blog/index.html' + queryString);
});
```

---

## 6. Before-and-After HTTP Behaviour

> **Important Note:** Live production (`https://pixelcraft-ai-94y5.onrender.com/`) has **not** yet received this unpushed local change. The "After" column below reflects verified behavior on an isolated local `server.js` instance running with `NODE_ENV=production`, `RENDER=true`, and `IS_PULL_REQUEST=false` inside `test_task10_batch1_domain.js`.

| Request Pattern | Before (Verified P3 Audit Live / Prior Local Behavior) | After (Verified Local Production-Simulation `server.js`) |
|---|---|---|
| `GET https://pixelcraft-ai-94y5.onrender.com/` | Live `200 OK` (duplicate site served) | `301 -> https://pixelcraftaitools.com/` |
| `HEAD https://pixelcraft-ai-94y5.onrender.com/` | `200 OK` | `301 -> https://pixelcraftaitools.com/` |
| `GET https://pixelcraft-ai-94y5.onrender.com/robots.txt` | Live `200 OK` | `301 -> https://pixelcraftaitools.com/robots.txt` |
| `GET https://pixelcraft-ai-94y5.onrender.com/sitemap.xml` | `200 OK` | `301 -> https://pixelcraftaitools.com/sitemap.xml` |
| `GET https://pixelcraft-ai-94y5.onrender.com/tools/smart-resize.html?preset=upsc&dpi=300` | `200 OK` on Render host | `301 -> https://pixelcraftaitools.com/tools/smart-resize.html?preset=upsc&dpi=300` |
| `GET https://pixelcraft-ai-94y5.onrender.com/blog/?utm=a` | `200 OK` on Render host | `301 -> https://pixelcraftaitools.com/blog/?utm=a`, then `301 -> /blog/index.html?utm=a` -> `200 OK` |
| `GET https://pixelcraft-ai-94y5.onrender.com/logo.webp?v=6` | `200 OK` on Render host | `301 -> https://pixelcraftaitools.com/logo.webp?v=6` |
| `GET http://pixelcraftaitools.com/tools/exif-viewer.html?tab=hex` | `301` using `req.headers['host']` | `301 -> https://pixelcraftaitools.com/tools/exif-viewer.html?tab=hex` (fixed origin, 1 hop) |
| `GET http://www.pixelcraftaitools.com/robots.txt` | `301` (multi-hop if scheme differed) | `301 -> https://pixelcraftaitools.com/robots.txt` (single hop) |
| `GET https://WWW.PIXELCRAFTAITOOLS.COM/?utm=2` | Case-sensitive `startsWith('www.')` miss | `301 -> https://pixelcraftaitools.com/?utm=2` (case-normalized, 1 hop) |
| `GET //evil.example.com/path` on `www.` / Render host | Potential scheme-relative ambiguity | Normalized to `https://pixelcraftaitools.com/evil.example.com/path` (never leaves `pixelcraftaitools.com`) |
| `GET /api/health` on `pixelcraft-ai-94y5.onrender.com` (`http`) | `200 OK` JSON | `200 OK` JSON (`live: true`) — never broken by redirect |
| `POST /api/scan-link` on `pixelcraft-ai-94y5.onrender.com` | `200 OK` JSON | `200 OK` JSON (`verdict.tier === 'SSRF_BLOCKED'`) — POST semantics intact |
| `GET /` on `localhost` / `127.0.0.1` (even in prod sim) | `200 OK` | `200 OK` (no redirect) |
| `GET /` on `other-preview-123.onrender.com` / `IS_PULL_REQUEST=true` / `NODE_ENV=development` | `200 OK` | `200 OK` (no redirect) |

---

## 7. Canonical and Metadata Audit

Verified across all `46` HTML files under `public/` (via `test_task10_batch1_domain.js`, `verify_all_seo.py`, `verify_all_tools.py`, and `verify_indexing_technical_issues.py`):

- **Zero `.onrender.com` references:** `0` occurrences across all HTML files in `public/` (canonical tags, `og:url`, `og:image`, `twitter:image`, internal links, and JSON-LD blocks).
- **Zero `www.` canonical or `og:url` references:** All indexable pages declare `https://pixelcraftaitools.com/...`.
- **Title & Description Compliance (`verify_all_seo.py`):** `0` titles > 60 chars, `0` meta descriptions > 160 chars, `0` duplicate titles, `0` duplicate descriptions across all `46` HTML pages.
- **Heading & Alt Integrity (`verify_all_seo.py`):** `0` heading-hierarchy skips across `37` content pages, `1` primary `<h1>` per content page, `0` missing `<img>` `alt` attributes, and `/download-app.html` linked internally by `4` pages.
- **Tool Guide Depth (`verify_all_tools.py`):** All `16/16` tools pass (`~1,850`–`3,183` guide words per tool, complete guide sections & footers).
- **Internal Links (`verify_indexing_technical_issues.py`):** `0` internal links pointing to `/index.html` (all root links target `/`).

---

## 8. `robots.txt` and `sitemap.xml` Audit

- **`public/robots.txt` (`L1-11`):**
  - `User-agent: *`, `Allow: /`
  - Disallows only non-public/ephemeral/auth endpoints (`/auth/`, `/logout`, `/api/`, `/uploads/`). Does not block CSS, JS, tools, or images.
  - Declares primary sitemap exclusively: `Sitemap: https://pixelcraftaitools.com/sitemap.xml`.
- **`public/sitemap.xml` (`42` `<loc>` URLs):**
  - Every `<loc>` uses `https://pixelcraftaitools.com/...` (`0` `onrender.com`, `0` `www.`, `0` `http://`).
  - All `42` `<loc>` entries map to existing disk HTML files, match each file's `<link rel="canonical">` and `og:url`, and contain zero `noindex` directives.
  - Excludes only the `4` intentional non-indexed utility/stub/auth files (`public/blog.html`, `public/hub.html`, `public/login.html`, `public/offline.html`), each verified with `noindex`.

---

## 9. Blog Redirect / Canonical Correction

- **Canonical Route Decision:** Preserved `https://pixelcraftaitools.com/blog/index.html` as the established canonical blog hub (matching `public/sitemap.xml` and existing `public/blog/index.html` canonical, `og:url`, and JSON-LD `CollectionPage` / `BreadcrumbList` URLs without invalidating existing indexed URLs).
- **Stub Cleanup (`public/blog.html` `L1-16`):** Removed the redundant `<link rel="canonical" href="https://pixelcraftaitools.com/blog/index.html" />` while retaining `<meta name="robots" content="noindex, follow" />` and `<meta http-equiv="refresh" content="0; url=/blog/index.html" />`.
- **Express Route Normalization (`server.js` `L5047-5051`):** `/blog.html`, `/blog`, and `/blog/` all issue a `301` redirect to `/blog/index.html` while preserving query parameters.
- **Verification:** `python scripts/verify_indexing_technical_issues.py` reported an empty `Canonicals with multiple source files` list (`0` warnings) and `GET /blog.html?tag=privacy` resolved cleanly without loops to `https://pixelcraftaitools.com/blog/index.html?tag=privacy` (`200 OK`).

---

## 10. Test Commands and Exact PASS/FAIL Results

All commands below were executed cleanly **after** all Batch 1 code and test edits:

| Command | Scope | Result |
|---|---|---|
| `node test_task10_batch1_domain.js` | Render 301s, WWW/HTTP single-hop 301s, query/path preservation, open-redirect & Host-spoof guards, health & POST API preservation, preview/dev isolation, blog redirect, static HTML & 42-URL sitemap parity | **PASS — 20 passed, 0 failed (`EXIT_10_1=0`)** |
| `python scripts/verify_all_seo.py` | Titles, descriptions, duplicates, H1-H4 hierarchy, orphan check (`/download-app.html`), image `alt`s across `46` pages | **PASS — 0 issues (`EXIT_SEO=0`)** |
| `python scripts/verify_all_tools.py` | Content word counts, guide section & footer checks across all `16` tools | **PASS — 16/16 tools PASS (`EXIT_TOOLS=0`)** |
| `python scripts/verify_indexing_technical_issues.py` | Sitemap (`42`) vs public HTML (`46`), duplicate canonicals, `/index.html` internal links | **PASS — 0 duplicate canonicals, 0 broken `index.html` links (`EXIT_IDX=0`)** |
| `node test_task8_1_1_p0_recovery.js` | P0 public access, backup file `404` checks, Consent Mode v2 (Headless Chrome), all 16 tools browser & logic smoke, trust claims | **PASS — 45 passed, 0 failed (`EXIT_811=0`)** |
| `node test_task9_batch1_p1.js` | Batch 1 security/correctness fixes, live `.env` Gemini `VERIFIED_SAFE` score, PDF/Dubbing validation, rate limits, CDP UI checks | **PASS — 22 passed, 0 failed (`EXIT_B1=0`)** |
| `node test_task9_batch2_reliability.js` | Batch 2 `/api/health` & `/ready`, Multer JSON & 4-arg error middleware, pre-Multer rate limits, Forensic Sanitizer `Buffer.lastIndexOf`, WCTSE/AVR gating | **PASS — 14 passed, 0 failed (`EXIT_B2=0`)** |
| `node test_task9_batch3_perf.js` | Batch 3 image formats, SW v10, Desktop+Mobile `CLS <= 0.02`, auth dedup, all 16 tool pages browser smoke, offline JSZip/ExifReader | **PASS — 9 passed, 0 failed (`EXIT_B3=0`)** |
| `node test_phishing_forensics_v4.js` | AEGIS-URL v4.0 accuracy, SSRF IPv4/IPv6/mapped/compressed/expanded/DNS-rebinding, RDAP redirects, rate/batch limits, TLS XSS | **PASS — 104 passed, 0 failed (`EXIT_PHISH=0`)** |
| `node test_phase6_security.js` | Deploy path blocking, OAuth open redirect, SSRF, AI rate limits, no-store headers, HMAC seal, cookie flags | **PASS — 7/7 passed (`EXIT_P6=0`)** |
| `node test_admin_hardening.js` | Timing-safe admin key, 5-attempt lockout, CSRF/origin validation, path traversal, schema & view leakage checks | **PASS — 7/7 passed (`EXIT_ADM=0`)** |
| `node test_privacy_compliance.js` | `docs/privacy-data-inventory.md` & cross-site privacy/disclosure parity | **PASS — 12/12 passed (`EXIT_PRIV=0`)** |
| `node test_retention_suite.js` | 24h PDF cleanup, 180-day TrapLog TTL & legalHold exemption, session window | **PASS — 8/8 passed (`EXIT_RET=0`)** |
| `node test_controlroom_v2.js` | Tool registry, telemetry sanitization, proxy IP extraction, admin auth, live radar, maintenance 503, IP masking & DNT/GPC | **PASS — 15/15 passed (`EXIT_CRV2=0`)** |

---

## 11. Any Remaining Warnings

1. **Live Production Still Serves Duplicate Render Hostname Until Deployed:** Because no commit/push/deploy was executed in Batch 1, `https://pixelcraft-ai-94y5.onrender.com/` continues returning `200 OK` on Render until the combined P2 + P3 Batch 1 release is committed, pushed, and deployed.
2. **Blog Canonical URL Uses `/blog/index.html`:** Extending the existing canonical URL (`https://pixelcraftaitools.com/blog/index.html`) was kept intentionally to preserve existing sitemap and backlink equity without introducing unnecessary URL migration risk in Batch 1; `/blog`, `/blog/`, and `/blog.html` all `301` consistently to `/blog/index.html`.
3. **Environmental Gaps Previously Logged in P2 Remain Unchanged Locally:** Local `ffmpeg` binary in Windows `PATH` and standalone `test_ssrf_and_prod.js` against a manually bound `localhost:8080` remain out-of-scope environment limitations unchanged from P2 Batch 2/3.

---

## 12. Git Status (Staged, Modified, and Untracked)

Verified against `git status --porcelain=v1` on `feature/task-8-1-1-p0-recovery` (HEAD `e7678af`):

- **Staged Files (`0`):** None.
- **Modified Unstaged Tracked Files (`55`):**
  - `data/telemetry_fallback.json`
  - `public/about-us.html`
  - `public/blog.html` *(Task 10.1 P3 Batch 1)*
  - 16 blog pages under `public/blog/` (`index.html` + 15 articles)
  - `public/contact-us.html`, `public/cookies-policy.html`, `public/css/style.css`, `public/data-practices.html`, `public/disclaimer.html`, `public/download-app.html`, `public/hub.html`, `public/index.html`, `public/js/phishing-forensics.js`, `public/js/utils.js`, `public/login.html`, `public/logo.jpg`, `public/offline.html`, `public/og-image.png`, `public/privacy-policy.html`, `public/security-whitepaper.html`, `public/sw.js`, `public/terms-conditions.html`
  - All 16 tool HTML files under `public/tools/`
  - `server.js` *(P2 Batch 1/2 + Task 10.1 P3 Batch 1)*
  - `utils/phishingIntelEngine.js`
- **Untracked Files (`20` including this report):**
  - `TASK_8_0_AI_CRAWLER_ACCESSIBILITY_MATRIX.md`, `TASK_8_0_AI_SEARCH_GEO_MASTER_AUDIT.md`, `TASK_8_0_AI_VISIBILITY_MEASUREMENT_PLAN.md`, `TASK_8_0_BRAND_AND_SOCIAL_AUTHORITY_AUDIT.md`, `TASK_8_0_COMPETITOR_AND_MARKET_RESEARCH.md`, `TASK_8_0_IMPLEMENTATION_ROADMAP.md`, `TASK_8_0_TOOL_AND_CONTENT_GEO_AUDIT.md`
  - `TASK_8_1_1_P0_PRODUCTION_RECOVERY_REPORT.md`
  - `TASK_9_0_P2_PRODUCT_QUALITY_AUDIT.md`, `TASK_9_0_P2_BATCH_3_PERFORMANCE_REPORT.md`
  - `TASK_10_0_P3_GLOBAL_DISCOVERABILITY_AUDIT.md`
  - `TASK_10_1_P3_BATCH_1_DOMAIN_RECOVERY_REPORT.md` *(Task 10.1 P3 Batch 1)*
  - `public/js/vendor/exif-reader.js`, `public/logo.png`, `public/logo.webp`, `public/og-image.jpg`
  - `test_task9_batch1_p1.js`, `test_task9_batch2_reliability.js`, `test_task9_batch3_perf.js`
  - `test_task10_batch1_domain.js` *(Task 10.1 P3 Batch 1)*

---

## 13. Production Deployment Verification Checklist (Run After Future Commit, Merge & Deploy)

Do **not** mark the live Render duplicate domain as resolved until the release is deployed and every check below passes against live endpoints:

```bash
# 1. Exact Render hostname permanently 301-redirects with paths & query parameters
curl -I "https://pixelcraft-ai-94y5.onrender.com/"
curl -I "https://pixelcraft-ai-94y5.onrender.com/robots.txt"
curl -I "https://pixelcraft-ai-94y5.onrender.com/sitemap.xml"
curl -I "https://pixelcraft-ai-94y5.onrender.com/tools/image-compressor.html?q=80"

# 2. WWW & HTTP variants resolve in a single 301 hop to apex HTTPS
curl -I "http://pixelcraftaitools.com/"
curl -I "https://www.pixelcraftaitools.com/"
curl -I "http://www.pixelcraftaitools.com/robots.txt"

# 3. Primary domain, health check, robots, sitemap, blog stub, and 16 tools stay healthy
curl -fsS "https://pixelcraftaitools.com/api/health"
curl -I "https://pixelcraftaitools.com/blog.html"
curl -fsS "https://pixelcraftaitools.com/robots.txt" | head -n 20
```

4. Re-submit `https://pixelcraftaitools.com/sitemap.xml` and request de-indexing/inspection of any previously crawled `pixelcraft-ai-94y5.onrender.com` URLs in Google Search Console & Bing Webmaster Tools once live `301` responses are confirmed.

---

## 14. Recommended Next P3 Batch

**P3 Batch 2 — Internal Linking Architecture, Blog-to-Tool Funneling & Rich Entity Schema Refinement** (scoped to the approved roadmap in `TASK_10_0_P3_GLOBAL_DISCOVERABILITY_AUDIT.md`):
- Strengthen contextual internal linking between all 16 tools and their companion research blog guides (plus homepage/blog discovery paths).
- Audit and standardize `SoftwareApplication`, `BreadcrumbList`, `BlogPosting`, and `Organization` JSON-LD consistency across tools and articles without introducing unsupported claims or artificial markup.
- Prepare Batch 2 content/intent improvements strictly for tools identified with highest search-intent gaps (e.g., exam photo size/KB presets, image-to-exact-KB workflows, PDF/metadata guides) while preserving P2 performance gains.
