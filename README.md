# Smart Distributor Order & Credit Agent

Agentic order intake, extraction, credit/stock rule evaluation, and human-in-the-loop approval system for Indian FMCG/retail distributors (Infer-a-Thon Track 1).

## Key Capabilities
- **Multi-Format & Multi-Lingual Intake:** Accepts messy Hinglish/Hindi/English text orders plus audio and document uploads (`multipart/form-data`).
- **Semantic Information Extraction (SIE):** Parses line items, quantities, units, and match confidence against catalog SKUs.
- **Deterministic Rule Engine:** Evaluates retailer credit limits (`current_due + total_amount`), product stock availability, and high-value thresholds (`INFO`, `WARN`, `BLOCK`).
- **Human-in-the-Loop & Audit Trail:** Routes risky or borderline orders to `PENDING_APPROVAL` for `APPROVE` / `REJECT` actions and logs every step in `AuditLog`.

## Tech Stack
- **Frontend:** React (Vite)
- **Backend:** Node.js, Express.js, Mongoose
- **Database:** MongoDB Atlas

## Run Locally
1. Backend:
   ```bash
   cd backend
   npm install
   npm run dev