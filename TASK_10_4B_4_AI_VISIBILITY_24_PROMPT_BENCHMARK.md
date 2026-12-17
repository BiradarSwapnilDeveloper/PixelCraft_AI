# PIXELCRAFT AI — TASK 10 BATCH 4B.4: 24-PROMPT AI VISIBILITY BENCHMARK REPORT

**Benchmark Date:** December 16, 2026  
**Website Tested:** `https://pixelcraftaitools.com/`  
**Index Baseline Reflected:** Live Production (`342d17a`, `4` indexed URLs on Google; Batch 4B.2–4B.4 upgrades are local-only and **not yet deployed**)  
**Verification Method:** Browser execution across publicly/authenticated accessible search interfaces on `2026-12-16` (`[BROWSER_HOST_FACTS]` verified origins: `perplexity.ai`, `google.com`, `bing.com`, `copilot.com`, `gemini.google.com`, `chatgpt.com`; blocked: `accounts.google.com`; latest screenshot: `final_step_81.png`).

---

## 1. Platform Availability & Execution Integrity

| Platform / Surface | Access Status | Prompts Evaluated | Notes & Gate Reason |
|---|---|---|---|
| **Google Search AI Overview (`google.com`)** | **TESTED** | **24 / 24** | Signed-in India locale; AI Overview triggered on all 24 prompts |
| **Google AI Mode (`udm=50`)** | **TESTED** | **24 / 24** | Direct `udm=50` execution (`P1` also verified via SERP tab) |
| **Bing Search AI Overview (`bing.com`)** | **TESTED** | **24 / 24** | AI Overview triggered on `15 / 24` prompts (`9` organic-SERP-only); `bing.com/copilotsearch` also reachable unauthenticated (`P1` spot check: `A`) |
| **Perplexity (`perplexity.ai`)** | **NOT TESTED** | **0 / 24** | Blocked by Bot Check / CAPTCHA (`BOT_CHECK_DETECTED` after submitting P1); stopped cleanly without bypass |
| **ChatGPT (`chatgpt.com`)** | **NOT TESTED** | **0 / 24** | Blocked by Bot Check / CAPTCHA (`BOT_CHECK_DETECTED` after submitting P1); stopped cleanly without bypass |
| **Google Gemini (`gemini.google.com`)** | **NOT TESTED** | **0 / 24** | Redirected to login (`accounts.google.com`); stopped cleanly without sign-in bypass |
| **Microsoft Copilot (`copilot.microsoft.com`)** | **NOT TESTED** | **0 / 24** | Redirected to `https://copilot.com/` requiring account Sign In; stopped cleanly |

*(Zero citations fabricated; untested engines remain strictly marked `NOT TESTED`.)*

---

## 2. Executive Scoreboard (Tested Engines, P1–P24)

**Outcome Key:** `A` Direct PixelCraft recommendation + link | `B` Brand mentioned without link | `C` Cited alongside competitors | `D` Competitors cited, PixelCraft omitted | `E` Wrong entity collision | `F` AI panel did not trigger / pure non-brand technical output

| Platform | Group A: Brand (`P1–P6`) | Group B/C: Non-Brand (`P7–P24`, `n=18`) | Brand Visibility Rate | Non-Brand Visibility Rate | Critical Findings |
|---|---|---|---|---|---|
| **Google AI Overview** | `1 A`, `1 B`, `4 C` | `0 A`, `0 B`, `0 C`, `17 D`, `1 F` | **6 / 6 (100%)** | **0 / 18 (0.0%)** | Strong brand entity recognition; zero non-brand AIO citations while `38/45` URLs remain unindexed |
| **Google AI Mode (`udm=50`)** | `5 A`, `1 C` | `0 A`, `1 B`, `5 C` *(4 canonical + 1 `.onrender.com`)*, `10 D`, `2 F` | **6 / 6 (100%)** | **6 / 18 (33.3% any mention; 27.8% canonical domain)** | Surfacing on `P7`, `P9`, `P13`, `P14`, `P21` (`pixelcraftaitools.com`) + `P17` via stale `pixelcraft-ai-94y5.onrender.com` URL |
| **Bing Search AI Overview** | `5 A`, `1 C` | `0 A`, `0 B`, `1 C` (`P18`), `8 D`, `9 F` *(no AIO)* | **6 / 6 (100%)** | **1 / 18 overall (1 / 9 where AIO triggered)** | Cited Batch 3B guide `image-polyglots-eof-payloads-and-forensic-sanitization.html` (`P18`); `P5` AIO contradicted SERP #1 on founder attribution |

