
import { useEffect, useState } from 'react';

import {
  fetchOrders,
  fetchCatalogAndCustomers,
  submitOrder,
  reviewOrder
} from './api/orderApi';

// =====================================
// CONFIGURATION
// =====================================

const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  'https://inferathon-order-agent.onrender.com/api';

// =====================================
// SAMPLE ORDER PROMPTS
// =====================================

const SAMPLE_PROMPTS = [
  '5 peti masala noodles aur 2 box biscuits bhejdo',
  'Need 40 peti masala noodles urgently for Sharma Traders',
  '3 dabba namkeen aur 10 packet atta chahiye'
];

// =====================================
// ORDER DETAIL API
// =====================================

async function fetchOrderDetail(orderId) {
  const res = await fetch(
    `${API_BASE}/orders/${encodeURIComponent(orderId)}`
  );

  const data = await res.json();

  if (!res.ok) {
    throw new Error(
      data.message || 'Failed to load order detail'
    );
  }

  return data.data || data;
}


// =====================================
// INVENTORY INTELLIGENCE API
// =====================================

async function fetchInventoryIntelligence() {
  const [alertsResponse, forecastResponse, reorderResponse] = await Promise.all([
    fetch(`${API_BASE}/orders/inventory/alerts?threshold=20`),
    fetch(`${API_BASE}/orders/inventory/forecast?days=30&leadTime=7&safetyDays=7`),
    fetch(`${API_BASE}/orders/inventory/reorder-recommendations?days=30&leadTime=7&safetyDays=7&threshold=20`)
  ]);

  const [alertsData, forecastData, reorderData] = await Promise.all([
    alertsResponse.json(),
    forecastResponse.json(),
    reorderResponse.json()
  ]);

  if (!alertsResponse.ok) {
    throw new Error(alertsData.message || 'Unable to load inventory alerts');
  }
  if (!forecastResponse.ok) {
    throw new Error(forecastData.message || 'Unable to load demand forecast');
  }
  if (!reorderResponse.ok) {
    throw new Error(reorderData.message || 'Unable to load smart reorder recommendations');
  }

  return {
    alerts: alertsData.alerts || [],
    forecast: forecastData.forecast || [],
    forecastSettings: forecastData.forecast_settings || {},
    reorderRecommendations: reorderData.recommendations || [],
    reorderSummary: reorderData.summary || {},
    reorderSettings: reorderData.settings || {}
  };
}

// =====================================
// CREDIT RISK ENGINE - FRONTEND
// =====================================

function calculateCustomerRisk(customer) {
  if (!customer) {
    return {
      level: 'UNKNOWN',
      utilization: null,
      score: null,
      available: null
    };
  }

  const limit = Number(customer.credit_limit);
  const due = Number(customer.current_due);

  if (
    !Number.isFinite(limit) ||
    !Number.isFinite(due) ||
    limit <= 0 ||
    due < 0
  ) {
    return {
      level: 'UNKNOWN',
      utilization: null,
      score: null,
      available: null
    };
  }

  const utilization = Number(
    ((due / limit) * 100).toFixed(2)
  );

  let level;

  if (utilization <= 40) {
    level = 'LOW';
  } else if (utilization <= 75) {
    level = 'MEDIUM';
  } else {
    level = 'HIGH';
  }

  return {
    level,
    utilization,
    score: Math.min(100, Math.round(utilization)),
    available: Number((limit - due).toFixed(2))
  };
}

// =====================================
// RISK COLOR
// =====================================

function getRiskColor(level) {
  if (level === 'LOW') return '#15803d';

  if (level === 'MEDIUM') return '#b45309';

  if (level === 'HIGH') return '#dc2626';

  return '#6b7280';
}

// =====================================
// RISK BACKGROUND
// =====================================

function getRiskBackground(level) {
  if (level === 'LOW') return '#dcfce7';

  if (level === 'MEDIUM') return '#fef3c7';

  if (level === 'HIGH') return '#fee2e2';

  return '#f3f4f6';
}

// =====================================
// STATUS COLORS
// =====================================

function getStatusColor(status) {
  if (
    status === 'APPROVED' ||
    status === 'AUTO_APPROVED'
  ) {
    return {
      background: '#dcfce7',
      color: '#166534'
    };
  }

  if (status === 'PENDING_APPROVAL') {
    return {
      background: '#fef9c3',
      color: '#854d0e'
    };
  }

  if (
    status === 'HOLD' ||
    status === 'REJECTED' ||
    status === 'NEEDS_CLARIFICATION'
  ) {
    return {
      background: '#fee2e2',
      color: '#991b1b'
    };
  }

  return {
    background: '#f3f4f6',
    color: '#374151'
  };
}

// =====================================
// MAIN APP COMPONENT
// =====================================

