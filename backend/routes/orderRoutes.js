
const Supplier = require('../models/Supplier');
const express = require('express');
const multer = require('multer');
const path = require('path');

const Product = require('../models/Product');
const Customer = require('../models/Customer');
const Order = require('../models/Order');
const AuditLog = require('../models/AuditLog');

const {
  processIncomingOrder,
  resolveHumanApproval,
  resolveOrderClarification
} = require('../services/orderOrchestrator');

const router = express.Router();

// =====================================
// SUPPLIER MANAGEMENT API
// =====================================

// ADD NEW SUPPLIER
router.post('/suppliers', async (req, res, next) => {
  try {
    const {
      supplier_id,
      name,
      phone,
      email,
      address,
      products,
      rating,
      reliability_score
    } = req.body;

    if (!supplier_id || !name || !phone) {
      return res.status(400).json({
        success: false,
        message: 'Supplier ID, name and phone are required'
      });
    }

    const existingSupplier = await Supplier.findOne({
      supplier_id
    });

    if (existingSupplier) {
      return res.status(409).json({
        success: false,
        message: 'Supplier ID already exists'
      });
    }

    const supplier = await Supplier.create({
      supplier_id,
      name,
      phone,
      email,
      address,
      products: products || [],
      rating,
      reliability_score
    });

    res.status(201).json({
      success: true,
      message: 'Supplier added successfully',
      supplier
    });
  } catch (err) {
    next(err);
  }
});

// GET ALL SUPPLIERS
router.get('/suppliers', async (_req, res, next) => {
  try {
    const suppliers = await Supplier.find()
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      total: suppliers.length,
      suppliers
    });
  } catch (err) {
    next(err);
  }
});

// SEARCH SUPPLIERS BY PRODUCT SKU
router.get('/suppliers/product/:skuCode', async (req, res, next) => {
  try {
    const skuCode = req.params.skuCode;

    const suppliers = await Supplier.find({
      is_active: true,
      'products.sku_code': skuCode
    }).lean();

    const matchedSuppliers = suppliers.map(supplier => {
      const product = supplier.products.find(
        item => item.sku_code === skuCode
      );

      return {
        supplier_id: supplier.supplier_id,
        name: supplier.name,
        phone: supplier.phone,
        rating: supplier.rating,
        purchase_price: product.purchase_price,
        lead_time_days: product.lead_time_days,
        min_order_qty: product.min_order_qty
      };
    });

    matchedSuppliers.sort(
      (a, b) => a.purchase_price - b.purchase_price
    );

    res.json({
      success: true,
      sku_code: skuCode,
      total: matchedSuppliers.length,
      suppliers: matchedSuppliers
    });
  } catch (err) {
    next(err);
  }
});

