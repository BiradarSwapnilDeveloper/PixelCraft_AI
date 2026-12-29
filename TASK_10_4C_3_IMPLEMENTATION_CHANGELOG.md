# PIXELCRAFT AI — TASK 10 BATCH 4C.3: IMPLEMENTATION CHANGELOG

**Date:** December 21, 2026  
**Deployment Status:** **LOCAL ONLY** *(not staged, committed, pushed, or deployed; zero changes to `server.js`, `utils/`, or the 8 pending Control Room/Telegram files).*

---

## 1. Surgical Evidence-Backed Local Edits (`4` Tool HTML Files + `public/sitemap.xml`)

| # | File & Line | Original Content | New Content | Evidence & Justification |
|---:|---|---|---|---|
| 1 | `public/tools/pdf-to-link.html` (`L13, L30, L41, L87, L115`) | `Convert PDF files into shareable web links and QR codes instantly. Share resumes, guides, and documents easily with automatic 24-hour privacy purge.` (`148c`) | **`Upload PDF files (up to 50MB) to create temporary shareable web links and QR codes. Ideal for resumes & guides; auto-deleted after 24 hours. No signup.`** (`151c`, HTML `&amp;` escaped in `<meta>`) | **SERP Competitor Evidence (`Tiiny Host`, `TQRCG`, `Hovercode`, `FlipLink`):** Competitors surface file-size caps and link expiry upfront; PixelCraft's `50MB` no-signup limit beats typical `5MB–25MB` caps but was missing from its snippet. Also upgraded `Unknown → Discovered` on `12/21 PM`. |
| 2 | `public/tools/format-converter.html` (`L507`) | `Reduce file sizes up to 85% losslessly with real-time visual side-by-side previews.` | **`Compress JPG, PNG, and WebP photos toward 20KB–200KB limits locally in browser Canvas.`** | **Accuracy Audit (`NEWLY INDEXED Dec 21, 2:59 PM!`):** Removed leftover inaccurate `"up to 85% losslessly"` claim on related Image Compressor card. |
| 3 | `public/tools/images-to-pdf.html` (`L397`) | `Generate a standard PDF document locally with zero watermarks or size caps.` | **`Generate a standard PDF document locally with zero watermarks or account limits (bound only by browser memory).`** | **Competitor Honesty (`PDFgear`, `PDF24`) + Internal Consistency:** Matches browser RAM constraints disclosed in the tool's guide and aligns Step 3 above the fold. |
| 4 | `public/tools/smart-resize.html` (`L562`) | `Reduce file sizes up to 85% losslessly with real-time visual side-by-side previews.` | **`Compress JPG, PNG, and WebP photos toward 20KB–200KB limits locally in browser Canvas.`** | **Accuracy Audit:** Removed duplicate leftover `"up to 85% losslessly"` claim on related Image Compressor card. |
| 5 | `public/sitemap.xml` (`L40, L42, L48`) | `format-converter.html` (`2026-12-15`), `images-to-pdf.html` (`2026-12-16`), `pdf-to-link.html` (`2026-12-15`) | Updated `<lastmod>` to **`2026-12-21`** *(exact modified URLs only; `smart-resize.html` was already `2026-12-21` from `c50c2ed`)* | Keeps sitemap modification timestamps accurate. |

---

## 2. Unmodified High-Performing & Protected Pages (And Why)
- **`/tools/image-compressor.html`:** Preserved untouched (`28d pos 21.18 → 4.0`!).
- **`/tools/ai-dubbing.html`:** Preserved untouched (`c50c2ed` deployed `Speech-to-Speech Video` title/meta ~30 min ago; keep clean for Day 14 measurement!).
- **`/tools/qr-generator.html`:** Preserved untouched (`0/13`, all `8` visible rows are `inurl:` dorks — no rewrite on spam).
- **`/tools/watermark-adder.html`:** Preserved untouched (`0/2`, indexed `Dec 17`).
- **`/tools/audio-steganography.html` (`1/27`), `/tools/exif-viewer.html` (`1/21`), `/tools/forensic-sanitizer.html` (`1/11`, `9.1%` CTR):** All winning pages preserved untouched.
- **All `18` blog articles:** Untouched in Batch 4C.3 (`6` updated cleanly in `c50c2ed`).
- **All `8` pending Control Room / Telegram files, `server.js`, and `utils/`:** Untouched.
