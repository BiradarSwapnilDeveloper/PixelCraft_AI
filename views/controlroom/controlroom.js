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
    charts: {},
    adminStatus: {
      deskLocked: false,
      sudoValid: true,
      idleLockMinutes: 15,
      panicFrozen: false,
      passkeyAvailableForUnlock: false,
      authMethod: 'password',
      passkeyLabel: '',
      tabNonce: null,
      tabClaimGrant: null
    },
    lastActivityAt: Date.now(),
    sudoPromptPromise: null,
    unlockWaiters: []
  };

  const CR_TAB_NONCE_KEY = 'pc_cr_tab_nonce';
  function getTabNonce() {
    try { return window.sessionStorage.getItem(CR_TAB_NONCE_KEY) || ''; } catch (e) { return ''; }
  }
  function setTabNonce(val) {
    try {
      if (val) window.sessionStorage.setItem(CR_TAB_NONCE_KEY, String(val));
      else window.sessionStorage.removeItem(CR_TAB_NONCE_KEY);
    } catch (e) {}
  }
  function waitForDeskUnlock() {
    if (!state.adminStatus.deskLocked && !document.documentElement.classList.contains('cr-tab-locked-boot')) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      state.unlockWaiters.push(resolve);
    });
  }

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

  function fmtLoc(loc) {
    if (!loc) return '';
    if (loc.label) return loc.label;
    return [loc.city, loc.region, loc.country].filter(Boolean).join(', ');
  }

  // --- Interactive Google Maps & Satellite Location Inspector ---
  const activeMapInstances = new Map();

  function toFiniteCoord(val, min, max) {
    if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
    const n = Number(val);
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return n;
  }

  function fmtCoordPair(lat, lon) {
    if (lat === null || lon === null) return 'Unavailable';
    const latDir = lat >= 0 ? 'N' : 'S';
    const lonDir = lon >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
  }

  function idealZoomForLocation(loc) {
    if (!loc || loc.isPrivate) return 4;
    const p = String(loc.geoPrecision || '').toLowerCase();
    if (p === 'gps' || p === 'exact') return 16;
    if (p === 'city' || (loc.city && !p)) return 14;
    if (p === 'region') return 9;
    if (p === 'country' || p === 'country_centroid') return 5;
    return 12;
  }

  function accuracyRadiusForLocation(loc, ipMasked) {
    if (!loc || loc.isPrivate) return 0;
    const p = String(loc.geoPrecision || '').toLowerCase();
    if (p === 'gps' || p === 'exact') return 150;
    if (p === 'city' || (loc.city && !p)) return ipMasked ? 2500 : 1200;
    if (p === 'region') return 28000;
    if (p === 'country' || p === 'country_centroid') return 180000;
    return 3000;
  }

  function buildGoogleMapsExternalUrl(lat, lon, zoom, mode, label) {
    if (lat === null || lon === null) {
      return label ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}` : 'https://www.google.com/maps';
    }
    const z = Math.max(2, Math.min(20, Math.round(zoom || 14)));
    const isSat = mode === 'satellite';
    return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lon}`)}&t=${isSat ? 'k' : 'm'}&z=${z}`;
  }

  function buildGoogleEmbedUrl(lat, lon, zoom, mode, labelsOn) {
    const z = Math.max(2, Math.min(20, Math.round(zoom || 14)));
    const t = mode === 'satellite' ? (labelsOn ? 'h' : 'k') : (mode === 'terrain' ? 'p' : 'm');
    return `https://maps.google.com/maps?q=${encodeURIComponent(`${lat},${lon}`)}&t=${t}&z=${z}&ie=UTF8&iwloc=&output=embed`;
  }

  function destroyMapInstance(hostId) {
    const entry = activeMapInstances.get(hostId);
    if (!entry) return;
    activeMapInstances.delete(hostId);
    try { if (entry.resizeObs) entry.resizeObs.disconnect(); } catch (_) {}
    try { (entry.timers || []).forEach(t => clearTimeout(t)); } catch (_) {}
    try { if (entry.map) entry.map.remove(); } catch (_) {}
  }

  function destroyAllDrawerMaps() {
    destroyMapInstance('dos-guest-map-host');
    destroyMapInstance('dos-user-map-host');
  }

  function closeExpandedMapModal() {
    destroyMapInstance('cr-map-modal-host');
    const overlay = document.getElementById('cr-map-modal-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function openExpandedMapModal(spec, initialState = {}) {
    const overlay = document.getElementById('cr-map-modal-overlay');
    const body = document.getElementById('cr-map-modal-body');
    const titleEl = document.getElementById('cr-map-modal-title');
    const subEl = document.getElementById('cr-map-modal-sub');
    const badgeEl = document.getElementById('cr-map-modal-badge');
    if (!overlay || !body) return;

    destroyMapInstance('cr-map-modal-host');
    if (titleEl) titleEl.textContent = spec.title || '📍 Google Maps & Satellite Geo Inspector';
    if (subEl) subEl.textContent = spec.subtitle || fmtLoc(spec.primary) || 'Location Inspector';
    if (badgeEl) {
      const mode = initialState.mode || 'satellite';
      badgeEl.style.display = 'inline-flex';
      badgeEl.textContent = mode === 'satellite' ? 'SATELLITE VIEW' : mode.toUpperCase();
    }

    body.innerHTML = `<div id="cr-map-modal-host"></div>`;
    overlay.classList.add('open');
    const hostEl = document.getElementById('cr-map-modal-host');
    mountLocationMap(hostEl, spec, Object.assign({}, initialState, {
      hostId: 'cr-map-modal-host',
      expanded: true
    }));
  }

  function mountLocationMap(hostEl, spec, opts = {}) {
    if (!hostEl) return null;
    const hostId = opts.hostId || hostEl.id || ('cr_map_' + Date.now());
    destroyMapInstance(hostId);

    const primary = spec.primary || {};
    const isPrivate = Boolean(primary.isPrivate);
    let lat = isPrivate ? null : toFiniteCoord(primary.lat, -90, 90);
    let lon = isPrivate ? null : toFiniteCoord(primary.lon, -180, 180);
    const hasCoords = lat !== null && lon !== null;

    const fallbackCenter = [20.5937, 78.9629];
    const startLat = opts.center ? opts.center.lat : (hasCoords ? lat : fallbackCenter[0]);
    const startLon = opts.center ? opts.center.lng : (hasCoords ? lon : fallbackCenter[1]);
    let currentZoom = Math.max(2, Math.min(20, Math.round(
      Number.isFinite(opts.zoom) ? opts.zoom : (hasCoords ? idealZoomForLocation(primary) : 4)
    )));

    let storedMode = 'satellite';
    let storedLabels = true;
    try {
      storedMode = localStorage.getItem('pc_cr_map_mode') || 'satellite';
      storedLabels = localStorage.getItem('pc_cr_map_labels') !== '0';
    } catch (_) {}
    let currentMode = ['satellite', 'roadmap', 'terrain', 'embed'].includes(opts.mode) ? opts.mode : (['satellite', 'roadmap', 'terrain', 'embed'].includes(storedMode) ? storedMode : 'satellite');
    let lastVisualMode = ['satellite', 'roadmap', 'terrain'].includes(currentMode) ? currentMode : 'satellite';
    let labelsOn = typeof opts.labelsOn === 'boolean' ? opts.labelsOn : storedLabels;
    let usingFallbackTiles = false;

    const locLabel = fmtLoc(primary) || (isPrivate ? 'Localhost / Private Network' : 'Location Unavailable');
    const precisionLabel = isPrivate
      ? '🏠 Private / Loopback'
      : (primary.ipMasked
        ? '🛡️ Masked /24 Zone'
        : (primary.geoPrecision === 'country_centroid'
          ? '🌐 Country Centroid'
          : (primary.geoPrecision === 'region' ? '📍 Region Precision' : '🎯 City / ISP Precision')));

    const markers = Array.isArray(spec.markers) ? spec.markers.filter(m => !m.isPrivate && toFiniteCoord(m.lat, -90, 90) !== null && toFiniteCoord(m.lon, -180, 180) !== null) : [];

    hostEl.innerHTML = `
      <div class="cr-map-card ${opts.expanded ? 'is-expanded' : ''}" data-map-mode="${esc(currentMode)}" data-map-zoom-level="${currentZoom}">
        <div class="cr-map-toolbar">
          <div class="cr-map-mode-group" role="group" aria-label="Google Map View Mode">
            <button type="button" class="cr-map-mode-btn ${currentMode === 'satellite' ? 'active' : ''}" data-map-mode-btn="satellite" title="Google Satellite View">🛰️ Satellite</button>
            <button type="button" class="cr-map-mode-btn ${currentMode === 'roadmap' ? 'active' : ''}" data-map-mode-btn="roadmap" title="Google Standard Map">🗺️ Google Map</button>
            <button type="button" class="cr-map-mode-btn ${currentMode === 'terrain' ? 'active' : ''}" data-map-mode-btn="terrain" title="Google Terrain View">⛰️ Terrain</button>
            <button type="button" class="cr-map-mode-btn ${currentMode === 'embed' ? 'active' : ''}" data-map-mode-btn="embed" title="Native Google Maps Embed">🌐 Embed</button>
            <button type="button" class="cr-map-mode-btn ${labelsOn ? 'active' : ''}" data-map-labels-btn title="Toggle Street & City Labels on Satellite" style="display:${currentMode === 'satellite' ? 'inline-flex' : 'none'};">🏷️ Labels</button>
          </div>
          <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
            ${!opts.expanded ? `<button type="button" class="cr-map-mode-btn" data-map-expand-btn title="Expand Full Map">⛶ Expand</button>` : ''}
            ${hasCoords ? `<button type="button" class="cr-map-mode-btn" data-map-earth-btn title="Fly to location on 3D Live Earth">🌍 3D Earth</button>` : ''}
            <a class="cr-map-mode-btn" data-map-ext-link href="${esc(buildGoogleMapsExternalUrl(hasCoords ? lat : null, hasCoords ? lon : null, currentZoom, currentMode, locLabel))}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">↗ Google Maps</a>
          </div>
        </div>

        <div class="cr-map-stage ${currentMode === 'embed' ? 'embed-active' : ''}">
          <div class="cr-map-canvas" id="${esc(hostId)}_canvas"></div>
          <iframe class="cr-map-embed-frame" id="${esc(hostId)}_embed" title="Google Maps Embed Location" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>

          <div class="cr-map-status-chip" data-map-status-chip>
            ${hasCoords ? `📍 ${esc(primary.city || locLabel)}` : (isPrivate ? '🏠 Localhost / Private IP' : '🌐 Coords Pending')}
          </div>

          <div class="cr-map-zoom-hud">
            <button type="button" class="cr-map-zoom-btn" data-map-zoom="in" title="Zoom In (+)" aria-label="Zoom In">+</button>
            <div class="cr-map-zoom-pill" data-map-zoom-readout>Z${currentZoom}</div>
            <button type="button" class="cr-map-zoom-btn" data-map-zoom="out" title="Zoom Out (-)" aria-label="Zoom Out">&minus;</button>
            <button type="button" class="cr-map-zoom-btn" data-map-recenter title="Re-center on Pin" aria-label="Re-center Map" style="font-size:13px; margin-top:2px;">🎯</button>
          </div>

          ${!hasCoords ? `
            <div class="cr-map-overlay-notice" data-map-private-notice>
              <span>${isPrivate ? '🏠 <strong>Localhost / Private Network IP</strong> — Public GPS does not exist for loopback/LAN. Zoom &amp; Satellite view remain active.' : '🌐 <strong>Coordinates unavailable</strong> for this IP record. Map controls &amp; Satellite view remain active.'}</span>
              ${isPrivate ? `<button type="button" class="cr-map-mode-btn" data-map-local-gps-btn style="border-color:rgba(16,185,129,0.5); color:#34d399;">📍 Pin My Device GPS</button>` : ''}
            </div>
          ` : ''}
        </div>

        <div class="cr-map-zoom-bar">
          <span class="mono" style="font-size:10px; color:var(--text-muted); white-space:nowrap;">ZOOM OUT</span>
          <input type="range" class="cr-map-zoom-slider" min="2" max="20" step="1" value="${currentZoom}" aria-label="Map Zoom Level">
          <span class="mono" style="font-size:10px; color:var(--text-muted); white-space:nowrap;">ZOOM IN</span>
          <span class="badge badge-cyan" data-map-zoom-badge style="font-size:10px; padding:2px 7px;">${currentZoom} / 20</span>
        </div>

        ${markers.length > 1 ? `
          <div class="cr-map-hops-bar">
            <span class="mono" style="font-size:10px; color:var(--text-muted);">LOCATIONS (${markers.length}):</span>
            ${markers.slice(0, 8).map((m, idx) => `
              <button type="button" class="cr-map-hop-chip ${idx === 0 ? 'active' : ''}" data-map-hop-idx="${idx}">
                #${idx + 1} ${esc(m.city || m.label || fmtCoordPair(m.lat, m.lon))}${m.badgeText ? ` (${esc(m.badgeText)})` : ''}
              </button>
            `).join('')}
          </div>
        ` : ''}

        <div class="cr-map-meta-bar">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="badge badge-indigo" style="font-size:10px;">${esc(precisionLabel)}</span>
            <span class="mono" data-map-coords-text style="color:#e2e8f0;">${esc(hasCoords ? fmtCoordPair(lat, lon) : 'No public coordinates')}</span>
            ${hasCoords ? `<button type="button" class="cr-map-mode-btn" data-map-copy-coords style="padding:2px 7px; font-size:10px;">📋 Copy</button>` : ''}
          </div>
          <span class="mono" data-map-layer-label style="font-size:10px; color:var(--text-dim);">
            ${currentMode === 'satellite' ? (labelsOn ? 'Google Hybrid Satellite' : 'Google Pure Satellite') : (currentMode === 'roadmap' ? 'Google Street Map' : (currentMode === 'terrain' ? 'Google Terrain' : 'Google Maps Embed'))}
          </span>
        </div>
      </div>
    `;

    const cardEl = hostEl.querySelector('.cr-map-card');
    const stageEl = hostEl.querySelector('.cr-map-stage');
    const canvasEl = document.getElementById(`${hostId}_canvas`);
    const embedEl = document.getElementById(`${hostId}_embed`);
    const zoomInBtn = hostEl.querySelector('[data-map-zoom="in"]');
    const zoomOutBtn = hostEl.querySelector('[data-map-zoom="out"]');
    const recenterBtn = hostEl.querySelector('[data-map-recenter]');
    const zoomReadout = hostEl.querySelector('[data-map-zoom-readout]');
    const zoomBadge = hostEl.querySelector('[data-map-zoom-badge]');
    const zoomSlider = hostEl.querySelector('.cr-map-zoom-slider');
    const labelsBtn = hostEl.querySelector('[data-map-labels-btn]');
    const extLink = hostEl.querySelector('[data-map-ext-link]');
    const expandBtn = hostEl.querySelector('[data-map-expand-btn]');
    const earthBtn = hostEl.querySelector('[data-map-earth-btn]');
    const layerLabelEl = hostEl.querySelector('[data-map-layer-label]');
    const statusChip = hostEl.querySelector('[data-map-status-chip]');
    const coordsTextEl = hostEl.querySelector('[data-map-coords-text]');
    const copyBtn = hostEl.querySelector('[data-map-copy-coords]');
    const localGpsBtn = hostEl.querySelector('[data-map-local-gps-btn]');

    let map = null;
    let activeTileLayer = null;
    let activeCircle = null;
    let primaryMarker = null;
    let pinTargetLat = startLat;
    let pinTargetLon = startLon;

    const getLayerDescriptor = (mode, withLabels, forceFallback = false) => {
      if (forceFallback) {
        if (mode === 'satellite') {
          return {
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            opts: { maxZoom: 20, maxNativeZoom: 18 },
            label: 'Satellite Imagery (Fallback)'
          };
        }
        return {
          url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
          opts: { subdomains: ['a', 'b', 'c'], maxZoom: 20, maxNativeZoom: 19 },
          label: 'Street Map (Fallback)'
        };
      }
      if (mode === 'satellite') {
        const lyrs = withLabels ? 'y' : 's';
        return {
          url: `https://mt{s}.google.com/vt/lyrs=${lyrs}&x={x}&y={y}&z={z}&hl=en`,
          opts: { subdomains: ['0', '1', '2', '3'], maxZoom: 20, maxNativeZoom: 20 },
          label: withLabels ? 'Google Hybrid Satellite' : 'Google Pure Satellite'
        };
      }
      if (mode === 'terrain') {
        return {
          url: 'https://mt{s}.google.com/vt/lyrs=p&x={x}&y={y}&z={z}&hl=en',
          opts: { subdomains: ['0', '1', '2', '3'], maxZoom: 20, maxNativeZoom: 20 },
          label: 'Google Terrain'
        };
      }
      return {
        url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=en',
        opts: { subdomains: ['0', '1', '2', '3'], maxZoom: 20, maxNativeZoom: 20 },
        label: 'Google Street Map'
      };
    };

    const syncZoomUi = (zVal) => {
      const z = Math.max(2, Math.min(20, Math.round(zVal)));
      currentZoom = z;
      if (cardEl) cardEl.dataset.mapZoomLevel = String(z);
      if (zoomReadout) zoomReadout.textContent = `Z${z}`;
      if (zoomBadge) zoomBadge.textContent = `${z} / 20`;
      if (zoomSlider) zoomSlider.value = String(z);
      if (zoomInBtn) zoomInBtn.disabled = z >= 20;
      if (zoomOutBtn) zoomOutBtn.disabled = z <= 2;
      if (extLink) {
        const c = map ? map.getCenter() : { lat: pinTargetLat, lng: pinTargetLon };
        const useLat = hasCoords ? lat : c.lat;
        const useLon = hasCoords ? lon : c.lng;
        extLink.href = buildGoogleMapsExternalUrl(useLat, useLon, z, currentMode, locLabel);
      }
    };

    const refreshEmbedFrame = () => {
      if (!embedEl) return;
      const c = map ? map.getCenter() : { lat: pinTargetLat, lng: pinTargetLon };
      embedEl.src = buildGoogleEmbedUrl(c.lat, c.lng, currentZoom, lastVisualMode, labelsOn);
    };

    const applyTileLayer = (mode, withLabels) => {
      if (!map || typeof window.L === 'undefined') return;
      if (activeTileLayer) {
        try { map.removeLayer(activeTileLayer); } catch (_) {}
        activeTileLayer = null;
      }
      const desc = getLayerDescriptor(mode, withLabels, usingFallbackTiles);
      let loadedCount = 0;
      let errCount = 0;
      const layer = window.L.tileLayer(desc.url, Object.assign({
        tileSize: 256
      }, desc.opts));

      layer.on('tileload', () => { loadedCount++; });
      layer.on('tileerror', () => {
        errCount++;
        if (!usingFallbackTiles && loadedCount === 0 && errCount >= 3) {
          usingFallbackTiles = true;
          applyTileLayer(currentMode, labelsOn);
        }
      });

      layer.addTo(map);
      activeTileLayer = layer;
      if (layerLabelEl) layerLabelEl.textContent = desc.label;
    };

    const buildPinPopupHtml = (pt, headingLabel) => {
      const pCoords = fmtCoordPair(pt.lat, pt.lon);
      return `
        <div style="font-weight:700; color:#fff; font-size:13px; margin-bottom:4px;">${esc(headingLabel || pt.title || 'Exact Location Pin')}</div>
        <div style="color:#34d399; font-weight:600; margin-bottom:5px;">📍 ${esc(pt.label || fmtLoc(pt) || 'Resolved Location')}</div>
        <div class="mono" style="font-size:10.5px; color:#cbd5e1; display:grid; gap:3px;">
          <div>Coords: <strong style="color:#00f2fe;">${esc(pCoords)}</strong></div>
          ${pt.ipAddress ? `<div>IP: <strong>${esc(pt.ipAddress)}</strong>${pt.ipMasked ? ' (Masked)' : ''}</div>` : ''}
          ${pt.isp ? `<div>ISP: ${esc(pt.isp)}</div>` : ''}
          ${pt.deviceSummary ? `<div>Device: ${esc(pt.deviceSummary)}</div>` : ''}
          ${pt.timestamp ? `<div>Time: ${esc(fmtDateIst(pt.timestamp))}</div>` : ''}
        </div>
      `;
    };

    const placeMarkerAndCircle = (ptLat, ptLon, ptMeta, isUserStyle = false) => {
      if (!map || typeof window.L === 'undefined') return;
      if (primaryMarker) { try { map.removeLayer(primaryMarker); } catch (_) {} }
      if (activeCircle) { try { map.removeLayer(activeCircle); } catch (_) {} }

      const radius = accuracyRadiusForLocation(ptMeta, Boolean(ptMeta.ipMasked));
      if (radius > 0) {
        activeCircle = window.L.circle([ptLat, ptLon], {
          radius,
          color: isUserStyle ? '#10b981' : '#00f2fe',
          weight: 1.5,
          opacity: 0.75,
          fillColor: isUserStyle ? '#10b981' : '#00f2fe',
          fillOpacity: 0.14
        }).addTo(map);
      }

      const icon = window.L.divIcon({
        className: 'cr-map-pin-wrap',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        popupAnchor: [0, -14],
        html: `<div class="cr-map-pin ${isUserStyle ? 'is-user' : ''}"><span class="cr-map-pin-pulse"></span><span class="cr-map-pin-core"></span></div>`
      });
      primaryMarker = window.L.marker([ptLat, ptLon], { icon }).addTo(map);
      primaryMarker.bindPopup(buildPinPopupHtml(Object.assign({}, ptMeta, { lat: ptLat, lon: ptLon }), spec.contextKind === 'user' ? 'Sign-In Location Pin' : 'Guest Session Location Pin'));
    };

    if (typeof window.L !== 'undefined' && canvasEl) {
      map = window.L.map(canvasEl, {
        center: [startLat, startLon],
        zoom: currentZoom,
        minZoom: 2,
        maxZoom: 20,
        zoomSnap: 1,
        zoomDelta: 1,
        zoomControl: false,
        attributionControl: false,
        scrollWheelZoom: true,
        doubleClickZoom: true,
        touchZoom: true,
        boxZoom: true,
        keyboard: true
      });

      if (currentMode !== 'embed') {
        applyTileLayer(currentMode, labelsOn);
      } else {
        refreshEmbedFrame();
      }

      if (hasCoords) {
        placeMarkerAndCircle(lat, lon, primary, spec.contextKind === 'user');
        if (markers.length > 1) {
          const hopLatLngs = markers.map(m => [Number(m.lat), Number(m.lon)]);
          window.L.polyline(hopLatLngs, {
            color: '#818cf8',
            weight: 2,
            opacity: 0.7,
            dashArray: '5 6'
          }).addTo(map);

          markers.slice(1).forEach((m, i) => {
            const secIcon = window.L.divIcon({
              className: 'cr-map-pin-wrap',
              iconSize: [18, 18],
              iconAnchor: [9, 9],
              popupAnchor: [0, -10],
              html: `<div class="cr-map-pin is-secondary"><span class="cr-map-pin-core"></span></div>`
            });
            const secMarker = window.L.marker([Number(m.lat), Number(m.lon)], { icon: secIcon }).addTo(map);
            secMarker.bindPopup(buildPinPopupHtml(m, m.title || `Location #${i + 2}`));
          });
        }
      }

      map.on('zoomend', () => {
        syncZoomUi(Math.round(map.getZoom()));
      });
      map.on('moveend', () => {
        syncZoomUi(Math.round(map.getZoom()));
      });
    } else if (stageEl) {
      // Fallback if Leaflet unavailable
      currentMode = 'embed';
      stageEl.classList.add('embed-active');
      refreshEmbedFrame();
    }

    const setMode = (nextMode) => {
      if (!['satellite', 'roadmap', 'terrain', 'embed'].includes(nextMode)) return;
      currentMode = nextMode;
      if (nextMode !== 'embed') lastVisualMode = nextMode;
      if (cardEl) cardEl.dataset.mapMode = nextMode;
      try { localStorage.setItem('pc_cr_map_mode', nextMode); } catch (_) {}

      hostEl.querySelectorAll('[data-map-mode-btn]').forEach(b => {
        b.classList.toggle('active', b.dataset.mapModeBtn === nextMode);
      });
      if (labelsBtn) {
        labelsBtn.style.display = (nextMode === 'satellite' || (nextMode === 'embed' && lastVisualMode === 'satellite')) ? 'inline-flex' : 'none';
      }

      if (nextMode === 'embed') {
        if (stageEl) stageEl.classList.add('embed-active');
        refreshEmbedFrame();
        if (layerLabelEl) layerLabelEl.textContent = lastVisualMode === 'satellite' ? 'Google Maps Embed (Satellite)' : 'Google Maps Embed';
      } else {
        if (stageEl) stageEl.classList.remove('embed-active');
        if (map) {
          applyTileLayer(nextMode, labelsOn);
          map.invalidateSize({ animate: false });
        }
      }
      syncZoomUi(currentZoom);
    };

    const setZoom = (nextZoom) => {
      const clamped = Math.max(2, Math.min(20, Math.round(Number(nextZoom) || currentZoom)));
      currentZoom = clamped;
      if (map) {
        if (map._animatingZoom && typeof map._onZoomTransitionEnd === 'function') {
          map._onZoomTransitionEnd();
        }
        map.setView(map.getCenter(), clamped, { animate: false });
      }
      syncZoomUi(clamped);
      if (currentMode === 'embed') refreshEmbedFrame();
    };

    hostEl.querySelectorAll('[data-map-mode-btn]').forEach(btn => {
      btn.onclick = () => setMode(btn.dataset.mapModeBtn);
    });

    if (labelsBtn) {
      labelsBtn.onclick = () => {
        labelsOn = !labelsOn;
        labelsBtn.classList.toggle('active', labelsOn);
        try { localStorage.setItem('pc_cr_map_labels', labelsOn ? '1' : '0'); } catch (_) {}
        if (currentMode === 'satellite' && map) {
          applyTileLayer('satellite', labelsOn);
        } else if (currentMode === 'embed') {
          refreshEmbedFrame();
        }
      };
    }

    if (zoomInBtn) zoomInBtn.onclick = () => setZoom(currentZoom + 1);
    if (zoomOutBtn) zoomOutBtn.onclick = () => setZoom(currentZoom - 1);
    if (zoomSlider) {
      zoomSlider.oninput = (e) => setZoom(Number(e.target.value));
      zoomSlider.onchange = (e) => setZoom(Number(e.target.value));
    }

    if (recenterBtn) {
      recenterBtn.onclick = () => {
        const targetZ = hasCoords ? idealZoomForLocation(primary) : 4;
        currentZoom = targetZ;
        if (map) {
          if (map._animatingZoom && typeof map._onZoomTransitionEnd === 'function') {
            map._onZoomTransitionEnd();
          }
          map.setView([pinTargetLat, pinTargetLon], targetZ, { animate: false });
          if (primaryMarker) primaryMarker.openPopup();
        }
        syncZoomUi(targetZ);
        if (currentMode === 'embed') refreshEmbedFrame();
      };
    }

    if (expandBtn) {
      expandBtn.onclick = () => {
        openExpandedMapModal(spec, {
          mode: currentMode,
          labelsOn,
          zoom: currentZoom,
          center: map ? map.getCenter() : { lat: pinTargetLat, lng: pinTargetLon }
        });
      };
    }

    if (earthBtn) {
      earthBtn.onclick = () => {
        const useLat = Number(pinTargetLat);
        const useLon = Number(pinTargetLon);
        if (!Number.isFinite(useLat) || !Number.isFinite(useLon)) return;
        broadcastEarthSync('CR_FLY_TO', { lat: useLat, lon: useLon, label: locLabel });
        const earthMod = HUB_MODULES[0];
        const url = `${(earthMod && earthMod.url) || '/controlroom-earth'}?lat=${encodeURIComponent(useLat)}&lon=${encodeURIComponent(useLon)}&label=${encodeURIComponent(locLabel)}`;
        openHubModule(Object.assign({}, earthMod || { windowName: 'PixelCraftLiveEarthWindow' }, { url }));
      };
    }

    if (copyBtn && hasCoords) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(`${lat}, ${lon}`);
          toast(`Copied coordinates: ${lat}, ${lon}`);
        } catch (_) {
          toast('Clipboard permission unavailable', false);
        }
      };
    }

    if (localGpsBtn) {
      localGpsBtn.onclick = async () => {
        localGpsBtn.disabled = true;
        localGpsBtn.textContent = 'Locating...';
        const coords = await getDeviceCoords(true);
        if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
          lat = Number(coords.lat.toFixed(5));
          lon = Number(coords.lon.toFixed(5));
          pinTargetLat = lat;
          pinTargetLon = lon;
          const noticeEl = hostEl.querySelector('[data-map-private-notice]');
          if (noticeEl) noticeEl.remove();
          if (statusChip) statusChip.textContent = '📍 Local Device GPS';
          if (coordsTextEl) coordsTextEl.textContent = fmtCoordPair(lat, lon);
          if (map) {
            placeMarkerAndCircle(lat, lon, { label: 'Local Device GPS (Verified)', geoPrecision: 'gps', ipAddress: primary.ipAddress || '127.0.0.1' }, spec.contextKind === 'user');
            map.setView([lat, lon], 16, { animate: true });
          }
          syncZoomUi(16);
          if (currentMode === 'embed') refreshEmbedFrame();
          toast('Device GPS pinned on map');
        } else {
          localGpsBtn.disabled = false;
          localGpsBtn.textContent = '📍 Pin My Device GPS';
          toast('Browser geolocation permission denied or unavailable', false);
        }
      };
    }

    hostEl.querySelectorAll('[data-map-hop-idx]').forEach(chip => {
      chip.onclick = () => {
        const idx = Number(chip.dataset.mapHopIdx);
        const hop = markers[idx];
        if (!hop) return;
        hostEl.querySelectorAll('[data-map-hop-idx]').forEach(c => c.classList.toggle('active', c === chip));
        const hLat = Number(hop.lat);
        const hLon = Number(hop.lon);
        const hopZ = idealZoomForLocation(hop);
        pinTargetLat = hLat;
        pinTargetLon = hLon;
        if (map) {
          if (map._animatingZoom && typeof map._onZoomTransitionEnd === 'function') {
            map._onZoomTransitionEnd();
          }
          map.setView([hLat, hLon], hopZ, { animate: false });
        }
        if (coordsTextEl) coordsTextEl.textContent = fmtCoordPair(hLat, hLon);
        if (statusChip) statusChip.textContent = `📍 ${hop.city || hop.label || 'Pin'}`;
        syncZoomUi(hopZ);
        if (currentMode === 'embed') refreshEmbedFrame();
      };
    });

    // Ensure Leaflet recalculates dimensions cleanly after slide-over drawer CSS animation settles
    const timers = [];
    if (map) {
      [40, 260, 520].forEach(ms => {
        timers.push(setTimeout(() => {
          try { map.invalidateSize({ animate: false }); } catch (_) {}
        }, ms));
      });
    }
    let resizeObs = null;
    if (typeof ResizeObserver === 'function' && stageEl && map) {
      resizeObs = new ResizeObserver(() => {
        try { map.invalidateSize({ animate: false }); } catch (_) {}
      });
      resizeObs.observe(stageEl);
    }

    syncZoomUi(currentZoom);

    const api = {
      map,
      timers,
      resizeObs,
      setZoom,
      zoomIn: () => setZoom(currentZoom + 1),
      zoomOut: () => setZoom(currentZoom - 1),
      getZoom: () => currentZoom,
      setMode,
      getMode: () => currentMode
    };
    activeMapInstances.set(hostId, api);
    hostEl.__pcMap = api;
    return api;
  }

  function csrfHeaders(extra = {}) {
    return Object.assign({
      'Content-Type': 'application/json',
      'X-Admin-CSRF-Token': state.csrfToken
    }, extra);
  }

  // --- WebAuthn & Client Accuracy Helpers ---
  function b64uToBuf(b64u) {
    const pad = (4 - (b64u.length % 4)) % 4;
    const b64 = (b64u + '='.repeat(pad)).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(b64);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr.buffer;
  }

  function bufToB64u(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeCreationOptions(opts) {
    const out = Object.assign({}, opts, {
      challenge: b64uToBuf(opts.challenge),
      user: Object.assign({}, opts.user, { id: b64uToBuf(opts.user.id) })
    });
    if (Array.isArray(opts.excludeCredentials)) {
      out.excludeCredentials = opts.excludeCredentials.map(c => Object.assign({}, c, { id: b64uToBuf(c.id) }));
    }
    return out;
  }

  function decodeRequestOptions(opts) {
    const out = Object.assign({}, opts, { challenge: b64uToBuf(opts.challenge) });
    if (Array.isArray(opts.allowCredentials)) {
      out.allowCredentials = opts.allowCredentials.map(c => Object.assign({}, c, { id: b64uToBuf(c.id) }));
    }
    return out;
  }

  function encodeAttestation(cred) {
    return {
      id: cred.id,
      rawId: bufToB64u(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      response: {
        clientDataJSON: bufToB64u(cred.response.clientDataJSON),
        attestationObject: bufToB64u(cred.response.attestationObject),
        transports: typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : []
      }
    };
  }

  function encodeAssertion(cred) {
    return {
      id: cred.id,
      rawId: bufToB64u(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      response: {
        clientDataJSON: bufToB64u(cred.response.clientDataJSON),
        authenticatorData: bufToB64u(cred.response.authenticatorData),
        signature: bufToB64u(cred.response.signature),
        userHandle: cred.response.userHandle ? bufToB64u(cred.response.userHandle) : undefined
      }
    };
  }

  async function collectClientHints() {
    const hints = {
      timezone: (Intl && Intl.DateTimeFormat) ? Intl.DateTimeFormat().resolvedOptions().timeZone : '',
      screen: `${window.screen.width}x${window.screen.height}`
    };
    if (navigator.userAgentData) {
      hints.mobile = Boolean(navigator.userAgentData.mobile);
      hints.brands = navigator.userAgentData.brands || [];
      hints.platform = navigator.userAgentData.platform || '';
      if (typeof navigator.userAgentData.getHighEntropyValues === 'function') {
        try {
          const hev = await navigator.userAgentData.getHighEntropyValues([
            'platform', 'platformVersion', 'model', 'architecture', 'fullVersionList'
          ]);
          Object.assign(hints, {
            platform: hev.platform || hints.platform,
            platformVersion: hev.platformVersion || '',
            model: hev.model || '',
            architecture: hev.architecture || '',
            brands: (Array.isArray(hev.fullVersionList) && hev.fullVersionList.length) ? hev.fullVersionList : hints.brands
          });
        } catch (e) { }
      }
    }
    return hints;
  }

  async function getDeviceCoords(interactive = false) {
    if (!('geolocation' in navigator)) return null;
    if (!interactive && navigator.permissions && typeof navigator.permissions.query === 'function') {
      try {
        const perm = await navigator.permissions.query({ name: 'geolocation' });
        if (perm.state !== 'granted') return null;
      } catch (e) { return null; }
    } else if (!interactive) {
      return null;
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0)
        }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 4500, maximumAge: 180000 }
      );
    });
  }

  function syncTopbarSecurityIndicators() {
    const pill = document.getElementById('topbar-sudo-pill');
    const badge = document.getElementById('rail-vault-badge');
    if (pill) {
      if (state.adminStatus.sudoValid) {
        pill.textContent = '🛡️ Sudo Active';
        pill.classList.remove('armed');
      } else {
        pill.textContent = '🛡️ Sudo Armed';
        pill.classList.add('armed');
      }
    }
    if (badge) {
      if (state.adminStatus.panicFrozen) {
        badge.textContent = 'FROZEN';
        badge.className = 'rail-badge maint';
      } else if (state.adminStatus.passkeyAvailableForUnlock) {
        badge.textContent = 'PASSKEY';
        badge.className = 'rail-badge live';
      } else {
        badge.textContent = 'FIDO2';
        badge.className = 'rail-badge';
      }
    }
  }

  async function refreshAdminStatus() {
    try {
      const s = await fetch('/api/admin/status', { cache: 'no-store' }).then(r => r.json());
      if (s && s.authenticated) {
        Object.assign(state.adminStatus, s);
        syncTopbarSecurityIndicators();
      }
      return s;
    } catch (e) { return null; }
  }

  // --- Extensible Hub Modules Registry & Cross-Window Sync ---
  const HUB_MODULES = [
    {
      id: 'live-earth',
      icon: '🌍',
      title: '3D Live Earth',
      badge: 'NEW WIN',
      subtitle: 'Real-time space globe, Sun/Moon & live visitors',
      url: '/controlroom-earth',
      windowName: 'PixelCraftLiveEarthWindow'
    }
  ];

  const earthSyncChannel = (typeof BroadcastChannel === 'function')
    ? new BroadcastChannel('pc_cr_earth_sync')
    : null;

  function broadcastEarthSync(type, payload = {}) {
    if (!earthSyncChannel) return;
    try { earthSyncChannel.postMessage(Object.assign({ type, ts: Date.now() }, payload)); } catch (_) {}
  }

  function openHubModule(mod) {
    if (!mod || !mod.url) return;
    const w = Math.min(screen.availWidth || 1440, 1680);
    const h = Math.min(screen.availHeight || 900, 1020);
    const win = window.open(
      mod.url,
      mod.windowName || '_blank',
      `popup=yes,width=${w},height=${h},resizable=yes,scrollbars=no`
    );
    if (win && typeof win.focus === 'function') win.focus();
  }

  function renderHubDropdown() {
    const menu = document.getElementById('hub-dropdown-menu');
    if (!menu) return;
    menu.innerHTML = `<div class="hub-menu-head">Standalone Modules</div>` + HUB_MODULES.map((m, idx) => `
      <button type="button" class="hub-menu-item" role="menuitem" data-hub-idx="${idx}">
        <span class="hub-menu-ico">${esc(m.icon)}</span>
        <span style="min-width:0;">
          <span class="hub-menu-title">${esc(m.title)} <span class="hub-ext-tag">${esc(m.badge || 'WIN')}</span></span>
          <span class="hub-menu-sub" style="display:block;">${esc(m.subtitle || '')}</span>
        </span>
      </button>
    `).join('');
    menu.querySelectorAll('[data-hub-idx]').forEach(btn => {
      btn.onclick = () => {
        closeHubDropdown();
        openHubModule(HUB_MODULES[Number(btn.dataset.hubIdx)]);
      };
    });
  }

  function closeHubDropdown() {
    const wrap = document.getElementById('hub-dropdown-wrap');
    const trigger = document.getElementById('topbar-hub-btn');
    if (wrap) wrap.classList.remove('open');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  }

  if (earthSyncChannel) {
    earthSyncChannel.addEventListener('message', (ev) => {
      const msg = ev && ev.data;
      if (!msg || !msg.type) return;
      if (state.adminStatus.deskLocked) return;
      if (msg.type === 'EARTH_OPEN_DOSSIER' && msg.userId) {
        try { window.focus(); } catch (_) {}
        openUserDossier(msg.userId);
      } else if (msg.type === 'EARTH_OPEN_EMAIL') {
        try { window.focus(); } catch (_) {}
        openEmailComposer({
          to: msg.to || '',
          name: msg.name || '',
          userId: msg.userId || '',
          preset: msg.preset || 'welcome'
        });
      } else if (msg.type === 'EARTH_TRACE_GUEST' && (msg.sessionId || msg.ipAddress)) {
        try { window.focus(); } catch (_) {}
        openGuestTraceDrawer(msg.sessionId || '', msg.ipAddress || '');
      } else if (msg.type === 'EARTH_OPEN_VIEW' && msg.view) {
        try { window.focus(); } catch (_) {}
        switchView(msg.view);
      }
    });
  }

  function openDeskLockCurtain(reasonText = '') {
    const overlay = document.getElementById('desk-lock-overlay');
    if (!overlay) return;
    state.adminStatus.deskLocked = true;
    setTabNonce('');
    broadcastEarthSync('CR_LOCKED', { reason: reasonText || 'Control Room desk locked' });
    const reasonEl = document.getElementById('desk-lock-reason');
    if (reasonEl && reasonText) reasonEl.textContent = reasonText;
    const bioWrap = document.getElementById('desk-unlock-bio-wrap');
    const bioRing = document.getElementById('desk-unlock-bio-btn');
    const showBio = Boolean(state.adminStatus.passkeyAvailableForUnlock && !state.adminStatus.panicFrozen);
    if (bioWrap) bioWrap.style.display = showBio ? 'block' : 'none';
    if (bioRing) bioRing.style.display = showBio ? 'flex' : 'none';
    const errEl = document.getElementById('desk-unlock-error');
    if (errEl) errEl.style.display = 'none';
    const passEl = document.getElementById('desk-unlock-pass');
    if (passEl) passEl.value = '';
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    if (!showBio && passEl) setTimeout(() => passEl.focus(), 60);
  }

  function closeDeskLockCurtain(newTabNonce = '') {
    const overlay = document.getElementById('desk-lock-overlay');
    if (!overlay) return;
    if (newTabNonce) {
      setTabNonce(newTabNonce);
      state.adminStatus.tabNonce = newTabNonce;
    }
    document.documentElement.classList.remove('cr-tab-locked-boot');
    state.adminStatus.deskLocked = false;
    state.lastActivityAt = Date.now();
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    broadcastEarthSync('CR_UNLOCKED');
    if (state.unlockWaiters.length) {
      const waiters = state.unlockWaiters.splice(0, state.unlockWaiters.length);
      waiters.forEach(fn => { try { fn(); } catch (_) {} });
    }
  }

  async function lockDeskNow(reason = 'manual') {
    setTabNonce('');
    try {
      await fetch('/api/admin/lock', {
        method: 'POST',
        headers: csrfHeaders(),
        body: JSON.stringify({ reason })
      });
    } catch (e) { }
    openDeskLockCurtain(reason === 'idle'
      ? 'Control Room auto-locked due to inactivity. Touch fingerprint or enter Access Key to resume.'
      : (reason === 'tab_reopened'
        ? 'Tab closed or opened in a new window — verify fingerprint or access key to unlock Control Room.'
        : 'Control Room desk locked. Your open tab and unsaved edits are preserved underneath.'));
  }

  function promptSudoConfirmation() {
    if (state.sudoPromptPromise) return state.sudoPromptPromise;
    state.sudoPromptPromise = new Promise((resolve) => {
      const overlay = document.getElementById('sudo-confirm-overlay');
      const bioBtn = document.getElementById('sudo-bio-btn');
      const passInput = document.getElementById('sudo-pass-input');
      const passBtn = document.getElementById('sudo-pass-btn');
      const cancelBtn = document.getElementById('sudo-cancel-btn');
      const errEl = document.getElementById('sudo-error');

      const showBio = Boolean(state.adminStatus.passkeyAvailableForUnlock && !state.adminStatus.panicFrozen);
      bioBtn.style.display = showBio ? 'inline-flex' : 'none';
      errEl.style.display = 'none';
      passInput.value = '';
      overlay.classList.add('open');
      if (!showBio) setTimeout(() => passInput.focus(), 40);

      const finish = (ok) => {
        overlay.classList.remove('open');
        state.sudoPromptPromise = null;
        if (ok) {
          state.adminStatus.sudoValid = true;
          syncTopbarSecurityIndicators();
        }
        resolve(ok);
      };

      const showSudoErr = (msg) => {
        errEl.textContent = msg;
        errEl.style.display = 'block';
      };

      cancelBtn.onclick = () => finish(false);
      bioBtn.onclick = async () => {
        bioBtn.disabled = true;
        bioBtn.textContent = '🖐️ Touch Sensor...';
        errEl.style.display = 'none';
        try {
          const optRes = await fetch('/api/admin/sudo/passkey/options', {
            method: 'POST', headers: csrfHeaders(), body: JSON.stringify({})
          });
          const optData = await optRes.json().catch(() => ({}));
          if (!optRes.ok || !optData.options) throw new Error(optData.error || 'Failed to initiate biometric check');
          const cred = await navigator.credentials.get({ publicKey: decodeRequestOptions(optData.options) });
          const verRes = await fetch('/api/admin/sudo/passkey/verify', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ assertion: encodeAssertion(cred) })
          });
          const verData = await verRes.json().catch(() => ({}));
          if (!verRes.ok) throw new Error(verData.error || 'Biometric verification failed');
          toast('Biometric identity confirmed (5m Sudo active)');
          finish(true);
        } catch (err) {
          showSudoErr(err.message || 'Biometric check failed');
        } finally {
          bioBtn.disabled = false;
          bioBtn.textContent = '🖐️ Confirm with Fingerprint';
        }
      };

      const submitPass = async () => {
        const pw = passInput.value;
        if (!pw) return;
        passBtn.disabled = true;
        errEl.style.display = 'none';
        try {
          const r = await fetch('/api/admin/sudo/password', {
            method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ password: pw })
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.error || 'Invalid Access Key');
          toast('Identity confirmed (5m Sudo active)');
          finish(true);
        } catch (err) {
          showSudoErr(err.message || 'Verification failed');
        } finally {
          passBtn.disabled = false;
        }
      };

      passBtn.onclick = submitPass;
      passInput.onkeypress = (e) => { if (e.key === 'Enter') submitPass(); };
    });
    return state.sudoPromptPromise;
  }

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, opts);
    if (res.status === 401) {
      window.location.reload();
      throw new Error('Admin session expired');
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 423 && data.code === 'DESK_LOCKED') {
      openDeskLockCurtain(data.error);
      throw new Error(data.error || 'Control Room desk-locked');
    }
    if (res.status === 403 && data.code === 'SUDO_REQUIRED' && !opts._sudoRetried) {
      const confirmed = await promptSudoConfirmation();
      if (!confirmed) throw new Error('Step-up confirmation cancelled.');
      return apiJson(url, Object.assign({}, opts, { _sudoRetried: true }));
    }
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

  function renderEmailPill(email, name = '', userId = '', preset = 'welcome', label = '') {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return `<span style="color:var(--text-muted);">${esc(cleanEmail || '-')}</span>`;
    }
    const text = label || cleanEmail;
    return `<button type="button" class="mc-email-btn" data-compose-email="${esc(cleanEmail)}" data-compose-name="${esc(name || '')}" data-compose-uid="${esc(userId || '')}" data-compose-preset="${esc(preset)}" title="Click to compose a branded UI/UX email to ${esc(cleanEmail)}">✉️ ${esc(text)}</button>`;
  }

  // --- Left Rail Rendering ---
  let lastRailHtml = '';
  let railToolsExpanded = false;
  function renderRail(filter = '') {
    const q = filter.trim().toLowerCase();
    const toolsContainer = document.getElementById('rail-tools-list');
    if (!toolsContainer) return;

    const liveCounts = {};
    state.liveSessions.forEach(s => { liveCounts[s.toolId] = (liveCounts[s.toolId] || 0) + 1; });
    const policies = (state.config && state.config.toolPolicies) || {};

    const filteredTools = TOOLS
      .filter(t => !q || t.name.toLowerCase().includes(q) || t.shortName.toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || t.toolId.includes(q));
    const showAll = !!q || railToolsExpanded || filteredTools.length <= 6;
    const visibleTools = showAll ? filteredTools : filteredTools.slice(0, 6);
    const hiddenCount = filteredTools.length - visibleTools.length;

    const itemsHtml = visibleTools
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

    const toggleHtml = (!q && filteredTools.length > 6)
      ? `<button type="button" class="rail-item" id="rail-tools-toggle" style="color:var(--accent,#00f2fe);font-size:11.5px;justify-content:center;border:1px dashed rgba(56,189,248,0.35);margin-top:4px;">${railToolsExpanded ? '▲ Show Less' : `▼ Show More (${hiddenCount} more)`}</button>`
      : '';

    const emptyHtml = (q && filteredTools.length === 0)
      ? `<div style="padding:8px 10px;font-size:11px;color:var(--text-muted,#94a3b8);text-align:center;">No tools match "${esc(filter.trim())}"<br><button type="button" id="rail-tools-clear-btn" style="margin-top:6px;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.35);color:var(--accent,#00f2fe);border-radius:6px;padding:3px 10px;font-size:11px;cursor:pointer;">Reset Filter</button></div>`
      : '';

    const nextHtml = (itemsHtml + toggleHtml) || emptyHtml;

    if (nextHtml !== lastRailHtml) {
      lastRailHtml = nextHtml;
      toolsContainer.innerHTML = nextHtml;
      toolsContainer.querySelectorAll('.rail-item[data-view]').forEach(btn => {
        btn.onclick = () => switchView(btn.dataset.view);
      });
      const tog = document.getElementById('rail-tools-toggle');
      if (tog) {
        tog.onclick = () => {
          railToolsExpanded = !railToolsExpanded;
          lastRailHtml = '';
          renderRail(filter);
        };
      }
      const clr = document.getElementById('rail-tools-clear-btn');
      if (clr) {
        clr.onclick = () => {
          const inp = document.getElementById('rail-search-input');
          if (inp) inp.value = '';
          lastRailHtml = '';
          renderRail('');
        };
      }
    }

    document.querySelectorAll('.rail-item[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === state.activeView);
      if (!btn.onclick) btn.onclick = () => switchView(btn.dataset.view);
    });
  }

  function closeMobileRail() {
    const rail = document.getElementById('mc-rail');
    const bd = document.getElementById('rail-backdrop');
    if (rail) rail.classList.remove('mobile-open');
    if (bd) bd.classList.remove('open');
  }

  async function switchView(viewKey) {
    closeMobileRail();
    state.activeView = viewKey;
    document.querySelectorAll('.rail-item[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewKey);
    });
    const stage = document.getElementById('mc-stage');
    if (stage) stage.scrollTop = 0;

    if (viewKey === 'overview') return renderOverviewView();
    if (viewKey === 'live') return renderLiveView();
    if (viewKey === 'users') return renderUsersView();
    if (viewKey === 'guests') return renderGuestsView();
    if (viewKey === 'returning') return window.PixelCraftReturningMonitor ? window.PixelCraftReturningMonitor.renderView() : null;
    if (viewKey === 'georanking') return window.PixelCraftGeoRanking ? window.PixelCraftGeoRanking.renderView() : null;
    if (viewKey === 'reports') return window.PixelCraftReportsHub ? window.PixelCraftReportsHub.renderView() : null;
    if (viewKey.startsWith('tool:')) return renderToolView(viewKey.slice(5));
    if (viewKey === 'security') return renderSecurityVaultView();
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
            <div class="kpi-sub">🔧 Tools: ${k.liveToolsNow || 0} • 🌐 Website: ${k.liveWebsiteNow || 0} • Returning: ${c.returningRate || 0}%</div>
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
                  ${r.userEmail ? `<div style="margin-top:2px;">${renderEmailPill(r.userEmail, r.userName, r.userId || '', 'welcome')}</div>` : ''}
                  <div class="mono" style="font-size:10.5px; color:var(--accent); margin-top:2px;">${esc(r.toolName)}${fmtLoc(r.location) ? ` • 📍 ${esc(fmtLoc(r.location))}` : ''}</div>
                </div>
                <div class="mono" style="text-align:right; font-size:11px; color:var(--text-muted);">
                  <div style="color:#34d399;">${fmtDur(r.activeSeconds)}</div>
                  <div>${esc((r.subFeatures || [])[0] || '')}</div>
                </div>
              </div>
            `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No signed-in tool activity recorded in this window yet.</div>'}
          </div>
        </div>

        <div style="margin-top:18px;" class="grid-2">
          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">🛡️ Recent Guest Activity (Consent + Masked IP)</h3>
              <button type="button" class="btn btn-ghost" id="ov-open-guests-btn" style="padding:4px 10px; font-size:11px;">Open Privacy-Safe Geo Tracer →</button>
            </div>
            ${(data.recentGuestActivity && data.recentGuestActivity.length > 0) ? data.recentGuestActivity.slice(0, 8).map(g => `
              <div class="clickable" data-trace-guest-sid="${esc(g.sessionId)}" data-trace-guest-ip="${esc(g.ipAddress || '')}" style="cursor:pointer; display:flex; justify-content:space-between; padding:8px 4px; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12.5px;">
                <div>
                  <strong style="color:#fbbf24;">Guest • ${esc(g.toolName)}</strong> <span class="badge badge-cyan" style="font-size:9px; padding:1px 6px; margin-left:4px;">🗺️ Map</span>
                  <div class="mono" style="font-size:10.5px; color:var(--text-muted);">${esc(g.ipAddress || 'IP unknown')}${g.ipMasked ? ' (Masked)' : ''}${fmtLoc(g.location) ? ` • 📍 ${esc(fmtLoc(g.location))}` : ''}</div>
                </div>
                <div class="mono" style="text-align:right; font-size:11px; color:var(--text-muted);">
                  <div style="color:#34d399;">${fmtDur(g.activeSeconds)}</div>
                  <div>${esc((g.subFeatures || [])[0] || g.browser || '')}</div>
                </div>
              </div>
            `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No guest tool sessions recorded in this window yet.</div>'}
          </div>
          <div>
            ${buildForensicDecoderHtml('ov', '🔍 Media Origin & Creator Forensics (Photo / Video / Audio)')}
          </div>
        </div>
      `;

      document.getElementById('ov-refresh-btn').onclick = () => renderOverviewView();
      const ogBtn = document.getElementById('ov-open-guests-btn');
      if (ogBtn) ogBtn.onclick = () => switchView('guests');
      initForensicDecoderModule('ov');
      document.querySelectorAll('[data-jump-tool]').forEach(el => {
        el.onclick = () => switchView(`tool:${el.dataset.jumpTool}`);
      });
      document.querySelectorAll('[data-open-user]').forEach(el => {
        el.onclick = () => openUserDossier(el.dataset.openUser);
      });
      document.querySelectorAll('[data-trace-guest-sid]').forEach(el => {
        el.onclick = () => openGuestTraceDrawer(el.dataset.traceGuestSid, el.dataset.traceGuestIp);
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
          <p class="stage-sub">Real-time view of users currently active on all 15 tools + website pages (Homepage, Blog, Hub, Contact, Legal) + zero-latency Server-Sent Event feed</p>
        </div>
        <div class="stage-actions">
          <select id="sse-filter-tool" class="select">
            <option value="all">All Tools & Pages</option>
            <option value="tools-only" ${state.sseFilterTool === 'tools-only' ? 'selected' : ''}>🔧 Tools Only</option>
            <option value="website-only" ${state.sseFilterTool === 'website-only' ? 'selected' : ''}>🌐 Website Only</option>
            ${TOOLS.map(t => `<option value="${esc(t.toolId)}" ${state.sseFilterTool === t.toolId ? 'selected' : ''}>${esc(t.shortName)}</option>`).join('')}
          </select>
          <button class="btn ${state.ssePaused ? 'btn-green' : 'btn-amber'}" id="sse-pause-btn">${state.ssePaused ? '▶ Resume Stream' : '⏸ Pause Stream'}</button>
          <button class="btn btn-ghost" id="sse-clear-btn">Clear Feed</button>
        </div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head">
          <h3 class="panel-title">📡 Live Active Sessions Right Now (<span id="live-radar-count">0</span> total — <span id="live-radar-tools-count" style="color:#34d399;">0</span> on tools, <span id="live-radar-website-count" style="color:#818cf8;">0</span> browsing website)</h3>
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
    const toolsCountEl = document.getElementById('live-radar-tools-count');
    const websiteCountEl = document.getElementById('live-radar-website-count');
    const toolCount = state.liveSessions.filter(s => !s.isSitePage).length;
    const webCount = state.liveSessions.filter(s => s.isSitePage).length;
    if (countEl) countEl.textContent = state.liveSessions.length;
    if (toolsCountEl) toolsCountEl.textContent = toolCount;
    if (websiteCountEl) websiteCountEl.textContent = webCount;
    if (!tbody) return;

    if (state.liveSessions.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:26px;">No active sessions detected in the last 60 seconds — neither tools nor website pages.</td></tr>`;
      return;
    }

    // Site page icon lookup
    const SITE_PAGE_ICONS = { 'site-homepage': '🌐', 'site-hub': '🚀', 'site-blog': '📚', 'site-contact': '✉️', 'site-legal': '📜', 'site-about': 'ℹ️', 'site-auth': '🔐', 'site-general': '🌐' };

    tbody.innerHTML = state.liveSessions.map(s => {
      const icon = TOOL_BY_ID[s.toolId]?.icon || SITE_PAGE_ICONS[s.toolId] || '🔧';
      const typeBadge = s.isSitePage
        ? '<span class="badge badge-indigo" style="font-size:9px; margin-left:6px;">WEBSITE</span>'
        : '';
      return `
      <tr class="clickable" ${s.userId ? `data-live-user="${esc(s.userId)}"` : `data-live-guest-sid="${esc(s.sessionId)}" data-live-guest-ip="${esc(s.ipAddress || '')}"`}>
        <td>
          <strong style="color:${s.priorityTrace ? 'var(--warning)' : '#fff'}">${esc(s.userName)}</strong>
          <div style="margin-top:3px;">${renderEmailPill(s.userEmail, s.userName, s.userId || '', 'welcome')}${s.ipAddress ? ` <span class="mono" style="font-size:11px; color:var(--text-muted);">• ${esc(s.ipAddress)}${s.ipMasked ? ' (Masked)' : ''}</span>` : ''}</div>
          ${fmtLoc(s.location) ? `<div class="mono" style="font-size:10.5px; color:var(--accent);">📍 ${esc(fmtLoc(s.location))}</div>` : ''}
        </td>
        <td><strong>${icon} ${esc(s.toolName)}</strong>${typeBadge}</td>
        <td><span class="chip">${esc(s.subFeature || s.mode || 'browsing')}</span></td>
        <td class="mono" style="color:var(--accent); font-weight:700;">${fmtDur(s.activeSeconds)}</td>
        <td>${s.isIdle ? '<span class="badge badge-amber">IDLE</span>' : '<span class="badge badge-green">ACTIVE</span>'}</td>
        <td class="mono" style="font-size:11.5px; color:var(--text-muted);">${esc(s.deviceType)} • ${esc(s.browser)}/${esc(s.os)}</td>
        <td>
          ${s.userId
            ? `<button class="btn btn-danger" style="padding:4px 9px; font-size:10.5px; white-space:nowrap;" data-kill-user="${esc(s.userId)}">Kill Session</button>`
            : `<button class="btn btn-ghost" style="padding:4px 9px; font-size:10.5px; white-space:nowrap;" data-trace-guest-btn="${esc(s.sessionId)}" data-trace-guest-ip="${esc(s.ipAddress || '')}">🗺️ Map &amp; Trace</button>`}
        </td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-live-user]').forEach(row => {
      row.onclick = (e) => {
        if (e.target.closest('button')) return;
        openUserDossier(row.dataset.liveUser);
      };
    });
    tbody.querySelectorAll('[data-live-guest-sid]').forEach(row => {
      row.onclick = (e) => {
        if (e.target.closest('button')) return;
        openGuestTraceDrawer(row.dataset.liveGuestSid, row.dataset.liveGuestIp);
      };
    });
    tbody.querySelectorAll('[data-trace-guest-btn]').forEach(btn => {
      btn.onclick = () => openGuestTraceDrawer(btn.dataset.traceGuestBtn, btn.dataset.traceGuestIp);
    });
    tbody.querySelectorAll('[data-kill-user]').forEach(btn => {
      btn.onclick = () => forceLogoutUser(btn.dataset.killUser);
    });
  }

  function renderSseLogBuffer() {
    const term = document.getElementById('sse-terminal');
    if (!term) return;
    const filtered = state.sseLogs.filter(l => {
      if (state.sseFilterTool === 'all') return true;
      if (state.sseFilterTool === 'tools-only') return !l.toolId || !l.toolId.startsWith('site-');
      if (state.sseFilterTool === 'website-only') return l.toolId && l.toolId.startsWith('site-');
      return l.toolId === state.sseFilterTool;
    });
    if (filtered.length === 0) {
      term.innerHTML = `<div class="sys">> Listening for real-time telemetry events across all tools & website pages...</div>`;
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
          <p class="stage-sub">Click a user row to open their 360° Dossier, or click any Gmail chip to open the Branded Email Studio</p>
        </div>
        <div class="stage-actions">
          <button type="button" class="btn" id="users-compose-email-btn">✉️ Compose Email</button>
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
                <div style="margin-top:3px;">${renderEmailPill(u.email, u.name, u._id, 'welcome')}</div>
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
    const usersComposeBtn = document.getElementById('users-compose-email-btn');
    if (usersComposeBtn) usersComposeBtn.onclick = () => openEmailComposer({ preset: 'welcome' });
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
                      <td><strong>${esc(u.name)}</strong><div style="margin-top:2px;">${renderEmailPill(u.email, u.name, u.userId || '', 'welcome')}</div></td>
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
                    <tr class="clickable" ${s.userId ? `data-open-user="${esc(s.userId)}"` : `data-trace-guest-sid="${esc(s.sessionId)}" data-trace-guest-ip="${esc(s.ipAddress || '')}"`}>
                      <td>
                        <strong>${esc(s.userName)}</strong>
                        <div class="mono" style="font-size:10.5px; color:var(--text-dim);">${esc(s.deviceType)} • ${esc(s.browser)}${s.ipAddress ? ` • ${esc(s.ipAddress)}` : ''}</div>
                        ${fmtLoc(s.location) ? `<div class="mono" style="font-size:10px; color:var(--accent);">📍 ${esc(fmtLoc(s.location))}</div>` : ''}
                      </td>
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
      document.querySelectorAll('[data-trace-guest-sid]').forEach(el => {
        el.onclick = () => openGuestTraceDrawer(el.dataset.traceGuestSid, el.dataset.traceGuestIp);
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
        <div class="panel" style="margin-bottom:18px;">
          <div class="panel-head"><h3 class="panel-title">🛡️ Cryptographic HMAC-SHA256 Seal &amp; Hash Inspector</h3></div>
          <div class="grid-2" style="margin-bottom:10px;">
            <div>
              <div class="dropzone-box" id="mc-seal-drop">
                <div style="font-size:24px;">🛡️</div>
                <strong>Drop Sanitized Image Here</strong>
                <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">Verifies Dual-Anchor EXIF + Pixel-Domain Seal &amp; Traces Creator</div>
              </div>
              <input type="file" id="mc-seal-file" accept="image/*" style="display:none;">
            </div>
            <div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">MANUAL 64-HEX HASH / PIXELCRAFT_VERIFIED AUDIT</div>
              <input id="mc-seal-hash-in" class="input" style="width:100%;" placeholder="Paste 64-char SHA-256 HMAC or Pixelcraft_Verified_...">
              <button class="btn" id="mc-seal-hash-btn" style="margin-top:10px;">Audit Hash &amp; Lookup Creator</button>
            </div>
          </div>
          <div id="mc-seal-term" class="terminal-box" style="height:170px;">
            <div class="sys">> Cryptographic Seal Inspector ready.</div>
          </div>
          <div id="mc-seal-attr-card" style="margin-top:12px;"></div>
        </div>
      `;
      initSealVerifierModule();
    } else if (meta.opsPanel === 'forensic_decoder') {
      slot.innerHTML = buildForensicDecoderHtml('mc', '🔍 Blind QIM / Audio / Video / Decoy Forensic Origin & Creator Decoder');
      initForensicDecoderModule('mc');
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

  // --- Unified Forensic Provenance, Multi-Engine Decoder & Creator Attribution ---
  function buildForensicDecoderHtml(prefix, headingText) {
    const title = headingText || '🔍 Blind QIM / Audio / Video / Decoy Forensic Origin & Creator Decoder';
    return `
      <div class="panel">
        <div class="panel-head">
          <h3 class="panel-title">${esc(title)}</h3>
          <span class="badge badge-cyan">Photo • Video • Audio • Zip Armor</span>
        </div>
        <div class="grid-2" style="margin-bottom:10px;">
          <div>
            <div class="dropzone-box" id="${prefix}-forensic-drop">
              <strong>Click or Drag &amp; Drop Media to Check PixelCraft Origin &amp; Creator</strong>
              <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">Scans QIM Block Watermark, MP4 UUID Box (PXCRAFT-STEGO-V1), Audio DSSS, Decoy Grid, LSB &amp; HMAC Seal</div>
            </div>
            <input type="file" id="${prefix}-forensic-file" accept="image/*,video/*,audio/*,.zip" style="display:none;">
          </div>
          <div>
            <div class="mono" style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">MANUAL FORENSIC SESSION ID / SEAL HASH LOOKUP</div>
            <div style="display:flex; gap:8px;">
              <input id="${prefix}-forensic-id-in" class="input" style="flex:1;" placeholder="e.g. PX-VID-..., PX-FNG-..., PX-AUD-... or 64-hex Seal">
              <button type="button" class="btn" id="${prefix}-forensic-id-btn">Trace Creator</button>
            </div>
            <div style="font-size:11.5px; color:var(--text-muted); margin-top:8px; line-height:1.5;">
              Extracts embedded PixelCraft tags without user passwords and matches signed-in creator Name, Email, Last IP, Generation IP, Time (IST) &amp; Device.
            </div>
          </div>
        </div>
        <canvas id="${prefix}-forensic-canvas" style="display:none;"></canvas>
        <div id="${prefix}-forensic-term" class="terminal-box" style="height:175px; margin-top:8px;">
          <div class="sys">> Unified Forensic Provenance Engine ready (Photo QIM/HMAC/Decoy + Video UUID + Audio DSSS).</div>
        </div>
        <div id="${prefix}-forensic-attr-card" style="margin-top:12px;"></div>
      </div>
    `;
  }

  function forensicHashStr(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = Math.imul(31, hash) + str.charCodeAt(i) | 0;
    return hash;
  }

  function forensicMulberry32(a) {
    return function () {
      let t = a += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function forensicGcd(a, b) {
    while (b) { const t = b; b = a % b; a = t; }
    return a;
  }

  function forensicGetCoprime(L, prng) {
    let stride = Math.floor(prng() * (L - 2)) + 1;
    while (forensicGcd(stride, L) !== 1) {
      stride = (stride + 1) % L || 1;
    }
    return stride;
  }

  async function unwrapArmorZipIfNeeded(bytes, origName) {
    if (!bytes || bytes.length < 30) return { bytes, innerName: origName };
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x04034b50) return { bytes, innerName: origName };
    const compression = dv.getUint16(8, true);
    const compressedSize = dv.getUint32(18, true);
    const uncompressedSize = dv.getUint32(22, true);
    const fnLen = dv.getUint16(26, true);
    const extraLen = dv.getUint16(28, true);
    const fn = new TextDecoder().decode(bytes.subarray(30, 30 + fnLen));
    const dataOffset = 30 + fnLen + extraLen;
    if (compression === 0) {
      return { bytes: bytes.subarray(dataOffset, dataOffset + uncompressedSize), innerName: fn || origName, wasZip: true };
    }
    if (compression === 8 && typeof DecompressionStream !== 'undefined') {
      try {
        const compSlice = bytes.subarray(dataOffset, dataOffset + compressedSize);
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(compSlice);
        writer.close();
        const reader = ds.readable.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.length;
        }
        const out = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { out.set(c, off); off += c.length; }
        return { bytes: out, innerName: fn || origName, wasZip: true };
      } catch (e) { }
    }
    return { bytes, innerName: origName };
  }

  function extractPxcVideoPayload(bytes) {
    if (!bytes || bytes.length < 44) return null;
    const findSeq = (seq, startAt = 0) => {
      outer: for (let i = startAt; i <= bytes.length - seq.length; i++) {
        for (let j = 0; j < seq.length; j++) {
          if (bytes[i + j] !== seq[j]) continue outer;
        }
        return i;
      }
      return -1;
    };

    const magic = [0x50, 0x58, 0x43, 0x53, 0x54, 0x45, 0x47, 0x4f, 0x56, 0x49, 0x44, 0x45, 0x4f, 0x58, 0x58, 0x02];
    const uuidSeq = [0x50, 0x58, 0x43, 0x52, 0x41, 0x46, 0x54, 0x2d, 0x53, 0x54, 0x45, 0x47, 0x4f, 0x2d, 0x56, 0x31];

    // Fast path: magic trailer near EOF (last 20 bytes)
    let jsonObj = null;
    const tailIdx = bytes.length - 20;
    let tailMatch = tailIdx > 24;
    if (tailMatch) {
      for (let j = 0; j < 16; j++) {
        if (bytes[tailIdx + j] !== magic[j]) { tailMatch = false; break; }
      }
    }
    if (tailMatch) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const len = dv.getUint32(bytes.length - 4, false);
      const start = tailIdx - len;
      if (len > 0 && start >= 24 && len < 1000000) {
        try { jsonObj = JSON.parse(new TextDecoder().decode(bytes.subarray(start, tailIdx))); } catch (e) { }
      }
    }

    // Deep scan fallback anywhere in file for PXCRAFT-STEGO-V1 uuid atom
    if (!jsonObj) {
      const uPos = findSeq(uuidSeq);
      if (uPos !== -1 && uPos >= 8) {
        const mPos = findSeq(magic, uPos + 16);
        if (mPos !== -1) {
          try { jsonObj = JSON.parse(new TextDecoder().decode(bytes.subarray(uPos + 16, mPos))); } catch (e) { }
        }
      }
    }
    return jsonObj;
  }

  function decodeAdminAudioSpreadSpectrum(audioBuffer) {
    try {
      const prng = forensicMulberry32(forensicHashStr('PIXELCRAFT_ADMIN_KEY'));
      const channelData = audioBuffer.getChannelData(0);
      const Q_STEP = 0.008;
      const REDUNDANCY = 5;
      const L = channelData.length;
      if (L < 500) return null;

      const seed = Math.floor(prng() * L);
      const stride = forensicGetCoprime(L, prng);
      const extractBit = (idx) => {
        const val = channelData[idx];
        const v0 = Math.round(val / Q_STEP) * Q_STEP;
        const v1 = Math.round((val - Q_STEP / 2) / Q_STEP) * Q_STEP + Q_STEP / 2;
        return Math.abs(val - v1) < Math.abs(val - v0) ? 1 : 0;
      };

      let step = 0;
      let len16 = 0;
      for (let b = 15; b >= 0; b--) {
        let votes = 0;
        for (let r = 0; r < REDUNDANCY; r++) {
          const idx = (seed + step * stride) % L;
          step++;
          votes += extractBit(idx) ? 1 : -1;
        }
        if (votes > 0) len16 |= (1 << b);
      }
      if (len16 <= 10 || len16 > 256 || (16 + len16 * 8) * REDUNDANCY > L) return null;
      const bytes = [];
      for (let i = 0; i < len16; i++) {
        let cur = 0;
        for (let b = 7; b >= 0; b--) {
          let votes = 0;
          for (let r = 0; r < REDUNDANCY; r++) {
            const idx = (seed + step * stride) % L;
            step++;
            votes += extractBit(idx) ? 1 : -1;
          }
          if (votes > 0) cur |= (1 << b);
        }
        bytes.push(cur);
      }
      const txt = new TextDecoder().decode(new Uint8Array(bytes));
      const idx = txt.indexOf('PXCADMIN|');
      if (idx !== -1 && txt.indexOf('|END', idx) !== -1) {
        return txt.substring(idx + 9, txt.indexOf('|END', idx));
      }
    } catch (e) { }
    return null;
  }

  function decodeDigitalFingerprintQimImage(data, width, height) {
    const blockSize = 8;
    const qStep = 32;
    const blocksX = Math.floor(width / blockSize);
    const blocksY = Math.floor(height / blockSize);
    const totalBlocks = blocksX * blocksY;
    if (totalBlocks < 160) return null;

    const prng = forensicMulberry32(forensicHashStr('PIXELCRAFT_ADMIN'));
    const blockIndices = new Uint32Array(totalBlocks);
    for (let i = 0; i < totalBlocks; i++) blockIndices[i] = i;
    for (let i = totalBlocks - 1; i > 0; i--) {
      const j = Math.floor(prng() * (i + 1));
      const tmp = blockIndices[i];
      blockIndices[i] = blockIndices[j];
      blockIndices[j] = tmp;
    }

    const readBlockBit = (blockIndex) => {
      const bx = blockIndex % blocksX;
      const by = Math.floor(blockIndex / blocksX);
      const startX = bx * blockSize;
      const startY = by * blockSize;
      let sum = 0;
      let count = 0;
      for (let y = startY; y < startY + blockSize; y++) {
        for (let x = startX; x < startX + blockSize; x++) {
          sum += data[(y * width + x) * 4 + 2];
          count++;
        }
      }
      const avg = sum / (count || 1);
      const v0 = Math.round(avg / qStep) * qStep;
      const v1 = Math.round((avg - qStep / 2) / qStep) * qStep + (qStep / 2);
      return Math.abs(avg - v1) < Math.abs(avg - v0) ? 1 : 0;
    };

    const tryDecodeForLength = (payloadLen) => {
      if (payloadLen < 14 || payloadLen > 80) return null;
      const bitLen = 16 + payloadLen * 8;
      const rc = Math.min(Math.floor(totalBlocks / bitLen), 25);
      if (rc < 1) return null;
      const bytes = new Uint8Array(payloadLen);
      for (let byteIdx = 0; byteIdx < payloadLen; byteIdx++) {
        let cur = 0;
        for (let bit = 0; bit < 8; bit++) {
          const i = 16 + byteIdx * 8 + bit;
          let votes = 0;
          for (let r = 0; r < rc; r++) {
            votes += readBlockBit(blockIndices[r * bitLen + i]) ? 1 : -1;
          }
          cur = (cur << 1) | (votes > 0 ? 1 : 0);
        }
        bytes[byteIdx] = cur;
      }
      try {
        const txt = String.fromCharCode.apply(null, Array.from(bytes));
        const sIdx = txt.indexOf('PXCADMIN|');
        const eIdx = sIdx !== -1 ? txt.indexOf('|END', sIdx) : -1;
        if (sIdx !== -1 && eIdx !== -1) {
          return txt.substring(sIdx + 9, eIdx);
        }
      } catch (e) { }
      return null;
    };

    // Read copy-0 length first
    let len0 = 0;
    for (let i = 0; i < 16; i++) {
      len0 = (len0 << 1) | readBlockBit(blockIndices[i]);
    }
    const direct = tryDecodeForLength(len0);
    if (direct) return direct;

    // Fallback scan across standard sessionId lengths (PX-FNG-XXXXXXXXX => 29 chars, legacy PX-XXXXXXXXX => 25 chars)
    for (const candidateLen of [29, 25, 28, 30, 24, 26, 27, 31, 32]) {
      if (candidateLen === len0) continue;
      const hit = tryDecodeForLength(candidateLen);
      if (hit) return hit;
    }
    return null;
  }

  function detectDecoySignaturesInImage(data, width, height) {
    // 1. Spatial LSB Admin tag + Decoy ET Base64 slot 0 check
    const totalPixels = data.length / 4;
    const lsbBytes = [];
    let cur = 0;
    let bc = 0;
    for (let i = 0; i < Math.min(8000, data.length); i += 4) {
      const bit = ((data[i] & 1) + (data[i + 1] & 1) + (data[i + 2] & 1) >= 2) ? 1 : 0;
      cur = (cur << 1) | bit;
      bc++;
      if (bc === 8) { lsbBytes.push(cur); cur = 0; bc = 0; }
    }
    const lsbTxt = new TextDecoder('latin1').decode(new Uint8Array(lsbBytes));
    const pxcIdx = lsbTxt.indexOf('PXCADMIN|');
    if (pxcIdx !== -1 && lsbTxt.indexOf('|END', pxcIdx) !== -1) {
      return { kind: 'lsb_pxcadmin', forensicId: lsbTxt.substring(pxcIdx + 9, lsbTxt.indexOf('|END', pxcIdx)) };
    }

    // Decoy Lossless Slot 0 check (even pixels: p = 0, 2, 4...)
    if (totalPixels > 80) {
      const slotBits = [];
      for (let p = 0; p < totalPixels && slotBits.length < 160; p += 2) {
        const off = p * 4;
        for (let c = 0; c < 3 && slotBits.length < 160; c++) slotBits.push(data[off + c] & 1);
      }
      if (slotBits.length >= 64) {
        let len = 0;
        for (let i = 0; i < 32; i++) len = (len * 2) + slotBits[i];
        if (len >= 24 && len <= 500000) {
          const previewChars = [];
          for (let i = 32; i + 8 <= slotBits.length; i += 8) {
            let b = 0;
            for (let bit = 0; bit < 8; bit++) b = (b << 1) | slotBits[i + bit];
            previewChars.push(String.fromCharCode(b));
          }
          const preview = previewChars.join('');
          if (/^RV[A-Za-z0-9+/]{8,}$/.test(preview)) {
            return { kind: 'decoy_lossless_et', forensicId: '' };
          }
        }
      }
    }

    // 2. Social Safe WhatsApp 80x80 Macro-Grid check (0x5055 / 0x5053 / 0x5058)
    if (width >= 80 && height >= 80) {
      const WA_COLS = 80;
      const WA_ROWS = 80;
      const WA_STRIDE = 521;
      const configs = {
        5: { magic: 0x5055, offsets: [0, 640, 1280, 1920, 2560] },
        3: { magic: 0x5053, offsets: [0, 1067, 2134] },
        1: { magic: 0x5058, offsets: [0] }
      };
      const extractCell = (cellIdx) => {
        const r = Math.floor(cellIdx / WA_COLS);
        const c = cellIdx % WA_COLS;
        const x0 = Math.floor(c * width / WA_COLS);
        const x1 = Math.floor((c + 1) * width / WA_COLS);
        const y0 = Math.floor(r * height / WA_ROWS);
        const y1 = Math.floor((r + 1) * height / WA_ROWS);
        const xMid = Math.floor((x0 + x1) / 2);
        let sumA = 0, countA = 0, sumB = 0, countB = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const off = (y * width + x) * 4;
            const lum = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
            if (x < xMid) { sumA += lum; countA++; } else { sumB += lum; countB++; }
          }
        }
        return (sumA / (countA || 1) > sumB / (countB || 1)) ? 0 : 1;
      };
      const readWaBit = (bitIdx, reps) => {
        const cfg = configs[reps];
        if (reps === 1) {
          const cellSlot = ((bitIdx % 3200) * WA_STRIDE) % 3200;
          return extractCell(cellSlot * 2);
        }
        let v0 = 0, v1 = 0;
        for (let rep = 0; rep < reps; rep++) {
          const pos = (bitIdx + cfg.offsets[rep]) % 3200;
          const cellSlot = (pos * WA_STRIDE) % 3200;
          if (extractCell(cellSlot * 2) === 0) v0++; else v1++;
        }
        return v0 > v1 ? 0 : 1;
      };
      for (const reps of [5, 3, 1]) {
        let magic = 0;
        for (let i = 0; i < 16; i++) magic = (magic << 1) | readWaBit(i, reps);
        if (magic === configs[reps].magic) {
          let len = 0;
          for (let i = 16; i < 32; i++) len = (len << 1) | readWaBit(i, reps);
          if (len >= 24 && len <= 1000) {
            return { kind: 'decoy_social_grid', reps, payloadBytes: len, forensicId: '' };
          }
        }
      }
    }
    return null;
  }

  function renderAttributionCard(targetEl, info) {
    if (!targetEl) return;
    const {
      isPixelCraft,
      detectedToolName,
      detectionMethod,
      forensicId,
      fileTimestamp,
      extraBadges = [],
      lookup = null
    } = info;

    const u = lookup && lookup.user;
    const ev = lookup && lookup.event;
    const sameIpUsers = (lookup && lookup.sameIpUsers) || [];
    const candidates = (lookup && lookup.probableCandidates) || [];

    const verdictBg = isPixelCraft ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.10)';
    const verdictBorder = isPixelCraft ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.35)';

    let creatorBlock = '';
    if (u) {
      creatorBlock = `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-top:12px; padding:12px; border-radius:10px; background:rgba(4,9,20,0.65); border:1px solid var(--border);">
          <div style="display:flex; align-items:center; gap:12px;">
            <img src="${esc(u.avatar || defaultAvatarSvg())}" class="avatar-sm" style="width:42px; height:42px;" onerror="this.src='${defaultAvatarSvg()}'">
            <div>
              <div style="font-size:14px; font-weight:700; color:#fff;">${esc(u.name || 'Signed-In User')} ${u.isBanned ? '<span class="badge badge-red">BANNED</span>' : '<span class="badge badge-green">VERIFIED ACCOUNT</span>'}</div>
              <div style="margin-top:3px;">${renderEmailPill(u.email, u.name, u._id, 'welcome')}</div>
              <div class="mono" style="font-size:11px; color:var(--text-muted); margin-top:3px;">
                Last Known IP: <strong style="color:#f8fafc;">${esc(u.lastIp || ev?.ipAddress || 'Not recorded')}</strong>
                ${ev?.ipAddress ? ` • IP During Creation: <strong style="color:#34d399;">${esc(ev.ipAddress)}</strong>` : ''}
              </div>
              ${(fmtLoc(u.lastLocation || ev?.location)) ? `<div class="mono" style="font-size:11px; color:var(--accent); margin-top:2px;">📍 Location: <strong>${esc(fmtLoc(u.lastLocation || ev?.location))}</strong>${(u.lastLocation?.isp || ev?.location?.isp) ? ` • ISP: ${esc(u.lastLocation?.isp || ev?.location?.isp)}` : ''}</div>` : ''}
              <div class="mono" style="font-size:11px; color:var(--text-dim); margin-top:2px;">
                Last Active: ${fmtDateIst(u.lastActiveAt || u.lastLogin)} • Logins: ${u.loginCount || 1} • ${esc(ev?.deviceType || u.lastDeviceSummary?.deviceType || 'desktop')} / ${esc(ev?.browser || u.lastDeviceSummary?.browser || '-')} / ${esc(ev?.os || u.lastDeviceSummary?.os || '-')}
              </div>
            </div>
          </div>
          <button type="button" class="btn open-attr-dossier-btn" data-uid="${esc(u._id)}">👤 Open Full 360° User Dossier</button>
        </div>
      `;
    } else if (ev) {
      creatorBlock = `
        <div style="margin-top:12px; padding:12px; border-radius:10px; background:rgba(4,9,20,0.65); border:1px solid var(--border); font-size:12.5px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
            <div>
              <strong style="color:#fbbf24;">👤 Anonymous / Guest Session (No Google Login)</strong>
              <div class="mono" style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">
                Tool Run Time: ${fmtDateIst(ev.timestamp)} • Session IP: <strong style="color:#f8fafc;">${esc(ev.ipAddress || 'Not recorded')}</strong> • Session: ${esc(ev.sessionId || '-')}
              </div>
              ${fmtLoc(ev.location) ? `<div class="mono" style="font-size:11.5px; color:var(--accent); margin-top:3px;">📍 Location: <strong>${esc(fmtLoc(ev.location))}</strong>${ev.location?.isp ? ` • ISP: ${esc(ev.location.isp)}` : ''}</div>` : ''}
              <div class="mono" style="font-size:11px; color:var(--text-dim); margin-top:2px;">
                Device: ${esc(ev.deviceType)} / ${esc(ev.browser)} (${esc(ev.os)}) • Email/Name only exist when signed in with Google.
              </div>
            </div>
            <button type="button" class="btn trace-attr-guest-btn" data-sid="${esc(ev.sessionId || '')}" data-ip="${esc(ev.ipAddress || '')}">🕵️ Trace Full Guest Session &amp; IP</button>
          </div>
          ${sameIpUsers.length > 0 ? `
            <div style="margin-top:10px; padding-top:8px; border-top:1px solid rgba(148,163,184,0.14);">
              <div class="mono" style="font-size:11px; color:var(--accent); margin-bottom:6px;">NETWORK IP CORRELATION: SIGNED-IN ACCOUNTS SEEN ON SAME IP (${esc(ev.ipAddress)})</div>
              ${sameIpUsers.map(su => `
                <div style="display:flex; justify-content:space-between; align-items:center; padding:5px 0; font-size:12px;">
                  <span><strong style="color:#fff;">${esc(su.name)}</strong> ${renderEmailPill(su.email, su.name, su._id, 'welcome')}</span>
                  <button type="button" class="btn btn-ghost open-attr-dossier-btn" data-uid="${esc(su._id)}" style="padding:4px 9px; font-size:11px;">Open Dossier</button>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    } else if (candidates.length > 0) {
      creatorBlock = `
        <div style="margin-top:12px; padding:12px; border-radius:10px; background:rgba(4,9,20,0.65); border:1px solid var(--border);">
          <div style="font-size:12px; font-weight:700; color:#fbbf24; margin-bottom:8px;">🕒 No exact forensic ID in telemetry DB — Probable Sessions within ±3 min of embedded timestamp (${fmtDateIst(fileTimestamp)}):</div>
          ${candidates.map(c => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:7px 0; border-top:1px solid rgba(148,163,184,0.1); font-size:12px;">
              <div>
                <strong style="color:#fff;">${c.user ? `${esc(c.user.name)} ${renderEmailPill(c.user.email, c.user.name, c.user._id, 'welcome')}` : 'Guest Visitor'}</strong>
                <div class="mono" style="font-size:11px; color:var(--text-muted);">${esc(c.toolName)} • IP: ${esc(c.ipAddress || c.user?.lastIp || '-')}${fmtLoc(c.location) ? ` • 📍 ${esc(fmtLoc(c.location))}` : ''} • ${fmtDateIst(c.endedAt || c.startedAt)}</div>
              </div>
              ${c.user ? `<button type="button" class="btn btn-ghost open-attr-dossier-btn" data-uid="${esc(c.user._id)}">Open Dossier</button>` : ''}
            </div>
          `).join('')}
        </div>
      `;
    } else if (isPixelCraft) {
      creatorBlock = `
        <div style="margin-top:10px; font-size:12px; color:var(--text-muted);">
          No linked user telemetry row found for this file (likely generated by an anonymous visitor before creator ID linking, or by a user who paused telemetry).
        </div>
      `;
    }

    targetEl.innerHTML = `
      <div style="padding:14px 16px; border-radius:12px; background:${verdictBg}; border:1px solid ${verdictBorder};">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
          <div>
            <div style="font-size:14px; font-weight:800; color:${isPixelCraft ? '#34d399' : '#fbbf24'};">
              ${isPixelCraft ? `✅ MADE WITH PIXELCRAFT AI — ${esc(detectedToolName)}` : '⚠️ NO PIXELCRAFT WATERMARK / SIGNATURE DETECTED'}
            </div>
            <div class="mono" style="font-size:11.5px; color:var(--text-muted); margin-top:3px;">
              Detection Engine: ${esc(detectionMethod || 'All Scans Complete')}
              ${forensicId ? ` • Forensic ID: <strong style="color:#fff;">${esc(forensicId)}</strong>` : ''}
              ${fileTimestamp ? ` • Embedded Time: <strong style="color:#fff;">${fmtDateIst(fileTimestamp)}</strong>` : ''}
            </div>
          </div>
          <div class="chip-wrap">${extraBadges.map(b => `<span class="badge badge-cyan">${esc(b)}</span>`).join('')}</div>
        </div>
        ${creatorBlock}
      </div>
    `;

    targetEl.querySelectorAll('.open-attr-dossier-btn').forEach(btn => {
      btn.onclick = () => openUserDossier(btn.dataset.uid);
    });
    targetEl.querySelectorAll('.trace-attr-guest-btn').forEach(btn => {
      btn.onclick = () => openGuestTraceDrawer(btn.dataset.sid, btn.dataset.ip);
    });
  }

  function initSealVerifierModule() {
    const drop = document.getElementById('mc-seal-drop');
    const fileIn = document.getElementById('mc-seal-file');
    const term = document.getElementById('mc-seal-term');
    const card = document.getElementById('mc-seal-attr-card');
    const log = (m, c = '') => {
      if (!term) return;
      const d = document.createElement('div');
      d.className = c;
      d.textContent = '> ' + m;
      term.appendChild(d);
      term.scrollTop = term.scrollHeight;
    };
    const lookupHash = async (sealHash, sealSource) => {
      try {
        const attr = await apiJson('/api/admin/forensic/lookup', {
          method: 'POST',
          headers: csrfHeaders(),
          body: JSON.stringify({ forensicId: sealHash, toolHint: 'forensic-sanitizer' })
        });
        renderAttributionCard(card, {
          isPixelCraft: true,
          detectedToolName: 'Forensic Image Sanitizer',
          detectionMethod: sealSource || 'HMAC-SHA256 Seal',
          forensicId: sealHash,
          extraBadges: ['HMAC-SHA256', sealSource || 'VERIFIED'],
          lookup: attr
        });
      } catch (e) { }
    };
    const runFile = async (f) => {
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
          await lookupHash(data.sealHash, data.sealSource);
        } else {
          log(`UNVERIFIED: ${data.message || 'No valid PixelCraft seal found'}`, 'error');
          renderAttributionCard(card, { isPixelCraft: false, detectionMethod: 'Forensic Sanitizer Seal Verify' });
        }
      } catch (err) { log(`Network error: ${err.message}`, 'error'); }
    };
    if (drop && fileIn) {
      drop.onclick = () => fileIn.click();
      drop.ondragover = (e) => { e.preventDefault(); drop.style.borderColor = '#00f2fe'; };
      drop.ondragleave = () => { drop.style.borderColor = ''; };
      drop.ondrop = (e) => {
        e.preventDefault();
        drop.style.borderColor = '';
        if (e.dataTransfer.files && e.dataTransfer.files[0]) runFile(e.dataTransfer.files[0]);
      };
      fileIn.onchange = (e) => runFile(e.target.files[0]);
    }
    const btn = document.getElementById('mc-seal-hash-btn');
    if (btn) {
      btn.onclick = async () => {
        const raw = (document.getElementById('mc-seal-hash-in').value || '').trim();
        const hash = raw.replace(/^Pixelcraft_Verified_/i, '').trim();
        if (/^[a-f0-9]{64}$/i.test(hash)) {
          log(`VALID 256-bit HMAC hex signature: ${hash}`, 'success');
          await lookupHash(hash, 'Manual 64-Hex Seal Lookup');
        } else {
          log(`MALFORMED HASH (${hash.length} chars, expected 64 hex)`, 'error');
        }
      };
    }
  }

  function initForensicDecoderModule(prefix = 'mc') {
    const drop = document.getElementById(`${prefix}-forensic-drop`);
    const fileIn = document.getElementById(`${prefix}-forensic-file`);
    const term = document.getElementById(`${prefix}-forensic-term`);
    const canvas = document.getElementById(`${prefix}-forensic-canvas`);
    const card = document.getElementById(`${prefix}-forensic-attr-card`);
    const manualIn = document.getElementById(`${prefix}-forensic-id-in`);
    const manualBtn = document.getElementById(`${prefix}-forensic-id-btn`);
    if (!drop || !fileIn || !canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const log = (m, c = '') => {
      const d = document.createElement('div');
      d.className = c;
      d.textContent = '> ' + m;
      term.appendChild(d);
      term.scrollTop = term.scrollHeight;
    };

    const runAttributionLookup = async (forensicId, toolHint, fileTimestamp, detectSummary) => {
      let lookup = null;
      if (forensicId || fileTimestamp) {
        try {
          log(`Querying server telemetry & user attribution database...`, 'sys');
          lookup = await apiJson('/api/admin/forensic/lookup', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ forensicId: forensicId || '', toolHint: toolHint || '', fileTimestamp: fileTimestamp || null })
          });
          if (lookup.found && lookup.user) {
            log(`ATTRIBUTION MATCH: ${lookup.user.name} <${lookup.user.email}> | IP: ${lookup.user.lastIp || lookup.event?.ipAddress || '-'}`, 'success');
          } else if (lookup.found && lookup.event) {
            log(`SESSION MATCH (Guest): Tool=${lookup.event.toolName} | IP=${lookup.event.ipAddress || '-'} | Time=${fmtDateIst(lookup.event.timestamp)}`, 'warning');
          } else if (lookup.probableCandidates && lookup.probableCandidates.length > 0) {
            log(`Found ${lookup.probableCandidates.length} probable session(s) near embedded timestamp.`, 'warning');
          } else {
            log('No signed-in creator telemetry entry linked to this forensic ID.', 'warning');
          }
        } catch (err) {
          log(`Attribution lookup error: ${err.message}`, 'error');
        }
      }
      renderAttributionCard(card, Object.assign({}, detectSummary, { forensicId, fileTimestamp, lookup }));
    };

    if (manualBtn && manualIn) {
      manualBtn.onclick = async () => {
        const fid = manualIn.value.trim().replace(/^Pixelcraft_Verified_/i, '');
        if (!fid) return;
        log(`Looking up forensic ID "${fid}"...`, 'sys');
        await runAttributionLookup(fid, '', null, {
          isPixelCraft: true,
          detectedToolName: 'Manual Forensic ID Lookup',
          detectionMethod: 'Direct Telemetry ID Query',
          extraBadges: ['Manual Query']
        });
      };
    }

    const inspectFile = async (origFile) => {
      if (!origFile) return;
      if (card) card.innerHTML = '';
      log(`Inspecting ${origFile.name} (${(origFile.size / 1024).toFixed(1)} KB)...`, 'sys');

      try {
        const rawBuf = await origFile.arrayBuffer();
        let bytes = new Uint8Array(rawBuf);
        let workName = origFile.name;

        const unzipped = await unwrapArmorZipIfNeeded(bytes, workName);
        if (unzipped.wasZip) {
          bytes = unzipped.bytes;
          workName = unzipped.innerName;
          log(`Unpacked WhatsApp Armor ZIP -> ${workName} (${(bytes.length / 1024).toFixed(1)} KB)`, 'success');
        }

        // 1. Check Video ISO-BMFF PXCRAFT-STEGO-V1 UUID Container
        const vidPayload = extractPxcVideoPayload(bytes);
        if (vidPayload && (vidPayload.sid || vidPayload.adm || vidPayload.real)) {
          const engLabel = vidPayload.engine === 'avr-shield' ? 'AVR-SHIELD' : (vidPayload.engine === 'wctse' ? 'WCTSE' : 'ISO-BMFF Stego Container');
          log(`PIXELCRAFT VIDEO DETECTED [${engLabel}]`, 'success');
          if (vidPayload.sid) log(`Extracted Forensic Session ID: ${vidPayload.sid}`, 'success');
          if (vidPayload.ts) log(`Embedded Creation Timestamp: ${fmtDateIst(vidPayload.ts)}`, 'sys');
          const badges = [engLabel, vidPayload.hasDecoy ? 'Decoy Layer Present' : 'Single Channel', vidPayload.hmac ? 'HMAC Sealed' : 'Container v' + (vidPayload.v || 2)];
          await runAttributionLookup(vidPayload.sid || '', 'audio-steganography', vidPayload.ts || null, {
            isPixelCraft: true,
            detectedToolName: 'Audio & Video Steganography',
            detectionMethod: engLabel + ' (PXCRAFT-STEGO-V1)',
            extraBadges: badges
          });
          return;
        }

        // 2. Scan ASCII/Binary Chunk Headers (head + tail slices)
        const headSlice = bytes.subarray(0, Math.min(bytes.length, 131072));
        const tailSlice = bytes.length > 131072 ? bytes.subarray(Math.max(0, bytes.length - 131072)) : new Uint8Array(0);
        const textHead = new TextDecoder('latin1').decode(headSlice);
        const textTail = tailSlice.length ? new TextDecoder('latin1').decode(tailSlice) : '';
        const combinedMeta = textHead + '\n' + textTail;

        const rawAdmMatch = combinedMeta.match(/PXCADMIN\|([A-Za-z0-9_-]{4,64})\|END/);
        const rawSealMatch = combinedMeta.match(/Pixelcraft_Verified_([a-f0-9]{64})/i);
        if (rawAdmMatch) {
          log(`Binary Metadata Match: PXCADMIN tag -> ${rawAdmMatch[1]}`, 'success');
          await runAttributionLookup(rawAdmMatch[1], '', null, {
            isPixelCraft: true,
            detectedToolName: rawAdmMatch[1].startsWith('PX-FNG-') ? 'Digital Fingerprint Wiper' : 'PixelCraft Steganography',
            detectionMethod: 'Binary Chunk / Metadata PXCADMIN Tag',
            extraBadges: ['PXCADMIN Header']
          });
          return;
        }
        if (rawSealMatch) {
          log(`EXIF Seal Header Detected: Pixelcraft_Verified_${rawSealMatch[1].slice(0, 12)}...`, 'success');
          await runAttributionLookup(rawSealMatch[1], 'forensic-sanitizer', null, {
            isPixelCraft: true,
            detectedToolName: 'Forensic Image Sanitizer',
            detectionMethod: 'EXIF ImageDescription HMAC-SHA256 Seal',
            extraBadges: ['HMAC-SHA256', 'EXIF Anchor']
          });
          return;
        }

        const lowerName = workName.toLowerCase();
        const isImg = (origFile.type && origFile.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(lowerName);
        const isAud = (origFile.type && origFile.type.startsWith('audio/')) || /\.(wav|mp3|ogg|flac|m4a)$/i.test(lowerName);

        // 3. Audio Spread-Spectrum QIM Scan (PIXELCRAFT_ADMIN_KEY)
        if (isAud) {
          log('Decoding PCM stream for spread-spectrum QIM admin carrier...', 'sys');
          try {
            const ac = new (window.AudioContext || window.webkitAudioContext)();
            const buf = await ac.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
            const audId = decodeAdminAudioSpreadSpectrum(buf);
            try { ac.close(); } catch (ce) {}
            if (audId) {
              log(`PIXELCRAFT AUDIO DETECTED: Forensic ID = ${audId}`, 'success');
              await runAttributionLookup(audId, 'audio-steganography', null, {
                isPixelCraft: true,
                detectedToolName: 'Audio & Video Steganography (Audio QIM)',
                detectionMethod: 'Spread-Spectrum QIM (PIXELCRAFT_ADMIN_KEY)',
                extraBadges: ['WAV DSSS QIM']
              });
              return;
            }
            log('No PIXELCRAFT_ADMIN_KEY spread-spectrum tag found in audio stream.', 'warning');
          } catch (audErr) {
            log(`Audio decode error: ${audErr.message}`, 'error');
          }
          renderAttributionCard(card, { isPixelCraft: false, detectionMethod: 'Audio Spread-Spectrum Scan' });
          return;
        }

        // 4. Image Multi-Layer Pixel + Server HMAC Seal Scan
        if (isImg) {
          log('Running 8x8 QIM, LSB, Macro-Grid & Server HMAC Seal checks on image...', 'sys');
          const imgBlob = new Blob([bytes], { type: origFile.type || 'image/png' });
          const objUrl = URL.createObjectURL(imgBlob);
          await new Promise((resolve) => {
            const img = new Image();
            img.onload = async () => {
              URL.revokeObjectURL(objUrl);
              canvas.width = img.width;
              canvas.height = img.height;
              ctx.drawImage(img, 0, 0);
              const pxData = ctx.getImageData(0, 0, img.width, img.height).data;

              // 4a. Digital Fingerprint Wiper 8x8 Spatial Block QIM
              const qimSid = decodeDigitalFingerprintQimImage(pxData, img.width, img.height);
              if (qimSid) {
                log(`8x8 SPATIAL BLOCK QIM MATCH: ${qimSid}`, 'success');
                await runAttributionLookup(qimSid, 'digital-fingerprint-wiper', null, {
                  isPixelCraft: true,
                  detectedToolName: 'Digital Fingerprint Wiper',
                  detectionMethod: '8x8 Spatial Block QIM Watermark (qStep=32)',
                  extraBadges: ['PRNU Camouflage', '8x8 Block QIM']
                });
                resolve();
                return;
              }

              // 4b. LSB + Decoy Stego Signatures
              const decoyHit = detectDecoySignaturesInImage(pxData, img.width, img.height);
              if (decoyHit && decoyHit.kind === 'lsb_pxcadmin') {
                log(`Spatial LSB Match: ${decoyHit.forensicId}`, 'success');
                await runAttributionLookup(decoyHit.forensicId, '', null, {
                  isPixelCraft: true,
                  detectedToolName: 'PixelCraft Spatial LSB Watermark',
                  detectionMethod: 'Spatial LSB Header',
                  extraBadges: ['Spatial LSB']
                });
                resolve();
                return;
              }

              // 4c. Forensic Image Sanitizer HMAC Seal (/api/tools/verify-seal)
              try {
                const fd = new FormData();
                fd.append('image', new File([bytes], workName, { type: origFile.type || 'image/png' }));
                const sealRes = await fetch('/api/tools/verify-seal', { method: 'POST', body: fd });
                const sealJson = await sealRes.json();
                if (sealJson && sealJson.verified && sealJson.sealHash) {
                  log(`SERVER HMAC SEAL VERIFIED (${sealJson.sealSource}): ${sealJson.sealHash}`, 'success');
                  await runAttributionLookup(sealJson.sealHash, 'forensic-sanitizer', null, {
                    isPixelCraft: true,
                    detectedToolName: 'Forensic Image Sanitizer',
                    detectionMethod: `Server HMAC-SHA256 (${sealJson.sealSource})`,
                    extraBadges: ['HMAC-SHA256 Seal', sealJson.sealSource]
                  });
                  resolve();
                  return;
                }
              } catch (se) { }

              // 4d. Decoy Social-Safe Grid / Lossless ET Base64 report (no password needed!)
              if (decoyHit && (decoyHit.kind === 'decoy_social_grid' || decoyHit.kind === 'decoy_lossless_et')) {
                const modeLbl = decoyHit.kind === 'decoy_social_grid'
                  ? `Social Safe 80x80 Macro-Grid (R=${decoyHit.reps})`
                  : 'Ultra-HD Lossless Spatial LSB (Encrypt-then-MAC ET Header)';
                log(`PIXELCRAFT DECOY STEGO DETECTED: ${modeLbl}`, 'success');
                renderAttributionCard(card, {
                  isPixelCraft: true,
                  detectedToolName: 'Decoy Steganography',
                  detectionMethod: modeLbl,
                  extraBadges: ['AES-256-CBC + HMAC', decoyHit.kind === 'decoy_social_grid' ? 'WhatsApp Safe' : 'Lossless LSB']
                });
                resolve();
                return;
              }

              log('All image detectors finished: no PixelCraft forensic marker found.', 'warning');
              renderAttributionCard(card, { isPixelCraft: false, detectionMethod: '8x8 QIM + LSB + Decoy Grid + Server HMAC Seal' });
              resolve();
            };
            img.onerror = () => {
              URL.revokeObjectURL(objUrl);
              log('Failed to render image into pixel canvas.', 'error');
              resolve();
            };
            img.src = objUrl;
          });
          return;
        }

        // 5. Fallback for non-PXC video formats (re-encoded WhatsApp MP4/WebM etc.)
        log('No PXCRAFT-STEGO-V1 UUID container found (may be ordinary video or stripped by re-encoding).', 'warning');
        renderAttributionCard(card, { isPixelCraft: false, detectionMethod: 'Video ISO-BMFF Container & Binary Metadata Scan' });
      } catch (err) {
        log(`Decode error: ${err.message}`, 'error');
      }
    };

    drop.onclick = () => fileIn.click();
    drop.ondragover = (e) => { e.preventDefault(); drop.style.borderColor = '#00f2fe'; };
    drop.ondragleave = () => { drop.style.borderColor = ''; };
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.style.borderColor = '';
      if (e.dataTransfer.files && e.dataTransfer.files[0]) inspectFile(e.dataTransfer.files[0]);
    };
    fileIn.onchange = (e) => inspectFile(e.target.files[0]);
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
            <label><input type="checkbox" id="tg-guest" ${tr.guestVisit !== false ? 'checked' : ''}> Guest Visits + Map</label>
            <label><input type="checkbox" id="tg-returning" ${tr.returningVisitor !== false ? 'checked' : ''}> Returning Visitors + Map</label>
            <label><input type="checkbox" id="tg-retsummary" ${tr.returningSummary !== false ? 'checked' : ''}> Returning Scroll Summary</label>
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
            guestVisit: document.getElementById('tg-guest').checked,
            returningVisitor: document.getElementById('tg-returning').checked,
            returningSummary: document.getElementById('tg-retsummary').checked,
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

  function auditBadgeClass(action) {
    if (action === 'ADMIN_LOGIN_LOCKED' || action === 'ADMIN_LOGIN_BLOCKED' || action === 'BAN_USER' || action === 'DELETE_USER' || action === 'SEND_ADMIN_EMAIL_FAILED') return 'badge-red';
    if (action === 'ADMIN_LOGIN_FAILED' || action === 'WARN_USER') return 'badge-amber';
    if (action === 'ADMIN_LOGIN_SUCCESS' || action === 'UNBAN_USER' || action === 'UNLOCK_ADMIN_IP' || action === 'SEND_ADMIN_EMAIL') return 'badge-green';
    return 'badge-cyan';
  }

  function formatAuditOrigin(a) {
    const d = (a && a.details) || {};
    const ip = a?.ipAddress || d.ipAddress || '-';
    const verifiedLoc = d.verifiedLocation && d.verifiedLocation.label ? d.verifiedLocation.label : '';
    const netLoc = fmtLoc(d.location) || '';
    const loc = verifiedLoc ? `📍 ${verifiedLoc}${netLoc ? ` (IP: ${netLoc})` : ''}` : netLoc;
    const isp = d.location && d.location.isp ? `${d.location.isp}${d.location.asn ? ` (${d.location.asn})` : ''}` : '';
    const dev = d.device
      ? (d.device.summary || `${d.device.deviceType || ''} • ${d.device.browser || ''} / ${d.device.os || ''}`.replace(/^\s*•\s*|\s*•\s*$/g, ''))
      : '';
    return { ip, loc, isp, dev, ua: d.device && d.device.userAgent ? d.device.userAgent : '' };
  }

  // --- 5B. BIOMETRIC VAULT, SESSION GUARD, ACCURACY & TELEGRAM DIAGNOSTICS ---
  async function renderSecurityVaultView() {
    const stage = document.getElementById('mc-stage');
    stage.innerHTML = `<div class="panel"><div class="mono" style="color:var(--accent)">Loading Biometric Vault &amp; Security Diagnostics...</div></div>`;
    try {
      const vault = await apiJson('/api/admin/security/vault');
      if (state.activeView !== 'security') return;

      const passkeys = vault.passkeys || [];
      const sessions = vault.sessions || [];
      const prefs = vault.preferences || {};
      const tgRules = vault.telegramRules || {};
      const tg = vault.telegram || {};
      const sudo = vault.sudo || {};
      const ctx = vault.currentContext || {};
      const netGeo = ctx.networkGeo || {};
      const dev = ctx.device || {};
      const hints = await collectClientHints();

      const suggestedOs = hints.platform === 'Windows' && parseInt(hints.platformVersion || '0', 10) >= 13
        ? 'Windows 11'
        : (hints.platform || dev.os || 'Laptop');
      const defaultPasskeyName = `${suggestedOs} (${dev.browser || 'Browser'})`;

      const tgBadge = tg.configured
        ? (tg.lastResult && tg.lastResult.ok === false
          ? `<span class="badge badge-red">ERROR: ${esc(tg.lastResult.error || 'Failed')}</span>`
          : `<span class="badge badge-green">CONFIGURED (${esc((tg.source || '').toUpperCase())})</span>`)
        : `<span class="badge badge-amber">NOT CONFIGURED</span>`;

      stage.innerHTML = `
        <div class="stage-header">
          <div class="stage-title-group">
            <h2>🔐 Biometric Passkey Vault &amp; Security Guard</h2>
            <p class="stage-sub">Hardware-bound Laptop/Phone Fingerprints (WebAuthn), Step-Up Sudo Mode, Active Sessions, Exact City Verification &amp; Telegram Diagnostics</p>
          </div>
          <div class="stage-actions">
            <button type="button" class="btn" id="vault-lock-now-btn">🔒 Lock Desk Now</button>
            <button type="button" class="btn btn-green" id="vault-refresh-btn">↻ Refresh Vault</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card emerald">
            <div class="kpi-label">Registered Passkeys</div>
            <div class="kpi-val">${passkeys.length}</div>
            <div class="kpi-sub">Active RP: ${esc(ctx.rpId || window.location.hostname)}</div>
          </div>
          <div class="kpi-card ${sudo.valid ? 'emerald' : 'amber'}">
            <div class="kpi-label">Step-Up Sudo Mode</div>
            <div class="kpi-val">${sudo.enabled ? (sudo.valid ? 'ACTIVE' : 'ARMED') : 'OFF'}</div>
            <div class="kpi-sub">${sudo.enabled ? (sudo.valid ? `${Math.ceil((sudo.remainingSeconds || 0) / 60)}m window remaining` : 'Prompts on critical edits') : 'Disabled in policy'}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Active Admin Sessions</div>
            <div class="kpi-val">${sessions.length}</div>
            <div class="kpi-sub">Auth: ${esc((ctx.authMethod || 'password').toUpperCase())}${ctx.passkeyLabel ? ` (${esc(ctx.passkeyLabel)})` : ''}</div>
          </div>
          <div class="kpi-card ${tg.configured ? 'emerald' : 'danger'}">
            <div class="kpi-label">Telegram Alert Engine</div>
            <div class="kpi-val">${tg.configured ? 'READY' : 'UNSET'}</div>
            <div class="kpi-sub">${tg.lastResult && tg.lastResult.botUsername ? esc(tg.lastResult.botUsername) : (tg.configured ? esc(tg.chatIdMasked) : 'Configure below')}</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">🖐️ Register Fingerprint / Passkey</h3>
              <span class="badge ${ctx.rpSupported ? 'badge-green' : 'badge-amber'}">${ctx.rpSupported ? `RP: ${esc(ctx.rpId)}` : 'Switch to localhost / HTTPS'}</span>
            </div>
            ${ctx.isLoopbackIpLiteral ? `
              <div style="margin-bottom:12px; padding:10px 12px; border-radius:10px; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.35); font-size:12px; color:#fde68a;">
                ⚠️ Windows Hello Fingerprint does not work on <code>127.0.0.1</code>. Open <a href="${esc(window.location.href.replace('127.0.0.1', 'localhost'))}" style="color:var(--accent); font-weight:700;">http://localhost${window.location.port ? ':' + window.location.port : ''}/controlroommanage</a> instead.
              </div>
            ` : ''}
            <div style="display:grid; gap:10px;">
              <div>
                <label class="mono" style="font-size:11px; color:var(--accent); display:block; margin-bottom:4px;">Device Name / Label</label>
                <input id="pk-label-input" class="input" value="${esc(defaultPasskeyName)}" placeholder="e.g. Swapnil Dell Laptop Fingerprint" style="width:100%;">
              </div>
              <div>
                <label class="mono" style="font-size:11px; color:var(--accent); display:block; margin-bottom:4px;">Authenticator Type</label>
                <select id="pk-attach-select" class="select" style="width:100%;">
                  <option value="platform">Laptop / Phone Built-in Sensor (Windows Hello / Touch ID)</option>
                  <option value="">Any Device (Phone QR Cross-Device / USB Security Key)</option>
                </select>
              </div>
              <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button type="button" class="btn btn-green" id="pk-register-btn" ${ctx.rpSupported ? '' : 'disabled'}>+ Register This Device Fingerprint</button>
                <button type="button" class="btn btn-ghost" id="pk-test-btn" ${passkeys.length ? '' : 'disabled'}>🧪 Test Biometric Prompt</button>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">📍 Live IP, Exact City &amp; Device Accuracy</h3>
              <button type="button" class="btn btn-ghost" id="ctx-refresh-geo-btn" style="padding:4px 9px; font-size:11px;">↻ Refresh IP Consensus</button>
            </div>
            <div style="display:grid; gap:9px; font-size:13px;">
              <div class="vault-switch-row">
                <span style="color:var(--text-muted);">Detected Public IP</span>
                <span class="mono" style="color:var(--accent);">${esc(ctx.ip || 'unknown')}</span>
              </div>
              <div class="vault-switch-row">
                <div>
                  <div style="color:var(--text-muted);">Network IP Consensus</div>
                  <div style="font-size:11px; color:var(--text-dim);">${esc(netGeo.isp || 'Unknown ISP')}${netGeo.asn ? ` (${esc(netGeo.asn)})` : ''} • ${esc(netGeo.confidence || 'Local/N/A')}</div>
                  ${netGeo.alternateCities && netGeo.alternateCities.length ? `<div style="font-size:10.5px; color:#fcd34d;">Alternate ISP hubs seen: ${esc(netGeo.alternateCities.join(', '))}</div>` : ''}
                </div>
                <span class="mono" id="ctx-net-geo-label" style="text-align:right;">${esc(netGeo.label || 'Unknown')}</span>
              </div>
              <div class="vault-switch-row">
                <div>
                  <div style="color:var(--text-muted);">Verified Device City (GPS/Wi-Fi)</div>
                  <div style="font-size:11px; color:var(--text-dim);">Prevents ISP routing mismatches (e.g. Mumbai vs Pune)</div>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <span class="mono" id="ctx-verified-geo-label" style="color:#6ee7b7;">${esc(ctx.verifiedLocationLabel || 'Not verified yet')}</span>
                  <button type="button" class="btn" id="ctx-verify-city-btn" style="padding:4px 9px; font-size:11px;">📍 Verify City</button>
                </div>
              </div>
              <div class="vault-switch-row">
                <span style="color:var(--text-muted);">Device &amp; OS (Client Hints)</span>
                <span class="mono" id="ctx-device-label" style="font-size:11.5px; text-align:right;">${esc(dev.summary || `${suggestedOs} • ${dev.browser || ''}`)}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h3 class="panel-title">🗝️ Authorized Biometric Devices (${passkeys.length})</h3>
            <span class="mono" style="font-size:11px; color:var(--text-muted);">Sign counter replay/cloning protection active</span>
          </div>
          ${passkeys.length ? `
            <div class="passkey-grid">
              ${passkeys.map(pk => {
                const ico = pk.deviceKind === 'mobile' ? '📱' : (pk.deviceKind === 'security-key' ? '🔑' : (pk.deviceKind === 'tablet' ? '📲' : '💻'));
                return `
                  <div class="passkey-card">
                    <div class="passkey-card-head">
                      <div style="display:flex; gap:10px; align-items:center; min-width:0;">
                        <div class="passkey-icon">${ico}</div>
                        <div style="min-width:0;">
                          <div style="font-weight:700; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(pk.label)}</div>
                          <div class="mono" style="font-size:10.5px; color:var(--text-muted);">${esc(pk.os || 'Device')} • ${esc(pk.browser || 'WebAuthn')}</div>
                        </div>
                      </div>
                      <span class="badge ${pk.rpId === ctx.rpId ? 'badge-green' : 'badge-amber'}">${esc(pk.rpId)}</span>
                    </div>
                    <div class="mono" style="font-size:11px; color:var(--text-muted);">
                      ID: ${esc(pk.credentialIdMasked)} • Counter: #${pk.counter} • ${pk.backedUp ? 'Synced Passkey' : 'Hardware-Bound'}
                    </div>
                    <div style="font-size:11.5px; color:var(--text-muted);">
                      Last used: <span class="mono" style="color:#cbd5e1;">${pk.lastUsedAt ? fmtDateIst(pk.lastUsedAt) : 'Never'}</span>
                      ${pk.lastUsedLocation ? ` • ${esc(pk.lastUsedLocation)}` : ''}
                    </div>
                    <div style="display:flex; gap:8px; margin-top:4px;">
                      <button type="button" class="btn btn-ghost pk-rename-btn" data-id="${esc(pk.id)}" data-label="${esc(pk.label)}" style="padding:4px 10px; font-size:11px;">✏️ Rename</button>
                      <button type="button" class="btn btn-danger pk-revoke-btn" data-id="${esc(pk.id)}" data-label="${esc(pk.label)}" style="padding:4px 10px; font-size:11px; margin-left:auto;">Revoke</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : `<div style="padding:18px; text-align:center; color:var(--text-muted);">No fingerprint passkeys registered yet. Click <strong>+ Register This Device Fingerprint</strong> above to link your laptop or phone!</div>`}
        </div>

        <div class="grid-2">
          <div class="panel">
            <div class="panel-head"><h3 class="panel-title">🛡️ Security Guard &amp; Panic Freeze</h3></div>
            <div style="display:grid; gap:10px; font-size:13px;">
              <label class="vault-switch-row">
                <span><strong>Step-Up Biometric Sudo Mode</strong><br><small style="color:var(--text-muted);">Confirm fingerprint/key for critical actions (Deploy, Ban, Passkeys)</small></span>
                <input type="checkbox" id="sec-sudo-enabled" ${prefs.sudoModeEnabled !== false ? 'checked' : ''}>
              </label>
              <div class="vault-switch-row">
                <span>Sudo Grace Window (minutes)</span>
                <select id="sec-sudo-grace" class="select">
                  ${[1, 5, 10, 15, 30].map(m => `<option value="${m}" ${Number(prefs.sudoGraceMinutes || 5) === m ? 'selected' : ''}>${m} min</option>`).join('')}
                </select>
              </div>
              <div class="vault-switch-row">
                <span>Idle Auto-Lock Curtain</span>
                <select id="sec-idle-lock" class="select">
                  <option value="0" ${Number(prefs.idleLockMinutes) === 0 ? 'selected' : ''}>Disabled</option>
                  ${[5, 10, 15, 30, 60].map(m => `<option value="${m}" ${Number(prefs.idleLockMinutes ?? 15) === m ? 'selected' : ''}>${m} min</option>`).join('')}
                </select>
              </div>
              <label class="vault-switch-row">
                <span>Auto-Prompt Fingerprint on Gate Load</span>
                <input type="checkbox" id="sec-auto-prompt" ${prefs.autoPromptPasskey ? 'checked' : ''}>
              </label>
              <button type="button" class="btn btn-green" id="sec-save-prefs-btn">💾 Save Guard Policies</button>

              <div class="panic-zone" style="margin-top:6px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                  <div>
                    <strong style="color:${prefs.panicFrozen ? '#fca5a5' : '#fff'};">${prefs.panicFrozen ? '🚨 PANIC FREEZE ACTIVE' : '🆘 Emergency Panic Freeze'}</strong>
                    <div style="font-size:11.5px; color:var(--text-muted);">Instantly disables all passkeys (Access Key-only) and kicks other sessions if a device is lost.</div>
                  </div>
                  <button type="button" class="btn ${prefs.panicFrozen ? 'btn-green' : 'btn-danger'}" id="sec-panic-btn">
                    ${prefs.panicFrozen ? '✅ Lift Panic Freeze' : '🚨 Freeze All Passkeys'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h3 class="panel-title">🤖 Telegram Diagnostics &amp; Alert Rules</h3>
              ${tgBadge}
            </div>
            <div style="font-size:11.5px; color:var(--text-muted); margin-bottom:10px;">
              Source: <span class="mono" style="color:var(--accent);">${esc((tg.source || 'none').toUpperCase())}</span>
              ${tg.lastResult && tg.lastResult.hint ? ` • ${esc(tg.lastResult.hint)}` : ''}
            </div>
            <div style="display:grid; gap:8px; margin-bottom:12px;">
              <label style="font-size:11px; color:var(--text-muted); display:grid; gap:4px;">
                <span>1. Bot Token (from <span class="mono">@BotFather</span>)</span>
                <input type="password" id="tg-bot-token-input" class="input" placeholder="${tg.hasToken ? `Token active (${tg.tokenMasked}) — leave blank to keep` : 'Paste Telegram Bot Token (e.g. 123456789:AABB...)'}" autocomplete="off">
              </label>
              <label style="font-size:11px; color:var(--text-muted); display:grid; gap:4px;">
                <span>2. Your Personal Numeric Chat ID <span style="color:#f59e0b;">(NOT @BotUsername)</span></span>
                <input type="text" id="tg-chat-id-input" class="input" value="${esc(prefs.telegramChatId || '')}" placeholder="${tg.hasChatId ? `Chat ID active (${tg.chatIdMasked})` : 'Numeric ID e.g. 987654321 — or click Auto-Detect below'}">
              </label>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn" id="tg-vault-detect-btn">🔎 Auto-Detect Chat ID</button>
                <button type="button" class="btn btn-green" id="tg-vault-save-btn">✅ Verify &amp; Save Telegram</button>
                <button type="button" class="btn btn-ghost" id="tg-vault-test-btn">🛰️ Send Test Ping</button>
                <button type="button" class="btn btn-ghost" id="tg-vault-test-guest-btn">🧭 Test Guest + Map</button>
                ${tg.hasVaultToken || tg.hasVaultChatId ? `<button type="button" class="btn btn-ghost" id="tg-vault-clear-btn">↺ Revert to .env</button>` : ''}
              </div>
              <div id="tg-detect-hint" style="font-size:11px; color:var(--text-muted);">Step: Paste Bot Token → Open your bot in Telegram &amp; press <b>Start (/start)</b> → Click <b>Auto-Detect Chat ID</b> → Click <b>Verify &amp; Save Telegram</b>.</div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; font-size:12px;">
              <label><input type="checkbox" id="tgr-guest" ${tgRules.guestVisit !== false ? 'checked' : ''}> Guest Visits + Map</label>
              <label><input type="checkbox" id="tgr-unlock" ${tgRules.adminLoginSuccess !== false ? 'checked' : ''}> Control Room Unlock</label>
              <label><input type="checkbox" id="tgr-passkey" ${tgRules.passkeyEvent !== false ? 'checked' : ''}> Passkey Add/Revoke</label>
              <label><input type="checkbox" id="tgr-signup" ${tgRules.newSignup !== false ? 'checked' : ''}> New Signups</label>
              <label><input type="checkbox" id="tgr-trap" ${tgRules.honeytokenTrigger !== false ? 'checked' : ''}> Honeytoken Traps</label>
              <label><input type="checkbox" id="tgr-err" ${tgRules.highErrorSpike !== false ? 'checked' : ''}> Error Spikes</label>
              <label><input type="checkbox" id="tgr-mem" ${tgRules.highMemory !== false ? 'checked' : ''}> High Memory</label>
              <label><input type="checkbox" id="tgr-bak" ${tgRules.dailyBackup !== false ? 'checked' : ''}> Daily Backups</label>
              <label><input type="checkbox" id="tgr-adm" ${tgRules.adminAction ? 'checked' : ''}> Admin Actions</label>
            </div>
            <button type="button" class="btn btn-ghost" id="tg-rules-save-btn" style="margin-top:10px; width:100%; justify-content:center;">Save Telegram Alert Rules</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h3 class="panel-title">🖥️ Active Control Room Sessions (${sessions.length})</h3>
            <button type="button" class="btn btn-danger" id="sess-kick-others-btn" ${sessions.length > 1 ? '' : 'disabled'}>🛑 Terminate Other Sessions</button>
          </div>
          <div class="table-wrap">
            <table class="mc-table">
              <thead><tr><th>Session</th><th>Method</th><th>IP Address</th><th>Verified / Network Location</th><th>Device &amp; OS</th><th>Last Activity</th><th>Action</th></tr></thead>
              <tbody>
                ${sessions.map(s => `
                  <tr>
                    <td class="mono" style="font-size:11.5px;">${s.isCurrent ? '<span class="badge badge-green">CURRENT</span>' : esc(s.shortId)} ${s.deskLocked ? '<span class="badge badge-amber">LOCKED</span>' : ''}</td>
                    <td>${s.authMethod === 'passkey' ? `🔑 Passkey${s.passkeyLabel ? ` (${esc(s.passkeyLabel)})` : ''}` : '🔐 Access Key'}</td>
                    <td class="mono" style="color:var(--accent); font-size:11.5px;">${esc(s.ipAddress)}</td>
                    <td style="font-size:12px;">${s.verifiedLocationLabel ? `📍 <strong>${esc(s.verifiedLocationLabel)}</strong>` : esc(s.locationLabel || 'Unknown')}</td>
                    <td style="font-size:12px;">${esc(s.deviceSummary || s.deviceType)}</td>
                    <td class="mono" style="font-size:11px;">${fmtDateIst(s.lastSeenAt)}</td>
                    <td>${s.isCurrent ? '<span style="color:var(--text-muted); font-size:11px;">This Browser</span>' : `<button type="button" class="btn btn-danger sess-kick-one-btn" data-hash="${esc(s.sessionHash)}" style="padding:3px 9px; font-size:11px;">Kick</button>`}</td>
                  </tr>
                `).join('') || '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:16px;">No active sessions tracked.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById('vault-lock-now-btn').onclick = () => lockDeskNow('manual');
      document.getElementById('vault-refresh-btn').onclick = renderSecurityVaultView;

      document.getElementById('ctx-refresh-geo-btn').onclick = async () => {
        const res = await apiJson('/api/admin/security/live-context?refresh=1');
        document.getElementById('ctx-net-geo-label').textContent = (res.networkGeo && res.networkGeo.label) || 'Unknown';
        toast('IP Geolocation consensus refreshed!');
      };

      document.getElementById('ctx-verify-city-btn').onclick = async () => {
        const coords = await getDeviceCoords(true);
        if (!coords) return toast('Location permission denied or unavailable.', false);
        const res = await apiJson('/api/admin/location/verify', {
          method: 'POST',
          headers: csrfHeaders(),
          body: JSON.stringify(Object.assign({}, coords, { clientHints: await collectClientHints() }))
        });
        if (res.verifiedGeo && res.verifiedGeo.label) {
          document.getElementById('ctx-verified-geo-label').textContent = `${res.verifiedGeo.label} (±${res.verifiedGeo.accuracyMeters || '?'}m)`;
          toast(`Exact City Verified: ${res.verifiedGeo.label}`);
        } else {
          toast('Could not reverse-geocode coordinates', false);
        }
      };

      document.getElementById('pk-register-btn').onclick = async () => {
        const btn = document.getElementById('pk-register-btn');
        const label = document.getElementById('pk-label-input').value.trim();
        const authenticatorAttachment = document.getElementById('pk-attach-select').value;
        btn.disabled = true;
        btn.textContent = '🖐️ Touch Laptop / Phone Sensor...';
        try {
          const optRes = await apiJson('/api/admin/security/passkeys/register/options', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ authenticatorAttachment })
          });
          const cred = await navigator.credentials.create({ publicKey: decodeCreationOptions(optRes.options) });
          const [clientHints, clientGeo] = await Promise.all([collectClientHints(), getDeviceCoords(false)]);
          const verRes = await apiJson('/api/admin/security/passkeys/register/verify', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ attestation: encodeAttestation(cred), label, clientHints, clientGeo })
          });
          toast(verRes.message || 'Passkey registered!');
          await refreshAdminStatus();
          renderSecurityVaultView();
        } catch (err) {
          toast(err.message || 'Passkey registration cancelled or failed', false);
          btn.disabled = false;
          btn.textContent = '+ Register This Device Fingerprint';
        }
      };

      document.getElementById('pk-test-btn').onclick = async () => {
        const ok = await promptSudoConfirmation();
        if (ok) toast('Biometric test passed!');
      };

      document.querySelectorAll('.pk-rename-btn').forEach(btn => {
        btn.onclick = async () => {
          const next = window.prompt('Enter new label for this device:', btn.dataset.label || '');
          if (!next || next.trim().length < 2) return;
          try {
            await apiJson(`/api/admin/security/passkeys/${encodeURIComponent(btn.dataset.id)}`, {
              method: 'PATCH', headers: csrfHeaders(), body: JSON.stringify({ label: next.trim() })
            });
            toast('Passkey renamed');
            renderSecurityVaultView();
          } catch (err) { toast(err.message, false); }
        };
      });

      document.querySelectorAll('.pk-revoke-btn').forEach(btn => {
        btn.onclick = async () => {
          if (!window.confirm(`Revoke passkey "${btn.dataset.label}"? That device will no longer unlock Control Room via fingerprint.`)) return;
          try {
            const r = await apiJson(`/api/admin/security/passkeys/${encodeURIComponent(btn.dataset.id)}`, {
              method: 'DELETE', headers: csrfHeaders()
            });
            toast(r.message || 'Passkey revoked');
            await refreshAdminStatus();
            renderSecurityVaultView();
          } catch (err) { toast(err.message, false); }
        };
      });

      document.getElementById('sec-save-prefs-btn').onclick = async () => {
        try {
          await apiJson('/api/admin/security/preferences', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({
              adminSecurity: {
                sudoModeEnabled: document.getElementById('sec-sudo-enabled').checked,
                sudoGraceMinutes: Number(document.getElementById('sec-sudo-grace').value || 5),
                idleLockMinutes: Number(document.getElementById('sec-idle-lock').value || 0),
                autoPromptPasskey: document.getElementById('sec-auto-prompt').checked
              }
            })
          });
          await refreshAdminStatus();
          toast('Guard policies updated!');
          renderSecurityVaultView();
        } catch (err) { toast(err.message, false); }
      };

      document.getElementById('sec-panic-btn').onclick = async () => {
        const nextFreeze = !prefs.panicFrozen;
        if (nextFreeze && !window.confirm('Activate EMERGENCY PANIC FREEZE? All fingerprint passkeys will be disabled immediately (Access Key-only) and other sessions will be kicked.')) return;
        try {
          const r = await apiJson('/api/admin/security/panic-freeze', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ freeze: nextFreeze, kickOtherSessions: true })
          });
          toast(r.message, !nextFreeze);
          await refreshAdminStatus();
          renderSecurityVaultView();
        } catch (err) { toast(err.message, false); }
      };

      document.getElementById('tg-vault-detect-btn').onclick = async () => {
        const botToken = document.getElementById('tg-bot-token-input').value.trim();
        const hintEl = document.getElementById('tg-detect-hint');
        try {
          const r = await apiJson('/api/admin/security/telegram/detect-chat', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ botToken })
          });
          if (r.chatId) {
            document.getElementById('tg-chat-id-input').value = r.chatId;
            if (hintEl) hintEl.textContent = `Detected ${r.chatId}${r.botUsername ? ` for ${r.botUsername}` : ''}. Now click Verify & Save Telegram.`;
          }
          toast(r.message || 'Chat ID detected!');
        } catch (err) {
          if (hintEl) hintEl.textContent = err.message;
          toast(err.message, false);
        }
      };

      document.getElementById('tg-vault-save-btn').onclick = async () => {
        const botToken = document.getElementById('tg-bot-token-input').value.trim();
        let chatId = document.getElementById('tg-chat-id-input').value.trim();
        const hintEl = document.getElementById('tg-detect-hint');
        try {
          if (!chatId && !tg.hasChatId && (botToken || tg.hasToken)) {
            const det = await apiJson('/api/admin/security/telegram/detect-chat', {
              method: 'POST',
              headers: csrfHeaders(),
              body: JSON.stringify({ botToken })
            });
            if (det && det.chatId) {
              chatId = det.chatId;
              document.getElementById('tg-chat-id-input').value = chatId;
            }
          }
          const r = await apiJson('/api/admin/security/telegram/config', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ botToken, chatId, testBeforeSave: true })
          });
          toast(r.message || 'Telegram verified & saved!');
          renderSecurityVaultView();
        } catch (err) {
          if (hintEl) hintEl.textContent = err.message;
          toast(err.message, false);
        }
      };

      document.getElementById('tg-vault-test-btn').onclick = async () => {
        const botToken = document.getElementById('tg-bot-token-input').value.trim();
        const chatId = document.getElementById('tg-chat-id-input').value.trim();
        try {
          const r = await apiJson('/api/admin/telegram/test', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({ botToken, chatId })
          });
          toast(r.message, r.success);
          renderSecurityVaultView();
        } catch (err) { toast(err.message, false); }
      };

      const testGuestBtn = document.getElementById('tg-vault-test-guest-btn');
      if (testGuestBtn) {
        testGuestBtn.onclick = async () => {
          const botToken = document.getElementById('tg-bot-token-input').value.trim();
          const chatId = document.getElementById('tg-chat-id-input').value.trim();
          testGuestBtn.disabled = true;
          try {
            const r = await apiJson('/api/admin/telegram/test-guest', {
              method: 'POST',
              headers: csrfHeaders(),
              body: JSON.stringify({ botToken, chatId })
            });
            toast(r.message, r.success);
          } catch (err) {
            toast(err.message, false);
          } finally {
            testGuestBtn.disabled = false;
          }
        };
      }

      const clearBtn = document.getElementById('tg-vault-clear-btn');
      if (clearBtn) {
        clearBtn.onclick = async () => {
          try {
            const r = await apiJson('/api/admin/security/telegram/config', {
              method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ clearOverride: true })
            });
            toast(r.message);
            renderSecurityVaultView();
          } catch (err) { toast(err.message, false); }
        };
      }

      document.getElementById('tg-rules-save-btn').onclick = async () => {
        try {
          await apiJson('/api/admin/security/preferences', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify({
              telegramRules: {
                guestVisit: document.getElementById('tgr-guest').checked,
                adminLoginSuccess: document.getElementById('tgr-unlock').checked,
                passkeyEvent: document.getElementById('tgr-passkey').checked,
                newSignup: document.getElementById('tgr-signup').checked,
                honeytokenTrigger: document.getElementById('tgr-trap').checked,
                highErrorSpike: document.getElementById('tgr-err').checked,
                highMemory: document.getElementById('tgr-mem').checked,
                dailyBackup: document.getElementById('tgr-bak').checked,
                adminAction: document.getElementById('tgr-adm').checked
              }
            })
          });
          toast('Telegram alert rules saved!');
        } catch (err) { toast(err.message, false); }
      };

      document.getElementById('sess-kick-others-btn').onclick = async () => {
        try {
          const r = await apiJson('/api/admin/security/sessions/revoke-others', {
            method: 'POST', headers: csrfHeaders(), body: JSON.stringify({})
          });
          toast(r.message);
          renderSecurityVaultView();
        } catch (err) { toast(err.message, false); }
      };

      document.querySelectorAll('.sess-kick-one-btn').forEach(btn => {
        btn.onclick = async () => {
          try {
            await apiJson('/api/admin/security/sessions/revoke', {
              method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ sessionHash: btn.dataset.hash })
            });
            toast('Session terminated');
            renderSecurityVaultView();
          } catch (err) { toast(err.message, false); }
        };
      });
    } catch (err) {
      stage.innerHTML = `<div class="panel"><div class="mono" style="color:var(--danger)">Failed to load Biometric Vault: ${esc(err.message)}</div></div>`;
    }
  }

  // --- 6. ACTIVE DEFENSE, HONEYTOKENS & RETENTION ---
  async function renderHoneytokensAndRetentionView() {
    const stage = document.getElementById('mc-stage');
    const [htRes, retStatus, retLogs, loginTrace] = await Promise.all([
      apiJson('/api/admin/honeytokens'),
      apiJson('/api/admin/retention/status'),
      apiJson('/api/admin/retention/traplogs?limit=40'),
      apiJson('/api/admin/security/login-attempts?limit=60').catch(() => ({ logs: [], activeLockouts: [] }))
    ]);
    const m = retStatus.metrics || {};
    const authLogs = loginTrace.logs || [];
    const activeLockouts = loginTrace.activeLockouts || [];
    const failedCount = authLogs.filter(l => l.action === 'ADMIN_LOGIN_FAILED' || l.action === 'ADMIN_LOGIN_LOCKED' || l.action === 'ADMIN_LOGIN_BLOCKED').length;

    stage.innerHTML = `
      <div class="stage-header">
        <div class="stage-title-group">
          <h2>🍯 Active Defense, Honeytokens &amp; Legal Preservation</h2>
          <p class="stage-sub">Track Control Room brute-force attempts, decoy canary tokens, trap hits, and CERT-In 180d retention</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Active Stored PDFs</div><div class="kpi-val">${m.storedPdfCount || 0}</div><div class="kpi-sub">24h Purge Policy</div></div>
        <div class="kpi-card indigo"><div class="kpi-label">Security Trap Logs</div><div class="kpi-val">${m.totalTrapLogs || 0}</div><div class="kpi-sub">180d Auto-TTL</div></div>
        <div class="kpi-card ${failedCount > 0 ? 'danger' : 'emerald'}"><div class="kpi-label">Control Room Auth Alerts</div><div class="kpi-val">${failedCount}</div><div class="kpi-sub">${activeLockouts.length} Active IP Lockout(s)</div></div>
        <div class="kpi-card emerald"><div class="kpi-label">Planted Honeytokens</div><div class="kpi-val">${(htRes.tokens || []).length}</div><div class="kpi-sub">Canary Traps</div></div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head">
          <h3 class="panel-title">🔐 Control Room Login &amp; Intrusion Trace</h3>
          <span class="badge ${activeLockouts.length ? 'badge-red' : 'badge-green'}">${activeLockouts.length ? `${activeLockouts.length} IP LOCKED (15m)` : 'No Active Lockouts'}</span>
        </div>
        ${activeLockouts.length ? `
          <div style="display:flex; flex-direction:column; gap:8px; margin-bottom:14px;">
            ${activeLockouts.map(lk => `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:10px 14px; border-radius:10px; background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.35);">
                <div class="mono" style="font-size:12px;">
                  <strong style="color:#fca5a5;">LOCKED IP: ${esc(lk.ipAddress)}</strong> • ${esc(lk.attempts)} failed attempts • Unlocks ${fmtDateIst(lk.lockedUntil)} (${Math.ceil((lk.retryAfterSeconds || 0) / 60)}m left)
                </div>
                <button class="btn btn-ghost unlock-admin-ip-btn" data-ip="${esc(lk.ipAddress)}" style="padding:5px 11px; font-size:11.5px;">Unlock IP</button>
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="table-wrap" style="max-height:300px; overflow-y:auto;">
          <table class="mc-table">
            <thead><tr><th>Time (IST)</th><th>Status</th><th>IP Address</th><th>Location &amp; ISP</th><th>Device / Browser</th><th>User-Agent</th></tr></thead>
            <tbody>
              ${authLogs.length ? authLogs.map(l => {
                const o = formatAuditOrigin(l);
                const d = l.details || {};
                const attemptTag = d.attemptCount ? ` (${d.attemptCount}/${d.maxAttempts || 5})` : '';
                return `
                  <tr>
                    <td class="mono" style="font-size:11px; white-space:nowrap;">${fmtDateIst(l.timestamp)}</td>
                    <td><span class="badge ${auditBadgeClass(l.action)}">${esc(l.action)}${esc(attemptTag)}</span></td>
                    <td class="mono" style="font-size:12px; color:var(--accent);">${esc(o.ip)}</td>
                    <td><div>${esc(o.loc || 'Unknown')}</div><div style="font-size:11px; color:var(--text-muted);">${esc(o.isp || '')}</div></td>
                    <td style="font-size:12px;">${esc(o.dev || '-')}</td>
                    <td class="mono" style="font-size:10.5px; max-width:260px; word-break:break-word; color:var(--text-muted);">${esc(o.ua || '-')}</td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:18px;">No Control Room login attempts recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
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

    document.querySelectorAll('.unlock-admin-ip-btn').forEach(b => {
      b.onclick = async () => {
        try {
          await apiJson('/api/admin/security/unlock-ip', { method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ ip: b.dataset.ip }) });
          toast(`Unlocked IP ${b.dataset.ip}`);
          renderHoneytokensAndRetentionView();
        } catch (err) { toast(err.message, false); }
      };
    });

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
          <button type="button" class="btn" id="contact-compose-btn">✉️ Compose Email</button>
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
          <td><strong>${esc(m.name)}</strong><div style="margin-top:3px;">${renderEmailPill(m.email, m.name, '', 'support')}</div></td>
          <td class="mono" style="font-size:11px;">${esc(m.clientIp)}<div style="color:var(--text-dim);">${esc((m.userAgent || '').slice(0, 36))}</div></td>
          <td style="max-width:360px; white-space:pre-wrap;">${esc(m.message)}</td>
          <td>${m.emailDelivered ? '<span class="badge badge-green">Delivered</span>' : '<span class="badge badge-cyan">Stored</span>'}</td>
          <td>
            <button type="button" class="btn btn-green contact-reply-studio" data-compose-email="${esc(m.email || '')}" data-compose-name="${esc(m.name || '')}" data-compose-preset="support" data-compose-reply-subject="${esc('Re: Your Message to PixelCraft AI Support')}" style="padding:4px 9px;">✉️ Reply</button>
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
    const contactComposeBtn = document.getElementById('contact-compose-btn');
    if (contactComposeBtn) contactComposeBtn.onclick = () => openEmailComposer({ preset: 'support' });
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
        <div class="table-wrap" style="max-height:320px; overflow-y:auto;">
          <table class="mc-table">
            <thead><tr><th>Time (IST)</th><th>Action</th><th>Target</th><th>IP &amp; Location</th><th>Summary</th></tr></thead>
            <tbody>
              ${(audit.logs || []).map(a => {
                const o = formatAuditOrigin(a);
                return `
                  <tr>
                    <td class="mono" style="font-size:11px; white-space:nowrap;">${fmtDateIst(a.timestamp)}</td>
                    <td><span class="badge ${auditBadgeClass(a.action)}">${esc(a.action)}</span></td>
                    <td class="mono" style="font-size:11.5px;">${esc(a.targetId || a.targetType)}</td>
                    <td style="font-size:11.5px;"><div class="mono" style="color:var(--accent);">${esc(o.ip)}</div><div style="color:var(--text-muted);">${esc(o.loc || '')}${o.dev ? ` • ${esc(o.dev)}` : ''}</div></td>
                    <td>${esc(a.summary)}</td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="5" style="color:var(--text-muted); padding:18px;">No audit actions recorded yet.</td></tr>'}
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

  // --- GUEST SESSIONS & IP TRACER VIEW ---
  async function renderGuestsView() {
    const stage = document.getElementById('mc-stage');
    stage.innerHTML = `<div class="panel"><div class="mono" style="color:var(--accent)">Loading Guest &amp; IP Telemetry Tracer...</div></div>`;
    try {
      const data = state.overview && state.overview.range === state.range
        ? state.overview
        : await apiJson(`/api/admin/overview?range=${state.range}`);
      state.overview = data;
      const guests = data.recentGuestActivity || [];

      stage.innerHTML = `
        <div class="stage-header" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;">
          <div class="stage-title-group">
            <h2>🛡️ Guest Sessions &amp; Privacy-Safe Geo Tracer</h2>
            <p class="stage-sub">Consent-gated guest analytics: normal guests store masked /24 (/48) subnets + approximate Geo only (30d TTL). Full IP &amp; account correlation apply strictly to Forensic Watermark / Security events.</p>
          </div>
          <button type="button" class="btn" id="guest-refresh-btn" style="white-space:nowrap;">↻ Refresh</button>
        </div>

        <div class="panel" style="margin-bottom:18px;">
          <div class="panel-head"><h3 class="panel-title">🔎 Trace Guest Session ID, Masked Subnet, or Forensic IP</h3></div>
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <input id="guest-trace-sid-in" class="input" style="flex:1; min-width:200px;" placeholder="Guest Session ID (e.g. pcs_...)">
            <input id="guest-trace-ip-in" class="input" style="flex:1; min-width:180px;" placeholder="Masked Subnet or Forensic IP (e.g. 203.0.113.0/24)">
            <button type="button" class="btn" id="guest-trace-go-btn">🔎 Run Privacy-Safe Trace</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h3 class="panel-title">Consented Guest Sessions (${guests.length} in ${esc(state.range.toUpperCase())})</h3>
            <span class="badge badge-indigo">Click any row for Geo &amp; session summary (/24 masked unless Forensic)</span>
          </div>
          <div class="table-wrap">
            <table class="mc-table">
              <thead><tr><th>Session ID</th><th>Tool</th><th>Masked Subnet / IP &amp; Location</th><th>Active Watch</th><th>Sub-Features / Forensic ID</th><th>Device</th><th>Ended (IST)</th></tr></thead>
              <tbody>
                ${guests.length ? guests.map(g => `
                  <tr class="clickable" data-trace-guest-sid="${esc(g.sessionId)}" data-trace-guest-ip="${esc(g.ipAddress || '')}">
                    <td class="mono" style="color:#fbbf24; font-size:11.5px;">${esc(g.sessionId)} <span class="badge badge-cyan" style="font-size:9px; padding:1px 6px; margin-left:4px;">🗺️ Map</span></td>
                    <td><strong>${TOOL_BY_ID[g.toolId]?.icon || '🔧'} ${esc(g.toolName)}</strong></td>
                    <td>
                      <div class="mono" style="color:var(--accent); font-size:11.5px;">${esc(g.ipAddress || 'Unknown')}${g.ipMasked ? ' <span class="badge badge-indigo" style="font-size:9px; padding:1px 5px; margin-left:4px;">MASKED</span>' : ((g.forensicIds && g.forensicIds.length) ? ' <span class="badge badge-amber" style="font-size:9px; padding:1px 5px; margin-left:4px;">FORENSIC</span>' : '')}</div>
                      ${fmtLoc(g.location) ? `<div style="font-size:11.5px; color:#e2e8f0; margin-top:2px;">📍 ${esc(fmtLoc(g.location))}</div>` : ''}
                      ${g.location?.isp ? `<div class="mono" style="font-size:10px; color:var(--text-dim);">${esc(g.location.isp)}</div>` : ''}
                    </td>
                    <td class="mono" style="color:#34d399; font-weight:700;">${fmtDur(g.activeSeconds)} <span style="color:var(--text-dim);">(${g.completions}✓)</span></td>
                    <td>
                      <div class="chip-wrap">${(g.subFeatures || []).slice(0, 3).map(f => `<span class="chip">${esc(f)}</span>`).join('') || '-'}</div>
                      ${(g.forensicIds && g.forensicIds.length) ? `<div class="mono" style="font-size:10.5px; color:#34d399; margin-top:3px;">${esc(g.forensicIds[0])}</div>` : ''}
                    </td>
                    <td class="mono" style="font-size:11px; color:var(--text-muted);">${esc(g.deviceType)} • ${esc(g.browser)}/${esc(g.os)}</td>
                    <td class="mono" style="font-size:11px;">${fmtDateIst(g.endedAt)}</td>
                  </tr>
                `).join('') : '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:26px;">No guest tool sessions recorded in this time range.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;

      const guestRefreshBtn = document.getElementById('guest-refresh-btn');
      if (guestRefreshBtn) {
        guestRefreshBtn.onclick = () => {
          state.overview = null;
          renderGuestsView();
        };
      }
      document.getElementById('guest-trace-go-btn').onclick = () => {
        const sid = document.getElementById('guest-trace-sid-in').value.trim();
        const ip = document.getElementById('guest-trace-ip-in').value.trim();
        if (!sid && !ip) return toast('Enter a Guest Session ID or IP address', false);
        openGuestTraceDrawer(sid, ip);
      };
      stage.querySelectorAll('[data-trace-guest-sid]').forEach(row => {
        row.onclick = () => openGuestTraceDrawer(row.dataset.traceGuestSid, row.dataset.traceGuestIp);
      });
    } catch (e) {
      stage.innerHTML = `<div class="panel" style="color:var(--danger);">Error loading guest tracer: ${esc(e.message)}</div>`;
    }
  }

  async function openGuestTraceDrawer(sessionId, ipAddress) {
    if (!sessionId && !ipAddress) return;
    destroyAllDrawerMaps();
    document.getElementById('dossier-backdrop').classList.add('open');
    document.getElementById('dossier-drawer').classList.add('open');
    const tabsEl = document.querySelector('#dossier-drawer .dossier-tabs');
    if (tabsEl) tabsEl.style.display = 'none';
    document.getElementById('dos-avatar').src = defaultAvatarSvg();
    document.getElementById('dos-name').textContent = 'Guest Session Trace';
    const dosEmailBtn = document.getElementById('dos-email');
    const dosEmailCta = document.getElementById('dos-email-cta');
    dosEmailBtn.textContent = `${sessionId || 'All Sessions'} • IP: ${ipAddress || 'Resolving...'}`;
    dosEmailBtn.classList.remove('clickable-email');
    dosEmailBtn.onclick = null;
    if (dosEmailCta) {
      dosEmailCta.style.display = 'none';
      dosEmailCta.onclick = null;
    }
    const badge = document.getElementById('dos-status');
    badge.className = 'badge badge-amber';
    badge.textContent = 'ANONYMOUS VISITOR';
    const body = document.getElementById('dossier-body');
    body.innerHTML = `<div class="mono" style="color:var(--accent)">Tracing guest journey, coordinates &amp; IP activity...</div>`;

    try {
      const qs = new URLSearchParams();
      if (sessionId) qs.set('sessionId', sessionId);
      if (ipAddress) qs.set('ip', ipAddress);
      const data = await apiJson(`/api/admin/guests/trace?${qs.toString()}`);
      const s = data.summary || {};
      const locText = fmtLoc(s.location);
      badge.className = s.ipMasked ? 'badge badge-indigo' : (data.forensicIds?.length ? 'badge badge-amber' : 'badge badge-amber');
      badge.textContent = s.ipMasked ? 'CONSENTED GUEST • MASKED /24' : (data.forensicIds?.length ? 'FORENSIC SECURITY TRACE' : 'ANONYMOUS VISITOR');
      document.getElementById('dos-email').textContent = `${s.sessionId || sessionId || 'IP Lookup'} • ${s.ipAddress || 'Unknown'}${locText ? ` • 📍 ${locText}` : ''}`;

      const maxToolSec = Math.max(1, ...(data.toolBreakdown || []).map(t => t.activeSeconds));
      body.innerHTML = `
        ${data.liveSession ? `<div style="padding:10px 12px; border-radius:10px; background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.35); margin-bottom:14px; font-size:12.5px;">🟢 <strong>ONLINE NOW</strong> on ${esc(data.liveSession.toolName)} (${fmtDur(data.liveSession.activeSeconds)} active)</div>` : ''}
        <div class="kpi-grid" style="grid-template-columns:1fr 1fr; margin-bottom:14px;">
          <div class="kpi-card"><div class="kpi-label">Active Watch Time</div><div class="kpi-val" style="font-size:21px;">${fmtDur(s.totalActiveSeconds || 0)}</div><div class="kpi-sub">Idle: ${fmtDur(s.totalIdleSeconds || 0)}</div></div>
          <div class="kpi-card indigo"><div class="kpi-label">Tools / Events</div><div class="kpi-val" style="font-size:21px;">${s.toolsVisitedCount || 0} / ${s.totalEvents || 0}</div><div class="kpi-sub">${s.completions || 0} Runs • ${s.downloads || 0} DL • ${s.errors || 0} Err</div></div>
        </div>

        <div id="dos-guest-map-host"></div>

        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">🌐 Location, Network &amp; Device Fingerprint</h3></div>
          <div class="mono" style="font-size:11.5px; display:grid; gap:6px;">
            <div><span style="color:var(--text-muted)">📍 Location:</span> <strong style="color:#34d399;">${esc(locText || 'Unknown Location')}</strong></div>
            <div><span style="color:var(--text-muted)">🏙️ City / State / Country:</span> ${esc(s.location?.city || '-')} / ${esc(s.location?.region || '-')} / ${esc(s.location?.country || '-')}</div>
            ${s.location?.isp ? `<div><span style="color:var(--text-muted)">🏢 ISP / Network:</span> ${esc(s.location.isp)}</div>` : ''}
            <div><span style="color:var(--text-muted)">Guest Session ID:</span> ${esc(s.sessionId || '-')}</div>
            <div><span style="color:var(--text-muted)">IP Address:</span> <strong style="color:var(--accent);">${esc(s.ipAddress || 'Not captured')}</strong> ${s.ipMasked ? '<span class="badge badge-indigo" style="font-size:9px; margin-left:4px;">MASKED SUBNET</span>' : (data.forensicIds?.length ? '<span class="badge badge-amber" style="font-size:9px; margin-left:4px;">FORENSIC FULL IP</span>' : '')}</div>
            <div><span style="color:var(--text-muted)">First / Last Seen:</span> ${fmtDateIst(s.firstSeen)} → ${fmtDateIst(s.lastSeen)}</div>
            <div><span style="color:var(--text-muted)">Device / Browser / OS:</span> ${esc(s.deviceType)} • ${esc(s.browser)} / ${esc(s.os)} ${s.viewport ? `(${esc(s.viewport)})` : ''}</div>
            ${s.sourceBlog ? `<div><span style="color:var(--text-muted)">Blog Referral:</span> ${esc(s.sourceBlog)}</div>` : ''}
          </div>
          ${s.correlationRestricted ? `
            <div style="margin-top:10px; padding:8px 10px; border-radius:8px; background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.25); font-size:11px; color:#6ee7b7;">
              🛡️ <strong>Privacy-Safe Mode Active:</strong> Only consent-gated /24 (/48) masked subnet &amp; approximate Geo retained (30d TTL). Same-IP account cross-linking is restricted strictly to Forensic / Security incidents.
            </div>
          ` : ''}
          ${(data.forensicIds && data.forensicIds.length) ? `
            <div style="margin-top:10px; padding-top:8px; border-top:1px solid var(--border);">
              <div class="mono" style="font-size:10.5px; color:var(--text-muted); margin-bottom:4px;">GENERATED FORENSIC IDs:</div>
              <div class="chip-wrap">${data.forensicIds.map(fid => `<span class="badge badge-green">${esc(fid)}</span>`).join('')}</div>
            </div>
          ` : ''}
        </div>

        ${(data.sameIpUsers && data.sameIpUsers.length) ? `
          <div class="panel" style="margin-bottom:14px; border-color:rgba(0,242,254,0.35);">
            <div class="panel-head"><h3 class="panel-title">🔗 Signed-In Accounts Seen on Same IP (Forensic Security Match)</h3></div>
            ${data.sameIpUsers.map(u => `
              <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12px;">
                <div>
                  <strong style="color:#fff;">${esc(u.name)}</strong>
                  <div class="mono" style="font-size:11px; color:var(--accent);">${esc(u.email)}</div>
                  <div class="mono" style="font-size:10.5px; color:var(--text-dim);">Last Active: ${fmtDateIst(u.lastActiveAt || u.lastLogin)}</div>
                </div>
                <button type="button" class="btn btn-ghost guest-open-user-btn" data-uid="${esc(u._id)}">Open User 360° →</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">⏱️ Tools Used in This Trace</h3></div>
          ${(data.toolBreakdown || []).length ? data.toolBreakdown.map(t => `
            <div class="bar-row">
              <div class="bar-meta"><span>${TOOL_BY_ID[t.toolId]?.icon || '🔧'} ${esc(t.toolName)} (${t.completions}✓ / ${t.downloads} DL)</span><span class="mono" style="color:var(--accent)">${fmtDur(t.activeSeconds)}</span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.round((t.activeSeconds / maxToolSec) * 100)}%"></div></div>
            </div>
          `).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No tool runs captured.</div>'}
        </div>

        ${(data.sameIpSessions && data.sameIpSessions.length) ? `
          <div class="panel" style="margin-bottom:14px;">
            <div class="panel-head"><h3 class="panel-title">🕸️ Other Sessions from Same IP (${data.sameIpSessions.length})</h3></div>
            ${data.sameIpSessions.slice(0, 8).map(os => `
              <div class="clickable guest-jump-sid-btn" data-sid="${esc(os.sessionId)}" data-ip="${esc(os.ipAddress || s.ipAddress || '')}" style="cursor:pointer; display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid rgba(148,163,184,0.08); font-size:12px;">
                <span><strong style="color:#fbbf24;">${esc(os.toolName)}</strong> <span class="mono" style="font-size:10.5px; color:var(--text-dim);">(${esc(os.sessionId.slice(0, 14))})</span></span>
                <span class="mono" style="color:var(--accent);">${fmtDur(os.activeSeconds)}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">📜 Event Timeline (Latest 100)</h3></div>
          ${(data.timeline || []).length ? data.timeline.map(ev => `
            <div style="padding:7px 8px; border-radius:8px; background:rgba(4,9,20,0.6); border:1px solid var(--border); margin-bottom:6px; font-size:11.5px;">
              <div style="display:flex; justify-content:space-between;">
                <strong style="color:var(--accent);">${esc(ev.toolName)} • ${esc(ev.eventType)}</strong>
                <span class="mono" style="color:var(--text-muted);">${fmtDateIst(ev.timestamp)}</span>
              </div>
              <div class="mono" style="font-size:10.5px; color:var(--text-dim); margin-top:2px;">
                ${ev.subFeature ? `Feature: ${esc(ev.subFeature)} • ` : ''}${ev.forensicId ? `ID: ${esc(ev.forensicId)} • ` : ''}${ev.activeDeltaSeconds ? `+${ev.activeDeltaSeconds}s active` : ''}
              </div>
            </div>
          `).join('') : '<div style="color:var(--text-muted); font-size:12px;">No events logged.</div>'}
        </div>
      `;

      const guestMapHost = document.getElementById('dos-guest-map-host');
      if (guestMapHost) {
        const primaryLoc = Object.assign({}, s.location || {}, {
          ipAddress: s.ipAddress || '',
          ipMasked: Boolean(s.ipMasked),
          timestamp: s.lastSeen || s.firstSeen || null,
          deviceSummary: `${s.deviceType || 'desktop'} • ${s.browser || 'Unknown'} / ${s.os || 'Unknown'}`,
          title: 'Guest Session Origin'
        });
        const extraMarkers = Array.isArray(data.geoPoints) ? data.geoPoints.map((gp, idx) => Object.assign({}, gp, {
          ipAddress: s.ipAddress || '',
          ipMasked: Boolean(s.ipMasked),
          badgeText: idx === 0 ? 'Origin' : (gp.toolName || 'Hop')
        })) : [];
        mountLocationMap(guestMapHost, {
          title: `Guest Location — ${s.sessionId || s.ipAddress || 'Anonymous'}`,
          subtitle: `${locText || 'Unknown Location'} • ${s.ipAddress || 'IP masked'}`,
          contextKind: 'guest',
          primary: primaryLoc,
          markers: extraMarkers
        }, { hostId: 'dos-guest-map-host' });
      }

      body.querySelectorAll('.guest-open-user-btn').forEach(btn => {
        btn.onclick = () => openUserDossier(btn.dataset.uid);
      });
      body.querySelectorAll('.guest-jump-sid-btn').forEach(el => {
        el.onclick = () => openGuestTraceDrawer(el.dataset.sid, el.dataset.ip);
      });
    } catch (err) {
      body.innerHTML = `<div style="color:var(--danger);">${esc(err.message)}</div>`;
    }
  }

  // --- RIGHT SLIDE-OVER USER 360° DOSSIER DRAWER ---
  async function openUserDossier(userId) {
    if (!userId) return;
    state.currentDossierUserId = userId;
    document.getElementById('dossier-backdrop').classList.add('open');
    document.getElementById('dossier-drawer').classList.add('open');
    const tabsEl = document.querySelector('#dossier-drawer .dossier-tabs');
    if (tabsEl) tabsEl.style.display = 'flex';
    document.getElementById('dossier-body').innerHTML = `<div class="mono" style="color:var(--accent)">Loading 360° Dossier...</div>`;

    try {
      const d = await apiJson(`/api/admin/users/${encodeURIComponent(userId)}/dossier`);
      state.currentDossierData = d;
      const u = d.user;
      document.getElementById('dos-avatar').src = u.avatar || defaultAvatarSvg();
      document.getElementById('dos-name').textContent = u.name || 'User';
      const dosEmailEl = document.getElementById('dos-email');
      const dosEmailCta = document.getElementById('dos-email-cta');
      dosEmailEl.textContent = u.email || '';
      if (u.email && u.email.includes('@')) {
        dosEmailEl.classList.add('clickable-email');
        const launchUserMailer = () => openEmailComposer({ to: u.email, name: u.name || '', userId: u._id || '', preset: 'welcome' });
        dosEmailEl.onclick = launchUserMailer;
        if (dosEmailCta) {
          dosEmailCta.style.display = 'inline-flex';
          dosEmailCta.onclick = launchUserMailer;
        }
      } else {
        dosEmailEl.classList.remove('clickable-email');
        dosEmailEl.onclick = null;
        if (dosEmailCta) dosEmailCta.style.display = 'none';
      }
      const badge = document.getElementById('dos-status');
      badge.className = `badge ${u.isBanned ? 'badge-red' : 'badge-green'}`;
      badge.textContent = `${u.isBanned ? 'BANNED' : 'ACTIVE'} • POWER ${d.powerScore}/100`;

      renderDossierTab('overview');
    } catch (err) {
      document.getElementById('dossier-body').innerHTML = `<div style="color:var(--danger)">${esc(err.message)}</div>`;
    }
  }

  function closeUserDossier() {
    destroyAllDrawerMaps();
    document.getElementById('dossier-backdrop').classList.remove('open');
    document.getElementById('dossier-drawer').classList.remove('open');
  }

  function renderDossierTab(tabName) {
    document.querySelectorAll('.dossier-tab').forEach(b => b.classList.toggle('active', b.dataset.dtab === tabName));
    destroyAllDrawerMaps();
    const d = state.currentDossierData;
    if (!d) return;
    const u = d.user;
    const body = document.getElementById('dossier-body');

    if (tabName === 'overview') {
      const maxToolSec = Math.max(1, ...(d.toolBreakdown || []).map(t => t.activeSeconds));
      const signInLoc = d.lastLoginLocation || d.lastLocation || null;
      body.innerHTML = `
        ${d.liveSession ? `<div style="padding:10px 12px; border-radius:10px; background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.35); margin-bottom:14px; font-size:12.5px;">🟢 <strong>ONLINE NOW</strong> on ${esc(d.liveSession.toolName)} (${fmtDur(d.liveSession.activeSeconds)} active)</div>` : ''}
        <div class="kpi-grid" style="grid-template-columns:1fr 1fr; margin-bottom:14px;">
          <div class="kpi-card"><div class="kpi-label">Active Watch Time</div><div class="kpi-val" style="font-size:21px;">${fmtDur(u.activeTimeSpentSeconds || 0)}</div><div class="kpi-sub">Total: ${fmtDur(u.totalTimeSpentSeconds || 0)}</div></div>
          <div class="kpi-card indigo"><div class="kpi-label">Logins / Logouts</div><div class="kpi-val" style="font-size:21px;">${u.loginCount || 1} / ${u.logoutCount || 0}</div><div class="kpi-sub">Tools Run: ${u.toolsUsedCount || 0}</div></div>
        </div>
        <div id="dos-user-map-host"></div>
        <div class="panel" style="margin-bottom:14px;">
          <div class="panel-head"><h3 class="panel-title">Stored Google Profile</h3></div>
          <div class="mono" style="font-size:11.5px; display:grid; gap:6px;">
            <div><span style="color:var(--text-muted)">Google ID:</span> ${esc(u.googleId)}</div>
            <div><span style="color:var(--text-muted)">Created:</span> ${fmtDateIst(u.createdAt)}</div>
            <div><span style="color:var(--text-muted)">Last Login:</span> ${fmtDateIst(u.lastLogin)}</div>
            <div><span style="color:var(--text-muted)">Last Known IP:</span> <strong style="color:#f8fafc;">${esc(u.lastIp || 'Not recorded')}</strong></div>
            ${fmtLoc(signInLoc) ? `<div><span style="color:var(--text-muted)">📍 Sign-In Location:</span> <strong style="color:#34d399;">${esc(fmtLoc(signInLoc))}</strong>${signInLoc?.isp ? ` (${esc(signInLoc.isp)})` : ''}</div>` : ''}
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
      const userMapHost = document.getElementById('dos-user-map-host');
      if (userMapHost) {
        const loginMarkers = [];
        const seenM = new Set();
        const addM = (locObj, meta = {}) => {
          if (!locObj || locObj.isPrivate) return;
          const mLat = toFiniteCoord(locObj.lat, -90, 90);
          const mLon = toFiniteCoord(locObj.lon, -180, 180);
          if (mLat === null || mLon === null) return;
          const k = `${mLat.toFixed(2)},${mLon.toFixed(2)}`;
          if (seenM.has(k)) return;
          seenM.add(k);
          loginMarkers.push(Object.assign({}, locObj, { lat: mLat, lon: mLon }, meta));
        };
        if (signInLoc) {
          addM(signInLoc, {
            ipAddress: u.lastLoginIp || u.lastIp || '',
            timestamp: u.lastLogin || u.lastActiveAt || null,
            deviceSummary: `${u.lastDeviceSummary?.deviceType || 'desktop'} • ${u.lastDeviceSummary?.browser || '-'} / ${u.lastDeviceSummary?.os || '-'}`,
            badgeText: 'Latest Sign-In',
            title: `${u.name || 'User'} — Sign-In Location`
          });
        }
        (d.loginLocations || []).forEach((lh, i) => {
          addM(lh, {
            ipAddress: lh.ip || '',
            timestamp: lh.loginAt || null,
            deviceSummary: `${lh.deviceType || 'desktop'} • ${lh.browser || '-'} / ${lh.os || '-'}`,
            badgeText: i === 0 ? 'Sign-In' : 'History',
            title: `${u.name || 'User'} — Sign-In #${i + 1}`
          });
        });

        mountLocationMap(userMapHost, {
          title: `${u.name || 'User'} — Exact Sign-In Location`,
          subtitle: `${fmtLoc(signInLoc) || 'Location Unknown'} • ${u.email || u.lastIp || ''}`,
          contextKind: 'user',
          primary: Object.assign({}, signInLoc || {}, {
            ipAddress: u.lastLoginIp || u.lastIp || '',
            timestamp: u.lastLogin || u.lastActiveAt || null,
            deviceSummary: `${u.lastDeviceSummary?.deviceType || 'desktop'} • ${u.lastDeviceSummary?.browser || '-'} / ${u.lastDeviceSummary?.os || '-'}`,
            title: `${u.name || 'User'} — Sign-In Location`
          }),
          markers: loginMarkers
        }, { hostId: 'dos-user-map-host' });
      }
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
      const sessList = d.recentSessions || [];
      body.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h3 class="panel-title">📜 Complete Session History (${sessList.length})</h3></div>
          ${sessList.length ? sessList.map((s, idx) => {
            const hasSessCoords = s.location && !s.location.isPrivate && toFiniteCoord(s.location.lat, -90, 90) !== null && toFiniteCoord(s.location.lon, -180, 180) !== null;
            return `
            <div style="padding:10px; border-radius:9px; background:rgba(4,9,20,0.6); border:1px solid var(--border); margin-bottom:8px; font-size:12px;">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <strong style="color:var(--accent);">${esc(s.toolName)}</strong>
                <div style="display:flex; align-items:center; gap:6px;">
                  ${hasSessCoords ? `<button type="button" class="cr-map-mode-btn dos-sess-map-btn" data-sess-idx="${idx}" style="padding:2px 7px; font-size:10px;">🗺️ Map</button>` : ''}
                  <span class="mono" style="color:#34d399;">${fmtDur(s.activeSeconds ?? s.durationSeconds ?? 0)}</span>
                </div>
              </div>
              <div class="mono" style="color:var(--text-muted); font-size:11px; margin-top:3px;">${fmtDateIst(s.endedAt || s.usedAt)} • ${esc(s.deviceType || 'desktop')} ${esc(s.browser || '')}${s.ipAddress ? ` • IP: ${esc(s.ipAddress)}` : ''}${fmtLoc(s.location) ? ` • 📍 ${esc(fmtLoc(s.location))}` : ''}</div>
              ${((s.forensicIds && s.forensicIds.length) || s.forensicId) ? `<div class="mono" style="color:var(--accent); font-size:10.5px; margin-top:3px;">Forensic ID: ${esc((s.forensicIds && s.forensicIds.join(', ')) || s.forensicId)}</div>` : ''}
              ${(s.subFeatures && s.subFeatures.length) ? `<div class="chip-wrap" style="margin-top:6px;">${s.subFeatures.map(f => `<span class="chip">${esc(f)}</span>`).join('')}</div>` : ''}
            </div>`;
          }).join('') : '<div style="color:var(--text-muted); font-size:12.5px;">No session logs recorded yet.</div>'}
        </div>
      `;
      body.querySelectorAll('.dos-sess-map-btn').forEach(btn => {
        btn.onclick = () => {
          const s = sessList[Number(btn.dataset.sessIdx)];
          if (!s || !s.location) return;
          openExpandedMapModal({
            title: `${u.name || 'User'} — ${s.toolName || 'Session'} Location`,
            subtitle: `${fmtLoc(s.location) || s.ipAddress || ''} • ${fmtDateIst(s.endedAt || s.usedAt)}`,
            contextKind: 'user',
            primary: Object.assign({}, s.location, {
              ipAddress: s.ipAddress || '',
              timestamp: s.endedAt || s.usedAt,
              deviceSummary: `${s.deviceType || 'desktop'} • ${s.browser || ''} / ${s.os || ''}`,
              title: `${s.toolName || 'Session'} Location`
            })
          });
        };
      });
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
            <button class="btn" id="dos-email-btn" style="justify-content:center;">✉️ Send Branded Custom Email</button>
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


      const dosEmailAction = document.getElementById('dos-email-btn');
      if (dosEmailAction) {
        dosEmailAction.onclick = () => openEmailComposer({ to: u.email || '', name: u.name || '', userId: u._id || '', preset: 'welcome' });
      }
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
      { label: '🌍 Open 3D Live Earth Command Globe', action: () => openHubModule(HUB_MODULES[0]) },
      { label: '🔐 Biometric Vault, Passkeys & Telegram', action: () => switchView('security') },
      { label: '🔒 Lock Control Room Desk Now', action: () => lockDeskNow('manual') },
      { label: '✉️ Open Branded Email Studio', action: () => openEmailComposer({ preset: 'welcome' }) },
      { label: '🌐 Overview & Heatmaps', action: () => switchView('overview') },
      { label: '🟢 Live Active Radar & SSE Stream', action: () => switchView('live') },
      { label: '👥 User Intelligence Directory', action: () => switchView('users') },
      { label: '🕵️ Guest Sessions & IP Tracer', action: () => switchView('guests') },
      { label: '🔁 Returning Visitors & Total Monitor', action: () => switchView('returning') },
      { label: '🌍 World & City Ranking Hub (195 Countries)', action: () => switchView('georanking') },
      { label: '📊 Automated PDF Analytics Reports Hub (Daily/7d/Monthly)', action: () => switchView('reports') },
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
        if (u.email && u.email.includes('@')) {
          list.push({ title: `✉️ Email ${u.name} <${u.email}>`, tag: 'EMAIL', run: () => openEmailComposer({ to: u.email, name: u.name, userId: u._id, preset: 'welcome' }) });
        }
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

  // --- Branded Email Studio Modal Controller ---
  const ES_DRAFT_KEY = 'px_cr_email_studio_draft_v2';
  let esPreviewTimer = null;
  let esActiveTheme = 'obsidian-cyan';
  let esLastRenderedHtml = '';
  let esLastRenderedText = '';
  let esActiveUserContext = { lastTool: '', toolsUsed: 0 };

  function getEmailPresetContent(preset, firstName) {
    const tokenName = firstName ? '{{firstName}}' : 'Creator';
    const who = `Hi ${tokenName},`;
    if (preset === 'spotlight') {
      return {
        theme: 'royal-violet',
        badgeText: 'FEATURE SPOTLIGHT',
        subject: 'Unlock Faster Image, PDF, QR & Security Workflows on PixelCraft AI',
        greeting: who,
        calloutText: 'No sign-up barriers — launch all 16 browser & server tools anytime.',
        toolBundle: 'ai-qr',
        message: `Thanks for staying connected with PixelCraft AI! Here are high-impact utilities in our workspace built for rapid daily tasks:\n\nWorkflow highlights ready right now:\n- Compress exam & web photos precisely toward 20KB–200KB targets\n- Verify suspicious links, SMS forwards & QR codes safely with Phishing Link Scanner\n- Generate accurate SRT/VTT captions or merge scanned images into clean PDFs\n\nEvery tool focuses on clean execution across desktop and mobile.`,
        ctaLabel: 'Open PixelCraft AI Tools ->',
        ctaUrl: 'https://pixelcraftaitools.com/#tools',
        includeToolsShowcase: true
      };
    }
    if (preset === 'support') {
      return {
        theme: 'inverted-light',
        badgeText: 'DIRECT ADMIN REPLY',
        subject: 'Re: Your Message to PixelCraft AI Support',
        greeting: who,
        calloutText: '',
        toolBundle: 'popular',
        message: `Thank you for reaching out to PixelCraft AI! We reviewed your note and are happy to help.\n\nHelpful pointers:\n- You can launch any of our 16 image, PDF, QR, or security tools immediately with zero setup\n- Reply directly to this email if you need guidance on a file format or size limit\n\nWe appreciate having you in the PixelCraft AI community!`,
        ctaLabel: 'Explore All 16 Free Tools ->',
        ctaUrl: 'https://pixelcraftaitools.com/#tools',
        includeToolsShowcase: false
      };
    }
    if (preset === 'blank') {
      return {
        theme: 'obsidian-cyan',
        badgeText: 'DIRECT MESSAGE',
        subject: 'A Quick Note from PixelCraft AI',
        greeting: who,
        calloutText: '',
        toolBundle: 'popular',
        message: '',
        ctaLabel: 'Explore All 16 Free Tools ->',
        ctaUrl: 'https://pixelcraftaitools.com/#tools',
        includeToolsShowcase: true
      };
    }
    return {
      theme: 'emerald-aurora',
      badgeText: 'THANKS FOR CHOOSING US',
      subject: 'Thanks for Choosing PixelCraft AI — Explore Your Workspace',
      greeting: who,
      calloutText: '16 specialized image, PDF, QR, AI & security utilities — fast and clutter-free.',
      toolBundle: 'popular',
      message: `Thank you for signing in and choosing PixelCraft AI! Your creative & security toolkit is ready whenever you need fast, reliable results.\n\nWhat you can explore immediately:\n- Compress photos toward exact 20KB–200KB exam, visa & web portal targets\n- Resize passport and application documents cleanly across 25 smart presets\n- Inspect suspicious URLs and QR codes safely before clicking\n- Convert formats, generate custom QR studios, or transcribe audio/video cleanly\n\nTap below anytime to launch the full workspace across desktop or mobile.`,
      ctaLabel: 'Explore PixelCraft AI Tools ->',
      ctaUrl: 'https://pixelcraftaitools.com/#tools',
      includeToolsShowcase: true
    };
  }

  function populateKnownEmailsDatalist() {
    const dl = document.getElementById('es-known-emails');
    if (!dl) return;
    const seen = new Set();
    const opts = [];
    (state.users || []).forEach(u => {
      if (u.email && !seen.has(u.email)) {
        seen.add(u.email);
        opts.push(`<option value="${esc(u.email)}">${esc(u.name || '')}</option>`);
      }
    });
    dl.innerHTML = opts.join('');
  }

  function lookupUserEmailMeta(email, userId) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const match = (state.users || []).find(u =>
      (userId && String(u._id) === String(userId)) ||
      (cleanEmail && String(u.email || '').trim().toLowerCase() === cleanEmail)
    );
    return {
      name: match?.name || '',
      lastTool: match?.lastToolUsed || '',
      toolsUsed: match?.toolsUsedCount || 0
    };
  }

  function collectEmailStudioPayload() {
    return {
      to: document.getElementById('es-to').value.trim(),
      recipientName: document.getElementById('es-name').value.trim(),
      subject: document.getElementById('es-subject').value.trim(),
      badgeText: document.getElementById('es-badge').value.trim(),
      greeting: document.getElementById('es-greeting').value.trim(),
      calloutText: document.getElementById('es-callout')?.value.trim() || '',
      message: document.getElementById('es-message').value,
      ctaLabel: document.getElementById('es-cta-label').value.trim(),
      ctaUrl: document.getElementById('es-cta-url').value.trim(),
      toolBundle: document.getElementById('es-tool-pack')?.value || 'popular',
      senderName: document.getElementById('es-sender-name')?.value.trim() || '',
      senderRole: document.getElementById('es-sender-role')?.value.trim() || '',
      lastTool: esActiveUserContext.lastTool || '',
      toolsUsed: esActiveUserContext.toolsUsed || 0,
      templateTheme: esActiveTheme,
      includeToolsShowcase: document.getElementById('es-show-tools').checked
    };
  }

  function setActiveEmailTheme(themeId) {
    esActiveTheme = themeId || 'obsidian-cyan';
    document.querySelectorAll('[data-es-theme]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.esTheme === esActiveTheme);
    });
  }

  function saveDraftToLocal(payload) {
    try {
      localStorage.setItem(ES_DRAFT_KEY, JSON.stringify({
        subject: payload.subject,
        badgeText: payload.badgeText,
        greeting: payload.greeting,
        calloutText: payload.calloutText,
        message: payload.message,
        ctaLabel: payload.ctaLabel,
        ctaUrl: payload.ctaUrl,
        toolBundle: payload.toolBundle,
        senderName: payload.senderName,
        senderRole: payload.senderRole,
        templateTheme: payload.templateTheme,
        includeToolsShowcase: payload.includeToolsShowcase
      }));
    } catch (_) {}
  }

  function switchEmailStudioTab(tabName) {
    const modal = document.getElementById('email-studio-modal');
    if (!modal) return;
    modal.classList.remove('mob-tab-preview', 'mob-tab-history', 'show-history');
    document.querySelectorAll('[data-es-mob-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.esMobTab === tabName);
    });
    if (tabName === 'preview') {
      modal.classList.add('mob-tab-preview');
      refreshEmailStudioPreviewNow();
    } else if (tabName === 'history') {
      modal.classList.add('mob-tab-history', 'show-history');
      loadEmailStudioHistory();
    }
  }

  function insertTextAtMessageCursor(snippet) {
    const ta = document.getElementById('es-message');
    if (!ta) return;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    const nextVal = ta.value.slice(0, start) + snippet + ta.value.slice(end);
    ta.value = nextVal;
    const pos = start + snippet.length;
    ta.focus();
    ta.setSelectionRange(pos, pos);
    scheduleEmailStudioPreview();
  }

  function applyEmailPreset(preset) {
    const rawName = (document.getElementById('es-name').value || '').trim();
    const firstName = rawName ? rawName.split(/\s+/)[0] : '';
    const data = getEmailPresetContent(preset, firstName);
    document.querySelectorAll('[data-es-preset]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.esPreset === preset);
    });
    setActiveEmailTheme(data.theme);
    document.getElementById('es-badge').value = data.badgeText;
    document.getElementById('es-subject').value = data.subject;
    document.getElementById('es-greeting').value = data.greeting;
    if (document.getElementById('es-callout')) document.getElementById('es-callout').value = data.calloutText || '';
    if (document.getElementById('es-tool-pack')) document.getElementById('es-tool-pack').value = data.toolBundle || 'popular';
    document.getElementById('es-message').value = data.message;
    document.getElementById('es-cta-label').value = data.ctaLabel;
    document.getElementById('es-cta-url').value = data.ctaUrl;
    document.getElementById('es-show-tools').checked = data.includeToolsShowcase;
    scheduleEmailStudioPreview();
  }

  async function loadEmailStudioHistory() {
    const listEl = document.getElementById('es-history-list');
    if (!listEl) return;
    listEl.innerHTML = `<div class="mono" style="font-size:12px; color:var(--accent);">Fetching sent email history...</div>`;
    try {
      const res = await apiJson('/api/admin/email/history?limit=25');
      const items = res.history || [];
      if (items.length === 0) {
        listEl.innerHTML = `<div class="panel" style="color:var(--text-muted); font-size:12.5px;">No branded emails sent from Control Room yet. Once you send an email, it appears here for audit and 1-click reuse.</div>`;
        return;
      }
      listEl.innerHTML = items.map((item, idx) => {
        const d = item.details || {};
        const ok = item.action === 'SEND_ADMIN_EMAIL' || d.delivered;
        return `
          <div class="es-history-card">
            <div style="min-width:0; flex:1;">
              <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-bottom:4px;">
                <span class="badge ${ok ? 'badge-green' : 'badge-red'}">${ok ? 'DELIVERED' : 'FAILED'}</span>
                <span class="badge badge-cyan">${esc(d.theme || 'obsidian-cyan')}</span>
                <span class="mono" style="font-size:11px; color:var(--text-dim);">${fmtDateIst(item.timestamp)}</span>
              </div>
              <div style="font-size:13px; font-weight:700; color:#fff;">${esc(d.subject || item.summary)}</div>
              <div class="mono" style="font-size:11.5px; color:var(--accent); margin-top:2px;">To: ${esc(item.targetId)}${d.recipientName ? ` (${esc(d.recipientName)})` : ''} • ${esc(d.channel || 'webhook')}</div>
            </div>
            ${d.messageSnapshot ? `<button type="button" class="btn es-reuse-history-btn" data-hist-idx="${idx}">↺ Reuse Draft</button>` : ''}
          </div>
        `;
      }).join('');

      listEl.querySelectorAll('.es-reuse-history-btn').forEach(btn => {
        btn.onclick = () => {
          const item = items[Number(btn.dataset.histIdx)];
          const d = (item && item.details) || {};
          if (item && item.targetId) document.getElementById('es-to').value = item.targetId;
          if (d.recipientName) document.getElementById('es-name').value = d.recipientName;
          if (d.subject) document.getElementById('es-subject').value = d.subject;
          if (d.theme) setActiveEmailTheme(d.theme);
          if (document.getElementById('es-callout')) document.getElementById('es-callout').value = d.calloutText || '';
          if (document.getElementById('es-tool-pack') && d.toolBundle) document.getElementById('es-tool-pack').value = d.toolBundle;
          if (d.ctaLabel) document.getElementById('es-cta-label').value = d.ctaLabel;
          if (d.ctaUrl) document.getElementById('es-cta-url').value = d.ctaUrl;
          if (document.getElementById('es-sender-name') && d.senderName !== undefined) document.getElementById('es-sender-name').value = d.senderName;
          if (document.getElementById('es-sender-role') && d.senderRole !== undefined) document.getElementById('es-sender-role').value = d.senderRole;
          document.getElementById('es-show-tools').checked = d.includeToolsShowcase !== false;
          document.getElementById('es-message').value = d.messageSnapshot || '';
          switchEmailStudioTab('compose');
          refreshEmailStudioPreviewNow();
          toast('Loaded historical email into composer');
        };
      });
    } catch (err) {
      listEl.innerHTML = `<div style="color:var(--danger); font-size:12.5px;">${esc(err.message)}</div>`;
    }
  }

  async function refreshEmailStudioPreviewNow() {
    const payload = collectEmailStudioPayload();
    const msgLen = (payload.message || '').length;
    const countEl = document.getElementById('es-char-count');
    if (countEl) countEl.textContent = `${msgLen} / 4000`;
    const toLabel = document.getElementById('es-preview-to-label');
    if (toLabel) toLabel.textContent = `To: ${payload.to || 'recipient@gmail.com'}`;
    const subjLabel = document.getElementById('es-preview-subject-line');
    if (subjLabel) subjLabel.textContent = `Subject: ${payload.subject || '(No Subject)'}`;

    saveDraftToLocal(payload);

    const frame = document.getElementById('es-preview-frame');
    if (!payload.message.trim()) {
      esLastRenderedHtml = '';
      esLastRenderedText = '';
      if (frame) {
        frame.srcdoc = '<!DOCTYPE html><html><body style="margin:0;padding:30px 18px;background:#030712;color:#94a3b8;font-family:system-ui,sans-serif;text-align:center;">Type a message to preview your branded mobile-ready UI/UX email live here.</body></html>';
      }
      return;
    }

    try {
      const res = await apiJson('/api/admin/email/preview', {
        method: 'POST',
        headers: csrfHeaders(),
        body: JSON.stringify(payload)
      });
      esLastRenderedHtml = res.html || '';
      esLastRenderedText = res.text || '';
      if (frame) frame.srcdoc = esLastRenderedHtml;
      if (subjLabel && res.subject) subjLabel.textContent = `Subject: ${res.subject}`;
      const statusEl = document.getElementById('es-status-note');
      if (statusEl) {
        statusEl.style.color = 'var(--text-muted)';
        statusEl.textContent = `Live HTML UI/UX preview ready • Theme: ${res.theme}`;
      }
    } catch (err) {
      const statusEl = document.getElementById('es-status-note');
      if (statusEl) {
        statusEl.style.color = 'var(--warning)';
        statusEl.textContent = `Preview notice: ${err.message}`;
      }
    }
  }

  function scheduleEmailStudioPreview() {
    if (esPreviewTimer) clearTimeout(esPreviewTimer);
    esPreviewTimer = setTimeout(refreshEmailStudioPreviewNow, 140);
  }

  function closeEmailComposer() {
    const overlay = document.getElementById('email-studio-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function openEmailComposer({ to = '', name = '', userId = '', preset = 'welcome', customSubject = '' } = {}) {
    populateKnownEmailsDatalist();
    const cleanTo = String(to || '').trim();
    const meta = lookupUserEmailMeta(cleanTo, userId);
    const cleanName = String(name || meta.name || '').trim();
    esActiveUserContext = { lastTool: meta.lastTool || '', toolsUsed: meta.toolsUsed || 0 };

    document.getElementById('es-to').value = cleanTo;
    document.getElementById('es-name').value = cleanName;

    const ctxBadge = document.getElementById('es-context-badge');
    if (ctxBadge) {
      if (cleanTo) {
        ctxBadge.style.display = 'inline-flex';
        ctxBadge.textContent = userId
          ? (meta.lastTool ? `USER • ${meta.lastTool.toUpperCase()}` : 'SIGNED-IN USER')
          : 'RECIPIENT READY';
      } else {
        ctxBadge.style.display = 'none';
      }
    }

    applyEmailPreset(preset || 'welcome');

    // Restore autosaved custom draft ONLY when opening standalone composer without a preset target
    if (!cleanTo && !customSubject) {
      try {
        const rawSaved = localStorage.getItem(ES_DRAFT_KEY);
        if (rawSaved) {
          const saved = JSON.parse(rawSaved);
          if (saved && typeof saved.message === 'string' && saved.message.trim()) {
            if (saved.subject) document.getElementById('es-subject').value = saved.subject;
            if (saved.badgeText) document.getElementById('es-badge').value = saved.badgeText;
            if (saved.greeting) document.getElementById('es-greeting').value = saved.greeting;
            if (document.getElementById('es-callout')) document.getElementById('es-callout').value = saved.calloutText || '';
            if (document.getElementById('es-tool-pack') && saved.toolBundle) document.getElementById('es-tool-pack').value = saved.toolBundle;
            if (document.getElementById('es-sender-name') && saved.senderName !== undefined) document.getElementById('es-sender-name').value = saved.senderName;
            if (document.getElementById('es-sender-role') && saved.senderRole !== undefined) document.getElementById('es-sender-role').value = saved.senderRole;
            if (saved.ctaLabel) document.getElementById('es-cta-label').value = saved.ctaLabel;
            if (saved.ctaUrl) document.getElementById('es-cta-url').value = saved.ctaUrl;
            document.getElementById('es-show-tools').checked = saved.includeToolsShowcase !== false;
            if (saved.templateTheme) setActiveEmailTheme(saved.templateTheme);
            document.getElementById('es-message').value = saved.message;
          }
        }
      } catch (_) {}
    }

    if (customSubject) {
      document.getElementById('es-subject').value = customSubject;
    }

    switchEmailStudioTab('compose');
    refreshEmailStudioPreviewNow();

    document.getElementById('email-studio-overlay').classList.add('open');
    setTimeout(() => {
      const focusTarget = cleanTo ? document.getElementById('es-message') : document.getElementById('es-to');
      if (focusTarget) focusTarget.focus();
    }, 40);
  }

  async function submitEmailStudioSend() {
    const sendBtn = document.getElementById('es-send-btn');
    const statusEl = document.getElementById('es-status-note');
    const payload = collectEmailStudioPayload();
    if (!payload.to) return toast('Enter recipient Gmail address', false);
    if (!payload.subject) return toast('Enter an email subject', false);
    if (!payload.message.trim()) return toast('Type a message before sending', false);

    sendBtn.disabled = true;
    const origText = sendBtn.textContent;
    sendBtn.textContent = '⏳ Sending Branded UI/UX Email...';
    if (statusEl) {
      statusEl.style.color = 'var(--accent)';
      statusEl.textContent = `Dispatching styled email to ${payload.to}...`;
    }

    try {
      const res = await apiJson('/api/admin/email/send', {
        method: 'POST',
        headers: csrfHeaders(),
        body: JSON.stringify(payload)
      });
      toast(`Email sent to ${res.to} (${res.channel || 'mail'})`);
      try { localStorage.removeItem(ES_DRAFT_KEY); } catch (_) {}
      closeEmailComposer();
    } catch (err) {
      toast(err.message || 'Email send failed', false);
      if (statusEl) {
        statusEl.style.color = 'var(--danger)';
        statusEl.textContent = `Delivery failed: ${err.message}`;
      }
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = origText;
    }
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
      const stats = res.stats || { total: state.liveSessions.length, tools: 0, website: 0 };
      const pill = document.getElementById('topbar-live-count');
      if (pill) {
        if (stats.tools > 0 || stats.website > 0) {
          pill.textContent = `${stats.total} LIVE`;
          pill.title = `🔧 Tools: ${stats.tools}  |  🌐 Website: ${stats.website}`;
        } else {
          pill.textContent = `${stats.total} LIVE`;
          pill.title = 'Real-time active sessions across tools and website pages';
        }
      }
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
      await refreshAdminStatus();

      const bindLockCurtainControls = () => {
        const unlockBio = async () => {
          const errEl = document.getElementById('desk-unlock-error');
          errEl.style.display = 'none';
          try {
            const optRes = await fetch('/api/admin/unlock/passkey/options', {
              method: 'POST', headers: csrfHeaders(), body: JSON.stringify({})
            });
            const optData = await optRes.json().catch(() => ({}));
            if (!optRes.ok || !optData.options) throw new Error(optData.error || 'Biometric unlock unavailable');
            const cred = await navigator.credentials.get({ publicKey: decodeRequestOptions(optData.options) });
            const verRes = await fetch('/api/admin/unlock/passkey/verify', {
              method: 'POST',
              headers: csrfHeaders(),
              body: JSON.stringify({ assertion: encodeAssertion(cred) })
            });
            const verData = await verRes.json().catch(() => ({}));
            if (!verRes.ok) throw new Error(verData.error || 'Biometric unlock failed');
            closeDeskLockCurtain(verData.tabNonce || '');
            await refreshAdminStatus();
            toast(`Desk unlocked (${verData.passkeyLabel || 'Fingerprint'})`);
          } catch (err) {
            errEl.textContent = err.message || 'Biometric unlock failed';
            errEl.style.display = 'block';
          }
        };
        const unlockPass = async () => {
          const passEl = document.getElementById('desk-unlock-pass');
          const errEl = document.getElementById('desk-unlock-error');
          const pw = passEl.value;
          if (!pw) return;
          errEl.style.display = 'none';
          try {
            const r = await fetch('/api/admin/unlock/password', {
              method: 'POST', headers: csrfHeaders(), body: JSON.stringify({ password: pw })
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Invalid Access Key');
            closeDeskLockCurtain(d.tabNonce || '');
            await refreshAdminStatus();
            toast('Desk unlocked!');
          } catch (err) {
            errEl.textContent = err.message || 'Unlock failed';
            errEl.style.display = 'block';
            passEl.value = '';
            passEl.focus();
          }
        };
        document.getElementById('desk-unlock-bio-btn').onclick = unlockBio;
        document.getElementById('desk-unlock-bio-cta').onclick = unlockBio;
        document.getElementById('desk-unlock-pass-btn').onclick = unlockPass;
        document.getElementById('desk-unlock-pass').onkeypress = (e) => { if (e.key === 'Enter') unlockPass(); };
        document.getElementById('desk-lock-logout-btn').onclick = async () => {
          setTabNonce('');
          try { await fetch('/api/admin/logout', { method: 'POST', headers: { 'X-Admin-CSRF-Token': state.csrfToken } }); } catch (e) {}
          window.location.reload();
        };
      };
      bindLockCurtainControls();

      if (state.adminStatus.tabClaimGrant && !state.adminStatus.deskLocked) {
        setTabNonce(state.adminStatus.tabClaimGrant);
      }
      const currentTabNonce = getTabNonce();
      const tabReopenedOrMissing = !currentTabNonce || (state.adminStatus.tabNonce && currentTabNonce !== state.adminStatus.tabNonce);

      if (state.adminStatus.deskLocked || tabReopenedOrMissing) {
        document.documentElement.classList.add('cr-tab-locked-boot');
        if (!state.adminStatus.deskLocked && tabReopenedOrMissing) {
          await lockDeskNow('tab_reopened');
        } else {
          openDeskLockCurtain('Control Room is currently desk-locked. Verify fingerprint or access key to continue.');
        }
        await waitForDeskUnlock();
      } else {
        document.documentElement.classList.remove('cr-tab-locked-boot');
      }

      const deskLockBtn = document.getElementById('desk-lock-btn');
      if (deskLockBtn) deskLockBtn.onclick = () => lockDeskNow('manual');
      const sudoPill = document.getElementById('topbar-sudo-pill');
      if (sudoPill) sudoPill.onclick = () => promptSudoConfirmation();

      ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'].forEach(ev => {
        document.addEventListener(ev, () => { state.lastActivityAt = Date.now(); }, { passive: true });
      });
      setInterval(() => {
        const mins = Number(state.adminStatus.idleLockMinutes || 0);
        if (mins > 0 && !state.adminStatus.deskLocked && (Date.now() - state.lastActivityAt > mins * 60 * 1000)) {
          lockDeskNow('idle');
        }
      }, 15000);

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
        if (window.innerWidth <= 920) {
          const rail = document.getElementById('mc-rail');
          const bd = document.getElementById('rail-backdrop');
          const willOpen = rail && !rail.classList.contains('mobile-open');
          if (rail) rail.classList.toggle('mobile-open', willOpen);
          if (bd) bd.classList.toggle('open', willOpen);
        } else {
          document.getElementById('mc-shell').classList.toggle('rail-collapsed');
        }
      };
      const railBackdrop = document.getElementById('rail-backdrop');
      if (railBackdrop) railBackdrop.onclick = closeMobileRail;
      document.getElementById('rail-search-input').oninput = (e) => renderRail(e.target.value);
      document.getElementById('topbar-live-pill').onclick = () => switchView('live');
      const topEmailBtn = document.getElementById('topbar-email-btn');
      if (topEmailBtn) topEmailBtn.onclick = () => openEmailComposer({ preset: 'welcome' });

      // Wire compact Hub ▾ dropdown
      renderHubDropdown();
      const hubBtn = document.getElementById('topbar-hub-btn');
      const hubWrap = document.getElementById('hub-dropdown-wrap');
      if (hubBtn && hubWrap) {
        hubBtn.onclick = (e) => {
          e.stopPropagation();
          const willOpen = !hubWrap.classList.contains('open');
          hubWrap.classList.toggle('open', willOpen);
          hubBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        };
        document.addEventListener('click', (e) => {
          if (!e.target.closest('#hub-dropdown-wrap')) closeHubDropdown();
        });
      }
      const railToolsTitle = document.getElementById('rail-tools-title');
      if (railToolsTitle) railToolsTitle.textContent = `${TOOLS.length} Tools Studio`;

      // Global delegated capturing click listener for every Gmail trigger in Control Room
      // Capture phase ensures nested row-click dossier handlers never also trigger.
      document.addEventListener('click', (e) => {
        const trigger = e.target.closest('[data-compose-email]');
        if (!trigger) return;
        e.preventDefault();
        e.stopPropagation();
        openEmailComposer({
          to: trigger.dataset.composeEmail || '',
          name: trigger.dataset.composeName || '',
          userId: trigger.dataset.composeUid || '',
          preset: trigger.dataset.composePreset || 'welcome',
          customSubject: trigger.dataset.composeReplySubject || ''
        });
      }, true);

      const esOverlay = document.getElementById('email-studio-overlay');
      if (esOverlay) {
        esOverlay.onclick = (e) => {
          if (e.target.id === 'email-studio-overlay') closeEmailComposer();
        };
      }
      const esCloseBtn = document.getElementById('es-close-btn');
      const esCancelBtn = document.getElementById('es-cancel-btn');
      const esSendBtn = document.getElementById('es-send-btn');
      const esCopyHtmlBtn = document.getElementById('es-copy-html-btn');
      const esCopyTextBtn = document.getElementById('es-copy-text-btn');
      const esClearDraftBtn = document.getElementById('es-clear-draft-btn');
      const esHistToggle = document.getElementById('es-history-toggle-btn');
      const esHistBack = document.getElementById('es-history-back-btn');
      if (esCloseBtn) esCloseBtn.onclick = closeEmailComposer;
      if (esCancelBtn) esCancelBtn.onclick = closeEmailComposer;
      if (esSendBtn) esSendBtn.onclick = submitEmailStudioSend;
      if (esCopyHtmlBtn) {
        esCopyHtmlBtn.onclick = async () => {
          if (!esLastRenderedHtml) return toast('Write a message first to generate HTML', false);
          try {
            await navigator.clipboard.writeText(esLastRenderedHtml);
            toast('Rendered HTML email copied to clipboard!');
          } catch (_) {
            toast('Clipboard permission unavailable', false);
          }
        };
      }
      if (esCopyTextBtn) {
        esCopyTextBtn.onclick = async () => {
          const txt = esLastRenderedText || document.getElementById('es-message')?.value || '';
          if (!txt.trim()) return toast('Write a message first to copy', false);
          try {
            await navigator.clipboard.writeText(txt);
            toast('Plain text email copied to clipboard!');
          } catch (_) {
            toast('Clipboard permission unavailable', false);
          }
        };
      }
      if (esClearDraftBtn) {
        esClearDraftBtn.onclick = () => {
          try { localStorage.removeItem(ES_DRAFT_KEY); } catch (_) {}
          applyEmailPreset('blank');
          toast('Composer cleared');
        };
      }
      if (esHistToggle) {
        esHistToggle.onclick = () => {
          const modal = document.getElementById('email-studio-modal');
          if (modal && (modal.classList.contains('show-history') || modal.classList.contains('mob-tab-history'))) {
            switchEmailStudioTab('compose');
          } else {
            switchEmailStudioTab('history');
          }
        };
      }
      if (esHistBack) esHistBack.onclick = () => switchEmailStudioTab('compose');
      document.querySelectorAll('[data-es-mob-tab]').forEach(btn => {
        btn.onclick = () => switchEmailStudioTab(btn.dataset.esMobTab);
      });
      document.querySelectorAll('[data-es-insert]').forEach(btn => {
        btn.onclick = () => insertTextAtMessageCursor(btn.dataset.esInsert || '');
      });
      document.querySelectorAll('[data-es-preset]').forEach(btn => {
        btn.onclick = () => applyEmailPreset(btn.dataset.esPreset);
      });
      document.querySelectorAll('[data-es-theme]').forEach(btn => {
        btn.onclick = () => {
          setActiveEmailTheme(btn.dataset.esTheme);
          refreshEmailStudioPreviewNow();
        };
      });
      ['es-to', 'es-name', 'es-subject', 'es-badge', 'es-greeting', 'es-callout', 'es-tool-pack', 'es-sender-name', 'es-sender-role', 'es-message', 'es-cta-label', 'es-cta-url', 'es-show-tools'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const ev = (el.type === 'checkbox' || el.tagName === 'SELECT') ? 'change' : 'input';
        el.addEventListener(ev, scheduleEmailStudioPreview);
      });
      const vpDesk = document.getElementById('es-vp-desktop');
      const vpMob = document.getElementById('es-vp-mobile');
      const vpShell = document.getElementById('es-iframe-shell');
      const inboxModeBtn = document.getElementById('es-inbox-mode-btn');
      if (vpDesk && vpMob && vpShell) {
        vpDesk.onclick = () => { vpShell.classList.remove('mobile'); vpDesk.classList.add('active'); vpMob.classList.remove('active'); };
        vpMob.onclick = () => { vpShell.classList.add('mobile'); vpMob.classList.add('active'); vpDesk.classList.remove('active'); };
      }
      if (inboxModeBtn && vpShell) {
        inboxModeBtn.onclick = () => {
          const isLight = vpShell.classList.toggle('inbox-light');
          inboxModeBtn.textContent = isLight ? '🌙 Dark Inbox' : '☀️ Light Inbox';
          inboxModeBtn.classList.toggle('active', isLight);
        };
      }
      document.getElementById('cmd-k-btn').onclick = openCmdPalette;
      document.getElementById('cmd-palette-overlay').onclick = (e) => {
        if (e.target.id === 'cmd-palette-overlay') e.target.classList.remove('open');
      };
      document.getElementById('cmd-palette-input').oninput = (e) => renderCmdResults(e.target.value);
      document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdPalette(); }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); openHubModule(HUB_MODULES[0]); }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lockDeskNow('manual'); }
        if (e.key === 'Escape') {
          const mapModal = document.getElementById('cr-map-modal-overlay');
          if (mapModal && mapModal.classList.contains('open')) {
            closeExpandedMapModal();
            return;
          }
          document.getElementById('cmd-palette-overlay').classList.remove('open');
          closeHubDropdown();
          closeEmailComposer();
          closeMobileRail();
          closeUserDossier();
        }
      });

      const crMapModalClose = document.getElementById('cr-map-modal-close');
      const crMapModalOverlay = document.getElementById('cr-map-modal-overlay');
      if (crMapModalClose) crMapModalClose.onclick = closeExpandedMapModal;
      if (crMapModalOverlay) {
        crMapModalOverlay.onclick = (e) => {
          if (e.target.id === 'cr-map-modal-overlay') closeExpandedMapModal();
        };
      }

      document.querySelectorAll('.range-btn').forEach(btn => {
        btn.onclick = () => {
          state.range = btn.dataset.range;
          document.querySelectorAll('.range-btn').forEach(b => b.classList.toggle('active', b === btn));
          switchView(state.activeView);
        };
      });

      document.getElementById('logout-btn').onclick = async () => {
        setTabNonce('');
        broadcastEarthSync('CR_LOGOUT');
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

      const railSearchEl = document.getElementById('rail-search-input');
      if (railSearchEl && document.activeElement !== railSearchEl) railSearchEl.value = '';
      renderRail('');
      connectSse();
      await refreshLiveRadar();
      setInterval(refreshLiveRadar, 6000);
      await switchView('overview');

      // Silently enrich current session with verified client hints & city if permission already granted
      Promise.all([collectClientHints(), getDeviceCoords(false)]).then(([hints, coords]) => {
        if (coords || (hints && hints.platform)) {
          fetch('/api/admin/location/verify', {
            method: 'POST',
            headers: csrfHeaders(),
            body: JSON.stringify(Object.assign({ clientHints: hints }, coords || {}))
          }).catch(() => {});
        }
      }).catch(() => {});
    } catch (e) {
      console.error('Control Room init failed:', e);
    }
  }

  // --- Safe Bridge for J.A.R.V.I.S. Autonomous Command Core ---
  window.PixelCraftControlRoom = {
    getState: () => ({
      activeView: state.activeView,
      range: state.range,
      toolsLoginRequired: state.toolsLoginRequired,
      liveCount: state.liveSessions.length,
      deskLocked: Boolean(state.adminStatus && state.adminStatus.deskLocked),
      sudoValid: Boolean(state.adminStatus && state.adminStatus.sudoValid)
    }),
    switchView: (viewKey) => switchView(viewKey),
    setRange: (nextRange) => {
      if (!['24h', '7d', '30d', 'all'].includes(nextRange)) return;
      state.range = nextRange;
      document.querySelectorAll('.range-btn').forEach(b => b.classList.toggle('active', b.dataset.range === nextRange));
      return switchView(state.activeView);
    },
    refreshCurrentView: () => switchView(state.activeView),
    refreshLiveRadar: () => refreshLiveRadar(),
    openEmailComposer: (opts) => openEmailComposer(opts || {}),
    openUserDossier: (userId) => openUserDossier(userId),
    findUserIdByEmail: (email) => {
      const target = String(email || '').trim().toLowerCase();
      const found = (state.users || []).find(u => String(u.email || '').toLowerCase() === target);
      return found ? (found._id || found.id || '') : '';
    },
    openLiveEarth: () => openHubModule(HUB_MODULES[0]),
    lockDeskNow: (reason = 'jarvis') => lockDeskNow(reason),
    syncConfig: (cfg) => {
      if (cfg && typeof cfg === 'object') {
        state.config = cfg;
        renderRail(document.getElementById('rail-search-input')?.value || '');
      }
    },
    syncLoginWall: (enabled) => {
      state.toolsLoginRequired = Boolean(enabled);
      const wallBtn = document.getElementById('toggle-tools-login');
      if (wallBtn) {
        wallBtn.textContent = state.toolsLoginRequired ? 'ON' : 'OFF';
        wallBtn.style.background = state.toolsLoginRequired ? 'var(--success)' : 'var(--danger)';
      }
    },
    apiJson: (url, opts) => apiJson(url, opts),
    csrfHeaders: (extra) => csrfHeaders(extra),
    toast: (msg, ok = true) => toast(msg, ok),
    promptSudoConfirmation: () => promptSudoConfirmation(),
    closeMobileRail: () => closeMobileRail()
  };

  init();
})();
