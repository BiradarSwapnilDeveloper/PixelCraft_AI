(function() {
  'use strict';

  const st = {
    subTab: 'leaderboard', // leaderboard | analytics | live | config
    filter: 'all',
    sort: 'returns',
    range: 'all',
    search: '',
    exclude: '',
    consent: 'all',
    page: 1,
    totalPages: 1,
    liveAuto: true,
    liveTimer: null,
    charts: {},
    searchTimer: null,
    excludeTimer: null,
    dayCounts: { today: 0, yesterday: 0, daybefore: 0 },
    consentCounts: { accepted: 0, rejected: 0, pending: 0 },
    listReqId: 0,
    summaryReqId: 0,
    inspected: null
  };

  function cr() {
    return window.PixelCraftControlRoom || {};
  }

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    const rs = s % 60;
    if (m < 60) return rs > 0 ? `${m}m ${rs}s` : `${m}m`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
  }

  function fmtGap(minutes) {
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    if (m <= 0) return 'just now';
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    if (h < 24) return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
  }

  function fmtAgo(dateVal) {
    if (!dateVal) return 'Never';
    const sec = Math.max(0, Math.floor((Date.now() - new Date(dateVal).getTime()) / 1000));
    if (sec < 60) return `${sec}s ago`;
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
    return `${Math.floor(sec / 86400)}d ago`;
  }

  function toast(msg, ok = true) {
    if (cr().toast) cr().toast(msg, ok);
  }

  async function api(url, opts) {
    if (cr().apiJson) return cr().apiJson(url, opts);
    const r = await fetch(url, opts);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }

  function csrfHeaders() {
    return cr().csrfHeaders ? cr().csrfHeaders({ 'Content-Type': 'application/json' }) : { 'Content-Type': 'application/json' };
  }

  function tierBadge(tier, isBot) {
    if (isBot) return '<span class="rv-tier rv-tier-bot">🤖 BOT</span>';
    const t = String(tier || 'New').toLowerCase();
    if (t === 'legend') return '<span class="rv-tier rv-tier-legend">👑 LEGEND</span>';
    if (t === 'vip') return '<span class="rv-tier rv-tier-vip">🔥 VIP</span>';
    if (t === 'frequent') return '<span class="rv-tier rv-tier-frequent">💜 FREQUENT</span>';
    if (t === 'returning') return '<span class="rv-tier rv-tier-returning">🔁 RETURN</span>';
    return '<span class="rv-tier rv-tier-new">🆕 NEW</span>';
  }

  function consentBadge(status) {
    const cs = String(status || 'pending').toLowerCase();
    if (cs === 'accepted') return '<span style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.45);color:#34d399;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;">🟢 Accepted</span>';
    if (cs === 'rejected') return '<span style="background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.45);color:#f87171;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;">🔴 Rejected</span>';
    return '<span style="background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.4);color:#fbbf24;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;">🟡 No Action</span>';
  }

  function destroyCharts() {
    for (const k of Object.keys(st.charts)) {
      try { st.charts[k].destroy(); } catch (e) {}
      delete st.charts[k];
    }
  }

  function makeChart(key, canvasId, cfg) {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    if (st.charts[key]) {
      try { st.charts[key].destroy(); } catch (e) {}
    }
    st.charts[key] = new Chart(canvas.getContext('2d'), cfg);
  }

  function ensureModalEl() {
    let overlay = document.getElementById('rv-modal-overlay');
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'rv-modal-overlay';
    overlay.className = 'rv-modal-overlay';
    overlay.innerHTML = `
      <div class="rv-modal-card">
        <div class="rv-modal-head">
          <div>
            <h3 id="rv-vm-title" style="margin:0; font-size:20px; color:#fff;">Visitor Inspector</h3>
            <div id="rv-vm-sub" class="mono" style="font-size:11.5px; color:var(--accent,#00f2fe); margin-top:4px;">-</div>
            <div id="rv-vm-badges" style="display:flex; gap:6px; flex-wrap:wrap; margin-top:8px;"></div>
          </div>
          <div style="display:flex; gap:8px; align-items:center;">
            <button type="button" class="rv-action-btn" id="rv-vm-watch-btn">☆ Watchlist</button>
            <button type="button" class="rv-action-btn" id="rv-vm-tg-btn" style="border-color:#10b981; color:#10b981;">📲 Telegram</button>
            <button type="button" class="rv-action-btn" id="rv-vm-close-btn" style="font-size:18px; padding:2px 9px;">&times;</button>
          </div>
        </div>
        <div class="rv-modal-body" id="rv-vm-body">Loading...</div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('open'); });
    document.getElementById('rv-vm-close-btn').onclick = () => overlay.classList.remove('open');
    return overlay;
  }

  async function refreshBadge() {
    try {
      const data = await api('/api/admin/visitors/summary?range=all');
      const badge = document.getElementById('rail-returning-badge');
      if (badge && data && data.stats) {
        badge.textContent = String(data.stats.returningVisitors || 0);
      }
    } catch (e) {}
  }

  function renderShell() {
    const stage = document.getElementById('mc-stage');
    if (!stage) return;
    stage.innerHTML = `
      <div class="panel" style="margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <div>
            <h2 style="margin:0; font-size:21px; color:#fff;">🔁 Returning Visitors &amp; Total Monitor</h2>
            <div class="mono" style="font-size:11.5px; color:var(--text-muted,#94a3b8); margin-top:4px;">Track who returns most, scroll depth %, time spent, tools used, live radar &amp; Telegram Map alerts.</div>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn" id="rv-refresh-all">↻ Refresh</button>
            <button type="button" class="btn" id="rv-export-csv">⬇ CSV</button>
            <button type="button" class="btn" id="rv-export-json">⬇ JSON</button>
            <button type="button" class="btn" id="rv-push-digest" style="border-color:#f59e0b; color:#fbbf24;">📲 Telegram Digest</button>
          </div>
        </div>
      </div>

      <div class="rv-subtabs">
        <button type="button" class="rv-subtab-btn ${st.subTab === 'leaderboard' ? 'active' : ''}" data-rvtab="leaderboard">🏆 Returning Leaderboard</button>
        <button type="button" class="rv-subtab-btn ${st.subTab === 'analytics' ? 'active' : ''}" data-rvtab="analytics">📈 Scroll &amp; Return Charts</button>
        <button type="button" class="rv-subtab-btn ${st.subTab === 'live' ? 'active' : ''}" data-rvtab="live">🟢 Live Scroll Radar</button>
        <button type="button" class="rv-subtab-btn ${st.subTab === 'config' ? 'active' : ''}" data-rvtab="config">⚙️ Telegram &amp; Rules</button>
      </div>

      <div id="rv-summary-slot"></div>
      <div id="rv-content-slot"><div class="panel"><div class="mono" style="color:var(--accent,#00f2fe);">Loading returning visitor intelligence...</div></div></div>
    `;

    stage.querySelectorAll('.rv-subtab-btn').forEach(btn => {
      btn.onclick = () => {
        st.subTab = btn.dataset.rvtab;
        renderView();
      };
    });
    document.getElementById('rv-refresh-all').onclick = () => renderView();
    document.getElementById('rv-export-csv').onclick = () => window.open(`/api/admin/visitors/export?format=csv&filter=${encodeURIComponent(st.filter)}`, '_blank');
    document.getElementById('rv-export-json').onclick = () => window.open(`/api/admin/visitors/export?format=json&filter=${encodeURIComponent(st.filter)}`, '_blank');
    document.getElementById('rv-push-digest').onclick = async () => {
      try {
        const res = await api('/api/admin/monitor/send-digest', { method: 'POST', headers: csrfHeaders(), body: '{}' });
        toast(res.message || 'Digest sent to Telegram!', true);
      } catch (e) { toast(e.message || 'Failed to send digest', false); }
    };
  }

  function renderSummaryStrip(stats, dbOffline) {
    const slot = document.getElementById('rv-summary-slot');
    if (!slot) return;
    const s = stats || {};
    if (s.dayCounts) st.dayCounts = s.dayCounts;
    if (s.consentCounts) st.consentCounts = s.consentCounts;
    const badge = document.getElementById('rail-returning-badge');
    if (badge) badge.textContent = String(s.returningVisitors || 0);
    const dt = document.getElementById('rv-day-today');
    const dy = document.getElementById('rv-day-yesterday');
    const dd = document.getElementById('rv-day-daybefore');
    if (dt) dt.textContent = String((st.dayCounts && st.dayCounts.today) || 0);
    if (dy) dy.textContent = String((st.dayCounts && st.dayCounts.yesterday) || 0);
    if (dd) dd.textContent = String((st.dayCounts && st.dayCounts.daybefore) || 0);
    const ca = document.getElementById('rv-cc-accepted');
    const crj = document.getElementById('rv-cc-rejected');
    const cp = document.getElementById('rv-cc-pending');
    if (ca) ca.textContent = String((st.consentCounts && st.consentCounts.accepted) || 0);
    if (crj) crj.textContent = String((st.consentCounts && st.consentCounts.rejected) || 0);
    if (cp) cp.textContent = String((st.consentCounts && st.consentCounts.pending) || 0);

    const warn = dbOffline
      ? `<div class="panel" style="border-color:#f59e0b; color:#fbbf24; margin-bottom:14px; font-size:12.5px;">⚠️ MongoDB is disconnected locally. Data will populate automatically on production Atlas.</div>`
      : '';

    const peak = s.peakReturner
      ? `<div class="rv-peak-banner">
          <div>
            <div class="mono" style="font-size:10.5px; color:#fbbf24; text-transform:uppercase;">🏆 #1 Most Returning Visitor</div>
            <div style="font-size:18px; font-weight:700; color:#fff; margin-top:3px;">${esc(s.peakReturner.displayName)} <span class="mono" style="font-size:11.5px; color:var(--accent,#00f2fe);">(${esc(s.peakReturner.shortCode)})</span></div>
            <div style="font-size:12px; color:#cbd5e1; margin-top:3px;"><b style="color:#10b981;">${s.peakReturner.visitCount} visits (${s.peakReturner.returnCount} returns)</b> • Avg Scroll <b>${s.peakReturner.avgScrollDepthPercent}%</b> • Max ${s.peakReturner.maxScrollDepthPercent}% • ${esc(s.peakReturner.city)}, ${esc(s.peakReturner.country)}</div>
          </div>
          <button type="button" class="btn" id="rv-inspect-peak-btn" style="border-color:#fbbf24; color:#fbbf24;">Inspect #1 Returner →</button>
        </div>`
      : '';

    slot.innerHTML = `${warn}${peak}
      <div class="rv-kpi-grid">
        <div class="rv-kpi" style="border-left-color:#38bdf8;"><div class="rv-kpi-label">Unique Visitors</div><div class="rv-kpi-val">${s.totalVisitors || 0}</div><div class="rv-kpi-sub">${s.newVisitors || 0} new only</div></div>
        <div class="rv-kpi" style="border-left-color:#10b981;"><div class="rv-kpi-label">Returning Visitors</div><div class="rv-kpi-val" style="color:#34d399;">${s.returningVisitors || 0}</div><div class="rv-kpi-sub">${s.totalReturnVisits || 0} total return visits</div></div>
        <div class="rv-kpi" style="border-left-color:#fbbf24;"><div class="rv-kpi-label">Repeat Rate</div><div class="rv-kpi-val" style="color:#fbbf24;">${s.repeatRate || 0}%</div><div class="rv-kpi-sub">${s.vipCount || 0} VIP / high-loyalty</div></div>
        <div class="rv-kpi"><div class="rv-kpi-label">Avg Scroll (Return)</div><div class="rv-kpi-val" style="color:var(--accent,#00f2fe);">${s.avgScrollReturning || 0}%</div><div class="rv-kpi-sub">vs ${s.avgScrollNew || 0}% new visitors</div></div>
        <div class="rv-kpi" style="border-left-color:#a78bfa;"><div class="rv-kpi-label">Avg Active (Return)</div><div class="rv-kpi-val" style="color:#c4b5fd;">${fmtDur(s.avgDurationReturning || 0)}</div><div class="rv-kpi-sub">vs ${fmtDur(s.avgDurationNew || 0)} new</div></div>
        <div class="rv-kpi" style="border-left-color:#f472b6;"><div class="rv-kpi-label">Online / Watchlist</div><div class="rv-kpi-val" style="color:#f472b6;">${s.onlineNow || 0} / ${s.watchlistedCount || 0}</div><div class="rv-kpi-sub">${s.botCount || 0} bots filtered</div></div>
      </div>`;

    const peakBtn = document.getElementById('rv-inspect-peak-btn');
    if (peakBtn && s.peakReturner) {
      peakBtn.onclick = () => openVisitorModal(s.peakReturner._id);
    }
  }

  async function renderLeaderboard() {
    const slot = document.getElementById('rv-content-slot');
    if (!slot) return;
    slot.innerHTML = `
      <div class="panel">
        <div class="rv-chips" style="margin-bottom:10px; align-items:center;">
          <button type="button" class="rv-chip ${st.range === 'today' ? 'active' : ''}" data-rvrange="today">📅 Today (<span id="rv-day-today">${(st.dayCounts && st.dayCounts.today) || 0}</span>)</button>
          <button type="button" class="rv-chip ${st.range === 'yesterday' ? 'active' : ''}" data-rvrange="yesterday">Yesterday (<span id="rv-day-yesterday">${(st.dayCounts && st.dayCounts.yesterday) || 0}</span>)</button>
          <button type="button" class="rv-chip ${st.range === 'daybefore' ? 'active' : ''}" data-rvrange="daybefore">2d Ago (<span id="rv-day-daybefore">${(st.dayCounts && st.dayCounts.daybefore) || 0}</span>)</button>
          <button type="button" class="rv-chip ${st.range === 'all' ? 'active' : ''}" data-rvrange="all">All Time</button>
          <span id="rv-match-count" class="mono" style="margin-left:auto; padding:4px 10px; border-radius:999px; font-size:11.5px; background:rgba(16,185,129,0.14); border:1px solid rgba(16,185,129,0.35); color:#34d399; white-space:nowrap;">— visitors</span>
        </div>
        <div class="rv-chips" style="margin-bottom:10px;">
          <button type="button" class="rv-chip ${st.consent === 'all' ? 'active' : ''}" data-rvconsent="all">🍪 Consent: All</button>
          <button type="button" class="rv-chip ${st.consent === 'accepted' ? 'active' : ''}" data-rvconsent="accepted">🟢 Accepted (<span id="rv-cc-accepted">${(st.consentCounts && st.consentCounts.accepted) || 0}</span>)</button>
          <button type="button" class="rv-chip ${st.consent === 'rejected' ? 'active' : ''}" data-rvconsent="rejected">🔴 Rejected (<span id="rv-cc-rejected">${(st.consentCounts && st.consentCounts.rejected) || 0}</span>)</button>
          <button type="button" class="rv-chip ${st.consent === 'pending' ? 'active' : ''}" data-rvconsent="pending">🟡 No Action (<span id="rv-cc-pending">${(st.consentCounts && st.consentCounts.pending) || 0}</span>)</button>
        </div>
        <div class="rv-toolbar">
          <input type="text" class="input" id="rv-search" placeholder="🔍 Search city/name/IP/tag (e.g. London)..." value="${esc(st.search)}" style="flex:1; min-width:200px; max-width:340px;">
          <input type="text" class="input" id="rv-exclude" placeholder="🚫 Except / Exclude (e.g. Nanded, London)" value="${esc(st.exclude)}" style="flex:1; min-width:190px; max-width:280px; border-color:rgba(248,113,113,0.4);">
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <select class="select" id="rv-range">
              <option value="all" ${st.range === 'all' ? 'selected' : ''}>Range: All Time</option>
              <option value="today" ${st.range === 'today' ? 'selected' : ''}>Today (IST)</option>
              <option value="yesterday" ${st.range === 'yesterday' ? 'selected' : ''}>Yesterday (IST)</option>
              <option value="daybefore" ${st.range === 'daybefore' ? 'selected' : ''}>2d Ago (IST)</option>
              <option value="24h" ${st.range === '24h' ? 'selected' : ''}>Last 24h</option>
              <option value="7d" ${st.range === '7d' ? 'selected' : ''}>Last 7 Days</option>
              <option value="30d" ${st.range === '30d' ? 'selected' : ''}>Last 30 Days</option>
            </select>
            <select class="select" id="rv-sort">
              <option value="returns" ${st.sort === 'returns' ? 'selected' : ''}>Sort: Most Returns</option>
              <option value="latest" ${st.sort === 'latest' ? 'selected' : ''}>Latest Visit</option>
              <option value="scroll" ${st.sort === 'scroll' ? 'selected' : ''}>Highest Scroll %</option>
              <option value="time" ${st.sort === 'time' ? 'selected' : ''}>Longest Time</option>
              <option value="score" ${st.sort === 'score' ? 'selected' : ''}>Engagement Score</option>
              <option value="pages" ${st.sort === 'pages' ? 'selected' : ''}>Most Pages</option>
              <option value="tools" ${st.sort === 'tools' ? 'selected' : ''}>Most Tools</option>
            </select>
          </div>
        </div>
        <div class="rv-chips">
          ${[
            ['all', '👥 All Humans'],
            ['returning', '🔁 Returning Only'],
            ['vip', '🔥 VIP / Frequent'],
            ['watchlisted', '⭐ Watchlisted'],
            ['online', '🟢 Online Now'],
            ['deep_scroll', '📏 Deep Scroll 60%+'],
            ['linked', '🔐 Google Linked'],
            ['new', '🆕 New Only'],
            ['bots', '🤖 Bots / Flagged']
          ].map(([key, label]) => `<button type="button" class="rv-chip ${st.filter === key ? 'active' : ''}" data-rvfilter="${key}">${label}</button>`).join('')}
        </div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Visitor Identity</th>
                <th>Visits / Returns</th>
                <th>Scroll Depth</th>
                <th>Time / Score</th>
                <th>Location / Device</th>
                <th>Last Seen / Gap</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="rv-tbody"><tr><td colspan="8" style="text-align:center; padding:26px; color:var(--text-muted,#94a3b8);">Loading leaderboard...</td></tr></tbody>
          </table>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px; font-size:12px;" class="mono">
          <span id="rv-page-info">-</span>
          <div style="display:flex; gap:8px;">
            <button type="button" class="rv-action-btn" id="rv-prev">← Prev</button>
            <button type="button" class="rv-action-btn" id="rv-next">Next →</button>
          </div>
        </div>
      </div>
    `;

    slot.querySelectorAll('[data-rvrange]').forEach(btn => {
      btn.onclick = () => {
        st.range = btn.dataset.rvrange;
        st.page = 1;
        slot.querySelectorAll('[data-rvrange]').forEach(c => c.classList.toggle('active', c === btn));
        const sel = document.getElementById('rv-range');
        if (sel) sel.value = st.range;
        refreshSummaryOnly();
        loadTable();
      };
    });
    slot.querySelectorAll('.rv-chip[data-rvconsent]').forEach(btn => {
      btn.onclick = () => {
        st.consent = btn.dataset.rvconsent;
        st.page = 1;
        slot.querySelectorAll('.rv-chip[data-rvconsent]').forEach(c => c.classList.toggle('active', c === btn));
        loadTable();
      };
    });
    slot.querySelectorAll('.rv-chip[data-rvfilter]').forEach(btn => {
      btn.onclick = () => {
        st.filter = btn.dataset.rvfilter;
        st.page = 1;
        slot.querySelectorAll('.rv-chip[data-rvfilter]').forEach(c => c.classList.toggle('active', c === btn));
        loadTable();
      };
    });
    const searchEl = document.getElementById('rv-search');
    if (searchEl) {
      searchEl.oninput = (e) => {
        st.search = e.target.value;
        clearTimeout(st.searchTimer);
        st.searchTimer = setTimeout(() => { st.page = 1; loadTable(); }, 220);
      };
    }
    const exclInput = document.getElementById('rv-exclude');
    if (exclInput) {
      exclInput.oninput = (e) => {
        st.exclude = e.target.value;
        clearTimeout(st.excludeTimer);
        st.excludeTimer = setTimeout(() => {
          st.page = 1;
          refreshSummaryOnly();
          loadTable();
        }, 280);
      };
    }
    const rangeSel = document.getElementById('rv-range');
    if (rangeSel) {
      rangeSel.onchange = (e) => {
        st.range = e.target.value;
        st.page = 1;
        slot.querySelectorAll('[data-rvrange]').forEach(c => c.classList.toggle('active', c.dataset.rvrange === st.range));
        refreshSummaryOnly();
        loadTable();
      };
    }
    document.getElementById('rv-sort').onchange = (e) => { st.sort = e.target.value; st.page = 1; loadTable(); };
    document.getElementById('rv-prev').onclick = () => { if (st.page > 1) { st.page--; loadTable(); } };
    document.getElementById('rv-next').onclick = () => { if (st.page < st.totalPages) { st.page++; loadTable(); } };

    await loadTable();
  }

  async function loadTable() {
    const tbody = document.getElementById('rv-tbody');
    if (!tbody) return;
    const reqId = ++st.listReqId;
    const matchBadge = document.getElementById('rv-match-count');
    if (matchBadge) {
      matchBadge.textContent = st.search.trim() ? `⏳ searching: ${st.search.trim()}...` : '⏳ loading...';
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
    try {
      const qs = new URLSearchParams({
        filter: st.filter, sort: st.sort, range: st.range,
        page: String(st.page), limit: '30', search: st.search.trim()
      });
      if (st.exclude.trim()) qs.set('exclude', st.exclude.trim());
      if (st.consent && st.consent !== 'all') qs.set('consent', st.consent);
      const data = await api(`/api/admin/visitors/list?${qs.toString()}`, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (reqId !== st.listReqId) return; // Discard stale out-of-order response
      st.page = data.page || 1;
      st.totalPages = data.totalPages || 1;
      const total = data.total || 0;
      const info = document.getElementById('rv-page-info');
      if (info) info.textContent = `Page ${st.page} of ${st.totalPages} (${total} visitors)`;
      if (matchBadge) {
        const parts = [`${total} visitor${total === 1 ? '' : 's'}`];
        if (st.search.trim()) parts.push(`match: ${st.search.trim()}`);
        if (st.exclude.trim()) parts.push(`except: ${st.exclude.trim()}`);
        matchBadge.textContent = parts.join(' • ');
      }

      const list = data.visitors || [];
      if (!list.length) {
        const hint = st.filter === 'returning'
          ? 'No returning visitors yet — check the "👥 All Humans" tab above for 1-time visitors, or wait for a repeat visit.'
          : 'No visitors match this filter yet.';
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:28px; color:var(--text-muted,#94a3b8);">${esc(hint)}</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map((v, i) => {
        const rank = (st.page - 1) * 30 + i + 1;
        const rStr = (st.sort === 'returns' && rank <= 3 && !v.isBot) ? (rank === 1 ? '🥇' : rank === 2 ? '🥈' : '🥉') : `#${rank}`;
        const avgS = Math.min(100, Math.max(0, v.avgScrollDepthPercent || 0));
        const maxS = Math.min(100, Math.max(0, v.maxScrollDepthPercent || 0));
        const tags = (v.tags || []).slice(0, 3).map(t => `<span style="background:rgba(56,189,248,0.14);color:#7dd3fc;padding:1px 5px;border-radius:4px;font-size:10px;margin-right:3px;">#${esc(t)}</span>`).join('');
        return `
          <tr style="cursor:pointer;" data-vid="${esc(v._id)}">
            <td class="mono" style="font-weight:700;">${rStr}</td>
            <td>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                ${v.isOnline ? '<span class="rv-online-dot" title="Online now"></span>' : ''}
                <strong style="color:#fff;">${esc(v.displayName)}</strong>
                ${tierBadge(v.loyaltyTier, v.isBot)}
                ${consentBadge(v.consentStatus)}
                ${v.isFlagged ? '<span class="rv-tier rv-tier-bot">⚠ FLAG</span>' : ''}
              </div>
              <div class="mono" style="font-size:10.5px;color:var(--accent,#00f2fe);margin-top:2px;">${esc(v.shortCode)}${v.userEmail ? ' • ' + esc(v.userEmail) : ''}</div>
              ${tags ? `<div style="margin-top:3px;">${tags}</div>` : ''}
            </td>
            <td>
              <div class="mono" style="color:#34d399;font-weight:700;">${v.visitCount} visits</div>
              <div style="font-size:11px;color:var(--text-muted,#94a3b8);">🔁 ${v.returnCount} return${v.returnCount === 1 ? '' : 's'} • ${v.streakDays || 1}d</div>
              <div style="font-size:10px;color:#7dd3fc;">${v.totalPageViews || 1} pages • ${v.toolsOpenedCount || 0} tools</div>
            </td>
            <td>
              <div class="rv-scroll-wrap">
                <div class="rv-scroll-lbl"><span>Avg ${avgS}%</span><span>Max ${maxS}%</span></div>
                <div class="rv-scroll-bg"><div class="rv-scroll-fill ${avgS >= 65 ? 'high' : avgS < 25 ? 'low' : ''}" style="width:${avgS}%"></div></div>
                <div class="mono" style="font-size:10px;color:var(--text-muted,#94a3b8);margin-top:2px;">Last: ${v.lastScrollDepthPercent || 0}%</div>
              </div>
            </td>
            <td>
              <div class="mono" style="color:#fff;">⏳ ${fmtDur(v.totalActiveSeconds || v.totalTimeSpentSeconds || 0)}</div>
              <div class="mono" style="font-size:10.5px;color:#fbbf24;">Score: ${v.engagementScore || 0}/100</div>
              <div style="font-size:10px;color:var(--text-muted,#94a3b8);">${esc(v.engagementTier || '')}</div>
            </td>
            <td>
              <div style="font-size:11.5px;color:#e2e8f0;">📍 ${esc(v.city || 'Unknown')}, ${esc(v.country || 'Unknown')}</div>
              <div class="mono" style="font-size:10px;color:var(--text-muted,#94a3b8);">${esc(v.ipAddress || v.maskedIp || '')}</div>
              <div style="font-size:10px;color:var(--text-muted,#94a3b8);">${esc(v.deviceType)} • ${esc(v.browser)}</div>
            </td>
            <td>
              <div class="mono" style="font-size:11.5px;color:#fff;">${fmtAgo(v.lastSeenAt)}</div>
              <div style="font-size:10px;color:#34d399;">${v.returnCount > 0 ? 'Gap: ' + fmtGap(v.lastGapMinutes) : 'First visit'}</div>
              <div style="font-size:10px;color:var(--text-muted,#94a3b8);">${esc(v.trafficSource || 'Direct')}</div>
            </td>
            <td data-stop="1">
              <div style="display:flex;gap:4px;">
                <button type="button" class="rv-action-btn ${v.isWatchlisted ? 'starred' : ''}" data-watch="${esc(v._id)}" data-next="${!v.isWatchlisted}" title="Toggle Watchlist">${v.isWatchlisted ? '⭐' : '☆'}</button>
                <button type="button" class="rv-action-btn" data-tg="${esc(v._id)}" title="Send to Telegram">📲</button>
                <button type="button" class="rv-action-btn" data-open="${esc(v._id)}" title="Inspect">🔍</button>
              </div>
            </td>
          </tr>`;
      }).join('');

      tbody.querySelectorAll('tr[data-vid]').forEach(tr => {
        tr.onclick = (e) => {
          if (e.target.closest('[data-stop="1"]')) return;
          openVisitorModal(tr.dataset.vid);
        };
      });
      tbody.querySelectorAll('[data-watch]').forEach(b => {
        b.onclick = () => toggleWatch(b.dataset.watch, b.dataset.next === 'true');
      });
      tbody.querySelectorAll('[data-tg]').forEach(b => {
        b.onclick = () => sendTg(b.dataset.tg);
      });
      tbody.querySelectorAll('[data-open]').forEach(b => {
        b.onclick = () => openVisitorModal(b.dataset.open);
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      if (reqId !== st.listReqId) return;
      const msg = (e && e.name === 'AbortError') ? 'Request timed out (15s) — click Refresh' : ((e && e.message) || 'Failed to load');
      if (matchBadge) matchBadge.textContent = '⚠️ error';
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#f87171;padding:24px;">${esc(msg)}</td></tr>`;
    }
  }

  function renderAnalytics(stats) {
    const slot = document.getElementById('rv-content-slot');
    if (!slot) return;
    const s = stats || {};
    const hrRet = (s.hourlyActivity && s.hourlyActivity.returns) || new Array(24).fill(0);
    const maxHr = Math.max(1, ...hrRet);
    const cities = s.topCities || [];

    slot.innerHTML = `
      <div class="rv-charts-grid">
        <div class="panel"><div class="panel-head"><h3 class="panel-title">📈 New vs Returning Trend (IST)</h3></div><div class="rv-chart-box"><canvas id="rv-c-trend"></canvas></div></div>
        <div class="panel"><div class="panel-head"><h3 class="panel-title">📏 Scroll Depth Distribution</h3></div><div class="rv-chart-box"><canvas id="rv-c-scroll"></canvas></div></div>
        <div class="panel"><div class="panel-head"><h3 class="panel-title">📄 Top Returning Pages</h3></div><div class="rv-chart-box"><canvas id="rv-c-pages"></canvas></div></div>
        <div class="panel"><div class="panel-head"><h3 class="panel-title">🛠️ Top Tools Used</h3></div><div class="rv-chart-box"><canvas id="rv-c-tools"></canvas></div></div>
        <div class="panel"><div class="panel-head"><h3 class="panel-title">🔗 Traffic Sources</h3></div><div class="rv-chart-box"><canvas id="rv-c-sources"></canvas></div></div>
        <div class="panel"><div class="panel-head"><h3 class="panel-title">📱 Devices</h3></div><div class="rv-chart-box"><canvas id="rv-c-devices"></canvas></div></div>
      </div>

      <div class="panel" style="margin-top:16px;">
        <div class="panel-head"><h3 class="panel-title">🕒 Hourly Returning Activity Heatmap (IST)</h3></div>
        <div class="rv-heatmap">
          ${hrRet.map((val, hr) => {
            const bg = val === 0 ? 'rgba(255,255,255,0.03)' : `rgba(16,185,129,${(0.18 + (val / maxHr) * 0.72).toFixed(2)})`;
            return `<div class="rv-heat-cell" style="background:${bg};" title="${String(hr).padStart(2, '0')}:00 IST — ${val} returns">
              <div style="font-size:10px;color:#94a3b8;">${String(hr).padStart(2, '0')}:00</div>
              <div style="font-size:12.5px;font-weight:700;color:#fff;margin-top:2px;">${val}</div>
            </div>`;
          }).join('')}
        </div>
      </div>

      <div class="panel" style="margin-top:16px;">
        <div class="panel-head"><h3 class="panel-title">🌍 Top Cities &amp; Regions</h3></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${cities.length ? cities.map(c => `<span class="badge badge-cyan">📍 ${esc(c.location)} • ${c.count}</span>`).join('') : '<span style="color:#94a3b8;font-size:12.5px;">No geo data recorded yet.</span>'}
        </div>
      </div>
    `;

    const grid = { color: 'rgba(148,163,184,0.12)' };
    const tick = { color: '#94a3b8', font: { size: 10, family: 'JetBrains Mono' } };
    const trend = s.trend || [];
    makeChart('trend', 'rv-c-trend', {
      type: 'bar',
      data: {
        labels: trend.map(t => t.date.slice(5)),
        datasets: [
          { label: 'Returning Visits', data: trend.map(t => t.returnVisits), backgroundColor: 'rgba(16,185,129,0.8)', borderRadius: 4 },
          { label: 'New Visits', data: trend.map(t => t.newVisits), backgroundColor: 'rgba(56,189,248,0.65)', borderRadius: 4 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#cbd5e1' } } }, scales: { x: { stacked: true, grid, ticks: tick }, y: { stacked: true, beginAtZero: true, grid, ticks: tick } } }
    });
    const buckets = s.scrollBuckets || [];
    makeChart('scroll', 'rv-c-scroll', {
      type: 'bar',
      data: { labels: buckets.map(b => b.label), datasets: [{ data: buckets.map(b => b.count), backgroundColor: ['#ef4444', '#f59e0b', '#38bdf8', '#10b981', '#00f2fe'], borderRadius: 5 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid, ticks: tick }, y: { beginAtZero: true, grid, ticks: tick } } }
    });
    const pages = (s.topPages || []).slice(0, 7);
    makeChart('pages', 'rv-c-pages', {
      type: 'bar',
      data: {
        labels: pages.map(p => p.path.length > 26 ? '…' + p.path.slice(-25) : p.path),
        datasets: [
          { label: 'Return Views', data: pages.map(p => p.returnViews), backgroundColor: 'rgba(16,185,129,0.8)' },
          { label: 'Total Views', data: pages.map(p => p.views), backgroundColor: 'rgba(0,242,254,0.45)' }
        ]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#cbd5e1' } } }, scales: { x: { beginAtZero: true, grid, ticks: tick }, y: { grid, ticks: tick } } }
    });
    const tools = (s.topTools || []).slice(0, 7);
    makeChart('tools', 'rv-c-tools', {
      type: 'bar',
      data: {
        labels: tools.map(t => t.name.length > 20 ? t.name.slice(0, 19) + '…' : t.name),
        datasets: [
          { label: 'Done', data: tools.map(t => t.completions), backgroundColor: 'rgba(245,158,11,0.85)' },
          { label: 'Opens', data: tools.map(t => t.opens), backgroundColor: 'rgba(167,139,250,0.65)' }
        ]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#cbd5e1' } } }, scales: { x: { beginAtZero: true, grid, ticks: tick }, y: { grid, ticks: tick } } }
    });
    const srcs = s.trafficSources || [];
    makeChart('sources', 'rv-c-sources', {
      type: 'doughnut',
      data: { labels: srcs.map(x => x.label), datasets: [{ data: srcs.map(x => x.count), backgroundColor: ['#00f2fe', '#10b981', '#f59e0b', '#a78bfa', '#f472b6', '#38bdf8', '#ef4444'] }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right', labels: { color: '#cbd5e1', font: { size: 11 } } } } }
    });
    const devs = s.devices || [];
    makeChart('devices', 'rv-c-devices', {
      type: 'doughnut',
      data: { labels: devs.map(x => x.label), datasets: [{ data: devs.map(x => x.count), backgroundColor: ['#38bdf8', '#10b981', '#f59e0b', '#a78bfa'] }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right', labels: { color: '#cbd5e1', font: { size: 11 } } } } }
    });
  }

  async function renderLive() {
    const slot = document.getElementById('rv-content-slot');
    if (!slot) return;
    slot.innerHTML = `
      <div class="panel" style="margin-bottom:16px;">
        <div class="panel-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <h3 class="panel-title">🟢 Active Visitors (Last 2 Min)</h3>
          <div style="display:flex;gap:8px;align-items:center;">
            <label style="font-size:11.5px;color:#94a3b8;display:flex;align-items:center;gap:5px;"><input type="checkbox" id="rv-live-bots"> Bots</label>
            <button type="button" class="btn" id="rv-live-auto">${st.liveAuto ? '● Auto: ON (15s)' : '○ Auto: PAUSED'}</button>
            <button type="button" class="btn" id="rv-live-now">↻ Refresh</button>
          </div>
        </div>
        <div class="rv-live-grid" id="rv-live-grid"></div>
      </div>
      <div class="panel">
        <div class="panel-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <h3 class="panel-title">⚡ Live Returning &amp; Scroll Event Feed</h3>
          <select class="select" id="rv-live-evfilter">
            <option value="all">All Events</option>
            <option value="returning_visitor">🔁 Returning Visits</option>
            <option value="milestone_loyalty">🏆 Milestones</option>
            <option value="new_visitor">🆕 New Visitors</option>
            <option value="scroll_milestone">📏 Scroll Milestones</option>
            <option value="session_summary">📜 Return Summaries</option>
            <option value="tool_open">🔧 Tool Opens</option>
            <option value="tool_complete">✅ Completions</option>
            <option value="tool_download">⬇ Downloads</option>
            <option value="bot_detected">🤖 Bots</option>
          </select>
        </div>
        <div class="rv-event-list" id="rv-live-events"></div>
      </div>`;

    document.getElementById('rv-live-auto').onclick = (e) => {
      st.liveAuto = !st.liveAuto;
      e.target.textContent = st.liveAuto ? '● Auto: ON (15s)' : '○ Auto: PAUSED';
    };
    document.getElementById('rv-live-now').onclick = loadLiveFeed;
    document.getElementById('rv-live-bots').onchange = loadLiveFeed;
    document.getElementById('rv-live-evfilter').onchange = loadLiveFeed;

    await loadLiveFeed();
    if (st.liveTimer) clearInterval(st.liveTimer);
    st.liveTimer = setInterval(() => {
      if (st.liveAuto && cr().getState && cr().getState().activeView === 'returning' && st.subTab === 'live') {
        loadLiveFeed();
      }
    }, 15000);
  }

  async function loadLiveFeed() {
    const grid = document.getElementById('rv-live-grid');
    const listEl = document.getElementById('rv-live-events');
    if (!grid || !listEl) return;
    try {
      const evType = document.getElementById('rv-live-evfilter')?.value || 'all';
      const incBots = !!document.getElementById('rv-live-bots')?.checked;
      const data = await api(`/api/admin/visitors/live/feed?eventType=${encodeURIComponent(evType)}&includeBots=${incBots}`);
      const online = data.onlineVisitors || [];
      grid.innerHTML = online.length
        ? online.map(v => `
          <div class="rv-live-card" data-vid="${esc(v._id)}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <span><span class="rv-online-dot"></span><strong style="color:#fff;">${esc(v.displayName)}</strong></span>
              ${v.isReturning ? `<span class="rv-tier rv-tier-returning">Visit #${v.visitCount}</span>` : '<span class="rv-tier rv-tier-new">New</span>'}
            </div>
            <div class="mono" style="font-size:11px;color:var(--accent,#00f2fe);margin-bottom:5px;">📄 ${esc(v.currentPage)}</div>
            <div class="rv-scroll-wrap" style="margin-bottom:5px;">
              <div class="rv-scroll-lbl"><span>Live Scroll</span><span>${v.liveScroll || 0}%</span></div>
              <div class="rv-scroll-bg"><div class="rv-scroll-fill high" style="width:${Math.min(100, v.liveScroll || 0)}%"></div></div>
            </div>
            <div style="font-size:10.5px;color:#94a3b8;">${esc(v.city)}, ${esc(v.country)} • ${esc(v.deviceType)} • ⏱ ${fmtDur(v.activeSeconds || 0)}</div>
          </div>`).join('')
        : '<div style="color:#94a3b8;font-size:12.5px;padding:10px;">No active visitors right now.</div>';
      grid.querySelectorAll('[data-vid]').forEach(c => { c.onclick = () => openVisitorModal(c.dataset.vid); });

      const evs = data.events || [];
      listEl.innerHTML = evs.length
        ? evs.map(ev => {
          const cls = ev.eventType === 'returning_visitor' ? 'ev-ret' : ev.eventType === 'milestone_loyalty' ? 'ev-mile' : (ev.eventType || '').startsWith('tool_') ? 'ev-tool' : ev.isBot ? 'ev-bot' : '';
          const ico = ev.eventType === 'returning_visitor' ? '🔁' : ev.eventType === 'milestone_loyalty' ? '🏆' : ev.eventType === 'new_visitor' ? '🆕' : ev.eventType === 'scroll_milestone' ? '📏' : ev.eventType === 'session_summary' ? '📜' : ev.eventType === 'tool_complete' ? '✅' : ev.eventType === 'tool_download' ? '⬇️' : ev.eventType === 'tool_open' ? '🔧' : ev.isBot ? '🤖' : '👁️';
          const ts = ev.createdAt ? new Date(ev.createdAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
          return `<div class="rv-event-row ${cls}">
            <div>${ico} <strong style="color:#fff;">${esc(ev.displayName || ev.shortCode)}</strong> ${ev.isReturning ? `<span class="mono" style="color:#34d399;font-size:10.5px;">[#${ev.visitNumber}]</span>` : ''} <span style="color:#cbd5e1;margin-left:5px;">${esc(ev.summary || ev.eventType)}</span></div>
            <div class="mono" style="font-size:10.5px;color:#94a3b8;">${esc(ev.city || 'Unknown')} • ${esc(ts)}</div>
          </div>`;
        }).join('')
        : '<div style="color:#94a3b8;text-align:center;padding:20px;">No events yet.</div>';
    } catch (e) {}
  }

  function explainDebugReason(reason) {
    const r = String(reason || '');
    const map = {
      already_sent_by_guest_visit_rule: 'Guest Visit + Map already sent this alert (deduped)',
      deduped_with_server_page_visit: 'Instant server GET alert already sent for this page load (deduped)',
      server_page_visit: 'Instant server page-visit alert delivered',
      server_repeat_visit: 'Instant returning mobile/web visit alert delivered',
      bot_suppressed: 'Visitor flagged as Bot / Crawler (ignoreBots ON)',
      new_visitor_rule_disabled: 'Visit #1 toggle is OFF in Returning Monitor settings',
      returning_rule_disabled: 'Returning Visitor toggle is OFF',
      guestVisit_rule_disabled: 'Guest Visits + Map rule is OFF in Control Room rules',
      returningVisitor_rule_disabled: 'Returning Visitor rule is OFF in Control Room rules',
      authenticated_visit_1: 'Logged-in user Visit #1 alert delivered',
      guest_visit_1: 'Guest Visit #1 alert delivered',
      return_visit: 'Returning visit alert delivered',
      telegram_rejected: 'Telegram API rejected request (check Vault/Env token & chat ID)',
      summary_rule_or_telegram_rejected: 'Summary alert disabled or rejected by Telegram API'
    };
    if (map[r]) return map[r];
    if (r.startsWith('cloud_crawler_suppressed')) return `Cloud/datacenter crawler filtered out (${r.replace('cloud_crawler_suppressed', '').trim() || 'Hosting ISP'})`;
    if (r.startsWith('cooldown_active')) return `Anti-spam cooldown active (${r})`;
    if (r.startsWith('milestone_')) return `Loyalty milestone Visit #${r.replace('milestone_', '')} delivered`;
    return r || 'Processed';
  }

  async function renderConfig() {
    const slot = document.getElementById('rv-content-slot');
    if (!slot) return;
    let s = {};
    let tgReady = false;
    let lastDebug = null;
    let crRules = { guestVisit: true, returningVisitor: true, returningSummary: true };
    try {
      const data = await api('/api/admin/monitor/settings');
      s = data.settings || {};
      tgReady = !!data.telegramConfigured;
      lastDebug = data.lastTelegramDebug || null;
      if (data.controlRoomRules) crRules = data.controlRoomRules;
    } catch (e) {}

    const disabledRules = [];
    if (crRules.guestVisit === false) disabledRules.push('Guest Visits + Map');
    if (crRules.returningVisitor === false) disabledRules.push('Returning Visitors + Map');
    const ruleWarnHtml = disabledRules.length
      ? `<div style="padding:10px 12px;border-radius:8px;margin-bottom:10px;font-size:12px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.45);color:#fca5a5;">
           ⚠️ <b>Control Room rule OFF:</b> ${esc(disabledRules.join(', '))} disabled in Settings → Telegram Rules! Enable it so live website visits send alerts.
         </div>`
      : '';

    const dbgTime = lastDebug && lastDebug.at
      ? new Date(lastDebug.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'medium' }) + ' IST'
      : '';
    const dbgColor = !lastDebug ? '#94a3b8' : (lastDebug.status === 'sent' ? '#34d399' : (lastDebug.status === 'skipped' ? '#fbbf24' : '#f87171'));
    const dbgBg = !lastDebug ? 'rgba(255,255,255,0.03)' : (lastDebug.status === 'sent' ? 'rgba(16,185,129,0.09)' : (lastDebug.status === 'skipped' ? 'rgba(245,158,11,0.09)' : 'rgba(239,68,68,0.1)'));
    const dbgBorder = !lastDebug ? 'rgba(255,255,255,0.12)' : (lastDebug.status === 'sent' ? 'rgba(16,185,129,0.35)' : (lastDebug.status === 'skipped' ? 'rgba(245,158,11,0.35)' : 'rgba(239,68,68,0.4)'));

    slot.innerHTML = `
      <div class="rv-cfg-grid">
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">📲 Returning Telegram Alerts</h3></div>
          <div style="padding:10px 12px;border-radius:8px;margin-bottom:10px;font-size:12px;background:${tgReady ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)'};border:1px solid ${tgReady ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.4)'};color:${tgReady ? '#34d399' : '#fbbf24'};">
            ${tgReady ? '✅ Telegram connected (Vault / Env ready for Returning + Map alerts).' : '⚠️ Set Telegram Bot Token & Chat ID in Biometric Vault or Render env.'}
          </div>
          ${ruleWarnHtml}
          <div style="padding:10px 12px;border-radius:8px;margin-bottom:10px;font-size:11.5px;background:${dbgBg};border:1px solid ${dbgBorder};color:#e2e8f0;">
            <div class="mono" style="font-size:10.5px;color:${dbgColor};font-weight:700;margin-bottom:3px;">
              LAST VISIT ALERT DIAGNOSTIC ${lastDebug ? `• ${esc(lastDebug.status.toUpperCase())}` : ''}
            </div>
            ${lastDebug
              ? `<div><b>${esc(lastDebug.visitorCode || 'Visitor')}</b> (Visit #${esc(lastDebug.visitCount || 1)} • ${esc(lastDebug.kind)}) — ${esc(explainDebugReason(lastDebug.reason))}</div>
                 <div class="mono" style="font-size:10px;color:#94a3b8;margin-top:3px;">${esc(dbgTime)}</div>`
              : '<div style="color:#94a3b8;">No live website visit alert processed since last server restart.</div>'}
          </div>
          <div style="padding:8px 10px;border-radius:8px;margin-bottom:12px;font-size:11px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.28);color:#bae6fd;">
            📱 <b>Instant mode ON:</b> Server page-load ping sends masked-IP alerts on every real mobile/web visit (3s burst guard only). Detailed scroll/tool tracking &amp; GA/AdSense still wait for <b>Accept All</b> per <code>cookies-policy.html</code>.
          </div>
          <div class="rv-cfg-row"><label for="rv-c-srv">Instant Server Visit Alert (Every Open)<small>Fires directly on page load — works even on repeat mobile opens, refreshes, or before cookie banner.</small></label><input type="checkbox" id="rv-c-srv" ${s.enableServerPageVisitTelegram !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-every">Alert on Every Same-Device Visit<small>Send Telegram even if same mobile revisits or refreshes immediately.</small></label><input type="checkbox" id="rv-c-every" ${s.notifyEveryVisit !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-ret">Returning Visitor + Map Alert<small>Instant Telegram pin + 3D Earth link + prev scroll % &amp; gap.</small></label><input type="checkbox" id="rv-c-ret" ${s.enableReturningTelegram !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-sum">Returning Scroll Summary<small>Send exit report with exact scroll %, active time &amp; tools.</small></label><input type="checkbox" id="rv-c-sum" ${s.enableScrollSummaryTelegram !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-login">Returning Google User Login<small>Alert when a registered Google user signs in again.</small></label><input type="checkbox" id="rv-c-login" ${s.enableReturningLoginTelegram !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-new">New Visitor + Map Alert (Visit #1)<small>Auto-deduped with server GET &amp; Guest Visits + Map; always alerts logged-in users.</small></label><input type="checkbox" id="rv-c-new" ${s.enableNewVisitorTelegram !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-bots">Suppress Bot / Crawler Alerts<small>Block bots, crawlers &amp; uptime pings from Telegram.</small></label><input type="checkbox" id="rv-c-bots" ${s.ignoreBots !== false ? 'checked' : ''}></div>
          <div class="rv-cfg-row"><label for="rv-c-mask">Mask IP on Telegram<small>Shows 103.42.xxx.xxx in Telegram (full IP kept in Control Room).</small></label><input type="checkbox" id="rv-c-mask" ${s.maskIpInTelegram !== false ? 'checked' : ''}></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🧠 Thresholds &amp; Maintenance</h3></div>
          <div class="rv-cfg-row"><span>Session Return Timeout (min)<small>Inactivity gap to count as new return</small></span><input type="number" class="input" id="rv-n-timeout" value="${s.sessionTimeoutMinutes ?? 30}" min="5" max="1440" style="width:85px;text-align:center;"></div>
          <div class="rv-cfg-row"><span>New Tab Return Gap (min)<small>Reopening site in new tab (0 = instant)</small></span><input type="number" class="input" id="rv-n-newtab" value="${s.newTabReturnGapMinutes ?? 0}" min="0" max="120" style="width:85px;text-align:center;"></div>
          <div class="rv-cfg-row"><span>Telegram Cooldown (min)<small>Anti-spam (0 = every visit alerts; Watchlist always bypasses)</small></span><input type="number" class="input" id="rv-n-cool" value="${s.minReturnTelegramCooldownMinutes ?? 0}" min="0" max="1440" style="width:85px;text-align:center;"></div>
          <div class="rv-cfg-row"><span>VIP Visit Threshold<small>Visits required for VIP badge</small></span><input type="number" class="input" id="rv-n-vip" value="${s.vipThresholdVisits ?? 5}" min="2" max="100" style="width:85px;text-align:center;"></div>
          <div class="rv-cfg-row"><span>Min Scroll % for Summary<small>Skip zero-scroll bounces</small></span><input type="number" class="input" id="rv-n-scroll" value="${s.minScrollForSummaryAlert ?? 15}" min="0" max="100" style="width:85px;text-align:center;"></div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px;">
            <button type="button" class="btn" id="rv-c-save">💾 Save Returning Monitor Config</button>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <button type="button" class="btn" id="rv-c-test" style="border-color:#10b981;color:#34d399;">🔔 Send Test Alert</button>
              <button type="button" class="btn" id="rv-c-digest" style="border-color:#f59e0b;color:#fbbf24;">📊 Push Digest Now</button>
            </div>
            <button type="button" class="btn" id="rv-c-purge" style="border-color:#ef4444;color:#f87171;">🧹 Purge Bot Records</button>
          </div>
        </div>
      </div>`;

    const parseNumOr = (id, fallback) => {
      const raw = document.getElementById(id).value;
      if (raw === '' || raw === null || raw === undefined) return fallback;
      const n = Number(raw);
      return Number.isFinite(n) ? n : fallback;
    };

    document.getElementById('rv-c-save').onclick = async () => {
      try {
        await api('/api/admin/monitor/settings', {
          method: 'POST', headers: csrfHeaders(),
          body: JSON.stringify({
            enableServerPageVisitTelegram: document.getElementById('rv-c-srv').checked,
            notifyEveryVisit: document.getElementById('rv-c-every').checked,
            enableReturningTelegram: document.getElementById('rv-c-ret').checked,
            enableScrollSummaryTelegram: document.getElementById('rv-c-sum').checked,
            enableReturningLoginTelegram: document.getElementById('rv-c-login').checked,
            enableNewVisitorTelegram: document.getElementById('rv-c-new').checked,
            ignoreBots: document.getElementById('rv-c-bots').checked,
            maskIpInTelegram: document.getElementById('rv-c-mask').checked,
            sessionTimeoutMinutes: parseNumOr('rv-n-timeout', 30),
            newTabReturnGapMinutes: parseNumOr('rv-n-newtab', 0),
            minReturnTelegramCooldownMinutes: parseNumOr('rv-n-cool', 0),
            vipThresholdVisits: parseNumOr('rv-n-vip', 5),
            minScrollForSummaryAlert: parseNumOr('rv-n-scroll', 15)
          })
        });
        toast('Returning monitor settings saved!', true);
      } catch (e) { toast(e.message || 'Save failed', false); }
    };
    document.getElementById('rv-c-test').onclick = async () => {
      try {
        const res = await api('/api/admin/monitor/telegram-test', { method: 'POST', headers: csrfHeaders(), body: '{}' });
        toast(res.message || 'Test alert sent!', true);
      } catch (e) { toast(e.message || 'Test failed', false); }
    };
    document.getElementById('rv-c-digest').onclick = async () => {
      try {
        const res = await api('/api/admin/monitor/send-digest', { method: 'POST', headers: csrfHeaders(), body: '{}' });
        toast(res.message || 'Digest sent!', true);
      } catch (e) { toast(e.message || 'Digest failed', false); }
    };
    document.getElementById('rv-c-purge').onclick = async () => {
      if (!confirm('Delete all bot/crawler visitor records & bot events?')) return;
      try {
        const res = await api('/api/admin/visitors/purge-bots', { method: 'POST', headers: csrfHeaders(), body: '{}' });
        toast(res.message || 'Bots purged!', true);
        renderView();
      } catch (e) { toast(e.message || 'Purge failed', false); }
    };
  }

  async function toggleWatch(id, nextState) {
    try {
      await api('/api/admin/visitors/update-meta', {
        method: 'POST', headers: csrfHeaders(),
        body: JSON.stringify({ id, isWatchlisted: nextState })
      });
      toast(nextState ? 'Added to Watchlist (bypasses cooldown!)' : 'Removed from Watchlist', true);
      if (st.subTab === 'leaderboard') loadTable();
      if (st.inspected && st.inspected._id === id) openVisitorModal(id);
    } catch (e) { toast(e.message || 'Update failed', false); }
  }

  async function sendTg(id) {
    try {
      const res = await api('/api/admin/visitors/send-telegram', {
        method: 'POST', headers: csrfHeaders(),
        body: JSON.stringify({ id })
      });
      toast(res.message || 'Visitor dossier sent to Telegram!', true);
    } catch (e) { toast(e.message || 'Telegram send failed', false); }
  }

  async function openVisitorModal(id) {
    const overlay = ensureModalEl();
    const bodyEl = document.getElementById('rv-vm-body');
    overlay.classList.add('open');
    bodyEl.innerHTML = '<div class="mono" style="text-align:center;padding:30px;color:#94a3b8;">Loading visitor dossier...</div>';
    try {
      const data = await api(`/api/admin/visitors/${encodeURIComponent(id)}`);
      const v = data.visitor;
      st.inspected = v;
      document.getElementById('rv-vm-title').textContent = v.displayName || v.shortCode;
      document.getElementById('rv-vm-sub').textContent = `${v.shortCode}${v.userEmail ? ' • ' + v.userEmail : ''} • ${v.ipAddress || v.maskedIp || ''} • ${v.city || 'Unknown'}, ${v.country || 'Unknown'}`;
      document.getElementById('rv-vm-badges').innerHTML = `${tierBadge(v.loyaltyTier, v.isBot)} <span class="badge badge-cyan">SCORE ${v.engagementScore || 0}/100</span> <span class="badge badge-green">${v.visitCount || 1} VISITS / ${v.returnCount || 0} RETURNS</span>`;
      const wb = document.getElementById('rv-vm-watch-btn');
      wb.className = v.isWatchlisted ? 'rv-action-btn starred' : 'rv-action-btn';
      wb.textContent = v.isWatchlisted ? '⭐ Watchlisted' : '☆ Watchlist';
      wb.onclick = () => toggleWatch(v._id, !v.isWatchlisted);
      document.getElementById('rv-vm-tg-btn').onclick = () => sendTg(v._id);

      const sessions = [...(v.sessionHistory || [])].reverse().map(s => {
        const dt = s.startedAt ? new Date(s.startedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '-';
        const pct = Math.min(100, Math.max(0, Math.round(s.maxScrollDepthPercent || 0)));
        const pages = (s.pagesVisited || []).map(p => esc(p)).join(', ') || esc(s.entryPage || '/');
        const tools = [...(s.toolsCompleted || []).map(t => '✓ ' + t), ...(s.toolsOpened || []).filter(t => !(s.toolsCompleted || []).includes(t))].map(t => esc(t)).join(', ') || 'None';
        return `<div class="rv-timeline-item">
          <div class="mono" style="font-size:11px;color:var(--accent,#00f2fe);margin-bottom:5px;">${esc(dt)} IST • ${s.isReturningSession ? `<b style="color:#34d399;">Return #${s.visitNumber}</b> (gap ${fmtGap(s.gapMinutes)})` : '<b>First Visit</b>'}</div>
          <div style="background:rgba(0,0,0,0.38);border:1px solid rgba(255,255,255,0.08);border-radius:9px;padding:10px 12px;font-size:12px;">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
              <span><b>Tier:</b> ${esc(s.engagementType || '-')}</span>
              <span class="mono">⏱ ${fmtDur(s.activeSeconds || s.durationSeconds || 0)} • ${s.clicksCount || 0} clicks</span>
            </div>
            <div class="rv-scroll-wrap" style="margin-bottom:6px;">
              <div class="rv-scroll-lbl"><span>Scroll Depth</span><span>${pct}% (${s.scrollEventsCount || 0} moves)</span></div>
              <div class="rv-scroll-bg"><div class="rv-scroll-fill ${pct >= 65 ? 'high' : pct < 25 ? 'low' : ''}" style="width:${pct}%"></div></div>
            </div>
            <div><b>Pages:</b> ${pages}</div>
            <div><b>Tools:</b> ${tools}</div>
            <div style="color:#94a3b8;font-size:11px;margin-top:3px;">${esc(s.ip || s.maskedIp || '')} • ${esc(s.city || 'Unknown')}, ${esc(s.country || 'Unknown')} • ${esc(s.deviceType)} / ${esc(s.browser)} • Src: ${esc(s.trafficSource || 'Direct')}</div>
          </div>
        </div>`;
      }).join('') || '<div style="color:#94a3b8;padding:12px;">No session history yet.</div>';

      const topPages = [...(v.topPages || [])].sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 8)
        .map(p => `<div style="display:flex;justify-content:space-between;font-size:11.5px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.05);"><span>${esc(p.path)}</span><span class="mono" style="color:var(--accent,#00f2fe);">${p.count}x • ${Math.round(p.maxScroll || 0)}%</span></div>`).join('') || '<div style="color:#94a3b8;font-size:11.5px;">None yet</div>';

      const topTools = [...(v.topTools || [])].sort((a, b) => (b.completions + b.opens) - (a.completions + a.opens)).slice(0, 8)
        .map(t => `<div style="display:flex;justify-content:space-between;font-size:11.5px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.05);"><span>${esc(t.name)}</span><span class="mono" style="color:#34d399;">${t.opens}o • ${t.completions}✓ • ${t.downloads}⬇</span></div>`).join('') || '<div style="color:#94a3b8;font-size:11.5px;">None yet</div>';

      bodyEl.innerHTML = `
        <div class="rv-kpi-grid">
          <div class="rv-kpi"><div class="rv-kpi-label">Avg / Max / Last Scroll</div><div class="rv-kpi-val" style="font-size:20px;">${Math.round(v.avgScrollDepthPercent || 0)}% / ${Math.round(v.maxScrollDepthPercent || 0)}% / ${Math.round(v.lastScrollDepthPercent || 0)}%</div></div>
          <div class="rv-kpi" style="border-left-color:#10b981;"><div class="rv-kpi-label">Total Active Time</div><div class="rv-kpi-val" style="font-size:20px;">${fmtDur(v.totalActiveSeconds || v.totalTimeSpentSeconds || 0)}</div></div>
          <div class="rv-kpi" style="border-left-color:#fbbf24;"><div class="rv-kpi-label">Avg Return Gap</div><div class="rv-kpi-val" style="font-size:20px;">${v.returnCount > 0 ? fmtGap(v.avgGapMinutes) : 'First'}</div></div>
          <div class="rv-kpi" style="border-left-color:#a78bfa;"><div class="rv-kpi-label">Pages / Tools / Clicks</div><div class="rv-kpi-val" style="font-size:20px;">${v.totalPageViews || 1} / ${v.toolsOpenedCount || 0} / ${v.totalClicks || 0}</div></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;margin-bottom:16px;">
          <div class="panel">
            <div class="mono" style="color:var(--accent,#00f2fe);font-size:11px;margin-bottom:8px;">🏷️ ALIAS, TAGS &amp; NOTES</div>
            <input class="input" id="rv-f-alias" placeholder="Nickname (e.g. Pune Designer)" value="${esc(v.alias || '')}" style="width:100%;margin-bottom:8px;">
            <input class="input" id="rv-f-tags" placeholder="Tags comma-separated" value="${esc((v.tags || []).join(', '))}" style="width:100%;margin-bottom:8px;">
            <textarea class="input" id="rv-f-notes" rows="2" placeholder="Private notes..." style="width:100%;margin-bottom:8px;">${esc(v.notes || '')}</textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <label style="font-size:12px;color:#f87171;display:flex;align-items:center;gap:5px;"><input type="checkbox" id="rv-f-flag" ${v.isFlagged ? 'checked' : ''}> Flag Suspicious</label>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn" id="rv-f-save">Save</button>
                <button type="button" class="btn" id="rv-f-del" style="border-color:#ef4444;color:#f87171;">🗑️</button>
              </div>
            </div>
          </div>
          <div class="panel">
            <div class="mono" style="color:var(--accent,#00f2fe);font-size:11px;margin-bottom:6px;">📄 TOP PAGES</div>
            ${topPages}
            <div class="mono" style="color:var(--accent,#00f2fe);font-size:11px;margin:12px 0 6px;">🛠️ TOP TOOLS</div>
            ${topTools}
          </div>
        </div>
        <div class="panel">
          <div class="mono" style="color:var(--accent,#00f2fe);font-size:11px;margin-bottom:10px;">🕒 SESSION &amp; SCROLL TIMELINE (${(v.sessionHistory || []).length})</div>
          <div style="font-size:11px;color:#94a3b8;margin-bottom:10px;" class="mono">Known IPs: ${esc((v.ipHistory || [v.ipAddress]).filter(Boolean).join(', '))}</div>
          ${sessions}
        </div>`;

      document.getElementById('rv-f-save').onclick = async () => {
        try {
          await api('/api/admin/visitors/update-meta', {
            method: 'POST', headers: csrfHeaders(),
            body: JSON.stringify({
              id: v._id,
              alias: document.getElementById('rv-f-alias').value,
              tags: document.getElementById('rv-f-tags').value,
              notes: document.getElementById('rv-f-notes').value,
              isFlagged: document.getElementById('rv-f-flag').checked
            })
          });
          toast('Visitor notes saved!', true);
          openVisitorModal(v._id);
          if (st.subTab === 'leaderboard') loadTable();
        } catch (e) { toast(e.message || 'Save failed', false); }
      };
      document.getElementById('rv-f-del').onclick = async () => {
        if (!confirm('Delete this visitor and their event logs?')) return;
        try {
          await api('/api/admin/visitors/delete', {
            method: 'POST', headers: csrfHeaders(),
            body: JSON.stringify({ id: v._id })
          });
          toast('Visitor deleted', true);
          overlay.classList.remove('open');
          renderView();
        } catch (e) { toast(e.message || 'Delete failed', false); }
      };
    } catch (e) {
      bodyEl.innerHTML = `<div style="color:#f87171;text-align:center;padding:24px;">${esc(e.message || 'Failed to load dossier')}</div>`;
    }
  }

  async function refreshSummaryOnly() {
    const reqId = ++st.summaryReqId;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
    try {
      const sumQs = new URLSearchParams({ range: st.range });
      if (st.exclude.trim()) sumQs.set('exclude', st.exclude.trim());
      const sumData = await api(`/api/admin/visitors/summary?${sumQs.toString()}`, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (reqId !== st.summaryReqId) return null;
      const stats = sumData.stats || {};
      const dbOffline = !!sumData.dbOffline;
      renderSummaryStrip(stats, dbOffline);
      return { stats, dbOffline };
    } catch (e) {
      if (timer) clearTimeout(timer);
      if (reqId !== st.summaryReqId) return null;
      renderSummaryStrip({}, false);
      return { stats: {}, dbOffline: false };
    }
  }

  async function renderView() {
    destroyCharts();
    if (st.subTab !== 'live' && st.liveTimer) {
      clearInterval(st.liveTimer);
      st.liveTimer = null;
    }
    renderShell();
    if (st.subTab === 'leaderboard') {
      // Load summary KPIs and leaderboard table in parallel for instant UX
      await Promise.all([refreshSummaryOnly(), renderLeaderboard()]);
      return;
    }
    const res = await refreshSummaryOnly();
    const stats = (res && res.stats) || {};
    if (st.subTab === 'analytics') return renderAnalytics(stats);
    if (st.subTab === 'live') return renderLive();
    if (st.subTab === 'config') return renderConfig();
  }

  window.PixelCraftReturningMonitor = { renderView, refreshBadge, openVisitorModal };
  // Gently refresh rail badge shortly after Control Room boots
  setTimeout(refreshBadge, 2200);
})();
