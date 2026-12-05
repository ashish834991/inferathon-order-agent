
const mongoose = require('mongoose');

const Order = require('../models/Order');
const AuditLog = require('../models/AuditLog');
const Product = require('../models/Product');
const Customer = require('../models/Customer');

const { extractAndMatchOrder } = require('./sieService');
const { evaluateOrderRules } = require('./ruleEngine');

// Generate unique order ID
function generateOrderId() {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(100 + Math.random() * 900);
  return `ORD-${stamp}-${rand}`;
}

// Standard error helper
function createError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Audit logging
async function logAudit(
  orderId,
  step,
  capabilityUsed,
  status,
  details = {},
  session = null
) {
  const data = {
    order_id: orderId,
    step,
    capability_used: capabilityUsed,
    status,
    details
  };

  if (session) {
    const result = await AuditLog.create([data], { session });
    return result[0];
  }

  return AuditLog.create(data);
}

// Normalize units for safe inventory updates
function normalizeUnit(unit = '') {
  const value = String(unit).toLowerCase().trim();

  const aliases = {
    boxes: 'box',
    peti: 'box',
    carton: 'box',
    ctn: 'box',

    packs: 'pack',
    packet: 'pack',
    packets: 'pack',
    pkt: 'pack',

    kgs: 'kg',
    kilogram: 'kg',
    kilograms: 'kg',

    litre: 'ltr',
    liter: 'ltr',
    liters: 'ltr',
    litres: 'ltr',

    pcs: 'unit',
    pc: 'unit',
    pieces: 'unit',
    units: 'unit'
  };

  return aliases[value] || value;
}

// Verify requested quantity and unit
function validateOrderItem(item) {
  const quantity = Number(item.requested_qty);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw createError(
      `Invalid quantity for ${item.product_name}`
    );
  }

  const requestedUnit = normalizeUnit(item.requested_unit);
  const matchedUnit = normalizeUnit(item.matched_unit);

  if (
    requestedUnit &&
    matchedUnit &&
    requestedUnit !== matchedUnit
  ) {
    throw createError(
      `Unit mismatch for ${item.product_name}: requested ${requestedUnit}, catalog unit ${matchedUnit}`
    );
  }
}

// Verify customer identity explicitly
function isCustomerIdentified(
  customer,
  rawText,
  customerId,
  customerPhone
) {
  if (!customer) return false;

  if (customerId || customerPhone) return true;

  const text = String(rawText || '').toLowerCase();

  return (
    text.includes(String(customer.customer_id || '').toLowerCase()) ||
    text.includes(String(customer.name || '').toLowerCase()) ||
    text.includes(String(customer.phone || '').toLowerCase())
  );
}

// Refresh latest customer and product information
async function refreshOrderData(
  items,
  customer,
  session = null
) {
  const freshItems = [];

  for (const item of items || []) {
    const updated = { ...item };

    if (item.product_id) {
      let query = Product.findById(item.product_id);

      if (session) query = query.session(session);

      const product = await query;

      if (product) {
        updated.product_id = product._id;
        updated.sku_code = product.sku_code;
        updated.product_name = product.name;
        updated.unit_price = Number(product.price);
        updated.matched_unit = product.unit;
        updated.stock_available = Number(product.stock_qty);
        updated.line_total = Number(
          (
            Number(updated.requested_qty) *
            Number(product.price)
          ).toFixed(2)
        );
      } else {
        updated.product_id = null;
        updated.sku_code = null;
        updated.confidence = 0;
        updated.stock_available = 0;
      }
    }

    freshItems.push(updated);
  }

  let freshCustomer = null;

  if (customer?._id) {
    let query = Customer.findById(customer._id);

    if (session) query = query.session(session);

    freshCustomer = await query;
  }

  return {
    items: freshItems,
    customer: freshCustomer
  };
}

