const mongoose = require('mongoose');

const MonitorEventSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, index: true },
  shortCode: { type: String, default: 'VIS-0000' },
  displayName: { type: String, default: 'Anonymous Visitor' },
  eventType: {
    type: String,
    enum: [
      'new_visitor',
      'returning_visitor',
      'page_view',
      'scroll_milestone',
      'session_summary',
      'tool_open',
      'tool_complete',
      'tool_download',
      'tool_error',
      'user_login',
      'milestone_loyalty',
      'bot_detected'
    ],
    required: true,
    index: true
  },
  visitNumber: { type: Number, default: 1 },
  returnCount: { type: Number, default: 0 },
  isReturning: { type: Boolean, default: false },
  page: { type: String, default: '/' },
  toolName: { type: String, default: '' },
  scrollDepthPercent: { type: Number, default: 0 },
  durationSeconds: { type: Number, default: 0 },
  gapMinutes: { type: Number, default: 0 },
  city: { type: String, default: 'Unknown' },
  country: { type: String, default: 'Unknown' },
  deviceType: { type: String, default: 'Unknown' },
  browser: { type: String, default: 'Unknown' },
  maskedIp: { type: String, default: 'Unknown' },
  summary: { type: String, default: '' },
  isBot: { type: Boolean, default: false, index: true },
  createdAt: { type: Date, default: Date.now, index: true }
});

// Rolling 30-day TTL so event feed stays fast and bounded on Atlas free tier
MonitorEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

module.exports = mongoose.models.MonitorEvent || mongoose.model('MonitorEvent', MonitorEventSchema);
