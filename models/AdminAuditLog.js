const mongoose = require('mongoose');

const AdminAuditLogSchema = new mongoose.Schema({
  action: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80
  },
  targetType: {
    type: String,
    default: 'system',
    maxlength: 40
  },
  targetId: {
    type: String,
    default: '',
    maxlength: 120
  },
  summary: {
    type: String,
    required: true,
    maxlength: 400
  },
  details: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  ipAddress: {
    type: String,
    default: 'unknown',
    maxlength: 64
  },
  timestamp: {
    type: Date,
    default: Date.now
  }
});

AdminAuditLogSchema.index({ timestamp: -1 });

module.exports = mongoose.models.AdminAuditLog || mongoose.model('AdminAuditLog', AdminAuditLogSchema);
