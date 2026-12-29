# PIXELCRAFT AI — TASK 10 BATCH 4C.1: INDEXNOW & BING VERIFICATION STATUS

**Audit Date:** December 21, 2026  
**Overall Status:** **`INDEXNOW_NOT_CONFIGURED`** *(code-ready & fail-closed; awaiting owner Render env-var setup)*

---

## 1. Verified Readiness Matrix

| Layer | Check | Observed Status | Evidence |
|---|---|---|---|
| **Code Plumbing** | `utils/indexNow.js` | **Ready (Fail-Closed)** | Implements `getIndexNowConfig()`, constant-time `matchesIndexNowKeyFile()`, `filterCanonicalIndexableUrls()` (`max 100`, rejects non-canonical/query/auth/noindex routes), and `createIndexNowSubmitter()` (`10-min` per-URL cooldown, `8s` abort timeout) |
| **Bing Ownership File** | `GET https://pixelcraftaitools.com/BingSiteAuth.xml` | **`HTTP 404`** | Optional — ownership is **already verified** in Bing Webmaster via GSC Import (`forbusinessuse205@gmail.com`) |
| **Local `.env` Presence** | `BING_SITE_VERIFICATION` | `false` (unset) | Boolean-only check; zero values read |
| **Local `.env` Presence** | `INDEXNOW_ENABLED` | `false` (unset) | Boolean-only check |
| **Local `.env` Presence** | `INDEXNOW_KEY` | `false` (unset) | Boolean-only check |
| **Bing Webmaster UI** | `https://www.bing.com/webmasters/indexnow` | **Onboarding `"Get Started"`** | Read-only visit confirmed no API key active, zero submissions recorded; internal coverage/list APIs returned `404` |
| **Admin API Security** | `GET /api/admin/seo/indexnow-status`, `POST /api/admin/seo/indexnow` | Protected (`requireAdminSession`) + `503` when disabled | No submissions executed in Batch 4C.1 |

*(Zero secrets generated, printed, stored, or committed.)*

---

## 2. Exact Owner Activation Checklist (When Ready)

1. **Generate a 32-char hex key locally** (never paste the key into chat or Git):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
   ```
2. **Add to Render Environment Variables** (do **not** commit to `.env.example` or Git):
   - `INDEXNOW_ENABLED=true`
   - `INDEXNOW_KEY=<your-32-char-hex-key>`
   - *(Optional)* `BING_SITE_VERIFICATION=<token>` if you ever want XML verification alongside GSC import.
3. **Redeploy / Restart Render** and verify:
   - `GET https://pixelcraftaitools.com/<INDEXNOW_KEY>.txt` returns `HTTP 200` (`text/plain`) containing exactly the key.
   - Control Room authenticated `GET /api/admin/seo/indexnow-status` reports `enabled: true`.
4. **Submit Canonical Updates Only:** Trigger `POST /api/admin/seo/indexnow` with changed canonical URLs (up to `100` per batch; e.g., the `45` URLs in `sitemap.xml`). Note: IndexNow accelerates crawler discovery across Bing/Yandex/DuckDuckGo partners and **does not guarantee indexing or rankings**.
