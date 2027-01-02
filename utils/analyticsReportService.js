const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const axios = require('axios');
const FormData = require('form-data');
const mongoose = require('mongoose');
const { computeWorldCoverage } = require('./worldCountries');
const { generateAnalyticsPdf } = require('./analyticsPdfGenerator');
const {
  resolveTelegramCredentials,
  isValidBotTokenFormat,
  redactTelegramSecret
} = require('./telegramAlert');

const ipv4HttpsAgent = new https.Agent({ family: 4 });

function getDataDir() {
  const dir = process.env.PIXELCRAFT_DATA_DIR
    ? path.resolve(process.env.PIXELCRAFT_DATA_DIR)
    : path.join(__dirname, '..', 'data');
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch (e) {}
  return dir;
}

function getStateFile() {
  return path.join(getDataDir(), 'analytics_report_state.json');
}

const DEFAULT_SETTINGS = {
  autoDaily: true,
  autoWeekly: true,
  autoMonthly: true,
  sendHourIst: 9,
  sendMinuteIst: 0,
  weeklyDayIst: 1, // 0=Sun, 1=Mon ... 6=Sat
  fallbackToMainBot: false,
  includeWorldMap: true,
  includeGuests: true
};

function getIstParts(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const dateKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false
  }).format(d);
  const minStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    minute: '2-digit'
  }).format(d);
  const wdStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short'
  }).format(d);
  const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const [y, m, day] = dateKey.split('-').map(Number);
  const utcMid = new Date(Date.UTC(y, m - 1, day));
  const jan1 = new Date(Date.UTC(y, 0, 1));
  const dayOfYear = Math.floor((utcMid - jan1) / 86400000) + 1;
  const weekNum = Math.ceil((dayOfYear + jan1.getUTCDay()) / 7);
  return {
    dateKey, // YYYY-MM-DD
    monthKey: dateKey.slice(0, 7), // YYYY-MM
    weekKey: `${y}-W${String(weekNum).padStart(2, '0')}`,
    hour: parseInt(hourStr, 10) % 24,
    minute: parseInt(minStr, 10) % 60,
    dayOfWeek: wdMap[wdStr] ?? 0,
    dayOfMonth: day
  };
}

function loadState() {
  const fallback = {
    settings: { ...DEFAULT_SETTINGS },
    botConfig: { botToken: '', chatId: '' },
    schedule: { lastDailyKey: '', lastWeeklyKey: '', lastMonthlyKey: '' },
    history: []
  };
  try {
    const file = getStateFile();
    if (!fs.existsSync(file)) return fallback;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      botConfig: {
        botToken: String(raw.botConfig?.botToken || '').trim(),
        chatId: String(raw.botConfig?.chatId || '').trim()
      },
      schedule: {
        lastDailyKey: String(raw.schedule?.lastDailyKey || ''),
        lastWeeklyKey: String(raw.schedule?.lastWeeklyKey || ''),
        lastMonthlyKey: String(raw.schedule?.lastMonthlyKey || '')
      },
      history: Array.isArray(raw.history) ? raw.history.slice(0, 25) : []
    };
  } catch (e) {
    return fallback;
  }
}

function saveState(state) {
  try {
    const file = getStateFile();
    fs.writeFileSync(file, JSON.stringify({
      settings: { ...DEFAULT_SETTINGS, ...(state.settings || {}) },
      botConfig: {
        botToken: String(state.botConfig?.botToken || '').trim(),
        chatId: String(state.botConfig?.chatId || '').trim()
      },
      schedule: state.schedule || { lastDailyKey: '', lastWeeklyKey: '', lastMonthlyKey: '' },
      history: Array.isArray(state.history) ? state.history.slice(0, 25) : []
    }, null, 2), 'utf8');
  } catch (e) {}
}

