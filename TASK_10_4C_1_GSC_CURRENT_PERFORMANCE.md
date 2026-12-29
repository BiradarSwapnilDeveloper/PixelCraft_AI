# PIXELCRAFT AI — TASK 10 BATCH 4C.1: GOOGLE SEARCH CONSOLE CURRENT PERFORMANCE

**Measurement Date:** December 21, 2026 (`14:48–15:13 IST`)  
**Verified Property:** `sc-domain:pixelcraftaitools.com`  
**Authenticated Account:** `Biradar Swapnil` (`forbusinessuse205@gmail.com`, `/u/1/`)  
**Search Type:** `Web (text)` | **GSC Freshness:** `Last update: 3 hours ago`  
**Production Commit Live During Audit:** `f0c12c5` (includes Batch 4B commit `794ec0f` deployed Dec 16, 2026)  
**CSV Evidence Export:** `reports/task_10_4c_1_evidence/` (`Chart.csv`, `Queries.csv`, `Pages.csv`, `Countries.csv`, `Devices.csv`, `Filters.csv`, `Search appearance.csv`, extracted from `pixelcraftaitools.com-Performance-on-Search-2026-12-21.zip`)

---

## 1. Executive Comparison Across Date Windows

| Reporting Window | Exact Dates | Clicks | Impressions | Avg CTR | Avg Position | Key Change |
|---|---|---:|---:|---:|---:|---|
| **Last 7 days** *(from `Chart.csv`)* | `2026-12-13` to `2026-12-19` | **14** | **342** | **4.09%** | **10.49** | **+367% clicks, +734% impr** vs prior 7d |
| **Previous 7 days** *(from `Chart.csv`)* | `2026-12-06` to `2026-12-12` | **3** | **41** | **7.32%** | **6.39** | Pre-Batch 4B baseline |
| **Last 28 days** | `2026-11-22` to `2026-12-19` | **21** | **428** | **4.9%** | **10.5** | **+320% clicks, +416% impr** vs prior 28d |
| **Previous 28 days** | `2026-10-25` to `2026-11-21` | **5** | **83** | **6.0%** | **31.9** | Early indexing window |
| **Last 3 months** (`73` days) | `2026-10-08` to `2026-12-19` | **48** | **562** | **8.5%** | **13.1** | Matches owner Insights screenshot (`48 / 562`) |
| **Previous 3 months** | `2026-07-27` to `2026-10-07` | **0** | **0** | **0%** | **0** | Prior to Search Console discovery |
| **Generative AI Features (Beta, 3m)** | `2026-10-08` to `2026-12-19` | **10** | **110** | **9.1%** | — | Up from `5` clicks / `51` impr on Dec 16 (`+100%`) |
| **Search Appearance (3m)** | `2026-10-08` to `2026-12-19` | `No data` | `No data` | — | — | Rich-result appearance filter unpopulated |

### Post-Batch 4B Daily Surge (`Chart.csv`, `2026-12-14` to `2026-12-19`)
| Date | Clicks | Impressions | CTR | Avg Position | Milestone |
|---|---:|---:|---:|---:|---|
| `2026-12-14` | 1 | 6 | 16.67% | 8.5 | Pre-Batch 4B deploy |
| `2026-12-15` | 2 | 6 | 33.33% | 31.7 | Pre-Batch 4B deploy |
| `2026-12-16` | 0 | 33 | 0% | 6.5 | Batch 4B (`794ec0f`) deployed live |
| `2026-12-17` | 1 | 32 | 3.12% | 10.2 | Googlebot crawled 19+ pages |
| `2026-12-18` | 5 | 82 | 6.10% | 8.3 | Indexing snapshot reached 35 indexed |
| `2026-12-19` | 3 | **157** | 1.91% | 10.1 | Highest single-day impressions recorded |

*(Note: Growth from 4 indexed on Dec 16 to 35 indexed on Dec 18 directly coincides with the jump from 6 to 157 daily impressions; impressions do not guarantee future rankings or clicks.)*

---

## 2. Overview, Insights & Enhancements Snapshot

