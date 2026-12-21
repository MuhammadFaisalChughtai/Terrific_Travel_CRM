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
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.middleware';
import { ForbiddenException, UnauthorizedException } from '../middleware/error.middleware';
import { Response, NextFunction } from 'express';

const router = Router();

router.use(authMiddleware as any);

// Strict Admin & Manager check (excludes Agents and Flight Executives so employees only see their own leaves)
const requireAdminOrManagerOnly = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new UnauthorizedException('Unauthorized.'));
  const clean = (r: string) => (r || '').toUpperCase().replace(/[\s_-]+/g, '');
  const roles = (req.user.roles || []).map(clean);
  const allowed = roles.some((r) =>
    ['ADMIN', 'SUPERADMIN', 'ROOT', 'ADMINISTRATOR', 'MANAGER', 'BRANCHMANAGER'].includes(r)
  );
  if (!allowed) {
    return next(new ForbiddenException('Forbidden: Only Administrators and Managers can access organization-wide leave management.'));
  }
  return next();
};

// Employee self-service routes (strictly scoped to req.user's own leave records)
router.get('/my-summary', getMyLeaveSummary);
router.post('/apply', applyForLeave);
router.delete('/my-requests/:id', cancelMyLeaveRequest);

// Organization-wide Leave Management & Approval routes (Admin & Manager ONLY)
router.get('/admin/balances', requireAdminOrManagerOnly as any, getAllEmployeeBalances);
router.get('/admin/requests', requireAdminOrManagerOnly as any, getAllLeaveRequests);
router.get('/admin/deductions', requireAdminOrManagerOnly as any, getAllLeaveDeductions);
router.patch('/:id/approve', requireAdminOrManagerOnly as any, approveLeaveRequest);
router.patch('/:id/reject', requireAdminOrManagerOnly as any, rejectLeaveRequest);

export default router;
