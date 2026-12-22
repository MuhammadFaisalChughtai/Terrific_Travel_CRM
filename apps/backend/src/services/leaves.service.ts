import { prisma, logger } from '../config';
import { BadRequestException, ForbiddenException, NotFoundException } from '../middleware/error.middleware';
import { LeaveType, LeaveRequestStatus, LeaveDeductionSource } from '@prisma/client';

export const ANNUAL_CASUAL_LEAVES = 12;
export const ANNUAL_SICK_LEAVES = 12;

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Normalizes a Date or YYYY-MM-DD string to UTC midnight.
 */
export function toUtcDateOnly(input: string | Date): Date {
  if (typeof input === 'string') {
    const match = input.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    }
  }
  const d = new Date(input);
  if (isNaN(d.getTime())) {
    throw new BadRequestException('Invalid date provided.');
  }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Computes the active annual leave cycle [cycleStart, cycleEnd].
 * Resets automatically every year on 1 January (01 Jan – 31 Dec) with a fresh 12 CL + 12 SL.
 * Employee's joiningDate is still preserved and returned for HR records.
 */
export function computeLeaveCycle(joiningDateInput: Date | null | undefined, fallbackCreatedAt: Date, refDateInput?: Date) {
  const joiningDate = toUtcDateOnly(joiningDateInput || fallbackCreatedAt || new Date());
  const ref = toUtcDateOnly(refDateInput || new Date());
  const year = ref.getUTCFullYear();

  const cycleStart = new Date(Date.UTC(year, 0, 1));
  const cycleEnd = new Date(Date.UTC(year, 11, 31));

  return {
    joiningDate,
    cycleStart,
    cycleEnd,
  };
}

/**
 * Checks whether a given UTC date is a working day for the employee based on their timetable.
 * Weekend holidays (configured Saturday off, Sunday off, or both) are NEVER working days.
 */
export function isAgentWorkingDay(agent: any, date: Date): boolean {
  const dow = date.getUTCDay(); // 0 = Sun, 6 = Sat
  if (dow === 6 && (agent?.isSaturdayOff || agent?.isWeekendOff)) return false;
  if (dow === 0 && (agent?.isSundayOff || agent?.isWeekendOff)) return false;

  if (agent?.workDays && typeof agent.workDays === 'string' && agent.workDays.trim()) {
    const allowedDays = agent.workDays
      .split(',')
      .map((s: string) => s.trim().toLowerCase().slice(0, 3));
    const dayName = DAY_NAMES[dow].toLowerCase();
    // Only restrict weekdays via workDays if explicit workDays are set; weekends already handled above
    if (dow >= 1 && dow <= 5 && allowedDays.length > 0) {
      return allowedDays.includes(dayName);
    }
  }
  return true;
}

/**
 * Returns true if the employee uses a rotating/flexible weekend schedule
 * (5 full weekdays + 1 half-day on Sat or Sun + 1 full weekend day off on the other)
 * without a single fixed Saturday or Sunday marked off in their timetable.
 */
export function hasFlexibleWeekendOff(agent: any): boolean {
  return !agent?.isWeekendOff && !agent?.isSaturdayOff && !agent?.isSundayOff;
}

/**
 * Returns the deductible working dates within [startDate, endDate] for Casual/Sick Leave.
 * - Always excludes configured weekend off-days (isSaturdayOff, isSundayOff, isWeekendOff).
 * - For flexible-weekend employees (5 full days + 1 half-day Sat/Sun + 1 full weekend off-day),
 *   if a leave range spans BOTH Saturday and Sunday of the same weekend, 1 weekend day (Sunday)
 *   is automatically excluded as their 1 full weekend holiday so it is NEVER deducted from CL/SL.
 */
