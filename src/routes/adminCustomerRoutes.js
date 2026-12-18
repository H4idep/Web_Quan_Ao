const express = require("express");
const AdminOrderController = require("../controllers/AdminOrderController");

const CustomerController = require("../controllers/CustomerController");
const { requireAdmin } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(requireAdmin);

router.param("id", (req, res, next, id) => {
    if (
        !/^[1-9]\d{0,9}$/.test(id) ||
        BigInt(id) > 4294967295n
    ) {
        return res.status(400).send("Mã khách hàng không hợp lệ.");
    }

    return next();
});
router.param("customerId", (req, res, next, id) => {
    if (!/^[1-9]\d{0,9}$/.test(id) || BigInt(id) > 4294967295n) {
        return res.status(400).send("Mã khách hàng không hợp lệ.");
    }
    return next();
});
router.param("orderId", (req, res, next, id) => {
    if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
        return res.status(400).send("Mã đơn hàng không hợp lệ.");
    }
    return next();
});

router.get("/", CustomerController.index);
router.get("/:customerId/orders/:orderId", AdminOrderController.customerOrderDetail);
router.get("/:id", CustomerController.detail);
router.post("/:id/update", CustomerController.update);
router.post("/:id/status", CustomerController.changeStatus);

module.exports = router;
