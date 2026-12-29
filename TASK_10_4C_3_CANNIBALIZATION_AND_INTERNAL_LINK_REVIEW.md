# PIXELCRAFT AI — TASK 10 BATCH 4C.3: CANNIBALIZATION & INTERNAL LINK REVIEW

**Review Date:** December 21, 2026  
**GSC Window:** `2026-10-08` to `2026-12-19` (`14/16` tools & `17/18` blogs live indexed as of `12/21 PM`)

---

## 1. Six Key Tool-vs-Blog Clusters Reviewed

| Cluster | Tool Page | Companion Blog(s) | Empirical GSC Separation | Verdict |
|---|---|---|---|---|
| **1. AI Dubbing** | `ai-dubbing.html` (`1/24`, Post-4B `31.3`) | `ai-voice-dubbing-and-speech-translation.html` (`0/2`, `10.0`) | **`8/8` visible commercial queries** (`speech to speech dubbing`, `multi-provider ai dubbing`, `speechify ai dubbing`) land on the **tool** | **Healthy** (monitor `Jan 4`) |
| **2. QR Studio** | `qr-generator.html` (`0/13`, dorks only) | `qr-code-security-quishing-and-malicious-redirects.html` (`0/46`, `8.6`) | Blog owns Quishing/ISO 18004 security and links to tool in top callout; `0` generator cannibalization | **Healthy** |
| **3. Image Compression** | `image-compressor.html` (`0/20`, **28d pos `4.0`**) | `mastering-lossless-image-compression-for-web.html` (`0/38`, 28d `46.9`) | `23/23` visible `lossless` codec queries land on blog; tool owns transactional KB reduction (`pos 4.0`) + Quick Summary hands off directly | **Healthy** |
| **4. PRNU / Sensor Privacy** | `digital-fingerprint-wiper.html` (`0/14`, `6/7` `.onrender` dorks) | `what-is-prnu-sensor-fingerprinting.html` (`0/32`, `0/8` GenAI Beta) | `prnu`, `prnu fingerprint`, `prnu analysis` (`pos 6–9`) → blog (now has top Quick Answer → wiper!); `scrub sensor online` (`pos 3.0`) → wiper tool | **Healthy** |
| **5. Images to PDF** | `images-to-pdf.html` (`Discovered`) | `compiling-scanned-images-to-pdf-documents.html` (`Unknown`, req `12/21`) | Tool handles browser compilation; blog handles DPI/ISO 216/flattening education | **Healthy** *(awaiting index)* |
| **6. PDF to Link & Security** | `pdf-to-link.html` (`Discovered`) | `securing-pdfs-redaction-metadata-stripping-and-encryption.html` (`0/7`, `#3` India) | Tool owns temporary `50MB / 24h` link sharing; blog owns redaction vs black boxes & reconstruction FAQ | **Healthy** |

*(Zero blogs deleted, merged, or redirected.)*

## 2. Internal Link Discovery Proof from GSC URL Inspection (`12/21 PM`)
Google URL Inspection explicitly confirmed **`browser-side-vs-server-side-file-processing.html`** and **`/`** acted as live referring discovery pages for both **`images-to-pdf.html`** and **`pdf-to-link.html`**, upgrading them from `URL unknown to Google` → `Discovered - currently not indexed`! Every tool retains `>=2` tool-to-tool and `>=3` blog-to-tool contextual links; every blog retains `>=2` tool-to-blog and `>=2` blog-to-blog contextual links (`verified by test_task10_batch4b3_geo_authority.js`). No artificial link churn added in Batch 4C.3.