export function getDeductibleLeaveDates(agent: any, startDate: Date, endDate: Date): Date[] {
  const allDates = getDateRange(startDate, endDate);
  let workingDates = allDates.filter((d) => isAgentWorkingDay(agent, d));

  if (hasFlexibleWeekendOff(agent)) {
    const satTimestamps = new Set(
      workingDates.filter((d) => d.getUTCDay() === 6).map((d) => d.getTime())
    );
    // If both Saturday and its following Sunday are in the range, exclude Sunday as the 1 full weekend day off
    workingDates = workingDates.filter((d) => {
      if (d.getUTCDay() === 0) {
        const prevSat = d.getTime() - 24 * 60 * 60 * 1000;
        if (satTimestamps.has(prevSat)) {
          return false;
        }
      }
      return true;
    });
  }

  return workingDates;
}

/**
 * Returns every UTC date in [start, end] inclusive.
 */
function getDateRange(start: Date, end: Date): Date[] {
  const dates: Date[] = [];
  let cur = toUtcDateOnly(start);
  const last = toUtcDateOnly(end);
  let guard = 0;
  while (cur.getTime() <= last.getTime() && guard < 366) {
    dates.push(new Date(cur.getTime()));
    cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
    guard++;
  }
  return dates;
}

export class LeavesService {
  /**
   * Resolves the Agent profile linked to a logged-in User (auto-linking by email if needed).
   */
  async resolveAgentForUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { agent: true },
    });
    if (!user) throw new NotFoundException('User not found.');

    if (user.agent) return user.agent;

    let agent = await prisma.agent.findUnique({
      where: { email: user.email },
    });

    if (!agent) {
      const agentName = `${user.firstName} ${user.lastName}`.trim() || user.email;
      agent = await prisma.agent.create({
        data: {
          name: agentName,
          email: user.email,
          phoneNumber: 'N/A',
          gdsSystem: 'N/A',
          client: 'N/A',
          pcc: 'N/A',
          passwordHash: user.passwordHash || 'N/A',
          joiningDate: toUtcDateOnly(user.createdAt),
        },
      });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { agentId: agent.id },
    });

    return agent;
  }

  /**
   * Calculates live leave balances for a single employee within their active leave year cycle.
   */
  async getAgentLeaveBalance(agentId: string, refDate?: Date) {
    const agent = await prisma.agent.findUnique({
      where: { id: agentId },
      select: {
        id: true,
        name: true,
        email: true,
        designation: true,
        department: true,
        jobStatus: true,
        joiningDate: true,
        createdAt: true,
        workDays: true,
        isWeekendOff: true,
        isSaturdayOff: true,
        isSundayOff: true,
      },
    });
    if (!agent) throw new NotFoundException('Employee profile not found.');

    const { joiningDate, cycleStart, cycleEnd } = computeLeaveCycle(
      agent.joiningDate,
      agent.createdAt,
      refDate
    );

    const [deductions, pendingRequests] = await Promise.all([
      prisma.leaveDeduction.findMany({
        where: {
          agentId: agent.id,
          date: {
            gte: cycleStart,
            lte: cycleEnd,
          },
        },
        orderBy: { date: 'desc' },
      }),
      prisma.leaveRequest.findMany({
        where: {
          agentId: agent.id,
          status: LeaveRequestStatus.PENDING,
        },
      }),
    ]);

    let casualTaken = 0;
    let casualAutoDeducted = 0;
    let casualApproved = 0;
    let sickTaken = 0;

    for (const d of deductions) {
      if (d.leaveType === LeaveType.CASUAL) {
        casualTaken += d.days;
        if (d.source === LeaveDeductionSource.ABSENCE_AUTO_DEDUCTION) {
          casualAutoDeducted += d.days;
        } else {
          casualApproved += d.days;
        }
      } else if (d.leaveType === LeaveType.SICK) {
        sickTaken += d.days;
      }
    }

    const casualRemaining = Math.max(0, ANNUAL_CASUAL_LEAVES - casualTaken);
    const sickRemaining = Math.max(0, ANNUAL_SICK_LEAVES - sickTaken);

    const pendingCasualDays = pendingRequests
      .filter((r) => r.leaveType === LeaveType.CASUAL)
      .reduce((sum, r) => sum + r.totalDays, 0);
    const pendingSickDays = pendingRequests
      .filter((r) => r.leaveType === LeaveType.SICK)
      .reduce((sum, r) => sum + r.totalDays, 0);

    return {
      agentId: agent.id,
      agentName: agent.name,
      email: agent.email,
      designation: agent.designation,
      department: agent.department,
      jobStatus: agent.jobStatus,
      joiningDate,
      cycleStart,
      cycleEnd,
      casual: {
        total: ANNUAL_CASUAL_LEAVES,
        taken: casualTaken,
        approvedTaken: casualApproved,
        autoDeducted: casualAutoDeducted,
        remaining: casualRemaining,
        pendingDays: pendingCasualDays,
      },
      sick: {
        total: ANNUAL_SICK_LEAVES,
        taken: sickTaken,
        remaining: sickRemaining,
        pendingDays: pendingSickDays,
      },
      pendingCount: pendingRequests.length,
    };
  }

  /**
   * Employee self-service summary: ONLY returns the logged-in employee's own
   * leave balances, leave applications, and deduction log.
   */
  async getMyLeaveSummary(userId: string) {
    const agent = await this.resolveAgentForUser(userId);
    const [balance, requests, deductions] = await Promise.all([
      this.getAgentLeaveBalance(agent.id),
      prisma.leaveRequest.findMany({
        where: { agentId: agent.id },
        include: {
          reviewedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.leaveDeduction.findMany({
        where: { agentId: agent.id },
        include: {
          leaveRequest: { select: { id: true, reason: true, status: true } },
        },
        orderBy: { date: 'desc' },
        take: 100,
      }),
    ]);

    return {
      balance,
      requests,
      deductions,
    };
  }

  /**
   * Employee submits a new Casual or Sick Leave application (always bound to their own agentId).
   */
  async applyForLeave(
    userId: string,
    data: { leaveType: string; startDate: string; endDate: string; reason: string }
  ) {
    const agent = await this.resolveAgentForUser(userId);

    const leaveType = String(data.leaveType || '').toUpperCase() as LeaveType;
    if (leaveType !== LeaveType.CASUAL && leaveType !== LeaveType.SICK) {
      throw new BadRequestException('Leave type must be CASUAL or SICK.');
    }

    if (!data.startDate || !data.endDate) {
      throw new BadRequestException('Start date and end date are required.');
    }
    const startDate = toUtcDateOnly(data.startDate);
    const endDate = toUtcDateOnly(data.endDate);

    if (endDate.getTime() < startDate.getTime()) {
      throw new BadRequestException('End date cannot be earlier than start date.');
    }

    const reason = (data.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('Please provide a reason for your leave request.');
    }

    const workingDates = getDeductibleLeaveDates(agent, startDate, endDate);
    if (workingDates.length === 0) {
      throw new BadRequestException(
        'Selected date(s) fall on your scheduled weekend holiday / off-day and are not deducted from Casual or Sick Leave.'
      );
    }
    const totalDays = workingDates.length;

    if (totalDays > 30) {
      throw new BadRequestException('A single leave application cannot exceed 30 days.');
    }

    // Check for overlapping pending or approved leave requests
    const overlapping = await prisma.leaveRequest.findFirst({
      where: {
        agentId: agent.id,
        status: { in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });
    if (overlapping) {
      throw new BadRequestException(
        `You already have a ${overlapping.status.toLowerCase()} leave request covering part of these dates.`
      );
    }

    // Check remaining balance for the active cycle
    const balance = await this.getAgentLeaveBalance(agent.id, startDate);
    const remaining =
      leaveType === LeaveType.CASUAL ? balance.casual.remaining : balance.sick.remaining;

    if (totalDays > remaining) {
      throw new BadRequestException(
        `Insufficient ${leaveType === LeaveType.CASUAL ? 'Casual' : 'Sick'} Leave balance. Requested: ${totalDays} day(s), Remaining: ${remaining} day(s).`
      );
    }

    const request = await prisma.leaveRequest.create({
      data: {
        agentId: agent.id,
        leaveType,
        startDate,
        endDate,
        totalDays,
        reason,
        status: LeaveRequestStatus.PENDING,
      },
      include: {
        agent: { select: { id: true, name: true, email: true, designation: true } },
      },
    });

    logger.info(`[Leaves] ${agent.name} applied for ${totalDays} day(s) of ${leaveType} leave (${data.startDate} to ${data.endDate})`);
    return request;
  }

  /**
   * Employee cancels their own PENDING leave request.
   */
  async cancelMyPendingRequest(userId: string, requestId: string) {
    const agent = await this.resolveAgentForUser(userId);
    const existing = await prisma.leaveRequest.findUnique({ where: { id: requestId } });
    if (!existing) throw new NotFoundException('Leave request not found.');
    if (existing.agentId !== agent.id) {
      throw new ForbiddenException('You can only cancel your own leave requests.');
    }
    if (existing.status !== LeaveRequestStatus.PENDING) {
      throw new BadRequestException('Only pending leave requests can be cancelled.');
    }
    await prisma.leaveRequest.delete({ where: { id: requestId } });
    return { success: true, message: 'Pending leave request cancelled.' };
  }

  /**
   * Admin / Manager: Approve a pending leave request.
   * Atomically updates status, marks each working date as ON_LEAVE in Attendance,
   * removes any prior absence auto-deduction for those dates, and records LeaveDeductions.
   */
  async approveLeaveRequest(requestId: string, reviewerUserId: string, reviewNotes?: string) {
    const req = await prisma.leaveRequest.findUnique({
      where: { id: requestId },
      include: { agent: true },
    });
    if (!req) throw new NotFoundException('Leave request not found.');
    if (req.status !== LeaveRequestStatus.PENDING) {
      throw new BadRequestException(`Leave request is already ${req.status.toLowerCase()}.`);
    }

    const targetDates = getDeductibleLeaveDates(req.agent, req.startDate, req.endDate);
    if (targetDates.length === 0) {
      throw new BadRequestException(
        'No deductible working days found in this leave request (all dates are scheduled weekend holidays/off-days).'
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const approved = await tx.leaveRequest.update({
        where: { id: req.id },
        data: {
          status: LeaveRequestStatus.APPROVED,
          reviewedById: reviewerUserId,
          reviewedAt: new Date(),
          reviewNotes: reviewNotes?.trim() || null,
        },
        include: {
          agent: { select: { id: true, name: true, email: true, designation: true } },
          reviewedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      });

      for (const d of targetDates) {
        const { cycleStart, cycleEnd } = computeLeaveCycle(req.agent.joiningDate, req.agent.createdAt, d);

        // 1. Sync Attendance record as ON_LEAVE
        const attendance = await tx.attendance.upsert({
          where: {
            agentId_date: {
              agentId: req.agentId,
              date: d,
            },
          },
          create: {
            agentId: req.agentId,
            date: d,
            status: 'ON_LEAVE',
            isLate: false,
            lateMinutes: 0,
          },
          update: {
            status: 'ON_LEAVE',
            isLate: false,
            lateMinutes: 0,
          },
        });

        // 2. Remove any automatic absence deduction for this date so we never double-deduct
        await tx.leaveDeduction.deleteMany({
          where: {
            agentId: req.agentId,
            date: d,
            source: LeaveDeductionSource.ABSENCE_AUTO_DEDUCTION,
          },
        });

        // 3. Record approved leave deduction (idempotent via unique [agentId, date, source])
        await tx.leaveDeduction.upsert({
          where: {
            agentId_date_source: {
              agentId: req.agentId,
              date: d,
              source: LeaveDeductionSource.APPROVED_LEAVE,
            },
          },
          create: {
            agentId: req.agentId,
            leaveRequestId: req.id,
            attendanceId: attendance.id,
            leaveType: req.leaveType,
            date: d,
            days: 1,
            source: LeaveDeductionSource.APPROVED_LEAVE,
            cycleStart,
            cycleEnd,
            notes: `Approved ${req.leaveType === LeaveType.CASUAL ? 'Casual' : 'Sick'} Leave: ${req.reason}`,
          },
          update: {
            leaveRequestId: req.id,
            attendanceId: attendance.id,
            leaveType: req.leaveType,
            days: 1,
            cycleStart,
            cycleEnd,
            notes: `Approved ${req.leaveType === LeaveType.CASUAL ? 'Casual' : 'Sick'} Leave: ${req.reason}`,
          },
        });
      }

      return approved;
    });

    logger.info(`[Leaves] Request ${req.id} (${req.agent.name}) APPROVED by ${reviewerUserId} (${targetDates.length} day(s) synced to Attendance)`);
    return updated;
  }

  /**
   * Admin / Manager: Reject a pending leave request.
   */
  async rejectLeaveRequest(requestId: string, reviewerUserId: string, reviewNotes?: string) {
    const req = await prisma.leaveRequest.findUnique({ where: { id: requestId } });
    if (!req) throw new NotFoundException('Leave request not found.');
    if (req.status !== LeaveRequestStatus.PENDING) {
      throw new BadRequestException(`Leave request is already ${req.status.toLowerCase()}.`);
    }

    const updated = await prisma.leaveRequest.update({
      where: { id: req.id },
      data: {
        status: LeaveRequestStatus.REJECTED,
        reviewedById: reviewerUserId,
        reviewedAt: new Date(),
        reviewNotes: reviewNotes?.trim() || null,
      },
      include: {
        agent: { select: { id: true, name: true, email: true, designation: true } },
        reviewedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    logger.info(`[Leaves] Request ${req.id} REJECTED by ${reviewerUserId}`);
    return updated;
  }

  /**
   * Automatically deducts 1 Casual Leave when an employee fails to mark attendance on a working day.
   * NEVER deducts on scheduled weekend holidays / off-days, or on the paired off-day of a flexible Sat/Sun weekend.
   * Idempotent: will never double-deduct for the same employee + date, and skips if an approved leave exists.
   */
  async recordAbsenceCasualDeduction(agentId: string, dateInput: Date, attendanceId?: string, reasonNote?: string) {
    const date = toUtcDateOnly(dateInput);
    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) return null;

    // 1. NEVER deduct Casual Leave on a configured weekend holiday / off-day
    if (!isAgentWorkingDay(agent, date)) {
      return null;
    }

    // 2. For rotating/flexible Sat/Sun schedule (1 half-day + 1 full weekend day off):
    // If employee worked (PRESENT) or had ON_LEAVE on the paired weekend day (Sat <-> Sun),
    // treat this day as their scheduled 1 full weekend holiday and DO NOT deduct!
    const dow = date.getUTCDay();
    if (hasFlexibleWeekendOff(agent) && (dow === 6 || dow === 0)) {
      const pairedDate = new Date(
        date.getTime() + (dow === 6 ? 1 : -1) * 24 * 60 * 60 * 1000
      );
      const pairedAttendance = await prisma.attendance.findUnique({
        where: {
          agentId_date: {
            agentId,
            date: pairedDate,
          },
        },
      });
      if (pairedAttendance && (pairedAttendance.status === 'PRESENT' || pairedAttendance.status === 'ON_LEAVE')) {
        return null;
      }
    }

    // 3. Skip if employee has an approved leave covering this date
    const approvedLeave = await prisma.leaveRequest.findFirst({
      where: {
        agentId,
        status: LeaveRequestStatus.APPROVED,
        startDate: { lte: date },
        endDate: { gte: date },
      },
    });
    if (approvedLeave) {
      return null;
    }

    const { cycleStart, cycleEnd } = computeLeaveCycle(agent.joiningDate, agent.createdAt, date);

    const deduction = await prisma.leaveDeduction.upsert({
      where: {
        agentId_date_source: {
          agentId,
          date,
          source: LeaveDeductionSource.ABSENCE_AUTO_DEDUCTION,
        },
      },
      create: {
        agentId,
        attendanceId: attendanceId || null,
        leaveType: LeaveType.CASUAL,
        date,
        days: 1,
        source: LeaveDeductionSource.ABSENCE_AUTO_DEDUCTION,
        cycleStart,
        cycleEnd,
        notes: reasonNote || 'Auto-deducted 1 Casual Leave due to unmarked attendance / absence on working day',
      },
      update: {
        attendanceId: attendanceId || undefined,
      },
    });

    logger.info(`[Leaves] Auto-deducted 1 Casual Leave for ${agent.name} on ${date.toISOString().split('T')[0]}`);
    return deduction;
  }

  /**
   * Removes an automatic absence casual-leave deduction for a given date
   * (e.g., if an admin corrects ABSENT -> PRESENT/ON_LEAVE or the employee checks in).
   */
  async removeAbsenceCasualDeduction(agentId: string, dateInput: Date) {
    const date = toUtcDateOnly(dateInput);
    await prisma.leaveDeduction.deleteMany({
      where: {
        agentId,
        date,
        source: LeaveDeductionSource.ABSENCE_AUTO_DEDUCTION,
      },
    });
  }

  /**
   * Admin & Manager: Organization-wide leave balances for all employees.
   */
  async getAllEmployeeBalances() {
    const agents = await prisma.agent.findMany({
      where: { jobStatus: 'Active' },
      orderBy: { name: 'asc' },
    });

    const balances = await Promise.all(agents.map((a) => this.getAgentLeaveBalance(a.id)));
    return balances;
  }

  /**
   * Admin & Manager: All leave applications across the organization with optional filters.
   */
  async getAllLeaveRequests(query: { status?: string; agentId?: string; leaveType?: string }) {
    const where: any = {};
    if (query.status && Object.values(LeaveRequestStatus).includes(query.status.toUpperCase() as LeaveRequestStatus)) {
      where.status = query.status.toUpperCase();
    }
    if (query.agentId && query.agentId.trim()) {
      where.agentId = query.agentId.trim();
    }
    if (query.leaveType && Object.values(LeaveType).includes(query.leaveType.toUpperCase() as LeaveType)) {
      where.leaveType = query.leaveType.toUpperCase();
    }

    const requests = await prisma.leaveRequest.findMany({
      where,
      include: {
        agent: {
          select: {
            id: true,
            name: true,
            email: true,
            designation: true,
            department: true,
            joiningDate: true,
          },
        },
        reviewedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });

    return requests;
  }

  /**
   * Admin & Manager: All leave deductions (approved leaves + automatic absence deductions).
   */
  async getAllLeaveDeductions(query: { agentId?: string; leaveType?: string; source?: string }) {
    const where: any = {};
    if (query.agentId && query.agentId.trim()) {
      where.agentId = query.agentId.trim();
    }
    if (query.leaveType && Object.values(LeaveType).includes(query.leaveType.toUpperCase() as LeaveType)) {
      where.leaveType = query.leaveType.toUpperCase();
    }
    if (query.source && Object.values(LeaveDeductionSource).includes(query.source.toUpperCase() as LeaveDeductionSource)) {
      where.source = query.source.toUpperCase();
    }

    return prisma.leaveDeduction.findMany({
      where,
      include: {
        agent: {
          select: { id: true, name: true, email: true, designation: true },
        },
        leaveRequest: {
          select: { id: true, reason: true, status: true, startDate: true, endDate: true },
        },
      },
      orderBy: { date: 'desc' },
      take: 250,
    });
  }
}

export const leavesService = new LeavesService();
