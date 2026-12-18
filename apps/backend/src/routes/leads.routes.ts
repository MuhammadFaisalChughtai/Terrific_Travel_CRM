import { Router } from 'express';
import {
  getLeads,
  getLeadById,
  createLead,
  updateLead,
  deleteLead,
  handleInboundLeadWebhook,
  verifyMetaWebhookHandshake,
  syncWebsiteLeadsController,
} from '../controllers/leads.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { createRateLimiter } from '../middleware/rate-limit.middleware';

const router = Router();

const leadWebhookRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000, // 10 minutes
  maxRequests: 30,
  keyPrefix: 'leads-webhook',
  message: 'Too many lead webhook requests. Please try again later.',
});

// Inbound webhook for Meta Lead Ads / n8n automation (secured by webhook secret token + rate limit)
router.get('/webhook', leadWebhookRateLimiter, verifyMetaWebhookHandshake);
router.post('/webhook', leadWebhookRateLimiter, handleInboundLeadWebhook);

// Protect all other lead routes with authentication middleware
router.use(authMiddleware as any);

router.post('/sync-website', syncWebsiteLeadsController);
router.get('/', getLeads);
router.get('/:id', getLeadById);
router.post('/', createLead);
router.put('/:id', updateLead);
router.delete('/:id', deleteLead);

export default router;