// =====================================
// SMART SUPPLIER RECOMMENDATION AGENT
// Uses live supplier records for the requested SKU.
// Missing optional metrics are excluded and remaining weights are normalized.
router.get('/suppliers/recommend/:skuCode', async (req, res, next) => {
  try {
    const skuCode = String(req.params.skuCode || '').trim();

    if (!skuCode) {
      return res.status(400).json({
        success: false,
        message: 'A valid SKU code is required.'
      });
    }

    const requestedQuantity =
      req.query.quantity === undefined || req.query.quantity === ''
        ? null
        : Number(req.query.quantity);

    if (
      requestedQuantity !== null &&
      (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Quantity must be a positive number.'
      });
    }

    const product = await Product.findOne({ sku_code: skuCode }).lean();

    if (!product) {
      return res.status(404).json({
        success: false,
        message: `Product not found for SKU: ${skuCode}`
      });
    }

    const suppliers = await Supplier.find({
      is_active: true,
      'products.sku_code': skuCode
    }).lean();

    const candidates = suppliers
      .map((supplier) => {
        const supplierProduct = (supplier.products || []).find(
          (item) => item.sku_code === skuCode
        );

        if (!supplierProduct) return null;

        const purchasePrice = Number(supplierProduct.purchase_price);
        const leadTimeDays = Number(supplierProduct.lead_time_days);
        const minOrderQty = Number(supplierProduct.min_order_qty);
        const ratingValue = Number(supplier.rating);
        const reliabilityValue = Number(supplier.reliability_score);

        if (
          !Number.isFinite(purchasePrice) ||
          purchasePrice < 0 ||
          !Number.isFinite(leadTimeDays) ||
          leadTimeDays < 0 ||
          !Number.isFinite(minOrderQty) ||
          minOrderQty < 1
        ) {
          return null;
        }

        return {
          supplier_id: supplier.supplier_id,
          name: supplier.name,
          phone: supplier.phone,
          email: supplier.email || null,
          rating: Number.isFinite(ratingValue) && ratingValue > 0
            ? Math.min(5, ratingValue)
            : null,
          reliability_score:
            Number.isFinite(reliabilityValue) &&
            reliabilityValue >= 0 &&
            reliabilityValue <= 100
              ? reliabilityValue
              : null,
          purchase_price: purchasePrice,
          lead_time_days: leadTimeDays,
          min_order_qty: minOrderQty,
          meets_moq:
            requestedQuantity === null
              ? null
              : requestedQuantity >= minOrderQty
        };
      })
      .filter(Boolean);

    if (candidates.length === 0) {
      return res.json({
        success: true,
        agent: 'SMART_SUPPLIER_RECOMMENDATION',
        sku_code: skuCode,
        product_name: product.name,
        requested_quantity: requestedQuantity,
        total_suppliers: 0,
        recommended_supplier: null,
        ranked_suppliers: [],
        message: 'No active supplier with valid pricing and delivery data is mapped to this product.'
      });
    }

    const scoreLowerIsBetter = (value, min, max) =>
      max === min ? 100 : ((max - value) / (max - min)) * 100;

    const metricDefinitions = [
      { key: 'purchase_price', scoreKey: 'price_score', weight: 40, lowerIsBetter: true },
      { key: 'lead_time_days', scoreKey: 'delivery_score', weight: 25, lowerIsBetter: true },
      { key: 'rating', scoreKey: 'rating_score', weight: 20, lowerIsBetter: false },
      { key: 'min_order_qty', scoreKey: 'moq_score', weight: 15, lowerIsBetter: true },
      { key: 'reliability_score', scoreKey: 'reliability_score', weight: 15, lowerIsBetter: false }
    ];

    const availableMetrics = metricDefinitions.filter((metric) =>
      candidates.some((candidate) =>
        Number.isFinite(candidate[metric.key]) &&
        // Rating 0 is treated as unavailable, not as a poor verified rating.
        !(metric.key === 'rating' && candidate[metric.key] <= 0)
      )
    );

    const totalWeight = availableMetrics.reduce(
      (sum, metric) => sum + metric.weight,
      0
    );

    const metricRanges = {};
    for (const metric of availableMetrics) {
      const values = candidates
        .map((candidate) => candidate[metric.key])
        .filter((value) =>
          Number.isFinite(value) &&
          !(metric.key === 'rating' && value <= 0)
        );

      metricRanges[metric.key] = {
        min: Math.min(...values),
        max: Math.max(...values),
        average: values.reduce((sum, value) => sum + value, 0) / values.length
      };
    }

    const rankedSuppliers = candidates.map((supplier) => {
      const scoreBreakdown = {};
      let weightedScore = 0;
      let usedWeight = 0;

      for (const metric of availableMetrics) {
        const range = metricRanges[metric.key];
        const rawValue = supplier[metric.key];
        const value = Number.isFinite(rawValue) &&
          !(metric.key === 'rating' && rawValue <= 0)
            ? rawValue
            : range.average;

        let score;
        if (metric.key === 'rating') {
          score = Math.max(0, Math.min(100, (value / 5) * 100));
        } else if (metric.key === 'reliability_score') {
          score = Math.max(0, Math.min(100, value));
        } else if (metric.key === 'min_order_qty' && requestedQuantity !== null) {
          score = requestedQuantity >= supplier.min_order_qty
            ? 100
            : Math.max(0, (requestedQuantity / supplier.min_order_qty) * 100);
        } else {
          score = scoreLowerIsBetter(value, range.min, range.max);
        }

        scoreBreakdown[metric.scoreKey] = Number(score.toFixed(2));
        weightedScore += score * metric.weight;
        usedWeight += metric.weight;
      }

      const recommendationScore = usedWeight
        ? Number((weightedScore / usedWeight).toFixed(2))
        : 0;

      const reasons = [];
      if (supplier.purchase_price === metricRanges.purchase_price?.min) {
        reasons.push('Lowest purchase price');
      }
      if (supplier.lead_time_days === metricRanges.lead_time_days?.min) {
        reasons.push('Fastest delivery');
      }
      if (supplier.rating !== null && supplier.rating >= 4) {
        reasons.push('Strong supplier rating');
      }
      if (requestedQuantity !== null && supplier.meets_moq) {
        reasons.push('Meets requested quantity');
      }
      if (supplier.reliability_score !== null && supplier.reliability_score >= 80) {
        reasons.push('High reliability score');
      }

      return {
        ...supplier,
        score_breakdown: scoreBreakdown,
        recommendation_score: recommendationScore,
        recommendation_reasons: reasons
      };
    }).sort((a, b) =>
      b.recommendation_score - a.recommendation_score ||
      a.purchase_price - b.purchase_price ||
      a.lead_time_days - b.lead_time_days
    );

    const recommendedSupplier = rankedSuppliers[0];

    const scoringWeights = {};
    for (const metric of availableMetrics) {
      scoringWeights[metric.scoreKey] =
        `${Number(((metric.weight / totalWeight) * 100).toFixed(1))}%`;
    }

    res.json({
      success: true,
      agent: 'SMART_SUPPLIER_RECOMMENDATION',
      sku_code: skuCode,
      product_name: product.name,
      requested_quantity: requestedQuantity,
      total_suppliers: rankedSuppliers.length,
      scoring_weights: scoringWeights,
      metrics_used: availableMetrics.map((metric) => metric.scoreKey),
      recommended_supplier: recommendedSupplier,
      ranked_suppliers: rankedSuppliers,
      message: 'Supplier ranking calculated from current active supplier records.'
    });
  } catch (err) {
    next(err);
  }
});

