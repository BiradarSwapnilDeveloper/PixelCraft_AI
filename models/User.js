// Triggering pipeline for privacy term deployment
const mongoose = require('mongoose');

const ToolSessionSchema = new mongoose.Schema({
  sessionId: { type: String, default: '' },
  toolId: { type: String, default: '' },
  toolName: { type: String, default: '' },
  usedAt: { type: Date, default: Date.now },
  startedAt: { type: Date, default: Date.now },
  endedAt: { type: Date, default: Date.now },
  durationSeconds: { type: Number, default: 0 },
  activeSeconds: { type: Number, default: 0 },
  idleSeconds: { type: Number, default: 0 },
  hourIst: { type: Number, default: 0 },
  subFeatures: { type: [String], default: [] },
  mode: { type: String, default: '' },
  outputFormat: { type: String, default: '' },
  forensicId: { type: String, default: '' },
  ipAddress: { type: String, default: '' },
  completedCount: { type: Number, default: 0 },
  downloadCount: { type: Number, default: 0 },
  errorCount: { type: Number, default: 0 },
  deviceType: { type: String, default: 'desktop' },
  browser: { type: String, default: 'Unknown' },
  os: { type: String, default: 'Unknown' }
}, { _id: true });

const UserSchema = new mongoose.Schema({
  googleId: {
    type: String,
    required: true,
    unique: true
  },
  name: {
    type: String,
    required: true
  },
  email: {
    type: String,
    required: true,
    unique: true
  },
  avatar: {
    type: String
  },
  toolsUsedCount: {
    type: Number,
    default: 0
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  lastLogin: {
    type: Date,
    default: Date.now
  },
  loginCount: {
    type: Number,
    default: 0
  },
  logoutCount: {
    type: Number,
    default: 0
  },
  totalTimeSpentSeconds: {
    type: Number,
    default: 0
  },
  activeTimeSpentSeconds: {
    type: Number,
    default: 0
  },
  lastActiveAt: {
    type: Date,
    default: null
  },
  lastToolUsed: {
    type: String,
    default: ''
  },
  lastIp: {
    type: String,
    default: ''
  },
  lastLoginIp: {
    type: String,
    default: ''
  },
  city: {
    type: String,
    default: ''
  },
  region: {
    type: String,
    default: ''
  },
  country: {
    type: String,
    default: ''
  },
  countryCode: {
    type: String,
    default: ''
  },
  isp: {
    type: String,
    default: ''
  },
  lastLat: {
    type: Number,
    default: null
  },
  lastLon: {
    type: Number,
    default: null
  },
  lastGeoPrecision: {
    type: String,
    default: ''
  },
  loginHistory: [{
    loginAt: { type: Date, default: Date.now },
    ip: { type: String, default: '' },
    deviceType: { type: String, default: '' },
    browser: { type: String, default: '' },
    os: { type: String, default: '' },
    city: { type: String, default: '' },
    region: { type: String, default: '' },
    country: { type: String, default: '' },
    countryCode: { type: String, default: '' },
    isp: { type: String, default: '' },
    lat: { type: Number, default: null },
    lon: { type: Number, default: null },
    timezone: { type: String, default: '' },
    geoPrecision: { type: String, default: '' }
  }],
  lastDeviceSummary: {
    deviceType: { type: String, default: '' },
    browser: { type: String, default: '' },
    os: { type: String, default: '' },
    viewport: { type: String, default: '' }
  },
  adminNotes: {
    type: String,
    default: '',
    maxlength: 2000
  },
  tags: {
    type: [String],
    default: []
  },
  restrictedTools: {
    type: [String],
    default: []
  },
  priorityTrace: {
    type: Boolean,
    default: false
  },
  telemetryOptOut: {
    type: Boolean,
    default: false
  },
  isBanned: {
    type: Boolean,
    default: false
  },
  banUntil: {
    type: Date,
    default: null
  },
  banReason: {
    type: String,
    default: ''
  },
  warningHistory: [{
    reason: { type: String, default: '' },
    issuedAt: { type: Date, default: Date.now },
    issuedBy: { type: String, default: 'Control Room Admin' },
    emailStatus: { type: String, default: '' }
  }],
  banHistory: [{
    action: { type: String, enum: ['ban', 'unban'], default: 'ban' },
    reason: { type: String, default: '' },
    durationStr: { type: String, default: '' },
    issuedAt: { type: Date, default: Date.now },
    banUntil: { type: Date, default: null },
    issuedBy: { type: String, default: 'Control Room Admin' }
  }],
  toolUsageHistory: [ToolSessionSchema]
});

module.exports = mongoose.models.User || mongoose.model('User', UserSchema);
