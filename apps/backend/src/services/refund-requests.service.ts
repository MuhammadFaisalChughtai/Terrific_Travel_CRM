import {
  PaymentProvider,
  PaymentStatus,
  RefundRequestStatus,
  RefundSource,
} from "@prisma/client";
import { prisma } from "../config";
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "../middleware/error.middleware";
import { vendorsService } from "./vendors.service";
import { isCustomerTransaction } from "../utils/booking-financials";

export interface RefundActor {
  id: string;
  firstName?: string;
  lastName?: string;
  roles?: string[];
  agentId?: string | null;
}

export interface CreateRefundRequestInput {
  bookingId?: string;
  bookingReference?: string;
  amount: number | string;
  currency?: string;
  paymentMethod?: string;
  accountHolderName: string;
  bankName: string;
  sortCode?: string;
  accountNumber?: string;
  iban?: string;
  swiftCode?: string;
  payoutReference?: string;
  reason: string;
}

export interface DirectAdminRefundInput extends CreateRefundRequestInput {
  transactionReference?: string;
}

function isAdminActor(user?: RefundActor): boolean {
  if (!user?.roles || !Array.isArray(user.roles)) return false;
  return user.roles.some((role) => {
    const clean = (role || "").toUpperCase().replace(/[\s_-]+/g, "");
    return ["ADMIN", "SUPERADMIN", "ROOT", "ADMINISTRATOR"].includes(clean);
  });
}

