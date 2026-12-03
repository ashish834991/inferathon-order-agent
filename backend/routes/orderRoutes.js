const express = require('express');
const router = express.Router();
const upload = require('../middleware/uploadMiddleware');
const {
  createOrder,
  getOrders,
  getOrderById,
  reviewOrder,
  getCatalogAndCustomers
} = require('../controllers/orderController');

router.post('/', upload.single('file'), createOrder);
router.get('/', getOrders);
router.get('/meta/catalog', getCatalogAndCustomers);
router.get('/:orderId', getOrderById);
router.post('/:orderId/review', reviewOrder);

module.exports = router;