// =====================================
// FILE UPLOAD CONFIGURATION
// =====================================

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, path.join(__dirname, '..', 'uploads'));
  },

  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(
      /[^a-zA-Z0-9._-]/g,
      '_'
    );

    cb(null, `${Date.now()}-${safeName}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024
  }
});

// =====================================
// GET ALL ORDERS
// =====================================

router.get('/', async (_req, res, next) => {
  try {
    const orders = await Order.find()
      .sort({ createdAt: -1 })
      .limit(100);

    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// =====================================
// PRODUCT AND CUSTOMER CATALOG
// =====================================

router.get('/meta/catalog', async (_req, res, next) => {
  try {
    const [products, customers] = await Promise.all([
      Product.find().lean(),
      Customer.find().lean()
    ]);

    res.json({
      success: true,
      data: {
        products,
        customers
      }
    });
  } catch (err) {
    next(err);
  }
});

// =====================================
// LOW STOCK ALERTS
// =====================================

router.get('/inventory/alerts', async (req, res, next) => {
  try {
    const parsedThreshold = Number(req.query.threshold);

    const threshold =
      req.query.threshold !== undefined &&
      Number.isFinite(parsedThreshold)
        ? Math.max(0, parsedThreshold)
        : 10;

    const products = await Product.find({
      stock_qty: { $lte: threshold }
    })
      .sort({ stock_qty: 1 })
      .lean();

    res.json({
      success: true,
      threshold,
      total_alerts: products.length,

      alerts: products.map(product => ({
        sku_code: product.sku_code,
        product_name: product.name,
        current_stock: product.stock_qty,
        unit: product.unit,
        price: product.price,

        alert_level:
          product.stock_qty <= 0
            ? 'OUT_OF_STOCK'
            : 'LOW_STOCK'
      }))
    });
  } catch (err) {
    next(err);
  }
});

// =====================================
// DEMAND FORECAST
// =====================================

router.get('/inventory/forecast', async (req, res, next) => {
  try {
    const days = Math.min(
      365,
      Math.max(1, Number(req.query.days) || 30)
    );

    const leadTimeDays = Math.max(
      1,
      Number(req.query.leadTime) || 7
    );

    const safetyDays = Math.max(
      0,
      Number(req.query.safetyDays) || 7
    );

    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const orders = await Order.find({
      status: {
        $in: ['APPROVED', 'AUTO_APPROVED']
      },
      createdAt: { $gte: startDate }
    })
      .select('items createdAt status')
      .lean();

    const demandMap = {};

    for (const order of orders) {
      for (const item of order.items || []) {
        if (!item.sku_code) continue;

        const qty = Number(item.requested_qty);

        if (!Number.isFinite(qty) || qty <= 0) continue;

        demandMap[item.sku_code] =
          (demandMap[item.sku_code] || 0) + qty;
      }
    }

    const products = await Product.find().lean();

    const forecast = products.map(product => {
      const totalDemand =
        demandMap[product.sku_code] || 0;

      const dailyDemand = totalDemand / days;

      const expectedDemand = Math.ceil(
        dailyDemand * (leadTimeDays + safetyDays)
      );

      const currentStock = Number(product.stock_qty) || 0;

      const reorderQuantity = Math.max(
        0,
        expectedDemand - currentStock
      );

      const daysRemaining =
        dailyDemand > 0
          ? Number((currentStock / dailyDemand).toFixed(1))
          : null;

      return {
        sku_code: product.sku_code,
        product_name: product.name,
        unit: product.unit,

        current_stock: currentStock,
        historical_demand: totalDemand,
        forecast_days: days,

        average_daily_demand: Number(
          dailyDemand.toFixed(2)
        ),

        expected_demand_during_lead_and_safety_period:
          expectedDemand,

        estimated_days_of_stock_remaining: daysRemaining,

        recommended_reorder_quantity: reorderQuantity,

        reorder_required: reorderQuantity > 0
      };
    });

    res.json({
      success: true,

      forecast_settings: {
        historical_days: days,
        supplier_lead_time_days: leadTimeDays,
        safety_stock_days: safetyDays
      },

      total_products: forecast.length,

      products_to_reorder: forecast.filter(
        item => item.reorder_required
      ).length,

      forecast
    });
  } catch (err) {
    next(err);
  }
});

// =====================================
// SMART REORDER INTELLIGENCE AGENT
// =====================================

router.get(
  '/inventory/reorder-recommendations',
  async (req, res, next) => {
    try {
      const days = Math.min(
        365,
        Math.max(1, Number(req.query.days) || 30)
      );

      const leadTimeDays = Math.max(
        1,
        Number(req.query.leadTime) || 7
      );

      const safetyDays = Math.max(
        0,
        Number(req.query.safetyDays) || 7
      );

      const thresholdValue = Number(req.query.threshold);

      const threshold =
        req.query.threshold !== undefined &&
        Number.isFinite(thresholdValue)
          ? Math.max(0, thresholdValue)
          : 20;

      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);

      // Fetch completed orders
      const orders = await Order.find({
        status: {
          $in: ['APPROVED', 'AUTO_APPROVED']
        },
        createdAt: { $gte: startDate }
      })
        .select('items createdAt status')
        .lean();

      // Calculate product-wise historical demand
      const demandMap = {};

      for (const order of orders) {
        for (const item of order.items || []) {
          if (!item.sku_code) continue;

          const qty = Number(item.requested_qty);

          if (!Number.isFinite(qty) || qty <= 0) {
            continue;
          }

          demandMap[item.sku_code] =
            (demandMap[item.sku_code] || 0) + qty;
        }
      }

      const products = await Product.find().lean();

      // Generate recommendations
      const recommendations = products.map(product => {
        const stock = Number(product.stock_qty) || 0;

        const historicalDemand =
          demandMap[product.sku_code] || 0;

        const dailyDemand = historicalDemand / days;

        const targetStock = Math.ceil(
          dailyDemand * (leadTimeDays + safetyDays)
        );

        const calculatedReorderQuantity = Math.max(
          0,
          targetStock - stock
        );

        let status = 'STOCK_HEALTHY';
        let priority = 'LOW';
        let action = 'No immediate reorder required';

        let recommendedQuantity =
          calculatedReorderQuantity;

        // No historical demand: do not invent a quantity
        if (historicalDemand === 0) {
          recommendedQuantity = null;

          if (stock <= 0) {
            status = 'OUT_OF_STOCK';
            priority = 'CRITICAL';
            action = 'Urgent supplier review required';
          } else if (stock <= threshold) {
            status = 'NEEDS_MANUAL_REVIEW';

            priority =
              stock <= threshold / 2
                ? 'HIGH'
                : 'MEDIUM';

            action =
              'Insufficient demand history. Review stock and supplier';
          }
        } else if (stock <= 0) {
          status = 'OUT_OF_STOCK';
          priority = 'CRITICAL';
          action = 'Urgent reorder required';
        } else if (calculatedReorderQuantity > 0) {
          status = 'REORDER_REQUIRED';

          priority =
            stock <= threshold / 2
              ? 'CRITICAL'
              : 'HIGH';

          action =
            'Reorder recommended based on demand forecast';
        } else if (stock <= threshold) {
          status = 'LOW_STOCK_MONITOR';
          priority = 'MEDIUM';
          action = 'Monitor stock and upcoming demand';
        }

        return {
          sku_code: product.sku_code,
          product_name: product.name,
          unit: product.unit,

          current_stock: stock,
          historical_demand: historicalDemand,

          average_daily_demand: Number(
            dailyDemand.toFixed(2)
          ),

          target_stock: targetStock,

          recommended_reorder_quantity:
            recommendedQuantity,

          status,
          priority,
          action
        };
      });

      // Sort by priority
      const priorityOrder = {
        CRITICAL: 0,
        HIGH: 1,
        MEDIUM: 2,
        LOW: 3
      };

      recommendations.sort((a, b) => {
        return (
          priorityOrder[a.priority] -
          priorityOrder[b.priority]
        );
      });

      const summary = {
        total_products: recommendations.length,

        reorder_required: recommendations.filter(
          item => item.status === 'REORDER_REQUIRED'
        ).length,

        manual_review_required: recommendations.filter(
          item => item.status === 'NEEDS_MANUAL_REVIEW'
        ).length,

        low_stock_monitor: recommendations.filter(
          item => item.status === 'LOW_STOCK_MONITOR'
        ).length,

        out_of_stock: recommendations.filter(
          item => item.status === 'OUT_OF_STOCK'
        ).length
      };

      res.json({
        success: true,

        agent: 'SMART_REORDER_INTELLIGENCE',

        settings: {
          historical_days: days,
          supplier_lead_time_days: leadTimeDays,
          safety_stock_days: safetyDays,
          low_stock_threshold: threshold
        },

        summary,
        recommendations
      });
    } catch (err) {
      next(err);
    }
  }
);

// =====================================
// ORDER CLARIFICATION
// =====================================

router.post('/:orderId/clarification', async (req, res, next) => {
  try {
    const result = await resolveOrderClarification(
      req.params.orderId,
      {
        itemIndex: req.body.itemIndex,
        skuCode: req.body.skuCode,
        quantity: req.body.quantity,
        unit: req.body.unit
      }
    );

    res.json({
      success: true,
      message: 'Product clarification processed successfully',
      ...result
    });
  } catch (err) {
    next(err);
  }
});

// =====================================
// CREATE / PROCESS ORDER
// =====================================

router.post('/', upload.single('file'), async (req, res, next) => {
  try {
    const rawText =
      req.body.rawText ||
      req.body.text ||
      req.body.raw_text ||
      '';

    const inputType =
      req.body.inputType ||
      req.body.input_type ||
      (
        req.file?.mimetype?.startsWith('audio/')
          ? 'audio'
          : req.file
            ? 'document'
            : 'text'
      );

    if (!rawText && !req.file) {
      const err = new Error(
        'Either text/rawText or an audio/document file is required'
      );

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

      customerId:
        req.body.customerId ||
        req.body.customer_id ||
        '',

      customerPhone:
        req.body.customerPhone ||
        req.body.customer_phone ||
        ''
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// =====================================
// HUMAN APPROVAL / REJECTION
// =====================================

router.post('/:orderId/approval', async (req, res, next) => {
  try {
    const action = (req.body.action || '').toUpperCase();

    const reviewerNote =
      req.body.reviewerNote ||
      req.body.reviewer_note ||
      '';

    const result = await resolveHumanApproval(
      req.params.orderId,
      action,
      reviewerNote
    );

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// =====================================
// GET SINGLE ORDER + AUDIT TRAIL
// =====================================

router.get('/:orderId', async (req, res, next) => {
  try {
    const order = await Order.findOne({
      order_id: req.params.orderId
    });

    if (!order) {
      const err = new Error('Order not found');
      err.statusCode = 404;
      throw err;
    }

    const auditTrail = await AuditLog.find({
      order_id: req.params.orderId
    }).sort({ createdAt: 1 });

    res.json({
      order,
      audit_trail: auditTrail
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