- **Overview (`sc-domain:pixelcraftaitools.com`):** `48` total web search clicks; recommendation card: `"A page recently got more impressions than usual"` → `https://pixelcraftaitools.com/` (`+222%`).
- **Core Web Vitals (Mobile / Desktop):** `No data` (insufficient field CrUX volume).
- **HTTPS Overview:** `33` HTTPS URLs, `0` Non-HTTPS URLs.
- **Enhancements — Breadcrumbs:** `31` Valid, `0` Invalid *(up from `1` valid on Dec 16)*.
- **Insights (Last 28d):** `21` clicks (`+320%`), `428` impr (`+416%`); Top content: `/` (`13`), `/about-us.html` (`2`), `/data-practices.html` (`1`), `/disclaimer.html` (`1`), `/privacy-policy.html` (`1`); Multimodal: `1` click (`3` clicks in 3m + `1` Image search click).

---

## 3. Branded vs Non-Branded Query Classification (`Last 3 Months`, All `46` Visible Queries)

*Note: Remaining `42` clicks and `427` impressions out of `48 / 562` are anonymized queries omitted by Google Search Console privacy filtering.*

| Query Bucket | Query Rows | Clicks | Impressions | Bucket CTR | Weighted Avg Pos |
|---|---:|---:|---:|---:|---:|
| **Branded** (`pixelcraft ai`, `pixelcraft`, `pixel craft ai`, `pixcraft ai`) | 4 | **5** | **50** | **10.00%** | **8.78** |
| **Non-Branded Tool / Technical Relevant** | 22 | **0** | **55** | **0.00%** | **58.49** |
| **Navigational / Trust / Generic Short Queries** | 9 | **1** | **11** | **9.09%** | **2.00** |
| **External Search-Dork / Spam Noise** (`inurl:`, `site:onrender.com`, URL fragment) | 11 | **0** | **19** | **0.00%** | **9.74** |
| **Total Visible Queries** | **46** | **6** | **135** | **4.44%** | **28.61** |

### Complete 46 Visible Queries (`Queries.csv`, `2026-10-08` to `2026-12-19`)

