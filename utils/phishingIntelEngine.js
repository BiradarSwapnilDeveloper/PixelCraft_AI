/**
 * PixelCraft AI — AEGIS-URL v4.0 Cyber-Forensic Phishing & Threat Intelligence Engine
 * Law-Enforcement / SOC Grade URL Dissection, Brand Impersonation, IDN Homograph,
 * DGA Entropy, SSRF-Guarded Redirect Tracing, Live DNS/TLS/RDAP, & Gemini AI Triage.
 */

'use strict';

const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const tls = require('tls');
const urlMod = require('url');
const crypto = require('crypto');

const forensicDnsResolver = new dns.promises.Resolver();
try {
  forensicDnsResolver.setServers(['8.8.8.8', '8.8.4.4']);
} catch (e) {}

let GoogleGenAI = null;
try {
  ({ GoogleGenAI } = require('@google/genai'));
} catch (e) {
  GoogleGenAI = null;
}

// ============================================================================
// 1. SSRF & PRIVATE NETWORK PROTECTION
// ============================================================================

function isPrivateOrReservedIpv4(ip) {
  if (!ip || !net.isIPv4(ip)) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => Number.isNaN(p) || p < 0 || p > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 127) return true; // 127.0.0.0/8 (Loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local / Cloud Metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24 & TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 Relay Anycast)
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & Reserved 224.0.0.0/4+
  return false;
}

function ipv4FromWords(hi, lo) {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function parseIpv6ToGroups(ip) {
  if (!ip || typeof ip !== 'string') return null;
  const clean = ip.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean || clean.includes('%') || !net.isIPv6(clean)) return null;

  const expandDottedTail = parts => {
    if (parts.length === 0) return parts;
    const last = parts[parts.length - 1];
    if (!last.includes('.')) return parts;
    if (!net.isIPv4(last)) return null;
    const octets = last.split('.').map(Number);
    const w1 = ((octets[0] << 8) | octets[1]).toString(16);
    const w2 = ((octets[2] << 8) | octets[3]).toString(16);
    return [...parts.slice(0, -1), w1, w2];
  };

  let rawGroups = [];
  if (clean.includes('::')) {
    const halves = clean.split('::');
    if (halves.length !== 2) return null;
    const left = halves[0] ? halves[0].split(':') : [];
    if (left.some(p => !/^[0-9a-f]{1,4}$/.test(p))) return null;
    let right = halves[1] ? halves[1].split(':') : [];
    right = expandDottedTail(right);
    if (!right || right.some(p => !/^[0-9a-f]{1,4}$/.test(p))) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    rawGroups = [...left, ...new Array(missing).fill('0'), ...right];
  } else {
    let parts = clean.split(':');
    parts = expandDottedTail(parts);
    if (!parts || parts.length !== 8 || parts.some(p => !/^[0-9a-f]{1,4}$/.test(p))) return null;
    rawGroups = parts;
  }

  if (rawGroups.length !== 8) return null;
  return rawGroups.map(h => parseInt(h, 16));
}

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  if (!clean || clean.includes('%') || !net.isIP(clean)) return true;

  if (net.isIPv4(clean)) {
    return isPrivateOrReservedIpv4(clean);
  }

  if (net.isIPv6(clean)) {
    const g = parseIpv6ToGroups(clean);
    if (!g) return true; // Fail closed on unparseable IPv6

    // Unspecified (::/128) and Loopback (::1/128)
    const isAllZeroPrefix96 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
    if (isAllZeroPrefix96 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;

    // Deprecated IPv4-compatible IPv6 (::/96 -> e.g. ::127.0.0.1, ::a9fe:a9fe)
    if (isAllZeroPrefix96) {
      return isPrivateOrReservedIpv4(ipv4FromWords(g[6], g[7]));
    }

    // IPv4-mapped IPv6 (::ffff:0:0/96 -> covers dotted, compressed, expanded, and hex forms)
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
      return isPrivateOrReservedIpv4(ipv4FromWords(g[6], g[7]));
    }

    // IPv4-translated IPv6 (::ffff:0:0:0/96)
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
      return isPrivateOrReservedIpv4(ipv4FromWords(g[6], g[7]));
    }

    // NAT64 well-known prefix (64:ff9b::/96) & local-use NAT64 (64:ff9b:1::/48)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateOrReservedIpv4(ipv4FromWords(g[6], g[7]));
    }
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;

    // 6to4 (2002::/16 -> embedded IPv4 in g[1], g[2])
    if (g[0] === 0x2002) {
      return isPrivateOrReservedIpv4(ipv4FromWords(g[1], g[2]));
    }

    // Teredo (2001:0000::/32 -> server IPv4 in g[2..3] and inverted client IPv4 in g[6..7])
    if (g[0] === 0x2001 && g[1] === 0x0000) {
      if (isPrivateOrReservedIpv4(ipv4FromWords(g[2], g[3]))) return true;
      if (isPrivateOrReservedIpv4(ipv4FromWords(g[6] ^ 0xffff, g[7] ^ 0xffff))) return true;
    }

    if ((g[0] & 0xfe00) === 0xfc00) return true; // Unique Local (fc00::/7)
    if ((g[0] & 0xffc0) === 0xfe80) return true; // Link-Local (fe80::/10)
    if ((g[0] & 0xffc0) === 0xfec0) return true; // Site-Local deprecated (fec0::/10)
    if ((g[0] & 0xff00) === 0xff00) return true; // Multicast (ff00::/8)
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // Discard-Only (100::/64)
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // Documentation (2001:db8::/32)
    if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true; // Benchmarking (2001:2::/48)
    return false;
  }

  return true;
}

function withTimeout(promise, ms, fallbackValue = null) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise(resolve => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
    })
  ]);
}

function detectObfuscatedIpLiteral(rawInput) {
  try {
    const withoutScheme = String(rawInput || '').replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
    const authority = withoutScheme.split(/[/?#]/)[0].split('@').pop();
    const rawHost = authority.startsWith('[') ? authority : authority.split(':')[0];
    if (!rawHost) return false;
    if (/^\d+$/.test(rawHost)) return true; // Decimal IP e.g. 2130706433
    if (/^0x[0-9a-f]+$/i.test(rawHost)) return true; // Hex IP e.g. 0x7f000001
    if (/^0[0-7]+(\.0?[0-7]+){0,3}$/.test(rawHost) && rawHost.includes('0')) return true; // Octal IP
    return false;
  } catch (e) {
    return false;
  }
}

async function validateSsrfAndResolve(urlString, rawInput = '', opts = {}) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch (e) {
    return {
      validSyntax: false,
      ssrfBlocked: true,
      canProbeNetwork: false,
      reason: 'Malformed URL syntax or unsupported URI scheme.',
      resolvedIps: [],
      isIpLiteral: false,
      ipObfuscated: false
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      validSyntax: true,
      ssrfBlocked: true,
      canProbeNetwork: false,
      reason: `Blocked non-HTTP(S) scheme (${parsed.protocol}) to prevent SSRF or protocol smuggling.`,
      resolvedIps: [],
      isIpLiteral: false,
      ipObfuscated: false
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const cleanHost = hostname.replace(/^\[|\]$/g, '');
  const ipObfuscated = detectObfuscatedIpLiteral(rawInput || urlString);

  if (
    !hostname ||
    cleanHost.includes('%') ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'instance-data' ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    return {
      validSyntax: true,
      ssrfBlocked: true,
      canProbeNetwork: false,
      reason: `SSRF Defense Blocked: Target host "${hostname || rawInput}" resolves to restricted local or cloud metadata infrastructure.`,
      resolvedIps: [],
      isIpLiteral: net.isIP(cleanHost) !== 0,
      ipObfuscated
    };
  }

  if (net.isIP(cleanHost)) {
    const reserved = isPrivateOrReservedIp(cleanHost);
    return {
      validSyntax: true,
      ssrfBlocked: reserved,
      canProbeNetwork: !reserved,
      reason: reserved
        ? `SSRF Defense Blocked: IP literal "${cleanHost}" belongs to an internal loopback, RFC1918 private, or cloud metadata range.`
        : 'Public IPv4/IPv6 literal verified outside reserved CIDRs.',
      resolvedIps: reserved ? [] : [cleanHost],
      isIpLiteral: true,
      ipObfuscated
    };
  }

  // If caller explicitly skips network (Stealth mode), do not emit DNS packet; still enforce sync SSRF checks above
  if (opts.skipDns) {
    return {
      validSyntax: true,
      ssrfBlocked: false,
      canProbeNetwork: false,
      dnsStatus: 'STEALTH_SKIPPED',
      reason: 'Stealth lexical mode skipped outbound DNS lookup.',
      resolvedIps: [],
      isIpLiteral: false,
      ipObfuscated
    };
  }

  // Hostname DNS lookup for SSRF enforcement
  try {
    const lookupPromise = dns.promises.lookup(hostname, { all: true });
    const addresses = await withTimeout(lookupPromise, 2200, null);
    if (!addresses) {
      return {
        validSyntax: true,
        ssrfBlocked: false,
        canProbeNetwork: false,
        dnsStatus: 'TIMEOUT',
        reason: 'DNS lookup timed out before outbound network validation.',
        resolvedIps: [],
        isIpLiteral: false,
        ipObfuscated
      };
    }
    const sorted = [...addresses].sort((a, b) => (a.family || 4) - (b.family || 4));
    const ips = sorted.map(a => a.address).filter(Boolean);
    if (ips.length === 0) {
      return {
        validSyntax: true,
        ssrfBlocked: false,
        canProbeNetwork: false,
        dnsStatus: 'NXDOMAIN',
        reason: 'Domain has no DNS address records (NXDOMAIN / unregistered / taken down).',
        resolvedIps: [],
        isIpLiteral: false,
        ipObfuscated
      };
    }
    for (const ip of ips) {
      if (isPrivateOrReservedIp(ip)) {
        return {
          validSyntax: true,
          ssrfBlocked: true,
          canProbeNetwork: false,
          dnsStatus: 'SSRF_PRIVATE_DNS',
          reason: `SSRF Defense Blocked: Domain "${hostname}" resolved to restricted private/internal IP (${ip}).`,
          resolvedIps: ips,
          isIpLiteral: false,
          ipObfuscated
        };
      }
    }
    return {
      validSyntax: true,
      ssrfBlocked: false,
      canProbeNetwork: true,
      dnsStatus: 'RESOLVED',
      reason: 'Public DNS resolution verified safe for bounded inspection.',
      resolvedIps: ips,
      isIpLiteral: false,
      ipObfuscated
    };
  } catch (err) {
    const code = err && err.code ? err.code : 'DNS_ERR';
    const isNx = code === 'ENOTFOUND' || code === 'ENODATA';
    return {
      validSyntax: true,
      ssrfBlocked: false,
      canProbeNetwork: false,
      dnsStatus: isNx ? 'NXDOMAIN' : 'UNAVAILABLE',
      reason: isNx ? `Domain does not resolve (${code}).` : `DNS lookup unavailable (${code}).`,
      resolvedIps: [],
      isIpLiteral: false,
      ipObfuscated
    };
  }
}

function pinnedHttpRequest(targetUrl, ssrfCheck, opts = {}) {
  return new Promise((resolve, reject) => {
    const makeSsrfErr = msg => Object.assign(new Error(msg), { isSsrfViolation: true });

    if (!ssrfCheck || ssrfCheck.ssrfBlocked || !ssrfCheck.canProbeNetwork) {
      return reject(makeSsrfErr((ssrfCheck && ssrfCheck.reason) || 'Target failed SSRF pre-validation (fail-closed).'));
    }

    const resolvedIps = Array.isArray(ssrfCheck.resolvedIps) ? ssrfCheck.resolvedIps : [];
    if (resolvedIps.length === 0 || resolvedIps.some(ip => !net.isIP(String(ip).replace(/^\[|\]$/g, '')) || isPrivateOrReservedIp(ip))) {
      return reject(makeSsrfErr('Pinned IP validation failed: missing or restricted address (fail-closed).'));
    }

    const pinnedIp = String(resolvedIps[0]).replace(/^\[|\]$/g, '');
    const pinnedFamily = net.isIPv6(pinnedIp) ? 6 : 4;

    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      return reject(makeSsrfErr('Invalid URL during pinned request (fail-closed).'));
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return reject(makeSsrfErr(`Blocked non-HTTP(S) scheme ${parsed.protocol} (fail-closed).`));
    }

    const expectedHost = parsed.hostname.toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
    if (!expectedHost || expectedHost.includes('%')) {
      return reject(makeSsrfErr('Invalid host during pinned request (fail-closed).'));
    }

    const method = String(opts.method || 'HEAD').toUpperCase();
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 2200;
    const maxBytes = typeof opts.maxBytes === 'number' ? opts.maxBytes : 0;
    const headers = Object.assign({}, opts.headers || {});
    if (parsed.username || parsed.password) {
      // Strip embedded credentials from HTTP Basic Auth headers unless explicitly provided
      parsed.username = '';
      parsed.password = '';
    }

    const transport = parsed.protocol === 'https:' ? https : http;
    const pinnedLookup = (reqHost, lookupOpts, cb) => {
      let callback = cb;
      let options = lookupOpts;
      if (typeof lookupOpts === 'function') {
        callback = lookupOpts;
        options = {};
      }
      const normReqHost = String(reqHost || '').toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
      if (normReqHost !== expectedHost || isPrivateOrReservedIp(pinnedIp)) {
        return process.nextTick(callback, makeSsrfErr('SSRF lookup pin mismatch (fail-closed).'));
      }
      if (options && options.all) {
        return process.nextTick(callback, null, [{ address: pinnedIp, family: pinnedFamily }]);
      }
      return process.nextTick(callback, null, pinnedIp, pinnedFamily);
    };

    const reqOptions = {
      protocol: parsed.protocol,
      hostname: expectedHost,
      port: parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80),
      path: (parsed.pathname || '/') + (parsed.search || ''),
      method,
      headers,
      agent: false, // Bypass global HTTP(S) agents, proxy agents, and cross-request sockets
      lookup: pinnedLookup,
      family: pinnedFamily
    };
    if (parsed.protocol === 'https:' && !net.isIP(expectedHost)) {
      reqOptions.servername = expectedHost;
    }

    let settled = false;
    let req;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error('Request timeout');
      err.name = 'AbortError';
      try { if (req) req.destroy(err); } catch (e) {}
      reject(err);
    }, timeoutMs);

    const finishResolve = val => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const finishReject = err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    try {
      req = transport.request(reqOptions, res => {
        const remoteIp = res.socket && res.socket.remoteAddress ? String(res.socket.remoteAddress) : '';
        if (remoteIp && isPrivateOrReservedIp(remoteIp)) {
          try { res.destroy(); } catch (e) {}
          return finishReject(makeSsrfErr(`SSRF socket check blocked private peer IP (${remoteIp}).`));
        }

        const outHeaders = {};
        if (res.headers && typeof res.headers === 'object') {
          for (const [k, v] of Object.entries(res.headers)) {
            outHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
          }
        }
        const status = Number(res.statusCode || 0);

        if (method === 'HEAD' || maxBytes <= 0) {
          try { res.destroy(); } catch (e) {}
          return finishResolve({ status, headers: outHeaders, body: '', pinnedIp });
        }

        const chunks = [];
        let totalBytes = 0;
        let truncated = false;

        res.on('data', chunk => {
          if (settled || truncated) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const remaining = maxBytes - totalBytes;
          if (buf.length >= remaining) {
            chunks.push(buf.subarray(0, remaining));
            totalBytes = maxBytes;
            truncated = true;
            try { res.destroy(); } catch (e) {}
            finishResolve({ status, headers: outHeaders, body: Buffer.concat(chunks).toString('utf8'), pinnedIp });
          } else {
            chunks.push(buf);
            totalBytes += buf.length;
          }
        });

        res.on('end', () => {
          finishResolve({ status, headers: outHeaders, body: Buffer.concat(chunks).toString('utf8'), pinnedIp });
        });

        res.on('close', () => {
          finishResolve({ status, headers: outHeaders, body: Buffer.concat(chunks).toString('utf8'), pinnedIp });
        });

        res.on('error', err => finishReject(err));
      });

      req.on('socket', socket => {
        const verifySocketAddress = () => {
          if (socket && socket.remoteAddress && isPrivateOrReservedIp(socket.remoteAddress)) {
            const violation = makeSsrfErr(`SSRF socket connect blocked private peer IP (${socket.remoteAddress}).`);
            try { req.destroy(violation); } catch (e) {}
            finishReject(violation);
          }
        };
        if (socket.remoteAddress) verifySocketAddress();
        socket.on('connect', verifySocketAddress);
      });

      req.on('error', err => finishReject(err));
      req.end();
    } catch (err) {
      finishReject(err);
    }
  });
}

