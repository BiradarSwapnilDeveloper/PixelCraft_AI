# TASK 8.0 — BRAND IDENTITY, SOCIAL MEDIA AUTHORITY & DIGITAL PR STRATEGY

**Audit Date:** December 6, 2026  
**Brand Name:** PixelCraft AI / PixelCraft AI Tools (`https://pixelcraftaitools.com/`)  
**Developer / Maintainer:** Biradar Swapnil (`BiradarSwapnilDeveloper`)  

---

## 1. Stage K — Verified Brand & Social Media Profile Inventory

Comprehensive verification across the codebase (`public/`, `package.json`, `README.md`, `SEO_TASK_*`) and live public web search reveals that **PixelCraft AI currently has almost zero off-site brand presence**, apart from the founder's GitHub repository and personal LinkedIn URL listed on GitHub:

| Platform | Current Status | Verified URL / Handle Found | Codebase Reference / Consistency Audit | Required Action |
|---|---|---|---|---|
| **GitHub (Profile & Repo)** | **EXISTS (Public)** | • Profile: `https://github.com/BiradarSwapnilDeveloper` (`HTTP 200`)<br>• Repo: `https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI` (`HTTP 200`) | `contact-us.html:L763` links to profile (`BiradarSwapnilDeveloper`). **BUG:** `package.json:L13,L20,L22` links to `.../PixelCraft-AI` (hyphen), which returns **HTTP 404**! `README.md` only documents the DevSecOps pipeline, not the 16 user tools. | Fix `package.json` repo URL; upgrade `README.md` with 16-tool directory, architecture diagram, `SECURITY.md` link, and real screenshots; publish formal GitHub Releases. |
| **LinkedIn (Personal)** | **EXISTS (Public, unlinked on site)** | `https://www.linkedin.com/in/biradar-swapnil-a81b6734b` (verified via GitHub profile) | **BROKEN LINK ON SITE:** `contact-us.html:L751` links to `https://linkedin.com/in/` (missing slug!). Not present in `Organization` JSON-LD. | Fix `contact-us.html:L751` immediately to point to verified profile/company URL. |
| **LinkedIn (Company Page)** | **MISSING** | None verified for `PixelCraft AI` | Needed to establish B2B/engineering entity identity and `Organization.sameAs`. | Owner manually creates official LinkedIn Company Page (`PixelCraft AI Tools`), links `pixelcraftaitools.com`, associates Founder profile. |
| **YouTube** | **MISSING** | None verified (`youtube.com/@` appears only as placeholder inside `qr-generator.html`) | Zero video demonstrations indexed on YouTube or Google Video/AI Overviews. | Owner creates `@PixelCraftAITools` (or `@PixelCraftAI`), links in Search Console **Platform Properties**, publishes tool demos. |
| **X (Twitter)** | **UNVERIFIED / CLAIMED IN META ONLY** | `@PixelCraftAI` appears in `<meta name="twitter:site">` across 45 HTML files | Never linked as a clickable profile or `sameAs`; web search finds no active verified X profile for `pixelcraftaitools.com`. | Owner verifies whether `@PixelCraftAI` is owned/available; claim `@PixelCraftAI` or `@PixelCraftTools` and align `twitter:site` meta tag! |
| **Instagram** | **MISSING** | Placeholder `https://instagram.com/pixelcraftai` appears only inside `qr-generator.html` form placeholder | Zero real brand account found in search. | Owner creates official Instagram handle matching X/YouTube, adds bio link, links to GSC Platform Properties. |
| **TikTok** | **MISSING** | None (`tiktok.com/@` placeholder in `qr-generator.html`) | Note: TikTok is blocked/restricted in India (primary market), though valuable for global/US/EU short video and GSC Platform Properties. | Optional for global reach if accessible/compliant with local laws; prioritize YouTube Shorts & Instagram Reels for India-first market. |
| **Reddit** | **MISSING** | None (`reddit.com/u/` placeholder in `qr-generator.html`) | Zero community footprint or organic discussion threads mentioning `pixelcraftaitools.com`. | Establish authentic founder participation (`u/BiradarSwapnil` or personal dev account—never spam bots) sharing technical benchmarks & helping users in relevant subreddits. |

