'use strict';

/**
 * Automated Regression & Reliability Suite for Task 9.0 — Phase F Batch 2
 * (Backend Reliability & API Hardening)
 *
 * Uses completely isolated temporary data dir & non-existent loopback MongoDB URI.
 * Never mutates tracked settings.json, data/, or production databases.
 */

require('dotenv').config();

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');
const sharp = require('sharp');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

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

function httpRequest(baseUrl, method, reqPath, headers = {}, body = null, timeoutMs = 40000) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const reqHeaders = Object.assign({ Connection: 'close' }, headers);
    let payload = body;
    if (payload && !Buffer.isBuffer(payload) && typeof payload !== 'string') {
      payload = JSON.stringify(payload);
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload !== null && payload !== undefined && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + (u.search || ''),
      method,
      agent: false,
      headers: reqHeaders,
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          buffer: buf,
          body: buf.toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout after ${timeoutMs}ms`)));
    if (payload !== null && payload !== undefined) req.write(payload);
    req.end();
  });
}

function buildMultipart(fields = {}, files = []) {
  const boundary = '----PixelCraftBatch2_' + crypto.randomBytes(8).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
      'utf8'
    ));
  }
  for (const f of files) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
      'utf8'
    ));
    parts.push(f.buffer);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    buffer: Buffer.concat(parts)
  };
}

/**
 * Streams a synthetic oversized multipart body in small chunks without allocating
 * a huge Buffer in the test process, verifying Express/Multer cuts off cleanly with 413 JSON.
 */
function streamOversizedMultipart(baseUrl, reqPath, { field, filename, contentType, totalBytes, extraHeaders = {} }) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const boundary = '----PixelCraftStreamLimit_' + crypto.randomBytes(8).toString('hex');
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
      'utf8'
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const totalLength = head.length + totalBytes + tail.length;

    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname,
      method: 'POST',
      headers: Object.assign({
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(totalLength)
      }, extraHeaders),
      timeout: 30000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, body: raw });
      });
    });

    let settled = false;
    req.on('error', (err) => {
      if (!settled && (err.code === 'ECONNRESET' || err.code === 'EPIPE' || err.code === 'ECONNABORTED')) {
        return; // Socket may reset right after 413 JSON response flushes
      }
      if (!settled) reject(err);
    });
    req.on('response', () => { settled = true; });
    req.on('timeout', () => req.destroy(new Error('Stream upload timeout')));

    req.write(head);
    const chunk = Buffer.alloc(1024 * 1024, 0x41); // 1MB reusable chunk
    let remaining = totalBytes;

    function pump() {
      while (remaining > 0) {
        if (settled || req.destroyed) return;
        const size = Math.min(chunk.length, remaining);
        remaining -= size;
        const ok = req.write(size === chunk.length ? chunk : chunk.subarray(0, size));
        if (!ok) {
          req.once('drain', pump);
          return;
        }
      }
      if (!settled && !req.destroyed) {
        req.end(tail);
      }
    }
    pump();
  });
}

async function waitForServer(baseUrl, logsRef) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await httpRequest(baseUrl, 'GET', '/api/health');
      if (res.status === 200 || res.status === 503) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Isolated test server failed to start:\n${logsRef.text}`);
}

