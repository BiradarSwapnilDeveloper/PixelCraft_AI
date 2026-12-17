# TASK 8.0 — TECHNICAL IMPACT REVIEW, TASK 8.1 IMPLEMENTATION ROADMAP & OWNER CHECKLIST

**Audit Date:** December 6, 2026  
**Target Domain:** `https://pixelcraftaitools.com/`  
**Repository Baseline:** `main` @ `f468779`  
**Execution Guardrail:** Zero application files were edited during Task 8.0. All code changes below belong to **Task 8.1** after owner review.

---

## 1. Stage O — Technical, Performance & Security Impact Review

Every recommendation in Task 8.1 is constrained against PixelCraft AI's existing architecture and safety requirements:

| Impact Dimension | Audit Requirement & Risk Assessment | Architectural Safeguards for Task 8.1 |
|---|---|---|
| **15+1 Tool Logic Isolation** | Zero modification to internal compression, conversion, QR, resizing, PDF, EXIF, steganography, watermark, color, PRNU, sanitizer, phishing, dubbing, or caption processing engines. | All content, schema, and Knowledge Hub updates target static HTML heads, JSON-LD blocks, prose sections, and isolated `/evidence-lab/` pages only. |
| **Performance & Core Web Vitals** | Render `plan: free` has cold-start latency (~15–30s); `public/tools/*.html` carries `Cache-Control: no-store` + `Vary: Cookie` (`server.js:L1253`), preventing Cloudflare CDN caching. | Keep homepage free of heavy scripts; keep `/evidence-lab/` static HTML/CSS (zero external heavy JS bundles); optimize/compress any added Evidence Lab screenshots to WebP `<100KB`. |
| **Mobile Responsiveness** | Primary Indian user base runs Android Chrome on cellular connections. | Reuse existing `css/style.css`, `.table-responsive` wrapper (`utils.js:L790`), and `.tool-article-box` responsive classes (`utils.js:L801`). Verify 375px viewport width after any layout edits. |
| **Accessibility** | Semantic headings (`H1 -> H2 -> H3`), `alt` text on Evidence Lab visuals, accessible link contrast. | Avoid skipped heading levels; maintain descriptive anchor text (never bare `"click here"`). |
| **Consent & Privacy** | Preserve Google Consent Mode v2 (`cookie-consent.js`), GPC/DNT signals, `/24` IP masking, and zero-PII GA4 parameters. | Remove premature inline GA4/AdSense from `about-us.html`; add `cookie-consent.js` to `ai-captions.html`. |
| **Security & Bot Safety** | Never disable `honeytokenTrap`, `isSafeDestinationUrl` SSRF guard, admin CSRF/session checks, or `/p/*` `X-Robots-Tag: noindex`. | Remove publicly exposed `.bak` files from `public/` (`controlroommanage.html.pre-retention.bak` etc.) and add a static-file guard rejecting `*.bak` / dotfiles. |
| **Cost & Dependencies** | No paid APIs, paid SaaS SEO tools, or unnecessary npm packages. | Zero new npm dependencies required for Task 8.1; use existing Node/Python test tooling. |

---

## 2. Master Prioritization Matrix (P0 / P1 / P2 / P3)

*(No arbitrary numeric scores are invented; items are prioritized strictly by verified evidence and dependency chain.)*

### P0 — Critical Blockers (Fix First — Site Cannot Succeed in AI Search Without These)

