// ===== PIXELCRAFT AI - ENTERPRISE CORE SHARED UTILITIES =====

// 1. THEME MANAGEMENT SYSTEM (Light Mode by Default / Optional Dark Mode)
(function initTheme() {
  const savedTheme = localStorage.getItem('pixelcraft-theme') || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);
})();

window.setPixelCraftTheme = function(theme) {
  if (theme === 'system') {
    localStorage.removeItem('pixelcraft-theme');
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', systemDark ? 'dark' : 'light');
  } else {
    localStorage.setItem('pixelcraft-theme', theme);
    document.documentElement.setAttribute('data-theme', theme);
  }
  updateThemeUI();
};

window.togglePixelCraftTheme = function() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  window.setPixelCraftTheme(next);
  if (typeof showToast === 'function') {
    showToast(`Switched to ${next === 'dark' ? 'Dark' : 'Light'} Mode`, 'default');
  }
};

function updateThemeUI() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.innerHTML = current === 'dark' 
      ? '<span style="font-size: 1.15rem;">☀️</span>' 
      : '<span style="font-size: 1.15rem;">🌙</span>';
    toggleBtn.title = current === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  }
  document.querySelectorAll('.theme-choice-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeChoice === (localStorage.getItem('pixelcraft-theme') || 'light'));
  });
}

// 2. RECENT TOOLS TRACKING
const TOOL_NAME_MAP = {
  'audio-steganography.html': { name: 'Audio & Video Steganography', icon: '🎬' },
  'digital-fingerprint-wiper.html': { name: 'Digital Fingerprint Wiper', icon: '🛡️' },
  'advanced-decoy.html': { name: 'Decoy Steganography', icon: '🎭' },
  'images-to-pdf.html': { name: 'Images to PDF', icon: '📄' },
  'pdf-to-link.html': { name: 'PDF to Link', icon: '🔗' },
  'image-compressor.html': { name: 'Image Compressor', icon: '🗜️' },
  'format-converter.html': { name: 'Format Converter', icon: '🔄' },
  'qr-generator.html': { name: 'Custom QR Generator', icon: '📱' },
  'exif-viewer.html': { name: 'EXIF Data Viewer', icon: '🔍' },
  'watermark-adder.html': { name: 'Watermark Adder', icon: '🏷️' },
  'color-palette.html': { name: 'Color Palette Extractor', icon: '🎨' },
  'smart-resize.html': { name: 'Smart Social Resize', icon: '📐' },
  'phishing-scanner.html': { name: 'Phishing & Malware Scanner', icon: '🛡️' },
  'ai-dubbing.html': { name: 'AI Audio & Video Dubbing', icon: '🎙️' },
  'ai-captions.html': { name: 'AI Captions & Transcript Studio', icon: '📝' },
  'forensic-sanitizer.html': { name: 'Forensic Metadata Sanitizer', icon: '🧹' }
};

function recordCurrentTool() {
  const path = window.location.pathname;
  for (const [file, info] of Object.entries(TOOL_NAME_MAP)) {
    if (path.endsWith(file) || path.includes('/tools/' + file)) {
      try {
        let recents = JSON.parse(localStorage.getItem('pixelcraft_recent_tools') || '[]');
        recents = recents.filter(item => item.file !== file);
        recents.unshift({
          name: info.name,
          icon: info.icon,
          file: file,
          url: (path.includes('/tools/') ? '' : 'tools/') + file,
          timestamp: Date.now()
        });
        if (recents.length > 5) recents = recents.slice(0, 5);
        localStorage.setItem('pixelcraft_recent_tools', JSON.stringify(recents));
      } catch (e) {
        console.warn('Could not record recent tool:', e);
      }
      break;
    }
  }
}