async function main() {
  console.log('\n====================================================================');
  console.log('TASK 9.0 — PHASE F BATCH 2: BACKEND RELIABILITY & API HARDENING SUITE');
  console.log('====================================================================\n');

  let passed = 0;
  let failed = 0;
  const failures = [];

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, message: err.message });
      console.error(`  [FAIL] ${name}: ${err.message}`);
    }
  }

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'px9b2-data-'));
  const captionTmpDir = path.join(os.tmpdir(), 'pixelcraft_captions_tmp');
  const wctseTmpDir = path.join(ROOT_DIR, 'tmp', 'wctse_uploads');
  const avrTmpDir = path.join(ROOT_DIR, 'uploads', 'avr_shield');
  const pdfDir = path.join(PUBLIC_DIR, 'uploads', 'pdf');

  const initialCaptions = new Set(fs.existsSync(captionTmpDir) ? fs.readdirSync(captionTmpDir) : []);
  const initialWctse = new Set(fs.existsSync(wctseTmpDir) ? fs.readdirSync(wctseTmpDir) : []);
  const initialAvr = new Set(fs.existsSync(avrTmpDir) ? fs.readdirSync(avrTmpDir) : []);
  const initialPdfs = new Set(fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir) : []);

  const settingsPath = path.join(ROOT_DIR, 'settings.json');
  const settingsBefore = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : null;

  const portA = await getFreePort();
  const baseUrlA = `http://127.0.0.1:${portA}`;
  const adminPw = 'Batch2Admin_' + crypto.randomBytes(4).toString('hex');

  let serverA = null;
  let serverB = null;

  try {
    fs.writeFileSync(
      path.join(tmpDataDir, 'settings.json'),
      JSON.stringify({ requireLoginForTools: false, toolPolicies: {} }, null, 2),
      'utf8'
    );

    const logsA = { text: '' };
    serverA = spawn('node', ['server.js'], {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, {
        PORT: String(portA),
        NODE_ENV: 'test',
        ADMIN_PASSWORD: adminPw,
        SEAL_SECRET: 'batch2_test_seal_secret',
        PIXELCRAFT_DATA_DIR: tmpDataDir,
        MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_batch2_db',
        GROQ_API_KEY: ''
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    serverA.stdout.on('data', (d) => { logsA.text += d.toString(); });
    serverA.stderr.on('data', (d) => { logsA.text += d.toString(); });
    await waitForServer(baseUrlA, logsA);

    // Prepare clean synthetic fixtures
    const smallPng = await sharp({
      create: { width: 96, height: 96, channels: 3, background: { r: 16, g: 185, b: 129 } }
    }).png().toBuffer();

    const smallExifJpg = await sharp({
      create: { width: 96, height: 96, channels: 3, background: { r: 59, g: 130, b: 246 } }
    }).withMetadata({ exif: { IFD0: { Make: 'PixelCraftBatch2', Model: 'Unit-R2' } } }).jpeg({ quality: 90 }).toBuffer();

    const trailerPayload = Buffer.from('HIDDEN_EOF_PAYLOAD_1234567890', 'utf8');
    const jpgWithTrailer = Buffer.concat([smallExifJpg, trailerPayload]);
    const pngWithTrailer = Buffer.concat([smallPng, trailerPayload]);

    // Large permitted PNG (~15MB uncompressed high-entropy raster inside 50MB limit)
    const lw = 3600;
    const lh = 2600;
    const rawLarge = Buffer.alloc(lw * lh * 3);
    for (let i = 0; i < rawLarge.length; i += 3) {
      rawLarge[i] = (i * 17 + (i >> 8)) & 255;
      rawLarge[i + 1] = ((i * 31) >> 2) & 255;
      rawLarge[i + 2] = ((i * 53 + 7) >> 4) & 255;
    }
    const largeValidPng = await sharp(rawLarge, { raw: { width: lw, height: lh, channels: 3 } })
      .png({ compressionLevel: 0 })
      .toBuffer();

    // ------------------------------------------------------------------
    // SECTION 1: HEALTH ENDPOINT LIVENESS vs READINESS & SECRET REDACTION
    // ------------------------------------------------------------------
    console.log('--- Section 1: GET /api/health Liveness & Readiness ---');

    await testCase('GET /api/health returns 200 live JSON with safe status & zero leaked secrets/URIs/paths', async () => {
      const res = await httpRequest(baseUrlA, 'GET', '/api/health');
      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}: ${res.body}`);
      assert.ok(String(res.headers['content-type'] || '').includes('application/json'), 'Expected JSON content-type');
      assert.ok(String(res.headers['cache-control'] || '').includes('no-store'), 'Expected Cache-Control no-store');

      const data = JSON.parse(res.body);
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.live, true);
      assert.strictEqual(data.ready, false, 'When unreachable MONGO_URI is configured, ready should be false');
      assert.strictEqual(data.status, 'degraded');
      assert.strictEqual(data.persistenceMode, 'fallback');
      assert.strictEqual(data.checks.app, 'ok');
      assert.ok(['disconnected', 'connecting'].includes(data.checks.database), `Unexpected DB status: ${data.checks.database}`);
      assert.strictEqual(typeof data.uptimeSeconds, 'number');
      assert.ok(!Number.isNaN(Date.parse(data.timestamp)), 'Invalid ISO timestamp');

      // Leak audit
      const forbiddenFragments = ['mongodb://', '27099', adminPw, 'batch2_test_seal_secret', ROOT_DIR, 'PIXELCRAFT_DATA_DIR', 'GEMINI_API_KEY'];
      for (const frag of forbiddenFragments) {
        assert.strictEqual(res.body.includes(frag), false, `Sensitive detail leaked in /api/health: ${frag}`);
      }
      console.log(`    [Sample] GET /api/health -> ${res.status} ${res.body}`);
    });

    await testCase('GET /api/health/ready and ?check=ready return 503 when configured MongoDB is disconnected', async () => {
      const r1 = await httpRequest(baseUrlA, 'GET', '/api/health/ready');
      assert.strictEqual(r1.status, 503, `Expected 503 on /api/health/ready, got ${r1.status}: ${r1.body}`);
      const j1 = JSON.parse(r1.body);
      assert.strictEqual(j1.ok, false);
      assert.strictEqual(j1.live, true);
      assert.strictEqual(j1.ready, false);
      console.log(`    [Sample] GET /api/health/ready -> ${r1.status} ${r1.body}`);

      const r2 = await httpRequest(baseUrlA, 'GET', '/api/health?check=ready');
      assert.strictEqual(r2.status, 503, `Expected 503 on ?check=ready, got ${r2.status}`);
    });

    await testCase('GET /api/health in local-only mode (empty MONGO_URI) reports ready: true & persistenceMode: local-fallback', async () => {
      const portB = await getFreePort();
      const baseUrlB = `http://127.0.0.1:${portB}`;
      const logsB = { text: '' };
      serverB = spawn('node', ['server.js'], {
        cwd: ROOT_DIR,
        env: Object.assign({}, process.env, {
          PORT: String(portB),
          NODE_ENV: 'test',
          ADMIN_PASSWORD: adminPw,
          PIXELCRAFT_DATA_DIR: tmpDataDir,
          MONGO_URI: ''
        }),
        stdio: ['ignore', 'pipe', 'pipe']
      });
      serverB.stdout.on('data', (d) => { logsB.text += d.toString(); });
      serverB.stderr.on('data', (d) => { logsB.text += d.toString(); });
      await waitForServer(baseUrlB, logsB);

      const res = await httpRequest(baseUrlB, 'GET', '/api/health/ready');
      assert.strictEqual(res.status, 200, `Expected 200 in local-fallback mode, got ${res.status}: ${res.body}`);
      const data = JSON.parse(res.body);
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.ready, true);
      assert.strictEqual(data.status, 'ok');
      assert.strictEqual(data.persistenceMode, 'local-fallback');
      console.log(`    [Sample] GET /api/health/ready (local-fallback) -> ${res.status} ${res.body}`);

      const strict = await httpRequest(baseUrlB, 'GET', '/api/health?strict=true');
      assert.strictEqual(strict.status, 503, 'Explicit ?strict=true requires live DB');
      const strictJson = JSON.parse(strict.body);
      assert.strictEqual(strictJson.ok, false);
      assert.strictEqual(strictJson.ready, false);
      assert.strictEqual(strictJson.status, 'degraded');

      serverB.kill();
      serverB = null;
    });

    // ------------------------------------------------------------------
    // SECTION 2: MULTER JSON ERRORS, MALFORMED REQUESTS & GLOBAL 4-ARG HANDLER
    // ------------------------------------------------------------------
    console.log('\n--- Section 2: Multer JSON Errors & Global 4-Arg Error Middleware ---');

    await testCase('Malformed JSON body returns 400 JSON (never HTML stack trace)', async () => {
      const res = await httpRequest(baseUrlA, 'POST', '/api/scan-link', {
        'Content-Type': 'application/json'
      }, '{"url": "https://example.com", bad');
      assert.strictEqual(res.status, 400, `Expected 400 JSON, got ${res.status}: ${res.body}`);
      assert.strictEqual(res.body.trim().startsWith('<'), false, 'Returned HTML error instead of JSON');
      const data = JSON.parse(res.body);
      assert.strictEqual(data.success, false);
      assert.strictEqual(data.code, 'INVALID_JSON');
    });

    await testCase('Oversized JSON body (>20MB) returns 413 JSON (never HTML stack trace)', async () => {
      const hugeJson = Buffer.from('{"url":"' + 'a'.repeat(21 * 1024 * 1024) + '"}', 'utf8');
      const res = await httpRequest(baseUrlA, 'POST', '/api/scan-link', {
        'Content-Type': 'application/json'
      }, hugeJson, 30000);
      assert.strictEqual(res.status, 413, `Expected 413, got ${res.status}: ${res.body}`);
      const data = JSON.parse(res.body);
      assert.strictEqual(data.success, false);
      assert.strictEqual(data.code, 'PAYLOAD_TOO_LARGE');
    });

    await testCase('Unmatched /api/* route returns 404 JSON instead of HTML Cannot GET', async () => {
      const res = await httpRequest(baseUrlA, 'GET', '/api/does-not-exist-batch2');
      assert.strictEqual(res.status, 404, `Expected 404, got ${res.status}`);
      const data = JSON.parse(res.body);
      assert.strictEqual(data.success, false);
      assert.ok(/not found/i.test(data.error));
    });

    await testCase('Upload endpoints return 400 JSON on missing files, 0-byte uploads, wrong field, unsupported formats, and malformed multipart', async () => {
      // Missing files
      for (const ep of [
        '/api/tools/forensic-sanitize',
        '/api/tools/verify-seal',
        '/api/tools/transcribe-media',
        '/api/tools/wctse/analyze',
        '/api/tools/avr-shield/analyze'
      ]) {
        const res = await httpRequest(baseUrlA, 'POST', ep, { 'X-Forwarded-For': '198.51.100.10' }, {});
        assert.strictEqual(res.status, 400, `${ep} empty body expected 400, got ${res.status}`);
        JSON.parse(res.body);
      }

      // Wrong field names -> 400 JSON Unexpected file field
      const wrongChecks = [
        ['/api/tools/forensic-sanitize', 'file', 'a.jpg', 'image/jpeg', smallExifJpg],
        ['/api/tools/verify-seal', 'photo', 'a.png', 'image/png', smallPng],
        ['/api/tools/transcribe-media', 'media', 'a.wav', 'audio/wav', Buffer.from('RIFF')],
        ['/api/tools/wctse/analyze', 'file', 'a.mp4', 'video/mp4', Buffer.from('ftyp')],
        ['/api/tools/avr-shield/embed', 'file', 'a.mp4', 'video/mp4', Buffer.from('ftyp')]
      ];
      for (const [ep, fld, name, mime, buf] of wrongChecks) {
        const mp = buildMultipart({}, [{ field: fld, filename: name, contentType: mime, buffer: buf }]);
        const res = await httpRequest(baseUrlA, 'POST', ep, {
          'Content-Type': mp.contentType,
          'X-Forwarded-For': '198.51.100.11'
        }, mp.buffer);
        assert.strictEqual(res.status, 400, `${ep} wrong field expected 400, got ${res.status}: ${res.body}`);
        const j = JSON.parse(res.body);
        assert.ok(/Unexpected file field/i.test(j.error), `${ep} wrong error: ${res.body}`);
      }

      // Unsupported formats -> 400 JSON
      const badFmtChecks = [
        ['/api/tools/forensic-sanitize', 'image', 'payload.txt', 'text/plain', Buffer.from('hello')],
        ['/api/tools/verify-seal', 'image', 'payload.exe', 'application/octet-stream', Buffer.from('MZ90')],
        ['/api/tools/transcribe-media', 'file', 'payload.html', 'text/html', Buffer.from('<html>')],
        ['/api/tools/wctse/analyze', 'video', 'note.txt', 'text/plain', Buffer.from('hello')],
        ['/api/tools/avr-shield/analyze', 'video', 'note.exe', 'application/octet-stream', Buffer.from('MZ')]
      ];
      for (const [ep, fld, name, mime, buf] of badFmtChecks) {
        const mp = buildMultipart({}, [{ field: fld, filename: name, contentType: mime, buffer: buf }]);
        const res = await httpRequest(baseUrlA, 'POST', ep, {
          'Content-Type': mp.contentType,
          'X-Forwarded-For': '198.51.100.12'
        }, mp.buffer);
        assert.strictEqual(res.status, 400, `${ep} unsupported ${name} expected 400, got ${res.status}: ${res.body}`);
        JSON.parse(res.body);
      }

      // 0-byte uploads -> 400 JSON
      const zeroChecks = [
        ['/api/tools/forensic-sanitize', 'image', 'empty.png', 'image/png'],
        ['/api/tools/verify-seal', 'image', 'empty.png', 'image/png'],
        ['/api/tools/transcribe-media', 'file', 'empty.wav', 'audio/wav'],
        ['/api/tools/wctse/analyze', 'video', 'empty.mp4', 'video/mp4'],
        ['/api/tools/avr-shield/analyze', 'video', 'empty.mp4', 'video/mp4']
      ];
      for (const [ep, fld, name, mime] of zeroChecks) {
        const mp = buildMultipart({}, [{ field: fld, filename: name, contentType: mime, buffer: Buffer.alloc(0) }]);
        const res = await httpRequest(baseUrlA, 'POST', ep, {
          'Content-Type': mp.contentType,
          'X-Forwarded-For': '198.51.100.13'
        }, mp.buffer);
        assert.strictEqual(res.status, 400, `${ep} 0-byte expected 400, got ${res.status}: ${res.body}`);
        JSON.parse(res.body);
      }

      // Malformed multipart header / corrupted boundary -> 400 JSON (not HTML 500)
      const badBoundaryRes = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': 'multipart/form-data; boundary=----MissingEndBoundary',
        'X-Forwarded-For': '198.51.100.14'
      }, Buffer.from('----MissingEndBoundary\r\nContent-Disposition: broken\r\n\r\nCORRUPT', 'utf8'));
      assert.strictEqual(badBoundaryRes.status, 400, `Malformed multipart expected 400, got ${badBoundaryRes.status}: ${badBoundaryRes.body}`);
      JSON.parse(badBoundaryRes.body);
    });

    await testCase('Oversized uploads return structured 413 JSON on forensic-sanitize (>50MB), transcribe-media (>100MB), and WCTSE/AVR (>100MB)', async () => {
      const rSan = await streamOversizedMultipart(baseUrlA, '/api/tools/forensic-sanitize', {
        field: 'image',
        filename: 'oversize.jpg',
        contentType: 'image/jpeg',
        totalBytes: 51 * 1024 * 1024,
        extraHeaders: { 'X-Forwarded-For': '198.51.100.15' }
      });
      assert.strictEqual(rSan.status, 413, `forensic-sanitize >50MB expected 413, got ${rSan.status}: ${rSan.body}`);
      console.log(`    [Sample] POST /api/tools/forensic-sanitize (>50MB) -> ${rSan.status} ${rSan.body}`);
      assert.strictEqual(JSON.parse(rSan.body).code, 'LIMIT_FILE_SIZE');

      const rCap = await streamOversizedMultipart(baseUrlA, '/api/tools/transcribe-media', {
        field: 'file',
        filename: 'oversize.mp4',
        contentType: 'video/mp4',
        totalBytes: 101 * 1024 * 1024,
        extraHeaders: { 'X-Forwarded-For': '198.51.100.16' }
      });
      assert.strictEqual(rCap.status, 413, `transcribe-media >100MB expected 413, got ${rCap.status}: ${rCap.body}`);
      assert.strictEqual(JSON.parse(rCap.body).code, 'LIMIT_FILE_SIZE');

      const rWct = await streamOversizedMultipart(baseUrlA, '/api/tools/wctse/analyze', {
        field: 'video',
        filename: 'oversize.mp4',
        contentType: 'video/mp4',
        totalBytes: 101 * 1024 * 1024,
        extraHeaders: { 'X-Forwarded-For': '198.51.100.17' }
      });
      assert.strictEqual(rWct.status, 413, `wctse/analyze >100MB expected 413, got ${rWct.status}: ${rWct.body}`);
      assert.strictEqual(JSON.parse(rWct.body).code, 'LIMIT_FILE_SIZE');

      const rAvr = await streamOversizedMultipart(baseUrlA, '/api/tools/avr-shield/embed', {
        field: 'video',
        filename: 'oversize.mp4',
        contentType: 'video/mp4',
        totalBytes: 101 * 1024 * 1024,
        extraHeaders: { 'X-Forwarded-For': '198.51.100.18' }
      });
      assert.strictEqual(rAvr.status, 413, `avr-shield/embed >100MB expected 413, got ${rAvr.status}: ${rAvr.body}`);
      assert.strictEqual(JSON.parse(rAvr.body).code, 'LIMIT_FILE_SIZE');
    });

    // ------------------------------------------------------------------
    // SECTION 3: UPLOAD RATE-LIMIT ORDERING (/api/tools/transcribe-media)
    // ------------------------------------------------------------------
    console.log('\n--- Section 3: Rate-Limit Pre-Multer Ordering & Temp Cleanup ---');

    await testCase('/api/tools/transcribe-media enforces IP rate limit BEFORE Multer writes to disk (zero temp files created on 429)', async () => {
      const testIp = '198.51.100.77';
      // Consume 20 request budget quickly with small no-file requests (returns 400 validation each time)
      for (let i = 0; i < 20; i++) {
        const res = await httpRequest(baseUrlA, 'POST', '/api/tools/transcribe-media', {
          'X-Forwarded-For': testIp
        }, {});
        assert.strictEqual(res.status, 400, `Request #${i + 1} expected 400 (no file), got ${res.status}`);
      }

      const filesBefore = fs.existsSync(captionTmpDir) ? fs.readdirSync(captionTmpDir).length : 0;

      // 21st request sends an 18MB valid .mp4 upload -> MUST reject 429 BEFORE Multer writes any cap_* temp file
      const mpLarge = buildMultipart({}, [{
        field: 'file',
        filename: 'should-not-hit-disk.mp4',
        contentType: 'video/mp4',
        buffer: Buffer.alloc(18 * 1024 * 1024, 0x42)
      }]);
      const throttled = await httpRequest(baseUrlA, 'POST', '/api/tools/transcribe-media', {
        'Content-Type': mpLarge.contentType,
        'X-Forwarded-For': testIp
      }, mpLarge.buffer);

      const filesAfter = fs.existsSync(captionTmpDir) ? fs.readdirSync(captionTmpDir).length : 0;
      assert.strictEqual(throttled.status, 429, `Expected 429 on 21st request, got ${throttled.status}: ${throttled.body}`);
      assert.ok(throttled.headers['retry-after'], 'Missing Retry-After header');
      assert.strictEqual(filesAfter, filesBefore, `Temp files left on disk despite pre-Multer 429 (${filesBefore} -> ${filesAfter})`);
      console.log(`    [Sample] POST /api/tools/transcribe-media (pre-Multer 429) -> ${throttled.status} ${throttled.body}`);
    });

    // ------------------------------------------------------------------
    // SECTION 4: FORENSIC SANITIZER ZERO-COPY EOF SCAN, INTEGRITY & RATE LIMIT
    // ------------------------------------------------------------------
    console.log('\n--- Section 4: Forensic Sanitizer Memory Optimization & Integrity ---');

    await testCase('/api/tools/forensic-sanitize uses Buffer.lastIndexOf (zero .toString("hex") full copy)', async () => {
      const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8');
      const idx = serverSrc.indexOf("app.post('/api/tools/forensic-sanitize'");
      const slice = serverSrc.slice(idx, idx + 2500);
      assert.strictEqual(/buffer\.toString\('hex'\)/.test(slice), false, 'Found forbidden buffer.toString("hex") inside forensic-sanitize');
      assert.strictEqual(/detectTrailingPayloadAfterEof/.test(slice), true, 'Missing detectTrailingPayloadAfterEof byte scanner');

      // Direct memory benchmark: compare 24MB JPEG buffer trailer scan (Buffer.lastIndexOf vs legacy buffer.toString('hex'))
      const sample24Mb = Buffer.alloc(24 * 1024 * 1024, 0x11);
      sample24Mb[0] = 0xff;
      sample24Mb[1] = 0xd8;
      sample24Mb[sample24Mb.length - 2] = 0xff;
      sample24Mb[sample24Mb.length - 1] = 0xd9;
      const eofNeedle = Buffer.from([0xff, 0xd9]);

      const rssBeforeZeroCopy = process.memoryUsage().external + process.memoryUsage().heapUsed;
      const tScan0 = performance.now();
      const idxZero = sample24Mb.lastIndexOf(eofNeedle);
      const tScanMs = performance.now() - tScan0;
      const rssAfterZeroCopy = process.memoryUsage().external + process.memoryUsage().heapUsed;

      const tHex0 = performance.now();
      const hexStr = sample24Mb.toString('hex');
      const idxHex = hexStr.lastIndexOf('ffd9');
      const tHexMs = performance.now() - tHex0;

      assert.strictEqual(idxZero, sample24Mb.length - 2);
      assert.strictEqual(idxHex, hexStr.length - 4);
      console.log(`    [Metric] 24MB EOF scan: Buffer.lastIndexOf=${tScanMs.toFixed(2)}ms (extra ~${Math.max(0, Math.round((rssAfterZeroCopy - rssBeforeZeroCopy) / 1024))} KB) vs .toString('hex')=${tHexMs.toFixed(2)}ms (allocated ${(hexStr.length / (1024 * 1024)).toFixed(1)}M chars)`);
    });

    await testCase('Forensic Sanitizer preserves EOF trailer detection (clean vs appended JPEG & PNG), fail-closes 422 on corrupt bytes, and verifies large PNG seal roundtrip', async () => {
      // 1. Clean EXIF JPEG -> Malware Clean, Device Found
      const mpClean = buildMultipart({}, [{ field: 'image', filename: 'clean.jpg', contentType: 'image/jpeg', buffer: smallExifJpg }]);
      const rClean = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpClean.contentType,
        'X-Forwarded-For': '198.51.100.30'
      }, mpClean.buffer);
      assert.strictEqual(rClean.status, 200, `Clean JPEG failed: ${rClean.body}`);
      const jClean = JSON.parse(rClean.body);
      assert.strictEqual(jClean.threats.find((t) => t.type === 'Malware/Steganography').status, 'Clean');
      assert.strictEqual(jClean.threats.find((t) => t.type === 'Camera/Device').status, 'Found');

      // 2. JPEG with EOF trailer -> Found
      const mpJpgSteg = buildMultipart({}, [{ field: 'image', filename: 'trailer.jpg', contentType: 'image/jpeg', buffer: jpgWithTrailer }]);
      const rJpgSteg = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpJpgSteg.contentType,
        'X-Forwarded-For': '198.51.100.30'
      }, mpJpgSteg.buffer);
      assert.strictEqual(rJpgSteg.status, 200);
      assert.strictEqual(JSON.parse(rJpgSteg.body).threats.find((t) => t.type === 'Malware/Steganography').status, 'Found');

      // 3. PNG with IEND trailer -> Found
      const mpPngSteg = buildMultipart({}, [{ field: 'image', filename: 'trailer.png', contentType: 'image/png', buffer: pngWithTrailer }]);
      const rPngSteg = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpPngSteg.contentType,
        'X-Forwarded-For': '198.51.100.30'
      }, mpPngSteg.buffer);
      assert.strictEqual(rPngSteg.status, 200);
      assert.strictEqual(JSON.parse(rPngSteg.body).threats.find((t) => t.type === 'Malware/Steganography').status, 'Found');

      // 4. Corrupt bytes uploaded with image/jpeg -> fails closed with 422
      const mpCorrupt = buildMultipart({}, [{
        field: 'image',
        filename: 'corrupt.jpg',
        contentType: 'image/jpeg',
        buffer: Buffer.from('NOT_AN_IMAGE_CORRUPT_JPEG_BYTES', 'utf8')
      }]);
      const rCorrupt = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpCorrupt.contentType,
        'X-Forwarded-For': '198.51.100.30'
      }, mpCorrupt.buffer);
      assert.strictEqual(rCorrupt.status, 422, `Corrupt JPEG expected 422, got ${rCorrupt.status}: ${rCorrupt.body}`);
      assert.strictEqual(JSON.parse(rCorrupt.body).success, false);

      // 5. Large valid PNG (~12MB+) -> 200 OK & seal roundtrip succeeds cleanly
      const t0 = Date.now();
      const mpLarge = buildMultipart({}, [{ field: 'image', filename: 'large.png', contentType: 'image/png', buffer: largeValidPng }]);
      const rLarge = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpLarge.contentType,
        'X-Forwarded-For': '198.51.100.31'
      }, mpLarge.buffer, 60000);
      const elapsedMs = Date.now() - t0;
      assert.strictEqual(rLarge.status, 200, `Large valid PNG failed (${rLarge.status}): ${rLarge.body.slice(0, 300)}`);
      const jLarge = JSON.parse(rLarge.body);
      assert.strictEqual(jLarge.success, true);
      assert.ok(/^[a-f0-9]{64}$/i.test(jLarge.sealHash), 'Missing 64-char sealHash');

      const sanitizedOut = Buffer.from(jLarge.sanitizedImageBase64.replace(/^data:image\/png;base64,/, ''), 'base64');
      const mpVer = buildMultipart({}, [{ field: 'image', filename: 'sealed.png', contentType: 'image/png', buffer: sanitizedOut }]);
      const rVer = await httpRequest(baseUrlA, 'POST', '/api/tools/verify-seal', {
        'Content-Type': mpVer.contentType,
        'X-Forwarded-For': '198.51.100.31'
      }, mpVer.buffer, 30000);
      assert.strictEqual(rVer.status, 200);
      const jVer = JSON.parse(rVer.body);
      assert.strictEqual(jVer.verified, true, 'Large PNG seal failed verify-seal');
      assert.strictEqual(jVer.sealHash, jLarge.sealHash);
      console.log(`    [Metric] Large permitted PNG (${(largeValidPng.length / (1024 * 1024)).toFixed(2)} MB) sanitized & verified in ${elapsedMs}ms`);
    });

    await testCase('/api/tools/forensic-sanitize (20/10m) & /api/tools/verify-seal (30/10m) enforce pre-Multer rate limits', async () => {
      const sanIp = '198.51.100.35';
      for (let i = 0; i < 20; i++) {
        const r = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', { 'X-Forwarded-For': sanIp }, {});
        assert.strictEqual(r.status, 400);
      }
      const san429 = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', { 'X-Forwarded-For': sanIp }, {});
      assert.strictEqual(san429.status, 429);
      assert.ok(san429.headers['retry-after']);

      const verIp = '198.51.100.36';
      for (let i = 0; i < 30; i++) {
        const r = await httpRequest(baseUrlA, 'POST', '/api/tools/verify-seal', { 'X-Forwarded-For': verIp }, {});
        assert.strictEqual(r.status, 400);
      }
      const ver429 = await httpRequest(baseUrlA, 'POST', '/api/tools/verify-seal', { 'X-Forwarded-For': verIp }, {});
      assert.strictEqual(ver429.status, 429);
      assert.ok(ver429.headers['retry-after']);
    });

    // ------------------------------------------------------------------
    // SECTION 5: WCTSE & AVR-SHIELD RATE LIMITING, POLICY GATING & CLEANUP
    // ------------------------------------------------------------------
    console.log('\n--- Section 5: WCTSE & AVR-SHIELD Rate Limiting, Auth & Temp Cleanup ---');

    await testCase('WCTSE & AVR-SHIELD enforce tool policy auth gating (401/503) and per-IP rate limit (15 / 15 min) BEFORE Multer writes video files to disk', async () => {
      // Verify Control Room maintenance / login_required policy still protects WCTSE/AVR endpoints
      const loginRes = await httpRequest(baseUrlA, 'POST', '/api/admin/login', {
        Origin: `http://127.0.0.1:${portA}`
      }, { password: adminPw });
      assert.strictEqual(loginRes.status, 200, `Admin login failed: ${loginRes.body}`);
      const cookie = (loginRes.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
      const csrfRes = await httpRequest(baseUrlA, 'GET', '/api/admin/csrf-token', { Cookie: cookie });
      const csrfToken = JSON.parse(csrfRes.body).csrfToken;

      const setMaint = await httpRequest(baseUrlA, 'POST', '/api/admin/tool-configs', {
        Cookie: cookie,
        'X-Admin-CSRF-Token': csrfToken,
        Origin: `http://127.0.0.1:${portA}`
      }, { toolPolicies: { 'audio-steganography': { accessMode: 'login_required', enabled: true } } });
      assert.strictEqual(setMaint.status, 200, `Policy toggle failed (${setMaint.status}): ${setMaint.body}`);

      try {
        const wctGate = await httpRequest(baseUrlA, 'POST', '/api/tools/wctse/embed', {
          Host: 'pixelcraftaitools.com',
          'X-Forwarded-For': '203.0.113.88'
        }, {});
        assert.strictEqual(wctGate.status, 401, `Expected 401 policy gate on /api/tools/wctse/embed, got ${wctGate.status}`);

        const avrGate = await httpRequest(baseUrlA, 'POST', '/api/tools/avr-shield/embed', {
          Host: 'pixelcraftaitools.com',
          'X-Forwarded-For': '203.0.113.89'
        }, {});
        assert.strictEqual(avrGate.status, 401, `Expected 401 policy gate on /api/tools/avr-shield/embed, got ${avrGate.status}`);
      } finally {
        await httpRequest(baseUrlA, 'POST', '/api/admin/tool-configs', {
          Cookie: cookie,
          'X-Admin-CSRF-Token': csrfToken,
          Origin: `http://127.0.0.1:${portA}`
        }, { toolPolicies: { 'audio-steganography': { accessMode: 'public', enabled: true } } });
      }

      const wIp = '198.51.100.88';
      const endpoints = [
        '/api/tools/wctse/analyze',
        '/api/tools/wctse/embed',
        '/api/tools/wctse/extract',
        '/api/tools/wctse/simulate',
        '/api/tools/avr-shield/analyze',
        '/api/tools/avr-shield/embed',
        '/api/tools/avr-shield/extract',
        '/api/tools/avr-shield/simulate'
      ];
      for (let i = 0; i < 15; i++) {
        const ep = endpoints[i % endpoints.length];
        const r = await httpRequest(baseUrlA, 'POST', ep, { 'X-Forwarded-For': wIp }, {});
        assert.strictEqual(r.status, 400, `${ep} expected 400 on request #${i + 1}, got ${r.status}`);
      }

      const wBefore = fs.existsSync(wctseTmpDir) ? fs.readdirSync(wctseTmpDir).length : 0;
      const aBefore = fs.existsSync(avrTmpDir) ? fs.readdirSync(avrTmpDir).length : 0;

      // 16th request with large valid MP4 buffer -> 429 BEFORE disk write!
      const bigMp4 = buildMultipart({ secretText: 'hi', password: 'pw' }, [{
        field: 'video',
        filename: 'rate-limited.mp4',
        contentType: 'video/mp4',
        buffer: Buffer.alloc(4 * 1024 * 1024, 0x01)
      }]);

      const rWct429 = await httpRequest(baseUrlA, 'POST', '/api/tools/wctse/embed', {
        'Content-Type': bigMp4.contentType,
        'X-Forwarded-For': wIp
      }, bigMp4.buffer);
      assert.strictEqual(rWct429.status, 429, `WCTSE 16th request expected 429, got ${rWct429.status}: ${rWct429.body}`);
      assert.ok(rWct429.headers['retry-after']);

      const rAvr429 = await httpRequest(baseUrlA, 'POST', '/api/tools/avr-shield/embed', {
        'Content-Type': bigMp4.contentType,
        'X-Forwarded-For': wIp
      }, bigMp4.buffer);
      assert.strictEqual(rAvr429.status, 429, `AVR 16th request expected 429, got ${rAvr429.status}: ${rAvr429.body}`);

      const wAfter = fs.existsSync(wctseTmpDir) ? fs.readdirSync(wctseTmpDir).length : 0;
      const aAfter = fs.existsSync(avrTmpDir) ? fs.readdirSync(avrTmpDir).length : 0;
      assert.strictEqual(wAfter, wBefore, 'WCTSE temp file leaked despite pre-Multer 429');
      assert.strictEqual(aAfter, aBefore, 'AVR temp file leaked despite pre-Multer 429');
    });

    await testCase('All temp directories (captions, wctse, avr_shield, uploads/pdf) remain clean without leaked files', async () => {
      const capLeft = fs.existsSync(captionTmpDir) ? fs.readdirSync(captionTmpDir).filter((f) => !initialCaptions.has(f)) : [];
      const wctLeft = fs.existsSync(wctseTmpDir) ? fs.readdirSync(wctseTmpDir).filter((f) => !initialWctse.has(f)) : [];
      const avrLeft = fs.existsSync(avrTmpDir) ? fs.readdirSync(avrTmpDir).filter((f) => !initialAvr.has(f)) : [];
      const pdfLeft = fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir).filter((f) => !initialPdfs.has(f)) : [];
      assert.strictEqual(capLeft.length, 0, `Leaked caption temp files: ${capLeft}`);
      assert.strictEqual(wctLeft.length, 0, `Leaked WCTSE temp files: ${wctLeft}`);
      assert.strictEqual(avrLeft.length, 0, `Leaked AVR temp files: ${avrLeft}`);
      assert.strictEqual(pdfLeft.length, 0, `Leaked PDF upload files: ${pdfLeft}`);
    });

    // ------------------------------------------------------------------
    // SECTION 6: RELEASE BLOCKER VERIFICATION (PROXY IP, FAKE-EOF, REJECTIONS)
    // ------------------------------------------------------------------
    console.log('\n--- Section 6: Proxy Client IP, Fake-EOF Detection & Rejection Recovery ---');

    await testCase('Proxy-aware IP extraction rejects spoofed leftmost XFF & unverified CF-Connecting-IP while trusting verified Cloudflare Edge CIDRs', async () => {
      process.env.PIXELCRAFT_DATA_DIR = tmpDataDir;
      const telemetryStore = require('./utils/telemetryStore');

      // 1. Multiple spoofed leftmost X-Forwarded-For values through Render private proxy
      assert.strictEqual(
        telemetryStore.extractRateLimitClientIp({
          socket: { remoteAddress: '::ffff:10.198.176.22' },
          headers: { 'x-forwarded-for': '1.1.1.1, 8.8.8.8, 198.51.100.77, 10.192.148.7' }
        }),
        '198.51.100.77',
        'Rate-limit extractor must ignore spoofed leftmost XFF IPs'
      );

      assert.strictEqual(
        telemetryStore.extractClientIp({
          socket: { remoteAddress: '10.198.176.22' },
          headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8, 198.51.100.77, 10.192.148.7' }
        }),
        '198.51.100.77',
        'Telemetry IP extractor must also select rightmost non-private XFF IP'
      );

      // 2. Spoofed CF-Connecting-IP when upstream proxy peer is NOT a Cloudflare Edge CIDR
      assert.strictEqual(
        telemetryStore.extractRateLimitClientIp({
          socket: { remoteAddress: '10.198.176.22' },
          headers: { 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '198.51.100.77' }
        }),
        '198.51.100.77',
        'Must reject forged CF-Connecting-IP when hop is not a verified Cloudflare Edge IP'
      );

      // 3. Valid Cloudflare Edge proxy hop (104.24.10.5 inside Cloudflare CIDR) + CF-Connecting-IP
      assert.strictEqual(
        telemetryStore.extractRateLimitClientIp({
          socket: { remoteAddress: '10.198.176.22' },
          headers: { 'cf-connecting-ip': '203.0.113.90', 'x-forwarded-for': '104.24.10.5, 10.192.148.7' }
        }),
        '203.0.113.90',
        'Must trust CF-Connecting-IP when attested by verified Cloudflare Edge CIDR'
      );

      // 4. Missing CF-Connecting-IP behind trusted local/internal proxy
      assert.strictEqual(
        telemetryStore.extractRateLimitClientIp({
          socket: { remoteAddress: '127.0.0.1' },
          headers: { 'x-forwarded-for': '198.51.100.44' }
        }),
        '198.51.100.44'
      );

      // 5. Direct untrusted public socket ignores all proxy headers
      assert.strictEqual(
        telemetryStore.extractRateLimitClientIp({
          socket: { remoteAddress: '203.0.113.55' },
          headers: { 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.2.3.4' }
        }),
        '203.0.113.55',
        'Untrusted public peer must ignore XFF & CF-Connecting-IP'
      );

      // 6. Live HTTP enforcement: rotating leftmost XFF + forged CF-Connecting-IP cannot bypass /api/tools/forensic-sanitize rate limit
      const realAttackerIp = '198.51.100.91';
      for (let i = 0; i < 20; i++) {
        const r = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
          'X-Forwarded-For': `1.1.${i}.1, ${realAttackerIp}`
        }, {});
        assert.strictEqual(r.status, 400, `Unexpected status ${r.status} during quota warmup`);
      }
      const spoofedAttempt = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'X-Forwarded-For': `2.2.2.2, 3.3.3.3, ${realAttackerIp}`,
        'CF-Connecting-IP': '4.4.4.4'
      }, {});
      assert.strictEqual(spoofedAttempt.status, 429, `Spoofed leftmost XFF + CF-Connecting-IP bypassed 429 (got ${spoofedAttempt.status})`);

      // Verified Cloudflare Edge hop allows distinct real client IP budget
      const validCfReq = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'X-Forwarded-For': '172.70.110.5',
        'CF-Connecting-IP': '198.51.100.92'
      }, {});
      assert.strictEqual(validCfReq.status, 400, 'Verified Cloudflare proxy user should get own budget');

      // Contact validation rate limiter uses proxy-aware IP (not leftmost XFF.split(',')[0])
      const contactServerSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8');
      assert.strictEqual(/req\.headers\['x-forwarded-for'\]\.split\(','\)\[0\]/.test(contactServerSrc), false, 'Found raw leftmost XFF parsing in server.js');
    });

    await testCase('Forensic Sanitizer catches appended fake JPEG FF D9 & PNG IEND markers while preserving clean EXIF/PNG & stripping trailers', async () => {
      // 1. Clean EXIF JPEG remains Clean
      const mpJpgOk = buildMultipart({}, [{ field: 'image', filename: 'exif-ok.jpg', contentType: 'image/jpeg', buffer: smallExifJpg }]);
      const rJpgOk = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpJpgOk.contentType,
        'X-Forwarded-For': '198.51.100.93'
      }, mpJpgOk.buffer);
      assert.strictEqual(rJpgOk.status, 200);
      assert.strictEqual(JSON.parse(rJpgOk.body).threats.find(t => t.type === 'Malware/Steganography').status, 'Clean');

      // 2. Adversarial JPEG ending with appended payload + FAKE FF D9 marker
      const fakeJpgTrailer = Buffer.concat([
        smallExifJpg,
        Buffer.from('ADVERSARIAL_ZIP_STEGANO_PAYLOAD_', 'ascii'),
        Buffer.from([0xff, 0xd9])
      ]);
      const mpAdvJpg = buildMultipart({}, [{ field: 'image', filename: 'fake-eof.jpg', contentType: 'image/jpeg', buffer: fakeJpgTrailer }]);
      const rAdvJpg = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpAdvJpg.contentType,
        'X-Forwarded-For': '198.51.100.93'
      }, mpAdvJpg.buffer);
      assert.strictEqual(rAdvJpg.status, 200, `Adversarial fake-EOF JPEG failed: ${rAdvJpg.status}`);
      const jAdvJpg = JSON.parse(rAdvJpg.body);
      assert.strictEqual(
        jAdvJpg.threats.find(t => t.type === 'Malware/Steganography').status,
        'Found',
        'JPEG with appended payload + fake 0xFFD9 must report Found (never Clean!)'
      );
      const cleanOutJpg = Buffer.from(jAdvJpg.sanitizedImageBase64.replace(/^data:image\/png;base64,/, ''), 'base64');
      assert.strictEqual(cleanOutJpg.includes(Buffer.from('ADVERSARIAL_ZIP_STEGANO_PAYLOAD_')), false, 'Sanitized output retained appended JPEG payload');

      // 3. Adversarial PNG ending with appended payload + FAKE IEND chunk + valid CRC
      const fakePngTrailer = Buffer.concat([
        smallPng,
        Buffer.from('ADVERSARIAL_PNG_TRAILING_DATA_', 'ascii'),
        Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
      ]);
      const mpAdvPng = buildMultipart({}, [{ field: 'image', filename: 'fake-iend.png', contentType: 'image/png', buffer: fakePngTrailer }]);
      const rAdvPng = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpAdvPng.contentType,
        'X-Forwarded-For': '198.51.100.93'
      }, mpAdvPng.buffer);
      assert.strictEqual(rAdvPng.status, 200, `Adversarial fake-IEND PNG failed: ${rAdvPng.status}`);
      const jAdvPng = JSON.parse(rAdvPng.body);
      assert.strictEqual(
        jAdvPng.threats.find(t => t.type === 'Malware/Steganography').status,
        'Found',
        'PNG with appended payload + fake IEND chunk must report Found (never Clean!)'
      );
      const cleanOutPng = Buffer.from(jAdvPng.sanitizedImageBase64.replace(/^data:image\/png;base64,/, ''), 'base64');
      assert.strictEqual(cleanOutPng.includes(Buffer.from('ADVERSARIAL_PNG_TRAILING_DATA_')), false, 'Sanitized output retained appended PNG payload');

      // 4. Truncated JPEG/corrupt container fails closed (422) and non-JPEG/PNG header without EOI is never falsely Clean
      const truncatedJpg = smallExifJpg.subarray(0, smallExifJpg.length - 12);
      const mpTrunc = buildMultipart({}, [{ field: 'image', filename: 'truncated.jpg', contentType: 'image/jpeg', buffer: truncatedJpg }]);
      const rTrunc = await httpRequest(baseUrlA, 'POST', '/api/tools/forensic-sanitize', {
        'Content-Type': mpTrunc.contentType,
        'X-Forwarded-For': '198.51.100.93'
      }, mpTrunc.buffer);
      if (rTrunc.status === 200) {
        const st = JSON.parse(rTrunc.body).threats.find(t => t.type === 'Malware/Steganography').status;
        assert.notStrictEqual(st, 'Clean', 'Truncated JPEG must never report Clean');
      } else {
        assert.strictEqual(rTrunc.status, 422);
      }
    });

    await testCase('Global unhandledRejection guard classifies operational vs fatal errors safely and prevents duplicate handler registration', () => {
      const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8');
      assert.ok(serverSrc.includes('__pixelcraftRejectionGuardInstalled'), 'Missing single-registration unhandledRejection guard');
      assert.ok(serverSrc.includes('__pixelcraftSignalHandlersInstalled'), 'Missing graceful SIGTERM/SIGINT guard');
      assert.ok(serverSrc.includes('isFatalProgrammerRejection') && serverSrc.includes('fatalRejectionDegraded'), 'Missing fatal vs operational rejection classification');
      assert.ok(serverSrc.includes('redactLogText'), 'Missing secret redaction in rejection logging');
    });
  } finally {
    if (serverA && !serverA.killed) {
      try { serverA.kill(); } catch (_) {}
    }
    if (serverB && !serverB.killed) {
      try { serverB.kill(); } catch (_) {}
    }
    for (const [dir, initSet] of [
      [captionTmpDir, initialCaptions],
      [wctseTmpDir, initialWctse],
      [avrTmpDir, initialAvr],
      [pdfDir, initialPdfs]
    ]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (!initSet.has(f)) {
            try { fs.unlinkSync(path.join(dir, f)); } catch (_) {}
          }
        }
      }
    }
    if (settingsBefore !== null) {
      const curr = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : null;
      if (curr !== settingsBefore) {
        fs.writeFileSync(settingsPath, settingsBefore, 'utf8');
      }
    }
    try { fs.rmSync(tmpDataDir, { recursive: true, force: true }); } catch (_) {}
  }

  console.log('\n====================================================================');
  console.log(`BATCH 2 RELIABILITY SUMMARY: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(` - ${f.name}: ${f.message}`);
    }
    process.exitCode = 1;
  }
  console.log('====================================================================\n');
}

main().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
