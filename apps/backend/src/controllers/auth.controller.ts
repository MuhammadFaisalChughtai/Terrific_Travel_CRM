import { Request, Response } from 'express';
import { authService } from '../services/auth.service';
import { asyncHandler } from '../middleware/async.middleware';
import { AuthenticatedRequest } from '../middleware/auth.middleware';

export const register = asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.register(req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const isDesktopBridge =
    req.headers['x-client-type'] === 'desktop-bridge' ||
    req.body?.clientType === 'desktop-bridge' ||
    (typeof req.headers['user-agent'] === 'string' &&
      req.headers['user-agent'].includes('TerrificTravelBridge'));

  const result = await authService.login(req.body, { isDesktopBridge });
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  const result = await authService.refresh(refreshToken);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  const result = await authService.logout(refreshToken);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const verifyEmail = asyncHandler(async (req: Request, res: Response) => {
  const token = req.query.token as string;
  const result = await authService.verifyEmail(token);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const me = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  res.status(200).json({
    success: true,
    data: req.user,
  });
});
