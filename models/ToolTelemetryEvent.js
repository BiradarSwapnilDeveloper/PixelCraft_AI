const mongoose = require('mongoose');

const ToolTelemetryEventSchema = new mongoose.Schema({
  sessionId: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80
  },
  isAuthenticated: {
    type: Boolean,
    default: false
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  toolId: {
    type: String,
    required: true,
    trim: true,
    maxlength: 64
  },
  toolName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100
  },
  eventType: {
    type: String,
    enum: ['session_start', 'heartbeat', 'feature_use', 'complete', 'download', 'error', 'session_end'],
    default: 'feature_use'
  },
  subFeature: {
    type: String,
    default: '',
    maxlength: 120
  },
  mode: {
    type: String,
    default: '',
    maxlength: 64
  },
  outputFormat: {
    type: String,
    default: '',
    maxlength: 32
  },
  sizeBucket: {
    type: String,
    default: '',
    maxlength: 32
  },
  activeDeltaSeconds: {
    type: Number,
    default: 0,
    min: 0,
    max: 300
  },
  idleDeltaSeconds: {
    type: Number,
    default: 0,
    min: 0,
    max: 300
  },
  latencyMs: {
    type: Number,
    default: 0,
    min: 0
  },
  errorCategory: {
    type: String,
    default: '',
    maxlength: 64
  },
  sourceBlog: {
    type: String,
    default: '',
    maxlength: 120
  },
  previousToolId: {
    type: String,
    default: '',
    maxlength: 64
  },
  hourIst: {
    type: Number,
    default: 0,
    min: 0,
    max: 23
  },
  dayOfWeek: {
    type: Number,
    default: 0,
    min: 0,
    max: 6
  },
  deviceType: {
    type: String,
    default: 'desktop',
    maxlength: 24
  },
  browser: {
    type: String,
    default: 'Unknown',
    maxlength: 40
  },
  os: {
    type: String,
    default: 'Unknown',
    maxlength: 40
  },
  viewport: {
    type: String,
    default: '',
    maxlength: 24
  },
  forensicId: {
    type: String,
    default: '',
    maxlength: 120
  },
  ipAddress: {
    type: String,
    default: '',
    maxlength: 64
  },
  ipMasked: {
    type: Boolean,
    default: false
  },
  geo: {
    city: { type: String, default: '', maxlength: 60 },
    region: { type: String, default: '', maxlength: 60 },
    country: { type: String, default: '', maxlength: 60 },
    countryCode: { type: String, default: '', maxlength: 8 },
    isp: { type: String, default: '', maxlength: 80 },
    label: { type: String, default: '', maxlength: 160 },
    lat: { type: Number, default: null },
    lon: { type: Number, default: null },
    timezone: { type: String, default: '', maxlength: 64 },
    geoPrecision: { type: String, default: '', maxlength: 24 }
  },
  timestamp: {
    type: Date,
    default: Date.now
  },
  expiresAt: {
    type: Date,
    default: () => new Date(Date.now() + 180 * 24 * 60 * 60 * 1000)
  }
});

ToolTelemetryEventSchema.index({ toolId: 1, timestamp: -1 });
ToolTelemetryEventSchema.index({ userId: 1, timestamp: -1 });
ToolTelemetryEventSchema.index({ sessionId: 1, toolId: 1 });
ToolTelemetryEventSchema.index({ forensicId: 1, timestamp: -1 });
ToolTelemetryEventSchema.index({ hourIst: 1, toolId: 1 });
ToolTelemetryEventSchema.index({ timestamp: -1, 'geo.countryCode': 1 });
ToolTelemetryEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, background: true });

module.exports = mongoose.models.ToolTelemetryEvent || mongoose.model('ToolTelemetryEvent', ToolTelemetryEventSchema);