export default function App() {

  // =====================================
  // STATE MANAGEMENT
  // =====================================

  const [orders, setOrders] = useState([]);

  const [selectedOrderId, setSelectedOrderId] =
    useState(null);

  const [selectedDetail, setSelectedDetail] =
    useState(null);

  const [catalog, setCatalog] = useState({
    products: [],
    customers: []
  });

  const [inputMode, setInputMode] = useState('text');

  const [customerId, setCustomerId] = useState('');

  const [rawText, setRawText] = useState(
    SAMPLE_PROMPTS[0]
  );

  const [file, setFile] = useState(null);

  const [statusFilter, setStatusFilter] = useState('');

  const [loading, setLoading] = useState(false);

  const [reviewLoading, setReviewLoading] = useState(false);

  const [error, setError] = useState('');

  const [banner, setBanner] = useState('');// SUPPLIER MANAGEMENT STATE
const [suppliers, setSuppliers] = useState([]);
const [supplierLoading, setSupplierLoading] = useState(false);
const [selectedSku, setSelectedSku] = useState('');
const [supplierQuantity, setSupplierQuantity] = useState('');
const [supplierRecommendationLoading, setSupplierRecommendationLoading] = useState(false);
const [supplierRecommendation, setSupplierRecommendation] = useState(null);
const [supplierError, setSupplierError] = useState('');

  // Inventory intelligence state
  const [inventoryAlerts, setInventoryAlerts] = useState([]);
  const [demandForecast, setDemandForecast] = useState([]);
  const [forecastSettings, setForecastSettings] = useState({});
  const [reorderRecommendations, setReorderRecommendations] = useState([]);
  const [reorderSummary, setReorderSummary] = useState({});
  const [reorderSettings, setReorderSettings] = useState({});
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState('');

  // =====================================
  // LOAD ORDER DETAILS
  // =====================================

  async function loadOrderDetail(orderId) {
    if (!orderId) {
      setSelectedDetail(null);
      return;
    }

    try {
      const detail = await fetchOrderDetail(orderId);

      setSelectedDetail(detail);
    } catch (err) {
      console.error('Order detail error:', err);
      setSelectedDetail(null);
    }
  }
// =====================================
// SUPPLIER MANAGEMENT API
// =====================================

async function loadSuppliers() {
  try {
    setSupplierLoading(true);
    setSupplierError('');

    const response = await fetch(
      `${API_BASE}/orders/suppliers`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to load suppliers');
    }

    setSuppliers(data.suppliers || []);
  } catch (error) {
    setSupplierError(error.message);
  } finally {
    setSupplierLoading(false);
  }
}

// =====================================
// AI SUPPLIER RECOMMENDATION
// =====================================

async function loadSupplierRecommendation(sku, quantity = '') {
  if (!sku) {
    setSupplierError('Please select a product first.');
    return;
  }

  try {
    setSupplierRecommendationLoading(true);
    setSupplierError('');
    setSupplierRecommendation(null);

    const query = quantity
      ? `?quantity=${encodeURIComponent(quantity)}`
      : '';

    const response = await fetch(
      `${API_BASE}/orders/suppliers/recommend/${encodeURIComponent(sku)}${query}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Supplier recommendation failed');
    }

    setSupplierRecommendation(data);
  } catch (error) {
    setSupplierRecommendation(null);
    setSupplierError(error.message || 'Unable to compare suppliers.');
  } finally {
    setSupplierRecommendationLoading(false);
  }
}
  // =====================================
  // LOAD ORDERS AND CATALOG
  // =====================================

  async function loadAll(
    filter = statusFilter,
    preferredId = selectedOrderId
  ) {
    try {
      setError('');

      const [ordersList, meta] = await Promise.all([
        fetchOrders(filter),
        fetchCatalogAndCustomers()
      ]);

      setOrders(ordersList || []);

      setCatalog({
        products: meta?.products || [],
        customers: meta?.customers || []
      });

      setSelectedSku((currentSku) => {
        const availableProducts = meta?.products || [];
        return availableProducts.some((product) => product.sku_code === currentSku)
          ? currentSku
          : (availableProducts[0]?.sku_code || '');
      });

      const targetId =
        ordersList.find(
          (order) => order.order_id === preferredId
        )?.order_id ||
        ordersList[0]?.order_id ||
        null;

      setSelectedOrderId(targetId);

      if (targetId) {
        await loadOrderDetail(targetId);
      } else {
        setSelectedDetail(null);
      }

    } catch (err) {
      setError(err.message);
    }
  }

  // =====================================
  // INITIAL LOAD AND FILTER
  // =====================================

  useEffect(() => {
  loadAll(statusFilter, selectedOrderId);
  loadSuppliers();
}, [statusFilter]);

  // =====================================
  // LOAD INVENTORY INTELLIGENCE
  // =====================================

  async function loadInventoryIntelligence() {
    try {
      setInventoryLoading(true);
      setInventoryError('');
      const data = await fetchInventoryIntelligence();
      setInventoryAlerts(data.alerts);
      setDemandForecast(data.forecast);
      setForecastSettings(data.forecastSettings);
      setReorderRecommendations(data.reorderRecommendations);
      setReorderSummary(data.reorderSummary);
      setReorderSettings(data.reorderSettings);
    } catch (err) {
      setInventoryError(err.message || 'Inventory dashboard could not be loaded');
    } finally {
      setInventoryLoading(false);
    }
  }

  useEffect(() => {
    loadInventoryIntelligence();
  }, []);

  // =====================================
  // ACTIVE ORDER
  // =====================================

  const activeOrder =
    selectedDetail?.order ||
    orders.find(
      (order) => order.order_id === selectedOrderId
    ) ||
    null;

  // =====================================
  // ACTIVE AUDIT
  // =====================================

  const activeAudit =
    selectedDetail?.audit_trail ||
    activeOrder?.audit_trail ||
    activeOrder?.auditTrail ||
    [];

  // =====================================
  // ACTIVE ITEMS
  // =====================================

  const activeItems =
    activeOrder?.items ||
    activeOrder?.line_items ||
    activeOrder?.extracted_items ||
    [];

  // =====================================
  // ACTIVE FLAGS
  // =====================================

  const activeFlags =
    activeOrder?.flags ||
    activeOrder?.rule_flags ||
    activeOrder?.warnings ||
    [];

  // =====================================
  // SELECT ORDER
  // =====================================

  async function handleSelectOrder(orderId) {
    setSelectedOrderId(orderId);

    await loadOrderDetail(orderId);
  }

  // =====================================
  // CREATE NEW ORDER
  // =====================================

  async function handleCreateOrder(e) {
    e.preventDefault();

    if (!rawText.trim() && !file) {
      setError('Order text ya file daalein');
      return;
    }

    try {
      setLoading(true);

      setError('');
      setBanner('');

      const result = await submitOrder({
        raw_text: rawText,
        input_type: inputMode,
        customer_id: customerId,
        file
      });

      const createdOrder =
        result?.order ||
        result?.data?.order ||
        result?.data ||
        result;

      const createdId =
        createdOrder?.order_id ||
        createdOrder?.orderId ||
        result?.order_id;

      const createdStatus =
        createdOrder?.status ||
        result?.status ||
        'DONE';

      setBanner(
        `Order ${createdId ?? 'created'} processed (${createdStatus})`
      );

      setSelectedDetail(
        result?.order
          ? result
          : createdOrder
          ? { order: createdOrder }
          : result
      );

      setFile(null);

      await loadAll(statusFilter, createdId);

    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // =====================================
  // HUMAN APPROVAL / REJECTION
  // =====================================

  async function handleReview(action) {
    if (!activeOrder?.order_id) return;

    try {
      setReviewLoading(true);

      setError('');

      const result = await reviewOrder(
        activeOrder.order_id,
        action,
        `Reviewed via dashboard (${action})`
      );

      setBanner(
        `Order ${activeOrder.order_id} -> ${
          result?.order?.status || action
        }`
      );

      setSelectedDetail(result);

      await loadAll(
        statusFilter,
        activeOrder.order_id
      );

    } catch (err) {
      setError(err.message);
    } finally {
      setReviewLoading(false);
    }
  }

  // =====================================
  // CUSTOMER RISK SUMMARY
  // =====================================

  const riskSummary = {
    low: catalog.customers.filter(
      (customer) =>
        calculateCustomerRisk(customer).level === 'LOW'
    ).length,

    medium: catalog.customers.filter(
      (customer) =>
        calculateCustomerRisk(customer).level === 'MEDIUM'
    ).length,

    high: catalog.customers.filter(
      (customer) =>
        calculateCustomerRisk(customer).level === 'HIGH'
    ).length
  };

  // =====================================
  // TOTAL CREDIT EXPOSURE
  // =====================================

  const totalOutstanding = catalog.customers.reduce(
    (sum, customer) =>
      sum + (Number(customer.current_due) || 0),
    0
  );

  const totalCreditLimit = catalog.customers.reduce(
    (sum, customer) =>
      sum + (Number(customer.credit_limit) || 0),
    0
  );

  // =====================================
  // UI
  // =====================================

  return (
    <div
      style={{
        fontFamily: 'system-ui, sans-serif',
        maxWidth: 1250,
        margin: '0 auto',
        padding: 20,
        textAlign: 'left',
        color: '#111827'
      }}
    >

      {/* =====================================
          HEADER
      ===================================== */}

      <header
        style={{
          marginBottom: 20,
          borderBottom: '1px solid #ddd',
          paddingBottom: 12
        }}
      >
        <h1 style={{ margin: 0, fontSize: 26 }}>
          Smart Distributor Order & Credit Agent
        </h1>

        <p
          style={{
            margin: '5px 0 0',
            color: '#555',
            fontSize: 14
          }}
        >
          Infer-a-Thon Track 1 • Multi-format SIE Extraction,
          Credit/Stock Rules & Human Approval
        </p>
      </header>

      {/* =====================================
          ERROR BANNER
      ===================================== */}

      {error && (
        <div
          style={{
            background: '#fee2e2',
            color: '#991b1b',
            padding: 10,
            borderRadius: 6,
            marginBottom: 14
          }}
        >
          {error}
        </div>
      )}

      {/* =====================================
          SUCCESS BANNER
      ===================================== */}

      {banner && (
        <div
          style={{
            background: '#dcfce7',
            color: '#166534',
            padding: 10,
            borderRadius: 6,
            marginBottom: 14
          }}
        >
          {banner}
        </div>
      )}

      {/* =====================================
          MAIN TWO COLUMN LAYOUT
      ===================================== */}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.3fr)',
          gap: 20
        }}
      >

        {/* =====================================
            1. INCOMING ORDER INTAKE
        ===================================== */}

        <section
          style={{
            border: '1px solid #e5e7eb',
            borderRadius: 8,
            padding: 16
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: 18 }}>
            1. Incoming Order Intake
          </h2>

          {/* INPUT MODES */}

          <div
            style={{
              display: 'flex',
              gap: 8,
              marginBottom: 12,
              flexWrap: 'wrap'
            }}
          >
            {['text', 'audio', 'document'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setInputMode(mode)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: '1px solid #d1d5db',
                  background:
                    inputMode === mode ? '#111827' : '#fff',
                  color:
                    inputMode === mode ? '#fff' : '#111827',
                  cursor: 'pointer',
                  textTransform: 'capitalize'
                }}
              >
                {mode}
              </button>
            ))}
          </div>

          {/* ORDER FORM */}

          <form onSubmit={handleCreateOrder}>

            {/* CUSTOMER SELECT */}

            <div style={{ marginBottom: 10 }}>
              <label
                style={{
                  display: 'block',
                  fontSize: 13,
                  marginBottom: 4
                }}
              >
                Retailer / Customer (Optional auto-detect)
              </label>

              <select
                value={customerId}
                onChange={(e) =>
                  setCustomerId(e.target.value)
                }
                style={{
                  width: '100%',
                  padding: 8,
                  borderRadius: 6,
                  border: '1px solid #d1d5db'
                }}
              >
                <option value="">
                  Auto-detect from message
                </option>

                {catalog.customers.map((c) => {
                  const risk = calculateCustomerRisk(c);

                  return (
                    <option
                      key={c.customer_id}
                      value={c.customer_id}
                    >
                      {c.name} ({c.customer_id}) —
                      Due ₹{c.current_due}/₹{c.credit_limit}
                      — Risk: {risk.level}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* ORDER TEXT */}

            <div style={{ marginBottom: 10 }}>
              <label
                style={{
                  display: 'block',
                  fontSize: 13,
                  marginBottom: 4
                }}
              >
                {inputMode === 'audio'
                  ? 'Audio Transcript / Voice Note Text'
                  : inputMode === 'document'
                  ? 'Bill / Invoice Text or Notes'
                  : 'Messy Order Text (Hindi / Hinglish / English)'}
              </label>

              <textarea
                rows={4}
                value={rawText}
                onChange={(e) =>
                  setRawText(e.target.value)
                }
                placeholder="e.g., 5 peti masala noodles aur 2 box biscuits bhejdo"
                style={{
                  width: '100%',
                  padding: 8,
                  borderRadius: 6,
                  border: '1px solid #d1d5db',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            {/* FILE UPLOAD */}

            {(inputMode === 'audio' ||
              inputMode === 'document') && (
              <div style={{ marginBottom: 10 }}>
                <label
                  style={{
                    display: 'block',
                    fontSize: 13,
                    marginBottom: 4
                  }}
                >
                  Attach File (Audio / Image / PDF)
                </label>

                <input
                  type="file"
                  onChange={(e) =>
                    setFile(e.target.files?.[0] || null)
                  }
                />
              </div>
            )}

            {/* SAMPLE PROMPTS */}

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                marginBottom: 12
              }}
            >
              {SAMPLE_PROMPTS.map((sample, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setRawText(sample)}
                  style={{
                    fontSize: 12,
                    padding: '4px 8px',
                    borderRadius: 4,
                    border: '1px solid #e5e7eb',
                    background: '#f9fafb',
                    cursor: 'pointer'
                  }}
                >
                  Sample {idx + 1}
                </button>
              ))}
            </div>

            {/* SUBMIT BUTTON */}

            <button
              type="submit"
              disabled={loading}
              style={{
                width: '100%',
                padding: 11,
                borderRadius: 6,
                border: 'none',
                background: loading ? '#93c5fd' : '#2563eb',
                color: '#fff',
                fontWeight: 600,
                cursor: loading ? 'not-allowed' : 'pointer'
              }}
            >
              {loading
                ? 'Agent Processing...'
                : 'Run Order Agent'}
            </button>
          </form>
        </section>

        {/* =====================================
            2. PROCESSED ORDERS
        ===================================== */}

        <section
          style={{
            border: '1px solid #e5e7eb',
            borderRadius: 8,
            padding: 16,
            minWidth: 0
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 12,
              gap: 10
            }}
          >
            <h2 style={{ margin: 0, fontSize: 18 }}>
              2. Processed Orders ({orders.length})
            </h2>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value)
              }
              style={{
                padding: 6,
                borderRadius: 6,
                border: '1px solid #d1d5db'
              }}
            >
              <option value="">All Statuses</option>
              <option value="APPROVED">APPROVED</option>
              <option value="AUTO_APPROVED">AUTO_APPROVED</option>
              <option value="PENDING_APPROVAL">
                PENDING_APPROVAL
              </option>
              <option value="HOLD">HOLD</option>
              <option value="NEEDS_CLARIFICATION">
                NEEDS_CLARIFICATION
              </option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>

          {/* ORDER LIST */}

          <div
            style={{
              maxHeight: 250,
              overflowY: 'auto',
              border: '1px solid #f3f4f6',
              borderRadius: 6,
              marginBottom: 14
            }}
          >
            {orders.length === 0 ? (
              <p
                style={{
                  padding: 12,
                  color: '#6b7280',
                  margin: 0
                }}
              >
                Koi order nahi mila.
              </p>
            ) : (
              orders.map((ord) => {
                const lang =
                  ord.detected_language ||
                  ord.language ||
                  'hinglish';

                const statusStyle =
                  getStatusColor(ord.status);

                return (
                  <div
                    key={ord.order_id}
                    onClick={() =>
                      handleSelectOrder(ord.order_id)
                    }
                    style={{
                      padding: '10px 12px',
                      borderBottom: '1px solid #f3f4f6',
                      cursor: 'pointer',
                      background:
                        activeOrder?.order_id === ord.order_id
                          ? '#eff6ff'
                          : '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <strong>{ord.order_id}</strong>
                      {' • '}
                      {ord.customer_name ||
                        ord.customer_id ||
                        'Retailer'}

                      <div
                        style={{
                          fontSize: 12,
                          color: '#6b7280'
                        }}
                      >
                        ₹{ord.total_amount ?? 0}
                        {' • '}
                        Lang: {lang}
                      </div>
                    </div>

                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '4px 8px',
                        borderRadius: 999,
                        whiteSpace: 'nowrap',
                        background: statusStyle.background,
                        color: statusStyle.color
                      }}
                    >
                      {ord.status}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* SELECTED ORDER DETAILS */}

          {activeOrder && (
            <div
              style={{
                background: '#fafafa',
                padding: 12,
                borderRadius: 6,
                border: '1px solid #e5e7eb'
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap'
                }}
              >
                <div>
                  <h3
                    style={{
                      margin: 0,
                      fontSize: 16
                    }}
                  >
                    {activeOrder.order_id}
                    {' — '}
                    {activeOrder.decision ||
                      activeOrder.status}
                  </h3>

                  <small style={{ color: '#555' }}>
                    Input: "
                    {activeOrder.raw_input ||
                      activeOrder.rawText ||
                      activeOrder.text ||
                      'N/A'}
                    "
                  </small>
                </div>

                {(activeOrder.requires_human_approval ||
                  activeOrder.status === 'PENDING_APPROVAL') && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      disabled={reviewLoading}
                      onClick={() => handleReview('APPROVE')}
                      style={{
                        padding: '6px 12px',
                        background: '#16a34a',
                        color: '#fff',
                        border: 'none',
                        borderRadius: 6,
                        cursor: 'pointer'
                      }}
                    >
                      {reviewLoading ? 'Please wait...' : 'Approve'}
                    </button>

                    <button
                      type="button"
                      disabled={reviewLoading}
                      onClick={() => handleReview('REJECT')}
                      style={{
                        padding: '6px 12px',
                        background: '#dc2626',
                        color: '#fff',
                        border: 'none',
                        borderRadius: 6,
                        cursor: 'pointer'
                      }}
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>

              {/* EXTRACTED ITEMS */}

              <div style={{ marginTop: 10 }}>
                <strong style={{ fontSize: 13 }}>
                  Extracted Line Items:
                </strong>

                {activeItems.length === 0 ? (
                  <div
                    style={{
                      fontSize: 12,
                      color: '#6b7280',
                      marginTop: 4
                    }}
                  >
                    No line items stored.
                  </div>
                ) : (
                  <ul
                    style={{
                      margin: '6px 0',
                      paddingLeft: 18,
                      fontSize: 13
                    }}
                  >
                    {activeItems.map((it, idx) => (
                      <li key={idx}>
                        {it.requested_qty ?? it.qty ?? 1}
                        {' '}
                        {it.requested_unit || it.unit || ''}
                        {' • '}
                        <strong>
                          {it.product_name ||
                            it.name ||
                            it.raw_segment}
                        </strong>
                        {' ('}
                        {it.sku_code || 'Unmatched'}
                        {') — ₹'}
                        {it.line_total ?? it.amount ?? 0}
                        {' (conf: '}
                        {it.confidence ?? 'N/A'}
                        {')'}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* RULE FLAGS */}

              {activeFlags.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <strong style={{ fontSize: 13 }}>
                    Rule Flags:
                  </strong>

                  <ul
                    style={{
                      margin: '4px 0',
                      paddingLeft: 18,
                      fontSize: 12,
                      color: '#991b1b'
                    }}
                  >
                    {activeFlags.map((flag, idx) => (
                      <li key={idx}>
                        [{flag.severity || 'WARN'}]
                        {' '}
                        {flag.code || 'RULE'}:
                        {' '}
                        {flag.message ||
                          JSON.stringify(flag)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* AUDIT TRAIL */}

              {activeAudit.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <strong style={{ fontSize: 13 }}>
                    Audit Trail:
                  </strong>

                  <ul
                    style={{
                      margin: '4px 0',
                      paddingLeft: 18,
                      fontSize: 12,
                      color: '#374151'
                    }}
                  >
                    {activeAudit.map((audit, idx) => (
                      <li key={audit._id || idx}>
                        {audit.step}
                        {' ('}
                        {audit.capability_used}
                        {') → '}
                        <strong>{audit.status}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* =====================================
          3. AI CREDIT RISK DASHBOARD
      ===================================== */}

      <section
        style={{
          marginTop: 22,
          border: '1px solid #e5e7eb',
          borderRadius: 10,
          padding: 18,
          background: '#fcfcfd'
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 19 }}>
              3. AI Credit Risk Dashboard
            </h2>

            <p
              style={{
                margin: '5px 0 0',
                fontSize: 12,
                color: '#6b7280'
              }}
            >
              Live customer credit utilization and risk classification
            </p>
          </div>

          <button
            type="button"
            onClick={() => loadAll()}
            style={{
              padding: '7px 12px',
              border: '1px solid #d1d5db',
              borderRadius: 6,
              background: '#fff',
              cursor: 'pointer'
            }}
          >
            Refresh Dashboard
          </button>
        </div>

        {/* RISK SUMMARY CARDS */}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
            gap: 12,
            marginTop: 18
          }}
        >
          {[
            {
              label: 'LOW RISK',
              count: riskSummary.low,
              color: '#15803d',
              background: '#dcfce7'
            },
            {
              label: 'MEDIUM RISK',
              count: riskSummary.medium,
              color: '#b45309',
              background: '#fef3c7'
            },
            {
              label: 'HIGH RISK',
              count: riskSummary.high,
              color: '#dc2626',
              background: '#fee2e2'
            }
          ].map((card) => (
            <div
              key={card.label}
              style={{
                padding: 14,
                borderRadius: 8,
                background: card.background
              }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: card.color
                }}
              >
                {card.label}
              </div>

              <div
                style={{
                  fontSize: 28,
                  fontWeight: 800,
                  color: card.color,
                  marginTop: 5
                }}
              >
                {card.count}
              </div>

              <div style={{ fontSize: 11, color: card.color }}>
                Customers
              </div>
            </div>
          ))}
        </div>

        {/* CREDIT EXPOSURE SUMMARY */}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
            gap: 12,
            marginTop: 14
          }}
        >
          <div
            style={{
              border: '1px solid #e5e7eb',
              background: '#fff',
              padding: 13,
              borderRadius: 8
            }}
          >
            <div style={{ fontSize: 12, color: '#6b7280' }}>
              Total Outstanding
            </div>

            <strong style={{ fontSize: 21 }}>
              ₹{totalOutstanding.toLocaleString('en-IN')}
            </strong>
          </div>

          <div
            style={{
              border: '1px solid #e5e7eb',
              background: '#fff',
              padding: 13,
              borderRadius: 8
            }}
          >
            <div style={{ fontSize: 12, color: '#6b7280' }}>
              Total Credit Limit
            </div>

            <strong style={{ fontSize: 21 }}>
              ₹{totalCreditLimit.toLocaleString('en-IN')}
            </strong>
          </div>
        </div>

        {/* CUSTOMER RISK CARDS */}

        <h3
          style={{
            fontSize: 15,
            marginTop: 22,
            marginBottom: 12
          }}
        >
          Customer Credit Risk Analysis
        </h3>

        {catalog.customers.length === 0 ? (
          <p style={{ color: '#6b7280', fontSize: 13 }}>
            No customer records available.
          </p>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: 14
            }}
          >
            {catalog.customers.map((customer) => {
              const risk =
                calculateCustomerRisk(customer);

              const color =
                getRiskColor(risk.level);

              const background =
                getRiskBackground(risk.level);

              return (
                <div
                  key={customer.customer_id}
                  style={{
                    border: '1px solid #e5e7eb',
                    borderRadius: 9,
                    padding: 15,
                    background: '#fff'
                  }}
                >
                  {/* CUSTOMER HEADER */}

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 8
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: 14 }}>
                        {customer.name}
                      </strong>

                      <div
                        style={{
                          fontSize: 11,
                          color: '#6b7280',
                          marginTop: 3
                        }}
                      >
                        {customer.customer_id}
                      </div>
                    </div>

                    <span
                      style={{
                        background,
                        color,
                        padding: '5px 8px',
                        borderRadius: 20,
                        fontSize: 10,
                        fontWeight: 800,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {risk.level} RISK
                    </span>
                  </div>

                  {/* CREDIT UTILIZATION */}

                  <div style={{ marginTop: 16 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12,
                        marginBottom: 6
                      }}
                    >
                      <span style={{ color: '#6b7280' }}>
                        Credit Utilization
                      </span>

                      <strong style={{ color }}>
                        {risk.utilization === null
                          ? 'N/A'
                          : `${risk.utilization}%`}
                      </strong>
                    </div>

                    <div
                      style={{
                        height: 10,
                        width: '100%',
                        background: '#e5e7eb',
                        borderRadius: 20,
                        overflow: 'hidden'
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${
                            Math.min(
                              risk.utilization ?? 0,
                              100
                            )
                          }%`,
                          background: color,
                          borderRadius: 20,
                          transition: 'width 0.3s ease'
                        }}
                      />
                    </div>
                  </div>

                  {/* FINANCIAL DETAILS */}

                  <div
                    style={{
                      marginTop: 14,
                      fontSize: 12,
                      lineHeight: 2
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span style={{ color: '#6b7280' }}>
                        Current Due
                      </span>

                      <strong>
                        ₹{Number(
                          customer.current_due
                        ).toLocaleString('en-IN')}
                      </strong>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span style={{ color: '#6b7280' }}>
                        Credit Limit
                      </span>

                      <strong>
                        ₹{Number(
                          customer.credit_limit
                        ).toLocaleString('en-IN')}
                      </strong>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span style={{ color: '#6b7280' }}>
                        Available Credit
                      </span>

                      <strong style={{ color: '#15803d' }}>
                        {risk.available === null
                          ? 'N/A'
                          : `₹${risk.available.toLocaleString('en-IN')}`}
                      </strong>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span style={{ color: '#6b7280' }}>
                        Risk Score
                      </span>

                      <strong style={{ color }}>
                        {risk.score === null
                          ? 'N/A'
                          : `${risk.score}/100`}
                      </strong>
                    </div>
                  </div>

                  {/* RISK EXPLANATION */}

                  <div
                    style={{
                      marginTop: 10,
                      padding: 9,
                      background: background,
                      borderRadius: 6,
                      fontSize: 11,
                      color
                    }}
                  >
                    {risk.level === 'LOW' &&
                      'Customer credit utilization is within the low-risk range.'}

                    {risk.level === 'MEDIUM' &&
                      'Customer credit utilization is in the medium-risk range.'}

                    {risk.level === 'HIGH' &&
                      'Customer has high credit utilization. Human review is recommended.'}

                    {risk.level === 'UNKNOWN' &&
                      'Customer credit data needs verification.'}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* RISK METHODOLOGY */}

        <div
          style={{
            marginTop: 16,
            padding: 12,
            borderRadius: 7,
            background: '#f3f4f6',
            fontSize: 11,
            color: '#4b5563',
            lineHeight: 1.7
          }}
        >
          <strong>Risk Classification Method:</strong>

          <div>
            LOW: 0–40% credit utilization
          </div>

          <div>
            MEDIUM: Above 40% to 75%
          </div>

          <div>
            HIGH: Above 75%
          </div>

          <div style={{ marginTop: 5 }}>
            Risk score is based on current credit utilization.
            It is not a trained ML default-probability prediction.
          </div>
        </div>
      </section>

      {/* =====================================
          4. PRODUCT CATALOG
      ===================================== */}

      <section
        style={{
          marginTop: 20,
          border: '1px solid #e5e7eb',
          borderRadius: 8,
          padding: 16,
          background: '#fcfcfd'
        }}
      >
        <h2 style={{ marginTop: 0, fontSize: 17 }}>
          4. Live Product Catalog & Inventory
        </h2>

        {catalog.products.length === 0 ? (
          <p style={{ color: '#6b7280', fontSize: 13 }}>
            No products available.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 13
              }}
            >
              <thead>
                <tr style={{ background: '#f3f4f6' }}>
                  {[
                    'SKU',
                    'Product',
                    'Unit',
                    'Price',
                    'Available Stock'
                  ].map((heading) => (
                    <th
                      key={heading}
                      style={{
                        padding: 10,
                        textAlign: 'left',
                        borderBottom: '1px solid #e5e7eb'
                      }}
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {catalog.products.map((product) => (
                  <tr key={product.sku_code || product._id}>
                    <td style={{ padding: 10 }}>
                      {product.sku_code}
                    </td>

                    <td style={{ padding: 10 }}>
                      <strong>{product.name}</strong>
                    </td>

                    <td style={{ padding: 10 }}>
                      {product.unit}
                    </td>

                    <td style={{ padding: 10 }}>
                      ₹{product.price}
                    </td>

                    <td
                      style={{
                        padding: 10,
                        color:
                          Number(product.stock_qty) <= 5
                            ? '#dc2626'
                            : '#15803d',
                        fontWeight: 700
                      }}
                    >
                      {product.stock_qty}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>


      {/* =====================================
          5. INVENTORY INTELLIGENCE COMMAND CENTER
      ===================================== */}
      <section
        style={{
          marginTop: 22,
          border: '1px solid #e5e7eb',
          borderRadius: 10,
          padding: 18,
          background: '#ffffff'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 19 }}>5. Inventory Intelligence Command Center</h2>
            <p style={{ margin: '5px 0 0', color: '#6b7280', fontSize: 12 }}>Live stock alerts, historical demand and reorder recommendations</p>
          </div>
          <button type="button" onClick={loadInventoryIntelligence} disabled={inventoryLoading} style={{ padding: '8px 13px', border: '1px solid #d1d5db', borderRadius: 7, background: '#fff', cursor: inventoryLoading ? 'wait' : 'pointer' }}>
            {inventoryLoading ? 'Refreshing...' : 'Refresh Inventory'}
          </button>
        </div>

        {inventoryError && (
          <div style={{ marginTop: 12, padding: 10, borderRadius: 7, background: '#fee2e2', color: '#991b1b', fontSize: 13 }}>
            {inventoryError}. Check that the backend inventory routes are running.
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginTop: 16 }}>
          {[
            { label: 'Total Products', value: catalog.products.length, color: '#1d4ed8', bg: '#eff6ff' },
            { label: 'Low Stock Alerts', value: inventoryAlerts.length, color: '#b45309', bg: '#fffbeb' },
            { label: 'Out of Stock', value: inventoryAlerts.filter(item => Number(item.current_stock) === 0).length, color: '#b91c1c', bg: '#fef2f2' },
            { label: 'Reorder Required', value: reorderSummary.reorder_required || 0, color: '#6d28d9', bg: '#f5f3ff' },
            { label: 'Manual Review', value: reorderSummary.manual_review_required || 0, color: '#b45309', bg: '#fff7ed' }
          ].map(card => (
            <div key={card.label} style={{ padding: 14, borderRadius: 8, background: card.bg }}>
              <div style={{ color: card.color, fontSize: 12, fontWeight: 700 }}>{card.label}</div>
              <div style={{ color: card.color, fontSize: 27, fontWeight: 800, marginTop: 5 }}>{card.value}</div>
            </div>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 20 }}>
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 14, minWidth: 0 }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Low Stock Alerts</h3>
            <p style={{ margin: '0 0 10px', color: '#6b7280', fontSize: 11 }}>Alert threshold: 20 units or less</p>
            {inventoryLoading && inventoryAlerts.length === 0 ? <p style={{ color: '#6b7280', fontSize: 13 }}>Loading alerts...</p> : inventoryAlerts.length === 0 ? <p style={{ color: '#15803d', fontSize: 13 }}>No low-stock products detected.</p> : (
              <div style={{ display: 'grid', gap: 8 }}>
                {inventoryAlerts.map(item => (
                  <div key={item.sku_code} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: 9, borderRadius: 6, background: item.alert_level === 'OUT_OF_STOCK' ? '#fee2e2' : '#fffbeb' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ display: 'block', fontSize: 12 }}>{item.product_name}</strong>
                      <span style={{ color: '#6b7280', fontSize: 10 }}>{item.sku_code}</span>
                    </div>
                    <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <strong style={{ color: item.alert_level === 'OUT_OF_STOCK' ? '#b91c1c' : '#b45309', fontSize: 13 }}>{item.current_stock} {item.unit}</strong>
                      <div style={{ fontSize: 10, fontWeight: 700, color: item.alert_level === 'OUT_OF_STOCK' ? '#b91c1c' : '#92400e' }}>{item.alert_level.replaceAll('_', ' ')}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 14, minWidth: 0 }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Smart Reorder Agent Decisions</h3>
            <p style={{ margin: '0 0 10px', color: '#6b7280', fontSize: 11 }}>Analyzes {reorderSettings.historical_days || 30} days of approved orders, supplier lead time and safety stock.</p>
            {reorderRecommendations.length === 0 ? <p style={{ color: '#6b7280', fontSize: 13 }}>No agent recommendations available.</p> : (
              <div style={{ display: 'grid', gap: 8 }}>
                {reorderRecommendations.filter(item => item.status !== 'STOCK_HEALTHY').map(item => {
                  const tone = item.priority === 'CRITICAL' || item.priority === 'HIGH'
                    ? { bg: '#fef2f2', color: '#b91c1c' }
                    : item.priority === 'MEDIUM'
                      ? { bg: '#fffbeb', color: '#92400e' }
                      : { bg: '#f3f4f6', color: '#374151' };
                  return (
                    <div key={item.sku_code} style={{ padding: 9, borderRadius: 6, background: tone.bg }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 12 }}>{item.product_name}</strong>
                        <strong style={{ color: tone.color, fontSize: 11 }}>{item.priority} · {item.status.replaceAll('_', ' ')}</strong>
                      </div>
                      <div style={{ marginTop: 4, color: '#6b7280', fontSize: 10 }}>Stock: {item.current_stock} {item.unit} · Avg daily demand: {item.average_daily_demand}</div>
                      <div style={{ marginTop: 5, color: tone.color, fontSize: 11 }}>{item.action}</div>
                      <div style={{ marginTop: 4, fontSize: 11, fontWeight: 700, color: tone.color }}>
                        {item.recommended_reorder_quantity == null
                          ? 'Quantity: Manual review required'
                          : `Suggested quantity: ${item.recommended_reorder_quantity} ${item.unit}`}
                      </div>
                    </div>
                  );
                })}
                {reorderRecommendations.every(item => item.status === 'STOCK_HEALTHY') && <p style={{ color: '#15803d', fontSize: 13 }}>All products are healthy under current reorder settings.</p>}
              </div>
            )}
          </div>
        </div>

        <div style={{ marginTop: 18 }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>30-Day Demand Forecast</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 600 }}>
              <thead><tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                {['Product', 'Current Stock', 'Historical Demand', 'Avg. Daily Demand', 'Estimated Days Left', 'Suggested Reorder'].map(label => <th key={label} style={{ padding: 9, borderBottom: '1px solid #e5e7eb' }}>{label}</th>)}
              </tr></thead>
              <tbody>
                {demandForecast.map(item => (
                  <tr key={item.sku_code}>
                    <td style={{ padding: 9, borderBottom: '1px solid #f3f4f6' }}><strong>{item.product_name}</strong><div style={{ color: '#6b7280', fontSize: 10 }}>{item.sku_code}</div></td>
                    <td style={{ padding: 9, borderBottom: '1px solid #f3f4f6' }}>{item.current_stock} {item.unit}</td>
                    <td style={{ padding: 9, borderBottom: '1px solid #f3f4f6' }}>{item.historical_demand}</td>
                    <td style={{ padding: 9, borderBottom: '1px solid #f3f4f6' }}>{item.average_daily_demand}</td>
                    <td style={{ padding: 9, borderBottom: '1px solid #f3f4f6' }}>{item.estimated_days_of_stock_remaining == null ? 'Insufficient history' : `${item.estimated_days_of_stock_remaining} days`}</td>
                    <td style={{ padding: 9, borderBottom: '1px solid #f3f4f6', color: item.reorder_required ? '#6d28d9' : '#15803d', fontWeight: 700 }}>{item.recommended_reorder_quantity} {item.unit}</td>
                  </tr>
                ))}
                {demandForecast.length === 0 && <tr><td colSpan="6" style={{ padding: 12, color: '#6b7280' }}>No forecast data available.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <p style={{ margin: '12px 0 0', color: '#6b7280', fontSize: 10 }}>Forecast and reorder decisions are rule-based estimates from historical approved orders, not trained machine-learning predictions. Recommendations are advisory and do not place purchase orders automatically. Products without demand history are sent for manual review instead of receiving an invented reorder quantity.</p>
      </section>
      {/* =====================================
    5. SUPPLIER MANAGEMENT DASHBOARD
===================================== */}

<section
  style={{
    marginTop: 22,
    border: '1px solid #e5e7eb',
    borderRadius: 10,
    padding: 18,
    background: '#fcfcfd'
  }}
>
  <div
    style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 10
    }}
  >
    <div>
      <h2 style={{ margin: 0, fontSize: 19 }}>
        5. Smart Supplier Management
      </h2>

      <p style={{ color: '#6b7280', fontSize: 12 }}>
        Supplier directory, product sourcing and AI recommendations
      </p>
    </div>

    <button
      type="button"
      onClick={loadSuppliers}
      disabled={supplierLoading}
      style={{
        padding: '8px 14px',
        border: '1px solid #d1d5db',
        borderRadius: 6,
        background: '#fff',
        cursor: 'pointer'
      }}
    >
      {supplierLoading ? 'Loading...' : 'Refresh Suppliers'}
    </button>
  </div>

  {supplierError && (
    <p style={{ color: '#dc2626' }}>
      {supplierError}
    </p>
  )}

  {/* SUPPLIER SUMMARY */}

  <div
    style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))',
      gap: 12,
      marginTop: 15
    }}
  >
    <div style={{
      padding: 16,
      background: '#eff6ff',
      borderRadius: 8
    }}>
      <strong>Total Suppliers</strong>
      <h2 style={{ color: '#2563eb' }}>
        {suppliers.length}
      </h2>
    </div>

    <div style={{
      padding: 16,
      background: '#ecfdf5',
      borderRadius: 8
    }}>
      <strong>Products Covered</strong>
      <h2 style={{ color: '#15803d' }}>
        {new Set(
          suppliers.flatMap(s =>
            (s.products || []).map(p => p.sku_code)
          )
        ).size}
      </h2>
    </div>
  </div>

  {/* SUPPLIER DIRECTORY */}

  <h3 style={{ marginTop: 22 }}>
    Supplier Directory
  </h3>

  {suppliers.length === 0 ? (
    <p>No suppliers found.</p>
  ) : (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(250px,1fr))',
        gap: 14
      }}
    >
      {suppliers.map(supplier => (
        <div
          key={supplier.supplier_id || supplier._id}
          style={{
            padding: 15,
            background: '#fff',
            border: '1px solid #e5e7eb',
            borderRadius: 9
          }}
        >
          <h3 style={{ marginTop: 0 }}>
            {supplier.name}
          </h3>

          <p>Supplier ID: {supplier.supplier_id}</p>
          <p>Phone: {supplier.phone}</p>
          <p>Email: {supplier.email}</p>
          <p>Address: {supplier.address}</p>

          <strong>Products supplied:</strong>

          {(supplier.products || []).map(product => (
            <div
              key={product.sku_code}
              style={{
                marginTop: 8,
                padding: 9,
                background: '#f9fafb',
                borderRadius: 6,
                fontSize: 12
              }}
            >
              <strong>{product.sku_code}</strong>
              <div>Purchase Price: ₹{product.purchase_price}</div>
              <div>Lead Time: {product.lead_time_days} days</div>
              <div>Minimum Order: {product.min_order_qty}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )}

  {/* LIVE SUPPLIER COMPARISON AND RECOMMENDATION */}

  <div
    style={{
      marginTop: 25,
      padding: 16,
      background: '#fff',
      border: '1px solid #dbeafe',
      borderRadius: 9
    }}
  >
    <div style={{ marginBottom: 14 }}>
      <h3 style={{ margin: '0 0 5px' }}>Smart Supplier Comparison</h3>
      <p style={{ margin: 0, color: '#6b7280', fontSize: 12 }}>
        Compares active suppliers mapped to the selected SKU using live database records.
      </p>
    </div>

    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))',
        gap: 12,
        alignItems: 'end'
      }}
    >
      <div>
        <label htmlFor="supplier-product-select" style={{ display: 'block', fontSize: 12, fontWeight: 700 }}>
          Select Product
        </label>
        <select
          id="supplier-product-select"
          value={selectedSku}
          onChange={(e) => {
            setSelectedSku(e.target.value);
            setSupplierRecommendation(null);
            setSupplierError('');
          }}
          disabled={catalog.products.length === 0 || supplierRecommendationLoading}
          style={{
            display: 'block',
            width: '100%',
            padding: 10,
            marginTop: 6,
            border: '1px solid #d1d5db',
            borderRadius: 6,
            background: '#fff'
          }}
        >
          {catalog.products.length === 0 && <option value="">No products available</option>}
          {catalog.products.map((product) => (
            <option key={product.sku_code} value={product.sku_code}>
              {product.name} ({product.sku_code})
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="supplier-order-quantity" style={{ display: 'block', fontSize: 12, fontWeight: 700 }}>
          Required Quantity (optional)
        </label>
        <input
          id="supplier-order-quantity"
          type="number"
          min="1"
          step="1"
          value={supplierQuantity}
          onChange={(e) => setSupplierQuantity(e.target.value)}
          placeholder="e.g. 50"
          style={{
            display: 'block',
            width: '100%',
            boxSizing: 'border-box',
            padding: 10,
            marginTop: 6,
            border: '1px solid #d1d5db',
            borderRadius: 6
          }}
        />
      </div>

      <button
        type="button"
        onClick={() => loadSupplierRecommendation(selectedSku, supplierQuantity)}
        disabled={!selectedSku || supplierRecommendationLoading}
        style={{
          padding: 11,
          background: supplierRecommendationLoading ? '#93c5fd' : '#2563eb',
          color: '#fff',
          border: 'none',
          borderRadius: 6,
          cursor: supplierRecommendationLoading ? 'wait' : 'pointer',
          fontWeight: 700
        }}
      >
        {supplierRecommendationLoading ? 'Comparing suppliers...' : 'Compare & Find Best'}
      </button>
    </div>

    {supplierRecommendationLoading && (
      <p role="status" style={{ color: '#2563eb', fontSize: 13, marginTop: 14 }}>
        Fetching current supplier prices, delivery times and ratings...
      </p>
    )}

    {supplierError && (
      <p role="alert" style={{ color: '#b91c1c', fontSize: 13, marginTop: 14 }}>
        {supplierError}
      </p>
    )}

    {!supplierRecommendationLoading && supplierRecommendation && supplierRecommendation.total_suppliers === 0 && (
      <div style={{ marginTop: 16, padding: 14, background: '#fff7ed', borderRadius: 7, color: '#9a3412' }}>
        <strong>No matching suppliers found.</strong>
        <p style={{ margin: '5px 0 0', fontSize: 12 }}>
          {supplierRecommendation.message || 'No active supplier is currently mapped to this product.'}
        </p>
      </div>
    )}

    {supplierRecommendation?.recommended_supplier && (
      <>
        <div
          style={{
            marginTop: 16,
            padding: 16,
            background: '#ecfdf5',
            border: '1px solid #86efac',
            borderRadius: 8
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <span style={{ color: '#15803d', fontSize: 11, fontWeight: 800, textTransform: 'uppercase' }}>
                Best match · Recommended supplier
              </span>
              <h2 style={{ margin: '5px 0', color: '#166534', fontSize: 21 }}>
                {supplierRecommendation.recommended_supplier.name}
              </h2>
              <p style={{ margin: 0, color: '#166534', fontSize: 12 }}>
                {supplierRecommendation.recommended_supplier.supplier_id}
                {supplierRecommendation.recommended_supplier.recommendation_reasons?.length
                  ? ` · ${supplierRecommendation.recommended_supplier.recommendation_reasons.join(' · ')}`
                  : ''}
              </p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <strong style={{ display: 'block', color: '#166534', fontSize: 25 }}>
                {supplierRecommendation.recommended_supplier.recommendation_score}/100
              </strong>
              <span style={{ color: '#166534', fontSize: 11 }}>Recommendation score</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 14, fontSize: 13 }}>
            <span><strong>Price:</strong> ₹{supplierRecommendation.recommended_supplier.purchase_price}</span>
            <span><strong>Delivery:</strong> {supplierRecommendation.recommended_supplier.lead_time_days} days</span>
            <span><strong>MOQ:</strong> {supplierRecommendation.recommended_supplier.min_order_qty}</span>
            <span><strong>Rating:</strong> {supplierRecommendation.recommended_supplier.rating == null ? 'Not available' : `${supplierRecommendation.recommended_supplier.rating}/5`}</span>
            <span><strong>Reliability:</strong> {supplierRecommendation.recommended_supplier.reliability_score == null ? 'Not available' : `${supplierRecommendation.recommended_supplier.reliability_score}/100`}</span>
          </div>
        </div>

        <div style={{ marginTop: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <h4 style={{ margin: 0 }}>Supplier Comparison ({supplierRecommendation.total_suppliers})</h4>
            <span style={{ color: '#6b7280', fontSize: 11 }}>
              Scoring: {Object.entries(supplierRecommendation.scoring_weights || {})
                .map(([key, value]) => `${key.replace('_score', '').replaceAll('_', ' ')} ${value}`)
                .join(' · ')}
            </span>
          </div>

          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                  {['Rank', 'Supplier', 'Purchase Price', 'Delivery', 'MOQ', 'Rating', 'Reliability', 'Score', 'Status'].map((heading) => (
                    <th key={heading} style={{ padding: 10, borderBottom: '1px solid #e5e7eb', whiteSpace: 'nowrap' }}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(supplierRecommendation.ranked_suppliers || []).map((supplier, index) => {
                  const isRecommended = supplier.supplier_id === supplierRecommendation.recommended_supplier.supplier_id;
                  return (
                    <tr key={supplier.supplier_id} style={{ background: isRecommended ? '#f0fdf4' : '#fff' }}>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>{index + 1}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9', fontWeight: 700 }}>
                        {supplier.name}
                        <div style={{ color: '#6b7280', fontWeight: 400, fontSize: 10 }}>{supplier.supplier_id}</div>
                      </td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>₹{supplier.purchase_price}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>{supplier.lead_time_days} days</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>
                        {supplier.min_order_qty}
                        {supplier.meets_moq === false && <div style={{ color: '#b91c1c', fontSize: 10 }}>Below MOQ</div>}
                      </td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>{supplier.rating == null ? '—' : `${supplier.rating}/5`}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>{supplier.reliability_score == null ? '—' : `${supplier.reliability_score}/100`}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9', fontWeight: 800 }}>{supplier.recommendation_score}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>
                        {isRecommended
                          ? <span style={{ color: '#15803d', fontWeight: 800 }}>Recommended</span>
                          : <span style={{ color: '#6b7280' }}>Alternative</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </>
    )}

    <p style={{ color: '#6b7280', fontSize: 10, margin: '12px 0 0' }}>
      Scores are calculated from available supplier data. Missing rating or reliability values are not treated as zero; unavailable metrics are excluded and the remaining weights are normalized. Recommendations are advisory and do not place purchase orders.
    </p>
  </div>

</section>

      {/* =====================================
          FOOTER
      ===================================== */}

      <footer
        style={{
          textAlign: 'center',
          marginTop: 24,
          padding: 14,
          borderTop: '1px solid #e5e7eb',
          color: '#6b7280',
          fontSize: 12
        }}
      >
        Smart Distributor Order & Credit Agent
        {' • '}
        Infer-a-Thon 2026
      </footer>

    </div>
  );
}

