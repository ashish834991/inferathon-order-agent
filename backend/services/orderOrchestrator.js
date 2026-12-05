
const mongoose = require("mongoose");

const Order = require("../models/Order");
const AuditLog = require("../models/AuditLog");
const Product = require("../models/Product");
const Customer = require("../models/Customer");

const { extractAndMatchOrder } = require("./sieService");
const { evaluateOrderRules } = require("./ruleEngine");

// --------------------------------------------------
// Helpers
// --------------------------------------------------

const createOrderId = () =>
  `ORD-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

const normalizeUnit = (unit) =>
  String(unit || "").trim().toLowerCase();

const getCustomerId = (customer) =>
  customer?._id || customer || null;

const getErrorMessage = (error) =>
  error?.message || "Unknown error";

// --------------------------------------------------
// Audit logging (matches AuditLog.js schema)
// --------------------------------------------------

const writeAuditLog = async (
  step,
  orderId,
  details = {},
  session = null,
  status = "INFO"
) => {
  const auditData = {
    order_id: orderId,
    step,
    capability_used: "SIE",
    status,
    details,
  };

  if (session) {
    await AuditLog.create([auditData], { session });
  } else {
    await AuditLog.create(auditData);
  }
};

// --------------------------------------------------
// Customer verification
// --------------------------------------------------

const verifyCustomer = async ({
  customerId,
  customerPhone,
  customer,
}) => {
  if (customer) {
    return Customer.findById(getCustomerId(customer));
  }

  if (customerId) {
    return Customer.findOne({
      customer_id: String(customerId).trim(),
    });
  }

  if (customerPhone) {
    return Customer.findOne({
      phone: String(customerPhone).trim(),
    });
  }

  return null;
};

// --------------------------------------------------
// Refresh products and customer from database
// --------------------------------------------------

const refreshOrderData = async (items, customer, session) => {
  const refreshedItems = [];

  for (const item of items || []) {
    const itemData = item.toObject
      ? item.toObject()
      : { ...item };

    let product = null;

    if (
      item.product_id &&
      mongoose.isValidObjectId(item.product_id)
    ) {
      product = await Product.findById(
        item.product_id
      ).session(session);
    }

    if (!product && item.sku_code) {
      product = await Product.findOne({
        sku_code: item.sku_code,
      }).session(session);
    }

    if (!product) {
      refreshedItems.push({
        ...itemData,
        product_id: null,
        stock_available: 0,
        confidence: 0,
      });

      continue;
    }

    refreshedItems.push({
      ...itemData,
      product_id: product._id,
      sku_code: product.sku_code,
      product_name: product.name,
      unit_price: product.price,
      matched_unit: product.unit,
      stock_available: product.stock_qty,
    });
  }

  const refreshedCustomer = customer
    ? await Customer.findById(
        getCustomerId(customer)
      ).session(session)
    : null;

  return {
    items: refreshedItems,
    customer: refreshedCustomer,
  };
};

// --------------------------------------------------
// Unit validation
// --------------------------------------------------

const addUnitValidationFlags = (items, flags = []) => {
  const updatedFlags = [...flags];

  for (const item of items || []) {
    const requestedUnit = normalizeUnit(
      item.requested_unit
    );

    const matchedUnit = normalizeUnit(
      item.matched_unit
    );

    if (
      requestedUnit &&
      matchedUnit &&
      requestedUnit !== matchedUnit
    ) {
      updatedFlags.push({
        code: "UNIT_MISMATCH",
        severity: "BLOCK",
        message: `Unit mismatch for ${item.product_name || "product"}. Requested: ${requestedUnit}, available: ${matchedUnit}.`,
      });
    }
  }

  return updatedFlags;
};

// --------------------------------------------------
// Atomic inventory and credit update
// --------------------------------------------------

const commitInventoryAndCredit = async (
  items,
  customer,
  totalAmount,
  session
) => {
  if (!customer) {
    throw new Error("Verified customer is required.");
  }

  if (!Number.isFinite(totalAmount) || totalAmount < 0) {
    throw new Error("Invalid order amount.");
  }

  const updatedCustomer = await Customer.findOneAndUpdate(
    {
      _id: customer._id,
      $expr: {
        $lte: [
          { $add: ["$current_due", totalAmount] },
          "$credit_limit",
        ],
      },
    },
    {
      $inc: {
        current_due: totalAmount,
      },
    },
    {
      new: true,
      session,
    }
  );

  if (!updatedCustomer) {
    throw new Error(
      "Credit limit exceeded or customer record changed."
    );
  }

  for (const item of items || []) {
    const quantity = Number(item.requested_qty);

    if (
      !item.product_id ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      throw new Error("Invalid product or quantity.");
    }

    const updatedProduct = await Product.findOneAndUpdate(
      {
        _id: item.product_id,
        stock_qty: { $gte: quantity },
      },
      {
        $inc: {
          stock_qty: -quantity,
        },
      },
      {
        new: true,
        session,
      }
    );

    if (!updatedProduct) {
      throw new Error(
        `Insufficient stock for ${item.product_name || item.sku_code}.`
      );
    }
  }

  return updatedCustomer;
};

// --------------------------------------------------
// Build order payload
// --------------------------------------------------

const buildOrderPayload = ({
  orderId,
  inputType,
  rawInput,
  extracted,
  items,
  customer,
  ruleResult,
  attachmentMeta,
}) => {
  return {
    order_id: orderId,

    customer: customer?._id || null,
    customer_id: customer?.customer_id || null,
    customer_name: customer?.name || null,

    input_type: inputType,
    raw_input: rawInput,

    attachment_meta: attachmentMeta || {},

    detected_language:
      extracted?.detected_language || "en",

    items,

    total_amount: ruleResult.total_amount || 0,

    credit_snapshot: customer
      ? {
          credit_limit: customer.credit_limit,
          current_due: customer.current_due,
        }
      : {},

    flags: ruleResult.flags || [],

    decision: ruleResult.decision,
    status: ruleResult.status,

    requires_human_approval:
      ruleResult.requires_human_approval,

    approval_history: [],
  };
};

// --------------------------------------------------
// Process incoming order
// --------------------------------------------------

const processIncomingOrder = async ({
  text,
  audioTranscript,
  extractedText,
  inputType = "text",
  customerId,
  customerPhone,
  attachmentMeta,
}) => {
  const orderId = createOrderId();

  const rawInput =
    text || audioTranscript || extractedText || "";

  if (
    typeof rawInput !== "string" ||
    !rawInput.trim()
  ) {
    throw new Error("Order input is empty.");
  }

  await writeAuditLog(
    "ORDER_RECEIVED",
    orderId,
    { inputType, rawInput },
    null,
    "INFO"
  );

  const extracted = await extractAndMatchOrder(
    rawInput,
    {
      customerId,
      customerPhone,
    }
  );

  const identifiedCustomer = await verifyCustomer({
    customerId,
    customerPhone,
    customer: extracted?.customer,
  });

  const session = await mongoose.startSession();

  let createdOrder = null;

  try {
    await session.withTransaction(async () => {
      const refreshed = await refreshOrderData(
        extracted?.items || [],
        identifiedCustomer,
        session
      );

      const items = refreshed.items;
      const customer = refreshed.customer;

      let ruleResult = evaluateOrderRules({
        items,
        customer,
      });

      const flags = addUnitValidationFlags(
        items,
        ruleResult.flags || []
      );

      const hasBlock = flags.some(
        (flag) => flag.severity === "BLOCK"
      );

      if (hasBlock) {
        ruleResult = {
          ...ruleResult,
          flags,
          decision: "HOLD_FOR_REVIEW",
          status: "HOLD",
          requires_human_approval: true,
        };
      } else {
        ruleResult = {
          ...ruleResult,
          flags,
        };
      }

      // Commit inventory and credit only for approved orders.
      let finalCustomer = customer;

      if (ruleResult.status === "APPROVED") {
        finalCustomer = await commitInventoryAndCredit(
          items,
          customer,
          ruleResult.total_amount,
          session
        );
      }

      const orderPayload = buildOrderPayload({
        orderId,
        inputType,
        rawInput,
        extracted,
        items,
        customer: finalCustomer,
        ruleResult,
        attachmentMeta,
      });

      const [order] = await Order.create(
        [orderPayload],
        { session }
      );

      const auditStatus =
        order.status === "APPROVED"
          ? "PASS"
          : order.status === "HOLD" ||
              order.status === "REJECTED"
            ? "BLOCK"
            : "WARN";

      await writeAuditLog(
        "ORDER_PROCESSED",
        orderId,
        {
          status: order.status,
          decision: order.decision,
          totalAmount: order.total_amount,
        },
        session,
        auditStatus
      );

      createdOrder = order;
    });

    return createdOrder;
  } catch (error) {
    await writeAuditLog(
      "ORDER_PROCESSING_FAILED",
      orderId,
      { error: getErrorMessage(error) },
      null,
      "BLOCK"
    );

    throw error;
  } finally {
    await session.endSession();
  }
};

// --------------------------------------------------
// Human approval / rejection
// --------------------------------------------------

const resolveHumanApproval = async ({
  orderId,
  action,
  reviewer,
  reviewerNote = "",
}) => {
  const normalizedAction = String(action || "")
    .trim()
    .toUpperCase();

  if (!["APPROVE", "REJECT"].includes(normalizedAction)) {
    throw new Error("Invalid approval action.");
  }

  const session = await mongoose.startSession();

  let updatedOrder = null;

  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne({
        order_id: orderId,
      }).session(session);

      if (!order) {
        throw new Error("Order not found.");
      }

      if (order.status !== "PENDING_APPROVAL") {
        throw new Error(
          `Order cannot be reviewed in status: ${order.status}`
        );
      }

      if (normalizedAction === "REJECT") {
        order.status = "REJECTED";
        order.decision = "REJECTED";
        order.requires_human_approval = false;
        order.reviewer_note = reviewerNote;
        order.reviewed_at = new Date();

        order.approval_history.push({
          action: "REJECT",
          reviewer: reviewer || "human-reviewer",
          note: reviewerNote,
          timestamp: new Date(),
        });

        await order.save({ session });

        await writeAuditLog(
          "ORDER_REJECTED",
          orderId,
          { reviewer, reviewerNote },
          session,
          "BLOCK"
        );

        updatedOrder = order;
        return;
      }

      const refreshed = await refreshOrderData(
        order.items,
        order.customer,
        session
      );

      const customer = refreshed.customer;
      const items = refreshed.items;

      if (!customer) {
        throw new Error(
          "Verified customer not found. Approval blocked."
        );
      }

      const ruleResult = evaluateOrderRules({
        items,
        customer,
      });

      const flags = addUnitValidationFlags(
        items,
        ruleResult.flags || []
      );

      const hasBlock = flags.some(
        (flag) => flag.severity === "BLOCK"
      );

      if (
        hasBlock ||
        ruleResult.status === "HOLD" ||
        ruleResult.status === "NEEDS_CLARIFICATION"
      ) {
        throw new Error(
          "Order has blocking issues. Resolve them before approval."
        );
      }

      const updatedCustomer = await commitInventoryAndCredit(
        items,
        customer,
        ruleResult.total_amount,
        session
      );

      order.items = items;
      order.total_amount = ruleResult.total_amount;

      order.credit_snapshot = {
        credit_limit: updatedCustomer.credit_limit,
        current_due: updatedCustomer.current_due,
      };

      order.flags = flags;
      order.status = "APPROVED";
      order.decision = "APPROVED";
      order.requires_human_approval = false;
      order.reviewer_note = reviewerNote;
      order.reviewed_at = new Date();

      order.approval_history.push({
        action: "APPROVE",
        reviewer: reviewer || "human-reviewer",
        note: reviewerNote,
        timestamp: new Date(),
      });

      await order.save({ session });

      await writeAuditLog(
        "ORDER_APPROVED",
        orderId,
        {
          reviewer,
          totalAmount: ruleResult.total_amount,
        },
        session,
        "PASS"
      );

      updatedOrder = order;
    });

    return updatedOrder;
  } finally {
    await session.endSession();
  }
};

// --------------------------------------------------
// Exports
// --------------------------------------------------

module.exports = {
  processIncomingOrder,
  resolveHumanApproval,
};
