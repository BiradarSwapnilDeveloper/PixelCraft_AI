# PIXELCRAFT AI — TASK 10 BATCH 4B.4: GOOGLE INDEXING & LIVE PARITY AUDIT

**Audit Date:** December 16, 2026  
**Sources Verified:**
- Read-only Google Search Console Indexing (`sc-domain:pixelcraftaitools.com`, `Page indexing` last updated `12/11/26`, `Sitemap` last read `Dec 16, 2026`, plus 10 read-only URL Inspections)
- Direct read-only HTTP production sweep against `https://pixelcraftaitools.com/` (`commit 342d17a`) vs local candidate (`D:\AI tools Website`, uncommitted `Batch 4B.2 + Batch 4B.3 + Batch 4B.4 D1–D11`)

---

## 1. Executive Summary

- **Google Index Coverage Bottleneck (`4 Indexed` vs `43 Not Indexed`):** Google Search Console shows `sitemap.xml` is healthy (`Success`, `45` discovered URLs, last read `Dec 16, 2026`), yet **38 of 45 canonical URLs sit in `Discovered - currently not indexed`** and `1` tool (`/tools/ai-dubbing.html`) is `Crawled - currently not indexed`.
- **Legacy Render Origin History Confirmed:** Read-only inspection of `/blog/passport-and-exam-photo-resizing-guide.html` revealed referring page `https://pixelcraft-ai-94y5.onrender.com/blog/passport-and-exam-photo-resizing-guide.html` from before the Batch 1 `301` redirect took effect cleanly across live traffic.
- **Live Production (`342d17a`) Strictly Behind Local Candidate:** All 45 canonical live routes, redirects, and API health endpoints pass HTTP 200 / 301 / 404 checks, **and `live_geo_fact_sheet=False` across all 16 live tool pages**, confirming Batch 4B.2/4B.3/4B.4 SEO+GEO upgrades exist only locally today.

---

## 2. Google Search Console Page Indexing Breakdown (`Last update: 12/11/26`)

| Indexing Status Bucket | Count | Source | Details & Exact URLs Observed |
|---|---:|---|---|
| **Indexed** | **4** | Website / Google | `https://pixelcraftaitools.com/` (`Dec 12, 2026`), `/tools/image-compressor.html` (`Nov 28, 2026`), `/sitemap.xml` (`Nov 20, 2026`), `/blog/mastering-lossless-image-compression-for-web.html` (`Nov 1, 2026`) |
| **Discovered - currently not indexed** | **38** | Google systems | First detected `10/13/26`, Validation `Not Started`, `Last crawled: N/A` for all 38 (`9` info pages, `blog/index.html`, `14` blog articles, `14` tools — full list in §2.1) |
| **Page with redirect** | **4** | Website | `https://www.pixelcraftaitools.com/` (`Dec 12`), `https://pixelcraftaitools.com/index.html` (`Dec 12`), `http://www.pixelcraftaitools.com/` (`Nov 25`), `http://pixelcraftaitools.com/` (`Oct 31`) |
| **Crawled - currently not indexed** | **1** | Google systems | `https://pixelcraftaitools.com/tools/ai-dubbing.html` (Last crawled `Dec 12, 2026`) |
| **Alternate page with proper canonical tag** | **0** | Website | `0` |

### 2.1 Complete 38-URL `Discovered - currently not indexed` Inventory
- **Core / Info (`9`):** `about-us.html`, `contact-us.html`, `cookies-policy.html`, `data-practices.html`, `disclaimer.html`, `download-app.html`, `privacy-policy.html`, `security-whitepaper.html`, `terms-conditions.html`
- **Blog Hub & Articles (`15`):** `blog/index.html`, `ai-voice-dubbing-and-speech-translation.html`, `browser-side-vs-server-side-file-processing.html`, `color-palette-extraction-and-design-systems.html`, `compiling-scanned-images-to-pdf-documents.html`, `complete-guide-to-image-steganography.html`, `exif-metadata-privacy-risks-and-removal.html`, `how-honeypots-and-canary-tokens-detect-breaches.html`, `image-watermarking-and-copyright-protection.html`, `passport-and-exam-photo-resizing-guide.html`, `qr-code-security-quishing-and-malicious-redirects.html`, `securing-pdfs-redaction-metadata-stripping-and-encryption.html`, `the-dangers-of-phishing-and-homograph-attacks.html`, `understanding-ai-prompt-injection-attacks.html`, `what-is-prnu-sensor-fingerprinting.html`
- **Tools (`14`):** `advanced-decoy.html`, `ai-captions.html`, `audio-steganography.html`, `color-palette.html`, `digital-fingerprint-wiper.html`, `exif-viewer.html`, `forensic-sanitizer.html`, `format-converter.html`, `images-to-pdf.html`, `pdf-to-link.html`, `phishing-scanner.html`, `qr-generator.html`, `smart-resize.html`, `watermark-adder.html`

*(Note: The 3 Batch 3B blogs `ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html`, `image-polyglots-eof-payloads-and-forensic-sanitization.html`, and `dual-password-steganography-plausible-deniability-guide.html` were added in Dec 12–16 sitemap updates after the `12/11/26` Page Indexing snapshot and show `sitemap.xml` discovery in live URL Inspection.)*

---

## 3. Sitemap Status & Read-Only URL Inspection Results

### Sitemap (`Indexing -> Sitemaps`)
- **URL:** `https://pixelcraftaitools.com/sitemap.xml`
- **Submitted:** `Dec 11, 2026` | **Last Read:** `Dec 16, 2026` | **Status:** `Success` | **Discovered pages:** `45` | **Discovered videos:** `0`

### Read-Only URL Inspection (`10 Key URLs`, No Indexing Triggered)