| # | Query | Classification | Clicks | Impr | CTR | Avg Pos |
|---:|---|---|---:|---:|---:|---:|
| 1 | `pixelcraft ai` | Branded | 4 | 41 | 9.76% | 6.22 |
| 2 | `link` | Generic / Navigational | 1 | 1 | 100% | 1.00 |
| 3 | `pixelcraft` | Branded | 1 | 1 | 100% | 1.00 |
| 4 | `lossless image compression` | Non-Branded Relevant | 0 | 20 | 0% | 85.65 |
| 5 | `pixel craft ai` | Branded Variant | 0 | 6 | 0% | 7.83 |
| 6 | `prnu` | Non-Branded Relevant | 0 | 6 | 0% | 9.00 |
| 7 | `speech to speech dubbing` | Non-Branded Relevant | 0 | 5 | 0% | 72.40 |
| 8 | `how to stay safe` | Trust / Generic | 0 | 3 | 0% | 1.00 |
| 9 | `arts landing inurl:reel` | Dork / Noise | 0 | 3 | 0% | 2.00 |
| 10 | `nvidia api key site:onrender.com` | Dork / Noise (`onrender`) | 0 | 3 | 0% | 2.33 |
| 11 | `together api site:onrender.com` | Dork / Noise (`onrender`) | 0 | 3 | 0% | 3.33 |
| 12 | `honeypot canary` | Non-Branded Relevant | 0 | 3 | 0% | 81.67 |
| 13 | `armed suspect inurl:photo` | Dork / Noise | 0 | 2 | 0% | 1.00 |
| 14 | `arts landing inurl:video` | Dork / Noise | 0 | 2 | 0% | 11.50 |
| 15 | `pdf redaction sdk integration guide` | Non-Branded Relevant | 0 | 2 | 0% | 26.50 |
| 16 | `google lossless image compression` | Non-Branded Relevant | 0 | 2 | 0% | 61.50 |
| 17 | `pixcraft ai` | Branded Misspelling | 0 | 2 | 0% | 68.00 |
| 18 | `multi-provider ai dubbing` | Non-Branded Relevant | 0 | 2 | 0% | 71.00 |
| 19 | `all` | Generic | 0 | 1 | 0% | 1.00 |
| 20 | `funfact` | Generic | 0 | 1 | 0% | 1.00 |
| 21 | `funny thing` | Generic | 0 | 1 | 0% | 1.00 |
| 22 | `who created this` | Trust / Site Entity | 0 | 1 | 0% | 1.00 |
| 23 | `contact` | Navigational | 0 | 1 | 0% | 2.00 |
| 24 | `arts landing inurl:thread` | Dork / Noise | 0 | 1 | 0% | 3.00 |
| 25 | `can redacted pdfs still be reconstructed from the document's metadata or layers` | Non-Branded Relevant (AI/Long-Tail) | 0 | 1 | 0% | 3.00 |
| 26 | `it is safe` | Trust Verification | 0 | 1 | 0% | 3.00 |
| 27 | `scrub sensor online` | Non-Branded Relevant | 0 | 1 | 0% | 3.00 |
| 28 | `"""dataflow forensics"""` | Non-Branded Relevant | 0 | 1 | 0% | 5.00 |
| 29 | `prnu fingerprint` | Non-Branded Relevant | 0 | 1 | 0% | 6.00 |
| 30 | `forensic cleaner ai` | Non-Branded Relevant | 0 | 1 | 0% | 7.00 |
| 31 | `prnu analysis` | Non-Branded Relevant | 0 | 1 | 0% | 7.00 |
| 32 | `spurious scanner` | Non-Branded Relevant | 0 | 1 | 0% | 8.00 |
| 33 | `twitter viewer site:onrender.com` | Dork / Noise (`onrender`) | 0 | 1 | 0% | 9.00 |
| 34 | `yes` | Generic | 0 | 1 | 0% | 9.00 |
| 35 | `arts landing inurl:photo` | Dork / Noise | 0 | 1 | 0% | 12.00 |
| 36 | `the telephone museum inurl:reel` | Dork / Noise | 0 | 1 | 0% | 16.00 |
| 37 | `client side scanning` | Non-Branded Relevant | 0 | 1 | 0% | 25.00 |
| 38 | `image degrader` | Non-Branded Relevant | 0 | 1 | 0% | 28.00 |
| 39 | `capital one hq inurl:reel` | Dork / Noise | 0 | 1 | 0% | 29.00 |
| 40 | `prnu camera` | Non-Branded Relevant | 0 | 1 | 0% | 29.00 |
| 41 | `https://archive.org/cors/` | Dork / Noise | 0 | 1 | 0% | 68.00 |
| 42 | `speechify ai dubbing` | Non-Branded Relevant | 0 | 1 | 0% | 74.00 |
| 43 | `homograph attack` | Non-Branded Relevant | 0 | 1 | 0% | 81.00 |
| 44 | `lossless graphic format` | Non-Branded Relevant | 0 | 1 | 0% | 81.00 |
| 45 | `what is client side processing` | Non-Branded Relevant | 0 | 1 | 0% | 82.00 |
| 46 | `client side processing` | Non-Branded Relevant | 0 | 1 | 0% | 86.00 |

---

## 4. Top Pages Summary (`Pages.csv`, All `38` Rows with Impressions)

