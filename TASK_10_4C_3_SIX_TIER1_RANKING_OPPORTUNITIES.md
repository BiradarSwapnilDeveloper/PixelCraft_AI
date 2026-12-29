# PIXELCRAFT AI — TASK 10 BATCH 4C.3: SIX TIER-1 RANKING OPPORTUNITIES

**Analysis Date:** December 21, 2026  
**GSC Window:** `2026-10-08` to `2026-12-19` + Read-Only Live URL Inspection `2026-12-21 PM`  
**Competitor Research Basis:** Live `search_web` retrieval `2026-12-21` (not geo-pinpoint rank tracking; zero fabricated search volumes or keyword difficulties).

---

## 1. Six Tier-1 Tools Status Matrix

| # | Tool URL | Google Index (`12/21 PM`) | 3m GSC (`C / I / Pos`) | Top Competitors (`search_web` `12/21`) | Key Gap Identified | Batch 4C.3 Local Action |
|---:|---|---|---:|---|---|---|
| 1 | `/tools/qr-generator.html` | Indexed (`Dec 17`) | `0 / 13 / 7.9` *(all visible rows `inurl:` dorks)* | `QRCode Monkey`, `QR Brand`, `EuroLinks`, `GenQRCode` | Competitors highlight `"no signup, static forever, SVG, logo"` cleanly; PixelCraft already has `14` static modes + zero UPI + optical `jsQR` + AES-256 vault | **HOLD** — zero genuine QR queries yet; avoid rewriting on dorks |
| 2 | **`/tools/images-to-pdf.html`** | **`Discovered`** *(was `Unknown`)* | `0 / 0 / —` | `PDFgear`, `PDF24`, `Adobe Acrobat Online`, `Smallpdf`, `Dpdf` | Competitors clarify privacy/deletion or local browser limits transparently; Step 3 claimed `"zero ... size caps"` vs actual browser RAM constraint | **FIXED `L397`:** Qualified Step 3 honestly (`"(bound only by browser memory)"`) + `sitemap.xml` `lastmod` → `2026-12-21` |
| 3 | **`/tools/format-converter.html`** | **`INDEXED` (`Dec 21, 2:59 PM`!)** | `0 / 0 / —` | `Suemura`, `CleanConvert`, `ToolLab`, `imagoverto` | Related Image Compressor card (`L507`) falsely claimed `"up to 85% losslessly"`; PixelCraft differentiates cleanly with zero uploads + white-fill PNG→JPG | **FIXED `L507`:** Replaced false `85% losslessly` claim with accurate `20KB–200KB` Canvas copy + `sitemap.xml` `lastmod` → `2026-12-21` |
| 4 | **`/tools/pdf-to-link.html`** | **`Discovered`** *(was `Unknown`)* | `0 / 0 / —` | `Tiiny Host`, `TQRCG`, `Hovercode`, `FlipLink` | Every top competitor surfaces free file-size cap & link lifecycle upfront in SERP snippets; PixelCraft snippet (`148c`) omitted **`50MB`** | **OPTIMIZED META (`148c → 151c`):** Added `(up to 50MB)`, `temporary`, `auto-deleted after 24 hours`, `No signup` (synced OG/Twitter/JSON-LD) + `sitemap.xml` `lastmod` |
| 5 | `/tools/ai-dubbing.html` | Indexed (`Dec 17`) | **`1 / 24 / 43.0`** *(Post-4B `31.3`!)* | `Sarvam AI`, `HeyGen`, `Kapwing`, `VEED.IO`, `SlideSpeak`, `Belin Doc` | Competitors target Hindi⇄English + lip-sync/voice cloning. PixelCraft differentiates on **no-signup free `20MB` standard-TTS dubbing across `8` languages without voice cloning** | **HOLD** — Release A (`c50c2ed`) deployed `Speech-to-Speech Video` title/meta 30 min ago; keep unconfounded until Day 14 |
| 6 | `/tools/watermark-adder.html` | Indexed (`Dec 17`) | `0 / 2 / 14.5` *(anonymized)* | `Proton Watermark`, `BulkImage`, `MyToolStudio`, `Watermark Wiz`, `Watermarkly` | Strong privacy-first local batch angle matches `Proton` & `BulkImage`; add no speculative title changes on `2` impr | **HOLD** — preserve `5000px` cap, XMP `dc:rights`, & StegoMark disclosures |

---

## 2. Highest-Leverage Tier-1 Next Moves (Post-Indexing)
1. **Monitor `format-converter.html` (`INDEXED Dec 21!`)** for its first real `png to jpg`, `webp to jpg`, `avif to jpg` queries over the next 14 days.
2. **Wait for `images-to-pdf.html` & `pdf-to-link.html` crawl transition** (`both now Discovered` — do **not** send duplicate `Request indexing` clicks while queued!).
3. **Measure Release A (`c50c2ed`) on `ai-dubbing.html`** (`speech to speech dubbing` `0/5`, `multi-provider ai dubbing` `0/2`, `speechify ai dubbing` `0/1`) on **January 4, 2027**.
4. **Future Product/Content Differentiator (not built in this batch):** Notice `CleanConvert` offers batch ZIP format conversion and `Tiiny Host` offers password-protected PDF links — document these honestly as competitor feature deltas (`do NOT claim them on PixelCraft!`).
