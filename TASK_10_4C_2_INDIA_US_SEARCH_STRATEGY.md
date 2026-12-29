# PIXELCRAFT AI — TASK 10 BATCH 4C.2: INDIA VS UNITED STATES SEARCH STRATEGY

**Measurement Date:** December 21, 2026  
**Source CSVs:** `reports/task_10_4c_2_evidence/gsc_india_3m_2026-12-21/` & `gsc_us_3m_2026-12-21/` (`2026-10-08` to `2026-12-19`, plus `28d` comparison from `gsc_28d_2026-12-21/Countries.csv`)

---

## 1. Side-by-Side Real Market Comparison

| Metric | **India** | **United States** |
|---|---:|---:|
| **3m Clicks / Impressions** | **`42` / `171`** (`87.5%` of site clicks) | **`0` / `179`** (`31.9%` of site impr — **#1 by impressions!**) |
| **3m CTR / Avg Position** | **`24.6%` / `3.6`** | **`0.0%` / `14.6`** |
| **28d Growth (`Prev → Last`)** | `4/20 (pos 7.6)` → **`16/111 (pos 2.76)`** | `0/16 (pos 44.06)` → **`0/154 (pos 12.18)`** |
| **Mobile (3m)** | `28 / 97` (`28.9%` CTR, pos `3.3`) | `0 / 74` (`0%` CTR, pos `9.8`) |
| **Desktop (3m)** | `14 / 74` (`18.9%` CTR, pos `4.0`) | `0 / 105` (`0%` CTR, pos `18.0`) |
| **GenAI Beta (3m)** | `7` clicks / `84` impr | `0` clicks / `9` impr |
| **Visible Query Rows (`C / I`)** | `13` rows (`6 / 30`) — `36/42` clicks & `141/171` impr anonymized | `16` rows (`0 / 36`) — `143/179` impr anonymized |
| **Branded Visible Share** | `5 / 17` (`pixelcraft ai` `4/16`, `pixelcraft` `1/1`) | `0 / 4` (`pixelcraft ai`, pos `3.8`) |
| **Nav / Trust / Generic Visible** | `1 / 10` (`how to stay safe`, `who created this`, `contact`, `it is safe`, `link`) | `0 / 1` (`yes`) |
| **Non-Branded Relevant Visible** | **`0 / 3`** (`forensic cleaner ai` `7.0`, `can redacted pdfs...` **`3.0`**, `lossless image compression` `92.0`) | **`0 / 18`** (`wAvgPos 72.39`: `lossless image compression` `6`, `speech to speech dubbing` `3`, `honeypot canary` `3`, `pdf redaction sdk...` `2`, `multi-provider ai dubbing` `2`, `prnu camera` `1`, `speechify ai dubbing` `1`) |
| **Noise / Dork Visible Share** | **`0` rows (`0%`!)** | **`7` rows (`0 / 13` = `36.1%` of visible US impr!)** |

---

## 2. Critical Reality Check: Why US `179` Impressions ≠ High US Demand Yet

Earlier headlines noted US (`179` impr) surpassed India (`171` impr). **Inspecting the actual US CSV (`gsc_us_3m_2026-12-21/`) proves two crucial caveats:**
1. **`36.1%` (`13/36`) of visible US impressions are automated dork/scraping noise** (`nvidia api key site:onrender.com` `3`, `together api site:onrender.com` `3`, `armed suspect inurl:photo` `2`, `arts landing inurl:reel` `2`, `arts landing inurl:thread` `1`, `arts landing inurl:photo` `1`, `https://archive.org/cors/` `1`) — explaining why US pages like `digital-fingerprint-wiper.html` (`0/6`, pos `2.8`), `qr-generator.html` (`0/4`, pos `4.3`), and `phishing-scanner.html` (`0/2`, pos `1.0`) looked deceptively high-ranking with `0` clicks!
2. **Real US non-branded impressions (`18` visible impr) are genuinely promising but deep on pages 3–9 (`wAvgPos 72.39`):**
   - `/blog/mastering-lossless-image-compression-for-web.html` (`0/6`, `88.8`) — matches our Batch 4C.2 `"Lossless"` title/H1 restore!
   - `/tools/ai-dubbing.html` (`0/6`, `73.8`) — matches our Batch 4C.2 `"Speech-to-Speech"` title/meta upgrade!
   - `/blog/how-honeypots-and-canary-tokens-detect-breaches.html` (`0/3`, `81.7`)
   - `/blog/securing-pdfs-redaction-metadata-stripping-and-encryption.html` (`0/2`, `26.5`)
   - `/blog/what-is-prnu-sensor-fingerprinting.html` (`0/2`, `19.5`) — matches our Batch 4C.2 PRNU Answer-First + LaTeX fix!

---

## 3. Market Strategy (No Duplicate US Pages, No Geographic Stuffing)

### India Strategy (Mobile-First: `28/97` clicks, `28.9%` CTR!)
- **Observed Signal:** Brand trust + high-converting mobile clicks (`16/111` in 28d at pos **`2.76`**) + real non-branded document/security queries (`can redacted pdfs...` pos **`3.0`**, `forensic cleaner ai` pos **`7.0`**).
- **Grounded Priorities:**
  1. Wait for `images-to-pdf.html`, `format-converter.html`, and `pdf-to-link.html` (all requested `Dec 21`) to index — these directly serve Indian exam/resume/WhatsApp PDF-sharing demand.
  2. Keep `image-compressor.html` (`20KB/50KB/100KB` presets, 28d pos `4.0`) and `smart-resize.html` (25 presets, `LaTeX` fixed today!) aligned with UPSC/SSC/IBPS/Passport workflows without adding thin clone pages.
  3. Keep `ai-captions.html` (`13` modes incl. Hindi/Urdu/Roman Urdu) and `ai-dubbing.html` (`Hindi` included in `8` languages) accurate and mobile-fast.

### United States & Global English Strategy (Desktop-Heavy: `105/179` impr)
- **Observed Signal:** Real early traction on technical/utility queries (`lossless image compression`, `speech-to-speech dubbing`, `PRNU`, `PDF redaction`).
- **Grounded Priorities:**
  1. Keep single authoritative English pages (`en_IN` + `en_US` alternate OG locale already present) — **zero** duplicate `/us/` landing pages created.
  2. Emphasize browser-local zero-upload proof, exact limits (`20MB`, `50MB`, `100MB`, `24h`), and clean technical formatting (all raw LaTeX fixed across `5` files today!).
  3. Maintain Batch 1's `301` redirect on `pixelcraft-ai-94y5.onrender.com` so residual `site:onrender.com` index entries continue decaying cleanly.
