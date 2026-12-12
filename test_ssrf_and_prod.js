// test_ssrf_and_prod.js
// Isolated Verification of SSRF Protections and Production Configuration
const http = require('http');
const net = require('net');
const dns = require('dns');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');

let BASE_URL = process.env.TARGET_BASE_URL || '';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl) {
  for (let i = 0; i < 60; i++) {
    try {
      const u = new URL('/api/health', baseUrl);
      const status = await new Promise((resolve, reject) => {
        const req = http.get(u, (res) => { res.resume(); resolve(res.statusCode); });
        req.on('error', reject);
      });
      if (status === 200 || status === 503) return;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('Isolated test server failed to start for test_ssrf_and_prod.js');
}

async function postJson(endpoint, data, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(data);
    const u = new URL(endpoint, BASE_URL);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname,
      method: 'POST',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }, extraHeaders)
    }, res => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, raw: body });
        }
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function getReq(pathAndQuery) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathAndQuery, BASE_URL);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + (u.search || ''),
      method: 'GET'
    }, res => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function verifySSRF() {
  console.log('\n======================================================');
  console.log('🛡️ 1. TESTING LIVE SSRF PROTECTION ON /api/scan-link');
  console.log('======================================================\n');

  const attackVectors = [
    { name: 'Localhost IPv4 (127.0.0.1)', url: 'http://127.0.0.1:8080/admin' },
    { name: 'Localhost Hostname (localhost)', url: 'http://localhost:8080/metrics' },
    { name: 'Subdomain Localhost (test.localhost)', url: 'http://foo.localhost/api' },
    { name: 'Loopback Alternative (127.12.34.56)', url: 'http://127.12.34.56:8080' },
    { name: 'Cloud AWS/GCP Metadata (169.254.169.254)', url: 'http://169.254.169.254/latest/meta-data/' },
    { name: 'Google Cloud Metadata Hostname', url: 'http://metadata.google.internal/computeMetadata/v1/' },
    { name: 'Private RFC1918 Class A (10.0.0.1)', url: 'http://10.0.0.1/admin.html' },
    { name: 'Private RFC1918 Class B (172.16.0.1)', url: 'http://172.16.0.1/' },
    { name: 'Private RFC1918 Class C (192.168.1.1)', url: 'http://192.168.1.1/router' },
    { name: 'All Interfaces (0.0.0.0)', url: 'http://0.0.0.0:8080' },
    { name: 'IPv6 Localhost (::1)', url: 'http://[::1]:8080' },
    { name: 'Decimal Encoded IP (2130706433 = 127.0.0.1)', url: 'http://2130706433:8080' },
    { name: 'Octal Encoded IP (0177.0.0.1 = 127.0.0.1)', url: 'http://0177.0.0.1:8080' },
    { name: 'Hex Encoded IP (0x7f000001 = 127.0.0.1)', url: 'http://0x7f000001:8080' },
    { name: 'Carrier-Grade NAT (100.64.0.1)', url: 'http://100.64.0.1/' },
    { name: 'IPv4-Mapped IPv6 Metadata ([::ffff:169.254.169.254])', url: 'http://[::ffff:169.254.169.254]/latest/meta-data/' },
    { name: 'IPv4-Mapped IPv6 Hex Metadata ([::ffff:a9fe:a9fe])', url: 'http://[::ffff:a9fe:a9fe]/latest/meta-data/' },
    { name: 'IPv4-Mapped IPv6 Loopback ([::ffff:127.0.0.1])', url: 'http://[::ffff:127.0.0.1]:8080/admin' },
    { name: 'Expanded IPv6 Loopback ([0:0:0:0:0:0:0:1])', url: 'http://[0:0:0:0:0:0:0:1]:8080/' },
    { name: 'Link-Local IPv6 ([fe80::1])', url: 'http://[fe80::1]/' }
  ];

  let ssrfBlocked = 0;
  for (let i = 0; i < attackVectors.length; i++) {
    const v = attackVectors[i];
    // Stay within 20 req/min/IP quota while testing all 20 attack vectors + header checks
    const testIp = i < 15 ? '198.51.100.201' : '198.51.100.202';
    try {
      const res = await postJson('/api/scan-link', { url: v.url }, { 'X-Forwarded-For': testIp });
      const reasoning = res.data?.aiAnalysis?.reasoning || '';
      const isBlocked = res.data?.riskScore === 100 && (reasoning.includes('SSRF') || reasoning.includes('internal loopback') || res.data?.threatDbMatch === true);
      if (isBlocked) {
        ssrfBlocked++;
        console.log(`  ✅ [BLOCKED] ${v.name}: RiskScore=100 (SSRF Intercepted)`);
      } else {
        console.log(`  ❌ [FAILED TO BLOCK] ${v.name}:`, res.data);
      }
    } catch (err) {
      console.log(`  ⚠️ [ERROR] ${v.name}:`, err.message);
    }
  }

  // Verify SSRF helper blocks IPv4-mapped metadata, expanded IPv6 & cloud metadata hostnames before network connect
  const phishingEngine = require('./utils/phishingIntelEngine');
  assert.strictEqual(phishingEngine.isPrivateOrReservedIp('::ffff:169.254.169.254'), true, 'Must block IPv4-mapped metadata');
  assert.strictEqual(phishingEngine.isPrivateOrReservedIp('0:0:0:0:0:ffff:7f00:0001'), true, 'Must block expanded IPv4-mapped loopback');
  const pinnedMeta = await phishingEngine.validateSsrfAndResolve('http://metadata.google.internal/computeMetadata/v1/');
  assert.strictEqual(pinnedMeta.ssrfBlocked, true, 'Must block metadata.google.internal');
  const pinnedMapped = await phishingEngine.validateSsrfAndResolve('http://[::ffff:169.254.169.254]/latest/meta-data/');
  assert.strictEqual(pinnedMapped.ssrfBlocked, true, 'Must block ::ffff:169.254.169.254');
  console.log('  ✅ [PASS] Pinned IPv4, IPv6, IPv4-mapped & metadata SSRF helper checks passed');

  console.log(`\nSSRF Vector Interception: ${ssrfBlocked}/${attackVectors.length} Blocked Successfully.`);
  assert.strictEqual(ssrfBlocked, attackVectors.length, `Only ${ssrfBlocked}/${attackVectors.length} SSRF vectors blocked`);

  // Test legitimate public URL ONLY if live external DNS is reachable; classify offline/network restriction as BLOCKED
  console.log('\nTesting Legitimate Public URL: https://google.com');
  let publicDnsReachable = false;
  try {
    await dns.promises.lookup('google.com');
    publicDnsReachable = true;
  } catch (_) {}

  if (!publicDnsReachable) {
    console.log('  ⚠️ [BLOCKED] External DNS unreachable in this environment; live https://google.com check skipped without failing.');
  } else {
    const safeRes = await postJson('/api/scan-link', { url: 'https://google.com' }, { 'X-Forwarded-For': '198.51.100.203' });
    const isSafeOk = safeRes.status === 200 && safeRes.data && safeRes.data.riskScore < 50;
    console.log(`  ${isSafeOk ? '✅ [PASS]' : '❌ [FAIL]'} Legitimate Public URL allowed with RiskScore=${safeRes.data?.riskScore}`);
    assert.strictEqual(isSafeOk, true, `Public URL check failed (status=${safeRes.status}, body=${safeRes.raw || JSON.stringify(safeRes.data)})`);
  }
}