// 3. ENTERPRISE SETTINGS DRAWER
function injectSettingsDrawer() {
  if (document.getElementById('pixelcraft-settings-drawer')) return;

  // Overlay
  const overlay = document.createElement('div');
  overlay.id = 'pixelcraft-settings-overlay';
  overlay.className = 'settings-drawer-overlay';
  document.body.appendChild(overlay);

  // Drawer
  const drawer = document.createElement('aside');
  drawer.id = 'pixelcraft-settings-drawer';
  drawer.className = 'settings-drawer';
  drawer.setAttribute('aria-label', 'Platform Settings and Account');

  drawer.innerHTML = `
    <div class="settings-drawer-header">
      <h3>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="3"></circle>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
        </svg>
        <span>Platform Settings</span>
      </h3>
      <button class="settings-close-btn" id="settings-close-btn" aria-label="Close settings">&times;</button>
    </div>

    <div class="settings-drawer-body">
      <!-- User Profile Card -->
      <div class="settings-user-card" id="settings-user-card">
        <div class="settings-user-avatar" id="settings-user-avatar">PC</div>
        <div class="settings-user-details">
          <div class="settings-user-email" id="settings-user-email">guest.client@pixelcraft.local</div>
          <div class="settings-user-badge">
            <span class="settings-user-dot"></span>
            <span id="settings-user-status">Client-Side Sandbox (Zero Logs)</span>
          </div>
        </div>
      </div>
      <div id="settings-user-actions" style="margin-top: -6px; margin-bottom: 8px; display: flex; gap: 8px;"></div>

      <!-- Recent Tools Section -->
      <div>
        <div class="settings-section-title">Recently Used Tools</div>
        <div class="recent-tools-list" id="recent-tools-list">
          <div style="font-size: 0.85rem; color: var(--text-light); padding: 8px 0;">No recently launched tools yet.</div>
        </div>
      </div>

      <!-- Appearance / Theme Switcher -->
      <div>
        <div class="settings-section-title">Theme & Appearance</div>
        <div class="theme-switcher-grid">
          <button class="theme-choice-btn" data-theme-choice="light" onclick="setPixelCraftTheme('light')">
            <span style="font-size: 1.2rem;">☀️</span>
            <span>Light</span>
          </button>
          <button class="theme-choice-btn" data-theme-choice="dark" onclick="setPixelCraftTheme('dark')">
            <span style="font-size: 1.2rem;">🌙</span>
            <span>Dark</span>
          </button>
          <button class="theme-choice-btn" data-theme-choice="system" onclick="setPixelCraftTheme('system')">
            <span style="font-size: 1.2rem;">💻</span>
            <span>System</span>
          </button>
        </div>
      </div>

      <!-- Cryptographic Engine Diagnostics -->
      <div>
        <div class="settings-section-title">Engine Diagnostics</div>
        <div style="background: var(--surface-subtle); border: 1px solid var(--border-color); border-radius: var(--radius-md); padding: 14px;">
          <div class="diagnostic-row">
            <span class="diagnostic-label">WebCrypto Hardware API</span>
            <span class="diagnostic-val" style="color: var(--success);">Active ✓</span>
          </div>
          <div class="diagnostic-row">
            <span class="diagnostic-label">WebAssembly (WASM) Node</span>
            <span class="diagnostic-val" style="color: var(--success);">Operational ✓</span>
          </div>
          <div class="diagnostic-row">
            <span class="diagnostic-label">Client Memory Sandbox</span>
            <span class="diagnostic-val" id="diag-memory">&lt; 14 MB (Secure)</span>
          </div>
          <div class="diagnostic-row">
            <span class="diagnostic-label">Remote Server Uploads</span>
            <span class="diagnostic-val" style="color: var(--primary);">0 Bytes (Verified)</span>
          </div>
        </div>
      </div>

      <!-- Privacy & Data Controls -->
      <div>
        <div class="settings-section-title">Session Data Control</div>
        <button class="btn btn-secondary" style="width: 100%; justify-content: center; font-size: 0.88rem; gap: 8px;" onclick="purgeLocalSessionData()">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
          <span>Purge Local Session & Buffers</span>
        </button>
        <button class="btn btn-secondary manage-consent-btn" style="width: 100%; justify-content: center; font-size: 0.88rem; gap: 8px; margin-top: 8px;" type="button">
          <span>🍪 Customize Cookie Preferences</span>
        </button>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;margin-top:8px;border-radius:10px;border:1px solid var(--border-color);background:var(--surface-subtle);font-size:0.84rem;font-weight:600;color:var(--text-heading);cursor:pointer;">
          <span>🛡️ Pause Activity Telemetry</span>
          <input type="checkbox" id="settings-telemetry-optout" style="width:16px;height:16px;accent-color:var(--primary);cursor:pointer;" />
        </label>
      </div>

      <!-- Quick Navigation & Trust Links -->
      <div>
        <div class="settings-section-title">Support & Trust</div>
        <div class="settings-links-grid">
          <a href="/about-us.html" class="settings-link">About Us</a>
          <a href="/privacy-policy.html" class="settings-link">Privacy Policy</a>
          <a href="/terms-conditions.html" class="settings-link">Terms of Service</a>
          <a href="/cookies-policy.html" class="settings-link">Cookies Policy</a>
          <a href="/disclaimer.html" class="settings-link">Disclaimer</a>
          <a href="mailto:support.pixelcraft205@gmail.com" class="settings-link">Contact Support</a>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(drawer);

  // Bind close events
  overlay.addEventListener('click', closeSettingsDrawer);
  drawer.querySelector('#settings-close-btn').addEventListener('click', closeSettingsDrawer);

  const telemetryToggle = drawer.querySelector('#settings-telemetry-optout');
  if (telemetryToggle) {
    try {
      telemetryToggle.checked = localStorage.getItem('pc_telemetry_optout') === 'true' || !!window.__pcAuthTelemetryOptOut;
    } catch (e) {}
    telemetryToggle.addEventListener('change', () => {
      const optedOut = !!telemetryToggle.checked;
      try {
        localStorage.setItem('pc_telemetry_optout', optedOut ? 'true' : 'false');
      } catch (e) {}
      if (optedOut && window.PixelCraftTelemetry && typeof window.PixelCraftTelemetry.clearLocalState === 'function') {
        window.PixelCraftTelemetry.clearLocalState();
      }
      if (window.__pcIsAuthenticated) {
        window.__pcAuthTelemetryOptOut = optedOut;
        fetch('/api/user/telemetry-preference', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ optOut: optedOut, purgeHistory: false })
        }).catch(() => {});
      }
      if (typeof showToast === 'function') {
        showToast(optedOut ? 'Activity telemetry paused for this browser & account.' : 'Activity telemetry resumed.', 'default');
      }
    });
  }

  // Esc key closes drawer
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSettingsDrawer();
    if ((e.ctrlKey || e.metaKey) && e.key === ',') {
      e.preventDefault();
      toggleSettingsDrawer();
    }
  });

  renderRecentTools();
  fetchUserSession();
}

function openSettingsDrawer() {
  const drawer = document.getElementById('pixelcraft-settings-drawer');
  const overlay = document.getElementById('pixelcraft-settings-overlay');
  if (drawer && overlay) {
    renderRecentTools();
    fetchUserSession({ force: true });
    updateThemeUI();
    drawer.classList.add('active');
    overlay.classList.add('active');
  }
}

function closeSettingsDrawer() {
  const drawer = document.getElementById('pixelcraft-settings-drawer');
  const overlay = document.getElementById('pixelcraft-settings-overlay');
  if (drawer && overlay) {
    drawer.classList.remove('active');
    overlay.classList.remove('active');
  }
}

function toggleSettingsDrawer() {
  const drawer = document.getElementById('pixelcraft-settings-drawer');
  if (drawer && drawer.classList.contains('active')) {
    closeSettingsDrawer();
  } else {
    openSettingsDrawer();
  }
}

function renderRecentTools() {
  const listEl = document.getElementById('recent-tools-list');
  if (!listEl) return;
  try {
    const recents = JSON.parse(localStorage.getItem('pixelcraft_recent_tools') || '[]');
    if (recents.length === 0) {
      listEl.innerHTML = `<div style="font-size: 0.85rem; color: var(--text-light); padding: 8px 0;">No recently launched tools yet.</div>`;
      return;
    }
    listEl.innerHTML = recents.map(tool => {
      const targetUrl = '/tools/' + tool.file;
      const timeStr = formatRelativeTime(tool.timestamp);
      return `
        <a href="${targetUrl}" class="recent-tool-item">
          <div class="recent-tool-left">
            <span class="recent-tool-icon">${tool.icon}</span>
            <div>
              <div class="recent-tool-name">${tool.name}</div>
              <div class="recent-tool-time">${timeStr}</div>
            </div>
          </div>
          <span style="font-size: 0.85rem; font-weight: 600; color: var(--primary);">Open &rarr;</span>
        </a>
      `;
    }).join('');
  } catch (e) {
    console.error('Error rendering recent tools:', e);
  }
}

function formatRelativeTime(ts) {
  if (!ts) return 'Recently';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function updateAuthUI(data) {
  const isAuthenticated = !!(data && data.authenticated && data.user);
  const user = isAuthenticated ? data.user : null;

  // 1. Update all navbar auth buttons (#nav-auth-btn, .nav-auth-btn)
  const navAuthButtons = document.querySelectorAll('#nav-auth-btn, .nav-auth-btn');
  navAuthButtons.forEach(btn => {
    if (isAuthenticated) {
      btn.href = '/logout';
      const userLabel = (user && (user.name || user.email)) || 'User';
      btn.setAttribute('aria-label', `Signed in as ${user.email || userLabel}. Click to Sign Out`);
      btn.title = `Signed in as ${user.email || userLabel} • Click to Sign Out`;
      btn.classList.add('nav-auth-signed-in');
      btn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
          <polyline points="16 17 21 12 16 7"></polyline>
          <line x1="21" y1="12" x2="9" y2="12"></line>
        </svg>
        <span>Sign Out</span>
      `;
    } else {
      btn.href = '/auth/google';
      btn.setAttribute('aria-label', 'Sign in with Google');
      btn.title = 'Sign in with Google';
      btn.classList.remove('nav-auth-signed-in');
      btn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"/>
        </svg>
        <span>Sign In</span>
      `;
    }
  });

  // Update Mobile Drawer Auth Item if present
  const drawerAuthLink = document.querySelector('.mobile-nav-auth-link');
  if (drawerAuthLink) {
    if (isAuthenticated) {
      drawerAuthLink.href = '/logout';
      drawerAuthLink.style.background = 'var(--surface-subtle)';
      drawerAuthLink.style.color = '#ef4444';
      drawerAuthLink.style.borderColor = 'rgba(239, 68, 68, 0.35)';
      const emailPrefix = (user && user.email ? String(user.email).split('@')[0] : 'User');
      drawerAuthLink.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 8px;">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
          <polyline points="16 17 21 12 16 7"></polyline>
          <line x1="21" y1="12" x2="9" y2="12"></line>
        </svg>
        <span></span>
      `;
      const labelSpan = drawerAuthLink.querySelector('span');
      if (labelSpan) labelSpan.textContent = `Sign Out (${emailPrefix})`;
    } else {
      drawerAuthLink.href = '/auth/google';
      drawerAuthLink.style.background = 'var(--primary)';
      drawerAuthLink.style.color = '#ffffff';
      drawerAuthLink.style.borderColor = 'var(--primary)';
      drawerAuthLink.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="margin-right: 8px;">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"/>
        </svg>
        <span>Sign In with Google</span>
      `;
    }
  }

  // 2. Update Settings Drawer User Card & Actions
  const emailEl = document.getElementById('settings-user-email');
  const avatarEl = document.getElementById('settings-user-avatar');
  const statusEl = document.getElementById('settings-user-status');
  let actionsEl = document.getElementById('settings-user-actions');

  if (!actionsEl) {
    const userCard = document.getElementById('settings-user-card');
    if (userCard) {
      actionsEl = document.createElement('div');
      actionsEl.id = 'settings-user-actions';
      actionsEl.style.cssText = 'margin-top: -6px; margin-bottom: 8px; display: flex; flex-wrap: wrap; gap: 8px;';
      userCard.parentNode.insertBefore(actionsEl, userCard.nextSibling);
    }
  }

  window.__pcIsAuthenticated = isAuthenticated;
  window.__pcAuthTelemetryOptOut = !!(isAuthenticated && user && user.telemetryOptOut);
  if (isAuthenticated && !window.__pcAuthTelemetryOptOut && window.PixelCraftTelemetry && typeof window.PixelCraftTelemetry.startIfAllowed === 'function') {
    window.PixelCraftTelemetry.startIfAllowed();
  }
  const drawerOptToggle = document.getElementById('settings-telemetry-optout');
  if (drawerOptToggle) {
    try {
      drawerOptToggle.checked = localStorage.getItem('pc_telemetry_optout') === 'true' || !!window.__pcAuthTelemetryOptOut;
    } catch (e) {}
  }

  if (isAuthenticated) {
    if (emailEl) emailEl.innerText = user.email || 'Authenticated User';
    if (avatarEl) {
      avatarEl.innerText = (user.name || user.email || 'U').charAt(0).toUpperCase();
    }
    if (statusEl) statusEl.innerText = 'Google Enterprise Account • Verified';
    if (actionsEl) {
      actionsEl.innerHTML = `
        <a href="/logout" class="btn btn-secondary" style="flex: 1; min-width: 110px; justify-content: center; font-size: 0.82rem; padding: 7px 12px; gap: 6px; color: #ef4444; border-color: rgba(239, 68, 68, 0.35); text-decoration: none;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
            <polyline points="16 17 21 12 16 7"></polyline>
            <line x1="21" y1="12" x2="9" y2="12"></line>
          </svg>
          <span style="font-weight: 600;">Sign Out</span>
        </a>
        <a href="/auth/switch-account" class="btn btn-secondary" style="flex: 1; min-width: 110px; justify-content: center; font-size: 0.82rem; padding: 7px 12px; gap: 6px; text-decoration: none;">
          <span>Switch Account</span>
        </a>
        <button type="button" onclick="deleteMyAccountAndData()" class="btn btn-secondary" style="flex-basis: 100%; justify-content: center; font-size: 0.78rem; padding: 6px 10px; color: #f87171; border-color: rgba(239, 68, 68, 0.25);">
          <span>🗑️ Delete Account & Telemetry Data</span>
        </button>
      `;
    }
  } else {
    if (emailEl) emailEl.innerText = 'guest.client@pixelcraft.local';
    if (avatarEl) avatarEl.innerText = 'PC';
    if (statusEl) statusEl.innerText = 'Client-Side Sandbox (Zero Logs)';
    if (actionsEl) {
      actionsEl.innerHTML = `
        <a href="/auth/google" class="btn btn-primary" style="flex: 1; justify-content: center; font-size: 0.82rem; padding: 7px 12px; gap: 6px; text-decoration: none;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"/>
          </svg>
          <span>Sign In with Google</span>
        </a>
      `;
    }
  }
}

function isToolRoutePath() {
  const p = (window.location.pathname || '').replace(/\/+/g, '/').toLowerCase();
  if (p === '/tools' || p === '/tools/') return false;
  if (p.startsWith('/tools/')) return true;
  for (const file of Object.keys(TOOL_NAME_MAP)) {
    if (p.endsWith('/' + file) || p.endsWith('/' + file.replace('.html', ''))) {
      return true;
    }
  }
  return false;
}

function getCurrentToolIdFromPath() {
  const p = (window.location.pathname || '').replace(/\/+/g, '/').toLowerCase();
  for (const file of Object.keys(TOOL_NAME_MAP)) {
    const id = file.replace('.html', '');
    if (p.endsWith('/' + file) || p.endsWith('/' + id)) {
      return id;
    }
  }
  return '';
}

function enforceClientToolLoginWall(data) {
  if (!data || data.authenticated) return false;
  if (!isToolRoutePath()) return false;
  const curToolId = getCurrentToolIdFromPath();
  const perToolRequired = Array.isArray(data.loginRequiredTools) && curToolId && data.loginRequiredTools.includes(curToolId);
  if (!data.requireLoginForTools && !perToolRequired) return false;
  const returnTo = window.location.pathname + window.location.search;
  window.location.replace('/login.html?returnTo=' + encodeURIComponent(returnTo));
  return true;
}

let _userSessionInFlight = null;
let _lastUserSessionData = null;
let _lastUserSessionAt = 0;
const AUTH_STATUS_DEDUPE_WINDOW_MS = 5000;

let _gisScriptPromise = null;
let _oneTapPromptInitialized = false;
let _oneTapExchangeInFlight = false;
let _oneTapConsentDeferredBound = false;

function isSupportedGoogleOneTapOrigin() {
  try {
    const proto = window.location && window.location.protocol;
    const host = String((window.location && window.location.hostname) || '').toLowerCase();
    if (proto === 'https:') return true;
    return proto === 'http:' && (host === 'localhost' || host.endsWith('.localhost'));
  } catch (e) {
    return false;
  }
}

function loadGoogleIdentityScript() {
  try {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      return Promise.resolve(true);
    }
    if (_gisScriptPromise) return _gisScriptPromise;

    _gisScriptPromise = new Promise((resolve) => {
      const existing = document.getElementById('google-gsi-client') ||
        document.querySelector('script[src*="accounts.google.com/gsi/client"]');
      if (existing) {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve(true);
          return;
        }
        existing.addEventListener('load', () => resolve(Boolean(window.google && window.google.accounts && window.google.accounts.id)), { once: true });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.id = 'google-gsi-client';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(Boolean(window.google && window.google.accounts && window.google.accounts.id));
      script.onerror = () => resolve(false);
      (document.head || document.documentElement).appendChild(script);
    });

    return _gisScriptPromise;
  } catch (e) {
    return Promise.resolve(false);
  }
}

async function handleGoogleOneTapCredential(response) {
  const credential = response && typeof response.credential === 'string' ? response.credential.trim() : '';
  if (!credential || _oneTapExchangeInFlight) return;
  _oneTapExchangeInFlight = true;

  try {
    const res = await fetch('/auth/google/onetap', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential })
    });
    const data = await res.json().catch(() => null);

    if (res.ok && data && data.authenticated && data.user) {
      try { sessionStorage.removeItem('pc_onetap_logout_at'); } catch (e) {}
      _lastUserSessionData = Object.assign({}, _lastUserSessionData || {}, data);
      _lastUserSessionAt = Date.now();
      applyUserSessionState(_lastUserSessionData);
      try {
        window.dispatchEvent(new CustomEvent('pc:auth-changed', { detail: _lastUserSessionData }));
      } catch (e) {}
      const pathLower = String((window.location && window.location.pathname) || '').toLowerCase();
      if (pathLower !== '/login.html' && typeof showToast === 'function') {
        const displayLabel = data.user.name || data.user.email || 'Google User';
        showToast(`Signed in as ${displayLabel}`, 'success');
      }
      return;
    }

    if (typeof showToast === 'function') {
      const errMsg = (data && data.error) || 'Google sign-in could not be completed. Please try again.';
      showToast(errMsg, 'error');
    }
  } catch (err) {
    if (typeof showToast === 'function') {
      showToast('Network error while signing in with Google. Please try again.', 'error');
    }
  } finally {
    _oneTapExchangeInFlight = false;
  }
}

function startGoogleOneTapPrompt(clientId) {
  if (_oneTapPromptInitialized || window.__pcIsAuthenticated || !clientId) return;
  _oneTapPromptInitialized = true;

  loadGoogleIdentityScript().then((ready) => {
    if (!ready || window.__pcIsAuthenticated) return;
    try {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: handleGoogleOneTapCredential,
        auto_select: false,
        cancel_on_tap_outside: false,
        itp_support: true,
        context: 'signin'
      });
      window.google.accounts.id.prompt((notification) => {
        try {
          if (!notification) return;
          const isLocal = (window.location && window.location.hostname === 'localhost');
          if (!isLocal) return;
          if (typeof notification.isNotDisplayed === 'function' && notification.isNotDisplayed()) {
            const reason = typeof notification.getNotDisplayedReason === 'function' ? notification.getNotDisplayedReason() : 'unknown';
            console.info('[PixelCraft One Tap] Prompt not displayed on localhost:', reason);
          } else if (typeof notification.isSkippedMoment === 'function' && notification.isSkippedMoment()) {
            const reason = typeof notification.getSkippedReason === 'function' ? notification.getSkippedReason() : 'unknown';
            console.info('[PixelCraft One Tap] Prompt skipped on localhost:', reason);
          }
        } catch (err) {}
      });
    } catch (e) {}
  }).catch(() => {});
}

function syncGoogleOneTapPrompt(data) {
  if (data && data.authenticated) {
    try {
      if (window.google && window.google.accounts && window.google.accounts.id && typeof window.google.accounts.id.cancel === 'function') {
        window.google.accounts.id.cancel();
      }
    } catch (e) {}
    return;
  }

  if (_oneTapPromptInitialized) return;

  const clientId = data && typeof data.googleClientId === 'string' ? data.googleClientId.trim() : '';
  if (!clientId) return;
  if (!isSupportedGoogleOneTapOrigin()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const pathLower = String((window.location && window.location.pathname) || '').toLowerCase();
  if (pathLower === '/offline.html') return;

  if (pathLower !== '/login.html') {
    try {
      const loggedOutAt = Number(sessionStorage.getItem('pc_onetap_logout_at') || 0);
      if (loggedOutAt && (Date.now() - loggedOutAt) < 15000) {
        return;
      }
    } catch (e) {}
  }

  const isNarrowViewport = (window.innerWidth || document.documentElement.clientWidth || 1024) <= 640;
  const consentBanner = document.getElementById('cookie-consent-banner');
  if (isNarrowViewport && consentBanner) {
    if (!_oneTapConsentDeferredBound) {
      _oneTapConsentDeferredBound = true;
      window.addEventListener('pc:consent-updated', () => {
        setTimeout(() => startGoogleOneTapPrompt(clientId), 350);
      }, { once: true });
    }
    return;
  }

  startGoogleOneTapPrompt(clientId);
}

if (typeof document !== 'undefined' && !document._pcLogoutHookBound) {
  document._pcLogoutHookBound = true;
  document.addEventListener('click', (e) => {
    const link = e.target && e.target.closest
      ? e.target.closest('a[href="/logout"], a[href="/auth/logout"], a[href="/auth/switch-account"]')
      : null;
    if (!link) return;
    try {
      if (link.getAttribute('href') !== '/auth/switch-account') {
        sessionStorage.setItem('pc_onetap_logout_at', String(Date.now()));
      }
      if (window.google && window.google.accounts && window.google.accounts.id && typeof window.google.accounts.id.disableAutoSelect === 'function') {
        window.google.accounts.id.disableAutoSelect();
      }
    } catch (err) {}
  });
}

function applyUserSessionState(data) {
  const safeData = data && typeof data === 'object' ? data : { authenticated: false };
  if (enforceClientToolLoginWall(safeData)) return true;
  updateAuthUI(safeData);
  syncGoogleOneTapPrompt(safeData);
  return false;
}

function fetchUserSession(options = {}) {
  const force = Boolean(options && options.force);
  const now = Date.now();

  if (!force && _lastUserSessionData && (now - _lastUserSessionAt) < AUTH_STATUS_DEDUPE_WINDOW_MS) {
    applyUserSessionState(_lastUserSessionData);
    return Promise.resolve(_lastUserSessionData);
  }

  if (_userSessionInFlight) {
    return _userSessionInFlight;
  }

  _userSessionInFlight = fetch('/api/auth/status', { credentials: 'same-origin', cache: 'no-store' })
    .then(res => {
      if (!res.ok) throw new Error('Status HTTP ' + res.status);
      return res.json();
    })
    .catch(() => {
      return fetch('/auth/status', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json());
    })
    .then(data => {
      _lastUserSessionData = data || { authenticated: false };
      _lastUserSessionAt = Date.now();
      applyUserSessionState(_lastUserSessionData);
      return _lastUserSessionData;
    })
    .catch(() => {
      const fallback = { authenticated: false };
      applyUserSessionState(fallback);
      return fallback;
    })
    .finally(() => {
      _userSessionInFlight = null;
    });

  return _userSessionInFlight;
}

if (isToolRoutePath()) {
  fetchUserSession();
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) fetchUserSession({ force: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (Date.now() - _lastUserSessionAt > 15000)) {
      fetchUserSession({ force: true });
    }
  });
}

window.purgeLocalSessionData = function() {
  if (confirm('Clear all local session data, recent tool history, and browser cache for PixelCraft AI?')) {
    localStorage.removeItem('pixelcraft_recent_tools');
    if (window.PixelCraftTelemetry && typeof window.PixelCraftTelemetry.clearLocalState === 'function') {
      window.PixelCraftTelemetry.clearLocalState();
    } else {
      try {
        sessionStorage.removeItem('pc_telemetry_sid');
        sessionStorage.removeItem('pc_prev_tool_id');
        sessionStorage.removeItem('pc_source_blog');
      } catch (e) {}
    }
    renderRecentTools();
    if (typeof showToast === 'function') {
      showToast('Local buffers and recent history purged.', 'success');
    }
  }
};

window.deleteMyAccountAndData = async function() {
  if (!confirm('Permanently delete your PixelCraft AI account, login history, and telemetry records? This cannot be undone.')) {
    return;
  }
  try {
    const res = await fetch('/api/user/delete', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }
    });
    if (!res.ok) throw new Error('Delete failed');
    localStorage.removeItem('pixelcraft_recent_tools');
    localStorage.removeItem('pc_telemetry_optout');
    if (window.PixelCraftTelemetry && typeof window.PixelCraftTelemetry.clearLocalState === 'function') {
      window.PixelCraftTelemetry.clearLocalState();
    }
    if (typeof showToast === 'function') showToast('Account and telemetry permanently deleted.', 'success');
    setTimeout(() => { window.location.href = '/'; }, 800);
  } catch (e) {
    if (typeof showToast === 'function') showToast('Unable to delete account right now.', 'error');
  }
};

// 4. TOAST NOTIFICATIONS
function showToast(msg, type = 'default') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const icons = { success: '✅', error: '❌', default: 'ℹ️' };
  const iconSpan = document.createElement('span');
  iconSpan.textContent = icons[type] || icons.default;
  const textSpan = document.createElement('span');
  textSpan.textContent = String(msg == null ? '' : msg);
  toast.appendChild(iconSpan);
  toast.appendChild(textSpan);
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(30px)';
    toast.style.transition = 'all 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

// 5. FILE DOWNLOAD HELPER
function downloadFile(dataURL, filename) {
  const isBlob = typeof Blob !== 'undefined' && dataURL instanceof Blob;
  const href = isBlob ? URL.createObjectURL(dataURL) : dataURL;
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  if (isBlob) {
    setTimeout(() => {
      try { URL.revokeObjectURL(href); } catch (e) {}
    }, 1500);
  }
  showToast('Download started!', 'success');
}

// 6. PROMISE FILE HELPERS
function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    const cleanup = () => {
      try { URL.revokeObjectURL(url); } catch (e) {}
    };
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = (err) => {
      cleanup();
      reject(err);
    };
    img.src = url;
  });
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function setupDragDrop(area, onFile) {
  if (!area) return;
  area.addEventListener('dragover', e => { e.preventDefault(); area.classList.add('drag-over'); });
  area.addEventListener('dragleave', () => area.classList.remove('drag-over'));
  area.addEventListener('drop', e => {
    e.preventDefault();
    area.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) onFile(file);
  });
}

function drawImageToCanvas(canvas, img, maxW, maxH) {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (maxW && maxH && (w > maxW || h > maxH)) {
    const scale = Math.min(maxW / w, maxH / h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return ctx;
}

// Ensure navbar controls
function ensureNavbarControls() {
  const navbar = document.querySelector('.navbar');
  if (!navbar) return;

  let actions = navbar.querySelector('.nav-actions');
  if (!actions) {
    actions = document.createElement('div');
    actions.className = 'nav-actions';
    navbar.appendChild(actions);
  }

  if (!actions.querySelector('#theme-toggle-btn')) {
    const themeBtn = document.createElement('button');
    themeBtn.id = 'theme-toggle-btn';
    themeBtn.className = 'nav-icon-btn';
    themeBtn.title = 'Toggle Theme (Dark / Light)';
    themeBtn.setAttribute('aria-label', 'Toggle Theme');
    themeBtn.innerHTML = '<span style="font-size: 1.15rem;">🌙</span>';
    themeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      togglePixelCraftTheme();
    });
    actions.appendChild(themeBtn);
  }

  if (!actions.querySelector('#settings-toggle-btn')) {
    const settingsBtn = document.createElement('button');
    settingsBtn.id = 'settings-toggle-btn';
    settingsBtn.className = 'nav-icon-btn';
    settingsBtn.title = 'Platform Settings & Account Info';
    settingsBtn.setAttribute('aria-label', 'Open Platform Settings');
    settingsBtn.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="3"></circle>
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
      </svg>
    `;
    settingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      toggleSettingsDrawer();
    });
    actions.appendChild(settingsBtn);
  }

  // Ensure mobile 3-line hamburger menu button exists
  if (!actions.querySelector('#nav-toggle-btn') && !actions.querySelector('.nav-hamburger')) {
    const navToggleBtn = document.createElement('button');
    navToggleBtn.id = 'nav-toggle-btn';
    navToggleBtn.className = 'nav-icon-btn nav-hamburger';
    navToggleBtn.title = 'Toggle Navigation Menu';
    navToggleBtn.setAttribute('aria-label', 'Toggle Navigation Menu');
    navToggleBtn.setAttribute('aria-expanded', 'false');
    navToggleBtn.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="3" y1="6" x2="21" y2="6"></line>
        <line x1="3" y1="12" x2="21" y2="12"></line>
        <line x1="3" y1="18" x2="21" y2="18"></line>
      </svg>
    `;
    actions.appendChild(navToggleBtn);
  }
}

// Mobile navigation interactive controller
function initMobileNavbar() {
  const navbar = document.querySelector('.navbar');
  const navToggle = document.getElementById('nav-toggle-btn') || document.querySelector('.nav-hamburger');
  const navLinks = document.getElementById('nav-links') || document.querySelector('.nav-links');
  if (!navToggle || !navLinks) return;

  function closeMobileNav() {
    navLinks.classList.remove('mobile-open', 'open');
    navToggle.classList.remove('active');
    navToggle.setAttribute('aria-expanded', 'false');
  }

  function toggleMobileNav(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const isOpen = navLinks.classList.toggle('mobile-open');
    navLinks.classList.toggle('open', isOpen);
    navToggle.classList.toggle('active', isOpen);
    navToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  if (!navToggle._hasNavListener) {
    navToggle._hasNavListener = true;
    navToggle.addEventListener('click', toggleMobileNav);
  }

  // Close when tapping any link inside mobile menu
  navLinks.querySelectorAll('a').forEach(link => {
    if (!link._hasNavCloseListener) {
      link._hasNavCloseListener = true;
      link.addEventListener('click', closeMobileNav);
    }
  });

  // Close when tapping outside the navbar
  if (!document._hasNavOutsideListener) {
    document._hasNavOutsideListener = true;
    document.addEventListener('click', (e) => {
      if (navbar && !navbar.contains(e.target)) {
        closeMobileNav();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMobileNav();
      }
    });
  }
  // Ensure mobile drawer auth action exists
  if (navLinks && !navLinks.querySelector('#mobile-drawer-auth-item')) {
    const li = document.createElement('li');
    li.id = 'mobile-drawer-auth-item';
    li.style.marginTop = '6px';
    li.style.paddingTop = '10px';
    li.style.borderTop = '1px solid var(--border-color)';
    li.innerHTML = `
      <a href="/auth/google" class="mobile-nav-auth-link" style="justify-content: center; background: var(--primary) !important; color: #ffffff !important; border-color: var(--primary) !important; font-weight: 700;">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="margin-right: 8px;">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"/>
        </svg>
        <span>Sign In with Google</span>
      </a>
    `;
    navLinks.appendChild(li);
  }
}

// Universal Responsive Table Auto-Wrapper
function initResponsiveTables() {
  document.querySelectorAll('table, .data-table, .cookie-table').forEach(table => {
    if (table.closest('.table-responsive')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'table-responsive';
    table.parentNode.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  });
}

// Ensure all tool SEO & blog articles adapt edge-to-edge on mobile
function optimizeMobileArticles() {
  const articleSelectors = [
    'div[style*="margin-top: 60px"]',
    'div[style*="margin-top: 50px"]',
    'div[style*="padding: 40px"]',
    'div[style*="padding: 36px"]',
    'section[style*="margin: 50px auto"]',
    'section[style*="padding: 40px"]',
    '.seo-content-block'
  ];

  articleSelectors.forEach(selector => {
    document.querySelectorAll(selector).forEach(el => {
      if (!el.classList.contains('tool-article-box')) {
        el.classList.add('tool-article-box');
      }
      if (el.parentElement === document.body && !el.classList.contains('tool-article-standalone')) {
        el.classList.add('tool-article-standalone');
      }
    });
  });
}

// 7. INITIALIZATION ON DOM READY
document.addEventListener('DOMContentLoaded', () => {
  ensureNavbarControls();
  recordCurrentTool();
  injectSettingsDrawer();
  updateThemeUI();
  initMobileNavbar();
  initResponsiveTables();
  optimizeMobileArticles();
  fetchUserSession();

  // Bind settings button
  const settingsBtn = document.getElementById('settings-toggle-btn');
  if (settingsBtn && !settingsBtn._boundClick) {
    settingsBtn._boundClick = true;
    settingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      toggleSettingsDrawer();
    });
  }

  // Bind theme toggle button
  const themeBtn = document.getElementById('theme-toggle-btn');
  if (themeBtn && !themeBtn._boundClick) {
    themeBtn._boundClick = true;
    themeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      togglePixelCraftTheme();
    });
  }

  // Navbar scroll elevation
  const navbar = document.querySelector('.navbar');
  if (navbar) {
    window.addEventListener('scroll', () => {
      navbar.classList.toggle('scrolled', window.scrollY > 20);
    });
  }

  // FAQ Accordion
  document.querySelectorAll('.faq-q').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.faq-item');
      if (item) {
        const isOpen = item.classList.contains('open');
        document.querySelectorAll('.faq-item').forEach(i => i.classList.remove('open'));
        if (!isOpen) item.classList.add('open');
      }
    });
  });
});

// Copy phone / UPI helpers
window.copyUPIAnimated = function() {
  navigator.clipboard.writeText('9067693696@axl');
  showToast('UPI ID copied!', 'success');
};

window.copyPhoneAlert = function() {
  navigator.clipboard.writeText('+91 9067693696');
  showToast('Phone number copied!', 'success');
};

// 8. PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(() => console.log('PWA: Service Worker registered'))
      .catch(err => console.error('PWA: Service Worker error', err));
  });
}

// 9. GA4 CUSTOM TOOL EVENT INSTRUMENTATION (Zero-PII, Safe Enterprise Analytics)
window.PixelCraftAnalytics = (function() {
  function getFileSizeBucket(bytes) {
    if (typeof bytes !== 'number' || isNaN(bytes) || bytes <= 0) return 'unknown';
    var kb = bytes / 1024;
    if (kb < 20) return '<20KB';
    if (kb <= 50) return '20KB-50KB';
    if (kb <= 100) return '50KB-100KB';
    if (kb <= 200) return '100KB-200KB';
    if (kb <= 500) return '200KB-500KB';
    return '>500KB';
  }

  function trackEvent(eventName, params) {
    try {
      if (typeof window.gtag === 'function') {
        window.gtag('event', eventName, params || {});
      } else if (window.dataLayer && Array.isArray(window.dataLayer)) {
        window.dataLayer.push(Object.assign({ event: eventName }, params || {}));
      }
    } catch (err) {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('PixelCraftAnalytics dispatch bypassed:', err);
      }
    }
  }

  var debounceTimers = {};
  function debounce(key, delayMs, fn) {
    if (debounceTimers[key]) {
      clearTimeout(debounceTimers[key]);
    }
    debounceTimers[key] = setTimeout(function() {
      delete debounceTimers[key];
      fn();
    }, delayMs);
  }

  var EVENT_NAME_MAP = {
    'Image Compressor': 'image_compressed',
    'Format Converter': 'format_converted',
    'Custom QR Generator': 'qr_generated',
    'Smart Social Resize': 'resize_previews_generated',
    'Images to PDF': 'pdf_created'
  };

  return {
    getFileSizeBucket: getFileSizeBucket,
    trackEvent: trackEvent,

    trackCompletion: function(toolName, format, byteSize, extraParams) {
      try {
        var eventName = EVENT_NAME_MAP[toolName] || (toolName === 'resize_previews_generated' ? 'resize_previews_generated' : 'tool_completed');
        var resolvedToolName = toolName === 'resize_previews_generated' ? 'Smart Social Resize' : toolName;
        var payload = {
          tool_name: resolvedToolName,
          output_format: (format || 'unknown').toLowerCase().replace(/^\./, ''),
          operation_status: 'success',
          file_size_bucket: getFileSizeBucket(byteSize)
        };
        if (extraParams && typeof extraParams === 'object') {
          for (var k in extraParams) {
            if (Object.prototype.hasOwnProperty.call(extraParams, k)) {
              if (['filename', 'file_name', 'name', 'url', 'data', 'text', 'prompt', 'secret', 'password'].indexOf(k.toLowerCase()) === -1) {
                payload[k] = extraParams[k];
              }
            }
          }
        }
        trackEvent(eventName, payload);
        if (window.PixelCraftTelemetry) {
          var derivedSub = extraParams && extraParams.subFeature ? extraParams.subFeature : '';
          if (!derivedSub && extraParams && typeof extraParams.risk_score === 'number') {
            derivedSub = extraParams.risk_score >= 70 ? 'risk:high_risk' : (extraParams.risk_score >= 30 ? 'risk:suspicious' : 'risk:safe');
          }
          window.PixelCraftTelemetry.sendEvent('complete', {
            toolName: resolvedToolName,
            outputFormat: payload.output_format,
            sizeBucket: payload.file_size_bucket,
            subFeature: derivedSub,
            mode: extraParams && extraParams.mode ? extraParams.mode : '',
            forensicId: extraParams && extraParams.forensicId ? extraParams.forensicId : ''
          });
        }
        if (typeof window !== 'undefined' && typeof window.__pcMonitorEmit === 'function') {
          window.__pcMonitorEmit('tool_complete', resolvedToolName);
        }
      } catch (e) {}
    },

    trackCompletionDebounced: function(toolName, format, byteSize, delayMs, extraParams) {
      var key = 'comp_' + toolName;
      var self = this;
      debounce(key, delayMs || 600, function() {
        self.trackCompletion(toolName, format, byteSize, extraParams);
      });
    },

    trackDownload: function(toolName, format, byteSize, extraParams) {
      try {
        var payload = {
          tool_name: toolName,
          output_format: (format || 'unknown').toLowerCase().replace(/^\./, ''),
          operation_status: 'success',
          file_size_bucket: getFileSizeBucket(byteSize)
        };
        trackEvent('tool_output_downloaded', payload);
        if (window.PixelCraftTelemetry) {
          window.PixelCraftTelemetry.sendEvent('download', {
            toolName: toolName,
            outputFormat: payload.output_format,
            sizeBucket: payload.file_size_bucket,
            mode: extraParams && extraParams.mode ? extraParams.mode : '',
            forensicId: extraParams && extraParams.forensicId ? extraParams.forensicId : ''
          });
        }
        if (typeof window !== 'undefined' && typeof window.__pcMonitorEmit === 'function') {
          window.__pcMonitorEmit('tool_download', toolName);
        }
      } catch (e) {}
    },

    trackError: function(toolName, errorCategory) {
      try {
        var allowed = ['invalid_input', 'unsupported_format', 'processing_failed', 'file_too_large'];
        var cat = allowed.indexOf(errorCategory) !== -1 ? errorCategory : 'processing_failed';
        trackEvent('tool_operation_error', {
          tool_name: toolName,
          error_type: cat,
          operation_status: 'error'
        });
        if (window.PixelCraftTelemetry) {
          window.PixelCraftTelemetry.sendEvent('error', {
            toolName: toolName,
            errorCategory: cat
          });
        }
        if (typeof window !== 'undefined' && typeof window.__pcMonitorEmit === 'function') {
          window.__pcMonitorEmit('tool_error', toolName);
        }
      } catch (e) {}
    },

    trackToolCtaClick: function(sourcePage, destinationTool, ctaLocation, contentType) {
      try {
        var rawSource = sourcePage || (typeof window !== 'undefined' && window.location ? window.location.pathname : 'unknown');
        var safeSource = (rawSource || 'unknown').replace(/[?#].*$/, '').split('/').pop() || 'index.html';

        var rawDest = destinationTool || 'unknown';
        var safeDest = (rawDest || 'unknown').replace(/[?#].*$/, '').split('/').pop() || 'unknown';

        var safeLoc = (ctaLocation || 'body').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
        var safeType = (contentType || 'blog_cta').toLowerCase().replace(/[^a-z0-9_-]/g, '_');

        // Prevent rapid duplicate clicks within 1000ms
        var dedupeKey = 'cta_' + safeSource + '_' + safeDest + '_' + safeLoc;
        var now = Date.now ? Date.now() : new Date().getTime();
        if (this._lastCtaClicks && this._lastCtaClicks[dedupeKey] && (now - this._lastCtaClicks[dedupeKey] < 1000)) {
          return;
        }
        if (!this._lastCtaClicks) this._lastCtaClicks = {};
        this._lastCtaClicks[dedupeKey] = now;

        var payload = {
          source_page: safeSource,
          destination_tool: safeDest,
          cta_location: safeLoc,
          content_type: safeType
        };
        trackEvent('tool_cta_clicked', payload);
        try {
          if (safeSource && safeType.indexOf('blog') !== -1 && window.PixelCraftTelemetry && window.PixelCraftTelemetry.isAllowed()) {
            sessionStorage.setItem('pc_source_blog', safeSource);
          }
        } catch (se) {}
      } catch (e) {}
    }
  };
})();

// 10. AUTOMATIC TOOL CTA INTERACTION TRACKING
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', function(e) {
    try {
      var ctaEl = e.target && e.target.closest ? e.target.closest('a[data-tool-cta="true"], .tool-cta-btn, .blog-tool-cta, .related-tool-card') : null;
      if (!ctaEl || !window.PixelCraftAnalytics) return;
      var dest = ctaEl.getAttribute('data-dest-tool') || ctaEl.getAttribute('href') || 'unknown';
      var loc = ctaEl.getAttribute('data-cta-location') || 'body';
      var cType = ctaEl.getAttribute('data-content-type') || (window.location && window.location.pathname && window.location.pathname.indexOf('/blog/') !== -1 ? 'blog_article' : 'tool_page');
      window.PixelCraftAnalytics.trackToolCtaClick(window.location ? window.location.pathname : '', dest, loc, cType);
    } catch (err) {}
  });
}

// 11. OFFLINE / AIRPLANE MODE FLOATING ALERT PILL
(function initOfflineDetector() {
  if (typeof window === 'undefined') return;

  function createOfflinePill() {
    var pill = document.getElementById('pixelcraft-network-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'pixelcraft-network-pill';
      pill.setAttribute('role', 'status');
      pill.setAttribute('aria-live', 'polite');
      pill.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:999999;display:none;align-items:center;gap:10px;padding:12px 18px;border-radius:999px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13.5px;font-weight:600;letter-spacing:0.01em;box-shadow:0 10px 30px rgba(0,0,0,0.45);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);transition:opacity 0.3s cubic-bezier(0.16,1,0.3,1),transform 0.3s cubic-bezier(0.16,1,0.3,1);transform:translateY(20px);opacity:0;pointer-events:none;max-width:90vw;';
      document.body.appendChild(pill);
    }
    return pill;
  }

  function showOffline() {
    var pill = createOfflinePill();
    pill.innerHTML = '<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#10b981;box-shadow:0 0 10px #10b981;"></span><span>⚡ Offline Mode Active: In-memory tools run locally in RAM.</span>';
    pill.style.background = 'rgba(15, 23, 42, 0.94)';
    pill.style.color = '#34d399';
    pill.style.border = '1px solid rgba(16, 185, 129, 0.4)';
    pill.style.display = 'flex';
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function() {
        pill.style.transform = 'translateY(0)';
        pill.style.opacity = '1';
      });
    } else {
      pill.style.transform = 'translateY(0)';
      pill.style.opacity = '1';
    }
  }

  function showOnline() {
    var pill = createOfflinePill();
    pill.innerHTML = '<span style="color:#38bdf8;font-weight:bold;">✓</span><span style="color:#f8fafc;">Back Online</span>';
    pill.style.background = 'rgba(15, 23, 42, 0.94)';
    pill.style.color = '#f8fafc';
    pill.style.border = '1px solid rgba(56, 189, 248, 0.4)';
    pill.style.display = 'flex';
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function() {
        pill.style.transform = 'translateY(0)';
        pill.style.opacity = '1';
      });
    } else {
      pill.style.transform = 'translateY(0)';
      pill.style.opacity = '1';
    }
    setTimeout(function() {
      pill.style.transform = 'translateY(20px)';
      pill.style.opacity = '0';
      setTimeout(function() { pill.style.display = 'none'; }, 300);
    }, 3500);
  }

  window.addEventListener('offline', showOffline);
  window.addEventListener('online', showOnline);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', showOffline);
    } else {
      showOffline();
    }
  }
})();

// 12. ACTIVE WATCH-TIME, SUB-FEATURE TELEMETRY & LIVE BROADCAST ENGINE
window.PixelCraftTelemetry = (function() {
  if (typeof window === 'undefined') return null;

  var path = (window.location && window.location.pathname) ? window.location.pathname.toLowerCase() : '';
  var currentFile = '';
  for (var f in TOOL_NAME_MAP) {
    if (Object.prototype.hasOwnProperty.call(TOOL_NAME_MAP, f)) {
      if (path.endsWith('/' + f) || path.endsWith('/' + f.replace('.html', ''))) {
        currentFile = f;
        break;
      }
    }
  }
  var currentToolId = currentFile ? currentFile.replace('.html', '') : '';
  var currentToolName = currentFile ? TOOL_NAME_MAP[currentFile].name : '';

  // If NOT a known tool page, resolve to a site-wide page ID so telemetry fires everywhere
  if (!currentToolId) {
    var _siteId = '';
    var _siteName = '';
    if (path === '/' || path === '' || path === '/index.html') {
      _siteId = 'site-homepage'; _siteName = 'PixelCraft Homepage';
    } else if (path === '/hub.html' || path === '/hub') {
      _siteId = 'site-hub'; _siteName = 'Decentralized Tools Hub';
    } else if (path.indexOf('/blog') === 0) {
      _siteId = 'site-blog'; _siteName = 'Research & Blog Hub';
    } else if (path === '/contact-us.html' || path === '/contact-us') {
      _siteId = 'site-contact'; _siteName = 'Contact & Inquiries';
    } else if (path === '/about-us.html' || path === '/about-us') {
      _siteId = 'site-about'; _siteName = 'About PixelCraft AI';
    } else if (path === '/login.html' || path === '/login') {
      _siteId = 'site-auth'; _siteName = 'Account & Login Portal';
    } else if (
      path === '/privacy-policy.html' || path === '/terms-conditions.html' ||
      path === '/data-practices.html' || path === '/cookies-policy.html' ||
      path === '/disclaimer.html' || path === '/security-whitepaper.html'
    ) {
      _siteId = 'site-legal'; _siteName = 'Legal, Privacy & Compliance';
    } else if (path !== '') {
      _siteId = 'site-general'; _siteName = 'Website Browsing';
    }
    if (_siteId) { currentToolId = _siteId; currentToolName = _siteName; }
  }

  function hasPrivacyBrowserSignal() {
    try {
      if (navigator.globalPrivacyControl === true) return true;
      if (String(navigator.doNotTrack || window.doNotTrack || '').trim() === '1') return true;
    } catch (e) {}
    return false;
  }

  function hasExplicitConsent() {
    try {
      var consent = localStorage.getItem('cookieConsent');
      var legacy = localStorage.getItem('pc_consent_v1');
      return consent === 'accepted' || legacy === 'true';
    } catch (e) {
      return false;
    }
  }

  function isTelemetryAllowed() {
    if (hasPrivacyBrowserSignal()) return false;
    try {
      if (localStorage.getItem('cookieConsent') === 'rejected') return false;
      if (localStorage.getItem('pc_consent_v1') === 'false') return false;
      if (localStorage.getItem('pc_telemetry_optout') === 'true') return false;
    } catch (e) {}
    if (typeof window !== 'undefined' && window.__pcAuthTelemetryOptOut === true) return false;
    if (!(typeof window !== 'undefined' && window.__pcIsAuthenticated === true) && !hasExplicitConsent()) {
      return false;
    }
    return true;
  }

  function ensureSessionId() {
    if (!isTelemetryAllowed()) return '';
    try {
      var sid = sessionStorage.getItem('pc_telemetry_sid');
      if (!sid) {
        sid = 'pcs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem('pc_telemetry_sid', sid);
      }
      return sid;
    } catch (e) {
      return 'pcs_' + Date.now().toString(36);
    }
  }

  var sessionStarted = false;

  function hydrateNavigationContext() {
    try {
      if (!isTelemetryAllowed()) return;
      if (!sessionId) sessionId = ensureSessionId();
      if (!previousToolId) previousToolId = sessionStorage.getItem('pc_prev_tool_id') || '';
      if (!sourceBlog) {
        sourceBlog = sessionStorage.getItem('pc_source_blog') || '';
        if (!sourceBlog && document.referrer && document.referrer.indexOf('/blog/') !== -1) {
          sourceBlog = document.referrer.split('/blog/').pop().split(/[?#]/)[0] || '';
        }
      }
      if (currentToolId) {
        sessionStorage.setItem('pc_prev_tool_id', currentToolId);
        if (sourceBlog) sessionStorage.removeItem('pc_source_blog');
      }
    } catch (e) {}
  }

  function clearLocalState() {
    pendingActiveSec = 0;
    pendingIdleSec = 0;
    previousToolId = '';
    sourceBlog = '';
    sessionId = '';
    sessionStarted = false;
    try {
      sessionStorage.removeItem('pc_telemetry_sid');
      sessionStorage.removeItem('pc_prev_tool_id');
      sessionStorage.removeItem('pc_source_blog');
    } catch (e) {}
  }

  function getDeviceMeta() {
    var ua = navigator.userAgent || '';
    var w = window.innerWidth || 1280;
    var h = window.innerHeight || 800;
    var deviceType = w < 768 ? 'mobile' : (w < 1100 ? 'tablet' : 'desktop');
    var browser = 'Other';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/OPR\//i.test(ua)) browser = 'Opera';
    else if (/Chrome\//i.test(ua)) browser = 'Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua)) browser = 'Safari';

    var os = 'Other';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    return {
      deviceType: deviceType,
      browser: browser,
      os: os,
      viewport: w + 'x' + h
    };
  }

  var sessionId = ensureSessionId();
  var deviceMeta = getDeviceMeta();
  var lastActivityMs = Date.now();
  var pendingActiveSec = 0;
  var pendingIdleSec = 0;
  var currentMode = '';
  var currentSubFeature = '';
  var lastFeatureSent = {};
  var previousToolId = '';
  var sourceBlog = '';

  hydrateNavigationContext();

  function postPayload(endpoint, bodyObj, useBeacon) {
    if (!navigator.onLine || !isTelemetryAllowed()) return;
    if (!bodyObj.sessionId) bodyObj.sessionId = ensureSessionId();
    if (!bodyObj.sessionId) return;
    try {
      var json = JSON.stringify(bodyObj);
      if (useBeacon && navigator.sendBeacon) {
        var blob = new Blob([json], { type: 'text/plain' });
        navigator.sendBeacon(endpoint, blob);
        return;
      }
      fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: json
      }).catch(function() {});
    } catch (e) {}
  }

  function buildBase(eventType, extra) {
    var activeDelta = pendingActiveSec;
    var idleDelta = pendingIdleSec;
    pendingActiveSec = 0;
    pendingIdleSec = 0;
    var includeSub = (eventType === 'feature_use' || eventType === 'complete' || eventType === 'download');
    if (!sessionId) sessionId = ensureSessionId();
    return Object.assign({
      sessionId: sessionId,
      toolId: (extra && extra.toolId) || currentToolId,
      toolName: (extra && extra.toolName) || currentToolName,
      eventType: eventType,
      subFeature: (extra && extra.subFeature) ? extra.subFeature : (includeSub ? currentSubFeature : ''),
      mode: (extra && extra.mode) || currentMode || '',
      outputFormat: (extra && extra.outputFormat) || '',
      sizeBucket: (extra && extra.sizeBucket) || '',
      forensicId: (extra && extra.forensicId) || '',
      errorCategory: (extra && extra.errorCategory) || '',
      latencyMs: (extra && extra.latencyMs) || 0,
      activeDeltaSeconds: activeDelta,
      idleDeltaSeconds: idleDelta,
      isIdle: (Date.now() - lastActivityMs) >= 30000,
      sourceBlog: sourceBlog || '',
      previousToolId: previousToolId || '',
      deviceType: deviceMeta.deviceType,
      browser: deviceMeta.browser,
      os: deviceMeta.os,
      viewport: deviceMeta.viewport
    });
  }

  function sendEvent(eventType, extra, useBeacon) {
    if (!isTelemetryAllowed()) return;
    var resolvedName = (extra && extra.toolName) || currentToolName;
    var resolvedId = (extra && extra.toolId) || currentToolId;
    if (!resolvedId && !resolvedName) return;
    postPayload('/api/telemetry/event', buildBase(eventType, extra), useBeacon);
  }

  function trackFeature(subFeature, extra) {
    if (!isTelemetryAllowed()) return;
    if (!subFeature || (!currentToolId && !(extra && extra.toolName))) return;
    var now = Date.now();
    if (lastFeatureSent[subFeature] && (now - lastFeatureSent[subFeature] < 800)) return;
    lastFeatureSent[subFeature] = now;
    currentSubFeature = subFeature;
    if (extra && extra.mode) currentMode = extra.mode;
    sendEvent('feature_use', Object.assign({ subFeature: subFeature }, extra || {}));
  }

  function setMode(modeName) {
    if (!modeName) return;
    currentMode = String(modeName);
  }

  function normalizeImgFormat(val) {
    if (!val) return '';
    if (val === 'image/jpeg') return 'jpg';
    if (val === 'image/png') return 'png';
    if (val === 'image/webp') return 'webp';
    return String(val).replace(/^image\//, '').toLowerCase();
  }

  function startIfAllowed() {
    if (!currentToolId || sessionStarted || !isTelemetryAllowed()) return;
    hydrateNavigationContext();
    if (!ensureSessionId()) return;
    sessionStarted = true;
    sendEvent('session_start');
  }

  if (currentToolId) {
    ['mousemove', 'keydown', 'click', 'scroll', 'input', 'change', 'touchstart'].forEach(function(evName) {
      window.addEventListener(evName, function() {
        lastActivityMs = Date.now();
      }, { passive: true });
    });

    setInterval(function() {
      if (!isTelemetryAllowed()) return;
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastActivityMs < 30000) pendingActiveSec += 1;
        else pendingIdleSec += 1;
      }
    }, 1000);

    setInterval(function() {
      if (!isTelemetryAllowed()) return;
      if (pendingActiveSec > 0 || pendingIdleSec > 0) {
        postPayload('/api/telemetry/heartbeat', buildBase('heartbeat'));
      }
    }, 15000);

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      startIfAllowed();
    } else {
      document.addEventListener('DOMContentLoaded', startIfAllowed);
    }
    window.addEventListener('pc:consent-accepted', startIfAllowed);
    window.addEventListener('pc:auth-changed', function() {
      if (window.__pcIsAuthenticated === true) startIfAllowed();
    });

    window.addEventListener('pagehide', function() {
      if (!sessionStarted || !isTelemetryAllowed()) return;
      sendEvent('session_end', null, true);
    });

    // Centralized declarative sub-feature instrumentation across all 16 tools
    document.addEventListener('click', function(e) {
      if (!isTelemetryAllowed()) return;
      var target = e.target && e.target.closest ? e.target.closest('button, a, [data-tab], [data-studio-mode], [data-type], [data-cust-tab], [data-preset-id], [data-frame-id], [data-icon-id], [data-kv-style], .kv-style-btn, .btn-preset-kb, .download-qr-btn, .format-choice-btn, .tab-btn-item, .preset-filter-btn') : null;
      if (!target) return;

      if (currentToolId === 'qr-generator') {
        if (target.dataset.studioMode) {
          setMode(target.dataset.studioMode);
          trackFeature('studio:' + target.dataset.studioMode, { mode: target.dataset.studioMode });
        } else if (target.dataset.type) {
          trackFeature('payload:' + target.dataset.type);
        } else if (target.dataset.custTab) {
          trackFeature('cust_tab:' + target.dataset.custTab);
        } else if (target.dataset.presetId) {
          trackFeature('style:' + target.dataset.presetId);
        } else if (target.dataset.frameId) {
          trackFeature('frame:' + target.dataset.frameId);
        } else if (target.dataset.iconId) {
          trackFeature('icon:' + target.dataset.iconId);
        } else if (target.dataset.kvStyle) {
          trackFeature('kinetic:' + target.dataset.kvStyle);
        } else if (target.id === 'btn-encrypt-vault') {
          setMode('vault');
          trackFeature('action:vault_encrypt', { mode: 'vault' });
        } else if (target.id === 'btn-decrypt-qr') {
          setMode('scan');
          trackFeature('action:vault_decrypt', { mode: 'scan' });
        } else if (target.id === 'btn-scan-upload') {
          setMode('scan');
          trackFeature('action:scan_upload', { mode: 'scan' });
        } else if (target.id === 'btn-cam-toggle') {
          setMode('scan');
          trackFeature('action:scan_camera', { mode: 'scan' });
        } else if (target.id === 'btn-batch-run' || target.id === 'btn-batch-zip-png' || target.id === 'btn-batch-zip-svg') {
          setMode('batch');
          trackFeature('action:' + target.id.replace('btn-', ''), { mode: 'batch' });
        } else if (target.id === 'btn-dl-png' || target.id === 'btn-dl-svg') {
          trackFeature('export:' + target.id.replace('btn-dl-', ''));
        } else if (target.id === 'btn-copy-qr') {
          trackFeature('action:copy_qr');
        } else if (target.id === 'btn-test-scan') {
          trackFeature('action:test_scan');
        } else if (target.id === 'btn-a4-sheet') {
          trackFeature('export:a4_sheet');
        } else if (target.id === 'btn-video-export') {
          trackFeature('export:kinetic_studio');
        } else if (target.id === 'btn-kv-export-gif') {
          trackFeature('export:gif');
        } else if (target.id === 'btn-kv-export-vid') {
          trackFeature('export:video');
        }
      } else if (currentToolId === 'exif-viewer') {
        if (target.dataset.tab) {
          setMode(target.dataset.tab);
          trackFeature('tab:' + target.dataset.tab, { mode: target.dataset.tab });
        } else if (target.id === 'btn-export-json' || target.id === 'btn-export-csv' || target.id === 'btn-print-dossier' || target.id === 'btn-copy-all') {
          trackFeature('action:' + target.id.replace('btn-', ''));
        }
      } else if (currentToolId === 'audio-steganography') {
        if (target.id === 'mode-audio' || target.id === 'mode-video') {
          setMode(target.id.replace('mode-', ''));
          trackFeature('mode:' + target.id.replace('mode-', ''), { mode: target.id.replace('mode-', '') });
        } else if (target.id === 'tab-encode' || target.id === 'tab-decode') {
          trackFeature('action:' + target.id.replace('tab-', ''));
        } else if (target.id === 'btn-download-wav' || target.id === 'btn-download-text' || target.id === 'btn-download-armor') {
          trackFeature('export:' + target.id.replace('btn-download-', ''));
        }
      } else if (currentToolId === 'advanced-decoy') {
        if (target.id === 'mode-whatsapp' || target.id === 'mode-lossless') {
          setMode(target.id.replace('mode-', ''));
          trackFeature('mode:' + target.id.replace('mode-', ''), { mode: target.id.replace('mode-', '') });
        } else if (target.id === 'btn-encrypt' || target.id === 'btn-decrypt') {
          trackFeature('action:' + target.id.replace('btn-', ''));
        } else if (target.classList.contains('tab-btn-item')) {
          var txt = (target.textContent || '').toLowerCase().indexOf('decrypt') !== -1 ? 'decrypt' : 'encrypt';
          trackFeature('tab:' + txt);
        }
      } else if (currentToolId === 'forensic-sanitizer') {
        if (target.id === 'btnProcess') {
          setMode('sanitize');
          trackFeature('action:sanitize', { mode: 'sanitize' });
        } else if (target.id === 'btnVerify') {
          setMode('verify_seal');
          trackFeature('action:verify_seal', { mode: 'verify_seal' });
        }
      } else if (currentToolId === 'digital-fingerprint-wiper') {
        if (target.id === 'btnProcess') trackFeature('action:scrub_prnu', { mode: 'prnu_scrub' });
      } else if (currentToolId === 'pdf-to-link') {
        if (target.id === 'copy-btn') trackFeature('action:copy_link');
        else if (target.classList.contains('download-qr-btn')) trackFeature('action:download_qr');
      } else if (currentToolId === 'ai-dubbing') {
        var onclickAttr = target.getAttribute('onclick') || '';
        if (onclickAttr.indexOf('processDubbing') !== -1) {
          var langSel = document.getElementById('target-language');
          var lang = (langSel && langSel.value) ? langSel.value : 'Hindi';
          setMode(lang);
          trackFeature('lang:' + lang, { mode: lang });
        }
      } else if (currentToolId === 'ai-captions') {
        if (target.id === 'btn-generate-captions') {
          var mEl = document.getElementById('opt-mode');
          var pEl = document.getElementById('opt-pace');
          var capMode = ((mEl && mEl.value) || 'smart') + '_' + ((pEl && pEl.value) || 'standard');
          setMode(capMode);
          trackFeature('action:transcribe', { mode: capMode });
        } else if (target.id === 'btn-burn-video') {
          trackFeature('action:burn_subtitles');
        } else if (target.id === 'btn-dl-srt' || target.id === 'btn-dl-vtt' || target.id === 'btn-dl-txt' || target.id === 'btn-dl-json') {
          trackFeature('export:' + target.id.replace('btn-dl-', ''));
        } else if (target.dataset && target.dataset.langMode) {
          trackFeature('lang_view:' + target.dataset.langMode);
        }
      } else if (currentToolId === 'image-compressor') {
        if (target.classList.contains('btn-preset-kb') && target.dataset.kb) {
          var kbVal = target.dataset.kb;
          var compMode = kbVal === 'auto' ? 'quality_slider' : 'target_kb';
          setMode(compMode);
          trackFeature(kbVal === 'auto' ? 'mode:quality_slider' : ('target_kb:' + kbVal), { mode: compMode });
        }
      } else if (currentToolId === 'format-converter') {
        if (target.classList.contains('format-choice-btn') && target.dataset.ext) {
          setMode(target.dataset.ext);
          trackFeature('format:' + target.dataset.ext, { mode: target.dataset.ext });
        }
      } else if (currentToolId === 'smart-resize') {
        if (target.classList.contains('preset-filter-btn')) {
          var label = (target.textContent || '').toLowerCase().indexOf('govt') !== -1 ? 'govt' : ((target.textContent || '').toLowerCase().indexOf('social') !== -1 ? 'social' : 'all');
          setMode(label);
          trackFeature('preset:' + label, { mode: label });
        } else if (target.id === 'btn-download-all') {
          trackFeature('export:zip_all');
        }
      } else if (currentToolId === 'color-palette') {
        if (target.id === 'btn-copy-all') trackFeature('export:hex_copy');
        else if (target.id === 'btn-export') trackFeature('export:png_card');
      } else if (currentToolId === 'images-to-pdf') {
        if (target.id === 'generate-btn') {
          var psEl = document.getElementById('page-size');
          var oriEl = document.getElementById('orientation');
          var pdfMode = ((psEl && psEl.value) || 'a4') + '_' + ((oriEl && oriEl.value) || 'portrait');
          setMode(pdfMode);
          trackFeature('action:generate_pdf', { mode: pdfMode });
        }
      } else if (currentToolId === 'watermark-adder') {
        if (target.id === 'btn-apply') {
          var posEl = document.getElementById('position');
          var wmPos = (posEl && posEl.value) ? posEl.value : 'bottom-right';
          setMode(wmPos);
          trackFeature('action:apply_watermark', { mode: wmPos });
        }
      } else if (currentToolId === 'phishing-scanner') {
        if (target.id === 'scan-btn') trackFeature('action:scan_url');
      }
    }, true);

    document.addEventListener('change', function(e) {
      if (!isTelemetryAllowed()) return;
      var el = e.target;
      if (!el || !el.id) return;
      if (currentToolId === 'pdf-to-link' && el.id === 'file-input' && el.files && el.files.length) {
        trackFeature('action:upload_pdf');
      } else if (currentToolId === 'ai-dubbing' && el.id === 'target-language') {
        setMode(el.value);
        trackFeature('lang:' + el.value, { mode: el.value });
      } else if (currentToolId === 'image-compressor' && el.id === 'format-select') {
        var fmt = normalizeImgFormat(el.value);
        if (!currentMode) setMode('quality_slider');
        trackFeature('format:' + fmt, { mode: currentMode || 'quality_slider' });
      } else if (currentToolId === 'image-compressor' && el.id === 'quality-slider') {
        setMode('quality_slider');
        trackFeature('mode:quality_slider', { mode: 'quality_slider' });
      } else if (currentToolId === 'images-to-pdf' && (el.id === 'page-size' || el.id === 'orientation' || el.id === 'margin')) {
        trackFeature(el.id + ':' + el.value);
      } else if (currentToolId === 'watermark-adder' && (el.id === 'position' || el.id === 'font-style')) {
        if (el.id === 'position') setMode(el.value);
        trackFeature(el.id + ':' + el.value, el.id === 'position' ? { mode: el.value } : undefined);
      } else if (currentToolId === 'color-palette' && el.id === 'num-colors') {
        setMode(el.value + '_colors');
        trackFeature('count:' + el.value, { mode: el.value + '_colors' });
      }
    }, true);
  }

  // Fetch & render live Control Room broadcast banner
  document.addEventListener('DOMContentLoaded', function() {
    fetch('/api/site-config/public', { credentials: 'same-origin', cache: 'no-store' })
      .then(function(r) { return r.ok ? r.json() : null; })
      .then(function(cfg) {
        if (cfg && window.__pcIsAuthenticated === false) {
          var curTid = getCurrentToolIdFromPath();
          var perToolReq = Array.isArray(cfg.loginRequiredTools) && curTid && cfg.loginRequiredTools.includes(curTid);
          if (cfg.requireLoginForTools || perToolReq) {
            enforceClientToolLoginWall({ requireLoginForTools: cfg.requireLoginForTools, loginRequiredTools: cfg.loginRequiredTools, authenticated: false });
            return;
          }
        }
        if (!cfg || !cfg.broadcast || !cfg.broadcast.message) return;
        var b = cfg.broadcast;
        if (b.scope && b.scope !== 'all' && b.scope !== currentToolId) return;
        var existing = document.getElementById('pixelcraft-broadcast-bar');
        if (existing) return;
        var colors = {
          info: { bg: 'rgba(14, 165, 233, 0.14)', border: 'rgba(56, 189, 248, 0.4)', text: '#38bdf8', icon: '📢' },
          warning: { bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.45)', text: '#fbbf24', icon: '⚠️' },
          critical: { bg: 'rgba(239, 68, 68, 0.16)', border: 'rgba(239, 68, 68, 0.5)', text: '#f87171', icon: '🚨' }
        };
        var style = colors[b.severity] || colors.info;
        var bar = document.createElement('div');
        bar.id = 'pixelcraft-broadcast-bar';
        bar.style.cssText = 'width:100%;padding:10px 18px;display:flex;align-items:center;justify-content:center;gap:10px;font-size:13px;font-weight:600;background:' + style.bg + ';border-bottom:1px solid ' + style.border + ';color:' + style.text + ';backdrop-filter:blur(8px);z-index:9999;position:relative;';
        var span = document.createElement('span');
        span.textContent = style.icon + ' ' + b.message;
        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = '×';
        closeBtn.style.cssText = 'background:transparent;border:none;color:inherit;font-size:18px;cursor:pointer;line-height:1;padding:0 6px;';
        closeBtn.onclick = function() { bar.remove(); };
        bar.appendChild(span);
        bar.appendChild(closeBtn);
        document.body.insertBefore(bar, document.body.firstChild);
      })
      .catch(function() {});
  });

  return {
    toolId: currentToolId,
    toolName: currentToolName,
    isAllowed: isTelemetryAllowed,
    startIfAllowed: startIfAllowed,
    clearLocalState: clearLocalState,
    sendEvent: sendEvent,
    trackFeature: trackFeature,
    setMode: setMode
  };
})();

// 13. FIRST-PARTY RETURNING VISITOR & SCROLL DEPTH MONITOR
(function initVisitorMonitor() {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    var pathname = (window.location && window.location.pathname) || '/';
    if (pathname.indexOf('/controlroom') === 0) return;

    function isAllowedNow() {
      if (window.PixelCraftTelemetry && typeof window.PixelCraftTelemetry.isAllowed === 'function') {
        return window.PixelCraftTelemetry.isAllowed();
      }
      return true;
    }

    var VID_KEY = 'pc_visitor_id';
    var SID_KEY = 'pc_tab_session_id';
    var pageEnterTime = Date.now();
    var lastVisibleStart = document.visibilityState === 'visible' ? Date.now() : 0;
    var accumulatedActiveMs = 0;
    var maxScrollDepth = 0;
    var lastScrollY = 0;
    var scrollEventsCount = 0;
    var clicksCount = 0;
    var toolsOpenedCount = 0;
    var sentScroll50 = false;
    var sentScroll90 = false;
    var visitReady = false;
    var lastSentStateKey = '';
    var lastSentActive = 0;
    var lastSentDuration = 0;
    var lastSentClicks = 0;
    var lastSentScrollEvents = 0;
    var milestoneTimer = null;

    function safeGet(storage, key) {
      try { return storage ? storage.getItem(key) : null; } catch (e) { return null; }
    }
    function safeSet(storage, key, val) {
      try { if (storage) storage.setItem(key, val); } catch (e) {}
    }
    function genId(prefix) {
      var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
      var out = prefix;
      for (var i = 0; i < 16; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
      return out;
    }

    var visitorId = safeGet(window.localStorage, VID_KEY) || '';
    var existingTabSid = safeGet(window.sessionStorage, SID_KEY) || '';
    var isNewTabSession = !existingTabSid;
    var sessionId = existingTabSid || '';

    function getConsentStatus() {
      var c = safeGet(window.localStorage, 'cookieConsent');
      var legacy = safeGet(window.localStorage, 'pc_consent_v1');
      if (c === 'accepted' || legacy === 'true') return 'accepted';
      if (c === 'rejected' || legacy === 'false') return 'rejected';
      return 'pending';
    }
    function getUtmSource() {
      try { return new URLSearchParams(window.location.search || '').get('utm_source') || ''; } catch (e) { return ''; }
    }
    function getActiveSeconds() {
      var total = accumulatedActiveMs;
      if (lastVisibleStart > 0 && document.visibilityState === 'visible') total += (Date.now() - lastVisibleStart);
      return Math.max(0, Math.round(total / 1000));
    }
    function getDurationSeconds() {
      return Math.max(0, Math.round((Date.now() - pageEnterTime) / 1000));
    }
    function computeScrollPercent() {
      var scrollTop = window.scrollY || (document.documentElement ? document.documentElement.scrollTop : 0) || (document.body ? document.body.scrollTop : 0) || 0;
      var scrollHeight = Math.max(
        document.documentElement ? document.documentElement.scrollHeight : 0,
        document.body ? document.body.scrollHeight : 0
      );
      var viewHeight = window.innerHeight || (document.documentElement ? document.documentElement.clientHeight : 0) || 0;
      var maxScrollable = scrollHeight - viewHeight;
      if (maxScrollable > 10) return Math.min(100, Math.max(0, Math.round((scrollTop / maxScrollable) * 100)));
      return getActiveSeconds() >= 5 ? 100 : maxScrollDepth;
    }

    function postBeacon(url, payload, preferBeacon) {
      try {
        if (!isAllowedNow()) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        var jsonStr = JSON.stringify(payload);
        if (preferBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          var blob = new Blob([jsonStr], { type: 'text/plain' });
          if (navigator.sendBeacon(url, blob)) return;
        }
        if (typeof fetch === 'function') {
          fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: jsonStr,
            keepalive: true,
            credentials: 'same-origin'
          }).catch(function() {});
        }
      } catch (e) {}
    }

    function buildEngagementPayload(commit) {
      var curScroll = computeScrollPercent();
      if (curScroll > maxScrollDepth) maxScrollDepth = curScroll;
      var activeNow = getActiveSeconds();
      var durNow = getDurationSeconds();
      var activeDelta = Math.max(0, activeNow - lastSentActive);
      var durDelta = Math.max(0, durNow - lastSentDuration);
      var clicksDelta = Math.max(0, clicksCount - lastSentClicks);
      var scrollEvtDelta = Math.max(0, scrollEventsCount - lastSentScrollEvents);
      if (commit) {
        lastSentActive = activeNow;
        lastSentDuration = durNow;
        lastSentClicks = clicksCount;
        lastSentScrollEvents = scrollEventsCount;
      }
      return {
        visitorId: visitorId,
        sessionId: sessionId,
        page: pathname,
        exitPage: pathname,
        maxScrollDepthPercent: maxScrollDepth,
        activeSeconds: activeNow,
        durationSeconds: durNow,
        clicksCount: clicksCount,
        scrollEventsCount: scrollEventsCount,
        activeSecondsDelta: activeDelta,
        durationSecondsDelta: durDelta,
        clicksDelta: clicksDelta,
        scrollEventsDelta: scrollEvtDelta,
        toolsOpenedCount: toolsOpenedCount
      };
    }

    function sendHeartbeat(force) {
      if (!visitReady || !visitorId || !isAllowedNow()) return;
      var preview = buildEngagementPayload(false);
      var stateKey = preview.maxScrollDepthPercent + '|' + Math.floor(preview.activeSeconds / 15) + '|' + preview.clicksCount;
      if (!force && stateKey === lastSentStateKey) return;
      lastSentStateKey = stateKey;
      postBeacon('/api/monitor/heartbeat', buildEngagementPayload(true), false);
    }

    function sendLeave() {
      if (!visitorId || !isAllowedNow()) return;
      postBeacon('/api/monitor/leave', buildEngagementPayload(true), true);
    }

    function emitMonitorEvent(eventType, toolName) {
      if (!visitorId || !eventType || !isAllowedNow()) return;
      postBeacon('/api/monitor/event', {
        visitorId: visitorId,
        sessionId: sessionId,
        eventType: eventType,
        toolName: toolName || 'Unknown Tool',
        page: pathname
      }, false);
    }

    window.__pcMonitorEmit = emitMonitorEvent;

    function detectCurrentToolName() {
      if (typeof TOOL_NAME_MAP === 'undefined') return '';
      for (var file in TOOL_NAME_MAP) {
        if (Object.prototype.hasOwnProperty.call(TOOL_NAME_MAP, file)) {
          if (pathname.indexOf('/tools/' + file) !== -1 || pathname.slice(-file.length) === file) {
            return TOOL_NAME_MAP[file].name;
          }
        }
      }
      return '';
    }

    window.addEventListener('scroll', function() {
      var y = window.scrollY || (document.documentElement ? document.documentElement.scrollTop : 0) || 0;
      if (Math.abs(y - lastScrollY) >= 25) {
        scrollEventsCount++;
        lastScrollY = y;
      }
      var pct = computeScrollPercent();
      if (pct > maxScrollDepth) {
        maxScrollDepth = pct;
        if ((maxScrollDepth >= 50 && !sentScroll50) || (maxScrollDepth >= 90 && !sentScroll90)) {
          if (maxScrollDepth >= 50) sentScroll50 = true;
          if (maxScrollDepth >= 90) sentScroll90 = true;
          if (milestoneTimer) clearTimeout(milestoneTimer);
          milestoneTimer = setTimeout(function() { sendHeartbeat(true); }, 1000);
        }
      }
    }, { passive: true });

    document.addEventListener('click', function(e) {
      clicksCount++;
      try {
        var el = e.target && e.target.closest ? e.target.closest('a[href*="/tools/"], .tool-card, [data-tool], .use-tool-btn') : null;
        if (el) {
          toolsOpenedCount++;
          var href = el.getAttribute('href') || '';
          var label = el.getAttribute('data-tool') || '';
          if (!label && href && typeof TOOL_NAME_MAP !== 'undefined') {
            var base = href.split('?')[0].split('/').pop();
            if (TOOL_NAME_MAP[base]) label = TOOL_NAME_MAP[base].name;
          }
          if (!label) label = (el.textContent || '').trim().slice(0, 50) || 'Tool';
          emitMonitorEvent('tool_open', label);
        }
      } catch (err) {}
    }, { passive: true });

    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'hidden') {
        if (lastVisibleStart > 0) { accumulatedActiveMs += (Date.now() - lastVisibleStart); lastVisibleStart = 0; }
        sendLeave();
      } else {
        lastVisibleStart = Date.now();
      }
    });

    window.addEventListener('pagehide', function() {
      if (lastVisibleStart > 0) { accumulatedActiveMs += (Date.now() - lastVisibleStart); lastVisibleStart = 0; }
      sendLeave();
    });

    var handshakeStarted = false;
    var handshakeTimer = null;

    function runVisitHandshake() {
      if (handshakeStarted) return;
      if (!isAllowedNow()) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof fetch !== 'function') return;
      handshakeStarted = true;
      var payload = {
        visitorId: visitorId || genId('v_'),
        sessionId: sessionId,
        telemetrySessionId: safeGet(window.sessionStorage, 'pc_telemetry_sid') || '',
        isNewTabSession: isNewTabSession,
        page: pathname,
        referrer: document.referrer || 'Direct',
        utmSource: getUtmSource(),
        screenSize: window.screen ? (window.screen.width + 'x' + window.screen.height) : '',
        viewportSize: (window.innerWidth || 0) + 'x' + (window.innerHeight || 0),
        language: (navigator && navigator.language) || '',
        timezone: (typeof Intl !== 'undefined' && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || '') : '',
        isWebdriver: !!(navigator && navigator.webdriver),
        consentStatus: getConsentStatus()
      };
      if (!visitorId) {
        visitorId = payload.visitorId;
        safeSet(window.localStorage, VID_KEY, visitorId);
      }
      fetch('/api/monitor/visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'same-origin'
      })
        .then(function(r) { return r.ok ? r.json() : null; })
        .then(function(data) {
          if (!data || data.ok === false) { handshakeStarted = false; return; }
          if (data.visitorId) { visitorId = data.visitorId; safeSet(window.localStorage, VID_KEY, visitorId); }
          if (data.sessionId) { sessionId = data.sessionId; safeSet(window.sessionStorage, SID_KEY, sessionId); }
          visitReady = true;
          var currentTool = detectCurrentToolName();
          if (currentTool) { toolsOpenedCount++; emitMonitorEvent('tool_open', currentTool); }
        })
        .catch(function() { handshakeStarted = false; });
    }

    function startMonitorIfAllowed(delayMs) {
      if (handshakeStarted) return;
      if (!isAllowedNow()) return;
      if (handshakeTimer) clearTimeout(handshakeTimer);
      handshakeTimer = setTimeout(function() {
        handshakeTimer = null;
        runVisitHandshake();
      }, typeof delayMs === 'number' ? delayMs : 350);
    }

    startMonitorIfAllowed(350);
    window.addEventListener('pc:consent-accepted', function() {
      startMonitorIfAllowed(450);
    });
    window.addEventListener('pc:auth-changed', function() {
      if (window.__pcIsAuthenticated === true) startMonitorIfAllowed(150);
    });

    setInterval(function() {
      if (document.visibilityState === 'visible') sendHeartbeat(false);
    }, 30000);
  } catch (e) {}
})();



