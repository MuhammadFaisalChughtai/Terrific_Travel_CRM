import { Router } from 'express';
import { register, login, refresh, logout, verifyEmail, me } from '../controllers/auth.controller';
import { validationMiddleware } from '../middleware/validation.middleware';
import { authMiddleware } from '../middleware/auth.middleware';
import { createRateLimiter } from '../middleware/rate-limit.middleware';
import { RegisterDto } from '../dto/auth/register.dto';
import { LoginDto } from '../dto/auth/login.dto';

const router = Router();

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: 25,
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please wait 15 minutes and try again.',
});

router.post('/register', authRateLimiter, validationMiddleware(RegisterDto), register);
router.post('/login', authRateLimiter, validationMiddleware(LoginDto), login);
router.post('/refresh', refresh);
router.post('/logout', logout);
router.post('/verify', verifyEmail);
router.get('/me', authMiddleware as any, me);

export default router;
