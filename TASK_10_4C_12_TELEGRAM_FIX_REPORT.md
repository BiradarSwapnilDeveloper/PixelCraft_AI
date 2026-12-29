# PIXELCRAFT AI — TASK 4C.12: TELEGRAM INTEGRATION BUG FIX REPORT

**Date:** December 22, 2026  
**Repository:** `BiradarSwapnilDeveloper/PixelCraft_AI` (`d:\AI tools Website`)  
**Base `HEAD`:** `943f0ba759e4d64b7db042d61246b6e5c543d4c3`  
**Scope:** **Telegram-only fix in Release B** — Zero edits to Control Room UI, biometric auth, `controlRoomRouter.js`, `server.js`, `telemetryStore.js`, Batch 4C.7 files, or prior reports. Zero staging, commits, pushes, or deployments.

---

## 1. Root Cause

In `utils/telegramAlert.js:27-55`, `resolveTelegramCredentials(override)` originally gated overrides behind:

```js
if (overrideToken && overrideChatId) {
  return { token: overrideToken, chatId: overrideChatId, source: 'override' };
}
```

Whenever a caller passed a **new `botToken` with a blank `chatId`** — notably the new Release B `detectTelegramChatId({ botToken })` flow and token-only `testTelegramConnection({ botToken, chatId: '' })` — `overrideToken` was **silently discarded**:
- If Vault or `.env`/Render already had a token, `getMe`/`getUpdates` silently queried the **old** bot token.
- If Vault and `.env`/Render were empty, `detectTelegramChatId()` failed immediately with `Missing TELEGRAM_BOT_TOKEN`.

Two companion hardening gaps were also identified in `utils/telegramAlert.js`:
1. No `@BotFather` bot-token format validation before calling `api.telegram.org`.
2. Raw error strings (`err.message` / `description`) and `lastTelegramResult.botUsername` were not protected against leaking `/bot<token>/` URLs or allowing unsaved override probes to overwrite active bot status.

---

## 2. Exact Files Modified / Added

| File | Action | Purpose |
|---|---|---|
| `utils/telegramAlert.js` | **Modified** (only source file touched) | Fixed `resolveTelegramCredentials()`, added `isValidBotTokenFormat()` & `redactTelegramSecret()`, guarded `lastTelegramResult` during override probes, validated format before network calls |
| `test_telegram_override_fix.js` | **Added** (new standalone regression test) | 6 mocked zero-network tests covering token-only overrides, Vault/Env isolation, invalid/missing tokens, secret redaction, and existing automated alerts |

*(No other files modified; `server.js`, `utils/controlRoomRouter.js`, `utils/telemetryStore.js`, `views/admin-dashboard.html`, `views/controlroom/*`, `test_biometric_security_v3.js`, all `9` Batch 4C.7 files, `data/telemetry_fallback.json`, and all prior `TASK_*.md` reports remain completely untouched.)*

### Summary of Exact Changes in `utils/telegramAlert.js`
1. **Added `TELEGRAM_BOT_TOKEN_PATTERN = /^\d{5,15}:[A-Za-z0-9_-]{20,128}$/`** and `isValidBotTokenFormat(val)` (`cleanCredential` applied).
2. **Added `redactTelegramSecret(text, token)`** — strips both exact token substrings and `/bot\d{5,15}:[A-Za-z0-9_-]{10,}/g` before returning errors or logging `console.error`.
3. **Fixed `resolveTelegramCredentials(override = {})`:**
   - Both `overrideToken` + `overrideChatId` → uses both (`source: 'override'`).
   - **`overrideToken` only (blank `chatId`)** → returns `{ token: overrideToken, chatId: '', source: 'override', hasOverrideToken: true, hasOverrideChatId: false }` — **never** falls back to Vault/Env token or old Vault `chatId`.
   - `overrideChatId` only (blank `botToken`) → keeps saved Vault/Env token with supplied `chatId` (`source: 'override+vault' | 'override+env' | 'override'`).
   - Neither supplied (all existing automated alerts & `getTelegramStatus()`) → **unchanged** Vault → `.env`/Render fallback (`source: 'vault' | 'vault+env' | 'env' | 'missing'`).