// ============================================================================
// 2. PUBLIC SUFFIX & URL STRUCTURE PARSER
// ============================================================================

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'ltd.uk', 'plc.uk',
  'co.in', 'org.in', 'gov.in', 'nic.in', 'ac.in', 'res.in', 'edu.in', 'net.in', 'firm.in', 'gen.in', 'ind.in',
  'com.au', 'net.au', 'org.au', 'gov.au', 'edu.au', 'asn.au', 'id.au',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp', 'ac.jp', 'ed.jp', 'gr.jp', 'lg.jp',
  'com.br', 'org.br', 'gov.br', 'net.br', 'edu.br',
  'co.za', 'org.za', 'gov.za', 'ac.za', 'net.za',
  'com.sg', 'org.sg', 'gov.sg', 'edu.sg', 'net.sg',
  'com.my', 'org.my', 'gov.my', 'edu.my', 'net.my',
  'com.pk', 'org.pk', 'gov.pk', 'edu.pk',
  'com.bd', 'org.bd', 'gov.bd', 'edu.bd',
  'com.cn', 'org.cn', 'gov.cn', 'edu.cn', 'net.cn',
  'com.hk', 'org.hk', 'gov.hk', 'edu.hk',
  'com.tw', 'org.tw', 'gov.tw', 'edu.tw',
  'co.nz', 'org.nz', 'govt.nz', 'ac.nz',
  'co.kr', 'or.kr', 'go.kr', 'ac.kr',
  'co.id', 'or.id', 'go.id', 'ac.id',
  'com.mx', 'org.mx', 'gob.mx', 'edu.mx',
  'com.tr', 'org.tr', 'gov.tr', 'edu.tr',
  'com.sa', 'org.sa', 'gov.sa', 'edu.sa',
  'co.ae', 'org.ae', 'gov.ae', 'ac.ae',
  'com.ng', 'org.ng', 'gov.ng', 'edu.ng',
  'co.ke', 'or.ke', 'go.ke', 'ac.ke',
  'com.ph', 'org.ph', 'gov.ph',
  'com.vn', 'org.vn', 'gov.vn',
  'com.ar', 'org.ar', 'gob.ar',
  'com.co', 'org.co', 'gov.co',
  'co.il', 'org.il', 'ac.il', 'gov.il',
  'gc.ca', 'eu.org', 'uk.com', 'us.com', 'de.com', 'ru.net'
]);

const ABUSED_TUNNEL_DOMAINS = new Set([
  'ngrok.io', 'ngrok-free.app', 'ngrok-free.dev', 'ngrok.app',
  'trycloudflare.com', 'loca.lt', 'serveo.net', 'serveousercontent.com',
  'bore.pub', 'localhost.run', 'tailscale.ts.net', 'pinggy.link'
]);

const ABUSED_HOSTING_SUFFIXES = new Set([
  'pages.dev', 'workers.dev', 'r2.dev', 'vercel.app', 'netlify.app',
  'web.app', 'firebaseapp.com', 'blogspot.com', 'sites.google.com',
  'weebly.com', 'wixsite.com', 'github.io', 'gitlab.io', 'glitch.me',
  'repl.co', 'replit.app', 'herokuapp.com', 'onrender.com',
  '000webhostapp.com', 'duckdns.org', 'ddns.net', 'no-ip.com',
  'no-ip.org', 'hopto.org', 'zapto.org', 'bplaced.net', 'rf.gd',
  'infinityfreeapp.com', 'epizy.com', 's3.amazonaws.com',
  'blob.core.windows.net', 'storage.googleapis.com', 'backblazeb2.com',
  'framer.website', 'carrd.co', 'webflow.io', 'notion.site', 'canva.site'
]);

const SHORTENER_DOMAINS = new Set([
  'bit.ly', 'bitly.com', 't.co', 'goo.gl', 'tinyurl.com', 'is.gd', 'v.gd',
  'ow.ly', 'buff.ly', 'bit.do', 'shorturl.at', 'cutt.ly', 'shorte.st',
  'adf.ly', 'rb.gy', 't.ly', 'rebrand.ly', 'tiny.cc', 'clck.ru', 'surl.li',
  'lnkd.in', 'short.io', 'bl.ink', 'snip.ly', 'trib.al', 'ow.ly', 'x.co',
  'q.gs', 'j.mp', 'aka.ms', 'amzn.to', 'youtu.be', 'goo.su', 'kutt.it', 'dub.sh'
]);

// Official shorteners owned by major platforms (still unrolled, not penalized alone as shady)
const OFFICIAL_PLATFORM_SHORTENERS = new Set(['youtu.be', 'amzn.to', 'aka.ms', 't.co', 'lnkd.in']);

const HIGH_RISK_TLDS = new Set([
  'tk', 'ml', 'ga', 'cf', 'gq', 'top', 'xyz', 'click', 'zip', 'mov',
  'work', 'loan', 'win', 'cam', 'cfd', 'sbs', 'icu', 'rest', 'bar',
  'buzz', 'monster', 'cyou', 'quest', 'gdn', 'bid', 'date', 'faith',
  'review', 'stream', 'download', 'racing', 'party', 'trade',
  'accountant', 'cricket', 'science', 'webcam', 'kim', 'men', 'mom'
]);

const ELEVATED_RISK_TLDS = new Set([
  'online', 'site', 'website', 'club', 'vip', 'link', 'shop', 'store',
  'live', 'fun', 'uno', 'ink', 'pw', 'cc', 'ws', 'su', 'life', 'space',
  'today', 'world', 'support', 'center', 'email', 'cloud'
]);

function parseDomainStructure(rawHostname) {
  const clean = String(rawHostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const isIpLiteral = net.isIP(clean) !== 0;

  let asciiHostname = clean;
  let unicodeHostname = clean;
  try {
    asciiHostname = urlMod.domainToASCII(clean) || clean;
    unicodeHostname = urlMod.domainToUnicode(asciiHostname) || clean;
  } catch (e) {}

  if (isIpLiteral) {
    return {
      asciiHostname: clean,
      unicodeHostname: clean,
      registrableDomain: clean,
      sld: clean,
      tld: '',
      subdomain: '',
      subdomainLabels: [],
      subdomainDepth: 0,
      isIpLiteral: true,
      isTunnelHost: false,
      isMultiTenantHost: false,
      multiTenantPlatform: null
    };
  }

  const labels = asciiHostname.split('.').filter(Boolean);
  let tld = '';
  let sld = '';
  let registrableDomain = asciiHostname;
  let subdomainLabels = [];

  if (labels.length >= 3) {
    const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
    if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
      tld = lastTwo;
      sld = labels[labels.length - 3];
      registrableDomain = `${sld}.${tld}`;
      subdomainLabels = labels.slice(0, labels.length - 3);
    } else {
      tld = labels[labels.length - 1];
      sld = labels[labels.length - 2];
      registrableDomain = `${sld}.${tld}`;
      subdomainLabels = labels.slice(0, labels.length - 2);
    }
  } else if (labels.length === 2) {
    tld = labels[1];
    sld = labels[0];
    registrableDomain = `${sld}.${tld}`;
  } else if (labels.length === 1) {
    sld = labels[0];
  }

  const meaningfulSubs = subdomainLabels.filter(l => l !== 'www' && l !== 'm');
  let multiTenantPlatform = null;
  let isTunnelHost = false;

  for (const tunnel of ABUSED_TUNNEL_DOMAINS) {
    if (asciiHostname === tunnel || asciiHostname.endsWith('.' + tunnel)) {
      isTunnelHost = true;
      multiTenantPlatform = tunnel;
      break;
    }
  }
  if (!multiTenantPlatform) {
    for (const hostSuffix of ABUSED_HOSTING_SUFFIXES) {
      if (asciiHostname === hostSuffix || asciiHostname.endsWith('.' + hostSuffix)) {
        multiTenantPlatform = hostSuffix;
        break;
      }
    }
  }

  return {
    asciiHostname,
    unicodeHostname,
    registrableDomain,
    sld,
    tld,
    subdomain: subdomainLabels.join('.'),
    subdomainLabels,
    subdomainDepth: meaningfulSubs.length,
    totalLabels: labels.length,
    isIpLiteral: false,
    isTunnelHost,
    isMultiTenantHost: Boolean(multiTenantPlatform),
    multiTenantPlatform
  };
}

// ============================================================================
// 3. UNICODE HOMOGRAPH, PUNYCODE & VISUAL CONFUSABLE SKELETON ENGINE
// ============================================================================

const UNICODE_CONFUSABLE_MAP = {
  // Cyrillic lookalikes
  '\u0430': 'a', '\u0410': 'a', // а, А
  '\u0435': 'e', '\u0415': 'e', // е, Е
  '\u0451': 'e', '\u0401': 'e', // ё, Ё
  '\u0454': 'e', // є
  '\u043E': 'o', '\u041E': 'o', // о, О
  '\u0440': 'p', '\u0420': 'p', // р, Р
  '\u0441': 'c', '\u0421': 'c', // с, С
  '\u0443': 'y', '\u0423': 'y', // у, У
  '\u0445': 'x', '\u0425': 'x', // х, Х
  '\u0456': 'i', '\u0406': 'i', // і, І
  '\u0457': 'i', '\u0407': 'i', // ї, Ї
  '\u0458': 'j', '\u0408': 'j', // ј, Ј
  '\u0455': 's', '\u0405': 's', // ѕ, Ѕ
  '\u04CF': 'l', '\u04C0': 'l', // ӏ, Ӏ (palochka -> l / i)
  '\u043A': 'k', '\u041A': 'k', // к, К
  '\u043C': 'm', '\u041C': 'm', // м, М
  '\u043D': 'h', '\u041D': 'h', // н, Н
  '\u0442': 't', '\u0422': 't', // т, Т
  '\u0432': 'b', '\u0412': 'b', // в, В
  '\u0501': 'd', '\u0500': 'd', // ԁ, Ԁ
  '\u051B': 'q', // ԛ
  '\u051D': 'w', // ԝ
  '\u04BB': 'h', // һ
  '\u04AE': 'y', '\u04AF': 'y', // ү
  '\u04E9': 'o', // ө
  // Greek lookalikes
  '\u03B1': 'a', '\u0391': 'a', // α, Α
  '\u03B2': 'b', '\u0392': 'b', // β, Β
  '\u03B5': 'e', '\u0395': 'e', // ε, Ε
  '\u03B6': 'z', '\u0396': 'z', // ζ, Ζ
  '\u03B7': 'n', '\u0397': 'h', // η, Η
  '\u03B9': 'i', '\u0399': 'i', // ι, Ι
  '\u03BA': 'k', '\u039A': 'k', // κ, Κ
  '\u03BC': 'u', '\u039C': 'm', // μ, Μ
  '\u03BD': 'v', '\u039D': 'n', // ν, Ν
  '\u03BF': 'o', '\u039F': 'o', // ο, Ο
  '\u03C1': 'p', '\u03A1': 'p', // ρ, Ρ
  '\u03C2': 'c', '\u03F2': 'c', // ς, ϲ
  '\u03C4': 't', '\u03A4': 't', // τ, Τ
  '\u03C5': 'u', '\u03A5': 'y', // υ, Υ
  '\u03C7': 'x', '\u03A7': 'x', // χ, Χ
  // Latin Extended / IPA / Turkish dotless
  '\u0131': 'i', // ı (dotless i)
  '\u0237': 'j', // ȷ (dotless j)
  '\u0261': 'g', // ɡ
  '\u0251': 'a', // ɑ
  '\u0269': 'i', // ɩ
  '\u028B': 'v', // ʋ
  '\u0142': 'l', // ł
  '\u00DF': 'ss', // ß
  '\u1D0F': 'o', // ᴏ
  '\u1D04': 'c', // ᴄ
  '\u1D07': 'e', // ᴇ
  '\u1D00': 'a', // ᴀ
  '\u0299': 'b', // ʙ
  '\u0280': 'r', // ʀ
  '\u1D1C': 'u'  // ᴜ
};

function detectScript(cp) {
  if (cp <= 0x007F) return 'ASCII';
  if ((cp >= 0x0080 && cp <= 0x024F) || (cp >= 0x1E00 && cp <= 0x1EFF)) return 'Latin-Ext';
  if ((cp >= 0x0400 && cp <= 0x052F) || (cp >= 0x2DE0 && cp <= 0x2DFF) || (cp >= 0xA640 && cp <= 0xA69F)) return 'Cyrillic';
  if (cp >= 0x0370 && cp <= 0x03FF) return 'Greek';
  if (cp >= 0x0530 && cp <= 0x058F) return 'Armenian';
  if (cp >= 0x13A0 && cp <= 0x13FF) return 'Cherokee';
  if (cp >= 0xFF01 && cp <= 0xFF5E) return 'Fullwidth';
  if ((cp >= 0x200B && cp <= 0x200F) || (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2060 && cp <= 0x206F) || cp === 0xFEFF || cp === 0x00AD) {
    return 'Invisible';
  }
  return 'Other-Unicode';
}

function toAsciiVisualSkeletonVariants(str) {
  const lower = String(str || '').toLowerCase();
  // First map unicode confusables + decompose diacritics
  let uniMapped = '';
  for (const ch of lower) {
    if (UNICODE_CONFUSABLE_MAP[ch]) {
      uniMapped += UNICODE_CONFUSABLE_MAP[ch];
    } else {
      const cp = ch.codePointAt(0);
      if (cp >= 0xFF01 && cp <= 0xFF5E) {
        uniMapped += String.fromCharCode(cp - 0xFEE0);
      } else {
        uniMapped += ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      }
    }
  }

  const baseApply = (s, oneRepl) =>
    s
      .replace(/rn/g, 'm')
      .replace(/vv/g, 'w')
      .replace(/cl/g, 'd')
      .replace(/0/g, 'o')
      .replace(/1/g, oneRepl)
      .replace(/3/g, 'e')
      .replace(/4/g, 'a')
      .replace(/5/g, 's')
      .replace(/6/g, 'g')
      .replace(/7/g, 't')
      .replace(/8/g, 'b')
      .replace(/9/g, 'g')
      .replace(/\$/g, 's')
      .replace(/@/g, 'a');

  return {
    unicodeMapped: uniMapped,
    skeletonL: baseApply(uniMapped, 'l'),
    skeletonI: baseApply(uniMapped, 'i')
  };
}

function analyzeHomographs(asciiHostname, unicodeHostname) {
  const hasPunycode = /(?:^|\.)xn--/i.test(asciiHostname);
  const nonAscii = /[^\x00-\x7F]/.test(unicodeHostname);
  const findings = [];
  const labelScripts = {};
  let hasInvisibleChars = false;
  let hasMixedScriptLabel = false;
  let hasCyrillicOrGreek = false;

  const labels = unicodeHostname.split('.');
  labels.forEach((lbl, labelIdx) => {
    const scriptsInLabel = new Set();
    let idx = 0;
    for (const ch of lbl) {
      const cp = ch.codePointAt(0);
      const script = detectScript(cp);
      if (script === 'Invisible') hasInvisibleChars = true;
      if (script === 'Cyrillic' || script === 'Greek') hasCyrillicOrGreek = true;
      if (cp > 0x007F) {
        const mapped = UNICODE_CONFUSABLE_MAP[ch] || null;
        findings.push({
          labelIndex: labelIdx,
          label: lbl,
          charIndex: idx,
          char: ch,
          codePoint: 'U+' + cp.toString(16).toUpperCase().padStart(4, '0'),
          script,
          looksLike: mapped || '?'
        });
      }
      if (/[a-zA-Z]/.test(ch)) scriptsInLabel.add('Latin');
      else if (script !== 'ASCII' && script !== 'Invisible') scriptsInLabel.add(script);
      idx++;
    }
    labelScripts[labelIdx] = [...scriptsInLabel];
    if (scriptsInLabel.size > 1 && scriptsInLabel.has('Latin')) {
      hasMixedScriptLabel = true;
    }
  });

  const skeletons = toAsciiVisualSkeletonVariants(unicodeHostname);
  const isSuspiciousHomograph =
    hasInvisibleChars ||
    hasMixedScriptLabel ||
    hasCyrillicOrGreek ||
    (hasPunycode && findings.some(f => f.looksLike !== '?'));

  return {
    hasPunycode,
    nonAscii,
    asciiHostname,
    unicodeHostname,
    unicodeSkeleton: skeletons.unicodeMapped,
    asciiSkeletonL: skeletons.skeletonL,
    asciiSkeletonI: skeletons.skeletonI,
    hasInvisibleChars,
    hasMixedScriptLabel,
    hasCyrillicOrGreek,
    isSuspiciousHomograph,
    findings: findings.slice(0, 32)
  };
}

// ============================================================================
// 4. CURATED BRAND & TRUSTED INFRASTRUCTURE INTELLIGENCE (90+ ENTITIES)
// ============================================================================

