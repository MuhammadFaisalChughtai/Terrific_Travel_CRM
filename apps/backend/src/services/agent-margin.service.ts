import { prisma } from '../config';
import createError from 'http-errors';

/**
 * Analyzes whether a booking whose original Agent Margin was already PAID
 * subsequently incurred a net client refund loss (clientRefund > vendorRefund)
 * that should be deducted from the agent's Total Generated Profit in the next cycle.
 */
function analyzePostPayoutRefundLoss(
  b: any,
  isMarginPaid: boolean,
  clientRefund: number,
  vendorRefund: number,
  currentPeriodStr?: string
) {
  const netRefundLoss = Math.max(0, Math.round((clientRefund - vendorRefund) * 100) / 100);
  const txs: any[] = b.transactions || [];

  const originalPaidMargin = Math.round(
    Math.abs(
      txs
        .filter((tx: any) => {
          const method = (tx.paymentMethod || '').toUpperCase();
          const notes = (tx.notes || '').toLowerCase();
          return (
            (method === 'AGENT PAYOUT' || method === 'AGENT_PAYOUT') &&
            !notes.includes('additional agent margin') &&
            !notes.includes('additional margin') &&
            !notes.includes('refund surplus')
          );
        })
        .reduce((sum: number, tx: any) => sum + (tx.amount || 0), 0)
    ) * 100
  ) / 100;

  const refundTxs = txs.filter((tx: any) => {
    const method = (tx.paymentMethod || '').toUpperCase();
    return (
      (tx.amount || 0) < 0 &&
      method !== 'AGENT PAYOUT' &&
      method !== 'AGENT_PAYOUT' &&
      method !== 'REFUND PROFIT ADJUSTMENT'
    );
  });
  const latestRefundTime = refundTxs.reduce((max: number, tx: any) => {
    const t = new Date(tx.paidOn || tx.createdAt || 0).getTime();
    return t > max ? t : max;
  }, 0);

  const settlementTxs = txs.filter((tx: any) => {
    const method = (tx.paymentMethod || '').toUpperCase();
    const notes = tx.notes || '';
    if (method !== 'REFUND PROFIT ADJUSTMENT') return false;
    // When viewing an already-paid margin that settled this refund loss, do not treat its own settlement as "prior"
    if (currentPeriodStr && notes.includes(currentPeriodStr)) return false;
    return true;
  });
  const latestSettlementTime = settlementTxs.reduce((max: number, tx: any) => {
    const t = new Date(tx.paidOn || tx.createdAt || 0).getTime();
    return t > max ? t : max;
  }, 0);

  const isRefundLossSettled =
    settlementTxs.length > 0 &&
    (latestRefundTime === 0 || latestSettlementTime >= latestRefundTime);

  const hasPostPayoutRefundLoss = isMarginPaid && netRefundLoss > 0;
  const pendingRefundProfitDeduction =
    hasPostPayoutRefundLoss && !isRefundLossSettled ? netRefundLoss : 0;

  return {
    netRefundLoss,
    originalPaidMargin,
    hasPostPayoutRefundLoss,
    isRefundLossSettled,
    pendingRefundProfitDeduction,
  };
}