// Additional unit safety checks
function addUnitValidationFlags(ruleResult, items) {
  for (const item of items) {
    if (!item.product_id) continue;

    const requested = normalizeUnit(item.requested_unit);
    const matched = normalizeUnit(item.matched_unit);

    if (requested && matched && requested !== matched) {
      ruleResult.flags.push({
        code: 'UNIT_MISMATCH',
        severity: 'BLOCK',
        message: `Unit mismatch for ${item.product_name}`
      });
    }
  }

  return ruleResult;
}

// Atomic inventory deduction and customer credit update
async function commitInventoryAndCredit(
  items,
  customerId,
  totalAmount,
  session
) {
  if (!customerId) {
    throw createError('Verified customer is required');
  }

  // Validate all items before changing inventory
  for (const item of items) {
    if (!item.product_id) {
      throw createError(
        `Unmatched product: ${item.product_name}`
      );
    }

    validateOrderItem(item);
  }

  // Atomically deduct stock
  for (const item of items) {
    const quantity = Number(item.requested_qty);

    const updatedProduct = await Product.findOneAndUpdate(
      {
        _id: item.product_id,
        stock_qty: { $gte: quantity }
      },
      {
        $inc: { stock_qty: -quantity }
      },
      {
        new: true,
        session,
        runValidators: true
      }
    );

    if (!updatedProduct) {
      throw createError(
        `Insufficient stock or product unavailable: ${item.product_name}`,
        409
      );
    }
  }

  // Fetch latest customer credit information
  const customer = await Customer.findById(customerId).session(session);

  if (!customer) {
    throw createError('Customer not found', 404);
  }

  const currentDue = Number(customer.current_due);
  const creditLimit = Number(customer.credit_limit);

  if (
    !Number.isFinite(currentDue) ||
    !Number.isFinite(creditLimit) ||
    currentDue < 0 ||
    creditLimit < 0
  ) {
    throw createError('Invalid customer credit information');
  }

  // Atomic credit limit protection
  const updatedCustomer = await Customer.updateOne(
    {
      _id: customerId,
      current_due: currentDue,
      credit_limit: creditLimit,
      $expr: {
        $lte: [
          { $add: ['$current_due', totalAmount] },
          '$credit_limit'
        ]
      }
    },
    {
      $inc: { current_due: totalAmount }
    },
    { session }
  );

  if (updatedCustomer.modifiedCount !== 1) {
    throw createError(
      'Credit limit exceeded or customer credit changed. Please review again.',
      409
    );
  }

  return true;
}

// Build common order payload
function buildOrderPayload({
  orderId,
  inputType,
  combinedText,
  fileMeta,
  customer,
  sieResult,
  ruleResult
}) {
  return {
    order_id: orderId,
    customer: customer?._id || null,
    customer_id: customer?.customer_id || 'UNKNOWN',
    customer_name: customer?.name || 'Unknown Retailer',

    input_type: inputType,
    raw_input: combinedText,
    attachment_meta: fileMeta || null,

    detected_language: sieResult.detected_language,
    items: sieResult.items,

    total_amount: ruleResult.total_amount,
    credit_snapshot: ruleResult.credit_summary,
    flags: ruleResult.flags,

    decision: ruleResult.decision,
    status: ruleResult.status,
    requires_human_approval:
      ruleResult.requires_human_approval
  };
}

