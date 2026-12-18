const express = require("express");
const ChatController = require("../controllers/ChatController");
const router = express.Router();
router.get("/history", ChatController.history);
router.post("/message", ChatController.send);
router.delete("/history", ChatController.clear);
module.exports = router;
