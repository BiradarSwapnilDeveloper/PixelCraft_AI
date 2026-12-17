const mongoose = require('mongoose');

const AdminPasskeySchema = new mongoose.Schema({
  credentialId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    maxlength: 512
  },
  publicKeyB64: {
    type: String,
    required: true,
    maxlength: 2048
  },
  counter: {
    type: Number,
    default: 0,
    min: 0
  },
  transports: {
    type: [String],
    default: []
  },
  deviceType: {
    type: String,
    default: 'singleDevice',
    maxlength: 32
  },
  backedUp: {
    type: Boolean,
    default: false
  },
  aaguid: {
    type: String,
    default: '',
    maxlength: 64
  },
  fmt: {
    type: String,
    default: 'none',
    maxlength: 32
  },
  rpId: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120
  },
  label: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80
  },
  deviceKind: {
    type: String,
    enum: ['laptop', 'mobile', 'tablet', 'security-key', 'unknown'],
    default: 'laptop'
  },
  os: {
    type: String,
    default: '',
    maxlength: 64
  },
  browser: {
    type: String,
    default: '',
    maxlength: 64
  },
  registeredIp: {
    type: String,
    default: '',
    maxlength: 64
  },
  registeredLocation: {
    type: String,
    default: '',
    maxlength: 160
  },
  lastUsedAt: {
    type: Date,
    default: null
  },
  lastUsedIp: {
    type: String,
    default: '',
    maxlength: 64
  },
  lastUsedLocation: {
    type: String,
    default: '',
    maxlength: 160
  },
  cloningSuspected: {
    type: Boolean,
    default: false
  },
  revoked: {
    type: Boolean,
    default: false
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

AdminPasskeySchema.index({ rpId: 1, revoked: 1 });

module.exports = mongoose.models.AdminPasskey || mongoose.model('AdminPasskey', AdminPasskeySchema);
