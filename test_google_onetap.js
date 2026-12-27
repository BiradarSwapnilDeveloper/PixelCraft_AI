'use strict';

const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const passport = require('passport');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const googleOneTap = require('./utils/googleOneTap');

const ROOT_DIR = __dirname;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signTestJwt(headerObj, payloadObj, privateKey) {
  const h = base64UrlEncode(JSON.stringify(headerObj));
  const p = base64UrlEncode(JSON.stringify(payloadObj));
  const signingInput = `${h}.${p}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey);
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function rawRequest(port, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: Object.assign({ Connection: 'close' }, headers),
        timeout: 10000
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout on ${method} ${reqPath}`)));
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await rawRequest(port, 'GET', '/api/health', { Host: '127.0.0.1' });
      if (res.status === 200) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not become healthy in time');
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function launchChrome(userDataDir) {
  const bin = findChromeBinary();
  if (!bin) return null;

  const port = await getFreePort();
  const proc = spawn(
    bin,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1280,800',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let wsUrl = null;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await rawRequest(port, 'GET', '/json/version');
      if (r.status === 200) {
        wsUrl = JSON.parse(r.body).webSocketDebuggerUrl;
        if (wsUrl) break;
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!wsUrl) {
    try { proc.kill('SIGKILL'); } catch (_) {}
    throw new Error('Could not connect to headless Chrome CDP');
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else {
      for (const fn of listeners) fn(msg);
    }
  });

  function send(method, params = {}, sessionId = undefined) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
  }

  function onEvent(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  async function evalJs(sessionId, expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (res.exceptionDetails) {
      throw new Error('JS eval exception: ' + JSON.stringify(res.exceptionDetails));
    }
    return res.result ? res.result.value : undefined;
  }

  return {
    proc,
    cdp: {
      send,
      onEvent,
      evalJs,
      close: () => { try { ws.close(); } catch (_) {} }
    }
  };
}