### Brand Collision Warning ("PixelCraft")
Web search confirms severe naming collision around **"PixelCraft"**: unrelated pixel-art AI generators, Google Play / App Store photo editors, local business agencies, and pixel-gaming studios use the same two-word name. Every official profile must use the **consistent full brand identifier**: **`PixelCraft AI Tools`** (with `pixelcraftaitools.com` explicitly in the bio/website field and consistent `logo.jpg` avatar) so search engines and LLMs cleanly disambiguate the entity.

---

## 2. Unified Brand Profile Checklist (Copy-Paste Baseline for Owner)

Use these exact verified details across every platform to maximize entity reconciliation across Google Knowledge Graph, Bing, and AI answer engines:
- **Canonical Brand Name:** `PixelCraft AI` (Display subtitle: `PixelCraft AI Tools`)
- **Canonical Website:** `https://pixelcraftaitools.com/`
- **Standard Tagline (140 chars):** `Free browser-based privacy, image optimization, QR studio, and digital security tools. Fast client-side execution with no signup walls.` *(Adjust only after P0 login-wall removal!)*
- **Primary Categories:** Web Utilities, Digital Privacy & Forensics, Image Optimization, Developer/Security Tools
- **Headquarters / Origin:** Pune, India
- **Founder / Maintainer:** Biradar Swapnil
- **Official Support Email:** `support.pixelcraft205@gmail.com`
- **Visual Assets:** `public/logo.jpg?v=5` (square brand avatar) and `public/og-image.png` (`1200x630` banner)

---

## 3. Platform-Specific Strategies

### 3.1 LinkedIn Strategy (Authority, Engineering Trust & B2B/Student Reach)
- **Setup:** Create Company Page **"PixelCraft AI"** (`linkedin.com/company/pixelcraft-ai-tools` or closest clean slug), list `https://pixelcraftaitools.com/`, Industry: *Software Development / Computer and Network Security*, Location: Pune, India, and link Biradar Swapnil's personal profile (`linkedin.com/in/biradar-swapnil-a81b6734b`) as Founder/Developer.
- **Content Pillars (1–2 posts/week):**
  1. *Engineering Deep Dives:* How PixelCraft built binary-search Canvas KB compression, SSRF protection for URL scanning, or Consent Mode v2 + masked `/24` IP telemetry without storing user files.
  2. *Original Evidence Lab Drops:* Real measured before/after data (e.g., *"Testing EXIF + GPS stripping across 5 smartphone images—what social apps leave vs what sharp/Canvas strips"*).
  3. *Product Releases:* Launch notes for AI Captions & Transcript Studio (Hinglish/Urdu/Roman Urdu subtitling), Next-Gen QR Studio updates, and security whitepaper updates.
  4. *Cybersecurity Awareness:* Visual carousels on Quishing (malicious QR codes), IDN Homograph spoofing (`xn--`), and fake job-portal phishing links targeting Indian students.

### 3.2 YouTube Strategy (Video Search + Google AI Overviews + GSC Platform Property)
Because Google Search Console now tracks YouTube channels inside **Platform Properties & Property Groups** (Dec 1, 2026 update), original YouTube demos directly reinforce both traditional Video Search and Generative AI visibility.

**8-Video Core Launch Plan (High-Intent Tutorials + Real Demonstrations):**

