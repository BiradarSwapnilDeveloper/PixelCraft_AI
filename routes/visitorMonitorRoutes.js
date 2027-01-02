const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { sendTelegramAlert } = require('../utils/telegramAlert');
const {
  getMonitorSettings,
  updateMonitorSettings,
  safeCsvCell,
  getClientIp,
  maskIp,
  maskIpToSubnet,
  isDatacenterOrCloudIsp,
  parseUserAgent,
  detectBot,
  classifyTrafficSource,
  sanitizePath,
  sanitizeShortText,
  clampNumber,
  isValidVisitorId,
  generateVisitorId,
  generateShortCode,
  generateSessionId,
  getIstDateKey,
  computeStreakDays,
  classifyEngagementType,
  computeEngagementScore,
  classifyLoyaltyTier,
  getVisitorDisplayName,
  lookupGeoIp,
  getMilestoneForVisit,
  hasRecentServerAlert,
  recordTelegramDebug,
  getLastTelegramDebug,
  sendNewVisitorTelegram,
  sendReturningVisitorTelegram,
  sendReturningSummaryTelegram,
  sendVisitorDossierTelegram,
  sendDigestTelegram
} = require('../utils/visitorMonitor');

const monitorRateMap = new Map();

function checkMonitorRateLimit(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxPerMin = 90;
  let rec = monitorRateMap.get(ip);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + windowMs };
  }
  rec.count++;
  monitorRateMap.set(ip, rec);
  return rec.count <= maxPerMin;
}

// Cleanup stale rate limiter buckets every 10 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of monitorRateMap.entries()) {
    if (now > rec.resetAt) monitorRateMap.delete(ip);
  }
}, 10 * 60 * 1000).unref?.();

function parseCookieValue(req, name) {
  const raw = req.headers && req.headers.cookie;
  if (!raw) return '';
  const pairs = raw.split(';');
  for (const part of pairs) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch (e) {
        return '';
      }
    }
  }
  return '';
}

function setVisitorCookie(res, visitorId) {
  try {
    res.cookie('pc_vid', visitorId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 365 * 24 * 60 * 60 * 1000,
      path: '/'
    });
  } catch (e) {
    // Fallback ignored in mock environments without res.cookie
  }
}

function getIstStartOfDayUtc(daysAgo = 0) {
  const key = getIstDateKey(new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000));
  return new Date(`${key}T00:00:00+05:30`);
}

function getRangeBounds(range) {
  const now = Date.now();
  if (range === 'today') return { $gte: getIstStartOfDayUtc(0) };
  if (range === 'yesterday') return { $gte: getIstStartOfDayUtc(1), $lt: getIstStartOfDayUtc(0) };
  if (range === 'daybefore') return { $gte: getIstStartOfDayUtc(2), $lt: getIstStartOfDayUtc(1) };
  if (range === '24h') return { $gte: new Date(now - 24 * 60 * 60 * 1000) };
  if (range === '7d') return { $gte: new Date(now - 7 * 24 * 60 * 60 * 1000) };
  if (range === '30d') return { $gte: new Date(now - 30 * 24 * 60 * 60 * 1000) };
  return null;
}

function getRangeCutoff(range) {
  const b = getRangeBounds(range);
  return b && b.$gte ? b.$gte : null;
}

function buildTextMatchOr(term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(escaped, 'i');
  return [
    { shortCode: rx },
    { visitorId: rx },
    { alias: rx },
    { userName: rx },
    { userEmail: rx },
    { city: rx },
    { country: rx },
    { isp: rx },
    { ipAddress: rx },
    { lastPage: rx },
    { tags: rx }
  ];
}

function buildExcludeConditions(excludeRaw = '') {
  const terms = String(excludeRaw || '')
    .split(',')
    .map(t => sanitizeShortText(t, 40))
    .filter(Boolean)
    .slice(0, 8);
  if (!terms.length) return [];
  return terms.map(t => ({ $nor: buildTextMatchOr(t) }));
}

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

function parseBeaconJson(body) {
  if (!body) return {};
  if (typeof body === 'object') return body;
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }
  return {};
}

function recomputeVisitorAggregates(visitor, settings) {
  const sessions = Array.isArray(visitor.sessionHistory) ? visitor.sessionHistory : [];
  if (sessions.length > 0) {
    const sumScroll = sessions.reduce((acc, s) => acc + clampNumber(s.maxScrollDepthPercent, 0, 100, 0), 0);
    visitor.avgScrollDepthPercent = Math.round(sumScroll / sessions.length);
    const maxS = sessions.reduce((acc, s) => Math.max(acc, clampNumber(s.maxScrollDepthPercent, 0, 100, 0)), 0);
    visitor.maxScrollDepthPercent = Math.max(visitor.maxScrollDepthPercent || 0, maxS);
  }
  visitor.returnCount = Math.max(0, (visitor.visitCount || 1) - 1);
  visitor.isReturning = visitor.returnCount >= 1;
  visitor.loyaltyTier = classifyLoyaltyTier(visitor.visitCount || 1, settings.vipThresholdVisits);
  visitor.engagementScore = computeEngagementScore({
    visitCount: visitor.visitCount || 1,
    avgScrollDepth: visitor.avgScrollDepthPercent || 0,
    maxScrollDepth: visitor.maxScrollDepthPercent || 0,
    totalActiveSeconds: visitor.totalActiveSeconds || visitor.totalTimeSpentSeconds || 0,
    totalPageViews: visitor.totalPageViews || 1,
    toolsOpened: visitor.toolsOpenedCount || 0,
    toolsCompleted: visitor.toolsCompletedCount || 0,
    downloads: visitor.downloadsCount || 0
  });
  visitor.engagementTier = classifyEngagementType({
    toolsCompletedCount: visitor.toolsCompletedCount || 0,
    toolsOpenedCount: visitor.toolsOpenedCount || 0,
    scrollDepthPercent: visitor.maxScrollDepthPercent || 0,
    activeSeconds: visitor.totalActiveSeconds || 0,
    visitCount: visitor.visitCount || 1
  });
}

function upsertTopPage(visitor, pagePath, scrollPct = 0, activeDelta = 0, isView = false) {
  if (!Array.isArray(visitor.topPages)) visitor.topPages = [];
  let entry = visitor.topPages.find(p => p.path === pagePath);
  if (!entry) {
    entry = { path: pagePath, count: isView ? 1 : 0, maxScroll: scrollPct, totalActiveSeconds: activeDelta, lastAt: new Date() };
    visitor.topPages.push(entry);
  } else {
    if (isView) entry.count = (entry.count || 0) + 1;
    entry.maxScroll = Math.max(entry.maxScroll || 0, scrollPct);
    entry.totalActiveSeconds = (entry.totalActiveSeconds || 0) + activeDelta;
    entry.lastAt = new Date();
  }
  if (visitor.topPages.length > 40) {
    visitor.topPages.sort((a, b) => (b.count || 0) - (a.count || 0));
    visitor.topPages = visitor.topPages.slice(0, 40);
  }
}

function upsertTopTool(visitor, toolName, kind) {
  if (!toolName) return;
  if (!Array.isArray(visitor.topTools)) visitor.topTools = [];
  let entry = visitor.topTools.find(t => t.name === toolName);
  if (!entry) {
    entry = { name: toolName, opens: 0, completions: 0, downloads: 0, errors: 0, lastAt: new Date() };
    visitor.topTools.push(entry);
  }
  if (kind === 'tool_open') entry.opens = (entry.opens || 0) + 1;
  else if (kind === 'tool_complete') entry.completions = (entry.completions || 0) + 1;
  else if (kind === 'tool_download') entry.downloads = (entry.downloads || 0) + 1;
  else if (kind === 'tool_error') entry.errors = (entry.errors || 0) + 1;
  entry.lastAt = new Date();
  if (visitor.topTools.length > 30) {
    visitor.topTools = visitor.topTools.slice(-30);
  }
}

function linkAuthenticatedUser(visitor, req) {
  if (req.isAuthenticated && req.isAuthenticated() && req.user) {
    visitor.userId = req.user._id || req.user.id || visitor.userId;
    visitor.userName = sanitizeShortText(req.user.name || visitor.userName, 80);
    visitor.userEmail = sanitizeShortText(req.user.email || visitor.userEmail, 120);
    visitor.userAvatar = sanitizeShortText(req.user.avatar || visitor.userAvatar, 250);
  }
}

function findSession(visitor, sessionId) {
  if (!Array.isArray(visitor.sessionHistory) || visitor.sessionHistory.length === 0) return null;
  if (sessionId) {
    const found = visitor.sessionHistory.find(s => s.sessionId === sessionId);
    if (found) return found;
  }
  return visitor.sessionHistory[visitor.sessionHistory.length - 1];
}