| ID | Recommendation | Expected Benefit | Verified Evidence | Complexity | Dependencies | Potential Risk | Success Measurement | Owner Account Required? |
|---|---|---|---|---|---|---|---|---|
| **P0-1** | **Disable Global `requireLoginForTools`** in Control Room, MongoDB `ControlRoomConfig`, & `settings.json` | Unblocks Googlebot, Bingbot, OAI-SearchBot, PerplexityBot, Claude-SearchBot & users across all **16 tools** | Live `/api/auth/status` returns `requireLoginForTools: true`; all 16 `/tools/*.html` return `302 -> /login.html` (`noindex`) | **Low** (config toggle + 1-line JSON commit) | None | Increases unauthenticated AI tool usage on `/api/dub-media` & `/api/tools/transcribe-media` (already protected by IP rate limiters in `server.js`) | `curl -I` across all 16 tools returns `200 OK`; GSC & Bing indexing coverage recovers | **Yes** (Control Room / Git push approval) |
| **P0-2** | **Delete Exposed `.bak` Files in `public/`** & add `.bak` block in `server.js` | Eliminates public `200 OK` leak of legacy admin page (`controlroommanage.html.pre-retention.bak`) & duplicate stale HTML | Live `GET /controlroommanage.html.pre-retention.bak` & `/about-us.html.bak` return `200 OK` | **Low** | None | Low (verify `.bak` files are not referenced by any script/test before deleting) | Live requests to `.bak` paths return `404` / `403` | Code commit + deploy approval |
| **P0-3** | **Fix Consent Mode v2 & GA4 Bugs** on `about-us.html` & `ai-captions.html` | Restores GDPR/ePrivacy consent compliance on `about-us.html` & enables GA4 event tracking on `ai-captions.html` | `about-us.html:L5-15` loads gtag/AdSense inline; `ai-captions.html` omits `cookie-consent.js` despite 14 `PixelCraftAnalytics` calls | **Low** | None | Low (re-run `test_cookie_consent_lifecycle.js` & `test_ga4_events.js`) | `test_cookie_consent_lifecycle.js` passes on all 46 HTML files; GA4 fires `tool_completed` on `ai-captions` | No (code only) |
| **P0-4** | **Purge Factual Contradictions & Prohibited Claims** across tool pages & docs | Eliminates trust-destroying contradictions before crawlers re-index the unlocked tools | `pdf-to-link.html` false AES-GCM/UUID claims vs `server.js:L3366`; `forensic-sanitizer.html` client-side claim vs `server.js:L3898`; `ai-dubbing.html` ONNX/99% vs Groq `server.js:L1553`; `format-converter.html` HEIC claims; `"Zero-Knowledge"` in 25 files; `"Photo Filters"`/`"Background Remover"`; 14 synthetic case studies | **Medium** (careful copy/JSON-LD audit across 16 tools & docs) | P0-1 recommended concurrently | Low (verify existing SEO validation scripts don't assert deleted strings) | 0 occurrences of `"Zero-Knowledge"`, fake case studies, or client/server mismatches; `test_privacy_compliance.js` & `verify_all_seo.py` pass | No (code; owner approval for `qr-generator` UPI scope decision) |

### P1 — High Priority (Entity Identity, Knowledge Architecture, Evidence Lab & Measurement)

| ID | Recommendation | Expected Benefit | Verified Evidence | Complexity | Dependencies | Potential Risk | Success Measurement | Owner Account Required? |
|---|---|---|---|---|---|---|---|---|
| **P1-1** | **Unify Brand Entity & `Organization` + `sameAs` Schema** (`index.html`, `about-us.html`, `contact-us.html`, `package.json`) | Resolves "PixelCraft" brand collision; enables entity reconciliation across Google, Bing, ChatGPT, and Perplexity | `index.html` lacks `Organization` & `sameAs`; `contact-us.html:L751` links to broken `https://linkedin.com/in/`; `package.json` links to 404 `PixelCraft-AI` | **Low-Medium** | Verify official social URLs before adding to `sameAs` | Do not add uncreated social URLs to `sameAs` | Valid Schema.org validator output; 0 broken social/repo links | **Partial** (owner provides verified social URLs) |
| **P1-2** | **Upgrade `/about-us.html` into Canonical Brand Knowledge Hub** | Gives AI engines one authoritative source answering who, what, how, privacy limits, and 16-tool scope | Current `about-us.html` says `15` in schema & `16` in text, lacks disambiguation box, verified creator links, and changelog | **Medium** | P0-4, P1-1 | Avoid duplicating into separate `/about-pixelcraft-ai/` URL (301 alias only if needed) | `about-us.html` passes entity audit checklist & earns citations on brand prompts | No |
| **P1-3** | **Fix Homepage Discovery, 16-Tool Footer & `ai-captions.html` GEO Depth** | Surfaces highest-demand tools (`Compressor`, `Converter`, `Resize`) above fold; completes 16-tool footer; fixes truncated metadata & 676-word thinness on `ai-captions.html` | `index.html` places Compressor/Converter/Resize at #14–#16; footer omits 5 tools; `ai-captions` title 83c, desc 187c, 676 words | **Medium** | P0-1, P0-4 | Monitor homepage scroll/CTR shifts via GA4 | All 16 tools linked in footer; `ai-captions` title $\le60\text{c}$, desc $\le158\text{c}$, word count $\ge1,500$ | No |
| **P1-4** | **Build `/evidence-lab/` (6 Core Tool Reproducible Benchmark Suites)** | Creates primary-source quantitative proof that competitors & generic AI summaries cannot replicate | 0 original reproducible test results exist anywhere in site today | **Medium-High** | P0-1, P0-4; real sample test runs | Strictly zero fabricated numbers; must document test commit SHA, date, device, and limitations | 6+ reproducible benchmark pages published, linked from tools/About/sitemap, tested in real browser/CLI | Owner runs/reviews real test verification |
| **P1-5** | **Sitemap Hygiene, `BreadcrumbList` Rollout & PWA `sw.js` Alignment** | Removes `offline.html` from sitemap; standardizes `BreadcrumbList` across all 16 tools & 15+ blogs; aligns offline claims with `sw.js` reality | `offline.html` in `sitemap.xml`; only `qr-generator.html` has `BreadcrumbList`; `sw.js` skips `/tools/` (`L31`) & 6 tools use external CDNs | **Medium** | P0-4 | Check `sw.js` cache size if precaching client tools | Sitemap clean (`42` core URLs + Evidence Lab); `BreadcrumbList` on 100% of tools/blogs | No |
| **P1-6** | **GSC, Bing AI Performance, IndexNow & GA4 Measurement Setup** | Enables first-party tracking of Google AI Overviews/AI Mode clicks, query groups, Bing AI citations/grounding queries, and AI referrals | `data/gsc/` is empty; Bing WMT unverified; GA4 needs `accounts.google.com` exclusion & AI referral regex group | **Low** (manual setup) + optional IndexNow code | P0-1 (must unblock tools first) | Account verification requires owner DNS/Google login | GSC CSVs in `data/gsc/`; Bing AI Performance active; monthly 32-query baseline recorded | **Yes** (GSC, Bing WMT, GA4 Admin) |

### P2 — Growth (Brand Authority, Video, Community & Distribution)

| ID | Recommendation | Expected Benefit | Verified Evidence | Complexity | Dependencies | Potential Risk | Success Measurement | Owner Account Required? |
|---|---|---|---|---|---|---|---|---|
| **P2-1** | **Create & Verify Official Brand Profiles** (LinkedIn Company, YouTube, X, Instagram) + Fix GitHub `README.md` | Enables GSC **Platform Properties & Property Groups** (Dec 2026) and off-site entity signals for ChatGPT/Perplexity/Gemini | 0 brand-owned social profiles verified; GitHub `README.md` lacks tool overview | **Low-Medium** | P0-1 (so shared links don't hit login wall!) | Sharing broken/login-walled links hurts trust—never launch social before P0-1 | Active verified accounts linked in `Organization.sameAs` & GSC Platform Properties | **Yes** (Owner creates/verifies all accounts) |
| **P2-2** | **Produce 8 Core YouTube Demos & Vertical Shorts/Reels** | Captures Google Video results, YouTube search, and multimodal AI Mode citations | Zero YouTube tutorials exist today | **Medium-High** | P0-1, P2-1 | Low (avoid hype/clickbait; show real DevTools/tool UI) | 8 videos live; GSC Video/Platform Property impressions & referral traffic | **Yes** |
| **P2-3** | **Genuine Reddit, Dev.to & Community Participation + `ai-captions` Blog Guide** | Builds authentic earned brand mentions & closes Blog #16 gap (`All Research (16)`) | Zero Reddit/community mentions found in search; `/blog/` has 15 posts, 0 on `ai-captions` | **Medium** | P0-1, P1-4 (Evidence Lab gives shareable original data) | High spam risk if self-promotional—strictly follow subreddit rules & disclose affiliation | Non-promotional engagement; referral sessions; brand query lift | **Yes** (Owner personal participation) |

### P3 — Optional Experiments (Low Priority — After P1/P2 Complete)

| ID | Recommendation | Expected Benefit | Verified Evidence | Complexity | Dependencies | Potential Risk | Success Measurement | Owner Account Required? |
|---|---|---|---|---|---|---|---|---|
| **P3-1** | **Evaluate Minimal `/llms.txt`** (curated doc index) | Convenience pointer for coding agents/IDEs; **zero Google/Bing AI ranking impact** | Google Search Central explicitly states `llms.txt` is unused by Google Search (`ai-optimization-guide`) | **Low** | P1-2, P1-4 | Maintenance drift if URLs change | Clean 200 text/markdown response if added | No |
| **P3-2** | **Explicit Crawler Policy Refinement (`robots.txt` + IETF AIPREF)** | Clear separation of search indexing bots (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`) vs training bots (`GPTBot`, `ClaudeBot`, `Google-Extended`) | `robots.txt` currently uses global `User-agent: *` | **Low** | Owner policy decision on AI training | Accidental syntax typo could block search bots | Verified via `robots.txt` parser test | Owner policy approval |
| **P3-3** | **PDF-to-Link Security Entropy Upgrade** (3-byte `6 hex` $\rightarrow$ $\ge16$-byte ID or optional client-side encryption) | Hardens link unguessability if tool remains active | `server.js:L3366` currently uses `crypto.randomBytes(3).toString('hex')` (~16.7M combinations) | **Low-Medium** | Regression test `/p/:id` | Breaking existing test assumptions on shortId regex | Updated unit test + accurate docs | No |

---

## 3. Sequenced Task 8.1 Implementation Roadmap

Execute Task 8.1 in **4 controlled milestones**, running existing test suites (`test_privacy_compliance.js`, `test_controlroom_v2.js`, `scripts/verify_all_seo.py`, `scripts/test_ga4_events.js`, `scripts/test_cookie_consent_lifecycle.js`, `scripts/test_route_verification_audit.py`) after each milestone:

### Milestone 8.1.1 — Emergency Unblock & Compliance Repair (P0)
1. **Owner Immediate Action + Repo Sync:** Turn OFF `requireLoginForTools` in Control Room UI (updates MongoDB `ControlRoomConfig`) AND set `{"requireLoginForTools":false}` in [`settings.json`](file:///d:/AI%20tools%20Website/settings.json). Verify `https://pixelcraftaitools.com/api/auth/status` returns `false` and all 16 `/tools/*.html` return `HTTP 200 OK`.
2. **Clean Exposed `.bak` Files:** Remove `public/controlroommanage.html.pre-retention.bak`, `public/about-us.html.bak`, `public/privacy-policy.html.pre-retention.bak`, `public/tools/advanced-decoy.html.pre-retention.bak`, `public/tools/audio-steganography.html.pre-retention.bak`; add Express static guard blocking `*.bak` / `*.pre-*`.
3. **Fix GA4 & Consent Mode v2:**
   - Remove inline `<script id="ga-script">` and `<script id="adsense-script">` from [`public/about-us.html`](file:///d:/AI%20tools%20Website/public/about-us.html#L4-L16).
   - Add `<script src="../js/cookie-consent.js"></script>` before `</body>` in [`public/tools/ai-captions.html`](file:///d:/AI%20tools%20Website/public/tools/ai-captions.html).
4. **Factual Integrity Purge:**
   - Rewrite [`public/tools/pdf-to-link.html`](file:///d:/AI%20tools%20Website/public/tools/pdf-to-link.html) prose & `FAQPage` JSON-LD to match `server.js` (24-hour unencrypted `/p/:id` temporary link, 50MB max, hourly cleanup).
   - Rewrite [`public/tools/forensic-sanitizer.html`](file:///d:/AI%20tools%20Website/public/tools/forensic-sanitizer.html) prose & JSON-LD to accurately disclose server-RAM `Sharp` + `ExifReader` processing and HMAC-SHA256 seal behavior.
   - Align [`public/tools/ai-dubbing.html`](file:///d:/AI%20tools%20Website/public/tools/ai-dubbing.html), [`public/tools/audio-steganography.html`](file:///d:/AI%20tools%20Website/public/tools/audio-steganography.html), [`public/tools/format-converter.html`](file:///d:/AI%20tools%20Website/public/tools/format-converter.html), [`public/tools/phishing-scanner.html`](file:///d:/AI%20tools%20Website/public/tools/phishing-scanner.html), and [`public/tools/advanced-decoy.html`](file:///d:/AI%20tools%20Website/public/tools/advanced-decoy.html) with actual implementation and limitations.
   - Replace `"Zero-Knowledge"` across all 25 files in `public/` with *"Client-Side Browser-Sandboxed Architecture"* (or exact server-RAM wording); remove `"Photo Filters & Enhancer"` (`index.html`), `"Background Remover"` (`manifest.json`), `"image-filters.html"` (`docs/privacy-data-inventory.md`), and all synthetic `$`/percentage case-study blocks.
   - Verify owner's intent on [`public/tools/qr-generator.html`](file:///d:/AI%20tools%20Website/public/tools/qr-generator.html) UPI tab (`case 'upi'`): either scope documentation strictly to static local `upi://pay` URI string encoding OR remove if owner prefers strictly non-payment links.

### Milestone 8.1.2 — Entity Identity, Knowledge Hub & Technical Polish (P1)
1. Fix `package.json` repository/bugs/homepage URLs (`PixelCraft-AI` $\rightarrow$ `PixelCraft_AI`).
2. Fix `public/contact-us.html:L751` broken `https://linkedin.com/in/` link to `https://www.linkedin.com/in/biradar-swapnil-a81b6734b` (and Company Page once created).
3. Upgrade [`public/about-us.html`](file:///d:/AI%20tools%20Website/public/about-us.html) into the 15-section Brand Knowledge Hub (`16 tools` consistent across prose + JSON-LD + `security-whitepaper.html`).
4. Add `Organization` + `sameAs` JSON-LD to [`public/index.html`](file:///d:/AI%20tools%20Website/public/index.html), add `BreadcrumbList` across the 15 remaining tools + blog index + 15 blog posts, and link `Person` (`Biradar Swapnil`) accurately.
5. Reorder [`public/index.html`](file:///d:/AI%20tools%20Website/public/index.html) homepage tool grid so top-demand tools (`Image Compressor`, `Format Converter`, `Smart Resize`, `QR Studio`, `AI Captions`, `Images to PDF`) appear first; add the 5 missing tools to the homepage footer.
6. Upgrade [`public/tools/ai-captions.html`](file:///d:/AI%20tools%20Website/public/tools/ai-captions.html) metadata ($\le60\text{c}$ title / $\le158\text{c}$ desc) and comprehensive guide (~1,500+ words).
7. Remove `offline.html` from [`public/sitemap.xml`](file:///d:/AI%20tools%20Website/public/sitemap.xml) and add `noindex` to `public/offline.html`; align [`public/sw.js`](file:///d:/AI%20tools%20Website/public/sw.js) / [`public/download-app.html`](file:///d:/AI%20tools%20Website/public/download-app.html) offline claims with cached assets.

### Milestone 8.1.3 — PixelCraft Evidence Lab & Companion Content (P1/P2)
1. Create `/evidence-lab/` hub + 6 reproducible benchmark reports populated **strictly with real executed test runs** (`test_date`, `commit_sha`, `sample_specs`, `os_browser`, `measured_results`, `limitations`).
2. Author 16th blog guide for `AI Captions & Transcript Studio` and update `/blog/index.html` (`All Research (16)`), linking relevant blog posts to Evidence Lab benchmarks.
3. Update root [`README.md`](file:///d:/AI%20tools%20Website/README.md) with 16-tool architecture summary and Evidence Lab links; update `sitemap.xml` with `/evidence-lab/*` and new blog URL.

### Milestone 8.1.4 — Measurement & Off-Site Authority Activation (P1/P2)
1. Deploy Milestone 8.1.1–8.1.3 via standard `main` PR / DevSecOps two-person approval gate.
2. Submit updated sitemap in Google Search Console & Bing Webmaster Tools + enable IndexNow.
3. Run first post-fix 32-query Manual AI Visibility Benchmark and publish initial YouTube tutorials & LinkedIn engineering updates.

---

## 4. Section 22 — Complete Manual Action Checklist for Website Owner

**Security Note:** Never share passwords, session cookies, `.env` values, OAuth secrets, or API tokens with any script or public document. Perform these steps personally while signed into your own accounts:

### Phase 1: Immediate Production Unblock (Do Today)
- [ ] **1. Turn OFF Global Login Wall in Control Room:** Log into `https://pixelcraftaitools.com/controlroommanage.html` (or update MongoDB `ControlRoomConfig` via Control Room UI) and switch **Require Login For Tools** to **`OFF`** (`false`). Verify by opening `https://pixelcraftaitools.com/tools/image-compressor.html` in an incognito browser window—it must load directly (`HTTP 200`), not redirect to `/login.html`.
- [ ] **2. Confirm QR Generator UPI Policy:** Decide explicitly before Task 8.1 whether `qr-generator.html` should keep its client-side static `upi://pay` string tab (with strict static-URI-only wording) or remove UPI altogether to match the non-payment URL/link policy.

### Phase 2: Search Engine & Analytics Verification
- [ ] **3. Google Search Console (`pixelcraftaitools.com`):**
  - Verify a **Domain Property** (`sc-domain:pixelcraftaitools.com`) via Cloudflare DNS TXT record.
  - Submit `https://pixelcraftaitools.com/sitemap.xml` and request re-indexing on top tools once P0 login wall is off.
  - Check **Search Console Performance $\rightarrow$ Search Generative AI** view (Dec 1, 2026 rollout) and **Export** `current/`, `previous/`, `three_months/`, and `pages/` CSVs into `data/gsc/` (for local/Control Room ingestion).
- [ ] **4. Bing Webmaster Tools & IndexNow:**
  - Verify `pixelcraftaitools.com` in [Bing Webmaster Tools](https://www.bing.com/webmasters/) (import from GSC or Cloudflare DNS).
  - Submit `sitemap.xml` and generate an IndexNow key.
  - Open **AI Performance** tab monthly to export Citations, Cited Pages, Grounding Queries, Citation Share, Intents, and Topics Portfolio.
- [ ] **5. Google Analytics 4 (`G-9EK2GY31YP`):**
  - Add `accounts.google.com` to **Unwanted Referrals** (Admin $\rightarrow$ Data Streams $\rightarrow$ Configure tag settings).
  - Create a custom **AI Assistants** channel group matching `chatgpt.com`, `perplexity.ai`, `copilot.microsoft.com`, `gemini.google.com`, `claude.ai`.
  - Mark `image_compressed`, `format_converted`, `qr_generated`, `resize_previews_generated`, `pdf_created`, and `tool_completed` as GA4 Key Events.

### Phase 3: Official Brand Profiles & Google Platform Properties (After P0-1 is Fixed!)
- [ ] **6. LinkedIn Company Page:** Create official Company Page **PixelCraft AI** (`pixelcraftaitools.com`), link your personal profile (`biradar-swapnil-a81b6734b`) as Founder, and save the exact company URL for `contact-us.html` and `Organization.sameAs`.
- [ ] **7. YouTube Channel:** Create `@PixelCraftAITools` (or `@PixelCraftAI`), upload brand `logo.jpg` & banner, add `https://pixelcraftaitools.com/` link, and verify in **Google Search Console $\rightarrow$ Platform Properties** + **Property Groups**.
- [ ] **8. X (Twitter) Handle:** Verify ownership/availability of `@PixelCraftAI` (referenced across all 45 HTML meta tags). If unavailable, pick one clean handle (e.g., `@PixelCraftTools`) and record it so Task 8.1 updates `twitter:site` across all pages.
- [ ] **9. Instagram (& Optional TikTok):** Create official brand handle matching YouTube/X, add `pixelcraftaitools.com` bio link, and verify in GSC Platform Properties.
- [ ] **10. GitHub Repo Hygiene:** Review `https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI` visibility, confirm `SECURITY.md` contact details, and review local git remote config for exposed PAT tokens (`pipeline_repo`, `render_remote` in local `.git/config`)—rotate tokens if no longer needed or use Git Credential Manager instead of embedded URL tokens.

### Phase 4: Evidence, Content & Monthly Monitoring
- [ ] **11. Run & Approve Real Evidence Lab Test Captures:** Provide or verify real self-captured sample photos/screenshots/CLI outputs (`exiftool` output, Chrome DevTools Network screenshot, real before/after compressed file outputs) so Task 8.1 publishes only 100% genuine benchmarks.
- [ ] **12. Record & Publish Initial YouTube / Shorts Demos:** Record the 8 core tool walkthroughs (no fake claims; show real browser behavior).
- [ ] **13. Genuine Community Participation:** Participate organically in relevant dev/privacy/student subreddits using your personal account (disclosing founder role where appropriate, obeying all self-promotion rules).
- [ ] **14. Monthly 32-Query AI Visibility Benchmark:** Run the 32 queries in `TASK_8_0_AI_VISIBILITY_MEASUREMENT_PLAN.md` across Google AI Overviews/Mode, ChatGPT Search, Gemini, Perplexity, and Copilot to track citation accuracy and brand disambiguation over time.
