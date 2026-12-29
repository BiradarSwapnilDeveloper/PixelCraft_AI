# PIXELCRAFT AI — BATCH 4C.4: ENTITY & BRAND CONSISTENCY REPORT

**Audit Date:** December 21, 2026  
**Scope:** Local disk audit of core pages (`index.html`, `about-us.html`, `contact-us.html`, `security-whitepaper.html`, `data-practices.html`, `download-app.html`, `privacy-policy.html`), all `16` tool HTML files, all `18` blog HTML files, `sitemap.xml`, `robots.txt`, and public GitHub REST API repository metadata.

---

## 1. Core Brand Identity Audit Matrix

| Entity Attribute | `index.html` | `about-us.html` | `contact-us.html` | Public GitHub Repo (`PixelCraft_AI`) | Status |
|---|---|---|---|---|---|
| **Brand Name** | `PixelCraft AI` (`og:site_name`, `Organization.name`) | `PixelCraft AI` | `PixelCraft AI` | `BiradarSwapnilDeveloper/PixelCraft_AI` | **Consistent** |
| **Alternate Names (`WebSite`)** | `["PixelCraft", "PixelCraft AI Tools"]` | *(N/A)* | *(N/A)* | *(N/A)* | **Consistent** |
| **Primary URL** | `https://pixelcraftaitools.com/` | Self-canonical | Self-canonical | **`homepage: ""` (EMPTY)** | **Minor Gap on GitHub** |
| **Description** | Consistent privacy-first `16`-tool copy | Consistent | Consistent | **`description: ""` (EMPTY)** | **Minor Gap on GitHub** |
| **Topics / Categories** | Navigation & ItemList (`16` tools) | Consistent | Consistent | **`topics: []` (EMPTY)** | **Minor Gap on GitHub** |
| **Logo URL** | `https://pixelcraftaitools.com/logo.png?v=6` | `https://pixelcraftaitools.com/logo.png?v=6` | `https://pixelcraftaitools.com/logo.png?v=6` | *(Avatar of personal account)* | **Consistent** |
| **Organization `sameAs`** | `["https://github.com/BiradarSwapnilDeveloper/PixelCraft_AI"]` | Same | Same | Self | **Verified Only (No Fake Links)** |
| **Founder Attribution** | `Biradar Swapnil` (`@id: ...#founder-biradar-swapnil`, GitHub + LinkedIn `sameAs`) | Same | Same | `BiradarSwapnilDeveloper` | **Consistent** |
| **Public Contact Email** | `support.pixelcraft205@gmail.com` | Same | Same | *(Not listed)* | **Consistent** |
| **`twitter:site`** | Empty / omitted (no verified handle) | Empty / omitted | Empty / omitted | *(None)* | **Clean (No Unverified Handles)** |
| **License / Source Claim** | Proprietary web platform (not claimed as OSS) | Consistent | Consistent | `LICENSE`: *"All Rights Reserved"* (`NOASSERTION`) | **Consistent** *(blocks OSS lists)* |

---

## 2. All 16 Tools & 18 Blogs Schema Consistency Check (`audit_brand_entity.js`)

| Check | Result | Exact Observation |
|---|---|---|
| **Sitemap count** | **PASS** | `45` canonical URLs (`1` home + `16` tools + `1` blog index + `18` blogs + `9` info/trust pages) |
| **Self-canonical across 34 tool+blog pages** | **PASS** | `BAD_CANONICALS: []` (`34/34` exact `https://pixelcraftaitools.com/...` match) |
| **Accidental `noindex` across 34 tool+blog pages** | **PASS** | `NOINDEX_IN_TOOLS_BLOGS: []` (`0/34`) |
| **Tool `author` references (`16/16`)** | **PASS** | All `16/16` reference `https://pixelcraftaitools.com/#organization` |
| **Blog `author` attribution (`18/18`)** | **PASS (Preserved)** | All `18/18` use `Organization` editorial teams (e.g., `PixelCraft AI Security Research Team`: `10`, `Media Engineering Team`: `2`, `Speech & Audio Research Team`: `1`, `Design Engineering Team`: `1`, `Document Engineering Team`: `1`, `Cryptography Lab`: `1`, `Media Security Team`: `1`, `Security & Cryptography Research Team`: `1`). Preserved per prompt instruction: *"Preserve Organization authorship on blogs unless separately approved."* |
| **Fake `sameAs` / unverified `twitter:site`** | **PASS** | `0` unverified `sameAs` entries; `0` `twitter:site` tags across all checked pages |
| **Trust pages without embedded `Organization` node** | **Low-priority info** | `security-whitepaper.html`, `data-practices.html`, `download-app.html`, `privacy-policy.html` omit inline `Organization` JSON-LD (not required; optional future `@id` reference polish) |

---

## 3. Highest-Leverage Entity Fixes (Owner Action Required — Not Modified Automatically)

1. **GitHub Repository Metadata (Zero-Code, 2-Minute Owner Win):**
   - Set **Description:** `PixelCraft AI — 16 free browser-first image, PDF, QR code, AI media, and privacy utility tools (11 client-side, 4 server-assisted, 1 hybrid).`
   - Set **Website:** `https://pixelcraftaitools.com/`
   - Set **Topics:** `image-compression`, `image-converter`, `pdf-tools`, `qr-code-generator`, `exif-viewer`, `privacy-tools`, `steganography`, `ai-captions`, `web-utilities`
2. **Name Collision Monitoring (`PixelCraft`):** Earlier Dec 16 benchmark noted namesake domains (`pixelcrafttools.com`, `pixelcraft-ai.com`, `pixcraftai.com`). Maintaining exact brand string `PixelCraft AI` + domain `pixelcraftaitools.com` + verified `sameAs` GitHub repository across all external submission drafts (`AlternativeTo`, `SaaSHub`, `Product Hunt`, `Show HN`, `DEV.to`) reinforces entity disambiguation cleanly without fake claims.
3. **No Award / Traffic / Endorsement Claims:** All submission drafts and schema nodes contain zero fabricated awards, certifications, user counts, funding claims, or AI-recommendation claims.
