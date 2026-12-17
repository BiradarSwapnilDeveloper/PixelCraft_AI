# PIXELCRAFT AI — P3 TASK 10 BATCH 4B.2: NEXT PHASE ROADMAP (BATCH 4B.3 ONWARD)

**Report File:** `TASK_10_4B_2_NEXT_PHASE_ROADMAP.md`  
**Date:** December 15, 2026  
**Prerequisite State:** Local Batch 4B.2 implementation verified and awaiting user review/approval before any staging, commit, deployment, or Batch 4B.3 work begins.

---

## 1. Immediate Next Gate: Batch 4B.2 User Review & Optional Release

Before starting Batch 4B.3, review the `42` modified tracked files and `test_task10_batch4b2_full_seo_geo.js` locally (`git status --short`), decide whether to deploy Batch 4B.2 first (so Googlebot and Bing can re-crawl the updated Homepage `18/18` blog links, Tier-1 tool guides, and `ai-dubbing.html` / `mastering-lossless...` improvements), and approve the next batch explicitly.

---

## 2. Batch 4B.3 — GEO, Topical Authority & Brand Entity Strengthening *(Do Not Start Until Approved)*

1. Expand bidirectional contextual navigation cleanly across any remaining tool-to-tool and tool-to-blog pairs where natural workflows warrant deeper handoffs (`ai-captions <-> smart-resize <-> ai-dubbing`, `qr-generator <-> phishing-scanner <-> pdf-to-link`, `exif-viewer <-> forensic-sanitizer <-> digital-fingerprint-wiper`).
2. Formalize and verify a complete **Topic-Cluster & Content Relationship Map** covering the 4 core content clusters (`Exam/Document Prep`, `Web Image & Creator Media`, `Metadata & Digital Forensics`, `Link Phishing & Cryptography`).
3. Standardize client-side vs. server-assisted privacy comparisons consistently across any remaining landing FAQ sections without duplicating thin boilerplate.
4. Review and refine original SVG architecture diagrams (`aspect-ratio`, contrast in light & dark themes, mobile legibility, descriptive `<figcaption>`).
5. Audit `Organization` and `WebSite` schema across all `45` indexable URLs and verify `sameAs` links solely against confirmed official brand/repository URLs (`https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI` plus any user-confirmed public profiles).
6. Review answer-first summaries on secondary pages (`download-app.html`, `contact-us.html`, `privacy-policy.html`, `disclaimer.html`) and verify external standards citations resolve `HTTP 200` without dead links.
7. Reassess keyword cannibalization (`C1–C7`) after Batch 4B.2 changes across titles, H1s, and meta descriptions.
8. Audit extractability readiness specifically for Google AI Overviews, Google AI Mode, ChatGPT Search, Gemini, Perplexity, and Bing Copilot — zero fabricated citations or synthetic brand claims.

---

## 3. Batch 4B.4 — Technical SEO, Live Indexing & Measurement *(After Batch 4B.3)*

1. Inspect live sitemap crawl status across all `45` (or current) canonical URLs after Batch 4B.2 + 4B.3 deployment.
2. Refresh Google Search Console (`sc-domain:pixelcraftaitools.com`) coverage and export verified CSV snapshots to `data/gsc/`: track movement from the `Dec 11–14` baseline (`4` indexed, `38` `Discovered - currently not indexed`, `1` `Crawled - currently not indexed` `ai-dubbing.html`, `38` impr / `0` clicks `mastering-lossless...`).
3. Verify Bing Webmaster Tools property verification (`BING_SITE_VERIFICATION`) and configure IndexNow (`INDEXNOW_ENABLED` / `INDEXNOW_KEY`) only after owner credentials and Render environment variables are configured — never submit fake or mass indexing bursts.
4. Execute and log clean logged-out runs of all **24 AI Visibility Benchmark prompts (`Group A–C`)** across Google AI Overviews/AI Mode, ChatGPT Search, Gemini, Perplexity, and Bing Copilot, separating branded vs. non-branded and India vs. global results against the `Dec 14` historical baseline.
5. Prioritize follow-up CTR title/description refinements and high-value guide upgrades based strictly on measured GSC impressions/CTR gaps.

---

## 4. Batch 4C — White-Hat Organic Authority Acquisition *(After Batch 4B.4)*

Focus exclusively on genuine recognition built on real utility and research:
- Publish reproducible demonstrations and specimen guides (e.g., exam-form dimension/byte troubleshooting, verified codec comparison specimens, original security research notes).
- Legitimate developer & open-source community engagement (`GitHub`, technical communities), curated legitimate tool directories, and educational/editorial outreach where relevant.
- **Strictly prohibited:** buying spam backlinks, fabricating brand mentions, automated fake reviews/comments, or mass low-quality directory submissions.

---

## 5. Parallel Infrastructure Track — P3 Task 10 Batch 5: Scalability & Capacity *(After SEO/GEO Stabilization)*

Per `TASK_10_5_BATCH5_SCALABILITY_AND_CAPACITY_AUDIT.md`, execute an isolated **Batch 5A** backend engineering audit & implementation plan before high-traffic scaling *(never mix risky server changes into SEO content releases)*:
- Non-blocking `resolveIpGeo` lookup so requests do not stall on external GeoIP HTTP calls.
- Express compression & response HTTP header hygiene (compatible with Cloudflare caching).
- Bounded rate-limit map cleanup to prevent slow unbounded memory growth.
- Evidence-based MongoDB connection pooling and targeted index coverage.
- Increased PDF share-ID entropy and safe telemetry write batching (replacing 15s unbatched heartbeat churn) + retention bounds.
- Sharp & FFmpeg concurrency queuing/memory controls to protect RAM under concurrent load.
- Automated MongoDB backup strategy and isolated load testing toward capacity milestones (treating `500,000` daily visits as a long-term preparation goal, not a demonstrated current capacity).