| # | URL | Clicks | Impr | CTR | Avg Pos |
|---:|---|---:|---:|---:|---:|
| 1 | `https://pixelcraftaitools.com/` | 40 | 246 | 16.26% | 4.77 |
| 2 | `https://pixelcraftaitools.com/about-us.html` | 2 | 14 | 14.29% | 8.36 |
| 3 | `https://pixelcraftaitools.com/tools/audio-steganography.html` | 1 | 27 | 3.70% | 5.70 |
| 4 | `https://pixelcraftaitools.com/tools/ai-dubbing.html` | 1 | 24 | 4.17% | 43.00 |
| 5 | `https://pixelcraftaitools.com/tools/exif-viewer.html` | 1 | 21 | 4.76% | 5.33 |
| 6 | `https://pixelcraftaitools.com/tools/forensic-sanitizer.html` | 1 | 11 | 9.09% | 6.73 |
| 7 | `https://pixelcraftaitools.com/disclaimer.html` | 1 | 7 | 14.29% | 3.57 |
| 8 | `https://pixelcraftaitools.com/terms-conditions.html` | 1 | 7 | 14.29% | 8.57 |
| 9 | `https://pixelcraftaitools.com/privacy-policy.html` | 1 | 5 | 20.00% | 2.80 |
| 10 | `https://pixelcraftaitools.com/data-practices.html` | 1 | 5 | 20.00% | 3.00 |
| 11 | `https://pixelcraftaitools.com/sitemap.xml` | 1 | 1 | 100% | 4.00 |
| 12 | `https://pixelcraftaitools.com/blog/qr-code-security-quishing-and-malicious-redirects.html` | 0 | 46 | 0% | 8.59 |
| 13 | `https://pixelcraftaitools.com/blog/mastering-lossless-image-compression-for-web.html` | 0 | 38 | 0% | 66.82 |
| 14 | `https://pixelcraftaitools.com/blog/what-is-prnu-sensor-fingerprinting.html` | 0 | 32 | 0% | 10.50 |
| 15 | `https://pixelcraftaitools.com/tools/image-compressor.html` | 0 | 20 | 0% | 13.45 |
| 16 | `https://pixelcraftaitools.com/tools/digital-fingerprint-wiper.html` | 0 | 14 | 0% | 4.50 |
| 17 | `https://pixelcraftaitools.com/tools/qr-generator.html` | 0 | 13 | 0% | 7.92 |
| 18 | `https://pixelcraftaitools.com/tools/color-palette.html` | 0 | 8 | 0% | 6.88 |
| 19 | `https://pixelcraftaitools.com/blog/exif-metadata-privacy-risks-and-removal.html` | 0 | 8 | 0% | 8.62 |
| 20 | `https://pixelcraftaitools.com/blog/how-honeypots-and-canary-tokens-detect-breaches.html` | 0 | 8 | 0% | 34.62 |
| 21 | `https://pixelcraftaitools.com/blog/securing-pdfs-redaction-metadata-stripping-and-encryption.html` | 0 | 7 | 0% | 11.86 |
| 22 | `http://pixelcraftaitools.com/` *(legacy HTTP redirect)* | 0 | 6 | 0% | 1.50 |
| 23 | `https://pixelcraftaitools.com/tools/smart-resize.html` | 0 | 6 | 0% | 10.67 |
| 24 | `https://pixelcraftaitools.com/tools/phishing-scanner.html` | 0 | 5 | 0% | 4.40 |
| 25 | `https://pixelcraftaitools.com/blog/ai-captions-subtitles-srt-vtt-and-browser-burn-in-guide.html` | 0 | 4 | 0% | 6.00 |
| 26 | `https://pixelcraftaitools.com/blog/complete-guide-to-image-steganography.html` | 0 | 4 | 0% | 7.50 |
| 27 | `https://pixelcraftaitools.com/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html` | 0 | 4 | 0% | 8.25 |
| 28 | `https://pixelcraftaitools.com/blog/browser-side-vs-server-side-file-processing.html` | 0 | 3 | 0% | 70.00 |
| 29 | `https://pixelcraftaitools.com/tools/ai-captions.html` | 0 | 2 | 0% | 2.50 |
| 30 | `https://pixelcraftaitools.com/blog/ai-voice-dubbing-and-speech-translation.html` | 0 | 2 | 0% | 10.00 |
| 31 | `https://pixelcraftaitools.com/blog/image-watermarking-and-copyright-protection.html` | 0 | 2 | 0% | 13.00 |
| 32 | `https://pixelcraftaitools.com/tools/watermark-adder.html` | 0 | 2 | 0% | 14.50 |
| 33 | `https://pixelcraftaitools.com/#blog` | 0 | 1 | 0% | 3.00 |
| 34 | `https://pixelcraftaitools.com/#features` | 0 | 1 | 0% | 3.00 |
| 35 | `https://pixelcraftaitools.com/#how-it-works` | 0 | 1 | 0% | 3.00 |
| 36 | `https://pixelcraftaitools.com/#tools` | 0 | 1 | 0% | 3.00 |
| 37 | `https://pixelcraftaitools.com/tools/advanced-decoy.html` | 0 | 1 | 0% | 4.00 |
| 38 | `https://pixelcraftaitools.com/blog/the-dangers-of-phishing-and-homograph-attacks.html` | 0 | 1 | 0% | 81.00 |