| # | URL Inspected | Verdict | Coverage State | Referring Page | Last Crawl | Canonical Match |
|---|---|---|---|---|---|---|
| 1 | `/` | **Indexed** | Page is indexed | None detected *(Sitemap)* | `Dec 15, 2026 08:14 AM` (`Googlebot smartphone`) | `Inspected URL == User canonical` |
| 2 | `/tools/qr-generator.html` | **Not on Google** | Discovered - currently not indexed | `https://pixelcraftaitools.com/` | `N/A` | `N/A` |
| 3 | `/tools/image-compressor.html` | **Indexed** | Page is indexed | `https://pixelcraftaitools.com/` | `Nov 28, 2026 08:24 PM` (`Googlebot smartphone`) | `Inspected URL == User canonical` |
| 4 | `/tools/phishing-scanner.html` | **Not on Google** | Discovered - currently not indexed | `https://pixelcraftaitools.com/` | `N/A` | `N/A` |
| 5 | `/tools/ai-captions.html` | **Not on Google** | Discovered - currently not indexed | `None detected` | `N/A` | `N/A` |
| 6 | `/tools/pdf-to-link.html` | **Not on Google** | **URL is unknown to Google** | `No referring sitemaps / None` | `N/A` | `N/A` |
| 7 | `/blog/index.html` | **Not on Google** | Discovered - currently not indexed | `https://pixelcraftaitools.com/` | `N/A` | `N/A` |
| 8 | `/blog/passport-and-exam-photo-resizing-guide.html` | **Not on Google** | Discovered - currently not indexed | `https://pixelcraft-ai-94y5.onrender.com/blog/passport-and-exam-photo-resizing-guide.html` | `N/A` | `N/A` |
| 9 | `/blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html` | **Not on Google** | Discovered - currently not indexed | `https://pixelcraftaitools.com/sitemap.xml` | `N/A` | `N/A` |
| 10 | `/data-practices.html` | **Not on Google** | Discovered - currently not indexed | `https://pixelcraftaitools.com/` | `N/A` | `N/A` |

---

## 4. Live Production Technical Sweep (`342d17a`) vs Local Candidate Parity

Checked read-only against `https://pixelcraftaitools.com/` on `2026-12-16`:

| Route / Check | Live Status (`342d17a`) | Headers / Observed Response | Local Candidate State |
|---|---|---|---|
| `GET /` & `/blog/index.html` | `200` | `Cache-Control: public, max-age=0, s-maxage=300, stale-while-revalidate=600` | Includes 18-blog cards, mega-menu & entity reconciliation |
| `GET /tools/*.html` (**16/16 tools**) | `200` (`16/16`) | `public, s-maxage=300`; QR has `upi=False`; **`live_geo_fact_sheet=False` on all 16** | All **16 tools** upgraded with `[data-geo-fact-sheet="true"]`, internal links & `D1–D5` honesty fixes |
| `GET /blog/*.html` (**18/18 blogs**) | `200` (`18/18`) | Live inline `<svg>` only `24x24` UI icons (`0` diagram `<figure>` SVGs deployed yet) | All **18 blogs** include responsive `440px` mobile-legible `<figure role="img"><svg>` diagrams & `D6–D10` fixes |
| `GET` 9 core/legal pages | `200` (`9/9`) | Serving committed `342d17a` content | `about-us.html`, `security-whitepaper.html`, `data-practices.html` reconciled (`11/4/1` + `D7/D8/D9`) |
| `GET /sitemap.xml` | `200` | `45` `<loc>` URLs; live `<lastmod>`: `2026-11-23..2026-12-13` | `45` `<loc>` URLs; `<lastmod>` bumped to `2026-12-16` strictly on modified files |
| `GET /robots.txt` | `200` | `214` bytes (`public, max-age=3600, must-revalidate`) | Matches production |
| `GET /api/health` | `200` | `{"ok":true,"live":true,"ready":true,"persistenceMode":"mongodb","checks":{"app":"ok","database":"connected"}}`, `CC=private, no-cache, no-store, must-revalidate` | Unchanged |
| `GET /api/auth/status` | `200` | `{"authenticated":false,"requireLoginForTools":false,"loginRequiredTools":[]}`, `no-store` | Unchanged |
| Canonical `301` redirects | `301` (`5/5`) | `pixelcraft-ai-94y5.onrender.com/` & `/robots.txt`, `www.pixelcraftaitools.com/`, `/blog`, `/blog.html` all `301` | Unchanged |
| Sensitive paths & unconfigured Bing | `404` | `/.env`, `/server.js.bak`, and `/BingSiteAuth.xml` return `404` | Clean (`D1–D11` does not alter server auth/secrets) |

### Key Remediation Diagnosis
1. **Why Google Is Holding `38` URLs in `Discovered - currently not indexed`:** Historically weak internal contextual link graph + `pixelcraft-ai-94y5.onrender.com` duplicate origin bleed (`#8` referring URL) + pre-Batch 4B.2/4B.3 content depth & factual drift slowed Google's crawl prioritization.
2. **Expected Improvement After Next Approved Release:** Deploying Batch 4B.2 + 4B.3 + 4B.4 strengthens contextual links (`>=2 tool->tool`, `>=3 blog->tool`, `>=2 tool->blog`, `>=2 blog->blog`, all `16` linked from `data-practices.html`), reconciles entity/privacy documentation, fixes mobile `<svg>` legibility, and pairs cleanly with the already-live Render `301` canonical redirect. After release, selectively inspect & submit priority pages (`/tools/qr-generator.html`, `/tools/smart-resize.html`, `/tools/phishing-scanner.html`, `/tools/ai-captions.html`, `/blog/passport-and-exam-photo-resizing-guide.html`, `/data-practices.html`) cleanly within Google Search Console quotas.