| # | Target Tool | Search Intent | Proposed Title | Description Outline | Demonstration Flow (3–5 min) | Thumbnail Concept | Destination URL |
|---|---|---|---|---|---|---|---|
| 1 | **Image Compressor** | `compress image to 50kb for upsc ssc ibps` | *Compress Photo to 20KB / 50KB for Govt Exam Forms (UPSC, SSC, IBPS) Without Losing Quality* | Timestamp chapters; exact exam size constraints; browser-RAM privacy explanation; link to tool + Evidence Lab | Upload a 3MB phone photo $\rightarrow$ tap `50KB` preset $\rightarrow$ show binary-search output size & dimensions $\rightarrow$ repeat with `20KB` signature $\rightarrow$ inspect network tab showing 0 uploads | Split image: `2.4 MB` red badge $\rightarrow$ `48 KB` green checkmark + `50KB / 20KB` pills | `/tools/image-compressor.html` |
| 2 | **Smart Resize** | `passport size photo 35x45mm ibps signature 140x60` | *How to Resize Passport Photo (35x45mm) & Signature (140x60px) Online in 30 Seconds* | Exam preset walkthrough (UPSC/IBPS/SSC/MEA Passport); pixel vs DPI note; link to tool & guide | Select UPSC/IBPS preset $\rightarrow$ crop portrait/signature $\rightarrow$ preview aspect ratio $\rightarrow$ export & pass to Image Compressor if KB limit applies | Crisp portrait outline with `35x45mm` & `140x60px` ruler lines | `/tools/smart-resize.html` |
| 3 | **QR Generator** | `free custom qr code generator with logo svg` | *Create Permanent Static QR Codes with Center Logo & Vector SVG (No Redirect Paywall)* | Explain Static vs paid Dynamic expiring QR traps; showcase 4 modes (Create, Scan, Batch, AES Vault); link | Pick URL + UTM tags $\rightarrow$ add center logo + custom style $\rightarrow$ run live `jsQR` optical scan check $\rightarrow$ export PNG & SVG | Crisp stylized QR with logo + `"100% Static • SVG"` badge | `/tools/qr-generator.html` |
| 4 | **Forensic Sanitizer & EXIF** | `remove photo gps metadata exif before sharing` | *How Photos Leak Your Home GPS Location — Inspect & Strip EXIF Metadata Safely* | Explain EXIF/GPS tags vs pixel re-encoding; distinguish client-side EXIF Viewer vs server-RAM Sanitizer; link | Open test photo in EXIF Viewer (show camera & GPS coords) $\rightarrow$ sanitize $\rightarrow$ verify metadata gone & show HMAC seal | Photo with blurred map pin + `"GPS & EXIF Stripped"` shield | `/tools/exif-viewer.html` & `/tools/forensic-sanitizer.html` |
| 5 | **Phishing Scanner** | `how to check suspicious whatsapp link scam` | *How to Spot Fake Banking & Job Links (IDN Homographs, Shorteners & Phishing Check)* | Explain Punycode homographs, bit.ly unmasking, and heuristic limitations (what automated checks can/cannot catch); link | Paste benign vs synthetic homograph/shortener test URLs $\rightarrow$ explain Risk Score breakdown & why HTTPS padlock isn't safety | Broken padlock + Cyrillic spoofed domain highlight (`аpple.com`) | `/tools/phishing-scanner.html` |
| 6 | **Format Converter** | `convert png webp avif to jpg online` | *Batch Convert PNG, WebP & AVIF to JPG in Your Browser (Transparency & Codec Tips)* | Explain when to use WebP vs AVIF vs JPG vs PNG; alpha-channel white fill handling; HEIC browser caveat | Drop transparent PNG $\rightarrow$ convert to JPG (show white fill) vs WebP (alpha intact) $\rightarrow$ compare output file sizes | `PNG / WebP / AVIF` $\rightarrow$ `JPG` clean conversion arrows | `/tools/format-converter.html` |
| 7 | **AI Captions Studio** | `free hindi hinglish captions srt generator` | *Generate Hinglish, Hindi & Urdu Video Captions (.SRT / .VTT / Burned-In MP4) Free* | Walkthrough of 100MB upload, speaker labels, Roman Urdu/Hinglish code-switching, inline cue editing & local Canvas export | Upload short clip $\rightarrow$ generate cues + speaker labels $\rightarrow$ edit 1 cue $\rightarrow$ preview live overlay $\rightarrow$ export `.srt` + burned video | Video frame with glowing bold caption overlay + `.SRT` badge | `/tools/ai-captions.html` |
| 8 | **Evidence Lab Walkthrough** | `browser client side image tool privacy proof` | *Zero Uploads Proven? Inspecting Browser Network Tabs Across PixelCraft Tools* | Educational transparency video demonstrating DevTools Network tab (`0 bytes uploaded` on client tools vs documented ephemeral requests on server tools) | Open Chrome DevTools Network panel $\rightarrow$ run Image Compressor (`0` media requests) vs PDF-to-Link (`POST /api/upload-pdf` + 24h notice) | Chrome DevTools Network tab showing `0 B uploaded` | `/evidence-lab/` |

