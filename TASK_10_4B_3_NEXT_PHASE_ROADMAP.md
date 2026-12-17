# PIXELCRAFT AI — NEXT PHASE ROADMAP (BATCH 4B.4 & PRE-RELEASE HOLD GATE)

**Report File:** `TASK_10_4B_3_NEXT_PHASE_ROADMAP.md`  
**Current Milestone:** Batch 4B.3 Local Implementation & Audit Complete (Pending Review & Approval)  
**Next Phases:** Pre-Release HOLD Cleanup Gate (Deferred D1–D11) -> Commit & Production Deployment -> **Batch 4B.4 Live Indexing, Bing & AI Benchmark Execution**.

---

## Phase 1: Mandatory Pre-Release HOLD Cleanup Gate (`D1–D11` from Batch 4B.2 Review)

Before staging, committing, or deploying any Batch 4B.2 + 4B.3 code to `origin main`, explicitly authorize and resolve the **11 deferred HOLD items** recorded in `TASK_10_4B_3_DEFERRED_ISSUES.md`:

1. **Fix Factual Residue (`D1, D2, D3, D4, D5, D7, D8`):**
   - Remove remaining `SSIM rating`, LaTeX/tab escape residue, `"Enterprise"`, `"Instant (< 1 sec)"`, `"multi-gigabyte"`, `A5`, `"up to Q95"`, `"Unlimited"`, `EXIF/IPTC`, `"strictly a diagnostic reader" / "Read-only"`, `"5-cluster" / K=5`, and legacy `about-us.html` / `security-whitepaper.html` card text drift cleanly.
2. **Fix Light-Mode WCAG Contrast Breakage (`D6`):**
   - Replace hardcoded `#e2e8f0`, `#cbd5e1`, `#94a3b8` text colors inside `blog/mastering-lossless-image-compression-for-web.html` (`L363–374`) and `blog/color-palette-extraction-and-design-systems.html` (`L349–350`) with high-contrast CSS variables (`var(--text-heading)` / `var(--text-body)`).
3. **Sync Sitemap Timestamps (`D10`):**
   - Update `<lastmod>` on the 3 Batch 3B blog entries inside `public/sitemap.xml` (`L19–21`) to match actual modified content dates honestly.
4. **Fix `test_task9_batch2_reliability.js` Keep-Alive Flake (`D11`):**
   - Add `agent: false` and `Connection: 'close'` inside `httpRequest()` (`L48`) in `test_task9_batch2_reliability.js` and verify `17 passed, 0 failed` deterministically.
5. *(Optional Dedicated Visual Batch `D9`)*: Approve upgrading the `18` blog inline SVGs per the mobile-responsive specification table in `TASK_10_4B_3_TOPICAL_AUTHORITY_AND_INTERNAL_LINK_MAP.md` §4 (`800×420` or adaptive CSS mobile stack so labels remain `>= 14px` effective height at `390px` viewport).

---

## Phase 2: Staging, Commit & Production Deployment (Only Upon User Approval)

1. Run complete pre-commit verification across all Node & Python suites + `git diff --check`.
2. Explicitly exclude `data/telemetry_fallback.json`, all `TASK_*.md` reports, and all `PixelCraft_AI_Kick_To_Tech_*` drafts.
3. Stage only approved application, SEO, and regression test files -> commit -> push to `origin main` -> verify GitHub Actions + Render production live status (`https://pixelcraftaitools.com/`, `/api/health`, 45-URL sitemap, public cache headers).

---

## Phase 3: Batch 4B.4 — Live Indexing, Bing & AI Visibility Measurement Plan

Once the combined P3 release is live in production, execute **Batch 4B.4**:

1. **Google Search Console Refresh (`sc-domain:pixelcraftaitools.com`):**
   - Submit updated `https://pixelcraftaitools.com/sitemap.xml` (`45` URLs).
   - Request indexing on `Crawled - currently not indexed` (`tools/ai-dubbing.html`) and all 6 Tier-1 tools + `tools/ai-captions.html`.
   - Export real CSV snapshots into `data/gsc/` and measure `14d` / `28d` deltas vs the `Dec 12, 2026` baseline (`34` clicks, `220` impressions, `15.5%` CTR, `4` indexed URLs, `0c/38i` on `mastering-lossless...`).
2. **Bing Webmaster Tools & IndexNow Activation:**
   - Complete owner login to Bing Webmaster Tools (`BING_LOGIN_REQUIRED` currently blocking).
   - Import GSC site verification or configure `BING_SITE_VERIFICATION`, set `INDEXNOW_ENABLED=true` & `INDEXNOW_KEY` on Render production, and trigger `/api/admin/seo/indexnow` after deployment.
   - Record Bing clicks, impressions, indexed URLs, and Copilot grounding citations honestly once active.
3. **Execute the 24-Prompt AI Visibility Benchmark:**
   - Run all `24` prompts (Group A `1–6`, Group B `7–22`, Group C `23–24`) in clean logged-out browser sessions across **Google AI Overviews / AI Mode**, **ChatGPT Search**, **Google Gemini**, **Perplexity**, and **Bing Copilot**.
   - Log exact test date, platform, brand disambiguation (`Y/N`), exact cited URL, factual accuracy (`Accurate / Partial / Hallucinated`), and primary competitors without extrapolating single prompts.
4. **Live Mobile Chrome & Contrast Audit:**
   - Capture live mobile (`390×844`) & desktop (`1280×800`) screenshots across all `16` tools, `data-practices.html`, and representative light/dark blog pages verifying zero horizontal overflow, clean typography contrast, and interactive tool functionality.
