const Product = require('../models/Product');
const Customer = require('../models/Customer');

const express = require('express');
const multer = require('multer');
const path = require('path');
const Order = require('../models/Order');
const AuditLog = require('../models/AuditLog');
const { processIncomingOrder, resolveHumanApproval } = require('../services/orderOrchestrator');

const router = express.Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeName}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }
});

router.get('/', async (_req, res, next) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 }).limit(100);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

router.get('/meta/catalog', async (_req, res, next) => {
  try {
    const [products, customers] = await Promise.all([
      Product ? Product.find().lean() : [],
      Customer ? Customer.find().lean() : []
    ]);

    res.json({
      data: {
        products,
        customers
      }
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:orderId', async (req, res, next) => {
  try {
    const order = await Order.findOne({ order_id: req.params.orderId });
    if (!order) {
      const err = new Error('Order not found');
      err.statusCode = 404;
      throw err;
    }
    const auditTrail = await AuditLog.find({ order_id: req.params.orderId }).sort({ createdAt: 1 });
    res.json({ order, audit_trail: auditTrail });
  } catch (err) {
    next(err);
  }
});

router.post('/', upload.single('file'), async (req, res, next) => {
  try {
    const rawText = req.body.rawText || req.body.text || req.body.raw_text || '';
    const inputType =
      req.body.inputType ||
      req.body.input_type ||
      (req.file?.mimetype?.startsWith('audio/') ? 'audio' : req.file ? 'document' : 'text');

    if (!rawText && !req.file) {
      const err = new Error('Either text/rawText or an audio/document file is required');
      err.statusCode = 400;
      throw err;
    }

    const fileMeta = req.file
      ? {
          path: req.file.path,
          mimetype: req.file.mimetype,
          originalname: req.file.originalname,
          size: req.file.size
        }
      : null;

    const result = await processIncomingOrder({
      inputType,
      rawText,
      fileMeta,
      customerId: req.body.customerId || req.body.customer_id || '',
      customerPhone: req.body.customerPhone || req.body.customer_phone || ''
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/:orderId/approval', async (req, res, next) => {
  try {
    const action = (req.body.action || '').toUpperCase();
    const reviewerNote = req.body.reviewerNote || req.body.reviewer_note || '';
    const result = await resolveHumanApproval(req.params.orderId, action, reviewerNote);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
