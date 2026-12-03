function evaluateOrderRules({ customer, items }) {
  const threshold = Number(process.env.MATCH_CONFIDENCE_THRESHOLD || 0.75);
  const autoApproveMax = Number(process.env.AUTO_APPROVE_MAX_AMOUNT || 10000);

  const flags = [];
  let totalAmount = 0;

  for (const item of items) {
    totalAmount += Number(item.line_total || 0);

    if (!item.product_id || item.confidence < threshold) {
      flags.push({
        code: 'LOW_MATCH_CONFIDENCE',
        severity: 'WARN',
        message: `Low match confidence (${item.confidence}) for "${item.raw_segment}"`
      });
    }

    if (item.product_id && item.requested_qty > item.stock_available) {
      flags.push({
        code: 'INSUFFICIENT_STOCK',
        severity: 'WARN',
        message: `Requested ${item.requested_qty} ${item.matched_unit} of ${item.sku_code}, but only ${item.stock_available} in stock`
      });
    }
  }

  totalAmount = Number(totalAmount.toFixed(2));

  const creditLimit = Number(customer?.credit_limit ?? 50000);
  const currentDue = Number(customer?.current_due ?? 0);
  const projectedDue = Number((currentDue + totalAmount).toFixed(2));
  const availableCredit = Number((creditLimit - currentDue).toFixed(2));

  if (projectedDue > creditLimit) {
    flags.push({
      code: 'CREDIT_LIMIT_EXCEEDED',
      severity: 'BLOCK',
      message: `Projected due ₹${projectedDue} exceeds credit limit ₹${creditLimit} (Available: ₹${availableCredit})`
    });
  }

  if (totalAmount > autoApproveMax) {
    flags.push({
      code: 'HIGH_VALUE_ORDER',
      severity: 'WARN',
      message: `Order total ₹${totalAmount} exceeds auto-approval cap ₹${autoApproveMax}`
    });
  }

  if (items.length === 0) {
    flags.push({
      code: 'EMPTY_ITEMS',
      severity: 'BLOCK',
      message: 'No order items could be extracted from input'
    });
  }

  const hasBlock = flags.some((f) => f.severity === 'BLOCK');
  const hasWarn = flags.some((f) => f.severity === 'WARN');

  let decision = 'AUTO_APPROVED';
  let status = 'APPROVED';
  let requiresHumanApproval = false;

  if (hasBlock) {
    decision = 'REJECTED';
    status = 'REJECTED';
    requiresHumanApproval = false;
  } else if (hasWarn) {
    decision = 'NEEDS_HUMAN_APPROVAL';
    status = 'PENDING_APPROVAL';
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

module.exports = { evaluateOrderRules };
