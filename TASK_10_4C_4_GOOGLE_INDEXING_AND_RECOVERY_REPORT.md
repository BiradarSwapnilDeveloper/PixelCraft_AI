# PIXELCRAFT AI — BATCH 4C.4: GOOGLE INDEXING & RECOVERY REPORT

**Audit Date:** December 21, 2026 (`Last update: 4 hours ago`, latest complete GSC data date: **`2026-12-19`**)  
**Verified Property:** `sc-domain:pixelcraftaitools.com` (`Web (text)`, `/u/1/` `forbusinessuse205@gmail.com`)  
**Browser Evidence:** Authenticated GSC session (`https://search.google.com/u/1/search-console`; host-verified screenshot `final_step_319.png`).  
**Raw Export Archives Saved (Gitignored):** `reports/task_10_4c_4_evidence/` (`_12.zip` 28d compare, `_14.zip` 28d unfiltered, `_15.zip` 3m compare, `_16.zip` 3m unfiltered).  
**No Settings / Users / Removals Changed.**

---

## 1. Sitemap Verification (No Duplicate Submitted)

| Field | Observed Value |
|---|---|
| URL | `https://pixelcraftaitools.com/sitemap.xml` |
| Submitted | `Dec 11, 2026` |
| Last read | **`Dec 21, 2026`** |
| Status | **`Success`** (`Sitemap processed successfully`) |
| Discovered pages / videos | **`45`** / `0` |
| Errors / Warnings | **`0` / `0`** |

---

## 2. Page Indexing Snapshot (`12/18/26` Table vs `12/21/26` Live URL Inspection)

- **`12/18/26` Pages Report (`All known pages`):** **`50` known URLs** (`35` indexed = `34` canonical HTML + `/sitemap.xml`; **`15` not indexed**: `4` legitimate redirects, `9` `Discovered - currently not indexed`, `2` `Crawled - currently not indexed`, `0` `Alternate page with proper canonical tag`).
- **`12/21/26` Live URL Inspection Reconciliation:** **7 of the 11 canonical URLs** from the `12/18/26` exclusion buckets are now **LIVE INDEXED (`URL is on Google`)**:
  - `34` (`12/18` canonical HTML) + `5` (`Discovered` → `Indexed`: `format-converter.html`, `blog/index.html`, `contact-us.html`, `security-whitepaper.html`, `color-palette-extraction-and-design-systems.html`) + `2` (`Crawled` → `Indexed`: `understanding-ai-prompt-injection-attacks.html`, `passport-and-exam-photo-resizing-guide.html`) = **`41 / 45` canonical HTML URLs indexed (`91.1%`)**!
  - Breakdown of `41` live-indexed canonical HTMLs: `1` homepage + **`14 / 16` tools** + **`17 / 18` blogs** + **`9 / 10` info/trust pages** *(plus `/sitemap.xml` itself, which accounts for the 35th entry in the `12/18` table)*.

### Legitimate Redirects Excluded Properly (`4`, Source: Website — Do NOT Request Indexing)
- `http://www.pixelcraftaitools.com/` (`Dec 15, 2026`)
- `https://www.pixelcraftaitools.com/` (`Dec 15, 2026`)
- `https://pixelcraftaitools.com/index.html` (`Dec 12, 2026`)
- `http://pixelcraftaitools.com/` (`Oct 31, 2026`)

---

## 3. URL Inspection & Request Indexing Log (`14 / 14` Inspected — `1` New Request Submitted)

