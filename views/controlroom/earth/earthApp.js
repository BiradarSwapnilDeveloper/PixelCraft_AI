/**
 * PixelCraft AI — 3D Live Earth Command Globe Application Controller
 * 100% Real-Time Telemetry + Cross-Window BroadcastChannel Sync + Zero Fake Data
 */
(function () {
  const E = window.EarthEphemeris;
  const TOOLS = (window.PixelCraftToolRegistry && window.PixelCraftToolRegistry.TOOLS) || [];
  const TOOL_BY_ID = (window.PixelCraftToolRegistry && window.PixelCraftToolRegistry.BY_ID) || {};
  const esc = window.EarthTelemetryLayer.esc;
  const fmtDur = window.EarthTelemetryLayer.fmtDur;
  const isoToFlag = window.EarthTelemetryLayer.isoToFlag;

  const state = {
    range: 'live',
    segment: 'all',
    toolId: 'all',
    privacyBlur: false,
    autoSnapThreat: false,
    autoTour: false,
    dvrOpen: false,
    dvrPlaying: false,
    dvrSpeed: 5,
    dvrBucket: 287,
    replayData: null,
    snapshot: { points: [], traps: [], coolingEmbers: [], localSessions: [], countries: [], stats: {} },
    ticker: [],
    csrfToken: '',
    locked: false,
    sse: null,
    tourTimer: null,
    tourIndex: 0
  };

  // Cross-window sync with main Control Room tab (never touches adminTabNonce!)
  const syncChannel = (typeof BroadcastChannel === 'function')
    ? new BroadcastChannel('pc_cr_earth_sync')
    : null;

  function sendToControlRoom(type, payload = {}) {
    if (syncChannel) {
      try { syncChannel.postMessage(Object.assign({ type, ts: Date.now() }, payload)); } catch (_) {}
    }
    if (window.opener && !window.opener.closed) {
      try { window.opener.focus(); } catch (_) {}
    }
  }

  function showToast(msg, duration = 2600) {
    const el = document.getElementById('earth-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('open');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('open'), duration);
  }

  function maskStr(str, kind = 'ip') {
    if (!str) return '-';
    if (!state.privacyBlur) return str;
    if (kind === 'email') return '•••@•••';
    return '•••.•••.•••.•••';
  }

  function setLocked(locked, reason = '') {
    state.locked = locked;
    const ov = document.getElementById('earth-lock-overlay');
    const rEl = document.getElementById('earth-lock-reason');
    if (rEl && reason) rEl.textContent = reason;
    if (ov) {
      ov.classList.toggle('open', locked);
      ov.setAttribute('aria-hidden', locked ? 'false' : 'true');
    }
    if (locked) {
      disconnectSse();
    } else {
      connectSse();
      loadSnapshot();
    }
  }

  async function verifyCompanionAuth() {
    try {
      const res = await fetch('/api/admin/status?companion=1', { credentials: 'same-origin' });
      const data = await res.json();
      if (!data.authenticated) {
        window.location.href = '/controlroommanage';
        return false;
      }
      if (data.deskLocked || data.panicFrozen) {
        setLocked(true, data.panicFrozen
          ? 'Emergency Panic Freeze is active. Resolve inside the Control Room.'
          : 'Control Room desk is locked. Unlock it to resume 3D Live Earth.');
        return false;
      }
      if (state.locked) setLocked(false);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function fetchCsrf() {
    try {
      const res = await fetch('/api/admin/csrf-token', { credentials: 'same-origin' });
      const d = await res.json();
      if (d && d.csrfToken) state.csrfToken = d.csrfToken;
    } catch (_) {}
  }

  if (syncChannel) {
    syncChannel.addEventListener('message', (ev) => {
      const m = ev && ev.data;
      if (!m || !m.type) return;
      if (m.type === 'CR_LOCKED') setLocked(true, m.reason || 'Control Room desk locked.');
      else if (m.type === 'CR_PANIC') setLocked(true, 'Panic Freeze activated.');
      else if (m.type === 'CR_LOGOUT') { disconnectSse(); window.location.href = '/controlroommanage'; }
      else if (m.type === 'CR_UNLOCKED') verifyCompanionAuth();
      else if (m.type === 'CR_FLY_TO' && Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lon))) {
        engine.flyTo(Number(m.lat), Number(m.lon), engine.R * 1.45, 1300, 16);
        showToast(m.label ? `Focused: ${m.label}` : 'Focused on visitor coordinates');
      }
    });
  }

  // Initialize Sound, Engine & Telemetry Layer
  const audio = window.EarthAudioFx.create();
  const host = document.getElementById('earth-canvas-host');
  const overlayEl = document.getElementById('earth-overlay');
  const svgEl = document.getElementById('earth-svg-overlay');
  const popupEl = document.getElementById('earth-popup');

  let telemetry = null;
  let engine = null;
  engine = window.EarthEngine.create(host, {
    onAstronomyUpdate: (ephem) => {
      if (engine) updateReticle(ephem);
    },
    onCloudMeta: (info) => {
      const el = document.getElementById('cloud-status-note');
      if (!el) return;
      el.textContent = info.isFallback
        ? 'Fallback: Bundled Static Cloud Texture (live feed unreachable)'
        : `${info.source}\nUpdated: ${info.capturedAt || 'UTC'}`;
    },
    onFlyStart: (angDist) => {
      if (angDist > 25) audio.playWhoosh();
    },
    onUserInterrupt: () => {
      if (state.autoTour) setAutoTour(false);
    },
    onContextLost: (lost) => {
      showToast(lost ? 'WebGL GPU context lost — recovering...' : 'WebGL restored', 3500);
    },
    onFrame: (nowMs, dt, info) => {
      if (telemetry) telemetry.updateOverlay(nowMs, dt, info);
      if (nowMs - (updateReticle._last || 0) > 250) {
        updateReticle._last = nowMs;
        updateReticle(info.ephem);
      }
    },
    onClick: async (cx, cy) => {
      closePopovers();
      const hit = engine.screenToEarth(cx, cy);
      if (!hit) {
        closePopup();
        return;
      }
      const countryName = telemetry.findCountryAt(hit.lat, hit.lon);
      if (countryName) {
        openCountryBriefingByName(countryName, hit.lat, hit.lon);
      } else {
        closePopup();
      }
    }
  });

  telemetry = window.EarthTelemetryLayer.create(engine, overlayEl, svgEl, {
    getPopupEl: () => popupEl,
    onSelectPin: (sel) => {
      audio.playChime();
      openPinPopup(sel);
    }
  });
  updateReticle(engine.getEphem());

  // Populate dynamic tool filter dropdown (all 16 tools from registry!)
  const toolSelect = document.getElementById('filter-tool');
  if (toolSelect) {
    TOOLS.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.toolId;
      opt.textContent = `${t.icon || '🔧'} ${t.name}`;
      toolSelect.appendChild(opt);
    });
  }

  // Live clocks (UTC & IST) + Astronomical Reticle
  function tickClocks() {
    const d = (state.dvrOpen && engine.state.simTimeMs !== null) ? new Date(engine.state.simTimeMs) : new Date();
    const utc = d.toISOString().slice(11, 19);
    let ist = '';
    try {
      ist = d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
    } catch (_) { ist = utc; }
    const el = document.getElementById('hud-clocks');
    if (el) el.textContent = `UTC ${utc}  •  IST ${ist}`;
  }
  setInterval(tickClocks, 1000);
  tickClocks();

  function updateReticle(ephem) {
    if (!engine) return;
    const altKm = engine.getAltitudeKm();
    const latStr = `${Math.abs(engine.camState.lat).toFixed(2)}°${engine.camState.lat >= 0 ? 'N' : 'S'}`;
    const lonStr = `${Math.abs(engine.camState.lon).toFixed(2)}°${engine.camState.lon >= 0 ? 'E' : 'W'}`;
    const l1 = document.getElementById('reticle-line1');
    const l2 = document.getElementById('reticle-line2');
    if (l1) l1.innerHTML = `ALT ${esc(altKm.toLocaleString())} km<span class="sep">&bull;</span>LAT ${esc(latStr)}<span class="sep">&bull;</span>LON ${esc(lonStr)}`;
    if (l2 && ephem) {
      const sunLon = `${Math.abs(ephem.sun.subsolarLon).toFixed(0)}°${ephem.sun.subsolarLon >= 0 ? 'E' : 'W'}`;
      l2.innerHTML = `${esc(ephem.moon.phaseEmoji)} MOON ${esc(ephem.moon.illuminationPct)}%<span class="sep">&bull;</span>SUN ${esc(sunLon)}<span class="sep">&bull;</span>${esc(engine.getFps())} FPS`;
    }
  }

  // Load real-time global snapshot from backend
  async function loadSnapshot() {
    if (state.locked) return;
    try {
      const qs = new URLSearchParams({
        range: state.range,
        segment: state.segment,
        toolId: state.toolId
      });
      const res = await fetch(`/api/admin/earth/snapshot?${qs}`, { credentials: 'same-origin' });
      if (res.status === 401 || res.status === 423) { verifyCompanionAuth(); return; }
      const data = await res.json();
      if (!data || !data.success) return;
      state.snapshot = data;
      telemetry.setSnapshot(data);
      updateHudStats();
    } catch (_) {}
  }

  function updateHudStats() {
    const st = state.snapshot.stats || {};
    const liveBadge = document.getElementById('hud-live-badge');
    const liveText = document.getElementById('hud-live-text');
    if (state.dvrOpen && engine.state.simTimeMs !== null) {
      liveBadge.classList.add('is-replay');
      liveText.textContent = 'REPLAY MODE';
    } else {
      liveBadge.classList.remove('is-replay');
      const total = Number(st.total || 0);
      liveText.textContent = state.range === 'live'
        ? (total > 0 ? `${total} LIVE` : '0 LIVE • LISTENING')
        : `${total} (${state.range.toUpperCase()})`;
    }

    const tools = Number(st.tools || 0);
    const web = Number(st.website || 0);
    const sum = Math.max(1, tools + web);
    document.getElementById('stat-tools-lbl').textContent = `Tools: ${tools}`;
    document.getElementById('stat-web-lbl').textContent = `Web: ${web}`;
    document.getElementById('stat-threats-lbl').textContent = `Traps: ${st.threats || 0}`;
    document.getElementById('split-bar-tools').style.width = `${(tools / sum) * 100}%`;
    document.getElementById('split-bar-web').style.width = `${(web / sum) * 100}%`;

    // Top 5 Countries Leaderboard
    const lb = document.getElementById('lb-countries');
    const top = (state.snapshot.countries || []).slice(0, 5);
    if (!top.length) {
      lb.innerHTML = `<div class="mono" style="font-size:10.5px; color:var(--dim);">No mapped sessions in this window.</div>`;
    } else {
      lb.innerHTML = top.map(c => `
        <div class="lb-row" data-lb-lat="${c.lat}" data-lb-lon="${c.lon}" data-lb-code="${esc(c.countryCode)}">
          <span>${isoToFlag(c.countryCode)} <strong>${esc(c.country)}</strong></span>
          <span class="mono" style="font-size:10.5px; color:var(--sky);">${c.count}${c.threats ? ` <span style="color:var(--red);">(${c.threats}!)</span>` : ''}</span>
        </div>
      `).join('');
      lb.querySelectorAll('[data-lb-lat]').forEach(row => {
        row.onclick = () => {
          engine.flyTo(Number(row.dataset.lbLat), Number(row.dataset.lbLon), engine.R * 1.9, 1300);
        };
      });
    }

    // Honest Local / Private Sessions Badge (never falsely pinned!)
    const locals = state.snapshot.localSessions || [];
    const wrap = document.getElementById('reticle-local-wrap');
    const panel = document.getElementById('local-sessions-panel');
    const list = document.getElementById('local-sessions-list');
    if (locals.length > 0) {
      wrap.innerHTML = `<span class="reticle-local-chip" id="local-chip-open">🏠 ${locals.length} Local / Private Session${locals.length > 1 ? 's' : ''}</span>`;
      const chip = document.getElementById('local-chip-open');
      if (chip) chip.onclick = () => document.getElementById('side-drawer').classList.add('open');
      panel.style.display = 'block';
      list.innerHTML = locals.slice(0, 8).map(l => `<div>• ${esc(l.toolName)} (${esc(l.ipAddress || 'localhost')})</div>`).join('');
    } else {
      wrap.innerHTML = '';
      panel.style.display = 'none';
    }
  }

  // Real-Time SSE Feed (telemetry + security_trap + security_intrusion!)
  function connectSse() {
    disconnectSse();
    if (state.locked) return;
    try {
      const es = new EventSource('/api/admin/live-stream', { withCredentials: true });
      state.sse = es;
      es.addEventListener('telemetry', (e) => {
        try {
          const evt = JSON.parse(e.data);
          telemetry.pushLiveEvent({ geo: evt.geo, isSitePage: evt.isSitePage, kind: 'telemetry' });
          pushTicker({
            title: `${evt.isSitePage ? '🌐' : '🔧'} ${evt.toolName || evt.toolId}`,
            meta: `${maskStr(evt.geo?.city || evt.geo?.country || (evt.ipAddress ? 'Local' : 'Unknown'))} • ${evt.eventType}`,
            cls: evt.isSitePage ? 'is-web' : '',
            lat: evt.geo?.lat, lon: evt.geo?.lon
          });
          if (evt.eventType !== 'heartbeat' && evt.geo?.lat != null) audio.playSonarPing();
          if (state.range === 'live') loadSnapshotDebounced();
        } catch (_) {}
      });
      const onSecurityAlert = (kind, label) => (e) => {
        try {
          const evt = JSON.parse(e.data);
          telemetry.pushLiveEvent({ geo: evt.geo, kind });
          audio.playThreatSiren();
          const sf = document.getElementById('siren-flash');
          if (sf) { sf.classList.add('alert'); setTimeout(() => sf.classList.remove('alert'), 2600); }
          pushTicker({
            title: `🚨 ${label}`,
            meta: `${maskStr(evt.maskedIp || evt.ipAddress)} • ${evt.location || evt.geo?.label || 'Unknown'}`,
            cls: 'is-trap',
            lat: evt.geo?.lat, lon: evt.geo?.lon
          });
          showToast(`🚨 ${label}: ${evt.geo?.city || evt.maskedIp || 'Alert'}`, 4500);
          if (state.autoSnapThreat && evt.geo?.lat != null && evt.geo?.lon != null) {
            engine.flyTo(evt.geo.lat, evt.geo.lon, engine.R * 1.45, 1100, 18);
          }
          loadSnapshotDebounced();
        } catch (_) {}
      };
      es.addEventListener('security_trap', onSecurityAlert('trap', 'Honeytoken Triggered'));
      es.addEventListener('security_intrusion', onSecurityAlert('intrusion', 'Failed Admin Login'));
      es.onerror = () => {};
    } catch (_) {}
  }

  function disconnectSse() {
    if (state.sse) {
      try { state.sse.close(); } catch (_) {}
      state.sse = null;
    }
  }

  let snapTimer = null;
  function loadSnapshotDebounced() {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(loadSnapshot, 1200);
  }

  function pushTicker(entry) {
    state.ticker.unshift(entry);
    if (state.ticker.length > 20) state.ticker.pop();
    const box = document.getElementById('sse-ticker');
    if (!box) return;
    box.innerHTML = state.ticker.map((t, i) => `
      <div class="ticker-item ${esc(t.cls)}" data-tk-idx="${i}">
        <div>${esc(t.title)}</div>
        <div class="ticker-meta">${esc(t.meta)}</div>
      </div>
    `).join('');
    box.querySelectorAll('[data-tk-idx]').forEach(el => {
      el.onclick = () => {
        const it = state.ticker[Number(el.dataset.tkIdx)];
        if (it && it.lat != null && it.lon != null) {
          engine.flyTo(it.lat, it.lon, engine.R * 1.45, 1200);
        }
      };
    });
  }

  // Real-Time ISS Position Polling (every 12s, zero fake!)
  async function refreshIss() {
    if (state.locked || !engine.state.issVisible) return;
    try {
      const res = await fetch('/api/admin/earth/iss', { credentials: 'same-origin' });
      const data = await res.json();
      if (data && data.available) telemetry.setIssData(data);
    } catch (_) {}
  }
  setInterval(refreshIss, 12000);
  refreshIss();

  // Holographic Anchored Pop-Up Renderers (Visitor / Trap / Country)
  function closePopup() {
    popupEl.classList.remove('open', 'behind-horizon');
    telemetry.clearSelection();
  }

  function openPinPopup(sel) {
    const d = sel.data || {};
    const isTrap = sel.kind === 'trap';
    const solar = E.getLocalSolarStatus(d.lat, d.lon, d.timezone, engine.state.simTimeMs ? new Date(engine.state.simTimeMs) : new Date(), engine.getEphem());
    const flag = isoToFlag(d.countryCode);

    if (isTrap) {
      popupEl.innerHTML = `
        <div class="popup-head">
          <div>
            <div class="popup-title" style="color:var(--red);">🚨 Honeytoken Trigger</div>
            <div class="popup-sub">${flag} ${esc([d.city, d.region, d.country].filter(Boolean).join(', ') || d.locationLabel)}</div>
          </div>
          <button type="button" class="popup-close" id="pop-close-btn">&times;</button>
        </div>
        <div class="popup-clock mono">
          <span>${esc(solar.icon)} ${esc(solar.timeStr)}</span>
          <span style="color:var(--red);">${d.legalHold ? 'LEGAL HOLD' : 'TRAPPED'}</span>
        </div>
        <div class="popup-grid">
          <div class="popup-kv"><div class="popup-k">Attacker IP</div><div class="popup-v mono priv-sensitive">${esc(d.ipAddress || '-')}</div></div>
          <div class="popup-kv"><div class="popup-k">ISP</div><div class="popup-v">${esc(d.isp || 'Unknown')}</div></div>
          <div class="popup-kv" style="grid-column:span 2;"><div class="popup-k">Endpoint</div><div class="popup-v mono">${esc(d.method || 'GET')} ${esc(d.endpoint || '')}</div></div>
        </div>
        <div class="popup-actions">
          <button type="button" class="pop-act-btn" id="pop-trace-guest">🕵 Trace IP</button>
          <button type="button" class="pop-act-btn" id="pop-focus-sec">🛡 Open Security</button>
        </div>
      `;
      popupEl.classList.add('open');
      popupEl.querySelector('#pop-close-btn').onclick = closePopup;
      popupEl.querySelector('#pop-trace-guest').onclick = () => {
        sendToControlRoom('EARTH_TRACE_GUEST', { ipAddress: d.ipAddress });
        showToast('Opened IP Tracer in Control Room');
      };
      popupEl.querySelector('#pop-focus-sec').onclick = () => {
        sendToControlRoom('EARTH_OPEN_VIEW', { view: 'honeytokens' });
        showToast('Opened Defense & Legal Holds in Control Room');
      };
      telemetry.setSelected(sel);
      return;
    }

    const toolMeta = TOOL_BY_ID[d.toolId] || {};
    const statusColor = d.isIdle ? 'var(--gold)' : 'var(--teal)';
    popupEl.innerHTML = `
      <div class="popup-head">
        <div>
          <div class="popup-title">${flag} <span class="priv-sensitive">${esc(d.userName || 'Guest')}</span></div>
          <div class="popup-sub">${esc([d.city, d.region, d.country].filter(Boolean).join(', ') || d.locationLabel)}</div>
        </div>
        <button type="button" class="popup-close" id="pop-close-btn">&times;</button>
      </div>
      <div class="popup-clock mono">
        <span>${esc(solar.icon)} ${esc(solar.timeStr)} &bull; ${esc(solar.period)}</span>
        <span style="color:${statusColor};">${d.isIdle ? 'IDLE' : 'ACTIVE'}</span>
      </div>
      <div class="popup-grid">
        <div class="popup-kv"><div class="popup-k">Active Tool</div><div class="popup-v">${esc(toolMeta.icon || '')} ${esc(d.toolName || d.toolId)}</div></div>
        <div class="popup-kv"><div class="popup-k">Watch Time</div><div class="popup-v mono">${esc(fmtDur(d.activeSeconds))}</div></div>
        <div class="popup-kv"><div class="popup-k">IP (${esc(d.geoPrecision || 'geo')})</div><div class="popup-v mono priv-sensitive">${esc(d.ipAddress || (d.ipMasked ? 'Masked' : '-'))}</div></div>
        <div class="popup-kv"><div class="popup-k">ISP</div><div class="popup-v">${esc(d.isp || 'Unknown')}</div></div>
        <div class="popup-kv"><div class="popup-k">Device / OS</div><div class="popup-v">${esc(d.deviceType)} • ${esc(d.os)}</div></div>
        <div class="popup-kv"><div class="popup-k">Browser</div><div class="popup-v">${esc(d.browser)}</div></div>
      </div>
      ${d.hasGeoJump ? `<div class="mono" style="font-size:10px; color:var(--gold); margin-bottom:8px;">⚠️ Multi-city geo jump detected — click Trace Jump!</div>` : ''}
      <div class="popup-actions">
        ${d.userId ? `<button type="button" class="pop-act-btn" id="pop-open-dos">👤 Open Dossier</button>` : `<button type="button" class="pop-act-btn" id="pop-trace-guest">🕵 Trace Guest</button>`}
        ${d.userEmail ? `<button type="button" class="pop-act-btn" id="pop-send-mail">✉️ Send Email</button>` : ''}
        ${(d.userId || (d.forensicIds && d.forensicIds[0])) ? `<button type="button" class="pop-act-btn" id="pop-trace-jump">⇢ Trace Jump</button>` : ''}
        ${d.userId ? `<button type="button" class="pop-act-btn danger" id="pop-kill-sess">⛔ Kill Session</button>` : ''}
      </div>
    `;
    popupEl.classList.add('open');
    popupEl.querySelector('#pop-close-btn').onclick = closePopup;
    const dosBtn = popupEl.querySelector('#pop-open-dos');
    if (dosBtn) dosBtn.onclick = () => { sendToControlRoom('EARTH_OPEN_DOSSIER', { userId: d.userId }); showToast('Opened User Dossier in Control Room'); };
    const trBtn = popupEl.querySelector('#pop-trace-guest');
    if (trBtn) trBtn.onclick = () => { sendToControlRoom('EARTH_TRACE_GUEST', { sessionId: d.sessionId, ipAddress: d.ipAddress }); showToast('Opened Guest Tracer in Control Room'); };
    const mailBtn = popupEl.querySelector('#pop-send-mail');
    if (mailBtn) mailBtn.onclick = () => { sendToControlRoom('EARTH_OPEN_EMAIL', { to: d.userEmail, name: d.userName, userId: d.userId }); showToast('Opened Email Studio in Control Room'); };
    const jumpBtn = popupEl.querySelector('#pop-trace-jump');
    if (jumpBtn) {
      jumpBtn.onclick = async () => {
        const qs = new URLSearchParams({ range: '7d' });
        if (d.userId) qs.set('userId', d.userId);
        else if (d.forensicIds?.[0]) qs.set('forensicId', d.forensicIds[0]);
        const res = await fetch(`/api/admin/earth/jumps?${qs}`, { credentials: 'same-origin' });
        const jd = await res.json();
        if (jd && jd.hops && jd.hops.length >= 2) {
          telemetry.showJumpArcs(jd.hops);
          showToast(`Plotted ${jd.hops.length} real hops (${jd.totalDistanceKm.toLocaleString()} km total)`);
        } else {
          showToast('No multi-city jumps recorded for this session');
        }
      };
    }
    const killBtn = popupEl.querySelector('#pop-kill-sess');
    if (killBtn) {
      killBtn.onclick = async () => {
        if (!confirm(`Force-logout ${d.userName || 'this user'}?`)) return;
        const r = await fetch(`/api/admin/users/${encodeURIComponent(d.userId)}/force-logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-CSRF-Token': state.csrfToken },
          credentials: 'same-origin'
        });
        const out = await r.json().catch(() => ({}));
        if (r.ok) { showToast('Session terminated'); closePopup(); loadSnapshot(); }
        else showToast(out.error || 'Failed to kill session');
      };
    }
    telemetry.setSelected(sel);
  }

  // Country click briefing pop-up (matches real snapshot or loads deep briefing by ISO code!)
  async function openCountryBriefingByName(countryName, lat, lon) {
    const match = (state.snapshot.countries || []).find(c =>
      c.country && c.country.toLowerCase() === countryName.toLowerCase()
    );
    const solar = E.getLocalSolarStatus(lat, lon, '', engine.state.simTimeMs ? new Date(engine.state.simTimeMs) : new Date(), engine.getEphem());
    if (!match) {
      popupEl.innerHTML = `
        <div class="popup-head">
          <div>
            <div class="popup-title">${esc(countryName)}</div>
            <div class="popup-sub">No active sessions in current filter</div>
          </div>
          <button type="button" class="popup-close" id="pop-close-btn">&times;</button>
        </div>
        <div class="popup-clock mono">
          <span>${esc(solar.icon)} ${esc(solar.timeStr)} &bull; ${esc(solar.period)}</span>
          <span style="color:var(--muted);">0 LIVE</span>
        </div>
      `;
      popupEl.classList.add('open');
      popupEl.querySelector('#pop-close-btn').onclick = closePopup;
      telemetry.setSelected({ kind: 'country', data: { id: 'c_' + countryName }, lat, lon });
      return;
    }

    let briefing = null;
    try {
      const r = await fetch(`/api/admin/earth/country/${encodeURIComponent(match.countryCode)}?range=${state.range === 'live' ? '24h' : state.range}`, { credentials: 'same-origin' });
      const d = await r.json();
      if (d && d.success) briefing = d;
    } catch (_) {}

    const flag = isoToFlag(match.countryCode);
    const citiesHtml = (briefing && briefing.topCities && briefing.topCities.length)
      ? briefing.topCities.slice(0, 3).map(ct => `<button type="button" class="pop-act-btn" data-fly-lat="${ct.lat}" data-fly-lon="${ct.lon}">${esc(ct.city)} (${ct.count})</button>`).join('')
      : '';

    popupEl.innerHTML = `
      <div class="popup-head">
        <div>
          <div class="popup-title">${flag} ${esc(match.country)}</div>
          <div class="popup-sub">${esc(briefing ? `${briefing.liveCount} live now • ${briefing.totalSessions} sessions` : `${match.count} sessions`)}</div>
        </div>
        <button type="button" class="popup-close" id="pop-close-btn">&times;</button>
      </div>
      <div class="popup-clock mono">
        <span>${esc(solar.icon)} ${esc(solar.timeStr)} &bull; ${esc(solar.period)}</span>
        <span style="color:var(--teal);">${esc(match.topToolName || 'Browsing')}</span>
      </div>
      <div class="popup-grid">
        <div class="popup-kv"><div class="popup-k">Tools</div><div class="popup-v mono">${esc(briefing ? briefing.tools : match.tools)}</div></div>
        <div class="popup-kv"><div class="popup-k">Website</div><div class="popup-v mono">${esc(briefing ? briefing.website : match.website)}</div></div>
        <div class="popup-kv"><div class="popup-k">Watch Time</div><div class="popup-v mono">${esc(fmtDur(briefing ? briefing.activeSeconds : match.activeSeconds))}</div></div>
        <div class="popup-kv"><div class="popup-k">Threats</div><div class="popup-v mono" style="color:${match.threats ? 'var(--red)' : 'var(--text)'};">${esc(briefing ? briefing.threatsCount : match.threats)}</div></div>
      </div>
      ${citiesHtml ? `<div class="popup-actions">${citiesHtml}</div>` : ''}
    `;
    popupEl.classList.add('open');
    popupEl.querySelector('#pop-close-btn').onclick = closePopup;
    popupEl.querySelectorAll('[data-fly-lat]').forEach(btn => {
      btn.onclick = () => {
        const lt = Number(btn.dataset.flyLat), ln = Number(btn.dataset.flyLon);
        if (Number.isFinite(lt) && Number.isFinite(ln)) engine.flyTo(lt, ln, engine.R * 1.22, 1200);
      };
    });
    telemetry.setSelected({ kind: 'country', data: { id: 'c_' + match.countryCode }, lat, lon });
  }

  // 24H DVR Replay Scrubber (Real Events + Real Synced Sun/Moon Terminator!)
  async function openDvr() {
    const drawer = document.getElementById('dvr-drawer');
    state.dvrOpen = !state.dvrOpen;
    drawer.classList.toggle('open', state.dvrOpen);
    document.getElementById('btn-dvr-toggle').classList.toggle('active', state.dvrOpen);
    if (!state.dvrOpen) {
      snapDvrToLive();
      return;
    }
    try {
      const res = await fetch('/api/admin/earth/replay?bucket=5', { credentials: 'same-origin' });
      const data = await res.json();
      if (data && data.success) {
        state.replayData = data;
        const sl = document.getElementById('dvr-slider');
        sl.max = Math.max(1, data.totalBuckets - 1);
        sl.value = sl.max;
        state.dvrBucket = Number(sl.value);
        drawDvrSparkline(data);
        applyDvrBucket(state.dvrBucket);
      }
    } catch (_) {}
  }

  function drawDvrSparkline(data) {
    const cvs = document.getElementById('dvr-sparkline');
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    const w = cvs.width, h = cvs.height;
    ctx.clearRect(0, 0, w, h);
    const maxV = Math.max(1, ...data.sparkline);
    const bw = w / data.sparkline.length;
    ctx.fillStyle = 'rgba(45, 212, 191, 0.42)';
    data.sparkline.forEach((v, i) => {
      if (!v) return;
      const bh = Math.max(2, (v / maxV) * (h - 6));
      ctx.fillRect(i * bw, h - bh, Math.max(1.2, bw - 0.5), bh);
    });
    ctx.fillStyle = 'rgba(248, 113, 113, 0.95)';
    (data.trapTicks || []).forEach(tr => {
      ctx.fillRect(tr.b * bw, 0, 2.5, h);
    });
  }

  function applyDvrBucket(bIdx) {
    if (!state.replayData) return;
    state.dvrBucket = bIdx;
    const ts = state.replayData.startMs + bIdx * state.replayData.bucketMinutes * 60000;
    engine.state.simTimeMs = ts;
    const d = new Date(ts);
    document.getElementById('dvr-time-label').textContent = d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true
    }) + ' IST';
    // Show real events active within ±2 buckets around scrubbed timestamp
    const pts = state.replayData.points.filter(p => Math.abs(p.b - bIdx) <= 2);
    const trs = state.replayData.trapTicks.filter(t => Math.abs(t.b - bIdx) <= 3);
    telemetry.setSnapshot({ points: pts, traps: trs, coolingEmbers: [] });
    updateHudStats();
  }

  function snapDvrToLive() {
    state.dvrPlaying = false;
    document.getElementById('dvr-play-btn').textContent = '▶ Play';
    engine.state.simTimeMs = null;
    document.getElementById('dvr-time-label').textContent = 'LIVE';
    loadSnapshot();
  }

  setInterval(() => {
    if (!state.dvrOpen || !state.dvrPlaying || !state.replayData) return;
    const sl = document.getElementById('dvr-slider');
    let next = state.dvrBucket + Math.max(1, Math.round(state.dvrSpeed / 2));
    if (next >= state.replayData.totalBuckets) next = 0;
    sl.value = next;
    applyDvrBucket(next);
  }, 420);

  // Auto-Tour Hotspot Mode (cycles real live/historical cities only — never fake!)
  function setAutoTour(on) {
    state.autoTour = Boolean(on);
    document.getElementById('btn-auto-tour').classList.toggle('active', state.autoTour);
    clearInterval(state.tourTimer);
    if (!state.autoTour) return;
    const stepTour = () => {
      const list = state.snapshot.countries || [];
      if (!list.length) { showToast('No mapped locations to tour yet'); setAutoTour(false); return; }
      const item = list[state.tourIndex % list.length];
      state.tourIndex++;
      engine.flyTo(item.lat, item.lon, engine.R * 1.72, 1600, 14);
      openCountryBriefingByName(item.country, item.lat, item.lon);
    };
    stepTour();
    state.tourTimer = setInterval(stepTour, 5200);
  }

  // Omnisearch (Real backend + instant fly-to)
  const searchInput = document.getElementById('earth-search-input');
  const searchResults = document.getElementById('earth-search-results');
  let searchTimer = null;
  searchInput.oninput = () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (!q) { searchResults.classList.remove('open'); return; }
    searchTimer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/earth/search?q=${encodeURIComponent(q)}`, { credentials: 'same-origin' });
        const data = await res.json();
        const rows = (data && data.results) || [];
        searchResults.innerHTML = rows.length
          ? rows.map((r, i) => `
              <div class="search-row" data-sr-idx="${i}">
                <div>
                  <div class="priv-sensitive">${esc(r.label)}</div>
                  <div class="search-row-sub priv-sensitive">${esc(r.sub)}</div>
                </div>
                <span class="mono" style="font-size:9px; color:var(--sky);">${esc(r.type.toUpperCase())}</span>
              </div>
            `).join('')
          : `<div class="search-row-sub" style="padding:10px;">No real matches found.</div>`;
        searchResults.classList.add('open');
        searchResults.querySelectorAll('[data-sr-idx]').forEach(el => {
          el.onclick = () => {
            const it = rows[Number(el.dataset.srIdx)];
            searchResults.classList.remove('open');
            searchInput.blur();
            if (it.lat != null && it.lon != null) {
              engine.flyTo(it.lat, it.lon, engine.R * 1.32, 1300, 12);
            } else if (it.userId) {
              sendToControlRoom('EARTH_OPEN_DOSSIER', { userId: it.userId });
              showToast('Opened user dossier in Control Room');
            }
          };
        });
      } catch (_) {}
    }, 200);
  };

  // Popover Management
  function closePopovers() {
    document.querySelectorAll('.hud-popover').forEach(p => p.classList.remove('open'));
  }
  function bindPopover(btnId, popId) {
    document.getElementById(btnId).onclick = (e) => {
      e.stopPropagation();
      const pop = document.getElementById(popId);
      const was = pop.classList.contains('open');
      closePopovers();
      if (!was) pop.classList.add('open');
    };
  }
  bindPopover('btn-style-pop', 'pop-style');
  bindPopover('btn-quality-pop', 'pop-quality');
  bindPopover('btn-tools-pop', 'pop-tools');
  bindPopover('btn-layers-pop', 'pop-layers');
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.hud-popover') && !e.target.closest('.hud-search-wrap')) {
      closePopovers();
      searchResults.classList.remove('open');
    }
  });

  // Wire Controls
  document.querySelectorAll('[data-style]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('active', b === btn));
      engine.setStyleMode(Number(btn.dataset.style));
      closePopovers();
    };
  });
  document.querySelectorAll('[data-quality]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('[data-quality]').forEach(b => b.classList.toggle('active', b === btn));
      engine.setQuality(btn.dataset.quality);
      closePopovers();
    };
  });
  document.querySelectorAll('[data-range]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('[data-range]').forEach(b => b.classList.toggle('active', b === btn));
      state.range = btn.dataset.range;
      if (state.dvrOpen) { state.dvrOpen = false; document.getElementById('dvr-drawer').classList.remove('open'); snapDvrToLive(); }
      else loadSnapshot();
    };
  });
  document.getElementById('filter-segment').onchange = (e) => { state.segment = e.target.value; loadSnapshot(); };
  document.getElementById('filter-tool').onchange = (e) => { state.toolId = e.target.value; loadSnapshot(); };
  document.getElementById('chk-auto-snap').onchange = (e) => { state.autoSnapThreat = e.target.checked; };

  document.getElementById('lyr-clouds').onchange = (e) => { engine.state.cloudsVisible = e.target.checked; };
  document.getElementById('lyr-borders').onchange = (e) => { telemetry.setBordersVisible(e.target.checked); };
  document.getElementById('lyr-labels').onchange = (e) => { telemetry.setLabelsVisible(e.target.checked); };
  document.getElementById('lyr-tiles').onchange = (e) => { engine.setTileDetail(e.target.checked); };
  document.getElementById('lyr-threats').onchange = (e) => { telemetry.setThreatArcsVisible(e.target.checked); };
  document.getElementById('lyr-iss').onchange = (e) => { engine.state.issVisible = e.target.checked; telemetry.setIssVisible(e.target.checked); if (e.target.checked) refreshIss(); };
  document.getElementById('lyr-moon-orbit').onchange = (e) => { engine.state.moonOrbitVisible = e.target.checked; };
  document.getElementById('lyr-planets').onchange = (e) => { engine.state.planetsVisible = e.target.checked; };
  document.getElementById('lyr-grid').onchange = (e) => { engine.state.gridVisible = e.target.checked; };

  const audioBtn = document.getElementById('btn-audio-toggle');
  const syncAudioIcon = () => {
    const on = audio.isEnabled();
    audioBtn.textContent = on ? '🔊' : '🔇';
    audioBtn.classList.toggle('active', on);
  };
  syncAudioIcon();
  audioBtn.onclick = () => { audio.toggle(); syncAudioIcon(); showToast(audio.isEnabled() ? 'Sound FX enabled' : 'Sound FX muted'); };

  document.getElementById('btn-privacy-toggle').onclick = (e) => {
    state.privacyBlur = !state.privacyBlur;
    document.body.classList.toggle('privacy-blur', state.privacyBlur);
    telemetry.setPrivacyMode(state.privacyBlur);
    e.currentTarget.classList.toggle('active', state.privacyBlur);
    showToast(state.privacyBlur ? 'Privacy Blur ON' : 'Privacy Blur OFF');
  };

  document.getElementById('btn-snapshot').onclick = () => {
    const url = engine.captureSnapshotPng();
    const a = document.createElement('a');
    a.href = url;
    a.download = `pixelcraft-live-earth-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
    showToast('Saved high-res PNG snapshot');
  };

  document.getElementById('btn-mini-wall').onclick = (e) => {
    const on = document.body.classList.toggle('mini-wall');
    e.currentTarget.classList.toggle('active', on);
  };

  document.getElementById('btn-focus-cr').onclick = () => {
    if (window.opener && !window.opener.closed) window.opener.focus();
    else window.open('/controlroommanage', 'PixelCraftControlRoom');
  };
  document.getElementById('btn-close-earth').onclick = () => window.close();
  document.getElementById('btn-north-reset').onclick = () => engine.resetHeroView();
  document.getElementById('btn-follow-dusk').onclick = (e) => {
    engine.state.followDusk = !engine.state.followDusk;
    e.currentTarget.classList.toggle('active-gold', engine.state.followDusk);
    if (engine.state.followDusk) engine.jumpToTerminator();
  };
  document.getElementById('btn-auto-tour').onclick = () => setAutoTour(!state.autoTour);
  document.getElementById('btn-frame-mode').onclick = (e) => {
    engine.state.frameMode = engine.state.frameMode === 'geo' ? 'space' : 'geo';
    e.currentTarget.textContent = engine.state.frameMode === 'space' ? 'Space Orbit' : 'Geo-Lock';
    e.currentTarget.classList.toggle('active', engine.state.frameMode === 'space');
    showToast(engine.state.frameMode === 'space'
      ? 'Real-Time Space Orbit (23.44° tilt + GMST rotation)'
      : 'Geo-Lock Frame (Earth fixed, sky & Sun drift)');
  };

  document.getElementById('btn-dvr-toggle').onclick = openDvr;
  document.getElementById('dvr-slider').oninput = (e) => applyDvrBucket(Number(e.target.value));
  document.getElementById('dvr-play-btn').onclick = (e) => {
    state.dvrPlaying = !state.dvrPlaying;
    e.currentTarget.textContent = state.dvrPlaying ? '⏸ Pause' : '▶ Play';
  };
  document.getElementById('dvr-speed').onchange = (e) => { state.dvrSpeed = Number(e.target.value); };
  document.getElementById('dvr-live-btn').onclick = snapDvrToLive;

  document.getElementById('side-drawer-tab').onclick = () => document.getElementById('side-drawer').classList.add('open');
  document.getElementById('side-drawer-close').onclick = () => document.getElementById('side-drawer').classList.remove('open');

  document.getElementById('earth-lock-focus-btn').onclick = () => {
    if (window.opener && !window.opener.closed) window.opener.focus();
    else window.open('/controlroommanage', '_blank');
  };
  document.getElementById('earth-lock-recheck-btn').onclick = verifyCompanionAuth;

  // Flight Keyboard Controls (NOTE: Explicitly NO 'H' hide-UI mode per user instruction!)
  window.addEventListener('keydown', (e) => {
    const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if (e.key === 'Escape') {
      closePopovers();
      closePopup();
      searchResults.classList.remove('open');
      if (typing) document.activeElement.blur();
      return;
    }
    if (typing) return;
    engine.keysDown.add(e.code);
    const k = e.key.toLowerCase();
    if (e.key === '/') { e.preventDefault(); searchInput.focus(); }
    else if (k === 'r') engine.resetHeroView();
    else if (k === 't') {
      engine.state.followDusk = true;
      document.getElementById('btn-follow-dusk').classList.add('active-gold');
      engine.jumpToTerminator();
    }
    else if (k === 'd') openDvr();
    else if (k === 'm') { audio.toggle(); syncAudioIcon(); }
    else if (k === 'p') document.getElementById('btn-privacy-toggle').click();
    else if (e.code === 'Space') {
      e.preventDefault();
      if (state.dvrOpen) document.getElementById('dvr-play-btn').click();
      else setAutoTour(!state.autoTour);
    }
  });
  window.addEventListener('keyup', (e) => engine.keysDown.delete(e.code));

  // Boot Sequence
  (async function boot() {
    const ok = await verifyCompanionAuth();
    await fetchCsrf();
    if (ok) {
      connectSse();
      await loadSnapshot();
      try {
        const sp = new URLSearchParams(window.location.search);
        const fLat = parseFloat(sp.get('lat'));
        const fLon = parseFloat(sp.get('lon'));
        const fLabel = sp.get('label') || '';
        if (Number.isFinite(fLat) && Number.isFinite(fLon) && fLat >= -90 && fLat <= 90 && fLon >= -180 && fLon <= 180) {
          setTimeout(() => {
            engine.flyTo(fLat, fLon, engine.R * 1.45, 1400, 16);
            if (fLabel) showToast(`Focused: ${fLabel}`);
          }, 350);
        }
      } catch (_) {}
      setInterval(() => {
        if (!state.locked && !state.dvrOpen && state.range === 'live') loadSnapshot();
      }, 15000);
    }
    // Lightweight session guard heartbeat every 30s
    setInterval(verifyCompanionAuth, 30000);
  })();
})();
