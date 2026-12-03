const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema(
  {
    customer_id: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    preferred_language: {
      type: String,
      enum: ['hi', 'hinglish', 'mr', 'en'],
      default: 'hinglish'
    },
    credit_limit: { type: Number, required: true, default: 50000 },
    current_due: { type: Number, required: true, default: 0 }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Customer', customerSchema);
