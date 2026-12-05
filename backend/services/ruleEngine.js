
function evaluateOrderRules({ customer, items = [] }) {
  const threshold = Number(
    process.env.MATCH_CONFIDENCE_THRESHOLD || 0.75
  );

  const autoApproveMax = Number(
    process.env.AUTO_APPROVE_MAX_AMOUNT || 10000
  );

  const flags = [];
  let totalAmount = 0;

  // 1. Customer validation
  if (!customer) {
    flags.push({
      code: "UNKNOWN_CUSTOMER",
      severity: "BLOCK",
      message: "Customer identity could not be verified."
    });
  }

  // 2. Empty order validation
  if (!items.length) {
    flags.push({
      code: "EMPTY_ITEMS",
      severity: "BLOCK",
      message: "No order items extracted."
    });
  }

  // 3. Product and quantity validation
  for (const item of items) {
    const qty = Number(item.requested_qty);
    const price = Number(item.unit_price);
    const stock = Number(item.stock_available);
    const confidence = Number(item.confidence);

    if (
      !Number.isFinite(qty) ||
      qty <= 0 ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      flags.push({
        code: "INVALID_ORDER_ITEM",
        severity: "BLOCK",
        message: `Invalid quantity or price for ${item.raw_segment || item.sku_code || "unknown item"}`
      });

      continue;
    }

    totalAmount += qty * price;

    // Product matching validation
    if (
      !item.product_id ||
      !Number.isFinite(confidence) ||
      confidence < threshold
    ) {
      flags.push({
        code: "LOW_MATCH_CONFIDENCE",
        severity: "WARN",
        message: `Product needs verification: ${item.raw_segment || item.sku_code || "unknown item"}`
      });
    }

    // Stock validation
    if (
      item.product_id &&
      (!Number.isFinite(stock) || qty > stock)
    ) {
      flags.push({
        code: "INSUFFICIENT_STOCK",
        severity: "BLOCK",
        message: `Insufficient stock for ${item.sku_code || item.product_name || "product"}`
      });
    }
  }

  totalAmount = Number(totalAmount.toFixed(2));

  // 4. Credit validation
  const creditLimit = customer
    ? Number(customer.credit_limit)
    : null;

  const currentDue = customer
    ? Number(customer.current_due)
    : null;

  let availableCredit = null;
  let projectedDue = null;

  if (customer) {
    if (
      !Number.isFinite(creditLimit) ||
      !Number.isFinite(currentDue) ||
      creditLimit < 0 ||
      currentDue < 0
    ) {
      flags.push({
        code: "INVALID_CREDIT_DATA",
        severity: "BLOCK",
        message: "Customer credit information is invalid."
      });
    } else {
      availableCredit = Number(
        (creditLimit - currentDue).toFixed(2)
      );

      projectedDue = Number(
        (currentDue + totalAmount).toFixed(2)
      );

      if (projectedDue > creditLimit) {
        flags.push({
          code: "CREDIT_LIMIT_EXCEEDED",
          severity: "BLOCK",
          message: `Projected due ₹${projectedDue} exceeds credit limit ₹${creditLimit}`
        });
      }
    }
  }

  // 5. High-value order validation
  if (totalAmount > autoApproveMax) {
    flags.push({
      code: "HIGH_VALUE_ORDER",
      severity: "WARN",
      message: `Order total ₹${totalAmount} requires human approval.`
    });
  }

  // 6. Decision priority
  const hasBlock = flags.some(
    (flag) => flag.severity === "BLOCK"
  );

  const hasWarn = flags.some(
    (flag) => flag.severity === "WARN"
  );

  const needsClarification = flags.some(
    (flag) => flag.code === "LOW_MATCH_CONFIDENCE"
  );

  let decision = "AUTO_APPROVED";
  let status = "APPROVED";
  let requiresHumanApproval = false;

  // Highest priority: safety blocks
  if (hasBlock) {
    decision = "HOLD_FOR_REVIEW";
    status = "HOLD";
    requiresHumanApproval = true;
  }

  // Second priority: unclear product matching
  else if (needsClarification) {
    decision = "NEEDS_CLARIFICATION";
    status = "NEEDS_CLARIFICATION";
    requiresHumanApproval = false;
  }

  // Third priority: human approval warnings
  else if (hasWarn) {
    decision = "NEEDS_HUMAN_APPROVAL";
    status = "PENDING_APPROVAL";
    requiresHumanApproval = true;
  }

  return {
    total_amount: totalAmount,

    credit_summary: {
      credit_limit: creditLimit,
      current_due: currentDue,
      available_credit: availableCredit,
      projected_due: projectedDue
    },

    flags,
    decision,
    status,
    requires_human_approval: requiresHumanApproval
  };
}

module.exports = {
  evaluateOrderRules
};