| # | URL | Role | Live `12/21` Status | Last Crawl (`Googlebot smartphone`) | Canonical (`User` / `Google`) | Action Taken & Displayed Result |
|---:|---|---|---|---|---|---|
| 1 | `/tools/images-to-pdf.html` | Tier-1 Tool (Pending) | **`Discovered - currently not indexed`** | `N/A` | `N/A` (Sitemap + `/` + `browser-side...`) | Skipped duplicate (already queued `Dec 21`) |
| 2 | `/tools/pdf-to-link.html` | Tier-1 Tool (Pending) | **`URL is unknown to Google`** *(regressed from Discovered in 4C.3)* | `N/A` | `N/A` (`No referring sitemaps detected`) | **`Request indexing` SUBMITTED** → `"Indexing requested — URL was added to a priority crawl queue..."` |
| 3 | `/download-app.html` | Info Page (Pending) | **`URL is unknown to Google`** | `N/A` | `N/A` | Skipped duplicate (previously queued `Dec 21`) |
| 4 | `/blog/compiling-scanned-images-to-pdf-documents.html` | Blog (Pending) | **`Discovered - currently not indexed`** *(improved from Unknown in 4C.3!)* | `N/A` | `N/A` (Sitemap detected) | Skipped duplicate (already queued `Dec 21`) |
| 5 | `/tools/qr-generator.html` | Tier-1 Tool | **`Page is indexed`** | `Dec 17, 2026 9:45 AM` | Self / `Inspected URL` | Skipped (already indexed; transient `Temporary processing error` on sitemap field) |
| 6 | `/tools/format-converter.html` | Tier-1 Tool | **`Page is indexed`** | `Dec 21, 2026 2:59 PM` | Self / `Inspected URL` | Skipped (indexed) |
| 7 | `/tools/ai-dubbing.html` | Tier-1 Tool | **`Page is indexed`** | `Dec 17, 2026 1:21 AM` | Self / `Inspected URL` | Skipped (indexed; transient sitemap field note) |
| 8 | `/tools/watermark-adder.html` | Tier-1 Tool | **`Page is indexed`** | `Dec 17, 2026 9:41 AM` | Self / `Inspected URL` | Skipped (indexed) |
| 9 | `/blog/understanding-ai-prompt-injection-attacks.html` | Blog (`12/18` Crawled) | **`Page is indexed`** | `Dec 20, 2026 3:56 AM` | Self / `Inspected URL` | Skipped (indexed; legacy `.onrender.com` listed as referring redirect) |
| 10 | `/blog/passport-and-exam-photo-resizing-guide.html` | Blog (`12/18` Crawled) | **`Page is indexed`** | `Dec 19, 2026 6:59 PM` | Self / `Inspected URL` | Skipped (indexed; legacy `.onrender.com` listed as referring redirect) |
| 11 | `/blog/color-palette-extraction-and-design-systems.html` | Blog (`12/18` Discovered) | **`Page is indexed`** | `Dec 20, 2026 9:50 AM` | Self / `Inspected URL` | Skipped (indexed) |
| 12 | `/blog/index.html` | Blog Index (`12/18` Discovered) | **`Page is indexed`** | `Dec 21, 2026 3:07 PM` | Self / `Inspected URL` | Skipped (indexed) |
| 13 | `/contact-us.html` | Info (`12/18` Discovered) | **`Page is indexed`** | `Dec 21, 2026 3:10 PM` | Self / `Inspected URL` | Skipped (indexed) |
| 14 | `/security-whitepaper.html` | Info (`12/18` Discovered) | **`Page is indexed`** | `Dec 21, 2026 3:08 PM` | Self / `Inspected URL` | Skipped (indexed) |

