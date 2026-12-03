const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api').replace(/\/+$/, '');
export async function fetchOrders(status = '') {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`${API_BASE}/orders${query}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to load orders');
  return data.data || data.orders || [];
}

export async function fetchCatalogAndCustomers() {
  const res = await fetch(`${API_BASE}/orders/meta/catalog`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to load catalog');
  return data.data || { products: [], customers: [] };
}

export async function submitOrder(payload) {
  let options;
  if (payload.file) {
    const formData = new FormData();
    formData.append('file', payload.file);
    formData.append('raw_text', payload.raw_text || '');
    formData.append('input_type', payload.input_type || 'document');
    if (payload.customer_id) formData.append('customer_id', payload.customer_id);
    options = { method: 'POST', body: formData };
  } else {
    options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    };
  }

  const res = await fetch(`${API_BASE}/orders`, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to create order');
  return data.data;
}

export async function reviewOrder(orderId, action, note = '') {
  const res = await fetch(`${API_BASE}/orders/${encodeURIComponent(orderId)}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      note,
      reviewerNote: note,
      reviewer_note: note
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to review order');
  return data.data || data;
}