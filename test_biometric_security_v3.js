'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ISOLATED_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcr-bio-v3-'));
process.env.PIXELCRAFT_DATA_DIR = ISOLATED_DATA_DIR;
process.env.NODE_ENV = 'test';

const telemetryStore = require('./utils/telemetryStore');
const adminSecurityStore = require('./utils/adminSecurityStore');
const telegramAlert = require('./utils/telegramAlert');

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function httpReq(port, method, urlPath, headers = {}, body = null, hostHeader = `localhost:${port}`) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = Object.assign({
      Host: hostHeader,
      Origin: `http://${hostHeader}`,
      Referer: `http://${hostHeader}/controlroommanage`,
      Connection: 'close'
    }, headers);
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, agent: false, headers: reqHeaders, timeout: 10000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout on ${method} ${urlPath}`)));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function extractCookie(headers) {
  const raw = headers['set-cookie'];
  if (!raw) return '';
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.map(s => s.split(';')[0]).join('; ');
}

async function waitForServer(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await httpReq(port, 'GET', '/api/admin/auth/methods');
      if (r.status === 200) return;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Server did not become ready');
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  for (const bin of ['google-chrome', 'chromium', 'chrome', 'msedge']) {
    const res = spawnSync(cmd, [bin], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  }
  return null;
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
      this.ws.addEventListener('message', ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      });
    });
  }
  send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }
  close() {
    if (this.ws) { try { this.ws.close(); } catch (_) {} }
  }
}

async function runSuite() {
  console.log('🔐 Starting PixelCraft Biometric Security, Telemetry & Telegram v3 Test Suite...\n');

  await check('RFC 6598 internal Render proxy hop (100.64.x.x) is skipped to extract real client IP', () => {
    const ip = telemetryStore.extractRateLimitClientIp({
      socket: { remoteAddress: '10.198.176.10' },
      headers: { 'x-forwarded-for': '152.56.7.131, 100.64.22.9, 10.192.0.5' }
    });
    assert.strictEqual(ip, '152.56.7.131');
  });

  await check('Client Hints + UA parser accurately detects Windows 11, Brave, and CPU arch', () => {
    const dev = telemetryStore.parseClientDevice({
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
      }
    }, {
      platform: 'Windows',
      platformVersion: '15.0.0',
      architecture: 'x86',
      brands: [{ brand: 'Brave', version: '131' }, { brand: 'Chromium', version: '131' }],
      timezone: 'Asia/Kolkata'
    });
    assert.strictEqual(dev.os, 'Windows 11');
    assert.strictEqual(dev.browser, 'Brave');
    assert.strictEqual(dev.browserVersion, '131');
    assert.strictEqual(dev.clientVerified, true);
    assert.ok(dev.summary.includes('Windows 11'));
    assert.ok(dev.summary.includes('Brave 131'));
  });

  await check('reverseGeocodeCoords rejects out-of-bounds coordinates safely', async () => {
    assert.strictEqual(await telemetryStore.reverseGeocodeCoords(999, 73.8), null);
    assert.strictEqual(await telemetryStore.reverseGeocodeCoords('abc', 73.8), null);
    assert.strictEqual(await telemetryStore.reverseGeocodeCoords(18.5204, 73.8567, 50), null); // skipped in test env without outbound HTTP
  });

  await check('Vault config strictly masks and strips telegramBotToken from client responses', async () => {
    const updated = await telemetryStore.updateConfig({
      adminSecurity: {
        telegramBotToken: '123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPP',
        telegramChatId: '987654321'
      }
    });
    assert.strictEqual(updated.adminSecurity.telegramBotToken, undefined);
    assert.strictEqual(updated.adminSecurity.telegramTokenStoredInVault, true);
    assert.ok(updated.adminSecurity.telegramTokenMasked.includes('••••••'));
    assert.strictEqual(updated.adminSecurity.telegramTokenMasked.includes('AABBCC'), false);

    const raw = await telemetryStore.getRawTelegramOverrides();
    assert.strictEqual(raw.botToken, '123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPP');
    assert.strictEqual(raw.chatId, '987654321');

    await telemetryStore.updateConfig({ adminSecurity: { clearTelegramOverride: true } });
    const cleared = await telemetryStore.getConfig();
    assert.strictEqual(cleared.adminSecurity.telegramTokenStoredInVault, false);
  });

  await check('Telegram diagnostics clearly explains missing token/chat ID and rejects bot usernames', async () => {
    const prevTok = process.env.TELEGRAM_BOT_TOKEN;
    const prevChat = process.env.TELEGRAM_CHAT_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    const res = await telegramAlert.testTelegramConnection({ sendTestMessage: false });
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.includes('TELEGRAM_BOT_TOKEN'));
    const detectNoTok = await telegramAlert.detectTelegramChatId({});
    assert.strictEqual(detectNoTok.ok, false);
    assert.ok(detectNoTok.error.includes('TELEGRAM_BOT_TOKEN'));
    assert.strictEqual(telegramAlert.isBotUsernameInput('MyAlertBot'), true);
    assert.strictEqual(telegramAlert.isBotUsernameInput('@MyAlertBot'), true);
    assert.strictEqual(telegramAlert.isBotUsernameInput('987654321'), false);
    if (prevTok !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevTok;
    if (prevChat !== undefined) process.env.TELEGRAM_CHAT_ID = prevChat;
  });

  await check('Passkey store saves, updates, flags cloning anomaly, and sanitizes public keys', async () => {
    const saved = await adminSecurityStore.saveNewPasskey({
      credentialId: 'cred_test_' + crypto.randomBytes(8).toString('hex'),
      publicKeyB64: Buffer.from('test-public-key').toString('base64url'),
      counter: 5,
      rpId: 'localhost',
      label: 'Test Windows Laptop',
      os: 'Windows 11',
      browser: 'Chrome 131'
    });
    const uiObj = adminSecurityStore.sanitizePasskeyForUi(saved);
    assert.strictEqual(uiObj.publicKeyB64, undefined, 'Must never expose publicKeyB64 to UI');
    assert.strictEqual(uiObj.label, 'Test Windows Laptop');

    await adminSecurityStore.flagPasskeyCloning(saved.credentialId);
    const found = await adminSecurityStore.findPasskeyByCredentialId(saved.credentialId, { rpId: 'localhost' });
    assert.strictEqual(found, null, 'Flagged/revoked credential must not be returned for authentication');
  });

  // Live Server End-to-End Integration & Headless Chrome Virtual WebAuthn Test
  const port = await getFreePort();
  const adminPassword = 'TestAdminSecret_Biometric_2026!';
  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      NODE_ENV: 'test',
      ADMIN_PASSWORD: adminPassword,
      SESSION_SECRET: 'test_session_secret_0123456789abcdef',
      PIXELCRAFT_DATA_DIR: ISOLATED_DATA_DIR,
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_CHAT_ID: ''
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const serverLogs = [];
  serverProc.stdout.on('data', d => serverLogs.push(d.toString()));
  serverProc.stderr.on('data', d => serverLogs.push(d.toString()));
  let browserProc = null;
  let browserTmpDir = null;
  let cdp = null;

  try {
    await waitForServer(port);

    await check('Live gate /api/admin/auth/methods reveals zero internals when unauthenticated', async () => {
      const r = await httpReq(port, 'GET', '/api/admin/auth/methods');
      assert.strictEqual(r.status, 200);
      const data = JSON.parse(r.body);
      assert.strictEqual(data.passkeyAvailable, false);
      assert.strictEqual(data.rpSupported, true);
      assert.strictEqual(data.rpId, 'localhost');
      assert.strictEqual(r.body.includes('publicKey'), false);
    });

    let cookie = '';
    let csrfToken = '';

    await check('Password login initializes session, registers active session, and tracks exact client hints', async () => {
      const loginRes = await httpReq(port, 'POST', '/api/admin/login', {}, {
        password: adminPassword,
        clientHints: {
          platform: 'Windows',
          platformVersion: '15.0.0',
          architecture: 'x86',
          brands: [{ brand: 'Microsoft Edge', version: '131' }],
          timezone: 'Asia/Kolkata'
        }
      });
      assert.strictEqual(loginRes.status, 200);
      const data = JSON.parse(loginRes.body);
      assert.strictEqual(data.success, true);
      assert.ok(data.csrfToken);
      assert.strictEqual(data.device.os, 'Windows 11');
      assert.strictEqual(data.device.browser, 'Edge');
      cookie = extractCookie(loginRes.headers);
      csrfToken = data.csrfToken;

      const unauthDetect = await httpReq(port, 'POST', '/api/admin/security/telegram/detect-chat', {}, {});
      assert.strictEqual(unauthDetect.status, 401, 'Unauthenticated detect-chat must fail closed 401');

      const missingTokDetect = await httpReq(port, 'POST', '/api/admin/security/telegram/detect-chat', {
        Cookie: cookie,
        'X-Admin-CSRF-Token': csrfToken
      }, { botToken: '' });
      assert.strictEqual(missingTokDetect.status, 400, 'Missing token detect-chat must return 400 with helpful hint');

      const vaultRes = await httpReq(port, 'GET', '/api/admin/security/vault', { Cookie: cookie });
      assert.strictEqual(vaultRes.status, 200);
      const vault = JSON.parse(vaultRes.body);
      assert.ok(vault.sessions.length >= 1);
      assert.strictEqual(vault.sessions[0].isCurrent, true);
      assert.ok(vault.sessions[0].deviceSummary.includes('Windows 11'));
    });

    await check('Desk Lock returns 423 DESK_LOCKED on admin APIs until unlocked via Access Key', async () => {
      const lockRes = await httpReq(port, 'POST', '/api/admin/lock', {
        Cookie: cookie,
        'X-Admin-CSRF-Token': csrfToken
      }, { reason: 'manual' });
      assert.strictEqual(lockRes.status, 200);

      const blockedRes = await httpReq(port, 'GET', '/api/admin/security/vault', { Cookie: cookie });
      assert.strictEqual(blockedRes.status, 423);
      assert.strictEqual(JSON.parse(blockedRes.body).code, 'DESK_LOCKED');

      const badUnlock = await httpReq(port, 'POST', '/api/admin/unlock/password', {
        Cookie: cookie,
        'X-Admin-CSRF-Token': csrfToken
      }, { password: 'wrong_password' });
      assert.strictEqual(badUnlock.status, 401);

      const goodUnlock = await httpReq(port, 'POST', '/api/admin/unlock/password', {
        Cookie: cookie,
        'X-Admin-CSRF-Token': csrfToken
      }, { password: adminPassword });
      assert.strictEqual(goodUnlock.status, 200);

      const okVault = await httpReq(port, 'GET', '/api/admin/security/vault', { Cookie: cookie });
      assert.strictEqual(okVault.status, 200);
    });

    await check('Session remote revocation terminates secondary session cleanly', async () => {
      const login2 = await httpReq(port, 'POST', '/api/admin/login', {}, { password: adminPassword });
      assert.strictEqual(login2.status, 200);
      const cookie2 = extractCookie(login2.headers);

      const kickRes = await httpReq(port, 'POST', '/api/admin/security/sessions/revoke-others', {
        Cookie: cookie,
        'X-Admin-CSRF-Token': csrfToken
      }, {});
      assert.strictEqual(kickRes.status, 200);
      assert.ok(JSON.parse(kickRes.body).revokedCount >= 1);

      const checkKilled = await httpReq(port, 'GET', '/api/admin/security/vault', { Cookie: cookie2 });
      assert.strictEqual(checkKilled.status, 401);
    });

    const browserExe = findBrowserExecutable();
    if (browserExe) {
      await check('Headless Chrome Virtual Fingerprint Authenticator registers passkey, locks desk, and logs in via Fingerprint on admin-gate.html', async () => {
        const debugPort = await getFreePort();
        browserTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcr-chrome-bio-'));
        browserProc = spawn(browserExe, [
          '--headless=new',
          `--remote-debugging-port=${debugPort}`,
          `--user-data-dir=${browserTmpDir}`,
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-gpu'
        ], { stdio: 'ignore' });

        let browserWsUrl = '';
        for (let i = 0; i < 40; i++) {
          try {
            const verJson = await new Promise((res, rej) => {
              http.get(`http://127.0.0.1:${debugPort}/json/version`, r => {
                let d = '';
                r.on('data', c => d += c);
                r.on('end', () => res(JSON.parse(d)));
              }).on('error', rej);
            });
            if (verJson.webSocketDebuggerUrl) { browserWsUrl = verJson.webSocketDebuggerUrl; break; }
          } catch (_) {}
          await new Promise(r => setTimeout(r, 250));
        }
        assert.ok(browserWsUrl, 'Failed to attach Chrome CDP browser target');

        cdp = new CDPClient(browserWsUrl);
        await cdp.connect();
        const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);
        await cdp.send('WebAuthn.enable', {}, sessionId);
        const authRes = await cdp.send('WebAuthn.addVirtualAuthenticator', {
          options: {
            protocol: 'ctap2',
            transport: 'internal',
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true
          }
        }, sessionId);
        assert.ok(authRes.authenticatorId, 'Virtual authenticator must attach');

        const evalJs = async (expr) => {
          const out = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
          if (out.exceptionDetails) throw new Error(JSON.stringify(out.exceptionDetails));
          return out.result ? out.result.value : undefined;
        };

        const consoleErrors = [];
        cdp.ws.addEventListener('message', ev => {
          try {
            const m = JSON.parse(ev.data);
            if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')) {
              consoleErrors.push(JSON.stringify(m.params));
            }
          } catch (_) {}
        });
        await cdp.send('Page.navigate', { url: `http://localhost:${port}/controlroommanage` }, sessionId);
        let gateReady = false;
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 200));
          gateReady = await evalJs('document.title.includes("Command Center") && Boolean(document.getElementById("admin-pass")) && typeof document.getElementById("login-btn").onclick === "function"').catch(() => false);
          if (gateReady) break;
        }
        assert.ok(gateReady, 'Gate page must finish loading | consoleErrors: ' + consoleErrors.join(' ; '));

        const gateTitle = await evalJs('document.title');
        assert.ok(gateTitle.includes('Command Center'));

        await evalJs(`(async () => {
          document.getElementById('admin-pass').value = ${JSON.stringify(adminPassword)};
          document.getElementById('login-btn').click();
        })()`);

        // Wait for reload into Mission Control Room AND controlroom.js init() completion
        let loadedDashboard = false;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 250));
          const ready = await evalJs('(() => { const b = document.querySelector(\'[data-view="security"]\'); return Boolean(b && typeof b.onclick === "function"); })()').catch(() => false);
          if (ready) { loadedDashboard = true; break; }
        }
        if (!loadedDashboard) {
          const diag = await evalJs('({ url: window.location.href, title: document.title, err: document.getElementById("error-msg")?.textContent, errDisplay: getComputedStyle(document.getElementById("error-msg")).display, btn: document.getElementById("login-btn")?.textContent, onclickType: typeof document.getElementById("login-btn")?.onclick, hint: document.getElementById("bio-hint")?.textContent, passValLen: (document.getElementById("admin-pass")?.value || "").length, hasDash: Boolean(document.getElementById("mc-shell")) })').catch(e => ({ evalErr: e.message }));
          throw new Error('Dashboard did not load: ' + JSON.stringify(diag) + ' | consoleErrors: ' + consoleErrors.join(' ; ') + ' | logs: ' + serverLogs.slice(-8).join(' | '));
        }
        assert.ok(loadedDashboard, 'Dashboard must load after login');

        // 2. Open Biometric Vault & Register Laptop Fingerprint
        await evalJs('document.querySelector(\'[data-view="security"]\').click()');
        let regBtnReady = false;
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 200));
          regBtnReady = await evalJs('Boolean(document.getElementById("pk-register-btn"))').catch(() => false);
          if (regBtnReady) break;
        }
        if (!regBtnReady) {
          const stageDiag = await evalJs('document.getElementById("mc-stage")?.innerText').catch(() => '');
          throw new Error('Biometric Vault did not render | stage: ' + stageDiag + ' | consoleErrors: ' + consoleErrors.join(' ; '));
        }
        assert.ok(regBtnReady, 'Biometric Vault view must render');

        await evalJs(`(() => {
          document.getElementById('pk-label-input').value = 'Virtual Laptop Fingerprint';
          document.getElementById('pk-register-btn').click();
        })()`);

        let passkeySaved = false;
        for (let i = 0; i < 25; i++) {
          await new Promise(r => setTimeout(r, 250));
          passkeySaved = await evalJs('document.body.innerText.includes("Virtual Laptop Fingerprint")').catch(() => false);
          if (passkeySaved) break;
        }
        assert.ok(passkeySaved, 'Registered passkey card must appear in Vault');

        // 3. Test Desk Lock & Biometric Unlock
        await evalJs('document.getElementById("desk-lock-btn").click()');
        await new Promise(r => setTimeout(r, 350));
        const lockOpen = await evalJs('document.getElementById("desk-lock-overlay").classList.contains("open")');
        assert.strictEqual(lockOpen, true, 'Desk Lock curtain must open');

        await evalJs('document.getElementById("desk-unlock-bio-cta").click()');
        let unlocked = false;
        for (let i = 0; i < 20; i++) {
          await new Promise(r => setTimeout(r, 200));
          unlocked = await evalJs('!document.getElementById("desk-lock-overlay").classList.contains("open")').catch(() => false);
          if (unlocked) break;
        }
        assert.strictEqual(unlocked, true, 'Desk Lock curtain must unlock via fingerprint');

        // 4. Logout & Log Back In Using ONLY Fingerprint on admin-gate.html
        await evalJs('document.getElementById("logout-btn").click()');
        let backOnGate = false;
        for (let i = 0; i < 25; i++) {
          await new Promise(r => setTimeout(r, 250));
          backOnGate = await evalJs('Boolean(document.getElementById("bio-login-btn")) && document.getElementById("passkey-action-wrap").style.display !== "none"').catch(() => false);
          if (backOnGate) break;
        }
        assert.ok(backOnGate, 'Gate must automatically display Unlock with Fingerprint option once passkey is registered');

        await evalJs('document.getElementById("bio-login-btn").click()');
        let reEnteredDashboard = false;
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 300));
          reEnteredDashboard = await evalJs('Boolean(document.getElementById("desk-lock-btn"))').catch(() => false);
          if (reEnteredDashboard) break;
        }
        assert.ok(reEnteredDashboard, 'Must enter Control Room Dashboard via Fingerprint Login');

        // Export the virtual hardware passkey credential before closing Tab #1 (simulates persistent TPM/device enclave)
        const { credentials: savedCreds } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: authRes.authenticatorId }, sessionId);
        assert.ok(Array.isArray(savedCreds) && savedCreds.length >= 1, 'Virtual authenticator must hold registered passkey');

        // 4b. Close tab and open /controlroommanage in a brand-new tab: MUST lock automatically!
        const evalInSession = async (sid, expr) => {
          const out = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
          if (out.exceptionDetails) throw new Error(JSON.stringify(out.exceptionDetails));
          return out.result ? out.result.value : undefined;
        };
        // First open a dummy anchor tab in same browserContext so closing Control Room tab doesn't destroy browserContext
        const keepAliveTab = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        await cdp.send('Target.closeTarget', { targetId });
        const { targetId: newTabId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId: newSid } = await cdp.send('Target.attachToTarget', { targetId: newTabId, flatten: true });
        await cdp.send('Page.enable', {}, newSid);
        await cdp.send('Runtime.enable', {}, newSid);
        await cdp.send('WebAuthn.enable', {}, newSid);
        const newAuthRes = await cdp.send('WebAuthn.addVirtualAuthenticator', {
          options: {
            protocol: 'ctap2',
            transport: 'internal',
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true
          }
        }, newSid);
        for (const cred of savedCreds) {
          await cdp.send('WebAuthn.addCredential', { authenticatorId: newAuthRes.authenticatorId, credential: cred }, newSid);
        }
        await cdp.send('Page.navigate', { url: `http://localhost:${port}/controlroommanage` }, newSid);

        let reopenedLocked = false;
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 250));
          reopenedLocked = await evalInSession(newSid, 'Boolean(document.getElementById("desk-lock-overlay")?.classList.contains("open")) && document.documentElement.classList.contains("cr-tab-locked-boot")').catch(() => false);
          if (reopenedLocked) break;
        }
        assert.strictEqual(reopenedLocked, true, 'Reopened Control Room tab after tab close MUST auto-lock immediately');

        const apiBlockedAfterClose = await evalInSession(newSid, '(async () => (await fetch("/api/admin/settings")).status)()');
        assert.strictEqual(apiBlockedAfterClose, 423, 'Server MUST enforce 423 DESK_LOCKED after tab close/reopen');

        // Unlock reopened tab via Fingerprint & verify dashboard loads
        await evalInSession(newSid, 'document.getElementById("desk-unlock-bio-cta").click()');
        let reopenedUnlocked = false;
        for (let i = 0; i < 25; i++) {
          await new Promise(r => setTimeout(r, 250));
          reopenedUnlocked = await evalInSession(newSid, '!document.getElementById("desk-lock-overlay").classList.contains("open") && !document.documentElement.classList.contains("cr-tab-locked-boot") && Boolean(document.querySelector(".kpi-card"))').catch(() => false);
          if (reopenedUnlocked) break;
        }
        assert.strictEqual(reopenedUnlocked, true, 'Fingerprint unlock on reopened tab must restore dashboard cleanly');

        // 5. Verify Panic Freeze disables passkey login cleanly
        const panicOut = await evalInSession(newSid, `(async () => {
          const csrf = await fetch('/api/admin/csrf-token').then(r => r.json());
          const r = await fetch('/api/admin/security/panic-freeze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-CSRF-Token': csrf.csrfToken },
            body: JSON.stringify({ freeze: true, kickOtherSessions: false })
          });
          return r.json();
        })()`);
        assert.strictEqual(panicOut.panicFrozen, true);

        try { await cdp.send('Target.closeTarget', { targetId: keepAliveTab.targetId }); } catch (_) {}

        const methodsFrozen = await httpReq(port, 'GET', '/api/admin/auth/methods');
        assert.strictEqual(JSON.parse(methodsFrozen.body).passkeyAvailable, false, 'Panic freeze must disable passkeyAvailable');
        assert.strictEqual(JSON.parse(methodsFrozen.body).panicFrozen, true);
      });
    } else {
      console.log('  ⚠️ [SKIP] Chrome/Edge executable not found; skipped CDP Virtual Authenticator browser test.');
    }
  } finally {
    if (cdp) cdp.close();
    if (browserProc) { try { browserProc.kill(); } catch (_) {} }
    if (serverProc) { try { serverProc.kill(); } catch (_) {} }
    if (browserTmpDir) { try { fs.rmSync(browserTmpDir, { recursive: true, force: true }); } catch (_) {} }
    try { fs.rmSync(ISOLATED_DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\n📊 Biometric Security v3 Summary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

runSuite();
