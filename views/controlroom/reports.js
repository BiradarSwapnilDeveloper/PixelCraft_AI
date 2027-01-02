(function() {
  'use strict';

  const st = {
    previewPeriod: 'daily',
    previewLoaded: false,
    busy: false,
    payload: null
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

  function toast(msg, ok = true) {
    if (cr().toast) cr().toast(msg, ok);
  }

  function csrfHeaders() {
    return cr().csrfHeaders ? cr().csrfHeaders({ 'Content-Type': 'application/json' }) : { 'Content-Type': 'application/json' };
  }

  async function api(url, opts) {
    if (cr().apiJson) return cr().apiJson(url, opts);
    const r = await fetch(url, opts);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }

  function fmtIst(iso) {
    if (!iso) return '-';
    try {
      return new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short'
      }) + ' IST';
    } catch (e) {
      return '-';
    }
  }

  function sourceLabel(src) {
    const map = {
      env: 'Render Env (ANALYTICS_TELEGRAM_*)',
      saved: 'Control Room Saved Bot',
      'saved+env': 'Saved + Render Env',
      fallback_main: 'Main Control Room Bot (Fallback)',
      missing: 'Not Configured Yet'
    };
    return map[src] || src || 'Unknown';
  }

  function downloadPdf(period) {
    window.open(`/api/admin/reports/pdf?period=${encodeURIComponent(period)}&download=1&t=${Date.now()}`, '_blank');
    toast(`Generating ${period.toUpperCase()} PDF download...`, true);
    setTimeout(() => renderView(), 2200);
  }

  function loadPreview(period) {
    st.previewPeriod = period;
    st.previewLoaded = true;
    const frame = document.getElementById('rp-preview-frame');
    const lbl = document.getElementById('rp-preview-label');
    if (lbl) lbl.textContent = `Previewing: ${period.toUpperCase()} 4-Page Vector PDF`;
    if (frame) frame.src = `/api/admin/reports/pdf?period=${encodeURIComponent(period)}&download=0&t=${Date.now()}`;
  }

  async function sendToBot(period, btnEl) {
    if (st.busy) return;
    st.busy = true;
    const origTxt = btnEl ? btnEl.textContent : '';
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = '⏳ Sending...'; }
    try {
      const res = await api('/api/admin/reports/send', {
        method: 'POST',
        headers: csrfHeaders(),
        body: JSON.stringify({ period })
      });
      toast(res.message || `${period.toUpperCase()} PDF sent to Analytics Bot!`, true);
      await renderView();
    } catch (e) {
      toast(e.message || 'Failed to send report to Telegram', false);
    } finally {
      st.busy = false;
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = origTxt; }
    }
  }

  function paint() {
    const stage = document.getElementById('mc-stage');
    if (!stage) return;
    const p = st.payload || {};
    const s = p.settings || {};
    const bot = p.bot || {};
    const sched = p.schedule || {};
    const history = Array.isArray(p.history) ? p.history : [];

    const botBadgeCls = bot.dedicatedConfigured ? 'ok' : (bot.configured ? 'warn' : 'err');
    const botBadgeTxt = bot.dedicatedConfigured
      ? `CONNECTED • ${sourceLabel(bot.source)}`
      : (bot.configured ? 'USING MAIN BOT FALLBACK' : 'NEW BOT NOT CONNECTED');

    const periods = [
      { key: 'daily', cls: 'daily', icon: '📅', title: 'Daily 24-Hour Report', sub: 'Last 24h vs previous 24h, hourly heatmap, top cities, consent funnel & guests.' },
      { key: 'weekly', cls: 'weekly', icon: '📆', title: '7-Day Weekly Report', sub: '7-day trends, top countries, returning leaderboard, tool completions & world map.' },
      { key: 'monthly', cls: 'monthly', icon: '🗓️', title: '30-Day Monthly Report', sub: 'Full month growth deltas, 195-country coverage, loyalty tiers & SEO recommendations.' },
      { key: 'all', cls: 'all', icon: '🏛️', title: 'All-Time Executive PDF', sub: 'Lifetime world coverage, #1 cities/countries, all returning leaders & system health.' }
    ];

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const histRows = history.length
      ? history.map(h => `
          <tr>
            <td class="mono" style="color:#00f2fe; font-weight:700;">${esc(String(h.period || '').toUpperCase())}</td>
            <td class="mono" style="font-size:11px;">${esc(String(h.trigger || 'manual').toUpperCase())}</td>
            <td class="mono" style="font-size:11px; color:#e2e8f0;">${esc(h.fileName || '-')}</td>
            <td class="mono" style="font-size:11px;">${h.pages || 4} pg • ${Math.max(1, Math.round((h.sizeBytes || 0) / 1024))} KB</td>
            <td>
              ${h.sentOk
                ? `<span class="rp-status-pill ok">OK • ${esc(h.source || '')}</span>`
                : `<span class="rp-status-pill err" title="${esc(h.error || '')}">FAILED</span>`}
            </td>
            <td class="mono" style="font-size:11px; color:#94a3b8;">${esc(fmtIst(h.at))}</td>
          </tr>`).join('')
      : `<tr><td colspan="6" style="text-align:center; padding:22px; color:#94a3b8;">No reports generated or sent yet. Click Preview, Download, or Send to Bot above!</td></tr>`;

    stage.innerHTML = `
      <div class="rp-hero">
        <div>
          <h2 style="margin:0; font-size:21px; color:#fff;">📊 Automated PDF Analytics Reports Hub</h2>
          <div class="mono" style="font-size:11.5px; color:#94a3b8; margin-top:4px;">4-page cyber-themed vector PDFs with charts, world map, 195-country reach, returning visitors &amp; guest tracer — auto-delivered via dedicated Telegram Bot.</div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <span class="rp-status-pill ${botBadgeCls}">${esc(botBadgeTxt)}</span>
          <button type="button" class="btn" id="rp-refresh-btn">↻ Refresh</button>
        </div>
      </div>

      <div class="rp-grid-4">
        ${periods.map(it => `
          <div class="rp-period-card ${it.cls}">
            <div class="rp-period-title">${it.icon} ${esc(it.title)}</div>
            <div class="rp-period-sub">${esc(it.sub)}</div>
            <div class="rp-btn-row">
              <button type="button" class="btn" data-rp-preview="${it.key}">👁️ Preview</button>
              <button type="button" class="btn" data-rp-dl="${it.key}">⬇ PDF</button>
            </div>
            <button type="button" class="btn rp-btn-full" data-rp-send="${it.key}" style="border-color:#10b981; color:#34d399;">📲 Send to Analytics Bot</button>
          </div>
        `).join('')}
      </div>

      <div class="rp-two-col">
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">🤖 PixelCraft Analytics Report Bot</h3></div>
          <div class="mono" style="font-size:11px; color:#cbd5e1; margin-bottom:10px;">
            Token: <b style="color:${bot.hasSavedToken || bot.hasEnvToken ? '#34d399' : '#fbbf24'};">${bot.maskedToken ? esc(bot.maskedToken) : 'Not set'}</b>
            &nbsp;|&nbsp;
            Chat ID: <b style="color:${bot.hasSavedChatId || bot.hasEnvChatId ? '#34d399' : '#fbbf24'};">${bot.chatIdPreview ? esc(bot.chatIdPreview) : 'Not set'}</b>
          </div>
          <div class="rp-field">
            <label for="rp-bot-token">New Bot Token from @BotFather (write-only, never shown back)</label>
            <input type="password" class="input" id="rp-bot-token" autocomplete="off" placeholder="${bot.hasSavedToken ? 'Saved (leave blank to keep)' : '123456789:AA...'}">
          </div>
          <div class="rp-field">
            <label for="rp-bot-chatid">Numeric Chat ID (personal ID or group ID e.g. -100...)</label>
            <div style="display:flex; gap:6px; align-items:center;">
              <input type="text" class="input" id="rp-bot-chatid" autocomplete="off" style="flex:1;" placeholder="${bot.hasSavedChatId ? 'Saved (leave blank to keep)' : 'e.g. 987654321'}">
              <button type="button" class="btn" id="rp-detect-chatid" style="white-space:nowrap; border-color:#38bdf8; color:#7dd3fc;">🔎 Auto-Detect</button>
            </div>
          </div>
          <div class="rp-toggle-row">
            <label for="rp-fallback">Use Main Control Room Bot as Fallback<small>Keep OFF once your new PixelCraft Analytics Report bot is connected.</small></label>
            <input type="checkbox" id="rp-fallback" ${s.fallbackToMainBot ? 'checked' : ''}>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
            <button type="button" class="btn" id="rp-save-bot">💾 Save Bot &amp; Settings</button>
            <button type="button" class="btn" id="rp-test-bot" style="border-color:#10b981; color:#34d399;">🔔 Test Bot</button>
            ${bot.hasSavedToken || bot.hasSavedChatId ? `<button type="button" class="btn" id="rp-clear-bot" style="border-color:#ef4444; color:#f87171;">Clear Saved</button>` : ''}
          </div>
          <div class="rp-guide-box">
            <b>Permanent Render Env (Recommended):</b> Render restarts me saved files reset ho sakte hain, isliye Render Dashboard → Environment me ye 2 keys add karein:<br>
            <code>ANALYTICS_TELEGRAM_BOT_TOKEN</code> &nbsp;+&nbsp; <code>ANALYTICS_TELEGRAM_CHAT_ID</code>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">⏰ Auto-Schedule (IST)</h3></div>
          <div class="rp-toggle-row">
            <label for="rp-auto-daily">Daily 24h PDF Report<small>Last sent: ${esc(sched.lastDailyKey || 'Never')}</small></label>
            <input type="checkbox" id="rp-auto-daily" ${s.autoDaily !== false ? 'checked' : ''}>
          </div>
          <div class="rp-toggle-row">
            <label for="rp-auto-weekly">7-Day Weekly PDF Report<small>Last sent: ${esc(sched.lastWeeklyKey || 'Never')}</small></label>
            <input type="checkbox" id="rp-auto-weekly" ${s.autoWeekly !== false ? 'checked' : ''}>
          </div>
          <div class="rp-toggle-row">
            <label for="rp-auto-monthly">30-Day Monthly PDF Report (1st of Month)<small>Last sent: ${esc(sched.lastMonthlyKey || 'Never')}</small></label>
            <input type="checkbox" id="rp-auto-monthly" ${s.autoMonthly !== false ? 'checked' : ''}>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:10px;">
            <div class="rp-field">
              <label for="rp-send-hour">Send Hour (IST)</label>
              <select class="select" id="rp-send-hour">
                ${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${Number(s.sendHourIst ?? 9) === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00 IST</option>`).join('')}
              </select>
            </div>
            <div class="rp-field">
              <label for="rp-weekly-day">Weekly Report Day</label>
              <select class="select" id="rp-weekly-day">
                ${days.map((d, i) => `<option value="${i}" ${Number(s.weeklyDayIst ?? 1) === i ? 'selected' : ''}>${d}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="rp-toggle-row">
            <label for="rp-inc-map">Include Vector World Map Dot Plot<small>Plots lat/lon visitor clusters on Page 2</small></label>
            <input type="checkbox" id="rp-inc-map" ${s.includeWorldMap !== false ? 'checked' : ''}>
          </div>
          <div class="rp-toggle-row" style="border-bottom:0;">
            <label for="rp-inc-guests">Include Masked Guest Tracer Table<small>Page 4 privacy-safe /24 subnet summary</small></label>
            <input type="checkbox" id="rp-inc-guests" ${s.includeGuests !== false ? 'checked' : ''}>
          </div>
          <button type="button" class="btn rp-btn-full" id="rp-save-sched" style="margin-top:8px;">💾 Save Schedule</button>
        </div>
      </div>

      <div class="panel" style="margin-bottom:16px;">
        <div class="panel-head" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <h3 class="panel-title" id="rp-preview-label">👁️ Live In-Browser PDF Preview</h3>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn" data-rp-preview="daily">Daily</button>
            <button type="button" class="btn" data-rp-preview="weekly">7-Day</button>
            <button type="button" class="btn" data-rp-preview="monthly">Monthly</button>
            <button type="button" class="btn" data-rp-preview="all">All Time</button>
          </div>
        </div>
        <div class="rp-preview-shell">
          <iframe id="rp-preview-frame" title="PixelCraft Analytics PDF Preview" src="${st.previewLoaded ? `/api/admin/reports/pdf?period=${encodeURIComponent(st.previewPeriod)}&download=0&t=${Date.now()}` : 'about:blank'}"></iframe>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3 class="panel-title">📜 Report Delivery &amp; Download History (${history.length})</h3></div>
        <div class="table-wrap">
          <table class="mc-table">
            <thead><tr><th>Period</th><th>Trigger</th><th>File Name</th><th>Size</th><th>Status</th><th>Time (IST)</th></tr></thead>
            <tbody>${histRows}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('rp-refresh-btn').onclick = () => renderView();
    stage.querySelectorAll('[data-rp-dl]').forEach(btn => {
      btn.onclick = () => downloadPdf(btn.dataset.rpDl);
    });
    stage.querySelectorAll('[data-rp-preview]').forEach(btn => {
      btn.onclick = () => loadPreview(btn.dataset.rpPreview);
    });
    stage.querySelectorAll('[data-rp-send]').forEach(btn => {
      btn.onclick = () => sendToBot(btn.dataset.rpSend, btn);
    });

    const saveAll = async (includeBotFields) => {
      try {
        const body = {
          autoDaily: document.getElementById('rp-auto-daily').checked,
          autoWeekly: document.getElementById('rp-auto-weekly').checked,
          autoMonthly: document.getElementById('rp-auto-monthly').checked,
          fallbackToMainBot: document.getElementById('rp-fallback').checked,
          includeWorldMap: document.getElementById('rp-inc-map').checked,
          includeGuests: document.getElementById('rp-inc-guests').checked,
          sendHourIst: parseInt(document.getElementById('rp-send-hour').value, 10),
          weeklyDayIst: parseInt(document.getElementById('rp-weekly-day').value, 10)
        };
        if (includeBotFields) {
          const tok = document.getElementById('rp-bot-token').value.trim();
          const cid = document.getElementById('rp-bot-chatid').value.trim();
          if (tok) body.botToken = tok;
          if (cid) body.chatId = cid;
        }
        const res = await api('/api/admin/reports/settings', {
          method: 'POST',
          headers: csrfHeaders(),
          body: JSON.stringify(body)
        });
        st.payload = res;
        toast(res.message || 'Settings saved!', true);
        paint();
      } catch (e) {
        toast(e.message || 'Save failed', false);
      }
    };

    const detectBtn = document.getElementById('rp-detect-chatid');
    if (detectBtn) {
      detectBtn.onclick = async () => {
        const tok = (document.getElementById('rp-bot-token')?.value || '').trim();
        const orig = detectBtn.textContent;
        detectBtn.disabled = true;
        detectBtn.textContent = '⏳...';
        try {
          const res = await api('/api/admin/reports/detect-chat-id', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify(tok ? { botToken: tok } : {})
          });
          if (res.chatId) {
            const cidInput = document.getElementById('rp-bot-chatid');
            if (cidInput) cidInput.value = String(res.chatId);
          }
          toast(res.message || `Detected Chat ID: ${res.chatId}`, true);
        } catch (e) {
          toast(e.message || 'Auto-detect failed — bot ko /start bhej kar dobara try karein.', false);
        } finally {
          detectBtn.disabled = false;
          detectBtn.textContent = orig;
        }
      };
    }
    document.getElementById('rp-save-bot').onclick = () => saveAll(true);
    document.getElementById('rp-save-sched').onclick = () => saveAll(false);
    document.getElementById('rp-test-bot').onclick = async () => {
      try {
        const res = await api('/api/admin/reports/test-bot', {
          method: 'POST',
          headers: csrfHeaders(),
          body: '{}'
        });
        toast(res.message || 'Test alert delivered!', true);
      } catch (e) {
        toast(e.message || 'Bot test failed', false);
      }
    };
    const clearBtn = document.getElementById('rp-clear-bot');
    if (clearBtn) {
      clearBtn.onclick = async () => {
        try {
          const res = await api('/api/admin/reports/settings', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ clearSavedBot: true })
          });
          st.payload = res;
          toast('Saved bot override cleared.', true);
          paint();
        } catch (e) {
          toast(e.message || 'Clear failed', false);
        }
      };
    }

    if (!st.previewLoaded) {
      loadPreview('daily');
    }
  }

  async function renderView() {
    const stage = document.getElementById('mc-stage');
    if (stage && !st.payload) {
      stage.innerHTML = `<div class="panel"><div class="mono" style="color:#00f2fe;">Loading PDF Analytics Reports Hub...</div></div>`;
    }
    try {
      st.payload = await api('/api/admin/reports/settings');
    } catch (e) {
      toast(e.message || 'Failed to load report settings', false);
    }
    paint();
  }

  window.PixelCraftReportsHub = { renderView };
})();
