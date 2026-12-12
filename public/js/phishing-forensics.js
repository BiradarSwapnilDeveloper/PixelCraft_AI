/**
 * PixelCraft AI — AEGIS-URL v4.0 Cyber-Forensic Command Console Controller
 */
(function () {
  'use strict';

  const HISTORY_KEY = 'pixelcraft_aegis_url_cases_v4';
  const MULTI_SUFFIXES = new Set([
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'co.in', 'org.in', 'gov.in', 'nic.in', 'ac.in',
    'edu.in', 'net.in', 'com.au', 'net.au', 'org.au', 'co.jp', 'com.br', 'co.za', 'com.sg',
    'com.my', 'com.pk', 'com.bd', 'com.cn', 'com.hk', 'com.tw', 'co.nz', 'co.kr', 'co.id'
  ]);

  let currentReport = null;
  let batchResultsCache = [];
  let sessionCases = [];

  try {
    sessionCases = JSON.parse(sessionStorage.getItem(HISTORY_KEY) || '[]');
    if (!Array.isArray(sessionCases)) sessionCases = [];
  } catch (e) {
    sessionCases = [];
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function refangText(input) {
    return String(input || '')
      .trim()
      .replace(/^hxxps:\/\//i, 'https://')
      .replace(/^hxxp:\/\//i, 'http://')
      .replace(/\[\.\]/g, '.')
      .replace(/\(\.\)/g, '.')
      .replace(/\[dot\]/gi, '.')
      .replace(/\[:\]/g, ':');
  }

  function defangUrl(u) {
    return String(u || '')
      .replace(/^https:\/\//i, 'hxxps://')
      .replace(/^http:\/\//i, 'hxxp://')
      .replace(/\./g, '[.]');
  }

  function notify(msg, type = 'default') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
    }
  }

  function clientParseDomain(host) {
    const clean = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
    const parts = clean.split('.').filter(Boolean);
    if (parts.length <= 2) return { sub: '', root: clean, tld: parts[1] || '' };
    const lastTwo = parts.slice(-2).join('.');
    if (MULTI_SUFFIXES.has(lastTwo) && parts.length >= 3) {
      return {
        sub: parts.slice(0, -3).join('.'),
        root: parts.slice(-3).join('.'),
        tld: lastTwo
      };
    }
    return {
      sub: parts.slice(0, -2).join('.'),
      root: parts.slice(-2).join('.'),
      tld: parts[parts.length - 1]
    };
  }

  // ---- DOM References ----
  const urlInput = document.getElementById('url-input');
  const scanBtn = document.getElementById('scan-btn');
  const clearBtn = document.getElementById('clear-btn');
  const pasteBtn = document.getElementById('paste-btn');
  const refangBtn = document.getElementById('refang-btn');
  const preflightBar = document.getElementById('preflight-bar');
  const scanModeSel = document.getElementById('scan-mode-select');
  const activeProbeChk = document.getElementById('active-probe-chk');
  const aiAnalystChk = document.getElementById('ai-analyst-chk');

  const pipelineBar = document.getElementById('pipeline-bar');
  const resultsDeck = document.getElementById('scan-results');
  const terminalBox = document.getElementById('terminal');

  // Batch elements
  const batchText = document.getElementById('batch-sms-input');
  const batchExtractBtn = document.getElementById('batch-extract-btn');
  const batchScanBtn = document.getElementById('batch-scan-btn');
  const batchResultsWrap = document.getElementById('batch-results-wrap');

  // QR elements
  const qrDropzone = document.getElementById('qr-dropzone');
  const qrFileInput = document.getElementById('qr-file-input');
  const qrPreviewWrap = document.getElementById('qr-preview-wrap');
  const qrDecodedText = document.getElementById('qr-decoded-text');
  const qrScanTargetBtn = document.getElementById('qr-scan-target-btn');

  // ---- Mode Tab Switching (Single / Batch SMS / QR Quishing) ----
  document.querySelectorAll('.pf-mode-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.modeTab;
      document.querySelectorAll('.pf-mode-tab').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.pf-mode-pane').forEach(pane => {
        pane.style.display = pane.id === `mode-pane-${target}` ? 'block' : 'none';
      });
    });
  });

  // ---- Forensic Dossier 6-Tab Switching ----
  document.querySelectorAll('.pf-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.pf-tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.pf-tab-pane').forEach(p => {
        p.style.display = p.id === `tab-${tab}` ? 'block' : 'none';
      });
    });
  });

  // ---- Live Pre-Flight URI Anatomy Parser ----
  function updatePreflight() {
    if (!preflightBar || !urlInput) return;
    const raw = refangText(urlInput.value);
    if (!raw) {
      preflightBar.innerHTML = '<span style="color:var(--text-muted);">Live Pre-Flight URI Dissector: Paste or type any link above to inspect its authority, root domain, and hidden traps before scanning.</span>';
      return;
    }

    let normalized = raw;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(normalized)) {
      normalized = 'http://' + normalized;
    }

    try {
      const parsed = new URL(normalized);
      const dom = clientParseDomain(parsed.hostname);
      const hasAt = Boolean(parsed.username || parsed.password) || /%40/i.test(parsed.host);
      const hasPuny = /(?:^|\.)xn--/i.test(parsed.hostname) || /[^\x00-\x7F]/.test(parsed.hostname);
      const chips = [];
      chips.push(`<span class="pf-uri-chip"><strong>Scheme</strong> ${escapeHtml(parsed.protocol.replace(':', ''))}</span>`);
      if (hasAt) {
        chips.push(`<span class="pf-uri-chip chip-danger"><strong>⚠ @ Userinfo Trap</strong> ${escapeHtml(parsed.username || '@')}</span>`);
      }
      if (dom.sub) {
        chips.push(`<span class="pf-uri-chip"><strong>Sub</strong> ${escapeHtml(dom.sub)}</span>`);
      }
      chips.push(`<span class="pf-uri-chip chip-root"><strong>Root (eTLD+1)</strong> ${escapeHtml(dom.root || parsed.hostname)}</span>`);
      if (parsed.port) {
        chips.push(`<span class="pf-uri-chip chip-danger"><strong>Port</strong> :${escapeHtml(parsed.port)}</span>`);
      }
      if (hasPuny) {
        chips.push(`<span class="pf-uri-chip chip-danger"><strong>⚠ IDN/Non-ASCII</strong> Punycode/Unicode Detected</span>`);
      }
      if (parsed.pathname && parsed.pathname !== '/') {
        const shortPath = parsed.pathname.length > 42 ? parsed.pathname.slice(0, 42) + '…' : parsed.pathname;
        chips.push(`<span class="pf-uri-chip"><strong>Path</strong> ${escapeHtml(shortPath)}</span>`);
      }
      if (parsed.search) {
        chips.push(`<span class="pf-uri-chip"><strong>Query</strong> ${escapeHtml(parsed.search.length > 36 ? parsed.search.slice(0, 36) + '…' : parsed.search)}</span>`);
      }
      preflightBar.innerHTML = chips.join('');
    } catch (e) {
      preflightBar.innerHTML = '<span class="pf-uri-chip chip-danger"><strong>Syntax Warning</strong> Invalid or incomplete URI structure</span>';
    }
  }

  if (urlInput) {
    urlInput.addEventListener('input', updatePreflight);
    urlInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (scanBtn) scanBtn.click();
      }
    });
  }

  if (refangBtn) {
    refangBtn.addEventListener('click', () => {
      const cleaned = refangText(urlInput.value);
      urlInput.value = cleaned;
      updatePreflight();
      notify('URL refanged safely into input buffer', 'default');
    });
  }

  if (pasteBtn) {
    pasteBtn.addEventListener('click', async () => {
      try {
        const txt = await navigator.clipboard.readText();
        if (txt) {
          urlInput.value = refangText(txt);
          updatePreflight();
          notify('Pasted URL from clipboard', 'success');
        }
      } catch (e) {
        notify('Clipboard permission blocked; paste manually with Ctrl+V', 'error');
      }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      urlInput.value = '';
      updatePreflight();
      if (resultsDeck) resultsDeck.classList.remove('visible');
      if (pipelineBar) pipelineBar.classList.remove('active');
      urlInput.focus();
    });
  }

  // Preset demo chips
  document.querySelectorAll('.pf-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const u = btn.dataset.url;
      if (u && urlInput) {
        urlInput.value = u;
        updatePreflight();
        scanBtn.click();
      }
    });
  });

  // ---- Pipeline Visual Stepper ----
  const PIPE_IDS = ['pipe-ssrf', 'pipe-dna', 'pipe-redir', 'pipe-infra', 'pipe-ai'];
  let pipeTimer = null;

  function startPipelineAnimation() {
    if (!pipelineBar) return;
    pipelineBar.classList.add('active');
    PIPE_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.className = 'pf-pipe-step';
    });
    let idx = 0;
    const advance = () => {
      if (idx > 0) {
        const prev = document.getElementById(PIPE_IDS[idx - 1]);
        if (prev) prev.className = 'pf-pipe-step done';
      }
      if (idx < PIPE_IDS.length) {
        const cur = document.getElementById(PIPE_IDS[idx]);
        if (cur) cur.className = 'pf-pipe-step running';
        idx++;
      }
    };
    advance();
    clearInterval(pipeTimer);
    pipeTimer = setInterval(advance, 420);
  }

  function finishPipelineAnimation(ok = true) {
    clearInterval(pipeTimer);
    PIPE_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.className = ok ? 'pf-pipe-step done' : 'pf-pipe-step';
    });
  }

  function logTerm(msg, cls = '') {
    if (!terminalBox) return;
    const line = document.createElement('div');
    line.className = `pf-term-line ${cls}`;
    line.textContent = `[${new Date().toISOString().slice(11, 19)}] > ${msg}`;
    terminalBox.appendChild(line);
    terminalBox.scrollTop = terminalBox.scrollHeight;
  }

  // ---- Render Full Forensic Dossier ----
  function renderDossier(data) {
    currentReport = data;
    if (!resultsDeck) return;
    resultsDeck.classList.add('visible');

    const score = Number(data.riskScore || 0);
    const tierColor = (data.verdict && data.verdict.color) || (score >= 75 ? 'critical' : score >= 45 ? 'high' : score >= 22 ? 'warn' : 'safe');

    // Hero card border & gauge
    const hero = document.getElementById('verdict-hero');
    hero.className = `pf-verdict-hero tier-${tierColor}`;

    const arc = document.getElementById('gauge-arc');
    const scoreEl = document.getElementById('risk-score');
    const confEl = document.getElementById('gauge-conf');
    const circumference = 2 * Math.PI * 58; // r=58 -> ~364.4
    const strokeHex =
      tierColor === 'critical' ? '#ef4444' :
      tierColor === 'high' ? '#ea580c' :
      tierColor === 'warn' ? '#f59e0b' : '#10b981';

    if (arc) {
      arc.style.strokeDasharray = `${circumference}`;
      arc.style.strokeDashoffset = `${circumference - (Math.max(2, score) / 100) * circumference}`;
      arc.style.stroke = strokeHex;
    }
    if (scoreEl) {
      scoreEl.textContent = String(score);
      scoreEl.style.color = strokeHex;
    }
    if (confEl) {
      confEl.textContent = `${data.confidence || 90}% CONF`;
    }

    document.getElementById('case-id-tag').textContent = `${data.investigationId || 'CASE-LOCAL'} • ${data.scanDurationMs || 0}ms • ${(data.mode || 'deep').toUpperCase()}`;
    const tierBadge = document.getElementById('verdict-tier-pill');
    tierBadge.className = `pf-tier-pill pf-tier-${tierColor}`;
    tierBadge.textContent = (data.verdict && data.verdict.label) || 'ANALYSIS COMPLETE';

    document.getElementById('risk-title').textContent =
      data.brandImpersonation && data.brandImpersonation.impersonatedBrand
        ? `Target Impersonating: ${data.brandImpersonation.impersonatedBrand.brand}`
        : data.brandImpersonation && data.brandImpersonation.isVerifiedOfficial
          ? `Authentic Infrastructure: ${data.brandImpersonation.verifiedBrand.brand}`
          : (data.aiAnalysis && data.aiAnalysis.attackClassification) || 'Forensic Assessment Complete';

    document.getElementById('risk-desc').textContent =
      (data.verdict && data.verdict.action) || 'Review forensic signals below.';

    // 4 Executive KPI Cards
    const decomp = data.urlDecomposition || {};
    const rdap = data.rdapIntel || {};
    const tls = data.tlsIntel || {};
    const dns = data.dnsIntel || {};
    const hops = (data.redirectChain && data.redirectChain.redirectCount) || 0;

    document.getElementById('kpi-dest').innerHTML = `
      <div class="pf-kpi-label">Final Resolved Host</div>
      <div class="pf-kpi-val">${escapeHtml(data.domain || '-')}</div>
      <div class="pf-kpi-sub">${hops > 0 ? `${hops} redirect hop(s) traced` : 'Direct destination (0 hops)'}</div>
    `;

    const brandText =
      data.brandImpersonation && data.brandImpersonation.isVerifiedOfficial
        ? `✓ ${data.brandImpersonation.verifiedBrand.brand}`
        : data.brandImpersonation && data.brandImpersonation.impersonatedBrand
          ? `⚠ Spoofs ${data.brandImpersonation.impersonatedBrand.brand}`
          : 'Unlisted / Independent';

    document.getElementById('kpi-root').innerHTML = `
      <div class="pf-kpi-label">Root Domain (eTLD+1)</div>
      <div class="pf-kpi-val">${escapeHtml(data.registrableDomain || decomp.registrableDomain || '-')}</div>
      <div class="pf-kpi-sub">${escapeHtml(brandText)}</div>
    `;

    let ageText = 'Unavailable';
    let ageSub = rdap.registrar ? `Registrar: ${rdap.registrar}` : `RDAP: ${rdap.status || 'N/A'}`;
    if (rdap.status === 'OK' && typeof rdap.domainAgeDays === 'number') {
      ageText = rdap.domainAgeDays >= 365
        ? `${(rdap.domainAgeDays / 365).toFixed(1)} Years (${rdap.domainAgeDays}d)`
        : `${rdap.domainAgeDays} Days Old`;
      if (rdap.domainAgeDays <= 14) ageSub = '⚠ BURNER / NEWLY REGISTERED';
    }
    document.getElementById('kpi-age').innerHTML = `
      <div class="pf-kpi-label">Domain Age (RDAP)</div>
      <div class="pf-kpi-val">${escapeHtml(ageText)}</div>
      <div class="pf-kpi-sub">${escapeHtml(ageSub)}</div>
    `;

    let tlsText = tls.status === 'OK' ? `${tls.issuer}` : (tls.status || 'N/A');
    let tlsSub = tls.status === 'OK'
      ? `${tls.hasOrgValidation ? 'OV/EV Org Verified' : 'DV Cert'} (${tls.certAgeDays ?? '?'}d old) • DNS: ${dns.emailAuthHygiene || dns.status || 'N/A'}`
      : `DNS Auth: ${dns.emailAuthHygiene || dns.status || 'N/A'}`;
    document.getElementById('kpi-tls').innerHTML = `
      <div class="pf-kpi-label">TLS &amp; Email Auth</div>
      <div class="pf-kpi-val">${escapeHtml(tlsText)}</div>
      <div class="pf-kpi-sub">${escapeHtml(tlsSub)}</div>
    `;

    // Signals Tab
    const sigCountEl = document.getElementById('tab-count-signals');
    const signals = Array.isArray(data.signals) ? data.signals : [];
    if (sigCountEl) sigCountEl.textContent = String(signals.length);

    const signalsList = document.getElementById('signals-list');
    if (signals.length === 0) {
      signalsList.innerHTML = `<div class="pf-signal-item"><div><strong>Clean Baseline</strong><div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">No malicious lexical, homograph, or infrastructure triggers fired.</div></div><span class="pf-sev-badge sev-TRUST">CLEAN (0)</span></div>`;
    } else {
      signalsList.innerHTML = signals.map(s => `
        <div class="pf-signal-item">
          <div>
            <div style="font-weight:700;color:var(--text-heading);font-size:0.88rem;">${escapeHtml(s.title)}</div>
            <div style="font-size:0.8rem;color:var(--text-body);margin-top:3px;line-height:1.45;">${escapeHtml(s.detail)}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
            <span class="pf-sev-badge sev-${escapeHtml(s.severity || 'INFO')}">${escapeHtml(s.severity || 'INFO')}</span>
            <span style="font-family:'JetBrains Mono',monospace;font-size:0.72rem;color:var(--text-muted);">${s.points > 0 ? `+${s.points}` : s.points} pts</span>
          </div>
        </div>
      `).join('');
    }

    // 12-Engine Matrix
    const h = data.heuristics || {};
    const matrixItems = [
      { label: 'IDN Homograph / Punycode', bad: h.homograph, badTxt: 'SPOOF', okTxt: 'CLEAN' },
      { label: 'Brand / Lookalike Spoof', bad: h.typosquatting, badTxt: 'DETECTED', okTxt: 'CLEAN' },
      { label: 'Subdomain Camouflage', bad: h.deepSubdomains, badTxt: 'DEEP NEST', okTxt: 'NORMAL' },
      { label: 'Credential @ Diversion', bad: h.credentialDiversion, badTxt: '@ TRAP', okTxt: 'NONE' },
      { label: 'DGA Entropy Anomaly', bad: h.dgaEntropy, badTxt: 'DGA RISK', okTxt: 'NATURAL' },
      { label: 'Open Redirect Payload', bad: h.openRedirect, badTxt: 'CLOAKED', okTxt: 'NONE' },
      { label: 'Abused Tunnel / Free Host', bad: h.abusedHosting, badTxt: 'ABUSE RISK', okTxt: 'NORMAL' },
      { label: 'High-Risk / Disposable TLD', bad: h.isSuspiciousTLD, badTxt: 'HIGH RISK', okTxt: 'STANDARD' },
      { label: 'Raw / Obfuscated IP', bad: h.hasIpAddress, badTxt: 'RAW IP', okTxt: 'DOMAIN' },
      { label: 'URL Shortener / Redirects', bad: h.isShortener, badTxt: 'UNROLLED', okTxt: 'DIRECT', warnOnly: true },
      { label: 'Lure Path / Payload Ext', bad: h.suspiciousPath, badTxt: 'LURE HIT', okTxt: 'CLEAN' },
      { label: 'SSRF & Policy Guard', bad: h.ssrfBlocked || h.adminBlocklist, badTxt: 'BLOCKED', okTxt: 'PASSED' }
    ];
    document.getElementById('matrix-grid').innerHTML = matrixItems.map(m => {
      const cls = m.bad ? (m.warnOnly ? 'sev-MEDIUM' : 'sev-CRITICAL') : 'sev-TRUST';
      return `<div class="pf-matrix-cell"><span class="pf-matrix-name">${escapeHtml(m.label)}</span><span class="pf-status-pill ${cls}">${m.bad ? m.badTxt : m.okTxt}</span></div>`;
    }).join('');

    // Tab 2: Redirect Hop Tracer
    const hopList = (data.redirectChain && data.redirectChain.hops) || [];
    document.getElementById('tab-count-hops').textContent = String(hopList.length);
    const redirBody = document.getElementById('redirect-chain-body');
    if (hopList.length === 0) {
      redirBody.innerHTML = `<div class="pf-subcard"><p style="margin:0;color:var(--text-muted);font-size:0.86rem;">No HTTP redirect hops executed (${escapeHtml(data.mode === 'stealth' ? 'Stealth Lexical-Only Mode active' : 'Direct resolution or blocked before fetch')}). Final URL: <code>${escapeHtml(data.defangedUrl || data.finalUrl)}</code></p></div>`;
    } else {
      redirBody.innerHTML = hopList.map((hop, idx) => `
        <div class="pf-hop-card">
          <div>
            <div style="font-size:0.75rem;font-weight:800;color:var(--primary);text-transform:uppercase;">Hop #${hop.hop} • ${escapeHtml(hop.domain || '')}</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:0.8rem;color:var(--text-heading);word-break:break-all;margin-top:3px;">${escapeHtml(defangUrl(hop.url))}</div>
            ${hop.serverHeader ? `<div style="font-size:0.74rem;color:var(--text-muted);margin-top:3px;">Server: ${escapeHtml(hop.serverHeader)}</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            ${hop.crossDomainJump ? '<span class="pf-sev-badge sev-HIGH">CROSS-DOMAIN JUMP</span>' : ''}
            <span class="pf-sev-badge ${String(hop.status).startsWith('3') ? 'sev-MEDIUM' : (hop.status === 'SSRF_BLOCKED' ? 'sev-CRITICAL' : 'sev-TRUST')}">${escapeHtml(String(hop.status))} (${hop.latencyMs || 0}ms)</span>
          </div>
        </div>
        ${idx < hopList.length - 1 ? '<div class="pf-hop-arrow">↓ 30x Location Redirect ↓</div>' : ''}
      `).join('');
    }
    const embBox = document.getElementById('embedded-redirects-box');
    const embedded = decomp.embeddedRedirects || [];
    if (embedded.length > 0) {
      embBox.innerHTML = `
        <div class="pf-subcard" style="margin-top:14px;">
          <div class="pf-subcard-title"><span>Embedded Query / Fragment Redirect Targets</span><span class="pf-sev-badge sev-HIGH">${embedded.length} FOUND</span></div>
          ${embedded.map(e => `<div class="pf-signal-item"><div><strong>Param: ?${escapeHtml(e.param)}= (${escapeHtml(e.encoding)})</strong><div style="font-family:'JetBrains Mono',monospace;font-size:0.78rem;word-break:break-all;">${escapeHtml(defangUrl(e.url))}</div></div><span class="pf-sev-badge ${e.riskScore >= 50 ? 'sev-CRITICAL' : 'sev-MEDIUM'}">Risk ${e.riskScore}/100</span></div>`).join('')}
        </div>
      `;
    } else {
      embBox.innerHTML = '';
    }

    // Tab 3: DNS & RDAP Intel
    document.getElementById('dns-kv-table').innerHTML = `
      <tr><td>DNS Status</td><td>${escapeHtml(dns.status || 'N/A')}</td></tr>
      <tr><td>IPv4 (A) Records</td><td>${escapeHtml((dns.aRecords || []).join(', ') || 'None')}</td></tr>
      <tr><td>IPv6 (AAAA) Records</td><td>${escapeHtml((dns.aaaaRecords || []).join(', ') || 'None')}</td></tr>
      <tr><td>Nameservers (NS)</td><td>${escapeHtml((dns.nsRecords || []).join(', ') || 'None')}</td></tr>
      <tr><td>CDN / Cloud DNS</td><td>${escapeHtml(dns.cdnProvider || 'Direct / Unidentified')}</td></tr>
      <tr><td>Mail Exchange (MX)</td><td>${escapeHtml((dns.mxRecords || []).join(', ') || 'None')}</td></tr>
      <tr><td>Email Auth Hygiene</td><td>${escapeHtml(dns.emailAuthHygiene || 'UNKNOWN')}</td></tr>
      <tr><td>SPF Record</td><td>${escapeHtml(dns.spfRecord || 'Not Configured')}</td></tr>
      <tr><td>DMARC Policy</td><td>${escapeHtml(dns.dmarcPolicy || 'Not Configured')}</td></tr>
    `;

    document.getElementById('rdap-kv-table').innerHTML = `
      <tr><td>RDAP Query Status</td><td>${escapeHtml(rdap.status || 'N/A')}</td></tr>
      <tr><td>Registrable Root</td><td>${escapeHtml(data.registrableDomain || '-')}</td></tr>
      <tr><td>Domain Age</td><td>${escapeHtml(ageText)}</td></tr>
      <tr><td>Created Date</td><td>${escapeHtml(rdap.createdAt || 'Unavailable')}</td></tr>
      <tr><td>Last Updated</td><td>${escapeHtml(rdap.updatedAt || 'Unavailable')}</td></tr>
      <tr><td>Expiration Date</td><td>${escapeHtml(rdap.expiresAt || 'Unavailable')}</td></tr>
      <tr><td>Registrar</td><td>${escapeHtml(rdap.registrar || 'Redacted / Unavailable')}</td></tr>
      <tr><td>DNSSEC Signed</td><td>${rdap.dnssecSigned ? 'YES (Signed)' : 'NO / Unknown'}</td></tr>
      <tr><td>EPP Status Flags</td><td>${escapeHtml((rdap.statuses || []).join(', ') || 'None')}</td></tr>
    `;

    // Tab 4: TLS Cert & DOM Probe
    document.getElementById('tls-kv-table').innerHTML = `
      <tr><td>TLS Status</td><td>${escapeHtml(tls.status || 'N/A')}</td></tr>
      <tr><td>Protocol Version</td><td>${escapeHtml(tls.protocol || '-')}</td></tr>
      <tr><td>Certificate Trusted</td><td>${tls.status === 'OK' ? (tls.authorized ? 'YES (Valid Chain)' : `NO (${escapeHtml(String(tls.authorizationError || 'Invalid'))})`) : '-'}</td></tr>
      <tr><td>Issuer CA</td><td>${escapeHtml(tls.issuer || '-')}</td></tr>
      <tr><td>Subject CN</td><td>${escapeHtml(tls.subjectCn || '-')}</td></tr>
      <tr><td>Organization (OV/EV)</td><td>${escapeHtml(tls.subjectOrg || 'DV Only (No Organization Verified)')}</td></tr>
      <tr><td>Certificate Age</td><td>${typeof tls.certAgeDays === 'number' ? `${tls.certAgeDays} days (Issued ${escapeHtml(String(tls.validFrom || ''))})` : '-'}</td></tr>
      <tr><td>Days Remaining</td><td>${typeof tls.daysRemaining === 'number' ? `${tls.daysRemaining} days` : '-'}</td></tr>
      <tr><td>SAN Count</td><td>${typeof tls.sanCount === 'number' ? `${tls.sanCount} domain(s)${tls.sanStuffing ? ' ⚠ SAN STUFFING' : ''}` : '-'}</td></tr>
      <tr><td>SHA-256 Fingerprint</td><td>${escapeHtml(tls.fingerprint256 || '-')}</td></tr>
    `;

    const dom = data.domProbe || {};
    document.getElementById('dom-kv-table').innerHTML = `
      <tr><td>Active DOM Probe</td><td>${escapeHtml(dom.status || 'DISABLED')}</td></tr>
      <tr><td>HTTP Status</td><td>${escapeHtml(dom.httpStatus ? String(dom.httpStatus) : '-')}</td></tr>
      <tr><td>HTML &lt;title&gt;</td><td>${escapeHtml(dom.pageTitle || (dom.status === 'DISABLED' ? 'Enable "Active DOM Lure Probe" above to inspect landing page title & forms' : 'Unavailable'))}</td></tr>
      <tr><td>Password Input</td><td>${dom.status === 'OK' ? (dom.hasPasswordInput ? '⚠ YES (Credential Form)' : 'No') : '-'}</td></tr>
      <tr><td>OTP / Card / Seed Input</td><td>${dom.status === 'OK' ? (dom.hasOtpOrCardInput ? '⚠ YES' : 'No') : '-'}</td></tr>
      <tr><td>External Form Action</td><td>${dom.externalFormActions && dom.externalFormActions.length ? escapeHtml(dom.externalFormActions.join(', ')) : (dom.status === 'OK' ? 'None' : '-')}</td></tr>
      <tr><td>HSTS / CSP / XFO</td><td>${dom.securityHeaders ? escapeHtml(`HSTS:${dom.securityHeaders.hsts ? '✓' : '✗'} | CSP:${dom.securityHeaders.csp ? '✓' : '✗'} | XFO:${dom.securityHeaders.xFrameOptions ? '✓' : '✗'}`) : '-'}</td></tr>
    `;

    // Tab 5: Homoglyph, Entropy & Brand DNA
    const homo = data.homographDetails || {};
    const ent = data.entropyAnalysis || {};
    const brand = data.brandImpersonation || {};

    document.getElementById('homo-kv-table').innerHTML = `
      <tr><td>ASCII / Punycode Host</td><td>${escapeHtml(homo.asciiHostname || data.domain || '-')}</td></tr>
      <tr><td>Decoded Unicode Host</td><td>${escapeHtml(homo.unicodeHostname || data.domain || '-')}</td></tr>
      <tr><td>Visual Skeleton</td><td>${escapeHtml(homo.asciiSkeletonL || '-')}</td></tr>
      <tr><td>Mixed Script Label</td><td>${homo.hasMixedScriptLabel ? '⚠ YES (Deceptive Mixed Scripts)' : 'No'}</td></tr>
      <tr><td>Invisible / Zero-Width</td><td>${homo.hasInvisibleChars ? '⚠ YES (Hidden Characters)' : 'No'}</td></tr>
      <tr><td>Non-ASCII Glyphs Found</td><td>${(homo.findings || []).length}</td></tr>
    `;

    const glyphBox = document.getElementById('homograph-glyph-table');
    if (homo.findings && homo.findings.length > 0) {
      glyphBox.innerHTML = `<table class="pf-kv-table" style="margin-top:10px;"><thead><tr><th style="text-align:left;padding:6px;">Char</th><th style="text-align:left;padding:6px;">Codepoint</th><th style="text-align:left;padding:6px;">Script</th><th style="text-align:left;padding:6px;">Mimics</th></tr></thead><tbody>${homo.findings.map(f => `<tr><td><code>${escapeHtml(f.char)}</code></td><td>${escapeHtml(f.codePoint)}</td><td>${escapeHtml(f.script)}</td><td><code>${escapeHtml(f.looksLike)}</code></td></tr>`).join('')}</tbody></table>`;
    } else {
      glyphBox.innerHTML = '<div style="font-size:0.8rem;color:var(--text-muted);margin-top:10px;">All hostname characters are standard ASCII.</div>';
    }

    const closest = Array.isArray(brand.closestBrands) ? brand.closestBrands : [];
    document.getElementById('entropy-kv-table').innerHTML = `
      <tr><td>SLD Shannon Entropy</td><td>${ent.sldEntropy ?? '-'} bits ${ent.isDgaSuspected ? '(⚠ DGA ANOMALY)' : '(Normal)'}</td></tr>
      <tr><td>Subdomain Entropy</td><td>${ent.subEntropy ?? '-'} bits</td></tr>
      <tr><td>Vowel Ratio</td><td>${ent.vowelRatio ?? '-'}</td></tr>
      <tr><td>Digit-Letter Switches</td><td>${ent.digitLetterSwitches ?? '-'}</td></tr>
      <tr><td>Max Consonant Run</td><td>${ent.maxConsonantCluster ?? '-'}</td></tr>
      <tr><td>Closest Brand Matches</td><td>${closest.length ? escapeHtml(closest.map(c => `${c.brand} (${c.similarity}% / d=${c.dist})`).join(' | ')) : 'No near-brand similarity'}</td></tr>
    `;

    // Tab 6: AI Briefing + Terminal
    const ai = data.aiAnalysis || {};
    document.getElementById('ai-briefing-box').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
        <strong style="color:var(--primary);font-size:0.95rem;">🧠 Cyber-Forensic AI Tactical Briefing (${escapeHtml(ai.model || 'deterministic-v4')})</strong>
        <span class="pf-sev-badge sev-INFO">${escapeHtml(ai.attackClassification || 'Forensic Triage')}</span>
      </div>
      <p style="margin:0 0 8px 0;font-size:0.88rem;color:var(--text-heading);line-height:1.55;">${escapeHtml(ai.reasoning || 'Forensic evaluation completed.')}</p>
      <div style="font-size:0.82rem;color:var(--text-body);background:var(--surface-card);border:1px solid var(--border-color);padding:10px 12px;border-radius:8px;">
        <strong>Police / SOC Action Guidance:</strong> ${escapeHtml(ai.policeGuidance || (data.verdict && data.verdict.action) || '')}
      </div>
    `;

    // Populate clean real telemetry terminal
    if (terminalBox) {
      terminalBox.innerHTML = '';
      logTerm(`Initialized Case ${data.investigationId} targeting ${data.originalUrl}`, 'sys');
      logTerm(`SSRF Guard & DNS Check: ${dns.status || 'OK'} | Registrable Root: ${data.registrableDomain}`, 'ok');
      if (hops > 0) logTerm(`Unrolled ${hops} HTTP redirect hop(s) -> ${data.finalUrl}`, 'warn');
      if (homo.isSuspiciousHomograph) logTerm(`ALERT: Homograph/Punycode spoofing detected -> ${homo.unicodeHostname}`, 'err');
      if (brand.impersonatedBrand) logTerm(`ALERT: Brand impersonation detected targeting ${brand.impersonatedBrand.brand} (${brand.attackType})`, 'err');
      if (rdap.status === 'OK') logTerm(`RDAP Registry: Created ${rdap.createdAt} (${rdap.domainAgeDays} days old) | Registrar: ${rdap.registrar || 'Redacted'}`, rdap.domainAgeDays <= 14 ? 'err' : 'ok');
      if (tls.status === 'OK') logTerm(`TLS Certificate: ${tls.issuer} | Valid=${tls.authorized} | Age=${tls.certAgeDays}d | SANs=${tls.sanCount}`, tls.authorized ? 'ok' : 'err');
      logTerm(`AI / Forensic Classification: ${ai.attackClassification || 'Done'} | Final Risk Score: ${score}/100`, score >= 70 ? 'err' : (score >= 22 ? 'warn' : 'ok'));
    }

    // Save to ephemeral session history
    saveSessionCase(data);
  }

  function saveSessionCase(data) {
    if (!data || !data.originalUrl) return;
    sessionCases = sessionCases.filter(c => c.finalUrl !== data.finalUrl);
    sessionCases.unshift({
      investigationId: data.investigationId,
      originalUrl: data.originalUrl,
      finalUrl: data.finalUrl,
      domain: data.domain,
      riskScore: data.riskScore,
      verdict: data.verdict,
      data
    });
    if (sessionCases.length > 8) sessionCases = sessionCases.slice(0, 8);
    try {
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify(sessionCases));
    } catch (e) {}
    renderSessionHistory();
  }

  function renderSessionHistory() {
    const strip = document.getElementById('history-strip');
    const list = document.getElementById('history-list');
    const countEl = document.getElementById('agency-case-count');
    if (countEl) countEl.textContent = String(sessionCases.length);
    if (!strip || !list) return;
    if (sessionCases.length === 0) {
      strip.style.display = 'none';
      return;
    }
    strip.style.display = 'block';
    list.innerHTML = sessionCases.map((c, idx) => {
      const color = c.riskScore >= 75 ? '#ef4444' : c.riskScore >= 45 ? '#ea580c' : c.riskScore >= 22 ? '#f59e0b' : '#10b981';
      return `<button type="button" class="pf-history-pill" data-case-idx="${idx}"><span style="width:8px;height:8px;border-radius:50%;background:${color};"></span><span>${escapeHtml(c.domain || c.finalUrl)}</span><strong>${c.riskScore}</strong></button>`;
    }).join('');
    list.querySelectorAll('.pf-history-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = sessionCases[Number(btn.dataset.caseIdx)];
        if (item && item.data) {
          urlInput.value = item.originalUrl;
          updatePreflight();
          renderDossier(item.data);
          resultsDeck.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });
  }

  document.getElementById('wipe-history-btn')?.addEventListener('click', () => {
    sessionCases = [];
    try { sessionStorage.removeItem(HISTORY_KEY); } catch (e) {}
    renderSessionHistory();
    notify('Session case history wiped from browser memory', 'default');
  });

  // ---- Primary Scan Execution ----
  if (scanBtn) {
    scanBtn.addEventListener('click', async () => {
      let targetUrl = refangText(urlInput.value);
      if (!targetUrl) {
        notify('Please enter a valid URL or domain to inspect', 'error');
        if (window.PixelCraftAnalytics) window.PixelCraftAnalytics.trackError('Phishing Link Scanner', 'invalid_input');
        return;
      }
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(targetUrl)) {
        targetUrl = 'http://' + targetUrl;
      }
      urlInput.value = targetUrl;
      updatePreflight();

      scanBtn.disabled = true;
      scanBtn.innerHTML = '<span>⏳ Investigating...</span>';
      startPipelineAnimation();

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        const res = await fetch('/api/scan-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: targetUrl,
            mode: scanModeSel ? scanModeSel.value : 'deep',
            activeProbe: activeProbeChk ? activeProbeChk.checked : false,
            aiEnabled: aiAnalystChk ? aiAnalystChk.checked : true
          }),
          signal: controller.signal
        }).finally(() => clearTimeout(timer));
        const raw = await res.text();
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (e) {}
        if (!res.ok) throw new Error(data.error || `Forensic scan failed (HTTP ${res.status})`);

        finishPipelineAnimation(true);
        renderDossier(data);
        resultsDeck.scrollIntoView({ behavior: 'smooth', block: 'start' });

        if (window.PixelCraftAnalytics) {
          window.PixelCraftAnalytics.trackCompletion('Phishing Link Scanner', 'forensic_dossier', 0, {
            risk_score: data.riskScore,
            mode: data.mode
          });
        }
      } catch (err) {
        finishPipelineAnimation(false);
        const msg = (err && err.name === 'AbortError') ? 'Forensic scan timed out. Please retry.' : (err && err.message ? err.message : 'Scan failed');
        notify(`Scan failed: ${msg}`, 'error');
        if (window.PixelCraftAnalytics) {
          window.PixelCraftAnalytics.trackError('Phishing Link Scanner', 'processing_failed');
        }
      } finally {
        scanBtn.disabled = false;
        scanBtn.innerHTML = '<span>🔍 Initiate Forensic Scan</span>';
      }
    });
  }

  // ---- Export & IOC Action Buttons ----
  document.getElementById('btn-copy-defang')?.addEventListener('click', async () => {
    if (!currentReport) return;
    const text = currentReport.defangedUrl || defangUrl(currentReport.finalUrl);
    try {
      await navigator.clipboard.writeText(text);
      notify('Defanged IOC copied safely to clipboard', 'success');
    } catch (e) { notify('Copy failed', 'error'); }
  });

  document.getElementById('btn-copy-brief')?.addEventListener('click', async () => {
    if (!currentReport) return;
    const r = currentReport;
    const md = [
      `# CYBER FORENSIC LINK DOSSIER (${r.investigationId})`,
      `- **Timestamp:** ${r.scannedAt}`,
      `- **Verdict:** ${r.verdict?.label} (Risk Score: ${r.riskScore}/100, Confidence: ${r.confidence}%)`,
      `- **Submitted IOC (Defanged):** \`${defangUrl(r.originalUrl)}\``,
      `- **Resolved Target (Defanged):** \`${r.defangedUrl}\``,
      `- **Registrable Root:** \`${r.registrableDomain}\``,
      `- **Domain Age (RDAP):** ${r.rdapIntel?.domainAgeDays ?? 'Unknown'} days (Created: ${r.rdapIntel?.createdAt || 'N/A'})`,
      `- **TLS Issuer:** ${r.tlsIntel?.issuer || 'N/A'}`,
      `- **AI Assessment:** ${r.aiAnalysis?.reasoning || 'N/A'}`,
      `- **Recommended Action:** ${r.verdict?.action || 'N/A'}`,
      ``,
      `## Key Signals`,
      ...(r.signals || []).map(s => `- [${s.severity}] **${s.title}** (${s.points > 0 ? '+' + s.points : s.points} pts): ${s.detail}`)
    ].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      notify('Police / SOC Markdown brief copied!', 'success');
    } catch (e) { notify('Copy failed', 'error'); }
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    if (!currentReport) return;
    const blob = new Blob([JSON.stringify(currentReport, null, 2)], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${currentReport.investigationId || 'forensic-report'}.json`;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} }, 1500);
  });

  document.getElementById('btn-export-csv')?.addEventListener('click', () => {
    if (!currentReport) return;
    const r = currentReport;
    const rows = [
      ['InvestigationID', 'Timestamp', 'RiskScore', 'Verdict', 'DefangedURL', 'RootDomain', 'DomainAgeDays', 'TLSIssuer', 'Signals'],
      [
        r.investigationId,
        r.scannedAt,
        r.riskScore,
        r.verdict?.label || '',
        r.defangedUrl,
        r.registrableDomain,
        r.rdapIntel?.domainAgeDays ?? '',
        r.tlsIntel?.issuer || '',
        (r.signals || []).map(s => `${s.severity}:${s.title}`).join('; ')
      ]
    ];
    const csv = rows.map(row => row.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${r.investigationId || 'forensic-ioc'}.csv`;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} }, 1500);
  });

  document.getElementById('btn-print-dossier')?.addEventListener('click', () => {
    if (!currentReport) return;
    window.print();
  });

  // ---- Batch SMS / WhatsApp Link Extractor & Triage ----
  function extractUrlsFromMessage(text) {
    const refanged = String(text || '')
      .replace(/hxxps:\/\//gi, 'https://')
      .replace(/hxxp:\/\//gi, 'http://')
      .replace(/\[\.\]/g, '.')
      .replace(/\(\.\)/g, '.');

    const matches = new Set();
    const urlRx = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
    let m;
    while ((m = urlRx.exec(refanged)) !== null) {
      let cleaned = m[0].replace(/[),.;!?]+$/, '');
      if (!/^https?:\/\//i.test(cleaned)) cleaned = 'http://' + cleaned;
      matches.add(cleaned);
    }

    // Bare suspicious domain patterns like bit.ly/xyz or sbi-kyc.xyz
    const bareDomRx = /\b([a-z0-9-]{2,}\.(?:com|in|co\.in|org|net|xyz|top|click|site|online|info|ly|gd|cc|tk|ml|ga|cf|gq|app|dev|sbi|gov\.in)(?:\/[^\s<>"'`]*)?)/gi;
    while ((m = bareDomRx.exec(refanged)) !== null) {
      const candidate = m[1].replace(/[),.;!?]+$/, '');
      if (![...matches].some(u => u.includes(candidate))) {
        matches.add('http://' + candidate);
      }
    }
    return [...matches].slice(0, 15);
  }

  if (batchExtractBtn) {
    batchExtractBtn.addEventListener('click', () => {
      const found = extractUrlsFromMessage(batchText.value);
      if (found.length === 0) {
        notify('No URLs or domains detected in pasted text', 'error');
        return;
      }
      batchText.value = found.join('\n');
      notify(`Extracted ${found.length} unique URL(s) ready for batch scan`, 'success');
    });
  }

  if (batchScanBtn) {
    batchScanBtn.addEventListener('click', async () => {
      const urls = extractUrlsFromMessage(batchText.value);
      if (urls.length === 0) {
        notify('Paste an SMS, WhatsApp forward, or list of URLs first', 'error');
        return;
      }
      if (urls.length > 15) {
        notify(`Batch triage supports up to 15 URLs per scan (${urls.length} detected). Scanning the first 15 links.`, 'warn');
        urls.splice(15);
      }

      batchScanBtn.disabled = true;
      batchScanBtn.innerHTML = '⏳ Scanning Queue...';
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 60000);
        const res = await fetch('/api/scan-link/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls, mode: scanModeSel ? scanModeSel.value : 'deep' }),
          signal: controller.signal
        }).finally(() => clearTimeout(timer));
        const raw = await res.text();
        let payload = {};
        try { payload = raw ? JSON.parse(raw) : {}; } catch (e) {}
        if (!res.ok) throw new Error(payload.error || `Batch scan failed (HTTP ${res.status})`);

        batchResultsCache = (payload.results || []).sort((a, b) => (b.riskScore || 0) - (a.riskScore || 0));
        batchResultsWrap.innerHTML = `
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 8px;">
            <span class="pf-sev-badge sev-CRITICAL">Critical: ${payload.summary.critical}</span>
            <span class="pf-sev-badge sev-HIGH">High: ${payload.summary.high}</span>
            <span class="pf-sev-badge sev-MEDIUM">Suspicious: ${payload.summary.suspicious}</span>
            <span class="pf-sev-badge sev-TRUST">Safe: ${payload.summary.safe}</span>
          </div>
          <div class="pf-batch-table-wrap">
            <table class="pf-batch-table">
              <thead>
                <tr><th>Score</th><th>Verdict</th><th>Defanged Target</th><th>Brand / Key Signal</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${batchResultsCache.map((r, idx) => {
                  const sev = r.riskScore >= 75 ? 'CRITICAL' : r.riskScore >= 45 ? 'HIGH' : r.riskScore >= 22 ? 'MEDIUM' : 'TRUST';
                  const topSig = r.signals && r.signals[0] ? r.signals[0].title : (r.error || 'Clean');
                  return `<tr>
                    <td><strong style="font-size:0.95rem;">${r.riskScore}</strong></td>
                    <td><span class="pf-sev-badge sev-${sev}">${escapeHtml(r.verdict?.tier || sev)}</span></td>
                    <td style="font-family:'JetBrains Mono',monospace;font-size:0.78rem;word-break:break-all;">${escapeHtml(defangUrl(r.finalUrl || r.originalUrl))}</td>
                    <td style="font-size:0.8rem;">${escapeHtml(topSig)}</td>
                    <td><button type="button" class="pf-action-chip batch-inspect-btn" data-bidx="${idx}">Inspect Dossier →</button></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        `;
        batchResultsWrap.querySelectorAll('.batch-inspect-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const item = batchResultsCache[Number(btn.dataset.bidx)];
            if (item && !item.error) {
              urlInput.value = item.originalUrl;
              updatePreflight();
              renderDossier(item);
              resultsDeck.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          });
        });
      } catch (err) {
        const msg = (err && err.name === 'AbortError') ? 'Batch scan timed out. Try fewer URLs.' : (err && err.message ? err.message : 'Batch scan failed');
        notify(`Batch scan failed: ${msg}`, 'error');
      } finally {
        batchScanBtn.disabled = false;
        batchScanBtn.innerHTML = '⚡ Batch Triage All Links';
      }
    });
  }

  // ---- QR Code ("Quishing") Zero-Click Client-Side Decoder ----
  function decodeQrFile(file) {
    if (!file || typeof window.jsQR !== 'function') {
      notify('QR decoder not ready or invalid image file', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => notify('Could not read uploaded QR image file.', 'error');
    reader.onload = ev => {
      const img = new Image();
      img.onerror = () => notify('Could not decode uploaded image. File may be corrupted or unsupported.', 'error');
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 1000;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = window.jsQR(imageData.data, imageData.width, imageData.height);
        if (!code || !code.data) {
          notify('No QR code matrix detected in image. Try a clearer crop.', 'error');
          return;
        }
        qrPreviewWrap.style.display = 'block';
        qrDecodedText.textContent = code.data;
        const extracted = extractUrlsFromMessage(code.data);
        if (extracted.length > 0) {
          qrScanTargetBtn.dataset.targetUrl = extracted[0];
          qrScanTargetBtn.style.display = 'inline-flex';
          notify('QR decoded locally! Click "Inspect Decoded Link" to scan safely.', 'success');
        } else {
          qrScanTargetBtn.style.display = 'none';
          notify('QR decoded locally (non-URL text payload).', 'default');
        }
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  if (qrDropzone && qrFileInput) {
    qrDropzone.addEventListener('click', () => qrFileInput.click());
    qrFileInput.addEventListener('change', e => {
      if (e.target.files && e.target.files[0]) decodeQrFile(e.target.files[0]);
    });
    qrDropzone.addEventListener('dragover', e => {
      e.preventDefault();
      qrDropzone.classList.add('dragover');
    });
    qrDropzone.addEventListener('dragleave', () => qrDropzone.classList.remove('dragover'));
    qrDropzone.addEventListener('drop', e => {
      e.preventDefault();
      qrDropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) decodeQrFile(e.dataTransfer.files[0]);
    });
  }

  if (qrScanTargetBtn) {
    qrScanTargetBtn.addEventListener('click', () => {
      const target = qrScanTargetBtn.dataset.targetUrl;
      if (!target) return;
      document.querySelector('.pf-mode-tab[data-mode-tab="single"]')?.click();
      urlInput.value = target;
      updatePreflight();
      scanBtn.click();
    });
  }

  // Initial state
  updatePreflight();
  renderSessionHistory();
})();
