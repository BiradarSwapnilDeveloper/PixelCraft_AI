/**
 * PixelCraft AI — Real-Time 3D Telemetry, Borders, Clustering, Spiderfy, Arcs & Labels Layer
 * 100% real data only. Zero mock/placeholder pins. Every HTML string escaped via esc().
 */
(function (root) {
  const E = root.EarthEphemeris;
  const R = root.EarthEngine.RADIUS;
  const DEG = Math.PI / 180;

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
    if (m < 60) return `${m}m ${s % 60}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }

  function isoToFlag(code) {
    const cc = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
    return String.fromCodePoint(127397 + cc.charCodeAt(0), 127397 + cc.charCodeAt(1));
  }

  function geoToVec3(lat, lon, rad = R) {
    const p = E.geoToVector3(lat, lon, rad);
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  // Great-circle interpolated curve points raised above Earth sphere
  function buildGreatCircleArcPoints(lat1, lon1, lat2, lon2, segments = 48, peakHeight = 18) {
    const v1 = geoToVec3(lat1, lon1, 1).normalize();
    const v2 = geoToVec3(lat2, lon2, 1).normalize();
    const omega = Math.acos(Math.max(-1, Math.min(1, v1.dot(v2))));
    const sinO = Math.sin(omega);
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      let dir;
      if (sinO < 1e-4) {
        dir = v1.clone().lerp(v2, t).normalize();
      } else {
        const a = Math.sin((1 - t) * omega) / sinO;
        const b = Math.sin(t * omega) / sinO;
        dir = v1.clone().multiplyScalar(a).add(v2.clone().multiplyScalar(b)).normalize();
      }
      const elev = Math.sin(t * Math.PI) * peakHeight;
      pts.push(dir.multiplyScalar(R + 0.55 + elev));
    }
    return pts;
  }

  function buildTangentRingGeometry(radius, segs = 40) {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }

  function createTelemetryLayer(engine, overlayEl, svgEl, opts = {}) {
    const group = engine.telemetryGroup;

    // Sub-groups for clean visibility toggles
    const countryBorderGroup = new THREE.Group();
    const stateBorderGroup = new THREE.Group();
    const pillarGroup = new THREE.Group();
    const emberGroup = new THREE.Group();
    const rippleGroup = new THREE.Group();
    const arcGroup = new THREE.Group();
    const jumpArcGroup = new THREE.Group();
    const issGroup = new THREE.Group();
    group.add(countryBorderGroup, stateBorderGroup, emberGroup, pillarGroup, rippleGroup, arcGroup, jumpArcGroup, issGroup);

    let countriesLoaded = false;
    let statesLoaded = false;
    let statesLoading = false;
    let placesList = [];
    let countryCentroids = []; // Real polygons' rough centroids for country-level click & labels
    let currentCountryFeatures = [];

    let dataPoints = [];
    let trapPoints = [];
    let emberPoints = [];
    let adminAnchor = null; // Optional real verified admin geo (only if real coordinates available!)
    let issData = null;

    // Active UI interactions
    let privacyMode = false;
    let threatArcsVisible = true;
    let labelsVisible = true;
    let bordersVisible = true;
    let issVisible = true;
    let spiderfiedKey = null;
    let selectedItem = null; // { kind: 'point'|'trap'|'country', data, lat, lon }
    let activeRipples = [];
    let activeThreatArcs = [];
    let hoveredPinId = null;

    // Shared DOM pools inside overlayEl for smooth 60fps translate3d updates
    const pinsRoot = document.createElement('div');
    pinsRoot.className = 'earth-pins-layer';
    const labelsRoot = document.createElement('div');
    labelsRoot.className = 'earth-labels-layer';
    overlayEl.appendChild(labelsRoot);
    overlayEl.appendChild(pinsRoot);

    // Build reusable line geometry helpers for GeoJSON rings
    function addGeoJsonLines(geoFeatureCollection, targetGroup, color, opacity, radOffset) {
      const positions = [];
      const pushLineCoords = (coords) => {
        for (let i = 0; i < coords.length - 1; i++) {
          const a = coords[i];
          const b = coords[i + 1];
          // Avoid wrap lines crossing the antimeridian (-180 / +180)
          if (Math.abs(a[0] - b[0]) > 180) continue;
          const p1 = E.geoToVector3(a[1], a[0], R + radOffset);
          const p2 = E.geoToVector3(b[1], b[0], R + radOffset);
          positions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
      };
      const features = geoFeatureCollection.features || (geoFeatureCollection.type === 'Feature' ? [geoFeatureCollection] : []);
      for (const f of features) {
        const g = f.geometry;
        if (!g) continue;
        if (g.type === 'LineString') pushLineCoords(g.coordinates);
        else if (g.type === 'MultiLineString') g.coordinates.forEach(pushLineCoords);
        else if (g.type === 'Polygon') g.coordinates.forEach(pushLineCoords);
        else if (g.type === 'MultiPolygon') g.coordinates.forEach(poly => poly.forEach(pushLineCoords));
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
      const lines = new THREE.LineSegments(geom, mat);
      targetGroup.add(lines);
      return lines;
    }

    // Load real Natural Earth 50m Country Borders + Real Populated Places
    async function loadVectorAssets() {
      try {
        const [cRes, pRes] = await Promise.all([
          fetch('/controlroom-assets/earth/assets/countries-50m.json'),
          fetch('/controlroom-assets/earth/assets/places-50m.geojson')
        ]);
        if (cRes.ok && root.topojson) {
          const topo = await cRes.json();
          const fc = root.topojson.feature(topo, topo.objects.countries);
          currentCountryFeatures = fc.features || [];
          addGeoJsonLines(fc, countryBorderGroup, 0x7dd3fc, 0.28, 0.22);
          countriesLoaded = true;
          // Precompute approximate country centroids for hover/labels
          countryCentroids = currentCountryFeatures.map(f => {
            const name = f.properties?.name || '';
            const id = String(f.id || '');
            let latSum = 0, lonSum = 0, cnt = 0;
            const scan = (ring) => {
              for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 20))) {
                lonSum += ring[i][0]; latSum += ring[i][1]; cnt++;
              }
            };
            const g = f.geometry;
            if (g && g.type === 'Polygon' && g.coordinates[0]) scan(g.coordinates[0]);
            else if (g && g.type === 'MultiPolygon') {
              // Pick largest ring
              let best = null;
              for (const poly of g.coordinates) {
                if (poly[0] && (!best || poly[0].length > best.length)) best = poly[0];
              }
              if (best) scan(best);
            }
            if (!cnt || !name) return null;
            return { name, id, lat: latSum / cnt, lon: lonSum / cnt, feature: f };
          }).filter(Boolean);
        }
        if (pRes.ok) {
          const pf = await pRes.json();
          placesList = (pf.features || []).map(f => ({
            name: f.properties?.name || '',
            adm0: f.properties?.adm0name || '',
            rank: Number(f.properties?.scalerank ?? 8),
            pop: Number(f.properties?.pop_max ?? 0),
            lat: f.geometry?.coordinates?.[1],
            lon: f.geometry?.coordinates?.[0]
          })).filter(p => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lon))
            .sort((a, b) => a.rank - b.rank || b.pop - a.pop);
        }
      } catch (_) {}
    }

    // Lazy-load Natural Earth 50m State/Province lines ONLY when zoomed closer!
    async function ensureStateBordersLoaded() {
      if (statesLoaded || statesLoading) return;
      statesLoading = true;
      try {
        const res = await fetch('/controlroom-assets/earth/assets/ne-admin1-states.geojson');
        if (res.ok) {
          const fc = await res.json();
          addGeoJsonLines(fc, stateBorderGroup, 0x93c5fd, 0.22, 0.28);
          statesLoaded = true;
        }
      } catch (_) {}
      statesLoading = false;
    }

    // Point-in-polygon check (ray casting) to resolve clicked country name cleanly!
    function pointInRing(lon, lat, ring) {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect = ((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-9) + xi);
        if (intersect) inside = !inside;
      }
      return inside;
    }

    function findCountryAt(lat, lon) {
      for (const f of currentCountryFeatures) {
        const g = f.geometry;
        if (!g) continue;
        if (g.type === 'Polygon') {
          if (pointInRing(lon, lat, g.coordinates[0])) return f.properties?.name || null;
        } else if (g.type === 'MultiPolygon') {
          for (const poly of g.coordinates) {
            if (poly[0] && pointInRing(lon, lat, poly[0])) return f.properties?.name || null;
          }
        }
      }
      return null;
    }

    // Rebuild 3D radial elevation pillars strictly from real data points + cooling embers
    function rebuildPillars() {
      while (pillarGroup.children.length) {
        const c = pillarGroup.children.pop();
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      }
      while (emberGroup.children.length) {
        const c = emberGroup.children.pop();
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      }

      // 1. Cooling Heat Embers (real ended sessions decaying over 10m)
      const emberGeom = new THREE.CircleGeometry(0.95, 20);
      for (const em of emberPoints) {
        if (em.lat == null || em.lon == null) continue;
        const mat = new THREE.MeshBasicMaterial({
          color: em.isSitePage ? 0x818cf8 : 0x2dd4bf,
          transparent: true,
          opacity: Math.max(0.06, em.heat * 0.42),
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const m = new THREE.Mesh(emberGeom.clone(), mat);
        const pos = geoToVec3(em.lat, em.lon, R + 0.35);
        m.position.copy(pos);
        m.lookAt(pos.clone().multiplyScalar(2));
        emberGroup.add(m);
      }

      // 2. Real Live / Historical Pillars (Height = watch-time!)
      const all = [
        ...dataPoints.map(p => ({ p, color: p.isWarning ? 0xf6ad55 : (p.isSitePage ? 0xa5b4fc : 0x2dd4bf), isTrap: false })),
        ...trapPoints.map(t => ({ p: t, color: 0xf87171, isTrap: true }))
      ];
      // Aggregate nearby coordinates into taller pillars
      const bins = new Map();
      for (const item of all) {
        if (item.p.lat == null || item.p.lon == null) continue;
        const key = `${Math.round(item.p.lat * 2)}:${Math.round(item.p.lon * 2)}:${item.isTrap ? 'T' : 'V'}`;
        let b = bins.get(key);
        if (!b) {
          b = { lat: item.p.lat, lon: item.p.lon, sec: 0, cnt: 0, color: item.color, isTrap: item.isTrap };
          bins.set(key, b);
        }
        b.cnt++;
        b.sec += Number(item.p.activeSeconds || 20);
        if (item.p.isWarning && !b.isTrap) b.color = 0xf6ad55;
      }

      for (const b of bins.values()) {
        const h = b.isTrap
          ? Math.min(26, 9 + Math.log1p(b.cnt) * 5.2)
          : Math.min(22, 2.2 + Math.log1p(b.sec) * 0.9 + Math.log1p(b.cnt) * 2.4);
        const pGeom = new THREE.CylinderGeometry(0.14, 0.34, h, 8, 1, true);
        pGeom.rotateX(Math.PI / 2);
        const pMat = new THREE.MeshBasicMaterial({
          color: b.color,
          transparent: true,
          opacity: b.isTrap ? 0.9 : 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(pGeom, pMat);
        const base = geoToVec3(b.lat, b.lon, R + h * 0.5 + 0.15);
        mesh.position.copy(base);
        mesh.lookAt(base.clone().multiplyScalar(2));
        pillarGroup.add(mesh);

        // Glowing crown cap
        const capGeom = new THREE.SphereGeometry(b.isTrap ? 0.62 : 0.45, 10, 10);
        const capMat = new THREE.MeshBasicMaterial({ color: b.color, transparent: true, opacity: 0.95 });
        const cap = new THREE.Mesh(capGeom, capMat);
        cap.position.copy(geoToVec3(b.lat, b.lon, R + h + 0.18));
        pillarGroup.add(cap);
      }

      // 3. Rebuild Threat Arcs if a real admin anchor exists
      rebuildThreatArcs();
    }

    function rebuildThreatArcs() {
      while (arcGroup.children.length) {
        const c = arcGroup.children.pop();
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      }
      activeThreatArcs = [];
      if (!threatArcsVisible) return;
      for (const t of trapPoints) {
        if (t.lat == null || t.lon == null) continue;
        // Always spawn a subtle crimson base halo at real attacker coordinates
        const halo = new THREE.Mesh(
          new THREE.RingGeometry(0.85, 1.45, 24),
          new THREE.MeshBasicMaterial({ color: 0xf87171, side: THREE.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false })
        );
        const hp = geoToVec3(t.lat, t.lon, R + 0.45);
        halo.position.copy(hp);
        halo.lookAt(hp.clone().multiplyScalar(2));
        arcGroup.add(halo);

        // Only draw attacker->defender arc when a REAL verified admin anchor exists (never fake HQ!)
        if (adminAnchor && adminAnchor.lat != null && adminAnchor.lon != null) {
          const pts = buildGreatCircleArcPoints(t.lat, t.lon, adminAnchor.lat, adminAnchor.lon, 48, 26);
          const geom = new THREE.BufferGeometry().setFromPoints(pts);
          const mat = new THREE.LineBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.62 });
          const line = new THREE.Line(geom, mat);
          arcGroup.add(line);

          const pulse = new THREE.Mesh(
            new THREE.SphereGeometry(0.7, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xffd0d0 })
          );
          arcGroup.add(pulse);
          activeThreatArcs.push({ pts, pulse, phase: Math.random() });
        }
      }
    }

    // Spawn curved radial shockwave ripple right on Earth surface!
    function spawnRipple(lat, lon, color = 0x2dd4bf, maxScale = 4.2, duration = 2.2) {
      if (lat == null || lon == null) return;
      const geom = buildTangentRingGeometry(1.0, 36);
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92, depthWrite: false });
      const ring = new THREE.LineLoop(geom, mat);
      const pos = geoToVec3(lat, lon, R + 0.55);
      ring.position.copy(pos);
      ring.lookAt(pos.clone().multiplyScalar(2));
      rippleGroup.add(ring);
      activeRipples.push({ ring, born: performance.now(), duration: duration * 1000, maxScale });
    }

    // Draw dotted VPN / Account multi-city jump arcs
    function showJumpArcs(hops = []) {
      clearJumpArcs();
      if (!hops || hops.length < 2) return;
      for (let i = 0; i < hops.length - 1; i++) {
        const a = hops[i], b = hops[i + 1];
        const pts = buildGreatCircleArcPoints(a.lat, a.lon, b.lat, b.lon, 44, 16);
        const geom = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineDashedMaterial({
          color: 0xf6ad55,
          dashSize: 1.5,
          gapSize: 1.0,
          transparent: true,
          opacity: 0.92
        });
        const line = new THREE.Line(geom, mat);
        line.computeLineDistances();
        jumpArcGroup.add(line);
      }
    }

    function clearJumpArcs() {
      while (jumpArcGroup.children.length) {
        const c = jumpArcGroup.children.pop();
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      }
    }

    // Update real-time ISS craft + inclined 51.6° orbital ellipse
    function setIssData(data) {
      issData = data && data.available ? data : null;
      while (issGroup.children.length) {
        const c = issGroup.children.pop();
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      }
      if (!issData || !issVisible) return;
      const issAlt = R + (issData.altitudeKm / E.EARTH_RADIUS_KM) * R + 3.2; // Slight visual lift so clearly readable above clouds
      const craft = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.95, 0),
        new THREE.MeshBasicMaterial({ color: 0xfde68a })
      );
      craft.position.copy(geoToVec3(issData.lat, issData.lon, issAlt));
      issGroup.add(craft);

      // Subtle glowing beacon ring around ISS
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.4, 1.75, 24),
        new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.6, side: THREE.DoubleSide })
      );
      ring.position.copy(craft.position);
      ring.lookAt(craft.position.clone().multiplyScalar(2));
      issGroup.add(ring);

      // Approximate orbital track passing through current real ISS position at 51.6° inclination
      const orbitPts = [];
      const curPos = geoToVec3(issData.lat, issData.lon, issAlt);
      const axis = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), 51.6 * DEG);
      const ortho = curPos.clone().cross(axis).normalize();
      const perp = axis.clone().cross(ortho).normalize();
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        orbitPts.push(ortho.clone().multiplyScalar(Math.cos(a) * issAlt).add(perp.clone().multiplyScalar(Math.sin(a) * issAlt)));
      }
      const orbitLine = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(orbitPts),
        new THREE.LineBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.24 })
      );
      issGroup.add(orbitLine);
    }

    // Dynamic screen-space pin clustering + 3D spiral spiderfy + altitude labels + SVG leader lines
    let lastDomUpdate = 0;
    let activePopupScreenPos = null;

    function updateOverlay(nowMs, dt, info) {
      // Animate surface ripples & threat pulses every frame
      for (let i = activeRipples.length - 1; i >= 0; i--) {
        const rp = activeRipples[i];
        const t = (nowMs - rp.born) / rp.duration;
        if (t >= 1) {
          rippleGroup.remove(rp.ring);
          rp.ring.geometry.dispose();
          rp.ring.material.dispose();
          activeRipples.splice(i, 1);
        } else {
          const s = 0.5 + t * rp.maxScale;
          rp.ring.scale.set(s, s, 1);
          rp.ring.material.opacity = (1 - t) * 0.9;
        }
      }
      for (const ta of activeThreatArcs) {
        ta.phase = (ta.phase + dt * 0.42) % 1;
        const idx = Math.min(ta.pts.length - 1, Math.floor(ta.phase * ta.pts.length));
        ta.pulse.position.copy(ta.pts[idx]);
      }

      // Visibility toggles + lazy-load state/province borders on close zoom!
      const altRatio = info.altRatio;
      countryBorderGroup.visible = bordersVisible;
      if (bordersVisible && altRatio < 1.85) {
        ensureStateBordersLoaded();
        stateBorderGroup.visible = true;
      } else {
        stateBorderGroup.visible = false;
      }
      issGroup.visible = issVisible && Boolean(issData);

      // Throttle DOM cluster & label updates gently (~20–30 Hz for buttery performance)
      if (nowMs - lastDomUpdate < 40) {
        updateSelectedPopupAnchor();
        return;
      }
      lastDomUpdate = nowMs;

      // 1. Progressive Altitude-Based Zero-Box Labels (Countries / Cities / Deep-Space Planets / ISS)
      let labelHtml = '';
      if (labelsVisible) {
        const usedRects = [];
        const canPlace = (x, y, w = 84, h = 16) => {
          if (x < 30 || x > overlayEl.clientWidth - 30 || y < 55 || y > overlayEl.clientHeight - 90) return false;
          for (const rc of usedRects) {
            if (Math.abs(x - rc.x) < (w + rc.w) * 0.5 && Math.abs(y - rc.y) < (h + rc.h) * 0.5) return false;
          }
          usedRects.push({ x, y, w, h });
          return true;
        };

        // Deep-space planets (Venus, Mars, Jupiter, Saturn) fade in when zoomed out!
        if (engine.state.planetsVisible && altRatio > 3.35) {
          const wp = new THREE.Vector3();
          for (const po of engine.planetObjects) {
            po.sprite.getWorldPosition(wp);
            const sp = engine.projectWorldToScreen(wp);
            if (!sp.visible || !canPlace(sp.x, sp.y, 70, 14)) continue;
            labelHtml += `<div class="space-planet-label" style="transform:translate3d(${sp.x.toFixed(1)}px,${(sp.y + 10).toFixed(1)}px,0)">${esc(po.name)} <span>${esc(po.distAU)} AU</span></div>`;
          }
        }

        // ISS label
        if (issData && issVisible) {
          const issAlt = R + (issData.altitudeKm / E.EARTH_RADIUS_KM) * R + 3.2;
          const sp = engine.projectGeoToScreen(issData.lat, issData.lon, issAlt);
          if (sp.visible && canPlace(sp.x, sp.y, 110, 16)) {
            labelHtml += `<div class="earth-iss-label" style="transform:translate3d(${sp.x.toFixed(1)}px,${(sp.y - 16).toFixed(1)}px,0)">🛰 ISS • ${esc(issData.velocityKmh.toLocaleString())} km/h</div>`;
          }
        }

        // Country labels (orbital range)
        if (altRatio >= 1.55 && altRatio <= 3.6) {
          for (const c of countryCentroids.slice(0, 120)) {
            const sp = engine.projectGeoToScreen(c.lat, c.lon, R + 0.4);
            if (!sp.visible || !canPlace(sp.x, sp.y, 76, 15)) continue;
            labelHtml += `<div class="earth-country-label" style="transform:translate3d(${sp.x.toFixed(1)}px,${sp.y.toFixed(1)}px,0)">${esc(c.name)}</div>`;
          }
        }

        // City labels (close Google-Earth zoom!)
        if (altRatio < 1.85 && placesList.length) {
          const maxRank = altRatio < 1.15 ? 7 : (altRatio < 1.38 ? 5 : 3);
          for (const pl of placesList) {
            if (pl.rank > maxRank) break;
            const sp = engine.projectGeoToScreen(pl.lat, pl.lon, R + 0.4);
            if (!sp.visible || !canPlace(sp.x, sp.y, 72, 14)) continue;
            labelHtml += `<div class="earth-city-label" style="transform:translate3d(${sp.x.toFixed(1)}px,${sp.y.toFixed(1)}px,0)"><span class="city-dot"></span>${esc(pl.name)}</div>`;
          }
        }
      }
      labelsRoot.innerHTML = labelHtml;

      // 2. Dynamic Screen-Space Pin Clustering & Spiderfy Ring!
      const rawItems = [
        ...dataPoints.map(p => ({ item: p, kind: 'point' })),
        ...trapPoints.map(t => ({ item: t, kind: 'trap' }))
      ];
      const clusters = [];
      const clusterRadiusPx = 30;
      for (const entry of rawItems) {
        const { item, kind } = entry;
        if (item.lat == null || item.lon == null) continue;
        const sp = engine.projectGeoToScreen(item.lat, item.lon, R + 1.0);
        if (!sp.visible) continue;
        let hit = null;
        for (const cl of clusters) {
          if (Math.hypot(sp.x - cl.x, sp.y - cl.y) < clusterRadiusPx) {
            hit = cl; break;
          }
        }
        if (hit) {
          hit.members.push({ item, kind, x: sp.x, y: sp.y });
          hit.x = (hit.x * (hit.members.length - 1) + sp.x) / hit.members.length;
          hit.y = (hit.y * (hit.members.length - 1) + sp.y) / hit.members.length;
          if (kind === 'trap') hit.hasTrap = true;
          else if (item.isWarning) hit.hasWarn = true;
        } else {
          clusters.push({
            key: `${Math.round(item.lat * 10)}_${Math.round(item.lon * 10)}`,
            x: sp.x,
            y: sp.y,
            lat: item.lat,
            lon: item.lon,
            hasTrap: kind === 'trap',
            hasWarn: Boolean(item.isWarning),
            members: [{ item, kind, x: sp.x, y: sp.y }]
          });
        }
      }

      let pinHtml = '';
      let spiderSvg = '';
      for (const cl of clusters) {
        if (cl.members.length === 1) {
          const m = cl.members[0];
          const cls = m.kind === 'trap' ? 'is-trap' : (m.item.isWarning ? 'is-warn' : (m.item.isSitePage ? 'is-web' : 'is-tool'));
          const active = selectedItem && selectedItem.data?.id === m.item.id ? 'is-selected' : '';
          pinHtml += `<button type="button" class="earth-pin ${cls} ${active}" data-pin-id="${esc(m.item.id)}" style="transform:translate3d(${cl.x.toFixed(1)}px,${cl.y.toFixed(1)}px,0)" title="${esc(privacyMode ? (m.item.country || 'Session') : (m.item.city || m.item.country || m.item.ipAddress))}"></button>`;
        } else if (spiderfiedKey === cl.key) {
          // Spiral flower spiderfy ring — zero overlapping pins!
          const count = cl.members.length;
          const radius = Math.min(82, 34 + count * 3.2);
          pinHtml += `<button type="button" class="earth-cluster-hub" data-cluster-key="${esc(cl.key)}" style="transform:translate3d(${cl.x.toFixed(1)}px,${cl.y.toFixed(1)}px,0)">×</button>`;
          cl.members.forEach((m, idx) => {
            const ang = (idx / count) * Math.PI * 2 - Math.PI / 2;
            const sx = cl.x + Math.cos(ang) * radius;
            const sy = cl.y + Math.sin(ang) * radius;
            spiderSvg += `<line x1="${cl.x.toFixed(1)}" y1="${cl.y.toFixed(1)}" x2="${sx.toFixed(1)}" y2="${sy.toFixed(1)}" class="spider-line" />`;
            const cls = m.kind === 'trap' ? 'is-trap' : (m.item.isWarning ? 'is-warn' : (m.item.isSitePage ? 'is-web' : 'is-tool'));
            pinHtml += `<button type="button" class="earth-pin ${cls}" data-pin-id="${esc(m.item.id)}" style="transform:translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0)" title="${esc(privacyMode ? 'Session' : (m.item.userName || m.item.ipAddress))}"></button>`;
          });
        } else {
          const cls = cl.hasTrap ? 'is-trap' : (cl.hasWarn ? 'is-warn' : 'is-tool');
          pinHtml += `<button type="button" class="earth-cluster ${cls}" data-cluster-key="${esc(cl.key)}" data-cluster-lat="${cl.lat}" data-cluster-lon="${cl.lon}" style="transform:translate3d(${cl.x.toFixed(1)}px,${cl.y.toFixed(1)}px,0)">${cl.members.length}</button>`;
        }
      }
      pinsRoot.innerHTML = pinHtml;

      // Wire clicks cleanly
      pinsRoot.querySelectorAll('[data-pin-id]').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const pid = btn.dataset.pinId;
          const foundP = dataPoints.find(x => x.id === pid);
          if (foundP) {
            selectedItem = { kind: 'point', data: foundP, lat: foundP.lat, lon: foundP.lon };
            if (opts.onSelectPin) opts.onSelectPin(selectedItem);
            return;
          }
          const foundT = trapPoints.find(x => x.id === pid);
          if (foundT) {
            selectedItem = { kind: 'trap', data: foundT, lat: foundT.lat, lon: foundT.lon };
            if (opts.onSelectPin) opts.onSelectPin(selectedItem);
          }
        };
      });
      pinsRoot.querySelectorAll('[data-cluster-key]').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const ck = btn.dataset.clusterKey;
          if (spiderfiedKey === ck) {
            spiderfiedKey = null;
          } else if (altRatio < 1.8) {
            spiderfiedKey = ck;
          } else {
            engine.flyTo(Number(btn.dataset.clusterLat), Number(btn.dataset.clusterLon), Math.max(R * 1.18, engine.camState.dist * 0.52), 1100);
            spiderfiedKey = ck;
          }
        };
      });

      // Draw SVG leader lines (spider lines + animated selected card anchor!)
      updateSelectedPopupAnchor(spiderSvg);
    }

    function updateSelectedPopupAnchor(extraSvg = '') {
      let leaderSvg = extraSvg;
      if (selectedItem && selectedItem.lat != null && selectedItem.lon != null && opts.getPopupEl) {
        const popupEl = opts.getPopupEl();
        if (popupEl && popupEl.classList.contains('open')) {
          const sp = engine.projectGeoToScreen(selectedItem.lat, selectedItem.lon, R + 1.0);
          if (!sp.visible) {
            popupEl.classList.add('behind-horizon');
          } else {
            popupEl.classList.remove('behind-horizon');
            const w = overlayEl.clientWidth;
            const h = overlayEl.clientHeight;
            const pw = popupEl.offsetWidth || 320;
            const ph = popupEl.offsetHeight || 220;
            const offsetRight = sp.x + pw + 48 < w;
            const tx = offsetRight ? Math.min(w - pw - 20, sp.x + 36) : Math.max(20, sp.x - pw - 36);
            const ty = Math.max(66, Math.min(h - ph - 94, sp.y - ph * 0.35));
            popupEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
            activePopupScreenPos = { ax: offsetRight ? tx : tx + pw, ay: ty + 28 };
            leaderSvg += `<line x1="${sp.x.toFixed(1)}" y1="${sp.y.toFixed(1)}" x2="${activePopupScreenPos.ax.toFixed(1)}" y2="${activePopupScreenPos.ay.toFixed(1)}" class="leader-line" />`;
            leaderSvg += `<circle cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="3.5" class="leader-dot" />`;
          }
        }
      }
      svgEl.innerHTML = leaderSvg;
    }

    loadVectorAssets();

    return {
      setSnapshot: (snap) => {
        dataPoints = Array.isArray(snap.points) ? snap.points : [];
        trapPoints = Array.isArray(snap.traps) ? snap.traps : [];
        emberPoints = Array.isArray(snap.coolingEmbers) ? snap.coolingEmbers : [];
        engine.updateHeatTexture([...dataPoints, ...trapPoints]);
        rebuildPillars();
      },
      setAdminAnchor: (anchor) => {
        adminAnchor = (anchor && Number.isFinite(anchor.lat) && Number.isFinite(anchor.lon)) ? anchor : null;
        rebuildThreatArcs();
      },
      pushLiveEvent: (evt) => {
        if (!evt || !evt.geo || evt.geo.lat == null || evt.geo.lon == null) return;
        const isTrap = evt.kind === 'trap' || evt.kind === 'intrusion';
        const color = isTrap ? 0xf87171 : (evt.isSitePage ? 0xa5b4fc : 0x2dd4bf);
        spawnRipple(evt.geo.lat, evt.geo.lon, color, isTrap ? 9.5 : 4.2, isTrap ? 3.2 : 2.1);
      },
      setIssData,
      showJumpArcs,
      clearJumpArcs,
      findCountryAt,
      setSelected: (sel) => { selectedItem = sel; updateSelectedPopupAnchor(); },
      clearSelection: () => { selectedItem = null; spiderfiedKey = null; clearJumpArcs(); svgEl.innerHTML = ''; },
      setPrivacyMode: (on) => { privacyMode = Boolean(on); },
      setLabelsVisible: (on) => { labelsVisible = Boolean(on); },
      setBordersVisible: (on) => { bordersVisible = Boolean(on); },
      setThreatArcsVisible: (on) => { threatArcsVisible = Boolean(on); rebuildThreatArcs(); },
      setIssVisible: (on) => { issVisible = Boolean(on); issGroup.visible = issVisible && Boolean(issData); },
      updateOverlay,
      isoToFlag,
      fmtDur,
      esc
    };
  }

  root.EarthTelemetryLayer = { create: createTelemetryLayer, isoToFlag, fmtDur, esc };
})(typeof window !== 'undefined' ? window : globalThis);
