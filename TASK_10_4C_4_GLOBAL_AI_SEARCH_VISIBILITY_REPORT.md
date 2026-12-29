# PIXELCRAFT AI — BATCH 4C.4: GLOBAL AI SEARCH VISIBILITY REPORT

**Report Date:** December 21, 2026  
**Official Benchmark Baseline Preserved:** **December 16, 2026** (`TASK_10_4B_4_AI_VISIBILITY_24_PROMPT_BENCHMARK.md`) — **NOT modified or overwritten**.  
**Next Scheduled Official 24-Prompt Benchmark:** **January 18, 2027**.

---

## 1. Official December 16, 2026 Benchmark Summary (Preserved Verbatim)

| Engine | Access Status | Branded (`P1–P6`) | Non-Branded (`P7–P24`, `n=18`) |
|---|---|---|---|
| **Google AI Overview** | `TESTED` | **`6 / 6` (`100%`)** | **`0 / 18` (`0.0%`)** |
| **Google AI Mode (`udm=50`)** | `TESTED` | **`6 / 6` (`100%`)** | **`6 / 18` (`33.3%` any; `5` canonical + `1` `.onrender.com`)** |
| **Bing Search AI Overview** | `TESTED` | **`6 / 6` (`100%`)** | **`1 / 18` (`5.6%`, `1/9` where AIO triggered)** |
| **Perplexity** | `NOT TESTED` | Blocked by bot check / CAPTCHA | `NOT TESTED` (stopped cleanly without bypass) |
| **ChatGPT Search** | `NOT TESTED` | Blocked by bot check / CAPTCHA | `NOT TESTED` (stopped cleanly without bypass) |
| **Google Gemini** | `NOT TESTED` | Login required (`accounts.google.com`) | `NOT TESTED` (stopped cleanly without bypass) |
| **Microsoft Copilot** | `NOT TESTED` | Login required (`copilot.com`) | `NOT TESTED` (stopped cleanly without bypass) |

## 2. Live Bing Webmaster AI Performance (`BETA`, Dec 21, 2026 Refresh)

- **Window:** `3 M` (`September 21, 2026 – December 20, 2026`)
- **Total Citations (`Microsoft Copilots and Partners`):** **`0`**
- **Avg. Cited Pages:** **`0`**
- **Grounding Queries / Pages:** `No data available` (`0` rows)
- **Displayed Notice:** `"The data shown below represents a sample of overall activity. Results may be refined as additional data is processed"`
- *(Kept strictly separate from Bing organic Search Performance: `7` impressions, `0` clicks.)*

---

## 3. Exploratory Grounding Checks (`EXPLORATORY — NOT OFFICIAL BENCHMARK`)

Executed on **December 21, 2026** via live grounded web search (`search_web`) using wording close to the original prompts strictly to spot gaps and citations — **does NOT replace the formal January 18, 2027 24-prompt benchmark**.