---

## 5. Country & Device Distribution (`Last 3 Months`, All `62` Countries & `2` Devices)

### Devices (`Devices.csv`)
| Device | Clicks | Impressions | CTR | Avg Position |
|---|---:|---:|---:|---:|
| **Mobile** | **32** (`66.7%`) | **263** (`46.8%`) | **12.17%** | **10.03** |
| **Desktop** | **16** (`33.3%`) | **299** (`53.2%`) | **5.35%** | **15.77** |

### Countries (Top 15 + Full Tail Note, `Countries.csv` Total = `62` Countries / `48` Clicks / `562` Impr)
| Country | Clicks | Impr | CTR | Avg Pos |
|---|---:|---:|---:|---:|
| **India** | **42** (`87.5%`) | **171** (`30.4%`) | **24.56%** | **3.59** |
| **United States** | **0** | **179** (`31.9%`) | **0%** | **14.60** |
| **Brazil** | 0 | 23 | 0% | 27.96 |
| **Bangladesh** | 0 | 22 | 0% | 11.45 |
| **United Kingdom** | 0 | 12 | 0% | 53.83 |
| **Vietnam** | 1 | 10 | 10.00% | 12.40 |
| **Canada** | 0 | 8 | 0% | 16.88 |
| **Mexico** | 0 | 8 | 0% | 19.50 |
| **Italy** | 0 | 6 | 0% | 9.50 |
| **Chile** | 0 | 6 | 0% | 13.50 |
| **South Africa** | 1 | 5 | 20.00% | 10.60 |
| **Poland** | 1 | 5 | 20.00% | 20.80 |
| **Greece** | 0 | 5 | 0% | 7.20 |
| **Netherlands** | 0 | 5 | 0% | 36.60 |
| **France** | 1 | 4 | 25.00% | 46.25 |
| **Indonesia** | 1 | 3 | 33.33% | 4.67 |
| **Saudi Arabia** | 1 | 2 | 50.00% | 5.50 |
| *Remaining 45 countries (full raw list in `reports/task_10_4c_1_evidence/Countries.csv`)* | 0 | 90 | 0% | — |

### Generative AI Features on Google Search (`Beta`, Last 3 Months)
- **Totals:** `10` clicks, `110` impressions, `9.1%` CTR (all `10` clicks from **Mobile**: `10/61`; **Desktop**: `0/49`).
- **Top Countries:** India `7/84`, Indonesia `1/1`, Saudi Arabia `1/1`, South Africa `1/1`, United States `0/9`, Netherlands `0/3`.
- **Pages (`19` total):** `/` (`6/85`), `/about-us.html` (`2/7`), `/data-practices.html` (`1/4`), `/disclaimer.html` (`1/4`), `/privacy-policy.html` (`1/4`), `/tools/forensic-sanitizer.html` (`1/2`), `/terms-conditions.html` (`1/1`), `/blog/what-is-prnu-sensor-fingerprinting.html` (`0/8`), `http://pixelcraftaitools.com/` (`0/6`), `/tools/audio-steganography.html` (`0/3`), `/tools/image-compressor.html` (`0/3`), `/blog/how-honeypots-and-canary-tokens-detect-breaches.html` (`0/2`), plus 7 pages with `0/1` (`ai-captions`, `ai-dubbing`, `exif-viewer`, and 4 blog guides).