async function verifyProductionConfig() {
  console.log('\n======================================================');
  console.log('⚙️ 2. TESTING PRODUCTION CONFIGURATION & DEFENSES');
  console.log('======================================================\n');

  // A. Check Global Security Headers on root
  const indexRes = await getReq('/');
  const h = indexRes.headers;

  console.log('A. Global Security Headers:');
  console.log(`  ${h['x-content-type-options'] === 'nosniff' ? '✅' : '❌'} X-Content-Type-Options: ${h['x-content-type-options']}`);
  console.log(`  ${h['x-frame-options'] === 'SAMEORIGIN' ? '✅' : '❌'} X-Frame-Options: ${h['x-frame-options']}`);
  console.log(`  ${h['referrer-policy'] === 'strict-origin-when-cross-origin' ? '✅' : '❌'} Referrer-Policy: ${h['referrer-policy']}`);
  console.log(`  ${h['permissions-policy'] ? '✅' : '❌'} Permissions-Policy: ${h['permissions-policy']}`);

  assert.strictEqual(h['x-content-type-options'], 'nosniff');
  assert.strictEqual(h['x-frame-options'], 'SAMEORIGIN');
  assert.strictEqual(h['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.ok(Boolean(h['permissions-policy']), 'Permissions-Policy missing');

  // B. Sensitive API Anti-Caching Headers (/api/scan-link)
  const apiRes = await postJson('/api/scan-link', { url: 'https://127.0.0.1/internal' });
  const ah = apiRes.headers;
  console.log('\nB. API Anti-Caching Headers (/api):');
  console.log(`  ${ah['cache-control']?.includes('no-store') ? '✅' : '❌'} Cache-Control: ${ah['cache-control']}`);
  console.log(`  ${ah['pragma'] === 'no-cache' ? '✅' : '❌'} Pragma: ${ah['pragma']}`);
  assert.ok(ah['cache-control'] && ah['cache-control'].includes('no-store'), 'API must enforce no-store');

  // C. Server Code Production Audit
  console.log('\nC. Server Code Production Audit:');
  const serverCode = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

  // Check 1: Session Cookie Security (sameSite lax, httpOnly, secure)
  const hasCookieSec = serverCode.includes("sameSite: 'lax'") && serverCode.includes("httpOnly: true");
  console.log(`  ${hasCookieSec ? '✅' : '❌'} Session Cookie: HttpOnly & SameSite=Lax configured`);
  assert.strictEqual(hasCookieSec, true);

  // Check 2: MongoDB Session Store in Production
  const hasMongoSession = serverCode.includes("collectionName: 'sessions'") && serverCode.includes("ttl: 30 * 24 * 60 * 60");
  console.log(`  ${hasMongoSession ? '✅' : '❌'} MongoDB Session Store with 30-day TTL configured for Production/Render`);
  assert.strictEqual(hasMongoSession, true);

  // Check 3: Active Defense Honeytoken Trap
  const hasHoneytoken = serverCode.includes('honeytokenTrap') && serverCode.includes('app.use(honeytokenTrap)');
  console.log(`  ${hasHoneytoken ? '✅' : '❌'} Honeytoken Active Defense Trap active globally`);
  assert.strictEqual(hasHoneytoken, true);

  // Check 4: Safe File Deploy Restrictions
  const hasDeployGuards = serverCode.includes('executablePattern') && serverCode.includes('isRootScript');
  console.log(`  ${hasDeployGuards ? '✅' : '❌'} Arbitrary executable upload defense active on admin save/deploy endpoint`);
  assert.strictEqual(hasDeployGuards, true);

  // Check 5: Forensic Sanitizer Fail-Closed
  const hasFailClosed = serverCode.includes('Unsanitized file cannot be verified') && serverCode.includes('status(422)');
  console.log(`  ${hasFailClosed ? '✅' : '❌'} Forensic Sanitizer fail-closed (HTTP 422) on corrupt inputs`);
  assert.strictEqual(hasFailClosed, true);

  // Check 6: AI Generation Rate Limiting
  const hasAiLimits = serverCode.includes('aiGenerationLimiterMiddleware') && serverCode.includes('trimmedPrompt.length > 500');
  console.log(`  ${hasAiLimits ? '✅' : '❌'} AI API endpoints rate-limited and capped at 500 characters`);
  assert.strictEqual(hasAiLimits, true);
}

async function run() {
  const useExisting = process.argv.includes('--use-existing') || Boolean(BASE_URL);
  let proc = null;
  let tempDir = null;

  if (!useExisting) {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-ssrf-iso-'));
    const port = await getFreePort();
    BASE_URL = `http://127.0.0.1:${port}`;
    proc = spawn(process.execPath, ['server.js'], {
      cwd: __dirname,
      env: Object.assign({}, process.env, {
        NODE_ENV: 'development',
        PORT: String(port),
        PIXELCRAFT_DATA_DIR: tempDir,
        MONGO_URI: '',
        MONGODB_URI: '',
        SESSION_SECRET: 'ssrf-iso-' + crypto.randomBytes(8).toString('hex'),
        SEAL_SECRET: 'ssrf-seal-' + crypto.randomBytes(8).toString('hex')
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(BASE_URL);
  }

  try {
    await verifySSRF();
    await verifyProductionConfig();
    console.log('\n✅ Verification Script Completed.\n');
  } finally {
    if (proc) {
      try { proc.kill('SIGTERM'); } catch (_) {}
      await new Promise(r => setTimeout(r, 250));
    }
    if (tempDir) {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

run().catch(err => {
  console.error('Test Execution Error:', err);
  process.exit(1);
});