async function run() {
  let passed = 0;
  let failed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      failed++;
      console.error(`  [FAIL] ${name} -> ${err && err.stack ? err.stack : err}`);
    }
  }

  console.log('\n=== Google One Tap Verification Suite ===\n');

  // 1. Unit tests for utils/googleOneTap.js
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = Object.assign(
    publicKey.export({ format: 'jwk' }),
    { kid: 'test-kid-1', use: 'sig', alg: 'RS256' }
  );
  const testClientId = '1234567890-testclientid.apps.googleusercontent.com';
  const mockFetchJwks = async () => ({ keys: [publicJwk], maxAgeSeconds: 3600 });

  await testCase('verifyGoogleIdToken accepts valid RS256 Google ID token & normalizes identity', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const token = signTestJwt(
      { alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' },
      {
        iss: 'https://accounts.google.com',
        aud: testClientId,
        azp: testClientId,
        sub: '109876543210987654321',
        email: 'Alice.Tester@Gmail.com',
        email_verified: true,
        name: 'Alice Tester',
        given_name: 'Alice',
        family_name: 'Tester',
        picture: 'https://lh3.googleusercontent.com/a/avatar123',
        iat: nowSec - 10,
        exp: nowSec + 3600
      },
      privateKey
    );

    const out = await googleOneTap.verifyGoogleIdToken(token, testClientId, { fetchJwks: mockFetchJwks });
    assert.strictEqual(out.googleId, '109876543210987654321');
    assert.strictEqual(out.email, 'alice.tester@gmail.com');
    assert.strictEqual(out.emailVerified, true);
    assert.strictEqual(out.name, 'Alice Tester');
    assert.strictEqual(out.avatar, 'https://lh3.googleusercontent.com/a/avatar123');
  });

  await testCase('verifyGoogleIdToken rejects tampered signature, wrong aud/iss, expired, unverified email, alg=none', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const validClaims = {
      iss: 'https://accounts.google.com',
      aud: testClientId,
      sub: '10987654321',
      email: 'alice@example.com',
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600
    };

    const goodToken = signTestJwt({ alg: 'RS256', kid: 'test-kid-1' }, validClaims, privateKey);
    const parts = goodToken.split('.');
    const tamperedPayload = base64UrlEncode(JSON.stringify(Object.assign({}, validClaims, { sub: '999999' })));
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(`${parts[0]}.${tamperedPayload}.${parts[2]}`, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'INVALID_SIGNATURE'
    );

    const wrongAudToken = signTestJwt({ alg: 'RS256', kid: 'test-kid-1' }, Object.assign({}, validClaims, { aud: 'other.apps.googleusercontent.com' }), privateKey);
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(wrongAudToken, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'INVALID_AUDIENCE'
    );

    const wrongIssToken = signTestJwt({ alg: 'RS256', kid: 'test-kid-1' }, Object.assign({}, validClaims, { iss: 'https://evil.example' }), privateKey);
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(wrongIssToken, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'INVALID_ISSUER'
    );

    const expiredToken = signTestJwt({ alg: 'RS256', kid: 'test-kid-1' }, Object.assign({}, validClaims, { exp: nowSec - 1000 }), privateKey);
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(expiredToken, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'TOKEN_EXPIRED'
    );

    const unverifiedToken = signTestJwt({ alg: 'RS256', kid: 'test-kid-1' }, Object.assign({}, validClaims, { email_verified: false }), privateKey);
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(unverifiedToken, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'UNVERIFIED_EMAIL'
    );

    const noneAlgToken = `${base64UrlEncode(JSON.stringify({ alg: 'none', kid: 'test-kid-1' }))}.${base64UrlEncode(JSON.stringify(validClaims))}.sig`;
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(noneAlgToken, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'UNSUPPORTED_ALG'
    );

    const unknownKidToken = signTestJwt({ alg: 'RS256', kid: 'missing-kid' }, validClaims, privateKey);
    await assert.rejects(
      () => googleOneTap.verifyGoogleIdToken(unknownKidToken, testClientId, { fetchJwks: mockFetchJwks }),
      (e) => e.code === 'UNKNOWN_KEY_ID'
    );
  });

  await testCase('isSameOriginBrowserRequest enforces same-origin & prevents X-Forwarded-Host spoofing', async () => {
    assert.strictEqual(
      googleOneTap.isSameOriginBrowserRequest({
        headers: { host: 'pixelcraftaitools.com', origin: 'https://pixelcraftaitools.com', 'sec-fetch-site': 'same-origin' },
        get: (h) => (h.toLowerCase() === 'host' ? 'pixelcraftaitools.com' : undefined)
      }),
      true
    );
    assert.strictEqual(
      googleOneTap.isSameOriginBrowserRequest({
        headers: { host: 'localhost:8080', origin: 'http://localhost:8080', 'sec-fetch-site': 'same-origin' },
        get: (h) => (h.toLowerCase() === 'host' ? 'localhost:8080' : undefined)
      }),
      true
    );
    assert.strictEqual(
      googleOneTap.isSameOriginBrowserRequest({
        headers: { host: 'pixelcraftaitools.com', origin: 'https://pixelcraftaitools.com', 'sec-fetch-site': 'cross-site' },
        get: (h) => (h.toLowerCase() === 'host' ? 'pixelcraftaitools.com' : undefined)
      }),
      false
    );
    assert.strictEqual(
      googleOneTap.isSameOriginBrowserRequest({
        headers: { host: 'pixelcraftaitools.com', 'x-forwarded-host': 'evil.com', origin: 'https://evil.com' },
        get: (h) => (h.toLowerCase() === 'host' ? 'pixelcraftaitools.com' : undefined)
      }),
      false
    );
  });

  // 2. Express session roundtrip test with verified Google ID token -> connect.sid -> /logout
  await testCase('Express + Passport session roundtrip establishes connect.sid after verifying ID token', async () => {
    const miniApp = express();
    miniApp.use(express.json());
    miniApp.use(session({ secret: 'test-session-secret', resave: false, saveUninitialized: false }));
    miniApp.use(passport.initialize());
    miniApp.use(passport.session());
    const users = new Map();
    passport.serializeUser((u, done) => done(null, u.id));
    passport.deserializeUser((id, done) => done(null, users.get(id) || null));

    miniApp.post('/auth/google/onetap', async (req, res) => {
      try {
        const identity = await googleOneTap.verifyGoogleIdToken(req.body.credential, testClientId, { fetchJwks: mockFetchJwks });
        const user = { id: 'u1', googleId: identity.googleId, email: identity.email, name: identity.name, avatar: identity.avatar };
        users.set(user.id, user);
        await new Promise((resolve, reject) => req.login(user, (e) => (e ? reject(e) : resolve())));
        res.json({ authenticated: true, user });
      } catch (err) {
        res.status(err.statusCode || 401).json({ authenticated: false, error: err.message });
      }
    });
    miniApp.get('/api/auth/status', (req, res) => {
      res.json({ authenticated: req.isAuthenticated(), user: req.user || null });
    });

    const srvPort = await getFreePort();
    const srv = await new Promise((resolve) => {
      const s = miniApp.listen(srvPort, '127.0.0.1', () => resolve(s));
    });

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const token = signTestJwt(
        { alg: 'RS256', kid: 'test-kid-1' },
        {
          iss: 'accounts.google.com',
          aud: testClientId,
          sub: 'sub-session-1',
          email: 'session.user@example.com',
          email_verified: true,
          name: 'Session User',
          iat: nowSec - 5,
          exp: nowSec + 1800
        },
        privateKey
      );
      const loginRes = await rawRequest(
        srvPort,
        'POST',
        '/auth/google/onetap',
        { 'Content-Type': 'application/json', Host: `127.0.0.1:${srvPort}` },
        JSON.stringify({ credential: token })
      );
      assert.strictEqual(loginRes.status, 200);
      const setCookie = loginRes.headers['set-cookie'];
      assert.ok(setCookie && setCookie.length > 0, 'Session cookie must be issued');
      const cookieHeader = setCookie.map((c) => c.split(';')[0]).join('; ');

      const statusRes = await rawRequest(srvPort, 'GET', '/api/auth/status', { Cookie: cookieHeader });
      const statusJson = JSON.parse(statusRes.body);
      assert.strictEqual(statusJson.authenticated, true);
      assert.strictEqual(statusJson.user.email, 'session.user@example.com');
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  // 3. Live server.js HTTP checks (status, headers, CSRF, invalid tokens) + Headless Chrome GIS browser flow
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-onetap-srv-'));
  const tempChromeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-onetap-chr-'));
  const port = await getFreePort();
  let proc = null;
  let chrome = null;

  try {
    proc = spawn(process.execPath, ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        NODE_ENV: 'development',
        RENDER: '',
        PORT: String(port),
        PIXELCRAFT_DATA_DIR: tempDataDir,
        MONGO_URI: '',
        MONGO_URI_LOCAL: '',
        MONGO_URI_DEV: '',
        GOOGLE_CLIENT_ID: testClientId,
        GOOGLE_CLIENT_SECRET: 'test-secret',
        SESSION_SECRET: 'onetap-test-' + crypto.randomBytes(12).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(port);

    await testCase('Live server.js exposes configured googleClientId & COOP header on /api/auth/status', async () => {
      const res = await rawRequest(port, 'GET', '/api/auth/status', { Host: `localhost:${port}` });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers['cross-origin-opener-policy'], 'same-origin-allow-popups');
      const data = JSON.parse(res.body);
      assert.strictEqual(data.authenticated, false);
      assert.strictEqual(data.googleClientId, testClientId);
    });

    await testCase('Live server.js /auth/google/onetap rejects CSRF, non-JSON, empty & forged tokens', async () => {
      const crossSite = await rawRequest(
        port,
        'POST',
        '/auth/google/onetap',
        { Host: `localhost:${port}`, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
        JSON.stringify({ credential: 'a.b.c' })
      );
      assert.strictEqual(crossSite.status, 403);

      const badOrigin = await rawRequest(
        port,
        'POST',
        '/auth/google/onetap',
        { Host: `localhost:${port}`, Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
        JSON.stringify({ credential: 'a.b.c' })
      );
      assert.strictEqual(badOrigin.status, 403);

      const nonJson = await rawRequest(
        port,
        'POST',
        '/auth/google/onetap',
        { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'text/plain' },
        'credential=abc'
      );
      assert.strictEqual(nonJson.status, 415);

      const missing = await rawRequest(
        port,
        'POST',
        '/auth/google/onetap',
        { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' },
        JSON.stringify({})
      );
      assert.strictEqual(missing.status, 400);

      const invalidJwt = await rawRequest(
        port,
        'POST',
        '/auth/google/onetap',
        { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' },
        JSON.stringify({ credential: 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImJhZCJ9.eyJpc3MiOiJodHRwczovL2FjY291bnRzLmdvb2dsZS5jb20ifQ.invalid' })
      );
      assert.strictEqual(invalidJwt.status, 401);
      assert.ok(String(invalidJwt.headers['cache-control'] || '').includes('no-store'));
    });

    chrome = await launchChrome(tempChromeDir);
    if (chrome) {
      const { cdp } = chrome;
      await testCase('Browser on http://localhost triggers Google One Tap, exchanges credential on Continue, and updates UI', async () => {
        const ctx = await cdp.send('Target.createBrowserContext');
        const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);
        await cdp.send('Fetch.enable', {
          patterns: [
            { urlPattern: 'https://accounts.google.com/gsi/client*', requestStage: 'Request' },
            { urlPattern: `http://localhost:${port}/auth/google/onetap`, requestStage: 'Request' }
          ]
        }, sessionId);

        const exceptions = [];
        let gisRequested = false;
        let onetapPostPayload = null;

        const stubGisJs = `
          window.__mockGisCalls = [];
          window.google = {
            accounts: {
              id: {
                initialize: function(cfg) {
                  window.__mockGisInitConfig = cfg;
                  window.__mockGisCalls.push('initialize');
                },
                prompt: function() {
                  window.__mockGisCalls.push('prompt');
                  const popup = document.createElement('div');
                  popup.id = 'mock-google-onetap-popup';
                  const btn = document.createElement('button');
                  btn.id = 'mock-google-continue-btn';
                  btn.textContent = 'Continue as Demo User';
                  btn.onclick = function() {
                    if (window.__mockGisInitConfig && typeof window.__mockGisInitConfig.callback === 'function') {
                      window.__mockGisInitConfig.callback({ credential: 'mock.jwt.credential_payload_value' });
                    }
                    popup.remove();
                  };
                  popup.appendChild(btn);
                  document.body.appendChild(popup);
                },
                cancel: function() { window.__mockGisCalls.push('cancel'); },
                disableAutoSelect: function() { window.__mockGisCalls.push('disableAutoSelect'); }
              }
            }
          };
        `;

        const off = cdp.onEvent(async (msg) => {
          if (msg.sessionId !== sessionId) return;
          if (msg.method === 'Runtime.exceptionThrown') {
            exceptions.push(msg.params.exceptionDetails.text);
          } else if (msg.method === 'Fetch.requestPaused') {
            const { requestId, request } = msg.params;
            if (request.url.startsWith('https://accounts.google.com/gsi/client')) {
              gisRequested = true;
              await cdp.send('Fetch.fulfillRequest', {
                requestId,
                responseCode: 200,
                responseHeaders: [{ name: 'Content-Type', value: 'application/javascript; charset=utf-8' }],
                body: Buffer.from(stubGisJs, 'utf8').toString('base64')
              }, sessionId).catch(() => {});
            } else if (request.url.endsWith('/auth/google/onetap')) {
              onetapPostPayload = request.postData ? JSON.parse(request.postData) : null;
              await cdp.send('Fetch.fulfillRequest', {
                requestId,
                responseCode: 200,
                responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
                body: Buffer.from(JSON.stringify({
                  authenticated: true,
                  user: {
                    _id: 'u-demo',
                    name: 'Demo User <Safe>',
                    email: 'demo@example.com',
                    avatar: '',
                    telemetryOptOut: false
                  }
                }), 'utf8').toString('base64')
              }, sessionId).catch(() => {});
            } else {
              await cdp.send('Fetch.continueRequest', { requestId }, sessionId).catch(() => {});
            }
          }
        });

        await cdp.send('Page.navigate', { url: `http://localhost:${port}/` }, sessionId);
        await new Promise((r) => setTimeout(r, 1200));

        const preClickState = await cdp.evalJs(sessionId, `({
          calls: window.__mockGisCalls || [],
          clientId: window.__mockGisInitConfig ? window.__mockGisInitConfig.client_id : null,
          autoSelect: window.__mockGisInitConfig ? window.__mockGisInitConfig.auto_select : null,
          cancelOutside: window.__mockGisInitConfig ? window.__mockGisInitConfig.cancel_on_tap_outside : null,
          itp: window.__mockGisInitConfig ? window.__mockGisInitConfig.itp_support : null,
          hasContinueBtn: Boolean(document.getElementById('mock-google-continue-btn')),
          navText: (document.getElementById('nav-auth-btn') || {}).innerText || ''
        })`);

        assert.strictEqual(gisRequested, true, 'GIS script must load on http://localhost');
        assert.deepStrictEqual(preClickState.calls, ['initialize', 'prompt']);
        assert.strictEqual(preClickState.clientId, testClientId);
        assert.strictEqual(preClickState.autoSelect, false);
        assert.strictEqual(preClickState.cancelOutside, false);
        assert.strictEqual(preClickState.itp, true);
        assert.strictEqual(preClickState.hasContinueBtn, true);
        assert.ok(preClickState.navText.includes('Sign In'));

        await cdp.evalJs(sessionId, `document.getElementById('mock-google-continue-btn').click()`);
        await new Promise((r) => setTimeout(r, 500));

        const postClickState = await cdp.evalJs(sessionId, `({
          isAuth: window.__pcIsAuthenticated,
          navText: (document.getElementById('nav-auth-btn') || {}).innerText || '',
          drawerEmail: (document.getElementById('settings-user-email') || {}).innerText || '',
          toastText: (document.getElementById('toast-container') || {}).innerText || '',
          toastHtmlInjected: document.querySelectorAll('#toast-container safe').length
        })`);

        assert.deepStrictEqual(onetapPostPayload, { credential: 'mock.jwt.credential_payload_value' });
        assert.strictEqual(postClickState.isAuth, true);
        assert.ok(postClickState.navText.includes('Sign Out'), `Expected navbar to switch to Sign Out, got: ${postClickState.navText}`);
        assert.strictEqual(postClickState.drawerEmail, 'demo@example.com');
        assert.ok(postClickState.toastText.includes('Demo User <Safe>'));
        assert.strictEqual(postClickState.toastHtmlInjected, 0, 'Toast must escape user display name as text');
        assert.strictEqual(exceptions.length, 0, `Unexpected browser exceptions: ${exceptions.join('; ')}`);

        off();
        await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      });

      await testCase('Browser on http://127.0.0.1 does not trigger external GIS script (zero console errors)', async () => {
        const ctx = await cdp.send('Target.createBrowserContext');
        const tgt = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);
        await cdp.send('Network.enable', {}, sessionId);

        let gsiNetworkAttempts = 0;
        const consoleErrors = [];
        const off = cdp.onEvent((msg) => {
          if (msg.sessionId !== sessionId) return;
          if (msg.method === 'Network.requestWillBeSent' && (msg.params.request.url || '').includes('accounts.google.com/gsi')) {
            gsiNetworkAttempts++;
          }
          if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
            consoleErrors.push(JSON.stringify(msg.params.args));
          }
        });

        await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, sessionId);
        await new Promise((r) => setTimeout(r, 1000));

        assert.strictEqual(gsiNetworkAttempts, 0, 'Raw 127.0.0.1 IP must not load GIS One Tap');
        assert.strictEqual(consoleErrors.length, 0, `Unexpected console errors on 127.0.0.1: ${consoleErrors.join('; ')}`);

        off();
        await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
      });
    } else {
      console.log('  [SKIP] Chrome binary not found; skipped headless browser check.');
    }
  } finally {
    if (chrome) {
      chrome.cdp.close();
      try { chrome.proc.kill('SIGKILL'); } catch (_) {}
    }
    if (proc) {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }
    try { fs.rmSync(tempDataDir, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(tempChromeDir, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
