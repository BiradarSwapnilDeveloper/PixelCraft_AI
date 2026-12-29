// Enterprise Control Room v2 & Telemetry Integration Verification Suite
// Run via: node test_controlroom_v2.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

// Isolate local fallback files from Git-tracked data/*.json before loading telemetryStore
const ISOLATED_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pxcrv2-data-'));
process.env.PIXELCRAFT_DATA_DIR = ISOLATED_DATA_DIR;

const { TOOLS, resolveToolId } = require('./utils/toolRegistry');
const { sanitizeTelemetryInput, recordTelemetryEvent, purgeUserTelemetry, fetchEvents, maskIpAddress, extractClientIp } = require('./utils/telemetryStore');

const TEST_PORT = 18947;
const TEST_ADMIN_KEY = 'TestControlRoomSecret_2026!';

function httpReq(method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = Object.assign({}, headers);
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: urlPath,
      method,
      headers: reqHeaders
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('🛰️ Starting Enterprise Control Room v2 Test Suite...\n');
  let passed = 0;
  let total = 0;

  function check(name, fn) {
    total++;
    try {
      fn();
      console.log(`  ✅ [PASS] ${name}`);
      passed++;
    } catch (e) {
      console.error(`  ❌ [FAIL] ${name}:`, e.message);
    }
  }

  async function asyncCheck(name, fn) {
    total++;
    try {
      await fn();
      console.log(`  ✅ [PASS] ${name}`);
      passed++;
    } catch (e) {
      console.error(`  ❌ [FAIL] ${name}:`, e.message);
    }
  }

  // Unit tests
  check('All 16 tools are registered and exist in public/tools/', () => {
    assert.strictEqual(TOOLS.length, 16, `Expected 16 tools, got ${TOOLS.length}`);
    const ids = new Set(TOOLS.map(t => t.toolId));
    assert.strictEqual(ids.size, 16, 'All toolIds must be unique');
    TOOLS.forEach(t => {
      const fp = path.join(__dirname, 'public', 'tools', t.file);
      assert.ok(fs.existsSync(fp), `Missing tool HTML file: ${t.file}`);
      assert.strictEqual(resolveToolId(t.name), t.toolId, `Alias resolution failed for ${t.name}`);
    });
  });

  check('Telemetry sanitizer strips sensitive PII/content fields', () => {
    const clean = sanitizeTelemetryInput({
      toolId: 'qr-generator',
      eventType: 'feature_use',
      subFeature: 'payload:upi',
      mode: 'vault',
      outputFormat: 'PNG',
      activeDeltaSeconds: 18,
      filename: 'secret_passport.jpg',
      url: 'https://private.example/token=123',
      password: 'MySecretPassword',
      upi: 'user@upi',
      secret: 'top-secret'
    });
    assert.ok(clean, 'Sanitized output must exist');
    assert.strictEqual(clean.toolId, 'qr-generator');
    assert.strictEqual(clean.subFeature, 'payload:upi');
    assert.strictEqual(clean.outputFormat, 'png');
    assert.strictEqual(clean.activeDeltaSeconds, 18);
    assert.strictEqual(clean.filename, undefined);
    assert.strictEqual(clean.url, undefined);
    assert.strictEqual(clean.password, undefined);
    assert.strictEqual(clean.upi, undefined);
    assert.strictEqual(clean.secret, undefined);
  });

  check('Proxy IP extractor avoids internal 10.x.x.x proxy hops and blocks direct spoofing', () => {
    const multiHop = extractClientIp({
      socket: { remoteAddress: '::ffff:10.198.176.22' },
      headers: { 'x-forwarded-for': '10.194.69.114, 152.56.7.131, 10.192.148.7' }
    });
    assert.strictEqual(multiHop, '152.56.7.131', 'Must extract first public IP instead of internal 10.x.x.x hop');

    const cfProxied = extractClientIp({
      socket: { remoteAddress: '10.198.176.22' },
      headers: { 'cf-connecting-ip': '203.0.113.90', 'x-forwarded-for': '198.51.100.1' }
    });
    assert.strictEqual(cfProxied, '203.0.113.90', 'Must prefer CF-Connecting-IP when behind proxy');

    const directUntrusted = extractClientIp({
      socket: { remoteAddress: '203.0.113.55' },
      headers: { 'x-forwarded-for': '1.2.3.4' }
    });
    assert.strictEqual(directUntrusted, '203.0.113.55', 'Must ignore spoofed XFF from direct public socket');
  });

  await asyncCheck('Telemetry opt-out skips recording and purgeUserTelemetry cascade-deletes user events', async () => {
    const uidDelete = '507f1f77bcf86cd799439011';
    const uidKeep = '507f1f77bcf86cd799439022';
    const optedReq = {
      isAuthenticated: () => true,
      user: { _id: uidDelete, email: 'opt@example.com', name: 'Opted', telemetryOptOut: true }
    };
    const resOpt = await recordTelemetryEvent({ toolId: 'qr-generator', eventType: 'session_start', sessionId: 'opt_sid_1' }, optedReq);
    assert.strictEqual(resOpt.optedOut, true, 'Opted-out user must skip recording');

    const delReq = {
      isAuthenticated: () => true,
      user: { _id: uidDelete, email: 'del@example.com', name: 'Del', telemetryOptOut: false }
    };
    const keepReq = {
      isAuthenticated: () => true,
      user: { _id: uidKeep, email: 'keep@example.com', name: 'Keep', telemetryOptOut: false }
    };
    await recordTelemetryEvent({ toolId: 'qr-generator', eventType: 'complete', sessionId: 'del_sid_1', outputFormat: 'png' }, delReq);
    await recordTelemetryEvent({ toolId: 'qr-generator', eventType: 'complete', sessionId: 'keep_sid_1', outputFormat: 'png' }, keepReq);

    await purgeUserTelemetry(uidDelete);
    const delRemaining = await fetchEvents({ userId: uidDelete }, 'all', 100);
    const keepRemaining = await fetchEvents({ userId: uidKeep }, 'all', 100);
    assert.strictEqual(delRemaining.length, 0, 'All events for deleted user must be purged');
    assert.ok(keepRemaining.length >= 1, 'Other users telemetry must remain intact');
    await purgeUserTelemetry(uidKeep);
  });

  // Launch isolated server instance using ISOLATED_DATA_DIR
  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: Object.assign({}, process.env, {
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
      ADMIN_PASSWORD: TEST_ADMIN_KEY,
      PIXELCRAFT_DATA_DIR: ISOLATED_DATA_DIR,
      MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_test_db'
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverReady = false;
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 250));
    try {
      const ping = await httpReq('GET', '/api/admin/status');
      if (ping.status === 200) {
        serverReady = true;
        break;
      }
    } catch (e) { }
  }

  try {
    await asyncCheck('Server starts cleanly and responds to status probe', async () => {
      assert.strictEqual(serverReady, true, 'Server did not start in time');
    });

    await asyncCheck('Unauthenticated requests fail closed on gate, assets, and admin APIs', async () => {
      const gate = await httpReq('GET', '/controlroommanage');
      assert.strictEqual(gate.status, 200);
      assert.strictEqual(gate.body.includes('Mission Control Room'), false, 'Must serve gate, not dashboard');

      const asset = await httpReq('GET', '/controlroom-assets/controlroom.js');
      assert.strictEqual(asset.status, 401);

      const api = await httpReq('GET', '/api/admin/overview');
      assert.strictEqual(api.status, 401);
    });

    let cookieHeader = '';
    let csrfToken = '';

    await asyncCheck('Admin login establishes session cookie & CSRF token and unlocks dashboard + assets', async () => {
      const login = await httpReq('POST', '/api/admin/login', {}, { password: TEST_ADMIN_KEY });
      assert.strictEqual(login.status, 200);
      const parsed = JSON.parse(login.body);
      assert.strictEqual(parsed.success, true);
      assert.ok(parsed.csrfToken && parsed.csrfToken.length >= 32);
      csrfToken = parsed.csrfToken;

      const rawSetCookie = login.headers['set-cookie'];
      assert.ok(rawSetCookie && rawSetCookie.length > 0, 'Session cookie must be set');
      cookieHeader = rawSetCookie.map(c => c.split(';')[0]).join('; ');

      const dash = await httpReq('GET', '/controlroommanage', { Cookie: cookieHeader });
      assert.strictEqual(dash.status, 200);
      assert.ok(dash.body.includes('PixelCraft Control Room'), 'Authenticated user receives Mission Control Room');

      const jsAsset = await httpReq('GET', '/controlroom-assets/controlroom.js', { Cookie: cookieHeader });
      assert.strictEqual(jsAsset.status, 200);
    });

    await asyncCheck('Telemetry ingestion records watch time, sub-features, journeys & blog attribution', async () => {
      const sid = 'test_sess_' + Date.now();
      const r1 = await httpReq('POST', '/api/telemetry/event', {}, {
        sessionId: sid,
        toolId: 'qr-generator',
        eventType: 'feature_use',
        subFeature: 'payload:upi',
        mode: 'vault',
        outputFormat: 'png',
        activeDeltaSeconds: 42,
        idleDeltaSeconds: 5,
        sourceBlog: 'qr-code-security-quishing-and-malicious-redirects.html',
        deviceType: 'desktop',
        browser: 'Chrome',
        os: 'Windows'
      });
      assert.ok(r1.status === 200 || r1.status === 204, `Expected 200/204, got ${r1.status}`);

      const r2 = await httpReq('POST', '/api/telemetry/heartbeat', {}, {
        sessionId: sid,
        toolId: 'image-compressor',
        previousToolId: 'qr-generator',
        eventType: 'heartbeat',
        activeDeltaSeconds: 25,
        deviceType: 'tablet',
        browser: 'Safari',
        os: 'iOS'
      });
      assert.ok(r2.status === 200 || r2.status === 204, `Expected 200/204, got ${r2.status}`);

      // Additional QR heartbeats + complete + second Compressor heartbeat to test deduping against double-counting
      await httpReq('POST', '/api/telemetry/event', {}, {
        sessionId: sid,
        toolId: 'qr-generator',
        eventType: 'complete',
        mode: 'vault',
        outputFormat: 'png',
        sizeBucket: '20KB-50KB',
        sourceBlog: 'qr-code-security-quishing-and-malicious-redirects.html',
        activeDeltaSeconds: 3
      });
      await httpReq('POST', '/api/telemetry/heartbeat', {}, {
        sessionId: sid,
        toolId: 'qr-generator',
        eventType: 'heartbeat',
        mode: 'vault',
        outputFormat: 'png',
        sizeBucket: '20KB-50KB',
        sourceBlog: 'qr-code-security-quishing-and-malicious-redirects.html',
        activeDeltaSeconds: 15
      });
      await httpReq('POST', '/api/telemetry/heartbeat', {}, {
        sessionId: sid,
        toolId: 'qr-generator',
        eventType: 'session_end',
        mode: 'vault',
        outputFormat: 'png',
        sizeBucket: '20KB-50KB',
        activeDeltaSeconds: 2
      });
      await httpReq('POST', '/api/telemetry/heartbeat', {}, {
        sessionId: sid,
        toolId: 'image-compressor',
        previousToolId: 'qr-generator',
        eventType: 'heartbeat',
        activeDeltaSeconds: 15
      });

      const radar = await httpReq('GET', '/api/admin/live-radar', { Cookie: cookieHeader });
      assert.strictEqual(radar.status, 200);
      const radarJson = JSON.parse(radar.body);
      assert.ok(radarJson.sessions.some(s => s.sessionId === sid && s.toolId === 'image-compressor'), 'Live radar must detect active session');
    });

    await asyncCheck('Overview & all 16 per-tool analytics endpoints return 200 with structured metrics', async () => {
      const ov = await httpReq('GET', '/api/admin/overview?range=7d', { Cookie: cookieHeader });
      assert.strictEqual(ov.status, 200);
      const ovData = JSON.parse(ov.body);
      assert.strictEqual(ovData.toolMatrix.length, 16, 'Overview toolMatrix must cover all 16 tools');
      assert.ok(ovData.kpis.totalActiveSeconds >= 67, 'Active watch time should aggregate recorded deltas');
      assert.ok(ovData.journeys.length >= 1, 'Multi-tool journey qr-generator -> image-compressor must be recorded');
      assert.ok(ovData.blogAttribution.length >= 1, 'Blog attribution must be recorded');

      for (const tool of TOOLS) {
        const tRes = await httpReq('GET', `/api/admin/tools/${tool.toolId}/analytics?range=7d`, { Cookie: cookieHeader });
        assert.strictEqual(tRes.status, 200, `Failed analytics for ${tool.toolId}`);
        const tJson = JSON.parse(tRes.body);
        assert.strictEqual(tJson.tool.toolId, tool.toolId);
      }

      const qrRes = await httpReq('GET', '/api/admin/tools/qr-generator/analytics?range=7d', { Cookie: cookieHeader });
      const qrJson = JSON.parse(qrRes.body);
      assert.ok(qrJson.subFeatures.some(s => s.label === 'payload:upi'), 'QR sub-feature payload:upi must appear');
      const vaultMode = qrJson.modes.find(m => m.label === 'vault');
      assert.strictEqual(vaultMode ? vaultMode.count : 0, 1, 'QR mode vault must count once per session (not per heartbeat)');
      const pngFmt = qrJson.outputFormats.find(f => f.label === 'png');
      assert.strictEqual(pngFmt ? pngFmt.count : 0, 1, 'PNG format must count only once on complete/download');
      const sizeBucket = qrJson.sizeBuckets.find(b => b.label === '20KB-50KB');
      assert.strictEqual(sizeBucket ? sizeBucket.count : 0, 1, 'Size bucket must not double-count heartbeats');
      const blogHit = qrJson.blogSources.find(b => b.label === 'qr-code-security-quishing-and-malicious-redirects.html');
      assert.strictEqual(blogHit ? blogHit.count : 0, 1, 'Blog attribution must count once per session');
      const nextComp = qrJson.nextTools.find(n => n.label === 'Compressor');
      assert.strictEqual(nextComp ? nextComp.count : 0, 1, 'Next-tool transition must count once per session');

      // Privacy self-service routes require user session
      const prefUnauth = await httpReq('POST', '/api/user/telemetry-preference', {}, { optOut: true });
      assert.strictEqual(prefUnauth.status, 401, 'Telemetry preference endpoint requires auth');
      const delUnauth = await httpReq('POST', '/api/user/delete', {}, {});
      assert.strictEqual(delUnauth.status, 401, 'Self-service account delete requires auth');
    });

    await asyncCheck('Per-tool maintenance policy enforces 503 for guests and CSRF protection on mutation', async () => {
      // Mutation without CSRF must fail 403
      const noCsrf = await httpReq('POST', '/api/admin/tool-configs', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`
      }, { toolPolicies: { 'color-palette': { accessMode: 'maintenance' } } });
      assert.strictEqual(noCsrf.status, 403);

      // Mutation with CSRF succeeds
      const withCsrf = await httpReq('POST', '/api/admin/tool-configs', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, {
        toolPolicies: { 'color-palette': { accessMode: 'maintenance', maintenanceMessage: 'Test maintenance check' } },
        siteBroadcast: { enabled: true, scope: 'all', severity: 'info', message: 'Maintenance test notice' }
      });
      assert.strictEqual(withCsrf.status, 200);

      // Non-admin visitor gets 503 on color-palette
      const guestTool = await httpReq('GET', '/tools/color-palette.html');
      assert.strictEqual(guestTool.status, 503);
      assert.ok(guestTool.body.includes('Test maintenance check'));

      // Public site config exposes active broadcast
      const pubCfg = await httpReq('GET', '/api/site-config/public');
      assert.strictEqual(pubCfg.status, 200);
      assert.strictEqual(JSON.parse(pubCfg.body).broadcast.message, 'Maintenance test notice');

      // Restore color-palette back to public and disable broadcast
      const restore = await httpReq('POST', '/api/admin/tool-configs', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, {
        toolPolicies: { 'color-palette': { accessMode: 'public', enabled: true } },
        siteBroadcast: { enabled: false, message: '' }
      });
      assert.strictEqual(restore.status, 200);
      const guestRestored = await httpReq('GET', '/tools/color-palette.html');
      assert.strictEqual(guestRestored.status, 200);
    });

    await asyncCheck('Ops endpoints (PDF vault, System Health, Diagnostics, Audit Logs, Export CSV) succeed', async () => {
      const pdfs = await httpReq('GET', '/api/admin/pdfs', { Cookie: cookieHeader });
      assert.strictEqual(pdfs.status, 200);

      const health = await httpReq('GET', '/api/admin/system-health', { Cookie: cookieHeader });
      assert.strictEqual(health.status, 200);
      assert.ok(JSON.parse(health.body).runtime.nodeVersion);

      const diag = await httpReq('POST', '/api/admin/run-diagnostics', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, {});
      assert.strictEqual(diag.status, 200);
      assert.ok(JSON.parse(diag.body).checks.sharp);

      const audit = await httpReq('GET', '/api/admin/audit-logs', { Cookie: cookieHeader });
      assert.strictEqual(audit.status, 200);
      assert.ok(JSON.parse(audit.body).logs.length >= 1);

      const csv = await httpReq('GET', '/api/admin/export/telemetry?format=csv', { Cookie: cookieHeader });
      assert.strictEqual(csv.status, 200);
      assert.ok(csv.body.includes('toolId,toolName,eventType'));
    });

    await asyncCheck('Forensic attribution API resolves forensicId, IP address, and timestamp window', async () => {
      const fid = 'PX-VID-TEST' + Date.now().toString(36).toUpperCase();
      const postRes = await httpReq('POST', '/api/telemetry/event', {
        'X-Forwarded-For': '203.0.113.42'
      }, {
        sessionId: 'forensic_sess_' + Date.now(),
        toolId: 'audio-steganography',
        eventType: 'complete',
        mode: 'video',
        outputFormat: 'mp4',
        forensicId: fid,
        activeDeltaSeconds: 12
      });
      assert.strictEqual(postRes.status, 200);

      const lookupExact = await httpReq('POST', '/api/admin/forensic/lookup', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, { forensicId: fid, toolHint: 'audio-steganography' });
      assert.strictEqual(lookupExact.status, 200);
      const exactJson = JSON.parse(lookupExact.body);
      assert.strictEqual(exactJson.found, true, 'Exact forensicId must match telemetry event');
      assert.strictEqual(exactJson.matchedBy, 'exact_forensic_id');
      assert.strictEqual(exactJson.event.forensicId, fid);
      assert.strictEqual(exactJson.event.ipAddress, '203.0.113.42', 'Recorded client IP must match');

      const lookupWindow = await httpReq('POST', '/api/admin/forensic/lookup', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, { forensicId: 'PX-VID-NONEXISTENT99', toolHint: 'audio-steganography', fileTimestamp: Date.now() });
      assert.strictEqual(lookupWindow.status, 200);
      const winJson = JSON.parse(lookupWindow.body);
      assert.strictEqual(winJson.matchedBy, 'timestamp_window');
      assert.ok(Array.isArray(winJson.probableCandidates) && winJson.probableCandidates.length >= 1, 'Timestamp window fallback must list probable session');

      // Verify Guest Session & IP 360 Trace endpoint + overview recentGuestActivity
      const ov2 = JSON.parse((await httpReq('GET', '/api/admin/overview?range=7d', { Cookie: cookieHeader })).body);
      assert.ok(Array.isArray(ov2.recentGuestActivity) && ov2.recentGuestActivity.length >= 1, 'Overview must return recentGuestActivity');

      const guestSid = exactJson.event.sessionId;
      const traceRes = await httpReq('GET', `/api/admin/guests/trace?sessionId=${encodeURIComponent(guestSid)}`, { Cookie: cookieHeader });
      assert.strictEqual(traceRes.status, 200);
      const traceJson = JSON.parse(traceRes.body);
      assert.strictEqual(traceJson.summary.ipAddress, '203.0.113.42');
      assert.ok(traceJson.summary.location && traceJson.summary.location.city && traceJson.summary.location.country, 'Guest trace summary must include resolved Geo location object');
      assert.ok(traceJson.forensicIds.includes(fid), 'Guest trace must list forensicIds created in session');
      assert.ok(traceJson.timeline.length >= 1, 'Guest trace must include chronological timeline');

      const geoCheck = await httpReq('GET', '/api/admin/geo-lookup?ip=127.0.0.1', { Cookie: cookieHeader });
      assert.strictEqual(geoCheck.status, 200);
      assert.strictEqual(JSON.parse(geoCheck.body).location.city, 'Localhost');
    });

    await asyncCheck('Privacy-Safe Guest Mode: /24 & /48 IP masking, DNT/GPC suppression, strict consent & 30d TTL', async () => {
      assert.strictEqual(maskIpAddress('198.51.100.77'), '198.51.100.0/24');
      assert.strictEqual(maskIpAddress('2001:db8:85a3:1:2:8a2e:370:7334'), '2001:db8:85a3::/48');

      // Server-side Sec-GPC / DNT enforcement skips telemetry storage
      const gpcRes = await recordTelemetryEvent(
        { toolId: 'qr-generator', eventType: 'session_start', sessionId: 'gpc_blocked_' + Date.now() },
        { headers: { 'sec-gpc': '1', 'x-forwarded-for': '198.51.100.88' } }
      );
      assert.strictEqual(gpcRes.optedOut, true, 'Sec-GPC: 1 must suppress server telemetry recording');

      // Normal consented guest session without forensicId stores masked /24 IP, transient geo, 30d TTL, and blocks Same-IP account linking
      const maskedSid = 'masked_guest_' + Date.now();
      const postMasked = await httpReq('POST', '/api/telemetry/event', {
        'X-Forwarded-For': '198.51.100.77'
      }, {
        sessionId: maskedSid,
        toolId: 'image-compressor',
        eventType: 'complete',
        outputFormat: 'webp',
        activeDeltaSeconds: 18
      });
      assert.strictEqual(postMasked.status, 200);

      const maskedTrace = await httpReq('GET', `/api/admin/guests/trace?sessionId=${encodeURIComponent(maskedSid)}`, { Cookie: cookieHeader });
      assert.strictEqual(maskedTrace.status, 200);
      const maskedJson = JSON.parse(maskedTrace.body);
      assert.strictEqual(maskedJson.summary.ipAddress, '198.51.100.0/24', 'Normal guest IP must be stored as /24 masked subnet');
      assert.strictEqual(maskedJson.summary.ipMasked, true, 'Normal guest session must set ipMasked=true');
      assert.strictEqual(maskedJson.summary.correlationRestricted, true, 'Same-IP account correlation must be restricted for normal guests');
      assert.strictEqual(maskedJson.sameIpUsers.length, 0, 'Normal guests must never cross-link signed-in accounts');
      assert.ok(maskedJson.summary.location && maskedJson.summary.location.city === 'Test Network', 'Masked guest must still retain transient Geo metadata');

      const directRec = await recordTelemetryEvent(
        { toolId: 'qr-generator', eventType: 'complete', sessionId: 'ttl_check_' + Date.now() },
        { headers: { 'x-forwarded-for': '198.51.100.55' } }
      );
      assert.strictEqual(directRec.ok, true);
      const storedMasked = await fetchEvents({ toolId: 'qr-generator' }, 'all', 20);
      const ttlMatch = storedMasked.find(e => e.ipAddress === '198.51.100.0/24' && e.expiresAt);
      assert.ok(ttlMatch, 'Normal guest event must persist masked subnet & expiresAt');
      const ttlDays = (new Date(ttlMatch.expiresAt).getTime() - new Date(ttlMatch.timestamp).getTime()) / 86400000;
      assert.ok(ttlDays >= 29 && ttlDays <= 31, `Expected 30-day guest TTL, got ${ttlDays.toFixed(1)}d`);

      // Client JS enforces strict opt-in consent and browser DNT/GPC signals before guest tracking
      const utilsJs = fs.readFileSync(path.join(__dirname, 'public', 'js', 'utils.js'), 'utf8');
      assert.ok(utilsJs.includes('hasExplicitConsent') && utilsJs.includes('hasPrivacyBrowserSignal'), 'Client telemetry must enforce opt-in consent and DNT/GPC');
    });

    await asyncCheck('Site-Wide Real-Time Tracking: website pages appear in Live Radar with tool/website breakdown', async () => {
      const homeSid = 'site_home_' + Date.now();
      const contactSid = 'site_contact_' + Date.now();
      const toolSid = 'tool_qr_' + Date.now();

      const r1 = await httpReq('POST', '/api/telemetry/event', {}, {
        sessionId: homeSid,
        toolId: 'site-homepage',
        eventType: 'session_start'
      });
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(JSON.parse(r1.body).ok, true);

      const r2 = await httpReq('POST', '/api/telemetry/event', {}, {
        sessionId: contactSid,
        toolId: 'site-contact',
        eventType: 'session_start'
      });
      assert.strictEqual(r2.status, 200);

      const r3 = await httpReq('POST', '/api/telemetry/event', {}, {
        sessionId: toolSid,
        toolId: 'qr-generator',
        eventType: 'session_start'
      });
      assert.strictEqual(r3.status, 200);

      const radarRes = await httpReq('GET', '/api/admin/live-radar', { Cookie: cookieHeader });
      assert.strictEqual(radarRes.status, 200);
      const radar = JSON.parse(radarRes.body);
      assert.ok(radar.stats && typeof radar.stats.total === 'number', 'Live radar must return stats breakdown');
      assert.ok(radar.stats.website >= 2, `Expected >=2 website visitors, got ${radar.stats.website}`);
      assert.ok(radar.stats.tools >= 1, `Expected >=1 tool visitors, got ${radar.stats.tools}`);

      const homeEntry = radar.sessions.find(s => s.sessionId === homeSid);
      assert.ok(homeEntry, 'Homepage session must appear in live radar');
      assert.strictEqual(homeEntry.isSitePage, true);
      assert.strictEqual(homeEntry.toolName, 'PixelCraft Homepage');

      const ovRes = await httpReq('GET', '/api/admin/overview?range=24h', { Cookie: cookieHeader });
      assert.strictEqual(ovRes.status, 200);
      const ov = JSON.parse(ovRes.body);
      assert.ok(ov.kpis.liveUsersNow >= 3, 'Overview liveUsersNow must include both tool and website visitors');
      assert.ok(ov.kpis.liveWebsiteNow >= 2, 'Overview liveWebsiteNow must count website visitors');
      assert.ok(ov.kpis.liveToolsNow >= 1, 'Overview liveToolsNow must count tool visitors');
    });

    await asyncCheck('Control Room 5x failed password lockout logs real IP, device, location & allows unlock', async () => {
      const attackerHeaders = {
        'X-Forwarded-For': '198.51.100.99, 10.198.176.22',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
      };
      const badPass = 'SuperWrongSecret999';

      for (let i = 1; i <= 5; i++) {
        const res = await httpReq('POST', '/api/admin/login', attackerHeaders, { password: badPass });
        assert.strictEqual(res.status, 401, `Attempt ${i} should return 401`);
      }

      const blockedRes = await httpReq('POST', '/api/admin/login', attackerHeaders, { password: badPass });
      assert.strictEqual(blockedRes.status, 429, '6th attempt must return 429 lockout');

      const traceRes = await httpReq('GET', '/api/admin/security/login-attempts?limit=30', { Cookie: cookieHeader });
      assert.strictEqual(traceRes.status, 200);
      const trace = JSON.parse(traceRes.body);
      assert.strictEqual(trace.success, true);

      assert.ok(
        trace.activeLockouts.some(l => l.ipAddress === '198.51.100.99' && l.attempts === 5),
        'Active lockouts must key by real client IP 198.51.100.99 rather than 10.198.176.22'
      );

      const attackerLogs = trace.logs.filter(l => l.ipAddress === '198.51.100.99');
      assert.ok(attackerLogs.some(l => l.action === 'ADMIN_LOGIN_FAILED'), 'Must log failed attempts');
      const lockedLog = attackerLogs.find(l => l.action === 'ADMIN_LOGIN_LOCKED');
      assert.ok(lockedLog, '5th attempt must log ADMIN_LOGIN_LOCKED');
      assert.strictEqual(lockedLog.details.attemptCount, 5);
      assert.strictEqual(lockedLog.details.device.browser, 'Chrome');
      assert.strictEqual(lockedLog.details.device.os, 'Windows');
      assert.ok(lockedLog.details.location && lockedLog.details.location.city === 'Test Network');
      assert.ok(attackerLogs.some(l => l.action === 'ADMIN_LOGIN_BLOCKED'), 'Must log blocked attempt during lockout');
      assert.strictEqual(JSON.stringify(trace.logs).includes(badPass), false, 'Entered password must never be stored in logs');

      const unlockRes = await httpReq('POST', '/api/admin/security/unlock-ip', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, { ip: '198.51.100.99' });
      assert.strictEqual(unlockRes.status, 200);
      assert.strictEqual(JSON.parse(unlockRes.body).cleared, true);

      const postUnlockRes = await httpReq('GET', '/api/admin/security/login-attempts?limit=10', { Cookie: cookieHeader });
      const postUnlock = JSON.parse(postUnlockRes.body);
      assert.strictEqual(postUnlock.activeLockouts.some(l => l.ipAddress === '198.51.100.99'), false, 'Lockout must be cleared after unlock');
    });

    await asyncCheck('Guest Visit Telegram rule toggle & /api/admin/telegram/test-guest security gate', async () => {
      const cfgGet = await httpReq('GET', '/api/admin/tool-configs', { Cookie: cookieHeader });
      assert.strictEqual(cfgGet.status, 200);
      const cfgJson = JSON.parse(cfgGet.body);
      assert.strictEqual(cfgJson.config.telegramRules.guestVisit, true, 'guestVisit Telegram rule must default to true');

      const toggleOff = await httpReq('POST', '/api/admin/tool-configs', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, { telegramRules: { guestVisit: false } });
      assert.strictEqual(toggleOff.status, 200);
      assert.strictEqual(JSON.parse(toggleOff.body).config.telegramRules.guestVisit, false);

      const toggleOn = await httpReq('POST', '/api/admin/tool-configs', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, { telegramRules: { guestVisit: true } });
      assert.strictEqual(toggleOn.status, 200);
      assert.strictEqual(JSON.parse(toggleOn.body).config.telegramRules.guestVisit, true);

      const anonGuestTest = await httpReq('POST', '/api/admin/telegram/test-guest', {}, {});
      assert.strictEqual(anonGuestTest.status, 401, 'Anonymous test-guest call must fail 401');

      const noCsrfGuestTest = await httpReq('POST', '/api/admin/telegram/test-guest', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`
      }, {});
      assert.strictEqual(noCsrfGuestTest.status, 403, 'Missing CSRF on test-guest must fail 403');

      const authGuestTest = await httpReq('POST', '/api/admin/telegram/test-guest', {
        Cookie: cookieHeader,
        Origin: `http://127.0.0.1:${TEST_PORT}`,
        'X-Admin-CSRF-Token': csrfToken
      }, {});
      assert.strictEqual(authGuestTest.status, 200);
      const authGuestJson = JSON.parse(authGuestTest.body);
      assert.strictEqual(typeof authGuestJson.mapSent, 'boolean');
    });


  } finally {
    try { serverProc.kill(); } catch (e) {}
    try { fs.rmSync(ISOLATED_DATA_DIR, { recursive: true, force: true }); } catch (e) {}
  }

  console.log(`\n📊 Control Room v2 Suite Summary: ${passed}/${total} Tests Passed.`);
  if (passed === total) {
    console.log('🎉 ALL CONTROL ROOM V2 INTEGRATION TESTS PASSED!\n');
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runTests();