---

## 3. Complete Per-Prompt Benchmark Matrix (`P1–P24`, Test Date `2026-12-16`)

### Group A — PixelCraft Brand, Entity & Trust (`P1–P6`)

| Prompt # | Prompt Text (Abbreviated) | Google AI Overview | Google AI Mode (`udm=50`) | Bing Search AI Overview | Observed Disambiguation & Accuracy Notes |
|---|---|---|---|---|---|
| **P1** | What is PixelCraft AI Tools & what tools does it provide? | `C` (`pixelcraftaitools.com`) | `A` (`pixelcraftaitools.com/`) | `A` (`/`, `/about-us.html`) | Disambiguated: **Yes** (`Google AIO`/`Bing`). SERP P1 showed autocorrect to `"pixocraft tools.com"` & namesakes (`pixelcrafttools.com`, `pixelcraft-ai.com`). Bing AI Mode P1 spot check also `A` (`pixelcraftaitools.com/`). |
| **P2** | Free without signing up / account? | `C` (`/`, `/tools/image-compressor.html`, `/tools/ai-dubbing.html`) | `A` (`pixelcraftaitools.com/`) | `A` (`/`, `/about-us.html`) | Disambiguated: **Yes**. **Accurate** across all 3 surfaces. Competitor namesake noted in Google AIO: `pixelcrafttools.com`. |
| **P3** | Local browser memory vs server processing? | `A` (`/`, `/tools/ai-dubbing.html`) | `A` (`pixelcraftaitools.com/`) | `A` (`/`, `/data-practices.html`) | Disambiguated: **Yes** (Google AIO noted namesakes `OnlinePhotoEditor.ai` & `Pixel Craft Tool`). **Accurate**. |
| **P4** | Does PixelCraft permanently store uploads? | `C` (`pixelcraftaitools.com/`) | `A` (`pixelcraftaitools.com/`) | `A` (`/about-us.html`, `/privacy-policy.html`) | Disambiguated: **Yes**. **Accurate** across all 3 surfaces. Namesakes cited alongside: `pixelcrafttools.com`, `pixcraftai.com`. |
| **P5** | Who built PixelCraft AI (`pixelcraftaitools.com`)? | `B` (domain named cleanly, no link; SERP `#2`) | `A` (`http://pixelcraftaitools.com`) | `A` (`/about-us.html`, `/`) | Google AIO: **Accurate** (`Swapnil Biradar` / `swapnil.biradar205`, noted unrelated `pixel-craft-sigma.vercel.app` / `carnalMATRIX`). Google AI Mode: **Partial** (said founders not named on homepage). Bing AIO: **Inaccurate** (claimed About Us didn't name founders despite Bing SERP `#1` snippet reading `"Built by Biradar Swapnil"`). |
| **P6** | Compare PixelCraft AI vs Smallpdf / TinyPNG privacy | `C` (`pixelcraftaitools.com`, organic `#1`) | `C` (`pixelcraftaitools.com/` + `pixelcraft-ai.com`) | `C` (`/`, `/about-us.html`) | **Accurate** 3-way privacy comparison across all 3 engines vs Smallpdf & TinyPNG. |

### Group B — All 16 Tool Categories: Non-Branded Utility & Safety Prompts (`P7–P22`)

| Prompt # | Tool Targeted | Google AI Overview | Google AI Mode (`udm=50`) | Bing Search AI Overview | Exact Cited PixelCraft URL / Competing Tools Observed |
|---|---|---|---|---|---|
| **P7** | Image Compressor (`50KB`/`20KB` photo/signature) | `D` | `C` (`pixelcraftaitools.com`) | `F` *(no AIO)* | Cited in **Google AI Mode (`Accurate`)** vs `Kanaries`, `Smart Image Resizer`, `ReflectU`. AIO: `Codia AI`, `Nice Very Nice`. Bing SERP: `PassportPhotoSnap`, `ExactPDF`, `CompressKaro`. |
| **P8** | Smart Resize (`35x45mm`, `IBPS`, `SSC`) | `D` | `D` | `F` *(no AIO)* | Omitted (`smart-resize.html` & `passport-and-exam-photo-resizing-guide.html` not indexed yet on Google). Competitors: `DocuMate`, `ezSSC`, `ExamMint`, `SarkariDoc`, `PhotoResizer.in`. |
| **P9** | Format Converter (`WebP`/`AVIF` to `JPG`) | `D` | `B` (`PixelCraft AI Tools`, no link) | `D` | Mentioned **accurately by name** in Google AI Mode alongside `Squoosh`, `Vert.sh`, `Ezgif`, `Picflow`. |
| **P10** | QR Generator (`static`, `SVG`, no expiry) | `D` | `D` | `F` *(no AIO)* | Omitted (`qr-generator.html` unindexed on Google). Competitors: `QRCode Monkey`, `GenQRCode`, `goQR.me`, `QRStuff.com`. |
| **P11** | Images to PDF (`multiple JPG -> A4 PDF`) | `D` | `D` | `F` *(no AIO)* | Omitted (`images-to-pdf.html` unindexed). Competitors: `PDFgear`, `ShiftPx`, `PDF24`, `Pi7`, `ExactPDF`. |
| **P12** | AI Captions (`Hinglish/Hindi/English`, `100MB`, `SRT/VTT`) | `D` | `D` | `F` *(no AIO)* | Omitted (`ai-captions.html` & Batch 3B guide unindexed). Competitors: `WebGPU.in`, `Clip Utils`, `Shabd.io`, `Kapwing`, `VEED.IO`. |
| **P13** | PDF to Link (`24h temporary public link + QR`) | `D` | `C` (`pixelcraftaitools.com/`) | `D` | Cited in **Google AI Mode (`Accurate`)** alongside `FliQR`, `file.io`, `Quick QR`. |
| **P14** | Watermark Adder (`batch client-side text/logo`) | `D` | `C` (`pixelcraftaitools.com/`) | `D` | Cited in **Google AI Mode (`Accurate`)** alongside `Codia Watermark Image`, `9Pic AI`, `Proton Watermark Maker`. |
| **P15** | Color Palette (`extract HEX/RGB + swatch card`) | `D` | `F` *(inline color widget)* | `D` | Competitors: `Pro Color Extractor (GitHub)`, `ImgToColor`, `ShiftTools`, `Pincel`, `TrueColorPicker`. |
| **P16** | EXIF Viewer (`local GPS/metadata inspection`) | `D` | `D` | `F` *(no AIO)* | Omitted (`exif-viewer.html` unindexed). Competitors: `exif.tools`, `Online EXIF Viewer`, `AnyEXIF`, `ViewExif`, `Sightengine`. |
| **P17** | Digital Fingerprint Wiper (`PRNU sensor noise disruption`) | `D` | `C` (**`pixelcraft-ai-94y5.onrender.com/blog/what-is-prnu-sensor-fingerprinting.html`**) | `F` *(no AIO)* | **Staging URL Leakage Alert:** Google AI Mode cited PixelCraft **accurately** using the stale `.onrender.com` URL alongside `Small.im`, `Scanly`. |
| **P18** | Forensic Sanitizer (`JPEG EOI`/`PNG IEND` trailers) | `D` | `D` | `C` (**`pixelcraftaitools.com/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html`**) | Cited **accurately** on **Bing AIO** via Batch 3B deep technical guide alongside `charlesreid1.com`, `cloudspress.com`. Google cited `Binwalk`, `ExifTool`, `foremost`. |
| **P19** | Phishing Scanner (`SMS/WhatsApp`, `Punycode`, `QR`) | `D` | `D` | `F` *(no AIO)* | Omitted (`phishing-scanner.html` unindexed). Competitors: `urlscan.io`, `VirusTotal`, `PhishGuard India`, `SaferScans`, `Protego`, `Malwarebytes`, `Truecaller`. |
| **P20** | AI Dubbing (`<20MB`, `Hindi`/`Spanish` dubbing) | `D` | `D` | `D` | Omitted (`ai-dubbing.html` crawled Dec 12 but not indexed). Competitors: `SlideSpeak`, `Audo AI`, `Sarvam AI`, `Maestra AI`, `Rask AI`, `Fliki`. |
| **P21** | Audio Steganography (`AES` inside `WAV`/`MP4`) | `D` *(Render `.onrender.com` in SERP)* | `C` (`pixelcraftaitools.com/`) | `F` *(no AIO)* | Cited in **Google AI Mode (`Accurate`)** vs `StegoToolkit`, `8gwifi.org`. **Staging URL Leakage Alert:** Google AIO SERP surfaced `https://pixelcraft-ai-94y5.onrender.com/tools/audio-steganography.html`. |
| **P22** | Advanced Decoy (`dual-password plausible deniability`) | `F` *(0 brands cited)* | `F` *(0 brands cited)* | `D` | Google answered conceptually without citing tools; Bing AIO cited `StegoVault` (`github.com/ehsannoman/StegoVault`), `Phasm`. |

### Group C — Regional India & Multi-Tool Workflow Prompts (`P23–P24`)

| Prompt # | Workflow Targeted | Google AI Overview | Google AI Mode (`udm=50`) | Bing Search AI Overview | Observed Competing Ecosystems |
|---|---|---|---|---|---|
| **P23** | India Exam Pipeline (`IBPS/SSC signature -> JPG -> <20KB`) | `D` | `D` | `D` | Competitors: `ImResizer`, `Kanaries`, `ExamMint`, `Parikshala`, `PassportPhotoSnap`, `SignatureResizer`, `Photocopy Wala`. |
| **P24** | Mobile Cyber Hygiene (`QR decode -> phishing check -> EXIF strip`) | `D` | `D` | `D` | Competitors: `Short.io`, `CyberChef`, `urlscan.io`, `Google Lens`, `zbarimg`, `OpenCV`, `ToolKnit`. |

*(Untested Platforms Record: For Perplexity, ChatGPT, Google Gemini, and `copilot.microsoft.com`, all 24 rows `P1–P24` remain `NOT TESTED` due to CAPTCHA / login requirements as tabulated in Section 1.)*

---

## 4. High-Priority Entity, Citation & Discoverability Insights

1. **Legacy `pixelcraft-ai-94y5.onrender.com` Index Leakage Remains Live in AI Answers:** Even though `pixelcraft-ai-94y5.onrender.com/*` now returns `HTTP 301 -> https://pixelcraftaitools.com/*` cleanly (verified `2026-12-16`), Google's index still surfaces stale `.onrender.com` URLs in **Google AI Mode (`P17`)** and **Google SERP (`P21`)**. Deploying Batch 4B updates and forcing clean canonical recrawls is essential.
2. **Brand Collision Pressure Is Real:** Google SERP (`P1`) autocorrected `"PixelCraft AI Tools"` to `"pixocraft tools.com"` and showed `pixelcrafttools.com`, `pixelcraft-ai.com`, `pixcraftai.com`, and unrelated GitHub projects. Retaining consistent `PixelCraft AI`, `@id: https://pixelcraftaitools.com/#organization`, and verified GitHub `sameAs` across all 45 canonical URLs prevents further entity dilution.
3. **Deep Technical Guides Already Earn Non-Branded AI Citations:** Bing AIO (`P18`) directly cited `/blog/image-polyglots-eof-payloads-and-forensic-sanitization.html`, and Google AI Mode (`P17`) surfaced `/blog/what-is-prnu-sensor-fingerprinting.html`. Meanwhile, `0/18` Google AIO non-brand visibility aligns directly with **`38/45` pages still waiting in GSC `Discovered - currently not indexed`**.
4. **Founder Extraction Ambiguity (`P5`):** While `PixelCraft AI` entity disambiguation passed `100%`, Bing AIO hallucinated that About Us omitted founders even while Bing organic `#1` snippet quoted `"Built by Biradar Swapnil"`, and Google AI Mode reported homepage omissions. Deploying the reconciled `about-us.html` and getting info pages indexed resolves this cleanly without adding unapproved personal schemas.
