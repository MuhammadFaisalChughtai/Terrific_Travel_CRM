import { Response } from 'express';
import { asyncHandler } from '../middleware/async.middleware';
import { AuthenticatedRequest } from '../middleware/auth.middleware';
import { leavesService } from '../services/leaves.service';

export const getMyLeaveSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await leavesService.getMyLeaveSummary(req.user!.id);
  res.status(200).json({ success: true, data });
});

export const applyForLeave = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await leavesService.applyForLeave(req.user!.id, req.body);
  res.status(201).json({
    success: true,
    data,
    message: 'Leave application submitted for approval.',
  });
});

export const cancelMyLeaveRequest = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const result = await leavesService.cancelMyPendingRequest(req.user!.id, id);
  res.status(200).json(result);
});

export const getAllEmployeeBalances = asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const data = await leavesService.getAllEmployeeBalances();
  res.status(200).json({ success: true, data });
});

export const getAllLeaveRequests = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await leavesService.getAllLeaveRequests(req.query as any);
  res.status(200).json({ success: true, data });
});

export const getAllLeaveDeductions = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await leavesService.getAllLeaveDeductions(req.query as any);
  res.status(200).json({ success: true, data });
});

export const approveLeaveRequest = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { reviewNotes } = req.body || {};
  const data = await leavesService.approveLeaveRequest(id, req.user!.id, reviewNotes);
  res.status(200).json({
    success: true,
    data,
    message: 'Leave request approved and synchronized with attendance.',
  });
});

export const rejectLeaveRequest = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { reviewNotes } = req.body || {};
  const data = await leavesService.rejectLeaveRequest(id, req.user!.id, reviewNotes);
  res.status(200).json({
    success: true,
    data,
    message: 'Leave request rejected.',
  });
});
