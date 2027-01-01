import { Request, Response } from 'express';
import { dashboardService } from '../services/dashboard.service';
import { asyncHandler } from '../middleware/async.middleware';
import { AuthenticatedRequest } from '../middleware/auth.middleware';

import { prisma } from '../config';

async function resolveUserFilter(user?: AuthenticatedRequest['user']) {
  if (!user) {
    return { isAdmin: false, isAgent: false, agentId: undefined, userId: undefined };
  }

  const cleanRoles = (user.roles || []).map((r: any) => {
    const raw = typeof r === 'string' ? r : r?.name || '';
    return raw.toUpperCase().replace(/[\s_-]+/g, '');
  });

  const isAdmin = cleanRoles.some((r: string) =>
    ['ADMIN', 'SUPERADMIN', 'ADMINISTRATOR', 'ROOT'].includes(r)
  );

  const isManager = !isAdmin && cleanRoles.some((r: string) => r.includes('MANAGER') || r === 'FLIGHTEXECUTIVE');

  const isAgent = !isAdmin && !isManager && cleanRoles.some((r: string) => r.includes('AGENT'));

  let agentId: string | undefined = user.agentId || undefined;

  if (isAgent) {
    if (!agentId) {
      try {
        const conditions: any[] = [];
        if (user.email) {
          conditions.push({ email: { equals: user.email, mode: 'insensitive' } });
          conditions.push({ payrollEmail: { equals: user.email, mode: 'insensitive' } });
        }
        const userFullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
        if (userFullName) {
          conditions.push({ name: { equals: userFullName, mode: 'insensitive' } });
        }
        if (conditions.length > 0) {
          const agent = await prisma.agent.findFirst({
            where: { OR: conditions },
            select: { id: true },
          });
          if (agent) {
            agentId = agent.id;
            if (user.id) {
              await prisma.user.update({
                where: { id: user.id },
                data: { agentId: agent.id },
              }).catch(() => {});
            }
          }
        }
      } catch (err) {
        // Continue gracefully if lookup fails
      }
    }
  }

  return {
    isAdmin,
    isManager,
    isAgent,
    agentId: (isAgent || isManager) ? agentId : undefined,
    userId: user.id,
  };
}

export const getStats = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const { isAgent, agentId, userId } = await resolveUserFilter(user);

  const result = await dashboardService.getStats({
    isAgent,
    agentId,
    userId,
  });
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getTrends = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const { isAgent, agentId, userId } = await resolveUserFilter(user);

  const result = await dashboardService.getTrends({
    isAgent,
    agentId,
    userId,
  });
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getStatsByPeriod = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const { isAgent, agentId, userId } = await resolveUserFilter(user);

  const rawPeriod = req.query.period as string;
  const validPeriods = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'custom', 'all'] as const;
  type Period = typeof validPeriods[number];

  const period: Period = validPeriods.includes(rawPeriod as Period)
    ? (rawPeriod as Period)
    : 'all';

  const dateOptions = {
    date: typeof req.query.date === 'string' ? req.query.date : undefined,
    month: typeof req.query.month === 'string' ? req.query.month : undefined,
    year: typeof req.query.year === 'string' ? req.query.year : undefined,
    quarter: typeof req.query.quarter === 'string' ? req.query.quarter : undefined,
    startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
    endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
  };

  const result = await dashboardService.getStatsByPeriod(
    period,
    {
      isAgent,
      agentId,
      userId,
    },
    dateOptions,
  );
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getCustomerPendingBookings = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const isAdmin = user?.roles.includes('SUPER_ADMIN') || user?.roles.includes('ADMIN');

  if (!isAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Only administrators can view customer pending bookings.',
    });
  }

  const period = req.query.period as string | undefined;
  const search = req.query.search as string | undefined;

  const result = await dashboardService.getCustomerPendingBookings(period, search);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getCancellationDeadlines = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const { isAdmin, isAgent, agentId } = await resolveUserFilter(user);

  const type = req.query.type as string | undefined;
  const urgency = req.query.urgency as string | undefined;
  const status = req.query.status as string | undefined;
  const search = req.query.search as string | undefined;

  const result = await dashboardService.getCancellationDeadlines({
    type,
    urgency,
    status,
    search,
    agentId: isAgent ? agentId : undefined,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getMissingHotelConfirmations = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const userFilters = await resolveUserFilter(user);

  const result = await dashboardService.getMissingHotelConfirmations({
    isAdmin: userFilters.isAdmin,
    isManager: userFilters.isManager,
    isAgent: userFilters.isAgent,
    agentId: userFilters.agentId,
    userId: userFilters.userId,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const updateHotelConfirmationNumber = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const userFilters = await resolveUserFilter(user);
  const { accommodationId } = req.params;
  const { hotelConfirmationNumber } = req.body;

  const result = await dashboardService.updateHotelConfirmationNumber(
    accommodationId,
    hotelConfirmationNumber,
    userFilters
  );

  res.status(200).json({
    success: true,
    data: result,
    message: 'Hotel confirmation number updated successfully.',
  });
});

export const getCustomerPaymentPendingAlerts = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as AuthenticatedRequest).user;
  const userFilters = await resolveUserFilter(user);
  const search = req.query.search as string | undefined;

  const result = await dashboardService.getCustomerPaymentPendingAlerts({
    isAdmin: userFilters.isAdmin,
    isManager: userFilters.isManager,
    isAgent: userFilters.isAgent,
    agentId: userFilters.agentId,
    userId: userFilters.userId,
    search,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