const BRAND_REGISTRY = [
  // Tech, AI & Cloud
  { brand: 'Google', category: 'Tech & Cloud', stems: ['google', 'gmail', 'youtube', 'googledrive'], officialDomains: ['google.com', 'google.co.in', 'google.co.uk', 'google.de', 'google.fr', 'google.ca', 'google.com.au', 'google.co.jp', 'google.com.br', 'googleapis.com', 'googleusercontent.com', 'gstatic.com', 'gmail.com', 'googlemail.com', 'youtube.com', 'youtu.be', 'google.org', 'withgoogle.com', 'g.co'] },
  { brand: 'Microsoft', category: 'Tech & Cloud', stems: ['microsoft', 'microsoftonline', 'office365', 'outlook', 'onedrive', 'sharepoint', 'azure'], officialDomains: ['microsoft.com', 'microsoftonline.com', 'live.com', 'outlook.com', 'office.com', 'office365.com', 'azure.com', 'windows.com', 'msn.com', 'bing.com', 'sharepoint.com', 'onedrive.com', 'xbox.com', 'aka.ms', 'skype.com'] },
  { brand: 'Apple', category: 'Tech & Cloud', stems: ['apple', 'icloud', 'itunes', 'appleid'], officialDomains: ['apple.com', 'icloud.com', 'me.com', 'mac.com', 'itunes.com', 'mzstatic.com'] },
  { brand: 'Meta / Facebook', category: 'Social & Messaging', stems: ['facebook', 'fbcdn'], officialDomains: ['facebook.com', 'fb.com', 'fb.me', 'meta.com', 'messenger.com', 'fbcdn.net'] },
  { brand: 'Instagram', category: 'Social & Messaging', stems: ['instagram'], officialDomains: ['instagram.com', 'cdninstagram.com'] },
  { brand: 'WhatsApp', category: 'Social & Messaging', stems: ['whatsapp'], officialDomains: ['whatsapp.com', 'whatsapp.net', 'wa.me'] },
  { brand: 'LinkedIn', category: 'Social & Messaging', stems: ['linkedin'], officialDomains: ['linkedin.com', 'licdn.com', 'lnkd.in'] },
  { brand: 'X / Twitter', category: 'Social & Messaging', stems: ['twitter'], officialDomains: ['x.com', 'twitter.com', 't.co', 'twimg.com'] },
  { brand: 'Discord', category: 'Social & Messaging', stems: ['discord', 'discordapp'], officialDomains: ['discord.com', 'discord.gg', 'discordapp.com', 'discord.media'] },
  { brand: 'Telegram', category: 'Social & Messaging', stems: ['telegram'], officialDomains: ['telegram.org', 't.me', 'telegram.me'] },
  { brand: 'Snapchat', category: 'Social & Messaging', stems: ['snapchat'], officialDomains: ['snapchat.com', 'snap.com'] },
  { brand: 'TikTok', category: 'Social & Messaging', stems: ['tiktok'], officialDomains: ['tiktok.com', 'tiktokv.com'] },
  { brand: 'Reddit', category: 'Social & Messaging', stems: ['reddit'], officialDomains: ['reddit.com', 'redd.it', 'redditstatic.com'] },
  { brand: 'GitHub', category: 'Tech & Cloud', stems: ['github', 'githubusercontent'], officialDomains: ['github.com', 'githubusercontent.com', 'githubassets.com', 'git.io'] },
  { brand: 'GitLab', category: 'Tech & Cloud', stems: ['gitlab'], officialDomains: ['gitlab.com'] },
  { brand: 'OpenAI / ChatGPT', category: 'Tech & Cloud', stems: ['openai', 'chatgpt'], officialDomains: ['openai.com', 'chatgpt.com', 'oaistatic.com'] },
  { brand: 'Anthropic / Claude', category: 'Tech & Cloud', stems: ['anthropic', 'claude'], officialDomains: ['anthropic.com', 'claude.ai'] },
  { brand: 'Cloudflare', category: 'Tech & Cloud', stems: ['cloudflare'], officialDomains: ['cloudflare.com', 'cloudflareinsights.com', '1.1.1.1'] },
  { brand: 'Adobe', category: 'Tech & Cloud', stems: ['adobe', 'acrobat'], officialDomains: ['adobe.com', 'adobelogin.com', 'acrobat.com', 'behance.net'] },
  { brand: 'Dropbox', category: 'Tech & Cloud', stems: ['dropbox'], officialDomains: ['dropbox.com', 'dropboxusercontent.com', 'db.tt'] },
  { brand: 'DocuSign', category: 'Tech & Cloud', stems: ['docusign'], officialDomains: ['docusign.com', 'docusign.net'] },
  { brand: 'Zoom', category: 'Tech & Cloud', stems: ['zoomus', 'zoomgov'], officialDomains: ['zoom.us', 'zoom.com', 'zoomgov.com'] },
  { brand: 'Slack', category: 'Tech & Cloud', stems: ['slack'], officialDomains: ['slack.com', 'slack-edge.com'] },
  { brand: 'Netflix', category: 'Streaming & Gaming', stems: ['netflix'], officialDomains: ['netflix.com', 'nflximg.net'] },
  { brand: 'Spotify', category: 'Streaming & Gaming', stems: ['spotify'], officialDomains: ['spotify.com', 'scdn.co'] },
  { brand: 'Steam', category: 'Streaming & Gaming', stems: ['steampowered', 'steamcommunity'], officialDomains: ['steampowered.com', 'steamcommunity.com', 'valvesoftware.com', 's.team'] },
  { brand: 'Roblox', category: 'Streaming & Gaming', stems: ['roblox'], officialDomains: ['roblox.com', 'rbxcdn.com'] },
  { brand: 'Epic Games', category: 'Streaming & Gaming', stems: ['epicgames', 'fortnite'], officialDomains: ['epicgames.com', 'fortnite.com'] },

  // E-Commerce & Logistics
  { brand: 'Amazon', category: 'E-Commerce', stems: ['amazon', 'awsamazon', 'primevideo'], officialDomains: ['amazon.com', 'amazon.in', 'amazon.co.uk', 'amazon.de', 'amazon.co.jp', 'amazon.ca', 'amazon.com.au', 'amazon.fr', 'amazon.es', 'amazon.it', 'amzn.to', 'amzn.in', 'aws.amazon.com', 'primevideo.com', 'amazonaws.com'] },
  { brand: 'Flipkart', category: 'E-Commerce', stems: ['flipkart'], officialDomains: ['flipkart.com', 'fkrt.it'] },
  { brand: 'Myntra', category: 'E-Commerce', stems: ['myntra'], officialDomains: ['myntra.com'] },
  { brand: 'Meesho', category: 'E-Commerce', stems: ['meesho'], officialDomains: ['meesho.com'] },
  { brand: 'Swiggy', category: 'E-Commerce', stems: ['swiggy'], officialDomains: ['swiggy.com'] },
  { brand: 'Zomato', category: 'E-Commerce', stems: ['zomato'], officialDomains: ['zomato.com'] },
  { brand: 'eBay', category: 'E-Commerce', stems: ['ebay'], officialDomains: ['ebay.com', 'ebay.co.uk', 'ebay.in'] },
  { brand: 'Walmart', category: 'E-Commerce', stems: ['walmart'], officialDomains: ['walmart.com'] },
  { brand: 'Shopify', category: 'E-Commerce', stems: ['shopify'], officialDomains: ['shopify.com', 'myshopify.com'] },
  { brand: 'DHL', category: 'Logistics & Courier', stems: ['dhlexpress', 'dhlparcel', 'dhl'], officialDomains: ['dhl.com', 'dhl.de', 'dhl.co.uk', 'mydhl.express.dhl'] },
  { brand: 'FedEx', category: 'Logistics & Courier', stems: ['fedex'], officialDomains: ['fedex.com'] },
  { brand: 'UPS', category: 'Logistics & Courier', stems: ['upsparcel', 'upsdelivery'], officialDomains: ['ups.com'] },
  { brand: 'USPS', category: 'Logistics & Courier', stems: ['usps'], officialDomains: ['usps.com'] },
  { brand: 'Royal Mail', category: 'Logistics & Courier', stems: ['royalmail'], officialDomains: ['royalmail.com'] },
  { brand: 'India Post', category: 'Logistics & Courier', stems: ['indiapost', 'epostoffice'], officialDomains: ['indiapost.gov.in', 'cept.gov.in'] },
  { brand: 'Blue Dart', category: 'Logistics & Courier', stems: ['bluedart'], officialDomains: ['bluedart.com'] },
  { brand: 'Delhivery', category: 'Logistics & Courier', stems: ['delhivery'], officialDomains: ['delhivery.com'] },

  // Global & Indian Banking / Payments / Fintech
  { brand: 'PayPal', category: 'Banking & Payments', stems: ['paypal'], officialDomains: ['paypal.com', 'paypal.me', 'paypalobjects.com'] },
  { brand: 'Stripe', category: 'Banking & Payments', stems: ['stripe'], officialDomains: ['stripe.com', 'stripe.network'] },
  { brand: 'Razorpay', category: 'Banking & Payments', stems: ['razorpay'], officialDomains: ['razorpay.com', 'rzp.io'] },
  { brand: 'State Bank of India (SBI)', category: 'Banking & Payments', stems: ['onlinesbi', 'yonosbi', 'sbicard', 'sbi'], officialDomains: ['sbi.co.in', 'onlinesbi.sbi', 'onlinesbi.com', 'sbicard.com', 'sbi.bank.in', 'yonosbi.com'] },
  { brand: 'HDFC Bank', category: 'Banking & Payments', stems: ['hdfcbank', 'hdfc'], officialDomains: ['hdfcbank.com', 'hdfc.com', 'hdfcbank.net'] },
  { brand: 'ICICI Bank', category: 'Banking & Payments', stems: ['icicibank', 'icici'], officialDomains: ['icicibank.com', 'icici.com'] },
  { brand: 'Axis Bank', category: 'Banking & Payments', stems: ['axisbank'], officialDomains: ['axisbank.com', 'axis.bank.in'] },
  { brand: 'Kotak Mahindra Bank', category: 'Banking & Payments', stems: ['kotak', 'kotakbank'], officialDomains: ['kotak.com', 'kotak.bank.in'] },
  { brand: 'Punjab National Bank (PNB)', category: 'Banking & Payments', stems: ['pnbindia', 'netpnb'], officialDomains: ['pnbindia.in', 'netpnb.com'] },
  { brand: 'Bank of Baroda', category: 'Banking & Payments', stems: ['bankofbaroda', 'bobibanking'], officialDomains: ['bankofbaroda.in', 'bobibanking.com'] },
  { brand: 'Canara Bank', category: 'Banking & Payments', stems: ['canarabank'], officialDomains: ['canarabank.com'] },
  { brand: 'Paytm', category: 'Banking & Payments', stems: ['paytm'], officialDomains: ['paytm.com', 'paytm.in'] },
  { brand: 'PhonePe', category: 'Banking & Payments', stems: ['phonepe'], officialDomains: ['phonepe.com'] },
  { brand: 'NPCI / BHIM', category: 'Banking & Payments', stems: ['npci', 'bhimupi'], officialDomains: ['npci.org.in', 'bhimupi.org.in'] },
  { brand: 'CRED', category: 'Banking & Payments', stems: ['credclub'], officialDomains: ['cred.club'] },
  { brand: 'Zerodha', category: 'Banking & Payments', stems: ['zerodha', 'kite'], officialDomains: ['zerodha.com', 'kite.zerodha.com'] },
  { brand: 'Groww', category: 'Banking & Payments', stems: ['groww'], officialDomains: ['groww.in'] },
  { brand: 'Chase Bank', category: 'Banking & Payments', stems: ['chase'], officialDomains: ['chase.com', 'jpmorganchase.com'] },
  { brand: 'Bank of America', category: 'Banking & Payments', stems: ['bankofamerica', 'bofa'], officialDomains: ['bankofamerica.com', 'bofa.com'] },
  { brand: 'Wells Fargo', category: 'Banking & Payments', stems: ['wellsfargo'], officialDomains: ['wellsfargo.com'] },
  { brand: 'Citibank', category: 'Banking & Payments', stems: ['citibank', 'citi'], officialDomains: ['citi.com', 'citibank.com', 'citibank.co.in'] },
  { brand: 'American Express', category: 'Banking & Payments', stems: ['americanexpress', 'amex'], officialDomains: ['americanexpress.com'] },
  { brand: 'HSBC', category: 'Banking & Payments', stems: ['hsbc'], officialDomains: ['hsbc.com', 'hsbc.co.uk', 'hsbc.co.in'] },
  { brand: 'Barclays', category: 'Banking & Payments', stems: ['barclays'], officialDomains: ['barclays.co.uk', 'barclays.com'] },
  { brand: 'Revolut', category: 'Banking & Payments', stems: ['revolut'], officialDomains: ['revolut.com'] },
  { brand: 'Wise', category: 'Banking & Payments', stems: ['transferwise'], officialDomains: ['wise.com', 'transferwise.com'] },
  { brand: 'Cash App', category: 'Banking & Payments', stems: ['cashapp'], officialDomains: ['cash.app'] },
  { brand: 'Venmo', category: 'Banking & Payments', stems: ['venmo'], officialDomains: ['venmo.com'] },

  // Crypto & Web3
  { brand: 'Binance', category: 'Crypto & Web3', stems: ['binance'], officialDomains: ['binance.com', 'binance.us', 'binance.info'] },
  { brand: 'Coinbase', category: 'Crypto & Web3', stems: ['coinbase'], officialDomains: ['coinbase.com'] },
  { brand: 'MetaMask', category: 'Crypto & Web3', stems: ['metamask'], officialDomains: ['metamask.io'] },
  { brand: 'Trust Wallet', category: 'Crypto & Web3', stems: ['trustwallet'], officialDomains: ['trustwallet.com'] },
  { brand: 'Ledger', category: 'Crypto & Web3', stems: ['ledgerwallet', 'ledgerlive'], officialDomains: ['ledger.com'] },
  { brand: 'Kraken', category: 'Crypto & Web3', stems: ['kraken'], officialDomains: ['kraken.com'] },
  { brand: 'Phantom', category: 'Crypto & Web3', stems: ['phantomwallet'], officialDomains: ['phantom.app', 'phantom.com'] },

  // Government, Telecom & Utilities
  { brand: 'UIDAI / Aadhaar', category: 'Government & Identity', stems: ['uidai', 'aadhaar', 'aadhar', 'myaadhaar'], officialDomains: ['uidai.gov.in'] },
  { brand: 'Income Tax India', category: 'Government & Identity', stems: ['incometaxindia', 'incometax'], officialDomains: ['incometax.gov.in', 'incometaxindiaefiling.gov.in'] },
  { brand: 'DigiLocker', category: 'Government & Identity', stems: ['digilocker'], officialDomains: ['digilocker.gov.in'] },
  { brand: 'EPFO India', category: 'Government & Identity', stems: ['epfindia', 'epfo'], officialDomains: ['epfindia.gov.in'] },
  { brand: 'IRCTC', category: 'Travel & Telecom', stems: ['irctc'], officialDomains: ['irctc.co.in', 'irctc.com'] },
  { brand: 'Parivahan / eChallan', category: 'Government & Identity', stems: ['parivahan', 'echallan'], officialDomains: ['parivahan.gov.in'] },
  { brand: 'IRS (USA)', category: 'Government & Identity', stems: ['irsgov'], officialDomains: ['irs.gov'] },
  { brand: 'HMRC (UK)', category: 'Government & Identity', stems: ['hmrc'], officialDomains: ['gov.uk'] },
  { brand: 'Reliance Jio', category: 'Travel & Telecom', stems: ['jio', 'myjio'], officialDomains: ['jio.com'] },
  { brand: 'Airtel', category: 'Travel & Telecom', stems: ['airtel'], officialDomains: ['airtel.in', 'airtel.com'] },

  // Knowledge, Dev & Verified Infrastructure
  { brand: 'Wikipedia', category: 'Knowledge & Dev', stems: ['wikipedia', 'wikimedia'], officialDomains: ['wikipedia.org', 'wikimedia.org', 'wiktionary.org'] },
  { brand: 'Mozilla', category: 'Knowledge & Dev', stems: ['mozilla'], officialDomains: ['mozilla.org', 'firefox.com'] },
  { brand: 'freeCodeCamp', category: 'Knowledge & Dev', stems: ['freecodecamp'], officialDomains: ['freecodecamp.org'] },
  { brand: 'Stack Overflow', category: 'Knowledge & Dev', stems: ['stackoverflow', 'stackexchange'], officialDomains: ['stackoverflow.com', 'stackexchange.com'] },
  { brand: 'NPM', category: 'Knowledge & Dev', stems: ['npmjs'], officialDomains: ['npmjs.com'] },
  { brand: 'PyPI', category: 'Knowledge & Dev', stems: ['pypi'], officialDomains: ['pypi.org'] },
  { brand: 'Example / IANA', category: 'Standards & Test', stems: [], officialDomains: ['example.com', 'example.org', 'example.net', 'iana.org', 'ietf.org', 'w3.org'] },
  { brand: 'PixelCraft AI', category: 'Security Tools', stems: ['pixelcraftai'], officialDomains: ['pixelcraftaitools.com'] }
];

// Build fast lookup maps
const OFFICIAL_DOMAIN_MAP = new Map();
for (const entry of BRAND_REGISTRY) {
  for (const dom of entry.officialDomains) {
    OFFICIAL_DOMAIN_MAP.set(dom.toLowerCase(), entry);
  }
}

const PUBLIC_SECTOR_SUFFIXES = [
  '.gov', '.gov.in', '.nic.in', '.gov.uk', '.gov.au', '.gc.ca',
  '.mil', '.edu', '.ac.in', '.edu.in', '.ac.uk', '.edu.au'
];

const LURE_TOKENS = new Set([
  'login', 'signin', 'sign', 'verify', 'verification', 'update', 'kyc', 'ekyc',
  'secure', 'security', 'support', 'helpdesk', 'auth', 'oauth', 'account',
  'accounts', 'billing', 'pay', 'payment', 'payments', 'refund', 'reward',
  'rewards', 'bonus', 'claim', 'prize', 'gift', 'wallet', 'recover', 'recovery',
  'restore', 'unlock', 'suspend', 'suspended', 'alert', 'portal', 'online',
  'netbanking', 'track', 'tracking', 'parcel', 'delivery', 'customs',
  'redelivery', 'pan', 'aadhar', 'aadhaar', 'challan', 'tax', 'official',
  'help', 'care', 'service', 'services', 'card', 'banking', 'otp', 'web',
  'confirm', 'validate', 'validation', 'session', 'connect', 'airdrop', 'notice',
  'disconnect', 'electricity', 'bill', 'fastag', 'recharge'
]);

function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost);
      }
    }
  }
  return dp[m][n];
}

function findOfficialBrandForHost(asciiHostname, registrableDomain) {
  if (OFFICIAL_DOMAIN_MAP.has(asciiHostname)) return OFFICIAL_DOMAIN_MAP.get(asciiHostname);
  if (OFFICIAL_DOMAIN_MAP.has(registrableDomain)) return OFFICIAL_DOMAIN_MAP.get(registrableDomain);
  for (const [dom, entry] of OFFICIAL_DOMAIN_MAP.entries()) {
    if (asciiHostname.endsWith('.' + dom)) return entry;
  }
  return null;
}

const AMBIGUOUS_ENGLISH_BRAND_STEMS = new Set([
  'apple', 'amazon', 'chase', 'wise', 'slack', 'zoom', 'kraken', 'ledger', 'cred', 'kite', 'stripe', 'mint'
]);