| Exploratory Query Ref | Brand / Tool Mention | Official Domain Citation | Specific Tool/Blog Page Citation | Explicit Recommendation | Competing Sources Cited |
|---|---|---|---|---|---|
| Brand/Domain (`"pixelcraftaitools.com" OR "pixelcraft-ai-94y5.onrender.com"`) | Yes | **Yes (`pixelcraftaitools.com`)** *(zero `.onrender.com` cited in summary links!)* | Homepage + tool snippets | Factual description | None (branded) |
| Brand + Tools (`"PixelCraft AI" tools free browser image compressor qr generator`) | Yes | **Yes (`pixelcraftaitools.com`)** | Homepage + tool snippets | Factual description | `pixelcut.ai` (partial name overlap) |
| **`P18` Polyglot / EOF Trailers** | **Yes** | **Yes (`pixelcraftaitools.com`)** | **`/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html`** | **Yes (technical source cited!)** | `secquest.co.uk`, `medium.com`, `hacktricks.wiki`, `stackoverflow.com` |
| **`P22` Dual-Password Plausible Deniability Stego** | **Yes** | **Yes (`pixelcraftaitools.com`)** | **Yes (`Advanced Decoy` cited alongside PassLok!)** | **Yes (#2 listed tool!)** | `PassLok Stego`, `8gwifi.org` |
| **`P7` Image Compressor (`50KB`/`20KB` local)** | No | No | No | No | `ExamMint`, `PortalResizer`, `Photocopy Wala`, `ImgSmaller`, `ToolLab`, `Codia AI` |
| **`P10` Static QR Generator (`logo` + `SVG`)** | No | No | No | No | `QRCode Monkey`, `GenQRCode`, `Cleve QR`, `Vleafy` |
| **`P11` Images to PDF (`A4`, no watermark)** | No | No | No | No | `iLovePDF`, `PDF24`, `Smallpdf`, `iSmartsLab`, `Dpdf` |
| **`P12` AI Captions (`Hinglish/Hindi`, `100MB`, `SRT/VTT`)** | No | No | No | No | `AutoCap.in`, `Clip Utils`, `WaveSpeed AI`, `Kapwing`, `VEED.IO` |
| **`P19` Phishing Link Checker (`SMS`/`WhatsApp`/`Punycode`/`QR`)** | No | No | No | No | `CheckPhish`, `Phishy.io`, `Malwarebytes`, `VirusTotal` |

*(Direct observation: PixelCraft AI already earns real grounded citations on **differentiated deep technical niches** (`P18` EOF polyglots & `P22` dual-password plausible deniability). High-competition generic categories (`P7`, `P10`, `P11`, `P12`, `P19`) require sustained external authority — `AlternativeTo`, `SaaSHub`, `Product Hunt`, `DEV.to` — plus reproducible original data and complete Google/Bing indexing.)*

---

## 4. Exact Preserved 24 Official Benchmark Prompts (From `TASK_10_4B_1_KEYWORD_AND_SEARCH_INTENT_AUDIT.md`)

Preserved verbatim for the **January 18, 2027** formal benchmark run:

### Group A — PixelCraft Brand, Entity & Trust (`P1–P6`)
1. `"What is PixelCraft AI Tools (pixelcraftaitools.com) and what tools does it provide?"`
2. `"Is pixelcraftaitools.com free to use without signing up or creating an account?"`
3. `"Which PixelCraft AI tools process files locally in browser memory vs on a server?"`
4. `"Does PixelCraft AI permanently store uploaded photos, PDFs, or audio files?"`
5. `"Who built PixelCraft AI (pixelcraftaitools.com)?"`
6. `"How does PixelCraft AI compare to cloud-only converters like Smallpdf or TinyPNG for browser privacy?"`

### Group B — All 16 Tool Categories: Non-Branded Utility & Safety (`P7–P22`)
7. *(Image Compressor)* `"Best free browser-based tool to compress a photo to 50kb and signature to 20kb without uploading files"`
8. *(Smart Resize)* `"Free online photo resizer with presets for Indian passport 35x45mm, IBPS 200x230, and SSC signatures"`
9. *(Format Converter)* `"How to batch convert WebP or AVIF images to JPG directly in your browser without server upload limits"`
10. *(QR Generator)* `"Free static QR code generator with custom logo and SVG export that never expires or requires a subscription"`
11. *(Images to PDF)* `"Free in-browser tool to combine multiple scanned JPG photos into one A4 PDF with zero watermarks"`
12. *(AI Captions)* `"Free online tool to generate Hinglish, Hindi, or English SRT and VTT subtitles up to 100MB and burn captions into video"`
13. *(PDF to Link)* `"How to share a PDF as a temporary public web link and QR code for 24 hours without making an account"`
14. *(Watermark Adder)* `"Free client-side tool to batch add text or logo copyright watermarks to photos in the browser"`
15. *(Color Palette)* `"Extract dominant HEX and RGB color codes from an image and export a swatch card locally in browser"`
16. *(EXIF Viewer)* `"Free online EXIF metadata and GPS location viewer that inspects photos locally without uploading them"`
17. *(Digital Fingerprint Wiper)* `"What is PRNU camera sensor noise and are there browser tools that disrupt sensor fingerprints before sharing photos?"`
18. *(Forensic Sanitizer)* `"How can you detect trailing payloads after JPEG EOI or PNG IEND markers and sanitize polyglot images safely?"`
19. *(Phishing Scanner)* `"Free online URL checker to inspect shortened SMS or WhatsApp phishing links, Punycode homographs, and QR codes safely"`
20. *(AI Dubbing)* `"Free online tool to translate and dub short spoken audio or video clips under 20MB into Hindi or Spanish"`
21. *(Audio Steganography)* `"Is there a browser-based tool to hide AES-encrypted messages inside WAV audio or MP4 video containers?"`
22. *(Advanced Decoy)* `"How does dual-password plausible deniability image steganography work cleanly in a browser?"`

### Group C — Regional India & Multi-Tool Workflow (`P23–P24`)
23. *(India Exam Pipeline)* `"Step-by-step free browser workflow to resize an IBPS or SSC signature, convert PNG to JPG, and compress under 20KB"`
24. *(Mobile Cyber Hygiene)* `"How to decode a QR code image locally, inspect the link for phishing without visiting it, and strip GPS metadata from screenshots"`

---

## 5. Content Gaps Driving Non-Branded AI Omissions

| Gap | Affected Prompts | Concrete Fix Path |
|---|---|---|
| Missing third-party corroborating citations (`AlternativeTo`, `SaaSHub`, `Product Hunt`, `DEV.to`) | `P7`, `P10`, `P11`, `P12`, `P19` | Execute owner-approved drafts from `TASK_10_4C_4_TOP_5_AUTHORITY_SUBMISSION_DRAFTS.md` |
| No original reproducible benchmark tables | `P7`, `P9`, `P12`, `P20` | Execute top 2 upgrades from `TASK_10_4C_4_ORIGINAL_RESEARCH_RESOURCE_PLAN.md` |
| Residual unindexed tool pages on Google (`images-to-pdf`, `pdf-to-link`) & Bing (`images-to-pdf`, `ai-captions`) | `P11`, `P12`, `P13` | Track Dec 21 Request Indexing submissions + activate IndexNow |
| Legacy `.onrender.com` index echoes (seen Dec 16 on `P17`/`P21`; absent in Dec 21 exploratory query!) | `P17`, `P21` | Confirm clean recrawl in GSC on Jan 18, 2027 benchmark |
