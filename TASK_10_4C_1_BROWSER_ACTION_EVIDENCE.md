# PIXELCRAFT AI — TASK 10 BATCH 4C.1: BROWSER ACTION & EVIDENCE LOG

**Execution Date:** December 21, 2026 (`14:45–15:28 IST`)  
**Host-Verified Origins Visited:** `https://search.google.com`, `https://www.bing.com`  
**Blocked Origins:** `none` (0 CAPTCHA, 0 MFA, 0 login bypasses; 1 initial user takeover at `14:46 IST` resolved cleanly after user signed into `/u/1/`).  
**Credentials / Secrets Exposed:** `None` (zero passwords, cookies, API keys, or tokens logged or stored).

---

## 1. Local Evidence Artifacts (`reports/task_10_4c_1_evidence/`, gitignored)

- `Chart.csv`, `Queries.csv`, `Pages.csv`, `Countries.csv`, `Devices.csv`, `Filters.csv`, `Search appearance.csv` (extracted from GSC official export `pixelcraftaitools.com-Performance-on-Search-2026-12-21.zip`, `3,751` bytes)
- `gsc_final_step_120.png` (GSC final verified screenshot, `220,955` bytes)
- `bing_final_step_98.png` (Bing final verified screenshot, `131,094` bytes)

---

## 2. Google Search Console Action Log (`sc-domain:pixelcraftaitools.com`, `forbusinessuse205@gmail.com`)

| Step | Page / Action | URL / Target | Outcome | Verbatim Result / Notes |
|---|---|---|---|---|
| 1 | Overview & Insights | `sc-domain:pixelcraftaitools.com` | **SUCCESS** | `48` total clicks, `35` indexed / `15` not indexed, `31` valid breadcrumbs, `33` HTTPS |
| 2 | Performance (`Last 28d` + Compare) | `2026-11-22..2026-12-19` vs `2026-10-25..2026-11-21` | **SUCCESS** | `21/428/4.9%/10.5` vs `5/83/6%/31.9` |
| 3 | Performance (`Last 3m` + Compare + GenAI Beta) | `2026-10-08..2026-12-19` vs `2026-07-27..2026-10-07` | **SUCCESS** | `48/562/8.5%/13.1` vs `0/0`; GenAI Beta `10/110/9.1%` |
| 4 | Performance CSV Export | Export → Download CSV | **SUCCESS** | Downloaded official `.zip` (`7` CSVs extracted cleanly) |
| 5 | Indexing → Pages (All buckets + 35 Indexed) | Snapshot `12/18/26` | **SUCCESS** | Captured all `35` indexed + `15` not-indexed URLs (`50` total) |
| 6 | Indexing → Sitemaps | `https://pixelcraftaitools.com/sitemap.xml` | **VERIFIED (No Dup)** | `Success`, `45` URLs, last read `Dec 21, 2026`, `0` errors |
| 7 | URL Inspection (6 Tier-1 tools) | `qr-generator`, `images-to-pdf`, `format-converter`, `pdf-to-link`, `ai-dubbing`, `watermark-adder` | **SUCCESS (6/6)** | `3` indexed, `3` unindexed |
| 8 | **Request Indexing** (Tier-1 #1) | `/tools/images-to-pdf.html` | **SUBMITTED** | `"Indexing requested — URL was added to a priority crawl queue..."` |
| 9 | **Request Indexing** (Tier-1 #2) | `/tools/format-converter.html` | **SUBMITTED** | `"Indexing requested — URL was added to a priority crawl queue..."` |
| 10 | **Request Indexing** (Tier-1 #3) | `/tools/pdf-to-link.html` | **SUBMITTED** | `"Indexing requested — URL was added to a priority crawl queue..."` |
| 11 | URL Inspection (Remaining 8 `12/18` unindexed) | `passport-and-exam...`, `prompt-injection...`, `color-palette-extraction...`, `compiling-scanned...`, `blog/index.html`, `security-whitepaper.html`, `download-app.html`, `contact-us.html` | **SUCCESS (8/8)** | `3` blogs newly indexed `Dec 19–20`; `5` still unindexed |
| 12 | **Request Indexing** (`5` remaining canonicals) | `compiling-scanned-images-to-pdf-documents.html`, `blog/index.html`, `security-whitepaper.html`, `download-app.html`, `contact-us.html` | **SUBMITTED (5/5)** | All `5` succeeded (`✓ Indexing requested`, `0` quota errors) |

**Total GSC Indexing Requests Submitted:** **`8 / 8` Succeeded** (`0` failed, `0` quota errors, `0` redirects/duplicates submitted).

---

## 3. Bing Webmaster Tools Action Log (`https://pixelcraftaitools.com/`, `forbusinessuse205@gmail.com`)

| Step | Page / Action | URL / Target | Outcome | Verbatim Result / Notes |
|---|---|---|---|---|
| 1 | Property Verification Check | `User management` | **VERIFIED** | `Verified Administrator`, `Imported from GSC` |
| 2 | Sitemaps | `https://pixelcraftaitools.com/sitemap.xml` | **VERIFIED (No Dup)** | `12/16/2026 Submitted`, Last crawl `12/19/2026`, `Success`, `45` URLs, `0` errors/warnings |
| 3 | URL Inspection (16 tools + 3 blogs) | `19` URLs (`Bing Index` + `Live URL` on 6 Tier-1 + 2 unindexed) | **SUCCESS (19/19)** | `17 / 19` indexed; `2` unindexed (`images-to-pdf.html`, `ai-captions.html`) both passed Live URL |
| 4 | **Request Indexing** (Bing #1) | `/tools/images-to-pdf.html` | **SUBMITTED** | `"Success : URL submitted successfully. We will review the URL for indexation."` (`Quota before: 100`) |
| 5 | **Request Indexing** (Bing #2) | `/tools/ai-captions.html` | **SUBMITTED** | `"Success : URL submitted successfully. We will review the URL for indexation."` (`Quota before: 99`) |
| 6 | Search Performance | `3 M` (`Sep 21–Dec 20, 2026`) | **SUCCESS** | `0` clicks, `7` impr, `4` keywords, `4` pages |
| 7 | AI Performance | `Microsoft Copilots and Partners` | **SUCCESS** | `0` citations, `0` avg cited pages |
| 8 | `robots.txt` Tester | `https://pixelcraftaitools.com/robots.txt` | **SUCCESS** | `0` errors, `0` warnings, `Sitemap:` detected, `Bingbot` `Allowed` on tested URLs |
| 9 | IndexNow Page | `/webmasters/indexnow` | **INSPECTED (Read-Only)** | Onboarding `"Get Started"` screen (`INDEXNOW_NOT_CONFIGURED`); no key generated |

**Authentication-Blocked Actions:** **`0`** (both GSC and Bing authenticated sessions succeeded cleanly).
