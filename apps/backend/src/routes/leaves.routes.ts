import { Router } from 'express';
import {
  getMyLeaveSummary,
  applyForLeave,
  cancelMyLeaveRequest,
  getAllEmployeeBalances,
  getAllLeaveRequests,
  getAllLeaveDeductions,
  approveLeaveRequest,
  rejectLeaveRequest,
} from '../controllers/leaves.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { requirePermissions } from '../middleware/rbac.middleware';

const router = Router();

router.use(authMiddleware as any);

// Employee self-service routes (strictly scoped to req.user's own leave records)
router.get('/my-summary', requirePermissions('leaves:apply', 'leaves:read', 'leaves:manage') as any, getMyLeaveSummary);
router.post('/apply', requirePermissions('leaves:apply', 'leaves:manage') as any, applyForLeave);
router.delete('/my-requests/:id', requirePermissions('leaves:apply', 'leaves:manage') as any, cancelMyLeaveRequest);

// Organization-wide Leave Management & Approval routes (controlled via Dynamic PBAC)
router.get('/admin/balances', requirePermissions('leaves:read', 'leaves:manage') as any, getAllEmployeeBalances);
router.get('/admin/requests', requirePermissions('leaves:read', 'leaves:manage') as any, getAllLeaveRequests);
router.get('/admin/deductions', requirePermissions('leaves:read', 'leaves:manage') as any, getAllLeaveDeductions);
router.patch('/:id/approve', requirePermissions('leaves:manage') as any, approveLeaveRequest);
router.patch('/:id/reject', requirePermissions('leaves:manage') as any, rejectLeaveRequest);

export default router;
