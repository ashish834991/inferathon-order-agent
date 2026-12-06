
const mongoose = require('mongoose');

const supplierProductSchema = new mongoose.Schema(
  {
    sku_code: {
      type: String,
      required: true,
      trim: true
    },

    purchase_price: {
      type: Number,
      required: true,
      min: 0
    },

    lead_time_days: {
      type: Number,
      default: 7,
      min: 1
    },

    min_order_qty: {
      type: Number,
      default: 1,
      min: 1
    }
  },
  { _id: false }
);

const supplierSchema = new mongoose.Schema(
  {
    supplier_id: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },

    name: {
      type: String,
      required: true,
      trim: true
    },

    phone: {
      type: String,
      required: true,
      trim: true
    },

    email: {
      type: String,
      trim: true,
      lowercase: true
    },

    address: {
      type: String,
      trim: true
    },

    products: {
      type: [supplierProductSchema],
      default: []
    },

    rating: {
      type: Number,
      min: 0,
      max: 5,
      default: 0
    },

    // Optional 0-100 supplier reliability metric.
    // If absent, the recommendation engine excludes it from scoring.
    reliability_score: {
      type: Number,
      min: 0,
      max: 100
    },

    is_active: {
      type: Boolean,
      default: true
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model('Supplier', supplierSchema);
