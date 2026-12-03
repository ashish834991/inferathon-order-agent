const Order = require('../models/Order');
const AuditLog = require('../models/AuditLog');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const { processIncomingOrder, resolveHumanApproval } = require('../services/orderOrchestrator');

exports.createOrder = async (req, res) => {
  try {
    const {
      raw_text,
      rawText,
      text,
      input_type,
      customer_id,
      customerId,
      customer_phone,
      customerPhone,
      transcript,
      extracted_text
    } = req.body || {};

    const finalText = raw_text || rawText || text || '';
    const fileMeta = req.file
      ? {
          originalname: req.file.originalname,
          mimetype: req.file.mimetype,
          size: req.file.size,
          path: req.file.path,
          transcript: transcript || (req.file.mimetype?.startsWith('audio/') ? finalText : ''),
          extractedText: extracted_text || (!req.file.mimetype?.startsWith('audio/') ? finalText : '')
        }
      : null;

    const inferredType =
      input_type ||
      (req.file
        ? req.file.mimetype?.startsWith('audio/')
          ? 'audio'
          : 'document'
        : 'text');

    const result = await processIncomingOrder({
      inputType: inferredType,
      rawText: finalText,
      fileMeta,
      customerId: customer_id || customerId || '',
      customerPhone: customer_phone || customerPhone || ''
    });

    return res.status(201).json({
      success: true,
      message: 'Order processed by agent',
      data: result
    });
  } catch (err) {
    console.error('createOrder error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.getOrders = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = status ? { status } : {};
    const orders = await Order.find(filter).sort({ createdAt: -1 });
    return res.json({ success: true, count: orders.length, data: orders });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.getOrderById = async (req, res) => {
  try {
    const order = await Order.findOne({ order_id: req.params.orderId });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    const auditTrail = await AuditLog.find({ order_id: order.order_id }).sort({ createdAt: 1 });
    return res.json({ success: true, data: { order, audit_trail: auditTrail } });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.reviewOrder = async (req, res) => {
  try {
    const { action, note, reviewer_note } = req.body || {};
    const normalizedAction = String(action || '').toUpperCase();
    const result = await resolveHumanApproval(
      req.params.orderId,
      normalizedAction,
      note || reviewer_note || ''
    );
    return res.json({
      success: true,
      message: `Order ${normalizedAction.toLowerCase()}d`,
      data: result
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getCatalogAndCustomers = async (_req, res) => {
  try {
    const [products, customers] = await Promise.all([
      Product.find().sort({ sku_code: 1 }),
      Customer.find().sort({ customer_id: 1 })
    ]);
    return res.json({ success: true, data: { products, customers } });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
