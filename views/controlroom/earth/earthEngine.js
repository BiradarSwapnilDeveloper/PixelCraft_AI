/**
 * PixelCraft AI — Cinema-Grade 3D Space & Google-Earth Zoom Engine
 * Real-time astronomical rendering (Sun, Moon phase + Earthshine, 23.44° tilt, GMST rotation,
 * Yale Bright Star Catalog, Milky Way, Keplerian planets, live NASA/EUMETSAT cloud mosaic,
 * progressive Esri World Imagery spherical tile quadtree, ACES tone mapping, HDR-like glare).
 *
 * NOTE: Zero fake/sample telemetry. Zero auto-ghosting or hide-UI modes.
 */
(function (root) {
  const E = root.EarthEphemeris;
  const R = 100; // Earth visual radius in scene units
  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;

  // Convert real B-V color index to approximate blackbody sRGB
  function bvToRgb(bvRaw) {
    let bv = parseFloat(bvRaw);
    if (!Number.isFinite(bv)) bv = 0.65;
    bv = Math.max(-0.4, Math.min(2.0, bv));
    let r = 1, g = 1, b = 1;
    if (bv < 0.0) {
      const t = (bv + 0.4) / 0.4;
      r = 0.61 + 0.39 * t;
      g = 0.72 + 0.28 * t;
      b = 1.0;
    } else if (bv < 0.4) {
      const t = bv / 0.4;
      r = 0.88 + 0.12 * t;
      g = 0.92 + 0.06 * t;
      b = 1.0 - 0.06 * t;
    } else if (bv < 1.0) {
      const t = (bv - 0.4) / 0.6;
      r = 1.0;
      g = 0.96 - 0.14 * t;
      b = 0.92 - 0.28 * t;
    } else {
      const t = (bv - 1.0) / 1.0;
      r = 1.0;
      g = 0.82 - 0.30 * t;
      b = 0.64 - 0.26 * t;
    }
    return [r, g, b];
  }

  function geoToVec3(lat, lon, rad = R) {
    const p = E.geoToVector3(lat, lon, rad);
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  function vec3ToGeo(v) {
    return E.vector3ToGeo(v.x, v.y, v.z);
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  // Convert Three.js tile spherical Mercator patch (x, y, z) to curved BufferGeometry
  function buildTilePatchGeometry(tx, ty, zoom, radius = R * 1.0014, segs = 12) {
    const n = Math.pow(2, zoom);
    const lonLeft = (tx / n) * 360 - 180;
    const lonRight = ((tx + 1) / n) * 360 - 180;
    const mercLat = (yTile) => Math.atan(Math.sinh(Math.PI * (1 - 2 * yTile / n))) * RAD;
    const latTop = mercLat(ty);
    const latBot = mercLat(ty + 1);

    const verts = [];
    const uvs = [];
    const indices = [];
    for (let iy = 0; iy <= segs; iy++) {
      const vFrac = iy / segs;
      const lat = latTop + (latBot - latTop) * vFrac;
      for (let ix = 0; ix <= segs; ix++) {
        const uFrac = ix / segs;
        const lon = lonLeft + (lonRight - lonLeft) * uFrac;
        const p = E.geoToVector3(lat, lon, radius);
        verts.push(p.x, p.y, p.z);
        uvs.push(uFrac, 1 - vFrac);
      }
    }
    const stride = segs + 1;
    for (let iy = 0; iy < segs; iy++) {
      for (let ix = 0; ix < segs; ix++) {
        const a = iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        // Outward CCW winding matching SphereGeometry
        indices.push(a, c, b, b, c, d);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  function lonLatToTile(lat, lon, z) {
    const n = Math.pow(2, z);
    const safeLat = clamp(lat, -84.5, 84.5);
    const x = Math.floor(((lon + 180) / 360) * n);
    const rad = safeLat * DEG;
    const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
    return {
      x: ((x % n) + n) % n,
      y: clamp(y, 0, n - 1)
    };
  }

  function createEarthEngine(container, callbacks = {}) {
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x010308, 1);

    const maxTexSize = renderer.capabilities.maxTextureSize || 4096;
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);

    let qualityMode = 'auto';
    let currentDpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, container.clientWidth / Math.max(1, container.clientHeight), 0.8, 35000);

    // Master reference groups:
    // worldRoot tilts by 23.44° ONLY in Space-Orbit mode; in Geo-Lock mode stays level for easy admin ops
    const worldRoot = new THREE.Group();
    scene.add(worldRoot);

    // celestialGroup holds Milky Way, Real Star Catalog, Planets, Sun, Moon (rotates relative to Earth in Geo-Lock!)
    const celestialGroup = new THREE.Group();
    worldRoot.add(celestialGroup);

    // earthGroup holds Surface, Tile Patches, Clouds, Atmosphere, Auroras, Telemetry Layer
    const earthGroup = new THREE.Group();
    worldRoot.add(earthGroup);

    // Overlay group attached inside earthGroup for pins, pillars, borders, arcs, ISS
    const telemetryGroup = new THREE.Group();
    earthGroup.add(telemetryGroup);

    // Engine state
    const engineState = {
      frameMode: 'geo', // 'geo' | 'space'
      styleMode: 0,     // 0 Satellite, 1 Cyber, 2 Thermal, 3 Glass
      stylePrev: 0,
      styleMorph: 1,
      followDusk: false,
      autoTour: false,
      cloudsVisible: true,
      bordersVisible: true,
      labelsVisible: true,
      tileDetail: true,
      moonOrbitVisible: true,
      planetsVisible: true,
      gridVisible: false,
      issVisible: true,
      simTimeMs: null, // null = live Date.now(); number = DVR scrubbed timestamp
      spaceIntroActive: true,
      contextLost: false,
      paused: false
    };

    // Camera spherical state around origin (lat/lon in Earth frame!)
    const camState = {
      lat: 20.0,
      lon: 74.0,
      dist: R * 5.2,        // Starts zoomed out slightly for 3s cold-open dive!
      targetLat: 20.0,
      targetLon: 74.0,
      targetDist: R * 3.05,
      tiltDeg: 0,           // Horizon tilt (0 = nadir straight down, up to 52 deg)
      targetTiltDeg: 0,
      velLat: 0,
      velLon: 0,
      velDist: 0,
      dragging: false,
      tilting: false,
      lastX: 0,
      lastY: 0
    };

    // Smooth Bezier fly-to state
    let flyAnim = null;
    let coldOpenStart = performance.now();
    let lastFrameTime = performance.now();
    let fpsFrames = 0;
    let fpsAcc = 0;
    let measuredFps = 60;
    let ephem = E.computeState(new Date());
    let lastEphemUpdate = 0;
    let cloudSourceInfo = { source: 'Bundled Static Cloud Fallback', capturedAt: '', isFallback: true };

    // Dynamic thermal heatmap canvas texture (populated ONLY from real active/historical sessions!)
    const heatCanvas = document.createElement('canvas');
    heatCanvas.width = 512;
    heatCanvas.height = 256;
    const heatCtx = heatCanvas.getContext('2d');
    heatCtx.fillStyle = '#000';
    heatCtx.fillRect(0, 0, 512, 256);
    const heatTexture = new THREE.CanvasTexture(heatCanvas);
    heatTexture.minFilter = THREE.LinearFilter;
    heatTexture.magFilter = THREE.LinearFilter;

    // Texture Loader
    const texLoader = new THREE.TextureLoader();
    texLoader.crossOrigin = 'anonymous';
    function loadTex(url, isColor = true) {
      return new Promise(resolve => {
        texLoader.load(
          url,
          tex => {
            if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = maxAniso;
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            tex.needsUpdate = true;
            resolve(tex);
          },
          undefined,
          () => resolve(null)
        );
      });
    }

    // 1. EARTH SURFACE (Custom GLSL Shader: Day / Night / Twilight / Specular Ocean / DEM Relief / 4 Styles + Morph Wave)
    const earthUniforms = {
      uDayMap: { value: null },
      uNightMap: { value: null },
      uBumpMap: { value: null },
      uWaterMap: { value: null },
      uHeatMap: { value: heatTexture },
      uSunDir: { value: new THREE.Vector3(ephem.sun.dirGeo.x, ephem.sun.dirGeo.y, ephem.sun.dirGeo.z) },
      uTime: { value: 0 },
      uStyleA: { value: 0 },
      uStyleB: { value: 0 },
      uMorph: { value: 1.0 },
      uGridOpacity: { value: 0.0 },
      uCloudOpacity: { value: 0.72 },
      uCloudMap: { value: null },
      uCloudShift: { value: 0.0 },
      uHasDay: { value: 0.0 }
    };

    const earthMat = new THREE.ShaderMaterial({
      uniforms: earthUniforms,
      transparent: true,
      extensions: { derivatives: true },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;
        void main() {
          vUv = uv;
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform sampler2D uDayMap;
        uniform sampler2D uNightMap;
        uniform sampler2D uBumpMap;
        uniform sampler2D uWaterMap;
        uniform sampler2D uHeatMap;
        uniform sampler2D uCloudMap;
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform float uStyleA;
        uniform float uStyleB;
        uniform float uMorph;
        uniform float uGridOpacity;
        uniform float uCloudOpacity;
        uniform float uCloudShift;
        uniform float uHasDay;

        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;

        // Screen-space tangentless bump normal for sharp Himalayan/Andean terminator shadows
        vec3 perturbNormal(vec3 N, vec3 pos, vec2 uv, float scale) {
          float h = texture2D(uBumpMap, uv).r;
          vec3 dpdx = dFdx(pos);
          vec3 dpdy = dFdy(pos);
          float dhdx = dFdx(h);
          float dhdy = dFdy(h);
          vec3 r1 = cross(dpdy, N);
          vec3 r2 = cross(N, dpdx);
          float det = dot(dpdx, r1);
          if (abs(det) < 1e-6) return N;
          vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
          return normalize(abs(det) * N - grad * scale);
        }

        // Lat/Lon hairline graticule
        float graticuleMask(vec3 p) {
          vec3 n = normalize(p);
          float lat = asin(clamp(n.y, -1.0, 1.0)) * 57.29578;
          float lon = atan(n.z, -n.x) * 57.29578 - 180.0;
          float latLine = abs(fract(lat / 15.0 + 0.5) - 0.5) * 15.0;
          float lonLine = abs(fract(lon / 15.0 + 0.5) - 0.5) * 15.0;
          float w = 0.08 + fwidth(lat) * 0.65;
          float gLat = 1.0 - smoothstep(0.0, w, latLine);
          float gLon = 1.0 - smoothstep(0.0, w, lonLine);
          return max(gLat, gLon);
        }

        vec4 evalStyle(float styleId, vec3 N, vec3 Nb, vec3 V, vec3 L, float water, vec3 dayCol, vec3 nightCol, float ndotlBase) {
          float ndotl = dot(Nb, L);
          float dayFactor = smoothstep(-0.14, 0.19, ndotlBase);
          float nightFactor = 1.0 - smoothstep(-0.20, 0.08, ndotlBase);
          float twT = (ndotlBase + 0.025) / 0.11;
          float twilight = exp(-(twT * twT));

          // Soft cloud shadow on sunlit side (subtle depth!)
          vec2 cUv = vec2(fract(vUv.x + uCloudShift), vUv.y);
          float cShadow = texture2D(uCloudMap, cUv).a * uCloudOpacity * 0.28 * dayFactor;

          // 0: Satellite Live (Photorealistic Google-Earth + NASA Cupola look)
          if (styleId < 0.5) {
            float diffuse = max(ndotl, 0.0);
            float softDay = diffuse * 0.94 + dayFactor * 0.09;
            // Atmospheric warmth on low sun angles
            vec3 sunTint = mix(vec3(1.0, 0.72, 0.48), vec3(1.0, 0.99, 0.97), smoothstep(0.0, 0.42, ndotlBase));
            vec3 lit = dayCol * sunTint * softDay * (1.0 - cShadow);

            // Real ocean specular sun glint
            vec3 H = normalize(L + V);
            float specTight = pow(max(dot(N, H), 0.0), 82.0) * water * dayFactor;
            float specBroad = pow(max(dot(N, H), 0.0), 14.0) * water * dayFactor;
            lit += vec3(1.0, 0.90, 0.74) * (specTight * 0.65 + specBroad * 0.14);

            // Cool faint moonlight / earthshine ambient on dark side so oceans/continents stay subtly legible
            vec3 darkAmbient = dayCol * vec3(0.045, 0.068, 0.125) * (1.0 - water * 0.35);

            // Warm golden sodium-vapor city lights strictly on land & night side
            vec3 cities = nightCol * vec3(1.22, 0.96, 0.68) * (1.0 - water * 0.85) * nightFactor * 1.48;

            // Dusk/Dawn golden-amber scattering band hugging terminator
            vec3 twiCol = mix(vec3(0.95, 0.38, 0.14), vec3(0.28, 0.55, 0.98), clamp(ndotlBase * 4.0 + 0.5, 0.0, 1.0));
            vec3 twiAdd = twiCol * twilight * (0.14 + 0.14 * water);

            // Delicate atmospheric blue horizon Fresnel
            float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 3.2);
            vec3 rim = vec3(0.28, 0.62, 1.0) * fres * (0.20 + 0.55 * dayFactor);

            return vec4(lit + darkAmbient + cities + twiAdd + rim, 1.0);
          }

          // 1: Cyber Tactical (Obsidian Ocean + Glowing Coastlines + Muted Gold Cities)
          if (styleId < 1.5) {
            float coast = clamp(length(vec2(dFdx(water), dFdy(water))) * 6.0, 0.0, 1.0);
            float land = 1.0 - water;
            vec3 base = mix(vec3(0.015, 0.045, 0.09), vec3(0.008, 0.016, 0.036), water);
            base += vec3(0.02, 0.11, 0.16) * land * (0.35 + 0.45 * max(ndotl, 0.0));
            base += vec3(0.05, 0.85, 0.96) * coast * 0.9;
            base += nightCol * vec3(1.0, 0.72, 0.35) * land * (0.55 + 0.65 * nightFactor);
            float g = graticuleMask(vLocalPos);
            base += vec3(0.08, 0.55, 0.85) * g * 0.14;
            float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.8);
            base += vec3(0.1, 0.78, 1.0) * fres * 0.38;
            return vec4(base, 1.0);
          }

          // 2: Thermal Density (Real live/historical heat bloom!)
          if (styleId < 2.5) {
            float land = 1.0 - water;
            float heat = texture2D(uHeatMap, vUv).r;
            vec3 base = mix(vec3(0.012, 0.028, 0.068), vec3(0.03, 0.055, 0.11), land);
            base *= (0.55 + 0.45 * max(ndotlBase, 0.0));
            vec3 hCol = mix(vec3(0.04, 0.28, 0.75), vec3(0.15, 0.92, 0.76), smoothstep(0.02, 0.32, heat));
            hCol = mix(hCol, vec3(0.98, 0.72, 0.18), smoothstep(0.32, 0.65, heat));
            hCol = mix(hCol, vec3(1.0, 0.25, 0.22), smoothstep(0.65, 1.0, heat));
            base += hCol * smoothstep(0.01, 0.9, heat) * 1.45;
            float coast = clamp(length(vec2(dFdx(water), dFdy(water))) * 4.5, 0.0, 1.0);
            base += vec3(0.35, 0.65, 0.95) * coast * 0.28;
            return vec4(base, 1.0);
          }

          // 3: Minimal Glass (Translucent Sapphire Blueprint)
          float land = 1.0 - water;
          float coast = clamp(length(vec2(dFdx(water), dFdy(water))) * 5.0, 0.0, 1.0);
          float g = graticuleMask(vLocalPos);
          float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.5);
          vec3 base = vec3(0.04, 0.12, 0.25) + vec3(0.12, 0.36, 0.62) * land * 0.35;
          base += vec3(0.55, 0.85, 1.0) * (coast * 0.55 + g * 0.20 + fres * 0.55);
          float alpha = clamp(0.38 + coast * 0.45 + fres * 0.42 + land * 0.14, 0.35, 0.92);
          return vec4(base, alpha);
        }

        void main() {
          vec3 N = normalize(vNormalWorld);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);

          vec3 dayCol = uHasDay > 0.5 ? texture2D(uDayMap, vUv).rgb : vec3(0.08, 0.22, 0.45);
          vec3 nightCol = texture2D(uNightMap, vUv).rgb;
          float water = smoothstep(0.25, 0.72, texture2D(uWaterMap, vUv).r);
          float bumpStrength = mix(1.55, 0.25, water);
          vec3 Nb = perturbNormal(N, vWorldPos, vUv, bumpStrength);
          float ndotlBase = dot(N, L);

          vec4 colB = evalStyle(uStyleB, N, Nb, V, L, water, dayCol, nightCol, ndotlBase);
          vec4 outCol = colB;

          if (uMorph < 0.999) {
            vec4 colA = evalStyle(uStyleA, N, Nb, V, L, water, dayCol, nightCol, ndotlBase);
            // Smooth terminator-style scanning wave across Earth latitude/longitude
            float wave = (normalize(vLocalPos).x * 0.5 + 0.5);
            float edge = uMorph * 1.25 - 0.125;
            float blend = smoothstep(edge - 0.08, edge + 0.08, wave);
            outCol = mix(colB, colA, blend);
            float scT = (wave - edge) / 0.018;
            float scanLine = exp(-(scT * scT));
            outCol.rgb += vec3(0.35, 0.85, 1.0) * scanLine * 0.55;
          }

          if (uGridOpacity > 0.005) {
            float g = graticuleMask(vLocalPos);
            outCol.rgb += vec3(0.45, 0.78, 1.0) * g * uGridOpacity * 0.35;
          }

          gl_FragColor = outCol;
        }
      `
    });

    const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 96), earthMat);
    earthGroup.add(earthMesh);

    // 2. CLOUD SPHERE (Real live satellite feed proxy w/ graceful static fallback, fades gently on close zoom!)
    const cloudUniforms = {
      uCloudMap: { value: null },
      uSunDir: { value: earthUniforms.uSunDir.value },
      uOpacity: { value: 0.78 },
      uShift: { value: 0.0 }
    };
    const cloudMat = new THREE.ShaderMaterial({
      uniforms: cloudUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        void main() {
          vUv = uv;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uCloudMap;
        uniform vec3 uSunDir;
        uniform float uOpacity;
        uniform float uShift;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        void main() {
          vec2 uv = vec2(fract(vUv.x + uShift), vUv.y);
          vec4 c = texture2D(uCloudMap, uv);
          float cov = max(c.a, dot(c.rgb, vec3(0.333)) * c.a);
          if (cov < 0.04) discard;
          float ndotl = dot(normalize(vNormalWorld), normalize(uSunDir));
          float day = smoothstep(-0.18, 0.25, ndotl);
          float dkT = (ndotl + 0.02) / 0.12;
          float dusk = exp(-(dkT * dkT));
          vec3 col = mix(vec3(0.06, 0.09, 0.16), vec3(0.96, 0.98, 1.0), day);
          col = mix(col, vec3(1.0, 0.62, 0.36), dusk * 0.45);
          float alpha = smoothstep(0.05, 0.85, cov) * uOpacity * mix(0.28, 0.92, day);
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(R * 1.011, 96, 64), cloudMat);
    earthGroup.add(cloudMesh);

    // 3. ATMOSPHERE SHELL (Rayleigh sky-blue outer halo + twilight amber scatter)
    const atmosUniforms = {
      uSunDir: { value: earthUniforms.uSunDir.value },
      uIntensity: { value: 1.0 }
    };
    const atmosOuterMat = new THREE.ShaderMaterial({
      uniforms: atmosUniforms,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform float uIntensity;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalWorld);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          float rim = pow(max(0.0, 0.64 - dot(N, -V)), 3.2);
          float sunSide = smoothstep(-0.35, 0.55, dot(N, L));
          float adT = (dot(N, L) + 0.05) / 0.28;
          float dusk = exp(-(adT * adT));
          vec3 col = mix(vec3(0.08, 0.22, 0.58), vec3(0.32, 0.68, 1.0), sunSide);
          col = mix(col, vec3(1.0, 0.48, 0.22), dusk * 0.28);
          float alpha = rim * mix(0.28, 1.15, sunSide) * uIntensity;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const atmosOuter = new THREE.Mesh(new THREE.SphereGeometry(R * 1.11, 96, 64), atmosOuterMat);
    earthGroup.add(atmosOuter);

    // 4. POLAR AURORA OVALS (Night-side Borealis & Australis animated curtains!)
    const auroraUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: earthUniforms.uSunDir.value },
      uOpacity: { value: 0.72 }
    };
    const auroraMat = new THREE.ShaderMaterial({
      uniforms: auroraUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vLocalPos;
        void main() {
          vUv = uv;
          vLocalPos = position;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vLocalPos;
        void main() {
          vec3 n = normalize(vLocalPos);
          float absLat = abs(asin(clamp(n.y, -1.0, 1.0)) * 57.29578);
          float ovT = (absLat - 67.5) / 4.2;
          float oval = exp(-(ovT * ovT));
          if (oval < 0.03) discard;
          float lon = atan(n.z, -n.x);
          float wave = sin(lon * 7.0 + uTime * 0.45) * 0.5 + 0.5;
          float wave2 = sin(lon * 13.0 - uTime * 0.28 + sin(lon * 3.0) * 1.5) * 0.5 + 0.5;
          float night = 1.0 - smoothstep(-0.22, 0.14, dot(normalize(vNormalWorld), normalize(uSunDir)));
          vec3 col = mix(vec3(0.08, 0.92, 0.58), vec3(0.55, 0.28, 0.95), wave2 * 0.48);
          float alpha = oval * (0.28 + 0.72 * wave * wave2) * night * uOpacity * 0.52;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const auroraShell = new THREE.Mesh(new THREE.SphereGeometry(R * 1.022, 96, 64), auroraMat);
    earthGroup.add(auroraShell);

    // 5. PROGRESSIVE GOOGLE-EARTH SPHERICAL TILE QUADTREE GROUP
    const tileGroup = new THREE.Group();
    earthGroup.add(tileGroup);
    const tileCache = new Map(); // key -> { mesh, lastUsed, abort }
    let tileInFlight = 0;
    const TILE_MAX_CONCURRENT = 6;
    const TILE_MAX_CACHE = 96;
    let lastTileUpdate = 0;

    function clearAllTiles() {
      for (const [, entry] of tileCache.entries()) {
        if (entry.abort) try { entry.abort.abort(); } catch (_) {}
        if (entry.mesh) {
          tileGroup.remove(entry.mesh);
          entry.mesh.geometry.dispose();
          if (entry.mesh.material.map) entry.mesh.material.map.dispose();
          entry.mesh.material.dispose();
        }
      }
      tileCache.clear();
      tileInFlight = 0;
    }

    function updateGoogleEarthTiles(nowMs) {
      if (nowMs - lastTileUpdate < 240) return;
      lastTileUpdate = nowMs;
      const altRatio = camState.dist / R;
      const active = engineState.tileDetail && engineState.styleMode === 0 && altRatio < 1.92;
      tileGroup.visible = active;
      if (!active) return;

      let z = 4;
      if (altRatio < 1.07) z = 9;
      else if (altRatio < 1.12) z = 8;
      else if (altRatio < 1.20) z = 7;
      else if (altRatio < 1.35) z = 6;
      else if (altRatio < 1.60) z = 5;

      const center = lonLatToTile(camState.lat, camState.lon, z);
      const n = Math.pow(2, z);
      const span = z >= 8 ? 2 : 2;
      const desired = new Set();

      for (let dy = -span; dy <= span; dy++) {
        const ty = center.y + dy;
        if (ty < 0 || ty >= n) continue;
        for (let dx = -span; dx <= span; dx++) {
          const tx = ((center.x + dx) % n + n) % n;
          const key = `${z}/${tx}/${ty}`;
          desired.add(key);
          const existing = tileCache.get(key);
          if (existing) {
            existing.lastUsed = nowMs;
            if (existing.mesh) {
              existing.mesh.visible = true;
              if (existing.mesh.material.opacity < 1) {
                existing.mesh.material.opacity = Math.min(1, existing.mesh.material.opacity + 0.16);
              }
            }
          } else if (tileInFlight < TILE_MAX_CONCURRENT) {
            tileInFlight++;
            const entry = { mesh: null, lastUsed: nowMs, z, tx, ty, abort: new AbortController() };
            tileCache.set(key, entry);
            const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`;
            fetch(url, { signal: entry.abort.signal, mode: 'cors' })
              .then(r => (r.ok ? r.blob() : null))
              .then(blob => {
                if (!blob || !tileCache.has(key)) return;
                return createImageBitmap(blob).then(bmp => {
                  if (!tileCache.has(key)) { bmp.close(); return; }
                  const tex = new THREE.Texture(bmp);
                  tex.colorSpace = THREE.SRGBColorSpace;
                  tex.anisotropy = Math.min(4, maxAniso);
                  tex.wrapS = THREE.ClampToEdgeWrapping;
                  tex.wrapT = THREE.ClampToEdgeWrapping;
                  tex.needsUpdate = true;
                  const geom = buildTilePatchGeometry(tx, ty, z, R * 1.0018 + (z * 0.015), 10);
                  const mat = new THREE.MeshBasicMaterial({
                    map: tex,
                    transparent: true,
                    opacity: 0.05,
                    depthWrite: false
                  });
                  // Subtle sunlight shading multiplier handled softly via material color!
                  const sunDot = geoToVec3(camState.lat, camState.lon, 1).dot(earthUniforms.uSunDir.value);
                  const lightVal = clamp(0.18 + Math.max(0, sunDot + 0.12) * 0.92, 0.18, 1.0);
                  mat.color.setRGB(lightVal, lightVal * (sunDot < 0.18 ? 0.96 : 1.0), lightVal * (sunDot < 0.1 ? 1.08 : 1.0));
                  const mesh = new THREE.Mesh(geom, mat);
                  entry.mesh = mesh;
                  tileGroup.add(mesh);
                });
              })
              .catch(() => {
                // Silent graceful fallback to bundled 8K/4K NASA base map!
                tileCache.delete(key);
              })
              .finally(() => {
                tileInFlight = Math.max(0, tileInFlight - 1);
              });
          }
        }
      }

      // Fade/hide non-desired zoom tiles smoothly & evict LRU
      for (const [key, entry] of tileCache.entries()) {
        if (!desired.has(key)) {
          if (entry.mesh) {
            if (entry.z !== z) entry.mesh.visible = false;
            else entry.mesh.visible = false;
          }
          if (entry.mesh && Math.abs((entry.z || z) - z) > 1 && nowMs - entry.lastUsed > 4000) {
            tileGroup.remove(entry.mesh);
            entry.mesh.geometry.dispose();
            if (entry.mesh.material.map) entry.mesh.material.map.dispose();
            entry.mesh.material.dispose();
            tileCache.delete(key);
          }
        } else if (entry.mesh) {
          const sunDot = geoToVec3(camState.lat, camState.lon, 1).dot(earthUniforms.uSunDir.value);
          const lightVal = clamp(0.16 + Math.max(0, sunDot + 0.16) * 0.94, 0.16, 1.0);
          entry.mesh.material.color.setRGB(lightVal, lightVal, lightVal * (sunDot < 0.05 ? 1.1 : 1.0));
        }
      }
      if (tileCache.size > TILE_MAX_CACHE) {
        const sorted = Array.from(tileCache.entries()).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
        for (let i = 0; i < sorted.length - TILE_MAX_CACHE; i++) {
          const [k, ent] = sorted[i];
          if (ent.abort) try { ent.abort.abort(); } catch (_) {}
          if (ent.mesh) {
            tileGroup.remove(ent.mesh);
            ent.mesh.geometry.dispose();
            if (ent.mesh.material.map) ent.mesh.material.map.dispose();
            ent.mesh.material.dispose();
          }
          tileCache.delete(k);
        }
      }
    }

    // 6. REAL MILKY WAY BACKGROUND SPHERE (Dynamic exposure dims near sunlit Earth!)
    const milkyUniforms = {
      uMap: { value: null },
      uExposure: { value: 0.72 }
    };
    const milkyMat = new THREE.ShaderMaterial({
      uniforms: milkyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uExposure;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(uMap, vUv).rgb;
          // Rich deep-space contrast (never flat grey!)
          c = pow(max(c, vec3(0.0)), vec3(1.42)) * uExposure;
          c += vec3(0.0025, 0.0055, 0.014);
          gl_FragColor = vec4(c, 1.0);
        }
      `
    });
    const milkySphere = new THREE.Mesh(new THREE.SphereGeometry(12000, 48, 32), milkyMat);
    // Align galactic dust band cleanly with sky coordinates
    milkySphere.rotation.set(0.45, 0.9, -0.5);
    celestialGroup.add(milkySphere);

    // 7. REAL YALE BRIGHT STAR CATALOG (`stars-bsc.json`) + Deep Faint Field
    const starUniforms = {
      uTime: { value: 0 },
      uExposure: { value: 1.0 },
      uPixelRatio: { value: currentDpr }
    };
    let brightStars = null;
    async function loadRealStars() {
      try {
        const res = await fetch('/controlroom-assets/earth/assets/stars-bsc.json');
        if (!res.ok) return;
        const geojson = await res.json();
        const feats = (geojson && geojson.features) || [];
        const positions = [];
        const colors = [];
        const sizes = [];
        const phases = [];
        const starDist = 8500;
        for (const f of feats) {
          const coords = f.geometry && f.geometry.coordinates;
          if (!coords || coords.length < 2) continue;
          const ra = coords[0]; // degrees (already -180..180 matching lon!)
          const dec = coords[1];
          const mag = Number(f.properties?.mag ?? 5.5);
          const p = E.geoToVector3(dec, ra, starDist);
          positions.push(p.x, p.y, p.z);
          const [cr, cg, cb] = bvToRgb(f.properties?.bv);
          const lum = clamp(1.38 - (mag + 1.46) * 0.145, 0.22, 1.35);
          colors.push(cr * lum, cg * lum, cb * lum);
          sizes.push(clamp((6.6 - mag) * 2.1, 1.8, 17.5));
          phases.push((f.id || 1) * 1.73);
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
        geom.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
        geom.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
        const mat = new THREE.ShaderMaterial({
          uniforms: starUniforms,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          vertexShader: `
            attribute vec3 aColor;
            attribute float aSize;
            attribute float aPhase;
            uniform float uTime;
            uniform float uPixelRatio;
            varying vec3 vColor;
            varying float vTwinkle;
            void main() {
              vColor = aColor;
              vTwinkle = 0.86 + 0.14 * sin(uTime * (0.9 + fract(aPhase) * 1.6) + aPhase);
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              gl_PointSize = aSize * uPixelRatio;
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: `
            uniform float uExposure;
            varying vec3 vColor;
            varying float vTwinkle;
            void main() {
              vec2 uv = gl_PointCoord - 0.5;
              float d = length(uv) * 2.0;
              if (d > 1.0) discard;
              float core = exp(-d * d * 7.5);
              float halo = exp(-d * 3.0) * 0.42;
              float alpha = (core + halo) * vTwinkle * uExposure;
              gl_FragColor = vec4(vColor * (1.0 + core * 0.45), alpha);
            }
          `
        });
        brightStars = new THREE.Points(geom, mat);
        celestialGroup.add(brightStars);
      } catch (_) {}
    }

    // 8. REAL SUN + VOLUMETRIC CORONA SPRITE
    const sunGroup = new THREE.Group();
    celestialGroup.add(sunGroup);
    const sunCanvas = document.createElement('canvas');
    sunCanvas.width = 512;
    sunCanvas.height = 512;
    const sCtx = sunCanvas.getContext('2d');
    const sg = sCtx.createRadialGradient(256, 256, 8, 256, 256, 256);
    sg.addColorStop(0.0, 'rgba(255, 255, 248, 1)');
    sg.addColorStop(0.06, 'rgba(255, 244, 210, 0.98)');
    sg.addColorStop(0.16, 'rgba(255, 200, 120, 0.52)');
    sg.addColorStop(0.38, 'rgba(255, 145, 65, 0.12)');
    sg.addColorStop(0.70, 'rgba(130, 175, 255, 0.03)');
    sg.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    sCtx.fillStyle = sg;
    sCtx.fillRect(0, 0, 512, 512);
    // Subtle anamorphic optical streak
    sCtx.save();
    sCtx.globalCompositeOperation = 'lighter';
    const streak = sCtx.createLinearGradient(0, 256, 512, 256);
    streak.addColorStop(0, 'rgba(160,205,255,0)');
    streak.addColorStop(0.45, 'rgba(255,220,170,0.22)');
    streak.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    streak.addColorStop(0.55, 'rgba(255,220,170,0.22)');
    streak.addColorStop(1, 'rgba(160,205,255,0)');
    sCtx.fillStyle = streak;
    sCtx.fillRect(0, 251, 512, 10);
    sCtx.restore();
    const sunTex = new THREE.CanvasTexture(sunCanvas);
    const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sunTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    sunSprite.scale.set(1700, 1700, 1);
    sunGroup.add(sunSprite);

    // 9. REAL MOON (True LRO Albedo + Exact Sun-Driven Lunar Phase + Earthshine!)
    const moonUniforms = {
      uMap: { value: null },
      uSunDir: { value: earthUniforms.uSunDir.value },
      uEarthDir: { value: new THREE.Vector3(0, 0, 1) }
    };
    const moonMat = new THREE.ShaderMaterial({
      uniforms: moonUniforms,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        void main() {
          vUv = uv;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform vec3 uSunDir;
        uniform vec3 uEarthDir;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        void main() {
          vec3 N = normalize(vNormalWorld);
          vec3 albedo = texture2D(uMap, vUv).rgb;
          float ndotl = dot(N, normalize(uSunDir));
          float lit = smoothstep(-0.04, 0.14, ndotl) * max(ndotl, 0.0) * 1.38;
          // Subtle blue Earthshine illuminating the shadowed lunar limb!
          float earthShine = max(dot(N, normalize(uEarthDir)), 0.0) * 0.075;
          vec3 col = albedo * (vec3(1.0, 0.98, 0.94) * lit + vec3(0.32, 0.56, 0.96) * earthShine);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(R * 0.24, 48, 36), moonMat);
    celestialGroup.add(moonMesh);

    // Moon dashed real orbital inclination track
    const moonOrbitLine = (() => {
      const pts = [];
      for (let i = 0; i <= 160; i++) {
        const ang = (i / 160) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(ang) * R * 6.2, 0, Math.sin(ang) * R * 6.2));
      }
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      const m = new THREE.LineBasicMaterial({ color: 0x6ec6ff, transparent: true, opacity: 0.13 });
      return new THREE.LineLoop(g, m);
    })();
    moonOrbitLine.rotation.x = 5.14 * DEG; // Real 5.14° lunar orbital inclination!
    celestialGroup.add(moonOrbitLine);

    // 10. REAL SOLAR SYSTEM PLANETS (Venus, Mars, Jupiter, Saturn — fade in when zoomed out!)
    const planetObjects = [];
    const planetDist = 5200;
    ['venus', 'mars', 'jupiter', 'saturn'].forEach(pid => {
      const mat = new THREE.SpriteMaterial({
        map: sunTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const sp = new THREE.Sprite(mat);
      celestialGroup.add(sp);
      planetObjects.push({ id: pid, sprite: sp, name: pid[0].toUpperCase() + pid.slice(1), distAU: 0 });
    });

    // Update Sun, Moon, Planets, GMST & axial tilt from exact astronomical ephemeris
    function updateAstronomy(dateObj) {
      ephem = E.computeState(dateObj);
      const sVec = new THREE.Vector3(ephem.sun.dirGeo.x, ephem.sun.dirGeo.y, ephem.sun.dirGeo.z).normalize();
      const mVec = new THREE.Vector3(ephem.moon.dirGeo.x, ephem.moon.dirGeo.y, ephem.moon.dirGeo.z).normalize();

      earthUniforms.uSunDir.value.copy(sVec);
      // Wait: worldRoot rotates in Space mode; keep uSunDir in WORLD space!
      if (engineState.frameMode === 'space') {
        const gmstRad = ephem.gmstDeg * DEG;
        const eqSun = new THREE.Vector3(ephem.sun.dirEq.x, ephem.sun.dirEq.y, ephem.sun.dirEq.z).normalize();
        const eqMoon = new THREE.Vector3(ephem.moon.dirEq.x, ephem.moon.dirEq.y, ephem.moon.dirEq.z).normalize();
        worldRoot.rotation.set(0, 0, E.EARTH_OBLIQUITY_DEG * DEG);
        earthGroup.rotation.y = gmstRad;
        celestialGroup.rotation.y = 0;

        const worldSun = eqSun.clone().applyEuler(worldRoot.rotation).normalize();
        earthUniforms.uSunDir.value.copy(worldSun);
        sunGroup.position.copy(eqSun.clone().multiplyScalar(6800));
        moonMesh.position.copy(eqMoon.clone().multiplyScalar(R * 6.2));
        moonUniforms.uEarthDir.value.copy(eqMoon.clone().negate().applyEuler(worldRoot.rotation).normalize());
      } else {
        worldRoot.rotation.set(0, 0, 0);
        earthGroup.rotation.y = 0;
        // Align celestial sphere so RA/Dec stars rotate smoothly opposite GMST while Earth stays Geo-Locked!
        celestialGroup.rotation.y = -(ephem.gmstDeg * DEG);
        // Place Sun & Moon inside celestialGroup using RA/Dec unit? Simpler: place Sun & Moon directly in scene coords via geo vectors!
        sunGroup.position.copy(sVec.clone().multiplyScalar(6800));
        moonMesh.position.copy(mVec.clone().multiplyScalar(R * 6.2));
        moonUniforms.uEarthDir.value.copy(mVec.clone().negate());
        // Compensate celestialGroup rotation for Sun/Moon children so they match sVec/mVec exactly!
        const inv = -celestialGroup.rotation.y;
        sunGroup.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), inv);
        moonMesh.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), inv);
      }

      // Sync real planet sky positions
      const altRatio = camState.dist / R;
      const planetAlpha = engineState.planetsVisible ? clamp((altRatio - 3.3) / 1.5, 0, 0.92) : 0;
      for (const po of planetObjects) {
        const pd = ephem.planets.find(p => p.id === po.id);
        if (!pd) continue;
        po.name = pd.name;
        po.distAU = pd.distanceAU;
        const pVec = new THREE.Vector3(pd.dirGeo.x, pd.dirGeo.y, pd.dirGeo.z).normalize().multiplyScalar(planetDist);
        if (engineState.frameMode === 'geo') {
          pVec.applyAxisAngle(new THREE.Vector3(0, 1, 0), -celestialGroup.rotation.y);
        } else {
          pVec.set(
            Math.cos(pd.decDeg * DEG) * Math.cos(pd.raDeg * DEG),
            Math.sin(pd.decDeg * DEG),
            -Math.cos(pd.decDeg * DEG) * Math.sin(pd.raDeg * DEG)
          ).normalize().multiplyScalar(planetDist);
        }
        po.sprite.position.copy(pVec);
        po.sprite.material.color.set(pd.color);
        po.sprite.material.opacity = planetAlpha;
        const sc = pd.sizeScale * 38;
        po.sprite.scale.set(sc, sc, 1);
      }

      if (callbacks.onAstronomyUpdate) callbacks.onAstronomyUpdate(ephem);
    }

    // Load textures progressively (local 8K if GPU allows, auto-fallback to 4K!)
    (async () => {
      const want8k = maxTexSize >= 8192 && qualityMode !== 'lite';
      const [dayTex, nightTex, bumpTex, waterTex, cloudFallbackTex, moonTex, milkyTex] = await Promise.all([
        loadTex(want8k ? '/controlroom-assets/earth/assets/earth-day-4k.jpg' : '/controlroom-assets/earth/assets/earth-blue-marble.jpg', true)
          .then(t => t || loadTex('/controlroom-assets/earth/assets/earth-blue-marble.jpg', true)),
        loadTex(want8k ? '/controlroom-assets/earth/assets/earth-night-4k.jpg' : '/controlroom-assets/earth/assets/earth-night.jpg', true)
          .then(t => t || loadTex('/controlroom-assets/earth/assets/earth-night.jpg', true)),
        loadTex('/controlroom-assets/earth/assets/earth-bump-4k.jpg', false)
          .then(t => t || loadTex('/controlroom-assets/earth/assets/earth-topology.png', false)),
        loadTex('/controlroom-assets/earth/assets/earth-water.png', false),
        loadTex('/controlroom-assets/earth/assets/earth-clouds.png', true),
        loadTex('/controlroom-assets/earth/assets/moon-2k.jpg', true)
          .then(t => t || loadTex('/controlroom-assets/earth/assets/moon-albedo.jpg', true)),
        loadTex('/controlroom-assets/earth/assets/milkyway.jpg', true)
      ]);

      if (dayTex) { earthUniforms.uDayMap.value = dayTex; earthUniforms.uHasDay.value = 1.0; }
      if (nightTex) earthUniforms.uNightMap.value = nightTex;
      if (bumpTex) earthUniforms.uBumpMap.value = bumpTex;
      if (waterTex) earthUniforms.uWaterMap.value = waterTex;
      if (cloudFallbackTex) {
        cloudUniforms.uCloudMap.value = cloudFallbackTex;
        earthUniforms.uCloudMap.value = cloudFallbackTex;
      }
      if (moonTex) moonUniforms.uMap.value = moonTex;
      if (milkyTex) milkyUniforms.uMap.value = milkyTex;

      loadRealStars();

      // Upgrade to REAL live satellite cloud mosaic via our cached server proxy!
      fetch('/api/admin/earth/clouds?meta=1', { credentials: 'same-origin' })
        .then(r => (r.ok ? r.json() : null))
        .then(meta => {
          if (meta && meta.success && !meta.isFallback) {
            return loadTex('/api/admin/earth/clouds?t=' + encodeURIComponent(meta.capturedAt || Date.now()), true).then(liveCloud => {
              if (liveCloud) {
                cloudUniforms.uCloudMap.value = liveCloud;
                earthUniforms.uCloudMap.value = liveCloud;
                cloudSourceInfo = { source: meta.source, capturedAt: meta.capturedAt, isFallback: false };
                if (callbacks.onCloudMeta) callbacks.onCloudMeta(cloudSourceInfo);
              }
            });
          }
          if (callbacks.onCloudMeta) callbacks.onCloudMeta(cloudSourceInfo);
        })
        .catch(() => {
          if (callbacks.onCloudMeta) callbacks.onCloudMeta(cloudSourceInfo);
        });
    })();

    // Smooth camera update (handles spherical inertial orbit + horizon tilt + Follow Dusk + Cold Open!)
    function applyCameraPosition() {
      const targetPosLocal = geoToVec3(camState.lat, camState.lon, R);
      const radialDir = targetPosLocal.clone().normalize();
      const northPole = new THREE.Vector3(0, 1, 0);
      let eastDir = new THREE.Vector3().crossVectors(northPole, radialDir);
      if (eastDir.lengthSq() < 1e-5) eastDir.set(1, 0, 0);
      eastDir.normalize();
      const northDir = new THREE.Vector3().crossVectors(radialDir, eastDir).normalize();

      // Horizon tilt shifts camera slightly south and looks slightly north-ahead across the curved blue limb!
      const alt = camState.dist - R;
      const tiltRad = clamp(camState.tiltDeg, 0, 52) * DEG;
      const lookOffset = northDir.clone().multiplyScalar(Math.sin(tiltRad) * alt * 0.72);
      const camOffset = radialDir.clone().multiplyScalar(Math.cos(tiltRad) * camState.dist)
        .sub(northDir.clone().multiplyScalar(Math.sin(tiltRad) * alt * 0.65));

      let pos = camOffset;
      let lookTarget = targetPosLocal.clone().multiplyScalar(tiltRad > 0.02 ? 0.96 : 0).add(lookOffset);
      if (engineState.frameMode === 'space') {
        earthGroup.updateMatrixWorld(true);
        pos = pos.clone().applyMatrix4(earthGroup.matrixWorld);
        lookTarget = lookTarget.clone().applyMatrix4(earthGroup.matrixWorld);
      }
      camera.position.copy(pos);
      camera.up.set(0, 1, 0);
      if (engineState.frameMode === 'space') {
        camera.up.applyEuler(worldRoot.rotation);
      }
      camera.lookAt(lookTarget);
    }

    // Fly-to smooth great-circle Bezier animation
    function flyTo(lat, lon, targetDist = R * 1.55, durationMs = 1500, targetTiltDeg = 0) {
      engineState.spaceIntroActive = false;
      const startLat = camState.lat;
      const startLon = camState.lon;
      const dLon = E.wrap180(lon - startLon);
      const startDist = camState.dist;
      const startTilt = camState.tiltDeg;
      const angularDist = Math.hypot(lat - startLat, dLon);
      const peakDist = Math.max(startDist, targetDist) + Math.min(R * 1.8, (angularDist / 180) * R * 1.9);
      flyAnim = {
        startTime: performance.now(),
        duration: Math.max(450, durationMs),
        startLat, startLon,
        endLat: clamp(lat, -84, 84),
        dLon,
        startDist, endDist: clamp(targetDist, R * 1.045, R * 9.5), peakDist,
        startTilt, endTilt: clamp(targetTiltDeg, 0, 50)
      };
      if (callbacks.onFlyStart) callbacks.onFlyStart(angularDist);
    }

    function cancelFly() {
      flyAnim = null;
      engineState.spaceIntroActive = false;
    }

    // Input handlers (inertial drag, right-drag horizon tilt, pinch zoom, raycast click)
    const dom = renderer.domElement;
    const pointers = new Map();
    let lastPinchDist = 0;
    let downX = 0, downY = 0, movedDist = 0;

    function onPointerDown(e) {
      cancelFly();
      if (engineState.autoTour && callbacks.onUserInterrupt) callbacks.onUserInterrupt();
      dom.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      downX = e.clientX; downY = e.clientY; movedDist = 0;
      camState.lastX = e.clientX; camState.lastY = e.clientY;
      if (e.button === 2 || e.shiftKey) camState.tilting = true;
      else camState.dragging = true;
    }

    function onPointerMove(e) {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const arr = Array.from(pointers.values());
        const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        if (lastPinchDist > 0) {
          const factor = lastPinchDist / Math.max(10, d);
          camState.targetDist = clamp(camState.targetDist * factor, R * 1.045, R * 9.5);
        }
        lastPinchDist = d;
        movedDist = 999;
        return;
      }
      const dx = e.clientX - camState.lastX;
      const dy = e.clientY - camState.lastY;
      camState.lastX = e.clientX;
      camState.lastY = e.clientY;
      movedDist += Math.hypot(dx, dy);

      if (camState.tilting) {
        camState.targetTiltDeg = clamp(camState.targetTiltDeg - dy * 0.25, 0, 52);
        return;
      }
      if (camState.dragging) {
        const altScale = clamp((camState.dist - R) / (R * 2.0), 0.035, 1.35);
        const speed = 0.24 * altScale;
        camState.velLon = -dx * speed;
        camState.velLat = dy * speed;
        camState.targetLon = E.wrap180(camState.targetLon + camState.velLon);
        camState.targetLat = clamp(camState.targetLat + camState.velLat, -84, 84);
        camState.lat = camState.targetLat;
        camState.lon = camState.targetLon;
      } else if (callbacks.onHoverMove) {
        callbacks.onHoverMove(e.clientX, e.clientY);
      }
    }

    function onPointerUp(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) lastPinchDist = 0;
      const wasClick = movedDist < 7 && e.button === 0;
      camState.dragging = false;
      camState.tilting = false;
      if (wasClick && callbacks.onClick) {
        callbacks.onClick(e.clientX, e.clientY);
      }
    }

    function onWheel(e) {
      e.preventDefault();
      cancelFly();
      if (engineState.autoTour && callbacks.onUserInterrupt) callbacks.onUserInterrupt();
      const alt = Math.max(0.03, camState.dist - R);
      const delta = clamp(e.deltaY, -160, 160) * 0.0022;
      const step = alt * delta * 1.15;
      camState.targetDist = clamp(camState.targetDist + step, R * 1.045, R * 9.5);
    }

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', e => e.preventDefault());

    // Resize & WebGL context recovery
    function onResize() {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    window.addEventListener('resize', onResize);
    dom.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      engineState.contextLost = true;
      if (callbacks.onContextLost) callbacks.onContextLost(true);
    });
    dom.addEventListener('webglcontextrestored', () => {
      engineState.contextLost = false;
      if (callbacks.onContextLost) callbacks.onContextLost(false);
    });

    // Raycast helper returning { lat, lon, worldPoint } on Earth surface
    const raycaster = new THREE.Raycaster();
    function screenToEarth(clientX, clientY) {
      const rect = dom.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(earthMesh, false);
      if (!hits.length) return null;
      const wp = hits[0].point.clone();
      const local = earthGroup.worldToLocal(wp.clone());
      const geo = vec3ToGeo(local);
      return { lat: geo.lat, lon: geo.lon, worldPoint: wp };
    }

    // Project 3D point inside earthGroup (or world) to screen coordinates + visibility check (behind horizon!)
    function projectGeoToScreen(lat, lon, rad = R) {
      const local = geoToVec3(lat, lon, rad);
      const world = local.clone();
      if (engineState.frameMode === 'space') world.applyMatrix4(earthGroup.matrixWorld);
      const camToPt = world.clone().sub(camera.position).normalize();
      const normal = world.clone().normalize();
      const visible = normal.dot(camToPt) < 0.08; // Facing camera side of globe
      const proj = world.clone().project(camera);
      const w = container.clientWidth;
      const h = container.clientHeight;
      return {
        x: (proj.x * 0.5 + 0.5) * w,
        y: (-proj.y * 0.5 + 0.5) * h,
        z: proj.z,
        visible: visible && proj.z < 1 && proj.z > -1
      };
    }

    function projectWorldToScreen(worldVec) {
      const proj = worldVec.clone().project(camera);
      return {
        x: (proj.x * 0.5 + 0.5) * container.clientWidth,
        y: (-proj.y * 0.5 + 0.5) * container.clientHeight,
        visible: proj.z < 1 && proj.z > -1
      };
    }

    // Update dynamic thermal canvas heatmap strictly from real session points
    function updateHeatTexture(points = []) {
      heatCtx.fillStyle = '#000';
      heatCtx.fillRect(0, 0, 512, 256);
      heatCtx.globalCompositeOperation = 'lighter';
      for (const p of points) {
        if (p.lat == null || p.lon == null) continue;
        const x = ((p.lon + 180) / 360) * 512;
        const y = ((90 - p.lat) / 180) * 256;
        const weight = clamp(0.18 + Math.log1p(p.activeSeconds || 20) * 0.08, 0.16, 0.65);
        const rad = p.isTrap ? 22 : 16;
        const grad = heatCtx.createRadialGradient(x, y, 0, x, y, rad);
        grad.addColorStop(0, `rgba(255,255,255,${weight})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        heatCtx.fillStyle = grad;
        heatCtx.beginPath();
        heatCtx.arc(x, y, rad, 0, Math.PI * 2);
        heatCtx.fill();
      }
      heatCtx.globalCompositeOperation = 'source-over';
      heatTexture.needsUpdate = true;
    }

    // Smooth terminator-wave style transition
    function setStyleMode(idx) {
      const target = clamp(Math.round(idx), 0, 3);
      if (target === engineState.styleMode) return;
      engineState.stylePrev = engineState.styleMode;
      engineState.styleMode = target;
      engineState.styleMorph = 0.0;
      earthUniforms.uStyleA.value = engineState.stylePrev;
      earthUniforms.uStyleB.value = target;
      earthUniforms.uMorph.value = 0.0;
      atmosUniforms.uIntensity.value = target === 3 ? 0.55 : 1.0;
      auroraMat.uniforms.uOpacity.value = target === 0 ? 0.72 : 0.25;
      if (target !== 0) tileGroup.visible = false;
    }

    // Keyboard flight input tick
    const keysDown = new Set();
    function stepKeyboard(dt) {
      const altScale = clamp((camState.dist - R) / (R * 1.8), 0.08, 1.4);
      const rotSpd = 58 * altScale * dt;
      if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) camState.targetLat = clamp(camState.targetLat + rotSpd, -84, 84);
      if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) camState.targetLat = clamp(camState.targetLat - rotSpd, -84, 84);
      if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) camState.targetLon = E.wrap180(camState.targetLon - rotSpd);
      if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) camState.targetLon = E.wrap180(camState.targetLon + rotSpd);
      if (keysDown.has('KeyQ')) camState.targetDist = clamp(camState.targetDist + (camState.dist - R) * 1.4 * dt, R * 1.045, R * 9.5);
      if (keysDown.has('KeyE')) camState.targetDist = clamp(camState.targetDist - (camState.dist - R) * 1.4 * dt, R * 1.045, R * 9.5);
    }

    // Initial Hero framing centered nicely near the live twilight/India corridor
    function resetHeroView() {
      const duskLon = E.wrap180(ephem.sun.subsolarLon + 90);
      // Show a captivating mix of live terminator + India/Asia/Europe!
      const heroLon = E.wrap180(ephem.sun.subsolarLon + 38);
      flyTo(18, heroLon, R * 3.05, 1400, 0);
    }

    function jumpToTerminator() {
      const duskLon = E.wrap180(ephem.sun.subsolarLon + 90);
      flyTo(14, duskLon, R * 2.15, 1500, 26);
    }

    function captureSnapshotPng() {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    }

    // Main animation loop
    let rafId = null;
    function tick(nowMs) {
      rafId = requestAnimationFrame(tick);
      if (engineState.paused || engineState.contextLost) return;

      const dt = Math.min(0.06, Math.max(0.001, (nowMs - lastFrameTime) / 1000));
      lastFrameTime = nowMs;

      // FPS tracking & Auto DPR Governor
      fpsFrames++;
      fpsAcc += dt;
      if (fpsAcc >= 1.0) {
        measuredFps = Math.round(fpsFrames / fpsAcc);
        fpsFrames = 0; fpsAcc = 0;
        if (qualityMode === 'auto') {
          if (measuredFps < 34 && currentDpr > 1.0) {
            currentDpr = Math.max(1.0, currentDpr - 0.2);
            renderer.setPixelRatio(currentDpr);
            starUniforms.uPixelRatio.value = currentDpr;
          } else if (measuredFps > 54 && currentDpr < Math.min(window.devicePixelRatio || 1, 2.0)) {
            currentDpr = Math.min(Math.min(window.devicePixelRatio || 1, 2.0), currentDpr + 0.15);
            renderer.setPixelRatio(currentDpr);
            starUniforms.uPixelRatio.value = currentDpr;
          }
        }
      }

      // Astronomy clock update (smooth real-time Sun/Moon/Earth rotation or DVR scrub time)
      const activeDate = engineState.simTimeMs !== null ? new Date(engineState.simTimeMs) : new Date();
      if (nowMs - lastEphemUpdate > 1000 || engineState.simTimeMs !== null) {
        lastEphemUpdate = nowMs;
        updateAstronomy(activeDate);
      }

      // 3-second Cinematic Cold-Open Space Dive (skippable on any drag/wheel/click)
      if (engineState.spaceIntroActive) {
        const p = clamp((nowMs - coldOpenStart) / 2900, 0, 1);
        const ease = 1 - Math.pow(1 - p, 3.2);
        camState.dist = R * 5.2 + (R * 3.05 - R * 5.2) * ease;
        camState.targetDist = camState.dist;
        camState.lon = 30 + (ephem.sun.subsolarLon + 38 - 30) * ease;
        camState.targetLon = camState.lon;
        if (p >= 1) {
          engineState.spaceIntroActive = false;
          if (callbacks.onIntroComplete) callbacks.onIntroComplete();
        }
      }

      // Active Fly-To Bezier arc animation
      if (flyAnim) {
        const t = clamp((nowMs - flyAnim.startTime) / flyAnim.duration, 0, 1);
        const ease = 1 - Math.pow(1 - t, 3.2);
        camState.lat = flyAnim.startLat + (flyAnim.endLat - flyAnim.startLat) * ease;
        camState.lon = E.wrap180(flyAnim.startLon + flyAnim.dLon * ease);
        // Quadratic Bezier altitude arc prevents clipping straight through the planet!
        const inv = 1 - ease;
        camState.dist = inv * inv * flyAnim.startDist + 2 * inv * ease * flyAnim.peakDist + ease * ease * flyAnim.endDist;
        camState.tiltDeg = flyAnim.startTilt + (flyAnim.endTilt - flyAnim.startTilt) * ease;
        camState.targetLat = camState.lat;
        camState.targetLon = camState.lon;
        camState.targetDist = camState.dist;
        camState.targetTiltDeg = camState.tiltDeg;
        if (t >= 1) {
          flyAnim = null;
          if (callbacks.onFlyEnd) callbacks.onFlyEnd();
        }
      } else {
        stepKeyboard(dt);
        if (!camState.dragging) {
          camState.velLat *= Math.pow(0.05, dt);
          camState.velLon *= Math.pow(0.05, dt);
          if (Math.abs(camState.velLat) > 0.002) camState.targetLat = clamp(camState.targetLat + camState.velLat * 0.55, -84, 84);
          if (Math.abs(camState.velLon) > 0.002) camState.targetLon = E.wrap180(camState.targetLon + camState.velLon * 0.55);
        }
        if (engineState.followDusk) {
          const duskTargetLon = E.wrap180(ephem.sun.subsolarLon + 90);
          const diff = E.wrap180(duskTargetLon - camState.targetLon);
          camState.targetLon = E.wrap180(camState.targetLon + diff * Math.min(1, dt * 1.2));
        }
        const damp = 1 - Math.exp(-8.5 * dt);
        camState.lat += (camState.targetLat - camState.lat) * damp;
        camState.lon = E.wrap180(camState.lon + E.wrap180(camState.targetLon - camState.lon) * damp);
        camState.dist += (camState.targetDist - camState.dist) * damp;
        camState.tiltDeg += (camState.targetTiltDeg - camState.tiltDeg) * damp;
      }

      // Style morph terminator sweep
      if (engineState.styleMorph < 1.0) {
        engineState.styleMorph = Math.min(1.0, engineState.styleMorph + dt / 0.9);
        earthUniforms.uMorph.value = engineState.styleMorph;
      }

      // Real dynamic camera exposure: stars & Milky Way dim near bright sunlit Earth, bloom in deep space / night side!
      const altRatio = camState.dist / R;
      const camSunDot = geoToVec3(camState.lat, camState.lon, 1).dot(earthUniforms.uSunDir.value);
      const deepSpaceBoost = clamp((altRatio - 1.35) / 2.2, 0.25, 1.15);
      const nightBoost = clamp(1.0 - Math.max(0, camSunDot) * 0.42, 0.52, 1.08);
      milkyUniforms.uExposure.value = 0.68 * deepSpaceBoost * nightBoost;
      starUniforms.uExposure.value = clamp(0.95 * deepSpaceBoost * nightBoost, 0.45, 1.15);

      // Gentle atmospheric cloud drift + fade out cleanly at close Google-Earth zoom so Esri tiles shine!
      earthUniforms.uTime.value = nowMs * 0.001;
      auroraUniforms.uTime.value = nowMs * 0.001;
      starUniforms.uTime.value = nowMs * 0.001;
      const cloudZoomFade = clamp((altRatio - 1.24) / 0.36, 0, 1);
      const cloudVis = engineState.cloudsVisible && engineState.styleMode === 0 ? cloudZoomFade : 0;
      cloudMesh.visible = cloudVis > 0.01;
      cloudUniforms.uOpacity.value = 0.78 * cloudVis;
      earthUniforms.uCloudOpacity.value = 0.78 * cloudVis;
      const shift = (nowMs * 0.0000028) % 1;
      cloudUniforms.uShift.value = shift;
      earthUniforms.uCloudShift.value = shift;
      earthUniforms.uGridOpacity.value = engineState.gridVisible ? 0.85 : 0.0;
      moonOrbitLine.visible = engineState.moonOrbitVisible && altRatio > 1.8;

      applyCameraPosition();
      updateGoogleEarthTiles(nowMs);
      if (callbacks.onFrame) callbacks.onFrame(nowMs, dt, { altRatio, measuredFps, camState, ephem });

      renderer.render(scene, camera);
    }

    // Pause RAF cleanly when tab hidden
    document.addEventListener('visibilitychange', () => {
      engineState.paused = document.hidden;
      if (!document.hidden) lastFrameTime = performance.now();
    });

    updateAstronomy(new Date());
    // Set initial cold-open pose slightly away for 3s dive
    camState.lat = 18;
    camState.lon = 30;
    camState.dist = R * 5.2;
    rafId = requestAnimationFrame(tick);

    return {
      R,
      scene,
      camera,
      earthGroup,
      telemetryGroup,
      state: engineState,
      camState,
      keysDown,
      planetObjects,
      geoToVec3,
      vec3ToGeo,
      screenToEarth,
      projectGeoToScreen,
      projectWorldToScreen,
      flyTo,
      resetHeroView,
      jumpToTerminator,
      setStyleMode,
      setQuality: (q) => {
        qualityMode = q;
        if (q === 'lite') { currentDpr = 1.0; renderer.setPixelRatio(1); }
        else if (q === 'balanced') { currentDpr = Math.min(window.devicePixelRatio || 1, 1.5); renderer.setPixelRatio(currentDpr); }
        else if (q === 'ultra') { currentDpr = Math.min(window.devicePixelRatio || 1, 2.0); renderer.setPixelRatio(currentDpr); }
        starUniforms.uPixelRatio.value = currentDpr;
      },
      setTileDetail: (on) => {
        engineState.tileDetail = Boolean(on);
        if (!on) clearAllTiles();
      },
      updateHeatTexture,
      captureSnapshotPng,
      getEphem: () => ephem,
      getCloudInfo: () => cloudSourceInfo,
      getFps: () => measuredFps,
      getAltitudeKm: () => Math.max(0, Math.round((camState.dist - R) / R * E.EARTH_RADIUS_KM)),
      destroy: () => {
        if (rafId) cancelAnimationFrame(rafId);
        clearAllTiles();
        window.removeEventListener('resize', onResize);
        renderer.dispose();
      }
    };
  }

  root.EarthEngine = { create: createEarthEngine, RADIUS: R };
})(typeof window !== 'undefined' ? window : globalThis);
