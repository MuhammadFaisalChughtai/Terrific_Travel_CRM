import cron from 'node-cron';
import { prisma, logger } from '../config';
import { leavesService, isAgentWorkingDay, hasFlexibleWeekendOff } from '../services/leaves.service';

export const startAttendanceCron = () => {
  // Run at 23:59 every day
  cron.schedule('59 23 * * *', async () => {
    logger.info('Running daily attendance & casual leave auto-deduction check...');
    try {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const dow = today.getUTCDay(); // 0 = Sun, 6 = Sat

      const agents = await prisma.agent.findMany({
        where: { jobStatus: 'Active' }
      });

      for (const agent of agents) {
        // 1. Skip scheduled weekend holidays / off-days (Saturday off, Sunday off, or both)
        if (!isAgentWorkingDay(agent, today)) {
          continue;
        }

        // 2. Flexible weekend schedule (5 full weekdays + 1 half-day Sat/Sun + 1 full weekend day off):
        //    - On Saturday: do NOT auto-mark ABSENT or deduct CL because Saturday may be their full weekend day off (working Sunday half-day).
        //    - On Sunday: if they checked in (PRESENT) or were ON_LEAVE on Saturday, Sunday is their full weekend day off -> skip!
        if (hasFlexibleWeekendOff(agent) && dow === 6) {
          continue;
        }
        if (hasFlexibleWeekendOff(agent) && dow === 0) {
          const saturday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
          const satRecord = await prisma.attendance.findUnique({
            where: {
              agentId_date: {
                agentId: agent.id,
                date: saturday,
              },
            },
          });
          if (satRecord && (satRecord.status === 'PRESENT' || satRecord.status === 'ON_LEAVE')) {
            continue;
          }
        }

        // Check if employee has an approved leave covering today
        const approvedLeave = await prisma.leaveRequest.findFirst({
          where: {
            agentId: agent.id,
            status: 'APPROVED',
            startDate: { lte: today },
            endDate: { gte: today },
          },
        });

        const record = await prisma.attendance.findUnique({
          where: {
            agentId_date: {
              agentId: agent.id,
              date: today
            }
          }
        });

        if (approvedLeave) {
          if (!record) {
            await prisma.attendance.create({
              data: {
                agentId: agent.id,
                date: today,
                status: 'ON_LEAVE',
              },
            });
          } else if (record.status !== 'ON_LEAVE' && !record.checkInTime) {
            await prisma.attendance.update({
              where: { id: record.id },
              data: { status: 'ON_LEAVE' },
            });
          }
          continue;
        }

        if (!record) {
          // Employee failed to mark attendance on a working day -> mark ABSENT & auto-deduct 1 Casual Leave
          const created = await prisma.attendance.create({
            data: {
              agentId: agent.id,
              date: today,
              status: 'ABSENT'
            }
          });
          await leavesService.recordAbsenceCasualDeduction(
            agent.id,
            today,
            created.id,
            'Auto-deducted 1 Casual Leave (no attendance marked on working day)'
          );
          logger.info(`Marked agent ${agent.id} as ABSENT (No check-in) and deducted 1 Casual Leave`);
        } else if (record.status === 'ABSENT') {
          // Ensure casual leave deduction exists for an ABSENT record
          await leavesService.recordAbsenceCasualDeduction(
            agent.id,
            today,
            record.id,
            'Auto-deducted 1 Casual Leave (marked ABSENT on working day)'
          );
        } else if (record.checkInTime && !record.checkOutTime && record.status !== 'ON_LEAVE') {
          // Agent checked in but forgot to check out
          await prisma.attendance.update({
            where: { id: record.id },
            data: { status: 'ABSENT' }
          });
          logger.info(`Marked agent ${agent.id} as ABSENT (Forgot check-out)`);
        }
      }
      logger.info('Daily attendance & casual leave check completed.');
    } catch (err) {
      logger.error('Error running daily attendance check:', err);
    }
  });

  // Run at 00:00 on the 1st of every month for monthly fine audit
  cron.schedule('0 0 1 * *', async () => {
    logger.info('Running monthly fine audit for payroll deduction rollover...');
    try {
      const now = new Date();
      const firstDayPrevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDayPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

      const pendingCount = await prisma.agentFine.count({
        where: {
          status: 'PENDING',
          date: {
            gte: firstDayPrevMonth,
            lte: lastDayPrevMonth
          }
        }
      });
      logger.info(`Monthly fine audit completed: ${pendingCount} pending fine(s) found from previous month ready for payroll auto-deduction.`);
    } catch (err) {
      logger.error('Error running monthly fine audit cron:', err);
    }
  });
};
