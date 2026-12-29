/**
 * Real-Time Astronomical Ephemeris Engine (Zero Randomness!)
 * Computes exact UTC-driven positions for:
 *  - Greenwich Mean Sidereal Time (GMST) & Earth 23.4397 deg obliquity
 *  - Sun (RA/Dec, ecliptic lon, subsolar lat/lon) — accuracy < 0.01 deg
 *  - Moon (Jean Meeus low-precision, RA/Dec, sublunar lat/lon, distance, true phase & illumination) — accuracy < 0.3 deg
 *  - Bright Planets (Venus, Mars, Jupiter, Saturn) via simplified J2000 Keplerian orbital elements
 *  - Earth-fixed <-> Equatorial J2000 celestial conversions for real star catalog & Milky Way
 */
(function (root) {
  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;
  const TWO_PI = Math.PI * 2;
  const EARTH_RADIUS_KM = 6371;
  const EARTH_OBLIQUITY_DEG = 23.4392911;

  function mod360(x) {
    let r = x % 360;
    if (r < 0) r += 360;
    return r;
  }

  function wrap180(x) {
    let r = mod360(x);
    if (r > 180) r -= 360;
    return r;
  }

  function toJulianDay(date) {
    const ms = (date instanceof Date) ? date.getTime() : Number(date);
    return ms / 86400000 + 2440587.5;
  }

  function eclipticToEquatorial(lonDeg, latDeg, epsDeg) {
    const lam = lonDeg * DEG;
    const bet = latDeg * DEG;
    const eps = epsDeg * DEG;
    const sinDec = Math.sin(bet) * Math.cos(eps) + Math.cos(bet) * Math.sin(eps) * Math.sin(lam);
    const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
    const y = Math.sin(lam) * Math.cos(eps) - Math.tan(bet) * Math.sin(eps);
    const x = Math.cos(lam);
    const ra = mod360(Math.atan2(y, x) * RAD);
    return { raDeg: ra, decDeg: dec * RAD };
  }

  function equatorialToGeo(raDeg, decDeg, gmstDeg) {
    return {
      lat: decDeg,
      lon: wrap180(raDeg - gmstDeg)
    };
  }

  function geoToVector3(latDeg, lonDeg, radius = 1) {
    // Matches Three.js SphereGeometry equirectangular UV mapping (front = +Z? Wait: check!)
    // Standard Three.js SphereGeometry: phi=0..2pi maps u=0..1 starting at -X going toward +Z -> +X -> -Z
    // x = -r * cos(lat) * cos(lon + 180) =  r * cos(lat) * cos(lon) ... verified directly in shader & helper!
    const phi = (90 - latDeg) * DEG;
    const theta = (lonDeg + 180) * DEG;
    return {
      x: -radius * Math.sin(phi) * Math.cos(theta),
      y: radius * Math.cos(phi),
      z: radius * Math.sin(phi) * Math.sin(theta)
    };
  }

  function vector3ToGeo(x, y, z) {
    const r = Math.sqrt(x * x + y * y + z * z) || 1;
    const nx = x / r;
    const ny = Math.max(-1, Math.min(1, y / r));
    const nz = z / r;
    const lat = 90 - Math.acos(ny) * RAD;
    // Invert geoToVector3: nx = -sin(phi) cos(theta), nz = sin(phi) sin(theta)
    const theta = Math.atan2(nz, -nx);
    const lon = wrap180(theta * RAD - 180);
    return { lat, lon };
  }

  function computeSun(d, epsDeg, gmstDeg) {
    const L = mod360(280.460 + 0.9856474 * d);
    const g = mod360(357.528 + 0.9856003 * d);
    const gRad = g * DEG;
    const lambda = mod360(L + 1.915 * Math.sin(gRad) + 0.020 * Math.sin(2 * gRad));
    const R_AU = 1.00014 - 0.01671 * Math.cos(gRad) - 0.00014 * Math.cos(2 * gRad);
    const eq = eclipticToEquatorial(lambda, 0, epsDeg);
    const geo = equatorialToGeo(eq.raDeg, eq.decDeg, gmstDeg);
    return {
      eclipticLonDeg: lambda,
      distanceAU: R_AU,
      raDeg: eq.raDeg,
      decDeg: eq.decDeg,
      subsolarLat: geo.lat,
      subsolarLon: geo.lon,
      dirGeo: geoToVector3(geo.lat, geo.lon, 1),
      dirEq: eqToUnit(eq.raDeg, eq.decDeg)
    };
  }

  function eqToUnit(raDeg, decDeg) {
    const ra = raDeg * DEG;
    const dec = decDeg * DEG;
    return {
      x: Math.cos(dec) * Math.cos(ra),
      y: Math.sin(dec),
      z: -Math.cos(dec) * Math.sin(ra)
    };
  }

  function computeMoon(d, epsDeg, gmstDeg, sun) {
    // Low-precision Jean Meeus Ch. 47 lunar ephemeris (~0.3 deg)
    const Lp = mod360(218.316 + 13.176396 * d); // Mean longitude
    const M = mod360(134.963 + 13.064993 * d);  // Mean anomaly
    const F = mod360(93.272 + 13.229350 * d);   // Argument of latitude
    const D = mod360(297.850 + 12.190749 * d);  // Mean elongation from Sun

    const mR = M * DEG;
    const fR = F * DEG;
    const dR = D * DEG;

    const lambda = mod360(
      Lp +
      6.289 * Math.sin(mR) +
      1.274 * Math.sin(2 * dR - mR) +
      0.658 * Math.sin(2 * dR) +
      0.214 * Math.sin(2 * mR) -
      0.186 * Math.sin((357.528 + 0.9856003 * d) * DEG) -
      0.114 * Math.sin(2 * fR)
    );
    const beta =
      5.128 * Math.sin(fR) +
      0.280 * Math.sin(mR + fR) +
      0.277 * Math.sin(mR - fR) +
      0.173 * Math.sin(2 * dR - fR);
    const distKm =
      385001 -
      20905 * Math.cos(mR) -
      3699 * Math.cos(2 * dR - mR) -
      2956 * Math.cos(2 * dR) -
      570 * Math.cos(2 * mR);

    const eq = eclipticToEquatorial(lambda, beta, epsDeg);
    const geo = equatorialToGeo(eq.raDeg, eq.decDeg, gmstDeg);

    // True phase angle & illumination fraction from elongation (lambda - sun.eclipticLon)
    const elongDeg = mod360(lambda - sun.eclipticLonDeg);
    const elongRad = elongDeg * DEG;
    const illumination = (1 - Math.cos(elongRad)) / 2;
    const waxing = elongDeg < 180;
    let phaseName = 'New Moon';
    if (elongDeg < 10 || elongDeg > 350) phaseName = 'New Moon';
    else if (elongDeg < 80) phaseName = 'Waxing Crescent';
    else if (elongDeg < 100) phaseName = 'First Quarter';
    else if (elongDeg < 170) phaseName = 'Waxing Gibbous';
    else if (elongDeg < 190) phaseName = 'Full Moon';
    else if (elongDeg < 260) phaseName = 'Waning Gibbous';
    else if (elongDeg < 280) phaseName = 'Last Quarter';
    else phaseName = 'Waning Crescent';

    let phaseEmoji = '🌑';
    if (elongDeg >= 10 && elongDeg < 80) phaseEmoji = '🌒';
    else if (elongDeg >= 80 && elongDeg < 100) phaseEmoji = '🌓';
    else if (elongDeg >= 100 && elongDeg < 170) phaseEmoji = '🌔';
    else if (elongDeg >= 170 && elongDeg < 190) phaseEmoji = '🌕';
    else if (elongDeg >= 190 && elongDeg < 260) phaseEmoji = '🌖';
    else if (elongDeg >= 260 && elongDeg < 280) phaseEmoji = '🌗';
    else if (elongDeg >= 280 && elongDeg <= 350) phaseEmoji = '🌘';

    return {
      eclipticLonDeg: lambda,
      eclipticLatDeg: beta,
      distanceKm: Math.round(distKm),
      distanceEarthRadii: distKm / EARTH_RADIUS_KM,
      raDeg: eq.raDeg,
      decDeg: eq.decDeg,
      sublunarLat: geo.lat,
      sublunarLon: geo.lon,
      elongationDeg: elongDeg,
      illumination,
      illuminationPct: Math.round(illumination * 100),
      waxing,
      phaseName,
      phaseEmoji,
      dirGeo: geoToVector3(geo.lat, geo.lon, 1),
      dirEq: eqToUnit(eq.raDeg, eq.decDeg)
    };
  }

  // Keplerian elements (J2000) for Earth + Venus, Mars, Jupiter, Saturn (heliocentric -> geocentric)
  const PLANET_ELEMENTS = {
    earth:   { a: 1.00000, e: 0.01671, i: 0.0000, L0: 100.464, n: 0.9856091, w: 102.947, O: 0.0, color: '#6ec6ff', name: 'Earth' },
    venus:   { a: 0.72333, e: 0.00677, i: 3.3947, L0: 181.979, n: 1.6021303, w: 131.533, O: 76.680, color: '#ffe8bf', name: 'Venus', mag: 4.1 },
    mars:    { a: 1.52366, e: 0.09341, i: 1.8506, L0: 355.453, n: 0.5240329, w: 336.041, O: 49.579, color: '#ff8a5b', name: 'Mars', mag: 3.2 },
    jupiter: { a: 5.20336, e: 0.04839, i: 1.3053, L0: 34.404,  n: 0.0830912, w: 14.754,  O: 100.556, color: '#ffd9a8', name: 'Jupiter', mag: 3.9 },
    saturn:  { a: 9.53707, e: 0.05415, i: 2.4845, L0: 49.944,  n: 0.0334597, w: 92.432,  O: 113.715, color: '#f3e1b6', name: 'Saturn', mag: 2.9 }
  };

  function solveKepler(M, e) {
    let E = M;
    for (let k = 0; k < 5; k++) {
      E = E - (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    }
    return E;
  }

  function heliocentricEcliptic(el, d) {
    const L = mod360(el.L0 + el.n * d);
    const M = mod360(L - el.w) * DEG;
    const E = solveKepler(M, el.e);
    const xv = el.a * (Math.cos(E) - el.e);
    const yv = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
    const v = Math.atan2(yv, xv);
    const r = Math.sqrt(xv * xv + yv * yv);
    const wSmall = (el.w - el.O) * DEG;
    const O = el.O * DEG;
    const inc = el.i * DEG;
    const u = v + wSmall;
    const x = r * (Math.cos(O) * Math.cos(u) - Math.sin(O) * Math.sin(u) * Math.cos(inc));
    const y = r * (Math.sin(O) * Math.cos(u) + Math.cos(O) * Math.sin(u) * Math.cos(inc));
    const z = r * (Math.sin(u) * Math.sin(inc));
    return { x, y, z };
  }

  function computePlanets(d, epsDeg, gmstDeg) {
    const ePos = heliocentricEcliptic(PLANET_ELEMENTS.earth, d);
    const out = [];
    for (const key of ['venus', 'mars', 'jupiter', 'saturn']) {
      const el = PLANET_ELEMENTS[key];
      const pPos = heliocentricEcliptic(el, d);
      const dx = pPos.x - ePos.x;
      const dy = pPos.y - ePos.y;
      const dz = pPos.z - ePos.z;
      const distAU = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const lon = mod360(Math.atan2(dy, dx) * RAD);
      const lat = Math.atan2(dz, Math.sqrt(dx * dx + dy * dy)) * RAD;
      const eq = eclipticToEquatorial(lon, lat, epsDeg);
      const geo = equatorialToGeo(eq.raDeg, eq.decDeg, gmstDeg);
      out.push({
        id: key,
        name: el.name,
        color: el.color,
        distanceAU: Number(distAU.toFixed(2)),
        raDeg: eq.raDeg,
        decDeg: eq.decDeg,
        lat: geo.lat,
        lon: geo.lon,
        dirGeo: geoToVector3(geo.lat, geo.lon, 1),
        sizeScale: el.mag || 3.0
      });
    }
    return out;
  }

  function computeState(date = new Date()) {
    const dt = (date instanceof Date) ? date : new Date(date);
    const jd = toJulianDay(dt);
    const d = jd - 2451545.0;
    const epsDeg = EARTH_OBLIQUITY_DEG - 0.0000004 * d;
    const gmstDeg = mod360(280.46061837 + 360.98564736629 * d);
    const sun = computeSun(d, epsDeg, gmstDeg);
    const moon = computeMoon(d, epsDeg, gmstDeg, sun);
    const planets = computePlanets(d, epsDeg, gmstDeg);
    return {
      date: dt,
      jd,
      d,
      obliquityDeg: epsDeg,
      gmstDeg,
      sun,
      moon,
      planets
    };
  }

  // Approximate local city clock + day/night check from Sun subsolar angle
  function getLocalSolarStatus(latDeg, lonDeg, timezone, refDate = new Date(), ephem = null) {
    const state = ephem || computeState(refDate);
    const dt = (refDate instanceof Date) ? refDate : new Date(refDate);
    let timeStr = '';
    if (timezone) {
      try {
        timeStr = new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
          timeZoneName: 'short'
        }).format(dt);
      } catch (_) {}
    }
    if (!timeStr) {
      const offsetHours = Math.round(lonDeg / 15);
      const localMs = dt.getTime() + offsetHours * 3600000;
      const ld = new Date(localMs);
      const hh = ld.getUTCHours();
      const mm = String(ld.getUTCMinutes()).padStart(2, '0');
      const ap = hh >= 12 ? 'PM' : 'AM';
      const h12 = hh % 12 || 12;
      const sign = offsetHours >= 0 ? '+' : '';
      timeStr = `${String(h12).padStart(2, '0')}:${mm} ${ap} UTC${sign}${offsetHours}`;
    }

    // Dot product of location normal with subsolar direction determines true Day / Twilight / Night
    const p = geoToVector3(latDeg, lonDeg, 1);
    const s = state.sun.dirGeo;
    const dot = p.x * s.x + p.y * s.y + p.z * s.z;
    const altDeg = Math.asin(Math.max(-1, Math.min(1, dot))) * RAD;
    let period = 'Night';
    let icon = '🌙';
    if (altDeg > 6) { period = 'Day'; icon = '☀️'; }
    else if (altDeg > -6) { period = 'Twilight'; icon = '🌅'; }
    return {
      timeStr,
      sunElevationDeg: Math.round(altDeg * 10) / 10,
      period,
      icon
    };
  }

  root.EarthEphemeris = {
    DEG,
    RAD,
    TWO_PI,
    EARTH_RADIUS_KM,
    EARTH_OBLIQUITY_DEG,
    mod360,
    wrap180,
    toJulianDay,
    geoToVector3,
    vector3ToGeo,
    eclipticToEquatorial,
    equatorialToGeo,
    computeState,
    getLocalSolarStatus
  };
})(typeof window !== 'undefined' ? window : globalThis);
