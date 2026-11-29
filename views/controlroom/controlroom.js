(function () {
  'use strict';

  const TOOLS = (window.PixelCraftToolRegistry && window.PixelCraftToolRegistry.TOOLS) || [];
  const TOOL_BY_ID = (window.PixelCraftToolRegistry && window.PixelCraftToolRegistry.BY_ID) || {};

  const state = {
    csrfToken: '',
    range: '7d',
    activeView: 'overview',
    overview: null,
    users: [],
    config: null,
    toolsLoginRequired: false,
    liveSessions: [],
    sseSource: null,
    sseLogs: [],
    ssePaused: false,
    sseFilterTool: 'all',
    currentDossierUserId: null,
    currentDossierData: null,
    codeMirror: null,
    activeDeployFile: null,
    deployFilesLoaded: false,
    charts: {}
  };

  // --- Utilities ---
  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(Number(sec || 0)));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m < 60) return `${m}m ${r}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }

  function fmtDateIst(d) {
    if (!d) return '-';
    try {
      return new Date(d).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: true
      });
    } catch (e) { return String(d); }
  }

  function csrfHeaders(extra = {}) {
    return Object.assign({
      'Content-Type': 'application/json',
      'X-Admin-CSRF-Token': state.csrfToken
    }, extra);
  }

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, opts);
    if (res.status === 401) {
      window.location.reload();
      throw new Error('Admin session expired');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function toast(msg, ok = true) {
    const existing = document.getElementById('mc-toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.id = 'mc-toast';
    el.className = 'toast';
    el.style.background = ok ? '#059669' : '#dc2626';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 250); }, 3500);
  }

  function destroyChart(id) {
    if (state.charts[id]) {
      try { state.charts[id].destroy(); } catch (e) {}
      delete state.charts[id];
    }
  }

  function renderChart(canvasId, cfg) {
    destroyChart(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return null;
    state.charts[canvasId] = new Chart(canvas.getContext('2d'), cfg);
    return state.charts[canvasId];
  }

  function defaultAvatarSvg() {
    return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2300f2fe'%3E%3Cpath d='M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z'/%3E%3C/svg%3E";
  }

  // --- Left Rail Rendering ---
  let lastRailHtml = '';
  function renderRail(filter = '') {
    const q = filter.trim().toLowerCase();
    const toolsContainer = document.getElementById('rail-tools-list');
    if (!toolsContainer) return;

    const liveCounts = {};
    state.liveSessions.forEach(s => { liveCounts[s.toolId] = (liveCounts[s.toolId] || 0) + 1; });
    const policies = (state.config && state.config.toolPolicies) || {};

    const nextHtml = TOOLS
      .filter(t => !q || t.name.toLowerCase().includes(q) || t.shortName.toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || t.toolId.includes(q))
      .map(t => {
        const viewKey = `tool:${t.toolId}`;
        const activeCls = state.activeView === viewKey ? 'active' : '';
        const liveN = liveCounts[t.toolId] || 0;
        const pol = policies[t.toolId] || {};
        let badgeHtml = '';
        if (pol.accessMode === 'maintenance' || pol.enabled === false) {
          badgeHtml = '<span class="rail-badge maint">MAINT</span>';
        } else if (liveN > 0) {
          badgeHtml = `<span class="rail-badge live">● ${liveN}</span>`;
        } else if (pol.accessMode === 'login_required') {
          badgeHtml = '<span class="rail-badge">🔒</span>';
        }
        return `
          <button type="button" class="rail-item ${activeCls}" data-view="${esc(viewKey)}" title="${esc(t.name)}">
            <span class="rail-item-left">
              <span class="rail-ico">${t.icon}</span>
              <span class="rail-label">${esc(t.shortName)}</span>
            </span>
            ${badgeHtml}
          </button>
        `;
      }).join('');

    if (nextHtml !== lastRailHtml) {
      lastRailHtml = nextHtml;
      toolsContainer.innerHTML = nextHtml;
      toolsContainer.querySelectorAll('.rail-item[data-view]').forEach(btn => {
        btn.onclick = () => switchView(btn.dataset.view);
      });
    }

    document.querySelectorAll('.rail-item[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === state.activeView);
      if (!btn.onclick) btn.onclick = () => switchView(btn.dataset.view);
    });
  }

  async function switchView(viewKey) {
    state.activeView = viewKey;
    document.querySelectorAll('.rail-item[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewKey);
    });
    const stage = document.getElementById('mc-stage');
    if (stage) stage.scrollTop = 0;

    if (viewKey === 'overview') return renderOverviewView();
    if (viewKey === 'live') return renderLiveView();
    if (viewKey === 'users') return renderUsersView();
    if (viewKey.startsWith('tool:')) return renderToolView(viewKey.slice(5));
    if (viewKey === 'access') return renderAccessAndBroadcastView();
    if (viewKey === 'honeytokens') return renderHoneytokensAndRetentionView();
    if (viewKey === 'contacts') return renderContactsView();
    if (viewKey === 'suggestions') return renderSuggestionsView();
    if (viewKey === 'gsc') return renderGscView();
    if (viewKey === 'health') return renderHealthView();
    if (viewKey === 'deploy') return renderDeployView();
  }

  // --- 1. OVERVIEW VIEW ---
  async function renderOverviewView() {
    const stage = document.getElementById('mc-stage');
    stage.innerHTML = `<div class="panel"><div class="mono" style="color:var(--accent)">Loading Mission Control Overview...</div></div>`;
    try {
      const data = await apiJson(`/api/admin/overview?range=${state.range}`);
      state.overview = data;
      state.users = data.users || [];
      if (state.activeView !== 'overview') return;

      const k = data.kpis || {};
      const c = data.cohorts || {};
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      let maxHeat = 1;
      (data.heatmap || []).forEach(r => r.forEach(v => { if (v > maxHeat) maxHeat = v; }));

      const heatmapCells = (data.heatmap || []).map((row, dIdx) => {
        return `<div class="hm-day">${dayNames[dIdx]}</div>` + row.map((val, hr) => {
          const ratio = val / maxHeat;
          const alpha = val === 0 ? 0.07 : Math.min(0.95, 0.18 + ratio * 0.77);
          const bg = val === 0 ? 'rgba(148,163,184,0.08)' : `rgba(0, 242, 254, ${alpha.toFixed(2)})`;
          return `<div class="hm-cell" style="background:${bg}" title="${dayNames[dIdx]} ${String(hr).padStart(2, '0')}:00 IST • Activity Weight: ${fmtDur(val)}"></div>`;
        }).join('');
      }).join('');

      const hourLabels = `<div></div>` + Array.from({ length: 24 }, (_, h) => `<div class="hm-hour">${h % 3 === 0 ? h : ''}</div>`).join('');

      stage.innerHTML = `
        <div class="stage-header">
          <div class="stage-title-group">
            <h2>🌐 Global Mission Control</h2>
            <p class="stage-sub">Unified watch-time telemetry, 15-tool matrix, IST peak heatmap &amp; cohort retention (${esc(state.range.toUpperCase())})</p>
          </div>
          <div class="stage-actions">
            <a class="btn" href="/api/admin/export/telemetry?range=${esc(state.range)}&format=csv" download>⬇ Export CSV</a>
            <a class="btn btn-ghost" href="/api/admin/export/telemetry?range=${esc(state.range)}&format=json" download>⬇ Export JSON</a>
            <button class="btn btn-green" id="ov-refresh-btn">↻ Refresh</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Registered Users</div>
            <div class="kpi-val">${k.registeredUsers || 0}</div>
            <div class="kpi-sub">Banned: ${k.bannedUsers || 0} • 24h Active: ${c.activeLast24h || 0}</div>
          </div>
          <div class="kpi-card emerald">
            <div class="kpi-label">Live Right Now</div>
            <div class="kpi-val">${k.liveUsersNow || 0}</div>
            <div class="kpi-sub">Returning Rate: ${c.returningRate || 0}%</div>
          </div>
          <div class="kpi-card indigo">
            <div class="kpi-label">Active Watch Time</div>
            <div class="kpi-val">${fmtDur(k.totalActiveSeconds || 0)}</div>
            <div class="kpi-sub">Idle Time: ${fmtDur(k.totalIdleSeconds || 0)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Tool Sessions</div>
            <div class="kpi-val">${k.totalSessions || 0}</div>
            <div class="kpi-sub">Signed-In: ${k.signedInSessions || 0} • Guest: ${k.guestSessions || 0}</div>
          </div>
          <div class="kpi-card amber">
            <div class="kpi-label">Runs &amp; Downloads</div>
            <div class="kpi-val">${k.totalCompletions || 0} / ${k.totalDownloads || 0}</div>
            <div class="kpi-sub">Errors Logged: ${k.totalErrors || 0}</div>
          </div>
        </div>

        <div class="grid-asym">
          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">⏱️ 24-Hour IST Watch-Time &amp; Activity Curve</h3>
              <span class="badge badge-cyan">Asia/Kolkata (IST)</span>
            </div>
            <div class="chart-box"><canvas id="ov-hourly-chart"></canvas></div>
          </div>
          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">🚨 Anomalies &amp; Live Alerts</h3>
              <span class="badge badge-amber">${(data.anomalies || []).length} alerts</span>
            </div>
            <div style="max-height:250px; overflow-y:auto;">
              ${(data.anomalies && data.anomalies.length > 0) ? data.anomalies.map(a => `
                <div style="padding:10px 12px; border-radius:9px; background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.28); margin-bottom:8px; font-size:12.5px;">
                  <div class="mono" style="color:var(--warning); font-size:11px;">${esc(a.toolName)} • ${fmtDateIst(a.timestamp)}</div>
                  <div style="margin-top:4px;">${esc(a.message)}</div>
                </div>
              `).join('') : '<div style="color:var(--text-muted); font-size:13px; padding:18px 0;">✅ Zero error spikes or abuse anomalies detected.</div>'}
            </div>
          </div>
        </div>

        <div class="panel" style="margin-bottom:18px;">
          <div class="panel-head">
            <h3 class="panel-title">🔥 7 × 24 IST Peak Engagement Heatmap (Hover cells for exact hour)</h3>
            <span class="badge badge-indigo">00:00 → 23:00 IST</span>
          </div>
          <div class="heatmap-grid">
            ${hourLabels}
            ${heatmapCells}
          </div>
        </div>

        <div class="panel" style="margin-bottom:18px;">
          <div class="panel-head">
            <h3 class="panel-title">🧩 All 15 Tools Performance Matrix (Click any tool to open its interface)</h3>
            <span class="badge badge-cyan">15 Tools Integrated</span>
          </div>
          <div class="table-wrap">
            <table class="mc-table">
              <thead>
                <tr>
                  <th>Tool</th>
                  <th>Execution</th>
                  <th>Policy</th>
                  <th>Live</th>
                  <th>Sessions (Auth / Guest)</th>
                  <th>Active Watch Time</th>
                  <th>Avg Run</th>
                  <th>Runs / DL</th>
                  <th>Err %</th>
                </tr>
              </thead>
              <tbody>
                ${(data.toolMatrix || []).map(t => `
                  <tr class="clickable" data-jump-tool="${esc(t.toolId)}">
                    <td><strong>${t.icon} ${esc(t.name)}</strong><div class="mono" style="font-size:10.5px; color:var(--text-dim);">${esc(t.category)}</div></td>
                    <td><span class="badge ${t.executionMode === 'client' ? 'badge-green' : 'badge-indigo'}">${esc(t.executionMode.toUpperCase())}</span></td>
                    <td><span class="badge ${t.accessMode === 'maintenance' ? 'badge-amber' : (t.accessMode === 'login_required' ? 'badge-indigo' : 'badge-cyan')}">${esc(t.accessMode)}</span></td>
                    <td class="mono">${t.liveUsers > 0 ? `<span style="color:#34d399;">● ${t.liveUsers}</span>` : '0'}</td>
                    <td class="mono">${t.sessions} <span style="color:var(--text-dim);">(${t.signedInSessions}/${t.guestSessions})</span></td>
                    <td class="mono" style="color:var(--accent); font-weight:700;">${fmtDur(t.activeSeconds)}</td>
                    <td class="mono">${fmtDur(t.avgActiveSeconds)}</td>
                    <td class="mono">${t.completions} / ${t.downloads}</td>
                    <td class="mono" style="color:${t.errorRate > 10 ? 'var(--danger)' : 'var(--text-muted)'}">${t.errorRate}%</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="grid-3">
          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">🧭 Multi-Tool Journey Chains</h3></div>
            ${(data.journeys && data.journeys.length > 0) ? data.journeys.map(j => `
              <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(148,163,184,0.08); font-size:13px;">
                <span>${esc(j.fromName)} → <strong style="color:var(--accent)">${esc(j.toName)}</strong></span>
                <span class="badge badge-cyan">${j.count}</span>
              </div>
            `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">Journey chains appear as users move between tools.</div>'}
          </div>

          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">📰 Blog-to-Tool Attribution</h3></div>
            ${(data.blogAttribution && data.blogAttribution.length > 0) ? data.blogAttribution.map(b => `
              <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12.5px;">
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:220px;" title="${esc(b.sourceBlog)}">${esc(b.sourceBlog)} → <strong>${esc(b.toolName)}</strong></span>
                <span class="badge badge-green">${b.count}</span>
              </div>
            `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">Blog CTA referrals will appear here automatically.</div>'}
          </div>

          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">👤 Recent Signed-In Activity</h3></div>
            ${(data.recentSignedInActivity && data.recentSignedInActivity.length > 0) ? data.recentSignedInActivity.slice(0, 8).map(r => `
              <div class="clickable" data-open-user="${esc(r.userId)}" style="cursor:pointer; display:flex; justify-content:space-between; padding:8px 4px; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12.5px;">
                <div>
                  <strong style="color:#fff;">${esc(r.userName)}</strong>
                  <div class="mono" style="font-size:10.5px; color:var(--accent);">${esc(r.toolName)}</div>
                </div>
                <div class="mono" style="text-align:right; font-size:11px; color:var(--text-muted);">
                  <div style="color:#34d399;">${fmtDur(r.activeSeconds)}</div>
                  <div>${esc((r.subFeatures || [])[0] || '')}</div>
                </div>
              </div>
            `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No signed-in tool activity recorded in this window yet.</div>'}
          </div>
        </div>
      `;

      document.getElementById('ov-refresh-btn').onclick = () => renderOverviewView();
      document.querySelectorAll('[data-jump-tool]').forEach(el => {
        el.onclick = () => switchView(`tool:${el.dataset.jumpTool}`);
      });
      document.querySelectorAll('[data-open-user]').forEach(el => {
        el.onclick = () => openUserDossier(el.dataset.openUser);
      });

      renderChart('ov-hourly-chart', {
        type: 'bar',
        data: {
          labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`),
          datasets: [
            {
              label: 'Active Watch Time (min)',
              data: (data.hourlyWatch || []).map(s => Number((s / 60).toFixed(1))),
              backgroundColor: 'rgba(0, 242, 254, 0.55)',
              borderColor: '#00f2fe',
              borderWidth: 1,
              borderRadius: 4,
              yAxisID: 'y'
            },
            {
              label: 'Events',
              type: 'line',
              data: data.hourlyEvents || [],
              borderColor: '#818cf8',
              backgroundColor: 'rgba(129, 140, 248, 0.2)',
              tension: 0.35,
              yAxisID: 'y1'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#cbd5e1' } } },
          scales: {
            x: { ticks: { color: '#64748b', maxRotation: 0 }, grid: { color: 'rgba(148,163,184,0.06)' } },
            y: { position: 'left', ticks: { color: '#00f2fe' }, grid: { color: 'rgba(148,163,184,0.08)' } },
            y1: { position: 'right', ticks: { color: '#818cf8' }, grid: { drawOnChartArea: false } }
          }
        }
      });
    } catch (e) {
      stage.innerHTML = `<div class="panel" style="color:var(--danger);">Error loading overview: ${esc(e.message)}</div>`;
    }
  }

  // --- 2. LIVE RADAR & SSE STREAM VIEW ---
  async function renderLiveView() {
    const stage = document.getElementById('mc-stage');
    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>🟢 Live Active Radar &amp; SSE Telemetry Matrix</h2>
          <p class="stage-sub">Real-time view of users currently active on all 15 tools + zero-latency Server-Sent Event feed</p>
        </div>
        <div class="stage-actions">
          <select id="sse-filter-tool" class="select">
            <option value="all">All 15 Tools</option>
            ${TOOLS.map(t => `<option value="${esc(t.toolId)}" ${state.sseFilterTool === t.toolId ? 'selected' : ''}>${esc(t.shortName)}</option>`).join('')}
          </select>
          <button class="btn ${state.ssePaused ? 'btn-green' : 'btn-amber'}" id="sse-pause-btn">${state.ssePaused ? '▶ Resume Stream' : '⏸ Pause Stream'}</button>
          <button class="btn btn-ghost" id="sse-clear-btn">Clear Feed</button>
        </div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head">
          <h3 class="panel-title">📡 Active Tool Sessions Right Now (<span id="live-radar-count">0</span>)</h3>
          <span class="badge badge-green">Auto-Syncing</span>
        </div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead>
              <tr>
                <th>Entity</th>
                <th>Tool</th>
                <th>Sub-Feature / Mode</th>
                <th>Active Watch Time</th>
                <th>State</th>
                <th>Device</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody id="live-radar-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3 class="panel-title">⚡ Real-Time Event Stream (SSE)</h3>
          <span class="badge badge-cyan" id="sse-status-badge">Connected</span>
        </div>
        <div class="terminal-box" id="sse-terminal" style="height:340px;"></div>
      </div>
    `;

    document.getElementById('sse-filter-tool').onchange = (e) => {
      state.sseFilterTool = e.target.value;
      renderSseLogBuffer();
    };
    document.getElementById('sse-pause-btn').onclick = () => {
      state.ssePaused = !state.ssePaused;
      renderLiveView();
    };
    document.getElementById('sse-clear-btn').onclick = () => {
      state.sseLogs = [];
      renderSseLogBuffer();
    };

    await refreshLiveRadar();
    renderSseLogBuffer();
  }

  function renderLiveRadarTable() {
    const tbody = document.getElementById('live-radar-tbody');
    const countEl = document.getElementById('live-radar-count');
    if (countEl) countEl.textContent = state.liveSessions.length;
    if (!tbody) return;

    if (state.liveSessions.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:26px;">No active tool sessions detected in the last 60 seconds.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.liveSessions.map(s => `
      <tr class="${s.userId ? 'clickable' : ''}" ${s.userId ? `data-live-user="${esc(s.userId)}"` : ''}>
        <td>
          <strong style="color:${s.priorityTrace ? 'var(--warning)' : '#fff'}">${esc(s.userName)}</strong>
          <div class="mono" style="font-size:11px; color:var(--text-muted);">${esc(s.userEmail)}</div>
        </td>
        <td><strong>${TOOL_BY_ID[s.toolId]?.icon || '🔧'} ${esc(s.toolName)}</strong></td>
        <td><span class="chip">${esc(s.subFeature || s.mode || 'browsing')}</span></td>
        <td class="mono" style="color:var(--accent); font-weight:700;">${fmtDur(s.activeSeconds)}</td>
        <td>${s.isIdle ? '<span class="badge badge-amber">IDLE</span>' : '<span class="badge badge-green">ACTIVE</span>'}</td>
        <td class="mono" style="font-size:11.5px; color:var(--text-muted);">${esc(s.deviceType)} • ${esc(s.browser)}/${esc(s.os)}</td>
        <td>
          ${s.userId ? `<button class="btn btn-danger" style="padding:4px 9px; font-size:10.5px;" data-kill-user="${esc(s.userId)}">Kill Session</button>` : '<span class="mono" style="font-size:11px; color:var(--text-dim);">Guest</span>'}
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-live-user]').forEach(row => {
      row.onclick = (e) => {
        if (e.target.closest('button')) return;
        openUserDossier(row.dataset.liveUser);
      };
    });
    tbody.querySelectorAll('[data-kill-user]').forEach(btn => {
      btn.onclick = () => forceLogoutUser(btn.dataset.killUser);
    });
  }

  function renderSseLogBuffer() {
    const term = document.getElementById('sse-terminal');
    if (!term) return;
    const filtered = state.sseLogs.filter(l => state.sseFilterTool === 'all' || l.toolId === state.sseFilterTool);
    if (filtered.length === 0) {
      term.innerHTML = `<div class="sys">> Listening for real-time telemetry events across all 15 tools...</div>`;
      return;
    }
    term.innerHTML = filtered.map(l => `<div class="${esc(l.cls || '')}">${esc(l.line)}</div>`).join('');
  }

  // --- 3. USER INTELLIGENCE VIEW ---
  async function renderUsersView() {
    const stage = document.getElementById('mc-stage');
    if (!state.users || state.users.length === 0) {
      const ov = await apiJson(`/api/admin/overview?range=${state.range}`);
      state.overview = ov;
      state.users = ov.users || [];
    }

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>👥 Signed-In User Intelligence</h2>
          <p class="stage-sub">Click any Google-authenticated user to open their 360° Watch-Time &amp; Feature Dossier</p>
        </div>
        <div class="stage-actions">
          <input type="text" id="users-search" class="input" placeholder="Search name, email, tag..." style="min-width:240px;">
          <select id="users-filter" class="select">
            <option value="all">All Users</option>
            <option value="active">Active Only</option>
            <option value="banned">Banned Only</option>
            <option value="priority">Priority Trace</option>
            <option value="power">Power Users (50+)</option>
          </select>
        </div>
      </div>

      <div class="panel">
        <div class="table-wrap">
          <table class="mc-table">
            <thead>
              <tr>
                <th>Identity</th>
                <th>Power Score</th>
                <th>Watch Time (Active/Total)</th>
                <th>Logins / Logouts</th>
                <th>Last Tool &amp; Seen (IST)</th>
                <th>Status &amp; Tags</th>
              </tr>
            </thead>
            <tbody id="users-intel-tbody"></tbody>
          </table>
        </div>
      </div>
    `;

    const drawTable = () => {
      const q = (document.getElementById('users-search').value || '').toLowerCase().trim();
      const mode = document.getElementById('users-filter').value;
      const filtered = state.users.filter(u => {
        if (mode === 'active' && u.isBanned) return false;
        if (mode === 'banned' && !u.isBanned) return false;
        if (mode === 'priority' && !u.priorityTrace) return false;
        if (mode === 'power' && (u.powerScore || 0) < 50) return false;
        if (!q) return true;
        return (u.name || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.tags || []).some(t => t.toLowerCase().includes(q));
      });

      const tbody = document.getElementById('users-intel-tbody');
      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:28px;">No matching users found.</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered.map(u => `
        <tr class="clickable" data-uid="${esc(u._id)}">
          <td>
            <div style="display:flex; align-items:center; gap:10px;">
              <img src="${esc(u.avatar || defaultAvatarSvg())}" class="avatar-sm" onerror="this.src='${defaultAvatarSvg()}'">
              <div>
                <strong style="color:#fff;">${esc(u.name)}</strong>
                <div class="mono" style="font-size:11.5px; color:var(--text-muted);">${esc(u.email)}</div>
              </div>
            </div>
          </td>
          <td style="min-width:130px;">
            <div class="mono" style="font-size:12px; color:var(--accent); font-weight:700;">${u.powerScore || 0} / 100</div>
            <div class="bar-track" style="margin-top:4px;"><div class="bar-fill" style="width:${u.powerScore || 0}%"></div></div>
          </td>
          <td class="mono">
            <strong style="color:#34d399;">${fmtDur(u.activeTimeSpentSeconds || 0)}</strong>
            <div style="font-size:11px; color:var(--text-dim);">Total: ${fmtDur(u.totalTimeSpentSeconds || 0)}</div>
          </td>
          <td class="mono">${u.loginCount || 1} in / ${u.logoutCount || 0} out</td>
          <td>
            <div style="font-size:12.5px; color:#fff;">${esc(u.lastToolUsed || '-')}</div>
            <div class="mono" style="font-size:11px; color:var(--text-dim);">${fmtDateIst(u.lastActiveAt || u.lastLogin)}</div>
          </td>
          <td>
            ${u.isBanned ? '<span class="badge badge-red">BANNED</span>' : '<span class="badge badge-green">ACTIVE</span>'}
            ${u.priorityTrace ? ' <span class="badge badge-amber">TRACE</span>' : ''}
            ${(u.tags || []).map(t => ` <span class="chip">${esc(t)}</span>`).join('')}
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-uid]').forEach(row => {
        row.onclick = () => openUserDossier(row.dataset.uid);
      });
    };

    document.getElementById('users-search').oninput = drawTable;
    document.getElementById('users-filter').onchange = drawTable;
    drawTable();
  }

  // --- 4. DEDICATED PER-TOOL WORKSPACE (ALL 15 TOOLS) ---
  async function renderToolView(toolId) {
    const stage = document.getElementById('mc-stage');
    const meta = TOOL_BY_ID[toolId];
    if (!meta) return;
    stage.innerHTML = `<div class="panel"><div class="mono" style="color:var(--accent)">Loading ${esc(meta.name)} Interface...</div></div>`;

    try {
      const data = await apiJson(`/api/admin/tools/${encodeURIComponent(toolId)}/analytics?range=${state.range}`);
      if (state.activeView !== `tool:${toolId}`) return;

      const k = data.kpis || {};
      const pol = data.policy || {};

      stage.innerHTML = `
        <div class="stage-header">
          <div class="stage-title-group">
            <h2>${meta.icon} ${esc(meta.name)}</h2>
            <p class="stage-sub">${esc(meta.category)} • ${esc(meta.executionLabel)} ${data.gscPageStats ? `• GSC Clicks: <strong style="color:var(--accent)">${data.gscPageStats.clicks}</strong> (CTR ${data.gscPageStats.ctr}%)` : ''}</p>
          </div>
          <div class="stage-actions">
            <select id="tool-access-select" class="select" title="Per-Tool Access Mode">
              <option value="public" ${pol.accessMode === 'public' ? 'selected' : ''}>🌐 Public Access</option>
              <option value="login_required" ${pol.accessMode === 'login_required' ? 'selected' : ''}>🔒 Login Required</option>
              <option value="maintenance" ${pol.accessMode === 'maintenance' ? 'selected' : ''}>🛠️ Maintenance Mode</option>
            </select>
            <button class="btn btn-green" id="tool-save-policy-btn">Save Policy</button>
            <button class="btn btn-ghost" id="tool-edit-code-btn">💻 Edit Code</button>
            <a class="btn" href="/api/admin/export/telemetry?toolId=${esc(toolId)}&range=${esc(state.range)}&format=csv" download>⬇ CSV</a>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card emerald">
            <div class="kpi-label">Live Users Now</div>
            <div class="kpi-val">${k.liveUsersNow || 0}</div>
            <div class="kpi-sub">Active right now on tool</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Sessions</div>
            <div class="kpi-val">${k.totalSessions || 0}</div>
            <div class="kpi-sub">Auth: ${k.signedInSessions || 0} • Guest: ${k.guestSessions || 0}</div>
          </div>
          <div class="kpi-card indigo">
            <div class="kpi-label">Active Watch Time</div>
            <div class="kpi-val">${fmtDur(k.totalActiveSeconds || 0)}</div>
            <div class="kpi-sub">Avg/Session: ${fmtDur(k.avgActiveSeconds || 0)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Completions / DL</div>
            <div class="kpi-val">${k.completions || 0} / ${k.downloads || 0}</div>
            <div class="kpi-sub">Idle Total: ${fmtDur(k.totalIdleSeconds || 0)}</div>
          </div>
          <div class="kpi-card amber">
            <div class="kpi-label">Errors &amp; Latency</div>
            <div class="kpi-val">${k.errorRate || 0}%</div>
            <div class="kpi-sub">${k.errors || 0} errors ${k.avgLatencyMs ? `• ${k.avgLatencyMs}ms avg` : ''}</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">🕒 24h IST Watch Time &amp; Runs</h3>
              <span class="badge badge-cyan">Peak Hour Analysis</span>
            </div>
            <div class="chart-box"><canvas id="tool-hourly-chart"></canvas></div>
          </div>
          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">🎛️ Sub-Features &amp; Options Used</h3>
              <span class="badge badge-indigo">${(data.subFeatures || []).length} tracked</span>
            </div>
            <div class="chart-box"><canvas id="tool-subfeat-chart"></canvas></div>
          </div>
        </div>

        <div id="tool-specific-ops-slot" style="margin-bottom:18px;"></div>

        <div class="grid-3">
          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">📦 Modes, Formats &amp; Sizes</h3></div>
            <div style="margin-bottom:12px;"><strong style="font-size:11.5px; color:var(--text-muted);">MODES</strong>
              <div class="chip-wrap" style="margin-top:6px;">${(data.modes || []).length ? data.modes.map(m => `<span class="chip">${esc(m.label)} (${m.count})</span>`).join('') : '<span class="mono" style="color:var(--text-dim);font-size:12px;">No mode data yet</span>'}</div>
            </div>
            <div style="margin-bottom:12px;"><strong style="font-size:11.5px; color:var(--text-muted);">OUTPUT FORMATS</strong>
              <div class="chip-wrap" style="margin-top:6px;">${(data.outputFormats || []).length ? data.outputFormats.map(f => `<span class="chip">${esc(f.label.toUpperCase())} (${f.count})</span>`).join('') : '<span class="mono" style="color:var(--text-dim);font-size:12px;">No export formats yet</span>'}</div>
            </div>
            <div><strong style="font-size:11.5px; color:var(--text-muted);">FILE SIZE BUCKETS</strong>
              <div class="chip-wrap" style="margin-top:6px;">${(data.sizeBuckets || []).length ? data.sizeBuckets.map(b => `<span class="chip">${esc(b.label)} (${b.count})</span>`).join('') : '<span class="mono" style="color:var(--text-dim);font-size:12px;">No size data yet</span>'}</div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">💻 Device &amp; Browser Error Matrix</h3></div>
            <div class="chip-wrap" style="margin-bottom:12px;">
              ${(data.devices || []).map(d => `<span class="badge badge-cyan">${esc(d.label)}: ${d.count}</span>`).join('')}
              ${(data.browsers || []).map(b => `<span class="badge badge-indigo">${esc(b.label)}: ${b.count}</span>`).join('')}
            </div>
            ${(data.errorMatrix && data.errorMatrix.length) ? data.errorMatrix.map(e => `
              <div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12px;">
                <span style="color:#fca5a5;">${esc(e.label)}</span>
                <span class="badge badge-red">${e.count}</span>
              </div>
            `).join('') : '<div style="color:var(--success); font-size:12.5px;">✅ Zero runtime errors recorded in this window.</div>'}
          </div>

          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">🔀 Blog Referrals &amp; Next Tool</h3></div>
            <div style="margin-bottom:10px;"><strong style="font-size:11.5px; color:var(--text-muted);">FROM BLOGS</strong>
              ${(data.blogSources || []).length ? data.blogSources.map(b => `<div class="mono" style="font-size:11.5px; margin-top:4px;">${esc(b.label)} (${b.count})</div>`).join('') : '<div class="mono" style="font-size:11.5px; color:var(--text-dim); margin-top:4px;">Direct / Homepage traffic</div>'}
            </div>
            <div><strong style="font-size:11.5px; color:var(--text-muted);">NEXT TOOL OPENED</strong>
              ${(data.nextTools || []).length ? data.nextTools.map(n => `<div class="mono" style="font-size:11.5px; margin-top:4px; color:var(--accent);">→ ${esc(n.label)} (${n.count})</div>`).join('') : '<div class="mono" style="font-size:11.5px; color:var(--text-dim); margin-top:4px;">No downstream hops yet</div>'}
            </div>
          </div>
        </div>

        <div class="grid-2">
          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">🏆 Top Signed-In Users on ${esc(meta.shortName)}</h3></div>
            <div class="table-wrap">
              <table class="mc-table">
                <thead><tr><th>User</th><th>Watch Time</th><th>Runs / DL</th><th>Top Sub-Features</th></tr></thead>
                <tbody>
                  ${(data.topUsers && data.topUsers.length) ? data.topUsers.map(u => `
                    <tr class="clickable" data-open-user="${esc(u.userId)}">
                      <td><strong>${esc(u.name)}</strong><div class="mono" style="font-size:11px; color:var(--text-muted);">${esc(u.email)}</div></td>
                      <td class="mono" style="color:var(--accent); font-weight:700;">${fmtDur(u.activeSeconds)}</td>
                      <td class="mono">${u.runs} runs / ${u.downloads} DL</td>
                      <td><div class="chip-wrap">${(u.topFeatures || []).slice(0, 3).map(f => `<span class="chip">${esc(f)}</span>`).join('')}</div></td>
                    </tr>
                  `).join('') : '<tr><td colspan="4" style="color:var(--text-muted); text-align:center; padding:20px;">No signed-in user sessions on this tool yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">📜 Recent Tool Sessions (IST)</h3></div>
            <div class="table-wrap" style="max-height:330px; overflow-y:auto;">
              <table class="mc-table">
                <thead><tr><th>Entity</th><th>Ended (IST)</th><th>Duration</th><th>Features</th></tr></thead>
                <tbody>
                  ${(data.recentSessions && data.recentSessions.length) ? data.recentSessions.map(s => `
                    <tr class="${s.userId ? 'clickable' : ''}" ${s.userId ? `data-open-user="${esc(s.userId)}"` : ''}>
                      <td><strong>${esc(s.userName)}</strong><div class="mono" style="font-size:10.5px; color:var(--text-dim);">${esc(s.deviceType)} • ${esc(s.browser)}</div></td>
                      <td class="mono" style="font-size:11px;">${fmtDateIst(s.endedAt)}</td>
                      <td class="mono" style="color:#34d399;">${fmtDur(s.activeSeconds)}</td>
                      <td><div class="chip-wrap">${(s.subFeatures || []).slice(0, 3).map(f => `<span class="chip">${esc(f)}</span>`).join('') || '-'}</div></td>
                    </tr>
                  `).join('') : '<tr><td colspan="4" style="color:var(--text-muted); text-align:center; padding:20px;">No sessions recorded yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      // Bind Tool Header Actions
      document.getElementById('tool-save-policy-btn').onclick = async () => {
        const mode = document.getElementById('tool-access-select').value;
        try {
          const patch = { toolPolicies: { [toolId]: { accessMode: mode, enabled: mode !== 'maintenance' } } };
          const res = await apiJson('/api/admin/tool-configs', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify(patch) });
          state.config = res.config;
          renderRail();
          toast(`${meta.shortName} policy saved: ${mode}`);
        } catch (err) { toast(err.message, false); }
      };

      document.getElementById('tool-edit-code-btn').onclick = () => {
        openDeployForFile(`public/tools/${meta.file}`);
      };

      document.querySelectorAll('[data-open-user]').forEach(el => {
        el.onclick = () => openUserDossier(el.dataset.openUser);
      });

      // Render Tool Charts
      renderChart('tool-hourly-chart', {
        type: 'bar',
        data: {
          labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`),
          datasets: [
            { label: 'Active Watch (sec)', data: data.hourlyWatch || [], backgroundColor: 'rgba(0, 242, 254, 0.5)', borderRadius: 4 },
            { label: 'Runs', type: 'line', data: data.hourlyRuns || [], borderColor: '#10b981', tension: 0.3 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#cbd5e1' } } },
          scales: {
            x: { ticks: { color: '#64748b' }, grid: { color: 'rgba(148,163,184,0.06)' } },
            y: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(148,163,184,0.08)' } }
          }
        }
      });

      const topSubs = (data.subFeatures || []).slice(0, 10);
      renderChart('tool-subfeat-chart', {
        type: 'bar',
        data: {
          labels: topSubs.length ? topSubs.map(x => x.label) : ['No feature events yet'],
          datasets: [{
            label: 'Uses',
            data: topSubs.length ? topSubs.map(x => x.count) : [0],
            backgroundColor: 'rgba(129, 140, 248, 0.65)',
            borderColor: '#818cf8',
            borderWidth: 1,
            borderRadius: 4
          }]
        },
        options: {
          indexAxis: 'y',
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(148,163,184,0.08)' } },
            y: { ticks: { color: '#e2e8f0' }, grid: { display: false } }
          }
        }
      });

      // Render Tool-Specific Ops Console
      await renderToolSpecificOpsPanel(meta, data);
    } catch (e) {
      stage.innerHTML = `<div class="panel" style="color:var(--danger);">Error loading tool workspace: ${esc(e.message)}</div>`;
    }
  }

  // --- Tool-Specific Ops Modules ---
  async function renderToolSpecificOpsPanel(meta, data) {
    const slot = document.getElementById('tool-specific-ops-slot');
    if (!slot) return;

    if (meta.opsPanel === 'qr_studio') {
      const subMap = {};
      (data.subFeatures || []).forEach(s => { subMap[s.label] = s.count; });
      const payloadTypes = meta.subFeatureGroups.payloadTypes;
      const studioModes = meta.subFeatureGroups.studioModes;

      slot.innerHTML = `
        <div class="panel">
          <div class="panel-head">
            <h3 class="panel-title">📱 QR Studio Feature Matrix (15 Payload Types × 4 Modes) &amp; PCQR1 Inspector</h3>
            <span class="badge badge-cyan">100% Client-Side Engine</span>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:8px;">4 STUDIO MODES</div>
              <div class="chip-wrap" style="margin-bottom:14px;">
                ${studioModes.map(m => `<span class="badge badge-indigo">${esc(m.toUpperCase())}: ${subMap['studio:' + m] || 0}</span>`).join('')}
              </div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:8px;">15 PAYLOAD ENCODERS HEAT</div>
              <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px;">
                ${payloadTypes.map(pt => {
                  const cnt = subMap['payload:' + pt] || 0;
                  return `<div style="padding:7px 9px; border-radius:8px; background:rgba(4,9,20,0.65); border:1px solid ${cnt > 0 ? 'var(--border-strong)' : 'var(--border)'}; display:flex; justify-content:space-between; font-size:12px;">
                    <span>${esc(pt.toUpperCase())}</span>
                    <span class="mono" style="color:${cnt > 0 ? 'var(--accent)' : 'var(--text-dim)'}">${cnt}</span>
                  </div>`;
                }).join('')}
              </div>
            </div>
            <div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:8px;">QR PAYLOAD / QUISHING SYNTAX INSPECTOR</div>
              <textarea id="qr-ops-payload" class="textarea" rows="4" style="width:100%;" placeholder="Paste any decoded QR string (URL, UPI://, WIFI:, BEGIN:VCARD, or PCQR1: encrypted header)..."></textarea>
              <button class="btn" id="qr-ops-inspect-btn" style="margin-top:8px;">Inspect QR Payload Structure</button>
              <div id="qr-ops-result" class="terminal-box" style="height:110px; margin-top:10px;">
                <div class="sys">> Ready to classify QR payload syntax &amp; check for quishing indicators.</div>
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById('qr-ops-inspect-btn').onclick = () => {
        const val = (document.getElementById('qr-ops-payload').value || '').trim();
        const box = document.getElementById('qr-ops-result');
        if (!val) return;
        let kind = 'Plain Text';
        if (/^PCQR1:/i.test(val)) kind = 'PixelCraft AES-GCM-256 Encrypted Secret Vault';
        else if (/^upi:\/\/pay/i.test(val)) kind = 'UPI Payment Intent';
        else if (/^WIFI:/i.test(val)) kind = 'Wi-Fi Configuration';
        else if (/^BEGIN:VCARD/i.test(val)) kind = 'vCard 3.0 Contact';
        else if (/^geo:/i.test(val)) kind = 'Geo Coordinates';
        else if (/^https?:\/\//i.test(val)) kind = 'Web URL';
        const suspicious = /(xn--|bit\.ly|tinyurl|@|\d+\.\d+\.\d+\.\d+)/i.test(val);
        box.innerHTML = `<div class="sys">> Detected Type: ${esc(kind)} (${val.length} chars)</div>` +
          `<div class="${suspicious ? 'warning' : 'success'}">> Heuristic Check: ${suspicious ? '⚠️ Shortener, IP, or Punycode indicator found' : '✅ Standard structure'}</div>`;
      };
    } else if (meta.opsPanel === 'pdf_vault') {
      slot.innerHTML = `
        <div class="panel">
          <div class="panel-head">
            <h3 class="panel-title">🔗 Live Hosted PDF Vault (public/uploads/pdf — 24h Auto-Purge)</h3>
            <button class="btn btn-green" id="pdf-vault-refresh">↻ Refresh Vault</button>
          </div>
          <div class="table-wrap">
            <table class="mc-table">
              <thead><tr><th>Short ID</th><th>Size</th><th>Uploaded (IST)</th><th>Remaining TTL</th><th>Actions</th></tr></thead>
              <tbody id="pdf-vault-tbody"><tr><td colspan="5" style="padding:18px; text-align:center;">Loading PDF vault...</td></tr></tbody>
            </table>
          </div>
        </div>
      `;
      const loadVault = async () => {
        const res = await apiJson('/api/admin/pdfs');
        const tb = document.getElementById('pdf-vault-tbody');
        if (!tb) return;
        if (!res.files || res.files.length === 0) {
          tb.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:20px;">No active PDFs stored on disk right now.</td></tr>';
          return;
        }
        tb.innerHTML = res.files.map(f => `
          <tr>
            <td class="mono" style="color:var(--accent);">${esc(f.id)}</td>
            <td class="mono">${Math.round(f.sizeBytes / 1024)} KB</td>
            <td class="mono" style="font-size:11.5px;">${fmtDateIst(f.createdAt)}</td>
            <td class="mono">${f.remainingMinutes} min left</td>
            <td>
              <a class="btn btn-ghost" href="${esc(f.viewerPath)}" target="_blank" style="padding:4px 9px; font-size:11px;">Open</a>
              <button class="btn btn-danger" data-del-pdf="${esc(f.id)}" style="padding:4px 9px; font-size:11px;">Force Delete</button>
            </td>
          </tr>
        `).join('');
        tb.querySelectorAll('[data-del-pdf]').forEach(b => {
          b.onclick = async () => {
            if (!confirm(`Permanently delete /p/${b.dataset.delPdf}?`)) return;
            await apiJson('/api/admin/pdfs/delete', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ id: b.dataset.delPdf }) });
            toast('PDF revoked & deleted');
            loadVault();
          };
        });
      };
      document.getElementById('pdf-vault-refresh').onclick = loadVault;
      await loadVault();
    } else if (meta.opsPanel === 'phishing_sandbox') {
      const cfg = state.config || (await apiJson('/api/admin/tool-configs')).config;
      state.config = cfg;
      slot.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🕸️ Live URL Threat Sandbox &amp; Custom Domain Lists</h3></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">ADMIN SANDBOX SCANNER (SSRF-PROTECTED)</div>
              <div style="display:flex; gap:8px;">
                <input id="phish-test-input" class="input" style="flex:1;" placeholder="https://suspicious-domain.example/login">
                <button class="btn" id="phish-test-btn">Scan URL</button>
              </div>
              <div id="phish-test-out" class="terminal-box" style="height:150px; margin-top:10px;">
                <div class="sys">> Enter any URL to test heuristic scoring &amp; custom domain rules.</div>
              </div>
            </div>
            <div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">BLOCKED DOMAINS (One per line)</div>
              <textarea id="phish-blocklist" class="textarea" rows="3" style="width:100%;">${esc((cfg.phishingBlocklist || []).join('\n'))}</textarea>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin:8px 0 6px;">TRUSTED ALLOWLIST DOMAINS (One per line)</div>
              <textarea id="phish-allowlist" class="textarea" rows="2" style="width:100%;">${esc((cfg.phishingAllowlist || []).join('\n'))}</textarea>
              <button class="btn btn-green" id="phish-save-lists" style="margin-top:8px;">Save Domain Policies</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('phish-test-btn').onclick = async () => {
        const u = document.getElementById('phish-test-input').value.trim();
        const out = document.getElementById('phish-test-out');
        if (!u) return;
        try {
          const r = await apiJson('/api/admin/phishing/test', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ url: u }) });
          out.innerHTML = `<div class="sys">> Domain: ${esc(r.domain)}</div><div class="${r.riskScore >= 70 ? 'error' : 'success'}">> Risk Score: ${r.riskScore}/100</div><div class="sys">> Flags: ${esc(JSON.stringify(r.heuristics))}</div>`;
        } catch (err) { out.innerHTML = `<div class="error">> ${esc(err.message)}</div>`; }
      };
      document.getElementById('phish-save-lists').onclick = async () => {
        const block = document.getElementById('phish-blocklist').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const allow = document.getElementById('phish-allowlist').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const res = await apiJson('/api/admin/tool-configs', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ phishingBlocklist: block, phishingAllowlist: allow }) });
        state.config = res.config;
        toast('Phishing blocklist & allowlist updated');
      };
    } else if (meta.opsPanel === 'seal_verifier') {
      slot.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🛡️ Cryptographic HMAC-SHA256 Seal &amp; Hash Inspector</h3></div>
          <div class="grid-2" style="margin-bottom:10px;">
            <div>
              <div class="dropzone-box" id="mc-seal-drop">
                <div style="font-size:24px;">🛡️</div>
                <strong>Drop Sanitized Image Here</strong>
                <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">Verifies Dual-Anchor EXIF + Pixel-Domain Seal (/api/tools/verify-seal)</div>
              </div>
              <input type="file" id="mc-seal-file" accept="image/*" style="display:none;">
            </div>
            <div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">MANUAL 64-HEX HASH / PIXELCRAFT_VERIFIED AUDIT</div>
              <input id="mc-seal-hash-in" class="input" style="width:100%;" placeholder="Paste 64-char SHA-256 HMAC or Pixelcraft_Verified_...">
              <button class="btn" id="mc-seal-hash-btn" style="margin-top:10px;">Audit Hash Signature</button>
            </div>
          </div>
          <div id="mc-seal-term" class="terminal-box" style="height:170px;">
            <div class="sys">> Cryptographic Seal Inspector ready.</div>
          </div>
        </div>
      `;
      initSealVerifierModule();
    } else if (meta.opsPanel === 'forensic_decoder') {
      slot.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🔍 Blind QIM / Audio / Decoy Watermark Forensic Decoder</h3></div>
          <div class="dropzone-box" id="mc-forensic-drop">
            <strong>Click or Drop Media to Extract Embedded Session / Forensic ID</strong>
            <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">Supports JPG, PNG, WEBP, MP4, WEBM, WAV, MP3</div>
          </div>
          <input type="file" id="mc-forensic-file" accept="image/*,video/*,audio/*" style="display:none;">
          <canvas id="mc-forensic-canvas" style="display:none;"></canvas>
          <div id="mc-forensic-term" class="terminal-box" style="height:170px; margin-top:12px;">
            <div class="sys">> PixelCraft Blind Forensic Decoder ready.</div>
          </div>
        </div>
      `;
      initForensicDecoderModule();
    } else if (meta.opsPanel === 'ai_dubbing_ops') {
      slot.innerHTML = `
        <div class="panel">
          <div class="panel-head">
            <h3 class="panel-title">🎙️ AI Dubbing Engine Health &amp; Language Pipeline</h3>
            <button class="btn" id="dub-run-diag">Run Live Pipeline Check</button>
          </div>
          <div id="dub-diag-box" class="chip-wrap">
            <span class="badge badge-cyan">Whisper-Large-v3 (Groq)</span>
            <span class="badge badge-indigo">Qwen3.8-27B Translation</span>
            <span class="badge badge-green">Google TTS + FFmpeg Mux</span>
          </div>
        </div>
      `;
      document.getElementById('dub-run-diag').onclick = async () => {
        const res = await apiJson('/api/admin/run-diagnostics', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({}) });
        const box = document.getElementById('dub-diag-box');
        if (box && res.checks) {
          box.innerHTML = `<span class="badge ${res.checks.ffmpeg.ok ? 'badge-green' : 'badge-red'}">FFmpeg: ${esc(res.checks.ffmpeg.detail)}</span>` +
            `<span class="badge ${res.checks.mongodb.ok ? 'badge-green' : 'badge-amber'}">DB: ${esc(res.checks.mongodb.detail)}</span>`;
        }
      };
    }
  }

  // --- Seal Verifier & QIM Forensic Helpers ---
  function initSealVerifierModule() {
    const drop = document.getElementById('mc-seal-drop');
    const fileIn = document.getElementById('mc-seal-file');
    const term = document.getElementById('mc-seal-term');
    const log = (m, c = '') => {
      if (!term) return;
      const d = document.createElement('div');
      d.className = c;
      d.textContent = '> ' + m;
      term.appendChild(d);
      term.scrollTop = term.scrollHeight;
    };
    if (drop && fileIn) {
      drop.onclick = () => fileIn.click();
      fileIn.onchange = async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        log(`Inspecting ${f.name} (${Math.round(f.size / 1024)} KB)...`, 'sys');
        const fd = new FormData();
        fd.append('image', f);
        try {
          const r = await fetch('/api/tools/verify-seal', { method: 'POST', body: fd });
          const data = await r.json();
          if (data.verified) {
            log(`VERIFIED AUTHENTIC (${data.sealSource || 'HMAC-SHA256'})`, 'success');
            log(`SEAL HASH: ${data.sealHash}`, 'success');
          } else {
            log(`UNVERIFIED: ${data.message || 'No valid PixelCraft seal found'}`, 'error');
          }
        } catch (err) { log(`Network error: ${err.message}`, 'error'); }
      };
    }
    const btn = document.getElementById('mc-seal-hash-btn');
    if (btn) {
      btn.onclick = () => {
        const raw = (document.getElementById('mc-seal-hash-in').value || '').trim();
        const hash = raw.replace(/^Pixelcraft_Verified_/i, '').trim();
        if (/^[a-f0-9]{64}$/i.test(hash)) log(`VALID 256-bit HMAC hex signature: ${hash}`, 'success');
        else log(`MALFORMED HASH (${hash.length} chars, expected 64 hex)`, 'error');
      };
    }
  }

  function initForensicDecoderModule() {
    const drop = document.getElementById('mc-forensic-drop');
    const fileIn = document.getElementById('mc-forensic-file');
    const term = document.getElementById('mc-forensic-term');
    const canvas = document.getElementById('mc-forensic-canvas');
    if (!drop || !fileIn || !canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const log = (m, c = '') => {
      const d = document.createElement('div');
      d.className = c;
      d.textContent = '> ' + m;
      term.appendChild(d);
      term.scrollTop = term.scrollHeight;
    };
    drop.onclick = () => fileIn.click();
    fileIn.onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      log(`Decoding ${file.name}...`, 'sys');
      if (file.type.startsWith('image/')) {
        const img = new Image();
        img.onload = () => {
          canvas.width = img.width; canvas.height = img.height;
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, img.width, img.height).data;
          const bytes = []; let cur = 0; let bc = 0;
          for (let i = 0; i < Math.min(1200, data.length); i += 4) {
            const bit = ((data[i] & 1) + (data[i + 1] & 1) + (data[i + 2] & 1) >= 2) ? 1 : 0;
            cur = (cur << 1) | bit; bc++;
            if (bc === 8) { bytes.push(cur); cur = 0; bc = 0; }
          }
          const txt = new TextDecoder().decode(new Uint8Array(bytes));
          const idx = txt.indexOf('PXCADMIN|');
          if (idx !== -1 && txt.indexOf('|END', idx) !== -1) {
            log(`CRITICAL MATCH DECOY ID: ${txt.substring(idx + 9, txt.indexOf('|END', idx))}`, 'success');
          } else {
            log('Scanned LSB decoy header: no PXCADMIN tag found.', 'warning');
          }
        };
        img.src = URL.createObjectURL(file);
      } else {
        log('Media queued — audio/video QIM scan ready.', 'sys');
      }
    };
  }

  // --- 5. ACCESS CONTROLS, BROADCASTS & TELEGRAM RULES ---
  async function renderAccessAndBroadcastView() {
    const stage = document.getElementById('mc-stage');
    const data = await apiJson('/api/admin/tool-configs');
    state.config = data.config;
    const cfg = data.config;
    const b = cfg.siteBroadcast || {};
    const tr = cfg.telegramRules || {};

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>🎛️ Per-Tool Access Controls, Site Broadcasts &amp; Telegram Rules</h2>
          <p class="stage-sub">Control access mode &amp; rate limits individually across all 15 tools, push live notices, and tune Telegram alerts</p>
        </div>
        <div class="stage-actions">
          <button class="btn" id="tg-test-btn">📲 Send Test Telegram Ping</button>
          <button class="btn btn-green" id="save-all-policies-btn">💾 Save All Policies</button>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">📢 Live Site Announcement / Broadcast Push</h3></div>
          <div style="display:grid; gap:10px;">
            <label style="display:flex; align-items:center; gap:8px; font-size:13px;">
              <input type="checkbox" id="bc-enabled" ${b.enabled ? 'checked' : ''}> Enable Live Broadcast Banner
            </label>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
              <select id="bc-scope" class="select">
                <option value="all" ${b.scope === 'all' ? 'selected' : ''}>Global (All Pages &amp; Tools)</option>
                ${TOOLS.map(t => `<option value="${esc(t.toolId)}" ${b.scope === t.toolId ? 'selected' : ''}>Only ${esc(t.shortName)}</option>`).join('')}
              </select>
              <select id="bc-severity" class="select">
                <option value="info" ${b.severity === 'info' ? 'selected' : ''}>Info (Cyan)</option>
                <option value="warning" ${b.severity === 'warning' ? 'selected' : ''}>Warning (Amber)</option>
                <option value="critical" ${b.severity === 'critical' ? 'selected' : ''}>Critical (Red)</option>
              </select>
            </div>
            <input id="bc-msg" class="input" maxlength="300" placeholder="Announcement message shown to visitors..." value="${esc(b.message || '')}">
            <button class="btn btn-green" id="bc-save-btn">Push Broadcast Config</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🤖 Telegram Alert Rules</h3></div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; font-size:13px;">
            <label><input type="checkbox" id="tg-signup" ${tr.newSignup ? 'checked' : ''}> New Google Signups</label>
            <label><input type="checkbox" id="tg-trap" ${tr.honeytokenTrigger ? 'checked' : ''}> Honeytoken Trap Triggers</label>
            <label><input type="checkbox" id="tg-err" ${tr.highErrorSpike ? 'checked' : ''}> Tool Error Spikes</label>
            <label><input type="checkbox" id="tg-mem" ${tr.highMemory ? 'checked' : ''}> High Server Memory</label>
            <label><input type="checkbox" id="tg-bak" ${tr.dailyBackup ? 'checked' : ''}> Daily Database Backups</label>
            <label><input type="checkbox" id="tg-adm" ${tr.adminAction ? 'checked' : ''}> Admin Audit Actions</label>
          </div>
          <button class="btn" id="tg-save-btn" style="margin-top:14px;">Save Telegram Rules</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3 class="panel-title">🔐 15-Tool Access &amp; Maintenance Matrix</h3></div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Tool</th><th>Access Mode</th><th>Rate Limit (/min)</th><th>Maintenance Banner Message</th></tr></thead>
            <tbody>
              ${TOOLS.map(t => {
                const pol = (cfg.toolPolicies && cfg.toolPolicies[t.toolId]) || { accessMode: 'public', rateLimitPerMin: 30, maintenanceMessage: '' };
                return `
                  <tr>
                    <td><strong>${t.icon} ${esc(t.name)}</strong></td>
                    <td>
                      <select class="select pol-mode" data-tid="${esc(t.toolId)}">
                        <option value="public" ${pol.accessMode === 'public' ? 'selected' : ''}>Public</option>
                        <option value="login_required" ${pol.accessMode === 'login_required' ? 'selected' : ''}>Login Required</option>
                        <option value="maintenance" ${pol.accessMode === 'maintenance' ? 'selected' : ''}>Maintenance</option>
                      </select>
                    </td>
                    <td><input type="number" class="input pol-rate" data-tid="${esc(t.toolId)}" value="${pol.rateLimitPerMin || 30}" min="1" max="1000" style="width:90px;"></td>
                    <td><input type="text" class="input pol-msg" data-tid="${esc(t.toolId)}" value="${esc(pol.maintenanceMessage || '')}" style="width:100%; min-width:260px;"></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('bc-save-btn').onclick = async () => {
      const res = await apiJson('/api/admin/tool-configs', {
        method: 'POST', headers: csrfHeaders(),
        body: JSON.stringify({
          siteBroadcast: {
            enabled: document.getElementById('bc-enabled').checked,
            scope: document.getElementById('bc-scope').value,
            severity: document.getElementById('bc-severity').value,
            message: document.getElementById('bc-msg').value
          }
        })
      });
      state.config = res.config;
      toast('Site broadcast updated');
    };

    document.getElementById('tg-save-btn').onclick = async () => {
      const res = await apiJson('/api/admin/tool-configs', {
        method: 'POST', headers: csrfHeaders(),
        body: JSON.stringify({
          telegramRules: {
            newSignup: document.getElementById('tg-signup').checked,
            honeytokenTrigger: document.getElementById('tg-trap').checked,
            highErrorSpike: document.getElementById('tg-err').checked,
            highMemory: document.getElementById('tg-mem').checked,
            dailyBackup: document.getElementById('tg-bak').checked,
            adminAction: document.getElementById('tg-adm').checked
          }
        })
      });
      state.config = res.config;
      toast('Telegram rules saved');
    };

    document.getElementById('tg-test-btn').onclick = async () => {
      try {
        const r = await apiJson('/api/admin/telegram/test', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({}) });
        toast(r.message, r.success);
      } catch (err) { toast(err.message, false); }
    };

    document.getElementById('save-all-policies-btn').onclick = async () => {
      const toolPolicies = {};
      document.querySelectorAll('.pol-mode').forEach(sel => {
        const tid = sel.dataset.tid;
        const rate = document.querySelector(`.pol-rate[data-tid="${tid}"]`)?.value || 30;
        const msg = document.querySelector(`.pol-msg[data-tid="${tid}"]`)?.value || '';
        toolPolicies[tid] = { accessMode: sel.value, rateLimitPerMin: Number(rate), maintenanceMessage: msg, enabled: sel.value !== 'maintenance' };
      });
      const res = await apiJson('/api/admin/tool-configs', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ toolPolicies }) });
      state.config = res.config;
      renderRail();
      toast('All 15 tool policies saved!');
    };
  }

  // --- 6. ACTIVE DEFENSE, HONEYTOKENS & RETENTION ---
  async function renderHoneytokensAndRetentionView() {
    const stage = document.getElementById('mc-stage');
    const [htRes, retStatus, retLogs] = await Promise.all([
      apiJson('/api/admin/honeytokens'),
      apiJson('/api/admin/retention/status'),
      apiJson('/api/admin/retention/traplogs?limit=40')
    ]);
    const m = retStatus.metrics || {};

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>🍯 Active Defense, Honeytokens &amp; Legal Preservation</h2>
          <p class="stage-sub">Generate decoy canary API tokens, monitor trap hits, and enforce CERT-In 180d retention &amp; legal holds</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Active Stored PDFs</div><div class="kpi-val">${m.storedPdfCount || 0}</div><div class="kpi-sub">24h Purge Policy</div></div>
        <div class="kpi-card indigo"><div class="kpi-label">Security Trap Logs</div><div class="kpi-val">${m.totalTrapLogs || 0}</div><div class="kpi-sub">180d Auto-TTL</div></div>
        <div class="kpi-card danger"><div class="kpi-label">Active Legal Holds</div><div class="kpi-val">${m.activeLegalHolds || 0}</div><div class="kpi-sub">Expiry Suspended</div></div>
        <div class="kpi-card emerald"><div class="kpi-label">Planted Honeytokens</div><div class="kpi-val">${(htRes.tokens || []).length}</div><div class="kpi-sub">Canary Traps</div></div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head"><h3 class="panel-title">🗝️ Decoy Canary Honeytoken Generator</h3></div>
        <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:14px;">
          <input id="ht-prefix" class="input" value="pk_canary" placeholder="Prefix" style="width:140px;">
          <input id="ht-desc" class="input" placeholder="Trap description (e.g. Fake Admin Backup Key in JS comment)" style="flex:1; min-width:260px;">
          <button class="btn btn-amber" id="ht-create-btn">+ Generate Honeytoken</button>
        </div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Token Value</th><th>Description</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${(htRes.tokens && htRes.tokens.length) ? htRes.tokens.map(t => `
                <tr>
                  <td class="mono" style="color:var(--accent); font-size:12px;">${esc(t.tokenValue)}</td>
                  <td>${esc(t.description)}</td>
                  <td>${t.isActive ? '<span class="badge badge-green">ARMED</span>' : '<span class="badge badge-red">DISARMED</span>'}</td>
                  <td><button class="btn btn-ghost ht-toggle-btn" data-id="${esc(t._id)}" data-next="${!t.isActive}">${t.isActive ? 'Disable' : 'Enable'}</button></td>
                </tr>
              `).join('') : '<tr><td colspan="4" style="color:var(--text-muted); text-align:center; padding:18px;">No honeytokens generated (or MongoDB disconnected).</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3 class="panel-title">⚖️ Security Trap Logs &amp; Legal Holds</h3>
          <button class="btn" id="ret-export-json-btn">Export Evidence JSON</button>
        </div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Timestamp (IST)</th><th>IP</th><th>Endpoint</th><th>Location / ISP</th><th>Preservation</th><th>Hold Action</th></tr></thead>
            <tbody>
              ${(retLogs.logs && retLogs.logs.length) ? retLogs.logs.map(l => `
                <tr>
                  <td class="mono" style="font-size:11.5px;">${fmtDateIst(l.timestamp)}</td>
                  <td class="mono">${esc((l.ipAddress || '').replace(/(\d+)\.(\d+)$/, 'xxx.xxx'))}</td>
                  <td class="mono">${esc(l.method)} ${esc(l.endpoint)}</td>
                  <td>${esc(l.location)} / ${esc(l.isp)}</td>
                  <td>${l.legalHold ? `<span class="badge badge-red">LEGAL HOLD</span><div style="font-size:11px; color:var(--text-muted);">${esc(l.legalHoldReason)}</div>` : '<span class="badge badge-green">180d Auto-TTL</span>'}</td>
                  <td>
                    <button class="btn ${l.legalHold ? 'btn-green' : 'btn-danger'} ret-hold-btn" data-id="${esc(l._id)}" data-hold="${!l.legalHold}">${l.legalHold ? 'Release Hold' : 'Place Hold'}</button>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">No trap intrusion logs recorded.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('ht-create-btn').onclick = async () => {
      try {
        await apiJson('/api/admin/honeytokens', {
          method: 'POST', headers: csrfHeaders(),
          body: JSON.stringify({ prefix: document.getElementById('ht-prefix').value, description: document.getElementById('ht-desc').value })
        });
        toast('Honeytoken generated & armed!');
        renderHoneytokensAndRetentionView();
      } catch (err) { toast(err.message, false); }
    };

    document.querySelectorAll('.ht-toggle-btn').forEach(b => {
      b.onclick = async () => {
        await apiJson('/api/admin/honeytokens/toggle', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ id: b.dataset.id, isActive: b.dataset.next === 'true' }) });
        renderHoneytokensAndRetentionView();
      };
    });

    document.querySelectorAll('.ret-hold-btn').forEach(b => {
      b.onclick = async () => {
        const enable = b.dataset.hold === 'true';
        let reason = '';
        if (enable) {
          reason = prompt('Enter Legal Preservation Justification (min 5 chars):') || '';
          if (reason.trim().length < 5) return;
        }
        await apiJson('/api/admin/retention/toggle-hold', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ logId: b.dataset.id, enableHold: enable, reason: reason.trim() }) });
        toast(enable ? 'Legal hold placed' : 'Legal hold released');
        renderHoneytokensAndRetentionView();
      };
    });

    document.getElementById('ret-export-json-btn').onclick = () => {
      const blob = new Blob([JSON.stringify(retLogs.logs || [], null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `pixelcraft_trap_evidence_${Date.now()}.json`;
      a.click();
    };
  }

  // --- 7. CONTACT INQUIRIES ---
  async function renderContactsView() {
    const stage = document.getElementById('mc-stage');
    const data = await apiJson('/api/admin/contact-messages?page=1&limit=50');
    const msgs = data.messages || [];

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>📬 Contact Inquiries &amp; Support Tickets (${data.total || msgs.length})</h2>
          <p class="stage-sub">Visitor messages, client telemetry &amp; direct reply workflow</p>
        </div>
        <div class="stage-actions">
          <input id="contact-q" class="input" placeholder="Search sender, email, message...">
          <button class="btn btn-green" id="contact-ref">↻ Refresh</button>
        </div>
      </div>
      <div class="panel">
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Date (IST)</th><th>Sender</th><th>IP / Device</th><th>Message</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody id="contacts-table-body"></tbody>
          </table>
        </div>
      </div>
    `;

    const draw = () => {
      const q = (document.getElementById('contact-q').value || '').toLowerCase();
      const rows = msgs.filter(m => !q || (m.name || '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q) || (m.message || '').toLowerCase().includes(q));
      const tb = document.getElementById('contacts-table-body');
      tb.innerHTML = rows.length ? rows.map(m => `
        <tr>
          <td class="mono" style="font-size:11.5px;">${fmtDateIst(m.createdAt)}</td>
          <td><strong>${esc(m.name)}</strong><div class="mono" style="font-size:11.5px; color:var(--accent);">${esc(m.email)}</div></td>
          <td class="mono" style="font-size:11px;">${esc(m.clientIp)}<div style="color:var(--text-dim);">${esc((m.userAgent || '').slice(0, 36))}</div></td>
          <td style="max-width:360px; white-space:pre-wrap;">${esc(m.message)}</td>
          <td>${m.emailDelivered ? '<span class="badge badge-green">Delivered</span>' : '<span class="badge badge-cyan">Stored</span>'}</td>
          <td>
            <a class="btn btn-green" href="mailto:${encodeURIComponent(m.email || '')}?subject=${encodeURIComponent('Re: PixelCraft AI Support')}" target="_blank" style="padding:4px 9px;">Reply</a>
            <button class="btn btn-danger del-contact" data-id="${esc(m._id)}" style="padding:4px 9px;">🗑️</button>
          </td>
        </tr>
      `).join('') : '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:24px;">No inquiries found.</td></tr>';

      tb.querySelectorAll('.del-contact').forEach(b => {
        b.onclick = async () => {
          if (!confirm('Delete this inquiry?')) return;
          await apiJson('/api/admin/contact-messages/delete', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ id: b.dataset.id }) });
          toast('Inquiry deleted');
          renderContactsView();
        };
      });
    };

    document.getElementById('contact-q').oninput = draw;
    document.getElementById('contact-ref').onclick = renderContactsView;
    draw();
  }

  // --- 8. TOOL SUGGESTIONS INBOX ---
  async function renderSuggestionsView() {
    const stage = document.getElementById('mc-stage');
    const data = await apiJson('/api/admin/suggestions');
    const list = data.suggestions || [];

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>💡 Tool Suggestions &amp; Search Demand (${list.length})</h2>
          <p class="stage-sub">Track what new tools users request and search for</p>
        </div>
      </div>
      <div class="panel">
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Date (IST)</th><th>Suggested Tool</th><th>Search Query</th><th>Description</th><th>Status</th><th>Admin Note</th></tr></thead>
            <tbody>
              ${list.length ? list.map(s => `
                <tr>
                  <td class="mono" style="font-size:11px;">${fmtDateIst(s.createdAt)}</td>
                  <td><strong style="color:#fff;">${esc(s.toolName)}</strong><div class="mono" style="font-size:11px; color:var(--text-muted);">${esc(s.email || 'Anonymous')}</div></td>
                  <td><span class="chip">${esc(s.searchQuery || '-')}</span></td>
                  <td style="max-width:300px;">${esc(s.description)}</td>
                  <td>
                    <select class="select sug-status" data-id="${esc(s._id || '')}">
                      ${['new', 'planned', 'built', 'archived'].map(st => `<option value="${st}" ${(s.status || 'new') === st ? 'selected' : ''}>${st.toUpperCase()}</option>`).join('')}
                    </select>
                  </td>
                  <td style="display:flex; gap:6px; align-items:center;">
                    <input class="input sug-note" data-id="${esc(s._id || '')}" value="${esc(s.adminNote || '')}" placeholder="Note..." style="width:150px;">
                    <button class="btn sug-save" data-id="${esc(s._id || '')}" style="padding:6px 10px;">Save</button>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:24px;">No tool suggestions yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.querySelectorAll('.sug-save').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        if (!id) return toast('MongoDB needed to update file-fallback suggestions', false);
        const status = document.querySelector(`.sug-status[data-id="${id}"]`).value;
        const adminNote = document.querySelector(`.sug-note[data-id="${id}"]`).value;
        await apiJson('/api/admin/suggestions/update', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ id, status, adminNote }) });
        toast('Suggestion updated');
      };
    });
  }

  // --- 9. GSC SEO CENTER ---
  async function renderGscView() {
    const stage = document.getElementById('mc-stage');
    const res = await apiJson('/api/admin/gsc/summary');
    const g = res.gscSummary || {};
    const tot = g.totals || {};

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>📈 Google Search Console SEO Center</h2>
          <p class="stage-sub">Import GSC CSV exports (pages.csv or queries.csv) to enrich all 15 tool workspaces with search metrics</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Total GSC Clicks</div><div class="kpi-val">${tot.clicks || 0}</div></div>
        <div class="kpi-card indigo"><div class="kpi-label">Total Impressions</div><div class="kpi-val">${tot.impressions || 0}</div></div>
        <div class="kpi-card emerald"><div class="kpi-label">Average CTR</div><div class="kpi-val">${tot.ctr || 0}%</div></div>
        <div class="kpi-card amber"><div class="kpi-label">Avg Position</div><div class="kpi-val">${tot.avgPosition || 0}</div></div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head"><h3 class="panel-title">📥 Import GSC CSV (Pages or Queries)</h3></div>
        <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
          <select id="gsc-type" class="select"><option value="pages">Pages CSV (Top pages, Clicks, Impressions, CTR, Position)</option><option value="queries">Queries CSV (Top queries, Clicks, Impressions, CTR, Position)</option></select>
          <input type="file" id="gsc-file" accept=".csv,text/csv" class="input">
          <button class="btn btn-green" id="gsc-import-btn">Import CSV</button>
        </div>
        <textarea id="gsc-csv-text" class="textarea" rows="4" style="width:100%;" placeholder="Or paste CSV content directly here..."></textarea>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🔗 Tool Pages Ranking (${(g.pages || []).length})</h3></div>
          <div class="table-wrap" style="max-height:300px; overflow-y:auto;">
            <table class="mc-table">
              <thead><tr><th>Page</th><th>Clicks</th><th>Impr</th><th>CTR</th><th>Pos</th></tr></thead>
              <tbody>
                ${(g.pages || []).slice(0, 40).map(p => `<tr><td class="mono" style="font-size:11.5px;">${esc(p.page)}</td><td class="mono">${p.clicks}</td><td class="mono">${p.impressions}</td><td class="mono">${p.ctr}%</td><td class="mono">${p.position}</td></tr>`).join('') || '<tr><td colspan="5" style="color:var(--text-muted); padding:16px;">No GSC pages imported yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🔍 Top Search Queries (${(g.topQueries || []).length})</h3></div>
          <div class="table-wrap" style="max-height:300px; overflow-y:auto;">
            <table class="mc-table">
              <thead><tr><th>Query</th><th>Clicks</th><th>Impr</th><th>CTR</th><th>Pos</th></tr></thead>
              <tbody>
                ${(g.topQueries || []).slice(0, 40).map(q => `<tr><td>${esc(q.query)}</td><td class="mono">${q.clicks}</td><td class="mono">${q.impressions}</td><td class="mono">${q.ctr}%</td><td class="mono">${q.position}</td></tr>`).join('') || '<tr><td colspan="5" style="color:var(--text-muted); padding:16px;">No GSC queries imported yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('gsc-file').onchange = async (e) => {
      const f = e.target.files[0];
      if (f) document.getElementById('gsc-csv-text').value = await f.text();
    };
    document.getElementById('gsc-import-btn').onclick = async () => {
      try {
        await apiJson('/api/admin/gsc/import', {
          method: 'POST', headers: csrfHeaders(),
          body: JSON.stringify({ type: document.getElementById('gsc-type').value, csvText: document.getElementById('gsc-csv-text').value })
        });
        toast('GSC CSV imported & mapped to tools!');
        renderGscView();
      } catch (err) { toast(err.message, false); }
    };
  }

  // --- 10. SYSTEM HEALTH, DIAGNOSTICS, BACKUPS & AUDIT LOG ---
  async function renderHealthView() {
    const stage = document.getElementById('mc-stage');
    const [h, audit] = await Promise.all([
      apiJson('/api/admin/system-health'),
      apiJson('/api/admin/audit-logs')
    ]);
    const rt = h.runtime || {};
    const mem = rt.memory || {};
    const integ = h.integrations || {};

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>🖥️ System Health, Engine Diagnostics, Backups &amp; Audit Log</h2>
          <p class="stage-sub">Runtime ${esc(rt.nodeVersion)} • Platform ${esc(rt.platform)} • Uptime ${fmtDur(rt.uptimeSeconds)}</p>
        </div>
        <div class="stage-actions">
          <button class="btn" id="run-diag-btn">🧪 Run Live Engine Diagnostics</button>
          <button class="btn btn-green" id="trigger-backup-btn">💾 Trigger Manual Backup</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Node Heap Memory</div><div class="kpi-val">${mem.heapUsedMb || 0} MB</div><div class="kpi-sub">Total Heap: ${mem.heapTotalMb || 0} MB • RSS: ${mem.rssMb || 0} MB</div></div>
        <div class="kpi-card ${h.database.readyState === 1 ? 'emerald' : 'amber'}"><div class="kpi-label">MongoDB Status</div><div class="kpi-val">${esc(h.database.statusLabel)}</div><div class="kpi-sub">${h.database.readyState === 1 ? 'Primary store active' : 'Local resilient fallback active'}</div></div>
        <div class="kpi-card indigo"><div class="kpi-label">Daily Snapshots</div><div class="kpi-val">${(h.backups || []).length}</div><div class="kpi-sub">30-Day Rolling Window</div></div>
        <div class="kpi-card"><div class="kpi-label">Integrations Ready</div><div class="kpi-val">${Object.values(integ).filter(Boolean).length} / ${Object.keys(integ).length}</div><div class="kpi-sub">Keys Verified Server-Side</div></div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🔌 Service &amp; Native Engine Status</h3></div>
          <div class="chip-wrap" style="margin-bottom:12px;">
            ${Object.entries(integ).map(([k, ok]) => `<span class="badge ${ok ? 'badge-green' : 'badge-amber'}">${esc(k)}: ${ok ? 'READY' : 'UNSET'}</span>`).join('')}
          </div>
          <div id="diag-output" class="terminal-box" style="height:160px;">
            <div class="sys">> Click "Run Live Engine Diagnostics" to test FFmpeg, Python, Sharp, WCTSE &amp; AVR-Shield.</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">💾 Database Snapshots (backups/)</h3></div>
          <div class="table-wrap" style="max-height:220px; overflow-y:auto;">
            <table class="mc-table">
              <thead><tr><th>File</th><th>Size</th><th>Modified</th><th>Download</th></tr></thead>
              <tbody>
                ${(h.backups || []).map(b => `
                  <tr>
                    <td class="mono" style="font-size:11.5px;">${esc(b.filename)}</td>
                    <td class="mono">${b.sizeKb} KB</td>
                    <td class="mono" style="font-size:11px;">${fmtDateIst(b.modifiedAt)}</td>
                    <td><a class="btn btn-ghost" href="/api/admin/backups/download/${encodeURIComponent(b.filename)}" style="padding:4px 9px; font-size:11px;">⬇ JSON</a></td>
                  </tr>
                `).join('') || '<tr><td colspan="4" style="color:var(--text-muted); padding:16px;">No backups found.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3 class="panel-title">📜 Immutable Admin Audit Log</h3></div>
        <div class="table-wrap" style="max-height:280px; overflow-y:auto;">
          <table class="mc-table">
            <thead><tr><th>Time (IST)</th><th>Action</th><th>Target</th><th>Summary</th></tr></thead>
            <tbody>
              ${(audit.logs || []).map(a => `
                <tr>
                  <td class="mono" style="font-size:11px;">${fmtDateIst(a.timestamp)}</td>
                  <td><span class="badge badge-cyan">${esc(a.action)}</span></td>
                  <td class="mono" style="font-size:11.5px;">${esc(a.targetId || a.targetType)}</td>
                  <td>${esc(a.summary)}</td>
                </tr>
              `).join('') || '<tr><td colspan="4" style="color:var(--text-muted); padding:18px;">No audit actions recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('run-diag-btn').onclick = async () => {
      const box = document.getElementById('diag-output');
      box.innerHTML = `<div class="sys">> Running diagnostics...</div>`;
      const res = await apiJson('/api/admin/run-diagnostics', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({}) });
      box.innerHTML = Object.entries(res.checks || {}).map(([name, c]) =>
        `<div class="${c.ok ? 'success' : 'error'}">> ${esc(name.toUpperCase())}: ${c.ok ? 'OK' : 'FAIL'} — ${esc(c.detail)} ${c.latencyMs ? `(${c.latencyMs}ms)` : ''}</div>`
      ).join('');
    };

    document.getElementById('trigger-backup-btn').onclick = async () => {
      try {
        const res = await apiJson('/api/admin/backups/trigger', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({}) });
        toast(res.message);
        renderHealthView();
      } catch (err) { toast(err.message, false); }
    };
  }

  // --- 11. DEPLOYMENT HUB ---
  async function openDeployForFile(targetPath) {
    await switchView('deploy');
    await loadDeployFile(targetPath);
  }

  async function renderDeployView() {
    const stage = document.getElementById('mc-stage');
    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>💻 Deployment Hub (CodeMirror Live Editor)</h2>
          <p class="stage-sub">Inspect and deploy non-executable HTML/CSS/settings with automatic .bak rollback creation</p>
        </div>
        <div class="stage-actions">
          <button class="btn btn-ghost" id="dep-preview-btn" style="display:none;">Preview HTML</button>
          <button class="btn btn-green" id="dep-save-btn" style="display:none;">Deploy Gravity</button>
        </div>
      </div>

      <div class="panel" style="padding:0; overflow:hidden; display:grid; grid-template-columns:250px 1fr; height:calc(100vh - 180px);">
        <div style="background:rgba(4,8,18,0.85); border-right:1px solid var(--border); overflow-y:auto; padding:12px;">
          <input id="dep-file-filter" class="input" placeholder="Filter files..." style="width:100%; margin-bottom:10px; font-size:12px;">
          <div id="dep-file-list">Loading files...</div>
        </div>
        <div style="display:flex; flex-direction:column; background:#282a36; min-width:0;">
          <div style="padding:9px 14px; background:rgba(0,0,0,0.45); border-bottom:1px solid #444; font-size:12px;" class="mono" id="dep-current-label">Select a project file to inspect or edit</div>
          <div style="flex:1; position:relative; overflow:hidden;"><textarea id="dep-editor-ta"></textarea></div>
        </div>
      </div>
    `;

    state.codeMirror = CodeMirror.fromTextArea(document.getElementById('dep-editor-ta'), {
      mode: 'htmlmixed',
      theme: 'dracula',
      lineNumbers: true,
      autoCloseTags: true,
      autoCloseBrackets: true,
      matchBrackets: true
    });
    state.codeMirror.setSize('100%', '100%');

    const filesData = await apiJson('/api/admin/files');
    const files = filesData.files || [];
    const drawFiles = () => {
      const q = (document.getElementById('dep-file-filter').value || '').toLowerCase();
      const listEl = document.getElementById('dep-file-list');
      listEl.innerHTML = files.filter(f => !q || f.path.toLowerCase().includes(q)).map(f =>
        `<div class="rail-item ${state.activeDeployFile === f.path ? 'active' : ''}" data-fpath="${esc(f.path)}" style="padding:7px 8px; font-size:11.5px;"><span class="mono" style="overflow:hidden; text-overflow:ellipsis;">${esc(f.path)}</span></div>`
      ).join('');
      listEl.querySelectorAll('[data-fpath]').forEach(el => {
        el.onclick = () => loadDeployFile(el.dataset.fpath);
      });
    };

    document.getElementById('dep-file-filter').oninput = drawFiles;
    drawFiles();

    document.getElementById('dep-preview-btn').onclick = () => {
      if (!state.activeDeployFile || !state.activeDeployFile.endsWith('.html')) return;
      const win = window.open();
      win.document.write(state.codeMirror.getValue());
      win.document.close();
    };

    document.getElementById('dep-save-btn').onclick = async () => {
      if (!state.activeDeployFile) return;
      if (!confirm(`Overwrite live file ${state.activeDeployFile}? Backup will be created.`)) return;
      try {
        const res = await apiJson('/api/admin/file/deploy', {
          method: 'POST', headers: csrfHeaders(),
          body: JSON.stringify({ filePath: state.activeDeployFile, content: state.codeMirror.getValue() })
        });
        toast(res.message);
      } catch (err) { toast(err.message, false); }
    };
  }

  async function loadDeployFile(filePath) {
    state.activeDeployFile = filePath;
    const lbl = document.getElementById('dep-current-label');
    if (lbl) lbl.textContent = 'Loading ' + filePath + '...';
    try {
      const data = await apiJson(`/api/admin/file/read?path=${encodeURIComponent(filePath)}`);
      if (!state.codeMirror) return;
      if (filePath.endsWith('.js')) state.codeMirror.setOption('mode', 'javascript');
      else if (filePath.endsWith('.css')) state.codeMirror.setOption('mode', 'css');
      else if (filePath.endsWith('.json')) state.codeMirror.setOption('mode', 'application/json');
      else state.codeMirror.setOption('mode', 'htmlmixed');
      state.codeMirror.setValue(data.content);
      if (lbl) lbl.textContent = filePath;
      const saveBtn = document.getElementById('dep-save-btn');
      const prevBtn = document.getElementById('dep-preview-btn');
      if (saveBtn) saveBtn.style.display = 'inline-flex';
      if (prevBtn) prevBtn.style.display = filePath.endsWith('.html') ? 'inline-flex' : 'none';
    } catch (err) {
      if (lbl) lbl.textContent = 'Error: ' + err.message;
    }
  }

  // --- RIGHT SLIDE-OVER USER 360° DOSSIER DRAWER ---
  async function openUserDossier(userId) {
    if (!userId) return;
    state.currentDossierUserId = userId;
    document.getElementById('dossier-backdrop').classList.add('open');
    document.getElementById('dossier-drawer').classList.add('open');
    document.getElementById('dossier-body').innerHTML = `<div class="mono" style="color:var(--accent)">Loading 360° Dossier...</div>`;

    try {
      const d = await apiJson(`/api/admin/users/${encodeURIComponent(userId)}/dossier`);
      state.currentDossierData = d;
      const u = d.user;
      document.getElementById('dos-avatar').src = u.avatar || defaultAvatarSvg();
      document.getElementById('dos-name').textContent = u.name || 'User';
      document.getElementById('dos-email').textContent = u.email || '';
      const badge = document.getElementById('dos-status');
      badge.className = `badge ${u.isBanned ? 'badge-red' : 'badge-green'}`;
      badge.textContent = `${u.isBanned ? 'BANNED' : 'ACTIVE'} • POWER ${d.powerScore}/100`;

      renderDossierTab('overview');
    } catch (err) {
      document.getElementById('dossier-body').innerHTML = `<div style="color:var(--danger)">${esc(err.message)}</div>`;
    }
  }

  function closeUserDossier() {
    document.getElementById('dossier-backdrop').classList.remove('open');
    document.getElementById('dossier-drawer').classList.remove('open');
  }

  function renderDossierTab(tabName) {
    document.querySelectorAll('.dossier-tab').forEach(b => b.classList.toggle('active', b.dataset.dtab === tabName));
    const d = state.currentDossierData;
    if (!d) return;
    const u = d.user;
    const body = document.getElementById('dossier-body');

    if (tabName === 'overview') {
      const maxToolSec = Math.max(1, ...(d.toolBreakdown || []).map(t => t.activeSeconds));
      body.innerHTML = `
        ${d.liveSession ? `<div style="padding:10px 12px; border-radius:10px; background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.35); margin-bottom:14px; font-size:12.5px;">🟢 <strong>ONLINE NOW</strong> on ${esc(d.liveSession.toolName)} (${fmtDur(d.liveSession.activeSeconds)} active)</div>` : ''}
        <div class="kpi-grid" style="grid-template-columns:1fr 1fr; margin-bottom:14px;">
          <div class="kpi-card"><div class="kpi-label">Active Watch Time</div><div class="kpi-val" style="font-size:21px;">${fmtDur(u.activeTimeSpentSeconds || 0)}</div><div class="kpi-sub">Total: ${fmtDur(u.totalTimeSpentSeconds || 0)}</div></div>
          <div class="kpi-card indigo"><div class="kpi-label">Logins / Logouts</div><div class="kpi-val" style="font-size:21px;">${u.loginCount || 1} / ${u.logoutCount || 0}</div><div class="kpi-sub">Tools Run: ${u.toolsUsedCount || 0}</div></div>
        </div>
        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">Stored Google Profile</h3></div>
          <div class="mono" style="font-size:11.5px; display:grid; gap:6px;">
            <div><span style="color:var(--text-muted)">Google ID:</span> ${esc(u.googleId)}</div>
            <div><span style="color:var(--text-muted)">Created:</span> ${fmtDateIst(u.createdAt)}</div>
            <div><span style="color:var(--text-muted)">Last Login:</span> ${fmtDateIst(u.lastLogin)}</div>
            <div><span style="color:var(--text-muted)">Last Device:</span> ${esc(u.lastDeviceSummary?.deviceType || '-')} • ${esc(u.lastDeviceSummary?.browser || '-')} / ${esc(u.lastDeviceSummary?.os || '-')}</div>
          </div>
        </div>
        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">🕒 User Hourly IST Clock</h3></div>
          <div class="chart-box-sm"><canvas id="dos-hourly-chart"></canvas></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">⏱️ Watch Time By Tool</h3></div>
          ${(d.toolBreakdown || []).length ? d.toolBreakdown.map(t => `
            <div class="bar-row">
              <div class="bar-meta"><span>${t.icon} ${esc(t.toolName)} (${t.sessions} runs)</span><span class="mono" style="color:var(--accent)">${fmtDur(t.activeSeconds)}</span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.round((t.activeSeconds / maxToolSec) * 100)}%"></div></div>
            </div>
          `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No tool usage recorded yet.</div>'}
        </div>
      `;
      renderChart('dos-hourly-chart', {
        type: 'bar',
        data: {
          labels: Array.from({ length: 24 }, (_, h) => `${h}`),
          datasets: [{ label: 'Engagement', data: d.hourlyActivity || [], backgroundColor: 'rgba(0, 242, 254, 0.55)', borderRadius: 3 }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#64748b' } }, y: { ticks: { color: '#cbd5e1' } } } }
      });
    } else if (tabName === 'features') {
      body.innerHTML = `
        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">🎛️ Sub-Features Used Across All Tools</h3></div>
          <div class="chip-wrap">
            ${(d.topSubFeatures || []).length ? d.topSubFeatures.map(f => `<span class="chip">${esc(f.label)} (${f.count})</span>`).join('') : '<span style="color:var(--text-muted); font-size:12.5px;">No sub-feature interactions recorded yet.</span>'}
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🧭 Multi-Tool Journey Hops</h3></div>
          ${(d.journeyChains || []).length ? d.journeyChains.map(j => `
            <div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12.5px;">
              <span>${esc(j.from)} → <strong style="color:var(--accent)">${esc(j.to)}</strong></span>
              <span class="mono" style="font-size:11px; color:var(--text-muted);">${fmtDateIst(j.timestamp)}</span>
            </div>
          `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No multi-tool chains recorded yet.</div>'}
        </div>
      `;
    } else if (tabName === 'sessions') {
      body.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">📜 Complete Session History (${(d.recentSessions || []).length})</h3></div>
          ${(d.recentSessions || []).length ? d.recentSessions.map(s => `
            <div style="padding:10px; border-radius:9px; background:rgba(4,9,20,0.6); border:1px solid var(--border); margin-bottom:8px; font-size:12px;">
              <div style="display:flex; justify-content:space-between;">
                <strong style="color:var(--accent);">${esc(s.toolName)}</strong>
                <span class="mono" style="color:#34d399;">${fmtDur(s.activeSeconds ?? s.durationSeconds ?? 0)}</span>
              </div>
              <div class="mono" style="color:var(--text-muted); font-size:11px; margin-top:3px;">${fmtDateIst(s.endedAt || s.usedAt)} • ${esc(s.deviceType || 'desktop')} ${esc(s.browser || '')}</div>
              ${(s.subFeatures && s.subFeatures.length) ? `<div class="chip-wrap" style="margin-top:6px;">${s.subFeatures.map(f => `<span class="chip">${esc(f)}</span>`).join('')}</div>` : ''}
            </div>
          `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No session logs recorded yet.</div>'}
        </div>
      `;
    } else if (tabName === 'admin') {
      const restricted = new Set(u.restrictedTools || []);
      body.innerHTML = `
        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">🏷️ Notes, Priority Trace &amp; Tool Restrictions</h3></div>
          <label style="display:flex; align-items:center; gap:8px; font-size:13px; margin-bottom:10px;">
            <input type="checkbox" id="dos-priority" ${u.priorityTrace ? 'checked' : ''}> Enable Silent Priority Trace
          </label>
          <input id="dos-tags" class="input" style="width:100%; margin-bottom:8px;" placeholder="Tags comma-separated (e.g. VIP, Researcher)" value="${esc((u.tags || []).join(', '))}">
          <textarea id="dos-notes" class="textarea" rows="3" style="width:100%; margin-bottom:10px;" placeholder="Private admin notes...">${esc(u.adminNotes || '')}</textarea>
          <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">RESTRICT SPECIFIC TOOLS FOR THIS USER:</div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; max-height:150px; overflow-y:auto; margin-bottom:12px; font-size:12px;">
            ${TOOLS.map(t => `<label><input type="checkbox" class="dos-restrict-cb" value="${esc(t.toolId)}" ${restricted.has(t.toolId) ? 'checked' : ''}> ${t.icon} ${esc(t.shortName)}</label>`).join('')}
          </div>
          <button class="btn btn-green" id="dos-save-meta" style="width:100%; justify-content:center;">Save User Metadata &amp; Restrictions</button>
        </div>

        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">⚡ Enforcement Actions</h3></div>
          <div style="display:grid; gap:8px;">
            <button class="btn btn-amber" id="dos-force-logout" style="justify-content:center;">🔌 Force Logout (Kill Active Sessions)</button>
            <button class="btn btn-amber" id="dos-warn-btn" style="justify-content:center;">⚠️ Send Official Warning Email</button>
            ${u.isBanned
              ? `<button class="btn btn-green" id="dos-unban-btn" style="justify-content:center;">✅ Restore Account &amp; Send Email</button>`
              : `<button class="btn btn-danger" id="dos-ban-btn" style="justify-content:center;">🚫 Suspend Account</button>`}
            <button class="btn btn-danger" id="dos-delete-btn" style="justify-content:center;">🗑️ Delete User Permanently</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">📜 Warning &amp; Ban Audit</h3></div>
          ${(u.warningHistory || []).concat(u.banHistory || []).length
            ? (u.warningHistory || []).map(w => `<div class="mono" style="font-size:11px; color:var(--warning); margin-bottom:5px;">[WARN] ${fmtDateIst(w.issuedAt)}: ${esc(w.reason)}</div>`).join('') +
              (u.banHistory || []).map(b => `<div class="mono" style="font-size:11px; color:var(--danger); margin-bottom:5px;">[${esc((b.action || 'BAN').toUpperCase())}] ${fmtDateIst(b.issuedAt)}: ${esc(b.reason)}</div>`).join('')
            : '<div style="color:var(--text-muted); font-size:12px;">Clean enforcement record.</div>'}
        </div>
      `;

      document.getElementById('dos-save-meta').onclick = async () => {
        const restrictedTools = Array.from(document.querySelectorAll('.dos-restrict-cb:checked')).map(c => c.value);
        const tags = document.getElementById('dos-tags').value.split(',').map(s => s.trim()).filter(Boolean);
        await apiJson(`/api/admin/users/${u._id}/meta`, {
          method: 'POST', headers: csrfHeaders(),
          body: JSON.stringify({
            priorityTrace: document.getElementById('dos-priority').checked,
            tags,
            adminNotes: document.getElementById('dos-notes').value,
            restrictedTools
          })
        });
        toast('User metadata saved');
        openUserDossier(u._id);
      };

      document.getElementById('dos-force-logout').onclick = () => forceLogoutUser(u._id);
      document.getElementById('dos-warn-btn').onclick = () => document.getElementById('warn-prompt-overlay').classList.add('open');
      if (document.getElementById('dos-ban-btn')) {
        document.getElementById('dos-ban-btn').onclick = () => document.getElementById('ban-prompt-overlay').classList.add('open');
      }
      if (document.getElementById('dos-unban-btn')) {
        document.getElementById('dos-unban-btn').onclick = () => submitBan(false);
      }
      document.getElementById('dos-delete-btn').onclick = async () => {
        if (!confirm('PERMANENTLY delete this user from MongoDB?')) return;
        await apiJson('/api/admin/delete-user', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ userId: u._id }) });
        toast('User permanently deleted');
        closeUserDossier();
        switchView(state.activeView);
      };
    }
  }

  async function forceLogoutUser(userId) {
    try {
      const res = await apiJson(`/api/admin/users/${encodeURIComponent(userId)}/force-logout`, { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({}) });
      toast(res.message);
      refreshLiveRadar();
    } catch (err) { toast(err.message, false); }
  }

  async function submitBan(isBanned) {
    const u = state.currentDossierData && state.currentDossierData.user;
    if (!u) return;
    const payload = {
      userId: u._id,
      isBanned,
      durationStr: isBanned ? document.getElementById('ban-duration').value : null,
      reason: isBanned ? (document.getElementById('ban-reason').value || 'Violation of Guidelines') : null
    };
    const res = await apiJson('/api/admin/ban', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify(payload) });
    document.getElementById('ban-prompt-overlay').classList.remove('open');
    toast(`Status updated (${res.emailStatus})`);
    openUserDossier(u._id);
    if (state.activeView === 'users') renderUsersView();
  }

  async function submitWarn() {
    const u = state.currentDossierData && state.currentDossierData.user;
    if (!u) return;
    const reason = document.getElementById('warn-reason').value || 'Suspicious activity detected.';
    const res = await apiJson('/api/admin/warn', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ userId: u._id, reason }) });
    document.getElementById('warn-prompt-overlay').classList.remove('open');
    toast(`Warning sent (${res.emailStatus})`);
    openUserDossier(u._id);
  }

  // --- Command Palette (Ctrl+K) ---
  function openCmdPalette() {
    const overlay = document.getElementById('cmd-palette-overlay');
    const input = document.getElementById('cmd-palette-input');
    overlay.classList.add('open');
    input.value = '';
    renderCmdResults('');
    setTimeout(() => input.focus(), 30);
  }

  function renderCmdResults(q) {
    const query = q.trim().toLowerCase();
    const list = [];
    const navs = [
      { label: '🌐 Overview & Heatmaps', action: () => switchView('overview') },
      { label: '🟢 Live Active Radar & SSE Stream', action: () => switchView('live') },
      { label: '👥 User Intelligence Directory', action: () => switchView('users') },
      { label: '🎛️ Per-Tool Access & Broadcasts', action: () => switchView('access') },
      { label: '🍯 Honeytokens & Retention Holds', action: () => switchView('honeytokens') },
      { label: '📬 Contact Inquiries', action: () => switchView('contacts') },
      { label: '💡 Tool Suggestions Inbox', action: () => switchView('suggestions') },
      { label: '📈 GSC SEO Center', action: () => switchView('gsc') },
      { label: '🖥️ System Health & Backups', action: () => switchView('health') },
      { label: '💻 Deployment Hub', action: () => switchView('deploy') }
    ];
    navs.forEach(n => { if (!query || n.label.toLowerCase().includes(query)) list.push({ title: n.label, tag: 'VIEW', run: n.action }); });
    TOOLS.forEach(t => {
      if (!query || t.name.toLowerCase().includes(query) || t.toolId.includes(query)) {
        list.push({ title: `${t.icon} ${t.name}`, tag: 'TOOL', run: () => switchView(`tool:${t.toolId}`) });
      }
    });
    (state.users || []).forEach(u => {
      if (query && ((u.name || '').toLowerCase().includes(query) || (u.email || '').toLowerCase().includes(query))) {
        list.push({ title: `👤 ${u.name} (${u.email})`, tag: 'USER', run: () => openUserDossier(u._id) });
      }
    });

    const box = document.getElementById('cmd-palette-results');
    box.innerHTML = list.slice(0, 14).map((item, idx) => `
      <div class="cmd-row" data-cmd-idx="${idx}">
        <span>${esc(item.title)}</span>
        <span class="badge badge-cyan">${esc(item.tag)}</span>
      </div>
    `).join('') || '<div style="padding:16px; color:var(--text-muted);">No matches found.</div>';

    box.querySelectorAll('[data-cmd-idx]').forEach(el => {
      el.onclick = () => {
        document.getElementById('cmd-palette-overlay').classList.remove('open');
        list[Number(el.dataset.cmdIdx)].run();
      };
    });
  }

  // --- SSE & Polling ---
  function connectSse() {
    if (state.sseSource) {
      try { state.sseSource.close(); } catch (e) {}
    }
    try {
      const es = new EventSource('/api/admin/live-stream');
      state.sseSource = es;
      es.addEventListener('telemetry', (e) => {
        if (state.ssePaused) return;
        const d = JSON.parse(e.data);
        const ts = new Date(d.timestamp).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
        const line = `[${ts} IST] ${d.userEmail} | ${d.toolName} | ${d.eventType}${d.subFeature ? ' -> ' + d.subFeature : ''}${d.activeDeltaSeconds ? ' (+' + d.activeDeltaSeconds + 's)' : ''}`;
        const cls = d.eventType === 'error' ? 'error' : (d.priorityTrace ? 'warning' : (d.eventType === 'complete' || d.eventType === 'download' ? 'success' : ''));
        state.sseLogs.unshift({ toolId: d.toolId, line, cls });
        if (state.sseLogs.length > 150) state.sseLogs.pop();
        if (state.activeView === 'live') renderSseLogBuffer();
      });
      es.addEventListener('alert', (e) => {
        const a = JSON.parse(e.data);
        state.sseLogs.unshift({ toolId: a.toolId, line: `[ALERT] ${a.message}`, cls: 'error' });
        toast(a.message, false);
        if (state.activeView === 'live') renderSseLogBuffer();
      });
    } catch (e) {}
  }

  async function refreshLiveRadar() {
    try {
      const res = await apiJson('/api/admin/live-radar');
      state.liveSessions = res.sessions || [];
      const pill = document.getElementById('topbar-live-count');
      if (pill) pill.textContent = `${state.liveSessions.length} LIVE`;
      renderRail(document.getElementById('rail-search-input')?.value || '');
      if (state.activeView === 'live') renderLiveRadarTable();
    } catch (e) {}
  }

  // --- Bootstrap ---
  async function init() {
    try {
      const csrfRes = await fetch('/api/admin/csrf-token');
      if (!csrfRes.ok) {
        window.location.reload();
        return;
      }
      const csrfData = await csrfRes.json();
      state.csrfToken = csrfData.csrfToken || '';

      const [settingsRes, cfgRes] = await Promise.all([
        apiJson('/api/admin/settings'),
        apiJson('/api/admin/tool-configs')
      ]);
      state.toolsLoginRequired = !!settingsRes.requireLoginForTools;
      state.config = cfgRes.config;

      const wallBtn = document.getElementById('toggle-tools-login');
      const syncWallBtn = () => {
        wallBtn.textContent = state.toolsLoginRequired ? 'ON' : 'OFF';
        wallBtn.style.background = state.toolsLoginRequired ? 'var(--success)' : 'var(--danger)';
      };
      syncWallBtn();
      wallBtn.onclick = async () => {
        const nextVal = !state.toolsLoginRequired;
        await apiJson('/api/admin/settings', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ requireLoginForTools: nextVal }) });
        state.toolsLoginRequired = nextVal;
        syncWallBtn();
        toast(`Global Require Login set to ${nextVal ? 'ON' : 'OFF'}`);
      };

      document.getElementById('toggle-rail-btn').onclick = () => {
        document.getElementById('mc-shell').classList.toggle('rail-collapsed');
      };
      document.getElementById('rail-search-input').oninput = (e) => renderRail(e.target.value);
      document.getElementById('topbar-live-pill').onclick = () => switchView('live');
      document.getElementById('cmd-k-btn').onclick = openCmdPalette;
      document.getElementById('cmd-palette-overlay').onclick = (e) => {
        if (e.target.id === 'cmd-palette-overlay') e.target.classList.remove('open');
      };
      document.getElementById('cmd-palette-input').oninput = (e) => renderCmdResults(e.target.value);
      document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdPalette(); }
        if (e.key === 'Escape') {
          document.getElementById('cmd-palette-overlay').classList.remove('open');
          closeUserDossier();
        }
      });

      document.querySelectorAll('.range-btn').forEach(btn => {
        btn.onclick = () => {
          state.range = btn.dataset.range;
          document.querySelectorAll('.range-btn').forEach(b => b.classList.toggle('active', b === btn));
          switchView(state.activeView);
        };
      });

      document.getElementById('logout-btn').onclick = async () => {
        try { await fetch('/api/admin/logout', { method: 'POST', headers: { 'X-Admin-CSRF-Token': state.csrfToken } }); } catch (e) {}
        window.location.reload();
      };

      document.getElementById('dossier-close-btn').onclick = closeUserDossier;
      document.getElementById('dossier-backdrop').onclick = closeUserDossier;
      document.querySelectorAll('.dossier-tab').forEach(btn => {
        btn.onclick = () => renderDossierTab(btn.dataset.dtab);
      });

      document.getElementById('confirm-ban-btn').onclick = () => submitBan(true);
      document.getElementById('confirm-warn-btn').onclick = submitWarn;

      renderRail();
      connectSse();
      await refreshLiveRadar();
      setInterval(refreshLiveRadar, 6000);
      await switchView('overview');
    } catch (e) {
      console.error('Control Room init failed:', e);
    }
  }

  init();
})();
