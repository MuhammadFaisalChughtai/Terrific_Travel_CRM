import { Response } from "express";
import { asyncHandler } from "../middleware/async.middleware";
import { AuthenticatedRequest } from "../middleware/auth.middleware";
import { refundRequestsService } from "../services/refund-requests.service";

function getClientIp(req: AuthenticatedRequest): string | undefined {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress;
}

export const createRefundRequest = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await refundRequestsService.createRefundRequest(
      req.body,
      req.user!,
      getClientIp(req),
    );
    res.status(201).json({
      success: true,
      data: result,
    });
  },
);

export const listRefundRequests = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await refundRequestsService.listRefundRequests(
      req.query,
      req.user!,
    );
    res.status(200).json({
      success: true,
      data: result,
    });
  },
);

export const getRefundRequestById = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await refundRequestsService.getRefundRequestById(
      req.params.id,
      req.user!,
    );
    res.status(200).json({
      success: true,
      data: result,
    });
  },
);

export const approveRefundRequest = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await refundRequestsService.approveRefundRequest(
      req.params.id,
      req.user!,
      getClientIp(req),
      req.body?.transactionReference,
    );
    res.status(200).json({
      success: true,
      data: result,
    });
  },
);

export const rejectRefundRequest = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await refundRequestsService.rejectRefundRequest(
      req.params.id,
      req.body?.reason,
      req.user!,
      getClientIp(req),
    );
    res.status(200).json({
      success: true,
      data: result,
    });
  },
);

export const createDirectAdminRefund = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await refundRequestsService.createDirectAdminRefund(
      req.body,
      req.user!,
      getClientIp(req),
    );
    res.status(201).json({
      success: true,
      data: result,
    });
  },
);
