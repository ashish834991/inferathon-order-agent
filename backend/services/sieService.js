
const Product = require("../models/Product");
const Customer = require("../models/Customer");

// --------------------------------------------------
// SIE CONFIGURATION
// --------------------------------------------------

const SIE_URL =
  process.env.SIE_URL || "http://localhost:8080";

const EMBEDDING_MODEL = "BAAI/bge-m3";
const RERANKER_MODEL = "BAAI/bge-reranker-v2-m3";

const MATCH_THRESHOLD = 0.45;
const RERANK_LIMIT = 10;
const EMBEDDING_CONCURRENCY = 5;

// --------------------------------------------------
// SIE CLIENT (CommonJS + ESM SDK compatibility)
// --------------------------------------------------

let sieClientPromise = null;

async function getSIEClient() {
  if (!sieClientPromise) {
    sieClientPromise = (async () => {
      const { SIEClient } = await import("@superlinked/sie-sdk");

      return new SIEClient(SIE_URL, {
        timeoutMs: 300000,
      });
    })().catch((error) => {
      sieClientPromise = null;
      throw error;
    });
  }

  return sieClientPromise;
}

// --------------------------------------------------
// EMBEDDING CACHE
// --------------------------------------------------

const embeddingCache = new Map();

const MAX_CACHE_SIZE = 500;

function getProductCacheKey(product) {
  return [
    product._id,
    product.updatedAt
      ? new Date(product.updatedAt).getTime()
      : "",
    product.name,
  ].join("_");
}

function setEmbeddingCache(key, value) {
  if (embeddingCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = embeddingCache.keys().next().value;

    embeddingCache.delete(oldestKey);
  }

  embeddingCache.set(key, value);
}

// --------------------------------------------------
// TEXT NORMALIZATION
// --------------------------------------------------