*(All `10` live-indexed inspected URLs showed valid `HTTPS` + `Breadcrumbs (1 valid item detected)` and `Crawl/Fetch/Indexing: Yes / Successful / Yes`. Note: legacy `pixelcraft-ai-94y5.onrender.com` referring URLs on #9 and #10 return HTTP `301` → canonical domain and will clear naturally as Google recrawls. Transient `"Temporary processing error"` inside individual URL inspection `Sitemaps` field does not affect the healthy `Sitemaps` report.)*

---

## 4. Search Performance (`Web (text)` — Latest Data Date: `Dec 19, 2026`)

| Window | Exact Dates | Clicks | Impr | CTR | Avg Pos | Comparison Period |
|---|---|---:|---:|---:|---:|---|
| **Last 28 days** | `2026-11-22` – `2026-12-19` | **`21`** | **`428`** | **`4.9%`** | **`10.5`** | Prev 28d (`2026-10-25` – `2026-11-21`): `5` clicks, `83` impr, `6%` CTR, `31.9` pos |
| **Last 3 months** | `2026-10-08` – `2026-12-19` | **`48`** | **`562`** | **`8.5%`** | **`13.1`** | Prev 3m (`compare_date=PREV`): `0` clicks, `0` impr |

### Geographic Split (3 Months — Top Highlights; Full 62 Countries in `_16.zip`)
- **India:** **`42` clicks | `171` impr | `24.6%` CTR | `3.6` pos** *(28d: `16` clicks | `111` impr | `14.4%` CTR | `2.8` pos)*
- **United States:** **`0` clicks | `179` impr | `0%` CTR | `14.6` pos** *(28d: `0` clicks | `154` impr | `0%` CTR | `12.2` pos)*
- **Other Click-Generating Countries (3m):** Vietnam (`1/10`), South Africa (`1/5`), Poland (`1/5`), France (`1/4`), Indonesia (`1/3`), Saudi Arabia (`1/2`).
- **Top Non-Click Impressions (3m):** Brazil (`23`), Bangladesh (`22`), United Kingdom (`12`), Canada (`8`), Mexico (`8`).

### Query Split Summary (3 Months — `46` Visible Queries; Rest Hidden by GSC Privacy Thresholds)
- **Branded (`pixelcraft ai`, `pixelcraft`, `pixel craft ai`, `pixcraft ai`):** `5` clicks (`4+1`), `50` impr (`41+1+6+2`).
- **Notable Non-Branded Utility/Technical Queries:** `lossless image compression` (`0/20`, pos `85.7`), `prnu` (`0/6`, pos `9.0`), `speech to speech dubbing` (`0/5`, pos `72.4`), `honeypot canary` (`0/3`, pos `81.7`), `pdf redaction sdk integration guide` (`0/2`, pos `26.5`), `google lossless image compression` (`0/2`, pos `61.5`), `multi-provider ai dubbing` (`0/2`, pos `71.0`), `can redacted pdfs still be reconstructed...` (`0/1`, pos `3.0`), `scrub sensor online` (`0/1`, pos `3.0`), `forensic cleaner ai` (`0/1`, pos `7.0`), `prnu fingerprint` (`0/1`, pos `6.0`), `prnu analysis` (`0/1`, pos `7.0`), `homograph attack` (`0/1`, pos `81.0`).
- **Noise / External Dork Queries Noted Honestly:** `nvidia api key site:onrender.com` (`0/3`), `together api site:onrender.com` (`0/3`), `twitter viewer site:onrender.com` (`0/1`), `arts landing inurl:reel/video/thread/photo` (`0/7`), `armed suspect inurl:photo` (`0/2`), `capital one hq inurl:reel` (`0/1`), `the telephone museum inurl:reel` (`0/1`), `https://archive.org/cors/` (`0/1`). *(Explains a meaningful portion of US `0`-CTR impressions — do NOT interpret those as tool demand!)*

### Top Pages (3 Months — `38` Pages Visible)
- **Clicks > 0:** `/` (`40/246`, pos `4.8`), `/about-us.html` (`2/14`, pos `8.4`), `/tools/audio-steganography.html` (`1/27`, pos `5.7`), `/tools/ai-dubbing.html` (`1/24`, pos `43.0`), `/tools/exif-viewer.html` (`1/21`, pos `5.3`), `/tools/forensic-sanitizer.html` (`1/11`, pos `6.7`), `/disclaimer.html` (`1/7`), `/terms-conditions.html` (`1/7`), `/privacy-policy.html` (`1/5`), `/data-practices.html` (`1/5`), `/sitemap.xml` (`1/1`).
- **Top Zero-Click Impression Pages (CTR / Ranking Opportunities):** `/blog/qr-code-security-quishing-and-malicious-redirects.html` (`0/46`, pos `8.6`), `/blog/mastering-lossless-image-compression-for-web.html` (`0/38`, pos `66.8`), `/blog/what-is-prnu-sensor-fingerprinting.html` (`0/32`, pos `10.5`), `/tools/image-compressor.html` (`0/20`, pos `13.5`), `/tools/digital-fingerprint-wiper.html` (`0/14`, pos `4.5`), `/tools/qr-generator.html` (`0/13`, pos `7.9`).

*(Attribution note: `2026-12-20` and `2026-12-21` performance data have not yet rolled into GSC Search Performance; do NOT attribute `Dec 19` numbers to the `Dec 21` `c50c2ed` / `500f912` deployments.)*
