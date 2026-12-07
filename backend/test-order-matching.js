
require("dotenv").config();

const mongoose = require("mongoose");

const Product = require("./models/Product");
const connectDB = require("./config/db");

const {
  extractAndMatchOrder,
} = require("./services/sieService");

const {
  evaluateOrderRules,
} = require("./services/ruleEngine");

// =====================================
// TEST CONFIGURATION
// =====================================

// Customer ID is passed separately.
// Only product-related text goes to SIE.
const TEST_ORDER = {
  rawText: "5 peti Maggi bhejo",
  customerId: "CUST-01",
  customerPhone: "",
};

// =====================================
// HELPER FUNCTIONS
// =====================================

function printSection(title) {
  console.log(`\n========== ${title} ==========`);
}

function formatValue(value) {
  return value === null || value === undefined
    ? "N/A"
    : value;
}

// =====================================
// MAIN TEST FUNCTION
// =====================================

async function testMatching() {
  try {
    // 1. DATABASE CONNECTION
    printSection("DATABASE CONNECTION");

    await connectDB();

    console.log("MongoDB Connected Successfully");

    // 2. DATABASE PRODUCTS
    printSection("DATABASE PRODUCTS");

    const products = await Product.find(
      {},
      {
        name: 1,
        sku_code: 1,
        aliases: 1,
        unit: 1,
        price: 1,
        stock_qty: 1,
      }
    ).lean();

    console.log("Total Products:", products.length);

    console.table(
      products.map((product) => ({
        SKU: product.sku_code,
        Name: product.name,
        Unit: product.unit,
        Price: product.price,
        Stock: product.stock_qty,
      }))
    );

    if (products.length === 0) {
      throw new Error(
        "No products found. Run POST /api/seed first."
      );
    }

    // 3. SIE PRODUCT MATCHING
    printSection("SIE PRODUCT MATCHING");

    console.log("Product Text:", TEST_ORDER.rawText);
    console.log("Customer ID:", TEST_ORDER.customerId);

    const result = await extractAndMatchOrder({
      rawText: TEST_ORDER.rawText,
      customerId: TEST_ORDER.customerId,
      customerPhone: TEST_ORDER.customerPhone,
    });

    console.log("\nSIE RESULT:");

    console.dir(result, {
      depth: 5,
      colors: true,
    });

    // 4. CUSTOMER VERIFICATION
    printSection("CUSTOMER INFORMATION");

    if (result.customer) {
      console.log(
        "Customer ID:",
        result.customer.customer_id
      );

      console.log(
        "Customer Name:",
        result.customer.name
      );

      console.log(
        "Phone:",
        result.customer.phone
      );

      console.log(
        "Credit Limit:",
        result.customer.credit_limit
      );

      console.log(
        "Current Due:",
        result.customer.current_due
      );
    } else {
      console.log("Customer: NOT IDENTIFIED");
    }

    // 5. PRODUCT MATCH DETAILS
    printSection("MATCHED PRODUCT DETAILS");

    if (!result.items || result.items.length === 0) {
      console.log("No products extracted.");
    } else {
      result.items.forEach((item, index) => {
        console.log(`\nItem ${index + 1}`);

        console.log("Raw Segment:", item.raw_segment);
        console.log("Product:", item.product_name);
        console.log("SKU:", item.sku_code);
        console.log("Quantity:", item.requested_qty);
        console.log("Requested Unit:", item.requested_unit);
        console.log("Matched Unit:", item.matched_unit);
        console.log("Unit Price:", item.unit_price);
        console.log("Line Total:", item.line_total);
        console.log("Stock Available:", item.stock_available);
        console.log("Confidence:", item.confidence);
        console.log("Match Method:", item.match_method);
        console.log("Match Explanation:", item.match_explanation);
        console.log("Reranker Score:", item.reranker_score);
      });
    }

    // 6. RULE ENGINE
    printSection("RULE ENGINE EVALUATION");

    const ruleResult = evaluateOrderRules({
      customer: result.customer,
      items: result.items || [],
    });

    console.dir(ruleResult, {
      depth: 5,
      colors: true,
    });

    // 7. RULE FLAGS
    printSection("RULE FLAGS");

    if (ruleResult.flags.length > 0) {
      console.table(
        ruleResult.flags.map((flag) => ({
          Code: flag.code,
          Severity: flag.severity,
          Message: flag.message,
        }))
      );
    } else {
      console.log("No rule flags.");
    }

    // 8. CONFIDENCE VALIDATION
    printSection("CONFIDENCE VALIDATION");

    const threshold = Number(
      process.env.MATCH_CONFIDENCE_THRESHOLD || 0.75
    );

    console.log("Configured Threshold:", threshold);

    (result.items || []).forEach((item, index) => {
      const confidence = Number(item.confidence);

      console.log(`\nItem ${index + 1}`);
      console.log("Product:", item.product_name);
      console.log("Confidence:", confidence);
      console.log("Match Method:", item.match_method);

      console.log(
        "Meets Threshold:",
        Number.isFinite(confidence) &&
          confidence >= threshold
      );

      console.log(
        "Reranker Score:",
        formatValue(item.reranker_score)
      );
    });

    // 9. CREDIT VALIDATION
    printSection("CREDIT VALIDATION");

    const credit = ruleResult.credit_summary || {};

    console.log(
      "Credit Limit:",
      formatValue(credit.credit_limit)
    );

    console.log(
      "Current Due:",
      formatValue(credit.current_due)
    );

    console.log(
      "Available Credit:",
      formatValue(credit.available_credit)
    );

    console.log(
      "Projected Due:",
      formatValue(credit.projected_due)
    );

    // 10. FINAL ORDER SUMMARY
    printSection("FINAL ORDER SUMMARY");

    const totalQuantity = (result.items || []).reduce(
      (sum, item) =>
        sum + Number(item.requested_qty || 0),
      0
    );

    console.log(
      "Customer:",
      result.customer?.name || "Unknown"
    );

    console.log(
      "Customer ID:",
      result.customer?.customer_id || "Unknown"
    );

    console.log(
      "Matched Products:",
      (result.items || [])
        .map((item) => item.product_name)
        .join(", ") || "None"
    );

    console.log("Total Quantity:", totalQuantity);
    console.log("Order Amount:", ruleResult.total_amount);
    console.log("Decision:", ruleResult.decision);
    console.log("Status:", ruleResult.status);

    console.log(
      "Human Approval Required:",
      ruleResult.requires_human_approval
    );

    console.log("SIE Provider:", result.sie_provider);
    console.log("SIE Error:", result.sie_error);

    // 11. FINAL TEST VALIDATION
    printSection("TEST VALIDATION");

    console.log(
      "Customer Identified:",
      Boolean(result.customer)
    );

    console.log(
      "Product Extracted:",
      Boolean(result.items?.length)
    );

    console.log(
      "SIE Connected:",
      result.sie_provider === "superlinked-sie" &&
        !result.sie_error
    );

    console.log(
      "Order Amount:",
      ruleResult.total_amount
    );

    console.log(
      "Final Decision:",
      ruleResult.decision
    );

    console.log("\n========== TEST COMPLETED ==========");

  } catch (error) {
    console.error("\nTEST ERROR:", error.message);
    console.error(error.stack);

  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
      console.log("\nMongoDB Disconnected.");
    }
  }
}

// =====================================
// RUN TEST
// =====================================

testMatching();