### 3.3 Reddit Strategy (Genuine Participation, Zero Spam)
- **Relevant Subreddits:** `r/SideProject`, `r/webdev`, `r/privacy`, `r/cybersecurity` (technical discussion/research only), `r/opensource` (if source parts/docs shared), `r/IndianAcademia` / `r/UPSC` / `r/SSC` (only answering direct user questions about resizing/compressing photos within strict subreddit rules—many exam subreddits ban promotional links entirely!).
- **Strict Rules:**
  - Read and obey each subreddit's self-promotion rule (typically 9:1 non-promotional helpful contribution ratio).
  - Never create alt accounts, never use automated posting scripts, never ask for upvotes, and always disclose affiliation (`"Full disclosure: I built PixelCraft AI..."`).
  - Lead with **direct answers and reproducible evidence** (e.g., sharing an Evidence Lab finding about how Indian exam portals parse `140x60` pixel dimensions vs `20KB` limits, or sharing `jsQR` + `Canvas` architectural lessons on `r/webdev`).

### 3.4 Instagram & TikTok Short-Form Vertical Strategy
Focus on **India-first Instagram Reels & YouTube Shorts** (with TikTok for global reach):
- **Format:** 30–50 second screen-recordings showing real before-and-after utility workflows (no generic stock templates or hype AI voiceovers):
  1. *"Exam form rejecting your 3MB signature? 20KB fix in 10 seconds"* (Smart Resize + Image Compressor).
  2. *"What hidden info is inside a photo you send?"* (EXIF Viewer showing camera/GPS tags—using dummy/controlled sample coordinates!).
  3. *"Why paid QR generators break your printed posters"* (Static vs dynamic redirect explainer).
  4. *"Auto-captions for Hinglish/Urdu Reels + .SRT export"* (AI Captions Studio real demo).
  5. *"Test suspicious WhatsApp SMS links before tapping"* (Phishing Scanner real demo + limitations reminder).

### 3.5 GitHub Strategy (`github.com/BiradarSwapnilDeveloper/PixelCraft_AI`)
- **Verified Gaps:** `package.json` points to a 404 repo (`PixelCraft-AI`); `README.md` currently describes only CI/CD (`devsecops.yml`), giving GitHub visitors and AI coding assistants zero context on what PixelCraft AI actually does!
- **Recommended GitHub Upgrades (No Fake Badges):**
  - Update `README.md` with: clear product overview, 16-tool architecture table (Client-Side vs Server-Assisted), real screenshots, privacy/security model linking to `docs/privacy-data-inventory.md`, local setup instructions, and link to `SECURITY.md`.
  - Use real GitHub Releases/Tags (e.g., `v2.5.0`) when Task 8.1 ships, plus `.github/ISSUE_TEMPLATE/` for bug reports and tool requests.
  - **Never** add fake CI status badges, fake security certifications, or unverified star/user claims.

---

## 4. Stage L — Content Distribution & Digital Public Relations Workflow

### Sustainable Weekly Cadence (Solo Developer / Small Team Realistic)
- **Weekly Anchor Asset (Every 1–2 Weeks):** Publish 1 verified **Evidence Lab benchmark** or deep technical guide (e.g., Image Compressor KB accuracy test, or AI Captions Hinglish benchmark).
- **Multi-Format Repurposing Flow (Adapted Per Platform, Never Copy-Pasted):**
  1. **Website Canonical Asset:** Publish on `/evidence-lab/` or `/blog/` with clean tables and code/methodology details.
  2. **YouTube Tutorial (3–5 min):** Record real screen walkthrough + embed/link back to tool & Evidence Lab page.
  3. **2 Vertical Shorts/Reels (30–45s):** Cut the clearest before/after segment for YouTube Shorts & Instagram Reels.
  4. **LinkedIn Post (1/week):** Extract the engineering architecture lesson or measured dataset table for developers/founders.
  5. **GitHub Release / Changelog Update:** Document new feature or benchmark milestone cleanly.
  6. **Community Answers (Organic Only):** Use exact findings when answering real questions on Reddit, Stack Overflow / Dev.to, or Hacker News Show HN (for major technical releases like Evidence Lab or WCTSE/Canvas engineering).

### Strictly Prohibited PR / Link Practices
Do **not** buy backlinks, join link-exchange schemes, pay for fake reviews/testimonials, automate Reddit/forum drops, mass-publish duplicate AI-rewritten guest posts, or submit to spammy "AI tool directory farms" that demand reciprocal links or fabricate user ratings. Focus on legitimate developer/product showcases (e.g., **Product Hunt** after P0 fixes, **GitHub Explore**, **Dev.to / Hashnode** engineering deep dives written firsthand by Biradar Swapnil, and university/developer showcase posts).
