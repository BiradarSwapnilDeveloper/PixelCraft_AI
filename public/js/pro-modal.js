(function () {
  'use strict';

  const state = {
    loaded: false,
    isPro: false,
    plan: 'free',
    authenticated: false,
    selectedPlan: 'lifetime',
    pendingCallback: null
  };

  function injectStyles() {
    if (document.getElementById('pc-pro-styles')) return;
    const style = document.createElement('style');
    style.id = 'pc-pro-styles';
    style.textContent = `
      .pc-pro-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 0.62rem;
        font-weight: 800;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        background: linear-gradient(135deg, #f59e0b, #ec4899);
        color: #ffffff;
        box-shadow: 0 2px 8px rgba(245, 158, 11, 0.35);
        vertical-align: middle;
        line-height: 1.4;
        margin-left: 4px;
      }
      .pc-pro-badge.unlocked {
        background: linear-gradient(135deg, #10b981, #06b6d4);
        box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);
      }
      .pc-pro-pill-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 0.72rem;
        font-weight: 700;
        cursor: pointer;
        border: 1px solid rgba(245, 158, 11, 0.5);
        background: linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(236, 72, 153, 0.14));
        color: #fde68a;
        transition: all 0.2s ease;
        white-space: nowrap;
      }
      .pc-pro-pill-btn:hover {
        transform: translateY(-1px);
        box-shadow: 0 4px 14px rgba(245, 158, 11, 0.28);
      }
      .pc-pro-pill-btn.active {
        border-color: rgba(16, 185, 129, 0.55);
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(6, 182, 212, 0.14));
        color: #6ee7b7;
      }
      #pc-pro-overlay {
        position: fixed;
        inset: 0;
        z-index: 10500;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(2, 6, 23, 0.78);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
      }
      #pc-pro-overlay.open {
        display: flex;
      }
      .pc-pro-card {
        width: 100%;
        max-width: 520px;
        max-height: 92vh;
        overflow-y: auto;
        border-radius: 20px;
        background: linear-gradient(160deg, #0f172a 0%, #111827 100%);
        border: 1px solid rgba(245, 158, 11, 0.35);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65), 0 0 40px rgba(245, 158, 11, 0.12);
        padding: 22px;
        color: #f8fafc;
        font-family: 'Outfit', system-ui, -apple-system, sans-serif;
        position: relative;
      }
      .pc-pro-close {
        position: absolute;
        top: 14px;
        right: 14px;
        width: 30px;
        height: 30px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #cbd5e1;
        font-size: 18px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .pc-pro-close:hover {
        background: rgba(255, 255, 255, 0.15);
        color: #fff;
      }
      .pc-pro-plans {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
        margin: 14px 0;
      }
      @media (max-width: 480px) {
        .pc-pro-plans { grid-template-columns: 1fr; }
      }
      .pc-pro-plan-opt {
        border-radius: 14px;
        padding: 12px 14px;
        border: 1.5px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.03);
        cursor: pointer;
        text-align: left;
        transition: all 0.2s ease;
        position: relative;
      }
      .pc-pro-plan-opt.selected {
        border-color: #f59e0b;
        background: rgba(245, 158, 11, 0.1);
        box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.35);
      }
      .pc-pro-rec {
        position: absolute;
        top: -9px;
        right: 10px;
        background: linear-gradient(135deg, #f59e0b, #ec4899);
        color: #fff;
        font-size: 0.6rem;
        font-weight: 800;
        padding: 2px 7px;
        border-radius: 999px;
      }
      .pc-pro-features {
        list-style: none;
        padding: 0;
        margin: 10px 0 14px;
        display: grid;
        gap: 6px;
        font-size: 0.83rem;
        color: #cbd5e1;
      }
      .pc-pro-cta {
        width: 100%;
        padding: 12px 16px;
        border-radius: 12px;
        border: none;
        font-size: 0.92rem;
        font-weight: 700;
        cursor: pointer;
        color: #fff;
        background: linear-gradient(135deg, #f59e0b, #ec4899);
        box-shadow: 0 6px 20px rgba(245, 158, 11, 0.3);
        transition: transform 0.15s ease;
      }
      .pc-pro-cta:hover { transform: translateY(-1px); }
      .pc-pro-cta.deactivate {
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.2);
        box-shadow: none;
        color: #e2e8f0;
      }
      .pc-pro-guide {
        margin-top: 12px;
        border-radius: 10px;
        background: rgba(15, 23, 42, 0.7);
        border: 1px solid rgba(148, 163, 184, 0.2);
        padding: 9px 12px;
        font-size: 0.75rem;
        color: #94a3b8;
        line-height: 1.5;
      }
    `;
    document.head.appendChild(style);
  }

  function ensureModal() {
    injectStyles();
    if (document.getElementById('pc-pro-overlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'pc-pro-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="pc-pro-card">
        <button type="button" class="pc-pro-close" id="pc-pro-close-btn" aria-label="Close Pro Modal">&times;</button>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
          <span class="pc-pro-badge" style="margin-left:0;font-size:0.7rem;padding:3px 9px;">👑 PIXELCRAFT PRO</span>
          <span id="pc-pro-sandbox-pill" style="font-size:0.68rem;color:#38bdf8;font-weight:700;background:rgba(56,189,248,0.12);padding:2px 8px;border-radius:999px;border:1px solid rgba(56,189,248,0.3);">Local Sandbox Ready</span>
        </div>
        <h2 id="pc-pro-title" style="margin:6px 0 4px;font-size:1.25rem;color:#fff;">Unlock PixelCraft Pro Features</h2>
        <p id="pc-pro-subtitle" style="margin:0;font-size:0.84rem;color:#94a3b8;">Get full commercial studio access across QR Code Studio &amp; PixelCraft tools.</p>

        <div class="pc-pro-plans">
          <button type="button" class="pc-pro-plan-opt" data-plan="monthly">
            <div style="font-size:0.74rem;color:#94a3b8;font-weight:700;">MONTHLY PRO</div>
            <div style="font-size:1.35rem;font-weight:800;color:#fff;margin:2px 0;">&#8377;99 <span style="font-size:0.72rem;font-weight:500;color:#94a3b8;">/ month</span></div>
            <div style="font-size:0.72rem;color:#cbd5e1;">Cancel anytime • UPI / Card</div>
          </button>
          <button type="button" class="pc-pro-plan-opt selected" data-plan="lifetime">
            <span class="pc-pro-rec">BEST VALUE</span>
            <div style="font-size:0.74rem;color:#fde68a;font-weight:700;">LIFETIME PASS</div>
            <div style="font-size:1.35rem;font-weight:800;color:#fff;margin:2px 0;">&#8377;499 <span style="font-size:0.72rem;font-weight:500;color:#94a3b8;">one-time</span></div>
            <div style="font-size:0.72rem;color:#cbd5e1;">Pay once, own forever</div>
          </button>
        </div>

        <ul class="pc-pro-features">
          <li>&#9989; <strong>A4 Print Sticker Sheet Builder</strong> (Multi-QR printable grid)</li>
          <li>&#9989; <strong>Kinetic Animated Video &amp; GIF QR Export</strong> (Reels / Shorts ready)</li>
          <li>&#9989; <strong>Bulk Batch ZIP Generator</strong> (PNG &amp; SVG up to 100 QR codes)</li>
          <li>&#9989; <strong>100% Local RAM Privacy + Priority Control Room Status</strong></li>
        </ul>

        <button type="button" class="pc-pro-cta" id="pc-pro-action-btn">
          &#9889; Activate Pro Demo Now (&#8377;0 Local Test)
        </button>

        <details class="pc-pro-guide">
          <summary style="cursor:pointer;color:#cbd5e1;font-weight:700;">&#128179; Live Bank Payout Setup (Razorpay / Stripe Info)</summary>
          <div style="margin-top:6px;">
            Abhi ye button local testing mode me bina paise kaate Pro unlock karta hai. Live website par direct bank account me paise lene ke liye bas <strong>RAZORPAY_KEY_ID</strong> aur <strong>RAZORPAY_KEY_SECRET</strong> (ya Stripe keys) <code>.env</code> me add karni hongi — payment webhook verify hote hi MongoDB me <code>isPro = true</code> automatic save ho jayega.
          </div>
        </details>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#pc-pro-close-btn').onclick = closeModal;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    overlay.querySelectorAll('.pc-pro-plan-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedPlan = btn.dataset.plan;
        overlay.querySelectorAll('.pc-pro-plan-opt').forEach(b => b.classList.toggle('selected', b === btn));
      });
    });
    overlay.querySelector('#pc-pro-action-btn').addEventListener('click', toggleDemoPro);
  }

  function syncUi() {
    document.querySelectorAll('[data-pro-badge]').forEach((el) => {
      if (state.isPro) {
        el.textContent = 'PRO ✓';
        el.classList.add('unlocked');
      } else {
        el.textContent = 'PRO 👑';
        el.classList.remove('unlocked');
      }
    });

    const topPill = document.getElementById('studio-pro-pill');
    if (topPill) {
      topPill.classList.toggle('active', state.isPro);
      topPill.innerHTML = state.isPro
        ? '👑 Pro Active <span style="opacity:0.75;font-weight:500;">(Switch to Free)</span>'
        : '👑 Upgrade Pro';
    }

    const actionBtn = document.getElementById('pc-pro-action-btn');
    if (actionBtn) {
      if (state.isPro) {
        actionBtn.className = 'pc-pro-cta deactivate';
        actionBtn.textContent = '✓ Pro Active — Click to Switch Back to Free Tier';
      } else {
        actionBtn.className = 'pc-pro-cta';
        actionBtn.textContent = '⚡ Activate Pro Demo Now (₹0 Local Test)';
      }
    }
  }

  async function refreshStatus() {
    try {
      const res = await fetch('/api/pro/status', { credentials: 'same-origin' });
      if (res.ok) {
        const data = await res.json();
        state.loaded = true;
        state.isPro = !!data.isPro;
        state.plan = data.plan || 'free';
        state.authenticated = !!data.authenticated;
        syncUi();
        window.dispatchEvent(new CustomEvent('pc:pro-changed', { detail: { isPro: state.isPro, plan: state.plan } }));
      }
    } catch (e) {}
    return state;
  }

  function openModal(featureLabel) {
    ensureModal();
    const titleEl = document.getElementById('pc-pro-title');
    const subEl = document.getElementById('pc-pro-subtitle');
    if (state.isPro) {
      titleEl.textContent = 'PixelCraft Pro is Active';
      subEl.textContent = `Current plan: ${String(state.plan || 'lifetime').toUpperCase()}. You have full access to all Pro features.`;
    } else if (featureLabel) {
      titleEl.textContent = `Unlock ${featureLabel}`;
      subEl.textContent = 'Activate PixelCraft Pro (Local Sandbox Demo) to unlock this premium feature immediately.';
    } else {
      titleEl.textContent = 'Unlock PixelCraft Pro Features';
      subEl.textContent = 'Get full studio access including A4 Sticker Sheets, Kinetic Video/GIF & Batch ZIP.';
    }
    syncUi();
    document.getElementById('pc-pro-overlay').classList.add('open');
  }

  function closeModal() {
    const el = document.getElementById('pc-pro-overlay');
    if (el) el.classList.remove('open');
    state.pendingCallback = null;
  }

  async function toggleDemoPro() {
    const btn = document.getElementById('pc-pro-action-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Updating...';
    }
    try {
      const res = await fetch('/api/pro/toggle-demo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: state.selectedPlan })
      });
      const data = await res.json();
      state.isPro = !!data.isPro;
      state.plan = data.plan || 'free';
      syncUi();
      window.dispatchEvent(new CustomEvent('pc:pro-changed', { detail: { isPro: state.isPro, plan: state.plan } }));
      if (typeof window.showToast === 'function') {
        window.showToast(data.message || (state.isPro ? 'Pro Activated!' : 'Switched to Free Tier'), state.isPro ? 'success' : 'info');
      }
      const cb = state.pendingCallback;
      closeModal();
      if (state.isPro && typeof cb === 'function') {
        cb();
      }
    } catch (e) {
      if (btn) btn.disabled = false;
      syncUi();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function requirePro(featureLabel, onAllowed) {
    if (state.isPro) {
      if (typeof onAllowed === 'function') onAllowed();
      return true;
    }
    state.pendingCallback = typeof onAllowed === 'function' ? onAllowed : null;
    openModal(featureLabel);
    return false;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      injectStyles();
      refreshStatus();
    });
  } else {
    injectStyles();
    refreshStatus();
  }

  window.PixelCraftPro = {
    isPro: () => state.isPro,
    getPlan: () => state.plan,
    refreshStatus,
    openModal,
    closeModal,
    requirePro
  };
})();
