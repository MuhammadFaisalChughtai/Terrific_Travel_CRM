import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requirePermissions } from '../middleware/rbac.middleware';
import {
  getMyBonuses,
  getAllBonuses,
  issueBonus,
  updateBonus
} from '../controllers/bonus.controller';

const router = Router();

router.use(authMiddleware as any);

// Agent Portal route
router.get('/my-bonuses', getMyBonuses);

// Staff Bonuses & Rewards management routes (Dynamic PBAC)
router.get('/admin/all', requirePermissions('attendance:manage') as any, getAllBonuses);
router.post('/admin/issue', requirePermissions('attendance:manage') as any, issueBonus);
router.patch('/admin/:id', requirePermissions('attendance:manage') as any, updateBonus);

export default router;
