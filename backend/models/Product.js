
const mongoose = require('mongoose');

const productSchema = new mongoose.Schema(
  {
    sku_code: {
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
    aliases: [{ type: String, trim: true }],

    // Additional product intelligence
    description: { type: String, default: '' },
    brand: { type: String, default: '' },
    category: { type: String, default: '' },
    pack_size: { type: Number, min: 0, default: null },
    pack_unit: { type: String, default: '' },

    unit: {
      type: String,
      required: true,
      default: 'box'
    },
    price: {
      type: Number,
      required: true,
      min: 0
    },
    stock_qty: {
      type: Number,
      required: true,
      min: 0
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Product', productSchema);
