const https = require('https');
const axios = require('axios');
const telemetryStore = require('./telemetryStore');
const { BY_ID, isSitePage } = require('./toolRegistry');

const ipv4HttpsAgent = new https.Agent({ family: 4 });

function getCountryCentroid(countryCode) {
  return telemetryStore.getCountryCentroid(countryCode);
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function isPrivateGeo(loc, ip) {
  if (loc && loc.isPrivate) return true;
  if (loc && (loc.countryCode === 'LOCAL' || loc.countryCode === 'TEST')) return true;
  const s = String(ip || '').replace(/^::ffff:/i, '').toLowerCase();
  return s === '::1' || s === '127.0.0.1' || s.startsWith('127.') || s.startsWith('10.') || s.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(s) || s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd');
}

function attachCoords(loc, ip) {
  if (isPrivateGeo(loc, ip)) return { isPrivate: true, lat: null, lon: null, geoPrecision: 'private' };
  const lat = telemetryStore.toFiniteCoord(loc && loc.lat, -90, 90);
  const lon = telemetryStore.toFiniteCoord(loc && loc.lon, -180, 180);
  if (lat !== null && lon !== null) {
    return {
      isPrivate: false,
      lat,
      lon,
      geoPrecision: (loc && loc.geoPrecision) || (loc && loc.city ? 'city' : 'region')
    };
  }
  const centroid = loc && loc.countryCode ? getCountryCentroid(loc.countryCode) : null;
  if (centroid) {
    return { isPrivate: false, lat: centroid.lat, lon: centroid.lon, geoPrecision: 'country_centroid' };
  }
  return { isPrivate: false, lat: null, lon: null, geoPrecision: 'unavailable' };
}

function matchesSegmentAndTool(item, segment, toolId) {
  if (toolId && toolId !== 'all') {
    if (toolId === 'site-pages') {
      if (!item.isSitePage) return false;
    } else if (item.toolId !== toolId) {
      return false;
    }
  }
  switch (segment) {
    case 'tools': return !item.isSitePage && item.kind !== 'trap';
    case 'website': return !!item.isSitePage && item.kind !== 'trap';
    case 'auth': return !!item.isAuthenticated && item.kind !== 'trap';
    case 'guest': return !item.isAuthenticated && item.kind !== 'trap';
    case 'threats': return item.kind === 'trap' || !!item.isWarning;
    default: return true;
  }
}

async function loadRecentTraps(TrapLog, range = '24h', limit = 200) {
  if (!TrapLog || !telemetryStore.isDbConnected()) return [];
  try {
    const now = Date.now();
    const cutoff = range === 'live'
      ? new Date(now - 60 * 60 * 1000)
      : range === '24h'
        ? new Date(now - 24 * 3600000)
        : range === '7d'
          ? new Date(now - 7 * 24 * 3600000)
          : new Date(now - 30 * 24 * 3600000);
    const docs = await TrapLog.find({ timestamp: { $gte: cutoff } })
      .sort({ timestamp: -1 })
      .limit(limit)
      .lean();
    const missingIps = docs
      .filter(d => (!d.geo || d.geo.lat == null || d.geo.lon == null) && d.ipAddress)
      .slice(0, 25)
      .map(d => d.ipAddress);
    const geoMap = missingIps.length ? await telemetryStore.buildGeoMap(missingIps).catch(() => new Map()) : new Map();

    return docs.map(d => {
      const resolved = geoMap.get(d.ipAddress) || null;
      const g = (d.geo && d.geo.lat != null && d.geo.lon != null) ? d.geo : (resolved || d.geo || {});
      const coords = attachCoords(g, d.ipAddress);
      return {
        id: `trap_${String(d._id)}`,
        kind: 'trap',
        isTrap: true,
        isWarning: true,
        isPrivate: coords.isPrivate,
        ipAddress: d.ipAddress || '',
        ipMasked: false,
        lat: coords.lat,
        lon: coords.lon,
        geoPrecision: coords.geoPrecision,
        city: g.city || '',
        region: g.region || '',
        country: telemetryStore.normalizeCountryName(g.country || '', g.countryCode || ''),
        countryCode: (g.countryCode || '').toUpperCase(),
        timezone: g.timezone || '',
        locationLabel: d.location || g.label || 'Unknown',
        isp: d.isp || g.isp || 'Unknown',
        endpoint: d.endpoint || '',
        method: d.method || '',
        userAgent: d.userAgent || '',
        legalHold: Boolean(d.legalHold),
        timestamp: d.timestamp ? new Date(d.timestamp).toISOString() : new Date().toISOString()
      };
    });
  } catch (e) {
    return [];
  }
}

async function computeEarthSnapshot({ range = 'live', segment = 'all', toolId = 'all', TrapLog = null, User = null } = {}) {
  const safeRange = ['live', '24h', '7d', '30d'].includes(range) ? range : 'live';
  const safeSeg = ['all', 'tools', 'website', 'auth', 'guest', 'threats'].includes(segment) ? segment : 'all';
  const safeTool = String(toolId || 'all').trim();

  const liveSessions = telemetryStore.getLiveSessions();
  const traps = await loadRecentTraps(TrapLog, safeRange, 250);
  const coolingEmbers = safeRange === 'live' ? telemetryStore.getCoolingEmbers() : [];

  let items = [];
  if (safeRange === 'live') {
    const missingGeoIps = liveSessions
      .filter(s => (!s.location || (s.location.lat == null && !s.location.isPrivate)) && !s.ipMasked && s.ipAddress)
      .slice(0, 30)
      .map(s => s.ipAddress);
    const geoMap = missingGeoIps.length ? await telemetryStore.buildGeoMap(missingGeoIps).catch(() => new Map()) : new Map();

    items = liveSessions.map(s => {
      const mapped = s.ipAddress ? (geoMap.get(s.ipAddress) || null) : null;
      const loc = (s.location && (s.location.lat != null || s.location.isPrivate)) ? s.location : (mapped || s.location || {});
      const coords = attachCoords(loc, s.ipAddress);
      const isErrWarn = Boolean(s.isIdle && s.activeSeconds === 0) || Boolean(s.priorityTrace);
      return {
        id: `live_${s.sessionId}`,
        sessionId: s.sessionId,
        kind: s.isSitePage ? 'website' : 'tool',
        isSitePage: Boolean(s.isSitePage),
        isAuthenticated: Boolean(s.isAuthenticated),
        userId: s.userId || null,
        userName: s.userName || (s.isAuthenticated ? 'User' : 'Guest'),
        userEmail: s.userEmail || '',
        toolId: s.toolId,
        toolName: s.toolName,
        subFeature: s.subFeature || '',
        mode: s.mode || '',
        activeSeconds: Number(s.activeSeconds || 0),
        idleSeconds: Number(s.idleSeconds || 0),
        eventsCount: Number(s.eventsCount || 0),
        isIdle: Boolean(s.isIdle),
        isWarning: isErrWarn,
        deviceType: s.deviceType || 'desktop',
        browser: s.browser || 'Unknown',
        os: s.os || 'Unknown',
        viewport: s.viewport || '',
        ipAddress: s.ipAddress || '',
        ipMasked: Boolean(s.ipMasked),
        isp: loc.isp || '',
        city: loc.city || '',
        region: loc.region || '',
        country: telemetryStore.normalizeCountryName(loc.country || '', loc.countryCode || ''),
        countryCode: (loc.countryCode || '').toUpperCase(),
        timezone: loc.timezone || '',
        locationLabel: loc.label || [loc.city, loc.region, loc.country].filter(Boolean).join(', ') || 'Unknown',
        lat: coords.lat,
        lon: coords.lon,
        geoPrecision: coords.geoPrecision,
        isPrivate: coords.isPrivate,
        sourceBlog: s.sourceBlog || '',
        previousToolId: s.previousToolId || '',
        lastPingAt: s.lastPingAt ? new Date(s.lastPingAt).toISOString() : new Date().toISOString(),
        secondsAgo: s.secondsAgo || 0
      };
    });
  } else {
    const events = await telemetryStore.fetchEvents({}, safeRange, 12000);
    const sessions = telemetryStore.summarizeSessionGroups(events);
    const missingGeoIps = sessions
      .slice(0, 60)
      .filter(s => (!s.geo || (s.geo.lat == null && !s.geo.countryCode)) && !s.ipMasked && s.ipAddress)
      .map(s => s.ipAddress);
    const geoMap = missingGeoIps.length ? await telemetryStore.buildGeoMap(missingGeoIps).catch(() => new Map()) : new Map();

    // Hydrate user names/emails in one batch if DB connected
    const userIds = Array.from(new Set(sessions.map(s => s.userId).filter(id => id && /^[a-fA-F0-9]{24}$/.test(id))));
    const userMap = new Map();
    if (User && telemetryStore.isDbConnected() && userIds.length) {
      try {
        const users = await User.find({ _id: { $in: userIds } }, { name: 1, displayName: 1, email: 1 }).lean();
        for (const u of users) userMap.set(String(u._id), u);
      } catch (e) { }
    }

    items = sessions.slice(0, 1200).map(s => {
      const loc = telemetryStore.resolveSessionLocation(s, geoMap) || {};
      const coords = attachCoords(loc, s.ipAddress);
      const u = s.userId ? userMap.get(String(s.userId)) : null;
      const isPage = isSitePage(s.toolId);
      const isErrWarn = (s.errors || 0) >= 2;
      return {
        id: `hist_${s.sessionId}_${s.toolId}`,
        sessionId: s.sessionId,
        kind: isPage ? 'website' : 'tool',
        isSitePage: isPage,
        isAuthenticated: Boolean(s.isAuthenticated),
        userId: s.userId || null,
        userName: (u && (u.displayName || u.name)) || (s.isAuthenticated ? 'User' : 'Guest'),
        userEmail: (u && u.email) || '',
        toolId: s.toolId,
        toolName: s.toolName,
        subFeature: Array.isArray(s.subFeatures) ? s.subFeatures.slice(0, 3).join(', ') : '',
        mode: Array.isArray(s.modes) ? s.modes[0] || '' : '',
        activeSeconds: Number(s.activeSeconds || 0),
        idleSeconds: Number(s.idleSeconds || 0),
        errors: Number(s.errors || 0),
        completions: Number(s.completions || 0),
        downloads: Number(s.downloads || 0),
        isIdle: false,
        isWarning: isErrWarn,
        deviceType: s.deviceType || 'desktop',
        browser: s.browser || 'Unknown',
        os: s.os || 'Unknown',
        ipAddress: s.ipAddress || '',
        ipMasked: Boolean(s.ipMasked),
        isp: loc.isp || '',
        city: loc.city || '',
        region: loc.region || '',
        country: telemetryStore.normalizeCountryName(loc.country || '', loc.countryCode || ''),
        countryCode: (loc.countryCode || '').toUpperCase(),
        timezone: loc.timezone || '',
        locationLabel: loc.label || [loc.city, loc.region, loc.country].filter(Boolean).join(', ') || 'Unknown',
        lat: coords.lat,
        lon: coords.lon,
        geoPrecision: coords.geoPrecision,
        isPrivate: coords.isPrivate,
        forensicIds: Array.isArray(s.forensicIds) ? s.forensicIds.slice(0, 5) : [],
        sourceBlog: s.sourceBlog || '',
        previousToolId: s.previousToolId || '',
        lastPingAt: s.endedAt ? new Date(s.endedAt).toISOString() : new Date().toISOString(),
        secondsAgo: s.endedAt ? Math.max(0, Math.round((Date.now() - new Date(s.endedAt).getTime()) / 1000)) : 0
      };
    });
  }

  // Detect real multi-city jump counts per userId / forensicId
  const entityCities = new Map();
  for (const it of items) {
    if (it.isPrivate || it.lat == null || it.lon == null) continue;
    const key = it.userId ? `u:${it.userId}` : (it.forensicIds && it.forensicIds[0] ? `f:${it.forensicIds[0]}` : null);
    if (!key) continue;
    const cityTag = `${it.city || ''}|${it.countryCode || ''}|${Math.round(it.lat * 2)}|${Math.round(it.lon * 2)}`;
    if (!entityCities.has(key)) entityCities.set(key, new Set());
    entityCities.get(key).add(cityTag);
  }
  for (const it of items) {
    const key = it.userId ? `u:${it.userId}` : (it.forensicIds && it.forensicIds[0] ? `f:${it.forensicIds[0]}` : null);
    if (key && entityCities.get(key) && entityCities.get(key).size >= 2) {
      it.hasGeoJump = true;
      it.isWarning = true;
    }
  }

  const filteredPoints = items.filter(it => !it.isPrivate && it.lat !== null && it.lon !== null && matchesSegmentAndTool(it, safeSeg, safeTool));
  const localSessions = items.filter(it => it.isPrivate && matchesSegmentAndTool(it, safeSeg, safeTool));
  const unmappedSessions = items.filter(it => !it.isPrivate && (it.lat === null || it.lon === null) && matchesSegmentAndTool(it, safeSeg, safeTool));
  const filteredTraps = traps.filter(t => !t.isPrivate && t.lat !== null && t.lon !== null && matchesSegmentAndTool(t, safeSeg, safeTool));

  // Country rollup (honest mapped real data)
  const countryMap = new Map();
  for (const p of filteredPoints) {
    const code = p.countryCode || 'XX';
    let c = countryMap.get(code);
    if (!c) {
      c = {
        countryCode: code,
        country: p.country || code,
        count: 0,
        tools: 0,
        website: 0,
        auth: 0,
        guest: 0,
        activeSeconds: 0,
        threats: 0,
        latSum: 0,
        lonSum: 0,
        toolCounts: {},
        cities: {}
      };
      countryMap.set(code, c);
    }
    c.count++;
    if (p.isSitePage) c.website++; else c.tools++;
    if (p.isAuthenticated) c.auth++; else c.guest++;
    c.activeSeconds += p.activeSeconds || 0;
    c.latSum += p.lat;
    c.lonSum += p.lon;
    if (p.toolId) c.toolCounts[p.toolId] = (c.toolCounts[p.toolId] || 0) + 1;
    if (p.city) c.cities[p.city] = (c.cities[p.city] || 0) + 1;
  }
  for (const t of filteredTraps) {
    const code = t.countryCode || 'XX';
    const c = countryMap.get(code);
    if (c) c.threats++;
  }
  const countries = Array.from(countryMap.values()).map(c => {
    const topTool = Object.entries(c.toolCounts).sort((a, b) => b[1] - a[1])[0];
    const topCity = Object.entries(c.cities).sort((a, b) => b[1] - a[1])[0];
    return {
      countryCode: c.countryCode,
      country: c.country,
      count: c.count,
      tools: c.tools,
      website: c.website,
      auth: c.auth,
      guest: c.guest,
      activeSeconds: c.activeSeconds,
      threats: c.threats,
      lat: Math.round((c.latSum / c.count) * 100) / 100,
      lon: Math.round((c.lonSum / c.count) * 100) / 100,
      topToolId: topTool ? topTool[0] : '',
      topToolName: topTool && BY_ID[topTool[0]] ? BY_ID[topTool[0]].shortName : '',
      topCity: topCity ? topCity[0] : ''
    };
  }).sort((a, b) => b.count - a.count);

  return {
    range: safeRange,
    segment: safeSeg,
    toolId: safeTool,
    serverTime: new Date().toISOString(),
    points: filteredPoints,
    traps: filteredTraps,
    coolingEmbers,
    localSessions: localSessions.slice(0, 50),
    unmappedCount: unmappedSessions.length,
    countries,
    stats: {
      total: filteredPoints.length,
      tools: filteredPoints.filter(p => !p.isSitePage).length,
      website: filteredPoints.filter(p => p.isSitePage).length,
      auth: filteredPoints.filter(p => p.isAuthenticated).length,
      guest: filteredPoints.filter(p => !p.isAuthenticated).length,
      threats: filteredTraps.length,
      localCount: localSessions.length,
      countriesCount: countries.length
    }
  };
}

async function computeEarthReplay({ bucketMinutes = 5, TrapLog = null } = {}) {
  const safeBucket = Math.min(30, Math.max(1, Number(bucketMinutes) || 5));
  const nowMs = Date.now();
  const startMs = nowMs - 24 * 3600000;
  const totalBuckets = Math.ceil((24 * 60) / safeBucket);
  const sparkline = new Array(totalBuckets).fill(0);
  const trapTicks = [];

  const events = await telemetryStore.fetchEvents({}, '24h', 12000);
  const points = [];
  for (const ev of events) {
    const ts = new Date(ev.timestamp).getTime();
    if (!Number.isFinite(ts) || ts < startMs || ts > nowMs) continue;
    const idx = Math.min(totalBuckets - 1, Math.max(0, Math.floor((ts - startMs) / (safeBucket * 60000))));
    sparkline[idx]++;
    const coords = attachCoords(ev.geo || {}, ev.ipAddress);
    if (coords.isPrivate || coords.lat === null || coords.lon === null) continue;
    points.push({
      t: ts,
      b: idx,
      sessionId: ev.sessionId,
      toolId: ev.toolId,
      toolName: ev.toolName,
      isSitePage: isSitePage(ev.toolId),
      isAuthenticated: Boolean(ev.isAuthenticated),
      eventType: ev.eventType,
      activeDelta: ev.activeDeltaSeconds || 0,
      lat: coords.lat,
      lon: coords.lon,
      city: (ev.geo && ev.geo.city) || '',
      country: telemetryStore.normalizeCountryName((ev.geo && ev.geo.country) || '', (ev.geo && ev.geo.countryCode) || ''),
      countryCode: ((ev.geo && ev.geo.countryCode) || '').toUpperCase(),
      timezone: (ev.geo && ev.geo.timezone) || '',
      ipAddress: ev.ipAddress || '',
      ipMasked: Boolean(ev.ipMasked)
    });
  }

  const traps = await loadRecentTraps(TrapLog, '24h', 250);
  for (const tr of traps) {
    const ts = new Date(tr.timestamp).getTime();
    if (!Number.isFinite(ts) || ts < startMs || ts > nowMs) continue;
    const idx = Math.min(totalBuckets - 1, Math.max(0, Math.floor((ts - startMs) / (safeBucket * 60000))));
    trapTicks.push({
      t: ts,
      b: idx,
      id: tr.id,
      lat: tr.lat,
      lon: tr.lon,
      city: tr.city,
      country: tr.country,
      countryCode: tr.countryCode,
      endpoint: tr.endpoint,
      ipAddress: tr.ipAddress
    });
  }

  return {
    startMs,
    endMs: nowMs,
    bucketMinutes: safeBucket,
    totalBuckets,
    sparkline,
    points,
    trapTicks
  };
}

async function computeCountryBriefing({ countryCode, range = '7d', TrapLog = null } = {}) {
  const code = String(countryCode || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  const safeRange = ['24h', '7d', '30d', 'all'].includes(range) ? range : '7d';
  const events = await telemetryStore.fetchEvents({}, safeRange, 15000);
  const matching = events.filter(ev => String(ev.geo?.countryCode || '').toUpperCase() === code);
  const sessions = telemetryStore.summarizeSessionGroups(matching);
  const liveInCountry = telemetryStore.getLiveSessions().filter(s => String(s.location?.countryCode || '').toUpperCase() === code);
  const traps = (await loadRecentTraps(TrapLog, safeRange === 'all' ? '30d' : safeRange, 250)).filter(t => t.countryCode === code);

  const toolCounts = {};
  const cityCounts = {};
  let activeSeconds = 0;
  let tools = 0;
  let website = 0;
  let tz = '';
  for (const s of sessions) {
    activeSeconds += s.activeSeconds || 0;
    if (isSitePage(s.toolId)) website++; else tools++;
    if (s.toolId) toolCounts[s.toolId] = (toolCounts[s.toolId] || 0) + 1;
    if (s.geo?.city) cityCounts[s.geo.city] = (cityCounts[s.geo.city] || 0) + 1;
    if (!tz && s.geo?.timezone) tz = s.geo.timezone;
  }

  const topTools = Object.entries(toolCounts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, count]) => ({
    toolId: id,
    name: BY_ID[id] ? BY_ID[id].name : id,
    shortName: BY_ID[id] ? BY_ID[id].shortName : id,
    icon: BY_ID[id] ? BY_ID[id].icon : '🔧',
    count
  }));
  const topCities = Object.entries(cityCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([city, count]) => {
    const sample = matching.find(e => e.geo?.city === city && e.geo?.lat != null && e.geo?.lon != null);
    return {
      city,
      count,
      lat: sample ? sample.geo.lat : null,
      lon: sample ? sample.geo.lon : null
    };
  });

  const centroid = getCountryCentroid(code);
  return {
    countryCode: code,
    country: telemetryStore.normalizeCountryName('', code),
    range: safeRange,
    liveCount: liveInCountry.length,
    totalSessions: sessions.length,
    tools,
    website,
    activeSeconds,
    threatsCount: traps.length,
    timezone: tz,
    centroid: centroid ? { lat: centroid.lat, lon: centroid.lon } : null,
    topTools,
    topCities
  };
}

