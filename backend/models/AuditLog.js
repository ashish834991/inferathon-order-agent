const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    order_id: { type: String, required: true, index: true },
    step: { type: String, required: true },
    capability_used: { type: String, default: 'SIE' },
    status: { type: String, enum: ['PASS', 'WARN', 'BLOCK', 'INFO'], default: 'INFO' },
    details: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

module.exports = mongoose.model('AuditLog', auditLogSchema);