export const agentMarginService = {
  async getEligibleBookings(startDate: string, endDate: string, agentId?: string, dateType?: string) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    const where: any = {
      agentId: agentId && agentId !== 'all' ? agentId : { not: null },
      status: { not: 'CANCELLED' }
    };

    const refundTxDateFilter = {
      transactions: {
        some: {
          amount: { lt: 0 },
          paymentMethod: { notIn: ['AGENT PAYOUT', 'AGENT_PAYOUT', 'REFUND PROFIT ADJUSTMENT'] },
          paidOn: { gte: start, lte: end },
        },
      },
    };

    if (dateType === 'fullyPaid') {
      where.OR = [
        {
          paymentStatus: 'PAID',
          OR: [
            { fullyPaidAt: { gte: start, lte: end } },
            { fullyPaidAt: null, createdAt: { gte: start, lte: end } },
          ],
        },
        refundTxDateFilter,
      ];
    } else {
      where.OR = [
        {
          bookingDate: {
            gte: start,
            lte: end
          }
        },
        {
          bookingDate: null,
          createdAt: {
            gte: start,
            lte: end
          }
        },
        refundTxDateFilter,
      ];
    }

    const bookings = await prisma.booking.findMany({
      where,
      include: {
        agent: {
          select: {
            id: true,
            name: true,
            slabs: { orderBy: { minSales: 'asc' } }
          }
        },
        passengers: { select: { firstName: true, lastName: true }, take: 1 },
        bookingVendorPayments: true,
        agentMargin: { select: { status: true } },
        accommodations: { select: { refundAmount: true } },
        flightServices: { select: { refundAmount: true } },
        transportServices: { select: { refundAmount: true } },
        visaServices: { select: { refundAmount: true } },
        hotelPriceAdjustments: true,
        transportPriceAdjustments: true,
        visaPriceAdjustments: true,
        additionalServicePriceAdjustments: true,
        transactions: { select: { paymentMethod: true, amount: true, notes: true, paidOn: true } },
      },
      orderBy: { bookingDate: 'asc' }
    });

    return bookings.map(b => {
      const hasAgentPayout = b.transactions?.some(
        (tx: any) => tx.paymentMethod === 'AGENT PAYOUT' || tx.paymentMethod === 'AGENT_PAYOUT'
      ) || (b.agentMargin && b.agentMargin.status === 'PAID');
      const isMarginPaid = hasAgentPayout;

      const vendorCost = b.bookingVendorPayments.reduce((acc: any, vp: any) => acc + (vp.originalCost || 0), 0);
      const vendorRefund = (b.accommodations?.reduce((sum: number, acc: any) => sum + (acc.refundAmount || 0), 0) || 0) +
                           (b.flightServices?.reduce((sum: number, fs: any) => sum + (fs.refundAmount || 0), 0) || 0) +
                           (b.transportServices?.reduce((sum: number, ts: any) => sum + (ts.refundAmount || 0), 0) || 0) +
                           (b.visaServices?.reduce((sum: number, vs: any) => sum + (vs.refundAmount || 0), 0) || 0);
      const clientRefund = b.refundAmount || 0;
      const rawProfit = b.totalPrice - vendorCost + vendorRefund - clientRefund - (b.cardPaymentCharges || 0);

      const allAdjs = [
        ...(b.hotelPriceAdjustments || []),
        ...(b.transportPriceAdjustments || []),
        ...(b.visaPriceAdjustments || []),
        ...(b.additionalServicePriceAdjustments || []),
      ];
      let additionalProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.additionalProfit || 0), 0);
      const reducedProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.reducedProfit || 0), 0);
      let additionalMargin = allAdjs.reduce((sum: number, a: any) => sum + (a.additionalMargin || 0), 0);
      const reducedMargin = allAdjs.reduce((sum: number, a: any) => sum + (a.reducedMargin || 0), 0);

      // Refund Surplus: Retained vendor refund after customer refund
      const netRefundSurplus = Math.max(0, vendorRefund - clientRefund);
      let refundAdditionalMargin = 0;
      let refundAdditionalProfit = 0;

      let commissionRate = 8;
      if (b.agent?.slabs && b.agent.slabs.length > 0) {
        for (const slab of b.agent.slabs) {
          if (b.totalPrice >= slab.minSales && (slab.maxSales === null || b.totalPrice <= slab.maxSales)) {
            commissionRate = slab.commissionRate;
            break;
          }
        }
      }

      if (netRefundSurplus > 0) {
        refundAdditionalMargin = Math.round((netRefundSurplus * (commissionRate / 100)) * 100) / 100;
        refundAdditionalProfit = Math.round((netRefundSurplus - refundAdditionalMargin) * 100) / 100;
        additionalMargin += refundAdditionalMargin;
      }

      const additionalPayoutAmount = Math.abs(
        (b.transactions || [])
          .filter((tx: any) => {
            const method = (tx.paymentMethod || '').toUpperCase();
            const notes = (tx.notes || '').toLowerCase();
            return (
              (method === 'AGENT PAYOUT' || method === 'AGENT_PAYOUT') &&
              (notes.includes('additional agent margin') ||
               notes.includes('additional margin') ||
               notes.includes('refund surplus'))
            );
          })
          .reduce((sum: number, tx: any) => sum + (tx.amount || 0), 0)
      );
      const isAdditionalMarginPaid = additionalMargin > 0 && additionalPayoutAmount >= additionalMargin - 0.01;

      const {
        netRefundLoss,
        originalPaidMargin,
        hasPostPayoutRefundLoss,
        isRefundLossSettled,
        pendingRefundProfitDeduction,
      } = analyzePostPayoutRefundLoss(b, Boolean(isMarginPaid), clientRefund, vendorRefund);

      const netIncrementalProfit = isMarginPaid
        ? (netRefundSurplus + additionalProfit - reducedProfit - pendingRefundProfitDeduction)
        : (additionalProfit - reducedProfit);
      const hasIncrementalAdjustment =
        (allAdjs.length > 0 || (isMarginPaid && (netRefundSurplus > 0 || pendingRefundProfitDeduction > 0))) &&
        (Math.abs(netIncrementalProfit) > 0.001 || additionalMargin > 0 || pendingRefundProfitDeduction > 0);

      // If original margin was already paid, the profit reflected for new margin calculation
      // is ONLY the incremental profit (upgrade/downgrade, refund surplus, or post-payout refund loss deduction)!
      const effectiveProfit = isMarginPaid
        ? netIncrementalProfit
        : (rawProfit + netIncrementalProfit);

      return {
        id: b.id,
        bookingReference: b.bookingReference,
        date: b.bookingDate || b.createdAt,
        agentName: b.agent?.name,
        leadPassenger: b.passengers[0] ? `${b.passengers[0].firstName} ${b.passengers[0].lastName}` : 'Unknown',
        totalPrice: b.totalPrice,
        paidAmount: b.paidAmount,
        refundAmount: clientRefund,
        cardPaymentCharges: b.cardPaymentCharges || 0,
        vendorCost,
        vendorRefund,
        profit: Math.round(effectiveProfit * 100) / 100,
        rawProfit: Math.round(rawProfit * 100) / 100,
        additionalProfit: Math.round(additionalProfit * 100) / 100,
        refundAdditionalProfit: Math.round(refundAdditionalProfit * 100) / 100,
        refundAdditionalMargin: Math.round(refundAdditionalMargin * 100) / 100,
        reducedProfit: Math.round(reducedProfit * 100) / 100,
        additionalMargin: Math.round(additionalMargin * 100) / 100,
        reducedMargin: Math.round(reducedMargin * 100) / 100,
        marginStatus: hasAgentPayout ? 'PAID' : (b.agentMargin?.status || 'UNPAID'),
        agentMarginVoided: b.agentMarginVoided,
        hasIncrementalAdjustment,
        isIncrementalAdjustment: isMarginPaid && hasIncrementalAdjustment,
        hasRefundSurplus: isMarginPaid && netRefundSurplus > 0,
        netRefundSurplus: Math.round(netRefundSurplus * 100) / 100,
        hasPostPayoutRefundLoss,
        postPayoutRefundLoss: netRefundLoss,
        pendingRefundProfitDeduction,
        isRefundLossSettled,
        originalPaidMargin,
        additionalMarginPaid: isAdditionalMarginPaid,
        additionalPayoutAmount: Math.round(additionalPayoutAmount * 100) / 100,
      };
    });
  },

  async calculateAgentMargins(startDate: string, endDate: string, includedBookingIds?: string[], agentId?: string, dateType?: string) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    // 0. Clean up overlapping unpaid margins for the targeted agents
    const cleanupWhere: any = {
      status: 'UNPAID',
      startDate: { lte: end },
      endDate: { gte: start }
    };
    if (agentId && agentId !== 'all') {
      cleanupWhere.agentId = agentId;
    }
    const overlappingUnpaidMargins = await prisma.agentMargin.findMany({
      where: cleanupWhere
    });

    for (const oldMargin of overlappingUnpaidMargins) {
      // Set associated bookings' margin ID to null
      await prisma.booking.updateMany({
        where: { agentMarginId: oldMargin.id },
        data: { agentMarginId: null }
      });
      
      // Delete the old margin record
      await prisma.agentMargin.delete({
        where: { id: oldMargin.id }
      });
    }

    // 1. Fetch all agents with their slabs
    const agents = await prisma.agent.findMany({
      include: {
        slabs: {
          orderBy: { minSales: 'asc' }
        }
      }
    });

    const bookingWhere: any = {
      agentId: agentId && agentId !== 'all' ? agentId : { not: null },
      status: { not: 'CANCELLED' },
      agentMarginVoided: false,
    };

    if (includedBookingIds && Array.isArray(includedBookingIds)) {
      if (includedBookingIds.length === 0) {
        return [];
      }
      bookingWhere.id = { in: includedBookingIds };
    } else {
      const refundTxDateFilter = {
        transactions: {
          some: {
            amount: { lt: 0 },
            paymentMethod: { notIn: ['AGENT PAYOUT', 'AGENT_PAYOUT', 'REFUND PROFIT ADJUSTMENT'] },
            paidOn: { gte: start, lte: end },
          },
        },
      };

      if (dateType === 'fullyPaid') {
        bookingWhere.OR = [
          {
            paymentStatus: 'PAID',
            OR: [
              { fullyPaidAt: { gte: start, lte: end } },
              { fullyPaidAt: null, createdAt: { gte: start, lte: end } },
            ],
          },
          refundTxDateFilter,
        ];
      } else {
        bookingWhere.OR = [
          { bookingDate: { gte: start, lte: end } },
          { bookingDate: null, createdAt: { gte: start, lte: end } },
          refundTxDateFilter,
        ];
      }
    }

    const eligibleBookingsList = await prisma.booking.findMany({
      where: bookingWhere,
      include: {
        bookingVendorPayments: true,
        agentMargin: { select: { id: true, status: true } },
        accommodations: { select: { refundAmount: true } },
        flightServices: { select: { refundAmount: true } },
        transportServices: { select: { refundAmount: true } },
        visaServices: { select: { refundAmount: true } },
        hotelPriceAdjustments: true,
        transportPriceAdjustments: true,
        visaPriceAdjustments: true,
        additionalServicePriceAdjustments: true,
        transactions: { select: { paymentMethod: true, amount: true, notes: true, paidOn: true } },
      }
    });

    const agentBookingsMap: { [agentId: string]: { bookingCount: number, bookingIds: string[], totalProfit: number } } = {};

    for (const b of eligibleBookingsList) {
      if (!b.agentId) continue;
      const hasAgentPayout = b.transactions?.some(
        (tx: any) => tx.paymentMethod === 'AGENT PAYOUT' || tx.paymentMethod === 'AGENT_PAYOUT'
      ) || (b.agentMargin && b.agentMargin.status === 'PAID');
      const isMarginPaid = hasAgentPayout;

      const vendorCost = b.bookingVendorPayments.reduce((sum: number, vp: any) => sum + (vp.originalCost || 0), 0);
      const vendorRefund = (b.accommodations?.reduce((sum: number, acc: any) => sum + (acc.refundAmount || 0), 0) || 0) +
                           (b.flightServices?.reduce((sum: number, fs: any) => sum + (fs.refundAmount || 0), 0) || 0) +
                           (b.transportServices?.reduce((sum: number, ts: any) => sum + (ts.refundAmount || 0), 0) || 0) +
                           (b.visaServices?.reduce((sum: number, vs: any) => sum + (vs.refundAmount || 0), 0) || 0);
      const clientRefund = b.refundAmount || 0;
      const rawProfit = b.totalPrice - vendorCost + vendorRefund - clientRefund - (b.cardPaymentCharges || 0);

      const allAdjs = [
        ...(b.hotelPriceAdjustments || []),
        ...(b.transportPriceAdjustments || []),
        ...(b.visaPriceAdjustments || []),
        ...(b.additionalServicePriceAdjustments || []),
      ];
      let additionalProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.additionalProfit || 0), 0);
      const reducedProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.reducedProfit || 0), 0);

      const netRefundSurplus = Math.max(0, vendorRefund - clientRefund);
      const { pendingRefundProfitDeduction } = analyzePostPayoutRefundLoss(
        b,
        Boolean(isMarginPaid),
        clientRefund,
        vendorRefund
      );
      const netIncrementalProfit = isMarginPaid
        ? (netRefundSurplus + additionalProfit - reducedProfit - pendingRefundProfitDeduction)
        : (additionalProfit - reducedProfit);

      const effectiveProfit = isMarginPaid
        ? netIncrementalProfit
        : (rawProfit + netIncrementalProfit);

      if (!agentBookingsMap[b.agentId]) {
        agentBookingsMap[b.agentId] = { bookingCount: 0, bookingIds: [], totalProfit: 0 };
      }
      agentBookingsMap[b.agentId].bookingCount += 1;
      agentBookingsMap[b.agentId].bookingIds.push(b.id);
      agentBookingsMap[b.agentId].totalProfit += effectiveProfit;
    }

    let eligibleBookingsRaw = Object.entries(agentBookingsMap).map(([aId, data]) => ({
      agentId: aId,
      bookingCount: data.bookingCount,
      bookingIds: data.bookingIds,
      totalProfit: Math.round(data.totalProfit * 100) / 100,
    }));

    if (agentId && agentId !== 'all') {
      eligibleBookingsRaw = eligibleBookingsRaw.filter((b: any) => b.agentId === agentId);
    }

    const marginsCreated = [];

    // 3. Process each agent
    for (const data of eligibleBookingsRaw) {
      const agentId = data.agentId;
      const totalProfit = data.totalProfit || 0;
      const bookingCount = data.bookingCount || 0;

      const agent = agents.find((a: any) => a.id === agentId);
      if (!agent) continue;

      // Find applicable slab
      const slabs = agent.slabs;
      let applicableSlab = null;

      for (const slab of slabs) {
        if (totalProfit >= slab.minSales && (slab.maxSales === null || totalProfit <= slab.maxSales)) {
          applicableSlab = slab;
          break;
        }
      }

      // If no slab matches, default to 0%
      const marginPercentage = applicableSlab ? applicableSlab.commissionRate : 0;
      const marginAmount = totalProfit * (marginPercentage / 100);

      // Create or update the margin record
      const marginRecord = await prisma.agentMargin.upsert({
        where: {
          agentId_startDate_endDate: {
            agentId,
            startDate: start,
            endDate: end
          }
        },
        update: {
          bookingCount,
          totalProfit,
          marginPercentage,
          marginAmount,
          updatedAt: new Date()
        },
        create: {
          agentId,
          startDate: start,
          endDate: end,
          bookingCount,
          totalProfit,
          marginPercentage,
          marginAmount
        }
      });

      // Update the bookings to link to this margin record
      if (marginRecord) {
        // Clear old ones just in case recalculation removed some
        await prisma.booking.updateMany({
          where: { agentMarginId: marginRecord.id },
          data: { agentMarginId: null }
        });

        if (data.bookingIds && data.bookingIds.length > 0) {
          await prisma.booking.updateMany({
            where: { id: { in: data.bookingIds } },
            data: { agentMarginId: marginRecord.id }
          });
        }
      }

      marginsCreated.push(marginRecord);
    }

    return marginsCreated;
  },

  async getAllMargins(query: any) {
    const { startDate, endDate, agentId, status, limit, offset } = query;
    const where: any = {};

    if (startDate) where.startDate = { gte: new Date(startDate) };
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      where.endDate = { lte: end };
    }
    if (agentId && agentId !== 'all') where.agentId = agentId;
    if (status && status !== 'all') {
      if (status === 'VOIDED') {
        where.OR = [
          { status: 'VOIDED' },
          { marginPercentage: 0 }
        ];
      } else if (status === 'UNPAID') {
        where.status = 'UNPAID';
        where.marginPercentage = { gt: 0 };
      } else {
        where.status = status;
      }
    }

    // Self-healing: Recalculate any unpaid margins matching the filters to ensure correct profits in DB
    try {
      const unpaidMargins = await prisma.agentMargin.findMany({
        where: {
          ...where,
          status: 'UNPAID'
        },
        select: { id: true }
      });
      for (const m of unpaidMargins) {
        await agentMarginService.recalculateMarginRecord(m.id);
      }
    } catch (err) {
      // Ignore database errors
    }

    const takeVal = limit !== undefined ? (Number(limit) || 10) : undefined;
    const skipVal = offset !== undefined ? (Number(offset) || 0) : undefined;

    // Base condition without status filter to calculate counts across tabs
    const baseWhere: any = {};
    if (startDate) baseWhere.startDate = { gte: new Date(startDate) };
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      baseWhere.endDate = { lte: end };
    }
    if (agentId && agentId !== 'all') baseWhere.agentId = agentId;

    const [total, items, stats, paidStats, unpaidStats, voidedStats, totalCounts] = await Promise.all([
      prisma.agentMargin.count({ where }),
      prisma.agentMargin.findMany({
        where,
        include: {
          agent: {
            select: { id: true, name: true, email: true }
          },
          paidBy: {
            select: { id: true, firstName: true, lastName: true }
          }
        },
        orderBy: [
          { startDate: 'desc' },
          { agent: { name: 'asc' } }
        ],
        ...(takeVal !== undefined ? { take: takeVal, skip: skipVal } : {}),
      }),
      prisma.agentMargin.aggregate({
        where,
        _sum: {
          totalProfit: true,
          marginAmount: true,
          bookingCount: true,
        }
      }),
      prisma.agentMargin.aggregate({
        where: { ...baseWhere, status: 'PAID' },
        _sum: {
          totalProfit: true,
          marginAmount: true,
          bookingCount: true,
        },
        _count: { id: true }
      }),
      prisma.agentMargin.aggregate({
        where: { ...baseWhere, status: 'UNPAID', marginPercentage: { gt: 0 } },
        _sum: {
          totalProfit: true,
          marginAmount: true,
          bookingCount: true,
        },
        _count: { id: true }
      }),
      prisma.agentMargin.aggregate({
        where: {
          ...baseWhere,
          OR: [
            { status: 'VOIDED' },
            { marginPercentage: 0 }
          ]
        },
        _sum: {
          totalProfit: true,
          bookingCount: true,
        },
        _count: { id: true }
      }),
      prisma.agentMargin.count({ where: baseWhere })
    ]);

    const summary = {
      totalProfit: Math.round((stats._sum.totalProfit || 0) * 100) / 100,
      totalMarginAmount: Math.round((stats._sum.marginAmount || 0) * 100) / 100,
      totalPaidMargin: Math.round((paidStats._sum.marginAmount || 0) * 100) / 100,
      totalPaidProfit: Math.round((paidStats._sum.totalProfit || 0) * 100) / 100,
      totalUnpaidMargin: Math.round((unpaidStats._sum.marginAmount || 0) * 100) / 100,
      totalUnpaidProfit: Math.round((unpaidStats._sum.totalProfit || 0) * 100) / 100,
      totalBookings: stats._sum.bookingCount || 0,
      allCount: totalCounts,
      paidCount: paidStats._count.id || 0,
      unpaidCount: unpaidStats._count.id || 0,
      voidedCount: voidedStats._count.id || 0,
    };

    if (takeVal !== undefined || skipVal !== undefined) {
      return { total, limit: takeVal || 10, offset: skipVal || 0, items, summary };
    }

    return { total, items, summary };
  },

  async getAgentMargins(agentId: string, query: any = {}) {
    const { startDate, endDate, status } = query;
    const where: any = { agentId };

    if (startDate) where.startDate = { gte: new Date(startDate) };
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      where.endDate = { lte: end };
    }
    if (status && status !== 'all') {
      if (status === 'VOIDED') {
        where.marginPercentage = 0;
      } else {
        where.status = status;
      }
    }

    // Self-healing: Recalculate any unpaid margins matching the filters to ensure correct profits in DB
    try {
      const unpaidMargins = await prisma.agentMargin.findMany({
        where: {
          ...where,
          status: 'UNPAID'
        },
        select: { id: true }
      });
      for (const m of unpaidMargins) {
        await agentMarginService.recalculateMarginRecord(m.id);
      }
    } catch (err) {
      // Ignore database errors
    }

    return prisma.agentMargin.findMany({
      where,
      orderBy: [
        { startDate: 'desc' }
      ]
    });
  },

  async markAsPaid(id: string, adminId: string, notes?: string, customAmount?: number) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id },
      include: { 
        agent: true,
        bookings: {
          select: {
            id: true,
            bookingReference: true,
            paidAmount: true,
            refundAmount: true,
            cardPaymentCharges: true,
            totalPrice: true,
            bookingVendorPayments: {
              select: { originalCost: true }
            },
            accommodations: { select: { refundAmount: true } },
            flightServices: { select: { refundAmount: true } },
            transportServices: { select: { refundAmount: true } },
            visaServices: { select: { refundAmount: true } },
            transactions: { select: { paymentMethod: true, amount: true, notes: true, paidOn: true } }
          }
        }
      }
    });

    if (!margin) {
      throw createError(404, 'Margin record not found');
    }

    if (margin.status === 'PAID') {
      throw createError(400, 'Margin is already paid');
    }

    const finalMarginAmount = (customAmount !== undefined && customAmount !== null && !isNaN(Number(customAmount)))
      ? Number(customAmount)
      : margin.marginAmount;

    const periodStr = `${margin.startDate.toISOString().split('T')[0]} to ${margin.endDate.toISOString().split('T')[0]}`;

    const transactionsData = margin.bookings.map((b: any) => {
      const vendorCost = b.bookingVendorPayments.reduce((sum: number, vp: any) => sum + vp.originalCost, 0);
      const vendorRefund = (b.accommodations?.reduce((sum: number, acc: any) => sum + (acc.refundAmount || 0), 0) || 0) +
                           (b.flightServices?.reduce((sum: number, fs: any) => sum + (fs.refundAmount || 0), 0) || 0) +
                           (b.transportServices?.reduce((sum: number, ts: any) => sum + (ts.refundAmount || 0), 0) || 0) +
                           (b.visaServices?.reduce((sum: number, vs: any) => sum + (vs.refundAmount || 0), 0) || 0);
      const clientRefund = b.refundAmount || 0;
      const hasPriorPayout = (b.transactions || []).some((tx: any) => {
        const m = (tx.paymentMethod || '').toUpperCase();
        return m === 'AGENT PAYOUT' || m === 'AGENT_PAYOUT';
      });
      const { pendingRefundProfitDeduction } = analyzePostPayoutRefundLoss(
        b,
        hasPriorPayout,
        clientRefund,
        vendorRefund
      );

      // If this booking was included in this cycle to settle a post-payout client refund loss,
      // log a permanent £0 audit trail entry so it is remembered and never deducted again.
      if (hasPriorPayout && pendingRefundProfitDeduction > 0) {
        return {
          bookingId: b.id,
          amount: 0,
          paymentMethod: 'REFUND PROFIT ADJUSTMENT',
          notes: `Post-Payout Refund Profit Deduction (-£${pendingRefundProfitDeduction.toFixed(2)}) settled in Agent Margin Payout for ${periodStr}`
        };
      }

      const profit = b.totalPrice - vendorCost + vendorRefund - clientRefund - (b.cardPaymentCharges || 0);
      const bookingMargin = (margin.totalProfit > 0 && finalMarginAmount > 0)
        ? (profit / margin.totalProfit) * finalMarginAmount
        : profit * (margin.marginPercentage / 100);

      return {
        bookingId: b.id,
        amount: -bookingMargin,
        paymentMethod: 'AGENT PAYOUT',
        notes: `Agent Margin Payout for ${periodStr}`
      };
    });

    const bookingRefs = margin.bookings.map(b => b.bookingReference).join(', ');
    const ledgerNotes = `Agent Margin Payout for ${periodStr}${bookingRefs ? ` | Bookings: ${bookingRefs}` : ''}`;

    // Transaction to update margin, create ledger, and insert booking transactions
    const [updatedMargin, ledgerEntry, bookingTransactions] = await prisma.$transaction([
      prisma.agentMargin.update({
        where: { id },
        data: {
          status: 'PAID',
          marginAmount: finalMarginAmount,
          paidDate: new Date(),
          paidById: adminId,
          notes: notes || margin.notes
        }
      }),
      // Create ledger transaction
      prisma.vendorLedger.create({
        data: {
          agentId: margin.agentId,
          eventType: 'AGENT_PAYOUT',
          debit: finalMarginAmount,
          credit: 0,
          runningBalance: 0,
          notes: ledgerNotes,
          referenceNumber: `MARGIN-${margin.id.slice(-6).toUpperCase()}`,
          createdById: adminId
        }
      }),
      ...(transactionsData.length > 0 ? [
        prisma.bookingTransaction.createMany({
          data: transactionsData
        })
      ] : [])
    ]);

    return updatedMargin;
  },

  async resetPayment(id: string) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id },
      include: { bookings: true }
    });

    if (!margin) {
      throw createError(404, 'Margin record not found');
    }

    if (margin.status !== 'PAID') {
      throw createError(400, 'Margin is not paid');
    }

    // Transaction to reset margin, remove ledger, and remove booking transactions
    const bookingIds = margin.bookings.map(b => b.id);
    
    await prisma.$transaction([
      prisma.agentMargin.update({
        where: { id },
        data: {
          status: 'UNPAID',
          paidDate: null,
          paidById: null
        }
      }),
      // Delete the corresponding ledger entry
      prisma.vendorLedger.deleteMany({
        where: {
          agentId: margin.agentId,
          eventType: 'AGENT_PAYOUT',
          referenceNumber: `MARGIN-${margin.id.slice(-6).toUpperCase()}`
        }
      }),
      // Delete corresponding booking transactions
      ...(bookingIds.length > 0 ? [
        (() => {
          const periodStr = `${margin.startDate.toISOString().split('T')[0]} to ${margin.endDate.toISOString().split('T')[0]}`;
          return prisma.bookingTransaction.deleteMany({
            where: {
              bookingId: { in: bookingIds },
              paymentMethod: 'AGENT PAYOUT',
              notes: `Agent Margin Payout for ${periodStr}`
            }
          });
        })()
      ] : [])
    ]);

    return { success: true };
  },

  async getMarginBookings(marginId: string) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id: marginId }
    });

    if (!margin) throw createError(404, 'Margin record not found');

    const bookings = await prisma.booking.findMany({
      where: {
        agentMarginId: marginId
      },
      include: {
        user: { select: { firstName: true, lastName: true } },
        agent: {
          select: {
            id: true,
            name: true,
            slabs: { orderBy: { minSales: 'asc' } }
          }
        },
        bookingVendorPayments: true,
        accommodations: { select: { refundAmount: true } },
        flightServices: { select: { refundAmount: true } },
        transportServices: { select: { refundAmount: true } },
        visaServices: { select: { refundAmount: true } },
        hotelPriceAdjustments: true,
        transportPriceAdjustments: true,
        visaPriceAdjustments: true,
        additionalServicePriceAdjustments: true,
        transactions: { select: { paymentMethod: true, amount: true, notes: true, paidOn: true } },
      }
    });

    const currentPeriodStr = `${margin.startDate.toISOString().split('T')[0]} to ${margin.endDate.toISOString().split('T')[0]}`;
    const currentMarginNote = `Agent Margin Payout for ${currentPeriodStr}`;

    return bookings.map((b: any) => {
      const hasPriorAgentPayout = (b.transactions || []).some((tx: any) => {
        const method = (tx.paymentMethod || '').toUpperCase();
        const notes = tx.notes || '';
        if (method === 'AGENT PAYOUT' || method === 'AGENT_PAYOUT') {
          if (margin.status === 'PAID' && notes === currentMarginNote) return false;
          if (notes.includes('additional agent margin') || notes.includes('additional margin')) return false;
          return true;
        }
        return false;
      }) || (b.agentMarginId && b.agentMarginId !== marginId);
      const isMarginPaid = hasPriorAgentPayout;

      const vendorCost = b.bookingVendorPayments.reduce((sum: number, vp: any) => sum + vp.originalCost, 0);
      const vendorRefund = (b.accommodations?.reduce((sum: number, acc: any) => sum + (acc.refundAmount || 0), 0) || 0) +
                           (b.flightServices?.reduce((sum: number, fs: any) => sum + (fs.refundAmount || 0), 0) || 0) +
                           (b.transportServices?.reduce((sum: number, ts: any) => sum + (ts.refundAmount || 0), 0) || 0) +
                           (b.visaServices?.reduce((sum: number, vs: any) => sum + (vs.refundAmount || 0), 0) || 0);
      const clientRefund = b.refundAmount || 0;
      const rawProfit = b.totalPrice - vendorCost + vendorRefund - clientRefund - (b.cardPaymentCharges || 0);

      const allAdjs = [
        ...(b.hotelPriceAdjustments || []),
        ...(b.transportPriceAdjustments || []),
        ...(b.visaPriceAdjustments || []),
        ...(b.additionalServicePriceAdjustments || []),
      ];
      let additionalProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.additionalProfit || 0), 0);
      const reducedProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.reducedProfit || 0), 0);
      let additionalMargin = allAdjs.reduce((sum: number, a: any) => sum + (a.additionalMargin || 0), 0);
      const reducedMargin = allAdjs.reduce((sum: number, a: any) => sum + (a.reducedMargin || 0), 0);

      const netRefundSurplus = Math.max(0, vendorRefund - clientRefund);
      let refundAdditionalMargin = 0;
      let refundAdditionalProfit = 0;

      if (netRefundSurplus > 0) {
        let commissionRate = 8;
        if (b.agent?.slabs && b.agent.slabs.length > 0) {
          for (const slab of b.agent.slabs) {
            if (b.totalPrice >= slab.minSales && (slab.maxSales === null || b.totalPrice <= slab.maxSales)) {
              commissionRate = slab.commissionRate;
              break;
            }
          }
        }
        refundAdditionalMargin = Math.round((netRefundSurplus * (commissionRate / 100)) * 100) / 100;
        refundAdditionalProfit = Math.round((netRefundSurplus - refundAdditionalMargin) * 100) / 100;
        additionalMargin += refundAdditionalMargin;
      }

      const additionalPayoutAmount = Math.abs(
        (b.transactions || [])
          .filter((tx: any) => {
            const method = (tx.paymentMethod || '').toUpperCase();
            const notes = (tx.notes || '').toLowerCase();
            return (
              (method === 'AGENT PAYOUT' || method === 'AGENT_PAYOUT') &&
              (notes.includes('additional agent margin') ||
               notes.includes('additional margin') ||
               notes.includes('refund surplus'))
            );
          })
          .reduce((sum: number, tx: any) => sum + (tx.amount || 0), 0)
      );
      const isAdditionalMarginPaid = additionalMargin > 0 && additionalPayoutAmount >= additionalMargin - 0.01;

      const {
        netRefundLoss,
        originalPaidMargin,
        hasPostPayoutRefundLoss,
        isRefundLossSettled,
        pendingRefundProfitDeduction,
      } = analyzePostPayoutRefundLoss(b, isMarginPaid, clientRefund, vendorRefund, currentPeriodStr);

      const netIncrementalProfit = isMarginPaid
        ? (netRefundSurplus + additionalProfit - reducedProfit - pendingRefundProfitDeduction)
        : (additionalProfit - reducedProfit);
      const hasIncrementalAdjustment =
        (allAdjs.length > 0 || (isMarginPaid && (netRefundSurplus > 0 || pendingRefundProfitDeduction > 0))) &&
        (Math.abs(netIncrementalProfit) > 0.001 || additionalMargin > 0 || pendingRefundProfitDeduction > 0);

      const effectiveProfit = isMarginPaid
        ? netIncrementalProfit
        : (rawProfit + netIncrementalProfit);

      return {
        id: b.id,
        bookingReference: b.bookingReference,
        customerName: b.user ? `${b.user.firstName} ${b.user.lastName}` : 'Unknown',
        createdAt: b.createdAt,
        totalPrice: b.totalPrice,
        paidAmount: b.paidAmount,
        refundAmount: clientRefund,
        vendorRefund,
        cardPaymentCharges: b.cardPaymentCharges || 0,
        vendorCost,
        rawProfit: Math.round(rawProfit * 100) / 100,
        additionalProfit: Math.round(additionalProfit * 100) / 100,
        refundAdditionalProfit: Math.round(refundAdditionalProfit * 100) / 100,
        refundAdditionalMargin: Math.round(refundAdditionalMargin * 100) / 100,
        reducedProfit: Math.round(reducedProfit * 100) / 100,
        additionalMargin: Math.round(additionalMargin * 100) / 100,
        reducedMargin: Math.round(reducedMargin * 100) / 100,
        profit: Math.round(effectiveProfit * 100) / 100,
        hasPostPayoutRefundLoss,
        postPayoutRefundLoss: netRefundLoss,
        pendingRefundProfitDeduction,
        isRefundLossSettled,
        originalPaidMargin,
        agentMarginVoided: b.agentMarginVoided,
        hasAdjustments: allAdjs.length > 0 || netRefundSurplus > 0,
        hasRefundSurplus: isMarginPaid && netRefundSurplus > 0,
        hasIncrementalAdjustment,
        isIncrementalAdjustment: isMarginPaid && hasIncrementalAdjustment,
        netRefundSurplus: Math.round(netRefundSurplus * 100) / 100,
        additionalMarginPaid: isAdditionalMarginPaid,
        destination: ''
      };
    });
  },

  async toggleMarginVoid(bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw createError(404, 'Booking not found');

    const updated = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        agentMarginVoided: !booking.agentMarginVoided
      }
    });

    if (booking.agentMarginId) {
      await this.recalculateMarginRecord(booking.agentMarginId);
    }

    return updated;
  },

  async unvoidMargin(marginId: string) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id: marginId }
    });
    if (!margin) throw createError(404, 'Margin record not found');

    const start = new Date(margin.startDate);
    const end = new Date(margin.endDate);
    end.setHours(23, 59, 59, 999);

    // Unvoid all bookings linked to this margin, and link any unlinked eligible bookings
    await prisma.booking.updateMany({
      where: {
        OR: [
          { agentMarginId: marginId },
          {
            agentId: margin.agentId,
            status: { not: 'CANCELLED' },
            OR: [
              { bookingDate: { gte: start, lte: end } },
              { bookingDate: null, createdAt: { gte: start, lte: end } }
            ]
          }
        ]
      },
      data: {
        agentMarginId: marginId,
        agentMarginVoided: false
      }
    });

    const updated = await this.recalculateMarginRecord(marginId);
    if (margin.status === 'VOIDED') {
      return prisma.agentMargin.update({
        where: { id: marginId },
        data: { status: 'UNPAID' }
      });
    }
    return updated;
  },

  async voidMargin(marginId: string) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id: marginId }
    });
    if (!margin) throw createError(404, 'Margin record not found');

    // Mark all bookings linked to this margin as voided
    await prisma.booking.updateMany({
      where: { agentMarginId: marginId },
      data: {
        agentMarginVoided: true
      }
    });

    return prisma.agentMargin.update({
      where: { id: marginId },
      data: {
        status: 'VOIDED',
        bookingCount: 0,
        totalProfit: 0,
        marginPercentage: 0,
        marginAmount: 0
      }
    });
  },

  async toggleMarginPeriodVoid(marginId: string) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id: marginId }
    });
    if (!margin) throw createError(404, 'Margin record not found');

    if (margin.status === 'VOIDED' || margin.marginPercentage === 0) {
      return this.unvoidMargin(marginId);
    } else {
      return this.voidMargin(marginId);
    }
  },

  async recalculateMarginRecord(marginId: string) {
    const margin = await prisma.agentMargin.findUnique({
      where: { id: marginId },
      include: {
        bookings: {
          include: {
            bookingVendorPayments: true,
            accommodations: { select: { refundAmount: true } },
            flightServices: { select: { refundAmount: true } },
            transportServices: { select: { refundAmount: true } },
            visaServices: { select: { refundAmount: true } },
            hotelPriceAdjustments: true,
            transportPriceAdjustments: true,
            visaPriceAdjustments: true,
            additionalServicePriceAdjustments: true,
            transactions: { select: { paymentMethod: true, amount: true, notes: true, paidOn: true } },
          }
        }
      }
    });

    if (!margin) return;

    const currentPeriodStr = `${margin.startDate.toISOString().split('T')[0]} to ${margin.endDate.toISOString().split('T')[0]}`;
    const currentMarginNote = `Agent Margin Payout for ${currentPeriodStr}`;

    // Filter to only non-voided bookings to recalculate margin details
    const nonVoidedBookings = margin.bookings.filter(b => !b.agentMarginVoided);
    const nonVoidedCount = nonVoidedBookings.length;

    let nonVoidedProfit = 0;
    for (const b of nonVoidedBookings) {
      const vendorCost = b.bookingVendorPayments.reduce((sum: number, vp: any) => sum + (vp.originalCost || 0), 0);
      const vendorRefund = (b.accommodations?.reduce((sum: number, acc: any) => sum + (acc.refundAmount || 0), 0) || 0) +
                           (b.flightServices?.reduce((sum: number, fs: any) => sum + (fs.refundAmount || 0), 0) || 0) +
                           (b.transportServices?.reduce((sum: number, ts: any) => sum + (ts.refundAmount || 0), 0) || 0) +
                           (b.visaServices?.reduce((sum: number, vs: any) => sum + (vs.refundAmount || 0), 0) || 0);
      const clientRefund = b.refundAmount || 0;
      const rawProfit = b.totalPrice - vendorCost + vendorRefund - clientRefund - (b.cardPaymentCharges || 0);

      const allAdjs = [
        ...(b.hotelPriceAdjustments || []),
        ...(b.transportPriceAdjustments || []),
        ...(b.visaPriceAdjustments || []),
        ...(b.additionalServicePriceAdjustments || []),
      ];
      const addlProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.additionalProfit || 0), 0);
      const redProfit = allAdjs.reduce((sum: number, a: any) => sum + (a.reducedProfit || 0), 0);

      const netRefundSurplus = Math.max(0, vendorRefund - clientRefund);
      const hasPriorAgentPayout = (b.transactions || []).some((tx: any) => {
        const method = (tx.paymentMethod || '').toUpperCase();
        const notes = tx.notes || '';
        if (method === 'AGENT PAYOUT' || method === 'AGENT_PAYOUT') {
          if (margin.status === 'PAID' && notes === currentMarginNote) return false;
          if (notes.includes('additional agent margin') || notes.includes('additional margin')) return false;
          return true;
        }
        return false;
      }) || (b.agentMarginId && b.agentMarginId !== marginId);
      const isMarginPaid = hasPriorAgentPayout;

      const { pendingRefundProfitDeduction } = analyzePostPayoutRefundLoss(
        b,
        Boolean(isMarginPaid),
        clientRefund,
        vendorRefund,
        currentPeriodStr
      );

      const netIncrementalProfit = isMarginPaid
        ? (netRefundSurplus + addlProfit - redProfit - pendingRefundProfitDeduction)
        : (addlProfit - redProfit);

      const effectiveProfit = isMarginPaid
        ? netIncrementalProfit
        : (rawProfit + netIncrementalProfit);

      nonVoidedProfit += effectiveProfit;
    }

    // Find agent's applicable slab based on the non-voided/qualified profit
    const agent = await prisma.agent.findUnique({
      where: { id: margin.agentId },
      include: {
        slabs: { orderBy: { minSales: 'asc' } }
      }
    });

    let marginPercentage = 0;
    if (agent && agent.slabs.length > 0) {
      for (const slab of agent.slabs) {
        if (nonVoidedProfit >= slab.minSales && (slab.maxSales === null || nonVoidedProfit <= slab.maxSales)) {
          marginPercentage = slab.commissionRate;
          break;
        }
      }
    }

    const marginAmount = nonVoidedProfit * (marginPercentage / 100);

    return prisma.agentMargin.update({
      where: { id: marginId },
      data: {
        bookingCount: nonVoidedCount,
        totalProfit: nonVoidedProfit,
        marginPercentage,
        marginAmount,
        status: margin.status === 'PAID' ? 'PAID' : (nonVoidedCount === 0 ? 'VOIDED' : 'UNPAID')
      }
    });
  }
};
