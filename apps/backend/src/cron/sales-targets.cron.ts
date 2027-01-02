import cron from 'node-cron';
import { logger } from '../config';
import { salesTargetsService, resolvePeriodBounds } from '../services/sales-targets.service';
import { TargetPeriodType } from '@prisma/client';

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

/**
 * Runs daily at 00:15 Europe/London:
 * - Evaluates yesterday's DAILY targets & crowns Agent of the Day + High Sales Consultants
 * - On Mondays, evaluates last week's WEEKLY targets & crowns Agent of the Week
 * - On the 1st of each month, evaluates last month's MONTHLY targets & crowns Agent of the Month
 */
export function startSalesTargetsCron() {
  cron.schedule(
    '15 0 * * *',
    async () => {
      try {
        const now = new Date();
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);

        const dailyKey = formatYMD(yesterday);
        await salesTargetsService.evaluateAndIssueAwards(TargetPeriodType.DAILY, dailyKey);
        logger.info(`[SalesTargetsCron] Evaluated DAILY targets & awards for ${dailyKey}`);

        // Monday -> evaluate last week
        if (now.getDay() === 1) {
          const lastWeekRef = new Date(now);
          lastWeekRef.setDate(now.getDate() - 3);
          const { periodKey: weeklyKey } = resolvePeriodBounds(
            TargetPeriodType.WEEKLY,
            formatYMD(lastWeekRef)
          );
          await salesTargetsService.evaluateAndIssueAwards(TargetPeriodType.WEEKLY, weeklyKey);
          logger.info(`[SalesTargetsCron] Evaluated WEEKLY targets & awards for ${weeklyKey}`);
        }

        // 1st of month -> evaluate previous month
        if (now.getDate() === 1) {
          const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          const monthlyKey = formatYM(prevMonth);
          await salesTargetsService.evaluateAndIssueAwards(TargetPeriodType.MONTHLY, monthlyKey);
          logger.info(`[SalesTargetsCron] Evaluated MONTHLY targets & awards for ${monthlyKey}`);
        }
      } catch (err) {
        logger.error('[SalesTargetsCron] Failed to evaluate sales targets & awards:', err);
      }
    },
    { timezone: 'Europe/London' }
  );

  logger.info('Sales Targets & Awards daily evaluation cron scheduled (00:15 Europe/London).');
}
