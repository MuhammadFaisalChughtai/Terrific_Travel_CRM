import { Router } from 'express';
import { checkIn, checkOut, startBreak, endBreak, getTodayStatus, getAllAttendance, updateAttendance } from '../controllers/attendance.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { requirePermissions } from '../middleware/rbac.middleware';

const router = Router();

router.use(authMiddleware as any);

// Agent & Staff own attendance routes
router.post('/check-in', requirePermissions('attendance:log', 'attendance:manage') as any, checkIn);
router.post('/check-out', requirePermissions('attendance:log', 'attendance:manage') as any, checkOut);
router.post('/start-break', requirePermissions('attendance:log', 'attendance:manage') as any, startBreak);
router.post('/end-break', requirePermissions('attendance:log', 'attendance:manage') as any, endBreak);
router.get('/today', requirePermissions('attendance:log', 'attendance:read', 'attendance:manage') as any, getTodayStatus);

// Staff Auditing Sheet & Management routes (Dynamic PBAC)
router.get('/admin/all', requirePermissions('attendance:read', 'attendance:manage') as any, getAllAttendance);
router.patch('/admin/:id', requirePermissions('attendance:manage') as any, updateAttendance);

export default router;