function normalizeString(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function formatPayoutSummary(req: {
  accountHolderName: string;
  bankName: string;
  sortCode?: string | null;
  accountNumber?: string | null;
  iban?: string | null;
  swiftCode?: string | null;
  payoutReference?: string | null;
  transactionReference?: string | null;
}): string {
  const parts: string[] = [
    `Payee: ${req.accountHolderName}`,
    `Bank: ${req.bankName}`,
  ];
  if (req.sortCode && req.accountNumber) {
    parts.push(`Sort/Acc: ${req.sortCode} / ${req.accountNumber}`);
  }
  if (req.iban) {
    parts.push(`IBAN: ${req.iban}`);
  }
  if (req.swiftCode) {
    parts.push(`SWIFT: ${req.swiftCode}`);
  }
  if (req.payoutReference) {
    parts.push(`Ref: ${req.payoutReference}`);
  }
  if (req.transactionReference) {
    parts.push(`TxRef: ${req.transactionReference}`);
  }
  return parts.join(" | ");
}

export class RefundRequestsService {
  /**
   * Dedicated, idempotent refund-posting handler keyed by refund_request_id.
   * Safe against double-posting via both RefundRequest.postedAt/postedPaymentId
   * and Payment.transactionId (@unique = `refund_req_<refund_request_id>`).
   */
  private async postRefundToBookingLedger(
    tx: any,
    refundRequest: any,
    booking: any,
    actorUserId: string,
    source: RefundSource,
  ) {
    const idempotencyKey = `refund_req_${refundRequest.id}`;

    // Idempotency guard #1: already marked posted on the refund request record
    if (
      refundRequest.postedAt ||
      refundRequest.postedPaymentId ||
      refundRequest.postedTransactionId
    ) {
      return {
        alreadyPosted: true,
        paymentId: refundRequest.postedPaymentId,
        transactionId: refundRequest.postedTransactionId,
      };
    }

    // Idempotency guard #2: check unique Payment.transactionId keyed by refund_request_id
    const existingPayment = await tx.payment.findUnique({
      where: { transactionId: idempotencyKey },
    });
    if (existingPayment) {
      return {
        alreadyPosted: true,
        paymentId: existingPayment.id,
        transactionId: refundRequest.postedTransactionId,
      };
    }

    const amount = Math.round(Number(refundRequest.amount) * 100) / 100;
    const now = new Date();
    const sourceLabel =
      source === RefundSource.admin_direct
        ? "Admin Direct Refund"
        : "Approved Refund Request";

    const payoutSummary = formatPayoutSummary(refundRequest);
    const ledgerNote = `[REFUND:${refundRequest.id.slice(0, 8).toUpperCase()}] ${sourceLabel} (${refundRequest.currency} ${amount.toFixed(2)}) — Reason: ${refundRequest.reason} | ${payoutSummary}`;

    // 1. Create explicit Payment record with status REFUNDED and unique idempotency key
    const payment = await tx.payment.create({
      data: {
        bookingId: booking.id,
        amount: -amount,
        provider: PaymentProvider.MANUAL,
        status: PaymentStatus.REFUNDED,
        transactionId: idempotencyKey,
      },
    });

    // 2. Recompute booking financial summary accurately
    const existingTxs = await tx.bookingTransaction.findMany({
      where: { bookingId: booking.id },
    });
    const existingClientPaid = existingTxs
      .filter(isCustomerTransaction)
      .reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);

    const basePaid =
      existingClientPaid > 0
        ? existingClientPaid
        : Number(booking.paidAmount) || 0;
    const newPaidAmount = Math.max(
      0,
      Math.round((basePaid - amount) * 100) / 100,
    );
    const currentRefund =
      Math.round((Number(booking.refundAmount) || 0) * 100) / 100;
    const newTotalRefund = Math.round((currentRefund + amount) * 100) / 100;
    const netTotalPrice = Math.max(
      0,
      Math.round(((Number(booking.totalPrice) || 0) - newTotalRefund) * 100) /
        100,
    );
    const newRemainingAmount = Math.max(
      0,
      Math.round((netTotalPrice - newPaidAmount) * 100) / 100,
    );

    // Explicit refund paymentStatus — never leave booking stuck in a misleading PENDING state
    let paymentStatus: string;
    let fullyPaidAt = booking.fullyPaidAt;
    if (netTotalPrice <= 0 || newPaidAmount <= 0) {
      paymentStatus = "REFUNDED";
      fullyPaidAt = null;
    } else if (newRemainingAmount <= 0) {
      paymentStatus = "PARTIALLY_REFUNDED";
      fullyPaidAt = booking.fullyPaidAt || now;
    } else {
      paymentStatus = "PARTIALLY_PAID";
      fullyPaidAt = null;
    }

    await tx.booking.update({
      where: { id: booking.id },
      data: {
        refundAmount: { increment: amount },
        paidAmount: newPaidAmount,
        remainingAmount: newRemainingAmount,
        paymentStatus,
        fullyPaidAt,
      },
    });

    // 3. Create explicit negative BookingTransaction entry
    const bookingTx = await tx.bookingTransaction.create({
      data: {
        bookingId: booking.id,
        amount: -amount,
        paymentMethod: refundRequest.paymentMethod || "Bank Transfer",
        paidOn: now,
        notes: ledgerNote,
      },
    });

    // 4. Append to global ledger (VendorLedger) as CUSTOMER_REFUND
    await vendorsService.appendLedgerEntry(tx, {
      bookingId: booking.id,
      bookingReference: booking.bookingReference ?? undefined,
      eventType: "CUSTOMER_REFUND",
      debit: 0.0,
      credit: amount,
      notes: ledgerNote,
      createdById: actorUserId,
      referenceNumber: idempotencyKey,
      createdAt: now,
    });

    // 5. Mark refund request as posted (idempotency record)
    await tx.refundRequest.update({
      where: { id: refundRequest.id },
      data: {
        postedPaymentId: payment.id,
        postedTransactionId: bookingTx.id,
        postedAt: now,
      },
    });

    return {
      alreadyPosted: false,
      paymentId: payment.id,
      transactionId: bookingTx.id,
    };
  }

  private async writeAuditLog(params: {
    userId: string;
    action: "Create" | "Update";
    recordId: string;
    oldValue?: any;
    newValue: any;
    ipAddress?: string;
  }) {
    try {
      await prisma.auditLog.create({
        data: {
          userId: params.userId,
          action: params.action,
          module: "RefundRequests",
          recordId: params.recordId,
          oldValue: params.oldValue
            ? JSON.parse(JSON.stringify(params.oldValue))
            : null,
          newValue: JSON.parse(JSON.stringify(params.newValue)),
          ipAddress: params.ipAddress || null,
        },
      });
    } catch (error) {
      console.error("RefundRequestsService: Failed to write audit log:", error);
    }
  }

  private validateRefundPayload(
    data: CreateRefundRequestInput,
    requirePayoutReference: boolean,
  ) {
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("A valid refund amount greater than 0 is required.");
    }

    const currency = normalizeString(data.currency || "GBP").toUpperCase();
    if (!currency) {
      throw new BadRequestException("Refund currency is required.");
    }

    const accountHolderName = normalizeString(data.accountHolderName);
    if (!accountHolderName) {
      throw new BadRequestException("Account holder name is required.");
    }

    const bankName = normalizeString(data.bankName);
    if (!bankName) {
      throw new BadRequestException("Bank name is required.");
    }

    const sortCode = normalizeString(data.sortCode);
    const accountNumber = normalizeString(data.accountNumber);
    const iban = normalizeString(data.iban);
    const swiftCode = normalizeString(data.swiftCode);

    const hasUkBankDetails = Boolean(sortCode && accountNumber);
    const hasInternationalBankDetails = Boolean(iban || swiftCode);
    if (!hasUkBankDetails && !hasInternationalBankDetails) {
      throw new BadRequestException(
        "Provide either Sort Code & Account Number, or IBAN / SWIFT details.",
      );
    }

    const payoutReference = normalizeString(data.payoutReference);
    if (requirePayoutReference && !payoutReference) {
      throw new BadRequestException("Payout reference is required.");
    }

    const reason = normalizeString(data.reason);
    if (!reason) {
      throw new BadRequestException("Complete reason for refund is required.");
    }

    const paymentMethod =
      normalizeString(data.paymentMethod) || "Bank Transfer";

    return {
      amount: Math.round(amount * 100) / 100,
      currency,
      paymentMethod,
      accountHolderName,
      bankName,
      sortCode: sortCode || null,
      accountNumber: accountNumber || null,
      iban: iban || null,
      swiftCode: swiftCode || null,
      payoutReference: payoutReference || null,
      reason,
    };
  }

  private async resolveBooking(data: {
    bookingId?: string;
    bookingReference?: string;
  }) {
    const bookingId = normalizeString(data.bookingId);
    const bookingReference = normalizeString(data.bookingReference);

    if (!bookingId && !bookingReference) {
      throw new BadRequestException("Booking ID or Reference is required.");
    }

    const booking = bookingId
      ? await prisma.booking.findUnique({ where: { id: bookingId } })
      : await prisma.booking.findUnique({
          where: { bookingReference },
        });

    if (!booking) {
      throw new NotFoundException("Originating booking not found.");
    }

    return booking;
  }

  /**
   * Agent (or staff) workflow: create a pending_approval refund request.
   * Agents can never self-approve or post directly.
   */
  async createRefundRequest(
    data: CreateRefundRequestInput,
    user: RefundActor,
    ipAddress?: string,
  ) {
    const booking = await this.resolveBooking(data);
    const validated = this.validateRefundPayload(data, true);

    const refundRequest = await prisma.refundRequest.create({
      data: {
        bookingId: booking.id,
        amount: validated.amount,
        currency: validated.currency,
        paymentMethod: validated.paymentMethod,
        accountHolderName: validated.accountHolderName,
        bankName: validated.bankName,
        sortCode: validated.sortCode,
        accountNumber: validated.accountNumber,
        iban: validated.iban,
        swiftCode: validated.swiftCode,
        payoutReference: validated.payoutReference,
        reason: validated.reason,
        // Always forced to pending_approval — never self-approved
        status: RefundRequestStatus.pending_approval,
        source: RefundSource.agent_request,
        createdById: user.id,
      },
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            totalPrice: true,
            paidAmount: true,
            refundAmount: true,
            paymentStatus: true,
          },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    await this.writeAuditLog({
      userId: user.id,
      action: "Create",
      recordId: refundRequest.id,
      newValue: {
        event: "REFUND_REQUEST_CREATED",
        source: RefundSource.agent_request,
        status: RefundRequestStatus.pending_approval,
        userId: user.id,
        bookingId: booking.id,
        bookingReference: booking.bookingReference,
        amount: validated.amount,
        currency: validated.currency,
        timestamp: refundRequest.createdAt.toISOString(),
      },
      ipAddress,
    });

    // Notify Admins
    const admins = await prisma.user.findMany({
      where: {
        userRoles: {
          some: {
            role: { name: { in: ["ADMIN", "SUPER_ADMIN", "Admin", "SuperAdmin"] } },
          },
        },
      },
      select: { id: true },
    });

    const submitterName =
      [user.firstName, user.lastName].filter(Boolean).join(" ") || "An agent";
    if (admins.length > 0) {
      await prisma.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          title: "New Refund Request",
          message: `${submitterName} submitted a refund request of ${validated.currency} ${validated.amount.toFixed(2)} for booking ${booking.bookingReference || booking.id}.`,
        })),
      });
    }

    return refundRequest;
  }

  /**
   * List refund requests with strict server-side RBAC:
   * - Admins see all refund requests.
   * - Non-admin agents see only requests they created.
   */
  async listRefundRequests(query: any, user: RefundActor) {
    const admin = isAdminActor(user);
    const { status, bookingId, limit, offset } = query || {};

    const whereClause: any = {};
    if (status && Object.values(RefundRequestStatus).includes(status)) {
      whereClause.status = status;
    }
    if (bookingId) {
      whereClause.bookingId = String(bookingId);
    }
    if (!admin) {
      whereClause.createdById = user.id;
    }

    const include = {
      booking: {
        select: {
          id: true,
          bookingReference: true,
          totalPrice: true,
          paidAmount: true,
          refundAmount: true,
          paymentStatus: true,
        },
      },
      createdBy: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
      approvedBy: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
      rejectedBy: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    };

    if (limit !== undefined || offset !== undefined) {
      const takeVal = Math.min(100, Math.max(1, Number(limit) || 10));
      const skipVal = Math.max(0, Number(offset) || 0);
      const [total, items] = await Promise.all([
        prisma.refundRequest.count({ where: whereClause }),
        prisma.refundRequest.findMany({
          where: whereClause,
          include,
          orderBy: { createdAt: "desc" },
          take: takeVal,
          skip: skipVal,
        }),
      ]);
      return { total, limit: takeVal, offset: skipVal, items };
    }

    const items = await prisma.refundRequest.findMany({
      where: whereClause,
      include,
      orderBy: { createdAt: "desc" },
    });
    return { total: items.length, limit: items.length, offset: 0, items };
  }

  async getRefundRequestById(id: string, user: RefundActor) {
    const refundRequest = await prisma.refundRequest.findUnique({
      where: { id },
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            totalPrice: true,
            paidAmount: true,
            refundAmount: true,
            paymentStatus: true,
          },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        approvedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        rejectedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    if (!refundRequest) {
      throw new NotFoundException("Refund request not found.");
    }

    if (!isAdminActor(user) && refundRequest.createdById !== user.id) {
      throw new ForbiddenException(
        "Forbidden: You can only view your own refund requests.",
      );
    }

    return refundRequest;
  }

  /**
   * Admin workflow: approve a pending_approval refund request and
   * idempotently post it to the originating booking's ledger.
   */
  async approveRefundRequest(
    id: string,
    adminUser: RefundActor,
    ipAddress?: string,
    transactionReference?: string,
  ) {
    if (!isAdminActor(adminUser)) {
      throw new ForbiddenException("Only admins can approve refund requests.");
    }

    const txRef = normalizeString(transactionReference) || undefined;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.refundRequest.findUnique({
        where: { id },
        include: { booking: true },
      });

      if (!existing) {
        throw new NotFoundException("Refund request not found.");
      }

      if (existing.status !== RefundRequestStatus.pending_approval) {
        throw new BadRequestException(
          `Refund request cannot be approved because its status is '${existing.status}'.`,
        );
      }

      const now = new Date();
      const updated = await tx.refundRequest.update({
        where: { id },
        data: {
          status: RefundRequestStatus.approved,
          approvedById: adminUser.id,
          approvedAt: now,
          ...(txRef ? { transactionReference: txRef } : {}),
        },
      });

      const posting = await this.postRefundToBookingLedger(
        tx,
        updated,
        existing.booking,
        adminUser.id,
        RefundSource.agent_request,
      );

      const finalRecord = await tx.refundRequest.findUnique({
        where: { id },
        include: {
          booking: {
            select: {
              id: true,
              bookingReference: true,
              totalPrice: true,
              paidAmount: true,
              refundAmount: true,
              paymentStatus: true,
            },
          },
          createdBy: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          approvedBy: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });

      return { finalRecord, booking: existing.booking, posting };
    });

    await this.writeAuditLog({
      userId: adminUser.id,
      action: "Update",
      recordId: id,
      oldValue: { status: RefundRequestStatus.pending_approval },
      newValue: {
        event: "REFUND_REQUEST_APPROVED",
        source: RefundSource.agent_request,
        status: RefundRequestStatus.approved,
        userId: adminUser.id,
        bookingId: result.booking.id,
        bookingReference: result.booking.bookingReference,
        amount: result.finalRecord?.amount,
        currency: result.finalRecord?.currency,
        postedPaymentId: result.posting.paymentId,
        postedTransactionId: result.posting.transactionId,
        timestamp: new Date().toISOString(),
      },
      ipAddress,
    });

    if (result.finalRecord?.createdById) {
      await prisma.notification.create({
        data: {
          userId: result.finalRecord.createdById,
          title: "Refund Request Approved",
          message: `Your refund request of ${result.finalRecord.currency} ${result.finalRecord.amount.toFixed(2)} for booking ${result.booking.bookingReference || result.booking.id} has been approved and posted to the booking ledger.`,
        },
      });
    }

    return result.finalRecord;
  }

  /**
   * Admin workflow: reject a pending_approval refund request.
   * Requires a rejection reason and leaves booking ledger unchanged.
   */
  async rejectRefundRequest(
    id: string,
    reason: string,
    adminUser: RefundActor,
    ipAddress?: string,
  ) {
    if (!isAdminActor(adminUser)) {
      throw new ForbiddenException("Only admins can reject refund requests.");
    }

    const trimmedReason = normalizeString(reason);
    if (!trimmedReason) {
      throw new BadRequestException("A rejection reason is required.");
    }

    const existing = await prisma.refundRequest.findUnique({
      where: { id },
      include: { booking: true },
    });

    if (!existing) {
      throw new NotFoundException("Refund request not found.");
    }

    if (existing.status !== RefundRequestStatus.pending_approval) {
      throw new BadRequestException(
        `Refund request cannot be rejected because its status is '${existing.status}'.`,
      );
    }

    const updated = await prisma.refundRequest.update({
      where: { id },
      data: {
        status: RefundRequestStatus.rejected,
        rejectionReason: trimmedReason,
        rejectedById: adminUser.id,
        rejectedAt: new Date(),
      },
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            totalPrice: true,
            paidAmount: true,
            refundAmount: true,
            paymentStatus: true,
          },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        rejectedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    await this.writeAuditLog({
      userId: adminUser.id,
      action: "Update",
      recordId: id,
      oldValue: { status: RefundRequestStatus.pending_approval },
      newValue: {
        event: "REFUND_REQUEST_REJECTED",
        source: existing.source,
        status: RefundRequestStatus.rejected,
        rejectionReason: trimmedReason,
        userId: adminUser.id,
        bookingId: existing.bookingId,
        bookingReference: existing.booking.bookingReference,
        amount: existing.amount,
        currency: existing.currency,
        timestamp: new Date().toISOString(),
      },
      ipAddress,
    });

    await prisma.notification.create({
      data: {
        userId: existing.createdById,
        title: "Refund Request Rejected",
        message: `Your refund request of ${existing.currency} ${existing.amount.toFixed(2)} for booking ${existing.booking.bookingReference || existing.bookingId} was rejected. Reason: ${trimmedReason}`,
      },
    });

    return updated;
  }

  /**
   * Admin workflow: direct refund entry inside a booking without pending_approval queue.
   * Reuses the exact same idempotent postRefundToBookingLedger handler and logs as admin_direct.
   */
  async createDirectAdminRefund(
    data: DirectAdminRefundInput,
    adminUser: RefundActor,
    ipAddress?: string,
  ) {
    if (!isAdminActor(adminUser)) {
      throw new ForbiddenException(
        "Only admins can post direct refunds.",
      );
    }

    const booking = await this.resolveBooking(data);
    const validated = this.validateRefundPayload(data, false);
    const transactionReference =
      normalizeString(data.transactionReference) || null;

    const result = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const created = await tx.refundRequest.create({
        data: {
          bookingId: booking.id,
          amount: validated.amount,
          currency: validated.currency,
          paymentMethod: validated.paymentMethod,
          accountHolderName: validated.accountHolderName,
          bankName: validated.bankName,
          sortCode: validated.sortCode,
          accountNumber: validated.accountNumber,
          iban: validated.iban,
          swiftCode: validated.swiftCode,
          payoutReference: validated.payoutReference,
          transactionReference,
          reason: validated.reason,
          status: RefundRequestStatus.approved,
          source: RefundSource.admin_direct,
          createdById: adminUser.id,
          approvedById: adminUser.id,
          approvedAt: now,
        },
      });

      const posting = await this.postRefundToBookingLedger(
        tx,
        created,
        booking,
        adminUser.id,
        RefundSource.admin_direct,
      );

      const finalRecord = await tx.refundRequest.findUnique({
        where: { id: created.id },
        include: {
          booking: {
            select: {
              id: true,
              bookingReference: true,
              totalPrice: true,
              paidAmount: true,
              refundAmount: true,
              paymentStatus: true,
            },
          },
          createdBy: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          approvedBy: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });

      return { finalRecord, posting };
    });

    await this.writeAuditLog({
      userId: adminUser.id,
      action: "Create",
      recordId: result.finalRecord!.id,
      newValue: {
        event: "ADMIN_DIRECT_REFUND",
        source: RefundSource.admin_direct,
        status: RefundRequestStatus.approved,
        userId: adminUser.id,
        bookingId: booking.id,
        bookingReference: booking.bookingReference,
        amount: validated.amount,
        currency: validated.currency,
        paymentMethod: validated.paymentMethod,
        transactionReference,
        postedPaymentId: result.posting.paymentId,
        postedTransactionId: result.posting.transactionId,
        timestamp: new Date().toISOString(),
      },
      ipAddress,
    });

    return result.finalRecord;
  }
}

export const refundRequestsService = new RefundRequestsService();
