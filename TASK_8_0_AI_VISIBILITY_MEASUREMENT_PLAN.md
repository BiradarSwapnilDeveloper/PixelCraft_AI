# TASK 8.0 — AI VISIBILITY, SEARCH CONSOLE, BING AI PERFORMANCE & GA4 MEASUREMENT PLAN

**Audit Date:** December 6, 2026  
**Target Domain:** `https://pixelcraftaitools.com/`  
**Account Access Status:** Search Console, Bing Webmaster Tools, and GA4 production dashboards are **NOT accessible from this local workspace** (`data/gsc/` is empty except `README.md`; `data/control-room-config.json` `gscSummary` contains all zeros). No metrics have been invented.  

---

## 1. Measurement Philosophy: Separate Visibility, Citations, Traffic & Outcomes

A common GEO mistake is treating **AI citation counts** or **brand mentions** as equivalent to search rankings or revenue traffic. PixelCraft AI will track four distinct layers independently:

1. **Traditional Search Visibility (GSC & Bing Search):** Impressions, clicks, CTR, average position, index coverage, crawl stats.
2. **Generative AI Visibility & Citations:**
   - Google Search Console **Search Generative AI** view (AI Overviews & AI Mode clicks, CTR, query groups, impression share) + **Social/Video Platform Properties & Property Groups** ([Dec 1, 2026 announcement](https://developers.google.com/search/blog/2026/12/search-generative-ai-insights)).
   - Bing Webmaster Tools **AI Performance** report (Total Citations, Average Cited Pages, Grounding Queries, Citation Share, Intents, Topics Portfolio — observational grounding indicators, **not** rankings or guaranteed visitor traffic; [Feb 2026](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/), [Oct 2026](https://blogs.bing.com/webmaster/2026/10/introducing-topics-portfolio-beta-in-ai-performance/)).
3. **Identifiable Referral Traffic (GA4):** Visits arriving with HTTP referrers from ChatGPT, Perplexity, Copilot/Bing, Gemini, or Claude—acknowledging that many AI/mobile in-app views arrive as `(direct) / (none)` without a referrer.
4. **Product Engagement & Tool Completions (GA4 + First-Party Telemetry):** Tool starts, completions (`image_compressed`, `qr_generated`, `tool_completed`), downloads (`tool_output_downloaded`), errors (`tool_operation_error`), blog-to-tool CTAs (`tool_cta_clicked`), strictly under Consent Mode v2 & zero-PII rules.

---

## 2. Stage C — Google Search Console Strategy & Prioritized Query Map

### 2.1 Google Search Console Capabilities to Enable & Inspect (Dec 2026 Baseline)
1. **Domain Property (`sc-domain:pixelcraftaitools.com`) + URL-prefix Property:** Inspect indexing coverage immediately after P0 login-wall removal! Expect historical "Redirect error / Excluded by `noindex`" on `/tools/*` caused by the `302 -> /login.html` gate.
2. **Search Generative AI Performance View (Dec 1, 2026):** Check whether `pixelcraftaitools.com` displays AI Clicks, AI CTR, Query Groups, and AI Impression Share in Search Console Insights & Performance reports.
3. **Platform Properties & Property Groups (Jul & Dec 2026):** Link verified YouTube, Instagram, X, and TikTok profiles once created ([Platform Properties Guide](https://developers.google.com/search/blog/2026/07/platform-properties-social-video-guide)) to measure cross-channel Search + Discover + Generative AI visibility in one rolled-up Property Group.
4. **Google Images, Core Web Vitals, Mobile Usability & Sitemap Status:** Monitor `https://pixelcraftaitools.com/sitemap.xml` processing (42 URLs after removing `offline.html`).

### 2.2 Prioritized Query & Topic Map (All 16 Tools — Market Intent vs Original Evidence Angle)
*(Historical local keyword data from `SEO_TASK_6_2_1` & `6_3_2` reflects external market demand, not live PixelCraft GSC impressions, which require owner export into `data/gsc/`.)*

| Priority Tier | Tool Cluster | High-Intent Target Queries (India + Global) | Original Evidence Angle (Anti-Generic AI Citation Moat) |
|---|---|---|---|
| **Tier 1 (Immediate Demand)** | `image-compressor`, `smart-resize`, `format-converter`, `qr-generator` | `compress image to 50kb` / `20kb`, `photo ka size kam kaise kare`, `ibps signature resize 140x60`, `upsc photo resize`, `png to jpg` / `avif to jpg`, `free static qr code generator with logo svg` | Reproducible Evidence Lab KB-reduction curves, Indian exam preset dimension verification, transparency & Canvas codec compatibility table, `jsQR` optical scan tests. |
| **Tier 2 (High Differentiation / Rising)** | `ai-captions`, `images-to-pdf`, `pdf-to-link`, `exif-viewer`, `forensic-sanitizer` | `hindi hinglish captions srt generator`, `burn subtitles into video free`, `merge jpg to pdf offline`, `share pdf via link whatsapp`, `remove exif gps from photo`, `check image metadata` | Browser vs FFmpeg burn-in comparison, `ExifReader`/`exiftool` tag removal diff, honest 24h ephemeral link vs local processing boundaries. |
| **Tier 3 (Niche Cybersecurity & Authority)** | `phishing-scanner`, `digital-fingerprint-wiper`, `audio-steganography`, `advanced-decoy`, `watermark-adder`, `color-palette`, `ai-dubbing` | `check suspicious whatsapp url`, `detect punycode homograph link`, `remove camera prnu sensor noise`, `hide secret message in audio wav mp4`, `add watermark to photos batch`, `extract hex palette from image`, `free ai video dubbing hindi english` | Transparent heuristic test-set behaviors (no fake `%`), Gaussian PRNU disruption demos, WhatsApp Document vs Gallery bit-preservation tests, K-Means swatch tests. |

---

## 3. Stage D — Bing Webmaster Tools & AI Performance Audit Setup

Because Bing Webmaster Tools powers **Microsoft Copilot** and **Bing AI summaries**, and provides first-party **AI Performance** citation analytics:

### Owner Verification & Setup Guide
1. **Verify Site:** Log in to [Bing Webmaster Tools](https://www.bing.com/webmasters/) (supports instant import from verified Google Search Console or DNS TXT verification on Cloudflare).
2. **Submit Sitemap & Configure IndexNow:** Submit `https://pixelcraftaitools.com/sitemap.xml` and generate an **IndexNow** API key ([IndexNow Docs](https://www.indexnow.org/documentation)) to notify Bing/IndexNow whenever Evidence Lab or updated tool pages deploy in Task 8.1.
3. **Inspect AI Performance Dashboard Monthly:**
   - **Citations & Pages:** Record `Total Citations`, `Average Cited Pages`, and exact cited URLs.
   - **Grounding Queries & Intents (Jun 2026):** Export the exact grounding sub-queries Copilot/Bing executes to pull PixelCraft pages, plus `Informational`/`Commercial`/`Research` intent splits and `Citation Share`.
   - **Topics Portfolio (Oct 2026 Beta):** Identify high-demand, low-citation-share clusters where PixelCraft has room to publish Evidence Lab data or clarify tool pages.
4. **Correct Interpretation Guardrail:** High Bing AI citations with zero clicks mean users read the summary without visiting; monitor citations *alongside* Bing organic clicks and `copilot.microsoft.com` / `bing.com` GA4 referrals.

---

## 4. Stage N — Existing GA4 & Consent Mode v2 Audit

### 4.1 Code-Verified Status (`G-9EK2GY31YP`)
- **Consent Architecture (`public/js/cookie-consent.js`):** Well-built Consent Mode v2 (`ad_storage`, `ad_user_data`, `ad_personalization`, `analytics_storage` default `'denied'`), dynamically injecting GA4 and AdSense only upon explicit consent.
- **P0 Defect #1 (`public/about-us.html:L5-15`):** Loads `gtag.js` and AdSense inline in `<head>` *before* `cookie-consent.js` runs. **Fix in Task 8.1:** Remove inline GA4/AdSense tags from `about-us.html` so `cookie-consent.js` governs all loading uniformly.
- **P0 Defect #2 (`public/tools/ai-captions.html`):** Calls `PixelCraftAnalytics` 14 times, **but omits `<script src="../js/cookie-consent.js"></script>`**, so `window.gtag` is never initialized! **Fix in Task 8.1:** Add `cookie-consent.js` to `ai-captions.html`.
- **Custom Event Coverage (`public/js/utils.js:L897-1079`):** Zero-PII parameter sanitizer (`filename`, `url`, `prompt`, `password` stripped) + `image_compressed`, `format_converted`, `qr_generated`, `resize_previews_generated`, `pdf_created`, `tool_completed`, `tool_output_downloaded`, `tool_operation_error`, `tool_cta_clicked`.
- **Historical GA4 OAuth Attribution Issue (`SEO_TASK_6_2_3`):** Google OAuth logins redirect via `accounts.google.com`. Verify in GA4 Admin $\rightarrow$ Data Streams $\rightarrow$ Configure Tag Settings $\rightarrow$ *List unwanted referrals* that `accounts.google.com` is excluded so returning OAuth users don't overwrite organic/AI referral sources.

### 4.2 GA4 AI Referral Channel Group Configuration (Manual Setup in GA4 Admin)
Create a custom GA4 Channel Group (or Exploration filter) grouping `Session source` regex matching known AI platforms (never relying on it for 100% attribution, since mobile/app clicks strip referrers):
- **Regex pattern for AI Search / Assistants:**
  `.*(chatgpt\.com|chat\.openai\.com|perplexity\.ai|labs\.perplexity\.ai|copilot\.microsoft\.com|bing\.com/chat|gemini\.google\.com|bard\.google\.com|claude\.ai|you\.com|phind\.com|kagi\.com).*`
- **Track Separately in GA4:**
  - `AI Referral Sessions` vs `Organic Search` vs `Direct`
  - `Tool Completion Rate` (`(image_compressed + qr_generated + ... + tool_completed) / tool_page_views`)
  - `Tool Output Downloads` (`tool_output_downloaded`) & `Error Rate` (`tool_operation_error`)
  - `Blog-to-Tool Conversion` (`tool_cta_clicked` + `sourceBlog` in first-party consented telemetry)

---

## 5. Repeatable Manual AI Visibility Benchmark Protocol (32 Fixed Queries)

Because automated scraping of ChatGPT/Perplexity/Gemini violates platform terms and bypasses anti-bot protections, run this **manual monthly benchmark** (after P0 login-wall removal + 3–4 weeks for re-indexing) using clean incognito/logged-out or dedicated baseline test settings:

### 5.1 Fixed Query Set (32 Natural Prompts Across 4 Intent Groups)
- **Group A — Direct Brand & Entity (6 queries):**
  1. `"What is PixelCraft AI?"`
  2. `"Is pixelcraftaitools.com safe and private?"`
  3. `"Who created PixelCraft AI tools?"`
  4. `"Does PixelCraft AI upload my photos to a server?"`
  5. `"PixelCraft AI vs Squoosh vs TinyPNG"`
  6. `"PixelCraft AI tools list"`
- **Group B — High-Volume India Utility Intent (10 queries):**
  7. `"Best free browser-based tool to compress image to 50kb for UPSC or IBPS"`
  8. `"How to resize signature to 140x60 pixels 20kb without uploading to server"`
  9. `"Free online passport size photo resizer 35mm x 45mm client side"`
  10. `"Convert AVIF or WebP to JPG privately in browser without limits"`
  11. `"Free static QR code generator with custom logo and SVG no signup"`
  12. `"How to convert multiple scanned images to PDF in browser without watermark"`
  13. `"Free tool to share PDF as temporary web link with QR code"`
  14. `"Free AI captions generator for Hinglish and Hindi videos with SRT export"`
  15. `"Free AI audio video dubbing Hindi to English online"`
  16. `"Extract HEX color codes from logo image online free"`
- **Group C — Privacy, Forensics & Security Intent (10 queries):**
  17. `"Free online EXIF metadata and GPS viewer without uploading photo"`
  18. `"How to strip hidden EXIF metadata and check image tampering online"`
  19. `"How to reduce PRNU camera sensor noise in photos"`
  20. `"Free online tool to check suspicious WhatsApp link for phishing or homograph attack"`
  21. `"What is quishing and how to inspect a QR code URL safely before opening"`
  22. `"Hide encrypted secret text inside WAV audio or MP4 video browser tool"`
  23. `"What is dual password decoy steganography for plausible deniability"`
  24. `"Free batch photo watermark tool in browser without upload"`
  25. `"Client side vs server side image processing privacy comparison"`
  26. `"Does WhatsApp strip hidden steganography data from photos and videos"`
- **Group D — Research & Evidence Intent (6 queries):**
  27. `"Does canvas image compression hit 50kb target accurately for PNG and JPG"`
  28. `"Can you create a static QR code without redirect tracking"`
  29. `"Limitations of heuristic phishing URL scanners"`
  30. `"Browser Web Audio vs FFmpeg subtitle burning differences"`
  31. `"How to test if EXIF GPS tags are actually removed from JPEG"`
  32. `"Free privacy-focused image and security tools suite India"`

### 5.2 Benchmark Logging Template & Reporting Cadence
Record in a local tracking sheet (never extrapolate small samples as universal ranking):

| Date | Engine (`Google AI Overview` / `AI Mode` / `ChatGPT Search` / `Gemini` / `Perplexity` / `Copilot`) | Market (`India` / `US`) | Search Mode (`Web Search On` / `Standard`) | Query ID & Exact Prompt | Mentioned? (Y/N) | Cited? (Y/N) | Exact Cited URL | Top 3 Competing Sources Shown | Fact Accuracy Check (`Accurate` / `Confused w/ Other Brand` / `Stale Login Snippet`) |
|---|---|---|---|---|---|---|---|---|---|

- **Weekly:** Check GSC Indexing Coverage & Bing Sitemap/Crawl errors (first 4 weeks post-Task 8.1); import CSVs into `data/gsc/` for Control Room sync.
- **Monthly:** Full 32-query Manual AI Visibility Benchmark + GSC Search Generative AI export + Bing AI Performance (Citations, Grounding Queries, Citation Share, Topics Portfolio) + GA4 AI Referrals & Tool Completions review.
