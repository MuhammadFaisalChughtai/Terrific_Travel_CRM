import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requirePermissions } from '../middleware/rbac.middleware';
import {
  getMyFines,
  getAllFines,
  issueFine,
  waiveFine,
  updateFine
} from '../controllers/fine.controller';

const router = Router();

router.use(authMiddleware as any);

// Agent Portal route
router.get('/my-fines', getMyFines);

// Staff Fines & Penalties management routes (Dynamic PBAC)
router.get('/admin/all', requirePermissions('attendance:manage') as any, getAllFines);
router.post('/admin/issue', requirePermissions('attendance:manage') as any, issueFine);
router.patch('/admin/:id/waive', requirePermissions('attendance:manage') as any, waiveFine);
router.patch('/admin/:id', requirePermissions('attendance:manage') as any, updateFine);

export default router;
