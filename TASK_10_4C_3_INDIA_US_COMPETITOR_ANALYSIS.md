# PIXELCRAFT AI — TASK 10 BATCH 4C.3: INDIA VS UNITED STATES COMPETITOR & MARKET ANALYSIS

**Analysis Date:** December 21, 2026  
**GSC Source:** `reports/task_10_4c_3_evidence/gsc_india_3m_2026-12-21/` & `gsc_us_3m_2026-12-21/` (`2026-10-08` to `2026-12-19`)

---

## 1. India vs US Real Demand Reconciliation

| Metric | **India** | **United States** |
|---|---|---|
| **Total 3m Clicks / Impr / CTR / Pos** | **`42 / 171 / 24.6% / 3.6`** | **`0 / 179 / 0% / 14.6`** |
| **Visible Query Rows (`C / I`)** | `13` (`6 / 30`) — `0` dork/noise rows | `16` (`0 / 36`) — **`7` dork/noise (`13/36 = 36.1%`)** |
| **Genuine Non-Branded Visible** | `3` rows (`0 / 3`): `forensic cleaner ai` (`7.0`), `can redacted pdfs...` (**`3.0`**), `lossless image compression` (`92.0`) | **`7` rows (`0 / 18`, wAvgPos `72.39`)**: see full table below |

### Exact Genuine US Non-Branded Queries (`7` Rows, `18` Impressions — Excl. `13` Dork/Noise, `4` Branded, `1` Generic)
| Query | Clicks | Impr | Avg Pos | Actual US Landing Page |
|---|---:|---:|---:|---|
| `lossless image compression` | 0 | **6** | 88.8 | `/blog/mastering-lossless-image-compression-for-web.html` *(upgraded `c50c2ed`)* |
| `speech to speech dubbing` | 0 | **3** | 75.7 | `/tools/ai-dubbing.html` *(upgraded `c50c2ed`)* |
| `honeypot canary` | 0 | **3** | 81.7 | `/blog/how-honeypots-and-canary-tokens-detect-breaches.html` |
| `pdf redaction sdk integration guide` | 0 | **2** | 26.5 | `/blog/securing-pdfs-redaction-metadata-stripping-and-encryption.html` |
| `multi-provider ai dubbing` | 0 | **2** | 71.0 | `/tools/ai-dubbing.html` *(upgraded `c50c2ed`)* |
| `prnu camera` | 0 | **1** | 29.0 | `/blog/what-is-prnu-sensor-fingerprinting.html` *(upgraded `c50c2ed`)* |
| `speechify ai dubbing` | 0 | **1** | 74.0 | `/tools/ai-dubbing.html` *(upgraded `c50c2ed`)* |

*(Note: Batch 4C.2 prose cited `"18 of 36 visible"` correctly as **18 impressions** out of 36 visible impressions, spanning **7 distinct genuine non-branded query rows**; `13` impressions across 7 dork/noise rows, `4` branded `pixelcraft ai`, `1` generic `yes` → `18 + 13 + 4 + 1 = 36` exact!)*

---

## 2. Competitive Landscape Differences: India vs US
- **India:** Dominated by specialized exam/mobile-utility sites (`Pi7`, `ToolsFlow`, `Photocopy Wala`, `ExamMint`, `JobApplyTools`, `Truecaller URL Checker`, `Sarvam AI`, `BulkImage`). Winning traits: mobile-first speed (`28/42` PixelCraft India clicks are mobile!), exact KB presets (`20/50/100/200KB`), zero login, Hindi/Hinglish clarity, and honest exam disclaimers.
- **United States / Global:** Dominated by established SaaS & open-source utilities (`Adobe`, `Smallpdf`, `PDFgear`, `Tiiny Host`, `Coolors`, `VirusTotal`, `QRCode Monkey`, `HeyGen`, `Kapwing`, `Proton Watermark`, `Suemura`). Winning traits: explicit upload caps & retention timing (`50MB / 24h`, `20MB / 8 languages`), zero server upload proof for client-side tools, crisp standards citations (`ISO`, `W3C`, `IEEE`, `RFC`), and no hype/paywall traps.
- **No duplicate `/in/` or `/us/` landing pages created.** Single authoritative English pages with `en_IN` + `en_US` OG locales serve both markets cleanly.
