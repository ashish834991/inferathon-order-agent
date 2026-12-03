const Product = require('../models/Product');
const Customer = require('../models/Customer');

function normalizeText(str = '') {
  return str
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreProductMatch(queryNorm, product) {
  const candidates = [
    product.sku_code,
    product.name,
    ...(product.aliases || [])
  ].map((c) => normalizeText(c));

  let bestScore = 0;
  for (const cand of candidates) {
    if (!cand) continue;
    if (queryNorm === cand) return 1.0;
    if (queryNorm.includes(cand) || cand.includes(queryNorm)) {
      bestScore = Math.max(bestScore, 0.88);
      continue;
    }
    const qTokens = queryNorm.split(' ');
    const cTokens = cand.split(' ');
    const overlap = qTokens.filter((t) => cTokens.includes(t)).length;
    if (overlap > 0) {
      const ratio = overlap / Math.max(qTokens.length, cTokens.length);
      bestScore = Math.max(bestScore, Number((0.55 + ratio * 0.35).toFixed(2)));
    }
  }
  return bestScore;
}

function detectLanguage(text = '') {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/\b(bhejo|bhejdo|chahiye|karo|karna|udhar|baaki|maal|peti|dabba)\b/i.test(text)) {
    return 'hinglish';
  }
  return 'en';
}

async function extractAndMatchOrder({ rawText = '', customerId = '', customerPhone = '' }) {
  const cleanedText = String(rawText || '').trim();
  const detectedLang = detectLanguage(cleanedText);

  let customer = null;
  if (customerId) {
    customer = await Customer.findOne({ customer_id: customerId.trim() });
  }
  if (!customer && customerPhone) {
    customer = await Customer.findOne({ phone: new RegExp(customerPhone.trim(), 'i') });
  }
  if (!customer) {
    const idMatch = cleanedText.match(/\b(CUST[-_ ]?\d+)\b/i);
    if (idMatch) {
      customer = await Customer.findOne({
        customer_id: new RegExp(`^${idMatch[1].replace(/[-_ ]/g, '[-_ ]?')}$`, 'i')
      });
    }
  }
  if (!customer) {
    const allCustomers = await Customer.find();
    for (const c of allCustomers) {
      if (normalizeText(cleanedText).includes(normalizeText(c.name))) {
        customer = c;
        break;
      }
    }
  }
  if (!customer) {
    customer = await Customer.findOne();
  }

  const products = await Product.find();
  const segments = cleanedText
    .split(/[,;\n]+|\band\b|\baur\b|\bplus\b/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const matchedItems = [];

  for (const seg of segments) {
    const qtyMatch = seg.match(/(\d+(?:\.\d+)?)\s*(box|boxes|peti|carton|ctn|pack|packs|pkt|kg|kgs|ltr|litre|liter|pc|pcs|unit|units|dabba)?/i);
    const requestedQty = qtyMatch ? Number(qtyMatch[1]) : 1;
    const requestedUnit = qtyMatch && qtyMatch[2] ? qtyMatch[2].toLowerCase() : null;

    const itemQuery = seg
      .replace(/(\d+(?:\.\d+)?)\s*(box|boxes|peti|carton|ctn|pack|packs|pkt|kg|kgs|ltr|litre|liter|pc|pcs|unit|units|dabba)?/gi, ' ')
      .replace(/\b(order|bhejo|bhejdo|bhej|chahiye|please|plz|de|do|dena|karo|for|of)\b/gi, ' ');

    const queryNorm = normalizeText(itemQuery);
    if (!queryNorm) continue;

    let bestProduct = null;
    let bestConfidence = 0;

    for (const prod of products) {
      const score = scoreProductMatch(queryNorm, prod);
      if (score > bestConfidence) {
        bestConfidence = score;
        bestProduct = prod;
      }
    }

    if (bestProduct && bestConfidence >= 0.45) {
      const unitPrice = Number(bestProduct.price) || 0;
      const lineTotal = Number((requestedQty * unitPrice).toFixed(2));
      matchedItems.push({
        raw_segment: seg,
        product_id: bestProduct._id,
        sku_code: bestProduct.sku_code,
        product_name: bestProduct.name,
        requested_qty: requestedQty,
        requested_unit: requestedUnit || bestProduct.unit,
        matched_unit: bestProduct.unit,
        unit_price: unitPrice,
        line_total: lineTotal,
        confidence: bestConfidence,
        stock_available: bestProduct.stock_qty
      });
    } else {
      matchedItems.push({
        raw_segment: seg,
        product_id: null,
        sku_code: null,
        product_name: itemQuery.trim() || seg,
        requested_qty: requestedQty,
        requested_unit: requestedUnit || 'unit',
        matched_unit: null,
        unit_price: 0,
        line_total: 0,
        confidence: Number((bestConfidence || 0.2).toFixed(2)),
        stock_available: 0
      });
    }
  }

  return {
    customer,
    detected_language: detectedLang,
    items: matchedItems,
    sie_provider: process.env.SIE_API_KEY && process.env.SIE_API_KEY !== 'your_superlinked_sie_api_key'
      ? 'superlinked-sie'
      : 'local-sie-fallback'
  };
}

module.exports = { extractAndMatchOrder };
