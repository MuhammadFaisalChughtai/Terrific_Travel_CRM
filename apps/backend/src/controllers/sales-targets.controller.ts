import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/async.middleware';
import { AuthenticatedRequest } from '../middleware/auth.middleware';
import { salesTargetsService } from '../services/sales-targets.service';
import { TargetPeriodType } from '@prisma/client';

export const getTeams = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.getTeams(user);
  res.status(200).json({ success: true, data });
});

export const assignTeamMember = asyncHandler(async (req: Request, res: Response) => {
  const { agentId, managerId } = req.body;
  const data = await salesTargetsService.assignTeamMember(agentId, managerId || null);
  res.status(200).json({ success: true, data });
});

export const listTargets = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.listTargets(user, {
    periodType: req.query.periodType as string | undefined,
    periodKey: req.query.periodKey as string | undefined,
    level: req.query.level as string | undefined,
    status: req.query.status as string | undefined,
    mineOnly: req.query.mineOnly as string | undefined,
  });
  res.status(200).json({ success: true, data });
});

export const getMySummary = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.getMySummary(user);
  res.status(200).json({ success: true, data });
});

export const upsertTarget = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.upsertTarget(user, req.body);
  res.status(200).json({ success: true, data });
});

export const deleteTarget = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.deleteTarget(user, req.params.id);
  res.status(200).json({ success: true, data });
});

export const submitExplanation = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.submitExplanation(user, req.params.id, req.body);
  res.status(200).json({ success: true, data });
});

export const reviewExplanation = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const data = await salesTargetsService.reviewExplanation(user, req.params.id, req.body);
  res.status(200).json({ success: true, data });
});

export const getAwards = asyncHandler(async (req: Request, res: Response) => {
  const data = await salesTargetsService.getAwards({
    periodType: req.query.periodType as string | undefined,
    periodKey: req.query.periodKey as string | undefined,
  });
  res.status(200).json({ success: true, data });
});

export const evaluateAwards = asyncHandler(async (req: Request, res: Response) => {
  const periodType = ((req.body.periodType || 'DAILY') as string).toUpperCase() as TargetPeriodType;
  const periodKey = req.body.periodKey as string | undefined;
  const data = await salesTargetsService.evaluateAndIssueAwards(periodType, periodKey);
  res.status(200).json({ success: true, data });
});