function analyzeBrandImpersonation(domainInfo, homographInfo, pathContext = {}) {
  const { asciiHostname, registrableDomain, sld, subdomain, tld } = domainInfo;
  const officialEntry = findOfficialBrandForHost(asciiHostname, registrableDomain);

  if (officialEntry && !homographInfo.isSuspiciousHomograph) {
    return {
      isVerifiedOfficial: true,
      isOfficialPublicSector: PUBLIC_SECTOR_SUFFIXES.some(sfx => asciiHostname.endsWith(sfx)),
      verifiedBrand: { brand: officialEntry.brand, category: officialEntry.category },
      impersonatedBrand: null,
      attackType: null,
      evidence: `Registrable domain "${registrableDomain}" matches verified ${officialEntry.brand} infrastructure.`,
      closestBrands: []
    };
  }

  const isOfficialPublicSector = PUBLIC_SECTOR_SUFFIXES.some(sfx => asciiHostname.endsWith(sfx));

  const sldLower = sld.toLowerCase();
  const subLower = subdomain.toLowerCase();
  const sldParsed = parseDomainStructure(homographInfo.unicodeSkeleton);
  const uniSldSkeleton = sldParsed.sld || sldLower;
  const skelLInfo = parseDomainStructure(homographInfo.asciiSkeletonL);
  const skelIInfo = parseDomainStructure(homographInfo.asciiSkeletonI);
  const skelSldL = skelLInfo.sld || sldLower;
  const skelSldI = skelIInfo.sld || sldLower;

  const sldTokens = sldLower.split(/[-_]+/).filter(Boolean);
  const skelLTokens = skelSldL.split(/[-_]+/).filter(Boolean);
  const skelITokens = skelSldI.split(/[-_]+/).filter(Boolean);
  const subTokens = subLower.split(/[.\-_]+/).filter(Boolean);
  const skelSubL = parseDomainStructure(homographInfo.asciiSkeletonL).subdomain || '';
  const skelSubTokens = skelSubL.toLowerCase().split(/[.\-_]+/).filter(Boolean);
  const allDomainTokens = new Set([...sldTokens, ...skelLTokens, ...skelITokens, ...subTokens, ...skelSubTokens]);
  const hasLureTokenInDomain = [...allDomainTokens].some(t => LURE_TOKENS.has(t));

  let impersonated = null;
  let attackType = null;
  let evidence = '';
  let severityScore = 0;

  const brandCandidates = [];

  for (const entry of BRAND_REGISTRY) {
    // Never accuse an official domain of impersonating itself
    if (officialEntry && officialEntry.brand === entry.brand && !homographInfo.isSuspiciousHomograph) continue;

    // 0. Exact Brand Stem on Unofficial TLD (e.g., paypal.top, google.xyz, hdfcbank.click, sbi.online)
    if (!isOfficialPublicSector) {
      for (const stem of entry.stems) {
        if (stem.length < 4) continue;
        if (sldLower === stem) {
          const isAmbiguous = AMBIGUOUS_ENGLISH_BRAND_STEMS.has(stem);
          const hasSuspiciousContext =
            HIGH_RISK_TLDS.has(tld) ||
            ELEVATED_RISK_TLDS.has(tld) ||
            Boolean(pathContext.hasAuthPath) ||
            Boolean(pathContext.hasScamSlug);
          if (!isAmbiguous || hasSuspiciousContext) {
            impersonated = entry;
            attackType = 'EXACT_BRAND_TLD_SPOOF';
            evidence = `Domain "${registrableDomain}" uses exact protected brand name "${stem}" (${entry.brand}) on an unofficial TLD (.${tld}).`;
            severityScore = hasSuspiciousContext ? 82 : 68;
            break;
          }
        }
      }
      if (impersonated) break;
    }

    // 1. Unicode Homoglyph exact or stem match
    if (homographInfo.isSuspiciousHomograph) {
      for (const dom of entry.officialDomains) {
        const domSld = parseDomainStructure(dom).sld;
        if (uniSldSkeleton === domSld || homographInfo.unicodeSkeleton === dom) {
          impersonated = entry;
          attackType = 'IDN_HOMOGRAPH_IMPERSONATION';
          evidence = `Unicode/Punycode domain "${homographInfo.unicodeHostname}" visually mimics official "${dom}" (${entry.brand}).`;
          severityScore = 82;
          break;
        }
      }
      if (!impersonated) {
        for (const stem of entry.stems) {
          if (stem.length >= 4 && (uniSldSkeleton === stem || uniSldSkeleton.includes(stem))) {
            impersonated = entry;
            attackType = 'IDN_HOMOGRAPH_COMBO_SPOOF';
            evidence = `Unicode/Punycode domain "${homographInfo.unicodeHostname}" embeds spoofed "${stem}" (${entry.brand}).`;
            severityScore = 78;
            break;
          }
        }
      }
      if (impersonated) break;
    }

    // 2. Brand-in-Subdomain Camouflage (e.g., paypal.com.evil.xyz or login.sbi.verify-kyc.top)
    if (subLower) {
      for (const dom of entry.officialDomains) {
        if (subLower === dom || subLower.endsWith('.' + dom) || subLower.includes(dom + '.')) {
          impersonated = entry;
          attackType = 'SUBDOMAIN_DOMAIN_CAMOUFLAGE';
          evidence = `Subdomain embeds official domain "${dom}" while actual registrable owner is "${registrableDomain}".`;
          severityScore = 78;
          break;
        }
      }
      if (impersonated) break;
    }

    // 3. ASCII Visual Confusable / Leetspeak (rn -> m, vv -> w, 0 -> o, 1 -> l/i)
    for (const stem of entry.stems) {
      if (stem.length < 4) continue;
      if (
        (skelSldL === stem || skelSldI === stem) &&
        sldLower !== stem
      ) {
        impersonated = entry;
        attackType = 'VISUAL_CONFUSABLE_TYPOSQUAT';
        evidence = `Domain label "${sldLower}" uses character substitutions (${sldLower} -> ${stem}) to impersonate ${entry.brand}.`;
        severityScore = 76;
        break;
      }
    }
    if (impersonated) break;

    // 4. Combo-Squatting (Brand + Lure token in SLD or subdomain, including leetspeak/visual variants)
    for (const stem of entry.stems) {
      const checkTargets = [sldLower, skelSldL, skelSldI];
      let matchedCombo = false;

      // Exact or skeleton token in hyphenated SLD or Subdomain
      if (
        allDomainTokens.has(stem) &&
        (hasLureTokenInDomain || sldTokens.length >= 2 || domainInfo.isMultiTenantHost)
      ) {
        // Avoid generic 3-char matches unless paired with strong lure or multi-tenant/subdomain context
        if (stem.length >= 4 || hasLureTokenInDomain) {
          matchedCombo = true;
        }
      }

      // Concatenated brand + lure (e.g., paypallogin, sbikyc, hdfcverify, amazonclaim)
      if (!matchedCombo && stem.length >= 4) {
        for (const cand of checkTargets) {
          for (const lure of LURE_TOKENS) {
            if (lure.length < 3) continue;
            if (cand === `${stem}${lure}` || cand === `${lure}${stem}`) {
              matchedCombo = true;
              break;
            }
          }
          if (matchedCombo) break;
        }
      }

      if (matchedCombo && !isOfficialPublicSector) {
        impersonated = entry;
        attackType = 'COMBO_SQUATTING_LURE';
        evidence = `Untrusted domain "${registrableDomain}" (host "${asciiHostname}") combines protected brand "${entry.brand}" with phishing lure/hosting context.`;
        severityScore = 72;
        break;
      }
    }
    if (impersonated) break;

    // 5. Damerau-Levenshtein Fuzzy Typosquatting on SLD (raw + visual skeletons)
    for (const stem of entry.stems) {
      if (stem.length < 5) continue;
      const targets = [...new Set([sldLower, ...sldTokens, ...skelLTokens, ...skelITokens].filter(t => t.length >= 4))];
      for (const tok of targets) {
        if (tok === stem) continue;
        const maxLen = Math.max(tok.length, stem.length);
        const dist = damerauLevenshtein(tok, stem);
        const sim = Math.round(((maxLen - dist) / maxLen) * 100);
        if (dist <= 2) {
          brandCandidates.push({ brand: entry.brand, stem, dist, similarity: sim, category: entry.category });
        }
        const isFuzzyHit =
          dist === 1 ||
          (dist === 2 && stem.length >= 7 && tok[0] === stem[0] && Math.abs(tok.length - stem.length) <= 1);
        if (isFuzzyHit && !isOfficialPublicSector) {
          impersonated = entry;
          attackType = 'LEVENSHTEIN_TYPOSQUAT';
          evidence = `Domain token "${tok}" is edit-distance ${dist} (${sim}% visual/lexical match) from "${stem}" (${entry.brand}).`;
          severityScore = dist === 1 ? 74 : 62;
          break;
        }
      }
      if (impersonated) break;
    }
    if (impersonated) break;
  }

  // Collect closest brands for UI DNA visualization even when no spoof hit
  if (brandCandidates.length === 0 && sldLower.length >= 4) {
    for (const entry of BRAND_REGISTRY) {
      for (const stem of entry.stems) {
        if (stem.length < 4) continue;
        const maxLen = Math.max(sldLower.length, stem.length);
        const dist = damerauLevenshtein(sldLower, stem);
        const sim = Math.max(0, Math.round(((maxLen - dist) / maxLen) * 100));
        if (sim >= 55) {
          brandCandidates.push({ brand: entry.brand, stem, dist, similarity: sim, category: entry.category });
        }
      }
    }
  }
  brandCandidates.sort((a, b) => b.similarity - a.similarity || a.dist - b.dist);

  return {
    isVerifiedOfficial: false,
    isOfficialPublicSector,
    verifiedBrand: null,
    impersonatedBrand: impersonated ? { brand: impersonated.brand, category: impersonated.category } : null,
    attackType,
    evidence,
    severityScore,
    closestBrands: brandCandidates.slice(0, 3)
  };
}

// ============================================================================
// 5. SHANNON ENTROPY & DGA DETECTOR
// ============================================================================

