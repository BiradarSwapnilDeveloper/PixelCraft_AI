const mongoose = require('mongoose');

const ToolPolicySchema = new mongoose.Schema({
  accessMode: {
    type: String,
    enum: ['public', 'login_required', 'maintenance'],
    default: 'public'
  },
  maintenanceMessage: {
    type: String,
    default: 'This tool is undergoing scheduled optimization. Please check back shortly.',
    maxlength: 400
  },
  rateLimitPerMin: {
    type: Number,
    default: 30,
    min: 1,
    max: 1000
  },
  enabled: {
    type: Boolean,
    default: true
  }
}, { _id: false });

const ControlRoomConfigSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    default: 'global'
  },
  requireLoginForTools: {
    type: Boolean,
    default: false
  },
  toolPolicies: {
    type: Map,
    of: ToolPolicySchema,
    default: {}
  },
  phishingBlocklist: {
    type: [String],
    default: []
  },
  phishingAllowlist: {
    type: [String],
    default: []
  },
  siteBroadcast: {
    enabled: { type: Boolean, default: false },
    scope: { type: String, default: 'all', maxlength: 64 },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    message: { type: String, default: '', maxlength: 300 },
    expiresAt: { type: Date, default: null }
  },
  telegramRules: {
    newSignup: { type: Boolean, default: true },
    honeytokenTrigger: { type: Boolean, default: true },
    highErrorSpike: { type: Boolean, default: true },
    highMemory: { type: Boolean, default: true },
    dailyBackup: { type: Boolean, default: true },
    adminAction: { type: Boolean, default: false },
    adminLoginSuccess: { type: Boolean, default: true },
    passkeyEvent: { type: Boolean, default: true },
    guestVisit: { type: Boolean, default: true },
    returningVisitor: { type: Boolean, default: true },
    returningSummary: { type: Boolean, default: true }
  },
  adminSecurity: {
    sudoModeEnabled: { type: Boolean, default: true },
    sudoGraceMinutes: { type: Number, default: 5, min: 1, max: 60 },
    idleLockMinutes: { type: Number, default: 15, min: 0, max: 120 },
    panicFrozen: { type: Boolean, default: false },
    panicFrozenAt: { type: Date, default: null },
    panicFrozenReason: { type: String, default: '', maxlength: 200 },
    autoPromptPasskey: { type: Boolean, default: false },
    requirePrecisionCity: { type: Boolean, default: false },
    telegramBotToken: { type: String, default: '', maxlength: 200 },
    telegramChatId: { type: String, default: '', maxlength: 64 }
  },
  alertsConfig: {
    highErrorThresholdPerHour: { type: Number, default: 15, min: 1, max: 1000 },
    highRateAbusePerMin: { type: Number, default: 25, min: 5, max: 1000 }
  },
  gscSummary: {
    importedAt: { type: Date, default: null },
    sourceLabel: { type: String, default: '' },
    totals: {
      clicks: { type: Number, default: 0 },
      impressions: { type: Number, default: 0 },
      ctr: { type: Number, default: 0 },
      avgPosition: { type: Number, default: 0 }
    },
    pages: { type: [mongoose.Schema.Types.Mixed], default: [] },
    topQueries: { type: [mongoose.Schema.Types.Mixed], default: [] }
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.models.ControlRoomConfig || mongoose.model('ControlRoomConfig', ControlRoomConfigSchema);
