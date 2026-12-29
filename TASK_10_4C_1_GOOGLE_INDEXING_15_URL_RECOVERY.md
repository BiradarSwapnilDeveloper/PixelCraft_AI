# PIXELCRAFT AI — TASK 10 BATCH 4C.1: GOOGLE INDEXING 15-URL RECOVERY

**Audit Date:** December 21, 2026  
**GSC Page Indexing Snapshot Date:** `12/18/26` (`35` Indexed / `15` Not Indexed / `50` Total known pages)  
**Historical Baseline (`12/11/26` snapshot):** `4` Indexed / `43` Not Indexed (`38` `Discovered - currently not indexed`)  
**Recovery Improvement:** **`+31` newly indexed URLs between Dec 11 and Dec 18** (`+3` more verified live Dec 19–20 → **`38` indexed URLs live on Dec 21**, including `/sitemap.xml`).

---

## 1. Complete URL-Level Recovery Table — All 15 Previously Not-Indexed URLs (`12/18/26`)

| # | URL | `12/18/26` Reason | Live `12/21` HTTP / Canonical / Robots | In Sitemap? | Inbound Links / Live Ref | `12/18` Last Crawl | Live `12/21` GSC Inspection | Legitimate Exclusion? | Action Taken / Next Step |
|---:|---|---|---|---|---|---|---|---|---|
| 1 | `http://www.pixelcraftaitools.com/` | Page with redirect | `301 → https://www.pixelcraftaitools.com/` *(2-hop to apex)* | No | Legacy | `Dec 15, 2026` | Not inspected *(redirect)* | **Yes** | Keep `301`; optional Cloudflare/edge 1-hop consolidation later |
| 2 | `https://www.pixelcraftaitools.com/` | Page with redirect | `301 → https://pixelcraftaitools.com/` *(1-hop)* | No | Legacy | `Dec 15, 2026` | Not inspected *(redirect)* | **Yes** | Keep `301` |
| 3 | `https://pixelcraftaitools.com/index.html` | Page with redirect | `301 → /` *(1-hop)* | No | Legacy | `Dec 12, 2026` | Not inspected *(redirect)* | **Yes** | Keep `301` |
| 4 | `http://pixelcraftaitools.com/` | Page with redirect | `301 → https://pixelcraftaitools.com/` *(1-hop)* | No | Legacy | `Oct 31, 2026` | Not inspected *(redirect)* | **Yes** | Keep `301` |
| 5 | `https://pixelcraftaitools.com/blog/color-palette-extraction-and-design-systems.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `mastering-lossless...`, `qr-generator` | `N/A` | **Newly Indexed (`Dec 20, 2026, 9:50 AM`)** | No (was pending) | **Resolved automatically**; no Request Indexing needed |
| 6 | `https://pixelcraftaitools.com/blog/compiling-scanned-images-to-pdf-documents.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `None detected` in GSC (`5T/4B` out) | `N/A` | `URL unknown to Google` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 7 | `https://pixelcraftaitools.com/blog/index.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `/`, `forensic-sanitizer.html` | `N/A` | `Discovered - not indexed` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 8 | `https://pixelcraftaitools.com/contact-us.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `image-polyglots...` | `N/A` | `Discovered - not indexed` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 9 | `https://pixelcraftaitools.com/download-app.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `None detected` in GSC | `N/A` | `URL unknown to Google` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 10 | `https://pixelcraftaitools.com/security-whitepaper.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `qr-generator.html` | `N/A` | `Discovered - not indexed` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 11 | `https://pixelcraftaitools.com/tools/format-converter.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `/`, `ai-dubbing.html`, legacy `onrender.com` | `N/A` | `Discovered - not indexed` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 12 | `https://pixelcraftaitools.com/tools/images-to-pdf.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `None detected` in GSC | `N/A` | `URL unknown to Google` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 13 | `https://pixelcraftaitools.com/tools/pdf-to-link.html` | Discovered - not indexed | `200`, self-canonical, indexable | Yes | `None detected` in GSC | `N/A` | `URL unknown to Google` | No | **Request indexing submitted `Dec 21` (Succeeded)** |
| 14 | `https://pixelcraftaitools.com/blog/understanding-ai-prompt-injection-attacks.html` | Crawled - not indexed | `200`, self-canonical, indexable | Yes | `/`, `how-honeypots...`, legacy `onrender.com` | `Dec 20, 2026` | **Newly Indexed (`Dec 20, 2026, 3:56 AM`)** | No (was pending) | **Resolved automatically**; no Request Indexing needed |
| 15 | `https://pixelcraftaitools.com/blog/passport-and-exam-photo-resizing-guide.html` | Crawled - not indexed | `200`, self-canonical, indexable | Yes | `smart-resize.html`, legacy `onrender.com` | `Dec 19, 2026` | **Newly Indexed (`Dec 19, 2026, 6:59 PM`)** | No (was pending) | **Resolved automatically**; no Request Indexing needed |

---

## 2. Recovery Summary & Observed Side Notes

- **Other exclusion buckets in GSC (`12/18/26`):** `Alternate page with proper canonical tag`: `0`; `Excluded by 'noindex' tag`: `0`; `Blocked by robots.txt`: `0`; `Soft 404`: `0`; `Not found (404)`: `0`.
- **Total Canonical Pages Requested Today (`Dec 21`):** **`8 / 8` succeeded** with verbatim dialog `"Indexing requested — URL was added to a priority crawl queue..."` *(0 quota errors)*.
- **Important Caveat:** Submitting **Request Indexing** adds the URL to Google's priority crawl queue and **does not guarantee indexing**.
- **Two Minor Technical Observations:**
  1. `3` inspected pages (`ai-dubbing.html`, `passport-and-exam-photo-resizing-guide.html`, `understanding-ai-prompt-injection-attacks.html`) displayed `Sitemaps: Temporary processing error` inside URL Inspection even though the Sitemaps report shows `Success` (`45` URLs, last read `Dec 21, 2026`). Recheck at Day 7.
  2. `http://www.pixelcraftaitools.com/` redirects in `2` hops (`http://www.` → `https://www.` → `https://pixelcraftaitools.com/`). Not a blocker, but note for future Cloudflare/edge optimization.
  3. Notice **zero legacy `.onrender.com` pages** appear in the 50 known GSC URLs of `sc-domain:pixelcraftaitools.com`, though legacy referring pages still appeared inside Inspection cards (`format-converter.html`, `passport-and-exam-photo-resizing-guide.html`, `understanding-ai-prompt-injection-attacks.html`) — confirming why Batch 1's `301` redirect must remain active permanently.
