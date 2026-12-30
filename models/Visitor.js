const mongoose = require('mongoose');

const SessionHistorySchema = new mongoose.Schema({
  sessionId: { type: String, required: true },
  visitNumber: { type: Number, default: 1 },
  isReturningSession: { type: Boolean, default: false },
  gapMinutes: { type: Number, default: 0 },
  startedAt: { type: Date, default: Date.now },
  endedAt: { type: Date, default: null },
  lastSeenAt: { type: Date, default: Date.now },
  durationSeconds: { type: Number, default: 0 },
  activeSeconds: { type: Number, default: 0 },
  maxScrollDepthPercent: { type: Number, default: 0 },
  scrollEventsCount: { type: Number, default: 0 },
  clicksCount: { type: Number, default: 0 },
  pagesVisited: { type: [String], default: [] },
  toolsOpened: { type: [String], default: [] },
  toolsCompleted: { type: [String], default: [] },
  downloads: { type: [String], default: [] },
  entryPage: { type: String, default: '/' },
  exitPage: { type: String, default: '/' },
  referrer: { type: String, default: 'Direct' },
  trafficSource: { type: String, default: 'Direct' },
  utmSource: { type: String, default: '' },
  engagementType: { type: String, default: 'No Interaction' },
  engagementScore: { type: Number, default: 0 },
  ip: { type: String, default: 'Unknown' },
  maskedIp: { type: String, default: 'Unknown' },
  city: { type: String, default: 'Unknown' },
  country: { type: String, default: 'Unknown' },
  isp: { type: String, default: 'Unknown' },
  deviceType: { type: String, default: 'Unknown' },
  os: { type: String, default: 'Unknown' },
  browser: { type: String, default: 'Unknown' },
  screenSize: { type: String, default: '' },
  telegramNewSent: { type: Boolean, default: false },
  telegramReturnSent: { type: Boolean, default: false },
  telegramSummarySent: { type: Boolean, default: false }
}, { _id: false });

const PageStatSchema = new mongoose.Schema({
  path: { type: String, required: true },
  count: { type: Number, default: 1 },
  maxScroll: { type: Number, default: 0 },
  totalActiveSeconds: { type: Number, default: 0 },
  lastAt: { type: Date, default: Date.now }
}, { _id: false });

const ToolStatSchema = new mongoose.Schema({
  name: { type: String, required: true },
  opens: { type: Number, default: 0 },
  completions: { type: Number, default: 0 },
  downloads: { type: Number, default: 0 },
  errors: { type: Number, default: 0 },
  lastAt: { type: Date, default: Date.now }
}, { _id: false });

const VisitorSchema = new mongoose.Schema({
  visitorId: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true,
    maxlength: 64
  },
  shortCode: {
    type: String,
    required: true,
    index: true
  },
  alias: {
    type: String,
    default: '',
    trim: true,
    maxlength: 80
  },
  tags: {
    type: [String],
    default: []
  },
  notes: {
    type: String,
    default: '',
    maxlength: 1000
  },
  // Linked Google account when authenticated
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true,
    sparse: true
  },
  userName: { type: String, default: '' },
  userEmail: { type: String, default: '' },
  userAvatar: { type: String, default: '' },

  // Visit & returning counters
  visitCount: { type: Number, default: 1, index: true },
  returnCount: { type: Number, default: 0, index: true },
  isReturning: { type: Boolean, default: false, index: true },
  totalPageViews: { type: Number, default: 1 },
  totalTimeSpentSeconds: { type: Number, default: 0 },
  totalActiveSeconds: { type: Number, default: 0 },
  totalClicks: { type: Number, default: 0 },
  totalScrollEvents: { type: Number, default: 0 },
  toolsOpenedCount: { type: Number, default: 0 },
  toolsCompletedCount: { type: Number, default: 0 },
  downloadsCount: { type: Number, default: 0 },

  // Retention / loyalty metrics
  activeDays: { type: [String], default: [] }, // YYYY-MM-DD (IST)
  streakDays: { type: Number, default: 1 },
  loyaltyTier: { type: String, default: 'New' }, // New, Returning, Frequent, VIP, Legend

  // Scroll & engagement metrics
  maxScrollDepthPercent: { type: Number, default: 0 },
  lastScrollDepthPercent: { type: Number, default: 0 },
  avgScrollDepthPercent: { type: Number, default: 0 },
  engagementScore: { type: Number, default: 0, index: true },
  engagementTier: { type: String, default: 'New' }, // Bounce, Scroll Only, Explorer, Tool Used, Deep User, Power Returner

  // Timestamps
  firstSeenAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now, index: true },
  lastReturnAt: { type: Date, default: null },
  lastOnlineHeartbeatAt: { type: Date, default: Date.now, index: true },
  lastSessionId: { type: String, default: '' },
  lastGapMinutes: { type: Number, default: 0 },
  avgGapMinutes: { type: Number, default: 0 },

  // Network & Geo
  ipAddress: { type: String, default: 'Unknown', index: true },
  maskedIp: { type: String, default: 'Unknown' },
  ipHistory: { type: [String], default: [] },
  city: { type: String, default: 'Unknown' },
  region: { type: String, default: '' },
  country: { type: String, default: 'Unknown' },
  countryCode: { type: String, default: '' },
  isp: { type: String, default: 'Unknown' },
  lat: { type: Number, default: null },
  lon: { type: Number, default: null },
  geoPrecision: { type: String, default: '' },
  timezone: { type: String, default: '' },

  // Device profile
  userAgent: { type: String, default: 'Unknown' },
  deviceType: { type: String, default: 'Unknown' },
  os: { type: String, default: 'Unknown' },
  browser: { type: String, default: 'Unknown' },
  screenSize: { type: String, default: '' },
  viewportSize: { type: String, default: '' },
  language: { type: String, default: '' },

  // Acquisition & navigation
  firstReferrer: { type: String, default: 'Direct' },
  lastReferrer: { type: String, default: 'Direct' },
  trafficSource: { type: String, default: 'Direct' },
  utmSource: { type: String, default: '' },
  firstPage: { type: String, default: '/' },
  lastPage: { type: String, default: '/' },
  topPages: { type: [PageStatSchema], default: [] },
  topTools: { type: [ToolStatSchema], default: [] },

  // Classification, watchlist & Telegram alert state
  isBot: { type: Boolean, default: false, index: true },
  botReason: { type: String, default: '' },
  riskScore: { type: Number, default: 0 },
  isWatchlisted: { type: Boolean, default: false, index: true },
  isFlagged: { type: Boolean, default: false, index: true },
  flagReason: { type: String, default: '' },
  consentStatus: { type: String, default: 'pending' },
  lastTelegramAlertAt: { type: Date, default: null },
  lastMilestoneSent: { type: Number, default: 0 },

  // Per-visit session history (capped at last 50 sessions)
  sessionHistory: { type: [SessionHistorySchema], default: [] }
});

VisitorSchema.index({ isBot: 1, returnCount: -1, lastSeenAt: -1 });
VisitorSchema.index({ isBot: 1, lastOnlineHeartbeatAt: -1 });

module.exports = mongoose.models.Visitor || mongoose.model('Visitor', VisitorSchema);