// Process incoming order
async function processIncomingOrder({
  inputType = 'text',
  rawText = '',
  fileMeta = null,
  customerId = '',
  customerPhone = ''
}) {
  const orderId = generateOrderId();

  const combinedText = [
    rawText,
    fileMeta?.transcript
      ? `Audio Transcript: ${fileMeta.transcript}`
      : '',
    fileMeta?.extractedText
      ? `Document Text: ${fileMeta.extractedText}`
      : ''
  ]
    .filter(Boolean)
    .join('\n');

  await logAudit(
    orderId,
    'INPUT_INGESTION',
    'INGEST',
    'INFO',
    {
      input_type: inputType,
      has_file: Boolean(fileMeta),
      text_preview: combinedText.slice(0, 160)
    }
  );

  // SIE extraction and product matching
  const sieResult = await extractAndMatchOrder({
    rawText: combinedText,
    customerId,
    customerPhone
  });

  // Do not trust automatic fallback customer selection
  let customer = sieResult.customer;

  if (
    !isCustomerIdentified(
      customer,
      combinedText,
      customerId,
      customerPhone
    )
  ) {
    customer = null;
  }

  // Refresh catalog and credit information
  const refreshed = await refreshOrderData(
    sieResult.items,
    customer
  );

  sieResult.items = refreshed.items;
  customer = refreshed.customer;

  await logAudit(
    orderId,
    'SEMANTIC_EXTRACTION_AND_MATCH',
    'SUPERLINKED_SIE',
    'INFO',
    {
      provider: sieResult.sie_provider,
      detected_language: sieResult.detected_language,
      customer_id: customer?.customer_id || null,
      items_count: sieResult.items.length
    }
  );

  // Business rule evaluation
  let ruleResult = evaluateOrderRules({
    customer,
    items: sieResult.items
  });

  ruleResult = addUnitValidationFlags(
    ruleResult,
    sieResult.items
  );

  // Recalculate decision after unit validation
  if (
    ruleResult.flags.some(
      flag => flag.severity === 'BLOCK'
    )
  ) {
    ruleResult.status = 'HOLD';
    ruleResult.decision = 'HOLD_FOR_REVIEW';
    ruleResult.requires_human_approval = true;
  }

  await logAudit(
    orderId,
    'RULE_AND_CREDIT_EVALUATION',
    'RULE_ENGINE',
    ruleResult.status === 'HOLD'
      ? 'BLOCK'
      : ruleResult.requires_human_approval
        ? 'WARN'
        : 'PASS',
    {
      decision: ruleResult.decision,
      total_amount: ruleResult.total_amount,
      flags: ruleResult.flags
    }
  );

  const payload = buildOrderPayload({
    orderId,
    inputType,
    combinedText,
    fileMeta,
    customer,
    sieResult,
    ruleResult
  });

  // Auto-approved orders must commit everything atomically
  if (ruleResult.status === 'APPROVED') {
    const session = await mongoose.startSession();

    let orderDoc;

    try {
      await session.withTransaction(async () => {
        await commitInventoryAndCredit(
          sieResult.items,
          customer._id,
          ruleResult.total_amount,
          session
        );

        const created = await Order.create(
          [payload],
          { session }
        );

        orderDoc = created[0];

        await logAudit(
          orderId,
          'AUTO_COMMIT_INVENTORY_AND_CREDIT',
          'EXECUTION',
          'PASS',
          {
            committed_amount: ruleResult.total_amount
          },
          session
        );
      });
    } finally {
      await session.endSession();
    }

    const auditTrail = await AuditLog.find({
      order_id: orderId
    }).sort({ createdAt: 1 });

    return {
      order: orderDoc,
      audit_trail: auditTrail
    };
  }

  // HOLD / CLARIFICATION / HUMAN APPROVAL
  // No stock or credit changes happen here.
  const orderDoc = await Order.create(payload);

  await logAudit(
    orderId,
    'ORDER_WAITING_FOR_REVIEW',
    'HUMAN_IN_LOOP',
    'WARN',
    {
      status: ruleResult.status,
      decision: ruleResult.decision
    }
  );

  const auditTrail = await AuditLog.find({
    order_id: orderId
  }).sort({ createdAt: 1 });

  return {
    order: orderDoc,
    audit_trail: auditTrail
  };
}

