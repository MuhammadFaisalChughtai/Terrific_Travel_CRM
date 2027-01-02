import { prisma } from '../config';
import {
  TargetPeriodType,
  TargetLevel,
  TargetStatus,
  SalesAwardType,
} from '@prisma/client';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '../middleware/error.middleware';
import { calculateBookingFinancials } from '../utils/booking-financials';

function formatYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatYM(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getMondayOfWeek(anchor: Date): Date {
  const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function getISOWeekKey(d: Date): string {
  const monday = getMondayOfWeek(d);
  // ISO week number using Thursday of that week
  const thursday = new Date(monday);
  thursday.setDate(monday.getDate() + 3);
  const yearStart = new Date(thursday.getFullYear(), 0, 1);
  const weekNo = Math.ceil(
    ((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7
  );
  return `${thursday.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function resolvePeriodBounds(
  periodType: TargetPeriodType,
  rawKey?: string
): { periodKey: string; periodStart: Date; periodEnd: Date } {
  const now = new Date();

  if (periodType === TargetPeriodType.DAILY) {
    const m = rawKey?.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const y = m ? Number(m[1]) : now.getFullYear();
    const mo = m ? Number(m[2]) - 1 : now.getMonth();
    const day = m ? Number(m[3]) : now.getDate();
    const start = new Date(y, mo, day, 0, 0, 0, 0);
    const end = new Date(y, mo, day, 23, 59, 59, 999);
    return { periodKey: formatYMD(start), periodStart: start, periodEnd: end };
  }

  if (periodType === TargetPeriodType.WEEKLY) {
    let monday: Date;
    const weekMatch = rawKey?.trim().match(/^(\d{4})-W(\d{2})$/i);
    const ymdMatch = rawKey?.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (weekMatch) {
      const year = Number(weekMatch[1]);
      const week = Number(weekMatch[2]);
      const jan4 = new Date(year, 0, 4);
      const week1Monday = getMondayOfWeek(jan4);
      monday = new Date(week1Monday);
      monday.setDate(week1Monday.getDate() + (week - 1) * 7);
    } else if (ymdMatch) {
      monday = getMondayOfWeek(
        new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]))
      );
    } else {
      monday = getMondayOfWeek(now);
    }
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate(), 0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);
    return { periodKey: getISOWeekKey(start), periodStart: start, periodEnd: end };
  }

  // MONTHLY
  const ymMatch = rawKey?.trim().match(/^(\d{4})-(\d{2})/);
  const y = ymMatch ? Number(ymMatch[1]) : now.getFullYear();
  const mo = ymMatch ? Number(ymMatch[2]) - 1 : now.getMonth();
  const start = new Date(y, mo, 1, 0, 0, 0, 0);
  const end = new Date(y, mo + 1, 0, 23, 59, 59, 999);
  return { periodKey: formatYM(start), periodStart: start, periodEnd: end };
}

function cleanRole(r: any): string {
  const raw = typeof r === 'string' ? r : r?.name || '';
  return raw.toUpperCase().replace(/[\s_-]+/g, '');
}

function isUserAdmin(user: any): boolean {
  const roles = (user?.roles || []).map(cleanRole);
  return roles.some((r: string) =>
    ['ADMIN', 'SUPERADMIN', 'ADMINISTRATOR', 'ROOT'].includes(r)
  );
}

function hasPerm(user: any, perm: string): boolean {
  if (isUserAdmin(user)) return true;
  const perms: string[] = user?.permissions || [];
  return perms.includes('*') || perms.includes('all') || perms.includes(perm);
}

export class SalesTargetsService {
  /**
   * Resolves the Agent record linked to the authenticated User.
   */
  async resolveUserAgentId(user: any): Promise<string | null> {
    if (!user) return null;
    if (user.agentId) return user.agentId;

    const conditions: any[] = [];
    if (user.email) {
      conditions.push({ email: { equals: user.email, mode: 'insensitive' } });
      conditions.push({ payrollEmail: { equals: user.email, mode: 'insensitive' } });
    }
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    if (fullName) {
      conditions.push({ name: { equals: fullName, mode: 'insensitive' } });
    }
    if (conditions.length === 0) return null;

    const agent = await prisma.agent.findFirst({
      where: { OR: conditions },
      select: { id: true },
    });
    return agent?.id || null;
  }

  /**
   * Computes live bookings count & net profit per agentId in a date range.
   */
  async computeAgentMetrics(
    start: Date,
    end: Date,
    agentIds?: string[]
  ): Promise<Map<string, { bookingsCount: number; totalProfit: number }>> {
    const where: any = {
      status: { not: 'CANCELLED' },
      OR: [
        { bookingDate: { gte: start, lte: end } },
        { bookingDate: null, createdAt: { gte: start, lte: end } },
      ],
    };

    const bookings = await prisma.booking.findMany({
      where,
      include: {
        agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
        createdBy: { select: { agentId: true } },
        assignedTo: { select: { agentId: true } },
        user: { select: { agentId: true } },
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
        additionalServices: true,
        bookingVendorPayments: true,
        transactions: true,
      },
    });

    const allowedSet = agentIds && agentIds.length > 0 ? new Set(agentIds) : null;
    const map = new Map<string, { bookingsCount: number; totalProfit: number }>();

    for (const b of bookings) {
      const effectiveAgentId =
        b.agentId ||
        (b as any).assignedTo?.agentId ||
        (b as any).createdBy?.agentId ||
        (b as any).user?.agentId ||
        null;
      if (!effectiveAgentId) continue;
      if (allowedSet && !allowedSet.has(effectiveAgentId)) continue;

      const fin = calculateBookingFinancials(b);
      const curr = map.get(effectiveAgentId) || { bookingsCount: 0, totalProfit: 0 };
      curr.bookingsCount += 1;
      curr.totalProfit = Math.round((curr.totalProfit + (fin.netProfit || 0)) * 100) / 100;
      map.set(effectiveAgentId, curr);
    }

    return map;
  }

  /**
   * Enriches SalesTarget rows with live achieved metrics, percentages, and auto-transitions
   * ended periods to ACHIEVED or MISSED_PENDING_EXPLANATION.
   */
  private async enrichTargets(targets: any[]) {
    if (targets.length === 0) return [];

    // Group queries by distinct periodStart_periodEnd window to minimize DB queries
    const windows = new Map<string, { start: Date; end: Date }>();
    for (const t of targets) {
      const wKey = `${new Date(t.periodStart).getTime()}_${new Date(t.periodEnd).getTime()}`;
      if (!windows.has(wKey)) {
        windows.set(wKey, {
          start: new Date(t.periodStart),
          end: new Date(t.periodEnd),
        });
      }
    }

    const metricsByWindow = new Map<
      string,
      Map<string, { bookingsCount: number; totalProfit: number }>
    >();
    for (const [wKey, win] of windows.entries()) {
      metricsByWindow.set(wKey, await this.computeAgentMetrics(win.start, win.end));
    }

    // Load active agents & team member lists for any TEAM targets
    const managerIds = Array.from(
      new Set(
        targets
          .filter((t) => t.level === TargetLevel.TEAM && t.managerId)
          .map((t) => t.managerId as string)
      )
    );
    const teamMembersByManager = new Map<string, string[]>();
    let allActiveAgentIds: string[] = [];
    if (managerIds.length > 0) {
      const allActive = await prisma.agent.findMany({
        where: { OR: [{ jobStatus: 'Active' }, { jobStatus: 'ACTIVE' }] },
        select: { id: true, managerId: true },
      });
      allActiveAgentIds = allActive.map((a) => a.id);
      for (const m of allActive) {
        if (!m.managerId) continue;
        const list = teamMembersByManager.get(m.managerId) || [];
        list.push(m.id);
        teamMembersByManager.set(m.managerId, list);
      }
    }

    const now = new Date();
    const enriched: any[] = [];

    for (const t of targets) {
      const wKey = `${new Date(t.periodStart).getTime()}_${new Date(t.periodEnd).getTime()}`;
      const metricsMap = metricsByWindow.get(wKey)!;

      let achievedBookings = 0;
      let achievedProfit = 0;
      let allocatedBookings = 0;
      let allocatedProfit = 0;

      if (t.level === TargetLevel.TEAM && t.managerId) {
        const assignedMembers = teamMembersByManager.get(t.managerId) || [];
        const childAgentIds = (t.childTargets || []).map((c: any) => c.agentId).filter(Boolean);

        // If specific team members or child targets exist, scope strictly to them + manager.
        // If no team members have been explicitly mapped yet, include all active agents so
        // the team target automatically reflects all bookings for the target month/week/day.
        const teamIds =
          assignedMembers.length > 0 || childAgentIds.length > 0
            ? new Set<string>([t.managerId, ...assignedMembers, ...childAgentIds])
            : new Set<string>([t.managerId, ...allActiveAgentIds]);

        for (const aid of teamIds) {
          const m = metricsMap.get(aid);
          if (m) {
            achievedBookings += m.bookingsCount;
            achievedProfit += m.totalProfit;
          }
        }
        for (const child of t.childTargets || []) {
          allocatedBookings += Number(child.targetBookings) || 0;
          allocatedProfit += Number(child.targetProfit) || 0;
        }
      } else if (t.agentId) {
        const m = metricsMap.get(t.agentId);
        if (m) {
          achievedBookings = m.bookingsCount;
          achievedProfit = m.totalProfit;
        }
      }

      achievedProfit = Math.round(achievedProfit * 100) / 100;
      allocatedProfit = Math.round(allocatedProfit * 100) / 100;

      const hasBookingsGoal = (t.targetBookings || 0) > 0;
      const hasProfitGoal = (t.targetProfit || 0) > 0;

      const bookingsPercent = hasBookingsGoal
        ? Math.round((achievedBookings / t.targetBookings) * 100)
        : 100;
      const profitPercent = hasProfitGoal
        ? Math.round((achievedProfit / t.targetProfit) * 100)
        : 100;

      const overallPercent =
        hasBookingsGoal && hasProfitGoal
          ? Math.round((bookingsPercent + profitPercent) / 2)
          : hasBookingsGoal
            ? bookingsPercent
            : hasProfitGoal
              ? profitPercent
              : 100;

      const isAchieved =
        (!hasBookingsGoal || achievedBookings >= t.targetBookings) &&
        (!hasProfitGoal || achievedProfit >= t.targetProfit) &&
        (hasBookingsGoal || hasProfitGoal);

      const isPeriodEnded = new Date(t.periodEnd).getTime() < now.getTime();
      let effectiveStatus: TargetStatus = t.status;

      // Auto-sync status when period ends or target is achieved live
      if (isAchieved && effectiveStatus !== TargetStatus.ACHIEVED) {
        effectiveStatus = TargetStatus.ACHIEVED;
        await prisma.salesTarget
          .update({ where: { id: t.id }, data: { status: TargetStatus.ACHIEVED } })
          .catch(() => {});
      } else if (
        isPeriodEnded &&
        !isAchieved &&
        effectiveStatus === TargetStatus.IN_PROGRESS
      ) {
        effectiveStatus = TargetStatus.MISSED_PENDING_EXPLANATION;
        await prisma.salesTarget
          .update({
            where: { id: t.id },
            data: { status: TargetStatus.MISSED_PENDING_EXPLANATION },
          })
          .catch(() => {});
      }

      enriched.push({
        ...t,
        status: effectiveStatus,
        achievedBookings,
        achievedProfit,
        allocatedBookings,
        allocatedProfit,
        bookingsPercent,
        profitPercent,
        overallPercent,
        isAchieved,
        isPeriodEnded,
        isHighSalesConsultant: isAchieved && overallPercent >= 100,
      });
    }

    return enriched;
  }

  /**
   * Lists managers and agents with their team mapping.
   */
  async getTeams(user: any) {
    const canManageAll = hasPerm(user, 'targets:manage_all');
    const canManageTeam = hasPerm(user, 'targets:manage_team');
    const myAgentId = await this.resolveUserAgentId(user);

    const agents = await prisma.agent.findMany({
      where: {
        OR: [{ jobStatus: 'Active' }, { jobStatus: 'ACTIVE' }],
      },
      select: {
        id: true,
        name: true,
        email: true,
        designation: true,
        department: true,
        managerId: true,
        manager: { select: { id: true, name: true, email: true } },
        users: {
          select: {
            id: true,
            userRoles: { select: { role: { select: { name: true } } } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    const formatted = agents.map((a) => {
      const roleNames = a.users.flatMap((u) =>
        u.userRoles.map((ur) => ur.role.name)
      );
      const isManagerRole = roleNames.some((rn) => {
        const up = cleanRole(rn);
        return (
          up.includes('MANAGER') ||
          up === 'ADMIN' ||
          up === 'SUPERADMIN'
        );
      });
      return {
        id: a.id,
        name: a.name,
        email: a.email,
        designation: a.designation,
        department: a.department,
        managerId: a.managerId,
        manager: a.manager,
        roles: Array.from(new Set(roleNames)),
        isManager: isManagerRole,
      };
    });

    // If Manager (not Admin), scope team list to their own team + themselves
    const visibleAgents =
      canManageAll
        ? formatted
        : canManageTeam && myAgentId
          ? formatted.filter((a) => a.id === myAgentId || a.managerId === myAgentId)
          : formatted.filter((a) => a.id === myAgentId);

    const managers = formatted.filter((a) => a.isManager);

    return {
      agents: visibleAgents,
      allAgents: canManageAll ? formatted : visibleAgents,
      managers,
      myAgentId,
    };
  }

  /**
   * Assigns an agent to a manager's team (Admin only).
   */
  async assignTeamMember(agentId: string, managerId: string | null) {
    if (managerId && agentId === managerId) {
      throw new BadRequestException('An agent cannot be their own manager.');
    }
    const updated = await prisma.agent.update({
      where: { id: agentId },
      data: { managerId: managerId || null },
      select: {
        id: true,
        name: true,
        managerId: true,
        manager: { select: { id: true, name: true } },
      },
    });
    return updated;
  }

  /**
   * Lists sales targets scoped by role & filters.
   */
  async listTargets(
    user: any,
    query: {
      periodType?: string;
      periodKey?: string;
      level?: string;
      status?: string;
      mineOnly?: string;
    }
  ) {
    const canManageAll = hasPerm(user, 'targets:manage_all');
    const canManageTeam = hasPerm(user, 'targets:manage_team');
    const myAgentId = await this.resolveUserAgentId(user);

    const where: any = {};

    if (query.periodType && ['DAILY', 'WEEKLY', 'MONTHLY'].includes(query.periodType.toUpperCase())) {
      where.periodType = query.periodType.toUpperCase() as TargetPeriodType;
    }
    if (query.periodKey && query.periodKey.trim()) {
      where.periodKey = query.periodKey.trim();
    }
    if (query.level && ['TEAM', 'AGENT'].includes(query.level.toUpperCase())) {
      where.level = query.level.toUpperCase() as TargetLevel;
    }
    if (query.status && query.status !== 'ALL') {
      where.status = query.status as TargetStatus;
    }

    if (query.mineOnly === 'true' || (!canManageAll && !canManageTeam)) {
      if (!myAgentId) return [];
      where.agentId = myAgentId;
    } else if (!canManageAll && canManageTeam) {
      if (!myAgentId) return [];
      const teamMembers = await prisma.agent.findMany({
        where: { managerId: myAgentId },
        select: { id: true },
      });
      const teamIds = teamMembers.map((m) => m.id);
      where.OR = [
        { managerId: myAgentId },
        { agentId: myAgentId },
        ...(teamIds.length > 0 ? [{ agentId: { in: teamIds } }] : []),
      ];
    }

    const targets = await prisma.salesTarget.findMany({
      where,
      include: {
        agent: { select: { id: true, name: true, email: true, designation: true, managerId: true } },
        manager: { select: { id: true, name: true, email: true, designation: true } },
        assignedBy: { select: { id: true, firstName: true, lastName: true } },
        reviewedBy: { select: { id: true, firstName: true, lastName: true } },
        parentTarget: { select: { id: true, periodKey: true, targetBookings: true, targetProfit: true } },
        childTargets: {
          select: {
            id: true,
            agentId: true,
            targetBookings: true,
            targetProfit: true,
            status: true,
            agent: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ periodStart: 'desc' }, { createdAt: 'desc' }],
    });

    return this.enrichTargets(targets);
  }

  /**
   * Dashboard & self-service summary for logged-in user:
   * - Current Daily, Weekly, Monthly targets
   * - Any missed targets pending explanation
   * - Recent Sales Awards spotlight
   */
  async getMySummary(user: any) {
    const myAgentId = await this.resolveUserAgentId(user);
    const now = new Date();
    const dailyKey = resolvePeriodBounds(TargetPeriodType.DAILY).periodKey;
    const weeklyKey = resolvePeriodBounds(TargetPeriodType.WEEKLY).periodKey;
    const monthlyKey = resolvePeriodBounds(TargetPeriodType.MONTHLY).periodKey;

    let myTargets: any[] = [];
    let pendingExplanations: any[] = [];

    if (myAgentId) {
      const rawTargets = await prisma.salesTarget.findMany({
        where: {
          agentId: myAgentId,
          level: TargetLevel.AGENT,
          OR: [
            { periodType: TargetPeriodType.DAILY, periodKey: dailyKey },
            { periodType: TargetPeriodType.WEEKLY, periodKey: weeklyKey },
            { periodType: TargetPeriodType.MONTHLY, periodKey: monthlyKey },
            {
              periodEnd: { lt: now },
              status: { in: [TargetStatus.IN_PROGRESS, TargetStatus.MISSED_PENDING_EXPLANATION] },
            },
          ],
        },
        include: {
          agent: { select: { id: true, name: true, email: true } },
          manager: { select: { id: true, name: true } },
          assignedBy: { select: { id: true, firstName: true, lastName: true } },
          reviewedBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { periodStart: 'desc' },
      });

      const enriched = await this.enrichTargets(rawTargets);
      myTargets = enriched.filter(
        (t) =>
          (t.periodType === TargetPeriodType.DAILY && t.periodKey === dailyKey) ||
          (t.periodType === TargetPeriodType.WEEKLY && t.periodKey === weeklyKey) ||
          (t.periodType === TargetPeriodType.MONTHLY && t.periodKey === monthlyKey)
      );
      pendingExplanations = enriched.filter(
        (t) => t.status === TargetStatus.MISSED_PENDING_EXPLANATION
      );
    }

    // Recent awards spotlight (latest Agent of the Day, Week, Month, High Sales Consultant)
    const recentAwards = await prisma.salesAward.findMany({
      include: {
        agent: { select: { id: true, name: true, designation: true } },
      },
      orderBy: { awardedAt: 'desc' },
      take: 12,
    });

    // Live Daily / Weekly / Monthly tracking matrix for Admins (all managers & agents) and Managers (own team)
    const canManageAll = hasPerm(user, 'targets:manage_all');
    const canManageTeam = hasPerm(user, 'targets:manage_team');
    let trackingRows: any[] = [];

    if (canManageAll || canManageTeam) {
      let scopeWhere: any = {
        OR: [
          { periodType: TargetPeriodType.DAILY, periodKey: dailyKey },
          { periodType: TargetPeriodType.WEEKLY, periodKey: weeklyKey },
          { periodType: TargetPeriodType.MONTHLY, periodKey: monthlyKey },
        ],
      };

      if (!canManageAll && canManageTeam && myAgentId) {
        const teamMembers = await prisma.agent.findMany({
          where: { managerId: myAgentId },
          select: { id: true },
        });
        const teamIds = teamMembers.map((m) => m.id);
        scopeWhere = {
          AND: [
            scopeWhere,
            {
              OR: [
                { managerId: myAgentId },
                { agentId: myAgentId },
                ...(teamIds.length > 0 ? [{ agentId: { in: teamIds } }] : []),
              ],
            },
          ],
        };
      }

      const activePeriodTargets = await prisma.salesTarget.findMany({
        where: scopeWhere,
        include: {
          agent: { select: { id: true, name: true, designation: true, managerId: true } },
          manager: { select: { id: true, name: true, designation: true } },
          childTargets: {
            select: { id: true, agentId: true, targetBookings: true, targetProfit: true, status: true },
          },
        },
      });

      const enrichedAll = await this.enrichTargets(activePeriodTargets);

      // Group into rows: one row per TEAM (Manager) and one row per AGENT
      const rowMap = new Map<string, any>();
      for (const t of enrichedAll) {
        const isTeam = t.level === TargetLevel.TEAM;
        const ownerId = isTeam ? t.managerId : t.agentId;
        if (!ownerId) continue;
        const key = `${t.level}_${ownerId}`;
        if (!rowMap.has(key)) {
          rowMap.set(key, {
            key,
            level: t.level,
            ownerId,
            name: isTeam
              ? `${t.manager?.name || 'Manager'} (Team)`
              : t.agent?.name || 'Agent',
            designation: isTeam
              ? 'Manager Team Target'
              : t.agent?.designation || 'Sales Consultant',
            managerName: !isTeam ? t.manager?.name || null : null,
            daily: null,
            weekly: null,
            monthly: null,
          });
        }
        const row = rowMap.get(key)!;
        const compact = {
          id: t.id,
          periodKey: t.periodKey,
          targetBookings: t.targetBookings,
          achievedBookings: t.achievedBookings,
          targetProfit: t.targetProfit,
          achievedProfit: t.achievedProfit,
          overallPercent: t.overallPercent,
          isAchieved: t.isAchieved,
          status: t.status,
        };
        if (t.periodType === TargetPeriodType.DAILY) row.daily = compact;
        else if (t.periodType === TargetPeriodType.WEEKLY) row.weekly = compact;
        else if (t.periodType === TargetPeriodType.MONTHLY) row.monthly = compact;
      }

      trackingRows = Array.from(rowMap.values()).sort((a, b) => {
        if (a.level !== b.level) return a.level === 'TEAM' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    }

    return {
      myAgentId,
      canTrackAll: canManageAll,
      canTrackTeam: canManageAll || canManageTeam,
      currentPeriodKeys: { daily: dailyKey, weekly: weeklyKey, monthly: monthlyKey },
      currentTargets: {
        daily: myTargets.find((t) => t.periodType === TargetPeriodType.DAILY) || null,
        weekly: myTargets.find((t) => t.periodType === TargetPeriodType.WEEKLY) || null,
        monthly: myTargets.find((t) => t.periodType === TargetPeriodType.MONTHLY) || null,
      },
      pendingExplanations,
      recentAwards,
      trackingRows,
    };
  }

  /**
   * Create or update a Sales Target:
   * - Admin (`targets:manage_all`) can assign TEAM targets to Managers or AGENT targets to any Agent.
   * - Manager (`targets:manage_team`) can assign AGENT targets to their own team members (auto-linked to their TEAM target if one exists).
   */
  async upsertTarget(
    user: any,
    payload: {
      periodType: TargetPeriodType;
      periodKey?: string;
      level: TargetLevel;
      managerId?: string | null;
      agentId?: string | null;
      parentTargetId?: string | null;
      targetBookings?: number;
      targetProfit?: number;
      notes?: string;
    }
  ) {
    const canManageAll = hasPerm(user, 'targets:manage_all');
    const canManageTeam = hasPerm(user, 'targets:manage_team');

    if (!canManageAll && !canManageTeam) {
      throw new ForbiddenException('You do not have permission to assign sales targets.');
    }

    const periodType = (payload.periodType || 'MONTHLY').toUpperCase() as TargetPeriodType;
    if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(periodType)) {
      throw new BadRequestException('Invalid periodType. Must be DAILY, WEEKLY, or MONTHLY.');
    }

    const level = (payload.level || 'AGENT').toUpperCase() as TargetLevel;
    const targetBookings = Math.max(0, Math.round(Number(payload.targetBookings) || 0));
    const targetProfit = Math.max(0, Math.round((Number(payload.targetProfit) || 0) * 100) / 100);

    if (targetBookings <= 0 && targetProfit <= 0) {
      throw new BadRequestException('Please set at least a Target Bookings count or a Target Profit (£).');
    }

    const { periodKey, periodStart, periodEnd } = resolvePeriodBounds(
      periodType,
      payload.periodKey
    );

    const myAgentId = await this.resolveUserAgentId(user);
    let managerId = payload.managerId || null;
    let agentId = payload.agentId || null;
    let parentTargetId = payload.parentTargetId || null;

    if (level === TargetLevel.TEAM) {
      if (!canManageAll) {
        throw new ForbiddenException('Only Administrators can assign Team targets to Managers.');
      }
      if (!managerId) {
        throw new BadRequestException('Please select a Manager for the Team target.');
      }
      agentId = null;
    } else {
      if (!agentId) {
        throw new BadRequestException('Please select an Agent for the target.');
      }
      const targetAgent = await prisma.agent.findUnique({
        where: { id: agentId },
        select: { id: true, managerId: true },
      });
      if (!targetAgent) {
        throw new NotFoundException('Selected agent not found.');
      }

      if (!canManageAll) {
        // Manager can only assign to their own team members (or themselves)
        if (!myAgentId || (targetAgent.managerId !== myAgentId && targetAgent.id !== myAgentId)) {
          throw new ForbiddenException(
            'Managers can only assign targets to agents in their own team.'
          );
        }
        managerId = myAgentId;
      } else {
        managerId = managerId || targetAgent.managerId || null;
      }

      // Auto-link to parent TEAM target for this manager + period if not explicitly provided
      if (!parentTargetId && managerId) {
        const parent = await prisma.salesTarget.findFirst({
          where: {
            level: TargetLevel.TEAM,
            managerId,
            periodType,
            periodKey,
          },
          select: { id: true },
        });
        if (parent) parentTargetId = parent.id;
      }
    }

    // Upsert by (level, periodType, periodKey, managerId/agentId)
    const existing = await prisma.salesTarget.findFirst({
      where:
        level === TargetLevel.TEAM
          ? { level, periodType, periodKey, managerId }
          : { level, periodType, periodKey, agentId },
    });

    let saved: any;
    if (existing) {
      saved = await prisma.salesTarget.update({
        where: { id: existing.id },
        data: {
          targetBookings,
          targetProfit,
          notes: payload.notes !== undefined ? payload.notes : existing.notes,
          managerId,
          parentTargetId,
          assignedById: user.id,
          status: TargetStatus.IN_PROGRESS,
        },
        include: {
          agent: { select: { id: true, name: true, email: true } },
          manager: { select: { id: true, name: true, email: true } },
          assignedBy: { select: { id: true, firstName: true, lastName: true } },
          childTargets: {
            select: { id: true, agentId: true, targetBookings: true, targetProfit: true, status: true },
          },
        },
      });
    } else {
      saved = await prisma.salesTarget.create({
        data: {
          periodType,
          periodKey,
          periodStart,
          periodEnd,
          level,
          managerId,
          agentId,
          parentTargetId,
          assignedById: user.id,
          targetBookings,
          targetProfit,
          notes: payload.notes || null,
          status: TargetStatus.IN_PROGRESS,
        },
        include: {
          agent: { select: { id: true, name: true, email: true } },
          manager: { select: { id: true, name: true, email: true } },
          assignedBy: { select: { id: true, firstName: true, lastName: true } },
          childTargets: {
            select: { id: true, agentId: true, targetBookings: true, targetProfit: true, status: true },
          },
        },
      });
    }

    const [enriched] = await this.enrichTargets([saved]);
    return enriched;
  }

  /**
   * Deletes a target (Admin or assigning Manager).
   */
  async deleteTarget(user: any, id: string) {
    const target = await prisma.salesTarget.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('Sales target not found.');

    const canManageAll = hasPerm(user, 'targets:manage_all');
    const myAgentId = await this.resolveUserAgentId(user);
    if (!canManageAll && target.managerId !== myAgentId && target.assignedById !== user.id) {
      throw new ForbiddenException('You do not have permission to delete this target.');
    }

    await prisma.salesTarget.delete({ where: { id } });
    return { deleted: true, id };
  }

  /**
   * Agent submits a mandatory explanation for a missed target.
   */
  async submitExplanation(
    user: any,
    targetId: string,
    payload: { category: string; explanationText: string; actionPlan?: string }
  ) {
    const target = await prisma.salesTarget.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Sales target not found.');

    const myAgentId = await this.resolveUserAgentId(user);
    const canManageAll = hasPerm(user, 'targets:manage_all');

    if (!canManageAll && target.agentId !== myAgentId) {
      throw new ForbiddenException('You can only submit an explanation for your own target.');
    }

    const text = (payload.explanationText || '').trim();
    if (text.length < 20) {
      throw new BadRequestException(
        'Please provide a proper explanation (at least 20 characters) of why the target was not achieved.'
      );
    }

    const updated = await prisma.salesTarget.update({
      where: { id: targetId },
      data: {
        explanationCategory: (payload.category || 'Other').trim(),
        explanationText: text,
        actionPlan: payload.actionPlan?.trim() || null,
        explanationSubmittedAt: new Date(),
        status: TargetStatus.MISSED_EXPLAINED,
      },
      include: {
        agent: { select: { id: true, name: true, email: true } },
        manager: { select: { id: true, name: true } },
      },
    });

    return updated;
  }

  /**
   * Manager or Admin reviews & acknowledges an agent's missed-target explanation.
   */
  async reviewExplanation(
    user: any,
    targetId: string,
    payload: { reviewNote?: string }
  ) {
    const canManageAll = hasPerm(user, 'targets:manage_all');
    const canManageTeam = hasPerm(user, 'targets:manage_team');
    if (!canManageAll && !canManageTeam) {
      throw new ForbiddenException('Only Administrators and Managers can review target explanations.');
    }

    const target = await prisma.salesTarget.findUnique({
      where: { id: targetId },
      include: { agent: { select: { id: true, managerId: true } } },
    });
    if (!target) throw new NotFoundException('Sales target not found.');

    if (!canManageAll) {
      const myAgentId = await this.resolveUserAgentId(user);
      if (!myAgentId || (target.managerId !== myAgentId && target.agent?.managerId !== myAgentId)) {
        throw new ForbiddenException('You can only review explanations for your own team.');
      }
    }

    return prisma.salesTarget.update({
      where: { id: targetId },
      data: {
        status: TargetStatus.REVIEWED,
        reviewedById: user.id,
        managerReviewNote: payload.reviewNote?.trim() || null,
        reviewedAt: new Date(),
      },
      include: {
        agent: { select: { id: true, name: true } },
        reviewedBy: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  /**
   * Evaluates a period and crowns Agent of the Day / Week / Month + High Sales Consultant badges.
   */
  async evaluateAndIssueAwards(
    periodType: TargetPeriodType,
    rawPeriodKey?: string
  ) {
    const { periodKey, periodStart, periodEnd } = resolvePeriodBounds(
      periodType,
      rawPeriodKey
    );

    const agentTargets = await prisma.salesTarget.findMany({
      where: {
        periodType,
        periodKey,
        level: TargetLevel.AGENT,
        agentId: { not: null },
      },
      include: {
        agent: { select: { id: true, name: true } },
      },
    });

    const enriched = await this.enrichTargets(agentTargets);

    const primaryAwardType: SalesAwardType =
      periodType === TargetPeriodType.DAILY
        ? SalesAwardType.AGENT_OF_DAY
        : periodType === TargetPeriodType.WEEKLY
          ? SalesAwardType.AGENT_OF_WEEK
          : SalesAwardType.AGENT_OF_MONTH;

    const achievedList = enriched
      .filter((t) => t.isAchieved && t.agentId)
      .sort(
        (a, b) =>
          b.overallPercent - a.overallPercent ||
          b.achievedProfit - a.achievedProfit ||
          b.achievedBookings - a.achievedBookings
      );

    const issuedAwards: any[] = [];

    // 1. High Sales Consultant badge for every agent who achieved >= 100% of target
    for (const t of achievedList) {
      const award = await prisma.salesAward.upsert({
        where: {
          awardType_periodKey_agentId: {
            awardType: SalesAwardType.HIGH_SALES_CONSULTANT,
            periodKey,
            agentId: t.agentId,
          },
        },
        create: {
          awardType: SalesAwardType.HIGH_SALES_CONSULTANT,
          periodKey,
          agentId: t.agentId,
          bookingsCount: t.achievedBookings,
          totalProfit: t.achievedProfit,
          targetPercent: t.overallPercent,
          notes: `Achieved ${t.overallPercent}% of ${periodType.toLowerCase()} target`,
        },
        update: {
          bookingsCount: t.achievedBookings,
          totalProfit: t.achievedProfit,
          targetPercent: t.overallPercent,
        },
        include: { agent: { select: { id: true, name: true } } },
      });
      issuedAwards.push(award);
    }

    // 2. Crown Agent of the Day / Week / Month (top achiever; fallback to top performer by bookings/profit if no targets set)
    let winner: {
      agentId: string;
      bookingsCount: number;
      totalProfit: number;
      targetPercent: number;
      notes: string;
    } | null = null;

    if (achievedList.length > 0) {
      const top = achievedList[0];
      winner = {
        agentId: top.agentId,
        bookingsCount: top.achievedBookings,
        totalProfit: top.achievedProfit,
        targetPercent: top.overallPercent,
        notes: `Top target achiever (${top.overallPercent}%) for ${periodKey}`,
      };
    } else {
      const metricsMap = await this.computeAgentMetrics(periodStart, periodEnd);
      const ranked = Array.from(metricsMap.entries())
        .filter(([, m]) => m.bookingsCount > 0)
        .sort(
          (a, b) =>
            b[1].bookingsCount - a[1].bookingsCount ||
            b[1].totalProfit - a[1].totalProfit
        );
      if (ranked.length > 0) {
        const [topAgentId, m] = ranked[0];
        winner = {
          agentId: topAgentId,
          bookingsCount: m.bookingsCount,
          totalProfit: m.totalProfit,
          targetPercent: 100,
          notes: `Top sales performer (${m.bookingsCount} bookings) for ${periodKey}`,
        };
      }
    }

    if (winner) {
      // Remove previous winner for this exact (awardType, periodKey) if re-evaluated
      await prisma.salesAward.deleteMany({
        where: { awardType: primaryAwardType, periodKey },
      });
      const crown = await prisma.salesAward.create({
        data: {
          awardType: primaryAwardType,
          periodKey,
          agentId: winner.agentId,
          bookingsCount: winner.bookingsCount,
          totalProfit: winner.totalProfit,
          targetPercent: winner.targetPercent,
          notes: winner.notes,
        },
        include: { agent: { select: { id: true, name: true } } },
      });
      issuedAwards.unshift(crown);
    }

    return { periodType, periodKey, issuedAwards };
  }

  /**
   * Lists persisted Sales Awards & live period leaderboard.
   */
  async getAwards(query: { periodType?: string; periodKey?: string }) {
    const awards = await prisma.salesAward.findMany({
      where: query.periodKey ? { periodKey: query.periodKey } : {},
      include: {
        agent: { select: { id: true, name: true, designation: true, email: true } },
      },
      orderBy: [{ awardedAt: 'desc' }],
      take: 60,
    });

    return awards;
  }
}

export const salesTargetsService = new SalesTargetsService();