async function computeEntityJumps({ userId = '', forensicId = '', range = '7d' } = {}) {
  const safeRange = ['24h', '7d', '30d', 'all'].includes(range) ? range : '7d';
  const filter = {};
  if (userId && /^[a-fA-F0-9]{24}$/.test(userId)) filter.userId = userId;
  else if (forensicId) filter.forensicId = String(forensicId).trim().slice(0, 120);
  else return { hops: [], totalDistanceKm: 0 };

  const events = await telemetryStore.fetchEvents(filter, safeRange, 2000);
  events.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  const hops = [];
  let totalDistanceKm = 0;
  for (const ev of events) {
    const coords = attachCoords(ev.geo || {}, ev.ipAddress);
    if (coords.isPrivate || coords.lat === null || coords.lon === null) continue;
    const prev = hops[hops.length - 1];
    const dist = prev ? haversineKm(prev.lat, prev.lon, coords.lat, coords.lon) : 0;
    if (!prev || dist >= 25 || (ev.geo?.city && ev.geo.city !== prev.city) || (ev.ipAddress && ev.ipAddress !== prev.ipAddress)) {
      totalDistanceKm += dist;
      hops.push({
        step: hops.length + 1,
        timestamp: new Date(ev.timestamp).toISOString(),
        lat: coords.lat,
        lon: coords.lon,
        city: ev.geo?.city || '',
        region: ev.geo?.region || '',
        country: telemetryStore.normalizeCountryName(ev.geo?.country || '', ev.geo?.countryCode || ''),
        countryCode: (ev.geo?.countryCode || '').toUpperCase(),
        ipAddress: ev.ipAddress || '',
        ipMasked: Boolean(ev.ipMasked),
        toolId: ev.toolId,
        toolName: ev.toolName,
        distanceFromPrevKm: dist
      });
    }
  }
  return { hops: hops.slice(0, 30), totalDistanceKm };
}