// Resolve human approval
async function resolveHumanApproval(
  orderId,
  action,
  reviewerNote = ''
) {
  if (!['APPROVE', 'REJECT'].includes(action)) {
    throw createError(
      'Action must be APPROVE or REJECT'
    );
  }

  if (action === 'REJECT') {
    const order = await Order.findOneAndUpdate(
      {
        order_id: orderId,
        status: {
          $in: [
            'PENDING_APPROVAL',
            'HOLD',
            'NEEDS_CLARIFICATION'
          ]
        }
      },
      {
        $set: {
          status: 'REJECTED',
          decision: 'HUMAN_REJECTED',
          requires_human_approval: false,
          reviewer_note: reviewerNote,
          reviewed_at: new Date()
        },
        $push: {
          approval_history: {
            action: 'REJECT',
            reviewer: 'HUMAN_REVIEWER',
            note: reviewerNote,
            timestamp: new Date()
          }
        }
      },
      { new: true }
    );

    if (!order) {
      throw createError(
        'Order not found or already finalized',
        409
      );
    }

    await logAudit(
      orderId,
      'HUMAN_APPROVAL_GATE',
      'HUMAN_IN_LOOP',
      'BLOCK',
      {
        action,
        reviewer_note: reviewerNote
      }
    );

    const auditTrail = await AuditLog.find({
      order_id: orderId
    }).sort({ createdAt: 1 });

    return {
      order,
      audit_trail: auditTrail
    };
  }

  // Only PENDING_APPROVAL orders can be approved.
  const session = await mongoose.startSession();

  let approvedOrder;

  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne({
        order_id: orderId,
        status: 'PENDING_APPROVAL'
      }).session(session);

      if (!order) {
        throw createError(
          'Order is not eligible for approval. HOLD and clarification orders must be resolved first.',
          409
        );
      }

      // Recheck current stock and customer credit
      const refreshed = await refreshOrderData(
        order.items,
        order.customer,
        session
      );

      const freshCustomer = refreshed.customer;
      const freshItems = refreshed.items;

      let rules = evaluateOrderRules({
        customer: freshCustomer,
        items: freshItems
      });

      rules = addUnitValidationFlags(rules, freshItems);

      // Never override safety blocks
      const hardBlock = rules.flags.some(
        flag => flag.severity === 'BLOCK'
      );

      const clarificationRequired = rules.flags.some(
        flag => flag.code === 'LOW_MATCH_CONFIDENCE'
      );

      if (hardBlock || clarificationRequired) {
        throw createError(
          'Approval blocked. Current stock, credit or product matching requires correction.',
          409
        );
      }

      if (!freshCustomer) {
        throw createError(
          'Verified customer is required',
          409
        );
      }

      // Commit stock and credit inside the same transaction
      await commitInventoryAndCredit(
        freshItems,
        freshCustomer._id,
        rules.total_amount,
        session
      );

      order.items = freshItems;
      order.total_amount = rules.total_amount;
      order.credit_snapshot = rules.credit_summary;
      order.flags = rules.flags;

      order.status = 'APPROVED';
      order.decision = 'HUMAN_APPROVED';
      order.requires_human_approval = false;

      order.reviewer_note = reviewerNote;
      order.reviewed_at = new Date();

      order.approval_history.push({
        action: 'APPROVE',
        reviewer: 'HUMAN_REVIEWER',
        note: reviewerNote,
        timestamp: new Date()
      });

      await order.save({ session });

      await logAudit(
        orderId,
        'HUMAN_APPROVAL_GATE',
        'HUMAN_IN_LOOP',
        'PASS',
        {
          action: 'APPROVE',
          reviewer_note: reviewerNote,
          committed_amount: rules.total_amount
        },
        session
      );
    });

    approvedOrder = await Order.findOne({
      order_id: orderId
    });
  } finally {
    await session.endSession();
  }

  const auditTrail = await AuditLog.find({
    order_id: orderId
  }).sort({ createdAt: 1 });

  return {
    order: approvedOrder,
    audit_trail: auditTrail
  };
}

module.exports = {
  processIncomingOrder,
  resolveHumanApproval
};
