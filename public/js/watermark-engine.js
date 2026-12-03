/**
 * PixelCraft AI - Ultra-Advanced Watermarking, Steganography, AI-Defense & Binary Metadata Engine
 * 100% Client-Side Isomorphic UMD Module (Browser: window.PixelCraftWatermarkEngine | Node: module.exports)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PixelCraftWatermarkEngine = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DATA_BYTES = 34; // 2 magic + 1 len + 26 claim + 5 HMAC
  const RS_PARITY_BYTES = 14; // Corrects up to 7 full corrupted bytes (t = 7)
  const PACKET_BYTES = DATA_BYTES + RS_PARITY_BYTES; // 48 bytes
  const PACKET_BITS = PACKET_BYTES * 8; // 384 bits
  const MAX_CLAIM_BYTES = 26;
  const MAGIC_0 = 0x50; // 'P'
  const MAGIC_1 = 0x43; // 'C'
  const PUBLIC_KEY_SALT = 'PIXELCRAFT_PUBLIC_PROVENANCE_V2';

  const HAAR_COLS = 44;
  const HAAR_ROWS = 44;
  const HAAR_CELLS = HAAR_COLS * HAAR_ROWS; // 1936 cells => 5x redundancy for 384 bits + RS(48,34) ECC

  // ---------------------------------------------------------------------------
  // 1. UTF-8, Hashing (SHA-256 / HMAC-SHA256 / CRC32), PRNG Utilities
  // ---------------------------------------------------------------------------
  function utf8Encode(str) {
    const s = String(str || '');
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(s);
    }
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const c2 = s.charCodeAt(++i);
        const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function utf8Decode(bytes) {
    if (!bytes || !bytes.length) return '';
    if (typeof TextDecoder !== 'undefined') {
      try {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } catch (e) {}
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      const b0 = bytes[i];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
      } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
        out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[++i] & 0x3f));
      } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
        out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
      } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        const cp = ((b0 & 0x07) << 18) | ((bytes[++i] & 0x3f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f);
        if (cp >= 0x10000) {
          const v = cp - 0x10000;
          out += String.fromCharCode(0xd800 | (v >> 10), 0xdc00 | (v & 0x3ff));
        }
      }
    }
    return out;
  }

  function trimUtf8ToMaxBytes(str, maxBytes) {
    let s = String(str || '');
    let encoded = utf8Encode(s);
    while (encoded.length > maxBytes && s.length > 0) {
      s = s.slice(0, -1);
      encoded = utf8Encode(s);
    }
    return encoded;
  }

  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256(input) {
    const data = input instanceof Uint8Array ? input : utf8Encode(input);
    const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
    const bitLenLo = (data.length * 8) >>> 0;
    const padLen = ((data.length + 9 + 63) & ~63);
    const padded = new Uint8Array(padLen);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padLen - 8, bitLenHi, false);
    view.setUint32(padLen - 4, bitLenLo, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let offset = 0; offset < padLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        w[i] = view.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }

      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ ((~e) & g);
        const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, h0, false); outView.setUint32(4, h1, false);
    outView.setUint32(8, h2, false); outView.setUint32(12, h3, false);
    outView.setUint32(16, h4, false); outView.setUint32(20, h5, false);
    outView.setUint32(24, h6, false); outView.setUint32(28, h7, false);
    return out;
  }

  function hmacSha256(keyInput, msgInput) {
    let key = keyInput instanceof Uint8Array ? keyInput : utf8Encode(keyInput);
    const msg = msgInput instanceof Uint8Array ? msgInput : utf8Encode(msgInput);
    if (key.length > 64) key = sha256(key);
    const kPad = new Uint8Array(64);
    kPad.set(key);
    const oKey = new Uint8Array(64 + 32);
    const iKey = new Uint8Array(64 + msg.length);
    for (let i = 0; i < 64; i++) {
      oKey[i] = kPad[i] ^ 0x5c;
      iKey[i] = kPad[i] ^ 0x36;
    }
    iKey.set(msg, 64);
    const inner = sha256(iKey);
    oKey.set(inner, 64);
    return sha256(oKey);
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes, start, length) {
    const s = start || 0;
    const end = s + (length !== undefined ? length : (bytes.length - s));
    let crc = 0xffffffff;
    for (let i = s; i < end; i++) {
      crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function fnv1a32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffledIndices(count, seedStr) {
    const arr = new Uint32Array(count);
    for (let i = 0; i < count; i++) arr[i] = i;
    const prng = mulberry32(fnv1a32(seedStr));
    for (let i = count - 1; i > 0; i--) {
      const j = Math.floor(prng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function clamp255(val) {
    return val < 0 ? 0 : (val > 255 ? 255 : Math.round(val));
  }

  function constantTimeEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= (a[i] ^ b[i]);
    return diff === 0;
  }

  // ---------------------------------------------------------------------------
  // 2. GF(256) Reed-Solomon ECC (RS(48, 34)) & StegoMark v2 Packet Verification
  // ---------------------------------------------------------------------------
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }
  function gfDiv(a, b) {
    if (b === 0) throw new Error('GF div by zero');
    if (a === 0) return 0;
    return GF_EXP[(GF_LOG[a] + 255 - GF_LOG[b]) % 255];
  }
  function gfPow(x, p) {
    if (p === 0) return 1;
    if (x === 0) return 0;
    return GF_EXP[(GF_LOG[x] * p) % 255];
  }
  function gfPolyScale(p, x) {
    const out = new Uint8Array(p.length);
    for (let i = 0; i < p.length; i++) out[i] = gfMul(p[i], x);
    return out;
  }
  function gfPolyAdd(p, q) {
    const len = Math.max(p.length, q.length);
    const out = new Uint8Array(len);
    for (let i = 0; i < p.length; i++) out[i + len - p.length] = p[i];
    for (let i = 0; i < q.length; i++) out[i + len - q.length] ^= q[i];
    return out;
  }
  function gfPolyMul(p, q) {
    const out = new Uint8Array(p.length + q.length - 1);
    for (let j = 0; j < q.length; j++) {
      for (let i = 0; i < p.length; i++) {
        out[i + j] ^= gfMul(p[i], q[j]);
      }
    }
    return out;
  }
  function gfPolyEval(p, x) {
    let y = p[0];
    for (let i = 1; i < p.length; i++) y = gfMul(y, x) ^ p[i];
    return y;
  }

  const RS_GEN = (() => {
    let g = new Uint8Array([1]);
    for (let i = 0; i < RS_PARITY_BYTES; i++) {
      g = gfPolyMul(g, new Uint8Array([1, gfPow(2, i)]));
    }
    return g;
  })();

  function rsEncode(msg) {
    const out = new Uint8Array(msg.length + RS_PARITY_BYTES);
    out.set(msg, 0);
    for (let i = 0; i < msg.length; i++) {
      const coef = out[i];
      if (coef !== 0) {
        for (let j = 1; j < RS_GEN.length; j++) {
          out[i + j] ^= gfMul(RS_GEN[j], coef);
        }
      }
    }
    out.set(msg, 0);
    return out;
  }

  function gfPolyEvalLow(p, x) {
    let res = 0;
    let pow = 1;
    for (let i = 0; i < p.length; i++) {
      res ^= gfMul(p[i], pow);
      pow = gfMul(pow, x);
    }
    return res;
  }

  function rsDecode(codeword) {
    const msg = new Uint8Array(codeword);
    const n = msg.length;
    const nsym = RS_PARITY_BYTES;
    const synd = new Uint8Array(nsym);
    let hasErr = false;
    for (let i = 0; i < nsym; i++) {
      synd[i] = gfPolyEval(msg, gfPow(2, i));
      if (synd[i] !== 0) hasErr = true;
    }
    if (!hasErr) return { ok: true, data: msg.subarray(0, n - nsym), corrected: 0 };

    // Berlekamp-Massey (lowest-degree-first C(x) = 1 + C1*x + ...)
    let C = [1];
    let B = [1];
    let L = 0;
    let m = 1;
    let b = 1;

    for (let N = 0; N < nsym; N++) {
      let d = synd[N];
      for (let i = 1; i <= L; i++) {
        if (i < C.length) d ^= gfMul(C[i], synd[N - i]);
      }
      if (d === 0) {
        m++;
      } else {
        const scale = gfDiv(d, b);
        const maxLen = Math.max(C.length, m + B.length);
        const nextC = new Array(maxLen).fill(0);
        for (let i = 0; i < C.length; i++) nextC[i] ^= C[i];
        for (let i = 0; i < B.length; i++) nextC[i + m] ^= gfMul(scale, B[i]);
        if (2 * L <= N) {
          L = N + 1 - L;
          B = C;
          b = d;
          m = 1;
        } else {
          m++;
        }
        C = nextC;
      }
    }

    const numErrors = C.length - 1;
    if (numErrors <= 0 || numErrors * 2 > nsym) {
      return { ok: false, data: msg.subarray(0, n - nsym), corrected: 0 };
    }

    // Chien search
    const roots = [];
    for (let i = 0; i < n; i++) {
      const X = gfPow(2, n - 1 - i);
      const Xinv = gfDiv(1, X);
      if (gfPolyEvalLow(C, Xinv) === 0) {
        roots.push([i, X, Xinv]);
      }
    }
    if (roots.length !== numErrors) {
      return { ok: false, data: msg.subarray(0, n - nsym), corrected: 0 };
    }

    // Forney algorithm: Omega(x) = (S(x) * C(x)) mod x^nsym
    const omega = new Uint8Array(nsym);
    for (let i = 0; i < nsym; i++) {
      for (let j = 0; j < C.length; j++) {
        if (i + j < nsym) omega[i + j] ^= gfMul(synd[i], C[j]);
      }
    }
    const Cprime = [];
    for (let i = 1; i < C.length; i += 2) Cprime.push(C[i]);

    for (const [pos, X, Xinv] of roots) {
      const omegaVal = gfPolyEvalLow(omega, Xinv);
      const primeVal = gfPolyEvalLow(Cprime, gfMul(Xinv, Xinv));
      if (primeVal === 0) {
        return { ok: false, data: msg.subarray(0, n - nsym), corrected: 0 };
      }
      msg[pos] ^= gfMul(X, gfDiv(omegaVal, primeVal));
    }

    // Re-verify syndromes == 0
    for (let i = 0; i < nsym; i++) {
      if (gfPolyEval(msg, gfPow(2, i)) !== 0) {
        return { ok: false, data: msg.subarray(0, n - nsym), corrected: 0 };
      }
    }
    return { ok: true, data: msg.subarray(0, n - nsym), corrected: numErrors };
  }

  function normalizeKeyString(secretKey) {
    const clean = String(secretKey || '').trim();
    return clean ? ('PRIV:' + clean) : PUBLIC_KEY_SALT;
  }

  function buildStegoPacket(claimText, secretKey) {
    const safeText = String(claimText || '© PixelCraft AI').trim() || '© PixelCraft AI';
    const utf8 = trimUtf8ToMaxBytes(safeText, MAX_CLAIM_BYTES);
    const rawData = new Uint8Array(DATA_BYTES);
    rawData[0] = MAGIC_0;
    rawData[1] = MAGIC_1;
    rawData[2] = utf8.length;
    rawData.set(utf8, 3);

    const keyStr = normalizeKeyString(secretKey);
    const mac = hmacSha256(keyStr, rawData.subarray(0, 29));
    rawData.set(mac.subarray(0, 5), 29); // 40-bit HMAC-SHA256 tag

    const pkt = rsEncode(rawData);

    const bits = new Uint8Array(PACKET_BITS);
    for (let b = 0; b < PACKET_BYTES; b++) {
      for (let k = 0; k < 8; k++) {
        bits[b * 8 + k] = (pkt[b] >> (7 - k)) & 1;
      }
    }
    return {
      packet: pkt,
      bits,
      claimUsed: utf8Decode(utf8),
      hmacHex: bytesToHex(mac.subarray(0, 5)),
      truncated: utf8Decode(utf8) !== safeText
    };
  }

  function verifyStegoBits(bits, secretKey) {
    if (!bits || bits.length < PACKET_BITS) {
      return { verified: false, magicFound: false, hmacValid: false, claim: '', hmacHex: '', rsCorrected: 0 };
    }
    const rawPkt = new Uint8Array(PACKET_BYTES);
    for (let b = 0; b < PACKET_BYTES; b++) {
      let val = 0;
      for (let k = 0; k < 8; k++) {
        val = (val << 1) | (bits[b * 8 + k] ? 1 : 0);
      }
      rawPkt[b] = val;
    }

    const decoded = rsDecode(rawPkt);
    const dataPkt = decoded.ok ? decoded.data : rawPkt.subarray(0, DATA_BYTES);

    const magicFound = (dataPkt[0] === MAGIC_0 && dataPkt[1] === MAGIC_1);
    const len = dataPkt[2];
    const lenValid = len >= 1 && len <= MAX_CLAIM_BYTES;

    const keyStr = normalizeKeyString(secretKey);
    const expectedMac = hmacSha256(keyStr, dataPkt.subarray(0, 29)).subarray(0, 5);
    const actualMac = dataPkt.subarray(29, 34);
    const hmacValid = magicFound && lenValid && constantTimeEqual(actualMac, expectedMac);

    let claim = '';
    if (magicFound && lenValid) {
      claim = utf8Decode(dataPkt.subarray(3, 3 + len));
    }

    return {
      verified: hmacValid,
      magicFound,
      lenValid,
      hmacValid,
      claim,
      rsCorrected: decoded.ok ? decoded.corrected : 0,
      hmacHex: bytesToHex(actualMac),
      expectedHmacHex: bytesToHex(expectedMac)
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Domain 1: Scale-Invariant 2x2 Smooth Sinusoidal Haar Macro-Grid (WhatsApp/Resize Resilient)
  // ---------------------------------------------------------------------------
  // Uses smooth basis phi(dx, dy) = sin(2*PI*dx) * sin(2*PI*dy) so cell boundaries fade cleanly to 0
  // with zero visible checkerboard seams while remaining invariant to linear lighting gradients & scaling.
  const HAAR_DELTA_MAP = { subtle: 3.4, balanced: 4.5, forensic: 7.2 };

  function embedMacroHaar(imageData, claimText, secretKey, strength) {
    const { data, width, height } = imageData;
    if (!data || width < 88 || height < 88) {
      throw new Error('Image must be at least 88x88 px for Macro-Haar embedding.');
    }

    const { bits, claimUsed, hmacHex, truncated } = buildStegoPacket(claimText, secretKey);
    const keySeed = 'PC_HAAR_V2:' + normalizeKeyString(secretKey);
    const perm = shuffledIndices(HAAR_CELLS, keySeed);

    const delta = HAAR_DELTA_MAP[strength] || HAAR_DELTA_MAP.balanced;
    const copies = Math.floor(HAAR_CELLS / PACKET_BITS); // 5 full distributed copies

    for (let r = 0; r < copies; r++) {
      for (let bitIdx = 0; bitIdx < PACKET_BITS; bitIdx++) {
        const cellIdx = perm[r * PACKET_BITS + bitIdx];
        const c = cellIdx % HAAR_COLS;
        const row = Math.floor(cellIdx / HAAR_COLS);

        const x0 = Math.floor((c * width) / HAAR_COLS);
        const x1 = Math.floor(((c + 1) * width) / HAAR_COLS);
        const y0 = Math.floor((row * height) / HAAR_ROWS);
        const y1 = Math.floor(((row + 1) * height) / HAAR_ROWS);
        const cw = Math.max(1, x1 - x0);
        const ch = Math.max(1, y1 - y0);

        let projSum = 0, basisSqSum = 0, sumLum = 0, cntTot = 0;
        for (let y = y0; y < y1; y++) {
          const sy = Math.sin((2 * Math.PI * (y - y0 + 0.5)) / ch);
          for (let x = x0; x < x1; x++) {
            const sx = Math.sin((2 * Math.PI * (x - x0 + 0.5)) / cw);
            const phi = sx * sy;
            const off = (y * width + x) * 4;
            const lum = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
            sumLum += lum;
            cntTot++;
            projSum += lum * phi;
            basisSqSum += phi * phi;
          }
        }

        // Normalized projection coefficient (expected ~ +/- targetAmp)
        const curAmp = projSum / (basisSqSum || 1);
        const meanLum = sumLum / (cntTot || 1);

        let targetAmp = delta;
        // Weber's Law contrast masking: sharp busy edges can mask stronger corrections invisibly,
        // while smooth regions stay gentle to guarantee zero visual artifacts.
        let maxStep = Math.max(9.0, delta * 1.5) + Math.min(20.0, Math.abs(curAmp) * 0.85);
        if (meanLum > 242 || meanLum < 13) {
          targetAmp = Math.min(delta, 4.5);
          maxStep = 5.0;
        }

        const desiredAmp = bits[bitIdx] === 0 ? targetAmp : -targetAmp;
        const step = clamp(desiredAmp - curAmp, -maxStep, maxStep);

        for (let y = y0; y < y1; y++) {
          const sy = Math.sin((2 * Math.PI * (y - y0 + 0.5)) / ch);
          for (let x = x0; x < x1; x++) {
            const sx = Math.sin((2 * Math.PI * (x - x0 + 0.5)) / cw);
            const dVal = step * sx * sy;
            const off = (y * width + x) * 4;
            data[off] = clamp255(data[off] + dVal);
            data[off + 1] = clamp255(data[off + 1] + dVal);
            data[off + 2] = clamp255(data[off + 2] + dVal);
          }
        }
      }
    }

    return {
      engine: 'macro-haar',
      claimUsed,
      hmacHex,
      truncated,
      cellsModified: copies * PACKET_BITS
    };
  }

  function extractMacroHaar(imageData, secretKey) {
    const { data, width, height } = imageData;
    if (!data || width < 88 || height < 88) {
      return { verified: false, magicFound: false, confidence: 0, claim: '', error: 'Image too small (<88px).' };
    }

    const keySeed = 'PC_HAAR_V2:' + normalizeKeyString(secretKey);
    const perm = shuffledIndices(HAAR_CELLS, keySeed);
    const copies = Math.floor(HAAR_CELLS / PACKET_BITS); // 5

    const bitScores = new Float64Array(PACKET_BITS);
    const cellDiffs = new Float32Array(HAAR_CELLS);

    for (let r = 0; r < copies; r++) {
      for (let bitIdx = 0; bitIdx < PACKET_BITS; bitIdx++) {
        const cellIdx = perm[r * PACKET_BITS + bitIdx];
        const c = cellIdx % HAAR_COLS;
        const row = Math.floor(cellIdx / HAAR_COLS);

        const x0 = Math.floor((c * width) / HAAR_COLS);
        const x1 = Math.floor(((c + 1) * width) / HAAR_COLS);
        const y0 = Math.floor((row * height) / HAAR_ROWS);
        const y1 = Math.floor(((row + 1) * height) / HAAR_ROWS);
        const cw = Math.max(1, x1 - x0);
        const ch = Math.max(1, y1 - y0);

        let projSum = 0, basisSqSum = 0;
        for (let y = y0; y < y1; y++) {
          const sy = Math.sin((2 * Math.PI * (y - y0 + 0.5)) / ch);
          for (let x = x0; x < x1; x++) {
            const sx = Math.sin((2 * Math.PI * (x - x0 + 0.5)) / cw);
            const phi = sx * sy;
            const off = (y * width + x) * 4;
            const lum = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
            projSum += lum * phi;
            basisSqSum += phi * phi;
          }
        }

        const amp = projSum / (basisSqSum || 1);
        cellDiffs[cellIdx] = amp;
        // Bounded tanh soft-decision vote prevents outlier edge cells from drowning out clean copies
        bitScores[bitIdx] += Math.tanh(amp / 2.5);
      }
    }

    const bits = new Uint8Array(PACKET_BITS);
    let totalMargin = 0;
    for (let i = 0; i < PACKET_BITS; i++) {
      bits[i] = bitScores[i] >= 0 ? 0 : 1;
      totalMargin += Math.abs(bitScores[i]);
    }

    const res = verifyStegoBits(bits, secretKey);

    // Compute per-cell agreement heatmap (44x44)
    const heatmap = new Float32Array(HAAR_CELLS);
    let agreeCount = 0;
    for (let r = 0; r < copies; r++) {
      for (let bitIdx = 0; bitIdx < PACKET_BITS; bitIdx++) {
        const cellIdx = perm[r * PACKET_BITS + bitIdx];
        const expectedSign = bits[bitIdx] === 0 ? 1 : -1;
        const signedStrength = (cellDiffs[cellIdx] * expectedSign) / 6.0;
        heatmap[cellIdx] = clamp(signedStrength, -1, 1);
        if (signedStrength > 0) agreeCount++;
      }
    }

    const avgBitMargin = totalMargin / PACKET_BITS;
    const copyConsistency = agreeCount / (copies * PACKET_BITS);
    const confidence = Math.round(clamp((avgBitMargin / (copies * 0.72)) * 60 + copyConsistency * 40, 0, 100));

    return {
      engine: 'macro-haar',
      verified: res.verified,
      magicFound: res.magicFound,
      hmacValid: res.hmacValid,
      claim: res.claim,
      hmacHex: res.hmacHex,
      rsCorrected: res.rsCorrected,
      confidence,
      copyConsistency: Math.round(copyConsistency * 100),
      gridCols: HAAR_COLS,
      gridRows: HAAR_ROWS,
      heatmap
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Domain 2: 8x8 DCT Mid-Frequency Differential QIM + Block Tamper Map
  // ---------------------------------------------------------------------------
  const DCT_COS = (() => {
    const C = Array.from({ length: 8 }, () => new Float64Array(8));
    for (let k = 0; k < 8; k++) {
      const alpha = k === 0 ? Math.sqrt(1 / 8) : Math.sqrt(2 / 8);
      for (let n = 0; n < 8; n++) {
        C[k][n] = alpha * Math.cos(((2 * n + 1) * k * Math.PI) / 16);
      }
    }
    return C;
  })();

  function dct8x8Forward(block, out) {
    const tmp = new Float64Array(64);
    for (let r = 0; r < 8; r++) {
      const rOff = r * 8;
      for (let k = 0; k < 8; k++) {
        let sum = 0;
        const ck = DCT_COS[k];
        for (let n = 0; n < 8; n++) sum += block[rOff + n] * ck[n];
        tmp[rOff + k] = sum;
      }
    }
    for (let c = 0; c < 8; c++) {
      for (let k = 0; k < 8; k++) {
        let sum = 0;
        const ck = DCT_COS[k];
        for (let n = 0; n < 8; n++) sum += tmp[n * 8 + c] * ck[n];
        out[k * 8 + c] = sum;
      }
    }
  }

  function dct8x8Inverse(coeff, out) {
    const tmp = new Float64Array(64);
    for (let r = 0; r < 8; r++) {
      const rOff = r * 8;
      for (let n = 0; n < 8; n++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) sum += coeff[rOff + k] * DCT_COS[k][n];
        tmp[rOff + n] = sum;
      }
    }
    for (let c = 0; c < 8; c++) {
      for (let n = 0; n < 8; n++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) sum += tmp[k * 8 + c] * DCT_COS[k][n];
        out[n * 8 + c] = sum;
      }
    }
  }

  const DCT_GAP_MAP = { subtle: 8, balanced: 11, forensic: 18 };

  function embedDctQim(imageData, claimText, secretKey, strength) {
    const { data, width, height } = imageData;
    const bxCount = Math.floor(width / 8);
    const byCount = Math.floor(height / 8);
    const totalBlocks = bxCount * byCount;
    if (totalBlocks < PACKET_BITS) {
      throw new Error('Image too small for 8x8 DCT QIM embedding (needs >= 384 blocks).');
    }

    const { bits, claimUsed, hmacHex, truncated } = buildStegoPacket(claimText, secretKey);
    const perm = shuffledIndices(totalBlocks, 'PC_DCT_V2:' + normalizeKeyString(secretKey));
    const qGap = DCT_GAP_MAP[strength] || DCT_GAP_MAP.balanced;
    const maxShift = qGap * 1.4;

    const spatial = new Float64Array(64);
    const freq = new Float64Array(64);
    const recon = new Float64Array(64);
    const IDX_A = 2 * 8 + 3; // (2, 3)
    const IDX_B = 3 * 8 + 2; // (3, 2)

    for (let i = 0; i < totalBlocks; i++) {
      const bIdx = perm[i];
      const bit = bits[i % PACKET_BITS];
      const bx = bIdx % bxCount;
      const by = Math.floor(bIdx / bxCount);
      const sx = bx * 8;
      const sy = by * 8;

      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const off = ((sy + y) * width + (sx + x)) * 4;
          spatial[y * 8 + x] = (0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2]) - 128;
        }
      }

      dct8x8Forward(spatial, freq);
      const d = freq[IDX_A] - freq[IDX_B];
      let shift = 0;
      if (bit === 0 && d < qGap) {
        shift = Math.min(maxShift, (qGap - d) / 2);
      } else if (bit === 1 && d > -qGap) {
        shift = -Math.min(maxShift, (d + qGap) / 2);
      }

      if (shift !== 0) {
        freq[IDX_A] += shift;
        freq[IDX_B] -= shift;
        dct8x8Inverse(freq, recon);
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const deltaY = recon[y * 8 + x] - spatial[y * 8 + x];
            const off = ((sy + y) * width + (sx + x)) * 4;
            data[off] = clamp255(data[off] + deltaY);
            data[off + 1] = clamp255(data[off + 1] + deltaY);
            data[off + 2] = clamp255(data[off + 2] + deltaY);
          }
        }
      }
    }

    return {
      engine: 'dct-qim',
      claimUsed,
      hmacHex,
      truncated,
      blocksModified: totalBlocks
    };
  }

  function extractDctQim(imageData, secretKey) {
    const { data, width, height } = imageData;
    const bxCount = Math.floor(width / 8);
    const byCount = Math.floor(height / 8);
    const totalBlocks = bxCount * byCount;
    if (totalBlocks < PACKET_BITS) {
      return { verified: false, magicFound: false, confidence: 0, claim: '', error: 'Image too small for DCT.' };
    }

    const perm = shuffledIndices(totalBlocks, 'PC_DCT_V2:' + normalizeKeyString(secretKey));
    const bitScores = new Float64Array(PACKET_BITS);
    const blockDiffs = new Float32Array(totalBlocks);

    const spatial = new Float64Array(64);
    const freq = new Float64Array(64);
    const IDX_A = 2 * 8 + 3;
    const IDX_B = 3 * 8 + 2;

    for (let i = 0; i < totalBlocks; i++) {
      const bIdx = perm[i];
      const bx = bIdx % bxCount;
      const by = Math.floor(bIdx / bxCount);
      const sx = bx * 8;
      const sy = by * 8;

      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const off = ((sy + y) * width + (sx + x)) * 4;
          spatial[y * 8 + x] = (0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2]) - 128;
        }
      }

      dct8x8Forward(spatial, freq);
      const d = freq[IDX_A] - freq[IDX_B];
      blockDiffs[bIdx] = d;
      bitScores[i % PACKET_BITS] += clamp(d, -32, 32);
    }

    const bits = new Uint8Array(PACKET_BITS);
    let totalMargin = 0;
    const copies = Math.max(1, Math.floor(totalBlocks / PACKET_BITS));
    for (let i = 0; i < PACKET_BITS; i++) {
      bits[i] = bitScores[i] >= 0 ? 0 : 1;
      totalMargin += Math.abs(bitScores[i]);
    }

    const res = verifyStegoBits(bits, secretKey);

    // Block-level tamper map (raw failure vs consensus bit, then 3x3 spatial density smoothing)
    const rawFail = new Uint8Array(totalBlocks);
    let agreeCount = 0;
    for (let i = 0; i < totalBlocks; i++) {
      const bIdx = perm[i];
      const bit = bits[i % PACKET_BITS];
      const d = blockDiffs[bIdx];
      const ok = (bit === 0 && d > 1.5) || (bit === 1 && d < -1.5);
      if (ok) agreeCount++;
      else rawFail[bIdx] = 1;
    }

    const tamperScores = new Float32Array(totalBlocks);
    let tamperedBlockCount = 0;
    for (let by = 0; by < byCount; by++) {
      for (let bx = 0; bx < bxCount; bx++) {
        let sum = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = by + dy;
          if (ny < 0 || ny >= byCount) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = bx + dx;
            if (nx < 0 || nx >= bxCount) continue;
            sum += rawFail[ny * bxCount + nx];
            cnt++;
          }
        }
        const ratio = sum / cnt;
        tamperScores[by * bxCount + bx] = ratio;
        if (ratio >= 0.62) tamperedBlockCount++;
      }
    }

    const avgMargin = totalMargin / PACKET_BITS;
    const agreePct = agreeCount / totalBlocks;
    const confidence = Math.round(clamp((avgMargin / (copies * 14)) * 55 + agreePct * 45, 0, 100));

    return {
      engine: 'dct-qim',
      verified: res.verified,
      magicFound: res.magicFound,
      hmacValid: res.hmacValid,
      claim: res.claim,
      hmacHex: res.hmacHex,
      rsCorrected: res.rsCorrected,
      confidence,
      blockAgreementPct: Math.round(agreePct * 100),
      tamperedAreaPct: Math.round((tamperedBlockCount / totalBlocks) * 1000) / 10,
      bxCount,
      byCount,
      tamperScores
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Anti-AI Sobel + Local Shannon Entropy Map & Adversarial Edge Shield
  // ---------------------------------------------------------------------------
  function analyzeEntropyMap(imageData, gridCols, gridRows) {
    const gC = gridCols || 16;
    const gR = gridRows || 16;
    const { data, width, height } = imageData;
    const lum = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const off = i * 4;
      lum[i] = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
    }

    const scores = new Float32Array(gC * gR);
    const meanLums = new Float32Array(gC * gR);
    let bestAnchor = { nx: 0.5, ny: 0.5, score: 0 };
    let globalSum = 0;

    for (let gr = 0; gr < gR; gr++) {
      const y0 = Math.floor((gr * height) / gR);
      const y1 = Math.floor(((gr + 1) * height) / gR);
      for (let gc = 0; gc < gC; gc++) {
        const x0 = Math.floor((gc * width) / gC);
        const x1 = Math.floor(((gc + 1) * width) / gC);

        const hist = new Uint32Array(16);
        let gradSum = 0, lumSum = 0, lumSq = 0, cnt = 0;

        for (let y = y0; y < y1; y++) {
          const ym = y > 0 ? y - 1 : 0;
          const yp = y < height - 1 ? y + 1 : height - 1;
          for (let x = x0; x < x1; x++) {
            const xm = x > 0 ? x - 1 : 0;
            const xp = x < width - 1 ? x + 1 : width - 1;
            const v = lum[y * width + x];
            lumSum += v;
            lumSq += v * v;
            hist[Math.min(15, v >> 4)]++;

            // Sobel approximation
            const gx =
              -lum[ym * width + xm] + lum[ym * width + xp] +
              -2 * lum[y * width + xm] + 2 * lum[y * width + xp] +
              -lum[yp * width + xm] + lum[yp * width + xp];
            const gy =
              -lum[ym * width + xm] - 2 * lum[ym * width + x] - lum[ym * width + xp] +
              lum[yp * width + xm] + 2 * lum[yp * width + x] + lum[yp * width + xp];
            gradSum += Math.sqrt(gx * gx + gy * gy) * 0.25;
            cnt++;
          }
        }

        const n = cnt || 1;
        const mean = lumSum / n;
        const std = Math.sqrt(Math.max(0, (lumSq / n) - mean * mean));
        const avgGrad = gradSum / n;

        let entropy = 0;
        for (let b = 0; b < 16; b++) {
          if (hist[b] > 0) {
            const p = hist[b] / n;
            entropy -= p * Math.log2(p);
          }
        }

        // Combined 0..100 resistance score
        const score = clamp(
          (entropy / 4.0) * 40 + (Math.min(avgGrad, 45) / 45) * 40 + (Math.min(std, 50) / 50) * 20,
          0,
          100
        );
        const idx = gr * gC + gc;
        scores[idx] = score;
        meanLums[idx] = mean;
        globalSum += score;

        // Bias bestAnchor slightly inside safe zone (skip extreme outer border cells so simple cropping fails)
        const nx = (gc + 0.5) / gC;
        const ny = (gr + 0.5) / gR;
        const interiorBonus = (nx > 0.16 && nx < 0.84 && ny > 0.16 && ny < 0.84) ? 1.25 : 0.65;
        if (score * interiorBonus > bestAnchor.weightedScore || !bestAnchor.weightedScore) {
          bestAnchor = { nx, ny, score: Math.round(score), weightedScore: score * interiorBonus };
        }
      }
    }

    return {
      gridCols: gC,
      gridRows: gR,
      scores,
      meanLums,
      avgScore: Math.round(globalSum / (gC * gR)),
      bestAnchor: { nx: bestAnchor.nx, ny: bestAnchor.ny, score: bestAnchor.score }
    };
  }

  function sampleRegionLuminance(imageData, nx, ny, boxFracW, boxFracH) {
    const { data, width, height } = imageData;
    const bw = Math.max(8, Math.round(width * (boxFracW || 0.22)));
    const bh = Math.max(8, Math.round(height * (boxFracH || 0.1)));
    const x0 = clamp(Math.round(nx * width - bw / 2), 0, width - 1);
    const x1 = clamp(x0 + bw, 1, width);
    const y0 = clamp(Math.round(ny * height - bh / 2), 0, height - 1);
    const y1 = clamp(y0 + bh, 1, height);
    let sum = 0, cnt = 0;
    const step = Math.max(1, Math.floor((x1 - x0) / 24));
    for (let y = y0; y < y1; y += step) {
      for (let x = x0; x < x1; x += step) {
        const off = (y * width + x) * 4;
        sum += 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
        cnt++;
      }
    }
    return sum / (cnt || 1);
  }

  function applyAdversarialEdgeShield(imageData, strength) {
    const s = clamp(Number(strength) || 4, 1, 10);
    const { data, width, height } = imageData;
    const lum = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const off = i * 4;
      lum[i] = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
    }

    // Edge-guided multi-orientation high-frequency adversarial perturbation
    // Preserves smooth sky/skin regions while disrupting feature extractors & texture inpainting
    const amp = s * 1.15;
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        const gx = Math.abs(lum[idx + 1] - lum[idx - 1]);
        const gy = Math.abs(lum[idx + width] - lum[idx - width]);
        const edge = Math.min(1.0, (gx + gy) / 38.0);
        // Minimum baseline micro-dither (0.22) + edge-boosted phase wave
        const weight = 0.22 + 0.78 * edge;
        const wave = Math.sin(x * 0.91 + y * 0.63) * 0.55 + Math.cos(x * 0.72 - y * 1.13) * 0.45;
        const dR = wave * amp * weight;
        const dG = -wave * amp * weight * 0.65;
        const dB = Math.sin((x - y) * 0.85) * amp * weight * 0.8;

        const off = idx * 4;
        data[off] = clamp255(data[off] + dR);
        data[off + 1] = clamp255(data[off + 1] + dG);
        data[off + 2] = clamp255(data[off + 2] + dB);
      }
    }
  }

  function computeQualityMetrics(origData, modData) {
    if (!origData || !modData || origData.data.length !== modData.data.length) {
      return { psnr: 99, ssim: 1.0 };
    }
    const a = origData.data;
    const b = modData.data;
    const w = origData.width;
    const h = origData.height;

    let mseSum = 0;
    const pixelCount = w * h;
    for (let i = 0; i < a.length; i += 4) {
      const dr = a[i] - b[i];
      const dg = a[i + 1] - b[i + 1];
      const db = a[i + 2] - b[i + 2];
      mseSum += (dr * dr + dg * dg + db * db) / 3;
    }
    const mse = mseSum / (pixelCount || 1);
    const psnr = mse <= 1e-6 ? 99.0 : Math.min(99.0, 10 * Math.log10((255 * 255) / mse));

    // Fast 8x8 block luminance SSIM
    const c1 = 6.5025; // (0.01*255)^2
    const c2 = 58.5225; // (0.03*255)^2
    let ssimSum = 0, blockCnt = 0;
    const stepY = Math.max(8, Math.floor(h / 24));
    const stepX = Math.max(8, Math.floor(w / 24));

    for (let by = 0; by + 8 <= h; by += stepY) {
      for (let bx = 0; bx + 8 <= w; bx += stepX) {
        let sumA = 0, sumB = 0, sqA = 0, sqB = 0, cov = 0;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const off = ((by + y) * w + (bx + x)) * 4;
            const la = 0.299 * a[off] + 0.587 * a[off + 1] + 0.114 * a[off + 2];
            const lb = 0.299 * b[off] + 0.587 * b[off + 1] + 0.114 * b[off + 2];
            sumA += la; sumB += lb;
            sqA += la * la; sqB += lb * lb;
            cov += la * lb;
          }
        }
        const n = 64;
        const muA = sumA / n;
        const muB = sumB / n;
        const varA = Math.max(0, sqA / n - muA * muA);
        const varB = Math.max(0, sqB / n - muB * muB);
        const covAB = cov / n - muA * muB;
        const num = (2 * muA * muB + c1) * (2 * covAB + c2);
        const den = (muA * muA + muB * muB + c1) * (varA + varB + c2);
        ssimSum += num / (den || 1);
        blockCnt++;
      }
    }

    const ssim = blockCnt > 0 ? clamp(ssimSum / blockCnt, 0, 1) : 1.0;
    return {
      psnr: Math.round(psnr * 10) / 10,
      ssim: Math.round(ssim * 10000) / 10000
    };
  }

  // ---------------------------------------------------------------------------
  // 6. Pure-JS Binary Metadata Writers & Readers (PNG tEXt + JPEG EXIF & XMP)
  // ---------------------------------------------------------------------------
  function latin1Encode(str) {
    const s = String(str || '');
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      out[i] = code <= 255 ? code : 0x3f;
    }
    return out;
  }

  function latin1Decode(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function buildPngTextChunk(keyword, text) {
    const cleanKey = String(keyword).slice(0, 79);
    const keyBytes = latin1Encode(cleanKey);
    const valBytes = latin1Encode(String(text || ''));
    const dataLen = keyBytes.length + 1 + valBytes.length;

    const chunk = new Uint8Array(4 + 4 + dataLen + 4);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, dataLen, false);
    chunk[4] = 0x74; chunk[5] = 0x45; chunk[6] = 0x58; chunk[7] = 0x74; // 'tEXt'
    chunk.set(keyBytes, 8);
    chunk[8 + keyBytes.length] = 0;
    chunk.set(valBytes, 8 + keyBytes.length + 1);
    const crc = crc32(chunk, 4, 4 + dataLen);
    dv.setUint32(8 + dataLen, crc, false);
    return chunk;
  }

  function buildPngItxtChunk(keyword, text) {
    const cleanKey = String(keyword).slice(0, 79);
    const keyBytes = latin1Encode(cleanKey);
    const valBytes = utf8Encode(String(text || ''));
    // keyword \0 compFlag(0) compMethod(0) langTag("") \0 transKey("") \0 utf8Text
    const dataLen = keyBytes.length + 5 + valBytes.length;
    const chunk = new Uint8Array(4 + 4 + dataLen + 4);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, dataLen, false);
    chunk[4] = 0x69; chunk[5] = 0x54; chunk[6] = 0x58; chunk[7] = 0x74; // 'iTXt'
    chunk.set(keyBytes, 8);
    // 5 zero bytes for \0 + compFlag + compMethod + \0 + \0
    chunk.set(valBytes, 8 + keyBytes.length + 5);
    const crc = crc32(chunk, 4, 4 + dataLen);
    dv.setUint32(8 + dataLen, crc, false);
    return chunk;
  }

  function injectPngTextChunks(pngBytes, kvMap) {
    const bytes = pngBytes instanceof Uint8Array ? pngBytes : new Uint8Array(pngBytes);
    // Verify PNG magic + IHDR (at least 33 bytes)
    if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
      return bytes;
    }
    const chunks = [];
    let addedLen = 0;
    for (const [k, v] of Object.entries(kvMap || {})) {
      if (!v) continue;
      const strVal = String(v);
      const hasNonLatin1 = /[^\u0000-\u00ff]/.test(strVal);
      const c = hasNonLatin1 ? buildPngItxtChunk(k, strVal) : buildPngTextChunk(k, strVal);
      chunks.push(c);
      addedLen += c.length;
    }
    if (!addedLen) return bytes;

    const out = new Uint8Array(bytes.length + addedLen);
    out.set(bytes.subarray(0, 33), 0);
    let pos = 33;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    out.set(bytes.subarray(33), pos);
    return out;
  }

  function readPngTextChunks(bytes) {
    const meta = {};
    if (!bytes || bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return meta;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 8;
    while (pos + 12 <= bytes.length) {
      const len = dv.getUint32(pos, false);
      const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
      if (pos + 12 + len > bytes.length) break;
      if (type === 'tEXt') {
        const chunkData = bytes.subarray(pos + 8, pos + 8 + len);
        const nul = chunkData.indexOf(0);
        if (nul > 0) {
          const k = latin1Decode(chunkData.subarray(0, nul));
          const v = latin1Decode(chunkData.subarray(nul + 1));
          meta[k] = v;
        }
      } else if (type === 'iTXt') {
        const chunkData = bytes.subarray(pos + 8, pos + 8 + len);
        const nul = chunkData.indexOf(0);
        if (nul > 0 && nul + 5 <= chunkData.length) {
          const k = latin1Decode(chunkData.subarray(0, nul));
          let p = nul + 3; // skip \0, compFlag, compMethod
          const nulLang = chunkData.indexOf(0, p);
          if (nulLang >= 0) {
            const nulTrans = chunkData.indexOf(0, nulLang + 1);
            if (nulTrans >= 0) {
              meta[k] = utf8Decode(chunkData.subarray(nulTrans + 1));
            }
          }
        }
      }
      if (type === 'IEND') break;
      pos += 12 + len;
    }
    return meta;
  }

  function formatExifDate(date) {
    const d = date || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function buildExifApp1Segment(meta) {
    // Tags sorted ascending by TIFF IFD0 tag ID
    const entries = [
      { tag: 0x010e, str: meta.description || '' },
      { tag: 0x0131, str: meta.software || 'PixelCraft AI Watermark Studio' },
      { tag: 0x0132, str: meta.dateTime || formatExifDate(new Date()) },
      { tag: 0x013b, str: meta.artist || '' },
      { tag: 0x8298, str: meta.copyright || '' }
    ].filter((e) => e.str && e.str.trim().length > 0);

    if (!entries.length) return new Uint8Array(0);

    const encodedVals = entries.map((e) => {
      const b = utf8Encode(e.str);
      const withNul = new Uint8Array(b.length + 1);
      withNul.set(b);
      withNul[b.length] = 0;
      return withNul;
    });

    const ifdStart = 8;
    const ifdSize = 2 + entries.length * 12 + 4;
    let dataOffset = ifdStart + ifdSize;
    const offsets = [];
    for (let i = 0; i < encodedVals.length; i++) {
      if (encodedVals[i].length > 4) {
        offsets.push(dataOffset);
        dataOffset += encodedVals[i].length;
      } else {
        offsets.push(-1);
      }
    }

    const tiffLen = dataOffset;
    const app1PayloadLen = 6 + tiffLen; // 'Exif\0\0' + TIFF
    const seg = new Uint8Array(4 + app1PayloadLen);
    const dv = new DataView(seg.buffer);

    // JPEG APP1 marker + length
    seg[0] = 0xff; seg[1] = 0xe1;
    dv.setUint16(2, 2 + app1PayloadLen, false);
    // 'Exif\0\0'
    seg[4] = 0x45; seg[5] = 0x78; seg[6] = 0x69; seg[7] = 0x66; seg[8] = 0x00; seg[9] = 0x00;

    const tOff = 10;
    // TIFF Little Endian header: 'II', 42, offset=8
    seg[tOff] = 0x49; seg[tOff + 1] = 0x49;
    dv.setUint16(tOff + 2, 42, true);
    dv.setUint32(tOff + 4, 8, true);

    // IFD0 count
    dv.setUint16(tOff + 8, entries.length, true);
    for (let i = 0; i < entries.length; i++) {
      const eOff = tOff + 10 + i * 12;
      const valBytes = encodedVals[i];
      dv.setUint16(eOff, entries[i].tag, true);
      dv.setUint16(eOff + 2, 2, true); // ASCII
      dv.setUint32(eOff + 4, valBytes.length, true);
      if (valBytes.length <= 4) {
        for (let j = 0; j < valBytes.length; j++) seg[eOff + 8 + j] = valBytes[j];
      } else {
        dv.setUint32(eOff + 8, offsets[i], true);
        seg.set(valBytes, tOff + offsets[i]);
      }
    }
    // Next IFD offset = 0
    dv.setUint32(tOff + 10 + entries.length * 12, 0, true);
    return seg;
  }

  function escapeXml(str) {
    return String(str || '').replace(/[<>&'"]/g, (ch) => (
      { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[ch]
    ));
  }

  function buildXmpApp1Segment(meta) {
    const artist = escapeXml(meta.artist || 'PixelCraft Creator');
    const rights = escapeXml(meta.copyright || '');
    const desc = escapeXml(meta.description || '');
    const url = escapeXml(meta.licenseUrl || '');
    const xmpXml =
      `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
      `<x:xmpmeta xmlns:x="adobe:ns:meta/">` +
      `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
      `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/">` +
      `<xmp:CreatorTool>PixelCraft AI Watermark Studio</xmp:CreatorTool>` +
      `<xmpRights:Marked>True</xmpRights:Marked>` +
      (url ? `<xmpRights:WebStatement>${url}</xmpRights:WebStatement>` : '') +
      `<dc:creator><rdf:Seq><rdf:li>${artist}</rdf:li></rdf:Seq></dc:creator>` +
      (rights ? `<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">${rights}</rdf:li></rdf:Alt></dc:rights>` : '') +
      (desc ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${desc}</rdf:li></rdf:Alt></dc:description>` : '') +
      `</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

    const nsHeader = utf8Encode('http://ns.adobe.com/xap/1.0/\0');
    const xmlBytes = utf8Encode(xmpXml);
    const totalPayload = nsHeader.length + xmlBytes.length;
    if (totalPayload + 2 > 65535) return new Uint8Array(0);

    const seg = new Uint8Array(4 + totalPayload);
    const dv = new DataView(seg.buffer);
    seg[0] = 0xff; seg[1] = 0xe1;
    dv.setUint16(2, 2 + totalPayload, false);
    seg.set(nsHeader, 4);
    seg.set(xmlBytes, 4 + nsHeader.length);
    return seg;
  }

  function injectJpegExifAndXmp(jpegBytes, meta) {
    const bytes = jpegBytes instanceof Uint8Array ? jpegBytes : new Uint8Array(jpegBytes);
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;

    const exifSeg = buildExifApp1Segment(meta);
    const xmpSeg = buildXmpApp1Segment(meta);
    if (!exifSeg.length && !xmpSeg.length) return bytes;

    // Keep JFIF APP0 at start if present (spec compliant)
    let insertPos = 2;
    if (bytes.length > 6 && bytes[2] === 0xff && bytes[3] === 0xe0) {
      const app0Len = (bytes[4] << 8) | bytes[5];
      if (2 + 2 + app0Len < bytes.length) {
        insertPos = 2 + 2 + app0Len;
      }
    }

    const out = new Uint8Array(bytes.length + exifSeg.length + xmpSeg.length);
    out.set(bytes.subarray(0, insertPos), 0);
    let pos = insertPos;
    if (exifSeg.length) { out.set(exifSeg, pos); pos += exifSeg.length; }
    if (xmpSeg.length) { out.set(xmpSeg, pos); pos += xmpSeg.length; }
    out.set(bytes.subarray(insertPos), pos);
    return out;
  }

  function readJpegExifAndXmp(bytes) {
    const out = {};
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return out;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1];
      if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue; }
      const segLen = dv.getUint16(pos + 2, false);
      if (pos + 2 + segLen > bytes.length) break;

      if (marker === 0xe1 && segLen > 8) {
        const segData = bytes.subarray(pos + 4, pos + 2 + segLen);
        const headerStr = String.fromCharCode(...segData.subarray(0, Math.min(29, segData.length)));
        if (headerStr.startsWith('Exif\0\0')) {
          parseTiffIfd0(segData.subarray(6), out);
        } else if (headerStr.startsWith('http://ns.adobe.com/xap/1.0/')) {
          const xmpStr = utf8Decode(segData.subarray(29));
          const grab = (tag) => {
            const m = xmpStr.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
            if (!m) return '';
            const li = m[1].match(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i);
            return (li ? li[1] : m[1]).trim();
          };
          const cr = grab('dc:creator');
          const ri = grab('dc:rights');
          const de = grab('dc:description');
          const ws = grab('xmpRights:WebStatement');
          if (cr) out.XMP_Creator = cr;
          if (ri) out.XMP_Rights = ri;
          if (de) out.XMP_Description = de;
          if (ws) out.XMP_LicenseURL = ws;
        }
      }
      pos += 2 + segLen;
    }
    return out;
  }

  function parseTiffIfd0(tiff, out) {
    if (!tiff || tiff.length < 8) return;
    const little = tiff[0] === 0x49 && tiff[1] === 0x49;
    const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const ifd0Off = dv.getUint32(4, little);
    if (ifd0Off + 2 > tiff.length) return;
    const count = dv.getUint16(ifd0Off, little);
    const TAG_NAMES = {
      0x010e: 'ImageDescription',
      0x0131: 'Software',
      0x0132: 'DateTime',
      0x013b: 'Artist',
      0x8298: 'Copyright'
    };
    for (let i = 0; i < count; i++) {
      const eOff = ifd0Off + 2 + i * 12;
      if (eOff + 12 > tiff.length) break;
      const tag = dv.getUint16(eOff, little);
      const type = dv.getUint16(eOff + 2, little);
      const valCount = dv.getUint32(eOff + 4, little);
      if (type === 2 && TAG_NAMES[tag] && valCount > 0 && valCount < 4096) {
        let strBytes;
        if (valCount <= 4) {
          strBytes = tiff.subarray(eOff + 8, eOff + 8 + valCount);
        } else {
          const valOff = dv.getUint32(eOff + 8, little);
          if (valOff + valCount <= tiff.length) {
            strBytes = tiff.subarray(valOff, valOff + valCount);
          }
        }
        if (strBytes) {
          const nul = strBytes.indexOf(0);
          const clean = nul >= 0 ? strBytes.subarray(0, nul) : strBytes;
          out[TAG_NAMES[tag]] = utf8Decode(clean);
        }
      }
    }
  }

  return {
    PACKET_BYTES,
    PACKET_BITS,
    MAX_CLAIM_BYTES,
    HAAR_COLS,
    HAAR_ROWS,
    utf8Encode,
    utf8Decode,
    sha256,
    hmacSha256,
    bytesToHex,
    crc32,
    fnv1a32,
    mulberry32,
    buildStegoPacket,
    verifyStegoBits,
    rsEncode,
    rsDecode,
    embedMacroHaar,
    extractMacroHaar,
    embedDctQim,
    extractDctQim,
    analyzeEntropyMap,
    sampleRegionLuminance,
    applyAdversarialEdgeShield,
    computeQualityMetrics,
    injectPngTextChunks,
    readPngTextChunks,
    injectJpegExifAndXmp,
    readJpegExifAndXmp,
    formatExifDate
  };
}));