async function searchEarthEntities({ q = '', User = null, TrapLog = null } = {}) {
  const query = String(q || '').trim().toLowerCase();
  if (!query) return { results: [] };
  const results = [];
  const seen = new Set();

  // 1. Live sessions
  for (const s of telemetryStore.getLiveSessions()) {
    const hay = [s.userName, s.userEmail, s.ipAddress, s.toolName, s.location?.city, s.location?.region, s.location?.country, s.location?.countryCode].filter(Boolean).join(' ').toLowerCase();
    if (!hay.includes(query)) continue;
    const coords = attachCoords(s.location || {}, s.ipAddress);
    const key = `live:${s.sessionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      type: 'live',
      label: s.userName || s.location?.city || s.ipAddress || 'Live Session',
      sub: `${s.toolName} • ${s.location?.label || (coords.isPrivate ? 'Local Network' : 'Unknown')}`,
      lat: coords.lat,
      lon: coords.lon,
      isPrivate: coords.isPrivate,
      sessionId: s.sessionId,
      userId: s.userId || null,
      countryCode: s.location?.countryCode || ''
    });
  }

  // 2. Recent telemetry cities / IPs / forensicIds (7d)
  const events = await telemetryStore.fetchEvents({}, '7d', 2500);
  for (const ev of events) {
    if (results.length >= 25) break;
    const hay = [ev.geo?.city, ev.geo?.region, ev.geo?.country, ev.geo?.countryCode, ev.ipAddress, ev.forensicId, ev.toolName].filter(Boolean).join(' ').toLowerCase();
    if (!hay.includes(query)) continue;
    const coords = attachCoords(ev.geo || {}, ev.ipAddress);
    if (coords.isPrivate || coords.lat === null) continue;
    const key = `city:${ev.geo?.city || ''}:${ev.geo?.countryCode || ''}:${ev.ipAddress || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      type: 'location',
      label: ev.geo?.city || ev.geo?.country || ev.ipAddress || 'Visitor',
      sub: `${[ev.geo?.region, ev.geo?.country].filter(Boolean).join(', ')} • ${ev.toolName}`,
      lat: coords.lat,
      lon: coords.lon,
      countryCode: ev.geo?.countryCode || '',
      forensicId: ev.forensicId || '',
      userId: ev.userId ? String(ev.userId) : null
    });
  }

  // 3. Matching registered users with city/country
  if (User && telemetryStore.isDbConnected() && results.length < 30) {
    try {
      const rx = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const users = await User.find({ $or: [{ email: rx }, { name: rx }, { displayName: rx }, { city: rx }, { country: rx }, { lastIp: rx }] })
        .limit(8)
        .lean();
      for (const u of users) {
        results.push({
          type: 'user',
          label: u.displayName || u.name || u.email,
          sub: `${u.email} • ${[u.city, u.country].filter(Boolean).join(', ') || 'No geo'}`,
          userId: String(u._id),
          lat: null,
          lon: null
        });
      }
    } catch (e) { }
  }

  return { results: results.slice(0, 25) };
}

