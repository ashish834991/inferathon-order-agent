import { useEffect, useState } from 'react';
import {
  fetchOrders,
  fetchCatalogAndCustomers,
  submitOrder,
  reviewOrder
} from './api/orderApi';

const SAMPLE_PROMPTS = [
  '5 peti masala noodles aur 2 box biscuits bhejdo',
  'Need 40 peti masala noodles urgently for Sharma Traders',
  '3 dabba namkeen aur 10 packet atta chahiye'
];

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api').replace(/\/+$/, '');

async function fetchOrderDetail(orderId) {
  const res = await fetch(`${API_BASE}/orders/${encodeURIComponent(orderId)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to load order detail');
  return data.data || data;
}

export default function App() {
  const [orders, setOrders] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [catalog, setCatalog] = useState({ products: [], customers: [] });

  const [inputMode, setInputMode] = useState('text');
  const [customerId, setCustomerId] = useState('');
  const [rawText, setRawText] = useState(SAMPLE_PROMPTS[0]);
  const [file, setFile] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');

  const [loading, setLoading] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');

  async function loadOrderDetail(orderId) {
    if (!orderId) {
      setSelectedDetail(null);
      return;
    }
    try {
      const detail = await fetchOrderDetail(orderId);
      setSelectedDetail(detail);
    } catch {
      setSelectedDetail(null);
    }
  }

  async function loadAll(filter = statusFilter, preferredId = selectedOrderId) {
    try {
      setError('');
      const [ordersList, meta] = await Promise.all([
        fetchOrders(filter),
        fetchCatalogAndCustomers()
      ]);
      setOrders(ordersList);
      setCatalog(meta);

      const targetId =
        ordersList.find((o) => o.order_id === preferredId)?.order_id ||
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

  useEffect(() => {
    loadAll(statusFilter, selectedOrderId);
  }, [statusFilter]);

  const activeOrder =
    selectedDetail?.order ||
    orders.find((o) => o.order_id === selectedOrderId) ||
    null;

  const activeAudit =
    selectedDetail?.audit_trail ||
    activeOrder?.audit_trail ||
    activeOrder?.auditTrail ||
    [];

  const activeItems =
    activeOrder?.items ||
    activeOrder?.line_items ||
    activeOrder?.extracted_items ||
    [];

  const activeFlags =
    activeOrder?.flags ||
    activeOrder?.rule_flags ||
    activeOrder?.warnings ||
    [];

  async function handleSelectOrder(orderId) {
    setSelectedOrderId(orderId);
    await loadOrderDetail(orderId);
  }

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

    const createdOrder = result?.order || result?.data?.order || result?.data || result;
    const createdId = createdOrder?.order_id || createdOrder?.orderId || result?.order_id;
    const createdStatus = createdOrder?.status || result?.status || 'DONE';

    setBanner(`Order ${createdId ?? 'created'} processed (${createdStatus})`);
    setSelectedDetail(
      result?.order ? result : createdOrder ? { order: createdOrder } : result
    );
    setFile(null);
    await loadAll(statusFilter, createdId);
  } catch (err) {
    setError(err.message);
  } finally {
    setLoading(false);
  }
}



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
      setBanner(`Order ${activeOrder.order_id} -> ${result?.order?.status || action}`);
      setSelectedDetail(result);
      await loadAll(statusFilter, activeOrder.order_id);
    } catch (err) {
      setError(err.message);
    } finally {
      setReviewLoading(false);
    }
  }

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 1200, margin: '0 auto', padding: 20, textAlign: 'left' }}>
      <header style={{ marginBottom: 20, borderBottom: '1px solid #ddd', paddingBottom: 12 }}>
        <h1 style={{ margin: 0, fontSize: 24 }}>
          Smart Distributor Order & Credit Agent
        </h1>
        <p style={{ margin: '4px 0 0', color: '#555', fontSize: 14 }}>
          Infer-a-Thon Track 1 • Multi-format SIE Extraction, Credit/Stock Rules & Human Approval
        </p>
      </header>

      {error && (
        <div style={{ background: '#fee2e2', color: '#991b1b', padding: 10, borderRadius: 6, marginBottom: 14 }}>
          {error}
        </div>
      )}
      {banner && (
        <div style={{ background: '#dcfce7', color: '#166534', padding: 10, borderRadius: 6, marginBottom: 14 }}>
          {banner}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 20 }}>
        <section style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 16 }}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>1. Incoming Order Intake</h2>

          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {['text', 'audio', 'document'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setInputMode(mode)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: '1px solid #d1d5db',
                  background: inputMode === mode ? '#111827' : '#fff',
                  color: inputMode === mode ? '#fff' : '#111827',
                  cursor: 'pointer',
                  textTransform: 'capitalize'
                }}
              >
                {mode}
              </button>
            ))}
          </div>

          <form onSubmit={handleCreateOrder}>
            <div style={{ marginBottom: 10 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4 }}>
                Retailer / Customer (Optional auto-detect)
              </label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                style={{ width: '100%', padding: 8, borderRadius: 6, border: '1px solid #d1d5db' }}
              >
                <option value="">Auto-detect from message</option>
                {catalog.customers.map((c) => (
                  <option key={c.customer_id} value={c.customer_id}>
                    {c.name} ({c.customer_id}) — Due ₹{c.current_due}/₹{c.credit_limit}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 10 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4 }}>
                {inputMode === 'audio'
                  ? 'Audio Transcript / Voice Note Text'
                  : inputMode === 'document'
                  ? 'Bill / Invoice Text or Notes'
                  : 'Messy Order Text (Hindi / Hinglish / English)'}
              </label>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="e.g., 5 peti masala noodles aur 2 box biscuits bhejdo"
                style={{ width: '100%', padding: 8, borderRadius: 6, border: '1px solid #d1d5db' }}
              />
            </div>

            {(inputMode === 'audio' || inputMode === 'document') && (
              <div style={{ marginBottom: 10 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4 }}>
                  Attach File (Audio / Image / PDF)
                </label>
                <input
                  type="file"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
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

            <button
              type="submit"
              disabled={loading}
              style={{
                width: '100%',
                padding: 10,
                borderRadius: 6,
                border: 'none',
                background: '#2563eb',
                color: '#fff',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {loading ? 'Agent Processing...' : 'Run Order Agent'}
            </button>
          </form>
        </section>

        <section style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>2. Processed Orders ({orders.length})</h2>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ padding: 6, borderRadius: 6, border: '1px solid #d1d5db' }}
            >
              <option value="">All Statuses</option>
              <option value="APPROVED">APPROVED</option>
              <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>

          <div style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid #f3f4f6', borderRadius: 6, marginBottom: 14 }}>
            {orders.length === 0 ? (
              <p style={{ padding: 12, color: '#6b7280', margin: 0 }}>Koi order nahi mila.</p>
            ) : (
              orders.map((ord) => {
                const lang = ord.detected_language || ord.language || 'hinglish';
                return (
                  <div
                    key={ord.order_id}
                    onClick={() => handleSelectOrder(ord.order_id)}
                    style={{
                      padding: '10px 12px',
                      borderBottom: '1px solid #f3f4f6',
                      cursor: 'pointer',
                      background: activeOrder?.order_id === ord.order_id ? '#eff6ff' : '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}
                  >
                    <div>
                      <strong>{ord.order_id}</strong> • {ord.customer_name || ord.customer_id || 'Retailer'}
                      <div style={{ fontSize: 12, color: '#6b7280' }}>
                        ₹{ord.total_amount ?? 0} • Lang: {lang}
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        padding: '3px 8px',
                        borderRadius: 999,
                        background:
                          ord.status === 'APPROVED'
                            ? '#dcfce7'
                            : ord.status === 'PENDING_APPROVAL'
                            ? '#fef9c3'
                            : '#fee2e2',
                        color:
                          ord.status === 'APPROVED'
                            ? '#166534'
                            : ord.status === 'PENDING_APPROVAL'
                            ? '#854d0e'
                            : '#991b1b'
                      }}
                    >
                      {ord.status}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {activeOrder && (
            <div style={{ background: '#fafafa', padding: 12, borderRadius: 6, border: '1px solid #e5e7eb' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    {activeOrder.order_id} — {activeOrder.decision || activeOrder.status}
                  </h3>
                  <small style={{ color: '#555' }}>
                    Input: "{activeOrder.raw_input || activeOrder.rawText || activeOrder.text || 'N/A'}"
                  </small>
                </div>

                {(activeOrder.requires_human_approval || activeOrder.status === 'PENDING_APPROVAL') && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      disabled={reviewLoading}
                      onClick={() => handleReview('APPROVE')}
                      style={{ padding: '6px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={reviewLoading}
                      onClick={() => handleReview('REJECT')}
                      style={{ padding: '6px 12px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>

              <div style={{ marginTop: 10 }}>
                <strong style={{ fontSize: 13 }}>Extracted Line Items:</strong>
                {activeItems.length === 0 ? (
                  <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>No line items stored.</div>
                ) : (
                  <ul style={{ margin: '6px 0', paddingLeft: 18, fontSize: 13 }}>
                    {activeItems.map((it, idx) => (
                      <li key={idx}>
                        {it.requested_qty ?? it.qty ?? 1} {it.requested_unit || it.unit || ''} •{' '}
                        <strong>{it.product_name || it.name || it.raw_segment}</strong> ({it.sku_code || 'Unmatched'}) — ₹
                        {it.line_total ?? it.amount ?? 0} (conf: {it.confidence ?? 'N/A'})
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {activeFlags.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <strong style={{ fontSize: 13 }}>Rule Flags:</strong>
                  <ul style={{ margin: '4px 0', paddingLeft: 18, fontSize: 12, color: '#991b1b' }}>
                    {activeFlags.map((f, idx) => (
                      <li key={idx}>
                        [{f.severity || 'WARN'}] {f.code || 'RULE'}: {f.message || JSON.stringify(f)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {activeAudit.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <strong style={{ fontSize: 13 }}>Audit Trail:</strong>
                  <ul style={{ margin: '4px 0', paddingLeft: 18, fontSize: 12, color: '#374151' }}>
                    {activeAudit.map((a, idx) => (
                      <li key={a._id || idx}>
                        {a.step} ({a.capability_used}) → <strong>{a.status}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <section style={{ marginTop: 20, border: '1px solid #e5e7eb', borderRadius: 8, padding: 16, background: '#fcfcfd' }}>
        <h2 style={{ marginTop: 0, fontSize: 17 }}>3. Live Credit & Catalog Snapshot</h2>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div>
            <strong style={{ fontSize: 13 }}>Retailers (Due / Limit)</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {catalog.customers.map((c) => {
                const avail = Math.max(0, (c.credit_limit || 0) - (c.current_due || 0));
                return (
                  <li key={c.customer_id}>
                    <strong>{c.name}</strong> ({c.customer_id}) — Due ₹{c.current_due} / ₹{c.credit_limit} (Avail: ₹{avail})
                  </li>
                );
              })}
            </ul>
          </div>
          <div>
            <strong style={{ fontSize: 13 }}>Products (Stock & Price)</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {catalog.products.map((p) => (
                <li key={p.sku_code || p._id}>
                  <strong>{p.name}</strong> ({p.sku_code}) — Stock: {p.stock_qty} {p.unit} • ₹{p.price}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}