function normalizeText(str = "") {
  return String(str)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// --------------------------------------------------
// LANGUAGE DETECTION
// --------------------------------------------------

function detectLanguage(text = "") {
  if (/[\u0900-\u097F]/.test(text)) {
    return "hi";
  }

  if (
    /\b(bhejo|bhejdo|chahiye|karo|karna|udhar|baaki|maal|peti|dabba|aur)\b/i.test(
      text
    )
  ) {
    return "hinglish";
  }

  return "en";
}

// --------------------------------------------------
// CUSTOMER IDENTIFICATION
// --------------------------------------------------

async function identifyCustomer(
  rawText,
  customerId = "",
  customerPhone = ""
) {
  let customer = null;

  // 1. Explicit customer ID
  if (customerId) {
    customer = await Customer.findOne({
      customer_id: String(customerId).trim(),
    });

    if (customer) return customer;
  }

  // 2. Explicit phone number
  if (customerPhone) {
    customer = await Customer.findOne({
      phone: String(customerPhone).trim(),
    });

    if (customer) return customer;
  }

  // 3. Customer ID extracted from message
  const idMatch = String(rawText).match(
    /\b(CUST[-_ ]?\d+)\b/i
  );

  if (idMatch) {
    const normalizedId = idMatch[1].replace(
      /[-_ ]/g,
      ""
    ).toUpperCase();

    const possibleCustomers = await Customer.find({
      customer_id: {
        $in: [
          normalizedId,
          normalizedId.replace("CUST", "CUST-"),
        ],
      },
    });

    if (possibleCustomers.length === 1) {
      return possibleCustomers[0];
    }
  }

  // 4. Exact customer name identification.
  // Never select the first customer as a fallback.
  const customers = await Customer.find(
    {},
    { name: 1, customer_id: 1, phone: 1 }
  );

  const normalizedInput = normalizeText(rawText);

  const matchingCustomers = customers.filter((c) => {
    const name = normalizeText(c.name);

    return name && normalizedInput.includes(name);
  });

  if (matchingCustomers.length === 1) {
    return Customer.findById(matchingCustomers[0]._id);
  }

  return null;
}

// --------------------------------------------------
// UNIT NORMALIZATION
// --------------------------------------------------

function normalizeUnit(unit) {
  const value = normalizeText(unit);

  const unitMap = {
    box: "box",
    boxes: "box",
    peti: "box",
    carton: "box",
    ctn: "box",

    pack: "pack",
    packs: "pack",
    pkt: "pack",

    kg: "kg",
    kgs: "kg",

    ltr: "ltr",
    litre: "ltr",
    liter: "ltr",

    pc: "pc",
    pcs: "pc",
    unit: "unit",
    units: "unit",

    dabba: "dabba",
  };

  return unitMap[value] || value;
}

// --------------------------------------------------
// PRODUCT TEXT FOR AI MATCHING
// --------------------------------------------------

function buildProductText(product) {
  return [
    product.sku_code,
    product.name,
    product.description,
    product.brand,
    product.category,
    product.pack_size,
    product.pack_unit,
    product.unit,
    ...(product.aliases || []),
  ]
    .filter(Boolean)
    .join(" ");
}

// --------------------------------------------------
// LOCAL KEYWORD MATCHING (FALLBACK)
// --------------------------------------------------

function scoreProductMatch(queryNorm, product) {
  const candidates = [
    product.sku_code,
    product.name,
    ...(product.aliases || []),
  ].map(normalizeText);

  let bestScore = 0;

  for (const candidate of candidates) {
    if (!candidate) continue;

    if (queryNorm === candidate) {
      return 1;
    }

    if (
      queryNorm.includes(candidate) ||
      candidate.includes(queryNorm)
    ) {
      bestScore = Math.max(bestScore, 0.88);
      continue;
    }

    const queryTokens = queryNorm.split(" ");
    const candidateTokens = candidate.split(" ");

    const overlap = queryTokens.filter(
      (token) => candidateTokens.includes(token)
    ).length;

    if (overlap > 0) {
      const ratio =
        overlap /
        Math.max(queryTokens.length, candidateTokens.length);

      bestScore = Math.max(
        bestScore,
        Number((0.55 + ratio * 0.35).toFixed(2))
      );
    }
  }

  return bestScore;
}

// --------------------------------------------------
// COSINE SIMILARITY
// --------------------------------------------------

function cosineSimilarity(vectorA, vectorB) {
  if (!vectorA || !vectorB) return 0;

  if (vectorA.length !== vectorB.length) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vectorA.length; i++) {
    const a = Number(vectorA[i]);
    const b = Number(vectorB[i]);

    dotProduct += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (!normA || !normB) return 0;

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

// --------------------------------------------------
// SPARSE VECTOR SIMILARITY
// --------------------------------------------------

function sparseSimilarity(sparseA, sparseB) {
  if (
    !sparseA?.indices ||
    !sparseB?.indices ||
    !sparseA?.values ||
    !sparseB?.values
  ) {
    return 0;
  }

  const mapA = new Map();

  sparseA.indices.forEach((index, i) => {
    mapA.set(Number(index), Number(sparseA.values[i]));
  });

  const mapB = new Map();

  sparseB.indices.forEach((index, i) => {
    mapB.set(Number(index), Number(sparseB.values[i]));
  });

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (const value of mapA.values()) {
    normA += value * value;
  }

  for (const value of mapB.values()) {
    normB += value * value;
  }

  for (const [index, value] of mapA.entries()) {
    dotProduct += value * (mapB.get(index) || 0);
  }

  if (!normA || !normB) return 0;

  return (
    dotProduct /
    (Math.sqrt(normA) * Math.sqrt(normB))
  );
}

// --------------------------------------------------
// BGE-M3 EMBEDDING
// --------------------------------------------------

async function generateEmbedding(client, text) {
  const result = await client.encode(
    EMBEDDING_MODEL,
    {
      text,
    },
    {
      outputTypes: ["dense", "sparse"],
    }
  );

  if (!result?.dense) {
    throw new Error("BGE-M3 dense embedding missing.");
  }

  return result;
}

// --------------------------------------------------
// PRODUCT EMBEDDING WITH CACHE
// --------------------------------------------------

async function getProductEmbedding(client, product) {
  const cacheKey = getProductCacheKey(product);

  if (embeddingCache.has(cacheKey)) {
    return embeddingCache.get(cacheKey);
  }

  const productText = buildProductText(product);

  const embedding = await generateEmbedding(
    client,
    productText
  );

  setEmbeddingCache(cacheKey, embedding);

  return embedding;
}

// --------------------------------------------------
// EMBEDDING CANDIDATE RANKING
// --------------------------------------------------

async function rankProductsWithBGE(query, products) {
  const client = await getSIEClient();

  const queryEmbedding = await generateEmbedding(
    client,
    query
  );

  const candidates = [];

  // Process embeddings with limited concurrency.
  for (
    let start = 0;
    start < products.length;
    start += EMBEDDING_CONCURRENCY
  ) {
    const batch = products.slice(
      start,
      start + EMBEDDING_CONCURRENCY
    );

    const embeddings = await Promise.all(
      batch.map((product) =>
        getProductEmbedding(client, product)
      )
    );

    batch.forEach((product, index) => {
      const productEmbedding = embeddings[index];

      const denseScore = cosineSimilarity(
        queryEmbedding.dense,
        productEmbedding.dense
      );

      const sparseScore = sparseSimilarity(
        queryEmbedding.sparse,
        productEmbedding.sparse
      );

      // Dense and sparse similarity combination.
      // Sparse score is used only when its values are available.
      const hasSparse =
        queryEmbedding.sparse?.values &&
        productEmbedding.sparse?.values;

      const combinedScore = hasSparse
        ? 0.8 * denseScore + 0.2 * sparseScore
        : denseScore;

      candidates.push({
        product,
        denseScore,
        sparseScore,
        combinedScore,
      });
    });
  }

  candidates.sort(
    (a, b) => b.combinedScore - a.combinedScore
  );

  return {
    client,
    queryEmbedding,
    candidates,
  };
}

// --------------------------------------------------
// BGE RERANKER
// --------------------------------------------------

async function rerankProducts(
  client,
  query,
  candidates
) {
  const topCandidates = candidates.slice(
    0,
    RERANK_LIMIT
  );

  if (!topCandidates.length) {
    return [];
  }

  const documents = topCandidates.map((candidate) => ({
    id: String(candidate.product._id),
    text: buildProductText(candidate.product),
  }));

  const ranking = await client.score(
    RERANKER_MODEL,
    {
      text: query,
    },
    documents
  );

  const scores = ranking?.scores || [];

  const scoreMap = new Map(
    scores.map((item) => [
      String(item.itemId),
      item,
    ])
  );

  return topCandidates
    .map((candidate) => {
      const rerankResult = scoreMap.get(
        String(candidate.product._id)
      );

      return {
        ...candidate,
        rerankerScore: rerankResult
          ? Number(rerankResult.score)
          : null,
        rerankerRank: rerankResult
          ? Number(rerankResult.rank)
          : null,
      };
    })
    .sort((a, b) => {
      if (
        a.rerankerRank != null &&
        b.rerankerRank != null
      ) {
        return a.rerankerRank - b.rerankerRank;
      }

      return b.combinedScore - a.combinedScore;
    });
}

// --------------------------------------------------
// ORDER SEGMENT PARSING
// --------------------------------------------------

function parseOrderSegments(rawText) {
  const segments = String(rawText)
    .split(/[,;\n]+|\band\b|\baur\b|\bplus\b/i)
    .map((segment) => segment.trim())
    .filter(Boolean);

  const results = [];

  for (const segment of segments) {
    const qtyMatch = segment.match(
      /(\d+(?:\.\d+)?)\s*(box|boxes|peti|carton|ctn|pack|packs|pkt|kg|kgs|ltr|litre|liter|pc|pcs|unit|units|dabba)?/i
    );

    const requestedQty = qtyMatch
      ? Number(qtyMatch[1])
      : 1;

    const requestedUnit =
      qtyMatch?.[2]?.toLowerCase() || null;

    let itemQuery = segment
      .replace(
        /(\d+(?:\.\d+)?)\s*(box|boxes|peti|carton|ctn|pack|packs|pkt|kg|kgs|ltr|litre|liter|pc|pcs|unit|units|dabba)?/gi,
        " "
      )
      .replace(
        /\b(order|bhejo|bhejdo|bhej|chahiye|please|plz|de|do|dena|karo|for|of)\b/gi,
        " "
      )
      .replace(/\bCUST[-_ ]?\d+\b/gi, " ")
      .trim();

    itemQuery = normalizeText(itemQuery);

    if (!itemQuery) continue;

    results.push({
      raw_segment: segment,
      itemQuery,
      requestedQty,
      requestedUnit,
    });
  }

  return results;
}

// --------------------------------------------------
// LOCAL FALLBACK MATCHING
// --------------------------------------------------

function localFallbackMatch(query, products) {
  let bestProduct = null;
  let bestConfidence = 0;

  const queryNorm = normalizeText(query);

  for (const product of products) {
    const score = scoreProductMatch(
      queryNorm,
      product
    );

    if (score > bestConfidence) {
      bestConfidence = score;
      bestProduct = product;
    }
  }

  if (!bestProduct || bestConfidence < MATCH_THRESHOLD) {
    return {
      product: null,
      confidence: bestConfidence,
    };
  }

  return {
    product: bestProduct,
    confidence: bestConfidence,
  };
}

// --------------------------------------------------
// BUILD MATCHED ITEM
// --------------------------------------------------

function buildMatchedItem({
  segment,
  product,
  confidence,
  requestedQty,
  requestedUnit,
  matchMethod,
  rerankerScore = null,
  explanation = "",
}) {
  if (!product) {
    return {
      raw_segment: segment.raw_segment,
      product_id: null,
      sku_code: null,
      product_name: segment.itemQuery,

      requested_qty: requestedQty,
      requested_unit: requestedUnit || "unit",

      matched_unit: null,
      unit_price: 0,
      line_total: 0,

      confidence: Number(confidence.toFixed(4)),
      stock_available: 0,

      match_method: matchMethod,
      match_explanation: explanation,
      reranker_score: rerankerScore,
    };
  }

  const unitPrice = Number(product.price) || 0;

  const lineTotal = Number(
    (requestedQty * unitPrice).toFixed(2)
  );

  return {
    raw_segment: segment.raw_segment,

    product_id: product._id,
    sku_code: product.sku_code,
    product_name: product.name,

    requested_qty: requestedQty,

    requested_unit:
      normalizeUnit(requestedUnit) ||
      normalizeUnit(product.unit),

    matched_unit: normalizeUnit(product.unit),

    unit_price: unitPrice,
    line_total: lineTotal,

    confidence: Number(confidence.toFixed(4)),

    stock_available: Number(product.stock_qty) || 0,

    match_method: matchMethod,
    match_explanation: explanation,
    reranker_score: rerankerScore,
  };
}

// --------------------------------------------------
// MAIN ORDER EXTRACTION AND MATCHING
// --------------------------------------------------

async function extractAndMatchOrder(input, options = {}) {
  // Supports both old object signature and the
  // orchestrator's string + options signature.
  let rawText = "";
  let customerId = "";
  let customerPhone = "";

  if (typeof input === "string") {
    rawText = input;
    customerId = options.customerId || "";
    customerPhone = options.customerPhone || "";
  } else {
    rawText = input?.rawText || "";
    customerId = input?.customerId || "";
    customerPhone = input?.customerPhone || "";
  }

  const cleanedText = String(rawText || "").trim();

  if (!cleanedText) {
    throw new Error("Order text is empty.");
  }

  const detectedLang = detectLanguage(cleanedText);

  // Customer identification
  const customer = await identifyCustomer(
    cleanedText,
    customerId,
    customerPhone
  );

  // Fetch product catalog
  const products = await Product.find().lean();

  // Parse product segments
  const segments = parseOrderSegments(cleanedText);

  const matchedItems = [];

  let sieAvailable = true;
  let sieError = null;

  for (const segment of segments) {
    let match = null;

    let matchMethod = "local-fallback";
    let rerankerScore = null;
    let explanation = "";

    try {
      if (products.length > 0) {
        // BGE-M3 semantic retrieval
        const ranked = await rankProductsWithBGE(
          segment.itemQuery,
          products
        );

        // BGE Reranker
        const reranked = await rerankProducts(
          ranked.client,
          segment.itemQuery,
          ranked.candidates
        );

        const best = reranked[0];

        if (
          best &&
          best.combinedScore >= MATCH_THRESHOLD
        ) {
          match = {
            product: best.product,
            confidence: Math.max(
              0,
              Math.min(1, best.combinedScore)
            ),
          };

          matchMethod = "sie_bge_m3_reranker";

          rerankerScore = best.rerankerScore;

          explanation =
            `BGE-M3 dense similarity: ${best.denseScore.toFixed(4)}; ` +
            `sparse similarity: ${best.sparseScore.toFixed(4)}; ` +
            `reranker rank: ${best.rerankerRank ?? "unavailable"}`;
        }
      }
    } catch (error) {
      sieAvailable = false;
      sieError = error.message;

      console.error(
        "[SIE] Inference failed:",
        error.message
      );
    }

    // Local fallback when SIE is unavailable
    if (!sieAvailable || !match) {
      const fallback = localFallbackMatch(
        segment.itemQuery,
        products
      );

      if (fallback.product) {
        match = fallback;
        matchMethod = "local-keyword-fallback";

        explanation = sieAvailable
          ? "SIE did not find a sufficiently strong candidate. Local keyword matching used."
          : "SIE unavailable. Local keyword fallback used.";
      } else if (!match) {
        match = fallback;
        matchMethod = "unmatched";
        explanation = sieError || "No reliable product match found.";
      }
    }

    // A weak semantic result must not silently become
    // a strong local match unless local matching independently
    // supports it.
    const product =
      match?.confidence >= MATCH_THRESHOLD
        ? match.product
        : null;

    const confidence = product
      ? match.confidence
      : match?.confidence || 0;

    matchedItems.push(
      buildMatchedItem({
        segment,
        product,
        confidence,
        requestedQty: segment.requestedQty,
        requestedUnit: segment.requestedUnit,
        matchMethod,
        rerankerScore,
        explanation,
      })
    );
  }

  return {
    customer,

    detected_language: detectedLang,

    items: matchedItems,

    sie_provider: sieAvailable
      ? "superlinked-sie"
      : "local-keyword-fallback",

    sie_models: {
      embedding: EMBEDDING_MODEL,
      reranker: RERANKER_MODEL,
    },

    sie_error: sieError,
  };
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
  extractAndMatchOrder,
  normalizeText,
  detectLanguage,
  scoreProductMatch,
};
