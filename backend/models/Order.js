
const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema(
  {
    raw_segment: { type: String, default: '' },
    product_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      default: null
    },
    sku_code: { type: String, default: null },
    product_name: { type: String, default: '' },
    requested_qty: { type: Number, default: 1 },
    requested_unit: { type: String, default: 'unit' },
    matched_unit: { type: String, default: null },
    unit_price: { type: Number, default: 0 },
    line_total: { type: Number, default: 0 },
    confidence: { type: Number, default: 0 },
    stock_available: { type: Number, default: 0 },
    match_method: { type: String, default: '' },
    match_explanation: { type: String, default: '' }
  },
  { _id: false }
);

const flagSchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    severity: {
      type: String,
      enum: ['INFO', 'WARN', 'BLOCK'],
      default: 'WARN'
    },
    message: { type: String, default: '' }
  },
  { _id: false }
);

const approvalSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['APPROVE', 'REJECT'],
      required: true
    },
    reviewer: { type: String, default: 'SYSTEM' },
    note: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now }
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    order_id: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      default: null
    },
    customer_id: { type: String, default: 'UNKNOWN' },
    customer_name: { type: String, default: 'Unknown Retailer' },
    input_type: {
      type: String,
      enum: ['text', 'audio', 'document'],
      default: 'text'
    },
    raw_input: { type: String, default: '' },
    attachment_meta: { type: mongoose.Schema.Types.Mixed, default: null },
    detected_language: { type: String, default: 'hinglish' },
    items: { type: [orderItemSchema], default: [] },
    total_amount: { type: Number, default: 0 },
    credit_snapshot: { type: mongoose.Schema.Types.Mixed, default: {} },
    flags: { type: [flagSchema], default: [] },
    decision: { type: String, default: 'PENDING_REVIEW' },

    status: {
      type: String,
      enum: [
        'PENDING_APPROVAL',
        'APPROVED',
        'AUTO_APPROVED',
        'REJECTED',
        'HOLD',
        'NEEDS_CLARIFICATION'
      ],
      default: 'PENDING_APPROVAL'
    },

    requires_human_approval: { type: Boolean, default: false },
    clarification_question: { type: String, default: '' },
    approval_history: { type: [approvalSchema], default: [] },
    reviewer_note: { type: String, default: '' },
    reviewed_at: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Order', orderSchema);