4. **Validated token format before any HTTP call** in `sendTelegramAlertDetailed()`, `testTelegramConnection()`, and `detectTelegramChatId()` (returning `step: 'tokenFormat'`, `ok: false`).
5. **Protected `lastTelegramResult` during override probes:** `hasOverrideToken` probes no longer overwrite the active bot's `lastTelegramResult` / `botUsername` status.
6. **Redacted errors across all API catch/failure branches** and exported `resolveTelegramCredentials`, `isValidBotTokenFormat`, and `redactTelegramSecret`.

---

## 3. Test Results *(Actual Executed Outputs)*

| Suite | Result | Details |
|---|---|---|
| `node test_telegram_override_fix.js` | **PASS (`6/6`, `E_TG=0`)** | New token + blank Chat ID (empty Vault/Env); New token + existing Vault/Env (never falls back; `testTelegramConnection` stops at `step: 'chatId'` without pinging old chat); New token + supplied Chat ID (`GET:NEW`, `POST:NEW`); Missing & invalid tokens fail safely at `tokenFormat`/`credentials` with `0` HTTP calls; Raw token redacted (`[REDACTED]`) & active `botUsername` preserved; Existing Vault/Env automated alerts + `sendTelegramRuleAlert` + `overrideChatId`-only intact |
| `node test_admin_hardening.js` | **PASS (`7/7`, `E_ADM=0`)** | Admin auth/CSRF/rate-limit/containment untouched |
| `node test_controlroom_v2.js` | **PASS (`15/15`, `E_CR2=0`)** | All Control Room integration & diagnostics endpoints passing |
| `node test_biometric_security_v3.js` | **FAIL (`10/11`, `E_BIO=1`)** | **All `10` unit, Telegram masking, Telegram diagnostics, auth, Desk Lock, and session-revocation tests PASSED.** Test #11 (`Headless Chrome Virtual Fingerprint Authenticator`) failed at `L435` (`Gate page must finish loading`, `0` console errors; prior run failed `L468` `Biometric Vault did not render`) — **unrelated Control Room UI / headless Chrome issue, out of scope for this Telegram-only fix** |
| `git diff --check -- utils/telegramAlert.js` | **PASS (`E_DIFFCHK=0`)** | Zero whitespace/conflict defects (`LF→CRLF` advisory only) |

---

## 4. Remaining Risks & Release B Status

1. **Telegram Fix Status:** **PASS** — Root cause resolved, secret redaction hardened, and existing alerts preserved with `6/6` targeted regression tests passing.
2. **Pre-Existing Release B Blocker (Unresolved, Out of Scope Here):** `test_biometric_security_v3.js` test #11 (`Headless Chrome Virtual Fingerprint Authenticator`) still fails intermittently on gate/Biometric Vault render timing (`L435` / `L468`). Release B should remain on **HOLD** until that UI/test issue is investigated and passing.
3. **Minor Router Observation (Untouched per Scope):** `utils/controlRoomRouter.js:704` appends `err.message` inside its outer `catch`; because `telegramAlert.js` now catches and redacts all internal/Axios errors, normal failures won't throw raw tokens there.
4. **Live Telegram API Note:** All verification in `test_telegram_override_fix.js` used mocked Axios (zero real tokens read, zero real Telegram messages dispatched). Confirm live `Auto-Detect Chat ID` once in Control Room after Release B is eventually deployed.
5. **Working-Tree Separation:** Both the `9` Batch 4C.7 SEO/GEO files and the `8` Release B files (+ new `test_telegram_override_fix.js`) remain uncommitted (`STAGED=0`).

**STOPPED — Waiting for owner review and approval.**
