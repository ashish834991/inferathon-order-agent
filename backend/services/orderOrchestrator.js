const Order = require('../models/Order');
const AuditLog = require('../models/AuditLog');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const { extractAndMatchOrder } = require('./sieService');
const { evaluateOrderRules } = require('./ruleEngine');

function generateOrderId() {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(100 + Math.random() * 900);
  return `ORD-${stamp}-${rand}`;
}

async function logAudit(orderId, step, capabilityUsed, status, details = {}) {
  return AuditLog.create({
    order_id: orderId,
    step,
    capability_used: capabilityUsed,
    status,
    details
  });
}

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
    fileMeta?.transcript ? `Audio Transcript: ${fileMeta.transcript}` : '',
    fileMeta?.extractedText ? `Document Text: ${fileMeta.extractedText}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  await logAudit(orderId, 'INPUT_INGESTION', 'INGEST', 'INFO', {
    input_type: inputType,
    has_file: Boolean(fileMeta),
    text_preview: combinedText.slice(0, 160)
  });

  const sieResult = await extractAndMatchOrder({
    rawText: combinedText,
    customerId,
    customerPhone
  });

  await logAudit(orderId, 'SEMANTIC_EXTRACTION_AND_MATCH', 'SIE', 'INFO', {
    provider: sieResult.sie_provider,
    detected_language: sieResult.detected_language,
    customer_id: sieResult.customer?.customer_id || null,
    items_count: sieResult.items.length
  });

  const ruleResult = evaluateOrderRules({
    customer: sieResult.customer,
    items: sieResult.items
  });

  await logAudit(
    orderId,
    'RULE_AND_CREDIT_EVALUATION',
    'RULE_ENGINE',
    ruleResult.status === 'REJECTED' ? 'BLOCK' : ruleResult.requires_human_approval ? 'WARN' : 'PASS',
    {
      decision: ruleResult.decision,
      total_amount: ruleResult.total_amount,
      flags: ruleResult.flags
    }
  );

  if (ruleResult.status === 'APPROVED') {
    for (const item of sieResult.items) {
      if (item.product_id) {
        await Product.findByIdAndUpdate(item.product_id, {
          $inc: { stock_qty: -Number(item.requested_qty || 0) }
        });
      }
    }
    if (sieResult.customer?._id) {
      await Customer.findByIdAndUpdate(sieResult.customer._id, {
        $inc: { current_due: ruleResult.total_amount }
      });
    }
    await logAudit(orderId, 'AUTO_COMMIT_INVENTORY_AND_CREDIT', 'EXECUTION', 'PASS', {
      committed_amount: ruleResult.total_amount
    });
  }

  const orderDoc = await Order.create({
    order_id: orderId,
    customer: sieResult.customer?._id || null,
    customer_id: sieResult.customer?.customer_id || 'UNKNOWN',
    customer_name: sieResult.customer?.name || 'Unknown Retailer',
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
    requires_human_approval: ruleResult.requires_human_approval
  });

  const auditTrail = await AuditLog.find({ order_id: orderId }).sort({ createdAt: 1 });

  return {
    order: orderDoc,
    audit_trail: auditTrail
  };
}

async function resolveHumanApproval(orderId, action, reviewerNote = '') {
  const order = await Order.findOne({ order_id: orderId });
  if (!order) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }

  if (!['APPROVE', 'REJECT'].includes(action)) {
    const err = new Error('Action must be APPROVE or REJECT');
    err.statusCode = 400;
    throw err;
  }

  if (action === 'APPROVE') {
    if (order.status !== 'APPROVED') {
      for (const item of order.items || []) {
        if (item.product_id) {
          await Product.findByIdAndUpdate(item.product_id, {
            $inc: { stock_qty: -Number(item.requested_qty || 0) }
          });
        }
      }
      if (order.customer) {
        await Customer.findByIdAndUpdate(order.customer, {
          $inc: { current_due: Number(order.total_amount || 0) }
        });
      }
    }
    order.status = 'APPROVED';
    order.decision = 'HUMAN_APPROVED';
    order.requires_human_approval = false;
  } else {
    order.status = 'REJECTED';
    order.decision = 'HUMAN_REJECTED';
    order.requires_human_approval = false;
  }

  order.reviewer_note = reviewerNote;
  order.reviewed_at = new Date();
  await order.save();

  await logAudit(orderId, 'HUMAN_APPROVAL_GATE', 'HUMAN_IN_LOOP', action === 'APPROVE' ? 'PASS' : 'BLOCK', {
    action,
    reviewer_note: reviewerNote
  });

  const auditTrail = await AuditLog.find({ order_id: orderId }).sort({ createdAt: 1 });
  return { order, audit_trail: auditTrail };
}

module.exports = {
  processIncomingOrder,
  resolveHumanApproval
};