function computeShannonEntropy(str) {
  const clean = String(str || '');
  if (!clean.length) return 0;
  const freq = new Map();
  for (const ch of clean) {
    freq.set(ch, (freq.get(ch) || 0) + 1);
  }
  let entropy = 0;
  const len = clean.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

function analyzeEntropyAndDga(domainInfo) {
  const sldCore = (domainInfo.sld || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const meaningfulSub = domainInfo.subdomainLabels.filter(l => l !== 'www' && l !== 'm').join('');
  const subCore = meaningfulSub.replace(/[^a-z0-9]/gi, '').toLowerCase();

  const sldEntropy = computeShannonEntropy(sldCore);
  const subEntropy = computeShannonEntropy(subCore);

  const vowels = (sldCore.match(/[aeiou]/g) || []).length;
  const vowelRatio = sldCore.length ? Number((vowels / sldCore.length).toFixed(2)) : 0;
  const digits = (sldCore.match(/[0-9]/g) || []).length;
  const digitRatio = sldCore.length ? Number((digits / sldCore.length).toFixed(2)) : 0;

  let digitLetterSwitches = 0;
  for (let i = 1; i < sldCore.length; i++) {
    const prevD = /\d/.test(sldCore[i - 1]);
    const currD = /\d/.test(sldCore[i]);
    if (prevD !== currD) digitLetterSwitches++;
  }

  const consonantRuns = sldCore.match(/[bcdfghjklmnpqrstvwxyz]{5,}/g) || [];
  const maxConsonantCluster = consonantRuns.reduce((m, r) => Math.max(m, r.length), 0);
  const hyphenCount = (domainInfo.sld.match(/-/g) || []).length;
  const isHexLike = /^[0-9a-f]{10,}$/i.test(sldCore);

  // DGA heuristic tuned to avoid false positives on readable multi-word brands
  const isDgaSuspected =
    isHexLike ||
    (sldCore.length >= 10 && sldEntropy >= 3.5 && (digitLetterSwitches >= 3 || vowelRatio < 0.16 || maxConsonantCluster >= 6)) ||
    (sldCore.length >= 14 && sldEntropy >= 3.85 && vowelRatio < 0.22) ||
    (subCore.length >= 14 && subEntropy >= 3.9 && (subCore.match(/\d/g) || []).length >= 4);

  return {
    sldEntropy,
    subEntropy,
    vowelRatio,
    digitRatio,
    digitLetterSwitches,
    maxConsonantCluster,
    hyphenCount,
    isDgaSuspected
  };
}

// ============================================================================
// 6. OPEN REDIRECT & EMBEDDED PAYLOAD EXTRACTOR
// ============================================================================

const REDIRECT_PARAM_NAMES = new Set([
  'url', 'u', 'q', 'redirect', 'redirect_url', 'redirect_uri', 'redir',
  'next', 'return', 'returnto', 'return_to', 'continue', 'dest',
  'destination', 'target', 'goto', 'link', 'out', 'r', 'to', 'forward', 'callback'
]);

function extractEmbeddedRedirectUrls(parsedUrl) {
  const candidates = [];
  const tryDecodeCandidate = (val, sourceKey) => {
    if (!val || typeof val !== 'string') return;
    let trimmed = val.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      candidates.push({ param: sourceKey, url: trimmed, encoding: 'raw' });
      return;
    }
    try {
      const dec = decodeURIComponent(trimmed);
      if (/^https?:\/\//i.test(dec)) {
        candidates.push({ param: sourceKey, url: dec, encoding: 'url-encoded' });
        return;
      }
    } catch (e) {}
    // Base64-encoded http(s):// ("aHR0c")
    if (/^aHR0c[A-Za-z0-9+/=_-]{6,}$/.test(trimmed)) {
      try {
        const b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (/^https?:\/\/[^\s"'<>]+$/i.test(decoded)) {
          candidates.push({ param: sourceKey, url: decoded, encoding: 'base64' });
        }
      } catch (e) {}
    }
  };

  for (const [k, v] of parsedUrl.searchParams.entries()) {
    if (REDIRECT_PARAM_NAMES.has(k.toLowerCase()) || /^https?:\/\//i.test(v) || /^aHR0c/i.test(v)) {
      tryDecodeCandidate(v, k);
    }
  }
  if (parsedUrl.hash && parsedUrl.hash.length > 8) {
    const hashBody = parsedUrl.hash.slice(1);
    if (/^https?:\/\//i.test(hashBody)) {
      tryDecodeCandidate(hashBody, '#fragment');
    }
  }
  return candidates.slice(0, 3);
}

// ============================================================================
// 7. LEXICAL & STRUCTURAL SCORING ENGINE (RUNS ON INITIAL + FINAL + EMBEDDED)
// ============================================================================

const DANGEROUS_EXT_REGEX = /\.(apk|exe|msi|bat|cmd|ps1|vbs|scr|hta|iso|img|lnk|dmg|pkg|jar|pif|cpl|reg|wsf)(?:$|[?#])/i;
const STRONG_SCAM_SLUGS = /(?:kyc[-_.]?update|ekyc|pan[-_.]?link|aadha?r[-_.]?update|electricity[-_.]?disconnect|challan[-_.]?pay|lottery[-_.]?claim|parcel[-_.]?fee|customs[-_.]?duty|seed[-_.]?phrase|wallet[-_.]?connect|account[-_.]?suspend|urgent[-_.]?verify|claim[-_.]?bonus|free[-_.]?gift|prize[-_.]?winner)/i;
const PATH_AUTH_LURE_REGEX = /(?:login|signin|sign[-_]?in|verify|update|kyc|ekyc|secure|banking|account|billing|auth|recover|password|passcode|otp|pin|cvv|wallet|crypto|claim|suspend)/i;

function evaluateStaticUrlSignals(urlString, rawInput = '', cfg = {}) {
  const parsed = new URL(urlString);
  const domain = parsed.hostname.toLowerCase();
  const domainInfo = parseDomainStructure(domain);
  const homographInfo = analyzeHomographs(domainInfo.asciiHostname, domainInfo.unicodeHostname);
  const hasScamSlugPre = STRONG_SCAM_SLUGS.test(domain + parsed.pathname + parsed.search);
  const hasAuthPathPre = PATH_AUTH_LURE_REGEX.test(parsed.pathname);
  const brandInfo = analyzeBrandImpersonation(domainInfo, homographInfo, {
    hasScamSlug: hasScamSlugPre,
    hasAuthPath: hasAuthPathPre
  });
  const entropyInfo = analyzeEntropyAndDga(domainInfo);

  const isAdminBlocklisted = (cfg.phishingBlocklist || []).some(d => domain === d || domain.endsWith('.' + d));
  const isAdminAllowlisted = (cfg.phishingAllowlist || []).some(d => domain === d || domain.endsWith('.' + d));

  const hasAtCredentialTrap =
    Boolean(parsed.username || parsed.password) ||
    /%40/i.test(parsed.host) ||
    /@/.test((rawInput || '').replace(/^https?:\/\//i, '').split(/[/?#]/)[0]);

  const isShortener = SHORTENER_DOMAINS.has(domainInfo.registrableDomain) || SHORTENER_DOMAINS.has(domain);
  const isOfficialShortener = OFFICIAL_PLATFORM_SHORTENERS.has(domainInfo.registrableDomain);
  const isHighRiskTLD = HIGH_RISK_TLDS.has(domainInfo.tld);
  const isElevatedTLD = ELEVATED_RISK_TLDS.has(domainInfo.tld);
  const isNonStandardPort = Boolean(parsed.port && parsed.port !== '80' && parsed.port !== '443');
  const hasDangerousExtension = DANGEROUS_EXT_REGEX.test(parsed.pathname + parsed.search);
  const hasScamSlug = STRONG_SCAM_SLUGS.test(domain + parsed.pathname + parsed.search);
  const hasAuthPath = PATH_AUTH_LURE_REGEX.test(parsed.pathname);
  const domainWordTokens = domain.split(/[.\-_]+/).filter(Boolean);
  const domainLureTokens = [...new Set(domainWordTokens.filter(t => LURE_TOKENS.has(t)))];
  const hasObfuscatedPath =
    parsed.pathname.includes('//') ||
    (parsed.pathname + parsed.search).length > 240 ||
    ((parsed.pathname.match(/%[0-9a-f]{2}/gi) || []).length >= 8);

  const ipObfuscated = detectObfuscatedIpLiteral(rawInput || urlString);

  // Embedded open-redirect inspection
  const embeddedRedirects = extractEmbeddedRedirectUrls(parsed);
  const embeddedEvaluations = [];
  for (const emb of embeddedRedirects) {
    try {
      const embParsed = new URL(emb.url);
      const embDom = parseDomainStructure(embParsed.hostname);
      const embOfficial = findOfficialBrandForHost(embDom.asciiHostname, embDom.registrableDomain);
      // Same official brand or another verified official domain is safe (e.g. Google OAuth continue=youtube.com)
      const sameOwner =
        embDom.registrableDomain === domainInfo.registrableDomain ||
        (brandInfo.verifiedBrand && embOfficial && embOfficial.brand === brandInfo.verifiedBrand.brand) ||
        Boolean(embOfficial);
      if (!sameOwner) {
        const embEval = evaluateStaticUrlSignals(emb.url, emb.url, cfg);
        embeddedEvaluations.push({
          param: emb.param,
          url: emb.url,
          encoding: emb.encoding,
          domain: embDom.registrableDomain,
          riskScore: embEval.baseScore,
          impersonatedBrand: embEval.brandInfo.impersonatedBrand
        });
      }
    } catch (e) {}
  }

  const maxEmbeddedRisk = embeddedEvaluations.reduce((m, e) => Math.max(m, e.riskScore), 0);
  const hasUntrustedOpenRedirect = embeddedEvaluations.length > 0 && maxEmbeddedRisk >= 20;
  const hasBenignEmbeddedRedirect = embeddedEvaluations.length > 0 && maxEmbeddedRisk < 20;

  const signals = [];
  let score = 0;

  if (isAdminBlocklisted) {
    signals.push({
      id: 'admin_blocklist',
      severity: 'CRITICAL',
      points: 98,
      title: 'Policy Blocklist Hit',
      detail: `Domain "${domain}" matches Control Room active threat blocklist.`
    });
    score = 98;
  }

  if (!isAdminBlocklisted) {
    // Verified Official Brand Baseline
    if (brandInfo.isVerifiedOfficial) {
      signals.push({
        id: 'verified_official_brand',
        severity: 'TRUST',
        points: 0,
        title: `Verified Official Brand (${brandInfo.verifiedBrand.brand})`,
        detail: brandInfo.evidence
      });
    } else if (brandInfo.isOfficialPublicSector) {
      signals.push({
        id: 'official_public_sector',
        severity: 'TRUST',
        points: 0,
        title: 'Official Government / Educational TLD',
        detail: `Domain belongs to restricted public-sector namespace (.${domainInfo.tld}).`
      });
    }

    if (hasAtCredentialTrap) {
      score += 68;
      signals.push({
        id: 'credential_diversion_at',
        severity: 'CRITICAL',
        points: 68,
        title: 'Authority Credential Diversion (@ Trap)',
        detail: 'URL embeds username/userinfo before "@" to spoof a trusted domain while actually navigating to the host after "@".'
      });
    }

    if (domainInfo.isIpLiteral) {
      const pts = hasAuthPath || ipObfuscated ? 72 : 52;
      score += pts;
      signals.push({
        id: 'raw_ip_hosting',
        severity: 'CRITICAL',
        points: pts,
        title: ipObfuscated ? 'Obfuscated Raw IP Address (Decimal/Hex/Octal)' : 'Direct Raw IPv4/IPv6 Hosting',
        detail: `URL routes directly to raw IP (${domainInfo.asciiHostname}) bypassing domain name reputation controls.`
      });
    }

    if (homographInfo.isSuspiciousHomograph) {
      const pts = brandInfo.impersonatedBrand ? 80 : (homographInfo.hasMixedScriptLabel || homographInfo.hasInvisibleChars ? 68 : 52);
      score += pts;
      signals.push({
        id: 'idn_homograph',
        severity: 'CRITICAL',
        points: pts,
        title: homographInfo.hasInvisibleChars ? 'Invisible Unicode / Bidi Spoofing' : 'IDN Punycode / Homoglyph Spoofing',
        detail: `Detected ${homographInfo.findings.length} non-ASCII visual lookalike glyph(s) decoding to "${homographInfo.unicodeHostname}".`
      });
    }

    if (brandInfo.impersonatedBrand && brandInfo.attackType !== 'IDN_HOMOGRAPH_IMPERSONATION') {
      const pts = brandInfo.severityScore || 70;
      score += pts;
      signals.push({
        id: 'brand_impersonation',
        severity: 'CRITICAL',
        points: pts,
        title: `Brand Impersonation (${brandInfo.impersonatedBrand.brand})`,
        detail: brandInfo.evidence
      });
    }

    if (hasScamSlug && !brandInfo.isVerifiedOfficial) {
      score += 48;
      signals.push({
        id: 'scam_lure_slug',
        severity: 'CRITICAL',
        points: 48,
        title: 'High-Confidence Scam / Smishing Lure Pattern',
        detail: 'URL contains explicit KYC/parcel/utility/wallet/account-suspension lure phrases common in fraud campaigns.'
      });
    } else if (domainLureTokens.length >= 2 && !brandInfo.isVerifiedOfficial && !brandInfo.isOfficialPublicSector) {
      const pts = domainLureTokens.length >= 3 ? 38 : 26;
      score += pts;
      signals.push({
        id: 'domain_lure_cluster',
        severity: domainLureTokens.length >= 3 ? 'HIGH' : 'MEDIUM',
        points: pts,
        title: `Stacked Credential Lure Words in Domain (${domainLureTokens.join(', ')})`,
        detail: `Domain packs ${domainLureTokens.length} security/account lure tokens ("${domainLureTokens.join('", "')}") typical of generic phishing infrastructure.`
      });
    }

    if (hasDangerousExtension) {
      const hasTrojanFileName = /(?:bank|security|kyc|update|aadha?r|pan|challan|invoice|bill|support|remote|anydesk|teamviewer|wallet)/i.test(parsed.pathname);
      const pts = brandInfo.isVerifiedOfficial ? 12 : (hasTrojanFileName ? 62 : 52);
      score += pts;
      signals.push({
        id: 'dangerous_payload_ext',
        severity: brandInfo.isVerifiedOfficial ? 'INFO' : 'CRITICAL',
        points: pts,
        title: hasTrojanFileName ? 'High-Risk Banking/Utility Malware Dropper (.apk/.exe)' : 'Executable / Malware Drop Extension',
        detail: `URL points directly to downloadable executable or installer artifact (${parsed.pathname.split('/').pop()}).`
      });
    }

    if (domainInfo.isTunnelHost) {
      const pts = hasAuthPath || brandInfo.impersonatedBrand ? 58 : 34;
      score += pts;
      signals.push({
        id: 'ephemeral_tunnel_host',
        severity: 'HIGH',
        points: pts,
        title: `Ephemeral Reverse Tunnel (${domainInfo.multiTenantPlatform})`,
        detail: 'Public tunneling proxy often abused by transient phishing kits (e.g. Evilginx/Zphisher) to evade domain takedowns.'
      });
    } else if (domainInfo.isMultiTenantHost && !brandInfo.isVerifiedOfficial) {
      const pts = hasAuthPath || brandInfo.impersonatedBrand ? 44 : 10;
      score += pts;
      signals.push({
        id: 'abused_free_hosting',
        severity: hasAuthPath ? 'HIGH' : 'INFO',
        points: pts,
        title: `Shared Static/Cloud App Host (${domainInfo.multiTenantPlatform})`,
        detail: hasAuthPath
          ? 'Free multi-tenant hosting combined with credential/login path; common serverless phishing pattern.'
          : 'Hosted on a free multi-tenant developer platform; inspect subdomain owner carefully.'
      });
    }

    if (entropyInfo.isDgaSuspected && !brandInfo.isVerifiedOfficial) {
      score += 34;
      signals.push({
        id: 'dga_high_entropy',
        severity: 'HIGH',
        points: 34,
        title: `DGA / High-Entropy Domain (${entropyInfo.sldEntropy} bits)`,
        detail: `Domain exhibits algorithmic randomness (entropy=${entropyInfo.sldEntropy}, vowel ratio=${entropyInfo.vowelRatio}, digit switches=${entropyInfo.digitLetterSwitches}).`
      });
    }

    if (isHighRiskTLD && !brandInfo.isVerifiedOfficial) {
      const hasContextRisk = hasAuthPath || hasScamSlug || hasDangerousExtension || Boolean(brandInfo.impersonatedBrand) || entropyInfo.isDgaSuspected || parsed.protocol === 'http:';
      const pts = hasContextRisk ? 38 : 20;
      score += pts;
      signals.push({
        id: 'high_risk_tld',
        severity: hasContextRisk ? 'HIGH' : 'MEDIUM',
        points: pts,
        title: `High-Abuse Top-Level Domain (.${domainInfo.tld})`,
        detail: `TLD ".${domainInfo.tld}" shows disproportionately high disposable phishing registration density.`
      });
    } else if (isElevatedTLD && !brandInfo.isVerifiedOfficial && (hasAuthPath || hasScamSlug || brandInfo.impersonatedBrand)) {
      score += 18;
      signals.push({
        id: 'elevated_risk_tld',
        severity: 'MEDIUM',
        points: 18,
        title: `Elevated-Risk TLD (.${domainInfo.tld}) + Lure Context`,
        detail: `Low-cost gTLD ".${domainInfo.tld}" paired with authentication or transactional keywords.`
      });
    }

    if (domainInfo.subdomainDepth >= 3 && !brandInfo.isVerifiedOfficial && !domainInfo.isMultiTenantHost) {
      score += 24;
      signals.push({
        id: 'deep_subdomain_camouflage',
        severity: 'MEDIUM',
        points: 24,
        title: `Deep Subdomain Nesting (Depth ${domainInfo.subdomainDepth})`,
        detail: `Excessive subdomain depth (${domainInfo.subdomain}) can obscure true registrable owner "${domainInfo.registrableDomain}" on mobile screens.`
      });
    }

    if (isNonStandardPort && !brandInfo.isVerifiedOfficial) {
      score += 22;
      signals.push({
        id: 'non_standard_port',
        severity: 'MEDIUM',
        points: 22,
        title: `Non-Standard HTTP Port (:${parsed.port})`,
        detail: `Service operates on unusual port :${parsed.port} rather than standard 80/443.`
      });
    }

    if (parsed.protocol === 'http:' && !brandInfo.isVerifiedOfficial) {
      const pts = hasAuthPath || hasScamSlug || brandInfo.impersonatedBrand ? 26 : 6;
      score += pts;
      if (pts >= 20) {
        signals.push({
          id: 'plaintext_http_credentials',
          severity: 'HIGH',
          points: pts,
          title: 'Unencrypted HTTP on Sensitive / Auth Path',
          detail: 'Cleartext HTTP transport with login/payment/verification keywords.'
        });
      } else {
        signals.push({
          id: 'plaintext_http',
          severity: 'INFO',
          points: pts,
          title: 'Unencrypted HTTP Scheme',
          detail: 'Connection does not enforce HTTPS encryption.'
        });
      }
    }

    if (hasAuthPath && !brandInfo.isVerifiedOfficial && !brandInfo.isOfficialPublicSector) {
      // Context-gated: only slight caution on unknown sites, high when paired with other risks
      const otherRiskPresent = Boolean(brandInfo.impersonatedBrand || isHighRiskTLD || isElevatedTLD || domainInfo.isIpLiteral || domainInfo.isTunnelHost || domainInfo.isMultiTenantHost || parsed.protocol === 'http:');
      const pts = otherRiskPresent ? 22 : 8;
      score += pts;
      signals.push({
        id: 'sensitive_auth_path',
        severity: otherRiskPresent ? 'MEDIUM' : 'INFO',
        points: pts,
        title: 'Credential / Sensitive Action URI Path',
        detail: `Path "${parsed.pathname}" references authentication, KYC, billing, or wallet operations on an unverified domain.`
      });
    }

    if (hasObfuscatedPath && !brandInfo.isVerifiedOfficial) {
      score += 18;
      signals.push({
        id: 'obfuscated_path_encoding',
        severity: 'MEDIUM',
        points: 18,
        title: 'Path Obfuscation / Double-Slash / Heavy Encoding',
        detail: 'URI path contains suspicious double slashes, heavy percent encoding, or abnormally long query strings.'
      });
    }

    if (isShortener && !isOfficialShortener) {
      score += 15;
      signals.push({
        id: 'url_shortener',
        severity: 'INFO',
        points: 15,
        title: `Masked URL Shortener (${domainInfo.registrableDomain})`,
        detail: 'Destination obscured behind third-party link shortener; inspect unrolled destination carefully.'
      });
    }

    if (hasUntrustedOpenRedirect) {
      const pts = maxEmbeddedRisk >= 70 ? Math.max(78, Math.min(92, maxEmbeddedRisk)) : (maxEmbeddedRisk >= 50 ? 68 : 34);
      score += pts;
      signals.push({
        id: 'open_redirect_payload',
        severity: maxEmbeddedRisk >= 50 ? 'CRITICAL' : 'HIGH',
        points: pts,
        title: 'Open-Redirect / Embedded URL Cloaking',
        detail: `Query parameter "${embeddedEvaluations[0].param}" redirects to risky external target "${embeddedEvaluations[0].domain}" (embedded risk=${maxEmbeddedRisk}).`
      });
    } else if (hasBenignEmbeddedRedirect) {
      signals.push({
        id: 'embedded_redirect_param',
        severity: 'INFO',
        points: 0,
        title: `Embedded External Redirect Parameter (${embeddedEvaluations[0].param})`,
        detail: `Parameter "${embeddedEvaluations[0].param}" passes external destination "${embeddedEvaluations[0].domain}" (target scored ${maxEmbeddedRisk}/100).`
      });
    }

    // Check explicit phishing keywords ONLY inside unknown domain labels when not an official brand
    if (!brandInfo.isVerifiedOfficial && !brandInfo.isOfficialPublicSector) {
      const explicitPhishWord = /(?:phish|evilginx|zphisher|credential-harvest|wallet-drain|seedphrase)/i.test(domain + parsed.pathname);
      if (explicitPhishWord) {
        score += 55;
        signals.push({
          id: 'explicit_threat_signature',
          severity: 'CRITICAL',
          points: 55,
          title: 'Explicit Threat Kit Signature',
          detail: 'URL contains explicit phishing framework or drainer signature tokens.'
        });
      }
    }
  }

  // Verified Official Brand ceiling protection (unless open-redirect or homograph or blocklist)
  if (brandInfo.isVerifiedOfficial && !homographInfo.isSuspiciousHomograph && !hasUntrustedOpenRedirect && !isAdminBlocklisted) {
    score = 0;
  }
  if (isAdminAllowlisted && !homographInfo.isSuspiciousHomograph && !hasAtCredentialTrap && !hasUntrustedOpenRedirect) {
    score = 0;
    signals.push({
      id: 'admin_allowlist',
      severity: 'TRUST',
      points: 0,
      title: 'Control Room Trusted Allowlist',
      detail: `Domain "${domain}" is explicitly allowlisted by platform administrators.`
    });
  }

  const baseScore = Math.max(0, Math.min(100, Math.round(score)));

  // Legacy-compatible heuristics booleans for UI matrix & tests
  const heuristics = {
    homograph: homographInfo.isSuspiciousHomograph,
    deepSubdomains: domainInfo.subdomainDepth >= 3 && !brandInfo.isVerifiedOfficial,
    typosquatting: Boolean(brandInfo.impersonatedBrand),
    suspiciousPath: Boolean(hasAuthPath && !brandInfo.isVerifiedOfficial) || hasScamSlug || hasDangerousExtension,
    isShortener,
    hasIpAddress: domainInfo.isIpLiteral,
    isSuspiciousTLD: isHighRiskTLD || (isElevatedTLD && (hasAuthPath || hasScamSlug || Boolean(brandInfo.impersonatedBrand))),
    credentialDiversion: hasAtCredentialTrap,
    dgaEntropy: entropyInfo.isDgaSuspected,
    openRedirect: hasUntrustedOpenRedirect,
    abusedHosting: domainInfo.isTunnelHost || (domainInfo.isMultiTenantHost && hasAuthPath),
    adminBlocklist: isAdminBlocklisted,
    adminAllowlist: isAdminAllowlisted
  };

  return {
    url: urlString,
    parsed,
    domain,
    domainInfo,
    homographInfo,
    brandInfo,
    entropyInfo,
    embeddedEvaluations,
    hasAtCredentialTrap,
    isShortener,
    isOfficialShortener,
    isHighRiskTLD,
    isElevatedTLD,
    isNonStandardPort,
    hasDangerousExtension,
    hasScamSlug,
    hasAuthPath,
    hasObfuscatedPath,
    hasUntrustedOpenRedirect,
    isAdminBlocklisted,
    isAdminAllowlisted,
    heuristics,
    signals,
    baseScore
  };
}

// ============================================================================
// 8. LIVE SSRF-GUARDED NETWORK FORENSIC PROBES (DNS, TLS, RDAP, REDIRECTS)
// ============================================================================

async function inspectDnsForensics(registrableDomain, fullHostname, knownLookupIps = []) {
  const result = {
    status: 'UNAVAILABLE',
    aRecords: [],
    aaaaRecords: [],
    mxRecords: [],
    nsRecords: [],
    spfRecord: null,
    dmarcPolicy: null,
    cdnProvider: null,
    emailAuthHygiene: 'UNKNOWN'
  };

  try {
    const [aRes, aaaaRes, mxRes, nsRes, txtRes, dmarcRes] = await Promise.allSettled([
      withTimeout(forensicDnsResolver.resolve4(fullHostname), 2200, null),
      withTimeout(forensicDnsResolver.resolve6(fullHostname), 1800, null),
      withTimeout(forensicDnsResolver.resolveMx(registrableDomain), 2200, null),
      withTimeout(forensicDnsResolver.resolveNs(registrableDomain), 2200, null),
      withTimeout(forensicDnsResolver.resolveTxt(registrableDomain), 2200, null),
      withTimeout(forensicDnsResolver.resolveTxt(`_dmarc.${registrableDomain}`), 2200, null)
    ]);

    if (aRes.status === 'fulfilled' && Array.isArray(aRes.value)) result.aRecords = aRes.value.slice(0, 8);
    if (aaaaRes.status === 'fulfilled' && Array.isArray(aaaaRes.value)) result.aaaaRecords = aaaaRes.value.slice(0, 6);
    if (!result.aRecords.length && Array.isArray(knownLookupIps) && knownLookupIps.length) {
      result.aRecords = knownLookupIps.filter(ip => net.isIPv4(ip)).slice(0, 8);
      if (!result.aaaaRecords.length) {
        result.aaaaRecords = knownLookupIps.filter(ip => net.isIPv6(ip)).slice(0, 6);
      }
    }
    if (mxRes.status === 'fulfilled' && Array.isArray(mxRes.value)) {
      result.mxRecords = mxRes.value.sort((x, y) => x.priority - y.priority).map(m => `${m.exchange} (pri ${m.priority})`).slice(0, 6);
    }
    if (nsRes.status === 'fulfilled' && Array.isArray(nsRes.value)) {
      result.nsRecords = nsRes.value.slice(0, 6);
      const nsJoined = result.nsRecords.join(' ').toLowerCase();
      if (nsJoined.includes('cloudflare')) result.cdnProvider = 'Cloudflare';
      else if (nsJoined.includes('awsdns')) result.cdnProvider = 'AWS Route 53';
      else if (nsJoined.includes('googledomains') || nsJoined.includes('google')) result.cdnProvider = 'Google Cloud DNS';
      else if (nsJoined.includes('azure-dns')) result.cdnProvider = 'Microsoft Azure DNS';
      else if (nsJoined.includes('akam')) result.cdnProvider = 'Akamai';
      else if (nsJoined.includes('domaincontrol')) result.cdnProvider = 'GoDaddy';
      else if (nsJoined.includes('registrar-servers')) result.cdnProvider = 'Namecheap';
    }
    if (txtRes.status === 'fulfilled' && Array.isArray(txtRes.value)) {
      for (const chunks of txtRes.value) {
        const flat = Array.isArray(chunks) ? chunks.join('') : String(chunks);
        if (flat.toLowerCase().startsWith('v=spf1')) {
          result.spfRecord = flat.slice(0, 180);
          break;
        }
      }
    }
    if (dmarcRes.status === 'fulfilled' && Array.isArray(dmarcRes.value)) {
      for (const chunks of dmarcRes.value) {
        const flat = Array.isArray(chunks) ? chunks.join('') : String(chunks);
        if (flat.toLowerCase().startsWith('v=dmarc1')) {
          result.dmarcPolicy = flat.slice(0, 180);
          break;
        }
      }
    }

    if (result.aRecords.length || result.aaaaRecords.length || result.nsRecords.length) {
      result.status = 'OK';
      if (result.spfRecord && result.dmarcPolicy) result.emailAuthHygiene = 'STRICT (SPF + DMARC)';
      else if (result.spfRecord || result.dmarcPolicy) result.emailAuthHygiene = 'PARTIAL';
      else result.emailAuthHygiene = 'MISSING (No SPF/DMARC)';
    } else {
      const aErr = aRes.status === 'rejected' && aRes.reason && aRes.reason.code;
      result.status = aErr === 'ENOTFOUND' || aErr === 'ENODATA' ? 'NO_RECORDS' : 'UNAVAILABLE';
    }
  } catch (e) {}

  return result;
}

function inspectTlsCertificate(safeIp, hostname, port = 443) {
  return new Promise(resolve => {
    if (!safeIp || isPrivateOrReservedIp(safeIp)) {
      return resolve({ status: 'SKIPPED', reason: 'No verified public IP.' });
    }
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    let socket;
    const timer = setTimeout(() => {
      try { if (socket) socket.destroy(); } catch (e) {}
      finish({ status: 'TIMEOUT', reason: 'TLS handshake exceeded 2200ms timeout.' });
    }, 2200);

    try {
      socket = tls.connect(
        {
          host: safeIp,
          port: Number(port) || 443,
          servername: net.isIP(hostname) ? undefined : hostname,
          rejectUnauthorized: false,
          timeout: 2000
        },
        () => {
          clearTimeout(timer);
          try {
            const cert = socket.getPeerCertificate(false) || {};
            const protocol = typeof socket.getProtocol === 'function' ? socket.getProtocol() : 'TLS';
            const authorized = Boolean(socket.authorized);
            const authorizationError = socket.authorizationError || null;

            const validFromMs = cert.valid_from ? Date.parse(cert.valid_from) : NaN;
            const validToMs = cert.valid_to ? Date.parse(cert.valid_to) : NaN;
            const now = Date.now();
            const certAgeDays = Number.isFinite(validFromMs) ? Math.max(0, Math.round((now - validFromMs) / 86400000)) : null;
            const daysRemaining = Number.isFinite(validToMs) ? Math.round((validToMs - now) / 86400000) : null;

            const sanRaw = String(cert.subjectaltname || '');
            const sanList = sanRaw
              .split(',')
              .map(s => s.trim().replace(/^DNS:/i, ''))
              .filter(Boolean);

            const issuerOrg = (cert.issuer && (cert.issuer.O || cert.issuer.CN)) || 'Unknown CA';
            const subjectCn = (cert.subject && (cert.subject.CN || cert.subject.O)) || hostname;
            const subjectOrg = (cert.subject && cert.subject.O) || null;
            const selfSigned = authorizationError === 'DEPTH_ZERO_SELF_SIGNED_CERT' || authorizationError === 'SELF_SIGNED_CERT_IN_CHAIN';
            const expired = authorizationError === 'CERT_HAS_EXPIRED' || (daysRemaining !== null && daysRemaining < 0);
            const hostnameMismatch = authorizationError === 'ERR_TLS_CERT_ALTNAME_INVALID';

            socket.end();
            finish({
              status: 'OK',
              protocol,
              authorized,
              authorizationError,
              selfSigned,
              expired,
              hostnameMismatch,
              issuer: issuerOrg,
              issuerCountry: cert.issuer && cert.issuer.C ? cert.issuer.C : null,
              subjectCn,
              subjectOrg,
              hasOrgValidation: Boolean(subjectOrg),
              validFrom: cert.valid_from || null,
              validTo: cert.valid_to || null,
              certAgeDays,
              daysRemaining,
              sanCount: sanList.length,
              sanSample: sanList.slice(0, 12),
              sanStuffing: sanList.length > 25,
              fingerprint256: cert.fingerprint256 || null
            });
          } catch (innerErr) {
            try { socket.destroy(); } catch (e) {}
            finish({ status: 'ERROR', reason: innerErr.message });
          }
        }
      );

      socket.on('error', err => {
        clearTimeout(timer);
        finish({ status: 'UNREACHABLE', reason: err.code || err.message });
      });
    } catch (err) {
      clearTimeout(timer);
      finish({ status: 'ERROR', reason: err.message });
    }
  });
}

// Simple bounded RDAP cache (15m TTL, max 200 domains)
const rdapCache = new Map();

function pickRdapEndpoint(registrableDomain, tld) {
  if (tld === 'com' || tld === 'net') return `https://rdap.verisign.com/${tld}/v1/domain/${encodeURIComponent(registrableDomain)}`;
  if (tld === 'org') return `https://rdap.publicinterestregistry.org/rdap/domain/${encodeURIComponent(registrableDomain)}`;
  return `https://rdap.org/domain/${encodeURIComponent(registrableDomain)}`;
}

async function inspectRdapDomainAge(registrableDomain, tld) {
  if (!registrableDomain || !tld || net.isIP(registrableDomain)) {
    return { status: 'SKIPPED', reason: 'Not a registrable domain.' };
  }

  const cached = rdapCache.get(registrableDomain);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let currentUrl = pickRdapEndpoint(registrableDomain, tld);
  try {
    let finalResp = null;
    for (let hop = 0; hop < 3; hop++) {
      const ssrf = await validateSsrfAndResolve(currentUrl, currentUrl);
      if (!ssrf || ssrf.ssrfBlocked || !ssrf.canProbeNetwork) {
        return { status: 'UNAVAILABLE', reason: (ssrf && ssrf.reason) || 'RDAP SSRF check failed (fail-closed).' };
      }

      const resp = await pinnedHttpRequest(currentUrl, ssrf, {
        method: 'GET',
        timeoutMs: 2400,
        maxBytes: 262144,
        headers: {
          Accept: 'application/rdap+json, application/json',
          'User-Agent': 'PixelCraft-Forensic-Scanner/4.0'
        }
      });

      const loc = resp.headers && resp.headers.location;
      if ([301, 302, 303, 307, 308].includes(resp.status) && loc) {
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      finalResp = resp;
      break;
    }

    if (!finalResp) {
      return { status: 'UNAVAILABLE', reason: 'RDAP redirect limit exceeded.' };
    }

    if (finalResp.status < 200 || finalResp.status >= 300) {
      return {
        status: finalResp.status === 404 ? 'UNREGISTERED_OR_NOT_FOUND' : 'UNAVAILABLE',
        httpStatus: finalResp.status
      };
    }

    const data = JSON.parse(finalResp.body || '{}');
    const events = Array.isArray(data.events) ? data.events : [];
    const findEvent = action => {
      const hit = events.find(e => String(e.eventAction || '').toLowerCase() === action);
      return hit ? hit.eventDate : null;
    };

    const createdAt = findEvent('registration');
    const updatedAt = findEvent('last changed');
    const expiresAt = findEvent('expiration');

    let domainAgeDays = null;
    if (createdAt) {
      const createdMs = Date.parse(createdAt);
      if (Number.isFinite(createdMs)) {
        domainAgeDays = Math.max(0, Math.floor((Date.now() - createdMs) / 86400000));
      }
    }

    let registrar = null;
    if (Array.isArray(data.entities)) {
      const regEnt = data.entities.find(ent => Array.isArray(ent.roles) && ent.roles.includes('registrar'));
      if (regEnt && Array.isArray(regEnt.vcardArray) && Array.isArray(regEnt.vcardArray[1])) {
        const fnField = regEnt.vcardArray[1].find(item => Array.isArray(item) && item[0] === 'fn');
        if (fnField && fnField[3]) registrar = String(fnField[3]);
      }
      if (!registrar && regEnt && regEnt.handle) registrar = String(regEnt.handle);
    }

    const result = {
      status: 'OK',
      createdAt,
      updatedAt,
      expiresAt,
      domainAgeDays,
      registrar,
      dnssecSigned: Boolean(data.secureDNS && data.secureDNS.delegationSigned),
      statuses: Array.isArray(data.status) ? data.status.slice(0, 6) : []
    };

    if (rdapCache.size >= 200) {
      const firstKey = rdapCache.keys().next().value;
      rdapCache.delete(firstKey);
    }
    rdapCache.set(registrableDomain, { data: result, expiresAt: Date.now() + 15 * 60 * 1000 });
    return result;
  } catch (err) {
    return { status: 'UNAVAILABLE', reason: err.name === 'AbortError' ? 'RDAP timeout' : err.message };
  }
}

async function traceRedirectsSsrfSafe(initialUrl, maxHops = 5, precomputedFirstCheck = null) {
  const hops = [];
  let currentUrl = initialUrl;
  let currentCheck = precomputedFirstCheck;
  let finalCheck = null;
  let ssrfRedirectBlocked = false;
  let ssrfReason = null;

  for (let i = 0; i < maxHops; i++) {
    const check = currentCheck || await validateSsrfAndResolve(currentUrl, currentUrl);
    currentCheck = null;

    if (!check || check.ssrfBlocked) {
      ssrfRedirectBlocked = true;
      ssrfReason = (check && check.reason) || 'Blocked by SSRF pre-validation (fail-closed).';
      finalCheck = null;
      hops.push({
        hop: i,
        url: currentUrl,
        domain: (() => { try { return new URL(currentUrl).hostname; } catch (e) { return currentUrl; } })(),
        status: 'SSRF_BLOCKED',
        location: null,
        latencyMs: 0,
        note: ssrfReason
      });
      break;
    }
    if (!check.canProbeNetwork) {
      finalCheck = null;
      hops.push({
        hop: i,
        url: currentUrl,
        domain: (() => { try { return new URL(currentUrl).hostname; } catch (e) { return currentUrl; } })(),
        status: check.dnsStatus || 'UNREACHABLE',
        location: null,
        latencyMs: 0,
        note: check.reason
      });
      break;
    }

    finalCheck = check;
    const startMs = Date.now();
    try {
      const r = await pinnedHttpRequest(currentUrl, check, {
        method: 'HEAD',
        timeoutMs: 2200,
        maxBytes: 0,
        headers: { 'User-Agent': 'PixelCraft-Forensic-Inspector/4.0' }
      });
      const latencyMs = Date.now() - startMs;
      const loc = r.headers && r.headers.location ? String(r.headers.location).trim() : null;
      const serverHeader = (r.headers && r.headers.server) || null;
      const curHost = new URL(currentUrl).hostname.toLowerCase();

      if ([301, 302, 303, 307, 308].includes(r.status) && loc) {
        let nextUrl;
        try {
          nextUrl = new URL(loc, currentUrl).toString();
        } catch (urlErr) {
          ssrfRedirectBlocked = true;
          ssrfReason = `Malformed redirect destination "${loc}" rejected (fail-closed).`;
          finalCheck = null;
          hops.push({
            hop: i,
            url: currentUrl,
            domain: curHost,
            status: 'SSRF_BLOCKED',
            location: null,
            crossDomainJump: false,
            serverHeader,
            latencyMs,
            note: ssrfReason
          });
          break;
        }

        const nextHost = (() => { try { return new URL(nextUrl).hostname.toLowerCase(); } catch (e) { return ''; } })();
        hops.push({
          hop: i,
          url: currentUrl,
          domain: curHost,
          status: r.status,
          location: nextUrl,
          crossDomainJump: Boolean(nextHost && nextHost !== curHost),
          serverHeader,
          latencyMs
        });

        // Revalidate every redirect destination immediately before advancing or connecting
        const nextCheck = await validateSsrfAndResolve(nextUrl, loc);
        currentUrl = nextUrl;

        if (!nextCheck || nextCheck.ssrfBlocked) {
          ssrfRedirectBlocked = true;
          ssrfReason = (nextCheck && nextCheck.reason) || 'Redirect destination blocked by SSRF policy.';
          finalCheck = null;
          hops.push({
            hop: i + 1,
            url: nextUrl,
            domain: nextHost || nextUrl,
            status: 'SSRF_BLOCKED',
            location: null,
            latencyMs: 0,
            note: ssrfReason
          });
          break;
        }
        if (!nextCheck.canProbeNetwork) {
          finalCheck = null;
          hops.push({
            hop: i + 1,
            url: nextUrl,
            domain: nextHost || nextUrl,
            status: nextCheck.dnsStatus || 'UNREACHABLE',
            location: null,
            latencyMs: 0,
            note: nextCheck.reason
          });
          break;
        }
        currentCheck = nextCheck;
        finalCheck = nextCheck;
      } else {
        hops.push({
          hop: i,
          url: currentUrl,
          domain: curHost,
          status: r.status,
          location: null,
          crossDomainJump: false,
          serverHeader,
          latencyMs
        });
        break;
      }
    } catch (err) {
      if (err && err.isSsrfViolation) {
        ssrfRedirectBlocked = true;
        ssrfReason = err.message;
        finalCheck = null;
        hops.push({
          hop: i,
          url: currentUrl,
          domain: (() => { try { return new URL(currentUrl).hostname; } catch (e) { return currentUrl; } })(),
          status: 'SSRF_BLOCKED',
          location: null,
          latencyMs: Date.now() - startMs,
          note: err.message
        });
        break;
      }
      hops.push({
        hop: i,
        url: currentUrl,
        domain: (() => { try { return new URL(currentUrl).hostname; } catch (e) { return currentUrl; } })(),
        status: err.name === 'AbortError' ? 'TIMEOUT' : 'FETCH_ERR',
        location: null,
        latencyMs: Date.now() - startMs,
        note: err.message
      });
      break;
    }
  }

  return {
    finalUrl: currentUrl,
    finalCheck,
    redirectCount: hops.filter(h => h.location).length,
    crossDomainRedirects: hops.filter(h => h.crossDomainJump).length,
    hops,
    ssrfRedirectBlocked,
    ssrfReason
  };
}

async function probeSafeHtmlMetadata(targetUrl, precomputedCheck = null) {
  const check = precomputedCheck || await validateSsrfAndResolve(targetUrl, targetUrl);
  if (!check || check.ssrfBlocked) {
    return { status: 'BLOCKED_SSRF', reason: (check && check.reason) || 'Blocked by SSRF defense.' };
  }
  if (!check.canProbeNetwork) {
    return { status: 'SKIPPED', reason: check.reason };
  }

  try {
    const resp = await pinnedHttpRequest(targetUrl, check, {
      method: 'GET',
      timeoutMs: 2400,
      maxBytes: 65536,
      headers: {
        'User-Agent': 'PixelCraft-Forensic-Inspector/4.0',
        Accept: 'text/html,application/xhtml+xml'
      }
    });

    const hdrs = resp.headers || {};
    const secHeaders = {
      hsts: hdrs['strict-transport-security'] || null,
      csp: hdrs['content-security-policy'] || null,
      xFrameOptions: hdrs['x-frame-options'] || null,
      server: hdrs.server || null,
      contentType: hdrs['content-type'] || ''
    };

    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      return { status: 'REDIRECT_NOT_FOLLOWED', httpStatus: resp.status, securityHeaders: secHeaders };
    }

    if (!secHeaders.contentType.toLowerCase().includes('html')) {
      return { status: 'NON_HTML', httpStatus: resp.status, securityHeaders: secHeaders };
    }

    const html = String(resp.body || '').slice(0, 65536);

    const titleMatch = html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : null;
    const hasPasswordInput = /<input[^>]+type\s*=\s*["']?password/i.test(html);
    const hasOtpOrCardInput = /\b(otp|cvv|card[-_ ]?number|aadha?r|pan[-_ ]?number|seed[-_ ]?phrase|private[-_ ]?key)\b/i.test(html);
    const metaRefreshMatch = html.match(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+content\s*=\s*["'][^"']*url=([^"'\s>]+)/i);
    const metaRefreshUrl = metaRefreshMatch ? metaRefreshMatch[1] : null;

    const formActions = [];
    const formRx = /<form[^>]+action\s*=\s*["']([^"']+)["']/gi;
    let fm;
    while ((fm = formRx.exec(html)) !== null && formActions.length < 5) {
      formActions.push(fm[1]);
    }
    const targetHost = new URL(targetUrl).hostname.toLowerCase();
    const externalFormActions = formActions.filter(act => {
      if (!/^https?:\/\//i.test(act)) return false;
      try {
        return new URL(act).hostname.toLowerCase() !== targetHost;
      } catch (e) {
        return false;
      }
    });

    return {
      status: 'OK',
      httpStatus: resp.status,
      pageTitle,
      hasPasswordInput,
      hasOtpOrCardInput,
      metaRefreshUrl,
      externalFormActions,
      securityHeaders: secHeaders
    };
  } catch (err) {
    if (err && err.isSsrfViolation) {
      return { status: 'BLOCKED_SSRF', reason: err.message };
    }
    return { status: 'UNAVAILABLE', reason: err.name === 'AbortError' ? 'Probe timeout' : err.message };
  }
}

// ============================================================================
// 9. GEMINI AI CYBER-FORENSIC ANALYST (WITH DETERMINISTIC GUARDRAILS)
// ============================================================================

const geminiClientCache = new Map();
let geminiEngineWindow = { count: 0, resetAt: 0 };
const GEMINI_ENGINE_MAX_PER_MIN = 30;

function checkEngineGeminiQuota() {
  const now = Date.now();
  if (now > geminiEngineWindow.resetAt) {
    geminiEngineWindow = { count: 0, resetAt: now + 60 * 1000 };
  }
  if (geminiEngineWindow.count >= GEMINI_ENGINE_MAX_PER_MIN) return false;
  geminiEngineWindow.count++;
  return true;
}

async function runGeminiForensicAnalyst(telemetryPacket) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !GoogleGenAI) return null;
  if (!checkEngineGeminiQuota()) return null;

  let aiClient = geminiClientCache.get(apiKey);
  if (!aiClient) {
    aiClient = new GoogleGenAI({ apiKey });
    geminiClientCache.set(apiKey, aiClient);
  }

  const prompt = `You are a Principal Cyber Crime Forensics Analyst assisting law enforcement and security responders.
Review ONLY the factual URL telemetry below and return strict JSON.

TELEMETRY:
${JSON.stringify(telemetryPacket)}

RULES:
1. If "isVerifiedOfficial" is true AND there is NO untrusted open redirect and NO homograph spoof, the site is LEGITIMATE (suggestedRiskScore 0).
2. If there is confirmed brand impersonation, homograph spoofing, "@" credential diversion, or newly registered domain (<14d) with auth lures, classify as high/critical threat (75-100).
3. Provide concise forensic reasoning in clear plain English, identify the attack vector, and give actionable safety guidance.
4. Output ONLY JSON matching:
{"suggestedRiskScore": <integer 0-100>, "attackClassification": "<short label>", "confidence": <integer 50-100>, "reasoning": "<2-3 concise forensic sentences>", "policeGuidance": "<1-2 concise actionable recommendations>"}`;

  let usedModel = 'gemini-flash-lite-latest';
  const tryModel = async modelName => {
    usedModel = modelName;
    const response = await aiClient.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        temperature: 0.1,
        maxOutputTokens: 320,
        responseMimeType: 'application/json'
      }
    });
    const text = response && response.text ? response.text.trim() : '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    return JSON.parse(jsonMatch[0]);
  };

  try {
    const aiOut = await withTimeout(
      tryModel('gemini-flash-lite-latest').catch(() => tryModel('gemini-2.5-flash')),
      3200,
      null
    );
    if (!aiOut || typeof aiOut.reasoning !== 'string') return null;
    return {
      model: usedModel,
      suggestedRiskScore: Number.isFinite(Number(aiOut.suggestedRiskScore))
        ? Math.max(0, Math.min(100, Math.round(Number(aiOut.suggestedRiskScore))))
        : null,
      attackClassification: String(aiOut.attackClassification || 'Forensic Triage').slice(0, 80),
      confidence: Number.isFinite(Number(aiOut.confidence))
        ? Math.max(50, Math.min(100, Math.round(Number(aiOut.confidence))))
        : 85,
      reasoning: String(aiOut.reasoning).slice(0, 600),
      policeGuidance: String(aiOut.policeGuidance || '').slice(0, 400)
    };
  } catch (err) {
    return null;
  }
}

// ============================================================================
// 10. MASTER FORENSIC URL SCANNER ORCHESTRATOR
// ============================================================================

function buildVerdictMeta(score, isSsrfBlocked, isAdminBlocklisted, brandInfo) {
  if (isSsrfBlocked) {
    return {
      tier: 'SSRF_BLOCKED',
      label: 'SSRF / RESTRICTED TARGET BLOCKED',
      color: 'critical',
      action: 'Blocked immediately at gateway. Target points to private/loopback/metadata space.'
    };
  }
  if (isAdminBlocklisted) {
    return {
      tier: 'CRITICAL',
      label: 'POLICY BLOCKLISTED THREAT',
      color: 'critical',
      action: 'Blocked by Security Control Room policy. Do not visit or distribute.'
    };
  }
  if (score >= 75) {
    return {
      tier: 'CRITICAL',
      label: 'CRITICAL PHISHING / MALICIOUS THREAT',
      color: 'critical',
      action: 'DO NOT CLICK OR ENTER CREDENTIALS. Isolate link, block domain at firewall/DNS, and report to SOC / Cyber Crime (1930 / cybercrime.gov.in).'
    };
  }
  if (score >= 45) {
    return {
      tier: 'HIGH',
      label: 'HIGH RISK / DECEPTIVE LINK',
      color: 'high',
      action: 'Strong deceptive indicators detected. Verify independently via official app or known bookmarked website before proceeding.'
    };
  }
  if (score >= 22) {
    return {
      tier: 'SUSPICIOUS',
      label: 'SUSPICIOUS — EXERCISE CAUTION',
      color: 'warn',
      action: 'Contains unverified or elevated-risk attributes. Do not submit passwords, OTPs, or payment information unless independently verified.'
    };
  }
  if (brandInfo && brandInfo.isVerifiedOfficial) {
    return {
      tier: 'VERIFIED_SAFE',
      label: `VERIFIED OFFICIAL (${brandInfo.verifiedBrand.brand.toUpperCase()})`,
      color: 'safe',
      action: `Authentic infrastructure verified for ${brandInfo.verifiedBrand.brand}. Always confirm full URL bar domain before signing in.`
    };
  }
  return {
    tier: 'SAFE',
    label: 'LOW RISK / NO THREATS DETECTED',
    color: 'safe',
    action: 'No malicious or deceptive indicators detected across structural, brand, DNS, TLS, and registry forensics.'
  };
}

function defangUrl(u) {
  return String(u || '')
    .replace(/^https:\/\//i, 'hxxps://')
    .replace(/^http:\/\//i, 'hxxp://')
    .replace(/\./g, '[.]');
}

async function scanUrl(rawInput, options = {}) {
  const startedAt = Date.now();
  const cfg = options.cfg || {};
  const mode = options.mode === 'stealth' ? 'stealth' : 'deep';
  const activeProbe = Boolean(options.activeProbe) && mode !== 'stealth';
  const aiEnabled = options.aiEnabled !== false && !options.skipAi;
  const skipNetwork = Boolean(options.skipNetwork) || mode === 'stealth';

  const trimmed = String(rawInput || '').trim();
  if (!trimmed || trimmed.length > 2048) {
    const err = new Error(!trimmed ? 'URL is required' : 'URL exceeds maximum length of 2048 characters');
    err.statusCode = 400;
    throw err;
  }

  let normalizedUrl = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(normalizedUrl)) {
    normalizedUrl = 'http://' + normalizedUrl;
  }

  // Upfront SSRF check
  const initialSsrf = await validateSsrfAndResolve(normalizedUrl, trimmed, { skipDns: skipNetwork });
  if (initialSsrf.ssrfBlocked) {
    let safeDomain = trimmed;
    let parsedSafe = null;
    try {
      parsedSafe = new URL(normalizedUrl);
      safeDomain = parsedSafe.hostname.toLowerCase();
    } catch (e) {}

    const verdict = buildVerdictMeta(100, true, false, null);
    return {
      investigationId: 'CASE-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
      scannedAt: new Date().toISOString(),
      scanDurationMs: Date.now() - startedAt,
      mode,
      originalUrl: rawInput,
      finalUrl: normalizedUrl,
      defangedUrl: defangUrl(normalizedUrl),
      domain: safeDomain,
      registrableDomain: safeDomain,
      heuristics: {
        homograph: false,
        deepSubdomains: false,
        typosquatting: false,
        suspiciousPath: true,
        isShortener: false,
        hasIpAddress: initialSsrf.isIpLiteral,
        isSuspiciousTLD: false,
        ssrfBlocked: true
      },
      threatDbMatch: true,
      riskScore: 100,
      confidence: 100,
      verdict,
      signals: [
        {
          id: 'ssrf_blocked',
          severity: 'CRITICAL',
          points: 100,
          title: 'SSRF Gateway Interception',
          detail: initialSsrf.reason
        }
      ],
      urlDecomposition: parsedSafe
        ? {
            protocol: parsedSafe.protocol.replace(':', ''),
            username: parsedSafe.username || null,
            hostname: safeDomain,
            registrableDomain: safeDomain,
            subdomain: '',
            tld: '',
            port: parsedSafe.port || null,
            pathname: parsedSafe.pathname,
            search: parsedSafe.search || null
          }
        : null,
      homographDetails: null,
      brandImpersonation: null,
      entropyAnalysis: null,
      redirectChain: { finalUrl: normalizedUrl, redirectCount: 0, crossDomainRedirects: 0, hops: [], ssrfRedirectBlocked: true },
      dnsIntel: { status: 'BLOCKED_SSRF' },
      tlsIntel: { status: 'BLOCKED_SSRF' },
      rdapIntel: { status: 'BLOCKED_SSRF' },
      domProbe: { status: 'BLOCKED_SSRF' },
      aiAnalysis: {
        overrideRiskScore: 100,
        attackClassification: 'SSRF / Internal Network Probe',
        confidence: 100,
        reasoning: `CRITICAL ALERT: ${initialSsrf.reason} Outbound requests are strictly prevented by SSRF defense.`
      }
    };
  }

  // Evaluate static heuristics on initial URL
  const initialEval = evaluateStaticUrlSignals(normalizedUrl, trimmed, cfg);

  // If Admin Blocklisted, return immediately without touching target network
  if (initialEval.isAdminBlocklisted) {
    const verdict = buildVerdictMeta(98, false, true, initialEval.brandInfo);
    return {
      investigationId: 'CASE-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
      scannedAt: new Date().toISOString(),
      scanDurationMs: Date.now() - startedAt,
      mode,
      originalUrl: rawInput,
      finalUrl: normalizedUrl,
      defangedUrl: defangUrl(normalizedUrl),
      domain: initialEval.domain,
      registrableDomain: initialEval.domainInfo.registrableDomain,
      heuristics: initialEval.heuristics,
      threatDbMatch: true,
      riskScore: 98,
      confidence: 100,
      verdict,
      signals: initialEval.signals,
      urlDecomposition: {
        protocol: initialEval.parsed.protocol.replace(':', ''),
        username: initialEval.parsed.username || null,
        hostname: initialEval.domain,
        unicodeHostname: initialEval.homographInfo.unicodeHostname,
        registrableDomain: initialEval.domainInfo.registrableDomain,
        subdomain: initialEval.domainInfo.subdomain,
        sld: initialEval.domainInfo.sld,
        tld: initialEval.domainInfo.tld,
        port: initialEval.parsed.port || null,
        pathname: initialEval.parsed.pathname,
        search: initialEval.parsed.search || null
      },
      homographDetails: initialEval.homographInfo,
      brandImpersonation: initialEval.brandInfo,
      entropyAnalysis: initialEval.entropyInfo,
      redirectChain: { finalUrl: normalizedUrl, redirectCount: 0, crossDomainRedirects: 0, hops: [] },
      dnsIntel: { status: 'SKIPPED_BLOCKLIST' },
      tlsIntel: { status: 'SKIPPED_BLOCKLIST' },
      rdapIntel: { status: 'SKIPPED_BLOCKLIST' },
      domProbe: { status: 'SKIPPED_BLOCKLIST' },
      aiAnalysis: {
        overrideRiskScore: 98,
        attackClassification: 'Administrator Blocklist Match',
        confidence: 100,
        reasoning: 'Blocked by PixelCraft Control Room custom domain blocklist policy.'
      }
    };
  }

  const buildRedirectSsrfReport = reason => {
    const verdict = buildVerdictMeta(100, true, false, null);
    return {
      investigationId: 'CASE-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
      scannedAt: new Date().toISOString(),
      scanDurationMs: Date.now() - startedAt,
      mode,
      originalUrl: rawInput,
      finalUrl: redirectChain.finalUrl,
      defangedUrl: defangUrl(redirectChain.finalUrl),
      domain: initialEval.domain,
      registrableDomain: initialEval.domainInfo.registrableDomain,
      heuristics: { ...initialEval.heuristics, ssrfBlocked: true },
      threatDbMatch: true,
      riskScore: 100,
      confidence: 100,
      verdict,
      signals: [
        ...initialEval.signals,
        {
          id: 'ssrf_redirect_trap',
          severity: 'CRITICAL',
          points: 100,
          title: 'SSRF Redirect Trap Intercepted',
          detail: reason || 'Redirect chain attempted to pivot into private/internal network space.'
        }
      ],
      urlDecomposition: {
        protocol: initialEval.parsed.protocol.replace(':', ''),
        hostname: initialEval.domain,
        registrableDomain: initialEval.domainInfo.registrableDomain,
        subdomain: initialEval.domainInfo.subdomain,
        tld: initialEval.domainInfo.tld,
        pathname: initialEval.parsed.pathname
      },
      homographDetails: initialEval.homographInfo,
      brandImpersonation: initialEval.brandInfo,
      entropyAnalysis: initialEval.entropyInfo,
      redirectChain,
      dnsIntel: { status: 'BLOCKED_SSRF' },
      tlsIntel: { status: 'BLOCKED_SSRF' },
      rdapIntel: { status: 'BLOCKED_SSRF' },
      domProbe: { status: 'BLOCKED_SSRF' },
      aiAnalysis: {
        overrideRiskScore: 100,
        attackClassification: 'SSRF Redirect Pivot Attack',
        confidence: 100,
        reasoning: `CRITICAL ALERT: Redirect hop targeted restricted internal/metadata space (${reason || redirectChain.ssrfReason}).`
      }
    };
  };

  // Redirect Tracing (runs if not stealth/skipNetwork)
  let redirectChain = {
    finalUrl: normalizedUrl,
    redirectCount: 0,
    crossDomainRedirects: 0,
    hops: [],
    ssrfRedirectBlocked: false
  };
  let tracedFinalCheck = null;

  if (!skipNetwork && initialSsrf.canProbeNetwork) {
    const traced = await traceRedirectsSsrfSafe(normalizedUrl, 5, initialSsrf);
    const { finalCheck, ...publicRedirectChain } = traced;
    redirectChain = publicRedirectChain;
    tracedFinalCheck = finalCheck || null;
    if (redirectChain.ssrfRedirectBlocked) {
      return buildRedirectSsrfReport(redirectChain.ssrfReason);
    }
  }

  // Re-evaluate final destination if redirect occurred
  const finalUrl = redirectChain.finalUrl || normalizedUrl;
  const finalEval = finalUrl !== normalizedUrl
    ? evaluateStaticUrlSignals(finalUrl, finalUrl, cfg)
    : initialEval;

  // Choose primary evaluation (if shortener jumped to malicious landing page, finalEval dominates;
  // if initial had homograph/open-redirect trap before jumping, preserve worst signals!)
  const primaryEval = finalEval.baseScore >= initialEval.baseScore ? finalEval : initialEval;
  const mergedSignals = [...primaryEval.signals];
  if (finalUrl !== normalizedUrl) {
    mergedSignals.unshift({
      id: 'redirect_unrolled',
      severity: redirectChain.crossDomainRedirects > 0 && !finalEval.brandInfo.isVerifiedOfficial ? 'MEDIUM' : 'INFO',
      points: 0,
      title: `Redirect Unrolled (${redirectChain.redirectCount} hop${redirectChain.redirectCount === 1 ? '' : 's'})`,
      detail: `Initial URL redirected to final host "${finalEval.domain}".`
    });
  }

  // Parallel Live Network Telemetry (DNS + TLS + RDAP + Optional Safe DOM Probe)
  let dnsIntel = { status: skipNetwork ? 'STEALTH_SKIPPED' : (initialSsrf.dnsStatus || 'UNAVAILABLE') };
  let tlsIntel = { status: skipNetwork ? 'STEALTH_SKIPPED' : 'UNAVAILABLE' };
  let rdapIntel = { status: skipNetwork ? 'STEALTH_SKIPPED' : 'UNAVAILABLE' };
  let domProbe = { status: activeProbe ? 'UNAVAILABLE' : 'DISABLED' };

  if (!skipNetwork) {
    const finalSsrf = finalUrl === normalizedUrl
      ? initialSsrf
      : (tracedFinalCheck || await validateSsrfAndResolve(finalUrl, finalUrl));
    if (!finalSsrf || finalSsrf.ssrfBlocked) {
      redirectChain.ssrfRedirectBlocked = true;
      redirectChain.ssrfReason = (finalSsrf && finalSsrf.reason) || 'Final destination blocked by SSRF check.';
      return buildRedirectSsrfReport(redirectChain.ssrfReason);
    }
    const targetInfo = finalEval.domainInfo;
    const probeIp = finalSsrf.resolvedIps && finalSsrf.resolvedIps[0] ? finalSsrf.resolvedIps[0] : null;
    const isHttps = finalEval.parsed.protocol === 'https:';
    const tlsPort = finalEval.parsed.port || 443;

    const tasks = [
      targetInfo.isIpLiteral
        ? Promise.resolve({ status: 'SKIPPED_IP_LITERAL', aRecords: [targetInfo.asciiHostname] })
        : inspectDnsForensics(targetInfo.registrableDomain, targetInfo.asciiHostname, finalSsrf.resolvedIps),
      probeIp && isHttps
        ? inspectTlsCertificate(probeIp, targetInfo.asciiHostname, tlsPort)
        : Promise.resolve({ status: isHttps ? 'UNRESOLVED' : 'PLAINTEXT_HTTP' }),
      targetInfo.isIpLiteral
        ? Promise.resolve({ status: 'SKIPPED_IP_LITERAL' })
        : inspectRdapDomainAge(targetInfo.registrableDomain, targetInfo.tld),
      activeProbe && finalSsrf.canProbeNetwork
        ? probeSafeHtmlMetadata(finalUrl, finalSsrf)
        : Promise.resolve({ status: activeProbe ? 'UNRESOLVED' : 'DISABLED' })
    ];

    const [dnsOut, tlsOut, rdapOut, domOut] = await Promise.all(tasks);
    dnsIntel = dnsOut;
    tlsIntel = tlsOut;
    rdapIntel = rdapOut;
    domProbe = domOut;
  }

  // Apply Live Telemetry Scoring Adjustments
  let combinedScore = primaryEval.baseScore;

  // RDAP Domain Age signals
  if (rdapIntel && rdapIntel.status === 'OK' && typeof rdapIntel.domainAgeDays === 'number') {
    if (rdapIntel.domainAgeDays <= 14 && !primaryEval.brandInfo.isVerifiedOfficial) {
      combinedScore += 40;
      mergedSignals.push({
        id: 'newly_registered_domain',
        severity: 'CRITICAL',
        points: 40,
        title: `Newly Registered Burner Domain (${rdapIntel.domainAgeDays}d old)`,
        detail: `Domain registered on ${rdapIntel.createdAt}. High correlation with throwaway phishing campaigns.`
      });
    } else if (rdapIntel.domainAgeDays <= 45 && !primaryEval.brandInfo.isVerifiedOfficial) {
      combinedScore += 22;
      mergedSignals.push({
        id: 'young_domain',
        severity: 'HIGH',
        points: 22,
        title: `Recently Registered Domain (${rdapIntel.domainAgeDays} days old)`,
        detail: `Domain created ${rdapIntel.createdAt}; exercise caution with sensitive logins or payments.`
      });
    } else if (rdapIntel.domainAgeDays >= 1095 && !primaryEval.brandInfo.impersonatedBrand && !primaryEval.homographInfo.isSuspiciousHomograph) {
      const reduction = Math.min(18, Math.floor(combinedScore * 0.4));
      if (reduction > 0) combinedScore -= reduction;
      mergedSignals.push({
        id: 'established_domain_age',
        severity: 'TRUST',
        points: -reduction,
        title: `Established Domain Age (${(rdapIntel.domainAgeDays / 365).toFixed(1)} years)`,
        detail: `Registered since ${rdapIntel.createdAt}${rdapIntel.registrar ? ` via ${rdapIntel.registrar}` : ''}.`
      });
    }
  }

  // TLS Certificate signals
  if (tlsIntel && tlsIntel.status === 'OK') {
    if (tlsIntel.selfSigned || tlsIntel.expired || tlsIntel.hostnameMismatch) {
      const pts = 34;
      combinedScore += pts;
      mergedSignals.push({
        id: 'tls_trust_failure',
        severity: 'HIGH',
        points: pts,
        title: tlsIntel.selfSigned ? 'Self-Signed Untrusted TLS Certificate' : (tlsIntel.expired ? 'Expired SSL/TLS Certificate' : 'TLS Hostname Mismatch'),
        detail: `TLS validation error: ${tlsIntel.authorizationError || 'untrusted certificate'}.`
      });
    } else if (tlsIntel.hasOrgValidation && !primaryEval.brandInfo.impersonatedBrand) {
      const reduction = Math.min(12, combinedScore);
      combinedScore -= reduction;
      mergedSignals.push({
        id: 'tls_org_validated',
        severity: 'TRUST',
        points: -reduction,
        title: `Organization-Validated TLS (${tlsIntel.subjectOrg})`,
        detail: `Certificate verified legal organization "${tlsIntel.subjectOrg}" issued by ${tlsIntel.issuer}.`
      });
    } else if (typeof tlsIntel.certAgeDays === 'number' && tlsIntel.certAgeDays <= 3 && !primaryEval.brandInfo.isVerifiedOfficial && combinedScore >= 20) {
      combinedScore += 14;
      mergedSignals.push({
        id: 'fresh_dv_cert',
        severity: 'MEDIUM',
        points: 14,
        title: `Freshly Issued TLS Certificate (${tlsIntel.certAgeDays}d old)`,
        detail: `Certificate issued ${tlsIntel.certAgeDays} day(s) ago by ${tlsIntel.issuer} alongside elevated risk signals.`
      });
    }

    if (tlsIntel.sanStuffing && !primaryEval.brandInfo.isVerifiedOfficial && !dnsIntel.cdnProvider) {
      combinedScore += 16;
      mergedSignals.push({
        id: 'tls_san_stuffing',
        severity: 'MEDIUM',
        points: 16,
        title: `Multi-Domain SAN Stuffing (${tlsIntel.sanCount} SANs)`,
        detail: `Single certificate packs ${tlsIntel.sanCount} hostnames outside major CDN patterns.`
      });
    }
  }

  // DNS / NXDOMAIN signals
  if (dnsIntel && (dnsIntel.status === 'NO_RECORDS' || initialSsrf.dnsStatus === 'NXDOMAIN')) {
    if (!primaryEval.brandInfo.isVerifiedOfficial) {
      combinedScore += 12;
      mergedSignals.push({
        id: 'dns_nxdomain',
        severity: 'MEDIUM',
        points: 12,
        title: 'Unresolvable / NXDOMAIN Infrastructure',
        detail: 'Domain currently returns no active DNS A/AAAA records (possible sinkhole, takedown, or unregistered typo).'
      });
    }
  } else if (dnsIntel && dnsIntel.status === 'OK') {
    if (dnsIntel.emailAuthHygiene === 'STRICT (SPF + DMARC)' && !primaryEval.brandInfo.impersonatedBrand && !primaryEval.homographInfo.isSuspiciousHomograph) {
      const reduction = Math.min(8, combinedScore);
      if (reduction > 0) combinedScore -= reduction;
      mergedSignals.push({
        id: 'dns_spf_dmarc_verified',
        severity: 'TRUST',
        points: -reduction,
        title: 'Strict Email Anti-Spoof Hygiene (SPF + DMARC)',
        detail: 'Domain enforces SPF and DMARC policies typical of legitimate organizations.'
      });
    }
  }

  // Optional Active DOM Probe Signals
  if (domProbe && domProbe.status === 'OK') {
    if (domProbe.externalFormActions && domProbe.externalFormActions.length > 0 && !primaryEval.brandInfo.isVerifiedOfficial) {
      combinedScore += 38;
      mergedSignals.push({
        id: 'external_credential_exfil_form',
        severity: 'CRITICAL',
        points: 38,
        title: 'Cross-Origin Form Submission Detected',
        detail: `HTML form submits user input externally to: ${domProbe.externalFormActions[0]}`
      });
    }
    if (domProbe.hasPasswordInput && domProbe.hasOtpOrCardInput && !primaryEval.brandInfo.isVerifiedOfficial && combinedScore >= 20) {
      combinedScore += 22;
      mergedSignals.push({
        id: 'dom_credential_harvest_inputs',
        severity: 'HIGH',
        points: 22,
        title: 'Password + OTP / Card Harvesting Form Detected',
        detail: `Landing page "${domProbe.pageTitle || 'Untitled'}" requests sensitive credential/OTP/card inputs.`
      });
    }
    if (domProbe.metaRefreshUrl) {
      combinedScore += 16;
      mergedSignals.push({
        id: 'dom_meta_refresh',
        severity: 'MEDIUM',
        points: 16,
        title: 'Stealth HTML Meta-Refresh Redirect',
        detail: `Page triggers client-side redirect to ${domProbe.metaRefreshUrl}`
      });
    }
  }

  // Enforce deterministic brand & allowlist guardrails before AI
  if (primaryEval.brandInfo.isVerifiedOfficial && !primaryEval.homographInfo.isSuspiciousHomograph && !primaryEval.hasUntrustedOpenRedirect && !primaryEval.isAdminBlocklisted) {
    combinedScore = 0;
  }
  if (primaryEval.isAdminAllowlisted && !primaryEval.homographInfo.isSuspiciousHomograph && !primaryEval.hasAtCredentialTrap && !primaryEval.hasUntrustedOpenRedirect) {
    combinedScore = 0;
  }

  let finalScore = Math.max(0, Math.min(100, Math.round(combinedScore)));

  // Optional Gemini Forensic Analyst Reasoning (guarded)
  let aiAnalysis = null;
  let aiRateLimited = false;
  if (aiEnabled) {
    const canInvokeAi = typeof options.canInvokeAi === 'function' ? Boolean(options.canInvokeAi()) : true;
    if (!canInvokeAi) {
      aiRateLimited = true;
    } else {
      const telemetrySummary = {
        url: finalUrl,
        registrableDomain: finalEval.domainInfo.registrableDomain,
        isVerifiedOfficial: finalEval.brandInfo.isVerifiedOfficial,
        verifiedBrand: finalEval.brandInfo.verifiedBrand ? finalEval.brandInfo.verifiedBrand.brand : null,
        impersonatedBrand: primaryEval.brandInfo.impersonatedBrand ? primaryEval.brandInfo.impersonatedBrand.brand : null,
        attackType: primaryEval.brandInfo.attackType,
        homographDetected: primaryEval.homographInfo.isSuspiciousHomograph,
        unicodeHostname: primaryEval.homographInfo.unicodeHostname,
        hasAtCredentialTrap: primaryEval.hasAtCredentialTrap,
        hasUntrustedOpenRedirect: primaryEval.hasUntrustedOpenRedirect,
        domainAgeDays: rdapIntel && typeof rdapIntel.domainAgeDays === 'number' ? rdapIntel.domainAgeDays : null,
        tlsIssuer: tlsIntel && tlsIntel.issuer ? tlsIntel.issuer : null,
        tlsOrg: tlsIntel && tlsIntel.subjectOrg ? tlsIntel.subjectOrg : null,
        dnsEmailHygiene: dnsIntel && dnsIntel.emailAuthHygiene ? dnsIntel.emailAuthHygiene : null,
        redirectCount: redirectChain.redirectCount,
        deterministicScore: finalScore,
        topSignals: mergedSignals.slice(0, 6).map(s => `${s.severity}: ${s.title}`)
      };

      const geminiOut = await runGeminiForensicAnalyst(telemetrySummary);
      if (geminiOut) {
        let adjusted = finalScore;
        if (typeof geminiOut.suggestedRiskScore === 'number') {
          const verifiedSafeLock =
            (
              primaryEval.brandInfo.isVerifiedOfficial &&
              !primaryEval.homographInfo.isSuspiciousHomograph &&
              !primaryEval.hasUntrustedOpenRedirect &&
              !primaryEval.isAdminBlocklisted &&
              !finalEval.isAdminBlocklisted &&
              !finalEval.homographInfo.isSuspiciousHomograph
            ) ||
            (
              primaryEval.isAdminAllowlisted &&
              !primaryEval.homographInfo.isSuspiciousHomograph &&
              !primaryEval.hasAtCredentialTrap &&
              !primaryEval.hasUntrustedOpenRedirect &&
              !primaryEval.isAdminBlocklisted
            );
          const confirmedHighLock =
            primaryEval.homographInfo.isSuspiciousHomograph ||
            Boolean(primaryEval.brandInfo.impersonatedBrand) ||
            primaryEval.hasAtCredentialTrap ||
            primaryEval.hasDangerousExtension ||
            (rdapIntel && typeof rdapIntel.domainAgeDays === 'number' && rdapIntel.domainAgeDays <= 14 && primaryEval.hasAuthPath);

          if (verifiedSafeLock) {
            adjusted = finalScore === 0 ? 0 : Math.min(10, Math.max(0, geminiOut.suggestedRiskScore));
          } else if (confirmedHighLock) {
            adjusted = Math.max(80, Math.min(100, Math.max(finalScore, geminiOut.suggestedRiskScore)));
          } else {
            // Allow bounded +/-15 contextual refinement for ambiguous unknown domains
            const delta = Math.max(-15, Math.min(15, geminiOut.suggestedRiskScore - finalScore));
            adjusted = Math.max(0, Math.min(100, finalScore + delta));
          }
        }
        finalScore = adjusted;
        aiAnalysis = {
          model: geminiOut.model,
          overrideRiskScore: finalScore,
          attackClassification: geminiOut.attackClassification,
          confidence: geminiOut.confidence,
          reasoning: geminiOut.reasoning,
          policeGuidance: geminiOut.policeGuidance
        };
      }
    }
  }

  if (!aiAnalysis) {
    const verdictPreview = buildVerdictMeta(finalScore, false, false, primaryEval.brandInfo);
    aiAnalysis = {
      model: 'deterministic-forensic-v4',
      overrideRiskScore: finalScore,
      attackClassification: primaryEval.brandInfo.attackType || verdictPreview.label,
      confidence: primaryEval.brandInfo.isVerifiedOfficial || finalScore >= 75 ? 95 : 84,
      reasoning:
        mergedSignals.length > 0
          ? mergedSignals.slice(0, 3).map(s => s.detail).join(' ')
          : 'Deterministic lexical, homograph, brand, and infrastructure checks completed with no elevated threat signals.',
      policeGuidance: verdictPreview.action,
      ...(aiRateLimited ? { aiRateLimited: true } : {})
    };
  }

  const verdict = buildVerdictMeta(finalScore, false, false, primaryEval.brandInfo);
  const threatDbMatch =
    finalScore >= 70 ||
    primaryEval.isAdminBlocklisted ||
    Boolean(primaryEval.brandInfo.impersonatedBrand) ||
    primaryEval.homographInfo.isSuspiciousHomograph;

  const mergedHeuristics = {
    ...primaryEval.heuristics,
    homograph: initialEval.heuristics.homograph || finalEval.heuristics.homograph,
    typosquatting: initialEval.heuristics.typosquatting || finalEval.heuristics.typosquatting,
    hasIpAddress: initialEval.heuristics.hasIpAddress || finalEval.heuristics.hasIpAddress,
    isShortener: initialEval.heuristics.isShortener || redirectChain.redirectCount > 0,
    ssrfBlocked: false
  };

  return {
    investigationId: 'CASE-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
    scannedAt: new Date().toISOString(),
    scanDurationMs: Date.now() - startedAt,
    mode,
    originalUrl: rawInput,
    finalUrl,
    defangedUrl: defangUrl(finalUrl),
    domain: finalEval.domain,
    registrableDomain: finalEval.domainInfo.registrableDomain,
    heuristics: mergedHeuristics,
    threatDbMatch,
    riskScore: finalScore,
    confidence: aiAnalysis.confidence || 90,
    verdict,
    signals: mergedSignals,
    urlDecomposition: {
      protocol: finalEval.parsed.protocol.replace(':', ''),
      username: finalEval.parsed.username || null,
      hostname: finalEval.domain,
      unicodeHostname: finalEval.homographInfo.unicodeHostname,
      registrableDomain: finalEval.domainInfo.registrableDomain,
      subdomain: finalEval.domainInfo.subdomain,
      sld: finalEval.domainInfo.sld,
      tld: finalEval.domainInfo.tld,
      port: finalEval.parsed.port || null,
      pathname: finalEval.parsed.pathname,
      search: finalEval.parsed.search || null,
      embeddedRedirects: finalEval.embeddedEvaluations
    },
    homographDetails: primaryEval.homographInfo,
    brandImpersonation: primaryEval.brandInfo,
    entropyAnalysis: finalEval.entropyInfo,
    redirectChain,
    dnsIntel,
    tlsIntel,
    rdapIntel,
    domProbe,
    aiAnalysis
  };
}

module.exports = {
  isPrivateOrReservedIp,
  isPrivateOrReservedIpv4,
  parseIpv6ToGroups,
  validateSsrfAndResolve,
  pinnedHttpRequest,
  traceRedirectsSsrfSafe,
  probeSafeHtmlMetadata,
  inspectRdapDomainAge,
  parseDomainStructure,
  analyzeHomographs,
  analyzeBrandImpersonation,
  analyzeEntropyAndDga,
  evaluateStaticUrlSignals,
  scanUrl,
  defangUrl,
  BRAND_REGISTRY
};