function registerVisitorMonitorRoutes(app, deps) {
  const { requireAdminSession, User, Visitor, MonitorEvent } = deps;

  async function logEvent(payload) {
    try {
      if (!isDbConnected()) return;
      await MonitorEvent.create(payload);
    } catch (e) {
      // Never block request path on feed log failure
    }
  }

  async function buildSummaryStats(range = 'all', excludeRaw = '') {
    const bounds = getRangeBounds(range);
    const baseFilter = bounds ? { lastSeenAt: bounds } : {};
    const excludeConds = buildExcludeConditions(excludeRaw);
    const humanFilter = excludeConds.length
      ? { $and: [{ ...baseFilter, isBot: { $ne: true } }, ...excludeConds] }
      : { ...baseFilter, isBot: { $ne: true } };

    const todayBounds = getRangeBounds('today');
    const yesterdayBounds = getRangeBounds('yesterday');
    const dayBeforeBounds = getRangeBounds('daybefore');
    const wrapDay = (b) => excludeConds.length
      ? { $and: [{ lastSeenAt: b, isBot: { $ne: true } }, ...excludeConds] }
      : { lastSeenAt: b, isBot: { $ne: true } };

    const [
      allHumanVisitors,
      botCount,
      watchlistedCount,
      flaggedCount,
      dayTodayCount,
      dayYesterdayCount,
      dayBeforeCount
    ] = await Promise.all([
      Visitor.find(humanFilter)
        .select('visitorId shortCode alias userName userEmail visitCount returnCount isReturning totalPageViews totalActiveSeconds totalTimeSpentSeconds maxScrollDepthPercent avgScrollDepthPercent lastScrollDepthPercent engagementScore loyaltyTier trafficSource deviceType browser city country firstSeenAt lastSeenAt lastOnlineHeartbeatAt topPages topTools sessionHistory isWatchlisted isFlagged streakDays consentStatus')
        .lean(),
      Visitor.countDocuments({ ...baseFilter, isBot: true }),
      Visitor.countDocuments({ isWatchlisted: true }),
      Visitor.countDocuments({ isFlagged: true }),
      Visitor.countDocuments(wrapDay(todayBounds)),
      Visitor.countDocuments(wrapDay(yesterdayBounds)),
      Visitor.countDocuments(wrapDay(dayBeforeBounds))
    ]);

    const totalVisitors = allHumanVisitors.length;
    const consentCounts = { accepted: 0, rejected: 0, pending: 0 };
    for (const hv of allHumanVisitors) {
      const cs = String(hv.consentStatus || 'pending').toLowerCase();
      if (cs === 'accepted') consentCounts.accepted++;
      else if (cs === 'rejected') consentCounts.rejected++;
      else consentCounts.pending++;
    }
    const returningList = allHumanVisitors.filter(v => (v.returnCount || 0) >= 1 || (v.visitCount || 1) >= 2);
    const newOnlyList = allHumanVisitors.filter(v => (v.returnCount || 0) === 0 && (v.visitCount || 1) <= 1);
    const returningVisitors = returningList.length;
    const repeatRate = totalVisitors > 0 ? Math.round((returningVisitors / totalVisitors) * 1000) / 10 : 0;

    let totalVisits = 0;
    let totalReturnVisits = 0;
    let onlineNow = 0;
    const onlineCutoff = Date.now() - 2 * 60 * 1000;
    const settings = getMonitorSettings();
    let vipCount = 0;

    const scrollBuckets = [0, 0, 0, 0, 0]; // 0-20, 21-40, 41-60, 61-80, 81-100
    const trafficMap = {};
    const deviceMap = {};
    const browserMap = {};
    const cityMap = {};
    const pageMap = {};
    const toolMap = {};
    const trendDays = range === '30d' ? 30 : range === '7d' ? 7 : 14;
    const trendMap = {};
    const hourlyReturns = new Array(24).fill(0);
    const hourlyNew = new Array(24).fill(0);

    for (let i = trendDays - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const key = getIstDateKey(d);
      trendMap[key] = { date: key, newVisits: 0, returnVisits: 0 };
    }

    let retScrollSum = 0;
    let retDurSum = 0;
    let newScrollSum = 0;
    let newDurSum = 0;

    for (const v of allHumanVisitors) {
      totalVisits += v.visitCount || 1;
      totalReturnVisits += v.returnCount || 0;
      if ((v.visitCount || 1) >= settings.vipThresholdVisits) vipCount++;
      if (v.lastOnlineHeartbeatAt && new Date(v.lastOnlineHeartbeatAt).getTime() >= onlineCutoff) {
        onlineNow++;
      }

      const avgScroll = clampNumber(v.avgScrollDepthPercent, 0, 100, 0);
      const avgDur = (v.visitCount || 1) > 0 ? (v.totalActiveSeconds || v.totalTimeSpentSeconds || 0) / (v.visitCount || 1) : 0;

      if ((v.returnCount || 0) >= 1 || (v.visitCount || 1) >= 2) {
        retScrollSum += avgScroll;
        retDurSum += avgDur;
      } else {
        newScrollSum += avgScroll;
        newDurSum += avgDur;
      }

      const bIdx = avgScroll >= 81 ? 4 : avgScroll >= 61 ? 3 : avgScroll >= 41 ? 2 : avgScroll >= 21 ? 1 : 0;
      scrollBuckets[bIdx]++;

      const src = v.trafficSource || 'Direct';
      trafficMap[src] = (trafficMap[src] || 0) + 1;
      const dev = v.deviceType || 'Unknown';
      deviceMap[dev] = (deviceMap[dev] || 0) + 1;
      const br = v.browser || 'Unknown';
      browserMap[br] = (browserMap[br] || 0) + 1;
      if (v.city && v.city !== 'Unknown') {
        const loc = `${v.city}${v.country && v.country !== 'Unknown' ? ', ' + v.country : ''}`;
        cityMap[loc] = (cityMap[loc] || 0) + 1;
      }

      for (const p of (v.topPages || [])) {
        if (!pageMap[p.path]) pageMap[p.path] = { path: p.path, views: 0, returnViews: 0, scrollSum: 0, entries: 0 };
        pageMap[p.path].views += p.count || 0;
        if ((v.returnCount || 0) >= 1) pageMap[p.path].returnViews += p.count || 0;
        pageMap[p.path].scrollSum += p.maxScroll || 0;
        pageMap[p.path].entries += 1;
      }

      for (const t of (v.topTools || [])) {
        if (!toolMap[t.name]) toolMap[t.name] = { name: t.name, opens: 0, completions: 0, downloads: 0 };
        toolMap[t.name].opens += t.opens || 0;
        toolMap[t.name].completions += t.completions || 0;
        toolMap[t.name].downloads += t.downloads || 0;
      }

      for (const s of (v.sessionHistory || [])) {
        const sDate = s.startedAt ? new Date(s.startedAt) : null;
        if (!sDate || isNaN(sDate.getTime())) continue;
        const key = getIstDateKey(sDate);
        if (trendMap[key]) {
          if (s.isReturningSession) trendMap[key].returnVisits++;
          else trendMap[key].newVisits++;
        }
        try {
          const rawHour = parseInt(sDate.toLocaleString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }), 10);
          const istHour = Number.isFinite(rawHour) ? rawHour % 24 : -1;
          if (istHour >= 0 && istHour < 24) {
            if (s.isReturningSession) hourlyReturns[istHour]++;
            else hourlyNew[istHour]++;
          }
        } catch (e) {}
      }
    }

    const avgScrollReturning = returningVisitors > 0 ? Math.round(retScrollSum / returningVisitors) : 0;
    const avgDurationReturning = returningVisitors > 0 ? Math.round(retDurSum / returningVisitors) : 0;
    const avgScrollNew = newOnlyList.length > 0 ? Math.round(newScrollSum / newOnlyList.length) : 0;
    const avgDurationNew = newOnlyList.length > 0 ? Math.round(newDurSum / newOnlyList.length) : 0;

    const topReturners = returningList
      .slice()
      .sort((a, b) => (b.returnCount - a.returnCount) || (b.visitCount - a.visitCount) || (new Date(b.lastSeenAt) - new Date(a.lastSeenAt)))
      .slice(0, 10)
      .map(v => ({
        _id: v._id,
        visitorId: v.visitorId,
        shortCode: v.shortCode,
        displayName: getVisitorDisplayName(v),
        userEmail: v.userEmail || '',
        visitCount: v.visitCount || 1,
        returnCount: v.returnCount || 0,
        avgScrollDepthPercent: Math.round(v.avgScrollDepthPercent || 0),
        maxScrollDepthPercent: Math.round(v.maxScrollDepthPercent || 0),
        engagementScore: v.engagementScore || 0,
        loyaltyTier: v.loyaltyTier || 'Returning',
        streakDays: v.streakDays || 1,
        city: v.city || 'Unknown',
        country: v.country || 'Unknown',
        deviceType: v.deviceType || 'Unknown',
        lastSeenAt: v.lastSeenAt,
        isWatchlisted: !!v.isWatchlisted
      }));

    const topPages = Object.values(pageMap)
      .map(p => ({
        path: p.path,
        views: p.views,
        returnViews: p.returnViews,
        avgScroll: p.entries > 0 ? Math.round(p.scrollSum / p.entries) : 0
      }))
      .sort((a, b) => (b.returnViews - a.returnViews) || (b.views - a.views))
      .slice(0, 10);

    const topTools = Object.values(toolMap)
      .sort((a, b) => ((b.completions * 2 + b.opens) - (a.completions * 2 + a.opens)))
      .slice(0, 10);

    const topCities = Object.entries(cityMap)
      .map(([location, count]) => ({ location, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    return {
      totalVisitors,
      returningVisitors,
      newVisitors: newOnlyList.length,
      repeatRate,
      totalVisits,
      totalReturnVisits,
      onlineNow,
      vipCount,
      botCount,
      watchlistedCount,
      flaggedCount,
      avgScrollReturning,
      avgScrollNew,
      avgDurationReturning,
      avgDurationNew,
      peakReturner: topReturners[0] || null,
      topReturners,
      scrollBuckets: [
        { label: '0-20%', count: scrollBuckets[0] },
        { label: '21-40%', count: scrollBuckets[1] },
        { label: '41-60%', count: scrollBuckets[2] },
        { label: '61-80%', count: scrollBuckets[3] },
        { label: '81-100%', count: scrollBuckets[4] }
      ],
      trend: Object.values(trendMap),
      trafficSources: Object.entries(trafficMap).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 8),
      devices: Object.entries(deviceMap).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
      browsers: Object.entries(browserMap).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 6),
      topPages,
      topTools,
      topCities,
      dayCounts: {
        today: dayTodayCount || 0,
        yesterday: dayYesterdayCount || 0,
        daybefore: dayBeforeCount || 0
      },
      consentCounts,
      hourlyActivity: { returns: hourlyReturns, newVisits: hourlyNew }
    };
  }

  // ==================== PUBLIC TELEMETRY ENDPOINTS ====================

  // 1. Page Visit / Return Detection Beacon
  app.post('/api/monitor/visit', async (req, res) => {
    try {
      const ip = getClientIp(req);
      if (!checkMonitorRateLimit(ip)) {
        return res.status(429).json({ ok: false, error: 'Rate limit exceeded' });
      }

      const body = parseBeaconJson(req.body);
      const pagePath = sanitizePath(body.page || body.path || '/');
      if (pagePath.startsWith('/controlroommanage')) {
        return res.status(204).end();
      }

      const cookieVid = parseCookieValue(req, 'pc_vid');
      const bodyVid = body.visitorId;
      let visitorId = isValidVisitorId(cookieVid)
        ? cookieVid
        : isValidVisitorId(bodyVid)
          ? bodyVid
          : generateVisitorId();

      setVisitorCookie(res, visitorId);

      const clientSessionId = isValidVisitorId(body.sessionId) ? body.sessionId : '';
      const telemetrySessionId = sanitizeShortText(body.telemetrySessionId || '', 80);
      const isNewTabSession = !!body.isNewTabSession;

      if (!isDbConnected()) {
        return res.json({
          ok: true,
          offlineDb: true,
          visitorId,
          sessionId: clientSessionId || generateSessionId(),
          visitCount: 1,
          returnCount: 0,
          isReturning: false,
          isNewSession: true
        });
      }

      const settings = getMonitorSettings();
      const ua = sanitizeShortText(req.headers['user-agent'] || 'Unknown', 512);
      const { deviceType, os, browser } = parseUserAgent(ua);
      const botCheck = detectBot(ua, !!body.isWebdriver, req.headers);
      const referrerRaw = sanitizeShortText(body.referrer || req.headers['referer'] || 'Direct', 260) || 'Direct';
      const utmSource = sanitizeShortText(body.utmSource || '', 60);
      const trafficSource = classifyTrafficSource(referrerRaw, utmSource);
      const screenSize = sanitizeShortText(body.screenSize || '', 30);
      const viewportSize = sanitizeShortText(body.viewportSize || '', 30);
      const language = sanitizeShortText(body.language || '', 20);
      const timezone = sanitizeShortText(body.timezone || '', 60);
      const consentStatus = ['accepted', 'rejected', 'pending'].includes(body.consentStatus) ? body.consentStatus : 'pending';
      const masked = maskIp(ip);
      const now = new Date();
      const todayKey = getIstDateKey(now);

      let visitor = await Visitor.findOne({ visitorId });
      let justPromotedFromServer = false;
      // Promote recent server-GET anonymous doc (srv_*) matching masked IP + device profile to avoid double-counting 1 human as 2 visitors
      if (!visitor && !visitorId.startsWith('srv_')) {
        try {
          const mergeCutoff = new Date(Date.now() - 15 * 60 * 1000);
          const candidate = await Visitor.findOne({
            visitorId: /^srv_/,
            maskedIp: masked,
            deviceType,
            os,
            browser,
            isBot: { $ne: true },
            lastSeenAt: { $gte: mergeCutoff }
          });
          if (candidate) {
            candidate.visitorId = visitorId;
            candidate.consentStatus = consentStatus !== 'pending' ? consentStatus : 'accepted';
            if (consentStatus === 'accepted') candidate.ipAddress = ip;
            visitor = candidate;
            justPromotedFromServer = true;
          }
        } catch (mErr) {}
      }
      let isNewVisitor = false;
      let isNewSession = false;
      let activeSession = null;
      let milestone = 0;
      let shouldSendNewTg = false;
      let shouldSendReturnTg = false;

      if (!visitor) {
        isNewVisitor = true;
        isNewSession = true;
        const shortCode = generateShortCode(visitorId);
        const sessionId = generateSessionId();

        activeSession = {
          sessionId,
          visitNumber: 1,
          isReturningSession: false,
          gapMinutes: 0,
          startedAt: now,
          lastSeenAt: now,
          durationSeconds: 0,
          activeSeconds: 0,
          maxScrollDepthPercent: 0,
          scrollEventsCount: 0,
          clicksCount: 0,
          pagesVisited: [pagePath],
          toolsOpened: [],
          toolsCompleted: [],
          downloads: [],
          entryPage: pagePath,
          exitPage: pagePath,
          referrer: referrerRaw,
          trafficSource,
          utmSource,
          engagementType: 'No Interaction',
          engagementScore: 0,
          ip,
          maskedIp: masked,
          city: 'Unknown',
          country: 'Unknown',
          isp: 'Unknown',
          deviceType,
          os,
          browser,
          screenSize
        };

        visitor = new Visitor({
          visitorId,
          shortCode,
          visitCount: 1,
          returnCount: 0,
          isReturning: false,
          totalPageViews: 1,
          activeDays: [todayKey],
          streakDays: 1,
          loyaltyTier: 'New',
          firstSeenAt: now,
          lastSeenAt: now,
          lastOnlineHeartbeatAt: now,
          lastSessionId: sessionId,
          ipAddress: ip,
          maskedIp: masked,
          ipHistory: [ip],
          userAgent: ua,
          deviceType,
          os,
          browser,
          screenSize,
          viewportSize,
          language,
          timezone,
          firstReferrer: referrerRaw,
          lastReferrer: referrerRaw,
          trafficSource,
          utmSource,
          firstPage: pagePath,
          lastPage: pagePath,
          topPages: [{ path: pagePath, count: 1, maxScroll: 0, totalActiveSeconds: 0, lastAt: now }],
          isBot: botCheck.isBot,
          botReason: botCheck.reason,
          riskScore: botCheck.riskScore,
          consentStatus,
          sessionHistory: [activeSession]
        });
        linkAuthenticatedUser(visitor, req);
        recomputeVisitorAggregates(visitor, settings);
        shouldSendNewTg = true;
      } else {
        const prevLastSeen = visitor.lastSeenAt ? new Date(visitor.lastSeenAt).getTime() : now.getTime();
        const gapMinutes = Math.max(0, (now.getTime() - prevLastSeen) / 60000);
        const existingSession = findSession(visitor, clientSessionId);

        const effectiveNewTabGap = Math.max(0.05, Number(settings.newTabReturnGapMinutes) || 0);
        const sessionTimedOut = gapMinutes >= settings.sessionTimeoutMinutes;
        const reopenedTabReturn = isNewTabSession && gapMinutes >= effectiveNewTabGap && (!clientSessionId || clientSessionId !== visitor.lastSessionId);
        isNewSession = (justPromotedFromServer && existingSession && gapMinutes < 1)
          ? false
          : (!existingSession || sessionTimedOut || reopenedTabReturn);

        const ipChanged = ip && ip !== visitor.ipAddress;
        visitor.ipAddress = ip;
        visitor.maskedIp = masked;
        if (!Array.isArray(visitor.ipHistory)) visitor.ipHistory = [];
        if (ip && !visitor.ipHistory.includes(ip)) {
          visitor.ipHistory.push(ip);
          if (visitor.ipHistory.length > 10) visitor.ipHistory = visitor.ipHistory.slice(-10);
        }
        visitor.userAgent = ua;
        visitor.deviceType = deviceType;
        visitor.os = os;
        visitor.browser = browser;
        if (screenSize) visitor.screenSize = screenSize;
        if (viewportSize) visitor.viewportSize = viewportSize;
        if (language) visitor.language = language;
        if (timezone) visitor.timezone = timezone;
        if (consentStatus !== 'pending') visitor.consentStatus = consentStatus;
        if (botCheck.isBot && !visitor.isBot) {
          visitor.isBot = true;
          visitor.botReason = botCheck.reason;
          visitor.riskScore = Math.max(visitor.riskScore || 0, botCheck.riskScore);
        }
        linkAuthenticatedUser(visitor, req);

        if (isNewSession) {
          const roundedGap = Math.round(gapMinutes);
          const prevReturnCount = visitor.returnCount || 0;
          visitor.visitCount = (visitor.visitCount || 1) + 1;
          visitor.returnCount = visitor.visitCount - 1;
          visitor.isReturning = true;
          visitor.lastReturnAt = now;
          visitor.lastGapMinutes = roundedGap;
          visitor.avgGapMinutes = prevReturnCount > 0
            ? Math.round(((visitor.avgGapMinutes || 0) * prevReturnCount + roundedGap) / (prevReturnCount + 1))
            : roundedGap;
          visitor.totalPageViews = (visitor.totalPageViews || 0) + 1;

          if (!Array.isArray(visitor.activeDays)) visitor.activeDays = [];
          if (!visitor.activeDays.includes(todayKey)) {
            visitor.activeDays.push(todayKey);
            if (visitor.activeDays.length > 90) visitor.activeDays = visitor.activeDays.slice(-90);
          }
          visitor.streakDays = computeStreakDays(visitor.activeDays);

          const sessionId = generateSessionId();
          visitor.lastSessionId = sessionId;
          if (trafficSource !== 'Internal') {
            visitor.lastReferrer = referrerRaw;
            if (visitor.trafficSource === 'Direct' && trafficSource !== 'Direct') {
              visitor.trafficSource = trafficSource;
            }
          }

          activeSession = {
            sessionId,
            visitNumber: visitor.visitCount,
            isReturningSession: true,
            gapMinutes: roundedGap,
            startedAt: now,
            lastSeenAt: now,
            durationSeconds: 0,
            activeSeconds: 0,
            maxScrollDepthPercent: 0,
            scrollEventsCount: 0,
            clicksCount: 0,
            pagesVisited: [pagePath],
            toolsOpened: [],
            toolsCompleted: [],
            downloads: [],
            entryPage: pagePath,
            exitPage: pagePath,
            referrer: referrerRaw,
            trafficSource: trafficSource === 'Internal' ? visitor.trafficSource : trafficSource,
            utmSource,
            engagementType: 'No Interaction',
            engagementScore: 0,
            ip,
            maskedIp: masked,
            city: ipChanged ? 'Unknown' : (visitor.city || 'Unknown'),
            country: ipChanged ? 'Unknown' : (visitor.country || 'Unknown'),
            isp: ipChanged ? 'Unknown' : (visitor.isp || 'Unknown'),
            deviceType,
            os,
            browser,
            screenSize
          };
          visitor.sessionHistory.push(activeSession);
          if (visitor.sessionHistory.length > 50) {
            visitor.sessionHistory = visitor.sessionHistory.slice(-50);
          }
          milestone = getMilestoneForVisit(visitor.visitCount);
          shouldSendReturnTg = true;
        } else {
          // Same session navigation
          activeSession = existingSession;
          const isPageChange = visitor.lastPage !== pagePath;
          if (isPageChange) {
            visitor.totalPageViews = (visitor.totalPageViews || 0) + 1;
          } else if (settings.notifyEveryVisit) {
            shouldSendReturnTg = true;
          }
          activeSession.lastSeenAt = now;
          activeSession.exitPage = pagePath;
          if (!Array.isArray(activeSession.pagesVisited)) activeSession.pagesVisited = [];
          if (!activeSession.pagesVisited.includes(pagePath) && activeSession.pagesVisited.length < 25) {
            activeSession.pagesVisited.push(pagePath);
          }
          if (ipChanged) {
            activeSession.ip = ip;
            activeSession.maskedIp = masked;
          }
        }

        visitor.lastSeenAt = now;
        visitor.lastOnlineHeartbeatAt = now;
        visitor.lastPage = pagePath;
        upsertTopPage(visitor, pagePath, 0, 0, true);
        recomputeVisitorAggregates(visitor, settings);
      }

      await visitor.save();
      const savedSessionId = activeSession.sessionId;

      // Sync linkedVisitorId on User if logged in
      if (visitor.userId && req.user) {
        User.updateOne({ _id: visitor.userId }, { $set: { linkedVisitorId: visitor.visitorId } }).catch(() => {});
      }

      // Log live activity event immediately
      const displayName = getVisitorDisplayName(visitor);
      if (isNewVisitor) {
        await logEvent({
          visitorId: visitor.visitorId,
          shortCode: visitor.shortCode,
          displayName,
          eventType: visitor.isBot ? 'bot_detected' : 'new_visitor',
          visitNumber: 1,
          returnCount: 0,
          isReturning: false,
          page: pagePath,
          city: visitor.city,
          country: visitor.country,
          deviceType: visitor.deviceType,
          browser: visitor.browser,
          maskedIp: visitor.maskedIp,
          isBot: visitor.isBot,
          summary: `${visitor.isBot ? 'Bot detected' : 'New visitor landed'} on ${pagePath} (${trafficSource})`
        });
      } else if (isNewSession) {
        await logEvent({
          visitorId: visitor.visitorId,
          shortCode: visitor.shortCode,
          displayName,
          eventType: milestone > 0 ? 'milestone_loyalty' : 'returning_visitor',
          visitNumber: visitor.visitCount,
          returnCount: visitor.returnCount,
          isReturning: true,
          page: pagePath,
          gapMinutes: activeSession.gapMinutes,
          scrollDepthPercent: visitor.avgScrollDepthPercent,
          city: visitor.city,
          country: visitor.country,
          deviceType: visitor.deviceType,
          browser: visitor.browser,
          maskedIp: visitor.maskedIp,
          isBot: visitor.isBot,
          summary: milestone > 0
            ? `Milestone Visit #${visitor.visitCount}! Returned on ${pagePath}`
            : `Returned for Visit #${visitor.visitCount} (avg scroll ${visitor.avgScrollDepthPercent}%) on ${pagePath}`
        });
      } else {
        await logEvent({
          visitorId: visitor.visitorId,
          shortCode: visitor.shortCode,
          displayName,
          eventType: 'page_view',
          visitNumber: visitor.visitCount,
          returnCount: visitor.returnCount,
          isReturning: visitor.isReturning,
          page: pagePath,
          city: visitor.city,
          country: visitor.country,
          deviceType: visitor.deviceType,
          browser: visitor.browser,
          maskedIp: visitor.maskedIp,
          isBot: visitor.isBot,
          summary: `Viewed ${pagePath}`
        });
      }

      // Send immediate HTTP response so frontend stays ultra-fast
      res.json({
        ok: true,
        visitorId: visitor.visitorId,
        shortCode: visitor.shortCode,
        sessionId: savedSessionId,
        visitCount: visitor.visitCount,
        returnCount: visitor.returnCount,
        isReturning: visitor.isReturning,
        isNewSession
      });

      // Async background Geo-IP enrichment + Telegram dispatch
      if (shouldSendNewTg || shouldSendReturnTg || visitor.city === 'Unknown') {
        setImmediate(async () => {
          try {
            const vDoc = await Visitor.findOne({ visitorId: visitor.visitorId });
            if (!vDoc) return;
            const sess = findSession(vDoc, savedSessionId);
            if (!sess) return;

            if (!vDoc.city || vDoc.city === 'Unknown' || sess.city === 'Unknown') {
              const geo = await lookupGeoIp(ip);
              if (geo) {
                vDoc.city = geo.city;
                vDoc.region = geo.region || '';
                vDoc.country = geo.country;
                vDoc.countryCode = geo.countryCode;
                vDoc.isp = geo.isp;
                if (Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) {
                  vDoc.lat = geo.lat;
                  vDoc.lon = geo.lon;
                }
                vDoc.geoPrecision = geo.geoPrecision || '';
                sess.city = geo.city;
                sess.country = geo.country;
                sess.isp = geo.isp;
                if (!vDoc.isBot && isDatacenterOrCloudIsp(geo.isp, geo.asn)) {
                  vDoc.isBot = true;
                  vDoc.botReason = `Cloud/Datacenter: ${geo.isp}${geo.asn ? ' (' + geo.asn + ')' : ''}`;
                  vDoc.riskScore = Math.max(vDoc.riskScore || 0, 85);
                }
              }
            } else if (!vDoc.isBot && isDatacenterOrCloudIsp(vDoc.isp, '')) {
              vDoc.isBot = true;
              vDoc.botReason = `Cloud/Datacenter: ${vDoc.isp}`;
              vDoc.riskScore = Math.max(vDoc.riskScore || 0, 85);
            }

            const serverAlreadyAlerted = hasRecentServerAlert(vDoc.visitorId, ip, pagePath);
            if (serverAlreadyAlerted && (shouldSendNewTg || shouldSendReturnTg)) {
              recordTelegramDebug({
                kind: shouldSendNewTg ? 'new' : 'returning',
                status: 'skipped',
                reason: 'deduped_with_server_page_visit',
                visitorCode: vDoc.shortCode,
                visitCount: vDoc.visitCount || 1
              });
            } else if (shouldSendNewTg && !sess.telegramNewSent) {
              const sent = await sendNewVisitorTelegram(vDoc, sess, { telemetrySessionId });
              if (sent) {
                sess.telegramNewSent = true;
                vDoc.lastTelegramAlertAt = new Date();
              }
            } else if (shouldSendReturnTg && (!sess.telegramReturnSent || (settings.notifyEveryVisit && !isNewSession))) {
              const sent = await sendReturningVisitorTelegram(vDoc, sess, milestone);
              if (sent) {
                sess.telegramReturnSent = true;
                vDoc.lastTelegramAlertAt = new Date();
                if (milestone > 0) vDoc.lastMilestoneSent = milestone;
              }
            }
            await vDoc.save();
          } catch (bgErr) {
            recordTelegramDebug({
              kind: shouldSendNewTg ? 'new' : 'returning',
              status: 'failed',
              reason: bgErr && bgErr.message ? bgErr.message : 'bg_dispatch_error',
              visitorCode: visitor.shortCode,
              visitCount: visitor.visitCount || 1
            });
            console.warn('Monitor background dispatch warning:', bgErr.message);
          }
        });
      }
    } catch (err) {
      console.error('Monitor /visit error:', err.message);
      res.status(200).json({ ok: false });
    }
  });

  // 2. Heartbeat & Exit Scroll/Engagement Tracker
  async function handleEngagementUpdate(req, res, isLeave = false) {
    try {
      const ip = getClientIp(req);
      if (!checkMonitorRateLimit(ip)) {
        return res.status(429).json({ ok: false });
      }
      if (!isDbConnected()) {
        return res.status(200).json({ ok: true, offlineDb: true });
      }

      const body = parseBeaconJson(req.body);
      const cookieVid = parseCookieValue(req, 'pc_vid');
      const visitorId = isValidVisitorId(cookieVid)
        ? cookieVid
        : isValidVisitorId(body.visitorId)
          ? body.visitorId
          : '';
      if (!visitorId) return res.status(204).end();

      const pagePath = sanitizePath(body.page || body.exitPage || '/');
      if (pagePath.startsWith('/controlroommanage')) return res.status(204).end();

      const visitor = await Visitor.findOne({ visitorId });
      if (!visitor) return res.status(204).end();

      const settings = getMonitorSettings();
      const sessionId = isValidVisitorId(body.sessionId) ? body.sessionId : visitor.lastSessionId;
      const session = findSession(visitor, sessionId);
      if (!session) return res.status(204).end();

      const now = new Date();
      const incomingScroll = Math.round(clampNumber(body.maxScrollDepthPercent ?? body.scrollDepthPercent, 0, 100, 0));
      const hasDeltas = body.activeSecondsDelta !== undefined
        || body.durationSecondsDelta !== undefined
        || body.clicksDelta !== undefined
        || body.scrollEventsDelta !== undefined;

      const prevScroll = Math.round(session.maxScrollDepthPercent || 0);
      const prevActive = Math.round(session.activeSeconds || 0);
      const prevDuration = Math.round(session.durationSeconds || 0);
      const prevClicks = Math.round(session.clicksCount || 0);
      const prevScrollEvents = Math.round(session.scrollEventsCount || 0);

      let activeDelta = 0;
      let durDelta = 0;
      let clicksDelta = 0;
      let scrollEvtDelta = 0;

      if (hasDeltas) {
        activeDelta = Math.round(clampNumber(body.activeSecondsDelta, 0, 86400, 0));
        durDelta = Math.round(clampNumber(body.durationSecondsDelta, 0, 86400, 0));
        clicksDelta = Math.round(clampNumber(body.clicksDelta, 0, 50000, 0));
        scrollEvtDelta = Math.round(clampNumber(body.scrollEventsDelta, 0, 50000, 0));
        session.activeSeconds = prevActive + activeDelta;
        session.durationSeconds = prevDuration + durDelta;
        session.clicksCount = prevClicks + clicksDelta;
        session.scrollEventsCount = prevScrollEvents + scrollEvtDelta;
      } else {
        const incomingActive = Math.round(clampNumber(body.activeSeconds, 0, 86400, 0));
        const incomingDuration = Math.round(clampNumber(body.durationSeconds, 0, 86400, 0));
        const incomingClicks = Math.round(clampNumber(body.clicksCount, 0, 50000, 0));
        const incomingScrollEvents = Math.round(clampNumber(body.scrollEventsCount, 0, 50000, 0));
        activeDelta = Math.max(0, incomingActive - prevActive);
        durDelta = Math.max(0, incomingDuration - prevDuration);
        clicksDelta = Math.max(0, incomingClicks - prevClicks);
        scrollEvtDelta = Math.max(0, incomingScrollEvents - prevScrollEvents);
        session.activeSeconds = Math.max(prevActive, incomingActive);
        session.durationSeconds = Math.max(prevDuration, incomingDuration);
        session.clicksCount = Math.max(prevClicks, incomingClicks);
        session.scrollEventsCount = Math.max(prevScrollEvents, incomingScrollEvents);
      }

      session.maxScrollDepthPercent = Math.max(prevScroll, incomingScroll);
      session.exitPage = pagePath;
      session.lastSeenAt = now;
      if (isLeave) session.endedAt = now;

      visitor.lastSeenAt = now;
      visitor.lastOnlineHeartbeatAt = now;
      visitor.lastPage = pagePath;
      visitor.lastScrollDepthPercent = session.maxScrollDepthPercent;
      visitor.maxScrollDepthPercent = Math.max(visitor.maxScrollDepthPercent || 0, session.maxScrollDepthPercent);
      visitor.totalActiveSeconds = (visitor.totalActiveSeconds || 0) + activeDelta;
      visitor.totalTimeSpentSeconds = (visitor.totalTimeSpentSeconds || 0) + durDelta;
      visitor.totalClicks = (visitor.totalClicks || 0) + clicksDelta;
      visitor.totalScrollEvents = (visitor.totalScrollEvents || 0) + scrollEvtDelta;

      upsertTopPage(visitor, pagePath, incomingScroll, activeDelta, false);
      linkAuthenticatedUser(visitor, req);

      session.engagementType = classifyEngagementType({
        toolsCompletedCount: (session.toolsCompleted || []).length,
        toolsOpenedCount: (session.toolsOpened || []).length,
        scrollDepthPercent: session.maxScrollDepthPercent,
        activeSeconds: session.activeSeconds,
        visitCount: visitor.visitCount || 1
      });
      recomputeVisitorAggregates(visitor, settings);
      session.engagementScore = visitor.engagementScore;

      const crossedMilestone = (prevScroll < 50 && incomingScroll >= 50)
        ? 50
        : (prevScroll < 90 && incomingScroll >= 90)
          ? 90
          : 0;

      const meetsSummaryThreshold = session.maxScrollDepthPercent >= settings.minScrollForSummaryAlert
        || (session.toolsOpened && session.toolsOpened.length > 0)
        || (session.toolsCompleted && session.toolsCompleted.length > 0)
        || session.activeSeconds >= 20
        || visitor.isWatchlisted;

      let shouldSendSummary = false;
      if (isLeave && session.isReturningSession && !session.telegramSummarySent && meetsSummaryThreshold) {
        shouldSendSummary = true;
        session.telegramSummarySent = true;
      }

      await visitor.save();

      // Mirror behavior to linked User doc on session leave for Registered User Modal
      if (isLeave && visitor.userId) {
        try {
          const user = await User.findById(visitor.userId);
          if (user) {
            if (!Array.isArray(user.sessionBehaviors)) user.sessionBehaviors = [];
            user.sessionBehaviors.push({
              sessionAt: now,
              scrollDepthPercent: session.maxScrollDepthPercent,
              engagementType: session.engagementType,
              toolsOpenedCount: (session.toolsOpened || []).length,
              timeOnSiteSeconds: session.activeSeconds || session.durationSeconds || 0,
              page: pagePath
            });
            if (user.sessionBehaviors.length > 50) {
              user.sessionBehaviors = user.sessionBehaviors.slice(-50);
            }
            user.totalTimeSpentSeconds = (user.totalTimeSpentSeconds || 0) + activeDelta;
            const bSum = user.sessionBehaviors.reduce((s, b) => s + (b.scrollDepthPercent || 0), 0);
            user.avgScrollDepthPercent = Math.round(bSum / user.sessionBehaviors.length);
            user.maxScrollDepthPercent = Math.max(user.maxScrollDepthPercent || 0, session.maxScrollDepthPercent);
            await user.save();
          }
        } catch (uErr) {}
      }

      if (crossedMilestone > 0) {
        logEvent({
          visitorId: visitor.visitorId,
          shortCode: visitor.shortCode,
          displayName: getVisitorDisplayName(visitor),
          eventType: 'scroll_milestone',
          visitNumber: visitor.visitCount,
          returnCount: visitor.returnCount,
          isReturning: visitor.isReturning,
          page: pagePath,
          scrollDepthPercent: incomingScroll,
          durationSeconds: session.activeSeconds,
          city: visitor.city,
          country: visitor.country,
          deviceType: visitor.deviceType,
          browser: visitor.browser,
          maskedIp: visitor.maskedIp,
          isBot: visitor.isBot,
          summary: `Scrolled ${incomingScroll}% on ${pagePath}`
        });
      }

      if (isLeave && (session.maxScrollDepthPercent >= 15 || session.activeSeconds >= 10)) {
        logEvent({
          visitorId: visitor.visitorId,
          shortCode: visitor.shortCode,
          displayName: getVisitorDisplayName(visitor),
          eventType: 'session_summary',
          visitNumber: session.visitNumber || visitor.visitCount,
          returnCount: visitor.returnCount,
          isReturning: visitor.isReturning,
          page: pagePath,
          scrollDepthPercent: session.maxScrollDepthPercent,
          durationSeconds: session.activeSeconds || session.durationSeconds,
          city: visitor.city,
          country: visitor.country,
          deviceType: visitor.deviceType,
          browser: visitor.browser,
          maskedIp: visitor.maskedIp,
          isBot: visitor.isBot,
          summary: `Session wrap on ${pagePath}: ${session.maxScrollDepthPercent}% scroll, ${session.activeSeconds}s active`
        });
      }

      res.status(204).end();

      if (shouldSendSummary) {
        setImmediate(() => {
          sendReturningSummaryTelegram(visitor, session).catch(() => {});
        });
      }
    } catch (err) {
      res.status(204).end();
    }
  }

  app.post('/api/monitor/heartbeat', (req, res) => handleEngagementUpdate(req, res, false));
  app.post('/api/monitor/leave', express.text({ type: 'text/plain', limit: '32kb' }), (req, res) => handleEngagementUpdate(req, res, true));

  // 3. Tool Activity Event Endpoint
  app.post('/api/monitor/event', async (req, res) => {
    try {
      const ip = getClientIp(req);
      if (!checkMonitorRateLimit(ip)) {
        return res.status(429).json({ ok: false });
      }
      if (!isDbConnected()) return res.status(204).end();

      const body = parseBeaconJson(req.body);
      const allowedTypes = ['tool_open', 'tool_complete', 'tool_download', 'tool_error'];
      if (!allowedTypes.includes(body.eventType)) {
        return res.status(400).json({ ok: false });
      }

      const cookieVid = parseCookieValue(req, 'pc_vid');
      const visitorId = isValidVisitorId(cookieVid)
        ? cookieVid
        : isValidVisitorId(body.visitorId)
          ? body.visitorId
          : '';
      if (!visitorId) return res.status(204).end();

      const toolName = sanitizeShortText(body.toolName || 'Unknown Tool', 80);
      const pagePath = sanitizePath(body.page || '/');

      const visitor = await Visitor.findOne({ visitorId });
      if (!visitor) return res.status(204).end();

      const settings = getMonitorSettings();
      const session = findSession(visitor, isValidVisitorId(body.sessionId) ? body.sessionId : visitor.lastSessionId);
      const now = new Date();

      upsertTopTool(visitor, toolName, body.eventType);
      if (body.eventType === 'tool_open') {
        visitor.toolsOpenedCount = (visitor.toolsOpenedCount || 0) + 1;
        if (session && !session.toolsOpened.includes(toolName) && session.toolsOpened.length < 20) {
          session.toolsOpened.push(toolName);
        }
      } else if (body.eventType === 'tool_complete') {
        visitor.toolsCompletedCount = (visitor.toolsCompletedCount || 0) + 1;
        if (session && !session.toolsCompleted.includes(toolName) && session.toolsCompleted.length < 20) {
          session.toolsCompleted.push(toolName);
        }
      } else if (body.eventType === 'tool_download') {
        visitor.downloadsCount = (visitor.downloadsCount || 0) + 1;
        if (session && !session.downloads.includes(toolName) && session.downloads.length < 20) {
          session.downloads.push(toolName);
        }
      }

      visitor.lastSeenAt = now;
      visitor.lastOnlineHeartbeatAt = now;
      recomputeVisitorAggregates(visitor, settings);
      if (session) {
        session.lastSeenAt = now;
        session.engagementType = classifyEngagementType({
          toolsCompletedCount: (session.toolsCompleted || []).length,
          toolsOpenedCount: (session.toolsOpened || []).length,
          scrollDepthPercent: session.maxScrollDepthPercent || 0,
          activeSeconds: session.activeSeconds || 0,
          visitCount: visitor.visitCount || 1
        });
      }
      await visitor.save();

      const labelMap = {
        tool_open: `Opened tool: ${toolName}`,
        tool_complete: `Completed tool: ${toolName}`,
        tool_download: `Downloaded output from: ${toolName}`,
        tool_error: `Tool error in: ${toolName}`
      };

      await logEvent({
        visitorId: visitor.visitorId,
        shortCode: visitor.shortCode,
        displayName: getVisitorDisplayName(visitor),
        eventType: body.eventType,
        visitNumber: visitor.visitCount,
        returnCount: visitor.returnCount,
        isReturning: visitor.isReturning,
        page: pagePath,
        toolName,
        scrollDepthPercent: visitor.lastScrollDepthPercent || 0,
        city: visitor.city,
        country: visitor.country,
        deviceType: visitor.deviceType,
        browser: visitor.browser,
        maskedIp: visitor.maskedIp,
        isBot: visitor.isBot,
        summary: labelMap[body.eventType]
      });

      res.status(204).end();
    } catch (e) {
      res.status(204).end();
    }
  });

  // ==================== PROTECTED CONTROL ROOM ENDPOINTS ====================

  // 4. Summary KPIs, Leaderboards & Charts Data
  app.get('/api/admin/visitors/summary', requireAdminSession, async (req, res) => {
    try {
      if (!isDbConnected()) {
        return res.json({ success: true, dbOffline: true, stats: await Promise.resolve({
          totalVisitors: 0, returningVisitors: 0, newVisitors: 0, repeatRate: 0,
          totalVisits: 0, totalReturnVisits: 0, onlineNow: 0, vipCount: 0, botCount: 0,
          watchlistedCount: 0, flaggedCount: 0, avgScrollReturning: 0, avgScrollNew: 0,
          avgDurationReturning: 0, avgDurationNew: 0, peakReturner: null, topReturners: [],
          scrollBuckets: [], trend: [], trafficSources: [], devices: [], browsers: [],
          topPages: [], topTools: [], topCities: [],
          hourlyActivity: { returns: new Array(24).fill(0), newVisits: new Array(24).fill(0) }
        }) });
      }
      const range = ['all', '24h', 'today', 'yesterday', 'daybefore', '7d', '30d'].includes(req.query.range) ? req.query.range : 'all';
      const exclude = sanitizeShortText(req.query.exclude || '', 160);
      const stats = await buildSummaryStats(range, exclude);
      res.json({ success: true, stats });
    } catch (err) {
      console.error('Admin visitor summary error:', err.message);
      res.status(500).json({ error: 'Failed to load visitor analytics summary' });
    }
  });

  // 5. Filtered / Sorted Visitor Leaderboard List
  app.get('/api/admin/visitors/list', requireAdminSession, async (req, res) => {
    try {
      if (!isDbConnected()) {
        return res.json({ success: true, dbOffline: true, visitors: [], total: 0, page: 1, totalPages: 1 });
      }
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
      const filterType = String(req.query.filter || 'returning');
      const search = sanitizeShortText(req.query.search || '', 80);
      const excludeRaw = sanitizeShortText(req.query.exclude || '', 160);
      const range = ['all', '24h', 'today', 'yesterday', 'daybefore', '7d', '30d'].includes(req.query.range) ? req.query.range : 'all';
      const sortKey = String(req.query.sort || 'returns');
      const settings = getMonitorSettings();

      const query = {};
      const bounds = getRangeBounds(range);
      if (bounds) query.lastSeenAt = bounds;

      if (filterType === 'returning') {
        query.isBot = { $ne: true };
        query.returnCount = { $gte: 1 };
      } else if (filterType === 'new') {
        query.isBot = { $ne: true };
        query.returnCount = 0;
      } else if (filterType === 'vip') {
        query.isBot = { $ne: true };
        query.visitCount = { $gte: settings.vipThresholdVisits };
      } else if (filterType === 'watchlisted') {
        query.isWatchlisted = true;
      } else if (filterType === 'online') {
        query.isBot = { $ne: true };
        query.lastOnlineHeartbeatAt = { $gte: new Date(Date.now() - 2 * 60 * 1000) };
      } else if (filterType === 'deep_scroll') {
        query.isBot = { $ne: true };
        query.maxScrollDepthPercent = { $gte: 60 };
      } else if (filterType === 'linked') {
        query.userEmail = { $ne: '' };
      } else if (filterType === 'bots') {
        query.$or = [{ isBot: true }, { isFlagged: true }];
      } else if (filterType === 'all') {
        query.isBot = { $ne: true };
      }

      const andClauses = [];
      if (search) {
        andClauses.push({ $or: buildTextMatchOr(search) });
      }
      const excludeConds = buildExcludeConditions(excludeRaw);
      if (excludeConds.length) {
        andClauses.push(...excludeConds);
      }
      const consentFilter = String(req.query.consent || '').toLowerCase();
      if (consentFilter === 'accepted') {
        query.consentStatus = 'accepted';
      } else if (consentFilter === 'rejected') {
        query.consentStatus = 'rejected';
      } else if (consentFilter === 'pending') {
        andClauses.push({ $or: [{ consentStatus: 'pending' }, { consentStatus: null }, { consentStatus: '' }] });
      }
      if (andClauses.length) {
        if (query.$or) {
          andClauses.unshift({ $or: query.$or });
          delete query.$or;
        }
        query.$and = andClauses;
      }

      const sortMap = {
        returns: { returnCount: -1, visitCount: -1, lastSeenAt: -1 },
        latest: { lastSeenAt: -1 },
        scroll: { avgScrollDepthPercent: -1, maxScrollDepthPercent: -1, returnCount: -1 },
        time: { totalActiveSeconds: -1, returnCount: -1 },
        score: { engagementScore: -1, returnCount: -1 },
        pages: { totalPageViews: -1, returnCount: -1 },
        tools: { toolsCompletedCount: -1, toolsOpenedCount: -1, returnCount: -1 }
      };
      const sortObj = sortMap[sortKey] || sortMap.returns;

      const [visitors, total] = await Promise.all([
        Visitor.find(query)
          .select('-sessionHistory.ip -sessionHistory.pagesVisited -sessionHistory.toolsOpened -sessionHistory.toolsCompleted -sessionHistory.downloads -userAgent -topPages -ipHistory')
          .sort(sortObj)
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Visitor.countDocuments(query)
      ]);

      const onlineCutoff = Date.now() - 2 * 60 * 1000;
      const formatted = visitors.map(v => {
        const topToolObj = (v.topTools || []).slice().sort((a, b) => (b.completions * 2 + b.opens) - (a.completions * 2 + a.opens))[0];
        return {
          _id: v._id,
          visitorId: v.visitorId,
          shortCode: v.shortCode,
          displayName: getVisitorDisplayName(v),
          alias: v.alias || '',
          tags: v.tags || [],
          notes: v.notes || '',
          userName: v.userName || '',
          userEmail: v.userEmail || '',
          userAvatar: v.userAvatar || '',
          visitCount: v.visitCount || 1,
          returnCount: v.returnCount || 0,
          isReturning: !!v.isReturning,
          streakDays: v.streakDays || 1,
          loyaltyTier: v.loyaltyTier || 'New',
          engagementTier: v.engagementTier || 'No Interaction',
          engagementScore: v.engagementScore || 0,
          totalPageViews: v.totalPageViews || 1,
          totalActiveSeconds: v.totalActiveSeconds || 0,
          totalTimeSpentSeconds: v.totalTimeSpentSeconds || 0,
          totalClicks: v.totalClicks || 0,
          toolsOpenedCount: v.toolsOpenedCount || 0,
          toolsCompletedCount: v.toolsCompletedCount || 0,
          downloadsCount: v.downloadsCount || 0,
          topTool: topToolObj ? topToolObj.name : '',
          maxScrollDepthPercent: Math.round(v.maxScrollDepthPercent || 0),
          avgScrollDepthPercent: Math.round(v.avgScrollDepthPercent || 0),
          lastScrollDepthPercent: Math.round(v.lastScrollDepthPercent || 0),
          firstSeenAt: v.firstSeenAt,
          lastSeenAt: v.lastSeenAt,
          lastReturnAt: v.lastReturnAt,
          lastGapMinutes: v.lastGapMinutes || 0,
          avgGapMinutes: v.avgGapMinutes || 0,
          isOnline: !!(v.lastOnlineHeartbeatAt && new Date(v.lastOnlineHeartbeatAt).getTime() >= onlineCutoff),
          maskedIp: v.maskedIp || maskIp(v.ipAddress),
          ipAddress: v.ipAddress || 'Unknown',
          city: v.city || 'Unknown',
          country: v.country || 'Unknown',
          isp: v.isp || 'Unknown',
          deviceType: v.deviceType || 'Unknown',
          os: v.os || 'Unknown',
          browser: v.browser || 'Unknown',
          trafficSource: v.trafficSource || 'Direct',
          firstPage: v.firstPage || '/',
          lastPage: v.lastPage || '/',
          isBot: !!v.isBot,
          botReason: v.botReason || '',
          riskScore: v.riskScore || 0,
          isWatchlisted: !!v.isWatchlisted,
          isFlagged: !!v.isFlagged,
          flagReason: v.flagReason || '',
          consentStatus: v.consentStatus || 'pending',
          sessionsCount: (v.sessionHistory || []).length
        };
      });

      res.json({
        success: true,
        visitors: formatted,
        total,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit))
      });
    } catch (err) {
      console.error('Admin visitor list error:', err.message);
      res.status(500).json({ error: 'Failed to retrieve visitors list' });
    }
  });

  // 6. Live Active Online Users & Event Feed
  app.get('/api/admin/visitors/live/feed', requireAdminSession, async (req, res) => {
    try {
      if (!isDbConnected()) {
        return res.json({ success: true, dbOffline: true, onlineVisitors: [], events: [] });
      }
      const eventFilter = String(req.query.eventType || 'all');
      const includeBots = req.query.includeBots === 'true';
      const onlineCutoff = new Date(Date.now() - 2 * 60 * 1000);

      const evQuery = {};
      if (!includeBots) evQuery.isBot = { $ne: true };
      if (eventFilter && eventFilter !== 'all') evQuery.eventType = eventFilter;

      const [onlineRaw, events] = await Promise.all([
        Visitor.find({
          lastOnlineHeartbeatAt: { $gte: onlineCutoff },
          ...(includeBots ? {} : { isBot: { $ne: true } })
        })
          .select('visitorId shortCode alias userName userEmail visitCount returnCount isReturning lastPage lastScrollDepthPercent avgScrollDepthPercent totalActiveSeconds city country deviceType browser lastOnlineHeartbeatAt isWatchlisted isBot sessionHistory')
          .sort({ lastOnlineHeartbeatAt: -1 })
          .limit(50)
          .lean(),
        MonitorEvent.find(evQuery)
          .sort({ createdAt: -1 })
          .limit(80)
          .lean()
      ]);

      const onlineVisitors = onlineRaw.map(v => {
        const lastSess = Array.isArray(v.sessionHistory) && v.sessionHistory.length > 0
          ? v.sessionHistory[v.sessionHistory.length - 1]
          : null;
        return {
          _id: v._id,
          visitorId: v.visitorId,
          shortCode: v.shortCode,
          displayName: getVisitorDisplayName(v),
          userEmail: v.userEmail || '',
          visitCount: v.visitCount || 1,
          returnCount: v.returnCount || 0,
          isReturning: !!v.isReturning,
          currentPage: v.lastPage || '/',
          liveScroll: Math.round(lastSess ? (lastSess.maxScrollDepthPercent || 0) : (v.lastScrollDepthPercent || 0)),
          activeSeconds: lastSess ? (lastSess.activeSeconds || 0) : 0,
          city: v.city || 'Unknown',
          country: v.country || 'Unknown',
          deviceType: v.deviceType || 'Unknown',
          browser: v.browser || 'Unknown',
          isWatchlisted: !!v.isWatchlisted,
          isBot: !!v.isBot,
          lastHeartbeatAt: v.lastOnlineHeartbeatAt
        };
      });

      res.json({ success: true, onlineVisitors, events });
    } catch (err) {
      res.status(500).json({ error: 'Failed to retrieve live activity feed' });
    }
  });

  // 7. Export Visitors (CSV or JSON with formula injection protection)
  app.get('/api/admin/visitors/export', requireAdminSession, async (req, res) => {
    try {
      if (!isDbConnected()) return res.status(503).json({ error: 'Database unavailable' });
      const format = req.query.format === 'csv' ? 'csv' : 'json';
      const filterType = String(req.query.filter || 'returning');
      const query = {};
      if (filterType === 'returning') {
        query.isBot = { $ne: true };
        query.returnCount = { $gte: 1 };
      } else if (filterType === 'all') {
        query.isBot = { $ne: true };
      }

      const visitors = await Visitor.find(query).sort({ returnCount: -1, lastSeenAt: -1 }).limit(1000).lean();

      if (format === 'csv') {
        const headers = [
          'ShortCode', 'DisplayName', 'LinkedEmail', 'Visits', 'Returns', 'StreakDays',
          'LoyaltyTier', 'AvgScroll%', 'MaxScroll%', 'LastScroll%', 'TotalActiveSec',
          'TotalPageViews', 'ToolsOpened', 'ToolsCompleted', 'Downloads', 'EngagementScore',
          'City', 'Country', 'ISP', 'MaskedIP', 'Device', 'OS', 'Browser', 'Source',
          'FirstSeen', 'LastSeen', 'AvgGapMin', 'Watchlisted', 'Flagged', 'Tags', 'Notes'
        ];
        const rows = visitors.map(v => [
          v.shortCode, getVisitorDisplayName(v), v.userEmail || '', v.visitCount || 1, v.returnCount || 0,
          v.streakDays || 1, v.loyaltyTier || 'New', Math.round(v.avgScrollDepthPercent || 0),
          Math.round(v.maxScrollDepthPercent || 0), Math.round(v.lastScrollDepthPercent || 0),
          v.totalActiveSeconds || 0, v.totalPageViews || 1, v.toolsOpenedCount || 0,
          v.toolsCompletedCount || 0, v.downloadsCount || 0, v.engagementScore || 0,
          v.city || 'Unknown', v.country || 'Unknown', v.isp || 'Unknown',
          v.maskedIp || maskIp(v.ipAddress), v.deviceType || 'Unknown', v.os || 'Unknown',
          v.browser || 'Unknown', v.trafficSource || 'Direct',
          v.firstSeenAt ? new Date(v.firstSeenAt).toISOString() : '',
          v.lastSeenAt ? new Date(v.lastSeenAt).toISOString() : '',
          v.avgGapMinutes || 0, v.isWatchlisted ? 'YES' : 'NO', v.isFlagged ? 'YES' : 'NO',
          (v.tags || []).join('; '), v.notes || ''
        ].map(safeCsvCell).join(','));

        const csv = [headers.join(','), ...rows].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="pixelcraft_returning_visitors_${Date.now()}.csv"`);
        return res.send(csv);
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="pixelcraft_visitors_${Date.now()}.json"`);
      res.send(JSON.stringify(visitors, null, 2));
    } catch (err) {
      res.status(500).json({ error: 'Failed to export visitors' });
    }
  });

  // 8. Monitor Settings & Telegram Controls
  async function isTelegramReady() {
    try {
      const telegramAlert = require('../utils/telegramAlert');
      if (typeof telegramAlert.resolveTelegramCredentials === 'function') {
        const creds = await telegramAlert.resolveTelegramCredentials({});
        if (creds && creds.token && creds.chatId) return true;
      }
    } catch (e) {}
    return !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
  }

  app.get('/api/admin/monitor/settings', requireAdminSession, async (req, res) => {
    let controlRoomRules = { guestVisit: true, returningVisitor: true, returningSummary: true };
    try {
      const telemetryStore = require('../utils/telemetryStore');
      if (telemetryStore && typeof telemetryStore.getConfig === 'function') {
        const cfg = await telemetryStore.getConfig();
        const tr = (cfg && cfg.telegramRules) || {};
        controlRoomRules = {
          guestVisit: tr.guestVisit !== false,
          returningVisitor: tr.returningVisitor !== false,
          returningSummary: tr.returningSummary !== false
        };
      }
    } catch (e) {}
    res.json({
      success: true,
      settings: getMonitorSettings(),
      telegramConfigured: await isTelegramReady(),
      lastTelegramDebug: getLastTelegramDebug(),
      controlRoomRules
    });
  });

  app.post('/api/admin/monitor/settings', requireAdminSession, (req, res) => {
    const updated = updateMonitorSettings(req.body || {});
    res.json({ success: true, settings: updated });
  });

  app.post('/api/admin/monitor/telegram-test', requireAdminSession, async (req, res) => {
    const configured = await isTelegramReady();
    if (!configured) {
      return res.status(400).json({
        success: false,
        error: 'Telegram Bot Token or Chat ID is missing (configure in Control Room Vault or Render env).'
      });
    }
    const ok = await sendTelegramAlert(
      `✅ <b>PixelCraft AI Control Room — Returning Monitor Test</b>\n\n` +
      `Returning Visitor Monitor, Scroll Depth &amp; Map Alert uplink is active!\n` +
      `🕒 <b>Time:</b> ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`
    );
    if (ok) return res.json({ success: true, message: 'Test alert delivered to Telegram!' });
    res.status(500).json({ success: false, error: 'Telegram API rejected the test message. Check token/chat ID.' });
  });

  app.post('/api/admin/monitor/send-digest', requireAdminSession, async (req, res) => {
    try {
      const configured = await isTelegramReady();
      if (!configured) {
        return res.status(400).json({
          success: false,
          error: 'Telegram Bot Token or Chat ID is missing (configure in Control Room Vault or Render env).'
        });
      }
      const stats = isDbConnected() ? await buildSummaryStats('7d') : {};
      const ok = await sendDigestTelegram(stats, stats.topReturners || []);
      if (ok) return res.json({ success: true, message: 'Returning visitors digest sent to Telegram!' });
      res.status(500).json({ success: false, error: 'Failed to send Telegram digest.' });
    } catch (e) {
      res.status(500).json({ success: false, error: 'Digest generation failed.' });
    }
  });

  // 9. Update Visitor Meta (Alias, Tags, Notes, Watchlist, Flag)
  app.post('/api/admin/visitors/update-meta', requireAdminSession, async (req, res) => {
    try {
      const { id, alias, tags, notes, isWatchlisted, isFlagged, flagReason } = req.body || {};
      if (!id || !/^[a-fA-F0-9]{24}$/.test(id)) {
        return res.status(400).json({ error: 'Invalid visitor record ID' });
      }
      const update = {};
      if (typeof alias === 'string') update.alias = sanitizeShortText(alias, 80);
      if (typeof notes === 'string') update.notes = sanitizeShortText(notes, 1000);
      if (typeof flagReason === 'string') update.flagReason = sanitizeShortText(flagReason, 200);
      if (typeof isWatchlisted === 'boolean') update.isWatchlisted = isWatchlisted;
      if (typeof isFlagged === 'boolean') update.isFlagged = isFlagged;
      if (Array.isArray(tags)) {
        update.tags = tags.map(t => sanitizeShortText(t, 30)).filter(Boolean).slice(0, 12);
      } else if (typeof tags === 'string') {
        update.tags = tags.split(',').map(t => sanitizeShortText(t, 30)).filter(Boolean).slice(0, 12);
      }

      const updated = await Visitor.findByIdAndUpdate(id, { $set: update }, { new: true });
      if (!updated) return res.status(404).json({ error: 'Visitor not found' });
      res.json({ success: true, visitor: updated, displayName: getVisitorDisplayName(updated) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update visitor metadata' });
    }
  });

  // 10. Push Specific Visitor Dossier to Telegram
  app.post('/api/admin/visitors/send-telegram', requireAdminSession, async (req, res) => {
    try {
      const { id } = req.body || {};
      if (!id || !/^[a-fA-F0-9]{24}$/.test(id)) {
        return res.status(400).json({ error: 'Invalid visitor record ID' });
      }
      const visitor = await Visitor.findById(id).lean();
      if (!visitor) return res.status(404).json({ error: 'Visitor not found' });
      const ok = await sendVisitorDossierTelegram(visitor);
      if (ok) return res.json({ success: true, message: 'Visitor dossier sent to Telegram!' });
      res.status(400).json({ success: false, error: 'Could not send Telegram alert (check bot token/chat ID).' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to send visitor dossier' });
    }
  });

  // 11. Delete Visitor Record
  app.post('/api/admin/visitors/delete', requireAdminSession, async (req, res) => {
    try {
      const { id } = req.body || {};
      if (!id || !/^[a-fA-F0-9]{24}$/.test(id)) {
        return res.status(400).json({ error: 'Invalid visitor record ID' });
      }
      const deleted = await Visitor.findByIdAndDelete(id);
      if (!deleted) return res.status(404).json({ error: 'Visitor not found' });
      await MonitorEvent.deleteMany({ visitorId: deleted.visitorId });
      res.json({ success: true, message: 'Visitor record deleted' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete visitor' });
    }
  });

  // 12. Purge Bot Records
  app.post('/api/admin/visitors/purge-bots', requireAdminSession, async (req, res) => {
    try {
      const [vRes, eRes] = await Promise.all([
        Visitor.deleteMany({ isBot: true }),
        MonitorEvent.deleteMany({ isBot: true })
      ]);
      res.json({
        success: true,
        message: `Purged ${vRes.deletedCount || 0} bot records and ${eRes.deletedCount || 0} bot events.`
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to purge bot records' });
    }
  });

  // 13. Single Visitor Full Dossier (placed after static sub-routes)
  app.get('/api/admin/visitors/:id', requireAdminSession, async (req, res) => {
    try {
      const id = req.params.id;
      if (!/^[a-fA-F0-9]{24}$/.test(id)) {
        return res.status(400).json({ error: 'Invalid visitor ID' });
      }
      const visitor = await Visitor.findById(id).lean();
      if (!visitor) return res.status(404).json({ error: 'Visitor not found' });
      const recentEvents = await MonitorEvent.find({ visitorId: visitor.visitorId })
        .sort({ createdAt: -1 })
        .limit(40)
        .lean();
      res.json({
        success: true,
        visitor: { ...visitor, displayName: getVisitorDisplayName(visitor) },
        recentEvents
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load visitor dossier' });
    }
  });

  // 14. Read-only Mobile Home-Screen Widget Endpoint (KWGT / HTTP Shortcuts / Tasker)
  // Protected by WIDGET_API_KEY env var, falling back to Control Room ADMIN_PASSWORD (timing-safe). Returns zero PII.
  const widgetRateMap = new Map();
  function checkWidgetRateLimit(ip) {
    const now = Date.now();
    let rec = widgetRateMap.get(ip);
    if (!rec || now > rec.resetAt) rec = { count: 0, resetAt: now + 60000 };
    rec.count++;
    widgetRateMap.set(ip, rec);
    if (widgetRateMap.size > 500) {
      for (const [k, v] of widgetRateMap.entries()) {
        if (now > v.resetAt) widgetRateMap.delete(k);
      }
    }
    return rec.count <= 30;
  }

  function safeEqualToken(provided, expected) {
    const a = Buffer.from(String(provided || ''), 'utf8');
    const b = Buffer.from(String(expected || ''), 'utf8');
    if (a.length !== b.length || b.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  }

  app.get('/api/widget/live-count', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    const expectedKey = String(process.env.WIDGET_API_KEY || process.env.ADMIN_PASSWORD || '').trim();
    if (!expectedKey) {
      return res.status(503).json({ ok: false, error: 'Widget API not configured (set WIDGET_API_KEY or ADMIN_PASSWORD in Render env).' });
    }
    const ip = getClientIp(req);
    if (!checkWidgetRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'Rate limit exceeded' });
    }
    const providedKey = String(req.headers['x-widget-key'] || req.query.key || '').trim();
    if (!safeEqualToken(providedKey, expectedKey)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }

    const now = new Date();
    const onlineCutoff = new Date(now.getTime() - 2 * 60 * 1000);
    const todayKey = getIstDateKey(now);
    const todayStartUtc = new Date(`${todayKey}T00:00:00+05:30`);
    let tokyoTime = '--:--';
    try {
      tokyoTime = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch (e) {}

    let liveRadar = { total: 0, tools: 0, website: 0 };
    try {
      const telemetryStore = require('../utils/telemetryStore');
      if (telemetryStore && typeof telemetryStore.getLiveSessionStats === 'function') {
        const s = telemetryStore.getLiveSessionStats();
        liveRadar = { total: s.total || 0, tools: s.tools || 0, website: s.website || 0 };
      }
    } catch (e) {}

    if (!isDbConnected()) {
      return res.json({
        ok: true,
        status: 'online',
        dbConnected: false,
        live: liveRadar.total,
        tools: liveRadar.tools,
        website: liveRadar.website,
        todayVisitors: 0,
        todayReturning: 0,
        returningTotal: 0,
        totalVisitors: 0,
        botsBlockedToday: 0,
        registeredUsers: 0,
        avgScroll: 0,
        topCity: '-',
        topTool: '-',
        uptimeMin: Math.floor(process.uptime() / 60),
        tokyoTime,
        summary: `Live ${liveRadar.total} • JST ${tokyoTime}`,
        updatedAt: now.toISOString()
      });
    }

    try {
      const [
        onlineDb,
        todayVisitorsDocs,
        returningTotal,
        totalVisitors,
        botsBlockedToday,
        registeredUsers
      ] = await Promise.all([
        Visitor.countDocuments({ isBot: { $ne: true }, lastOnlineHeartbeatAt: { $gte: onlineCutoff } }),
        Visitor.find({ isBot: { $ne: true }, lastSeenAt: { $gte: todayStartUtc } })
          .select('returnCount visitCount avgScrollDepthPercent city countryCode topTools')
          .lean(),
        Visitor.countDocuments({ isBot: { $ne: true }, $or: [{ returnCount: { $gte: 1 } }, { visitCount: { $gte: 2 } }] }),
        Visitor.countDocuments({ isBot: { $ne: true } }),
        Visitor.countDocuments({ isBot: true, lastSeenAt: { $gte: todayStartUtc } }),
        User.countDocuments({})
      ]);

      const todayVisitors = todayVisitorsDocs.length;
      const todayReturning = todayVisitorsDocs.filter(v => (v.returnCount || 0) >= 1 || (v.visitCount || 1) >= 2).length;
      const scrollSum = todayVisitorsDocs.reduce((acc, v) => acc + clampNumber(v.avgScrollDepthPercent, 0, 100, 0), 0);
      const avgScroll = todayVisitors > 0 ? Math.round(scrollSum / todayVisitors) : 0;

      const cityCounts = {};
      const toolCounts = {};
      for (const v of todayVisitorsDocs) {
        if (v.city && v.city !== 'Unknown') {
          const label = v.countryCode ? `${v.city}, ${v.countryCode}` : v.city;
          cityCounts[label] = (cityCounts[label] || 0) + 1;
        }
        if (Array.isArray(v.topTools)) {
          for (const t of v.topTools) {
            if (t && t.name) toolCounts[t.name] = (toolCounts[t.name] || 0) + (t.opens || 0) + (t.completions || 0);
          }
        }
      }
      const topCity = Object.entries(cityCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';
      const topTool = Object.entries(toolCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';
      const live = Math.max(liveRadar.total, onlineDb);

      return res.json({
        ok: true,
        status: 'online',
        dbConnected: true,
        live,
        tools: liveRadar.tools,
        website: liveRadar.website,
        todayVisitors,
        todayReturning,
        returningTotal,
        totalVisitors,
        botsBlockedToday,
        registeredUsers,
        avgScroll,
        topCity,
        topTool,
        uptimeMin: Math.floor(process.uptime() / 60),
        tokyoTime,
        summary: `Live ${live} • Today ${todayVisitors} • Ret ${todayReturning}`,
        updatedAt: now.toISOString()
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: 'Widget query failed' });
    }
  });

  // =========================================================================
  // GLOBAL GEO INTELLIGENCE: City Ranking, Country Ranking & World Coverage
  // =========================================================================
  app.get('/api/admin/visitors/geo/intelligence', requireAdminSession, async (req, res) => {
    try {
      if (!isDbConnected()) {
        return res.json({
          ok: true,
          dbOffline: true,
          range: String(req.query.range || 'all'),
          totals: {
            uniqueVisitors: 0,
            totalVisits: 0,
            returnVisits: 0,
            returningVisitors: 0,
            totalCities: 0,
            visitedCountries: 0,
            onlineNow: 0,
            avgScrollDepth: 0
          },
          cities: [],
          countries: [],
          highlights: {}
        });
      }

      const rawRange = String(req.query.range || 'all').toLowerCase();
      const range = ['all', '24h', 'today', 'yesterday', 'daybefore', '7d', '30d'].includes(rawRange) ? rawRange : 'all';
      const excludeRaw = sanitizeShortText(req.query.exclude || '', 160);
      const bounds = getRangeBounds(range);
      const query = { isBot: { $ne: true } };
      if (bounds) {
        query.lastSeenAt = bounds;
      }
      const exclConds = buildExcludeConditions(excludeRaw);
      if (exclConds.length) {
        query.$and = exclConds;
      }

      const visitors = await Visitor.find(query)
        .select('city country countryCode visitCount returnCount avgScrollDepthPercent maxScrollDepthPercent totalActiveSeconds totalTimeSpentSeconds lastSeenAt lastOnlineHeartbeatAt deviceType browser trafficSource')
        .lean();

      const onlineCutoff = Date.now() - 2 * 60 * 1000;
      const cityMap = new Map();
      const countryMap = new Map();

      let totalVisits = 0;
      let totalReturnVisits = 0;
      let returningVisitors = 0;
      let onlineNow = 0;
      let scrollSum = 0;

      for (const v of visitors) {
        const visits = Math.max(1, Number(v.visitCount) || 1);
        const returns = Math.max(0, Number(v.returnCount) || Math.max(0, visits - 1));
        const scroll = Math.min(100, Math.max(0, Number(v.avgScrollDepthPercent) || 0));
        const dur = Math.max(0, Number(v.totalActiveSeconds) || Number(v.totalTimeSpentSeconds) || 0);
        const lastMs = v.lastSeenAt ? new Date(v.lastSeenAt).getTime() : 0;
        const hbMs = v.lastOnlineHeartbeatAt ? new Date(v.lastOnlineHeartbeatAt).getTime() : 0;
        const isOnline = Math.max(lastMs, hbMs) >= onlineCutoff;

        totalVisits += visits;
        totalReturnVisits += returns;
        if (returns > 0) returningVisitors += 1;
        if (isOnline) onlineNow += 1;
        scrollSum += scroll;

        const rawCity = String(v.city || '').trim();
        const city = rawCity && rawCity.toLowerCase() !== 'unknown' ? rawCity : 'Unknown City';
        const rawCountry = String(v.country || '').trim();
        const country = rawCountry && rawCountry.toLowerCase() !== 'unknown' ? rawCountry : 'Unknown Country';
        const countryCode = String(v.countryCode || '').trim().toUpperCase().slice(0, 2);
        const device = String(v.deviceType || 'Unknown').trim();
        const browser = String(v.browser || 'Unknown').trim();

        const cityKey = `${city.toLowerCase()}||${country.toLowerCase()}`;
        if (!cityMap.has(cityKey)) {
          cityMap.set(cityKey, {
            city,
            country,
            countryCode,
            uniqueVisitors: 0,
            totalVisits: 0,
            returnVisits: 0,
            returningVisitors: 0,
            scrollSum: 0,
            durationSum: 0,
            onlineNow: 0,
            lastSeenAt: v.lastSeenAt || null,
            devices: {},
            browsers: {}
          });
        }
        const cEntry = cityMap.get(cityKey);
        cEntry.uniqueVisitors += 1;
        cEntry.totalVisits += visits;
        cEntry.returnVisits += returns;
        if (returns > 0) cEntry.returningVisitors += 1;
        cEntry.scrollSum += scroll;
        cEntry.durationSum += dur;
        if (isOnline) cEntry.onlineNow += 1;
        if (!cEntry.countryCode && countryCode) cEntry.countryCode = countryCode;
        if (lastMs && (!cEntry.lastSeenAt || lastMs > new Date(cEntry.lastSeenAt).getTime())) {
          cEntry.lastSeenAt = v.lastSeenAt;
        }
        cEntry.devices[device] = (cEntry.devices[device] || 0) + 1;
        cEntry.browsers[browser] = (cEntry.browsers[browser] || 0) + 1;

        const countryKey = country.toLowerCase();
        if (!countryMap.has(countryKey)) {
          countryMap.set(countryKey, {
            country,
            countryCode,
            uniqueVisitors: 0,
            totalVisits: 0,
            returnVisits: 0,
            returningVisitors: 0,
            scrollSum: 0,
            durationSum: 0,
            onlineNow: 0,
            lastSeenAt: v.lastSeenAt || null,
            cityVisits: {}
          });
        }
        const coEntry = countryMap.get(countryKey);
        coEntry.uniqueVisitors += 1;
        coEntry.totalVisits += visits;
        coEntry.returnVisits += returns;
        if (returns > 0) coEntry.returningVisitors += 1;
        coEntry.scrollSum += scroll;
        coEntry.durationSum += dur;
        if (isOnline) coEntry.onlineNow += 1;
        if (!coEntry.countryCode && countryCode) coEntry.countryCode = countryCode;
        if (lastMs && (!coEntry.lastSeenAt || lastMs > new Date(coEntry.lastSeenAt).getTime())) {
          coEntry.lastSeenAt = v.lastSeenAt;
        }
        coEntry.cityVisits[city] = (coEntry.cityVisits[city] || 0) + visits;
      }

      const safePct = (num, den) => den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
      const topKey = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';

      const cities = Array.from(cityMap.values())
        .map(c => ({
          city: c.city,
          country: c.country,
          countryCode: c.countryCode,
          uniqueVisitors: c.uniqueVisitors,
          totalVisits: c.totalVisits,
          returnVisits: c.returnVisits,
          returningVisitors: c.returningVisitors,
          avgScrollDepth: Math.round(c.scrollSum / Math.max(1, c.uniqueVisitors)),
          avgDurationSeconds: Math.round(c.durationSum / Math.max(1, c.uniqueVisitors)),
          sharePercent: safePct(c.totalVisits, totalVisits),
          onlineNow: c.onlineNow,
          lastSeenAt: c.lastSeenAt,
          topDevice: topKey(c.devices),
          topBrowser: topKey(c.browsers)
        }))
        .sort((a, b) => b.totalVisits - a.totalVisits || b.uniqueVisitors - a.uniqueVisitors);

      const countries = Array.from(countryMap.values())
        .map(co => {
          const sortedCities = Object.entries(co.cityVisits).sort((a, b) => b[1] - a[1]);
          const topCityEntry = sortedCities[0] || ['-', 0];
          return {
            country: co.country,
            countryCode: co.countryCode,
            uniqueVisitors: co.uniqueVisitors,
            totalVisits: co.totalVisits,
            returnVisits: co.returnVisits,
            returningVisitors: co.returningVisitors,
            cityCount: sortedCities.filter(([n]) => n !== 'Unknown City').length || sortedCities.length,
            topCity: topCityEntry[0],
            topCityVisits: topCityEntry[1],
            avgScrollDepth: Math.round(co.scrollSum / Math.max(1, co.uniqueVisitors)),
            avgDurationSeconds: Math.round(co.durationSum / Math.max(1, co.uniqueVisitors)),
            sharePercent: safePct(co.totalVisits, totalVisits),
            onlineNow: co.onlineNow,
            lastSeenAt: co.lastSeenAt
          };
        })
        .sort((a, b) => b.totalVisits - a.totalVisits || b.uniqueVisitors - a.uniqueVisitors);

      const knownCities = cities.filter(c => c.city !== 'Unknown City');
      const knownCountries = countries.filter(c => c.country !== 'Unknown Country');
      const topCity = knownCities[0] || cities[0] || null;
      const topCountry = knownCountries[0] || countries[0] || null;
      const leastCountry = knownCountries.length > 0 ? knownCountries[knownCountries.length - 1] : null;
      const topReturnCity = [...(knownCities.length ? knownCities : cities)].sort((a, b) => b.returnVisits - a.returnVisits)[0] || null;
      const deepestScrollCity = [...(knownCities.length ? knownCities : cities)].sort((a, b) => b.avgScrollDepth - a.avgScrollDepth)[0] || null;

      return res.json({
        ok: true,
        range,
        exclude: excludeRaw,
        totals: {
          uniqueVisitors: visitors.length,
          totalVisits,
          returnVisits: totalReturnVisits,
          returningVisitors,
          returnRate: safePct(returningVisitors, visitors.length),
          totalCities: knownCities.length,
          visitedCountries: knownCountries.length,
          onlineNow,
          avgScrollDepth: visitors.length ? Math.round(scrollSum / visitors.length) : 0
        },
        cities,
        countries,
        highlights: {
          topCity,
          topCountry,
          leastCountry,
          topReturnCity,
          deepestScrollCity
        },
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Admin geo intelligence error:', err.message);
      return res.status(500).json({ ok: false, error: 'Failed to load geo intelligence' });
    }
  });
}

module.exports = { registerVisitorMonitorRoutes, parseCookieValue };
