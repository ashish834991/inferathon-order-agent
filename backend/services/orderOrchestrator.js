
const mongoose = require("mongoose");

const Order = require("../models/Order");
const AuditLog = require("../models/AuditLog");
const Product = require("../models/Product");
const Customer = require("../models/Customer");

const {
  extractAndMatchOrder,
} = require("./sieService");

const {
  evaluateOrderRules,
} = require("./ruleEngine");

// --------------------------------------------------
// Helpers
// --------------------------------------------------

const createOrderId = () => {
  return `ORD-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
};

const normalizeUnit = (unit) => {
  return String(unit || "")
    .trim()
    .toLowerCase();
};

const getCustomerId = (customer) => {
  if (!customer) return null;

  if (customer._id) return customer._id;

  return customer;
};

const getErrorMessage = (error) => {
  return error?.message || "Unknown error";
};

const writeAuditLog = async (
  action,
  orderId,
  details = {},
  session = null
) => {
  const auditData = {
    action,
    order_id: orderId,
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

  // Never select the first customer as a fallback.
  return null;
};

// --------------------------------------------------
// Refresh product and customer information
// --------------------------------------------------

const refreshOrderData = async (
  items,
  customer,
  session
) => {
  const refreshedItems = [];

  for (const item of items || []) {
    const productId = item.product_id;

    let product = null;

    if (productId) {
      product = await Product.findById(productId).session(session);
    }

    if (!product && item.sku_code) {
      product = await Product.findOne({
        sku_code: item.sku_code,
      }).session(session);
    }

    if (!product) {
      refreshedItems.push({
        ...item.toObject?.() || item,
        product_id: null,
        stock_available: 0,
        confidence: 0,
      });

      continue;
    }

    refreshedItems.push({
      ...item.toObject?.() || item,
      product_id: product._id,
      sku_code: product.sku_code,
      product_name: product.name,
      unit_price: product.price,
      matched_unit: product.unit,
      stock_available: product.stock_qty,
    });
  }

  let refreshedCustomer = null;

  if (customer) {
    refreshedCustomer = await Customer.findById(
      getCustomerId(customer)
    ).session(session);
  }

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
    const requestedUnit = normalizeUnit(item.requested_unit);
    const matchedUnit = normalizeUnit(item.matched_unit);

    if (
      requestedUnit &&
      matchedUnit &&
      requestedUnit !== matchedUnit
    ) {
      updatedFlags.push({
        severity: "BLOCK",
        code: "UNIT_MISMATCH",
        message: `Unit mismatch for ${item.product_name || "product"}. Requested: ${requestedUnit}, available unit: ${matchedUnit}.`,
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
    throw new Error("Customer verification is required.");
  }

  // Recheck customer credit limit inside transaction.
  const updatedCustomer = await Customer.findOneAndUpdate(
    {
      _id: customer._id,
      $expr: {
        $lte: [
          {
            $add: [
              "$current_due",
              totalAmount,
            ],
          },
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

  // Deduct stock atomically.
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
        stock_qty: {
          $gte: quantity,
        },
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
}) => {
  return {
    order_id: orderId,

    customer: customer?._id || null,
    customer_id: customer?.customer_id || null,
    customer_name: customer?.name || null,

    input_type: inputType || "text",
    raw_input: rawInput,

    detected_language:
      extracted?.detected_language || "en",

    items,

    total_amount: ruleResult?.totalAmount || 0,

    credit_snapshot: customer
      ? {
          credit_limit: customer.credit_limit,
          current_due: customer.current_due,
        }
      : {},

    flags: ruleResult?.flags || [],

    decision: ruleResult?.decision || "HOLD",
    status: ruleResult?.status || "HOLD",

    requires_human_approval:
      ruleResult?.status !== "APPROVED",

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
    text ||
    audioTranscript ||
    extractedText ||
    "";

  if (!rawInput.trim()) {
    throw new Error("Order input is empty.");
  }

  await writeAuditLog(
    "ORDER_RECEIVED",
    orderId,
    {
      inputType,
      rawInput,
    }
  );

  // Extract products and customer information.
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

  // If customer could not be verified, do not use another customer.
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

      if (
        flags.some((flag) => flag.severity === "BLOCK")
      ) {
        ruleResult = {
          ...ruleResult,
          flags,
          decision: "HOLD",
          status: "HOLD",
        };
      } else {
        ruleResult.flags = flags;
      }

      // Inventory and credit are committed only for approved orders.
      if (ruleResult.status === "APPROVED") {
        if (!customer) {
          throw new Error(
            "Cannot approve an order without a verified customer."
          );
        }

        const updatedCustomer =
          await commitInventoryAndCredit(
            items,
            customer,
            ruleResult.totalAmount,
            session
          );

        // Store updated customer credit snapshot.
        ruleResult = {
          ...ruleResult,
          customer: updatedCustomer,
        };
      }

      const orderPayload = buildOrderPayload({
        orderId,
        inputType,
        rawInput,
        extracted,
        items,
        customer: ruleResult.customer || customer,
        ruleResult,
      });

      orderPayload.attachment_meta = attachmentMeta || {};

      const [order] = await Order.create(
        [orderPayload],
        { session }
      );

      await writeAuditLog(
        "ORDER_PROCESSED",
        orderId,
        {
          status: order.status,
          decision: order.decision,
          totalAmount: order.total_amount,
        },
        session
      );

      createdOrder = order;
    });

    return createdOrder;
  } catch (error) {
    await writeAuditLog(
      "ORDER_PROCESSING_FAILED",
      orderId,
      {
        error: getErrorMessage(error),
      }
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

      // Only pending orders can be approved or rejected.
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
          {
            reviewer,
            reviewerNote,
          },
          session
        );

        updatedOrder = order;
        return;
      }

      // Refresh stock and customer before approval.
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

      if (
        flags.some((flag) => flag.severity === "BLOCK") ||
        ruleResult.status === "HOLD" ||
        ruleResult.status === "REJECTED" ||
        ruleResult.status === "NEEDS_CLARIFICATION"
      ) {
        throw new Error(
          "Order has blocking issues. Resolve them before approval."
        );
      }

      await commitInventoryAndCredit(
        items,
        customer,
        ruleResult.totalAmount,
        session
      );

      order.items = items;
      order.total_amount = ruleResult.totalAmount;
      order.credit_snapshot = {
        credit_limit: customer.credit_limit,
        current_due: customer.current_due + ruleResult.totalAmount,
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
          totalAmount: ruleResult.totalAmount,
        },
        session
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
