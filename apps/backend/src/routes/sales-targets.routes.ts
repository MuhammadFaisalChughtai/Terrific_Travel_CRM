import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requirePermissions } from '../middleware/rbac.middleware';
import {
  getTeams,
  assignTeamMember,
  listTargets,
  getMySummary,
  upsertTarget,
  deleteTarget,
  submitExplanation,
  reviewExplanation,
  getAwards,
  evaluateAwards,
} from '../controllers/sales-targets.controller';

const router = Router();

router.use(authMiddleware as any);

// Personal target progress, pending missed-target explanations & awards spotlight
router.get('/my-summary', requirePermissions('targets:view_own', 'targets:manage_team', 'targets:manage_all') as any, getMySummary);

// Team structure & assignment
router.get('/teams', requirePermissions('targets:manage_all', 'targets:manage_team', 'targets:view_own') as any, getTeams);
router.patch('/teams/assign', requirePermissions('targets:manage_all') as any, assignTeamMember);

// Targets list, create/update, delete
router.get('/', requirePermissions('targets:view_own', 'targets:manage_team', 'targets:manage_all') as any, listTargets);
router.post('/', requirePermissions('targets:manage_all', 'targets:manage_team') as any, upsertTarget);
router.delete('/:id', requirePermissions('targets:manage_all', 'targets:manage_team') as any, deleteTarget);

// Missed-target explanation submission & manager/admin review
router.post('/:id/explanation', requirePermissions('targets:view_own', 'targets:manage_team', 'targets:manage_all') as any, submitExplanation);
router.patch('/:id/review', requirePermissions('targets:manage_all', 'targets:manage_team') as any, reviewExplanation);

// Awards & Hall of Fame
router.get('/awards', requirePermissions('targets:view_own', 'targets:manage_team', 'targets:manage_all') as any, getAwards);
router.post('/awards/evaluate', requirePermissions('targets:manage_all', 'targets:manage_team') as any, evaluateAwards);

export default router;
