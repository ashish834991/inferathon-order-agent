
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
require("dotenv").config();

const connectDB = require("./config/db");
const seedRoutes = require("./routes/seedRoutes");
const orderRoutes = require("./routes/orderRoutes");

const app = express();
const PORT = process.env.PORT || 5000;

// =====================================
// 1. CORS CONFIGURATION
// =====================================

const allowedOrigins = [
  "http://localhost:5173",
  "https://inferathon-order-agent-2.onrender.com",
  ...(process.env.FRONTEND_URL || "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean)
];

const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests without an Origin header
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.error("Blocked by CORS:", origin);
    return callback(new Error("Not allowed by CORS: " + origin));
  },

  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS"
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization"
  ],

  credentials: true,
  optionsSuccessStatus: 204
};

// =====================================
// 2. MIDDLEWARE
// =====================================

app.use(cors(corsOptions));

app.use(helmet());

app.use(express.json({ limit: "2mb" }));

app.use(express.urlencoded({ extended: true }));

// =====================================
// 3. RATE LIMITING
// =====================================

app.use(
  "/api/",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      message: "Too many requests, please try again later."
    }
  })
);

// =====================================
// 4. DATABASE CONNECTION
// =====================================

connectDB();

// =====================================
// 5. HEALTH CHECK
// =====================================

app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Smart Distributor Order & Credit Agent API",
    status: "Running"
  });
});

app.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    status: "OK",
    timestamp: new Date().toISOString()
  });
});

// =====================================
// 6. API ROUTES
// =====================================

app.use("/api/seed", seedRoutes);

app.use("/api/orders", orderRoutes);

// =====================================
// 7. 404 HANDLER
// =====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
    path: req.originalUrl
  });
});

// =====================================
// 8. GLOBAL ERROR HANDLER
// =====================================

app.use((err, _req, res, _next) => {
  console.error("Unhandled Error:", err);

  const statusCode =
    err instanceof multer.MulterError
      ? 400
      : err.statusCode || err.status || 500;

  const isClientError =
    statusCode >= 400 && statusCode < 500;

  const message =
    process.env.NODE_ENV === "production" && !isClientError
      ? "Internal server error"
      : err.message;

  res.status(statusCode).json({
    success: false,
    message
  });
});

// =====================================
// 9. START SERVER
// =====================================

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
