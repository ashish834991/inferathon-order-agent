const mongoose = require('mongoose');
const Order = require('../models/Order');
const AuditLog = require('../models/AuditLog');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const { extractAndMatchOrder } = require('./sieService');
const { evaluateOrderRules } = require('./ruleEngine');
const { extractTextFromAudio, extractTextFromDocument } = require('./multimodalService');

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

async function resolveFilePayload(inputType, fileMeta) {
  if (!fileMeta) return { transcript: '', extractedText: '' };

  const filePath = fileMeta.path || fileMeta.filePath;
  const mimeType = fileMeta.mimetype || fileMeta.mimeType;

  let transcript = fileMeta.transcript || '';
  let extractedText = fileMeta.extractedText || '';

  if (filePath) {
    if (inputType === 'audio' || mimeType?.startsWith('audio/')) {
      transcript = await extractTextFromAudio(filePath, mimeType, transcript);
    } else {
      extractedText = await extractTextFromDocument(filePath, mimeType, extractedText);
    }
  }

  return { transcript, extractedText };
}

async function processIncomingOrder({
  inputType = 'text',
  rawText = '',
  fileMeta = null,
  customerId = '',
  customerPhone = ''
}) {
  const orderId = generateOrderId();
  const { transcript, extractedText } = await resolveFilePayload(inputType, fileMeta);

  const enrichedFileMeta = fileMeta
    ? {
        ...fileMeta,
        ...(transcript ? { transcript } : {}),
        ...(extractedText ? { extractedText } : {})
      }
    : null;

  const combinedText = [
    rawText,
    transcript ? `Audio Transcript: ${transcript}` : '',
    extractedText ? `Document Text: ${extractedText}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  await logAudit(orderId, 'INPUT_INGESTION', 'INGEST', 'INFO', {
    input_type: inputType,
    has_file: Boolean(enrichedFileMeta),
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
    attachment_meta: enrichedFileMeta,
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

async function applyApprovalMutations(order, session = null) {
  const opts = session ? { session } : {};
  if (order.status !== 'APPROVED') {
    for (const item of order.items || []) {
      if (item.product_id) {
        await Product.findByIdAndUpdate(
          item.product_id,
          { $inc: { stock_qty: -Number(item.requested_qty || 0) } },
          opts
        );
      }
    }
    if (order.customer) {
      await Customer.findByIdAndUpdate(
        order.customer,
        { $inc: { current_due: Number(order.total_amount || 0) } },
        opts
      );
    }
  }
  order.status = 'APPROVED';
  order.decision = 'HUMAN_APPROVED';
  order.requires_human_approval = false;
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

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const txOrder = await Order.findOne({ order_id: orderId }).session(session);
      if (action === 'APPROVE') {
        await applyApprovalMutations(txOrder, session);
      } else {
        txOrder.status = 'REJECTED';
        txOrder.decision = 'HUMAN_REJECTED';
        txOrder.requires_human_approval = false;
      }
      txOrder.reviewer_note = reviewerNote;
      txOrder.reviewed_at = new Date();
      await txOrder.save({ session });
    });
  } catch (txErr) {
    const isTxnUnsupported =
      txErr.codeName === 'IllegalOperation' ||
      /Transaction numbers are only allowed on a replica set member or mongos/i.test(txErr.message || '');

    if (!isTxnUnsupported) {
      throw txErr;
    }

    if (action === 'APPROVE') {
      await applyApprovalMutations(order, null);
    } else {
      order.status = 'REJECTED';
      order.decision = 'HUMAN_REJECTED';
      order.requires_human_approval = false;
    }
    order.reviewer_note = reviewerNote;
    order.reviewed_at = new Date();
    await order.save();
  } finally {
    await session.endSession();
  }

  const updatedOrder = await Order.findOne({ order_id: orderId });

  await logAudit(orderId, 'HUMAN_APPROVAL_GATE', 'HUMAN_IN_LOOP', action === 'APPROVE' ? 'PASS' : 'BLOCK', {
    action,
    reviewer_note: reviewerNote
  });

  const auditTrail = await AuditLog.find({ order_id: orderId }).sort({ createdAt: 1 });
  return { order: updatedOrder, audit_trail: auditTrail };
}

module.exports = {
  processIncomingOrder,
  resolveHumanApproval
};
