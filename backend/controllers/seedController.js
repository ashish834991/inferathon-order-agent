const Product = require('../models/Product');
const Customer = require('../models/Customer');

const sampleProducts = [
  {
    sku_code: 'SKU-MAG-12',
    name: 'Maggi Masala Noodles 12rs Pack (Box of 48)',
    aliases: ['maggi 12 wala', 'maggi 12 wala box', 'choti maggi', 'maggi 12rs'],
    unit: 'box',
    price: 520,
    stock_qty: 35
  },
  {
    sku_code: 'SKU-SUG-5KG',
    name: 'Refined Sugar Bag 5kg',
    aliases: ['chini 5kg', 'sugar 5 kg', 'shakkar 5kg', 'sakhar 5kg'],
    unit: 'bag',
    price: 230,
    stock_qty: 60
  },
  {
    sku_code: 'SKU-OIL-15L',
    name: 'Sunflower Cooking Oil Tin 15L',
    aliases: ['sunflower tel 15l', 'oil tin 15 litre', 'tel dabba 15l', 'cooking oil 15l'],
    unit: 'tin',
    price: 1850,
    stock_qty: 12
  },
  {
    sku_code: 'SKU-TEA-1KG',
    name: 'Premium Assam Tea Pouch 1kg',
    aliases: ['chai patti 1kg', 'tea 1 kg', 'assam chai 1kg'],
    unit: 'pouch',
    price: 340,
    stock_qty: 40
  },
  {
    sku_code: 'SKU-SOAP-100G',
    name: 'Herbal Bath Soap 100g (Pack of 24)',
    aliases: ['saban 100g', 'soap pack 24', 'nahane ka saban'],
    unit: 'pack',
    price: 600,
    stock_qty: 5
  }
];

const sampleCustomers = [
  {
    customer_id: 'CUST-01',
    name: 'Ramesh Kirana Store',
    phone: '+91-98260-11101',
    preferred_language: 'hinglish',
    credit_limit: 25000,
    current_due: 8500
  },
  {
    customer_id: 'CUST-02',
    name: 'Patil Super Mart',
    phone: '+91-98260-11102',
    preferred_language: 'mr',
    credit_limit: 40000,
    current_due: 37500
  },
  {
    customer_id: 'CUST-03',
    name: 'Sharma General & Provision',
    phone: '+91-98260-11103',
    preferred_language: 'hi',
    credit_limit: 60000,
    current_due: 4000
  }
];

const seedDatabase = async (_req, res) => {
  try {
    for (const prod of sampleProducts) {
      await Product.findOneAndUpdate(
        { sku_code: prod.sku_code },
        { $set: prod },
        { upsert: true, new: true }
      );
    }

    for (const cust of sampleCustomers) {
      await Customer.findOneAndUpdate(
        { customer_id: cust.customer_id },
        { $set: cust },
        { upsert: true, new: true }
      );
    }

    res.status(200).json({
      success: true,
      message: 'Seeded products and customers successfully',
      counts: {
        products: sampleProducts.length,
        customers: sampleCustomers.length
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

module.exports = { seedDatabase };