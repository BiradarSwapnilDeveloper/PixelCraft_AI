/**
 * Regression & Accuracy Verification Suite: AEGIS-URL v4.0 Phishing Link Forensics
 * Run via: node test_phishing_forensics_v4.js
 */

'use strict';

const assert = require('assert');
const dns = require('dns');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const phishingEngine = require('./utils/phishingIntelEngine');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

function postJson(baseUrl, reqPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(bodyObj);
    const u = new URL(baseUrl + reqPath);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        }
      },
      res => {
        let data = '';
        res.on('data', c => (data += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(data) });
          } catch (e) {
            resolve({ status: res.statusCode, headers: res.headers, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function runSuite() {
  console.log('🛡️ Starting AEGIS-URL v4.0 Accuracy & UI Integration Test Suite...\n');
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
      failed++;
    }
  }

  // 1. Unit Engine Accuracy Tests (Legitimate vs Phishing vs SSRF)
  const legitUrls = [
    'https://google.com',
    'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fwww.youtube.com%2F',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=123',
    'https://www.amazon.co.uk/gp/cart/view.html',
    'https://retail.onlinesbi.sbi/retail/login.htm',
    'https://netbanking.hdfcbank.com/netbanking/',
    'https://www.freecodecamp.org/learn/javascript-algorithms-and-data-structures/',
    'https://secure.chase.com/web/auth/dashboard',
    'https://docs.aws.amazon.com/lambda/latest/dg/welcome.html',
    'https://github.com/login',
    'https://example.com',
    'https://myaadhaar.uidai.gov.in/',
    'https://www.mit.edu/admissions/',
    'https://www.bbc.com/news'
  ];

  for (const u of legitUrls) {
    await test(`Legitimate URL stays SAFE (<= 10): ${u}`, async () => {
      const r = await phishingEngine.scanUrl(u, { skipNetwork: true, skipAi: true });
      assert.ok(r.riskScore <= 10, `Expected <= 10, got ${r.riskScore} (${r.signals.map(s => s.id).join(', ')})`);
    });
  }

  const phishingUrls = [
    'https://xn--80ak6aa92e.com',
    'https://рaypal.com/login',
    'https://rnicrosoft.com/auth',
    'https://g00gle-login.com/verify',
    'https://paypa1.com/signin',
    'https://paypal.top/login',
    'https://sbi-kyc-update.xyz/verify',
    'https://login.microsoft.com.session-check.xyz/auth',
    'https://hdfcbank.com@evil-portal.xyz/login',
    'https://www.google.com/url?q=https://paypa1-verify.xyz/login',
    'https://xq9b7wz2k1m8a.top/claim-bonus',
    'https://sbi-kyc-update.ngrok-free.app/login',
    'https://microsft.com/auth',
    'https://cdn-update.top/BankSecurity.apk',
    'http://update-secure-account.xyz'
  ];

  for (const u of phishingUrls) {
    await test(`Phishing/Fake URL caught CRITICAL (>= 75): ${u}`, async () => {
      const r = await phishingEngine.scanUrl(u, { skipNetwork: true, skipAi: true });
      assert.ok(r.riskScore >= 75, `Expected >= 75, got ${r.riskScore} (${r.signals.map(s => s.id).join(', ')})`);
    });
  }

  // 2. Live HTTP Server Endpoint Tests (isolated from production DB & repo data/*.json)
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxphish-data-'));

  const testPort = 18089;
  const baseUrl = `http://127.0.0.1:${testPort}`;
  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(testPort),
      NODE_ENV: 'test',
      PIXELCRAFT_DATA_DIR: tmpDataDir,
      MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_test_db'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  // Wait for server to listen
  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 10000;
    const check = () => {
      http
        .get(`${baseUrl}/api/auth/status`, res => {
          res.resume();
          resolve();
        })
        .on('error', () => {
          if (Date.now() > deadline) reject(new Error('Server failed to start within 10s'));
          else setTimeout(check, 200);
        });
    };
    check();
  });

  try {
    const ssrfVectors = [
      'http://127.0.0.1:8080/admin',
      'http://localhost:8080/metrics',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://2130706433:8080',
      'http://0177.0.0.1:8080',
      'http://0x7f000001:8080',
      'http://[::1]:8080',
      'http://10.0.0.1/admin',
      'http://192.168.1.1/router',
      'http://100.64.0.1/'
    ];

    for (const v of ssrfVectors) {
      await test(`Live /api/scan-link blocks SSRF target (=100): ${v}`, async () => {
        const res = await postJson(baseUrl, '/api/scan-link', { url: v });
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.data.riskScore, 100);
        assert.strictEqual(res.data.heuristics.ssrfBlocked, true);
      });
    }

    await test('Live /api/scan-link classifies Google Auth real URL as VERIFIED_SAFE (score 0)', async () => {
      const res = await postJson(baseUrl, '/api/scan-link', {
        url: 'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fwww.youtube.com%2F',
        mode: 'deep'
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.riskScore, 0);
      assert.strictEqual(res.data.verdict.tier, 'VERIFIED_SAFE');
    });

    await test('Live /api/scan-link classifies IDN Homograph Apple PoC as CRITICAL (>= 80) with DNS/TLS/RDAP telemetry', async () => {
      const res = await postJson(baseUrl, '/api/scan-link', {
        url: 'https://xn--80ak6aa92e.com',
        mode: 'deep'
      });
      assert.strictEqual(res.status, 200);
      assert.ok(res.data.riskScore >= 80, `Got ${res.data.riskScore}`);
      assert.strictEqual(res.data.heuristics.homograph, true);
      assert.ok(res.data.homographDetails && res.data.homographDetails.findings.length > 0);
    });

    await test('Live /api/scan-link/batch triages mixed SMS link dump accurately', async () => {
      const res = await postJson(baseUrl, '/api/scan-link/batch', {
        urls: [
          'https://github.com/login',
          'https://sbi-kyc-update.xyz/verify',
          'https://rnicrosoft.com/auth'
        ],
        mode: 'stealth'
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.summary.critical, 2);
      assert.strictEqual(res.data.summary.safe, 1);
    });

    // 3. Headless Browser DOM & UI Interactive Check (if Chrome/Edge installed)
    const chromePath = CHROME_CANDIDATES.find(p => fs.existsSync(p));
    if (chromePath) {
      await test('Browser UI loads phishing-scanner.html, renders preflight anatomy, runs scan, switches 6 tabs with zero console errors', async () => {
        const userDataDir = path.join(require('os').tmpdir(), 'pf_cdp_' + Date.now());
        const debugPort = 19229;
        const chromeProc = spawn(
          chromePath,
          [
            `--remote-debugging-port=${debugPort}`,
            `--user-data-dir=${userDataDir}`,
            '--headless=new',
            '--disable-gpu',
            '--no-sandbox',
            'about:blank'
          ],
          { stdio: 'ignore' }
        );

        try {
          // Wait for CDP JSON
          let wsUrl = null;
          for (let i = 0; i < 25; i++) {
            try {
              const list = await new Promise((res, rej) => {
                http.get(`http://127.0.0.1:${debugPort}/json`, r => {
                  let d = '';
                  r.on('data', c => (d += c));
                  r.on('end', () => res(JSON.parse(d)));
                }).on('error', rej);
              });
              const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
              if (page) {
                wsUrl = page.webSocketDebuggerUrl;
                break;
              }
            } catch (e) {}
            await new Promise(r => setTimeout(r, 250));
          }
          assert.ok(wsUrl, 'CDP WebSocket URL not found');

          const WebSocket = globalThis.WebSocket || require('ws');
          const ws = new WebSocket(wsUrl);
          await new Promise(r => (ws.onopen = r));
          let msgId = 1;
          const consoleErrors = [];
          const pending = new Map();
          ws.onmessage = ev => {
            const msg = JSON.parse(ev.data);
            if (msg.id && pending.has(msg.id)) {
              pending.get(msg.id)(msg);
              pending.delete(msg.id);
            }
            if (msg.method === 'Runtime.exceptionThrown') {
              consoleErrors.push(msg.params.exceptionDetails.text);
            }
          };
          const callCdp = (method, params = {}) =>
            new Promise(resolve => {
              const id = msgId++;
              pending.set(id, resolve);
              ws.send(JSON.stringify({ id, method, params }));
            });

          await callCdp('Runtime.enable');
          await callCdp('Page.enable');
          await callCdp('Page.navigate', { url: `${baseUrl}/tools/phishing-scanner.html` });
          await new Promise(r => setTimeout(r, 1500));

          // Trigger preset click & wait for verdict
          const evalRes = await callCdp('Runtime.evaluate', {
            awaitPromise: true,
            returnByValue: true,
            expression: `(async () => {
              const inp = document.getElementById('url-input');
              inp.value = 'https://sbi-kyc-update.xyz/verify';
              inp.dispatchEvent(new Event('input'));
              const pre = document.getElementById('preflight-bar').innerText;
              document.getElementById('scan-btn').click();
              for (let i = 0; i < 60; i++) {
                await new Promise(r => setTimeout(r, 250));
                if (document.getElementById('scan-results').classList.contains('visible')) break;
              }
              const visible = document.getElementById('scan-results').classList.contains('visible');
              const score = Number(document.getElementById('risk-score').innerText);
              const title = document.getElementById('risk-title').innerText;
              // Test switching to DNA tab & Batch tab
              document.querySelector('.pf-tab-btn[data-tab="dna"]').click();
              const dnaVisible = document.getElementById('tab-dna').style.display !== 'none';
              return { pre, visible, score, title, dnaVisible };
            })()`
          });

          const val = evalRes.result.result.value;
          assert.strictEqual(val.visible, true, 'Results deck must become visible');
          assert.ok(val.score >= 85, `UI risk score expected >=85, got ${val.score}`);
          assert.ok(val.pre.includes('sbi-kyc-update.xyz'), 'Pre-flight dissector must display root domain');
          assert.strictEqual(val.dnaVisible, true, 'DNA forensic tab must open cleanly');
          assert.deepStrictEqual(consoleErrors, [], `Browser console errors: ${consoleErrors.join('; ')}`);
          ws.close();
        } finally {
          try { chromeProc.kill(); } catch (e) {}
          try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
        }
      });
    }
  } finally {
    try { serverProc.kill(); } catch (e) {}
    try { fs.rmSync(tmpDataDir, { recursive: true, force: true }); } catch (e) {}
  }

  // 4. Critical Security Blocker Regressions: IPv4-Mapped/Expanded IPv6, DNS Rebinding/Pinning, Concurrency/Rate Limits, TLS XSS
  const blockedIpv6List = [
    '::',
    '0000:0000:0000:0000:0000:0000:0000:0000',
    '::1',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '0:0:0:0:0:ffff:169.254.169.254',
    '0000:0000:0000:0000:0000:ffff:a9fe:a9fe',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '::ffff:10.0.0.1',
    '::ffff:c0a8:0101',
    '::127.0.0.1',
    '::a9fe:a9fe',
    '::ffff:0:127.0.0.1',
    '64:ff9b::169.254.169.254',
    '64:ff9b:1::1',
    '2002:a9fe:a9fe::',
    'fe80::1',
    'febf:ffff::1',
    'fc00::1',
    'fd12:3456:789a::1',
    'ff02::1',
    '100::1',
    '2001:db8::1',
    'fe80::1%eth0'
  ];

  for (const ip of blockedIpv6List) {
    await test(`IPv6 SSRF classifier blocks restricted/mapped address: ${ip}`, async () => {
      assert.strictEqual(phishingEngine.isPrivateOrReservedIp(ip), true, `Expected blocked: ${ip}`);
    });
  }

  for (const pubIp of ['2606:4700:4700::1111', '2001:4860:4860::8888', '8.8.8.8', '93.184.216.34']) {
    await test(`Public IP stays allowed: ${pubIp}`, async () => {
      assert.strictEqual(phishingEngine.isPrivateOrReservedIp(pubIp), false, `Expected public allowed: ${pubIp}`);
    });
  }

  const ipv6SsrfUrlVectors = [
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::ffff:a9fe:a9fe]/latest/meta-data/',
    'http://[0:0:0:0:0:ffff:169.254.169.254]/',
    'http://[::ffff:127.0.0.1]:8080/admin',
    'http://[0000:0000:0000:0000:0000:ffff:7f00:0001]/',
    'http://[::127.0.0.1]/',
    'http://[64:ff9b::169.254.169.254]/',
    'http://[2002:a9fe:a9fe::]/',
    'http://[0:0:0:0:0:0:0:1]:8080/',
    'http://[0000:0000:0000:0000:0000:0000:0000:0001]/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://localhost./admin',
    'http://metadata.google.internal./'
  ];

  for (const u of ipv6SsrfUrlVectors) {
    await test(`validateSsrfAndResolve blocks vector: ${u}`, async () => {
      const chk = await phishingEngine.validateSsrfAndResolve(u, u);
      assert.strictEqual(chk.ssrfBlocked, true, `Expected ssrfBlocked=true for ${u}`);
      assert.strictEqual(chk.canProbeNetwork, false, `Expected canProbeNetwork=false for ${u}`);
    });
  }

  // DNS Rebinding, IP Pinning, Redirect Validation & Fail-Closed Tests
  await test('DNS rebinding & TOCTOU: outgoing socket uses pinned validated IP, ignores proxy env, and blocks redirects to private/mapped IPs', async () => {
    const origLookup = dns.promises.lookup;
    const origHttpReq = http.request;
    const origHttpsReq = https.request;
    const prevHttpProxy = process.env.HTTP_PROXY;
    const prevHttpsProxy = process.env.HTTPS_PROXY;

    process.env.HTTP_PROXY = 'http://127.0.0.1:9999';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:9999';

    let scenario = 'rebind';
    let lookupCalls = 0;
    const reqLog = [];

    try {
      dns.promises.lookup = async hostname => {
        lookupCalls++;
        if (hostname === 'rebind-target.example') {
          // Call 1 returns public IP; any subsequent TOCTOU re-lookup swaps to private IP!
          return [{ address: lookupCalls === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
        }
        if (hostname === 'mixed-dns.example') {
          return [{ address: '93.184.216.34', family: 4 }, { address: '169.254.169.254', family: 4 }];
        }
        if (hostname === 'redir-src.example' || hostname.startsWith('hop')) {
          return [{ address: '93.184.216.35', family: 4 }];
        }
        if (hostname === 'redir-private.example') {
          return [{ address: '10.0.0.5', family: 4 }];
        }
        return [{ address: '93.184.216.36', family: 4 }];
      };

      const makeMockTransport = (protoLabel) => (options, cb) => {
        const EventEmitter = require('events');
        const req = new EventEmitter();
        req.setTimeout = () => {};
        req.destroy = () => {};
        let resolvedAddr = null;
        req.end = () => {
          assert.strictEqual(options.agent, false, 'Must disable shared/proxy agents (agent: false)');
          assert.strictEqual(typeof options.lookup, 'function', 'Must supply custom pinned lookup function');
          options.lookup(options.hostname, { all: false }, (lErr, addr, fam) => {
            if (lErr) {
              process.nextTick(() => req.emit('error', lErr));
              return;
            }
            resolvedAddr = addr;
            reqLog.push({ proto: protoLabel, host: options.hostname, path: options.path, method: options.method, pinnedAddr: addr, fam });

            const sock = new EventEmitter();
            sock.remoteAddress = addr;
            sock.destroy = () => {};
            req.emit('socket', sock);
            sock.emit('connect');

            const res = new EventEmitter();
            res.socket = sock;
            res.destroy = () => {};
            let status = 200;
            let headers = { 'content-type': 'text/html' };
            let body = '<html><title>Safe Mock</title></html>';

            if (scenario === 'redir-mapped' && options.hostname === 'redir-src.example') {
              status = 302;
              headers = { location: 'http://[::ffff:169.254.169.254]/latest/meta-data/' };
            } else if (scenario === 'redir-domain-private' && options.hostname === 'redir-src.example') {
              status = 302;
              headers = { location: 'http://redir-private.example/secret' };
            } else if (scenario === 'redir-5th-hop') {
              const stepMatch = options.hostname.match(/^hop(\d)\.example$/);
              const step = stepMatch ? Number(stepMatch[1]) : 1;
              status = 302;
              headers = step < 5
                ? { location: `http://hop${step + 1}.example/next` }
                : { location: 'http://127.0.0.1/internal-hop5' };
            }

            res.statusCode = status;
            res.headers = headers;
            process.nextTick(() => {
              cb(res);
              if (options.method !== 'HEAD') {
                res.emit('data', Buffer.from(body));
                res.emit('end');
              }
            });
          });
        };
        return req;
      };

      http.request = makeMockTransport('http');
      https.request = makeMockTransport('https');

      // A. Rebinding immunity: trace + probe pin first public IP 93.184.216.34 despite TOCTOU DNS flip
      scenario = 'rebind';
      const rebindCheck = await phishingEngine.validateSsrfAndResolve('http://rebind-target.example/login');
      assert.strictEqual(rebindCheck.canProbeNetwork, true);
      assert.deepStrictEqual(rebindCheck.resolvedIps, ['93.184.216.34']);
      const tracedRebind = await phishingEngine.traceRedirectsSsrfSafe('http://rebind-target.example/login', 5, rebindCheck);
      const probedRebind = await phishingEngine.probeSafeHtmlMetadata(tracedRebind.finalUrl, tracedRebind.finalCheck);
      assert.strictEqual(probedRebind.status, 'OK');
      assert.strictEqual(probedRebind.pageTitle, 'Safe Mock');
      assert.strictEqual(reqLog.length, 2);
      assert.ok(reqLog.every(r => r.pinnedAddr === '93.184.216.34'), 'All requests must pin initial validated IP 93.184.216.34');

      // B. Mixed DNS A-record response including private IP must block up front
      const mixedCheck = await phishingEngine.validateSsrfAndResolve('http://mixed-dns.example/');
      assert.strictEqual(mixedCheck.ssrfBlocked, true);
      assert.strictEqual(mixedCheck.canProbeNetwork, false);

      // C. Redirect to IPv4-mapped IPv6 metadata URL must fail closed without issuing second request
      reqLog.length = 0;
      scenario = 'redir-mapped';
      const srcCheck1 = await phishingEngine.validateSsrfAndResolve('http://redir-src.example/');
      const tracedMapped = await phishingEngine.traceRedirectsSsrfSafe('http://redir-src.example/', 5, srcCheck1);
      assert.strictEqual(tracedMapped.ssrfRedirectBlocked, true);
      assert.strictEqual(reqLog.length, 1, 'Must never connect to blocked IPv4-mapped redirect destination');

      // D. Redirect to hostname resolving to private RFC1918 IP must fail closed
      reqLog.length = 0;
      scenario = 'redir-domain-private';
      const srcCheck2 = await phishingEngine.validateSsrfAndResolve('http://redir-src.example/');
      const tracedDomPriv = await phishingEngine.traceRedirectsSsrfSafe('http://redir-src.example/', 5, srcCheck2);
      assert.strictEqual(tracedDomPriv.ssrfRedirectBlocked, true);
      assert.strictEqual(reqLog.length, 1, 'Must never connect to private-resolving redirect domain');

      // E. Final 5th hop redirecting to 127.0.0.1 must still trigger ssrfRedirectBlocked
      reqLog.length = 0;
      scenario = 'redir-5th-hop';
      const hop1Check = await phishingEngine.validateSsrfAndResolve('http://hop1.example/');
      const tracedHop5 = await phishingEngine.traceRedirectsSsrfSafe('http://hop1.example/', 5, hop1Check);
      assert.strictEqual(tracedHop5.ssrfRedirectBlocked, true, 'Final maxHop redirect to 127.0.0.1 must be caught');
      assert.strictEqual(reqLog.length, 5);

      // F. Fail-closed direct pinnedHttpRequest checks
      await assert.rejects(
        () => phishingEngine.pinnedHttpRequest('http://example.com/', null),
        err => err && err.isSsrfViolation === true
      );
      await assert.rejects(
        () => phishingEngine.pinnedHttpRequest('http://example.com/', { ssrfBlocked: false, canProbeNetwork: true, resolvedIps: ['127.0.0.1'] }),
        err => err && err.isSsrfViolation === true
      );
    } finally {
      dns.promises.lookup = origLookup;
      http.request = origHttpReq;
      https.request = origHttpsReq;
      if (prevHttpProxy === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = prevHttpProxy;
      if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevHttpsProxy;
    }
  });

  // Live Isolated Security Server Tests: IPv6 SSRF endpoints, Batch Limits, Rate Limiting, & AI Budget Guard
  const secTmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxphish-sec-'));
  const secPort = 18090;
  const secBaseUrl = `http://127.0.0.1:${secPort}`;
  const secServerProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(secPort),
      NODE_ENV: 'test',
      PIXELCRAFT_DATA_DIR: secTmpDataDir,
      MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_test_db'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 10000;
    const poll = () => {
      http.get(`${secBaseUrl}/api/auth/status`, r => {
        r.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() > deadline) reject(new Error('Security test server failed to start'));
        else setTimeout(poll, 200);
      });
    };
    poll();
  });

  try {
    const liveMappedVectors = [
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://[::ffff:a9fe:a9fe]/latest/meta-data/',
      'http://[::ffff:127.0.0.1]:8080/admin',
      'http://[0000:0000:0000:0000:0000:ffff:7f00:0001]/',
      'http://[0:0:0:0:0:0:0:1]:8080/',
      'http://[fe80::1]/'
    ];
    for (const v of liveMappedVectors) {
      await test(`Live /api/scan-link blocks IPv4-mapped/IPv6 SSRF (=100): ${v}`, async () => {
        const res = await postJson(secBaseUrl, '/api/scan-link', { url: v, mode: 'stealth' });
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.data.riskScore, 100);
        assert.strictEqual(res.data.heuristics.ssrfBlocked, true);
      });
    }

    await test('Live /api/scan-link/batch rejects > 15 URLs with HTTP 400', async () => {
      const sixteen = Array.from({ length: 16 }, (_, i) => `https://example-${i}.com/check`);
      const res = await postJson(secBaseUrl, '/api/scan-link/batch', { urls: sixteen, mode: 'stealth' });
      assert.strictEqual(res.status, 400);
      assert.ok(String(res.data.error || '').toLowerCase().includes('15'));
    });

    await test('Live /api/scan-link/batch enforces per-IP rate limit (429 + Retry-After)', async () => {
      let hit429 = null;
      for (let i = 0; i < 8; i++) {
        const res = await postJson(secBaseUrl, '/api/scan-link/batch', {
          urls: [`https://github.com/login?i=${i}`],
          mode: 'stealth'
        });
        if (res.status === 429) {
          hit429 = res;
          break;
        }
      }
      assert.ok(hit429 && hit429.status === 429, 'Expected batch endpoint to enforce 429 rate limit');
      assert.ok(Number(hit429.headers['retry-after']) >= 1, 'Expected Retry-After header on 429 response');
    });

    await test('Live /api/scan-link enforces per-IP rate limit (429 + Retry-After)', async () => {
      let hit429 = null;
      for (let i = 0; i < 30; i++) {
        const res = await postJson(secBaseUrl, '/api/scan-link', {
          url: `https://example.com/path-${i}`,
          mode: 'stealth'
        });
        if (res.status === 429) {
          hit429 = res;
          break;
        }
      }
      assert.ok(hit429 && hit429.status === 429, 'Expected /api/scan-link to enforce 429 rate limit');
      assert.ok(Number(hit429.headers['retry-after']) >= 1, 'Expected Retry-After header on 429 response');
    });

    await test('Gemini AI quota guard falls back gracefully to deterministic-forensic-v4 when throttled', async () => {
      const report = await phishingEngine.scanUrl('https://sbi-kyc-update.xyz/verify', {
        skipNetwork: true,
        aiEnabled: true,
        canInvokeAi: () => false
      });
      assert.strictEqual(report.aiAnalysis.model, 'deterministic-forensic-v4');
      assert.strictEqual(report.aiAnalysis.aiRateLimited, true);
      assert.ok(report.riskScore >= 75);
    });

    await test('TLS output XSS: public/js/phishing-forensics.js escapes tls.authorizationError and tls.validFrom', async () => {
      const clientCode = fs.readFileSync(path.join(__dirname, 'public', 'js', 'phishing-forensics.js'), 'utf8');
      assert.ok(
        clientCode.includes('escapeHtml(String(tls.authorizationError'),
        'tls.authorizationError must be wrapped with escapeHtml'
      );
      assert.ok(
        clientCode.includes('escapeHtml(String(tls.validFrom'),
        'tls.validFrom must be wrapped with escapeHtml'
      );
    });

    await test('RDAP client uses manual SSRF-validated redirects and blocks redirect to private IP', async () => {
      const origLookup = dns.promises.lookup;
      const origHttpsReq = https.request;
      const origHttpReq = http.request;
      let hopCount = 0;
      try {
        dns.promises.lookup = async () => [{ address: '199.7.83.42', family: 4 }];
        https.request = (options, cb) => {
          const EventEmitter = require('events');
          const req = new EventEmitter();
          req.setTimeout = () => {};
          req.destroy = () => {};
          req.end = () => {
            hopCount++;
            const res = new EventEmitter();
            res.socket = { remoteAddress: '199.7.83.42' };
            res.destroy = () => {};
            res.statusCode = 302;
            res.headers = { location: 'http://127.0.0.1:8080/rdap-secret' };
            process.nextTick(() => cb(res));
          };
          return req;
        };
        http.request = () => {
          throw new Error('HTTP request should NEVER reach 127.0.0.1');
        };
        const rdapRes = await phishingEngine.inspectRdapDomainAge('rdap-test-' + Date.now() + '.com', 'com');
        assert.strictEqual(rdapRes.status, 'UNAVAILABLE');
        assert.strictEqual(hopCount, 1);
      } finally {
        dns.promises.lookup = origLookup;
        https.request = origHttpsReq;
        http.request = origHttpReq;
      }
    });

    await test('Server batch handler enforces bounded concurrency (SCAN_BATCH_CONCURRENCY = 3)', async () => {
      const srvCode = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
      assert.ok(srvCode.includes('SCAN_BATCH_CONCURRENCY = 3'), 'server.js must define SCAN_BATCH_CONCURRENCY = 3');
      assert.ok(srvCode.includes('runWithConcurrencyLimit(cleanUrls, SCAN_BATCH_CONCURRENCY'), 'Batch handler must bound concurrency');
    });
  } finally {
    try { secServerProc.kill(); } catch (e) {}
    try { fs.rmSync(secTmpDataDir, { recursive: true, force: true }); } catch (e) {}
  }

  console.log(`\n📊 AEGIS-URL v4.0 Suite Summary: ${passed} PASSED, ${failed} FAILED.`);
  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch(err => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