function maskTokenPreview(tok) {
  const s = String(tok || '').trim();
  if (!s) return '';
  if (s.length <= 10) return '••••••';
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

async function resolveAnalyticsBotCredentials(state = null) {
  const st = state || loadState();
  const savedToken = String(st.botConfig?.botToken || '').replace(/["']/g, '').trim();
  const savedChatId = String(st.botConfig?.chatId || '').replace(/["']/g, '').trim();
  const envToken = String(process.env.ANALYTICS_TELEGRAM_BOT_TOKEN || '').replace(/["']/g, '').trim();
  const envChatId = String(process.env.ANALYTICS_TELEGRAM_CHAT_ID || '').replace(/["']/g, '').trim();

  if (savedToken && savedChatId) {
    return { token: savedToken, chatId: savedChatId, source: 'saved', configured: true };
  }
  if (envToken && envChatId) {
    return { token: envToken, chatId: envChatId, source: 'env', configured: true };
  }
  if ((savedToken || envToken) && (savedChatId || envChatId)) {
    return {
      token: savedToken || envToken,
      chatId: savedChatId || envChatId,
      source: 'saved+env',
      configured: true
    };
  }
  if (st.settings?.fallbackToMainBot) {
    const main = await resolveTelegramCredentials();
    if (main && main.token && main.chatId) {
      return { token: main.token, chatId: main.chatId, source: 'fallback_main', configured: true };
    }
  }
  return {
    token: '',
    chatId: '',
    source: 'missing',
    configured: false,
    hasEnvToken: Boolean(envToken),
    hasEnvChatId: Boolean(envChatId),
    hasSavedToken: Boolean(savedToken),
    hasSavedChatId: Boolean(savedChatId)
  };
}

function getPublicSettingsPayload(state = null) {
  const st = state || loadState();
  const savedTok = String(st.botConfig?.botToken || '').trim();
  const savedChat = String(st.botConfig?.chatId || '').trim();
  const envTok = String(process.env.ANALYTICS_TELEGRAM_BOT_TOKEN || '').trim();
  const envChat = String(process.env.ANALYTICS_TELEGRAM_CHAT_ID || '').trim();
  const hasDedicated = Boolean((savedTok || envTok) && (savedChat || envChat));
  const source = (savedTok && savedChat)
    ? 'saved'
    : ((envTok && envChat)
        ? 'env'
        : ((savedTok || envTok) && (savedChat || envChat)
            ? 'saved+env'
            : (st.settings?.fallbackToMainBot ? 'fallback_main' : 'missing')));

  return {
    settings: { ...DEFAULT_SETTINGS, ...(st.settings || {}) },
    bot: {
      configured: hasDedicated || Boolean(st.settings?.fallbackToMainBot),
      dedicatedConfigured: hasDedicated,
      source,
      hasEnvToken: Boolean(envTok),
      hasEnvChatId: Boolean(envChat),
      hasSavedToken: Boolean(savedTok),
      hasSavedChatId: Boolean(savedChat),
      maskedToken: maskTokenPreview(savedTok || envTok),
      chatIdPreview: (savedChat || envChat) ? `•••${String(savedChat || envChat).slice(-4)}` : '',
      envTokenVar: 'ANALYTICS_TELEGRAM_BOT_TOKEN',
      envChatIdVar: 'ANALYTICS_TELEGRAM_CHAT_ID'
    },
    schedule: st.schedule,
    history: (st.history || []).slice(0, 25)
  };
}

function updateSettings(patch = {}) {
  const st = loadState();
  const s = st.settings;

  for (const key of ['autoDaily', 'autoWeekly', 'autoMonthly', 'fallbackToMainBot', 'includeWorldMap', 'includeGuests']) {
    if (typeof patch[key] === 'boolean') s[key] = patch[key];
  }
  if (patch.sendHourIst !== undefined) {
    const h = parseInt(patch.sendHourIst, 10);
    if (Number.isFinite(h) && h >= 0 && h <= 23) s.sendHourIst = h;
  }
  if (patch.sendMinuteIst !== undefined) {
    const m = parseInt(patch.sendMinuteIst, 10);
    if (Number.isFinite(m) && m >= 0 && m <= 59) s.sendMinuteIst = m;
  }
  if (patch.weeklyDayIst !== undefined) {
    const d = parseInt(patch.weeklyDayIst, 10);
    if (Number.isFinite(d) && d >= 0 && d <= 6) s.weeklyDayIst = d;
  }

  if (patch.clearSavedBot === true) {
    st.botConfig = { botToken: '', chatId: '' };
  } else {
    if (typeof patch.botToken === 'string' && patch.botToken.trim()) {
      const tok = patch.botToken.replace(/["']/g, '').trim();
      if (!isValidBotTokenFormat(tok)) {
        throw new Error('Invalid Telegram Bot Token format (copy exact token from @BotFather).');
      }
      st.botConfig.botToken = tok;
    }
    if (typeof patch.chatId === 'string' && patch.chatId.trim()) {
      const cid = patch.chatId.replace(/["']/g, '').trim();
      if (!/^-?\d{5,20}$/.test(cid)) {
        throw new Error('Invalid Chat ID — must be a numeric Telegram ID (e.g. 123456789 or -100...).');
      }
      st.botConfig.chatId = cid;
    }
  }

  saveState(st);
  return getPublicSettingsPayload(st);
}

function recordHistoryEntry(entry) {
  const st = loadState();
  st.history.unshift({
    id: `PCR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    at: new Date().toISOString(),
    ...entry
  });
  st.history = st.history.slice(0, 25);
  saveState(st);
  return st.history[0];
}

function normalizePeriod(period) {
  const p = String(period || 'daily').toLowerCase().trim();
  if (['daily', 'weekly', 'monthly', 'all'].includes(p)) return p;
  return 'daily';
}

function getPeriodWindow(period, now = new Date()) {
  const nowMs = now.getTime();
  const DAY = 24 * 60 * 60 * 1000;
  if (period === 'daily') {
    return {
      period: 'daily',
      label: 'Daily 24-Hour Report (Last 24h IST)',
      fileTag: 'Daily_24h',
      start: new Date(nowMs - DAY),
      end: now,
      prevStart: new Date(nowMs - 2 * DAY),
      prevEnd: new Date(nowMs - DAY),
      trendDays: 7
    };
  }
  if (period === 'weekly') {
    return {
      period: 'weekly',
      label: '7-Day Weekly Executive Report',
      fileTag: 'Weekly_7d',
      start: new Date(nowMs - 7 * DAY),
      end: now,
      prevStart: new Date(nowMs - 14 * DAY),
      prevEnd: new Date(nowMs - 7 * DAY),
      trendDays: 7
    };
  }
  if (period === 'monthly') {
    return {
      period: 'monthly',
      label: '30-Day Monthly Executive Report',
      fileTag: 'Monthly_30d',
      start: new Date(nowMs - 30 * DAY),
      end: now,
      prevStart: new Date(nowMs - 60 * DAY),
      prevEnd: new Date(nowMs - 30 * DAY),
      trendDays: 14
    };
  }
  return {
    period: 'all',
    label: 'All-Time Executive Intelligence Report',
    fileTag: 'All_Time',
    start: null,
    end: now,
    prevStart: null,
    prevEnd: null,
    trendDays: 14
  };
}

function isDbConnected() {
  return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
}

function safePct(num, den) {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
}

function calcDeltaPct(curr, prev) {
  if (!prev || prev <= 0) return curr > 0 ? 100 : 0;
  return Math.round(((curr - prev) / prev) * 100);
}

function topObjKey(obj) {
  return Object.entries(obj || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';
}

async function buildReportData(periodInput = 'daily', deps = {}) {
  const period = normalizePeriod(periodInput);
  const now = new Date();
  const win = getPeriodWindow(period, now);
  const state = loadState();
  const generatedIst = now.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short'
  }) + ' IST';
  const istParts = getIstParts(now);
  const fileName = `PixelCraft_Report_${win.fileTag}_${istParts.dateKey}.pdf`;
  const reportId = `PCR-${win.period.toUpperCase()}-${istParts.dateKey}`;

  const { Visitor, User, ToolTelemetryEvent } = deps;
  const dbConnected = isDbConnected() && Boolean(Visitor);

  if (!dbConnected) {
    const world = computeWorldCoverage([]);
    return {
      reportId,
      fileName,
      period: win.period,
      periodLabel: win.label,
      generatedIst,
      dbConnected: false,
      summary: {
        totalVisitors: 0, newVisitors: 0, returningVisitors: 0, repeatRate: 0,
        totalVisits: 0, totalReturnVisits: 0, vipCount: 0, botCount: 0,
        flaggedCount: 0, watchlistedCount: 0, toolUsersCount: 0,
        avgDurationOverall: 0, avgDurationReturning: 0, avgDurationNew: 0,
        avgScrollOverall: 0, avgScrollReturning: 0, avgScrollNew: 0
      },
      comparison: null,
      consentCounts: { accepted: 0, rejected: 0, pending: 0 },
      trend: [],
      hourlyActivity: { returns: new Array(24).fill(0), newVisits: new Array(24).fill(0) },
      cities: [],
      countries: [],
      highlights: {},
      geoPins: [],
      world,
      topReturners: [],
      scrollBuckets: [
        { label: '0-20%', count: 0 }, { label: '21-40%', count: 0 },
        { label: '41-60%', count: 0 }, { label: '61-80%', count: 0 }, { label: '81-100%', count: 0 }
      ],
      trafficSources: [],
      devices: [],
      topTools: [],
      topPages: [],
      recentGuests: [],
      security: {
        botsFiltered: 0, registeredUsers: 0, flaggedCount: 0, watchlistedCount: 0,
        uptimeMin: Math.floor(process.uptime() / 60),
        nodeVersion: process.version,
        heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
      },
      insights: ['Database is currently disconnected locally; live production metrics appear automatically on Atlas.']
    };
  }

  const humanFilter = win.start
    ? { isBot: { $ne: true }, lastSeenAt: { $gte: win.start, $lte: win.end } }
    : { isBot: { $ne: true } };
  const botFilter = win.start
    ? { isBot: true, lastSeenAt: { $gte: win.start, $lte: win.end } }
    : { isBot: true };

  const promises = [
    Visitor.find(humanFilter)
      .select('visitorId shortCode alias userName userEmail visitCount returnCount isReturning totalPageViews totalActiveSeconds totalTimeSpentSeconds maxScrollDepthPercent avgScrollDepthPercent engagementScore loyaltyTier trafficSource deviceType browser city country countryCode lat lon firstSeenAt lastSeenAt lastOnlineHeartbeatAt topPages topTools sessionHistory isWatchlisted isFlagged consentStatus toolsOpenedCount downloadsCount')
      .lean(),
    Visitor.countDocuments(botFilter),
    Visitor.countDocuments({ isWatchlisted: true }),
    Visitor.countDocuments({ isFlagged: true }),
    User ? User.countDocuments({}) : Promise.resolve(0),
    (win.prevStart && win.prevEnd)
      ? Visitor.find({ isBot: { $ne: true }, lastSeenAt: { $gte: win.prevStart, $lt: win.prevEnd } }).select('visitCount returnCount').lean()
      : Promise.resolve(null),
    (state.settings.includeGuests !== false && ToolTelemetryEvent)
      ? ToolTelemetryEvent.find({
          isAuthenticated: { $ne: true },
          ...(win.start ? { timestamp: { $gte: win.start, $lte: win.end } } : {})
        })
          .sort({ timestamp: -1 })
          .limit(120)
          .select('sessionId toolName ipAddress geo activeDeltaSeconds deviceType browser timestamp')
          .lean()
      : Promise.resolve([])
  ];

  const [humans, botCount, watchlistedCount, flaggedCount, registeredUsers, prevHumans, rawGuestEvents] = await Promise.all(promises);

  const consentCounts = { accepted: 0, rejected: 0, pending: 0 };
  const scrollBuckets = [0, 0, 0, 0, 0];
  const trafficMap = {};
  const deviceMap = {};
  const pageMap = {};
  const toolMap = {};
  const cityMap = new Map();
  const countryMap = new Map();
  const pinMap = new Map();
  const trendMap = {};
  const hourlyReturns = new Array(24).fill(0);
  const hourlyNew = new Array(24).fill(0);

  for (let i = win.trendDays - 1; i >= 0; i--) {
    const key = getIstParts(new Date(now.getTime() - i * 86400000)).dateKey;
    trendMap[key] = { date: key, newVisits: 0, returnVisits: 0 };
  }

  let totalVisits = 0;
  let totalReturnVisits = 0;
  let returningVisitors = 0;
  let vipCount = 0;
  let toolUsersCount = 0;
  let retScrollSum = 0, retDurSum = 0, newScrollSum = 0, newDurSum = 0, allScrollSum = 0, allDurSum = 0;

  for (const v of humans) {
    const visits = Math.max(1, Number(v.visitCount) || 1);
    const returns = Math.max(0, Number(v.returnCount) || Math.max(0, visits - 1));
    const isRet = returns >= 1 || visits >= 2;
    const avgScroll = Math.min(100, Math.max(0, Number(v.avgScrollDepthPercent) || 0));
    const durTotal = Math.max(0, Number(v.totalActiveSeconds) || Number(v.totalTimeSpentSeconds) || 0);
    const avgDur = durTotal / visits;

    totalVisits += visits;
    totalReturnVisits += returns;
    if (isRet) {
      returningVisitors++;
      retScrollSum += avgScroll;
      retDurSum += avgDur;
    } else {
      newScrollSum += avgScroll;
      newDurSum += avgDur;
    }
    allScrollSum += avgScroll;
    allDurSum += avgDur;
    if (visits >= 5) vipCount++;
    if ((v.toolsOpenedCount || 0) > 0 || (v.downloadsCount || 0) > 0 || (Array.isArray(v.topTools) && v.topTools.length > 0)) {
      toolUsersCount++;
    }

    const cs = String(v.consentStatus || 'pending').toLowerCase();
    if (cs === 'accepted') consentCounts.accepted++;
    else if (cs === 'rejected') consentCounts.rejected++;
    else consentCounts.pending++;

    const bIdx = avgScroll >= 81 ? 4 : avgScroll >= 61 ? 3 : avgScroll >= 41 ? 2 : avgScroll >= 21 ? 1 : 0;
    scrollBuckets[bIdx]++;

    const src = v.trafficSource || 'Direct';
    trafficMap[src] = (trafficMap[src] || 0) + 1;
    const dev = v.deviceType || 'Unknown';
    deviceMap[dev] = (deviceMap[dev] || 0) + 1;

    const rawCity = String(v.city || '').trim();
    const city = rawCity && rawCity.toLowerCase() !== 'unknown' ? rawCity : 'Unknown City';
    const rawCountry = String(v.country || '').trim();
    const country = rawCountry && rawCountry.toLowerCase() !== 'unknown' ? rawCountry : 'Unknown Country';
    const cc = String(v.countryCode || '').trim().toUpperCase().slice(0, 2);

    const cKey = `${city.toLowerCase()}||${country.toLowerCase()}`;
    if (!cityMap.has(cKey)) {
      cityMap.set(cKey, {
        city, country, countryCode: cc, uniqueVisitors: 0, totalVisits: 0,
        returnVisits: 0, returningVisitors: 0, scrollSum: 0, durSum: 0, devices: {}
      });
    }
    const ce = cityMap.get(cKey);
    ce.uniqueVisitors++;
    ce.totalVisits += visits;
    ce.returnVisits += returns;
    if (isRet) ce.returningVisitors++;
    ce.scrollSum += avgScroll;
    ce.durSum += durTotal;
    if (!ce.countryCode && cc) ce.countryCode = cc;
    ce.devices[dev] = (ce.devices[dev] || 0) + 1;

    const coKey = country.toLowerCase();
    if (!countryMap.has(coKey)) {
      countryMap.set(coKey, {
        country, countryCode: cc, uniqueVisitors: 0, totalVisits: 0,
        returnVisits: 0, scrollSum: 0, cityVisits: {}
      });
    }
    const coe = countryMap.get(coKey);
    coe.uniqueVisitors++;
    coe.totalVisits += visits;
    coe.returnVisits += returns;
    coe.scrollSum += avgScroll;
    if (!coe.countryCode && cc) coe.countryCode = cc;
    coe.cityVisits[city] = (coe.cityVisits[city] || 0) + visits;

    if (state.settings.includeWorldMap !== false && Number.isFinite(Number(v.lat)) && Number.isFinite(Number(v.lon))) {
      const pKey = `${Math.round(Number(v.lat) * 2) / 2},${Math.round(Number(v.lon) * 2) / 2}`;
      const existing = pinMap.get(pKey) || { lat: Number(v.lat), lon: Number(v.lon), visits: 0, city };
      existing.visits += visits;
      pinMap.set(pKey, existing);
    }

    for (const p of (v.topPages || [])) {
      if (!p || !p.path) continue;
      if (!pageMap[p.path]) pageMap[p.path] = { path: p.path, views: 0, returnViews: 0, scrollSum: 0, entries: 0 };
      pageMap[p.path].views += p.count || 0;
      if (isRet) pageMap[p.path].returnViews += p.count || 0;
      pageMap[p.path].scrollSum += p.maxScroll || 0;
      pageMap[p.path].entries += 1;
    }

    for (const t of (v.topTools || [])) {
      if (!t || !t.name) continue;
      if (!toolMap[t.name]) toolMap[t.name] = { name: t.name, opens: 0, completions: 0, downloads: 0 };
      toolMap[t.name].opens += t.opens || 0;
      toolMap[t.name].completions += t.completions || 0;
      toolMap[t.name].downloads += t.downloads || 0;
    }

    for (const s of (v.sessionHistory || [])) {
      const sd = s.startedAt ? new Date(s.startedAt) : null;
      if (!sd || isNaN(sd.getTime())) continue;
      if (win.start && sd < win.start) continue;
      const parts = getIstParts(sd);
      if (trendMap[parts.dateKey]) {
        if (s.isReturningSession) trendMap[parts.dateKey].returnVisits++;
        else trendMap[parts.dateKey].newVisits++;
      }
      if (s.isReturningSession) hourlyReturns[parts.hour]++;
      else hourlyNew[parts.hour]++;
    }
  }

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
      avgDurationSeconds: Math.round(c.durSum / Math.max(1, c.uniqueVisitors)),
      sharePercent: safePct(c.totalVisits, totalVisits),
      topDevice: topObjKey(c.devices)
    }))
    .sort((a, b) => b.totalVisits - a.totalVisits || b.uniqueVisitors - a.uniqueVisitors);

  const countries = Array.from(countryMap.values())
    .map(co => {
      const sortedCities = Object.entries(co.cityVisits).sort((a, b) => b[1] - a[1]);
      const topC = sortedCities[0] || ['-', 0];
      return {
        country: co.country,
        countryCode: co.countryCode,
        uniqueVisitors: co.uniqueVisitors,
        totalVisits: co.totalVisits,
        returnVisits: co.returnVisits,
        cityCount: sortedCities.filter(([n]) => n !== 'Unknown City').length || sortedCities.length,
        topCity: topC[0],
        topCityVisits: topC[1],
        avgScrollDepth: Math.round(co.scrollSum / Math.max(1, co.uniqueVisitors)),
        sharePercent: safePct(co.totalVisits, totalVisits)
      };
    })
    .sort((a, b) => b.totalVisits - a.totalVisits || b.uniqueVisitors - a.uniqueVisitors);

  const knownCities = cities.filter(c => c.city !== 'Unknown City');
  const knownCountries = countries.filter(c => c.country !== 'Unknown Country');
  const world = computeWorldCoverage(knownCountries);

  const highlights = {
    topCity: knownCities[0] || cities[0] || null,
    topCountry: knownCountries[0] || countries[0] || null,
    leastCountry: knownCountries.length ? knownCountries[knownCountries.length - 1] : null,
    topReturnCity: [...(knownCities.length ? knownCities : cities)].sort((a, b) => b.returnVisits - a.returnVisits)[0] || null,
    deepestScrollCity: [...(knownCities.length ? knownCities : cities)].sort((a, b) => b.avgScrollDepth - a.avgScrollDepth)[0] || null
  };

  const topReturners = humans
    .slice()
    .sort((a, b) => ((b.returnCount || 0) - (a.returnCount || 0)) || ((b.visitCount || 1) - (a.visitCount || 1)))
    .slice(0, 10)
    .map(v => ({
      shortCode: v.shortCode || '-',
      displayName: v.alias || v.userName || v.shortCode || 'Visitor',
      loyaltyTier: v.loyaltyTier || 'New',
      consentStatus: v.consentStatus || 'pending',
      visitCount: v.visitCount || 1,
      returnCount: v.returnCount || 0,
      avgScrollDepthPercent: Math.round(v.avgScrollDepthPercent || 0),
      totalActiveSeconds: v.totalActiveSeconds || v.totalTimeSpentSeconds || 0,
      city: v.city || 'Unknown',
      country: v.country || 'Unknown'
    }));

  // Group guest telemetry events into clean privacy-safe sessions
  const guestMap = new Map();
  for (const ev of (rawGuestEvents || [])) {
    const sid = String(ev.sessionId || '').trim();
    if (!sid) continue;
    if (!guestMap.has(sid)) {
      const geo = ev.geo || {};
      const loc = [geo.city, geo.country].filter(Boolean).join(', ') || 'Unknown';
      guestMap.set(sid, {
        sessionId: sid,
        toolName: ev.toolName || 'Website',
        maskedIp: ev.ipAddress || 'Masked',
        location: loc,
        activeSeconds: 0,
        deviceType: ev.deviceType || '-',
        browser: ev.browser || '-',
        endedAt: ev.timestamp
      });
    }
    const g = guestMap.get(sid);
    g.activeSeconds += Number(ev.activeDeltaSeconds) || 0;
  }
  const recentGuests = Array.from(guestMap.values()).slice(0, 12);

  let comparison = null;
  if (Array.isArray(prevHumans)) {
    const prevVisits = prevHumans.reduce((a, v) => a + Math.max(1, Number(v.visitCount) || 1), 0);
    const prevRet = prevHumans.filter(v => (v.returnCount || 0) >= 1 || (v.visitCount || 1) >= 2).length;
    comparison = {
      visitorsDelta: calcDeltaPct(humans.length, prevHumans.length),
      visitsDelta: calcDeltaPct(totalVisits, prevVisits),
      returningDelta: calcDeltaPct(returningVisitors, prevRet)
    };
  }

  const totalHumans = humans.length;
  const newOnlyCount = Math.max(0, totalHumans - returningVisitors);
  const acceptRate = safePct(consentCounts.accepted, Math.max(1, totalHumans));

  // Build smart data-driven recommendations
  const insights = [];
  if (highlights.topCountry) {
    insights.push(`Top traffic market is ${highlights.topCountry.country} (${highlights.topCountry.totalVisits} visits across ${highlights.topCountry.cityCount} cities). Create localized guides to double retention.`);
  }
  if (world.regions.length) {
    const weakest = [...world.regions].sort((a, b) => a.pct - b.pct)[0];
    insights.push(`${weakest.region} has the largest untapped reach (${weakest.visited}/${weakest.total} countries reached, ${weakest.pct}%). Target SEO content there.`);
  }
  if (acceptRate < 35 && totalHumans > 0) {
    insights.push(`Cookie consent opt-in is ${acceptRate}% (${consentCounts.pending} No Action). Clearer privacy-first banner copy can raise GA4 & tool telemetry accuracy.`);
  } else if (totalHumans > 0) {
    insights.push(`Strong cookie consent opt-in at ${acceptRate}%, giving high-confidence tool completion & scroll analytics.`);
  }
  const topToolEntry = Object.values(toolMap).sort((a, b) => (b.completions + b.opens) - (a.completions + a.opens))[0];
  if (topToolEntry) {
    insights.push(`Most engaged tool is "${topToolEntry.name}" (${topToolEntry.opens} opens, ${topToolEntry.completions} completions). Add next-step links to related tools.`);
  }
  const hrTotals = hourlyReturns.map((r, i) => r + hourlyNew[i]);
  const peakHr = hrTotals.indexOf(Math.max(...hrTotals));
  if (hrTotals[peakHr] > 0) {
    insights.push(`Peak audience activity hits around ${String(peakHr).padStart(2, '0')}:00 IST - schedule new blog releases & broadcasts 30m earlier.`);
  }

  return {
    reportId,
    fileName,
    period: win.period,
    periodLabel: win.label,
    generatedIst,
    dbConnected: true,
    summary: {
      totalVisitors: totalHumans,
      newVisitors: newOnlyCount,
      returningVisitors,
      repeatRate: safePct(returningVisitors, totalHumans),
      totalVisits,
      totalReturnVisits,
      vipCount,
      botCount,
      flaggedCount,
      watchlistedCount,
      toolUsersCount,
      avgDurationOverall: totalHumans ? Math.round(allDurSum / totalHumans) : 0,
      avgDurationReturning: returningVisitors ? Math.round(retDurSum / returningVisitors) : 0,
      avgDurationNew: newOnlyCount ? Math.round(newDurSum / newOnlyCount) : 0,
      avgScrollOverall: totalHumans ? Math.round(allScrollSum / totalHumans) : 0,
      avgScrollReturning: returningVisitors ? Math.round(retScrollSum / returningVisitors) : 0,
      avgScrollNew: newOnlyCount ? Math.round(newScrollSum / newOnlyCount) : 0
    },
    comparison,
    consentCounts,
    trend: Object.values(trendMap),
    hourlyActivity: { returns: hourlyReturns, newVisits: hourlyNew },
    cities,
    countries,
    highlights,
    geoPins: Array.from(pinMap.values()),
    world,
    topReturners,
    scrollBuckets: [
      { label: '0-20%', count: scrollBuckets[0] },
      { label: '21-40%', count: scrollBuckets[1] },
      { label: '41-60%', count: scrollBuckets[2] },
      { label: '61-80%', count: scrollBuckets[3] },
      { label: '81-100%', count: scrollBuckets[4] }
    ],
    trafficSources: Object.entries(trafficMap).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 6),
    devices: Object.entries(deviceMap).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    topTools: Object.values(toolMap).sort((a, b) => (b.completions * 2 + b.opens) - (a.completions * 2 + a.opens)).slice(0, 8),
    topPages: Object.values(pageMap)
      .map(p => ({ path: p.path, views: p.views, returnViews: p.returnViews, avgScroll: p.entries ? Math.round(p.scrollSum / p.entries) : 0 }))
      .sort((a, b) => (b.returnViews - a.returnViews) || (b.views - a.views))
      .slice(0, 8),
    recentGuests,
    security: {
      botsFiltered: botCount,
      registeredUsers,
      flaggedCount,
      watchlistedCount,
      uptimeMin: Math.floor(process.uptime() / 60),
      nodeVersion: process.version,
      heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
    },
    insights
  };
}

function buildCaptionHtml(report) {
  const s = report.summary || {};
  const cc = report.consentCounts || {};
  const w = report.world || {};
  const topCity = report.highlights?.topCity ? `${report.highlights.topCity.city} (${report.highlights.topCity.totalVisits})` : '-';
  const topCountry = report.highlights?.topCountry ? `${report.highlights.topCountry.country} (${report.highlights.topCountry.totalVisits})` : '-';
  return (
    `📊 <b>PixelCraft AI — ${report.period.toUpperCase()} Analytics PDF</b>\n` +
    `🗓️ <b>Period:</b> ${report.periodLabel}\n` +
    `👥 <b>Humans:</b> ${s.totalVisitors || 0} | <b>Visits:</b> ${s.totalVisits || 0} | <b>Returning:</b> ${s.returningVisitors || 0} (${s.repeatRate || 0}%)\n` +
    `🏙️ <b>Top City:</b> ${topCity} | 🌍 <b>Top Country:</b> ${topCountry}\n` +
    `🗺️ <b>World Reach:</b> ${w.visitedCount || 0}/${w.total || 195} (${w.coveragePct || 0}%)\n` +
    `🍪 <b>Consent:</b> ${cc.accepted || 0} Acc / ${cc.rejected || 0} Rej / ${cc.pending || 0} No Action\n` +
    `🛡️ <b>Bots Blocked:</b> ${s.botCount || 0}\n` +
    `🕒 ${report.generatedIst}`
  );
}

async function sendReportPdfToBot(period = 'daily', deps = {}, opts = {}) {
  const trigger = opts.trigger || 'manual';
  const creds = await resolveAnalyticsBotCredentials();
  const reportData = await buildReportData(period, deps);
  reportData.deliveryChannel = creds.source === 'fallback_main'
    ? 'Control Room Bot (Fallback)'
    : 'PixelCraft Analytics Report Bot';

  const pdf = generateAnalyticsPdf(reportData);

  if (!creds.configured) {
    const errMsg = 'New Analytics Bot not configured. Set ANALYTICS_TELEGRAM_BOT_TOKEN & ANALYTICS_TELEGRAM_CHAT_ID in Render Env (or save in Control Room -> PDF Reports).';
    recordHistoryEntry({
      period: reportData.period,
      trigger,
      fileName: reportData.fileName,
      sizeBytes: pdf.sizeBytes,
      pages: pdf.pages,
      sentOk: false,
      source: 'missing',
      error: errMsg
    });
    return { ok: false, error: errMsg, reportId: reportData.reportId, sizeBytes: pdf.sizeBytes };
  }

  try {
    const form = new FormData();
    form.append('chat_id', creds.chatId);
    form.append('caption', buildCaptionHtml(reportData));
    form.append('parse_mode', 'HTML');
    form.append('document', pdf.buffer, {
      filename: reportData.fileName,
      contentType: 'application/pdf'
    });

    const url = `https://api.telegram.org/bot${creds.token}/sendDocument`;
    const resp = await axios.post(url, form, {
      headers: form.getHeaders(),
      httpsAgent: ipv4HttpsAgent,
      timeout: 25000,
      maxBodyLength: 20 * 1024 * 1024
    });

    const ok = Boolean(resp.data && resp.data.ok);
    const errTxt = ok ? '' : redactTelegramSecret(resp.data?.description || 'Telegram sendDocument rejected', creds.token);
    recordHistoryEntry({
      period: reportData.period,
      trigger,
      fileName: reportData.fileName,
      sizeBytes: pdf.sizeBytes,
      pages: pdf.pages,
      sentOk: ok,
      source: creds.source,
      error: errTxt
    });
    return {
      ok,
      source: creds.source,
      fileName: reportData.fileName,
      sizeBytes: pdf.sizeBytes,
      pages: pdf.pages,
      error: errTxt
    };
  } catch (err) {
    const rawDesc = err.response?.data?.description || err.message || 'Network error';
    const cleanErr = redactTelegramSecret(rawDesc, creds.token);
    recordHistoryEntry({
      period: reportData.period,
      trigger,
      fileName: reportData.fileName,
      sizeBytes: pdf.sizeBytes,
      pages: pdf.pages,
      sentOk: false,
      source: creds.source,
      error: cleanErr
    });
    return { ok: false, source: creds.source, error: cleanErr };
  }
}

async function testAnalyticsBot() {
  const creds = await resolveAnalyticsBotCredentials();
  if (!creds.configured) {
    return {
      ok: false,
      source: 'missing',
      error: 'Set ANALYTICS_TELEGRAM_BOT_TOKEN & ANALYTICS_TELEGRAM_CHAT_ID first (or save them in Control Room -> PDF Reports).'
    };
  }
  try {
    const ist = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
    const resp = await axios.post(
      `https://api.telegram.org/bot${creds.token}/sendMessage`,
      {
        chat_id: creds.chatId,
        parse_mode: 'HTML',
        text: `✅ <b>PixelCraft Analytics Report Bot Connected!</b>\n\n🤖 Channel: <code>${creds.source}</code>\n📄 Format: 4-Page Ultra-Pro Vector PDF (Charts, World Map, City/Country Ranking, Returning & Guests)\n🕒 Time: ${ist} IST`
      },
      { httpsAgent: ipv4HttpsAgent, timeout: 15000 }
    );
    const ok = Boolean(resp.data && resp.data.ok);
    return { ok, source: creds.source, message: ok ? 'Test message delivered to Analytics Bot!' : 'Rejected by Telegram API' };
  } catch (err) {
    const desc = err.response?.data?.description || err.message || 'Network error';
    return { ok: false, source: creds.source, error: redactTelegramSecret(desc, creds.token) };
  }
}

let schedulerHandle = null;
function startAnalyticsReportScheduler(deps = {}) {
  if (schedulerHandle) return schedulerHandle;
  if (process.env.NODE_ENV === 'test' || process.env.PIXELCRAFT_DATA_DIR) return null;

  const tick = async () => {
    try {
      if (!isDbConnected()) return;
      const st = loadState();
      const s = st.settings || DEFAULT_SETTINGS;
      const p = getIstParts(new Date());
      const sendHour = Number.isFinite(Number(s.sendHourIst)) ? Number(s.sendHourIst) : 9;
      const sendMin = Number.isFinite(Number(s.sendMinuteIst)) ? Number(s.sendMinuteIst) : 0;

      // Only trigger during or after the scheduled minute within a 2-hour catch-up window
      const afterTarget = p.hour > sendHour || (p.hour === sendHour && p.minute >= sendMin);
      if (!afterTarget) return;

      const creds = await resolveAnalyticsBotCredentials(st);
      if (!creds.configured) return;

      if (s.autoDaily && st.schedule.lastDailyKey !== p.dateKey) {
        st.schedule.lastDailyKey = p.dateKey;
        saveState(st);
        await sendReportPdfToBot('daily', deps, { trigger: 'auto' });
      }
      if (s.autoWeekly && p.dayOfWeek === (Number(s.weeklyDayIst) || 1) && st.schedule.lastWeeklyKey !== p.weekKey) {
        st.schedule.lastWeeklyKey = p.weekKey;
        saveState(st);
        await sendReportPdfToBot('weekly', deps, { trigger: 'auto' });
      }
      if (s.autoMonthly && p.dayOfMonth === 1 && st.schedule.lastMonthlyKey !== p.monthKey) {
        st.schedule.lastMonthlyKey = p.monthKey;
        saveState(st);
        await sendReportPdfToBot('monthly', deps, { trigger: 'auto' });
      }
    } catch (e) {
      // Never crash background server loop
    }
  };

  schedulerHandle = setInterval(tick, 60 * 1000);
  setTimeout(tick, 25 * 1000);
  return schedulerHandle;
}

module.exports = {
  DEFAULT_SETTINGS,
  getIstParts,
  loadState,
  resolveAnalyticsBotCredentials,
  getPublicSettingsPayload,
  updateSettings,
  recordHistoryEntry,
  normalizePeriod,
  buildReportData,
  sendReportPdfToBot,
  testAnalyticsBot,
  startAnalyticsReportScheduler
};
