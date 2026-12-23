import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware";
import { requireRoles } from "../middleware/rbac.middleware";
import {
  approveRefundRequest,
  createDirectAdminRefund,
  createRefundRequest,
  getRefundRequestById,
  listRefundRequests,
  rejectRefundRequest,
} from "../controllers/refund-requests.controller";

const router = Router();

// Agent & Admin: create a pending_approval refund request (server forces pending_approval)
router.post("/", authMiddleware as any, createRefundRequest);

// Admin only: direct refund entry bypassing pending_approval queue
router.post(
  "/direct",
  authMiddleware as any,
  requireRoles("ADMIN", "SUPER_ADMIN") as any,
  createDirectAdminRefund,
);

// Agent & Admin: list refund requests (RBAC scoped in service: agents see own, admins see all)
router.get("/", authMiddleware as any, listRefundRequests);

// Agent & Admin: view single refund request (RBAC checked in service)
router.get("/:id", authMiddleware as any, getRefundRequestById);

// Admin only: approve pending refund request & idempotently post to booking ledger
router.post(
  "/:id/approve",
  authMiddleware as any,
  requireRoles("ADMIN", "SUPER_ADMIN") as any,
  approveRefundRequest,
);

// Admin only: reject pending refund request with mandatory reason
router.post(
  "/:id/reject",
  authMiddleware as any,
  requireRoles("ADMIN", "SUPER_ADMIN") as any,
  rejectRefundRequest,
);

export default router;