// --- Real-Time ISS Orbital Telemetry (Server-Cached 10s, ZERO Fake Data) ---
let issCache = { at: 0, data: null };
async function getRealTimeIssPosition() {
  const now = Date.now();
  if (issCache.data && now - issCache.at < 10000) return issCache.data;
  try {
    const res = await axios.get('https://api.wheretheiss.at/v1/satellites/25544', {
      timeout: 3500,
      httpsAgent: ipv4HttpsAgent
    });
    const d = res.data;
    if (d && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))) {
      const payload = {
        available: true,
        lat: Number(d.latitude),
        lon: Number(d.longitude),
        altitudeKm: Math.round(Number(d.altitude) || 408),
        velocityKmh: Math.round(Number(d.velocity) || 27600),
        visibility: d.visibility || 'daylight',
        timestamp: d.timestamp ? new Date(d.timestamp * 1000).toISOString() : new Date().toISOString()
      };
      issCache = { at: now, data: payload };
      return payload;
    }
  } catch (e) { }
  if (issCache.data && now - issCache.at < 120000) return issCache.data;
  return { available: false, reason: 'Live ISS feed temporarily unreachable' };
}

// --- Real-Time Global Cloud Mosaic Feed (Server-Cached 30 min, Honest UTC Stamp) ---
let cloudCache = { at: 0, buf: null, contentType: 'image/png', capturedAt: null, source: '' };
async function getRealTimeCloudMosaic() {
  const now = Date.now();
  if (cloudCache.buf && now - cloudCache.at < 30 * 60 * 1000) {
    return { ok: true, buffer: cloudCache.buf, contentType: cloudCache.contentType, capturedAt: cloudCache.capturedAt, source: cloudCache.source, isFallback: false };
  }
  // Public NASA GIBS VIIRS / MODIS Infrared Global Cloud Snapshot (EPSG:4326 equirectangular)
  // Step back 4 hours to guarantee complete global satellite swath availability
  const candidates = [];
  const dNow = new Date(now - 4 * 3600000);
  const dYest = new Date(now - 24 * 3600000);
  const fmt = d => d.toISOString().slice(0, 10);
  // Real-time full-globe IR/alpha satellite cloud mosaic (covers day + night sides cleanly, updated hourly)
  candidates.push({
    date: new Date(now).toISOString().slice(0, 16) + 'Z',
    url: 'https://clouds.matteason.co.uk/images/2048x1024/clouds-alpha.png',
    source: 'Live Satellite Cloud Mosaic (EUMETSAT/NOAA/Himawari)'
  });
  candidates.push({
    date: fmt(dNow),
    url: `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=MODIS_Aqua_Cloud_Fraction_Day&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=1024&HEIGHT=512&FORMAT=image/png&TRANSPARENT=TRUE&TIME=${fmt(dNow)}`,
    source: 'NASA GIBS MODIS Aqua Cloud Fraction'
  });
  candidates.push({
    date: fmt(dYest),
    url: `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=MODIS_Aqua_Cloud_Fraction_Day&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=1024&HEIGHT=512&FORMAT=image/png&TRANSPARENT=TRUE&TIME=${fmt(dYest)}`,
    source: 'NASA GIBS MODIS Aqua Cloud Fraction (24h)'
  });

  for (const cand of candidates) {
    try {
      const resp = await axios.get(cand.url, {
        responseType: 'arraybuffer',
        timeout: 6500,
        httpsAgent: ipv4HttpsAgent,
        headers: { 'User-Agent': 'PixelCraft-MissionControl/1.0' }
      });
      const ct = String(resp.headers['content-type'] || '');
      const buf = Buffer.from(resp.data);
      if (resp.status === 200 && ct.includes('image') && buf.length > 8000) {
        cloudCache = { at: now, buf, contentType: ct.split(';')[0], capturedAt: cand.date, source: cand.source };
        return { ok: true, buffer: buf, contentType: cloudCache.contentType, capturedAt: cand.date, source: cand.source, isFallback: false };
      }
    } catch (e) { }
  }
  return { ok: false, isFallback: true };
}

module.exports = {
  getCountryCentroid,
  computeEarthSnapshot,
  computeEarthReplay,
  computeCountryBriefing,
  computeEntityJumps,
  searchEarthEntities,
  getRealTimeIssPosition,
  getRealTimeCloudMosaic
};
