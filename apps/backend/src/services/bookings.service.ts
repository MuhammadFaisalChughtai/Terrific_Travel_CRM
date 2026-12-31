import { prisma, logger } from '../config';
import { rabbitMQService } from './rabbitmq.service';
import { BookingStatus, IssuanceType } from '@prisma/client';
import { NotFoundException, BadRequestException } from '../middleware/error.middleware';
import { emailService } from './email.service';
import { randomUUID } from 'crypto';
import { minioService } from './minio.service';
import { vendorsService } from './vendors.service';
import { auditLogService } from './audit.service';
import { agentMarginService } from './agent-margin.service';
import { issuanceService } from './issuance.service';
import { isCustomerTransaction } from '../utils/booking-financials';
import { sortFlightsChronologically, parseFlightTimeMinutes } from '../utils/flight-sorting';
import { classifyBooking } from '../utils/booking-classifier';

/**
 * Resolves a bookingDate according to UK (Europe/London) timezone.
 * If input is omitted or empty, or matches today's UK date without time,
 * it accurately captures the current instant in UK business time.
 */
export function resolveUkBookingDate(input?: string | Date | null): Date {
  if (!input) {
    return new Date();
  }
  if (input instanceof Date) {
    return input;
  }
  const str = String(input).trim();
  if (!str) {
    return new Date();
  }

  // If a pure YYYY-MM-DD date string was passed
  const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (dateOnlyRegex.test(str)) {
    const todayUk = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/London',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    if (str === todayUk) {
      // It is today's date in the UK: record current moment
      return new Date();
    } else {
      // Historical or future date: anchor to 12:00:00 (midday) UK time
      const testDate = new Date(`${str}T12:00:00Z`);
      const ukHour = parseInt(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/London',
          hour: 'numeric',
          hour12: false,
        }).format(testDate),
        10,
      );
      const offsetHours = ukHour - 12;
      return new Date(testDate.getTime() - offsetHours * 3600000);
    }
  }

  const parsed = new Date(str);
  return isNaN(parsed.getTime()) ? new Date() : parsed;
}

export { parseFlightTimeMinutes, sortFlightsChronologically };

export class BookingsService {
  async getNextReference() {
    const lastBooking = await prisma.booking.findFirst({
      where: {
        bookingReference: {
          startsWith: 'TT',
        },
      },
      orderBy: {
        bookingReference: 'desc',
      },
      select: {
        bookingReference: true,
      },
    });

    let nextRef = 'TT00964';
    if (lastBooking && lastBooking.bookingReference) {
      const numStr = lastBooking.bookingReference.replace('TT', '');
      const num = parseInt(numStr, 10);
      if (!isNaN(num)) {
        nextRef = `TT${String(num + 1).padStart(5, '0')}`;
      }
    }
    return { nextReference: nextRef };
  }

  async create(userId: string, data: any) {
    const nextRefObj = await this.getNextReference();
    let finalRef = nextRefObj.nextReference;

    if (data.bookingReference) {
      const customRef = data.bookingReference.trim();
      const existing = await prisma.booking.findUnique({
        where: { bookingReference: customRef },
      });
      if (existing) {
        throw new BadRequestException(`Booking reference "${customRef}" is already in use.`);
      }
      finalRef = customRef;
    }

    let resolvedAgentId = data.agentId || null;
    if (!resolvedAgentId && userId) {
      const creatorUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { agentId: true, email: true },
      });
      if (creatorUser?.agentId) {
        resolvedAgentId = creatorUser.agentId;
      } else if (creatorUser?.email) {
        const matchingAgent = await prisma.agent.findFirst({
          where: {
            OR: [
              { email: { equals: creatorUser.email, mode: 'insensitive' } },
              { payrollEmail: { equals: creatorUser.email, mode: 'insensitive' } },
            ],
          },
          select: { id: true },
        });
        if (matchingAgent) resolvedAgentId = matchingAgent.id;
      }
    }

    const booking = await prisma.booking.create({
      data: {
        bookingReference: finalRef,
        userId,
        createdById: userId,
        assignedToId: data.assignedToId || userId,
        totalPrice: Number(data.totalPrice) || 0,
        status: data.status || BookingStatus.PENDING,
        agentId: resolvedAgentId,
        bookingDate: resolveUkBookingDate(data.bookingDate),
        departureDate: data.departureDate ? new Date(data.departureDate) : null,
        paidAmount: Number(data.paidAmount) || 0,
        refundAmount: Number(data.refundAmount) || 0,
        cardPaymentCharges: Number(data.cardPaymentCharges) || 0,
        cancellationCharges: Number(data.cancellationCharges) || 0,
        remainingAmount: Math.max(0, (Number(data.totalPrice) || 0) - (Number(data.refundAmount) || 0) - (Number(data.paidAmount) || 0)),
        paymentStatus: data.paymentStatus || 'UNPAID',
        lockedStatus: data.lockedStatus || 'UNLOCKED',
        
        // Handle optional old bookingItems logic if provided
        ...(Array.isArray(data.items) && data.items.length > 0 ? {
          bookingItems: {
            create: data.items.map((item: any) => ({
              itemType: item.itemType,
              price: Number(item.price),
              flightId: item.flightId,
              roomId: item.roomId,
              tourId: item.tourId,
              details: item.details || {},
            })),
          }
        } : {}),

        // New CRM relations
        ...(Array.isArray(data.transactions) && data.transactions.length > 0 ? {
          transactions: {
            create: data.transactions.map((tx: any) => ({
              amount: Number(tx.amount),
              paymentMethod: tx.paymentMethod,
              paidOn: tx.paidOn ? new Date(tx.paidOn) : new Date(),
              notes: tx.notes,
            })),
          }
        } : {}),

        ...(Array.isArray(data.passengers) && data.passengers.length > 0 ? {
          passengers: {
            create: data.passengers.map((p: any, idx: number) => ({
              title: p.title,
              firstName: p.firstName,
              lastName: p.lastName,
              age: p.age,
              email: p.email,
              phoneNumber: p.phoneNumber,
              passportExpiryDate: p.passportExpiryDate ? new Date(p.passportExpiryDate) : null,
              agentId: p.agentId || null,
              role: idx === 0 ? 'Leader' : (p.role || 'Passenger'),
            })),
          }
        } : {}),



        ...(Array.isArray(data.accommodations) && data.accommodations.length > 0 ? {
          accommodations: {
            create: data.accommodations.map((acc: any) => ({
              vendorId: acc.vendorId,
              hotelName: acc.hotelName,
              roomType: acc.roomType,
              checkInDate: new Date(acc.checkInDate),
              checkOutDate: new Date(acc.checkOutDate),
              checkInTime: acc.checkInTime !== undefined ? acc.checkInTime : "16:00",
              checkOutTime: acc.checkOutTime !== undefined ? acc.checkOutTime : "12:00",
              city: acc.city || null,
              mealType: acc.mealType,
              reservationNumber: acc.reservationNumber,
              qty: Number(acc.qty) || 1,
              price: Number(acc.price),
              currency: acc.currency,
              otherCurrency: acc.otherCurrencyAmount ? String(acc.otherCurrencyAmount) : (acc.otherCurrency || null),
              otherCurrencyAmount: acc.otherCurrencyAmount ? Number(acc.otherCurrencyAmount) : null,
              otherCurrencyType: acc.otherCurrencyType || null,
              conversionRate: acc.conversionRate ? Number(acc.conversionRate) : null,
              issueDate: acc.issueDate ? new Date(acc.issueDate) : null,
              refundAmount: Number(acc.refundAmount) || 0,
              fineAmount: Number(acc.fineAmount) || 0,
              hotelConfirmationNumber: acc.hotelConfirmationNumber,
              hotelAddress: acc.hotelAddress,
            })),
          }
        } : {}),

        ...(Array.isArray(data.flightServices) && data.flightServices.length > 0 ? {
          flightServices: {
            create: data.flightServices.map((fs: any) => ({
              date: new Date(fs.date),
              vendorId: fs.vendorId,
              flightNo: fs.flightNo,
              pnr: fs.pnr,
              departedFrom: fs.departedFrom,
              arrivedAt: fs.arrivedAt,
              departTime: fs.departTime,
              arrivalTime: fs.arrivalTime,
              price: Number(fs.price),
              currency: fs.currency,
              issueDate: fs.issueDate ? new Date(fs.issueDate) : null,
              refundAmount: Number(fs.refundAmount) || 0,
              fineAmount: Number(fs.fineAmount) || 0,
              baggage: fs.baggage,
              carryOnBaggage: fs.carryOnBaggage,
              checkedBaggage: fs.checkedBaggage,
              flightClass: fs.flightClass,
            })),
          }
        } : {}),

        ...(Array.isArray(data.transportServices) && data.transportServices.length > 0 ? {
          transportServices: {
            create: data.transportServices.map((ts: any) => ({
              vendorId: ts.vendorId,
              vehicleType: ts.vehicleType,
              departureDestination: ts.departureDestination,
              arrivalDestination: ts.arrivalDestination,
              date: new Date(ts.date),
              departureTime: ts.departureTime,
              arrivalTime: ts.arrivalTime,
              flightNo: ts.flightNo,
              price: Number(ts.price),
              currency: ts.currency,
              otherCurrency: ts.otherCurrencyAmount ? String(ts.otherCurrencyAmount) : (ts.otherCurrency || null),
              otherCurrencyAmount: ts.otherCurrencyAmount ? Number(ts.otherCurrencyAmount) : null,
              otherCurrencyType: ts.otherCurrencyType || null,
              conversionRate: ts.conversionRate ? Number(ts.conversionRate) : null,
              issueDate: ts.issueDate ? new Date(ts.issueDate) : null,
              refundAmount: Number(ts.refundAmount) || 0,
              fineAmount: Number(ts.fineAmount) || 0,
            })),
          }
        } : {}),

        ...(Array.isArray(data.visaServices) && data.visaServices.length > 0 ? {
          visaServices: {
            create: data.visaServices.map((vs: any) => ({
              vendorId: vs.vendorId,
              passportNumber: vs.passportNumber,
              visaType: vs.visaType,
              visaNumber: vs.visaNumber,
              issueDate: vs.issueDate ? new Date(vs.issueDate) : null,
              expiryDate: vs.expiryDate ? new Date(vs.expiryDate) : null,
              price: Number(vs.price),
              currency: vs.currency,
              otherCurrency: vs.otherCurrencyAmount ? String(vs.otherCurrencyAmount) : (vs.otherCurrency || null),
              otherCurrencyAmount: vs.otherCurrencyAmount ? Number(vs.otherCurrencyAmount) : null,
              otherCurrencyType: vs.otherCurrencyType || null,
              conversionRate: vs.conversionRate ? Number(vs.conversionRate) : null,
              refundAmount: Number(vs.refundAmount) || 0,
              fineAmount: Number(vs.fineAmount) || 0,
            })),
          }
        } : {}),
      },
      include: {
        bookingItems: true,
        transactions: true,
        passengers: true,
        bookingVendorPayments: { include: { vendor: true } },
        vendorPaymentAllocations: { include: { vendorPayment: { include: { createdBy: true } } } },
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
      },
    });

    await vendorsService.syncBookingVendorPayments(booking.id);

    await rabbitMQService.publish('booking.created', {
      bookingId: booking.id,
      userId,
      totalPrice: booking.totalPrice,
    });

    // Write structured audit log
    await auditLogService.log({
      userId,
      action: 'Create',
      module: 'Bookings',
      recordId: booking.id,
      newValue: booking,
    });

    return booking;
  }
  async findAll(user: any, query: any) {
    try {
      await prisma.$executeRawUnsafe(`
        UPDATE "Booking"
        SET "bookingDate" = "createdAt"
        WHERE "bookingDate" IS NULL
      `);
    } catch (err) {
      // Ignore database connection/lock/permission issues
    }

    const limit = Number(query.limit) || 1000;
    const offset = Number(query.offset) || 0;
    const where: any = {};

    const sortBy = query.sortBy || 'bookingDate';
    const sortOrder = query.sortOrder || 'desc';

    let orderField: any = { createdAt: 'desc' };
    if (sortBy === 'bookingDate') {
      orderField = [
        { bookingDate: sortOrder },
        { createdAt: sortOrder }
      ];
    } else if (sortBy === 'departureDate' || sortBy === 'travelDate') {
      orderField = { departureDate: sortOrder };
    } else if (sortBy === 'paymentStatus') {
      orderField = { paymentStatus: sortOrder };
    } else if (sortBy === 'status') {
      orderField = { status: sortOrder };
    }
    
    const cleanRoles = (user.roles || []).map((role: string) => {
      const raw = typeof role === 'string' ? role : (role as any)?.name || '';
      return raw.toUpperCase().replace(/[\s_-]+/g, '');
    });
    const isAdmin = cleanRoles.some((role: string) => 
      ['SUPERADMIN', 'ADMIN', 'ADMINISTRATOR', 'ROOT'].includes(role)
    );
    const isManager = !isAdmin && cleanRoles.some((role: string) => 
      ['MANAGER', 'BRANCHMANAGER', 'FLIGHTEXECUTIVE'].includes(role)
    );
    const isAgent = !isAdmin && cleanRoles.some((role: string) => 
      role.includes('AGENT')
    );

    let agentIdForUser = user.agentId;
    if ((isAgent || isManager) && !agentIdForUser) {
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
          const matchingAgent = await prisma.agent.findFirst({
            where: { OR: conditions },
            select: { id: true },
          });
          if (matchingAgent) {
            agentIdForUser = matchingAgent.id;
            if (user.id) {
              await prisma.user.update({
                where: { id: user.id },
                data: { agentId: matchingAgent.id },
              }).catch(() => {});
            }
          }
        }
      } catch (err) {
        // Continue gracefully
      }
    }

    const userOwnConditions: any[] = [
      { createdById: user.id },
      { assignedToId: user.id },
      { userId: user.id },
    ];
    if (agentIdForUser) {
      userOwnConditions.push({ agentId: agentIdForUser });
    }
    if (user.agentId && user.agentId !== agentIdForUser) {
      userOwnConditions.push({ agentId: user.agentId });
    }

    if (query.upcoming === 'true') {
      where.lockedStatus = { not: 'LOCKED' };
      if (query.onlyMine === 'true' || query.agentId === 'mine') {
        where.OR = userOwnConditions;
      } else if (isAdmin || isManager || isAgent) {
        if (query.agentId && query.agentId !== 'Any') {
          where.agentId = query.agentId;
        }
      } else {
        // Customers/others see their own bookings
        where.userId = user.id;
      }

      const items = await prisma.booking.findMany({
        where,
        include: {
          bookingItems: {
            include: {
              flight: { include: { airline: true } },
              room: { include: { hotel: true } },
              tour: { include: { destination: true } },
            },
          },
          payments: true,
          invoices: true,
          user: { select: { id: true, firstName: true, lastName: true, email: true, agent: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true, email: true, agent: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true, email: true, agent: true } },
          agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
          agentMargin: true,
          transactions: true,
          passengers: { include: { agent: true } },
          bookingVendorPayments: { include: { vendor: true } },
          vendorPaymentAllocations: { include: { vendorPayment: { include: { createdBy: true } } } },
          accommodations: { include: { vendor: true } },
          flightServices: { include: { vendor: true } },
          transportServices: { include: { vendor: true } },
          visaServices: { include: { vendor: true } },
          additionalServices: { include: { vendor: true } },
        },
      });

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const computedItems = items.map((booking: any) => {
        if (!booking.agent) {
          booking.agent = booking.assignedTo?.agent || booking.createdBy?.agent || booking.user?.agent || null;
        }
        let nearestUpcomingDate: Date | null = null;
        let nextServiceType: string | null = null;

        if (booking.flightServices && booking.flightServices.length > 0) {
          booking.flightServices = sortFlightsChronologically(booking.flightServices);
          for (const fs of booking.flightServices) {
            if (fs.date) {
              const d = new Date(fs.date);
              d.setHours(0, 0, 0, 0);
              if (d >= today) {
                if (!nearestUpcomingDate || d < nearestUpcomingDate) {
                  nearestUpcomingDate = d;
                  nextServiceType = 'Flight Departure';
                }
              }
            }
          }
        }

        if (booking.accommodations) {
          for (const acc of booking.accommodations) {
            if (acc.checkInDate) {
              const d = new Date(acc.checkInDate);
              d.setHours(0, 0, 0, 0);
              if (d >= today) {
                if (!nearestUpcomingDate || d < nearestUpcomingDate) {
                  nearestUpcomingDate = d;
                  nextServiceType = 'Hotel Check-in';
                }
              }
            }
          }
        }

        if (booking.transportServices && booking.transportServices.length > 0) {
          const sortedTransports = [...booking.transportServices].sort((a: any, b: any) => {
            return new Date(a.date).getTime() - new Date(b.date).getTime();
          });
          for (let i = 0; i < sortedTransports.length; i++) {
            const ts = sortedTransports[i];
            if (ts.date) {
              const d = new Date(ts.date);
              d.setHours(0, 0, 0, 0);
              if (d >= today) {
                if (!nearestUpcomingDate || d < nearestUpcomingDate) {
                  nearestUpcomingDate = d;
                  nextServiceType = i === 0 ? 'Transport Pickup' : 'Transport Drop-off';
                }
              }
            }
          }
        }

        if (booking.passengers && booking.passengers.length > 0) {
          booking.passengers.sort((a: any, b: any) => {
            if (a.role === 'Leader' && b.role !== 'Leader') return -1;
            if (a.role !== 'Leader' && b.role === 'Leader') return 1;
            return a.id.localeCompare(b.id);
          });
        }

        let daysLeft: number | null = null;
        let priority = 'NORMAL';

        if (nearestUpcomingDate) {
          const diffTime = nearestUpcomingDate.getTime() - today.getTime();
          daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          if (daysLeft <= 5) {
            priority = 'HIGH';
          } else if (daysLeft <= 10) {
            priority = 'MEDIUM';
          } else {
            priority = 'NORMAL';
          }
        }

        return {
          ...booking,
          bookingType: classifyBooking(booking),
          nearestUpcomingDate,
          nextServiceType,
          daysLeft,
          priority,
        };
      });

      let filteredItems = computedItems;
      if (query.bookingType && query.bookingType !== 'Any' && query.bookingType !== 'ALL') {
        const targetType = String(query.bookingType).toUpperCase().trim();
        filteredItems = filteredItems.filter((booking: any) => booking.bookingType === targetType);
      }
      if (query.search) {
        const s = query.search.toLowerCase().trim();
        filteredItems = filteredItems.filter((booking: any) => {
          if (booking.bookingReference?.toLowerCase().includes(s)) return true;
          if (booking.passengers?.some((p: any) => 
            p.firstName?.toLowerCase().includes(s) || 
            p.lastName?.toLowerCase().includes(s)
          )) return true;
          if (booking.flightServices?.some((f: any) => f.pnr?.toLowerCase().includes(s))) return true;
          if (booking.flightServices?.some((f: any) => f.flightNo?.toLowerCase().includes(s))) return true;
          if (booking.transportServices?.some((t: any) => t.flightNo?.toLowerCase().includes(s))) return true;
          return false;
        });
      }

      if (query.priority && query.priority !== 'ALL') {
        const p = query.priority.toUpperCase().trim();
        filteredItems = filteredItems.filter((booking: any) => booking.priority === p);
      }

      filteredItems.sort((a: any, b: any) => {
        const pA = a.priority === 'HIGH' ? 1 : a.priority === 'MEDIUM' ? 2 : 3;
        const pB = b.priority === 'HIGH' ? 1 : b.priority === 'MEDIUM' ? 2 : 3;
        if (pA !== pB) return pA - pB;
        
        if (a.nearestUpcomingDate && b.nearestUpcomingDate) {
          return a.nearestUpcomingDate.getTime() - b.nearestUpcomingDate.getTime();
        }
        if (a.nearestUpcomingDate) return -1;
        if (b.nearestUpcomingDate) return 1;
        return 0;
      });

      const total = filteredItems.length;
      const paginatedItems = filteredItems.slice(offset, offset + limit);

      return { total, limit, offset, items: paginatedItems };
    }

    const andFilters: any[] = [];

    // Apply role-based visibility boundaries & ownership filtering
    if (query.onlyMine === 'true' || query.agentId === 'mine') {
      andFilters.push({ OR: userOwnConditions });
    } else if (isAdmin || isManager || isAgent) {
      // Admins, Managers, and Agents can view bookings and filter by specific agent
      if (query.agentId && query.agentId !== 'Any') {
        where.agentId = query.agentId;
      }
    } else {
      where.userId = user.id;
    }

    // 1. ID Filter
    if (query.id) {
      if (query.idOp === 'equals') {
        where.id = query.id;
      } else {
        where.id = { contains: query.id, mode: 'insensitive' };
      }
    }

    // 2. Booking Date Range (createdAt) - supports both dateFrom/dateTo and createdAtFrom/createdAtTo
    const createdAtFrom = query.dateFrom || query.createdAtFrom;
    const createdAtTo = query.dateTo || query.createdAtTo;
    if (createdAtFrom || createdAtTo) {
      where.createdAt = {};
      if (createdAtFrom) {
        where.createdAt.gte = new Date(`${createdAtFrom}T00:00:00.000Z`);
      }
      if (createdAtTo) {
        where.createdAt.lte = new Date(`${createdAtTo}T23:59:59.999Z`);
      }
    }

    // 3. Departure Date Range (departureDate)
    if (query.departureDateFrom || query.departureDateTo) {
      where.departureDate = {};
      if (query.departureDateFrom) {
        where.departureDate.gte = new Date(`${query.departureDateFrom}T00:00:00.000Z`);
      }
      if (query.departureDateTo) {
        where.departureDate.lte = new Date(`${query.departureDateTo}T23:59:59.999Z`);
      }
    }

    // 4. Booking Reference Filter (supports single or multi-reference bulk search)
    if (query.bookingReference) {
      const refTokens = query.bookingReference.split(/[\s,\n\r\t]+/).map((t: string) => t.trim()).filter(Boolean);
      if (refTokens.length > 1) {
        andFilters.push({
          OR: refTokens.map((t: string) => ({
            bookingReference: { contains: t, mode: 'insensitive' as const }
          }))
        });
      } else if (refTokens.length === 1) {
        if (query.bookingReferenceOp === 'equals') {
          where.bookingReference = { equals: refTokens[0], mode: 'insensitive' };
        } else {
          where.bookingReference = { contains: refTokens[0], mode: 'insensitive' };
        }
      }
    }

    // 5. Agent Filter (Admin / Manager / Agent)
    if (query.onlyMine !== 'true' && query.agentId !== 'mine' && (isAdmin || isManager || isAgent) && query.agentId && query.agentId !== 'Any') {
      where.agentId = query.agentId;
    }

    // 6. Status Filters
    if (query.status && query.status !== 'Any') {
      where.status = query.status;
    }
    if (query.lockedStatus && query.lockedStatus !== 'Any') {
      where.lockedStatus = query.lockedStatus;
    }
    if (query.paymentStatus && query.paymentStatus !== 'Any') {
      where.paymentStatus = query.paymentStatus;
    }

    // 7. Customer Name, Email, and Phone Filters
    if (query.customerName) {
      const nameTerm = query.customerName.trim();
      const parts = nameTerm.split(/\s+/).filter(Boolean);
      if (parts.length > 1) {
        andFilters.push({
          OR: [
            {
              passengers: {
                some: {
                  AND: parts.map((part: string) => ({
                    OR: [
                      { firstName: { contains: part, mode: 'insensitive' } },
                      { lastName: { contains: part, mode: 'insensitive' } }
                    ]
                  }))
                }
              }
            },
            {
              user: {
                AND: parts.map((part: string) => ({
                  OR: [
                    { firstName: { contains: part, mode: 'insensitive' } },
                    { lastName: { contains: part, mode: 'insensitive' } }
                  ]
                }))
              }
            }
          ]
        });
      } else {
        andFilters.push({
          OR: [
            { passengers: { some: { firstName: { contains: nameTerm, mode: 'insensitive' } } } },
            { passengers: { some: { lastName: { contains: nameTerm, mode: 'insensitive' } } } },
            { user: { firstName: { contains: nameTerm, mode: 'insensitive' } } },
            { user: { lastName: { contains: nameTerm, mode: 'insensitive' } } },
          ]
        });
      }
    }

    if (query.customerEmail) {
      andFilters.push({
        OR: [
          {
            passengers: {
              some: {
                email: { contains: query.customerEmail, mode: 'insensitive' }
              }
            }
          },
          {
            user: {
              email: { contains: query.customerEmail, mode: 'insensitive' }
            }
          }
        ]
      });
    }

    if (query.customerPhone) {
      andFilters.push({
        OR: [
          {
            passengers: {
              some: {
                phoneNumber: { contains: query.customerPhone, mode: 'insensitive' }
              }
            }
          }
        ]
      });
    }

    // 7. General Search Term (supports bulk booking references as well as name/email search)
    if (query.search) {
      const searchTerm = query.search.trim();
      const parts = searchTerm.split(/[\s,\n\r\t]+/).map((t: string) => t.trim()).filter(Boolean);
      if (parts.length > 1) {
        andFilters.push({
          OR: [
            { bookingReference: { contains: searchTerm, mode: 'insensitive' } },
            // Match any individual booking reference token for bulk pastes
            ...parts.map((part: string) => ({
              bookingReference: { contains: part, mode: 'insensitive' as const }
            })),
            {
              passengers: {
                some: {
                  AND: parts.map((part: string) => ({
                    OR: [
                      { firstName: { contains: part, mode: 'insensitive' } },
                      { lastName: { contains: part, mode: 'insensitive' } }
                    ]
                  }))
                }
              }
            },
            {
              user: {
                AND: parts.map((part: string) => ({
                  OR: [
                    { firstName: { contains: part, mode: 'insensitive' } },
                    { lastName: { contains: part, mode: 'insensitive' } }
                  ]
                }))
              }
            }
          ]
        });
      } else if (parts.length === 1) {
        andFilters.push({
          OR: [
            { bookingReference: { contains: parts[0], mode: 'insensitive' } },
            { user: { firstName: { contains: parts[0], mode: 'insensitive' } } },
            { user: { lastName: { contains: parts[0], mode: 'insensitive' } } },
            { user: { email: { contains: parts[0], mode: 'insensitive' } } },
            { passengers: { some: { firstName: { contains: parts[0], mode: 'insensitive' } } } },
            { passengers: { some: { lastName: { contains: parts[0], mode: 'insensitive' } } } },
          ]
        });
      }
    }

    if (andFilters.length > 0) {
      where.AND = andFilters;
    }

    if (query.bookingType && query.bookingType !== 'Any' && query.bookingType !== 'ALL') {
      const targetType = String(query.bookingType).toUpperCase().trim();
      const candidates = await prisma.booking.findMany({
        where,
        select: {
          id: true,
          accommodations: { select: { city: true, hotelName: true, hotelAddress: true } },
          flightServices: { select: { departedFrom: true, arrivedAt: true } },
          transportServices: { select: { id: true } },
          visaServices: { select: { id: true } },
        },
      });
      const matchingIds = candidates
        .filter((b) => classifyBooking(b) === targetType)
        .map((b) => b.id);
      andFilters.push({ id: { in: matchingIds } });
      where.AND = andFilters;
    }

    const [total, items] = await Promise.all([
      prisma.booking.count({ where }),
      prisma.booking.findMany({
        where,
        include: {
          bookingItems: {
            include: {
              flight: { include: { airline: true } },
              room: { include: { hotel: true } },
              tour: { include: { destination: true } },
            },
          },
          payments: true,
          invoices: true,
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
          agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
          agentMargin: true,
          transactions: true,
          passengers: { include: { agent: true } },
          bookingVendorPayments: { include: { vendor: true } },
          vendorPaymentAllocations: { include: { vendorPayment: { include: { createdBy: true } } } },
          accommodations: { include: { vendor: true } },
          flightServices: { include: { vendor: true } },
          transportServices: { include: { vendor: true } },
          visaServices: { include: { vendor: true } },
          additionalServices: { include: { vendor: true } },
        },
        orderBy: orderField,
        take: limit,
        skip: offset,
      }),
    ]);

    for (const item of items) {
      if (item.passengers && item.passengers.length > 0) {
        item.passengers.sort((a, b) => {
          if (a.role === 'Leader' && b.role !== 'Leader') return -1;
          if (a.role !== 'Leader' && b.role === 'Leader') return 1;
          return a.id.localeCompare(b.id);
        });
      }

      if (item.flightServices && item.flightServices.length > 0) {
        item.flightServices = sortFlightsChronologically(item.flightServices);
      }

      (item as any).bookingType = classifyBooking(item);

      if (item.transactions && item.transactions.length > 0) {
        const clientPaidSum = Math.round(
          item.transactions
            .filter(isCustomerTransaction)
            .reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0) * 100
        ) / 100;

        if (clientPaidSum > 0 && Math.abs(clientPaidSum - (item.paidAmount || 0)) > 0.01) {
          const newRemaining = Math.max(0, Math.round(((item.totalPrice || 0) - clientPaidSum) * 100) / 100);
          let newStatus = item.paymentStatus;
          if (newRemaining <= 0) {
            newStatus = 'PAID';
          } else {
            newStatus = 'PARTIALLY_PAID';
          }

          item.paidAmount = clientPaidSum;
          item.remainingAmount = newRemaining;
          item.paymentStatus = newStatus;

          prisma.booking.update({
            where: { id: item.id },
            data: {
              paidAmount: clientPaidSum,
              remainingAmount: newRemaining,
              paymentStatus: newStatus,
              ...(newRemaining <= 0 ? { fullyPaidAt: item.fullyPaidAt || new Date() } : {})
            }
          }).catch((err: any) => logger.error("Error auto-syncing booking paidAmount in findAll:", err));
        }
      }
    }

    return { total, limit, offset, items };
  }

  async findOne(id: string) {
    const booking = await prisma.booking.findUnique({
      where: { id },
      include: {
        bookingItems: {
          include: {
            flight: { include: { airline: true } },
            room: { include: { hotel: true } },
            tour: { include: { destination: true } },
          },
        },
        payments: true,
        invoices: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true, agent: true } },
        createdBy: { select: { id: true, firstName: true, lastName: true, email: true, agent: true } },
        assignedTo: { select: { id: true, firstName: true, lastName: true, email: true, agent: true } },
        agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
        agentMargin: true,
        transactions: true,
        passengers: { include: { agent: true, documents: true } },
        bookingVendorPayments: { include: { vendor: true } },
        vendorPaymentAllocations: { include: { vendorPayment: { include: { createdBy: true } } } },
        accommodations: {
          include: {
            vendor: true,
            priceAdjustments: {
              include: {
                adjustedBy: { select: { id: true, firstName: true, lastName: true } },
                additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
              },
              orderBy: { adjustmentDate: 'desc' },
            },
          },
        },
        flightServices: { include: { vendor: true } },
        transportServices: {
          include: {
            vendor: true,
            priceAdjustments: {
              include: {
                adjustedBy: { select: { id: true, firstName: true, lastName: true } },
                additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
              },
              orderBy: { adjustmentDate: 'desc' },
            },
          },
        },
        visaServices: {
          include: {
            vendor: true,
            priceAdjustments: {
              include: {
                adjustedBy: { select: { id: true, firstName: true, lastName: true } },
                additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
              },
              orderBy: { adjustmentDate: 'desc' },
            },
          },
        },
        additionalServices: {
          include: {
            vendor: true,
            priceAdjustments: {
              include: {
                adjustedBy: { select: { id: true, firstName: true, lastName: true } },
                additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
              },
              orderBy: { adjustmentDate: 'desc' },
            },
          },
        },
        hotelPriceAdjustments: {
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
            additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
            accommodation: { select: { id: true, hotelName: true, roomType: true } },
          },
          orderBy: { adjustmentDate: 'desc' },
        },
        transportPriceAdjustments: {
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
            additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
            transport: { select: { id: true, vehicleType: true, departureDestination: true, arrivalDestination: true } },
          },
          orderBy: { adjustmentDate: 'desc' },
        },
        visaPriceAdjustments: {
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
            additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
            visa: { select: { id: true, passportNumber: true, visaType: true } },
          },
          orderBy: { adjustmentDate: 'desc' },
        },
        additionalServicePriceAdjustments: {
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
            additionalMarginPaidBy: { select: { id: true, firstName: true, lastName: true } },
            additionalService: { select: { id: true, serviceName: true } },
          },
          orderBy: { adjustmentDate: 'desc' },
        },
        installments: {
          orderBy: { installmentNumber: 'asc' },
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    if (!booking.agent) {
      booking.agent = (booking as any).assignedTo?.agent || (booking as any).createdBy?.agent || (booking as any).user?.agent || null;
    }

    if (booking.passengers && booking.passengers.length > 0) {
      booking.passengers.sort((a, b) => {
        if (a.role === 'Leader' && b.role !== 'Leader') return -1;
        if (a.role !== 'Leader' && b.role === 'Leader') return 1;
        return a.id.localeCompare(b.id);
      });
    }

    if (booking.flightServices && booking.flightServices.length > 0) {
      booking.flightServices = sortFlightsChronologically(booking.flightServices);
    }

    (booking as any).bookingType = classifyBooking(booking);

    // Auto-heal legacy inverted price adjustments (where rate increase was stored with additionalProfit instead of reducedProfit)
    if (booking.hotelPriceAdjustments) {
      for (const adj of booking.hotelPriceAdjustments) {
        if ((adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) && adj.additionalProfit > 0 && adj.reducedProfit === 0) {
          adj.reducedProfit = adj.additionalProfit;
          adj.additionalProfit = 0;
          adj.reducedMargin = adj.additionalMargin;
          adj.additionalMargin = 0;
          prisma.hotelPriceAdjustment.update({
            where: { id: adj.id },
            data: {
              reducedProfit: adj.reducedProfit,
              additionalProfit: 0,
              reducedMargin: adj.reducedMargin,
              additionalMargin: 0,
            },
          }).catch((err) => logger.error(`Error healing hotelPriceAdjustment ${adj.id}:`, err));
        }
      }
    }
    if (booking.transportPriceAdjustments) {
      for (const adj of booking.transportPriceAdjustments) {
        if ((adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) && adj.additionalProfit > 0 && adj.reducedProfit === 0) {
          adj.reducedProfit = adj.additionalProfit;
          adj.additionalProfit = 0;
          adj.reducedMargin = adj.additionalMargin;
          adj.additionalMargin = 0;
          prisma.transportPriceAdjustment.update({
            where: { id: adj.id },
            data: {
              reducedProfit: adj.reducedProfit,
              additionalProfit: 0,
              reducedMargin: adj.reducedMargin,
              additionalMargin: 0,
            },
          }).catch((err) => logger.error(`Error healing transportPriceAdjustment ${adj.id}:`, err));
        }
      }
    }
    if (booking.visaPriceAdjustments) {
      for (const adj of booking.visaPriceAdjustments) {
        if ((adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) && adj.additionalProfit > 0 && adj.reducedProfit === 0) {
          adj.reducedProfit = adj.additionalProfit;
          adj.additionalProfit = 0;
          adj.reducedMargin = adj.additionalMargin;
          adj.additionalMargin = 0;
          prisma.visaPriceAdjustment.update({
            where: { id: adj.id },
            data: {
              reducedProfit: adj.reducedProfit,
              additionalProfit: 0,
              reducedMargin: adj.reducedMargin,
              additionalMargin: 0,
            },
          }).catch((err) => logger.error(`Error healing visaPriceAdjustment ${adj.id}:`, err));
        }
      }
    }
    if (booking.additionalServicePriceAdjustments) {
      for (const adj of booking.additionalServicePriceAdjustments) {
        if ((adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) && adj.additionalProfit > 0 && adj.reducedProfit === 0) {
          adj.reducedProfit = adj.additionalProfit;
          adj.additionalProfit = 0;
          adj.reducedMargin = adj.additionalMargin;
          adj.additionalMargin = 0;
          prisma.additionalServicePriceAdjustment.update({
            where: { id: adj.id },
            data: {
              reducedProfit: adj.reducedProfit,
              additionalProfit: 0,
              reducedMargin: adj.reducedMargin,
              additionalMargin: 0,
            },
          }).catch((err) => logger.error(`Error healing additionalServicePriceAdjustment ${adj.id}:`, err));
        }
      }
    }

    if (booking.transactions && booking.transactions.length > 0) {
      const clientPaidSum = Math.round(
        booking.transactions
          .filter(isCustomerTransaction)
          .reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0) * 100
      ) / 100;

      if (clientPaidSum > 0 && Math.abs(clientPaidSum - (booking.paidAmount || 0)) > 0.01) {
        const newRemaining = Math.max(0, Math.round(((booking.totalPrice || 0) - clientPaidSum) * 100) / 100);
        let newStatus = booking.paymentStatus;
        if (newRemaining <= 0) {
          newStatus = 'PAID';
        } else {
          newStatus = 'PARTIALLY_PAID';
        }

        booking.paidAmount = clientPaidSum;
        booking.remainingAmount = newRemaining;
        booking.paymentStatus = newStatus;

        prisma.booking.update({
          where: { id: booking.id },
          data: {
            paidAmount: clientPaidSum,
            remainingAmount: newRemaining,
            paymentStatus: newStatus,
            ...(newRemaining <= 0 ? { fullyPaidAt: booking.fullyPaidAt || new Date() } : {})
          }
        }).catch(err => logger.error("Error auto-syncing booking paidAmount:", err));
      }
    }

    if (booking.hasInstallments && booking.installments && booking.installments.length > 0) {
      const clientTxList = (booking.transactions || []).filter(isCustomerTransaction);
      const actualClientPaid = clientTxList.length > 0
        ? clientTxList.reduce((sum: number, tx: any) => sum + (Number(tx.amount) || 0), 0)
        : (booking.paidAmount || 0);
      const summary = this.computeInstallmentSummary(booking.installments, actualClientPaid);
      (booking as any).installments = summary.installments;
      (booking as any).installmentPlanSummary = summary.planSummary;
    } else {
      (booking as any).installmentPlanSummary = {
        totalPlanAmount: 0,
        completedCount: 0,
        totalCount: 0,
        nextDueDate: null,
        nextDueAmount: 0,
        nextDueInstallmentNumber: null,
        nextDueTitle: null,
        planStatus: 'NONE',
        allCompleted: false,
        hasOverdue: false,
      };
    }

    return booking;
  }

  async updateBookingDetails(
    id: string,
    data: {
      totalPrice?: number;
      paidAmount?: number;
      remainingAmount?: number;
      agentId?: string | null;
      bookingDate?: string | null;
      departureDate?: string | null;
      leadPassengerName?: string | null;
    },
    actorId?: string
  ) {
    const booking = await prisma.booking.findUnique({ where: { id } });
    if (!booking) throw new NotFoundException('Booking not found');

    const updateData: any = {};

    if (data.totalPrice !== undefined && data.totalPrice !== null) {
      const newTotal = Number(data.totalPrice);
      if (isNaN(newTotal) || newTotal < 0) {
        throw new BadRequestException('Invalid total price value');
      }
      updateData.totalPrice = newTotal;
    }

    if (data.agentId !== undefined) {
      updateData.agentId = data.agentId || null;
    }

    if (data.bookingDate !== undefined) {
      updateData.bookingDate = data.bookingDate ? resolveUkBookingDate(data.bookingDate) : null;
    }

    if (data.departureDate !== undefined) {
      updateData.departureDate = data.departureDate ? new Date(data.departureDate) : null;
    }

    const activeTotal = updateData.totalPrice !== undefined ? Math.round(updateData.totalPrice * 100) / 100 : (booking.totalPrice || 0);

    let finalPaidAmount = booking.paidAmount ? Math.round(booking.paidAmount * 100) / 100 : 0;
    let finalRemainingAmount = booking.remainingAmount ? Math.round(booking.remainingAmount * 100) / 100 : 0;

    if (data.paidAmount !== undefined && data.paidAmount !== null) {
      finalPaidAmount = Math.max(0, Math.round(Number(data.paidAmount) * 100) / 100);
      updateData.paidAmount = finalPaidAmount;
      if (data.remainingAmount !== undefined && data.remainingAmount !== null) {
        finalRemainingAmount = Math.max(0, Math.round(Number(data.remainingAmount) * 100) / 100);
        updateData.remainingAmount = finalRemainingAmount;
      } else {
        finalRemainingAmount = Math.max(0, Math.round((activeTotal - finalPaidAmount) * 100) / 100);
        updateData.remainingAmount = finalRemainingAmount;
      }
    } else if (data.remainingAmount !== undefined && data.remainingAmount !== null) {
      finalRemainingAmount = Math.max(0, Math.round(Number(data.remainingAmount) * 100) / 100);
      updateData.remainingAmount = finalRemainingAmount;
      finalPaidAmount = Math.max(0, Math.round((activeTotal - finalRemainingAmount) * 100) / 100);
      updateData.paidAmount = finalPaidAmount;
    } else {
      finalRemainingAmount = Math.max(0, Math.round((activeTotal - finalPaidAmount) * 100) / 100);
      updateData.remainingAmount = finalRemainingAmount;
    }

    // Recalculate payment status
    if (finalRemainingAmount <= 0 && finalPaidAmount > 0) {
      updateData.paymentStatus = 'PAID';
      updateData.fullyPaidAt = booking.fullyPaidAt || new Date();
    } else if (finalPaidAmount > 0) {
      updateData.paymentStatus = 'PARTIALLY_PAID';
      updateData.fullyPaidAt = null;
    } else {
      updateData.paymentStatus = 'UNPAID';
      updateData.fullyPaidAt = null;
    }

    // Update Lead Passenger Name if provided
    if (data.leadPassengerName !== undefined && data.leadPassengerName !== null) {
      const trimmed = data.leadPassengerName.trim();
      if (trimmed.length > 0) {
        const nameParts = trimmed.split(' ');
        const firstName = nameParts[0] || 'Client';
        const lastName = nameParts.slice(1).join(' ') || '';

        const leaderPax = await prisma.passenger.findFirst({
          where: { bookingId: id, role: 'Leader' }
        });

        if (leaderPax) {
          await prisma.passenger.update({
            where: { id: leaderPax.id },
            data: { firstName, lastName }
          });
        } else {
          await prisma.passenger.create({
            data: {
              bookingId: id,
              title: 'Mr',
              firstName,
              lastName,
              age: 'Adult',
              role: 'Leader'
            }
          });
        }
      }
    }

    const updated = await prisma.booking.update({
      where: { id },
      data: updateData,
    });

    // Synchronize lead passenger name and payment status to linked IssuanceTicket(s)
    try {
      const ticketUpdateData: any = {};
      if (updateData.paymentStatus) {
        ticketUpdateData.paymentStatus = updateData.paymentStatus;
      }
      if (data.leadPassengerName && data.leadPassengerName.trim()) {
        ticketUpdateData.leadGuestName = data.leadPassengerName.trim();
      }
      if (Object.keys(ticketUpdateData).length > 0) {
        await prisma.issuanceTicket.updateMany({
          where: {
            OR: [
              { bookingId: id },
              ...(booking.bookingReference ? [{ bookingReference: booking.bookingReference }] : []),
            ],
          },
          data: ticketUpdateData,
        });
      }
    } catch (syncErr) {
      logger.warn('Failed to sync booking details to issuance tickets', syncErr);
    }

    await rabbitMQService.publish('booking.updated', {
      bookingId: updated.id,
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Update',
      module: 'Bookings',
      recordId: id,
      oldValue: booking,
      newValue: updated,
    });

    return updated;
  }

  async updateStatus(id: string, status: BookingStatus, actorId?: string) {
    const bookingBefore = await prisma.booking.findUnique({ where: { id } });
    if (!bookingBefore) throw new NotFoundException('Booking not found');

    const booking = await prisma.booking.update({
      where: { id },
      data: { status },
    });

    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
      status: booking.status,
    });

    await auditLogService.log({
      userId: actorId || null,
      action: status === BookingStatus.CANCELLED ? 'Archive' : 'Update',
      module: 'Bookings',
      recordId: id,
      oldValue: bookingBefore,
      newValue: booking,
    });

    return booking;
  }

  async toggleLock(id: string, actorId?: string) {
    const booking = await prisma.booking.findUnique({
      where: { id },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const nextStatus = booking.lockedStatus === 'LOCKED' ? 'UNLOCKED' : 'LOCKED';

    const updated = await prisma.booking.update({
      where: { id },
      data: { lockedStatus: nextStatus },
    });

    await rabbitMQService.publish('booking.updated', {
      bookingId: updated.id,
      lockedStatus: updated.lockedStatus,
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Update',
      module: 'Bookings',
      recordId: id,
      oldValue: booking,
      newValue: updated,
    });

    return updated;
  }

  async delete(id: string, actorId?: string) {
    const bookingBefore = await prisma.booking.findUnique({ where: { id } });
    if (!bookingBefore) throw new NotFoundException('Booking not found');

    const booking = await prisma.booking.update({
      where: { id },
      data: { status: BookingStatus.CANCELLED },
    });

    await vendorsService.syncBookingVendorPayments(booking.id);

    await rabbitMQService.publish('booking.cancelled', {
      bookingId: booking.id,
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Archive',
      module: 'Bookings',
      recordId: id,
      oldValue: bookingBefore,
      newValue: booking,
    });

    return { success: true };
  }

  async finalizeMargin(bookingId: string, agentId: string) {
    // 1. Fetch booking with its cost-affecting relations
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
        additionalServices: true,
        bookingVendorPayments: true,
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    if (booking.agentId) {
      throw new BadRequestException('Margin has already been finalized for this booking');
    }

    // 2. Fetch agent with slabs
    const agent = await prisma.agent.findUnique({
      where: { id: agentId },
      include: {
        slabs: {
          orderBy: { minSales: 'asc' },
        },
      },
    });
    if (!agent) throw new NotFoundException('Agent not found');

    // 3. Compute raw profit and potential commission rate based on slabs matching the booking's totalPrice
    const price = booking.totalPrice;
    
    let totalVendorCost = 0;
    if (booking.bookingVendorPayments && booking.bookingVendorPayments.length > 0) {
      totalVendorCost = booking.bookingVendorPayments.reduce((sum, item) => sum + (item.originalCost || 0), 0);
    } else {
      const accommodationsCost = booking.accommodations?.reduce((sum, item) => sum + item.price, 0) || 0;
      const flightsCost = booking.flightServices?.reduce((sum, item) => sum + item.price, 0) || 0;
      const transportsCost = booking.transportServices?.reduce((sum, item) => sum + item.price, 0) || 0;
      const visasCost = booking.visaServices?.reduce((sum, item) => sum + item.price, 0) || 0;
      const additionalCost = booking.additionalServices?.reduce((sum, item) => sum + item.servicePrice, 0) || 0;
      totalVendorCost = accommodationsCost + flightsCost + transportsCost + visasCost + additionalCost;
    }
    const rawProfit = price - totalVendorCost;

    let slab = agent.slabs.find(
      (s) => price >= s.minSales && (s.maxSales === null || price <= s.maxSales)
    );
    if (!slab && agent.slabs.length > 0) {
      const highestSlab = agent.slabs.reduce((prev, current) => (prev.minSales > current.minSales) ? prev : current);
      if (price > highestSlab.minSales) {
        slab = highestSlab;
      }
    }
    const rate = slab ? slab.commissionRate : 0.0;
    const potentialMargin = rawProfit * (rate / 100.0);

    // Apply rule: if raw profit <= 0 or if deducting commission would make profit negative, then commission is 0
    let margin = 0.0;
    if (rawProfit > 0) {
      if (rawProfit - potentialMargin <= 0) {
        margin = 0.0;
      } else {
        margin = potentialMargin;
      }
    }

    // 4. Update booking and agent in a transaction
    const [updatedBooking, updatedAgent] = await prisma.$transaction([
      prisma.booking.update({
        where: { id: bookingId },
        data: { agentId },
      }),
      prisma.agent.update({
        where: { id: agentId },
        data: {
          walletBalance: {
            increment: margin,
          },
        },
      }),
    ]);

    return {
      booking: updatedBooking,
      agent: updatedAgent,
      calculatedMargin: margin,
      commissionRate: rate,
    };
  }

  async addFlightService(bookingId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const flight = await prisma.flightService.create({
      data: {
        bookingId,
        date: new Date(data.date),
        vendorId: data.vendorId,
        flightNo: data.flightNo,
        pnr: data.pnr || data.gdsPnr || data.airlinePnr || '',
        gdsPnr: data.gdsPnr || null,
        airlinePnr: data.airlinePnr || null,
        thirdPartyBookingReference: data.thirdPartyBookingReference || null,
        departedFrom: data.departedFrom,
        arrivedAt: data.arrivedAt,
        departTime: data.departTime,
        arrivalTime: data.arrivalTime,
        price: Number(data.price) || 0,
        currency: data.currency || 'GBP',
        flightClass: data.flightClass || null,
        baggage: data.baggage || null,
        carryOnBaggage: data.carryOnBaggage || null,
        checkedBaggage: data.checkedBaggage || null,
        personalItem: data.personalItem || null,
        notes: data.notes || null,
        issueDate: data.issueDate ? new Date(data.issueDate) : null,
        refundAmount: Number(data.refundAmount) || 0,
        fineAmount: Number(data.fineAmount) || 0,
        status: data.status || "CONFIRMED",
        agentQuotedPrice: data.agentQuotedPrice !== undefined && data.agentQuotedPrice !== null ? (Number(data.agentQuotedPrice) || null) : null,
        confirmationNumber: data.confirmationNumber || null,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return flight;
  }

  async updateFlightService(bookingId: string, flightServiceId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const flight = await prisma.flightService.update({
      where: { id: flightServiceId, bookingId },
      data: {
        date: data.date ? new Date(data.date) : undefined,
        vendorId: data.vendorId !== undefined ? data.vendorId : undefined,
        flightNo: data.flightNo !== undefined ? data.flightNo : undefined,
        pnr: data.pnr !== undefined ? data.pnr : (data.gdsPnr !== undefined ? (data.gdsPnr || '') : undefined),
        gdsPnr: data.gdsPnr !== undefined ? (data.gdsPnr || null) : undefined,
        airlinePnr: data.airlinePnr !== undefined ? (data.airlinePnr || null) : undefined,
        thirdPartyBookingReference: data.thirdPartyBookingReference !== undefined ? (data.thirdPartyBookingReference || null) : undefined,
        departedFrom: data.departedFrom !== undefined ? data.departedFrom : undefined,
        arrivedAt: data.arrivedAt !== undefined ? data.arrivedAt : undefined,
        departTime: data.departTime !== undefined ? data.departTime : undefined,
        arrivalTime: data.arrivalTime !== undefined ? data.arrivalTime : undefined,
        price: data.price !== undefined ? (Number(data.price) || 0) : undefined,
        currency: data.currency !== undefined ? data.currency : undefined,
        flightClass: data.flightClass !== undefined ? data.flightClass : undefined,
        baggage: data.baggage !== undefined ? data.baggage : undefined,
        carryOnBaggage: data.carryOnBaggage !== undefined ? data.carryOnBaggage : undefined,
        checkedBaggage: data.checkedBaggage !== undefined ? data.checkedBaggage : undefined,
        personalItem: data.personalItem !== undefined ? data.personalItem : undefined,
        notes: data.notes !== undefined ? data.notes : undefined,
        issueDate: data.issueDate !== undefined
          ? (data.issueDate ? new Date(data.issueDate) : null)
          : (data.status === 'TICKET_ISSUED' ? new Date() : undefined),
        refundAmount: data.refundAmount !== undefined ? (Number(data.refundAmount) || 0) : undefined,
        fineAmount: data.fineAmount !== undefined ? (Number(data.fineAmount) || 0) : undefined,
        status: data.status !== undefined ? data.status : undefined,
        agentQuotedPrice: data.agentQuotedPrice !== undefined ? (data.agentQuotedPrice !== null ? Number(data.agentQuotedPrice) : null) : undefined,
        confirmationNumber: data.confirmationNumber !== undefined ? data.confirmationNumber : undefined,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);

    // Synchronize changes to any linked IssuanceTicket(s)
    try {
      const flightRouting = (flight.departedFrom && flight.arrivedAt)
        ? `${flight.departedFrom} -> ${flight.arrivedAt}`
        : undefined;
      const flightAirline = flight.flightNo ? flight.flightNo.substring(0, 2) : undefined;
      const flightPnr = flight.pnr || flight.gdsPnr || flight.airlinePnr || undefined;

      const flightSyncData: any = {
        airline: flightAirline,
        flightNumbers: flight.flightNo || undefined,
        routing: flightRouting,
        travelStartDate: flight.date || undefined,
        pnrTicketNumber: flightPnr,
        totalCost: Number(flight.price) || 0.0,
        currency: flight.currency || 'GBP',
      };

      const updatedByServiceId = await prisma.issuanceTicket.updateMany({
        where: { serviceId: flightServiceId },
        data: flightSyncData,
      });

      if (updatedByServiceId.count === 0) {
        const allFlights = await prisma.flightService.findMany({ where: { bookingId: booking.id } });
        const flightTickets = await prisma.issuanceTicket.findMany({
          where: {
            type: IssuanceType.FLIGHT,
            OR: [
              { bookingId: booking.id },
              ...(booking.bookingReference ? [{ bookingReference: booking.bookingReference }] : []),
            ],
          },
        });

        for (const ft of flightTickets) {
          if (!ft.serviceId || allFlights.length === 1) {
            await prisma.issuanceTicket.update({
              where: { id: ft.id },
              data: {
                serviceId: flightServiceId,
                ...flightSyncData,
              },
            });
          }
        }
      }
    } catch (syncErr) {
      logger.warn('Failed to sync flight changes to issuance tickets', syncErr);
    }

    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return flight;
  }

  async updateFlightsStatus(
    bookingId: string,
    data: { status: string; flightIds?: string[]; pnr?: string; issueDate?: string | Date },
    actorUser?: any
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { flightServices: true }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    let targetFlightIds: string[] = [];
    if (data.flightIds && data.flightIds.length > 0) {
      targetFlightIds = data.flightIds;
    } else if (data.pnr) {
      const cleanPnr = data.pnr.trim().toUpperCase();
      if (cleanPnr === 'ALL' || cleanPnr === 'GROUP') {
        targetFlightIds = booking.flightServices.map((f: any) => f.id);
      } else {
        targetFlightIds = booking.flightServices.filter((f: any) => {
          const raw = (f.pnr || '').trim().toUpperCase();
          return raw === cleanPnr || raw.split(/[,;\s]+/).map((s: string) => s.trim()).includes(cleanPnr);
        }).map((f: any) => f.id);
      }
    } else {
      targetFlightIds = booking.flightServices.map((f: any) => f.id);
    }

    if (targetFlightIds.length === 0) {
      throw new BadRequestException('No flight segments found to update status.');
    }

    const updatePayload: any = { status: data.status };
    if (data.status === 'TICKET_ISSUED') {
      updatePayload.issueDate = data.issueDate ? new Date(data.issueDate) : new Date();
    }

    await prisma.flightService.updateMany({
      where: { id: { in: targetFlightIds } },
      data: updatePayload,
    });

    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    if (actorUser?.id) {
      await auditLogService.log({
        userId: actorUser.id,
        action: 'Update',
        module: 'Bookings',
        recordId: booking.id,
        newValue: {
          subAction: `UpdateFlightStatus_${data.status}`,
          flightIds: targetFlightIds,
          pnr: data.pnr || 'CUSTOM',
          status: data.status,
          timestamp: new Date().toISOString(),
        },
      });
    }

    return {
      success: true,
      updatedCount: targetFlightIds.length,
      status: data.status,
      flightIds: targetFlightIds,
    };
  }

  async deleteFlightService(bookingId: string, flightServiceId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    await prisma.flightService.delete({
      where: { id: flightServiceId, bookingId }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return { success: true };
  }

  async addAccommodationService(bookingId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const accommodation = await prisma.accommodationService.create({
      data: {
        bookingId,
        vendorId: data.vendorId,
        hotelName: data.hotelName,
        roomType: data.roomType,
        checkInDate: new Date(data.checkInDate),
        checkOutDate: new Date(data.checkOutDate),
        checkInTime: data.checkInTime !== undefined ? data.checkInTime : "16:00",
        checkOutTime: data.checkOutTime !== undefined ? data.checkOutTime : "12:00",
        city: data.city || null,
        mealType: data.mealType,
        reservationNumber: data.reservationNumber || null,
        qty: Number(data.qty) || 1,
        price: Number(data.price) || 0,
        currency: data.currency || 'GBP',
        otherCurrency: data.otherCurrencyAmount ? String(data.otherCurrencyAmount) : (data.otherCurrency || null),
        otherCurrencyAmount: data.otherCurrencyAmount ? Number(data.otherCurrencyAmount) : null,
        otherCurrencyType: data.otherCurrencyType || null,
        conversionRate: data.conversionRate ? Number(data.conversionRate) : null,
        issueDate: data.issueDate ? new Date(data.issueDate) : null,
        refundAmount: Number(data.refundAmount) || 0,
        fineAmount: Number(data.fineAmount) || 0,
        hotelConfirmationNumber: data.hotelConfirmationNumber || null,
        hotelAddress: data.hotelAddress || null,
        lastCancellationDate: data.lastCancellationDate ? new Date(data.lastCancellationDate) : null,
        agentQuotedPrice: data.agentQuotedPrice !== undefined && data.agentQuotedPrice !== null ? (Number(data.agentQuotedPrice) || null) : null,
        confirmationNumber: data.confirmationNumber || null,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return accommodation;
  }

  async updateAccommodationService(bookingId: string, accommodationId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const accommodation = await prisma.accommodationService.update({
      where: { id: accommodationId, bookingId },
      data: {
        vendorId: data.vendorId !== undefined ? data.vendorId : undefined,
        hotelName: data.hotelName !== undefined ? data.hotelName : undefined,
        roomType: data.roomType !== undefined ? data.roomType : undefined,
        checkInDate: data.checkInDate !== undefined ? new Date(data.checkInDate) : undefined,
        checkOutDate: data.checkOutDate !== undefined ? new Date(data.checkOutDate) : undefined,
        checkInTime: data.checkInTime !== undefined ? data.checkInTime : undefined,
        checkOutTime: data.checkOutTime !== undefined ? data.checkOutTime : undefined,
        city: data.city !== undefined ? data.city : undefined,
        mealType: data.mealType !== undefined ? data.mealType : undefined,
        reservationNumber: data.reservationNumber !== undefined ? data.reservationNumber : undefined,
        qty: data.qty !== undefined ? (Number(data.qty) || 1) : undefined,
        price: data.price !== undefined ? (Number(data.price) || 0) : undefined,
        currency: data.currency !== undefined ? data.currency : undefined,
        otherCurrency: data.otherCurrencyAmount !== undefined ? (data.otherCurrencyAmount ? String(data.otherCurrencyAmount) : null) : (data.otherCurrency !== undefined ? data.otherCurrency : undefined),
        otherCurrencyAmount: data.otherCurrencyAmount !== undefined ? (data.otherCurrencyAmount ? Number(data.otherCurrencyAmount) : null) : undefined,
        otherCurrencyType: data.otherCurrencyType !== undefined ? data.otherCurrencyType : undefined,
        conversionRate: data.conversionRate !== undefined ? (data.conversionRate ? Number(data.conversionRate) : null) : undefined,
        issueDate: data.issueDate !== undefined ? (data.issueDate ? new Date(data.issueDate) : null) : undefined,
        refundAmount: data.refundAmount !== undefined ? (Number(data.refundAmount) || 0) : undefined,
        fineAmount: data.fineAmount !== undefined ? (Number(data.fineAmount) || 0) : undefined,
        hotelConfirmationNumber: data.hotelConfirmationNumber !== undefined ? data.hotelConfirmationNumber : undefined,
        hotelAddress: data.hotelAddress !== undefined ? data.hotelAddress : undefined,
        lastCancellationDate: data.lastCancellationDate !== undefined ? (data.lastCancellationDate ? new Date(data.lastCancellationDate) : null) : undefined,
        agentQuotedPrice: data.agentQuotedPrice !== undefined ? (data.agentQuotedPrice !== null ? Number(data.agentQuotedPrice) : null) : undefined,
        confirmationNumber: data.confirmationNumber !== undefined ? data.confirmationNumber : undefined,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);

    // Synchronize changes to any linked IssuanceTicket(s)
    try {
      const roomCategoryStr = accommodation.roomType
        ? `${accommodation.roomType}${accommodation.qty && accommodation.qty > 1 ? ` x ${accommodation.qty}` : ''}`
        : undefined;

      const syncData: any = {
        hotelName: accommodation.hotelName,
        destination: accommodation.city || undefined,
        roomCategory: roomCategoryStr,
        boardBasis: accommodation.mealType || undefined,
        travelStartDate: accommodation.checkInDate,
        travelEndDate: accommodation.checkOutDate || undefined,
        hotelReservationNo: accommodation.reservationNumber || accommodation.hotelConfirmationNumber || undefined,
        totalCost: Number(accommodation.agentQuotedPrice ?? accommodation.price) || 0.0,
        currency: accommodation.currency || 'GBP',
      };

      // 1) Update directly by serviceId
      const updatedByServiceId = await prisma.issuanceTicket.updateMany({
        where: { serviceId: accommodationId },
        data: syncData,
      });

      // 2) If no tickets were matched by serviceId, check by bookingId / bookingReference
      if (updatedByServiceId.count === 0) {
        const allAccs = await prisma.accommodationService.findMany({ where: { bookingId: booking.id } });
        const hotelTickets = await prisma.issuanceTicket.findMany({
          where: {
            type: IssuanceType.HOTEL,
            OR: [
              { bookingId: booking.id },
              ...(booking.bookingReference ? [{ bookingReference: booking.bookingReference }] : []),
            ],
          },
        });

        for (const ht of hotelTickets) {
          if (!ht.serviceId || allAccs.length === 1) {
            await prisma.issuanceTicket.update({
              where: { id: ht.id },
              data: {
                serviceId: accommodationId,
                ...syncData,
              },
            });
          }
        }
      }
    } catch (syncErr) {
      logger.warn('Failed to sync accommodation changes to issuance tickets', syncErr);
    }

    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return accommodation;
  }

  async deleteAccommodationService(bookingId: string, accommodationId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    await prisma.accommodationService.delete({
      where: { id: accommodationId, bookingId }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return { success: true };
  }

  async addTransportService(bookingId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const transport = await prisma.transportService.create({
      data: {
        bookingId,
        vendorId: data.vendorId,
        vehicleType: data.vehicleType,
        departureDestination: data.departureDestination,
        arrivalDestination: data.arrivalDestination,
        date: new Date(data.date),
        departureTime: data.departureTime || '',
        arrivalTime: data.arrivalTime || '',
        flightNo: data.flightNo || null,
        passengerId: data.passengerId || null,
        passengerName: data.passengerName || null,
        price: Number(data.price) || 0,
        currency: data.currency || 'GBP',
        otherCurrency: data.otherCurrencyAmount ? String(data.otherCurrencyAmount) : (data.otherCurrency || null),
        otherCurrencyAmount: data.otherCurrencyAmount ? Number(data.otherCurrencyAmount) : null,
        otherCurrencyType: data.otherCurrencyType || null,
        conversionRate: data.conversionRate ? Number(data.conversionRate) : null,
        issueDate: data.issueDate ? new Date(data.issueDate) : null,
        refundAmount: Number(data.refundAmount) || 0,
        fineAmount: Number(data.fineAmount) || 0,
        agentQuotedPrice: data.agentQuotedPrice !== undefined && data.agentQuotedPrice !== null ? (Number(data.agentQuotedPrice) || null) : null,
        confirmationNumber: data.confirmationNumber || null,
        lastCancellationDate: data.lastCancellationDate ? new Date(data.lastCancellationDate) : null,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return transport;
  }

  async updateTransportService(bookingId: string, transportServiceId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const transport = await prisma.transportService.update({
      where: { id: transportServiceId, bookingId },
      data: {
        vendorId: data.vendorId !== undefined ? data.vendorId : undefined,
        vehicleType: data.vehicleType !== undefined ? data.vehicleType : undefined,
        departureDestination: data.departureDestination !== undefined ? data.departureDestination : undefined,
        arrivalDestination: data.arrivalDestination !== undefined ? data.arrivalDestination : undefined,
        date: data.date !== undefined ? new Date(data.date) : undefined,
        departureTime: data.departureTime !== undefined ? data.departureTime : undefined,
        arrivalTime: data.arrivalTime !== undefined ? data.arrivalTime : undefined,
        flightNo: data.flightNo !== undefined ? data.flightNo : undefined,
        passengerId: data.passengerId !== undefined ? data.passengerId : undefined,
        passengerName: data.passengerName !== undefined ? data.passengerName : undefined,
        price: data.price !== undefined ? (Number(data.price) || 0) : undefined,
        currency: data.currency !== undefined ? data.currency : undefined,
        otherCurrency: data.otherCurrencyAmount !== undefined ? (data.otherCurrencyAmount ? String(data.otherCurrencyAmount) : null) : (data.otherCurrency !== undefined ? data.otherCurrency : undefined),
        otherCurrencyAmount: data.otherCurrencyAmount !== undefined ? (data.otherCurrencyAmount ? Number(data.otherCurrencyAmount) : null) : undefined,
        otherCurrencyType: data.otherCurrencyType !== undefined ? data.otherCurrencyType : undefined,
        conversionRate: data.conversionRate !== undefined ? (data.conversionRate ? Number(data.conversionRate) : null) : undefined,
        issueDate: data.issueDate !== undefined ? (data.issueDate ? new Date(data.issueDate) : null) : undefined,
        refundAmount: data.refundAmount !== undefined ? (Number(data.refundAmount) || 0) : undefined,
        fineAmount: data.fineAmount !== undefined ? (Number(data.fineAmount) || 0) : undefined,
        agentQuotedPrice: data.agentQuotedPrice !== undefined ? (data.agentQuotedPrice !== null ? Number(data.agentQuotedPrice) : null) : undefined,
        confirmationNumber: data.confirmationNumber !== undefined ? data.confirmationNumber : undefined,
        lastCancellationDate: data.lastCancellationDate !== undefined ? (data.lastCancellationDate ? new Date(data.lastCancellationDate) : null) : undefined,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return transport;
  }

  async deleteTransportService(bookingId: string, transportServiceId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    await prisma.transportService.delete({
      where: { id: transportServiceId, bookingId }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return { success: true };
  }

  // ─── Passenger helpers ──────────────────────────────────────────────────────

  private deriveAgeCategory(dateOfBirth: Date | null | undefined): string {
    if (!dateOfBirth) return 'Adult';
    const today = new Date();
    let years = today.getFullYear() - dateOfBirth.getFullYear();
    const m = today.getMonth() - dateOfBirth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dateOfBirth.getDate())) years--;
    if (years < 2)  return 'Infant';
    if (years < 13) return 'Child';
    if (years < 15) return 'Youth';
    return 'Adult';
  }

  async addPassenger(bookingId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { passengers: true }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const dob = data.dateOfBirth ? new Date(data.dateOfBirth) : null;
    const age = this.deriveAgeCategory(dob);

    const isFirst = (booking.passengers || []).length === 0;

    const passenger = await prisma.passenger.create({
      data: {
        bookingId,
        title:              data.title || 'Mr',
        firstName:          data.firstName,
        lastName:           data.lastName,
        dateOfBirth:        dob,
        age,
        email:              data.email || null,
        phoneNumber:        data.phoneNumber || null,
        nationality:        data.nationality || null,
        passportNumber:     data.passportNumber || null,
        passportExpiryDate: data.passportExpiryDate ? new Date(data.passportExpiryDate) : null,
        passportIssuingCountry: data.passportIssuingCountry || null,
        eticket:            data.eticket || null,
        specialAssistance:  data.specialAssistance ? String(data.specialAssistance).trim() : null,
        agentId:            data.agentId || null,
        role:               isFirst ? 'Leader' : (data.role || 'Passenger'),
        collectPassport:    data.collectPassport !== undefined ? Boolean(data.collectPassport) : true,
        collectAdditional:  data.collectAdditional !== undefined ? Boolean(data.collectAdditional) : false,
      },
      include: { agent: true },
    });
    return passenger;
  }

  async updatePassenger(bookingId: string, passengerId: string, data: any) {
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException('Booking not found');

    const dob = data.dateOfBirth !== undefined
      ? (data.dateOfBirth ? new Date(data.dateOfBirth) : null)
      : undefined;
    const age = dob !== undefined ? this.deriveAgeCategory(dob) : undefined;

    const passenger = await prisma.passenger.update({
      where:  { id: passengerId, bookingId },
      data: {
        title:              data.title              !== undefined ? data.title              : undefined,
        firstName:          data.firstName          !== undefined ? data.firstName          : undefined,
        lastName:           data.lastName           !== undefined ? data.lastName           : undefined,
        dateOfBirth:        dob,
        age:                age,
        email:              data.email              !== undefined ? data.email              : undefined,
        phoneNumber:        data.phoneNumber        !== undefined ? data.phoneNumber        : undefined,
        nationality:        data.nationality        !== undefined ? data.nationality        : undefined,
        passportNumber:     data.passportNumber     !== undefined ? data.passportNumber     : undefined,
        passportExpiryDate: data.passportExpiryDate !== undefined
          ? (data.passportExpiryDate ? new Date(data.passportExpiryDate) : null)
          : undefined,
        passportIssuingCountry: data.passportIssuingCountry !== undefined ? data.passportIssuingCountry : undefined,
        eticket:            data.eticket            !== undefined ? data.eticket            : undefined,
        specialAssistance:  data.specialAssistance  !== undefined ? (data.specialAssistance ? String(data.specialAssistance).trim() : null) : undefined,
        agentId:            data.agentId            !== undefined ? data.agentId            : undefined,
        role:               data.role               !== undefined ? data.role               : undefined,
        collectPassport:    data.collectPassport    !== undefined ? Boolean(data.collectPassport) : undefined,
        collectAdditional:  data.collectAdditional  !== undefined ? Boolean(data.collectAdditional) : undefined,
      },
      include: { agent: true },
    });

    // Synchronize lead guest name to linked IssuanceTicket(s)
    try {
      const allPax = await prisma.passenger.findMany({
        where: { bookingId: booking.id },
      });
      const leadPax = allPax.find((p) => p.role === 'Leader') || allPax[0];
      if (leadPax) {
        const leadFullName = `${leadPax.title ? leadPax.title + ' ' : ''}${leadPax.firstName || ''} ${leadPax.lastName || ''}`.trim();
        if (leadFullName) {
          await prisma.issuanceTicket.updateMany({
            where: {
              OR: [
                { bookingId: booking.id },
                ...(booking.bookingReference ? [{ bookingReference: booking.bookingReference }] : []),
              ],
            },
            data: {
              leadGuestName: leadFullName,
              ...(leadPax.email ? { guestEmail: leadPax.email } : {}),
              ...(leadPax.phoneNumber ? { guestPhone: leadPax.phoneNumber } : {}),
            },
          });
        }
      }
    } catch (syncErr) {
      logger.warn('Failed to sync passenger name to issuance tickets', syncErr);
    }

    return passenger;
  }

  async deletePassenger(bookingId: string, passengerId: string) {
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException('Booking not found');
    await prisma.passenger.delete({ where: { id: passengerId, bookingId } });
    return { success: true };
  }

  // ─── Admin passport scan (authenticated) ────────────────────────────────────

  async adminUploadPassportScan(bookingId: string, passengerId: string, file: any) {
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException('Booking not found');

    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== bookingId) throw new NotFoundException('Passenger not found');
    if (!file) throw new BadRequestException('No file uploaded');

    const allowedMime = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!allowedMime.includes(file.mimetype)) throw new BadRequestException('MIME type not allowed. Please upload JPEG, PNG, or PDF.');
    if (file.size > 5 * 1024 * 1024) throw new BadRequestException('File size exceeds 5MB limit');

    if (passenger.passportScanKey) {
      try { await minioService.deleteFile('documents', passenger.passportScanKey); } catch {}
    }

    const key = `passport-${passengerId}-${Date.now()}-${file.originalname}`;
    await minioService.uploadFile('documents', key, file.buffer, file.size, file.mimetype);

    const updated = await prisma.passenger.update({
      where: { id: passengerId },
      data: { passportScanKey: key },
    });
    return { passengerId: updated.id, passportScanKey: key };
  }

  async adminGetPassportScan(bookingId: string, passengerId: string) {
    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== bookingId) throw new NotFoundException('Passenger not found');
    if (!passenger.passportScanKey) throw new NotFoundException('No passport scan uploaded');
    return { bucket: 'documents', key: passenger.passportScanKey };
  }

  async adminDeletePassportScan(bookingId: string, passengerId: string) {
    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== bookingId) throw new NotFoundException('Passenger not found');
    if (passenger.passportScanKey) {
      try { await minioService.deleteFile('documents', passenger.passportScanKey); } catch {}
    }
    await prisma.passenger.update({ where: { id: passengerId }, data: { passportScanKey: null } });
    return { success: true };
  }

  // ─── Admin additional documents (authenticated) ──────────────────────────────

  async adminAddPassengerDocument(bookingId: string, passengerId: string, title: string, description?: string, file?: any) {
    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== bookingId) throw new NotFoundException('Passenger not found');
    if (!title || title.trim() === '') throw new BadRequestException('Document title is required');

    let fileKey: string | null = null;
    let fileName: string | null = null;

    if (file) {
      const allowedMime = ['image/jpeg', 'image/png', 'application/pdf'];
      if (!allowedMime.includes(file.mimetype)) throw new BadRequestException('MIME type not allowed.');
      if (file.size > 5 * 1024 * 1024) throw new BadRequestException('File size exceeds 5MB limit');
      fileKey = `additional-${passengerId}-${Date.now()}-${file.originalname}`;
      fileName = file.originalname;
      await minioService.uploadFile('documents', fileKey, file.buffer, file.size, file.mimetype);
    }

    const document = await prisma.passengerDocument.create({
      data: { passengerId, title: title.trim(), description: description ? description.trim() : null, fileKey, fileName },
    });
    return document;
  }

  async adminGetPassengerDocumentFile(bookingId: string, documentId: string) {
    const document = await prisma.passengerDocument.findUnique({ where: { id: documentId }, include: { passenger: true } });
    if (!document || document.passenger.bookingId !== bookingId) throw new NotFoundException('Document not found');
    if (!document.fileKey) throw new NotFoundException('No file for this document');
    return { bucket: 'documents', key: document.fileKey };
  }

  async adminDeletePassengerDocument(bookingId: string, documentId: string) {
    const document = await prisma.passengerDocument.findUnique({ where: { id: documentId }, include: { passenger: true } });
    if (!document || document.passenger.bookingId !== bookingId) throw new NotFoundException('Document not found');
    if (document.fileKey) {
      try { await minioService.deleteFile('documents', document.fileKey); } catch {}
    }
    await prisma.passengerDocument.delete({ where: { id: documentId } });
    return { success: true };
  }

  /** Public — no auth. Lookup passenger by formToken. */
  async getPassengerByToken(token: string) {
    const passenger = await prisma.passenger.findUnique({
      where: { formToken: token },
      include: { documents: true }
    });
    if (!passenger) throw new NotFoundException('Form link is invalid or has expired');

    const booking = await prisma.booking.findUnique({
      where: { id: passenger.bookingId },
      include: {
        passengers: {
          orderBy: { id: 'asc' },
          include: { documents: true }
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    if (booking.passengers && booking.passengers.length > 0) {
      booking.passengers.sort((a, b) => {
        if (a.role === 'Leader' && b.role !== 'Leader') return -1;
        if (a.role !== 'Leader' && b.role === 'Leader') return 1;
        return a.id.localeCompare(b.id);
      });
    }

    return {
      passenger,
      booking: {
        bookingReference: booking.bookingReference,
        departureDate: booking.departureDate,
      },
      passengers: booking.passengers,
    };
  }

  /** Public — no auth. Customer submits details (single or multiple) via formToken. */
  async submitPassengerForm(token: string, data: any) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    if (data.passengers && Array.isArray(data.passengers)) {
      const updatedPassengers = [];
      for (const pData of data.passengers) {
        if (!pData.id) continue;
        const dbPassenger = await prisma.passenger.findUnique({ where: { id: pData.id } });
        if (!dbPassenger || dbPassenger.bookingId !== tokenPassenger.bookingId) {
          continue; // security check: must belong to the same booking
        }
        const dob = pData.dateOfBirth ? new Date(pData.dateOfBirth) : dbPassenger.dateOfBirth;
        const age = this.deriveAgeCategory(dob);

        const updated = await prisma.passenger.update({
          where: { id: pData.id },
          data: {
            title:                  pData.title              !== undefined ? pData.title              : dbPassenger.title,
            firstName:              pData.firstName          !== undefined ? pData.firstName          : dbPassenger.firstName,
            lastName:               pData.lastName           !== undefined ? pData.lastName           : dbPassenger.lastName,
            dateOfBirth:            pData.dateOfBirth        !== undefined ? (pData.dateOfBirth ? new Date(pData.dateOfBirth) : null) : dbPassenger.dateOfBirth,
            age,
            email:                  pData.email              !== undefined ? pData.email              : dbPassenger.email,
            phoneNumber:            pData.phoneNumber        !== undefined ? pData.phoneNumber        : dbPassenger.phoneNumber,
            nationality:            pData.nationality        !== undefined ? pData.nationality        : dbPassenger.nationality,
            passportNumber:         pData.passportNumber     !== undefined ? pData.passportNumber     : dbPassenger.passportNumber,
            passportExpiryDate:     pData.passportExpiryDate !== undefined ? (pData.passportExpiryDate ? new Date(pData.passportExpiryDate) : null) : dbPassenger.passportExpiryDate,
            passportIssuingCountry: pData.passportIssuingCountry !== undefined ? pData.passportIssuingCountry : dbPassenger.passportIssuingCountry,
            formSubmittedAt:        new Date(),
          },
        });
        updatedPassengers.push(updated);
      }
      return updatedPassengers;
    }

    // Fallback: single passenger submit (backwards compatibility)
    const dob = data.dateOfBirth ? new Date(data.dateOfBirth) : tokenPassenger.dateOfBirth;
    const age = this.deriveAgeCategory(dob);

    return prisma.passenger.update({
      where: { formToken: token },
      data: {
        title:              data.title              || tokenPassenger.title,
        firstName:          data.firstName          || tokenPassenger.firstName,
        lastName:           data.lastName           || tokenPassenger.lastName,
        dateOfBirth:        dob,
        age,
        email:              data.email              || tokenPassenger.email,
        phoneNumber:        data.phoneNumber        || tokenPassenger.phoneNumber,
        nationality:        data.nationality        || tokenPassenger.nationality,
        passportNumber:     data.passportNumber     || tokenPassenger.passportNumber,
        passportExpiryDate: data.passportExpiryDate ? new Date(data.passportExpiryDate) : tokenPassenger.passportExpiryDate,
        passportIssuingCountry: data.passportIssuingCountry || tokenPassenger.passportIssuingCountry,
        formSubmittedAt: new Date(),
      },
    });
  }

  async addPassengerByFormToken(token: string) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const passenger = await prisma.passenger.create({
      data: {
        bookingId: tokenPassenger.bookingId,
        title: 'Mr',
        firstName: '',
        lastName: '',
        role: 'Passenger',
        age: 'Adult',
        collectPassport: tokenPassenger.collectPassport,
        collectAdditional: tokenPassenger.collectAdditional,
      },
      include: {
        documents: true
      }
    });

    return passenger;
  }

  async deletePassengerByFormToken(token: string, passengerId: string) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Passenger not found in this booking');
    }

    if (passenger.role === 'Leader') {
      throw new BadRequestException('The lead passenger cannot be removed from the booking');
    }

    await prisma.passenger.delete({ where: { id: passengerId } });

    return { success: true };
  }

  /** Send email link to specific passenger */
  async sendPassengerLink(bookingId: string, passengerId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { passengers: true },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const passenger = booking.passengers.find((p) => p.id === passengerId);
    if (!passenger) throw new NotFoundException('Passenger not found');
    if (passenger.role !== 'Leader') {
      throw new BadRequestException('Request links can only be sent to the Lead Passenger');
    }
    if (!passenger.email) throw new BadRequestException('Passenger email is required to send link');

    let token = passenger.formToken;
    if (!token) {
      token = randomUUID();
      await prisma.passenger.update({
        where: { id: passenger.id },
        data: { formToken: token },
      });
    }

    const otherPassengers = booking.passengers.filter((p) => p.id !== passengerId);

    await emailService.sendPassengerFormLink(
      passenger.email,
      `${passenger.firstName} ${passenger.lastName}`,
      booking.bookingReference,
      token,
      otherPassengers
    );

    return { success: true };
  }

  /** Send official flight ticket order email directly to office and ticketing team */
  async sendTicketOrder(
    bookingId: string,
    options: { customNotes?: string; pdfBase64?: string; pnr?: string; flightIds?: string[]; gdsText?: string; passengerIds?: string[] },
    actorUser?: any
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        passengers: true,
        flightServices: {
          include: { vendor: true },
          orderBy: { date: 'asc' },
        },
        agent: true,
        createdBy: true,
        transactions: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (!booking.flightServices || booking.flightServices.length === 0) {
      throw new BadRequestException('No flight segments registered in this booking to send a ticket order.');
    }

    // Determine flights to send based on selected PNR scope
    let flightsToSend = booking.flightServices;
    const isGroup = !options.pnr || options.pnr.trim().toUpperCase() === 'ALL';
    let targetPnrScope = 'GROUP';

    if (!isGroup && options.pnr) {
      const cleanPnr = options.pnr.trim().toUpperCase();
      targetPnrScope = cleanPnr;
      flightsToSend = flightsToSend.filter((fs: any) => {
        const raw = (fs.pnr || '').trim().toUpperCase();
        return raw === cleanPnr || raw.split(/[,;\s]+/).map((s: string) => s.trim()).includes(cleanPnr);
      });
      if (flightsToSend.length === 0) {
        throw new BadRequestException(`No flight segments found for PNR "${options.pnr}".`);
      }
    } else if (options.flightIds && options.flightIds.length > 0) {
      flightsToSend = flightsToSend.filter((fs: any) => options.flightIds!.includes(fs.id));
      if (flightsToSend.length === 0) {
        throw new BadRequestException('No matching flight segments found.');
      }
    }

    // Always sort flight segments chronologically by calendar day and departure time
    flightsToSend = sortFlightsChronologically(flightsToSend);

    // Filter passengers by options.passengerIds if provided, else use all booking passengers
    let passengers = booking.passengers || [];
    if (options.passengerIds && options.passengerIds.length > 0) {
      passengers = passengers.filter((p: any) => options.passengerIds!.includes(p.id));
    }

    if (passengers.length === 0) {
      throw new BadRequestException('No passengers selected/registered for this ticket order.');
    }

    const missingPassports = passengers.filter((p: any) => !p.passportScanKey || !p.passportScanKey.trim());
    if (missingPassports.length > 0) {
      const missingNames = missingPassports
        .map((p: any) => `${p.title ? p.title + ' ' : ''}${p.firstName || ''} ${p.lastName || ''}`.trim() || `Passenger #${p.id}`)
        .join(', ');
      throw new BadRequestException(
        `Upload passport to send the ticket order. Missing passport scan for: ${missingNames}`
      );
    }

    // Retrieve passenger passport scans from MinIO documents bucket
    const passportAttachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    for (let i = 0; i < passengers.length; i++) {
      const p = passengers[i];
      if (p.passportScanKey) {
        try {
          const buffer = await minioService.getObjectBuffer('documents', p.passportScanKey);
          const match = p.passportScanKey.match(/\.([a-zA-Z0-9]+)$/);
          const ext = match ? match[1].toLowerCase() : 'jpg';
          let contentType = 'image/jpeg';
          if (ext === 'png') contentType = 'image/png';
          else if (ext === 'pdf') contentType = 'application/pdf';
          else if (ext === 'webp') contentType = 'image/webp';

          const paxName = `${p.firstName || 'Pax'}_${p.lastName || i + 1}`.replace(/[^a-zA-Z0-9_-]/g, '_');
          passportAttachments.push({
            filename: `Passport_${paxName}.${ext}`,
            content: buffer,
            contentType,
          });
        } catch (minioErr) {
          logger.error(`Failed to retrieve passport scan for passenger ${p.id} (${p.passportScanKey}):`, minioErr);
          throw new BadRequestException(
            `Failed to retrieve uploaded passport file for passenger ${p.firstName || ''} ${p.lastName || ''}. Please re-upload the passport scan.`
          );
        }
      }
    }

    // Fetch full actor user info to populate logged-in agent signature
    let actorUserFull: any = actorUser;
    if (actorUser?.id) {
      try {
        actorUserFull = await (prisma as any).user.findUnique({
          where: { id: actorUser.id },
          include: {
            agent: true,
            userRoles: { include: { role: true } },
          },
        }) || actorUser;
      } catch (err) {
        logger.warn('Failed to load full actorUser for sendTicketOrder:', err);
      }
    }

    const actorRole = actorUserFull?.userRoles?.[0]?.role?.name || actorUserFull?.role || 'Agent';
    const actorName = (actorUserFull?.firstName || actorUserFull?.lastName)
      ? `${actorUserFull.firstName || ''} ${actorUserFull.lastName || ''}`.trim()
      : (actorUserFull?.name || 'Agent');
    const actorEmail = actorUserFull?.email || actorUserFull?.agent?.email || null;
    const actorPhone = (actorUserFull as any)?.phoneNumber || actorUserFull?.agent?.phoneNumber || null;

    const actorDetails = {
      name: actorName,
      role: actorRole,
      email: actorEmail,
      phone: actorPhone,
    };

    // Determine booking owner agent details
    const bookingAgentDetails = {
      name: booking.agent?.invoiceName ||
        booking.agent?.name ||
        (booking.createdBy ? `${booking.createdBy.firstName} ${booking.createdBy.lastName}`.trim() : null) ||
        actorName,
      designation: booking.agent?.designation || 'Travel Consultant',
      email: booking.agent?.email || booking.createdBy?.email || actorEmail,
      phone: booking.agent?.phoneNumber || (booking.createdBy as any)?.phoneNumber || actorPhone,
    };

    const uniquePnrsInFlights = Array.from(
      new Set(
        flightsToSend
          .map((f: any) => (f.pnr || '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const targetPnr = (!isGroup && targetPnrScope !== 'GROUP')
      ? targetPnrScope
      : (uniquePnrsInFlights.length > 0 ? uniquePnrsInFlights.join(', ') : 'PENDING');

    // Calculate amounts accurately (excluding vendor payments / agent payouts / discounts)
    const clientTransactions = (booking.transactions || []).filter(isCustomerTransaction);
    const clientTxSum = Math.round(clientTransactions.reduce((sum: number, tx: any) => sum + (Number(tx.amount) || 0), 0) * 100) / 100;
    const paidAmount = clientTxSum > 0 ? clientTxSum : (Number(booking.paidAmount) || 0);
    const totalAmount = Number(booking.totalPrice) || 0;
    const amountLeft = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);

    const emailResult = await emailService.sendTicketOrderEmail({
      bookingRef: booking.bookingReference,
      bookingDate: booking.bookingDate || booking.createdAt,
      departureDate: booking.departureDate,
      agentName: bookingAgentDetails.name,
      agentEmail: bookingAgentDetails.email,
      agentPhone: bookingAgentDetails.phone,
      agentDesignation: bookingAgentDetails.designation,
      actorDetails,
      bookingAgentDetails,
      totalAmount: Math.round(totalAmount * 100) / 100,
      paidAmount: Math.round(paidAmount * 100) / 100,
      amountLeft,
      paymentStatus: booking.paymentStatus,
      currencySymbol: '£',
      passengers: passengers,
      flights: flightsToSend.map((fs: any) => ({
        pnr: fs.pnr,
        flightNo: fs.flightNo,
        departedFrom: fs.departedFrom,
        arrivedAt: fs.arrivedAt,
        departTime: fs.departTime,
        arrivalTime: fs.arrivalTime,
        date: fs.date,
        flightClass: fs.flightClass,
        baggage: fs.baggage,
        checkedBaggage: fs.checkedBaggage,
        carryOnBaggage: fs.carryOnBaggage,
        personalItem: fs.personalItem,
        vendorName: fs.vendor?.name || null,
        status: fs.status,
      })),
      customNotes: options.customNotes,
      pdfBase64: options.pdfBase64,
      passportAttachments,
      pnrScope: isGroup ? 'GROUP' : targetPnrScope,
      targetPnr,
      gdsText: options.gdsText,
    });

    // Automatically update the dispatched flight segments to 'ORDER_SENT'
    const flightIdsSent = flightsToSend.map((f: any) => f.id);
    if (flightIdsSent.length > 0) {
      await prisma.flightService.updateMany({
        where: { id: { in: flightIdsSent } },
        data: { status: 'ORDER_SENT' },
      });
      await rabbitMQService.publish('booking.updated', {
        bookingId: booking.id,
      });
    }

    // Automatically queue flight card(s) on the Issuance Board (Flights -> TO DO)
    try {
      const creatorId = actorUser?.id || booking.createdById || booking.userId;
      if (creatorId) {
        await issuanceService.createFromTicketOrder({
          booking,
          flights: flightsToSend,
          passengers,
          userId: creatorId,
          customNotes: options.customNotes,
        });
      }
    } catch (issuanceErr) {
      logger.error(`Failed to auto-create Issuance Board flight ticket for booking ${booking.bookingReference}:`, issuanceErr);
    }

    // Write structured audit log
    if (actorUser?.id) {
      await auditLogService.log({
        userId: actorUser.id,
        action: 'Update',
        module: 'Bookings',
        recordId: booking.id,
        newValue: {
          subAction: isGroup ? 'SendTicketOrder_Group' : `SendTicketOrder_PNR_${targetPnrScope}`,
          pnrScope: isGroup ? 'GROUP' : targetPnrScope,
          segmentsCount: flightsToSend.length,
          statusUpdatedTo: 'ORDER_SENT',
          flightIds: flightIdsSent,
          recipients: ['office@terrifictravel.co.uk', 'ticketing@terrifictravel.co.uk'],
          sender: 'terrifictravelltd@gmail.com',
          timestamp: new Date().toISOString(),
        },
      });
    }

    const scopeMsg = isGroup
      ? `Group Ticket Order (All PNRs - ${flightsToSend.length} segments)`
      : `Ticket Order for PNR ${targetPnrScope} (${flightsToSend.length} segments)`;

    return {
      success: true,
      message: `${scopeMsg} for booking ${booking.bookingReference} sent successfully to office@terrifictravel.co.uk and ticketing@terrifictravel.co.uk.`,
      recipients: ['office@terrifictravel.co.uk', 'ticketing@terrifictravel.co.uk'],
      pnr: isGroup ? 'ALL' : targetPnrScope,
      segmentsCount: flightsToSend.length,
    };
  }

  async uploadPassengerPassportScan(token: string, passengerId: string, file: any) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Passenger not found in this booking');
    }

    if (!file) throw new BadRequestException('No file uploaded');

    const allowedMime = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!allowedMime.includes(file.mimetype)) {
      throw new BadRequestException('MIME type not allowed. Please upload JPEG, PNG, or PDF.');
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException('File size exceeds 5MB limit');
    }

    // Delete old file if exists
    if (passenger.passportScanKey) {
      try {
        await minioService.deleteFile('documents', passenger.passportScanKey);
      } catch (err) {
        logger.error('Failed to delete old passport scan:', err);
      }
    }

    const key = `passport-${passengerId}-${Date.now()}-${file.originalname}`;
    const fileUrl = await minioService.uploadFile(
      'documents',
      key,
      file.buffer,
      file.size,
      file.mimetype
    );

    const updated = await prisma.passenger.update({
      where: { id: passengerId },
      data: {
        passportScanKey: key,
      },
    });

    return {
      passengerId: updated.id,
      passportScanKey: key,
      url: fileUrl,
    };
  }

  async getPassengerPassportScan(token: string, passengerId: string) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Passenger not found in this booking');
    }

    if (!passenger.passportScanKey) {
      throw new NotFoundException('No passport scan uploaded for this passenger');
    }

    return { bucket: 'documents', key: passenger.passportScanKey };
  }

  async deletePassengerPassportScan(token: string, passengerId: string) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Passenger not found in this booking');
    }

    if (passenger.passportScanKey) {
      try {
        await minioService.deleteFile('documents', passenger.passportScanKey);
      } catch (err) {
        logger.error('Failed to delete passport scan file from MinIO:', err);
      }
    }

    await prisma.passenger.update({
      where: { id: passengerId },
      data: { passportScanKey: null },
    });

    return { success: true };
  }

  async addPassengerDocument(token: string, passengerId: string, title: string, description?: string, file?: any) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const passenger = await prisma.passenger.findUnique({ where: { id: passengerId } });
    if (!passenger || passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Passenger not found in this booking');
    }

    if (!title || title.trim() === '') {
      throw new BadRequestException('Document title is required');
    }

    let fileKey: string | null = null;
    let fileName: string | null = null;

    if (file) {
      const allowedMime = ['image/jpeg', 'image/png', 'application/pdf'];
      if (!allowedMime.includes(file.mimetype)) {
        throw new BadRequestException('MIME type not allowed. Please upload JPEG, PNG, or PDF.');
      }

      if (file.size > 5 * 1024 * 1024) {
        throw new BadRequestException('File size exceeds 5MB limit');
      }

      fileKey = `additional-${passengerId}-${Date.now()}-${file.originalname}`;
      fileName = file.originalname;

      await minioService.uploadFile(
        'documents',
        fileKey,
        file.buffer,
        file.size,
        file.mimetype
      );
    }

    const document = await prisma.passengerDocument.create({
      data: {
        passengerId,
        title: title.trim(),
        description: description ? description.trim() : null,
        fileKey,
        fileName,
      },
    });

    return document;
  }

  async getPassengerDocumentFile(token: string, documentId: string) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const document = await prisma.passengerDocument.findUnique({
      where: { id: documentId },
      include: { passenger: true },
    });

    if (!document || document.passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Document not found in this booking');
    }

    if (!document.fileKey) {
      throw new NotFoundException('No file uploaded for this document');
    }

    return { bucket: 'documents', key: document.fileKey };
  }

  async deletePassengerDocument(token: string, documentId: string) {
    const tokenPassenger = await prisma.passenger.findUnique({ where: { formToken: token } });
    if (!tokenPassenger) throw new NotFoundException('Form link is invalid or has expired');

    const document = await prisma.passengerDocument.findUnique({
      where: { id: documentId },
      include: { passenger: true },
    });

    if (!document || document.passenger.bookingId !== tokenPassenger.bookingId) {
      throw new NotFoundException('Document not found in this booking');
    }

    if (document.fileKey) {
      try {
        await minioService.deleteFile('documents', document.fileKey);
      } catch (err) {
        logger.error('Failed to delete document file from MinIO:', err);
      }
    }

    await prisma.passengerDocument.delete({
      where: { id: documentId },
    });

    return { success: true };
  }

  async addVisaService(bookingId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const visa = await prisma.visaService.create({
      data: {
        bookingId,
        vendorId: data.vendorId,
        passportNumber: data.passportNumber,
        visaType: data.visaType,
        visaNumber: data.visaNumber || '',
        issueDate: data.issueDate ? new Date(data.issueDate) : null,
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
        price: Number(data.price) || 0,
        currency: data.currency || 'GBP',
        otherCurrency: data.otherCurrencyAmount ? String(data.otherCurrencyAmount) : (data.otherCurrency || null),
        otherCurrencyAmount: data.otherCurrencyAmount ? Number(data.otherCurrencyAmount) : null,
        otherCurrencyType: data.otherCurrencyType || null,
        conversionRate: data.conversionRate ? Number(data.conversionRate) : null,
        refundAmount: Number(data.refundAmount) || 0,
        fineAmount: Number(data.fineAmount) || 0,
        agentQuotedPrice: data.agentQuotedPrice !== undefined && data.agentQuotedPrice !== null ? (Number(data.agentQuotedPrice) || null) : null,
        confirmationNumber: data.confirmationNumber || null,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return visa;
  }

  async updateVisaService(bookingId: string, visaServiceId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const visa = await prisma.visaService.update({
      where: { id: visaServiceId, bookingId },
      data: {
        vendorId: data.vendorId !== undefined ? data.vendorId : undefined,
        passportNumber: data.passportNumber !== undefined ? data.passportNumber : undefined,
        visaType: data.visaType !== undefined ? data.visaType : undefined,
        visaNumber: data.visaNumber !== undefined ? data.visaNumber : undefined,
        issueDate: data.issueDate !== undefined ? (data.issueDate ? new Date(data.issueDate) : null) : undefined,
        expiryDate: data.expiryDate !== undefined ? (data.expiryDate ? new Date(data.expiryDate) : null) : undefined,
        price: data.price !== undefined ? (Number(data.price) || 0) : undefined,
        currency: data.currency !== undefined ? data.currency : undefined,
        otherCurrency: data.otherCurrencyAmount !== undefined ? (data.otherCurrencyAmount ? String(data.otherCurrencyAmount) : null) : (data.otherCurrency !== undefined ? data.otherCurrency : undefined),
        otherCurrencyAmount: data.otherCurrencyAmount !== undefined ? (data.otherCurrencyAmount ? Number(data.otherCurrencyAmount) : null) : undefined,
        otherCurrencyType: data.otherCurrencyType !== undefined ? data.otherCurrencyType : undefined,
        conversionRate: data.conversionRate !== undefined ? (data.conversionRate ? Number(data.conversionRate) : null) : undefined,
        refundAmount: data.refundAmount !== undefined ? (Number(data.refundAmount) || 0) : undefined,
        fineAmount: data.fineAmount !== undefined ? (Number(data.fineAmount) || 0) : undefined,
        agentQuotedPrice: data.agentQuotedPrice !== undefined ? (data.agentQuotedPrice !== null ? Number(data.agentQuotedPrice) : null) : undefined,
        confirmationNumber: data.confirmationNumber !== undefined ? data.confirmationNumber : undefined,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return visa;
  }

  async deleteVisaService(bookingId: string, visaServiceId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    await prisma.visaService.delete({
      where: { id: visaServiceId, bookingId }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return { success: true };
  }

  async searchAllPassengers(query: string) {
    const q = query.trim();
    if (!q) return [];
    return prisma.passenger.findMany({
      where: {
        OR: [
          { firstName: { contains: q, mode: 'insensitive' } },
          { lastName: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
          { passportNumber: { contains: q, mode: 'insensitive' } },
        ],
      },
      take: 10,
      select: {
        id: true,
        title: true,
        firstName: true,
        lastName: true,
        dateOfBirth: true,
        email: true,
        phoneNumber: true,
        nationality: true,
        passportNumber: true,
        passportExpiryDate: true,
        passportIssuingCountry: true,
      },
    });
  }

  async addAdditionalService(bookingId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    let vendorId = data.vendorId || null;
    if (!vendorId && data.customVendorName) {
      const customName = data.customVendorName.trim();
      let customVendor = await prisma.vendor.findFirst({
        where: { name: { equals: customName, mode: 'insensitive' } }
      });
      if (!customVendor) {
        customVendor = await prisma.vendor.create({
          data: {
            name: customName,
            vendorType: 'Custom / Other',
            phoneNumber: 'N/A',
          }
        });
      }
      vendorId = customVendor.id;
    }

    const service = await prisma.additionalService.create({
      data: {
        bookingId,
        vendorId,
        customVendorName: null,
        serviceName: data.serviceName,
        servicePrice: Number(data.servicePrice) || 0,
        serviceDescription: data.serviceDescription || null,
        agentQuotedPrice: data.agentQuotedPrice !== undefined && data.agentQuotedPrice !== null ? (Number(data.agentQuotedPrice) || null) : null,
        confirmationNumber: data.confirmationNumber || null,
      },
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return service;
  }

  async updateAdditionalService(bookingId: string, serviceId: string, data: any) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    let vendorId = data.vendorId;
    if (data.customVendorName) {
      const customName = data.customVendorName.trim();
      let customVendor = await prisma.vendor.findFirst({
        where: { name: { equals: customName, mode: 'insensitive' } }
      });
      if (!customVendor) {
        customVendor = await prisma.vendor.create({
          data: {
            name: customName,
            vendorType: 'Custom / Other',
            phoneNumber: 'N/A',
          }
        });
      }
      vendorId = customVendor.id;
    }

    const updateData: any = {};
    if (vendorId !== undefined) {
      updateData.vendorId = vendorId;
      updateData.customVendorName = null;
    }
    if (data.serviceName !== undefined) updateData.serviceName = data.serviceName;
    if (data.servicePrice !== undefined) updateData.servicePrice = Number(data.servicePrice) || 0;
    if (data.serviceDescription !== undefined) updateData.serviceDescription = data.serviceDescription;
    if (data.agentQuotedPrice !== undefined) {
      updateData.agentQuotedPrice = data.agentQuotedPrice !== null ? Number(data.agentQuotedPrice) : null;
    }
    if (data.confirmationNumber !== undefined) updateData.confirmationNumber = data.confirmationNumber;

    const service = await prisma.additionalService.update({
      where: { id: serviceId, bookingId },
      data: updateData,
      include: {
        vendor: true
      }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return service;
  }

  async deleteAdditionalService(bookingId: string, serviceId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    await prisma.additionalService.delete({
      where: { id: serviceId, bookingId }
    });

    await vendorsService.syncBookingVendorPayments(booking.id);
    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return { success: true };
  }

  async deleteTransaction(bookingId: string, transactionId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { transactions: true }
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const transaction = await prisma.bookingTransaction.findFirst({
      where: { id: transactionId, bookingId }
    });
    if (!transaction) throw new NotFoundException('Transaction record not found');

    const txMethod = (transaction.paymentMethod || '').toLowerCase();
    const txNotes = (transaction.notes || '').toLowerCase();
    const isFeeTx = (
      txMethod.includes('fee') ||
      txNotes.includes('credit card charge') ||
      txNotes.includes('card payment charge') ||
      txNotes.includes('cc charge')
    );

    // Delete transaction from database
    await prisma.bookingTransaction.delete({
      where: { id: transactionId }
    });

    // If deleting a Credit Card payment, also delete any companion credit card fee transaction
    if (!isFeeTx && txMethod.includes('credit card')) {
      const companionFeeTx = await prisma.bookingTransaction.findFirst({
        where: {
          bookingId,
          OR: [
            { paymentMethod: { contains: 'fee', mode: 'insensitive' } },
            { notes: { contains: 'credit card charge', mode: 'insensitive' } },
            { notes: { contains: 'card payment charge', mode: 'insensitive' } },
            { notes: { contains: 'cc charge', mode: 'insensitive' } },
          ],
        },
      });
      if (companionFeeTx) {
        await prisma.bookingTransaction.delete({
          where: { id: companionFeeTx.id },
        });
      }
    }

    // Recalculate remaining client transactions sum and refunds
    const remainingTxs = await prisma.bookingTransaction.findMany({
      where: { bookingId }
    });
    const clientTxs = remainingTxs.filter(isCustomerTransaction);
    const newPaidAmount = Math.round(clientTxs.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0) * 100) / 100;
    
    // Calculate total customer refund if transaction had negative amount or was refund
    const refundTxs = remainingTxs.filter(tx => (Number(tx.amount) || 0) < 0 && isCustomerTransaction(tx));
    const newRefundAmount = Math.round(Math.abs(refundTxs.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)) * 100) / 100;

    const newRemainingAmount = Math.max(0, Math.round(((booking.totalPrice || 0) - newPaidAmount) * 100) / 100);
    let newPaymentStatus = 'UNPAID';
    if (newRemainingAmount <= 0 && newPaidAmount > 0) {
      newPaymentStatus = 'PAID';
    } else if (newPaidAmount > 0) {
      newPaymentStatus = 'PARTIALLY_PAID';
    }

    // Recalculate credit card charges
    let newCardPaymentCharges = 0;
    if (remainingTxs.length === 0) {
      newCardPaymentCharges = 0;
    } else {
      const remainingFeeTxs = remainingTxs.filter(tx => {
        const method = (tx.paymentMethod || '').toLowerCase();
        const notes = (tx.notes || '').toLowerCase();
        return (
          method.includes('fee') ||
          notes.includes('credit card charge') ||
          notes.includes('card payment charge') ||
          notes.includes('cc charge')
        );
      });
      if (remainingFeeTxs.length > 0) {
        newCardPaymentCharges = Math.round(
          remainingFeeTxs.reduce((sum, tx) => sum + Math.abs(Number(tx.amount) || 0), 0) * 100
        ) / 100;
      } else {
        const hasCcTx = remainingTxs.some(tx => (tx.paymentMethod || '').toLowerCase().includes('credit card'));
        if (!hasCcTx) {
          newCardPaymentCharges = 0;
        } else if (isFeeTx) {
          newCardPaymentCharges = Math.max(0, Math.round(((booking.cardPaymentCharges || 0) - Math.abs(Number(transaction.amount) || 0)) * 100) / 100);
        } else {
          newCardPaymentCharges = 0;
        }
      }
    }

    // Update booking
    await prisma.booking.update({
      where: { id: bookingId },
      data: {
        paidAmount: newPaidAmount,
        refundAmount: newRefundAmount,
        remainingAmount: newRemainingAmount,
        paymentStatus: newPaymentStatus,
        cardPaymentCharges: newCardPaymentCharges,
      }
    });

    if (booking.agentMarginId) {
      try {
        const { agentMarginService } = await import('./agent-margin.service');
        await agentMarginService.recalculateMarginRecord(booking.agentMarginId);
      } catch (marginErr) {
        logger.warn('Failed to recalculate margin after deleting transaction:', marginErr);
      }
    }

    await rabbitMQService.publish('booking.updated', {
      bookingId: booking.id,
    });

    return {
      success: true,
      newPaidAmount,
      newRemainingAmount,
      newCardPaymentCharges,
    };
  }

  async getUniqueHotels(search: string) {
    const accommodations = await prisma.accommodationService.findMany({
      where: search ? {
        hotelName: { contains: search, mode: 'insensitive' }
      } : undefined,
      select: { hotelName: true, city: true, hotelAddress: true },
      take: 100
    });

    const hotelDb = await prisma.hotel.findMany({
      where: search ? {
        name: { contains: search, mode: 'insensitive' }
      } : undefined,
      select: { name: true, city: true, address: true },
      take: 20
    });

    const combinedMap = new Map<string, any>();
    
    // Add past bookings
    accommodations.forEach(a => {
      if (a.hotelName && a.hotelName.trim() !== '') {
        const lowerName = a.hotelName.toLowerCase();
        const existing = combinedMap.get(lowerName);
        if (!existing) {
          combinedMap.set(lowerName, {
            name: a.hotelName,
            city: a.city || '',
            address: a.hotelAddress || ''
          });
        } else {
          if (!existing.address && a.hotelAddress) {
            existing.address = a.hotelAddress;
          }
          if (!existing.city && a.city) {
            existing.city = a.city;
          }
        }
      }
    });

    // Add hotel DB (will overwrite if duplicate, but keeps the unique names)
    hotelDb.forEach(h => {
      if (h.name && h.name.trim() !== '') {
        if (!combinedMap.has(h.name.toLowerCase())) {
          combinedMap.set(h.name.toLowerCase(), {
            name: h.name,
            city: h.city || '',
            address: h.address || ''
          });
        }
      }
    });

    return Array.from(combinedMap.values()).map((h, i) => ({
      id: `prev-${i}`,
      name: h.name,
      city: h.city,
      address: h.address
    })).slice(0, 20);
  }

  async getBookedServices(user: any, query: any) {
    const limit = Number(query.limit) || 50;
    const offset = Number(query.offset) || 0;
    const search = query.search as string || '';
    const type = query.type as string || 'all';

    const isAdmin = user.roles.some((role: string) => 
      ['SUPER_ADMIN', 'ADMIN', 'Admin'].includes(role)
    );
    const isManager = user.roles.some((role: string) => {
      const up = (role || '').toUpperCase().replace(/[\s_-]+/g, '');
      return ['MANAGER', 'BRANCHMANAGER', 'FLIGHTEXECUTIVE'].includes(up);
    });
    const isAgent = user.roles.some((role: string) => 
      ['Agent', 'TRAVEL_AGENT'].includes(role)
    );

    const userPermissions: string[] = user.permissions || [];
    const hasGlobalAccess =
      isAdmin ||
      userPermissions.includes('services:manage') ||
      userPermissions.includes('flights:manage') ||
      userPermissions.includes('bookings:read') ||
      userPermissions.includes('bookings:edit_any');

    let accommodations: any[] = [];
    let accomTotal = 0;
    let flights: any[] = [];
    let flightsTotal = 0;

    // Fetch SystemSetting for done/fine booked services
    const setting = await prisma.systemSetting.findUnique({
      where: { key: 'booked_services_done' }
    });
    let doneIds: string[] = [];
    if (setting) {
      try {
        doneIds = JSON.parse(setting.value);
      } catch (e) {
        doneIds = [];
      }
    }

    const accomWhere: any = {};
    const accomAndFilters: any[] = [];
    const transportWhere: any = {};
    const transportAndFilters: any[] = [];
    const visaWhere: any = {};
    const visaAndFilters: any[] = [];
    const additionalWhere: any = {};
    const additionalAndFilters: any[] = [];

    if (search.trim()) {
      const q = search.trim();
      accomAndFilters.push({
        OR: [
          { hotelName: { contains: q, mode: 'insensitive' } },
          { roomType: { contains: q, mode: 'insensitive' } },
          { reservationNumber: { contains: q, mode: 'insensitive' } },
          { booking: { bookingReference: { contains: q, mode: 'insensitive' } } }
        ]
      });
      transportAndFilters.push({
        OR: [
          { vehicleType: { contains: q, mode: 'insensitive' } },
          { departureDestination: { contains: q, mode: 'insensitive' } },
          { arrivalDestination: { contains: q, mode: 'insensitive' } },
          { booking: { bookingReference: { contains: q, mode: 'insensitive' } } }
        ]
      });
      visaAndFilters.push({
        OR: [
          { passportNumber: { contains: q, mode: 'insensitive' } },
          { visaType: { contains: q, mode: 'insensitive' } },
          { visaNumber: { contains: q, mode: 'insensitive' } },
          { booking: { bookingReference: { contains: q, mode: 'insensitive' } } }
        ]
      });
      additionalAndFilters.push({
        OR: [
          { serviceName: { contains: q, mode: 'insensitive' } },
          { serviceDescription: { contains: q, mode: 'insensitive' } },
          { booking: { bookingReference: { contains: q, mode: 'insensitive' } } }
        ]
      });
    }

    if (!hasGlobalAccess) {
      if (isAgent || isManager || user.agentId) {
        const agentOrCreator = user.agentId 
          ? { OR: [{ agentId: user.agentId }, { createdById: user.id }] }
          : { createdById: user.id };

        accomAndFilters.push({ booking: agentOrCreator });
        transportAndFilters.push({ booking: agentOrCreator });
        visaAndFilters.push({ booking: agentOrCreator });
        additionalAndFilters.push({ booking: agentOrCreator });
      } else {
        const userFilter = { booking: { userId: user.id } };
        accomAndFilters.push(userFilter);
        transportAndFilters.push(userFilter);
        visaAndFilters.push(userFilter);
        additionalAndFilters.push(userFilter);
      }
    }

    if (accomAndFilters.length > 0) {
      accomWhere.AND = accomAndFilters;
    }
    if (transportAndFilters.length > 0) {
      transportWhere.AND = transportAndFilters;
    }
    if (visaAndFilters.length > 0) {
      visaWhere.AND = visaAndFilters;
    }
    if (additionalAndFilters.length > 0) {
      additionalWhere.AND = additionalAndFilters;
    }

    if (type === 'all' || type === 'hotels') {
      const allAccommodations = await prisma.accommodationService.findMany({
        where: accomWhere,
        include: {
          booking: {
            include: {
              agent: true,
              bookingVendorPayments: true
            }
          },
          vendor: true
        }
      });

      // Sort accommodations by checkInDate: upcoming (ascending), passed (descending)
      allAccommodations.sort((a: any, b: any) => {
        const dateA = a.checkInDate ? new Date(a.checkInDate) : null;
        const dateB = b.checkInDate ? new Date(b.checkInDate) : null;

        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;

        const timeA = dateA.getTime();
        const timeB = dateB.getTime();

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const isUpcomingA = timeA >= today.getTime();
        const isUpcomingB = timeB >= today.getTime();

        if (isUpcomingA && !isUpcomingB) return -1;
        if (!isUpcomingA && isUpcomingB) return 1;

        if (isUpcomingA && isUpcomingB) {
          return timeA - timeB;
        } else {
          return timeB - timeA;
        }
      });

      accomTotal = allAccommodations.length;
      accommodations = allAccommodations.slice(offset, offset + limit).map((a: any) => {
        const vp = a.booking.bookingVendorPayments?.find((p: any) => p.vendorId === a.vendorId);
        return {
          ...a,
          isDone: doneIds.includes(a.id),
          vendorPaymentStatus: vp ? vp.status : 'PENDING'
        };
      });
    }

    if (type === 'all' || type === 'flights') {
      const bookingFlightWhere: any = {
        flightServices: {
          some: {}
        }
      };

      const flightAndFilters: any[] = [];

      if (search.trim()) {
        const q = search.trim();
        flightAndFilters.push({
          OR: [
            { bookingReference: { contains: q, mode: 'insensitive' } },
            {
              flightServices: {
                some: {
                  OR: [
                    { flightNo: { contains: q, mode: 'insensitive' } },
                    { pnr: { contains: q, mode: 'insensitive' } },
                    { departedFrom: { contains: q, mode: 'insensitive' } },
                    { arrivedAt: { contains: q, mode: 'insensitive' } }
                  ]
                }
              }
            }
          ]
        });
      }

      if (!hasGlobalAccess) {
        if (isAgent || isManager || user.agentId) {
          if (user.agentId) {
            flightAndFilters.push({
              OR: [
                { agentId: user.agentId },
                { createdById: user.id }
              ]
            });
          } else {
            flightAndFilters.push({ createdById: user.id });
          }
        } else {
          flightAndFilters.push({ userId: user.id });
        }
      }

      if (flightAndFilters.length > 0) {
        bookingFlightWhere.AND = flightAndFilters;
      }

      let bookingsWithFlights: any[] = [];
      const allBookingsWithFlights = await prisma.booking.findMany({
        where: bookingFlightWhere,
        include: {
          flightServices: {
            include: {
              vendor: true
            },
            orderBy: { date: 'asc' }
          },
          agent: true,
          bookingVendorPayments: true
        }
      });

      // Ensure every booking's flight segments are sorted chronologically by date then departure time
      for (const b of allBookingsWithFlights) {
        if (b.flightServices && b.flightServices.length > 0) {
          b.flightServices = sortFlightsChronologically(b.flightServices);
        }
      }

      // Sort bookings by their first flight segment date: upcoming (ascending), passed (descending)
      allBookingsWithFlights.sort((a: any, b: any) => {
        const dateA = a.flightServices[0]?.date ? new Date(a.flightServices[0].date) : null;
        const dateB = b.flightServices[0]?.date ? new Date(b.flightServices[0].date) : null;

        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;

        const timeA = dateA.getTime();
        const timeB = dateB.getTime();

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const isUpcomingA = timeA >= today.getTime();
        const isUpcomingB = timeB >= today.getTime();

        if (isUpcomingA && !isUpcomingB) return -1;
        if (!isUpcomingA && isUpcomingB) return 1;

        if (isUpcomingA && isUpcomingB) {
          return timeA - timeB;
        } else {
          return timeB - timeA;
        }
      });

      // Total count
      flightsTotal = allBookingsWithFlights.length;

      // Slice for pagination
      bookingsWithFlights = allBookingsWithFlights.slice(offset, offset + limit);

      flights = bookingsWithFlights.map(b => {
        const segments = b.flightServices;
        const firstSegment = segments[0] || {};
        
        const pnrs = Array.from(
          new Set(
            segments
              .map((s: any) => s.pnr)
              .filter((p: any) => p && p.trim() !== '' && p.toLowerCase() !== 'pending' && p.toLowerCase() !== 'n/a')
          )
        );
        const combinedPnr = pnrs.length > 0 ? pnrs.join(', ') : '';

        let combinedRoute = '';
        if (segments.length > 0) {
          const stops = [segments[0].departedFrom];
          segments.forEach((s: any) => {
            if (s.arrivedAt && stops[stops.length - 1] !== s.arrivedAt) {
              stops.push(s.arrivedAt);
            }
          });
          combinedRoute = stops.join(' → ');
        }

        const totalPrice = segments.reduce((sum: number, s: any) => sum + (s.price || 0), 0);
        const hasMissingPnr = segments.some((s: any) => !s.pnr || s.pnr.trim() === '' || s.pnr.toLowerCase() === 'pending' || s.pnr.toLowerCase() === 'n/a');
        const hasCancelledSegment = segments.some((s: any) => s.status === 'CANCELLED');
        const collapsedStatus = hasCancelledSegment ? 'CANCELLED' : 'CONFIRMED';

        const vp = b.bookingVendorPayments?.find((p: any) => p.vendorId === firstSegment.vendorId);
        return {
          id: b.id,
          bookingId: b.id,
          date: firstSegment.date || b.createdAt,
          flightNo: segments.map((s: any) => s.flightNo).join(', '),
          pnr: combinedPnr,
          pnrMissing: hasMissingPnr,
          departedFrom: firstSegment.departedFrom || '',
          arrivedAt: segments[segments.length - 1]?.arrivedAt || '',
          departTime: firstSegment.departTime || '',
          arrivalTime: segments[segments.length - 1]?.arrivalTime || '',
          price: totalPrice,
          currency: firstSegment.currency || 'GBP',
          booking: {
            bookingReference: b.bookingReference,
            agent: b.agent,
            lockedStatus: b.lockedStatus,
            paymentStatus: b.paymentStatus
          },
          vendor: firstSegment.vendor,
          segmentsCount: segments.length,
          combinedRoute,
          isDone: doneIds.includes(b.id),
          status: collapsedStatus,
          vendorPaymentStatus: vp ? vp.status : 'PENDING',
          flightSegments: segments.map((s: any) => ({
            id: s.id,
            flightNo: s.flightNo,
            status: s.status || 'CONFIRMED',
            pnr: s.pnr,
            departedFrom: s.departedFrom,
            arrivedAt: s.arrivedAt,
            date: s.date
          }))
        };
      });
    }

    let transports: any[] = [];
    let transportsTotal = 0;
    if (type === 'all' || type === 'transports') {
      const allTransports = await prisma.transportService.findMany({
        where: transportWhere,
        include: {
          booking: {
            include: {
              agent: true,
              bookingVendorPayments: true
            }
          },
          vendor: true
        }
      });
      allTransports.sort((a: any, b: any) => {
        const dateA = a.date ? new Date(a.date) : null;
        const dateB = b.date ? new Date(b.date) : null;
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;
        const timeA = dateA.getTime();
        const timeB = dateB.getTime();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const isUpcomingA = timeA >= today.getTime();
        const isUpcomingB = timeB >= today.getTime();
        if (isUpcomingA && !isUpcomingB) return -1;
        if (!isUpcomingA && isUpcomingB) return 1;
        return timeA - timeB;
      });
      transportsTotal = allTransports.length;
      transports = allTransports.slice(offset, offset + limit).map((t: any) => {
        const vp = t.booking.bookingVendorPayments?.find((p: any) => p.vendorId === t.vendorId);
        return {
          ...t,
          isDone: doneIds.includes(t.id),
          vendorPaymentStatus: vp ? vp.status : 'PENDING'
        };
      });
    }

    let visas: any[] = [];
    let visasTotal = 0;
    if (type === 'all' || type === 'visas') {
      const allVisas = await prisma.visaService.findMany({
        where: visaWhere,
        include: {
          booking: {
            include: {
              agent: true,
              bookingVendorPayments: true
            }
          },
          vendor: true
        }
      });
      allVisas.sort((a: any, b: any) => {
        const dateA = a.issueDate ? new Date(a.issueDate) : null;
        const dateB = b.issueDate ? new Date(b.issueDate) : null;
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;
        const timeA = dateA.getTime();
        const timeB = dateB.getTime();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const isUpcomingA = timeA >= today.getTime();
        const isUpcomingB = timeB >= today.getTime();
        if (isUpcomingA && !isUpcomingB) return -1;
        if (!isUpcomingA && isUpcomingB) return 1;
        return timeA - timeB;
      });
      visasTotal = allVisas.length;
      visas = allVisas.slice(offset, offset + limit).map((v: any) => {
        const vp = v.booking.bookingVendorPayments?.find((p: any) => p.vendorId === v.vendorId);
        return {
          ...v,
          isDone: doneIds.includes(v.id),
          vendorPaymentStatus: vp ? vp.status : 'PENDING'
        };
      });
    }

    let additionals: any[] = [];
    let additionalsTotal = 0;
    if (type === 'all' || type === 'additionals') {
      const allAdditionals = await prisma.additionalService.findMany({
        where: additionalWhere,
        include: {
          booking: {
            include: {
              agent: true,
              bookingVendorPayments: true
            }
          },
          vendor: true
        }
      });
      allAdditionals.sort((a: any, b: any) => {
        const timeA = new Date(a.createdAt).getTime();
        const timeB = new Date(b.createdAt).getTime();
        return timeB - timeA;
      });
      additionalsTotal = allAdditionals.length;
      additionals = allAdditionals.slice(offset, offset + limit).map((ad: any) => {
        const vp = ad.booking.bookingVendorPayments?.find((p: any) => p.vendorId === ad.vendorId);
        return {
          ...ad,
          price: ad.servicePrice,
          currency: 'GBP',
          isDone: doneIds.includes(ad.id),
          vendorPaymentStatus: vp ? vp.status : 'PENDING'
        };
      });
    }

    return {
      accommodations: {
        total: accomTotal,
        items: accommodations
      },
      flights: {
        total: flightsTotal,
        items: flights
      },
      transports: {
        total: transportsTotal,
        items: transports
      },
      visas: {
        total: visasTotal,
        items: visas
      },
      additionals: {
        total: additionalsTotal,
        items: additionals
      }
    };
  }

  async toggleBookedServiceDone(serviceId: string) {
    let setting = await prisma.systemSetting.findUnique({
      where: { key: 'booked_services_done' }
    });

    let doneIds: string[] = [];
    if (setting) {
      try {
        doneIds = JSON.parse(setting.value);
      } catch (e) {
        doneIds = [];
      }
    }

    const index = doneIds.indexOf(serviceId);
    let isDone = false;
    if (index > -1) {
      doneIds.splice(index, 1);
    } else {
      doneIds.push(serviceId);
      isDone = true;
    }

    if (setting) {
      await prisma.systemSetting.update({
        where: { id: setting.id },
        data: { value: JSON.stringify(doneIds) }
      });
    } else {
      await prisma.systemSetting.create({
        data: {
          key: 'booked_services_done',
          value: JSON.stringify(doneIds),
          description: 'JSON array of booked service IDs marked as done/fine'
        }
      });
    }

    return { serviceId, isDone };
  }

  async updateVendorPaymentStatus(data: { bookingId: string; vendorId: string; status: string; partialAmount?: number }, actorId: string) {
    const { bookingId, vendorId, status, partialAmount } = data;
    if (!bookingId || !vendorId || !status) {
      throw new BadRequestException('bookingId, vendorId, and status are required');
    }

    const validStatuses = ['PENDING', 'PARTIAL', 'PAID'];
    if (!validStatuses.includes(status.toUpperCase())) {
      throw new BadRequestException('Invalid status. Must be PENDING, PARTIAL, or PAID');
    }

    return await prisma.$transaction(async (tx) => {
      // 1. Fetch booking
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: {
          accommodations: true,
          flightServices: true,
          transportServices: true,
          visaServices: true,
          additionalServices: true,
        }
      });
      if (!booking) {
        throw new BadRequestException('Booking not found');
      }

      // 2. Fetch or compute BookingVendorPayment
      let bvp = await tx.bookingVendorPayment.findUnique({
        where: { bookingId_vendorId: { bookingId, vendorId } }
      });

      if (!bvp) {
        // Calculate original cost for this vendor
        let totalCost = 0;
        booking.accommodations?.forEach((x: any) => { if (x.vendorId === vendorId) totalCost += x.price; });
        booking.flightServices?.forEach((x: any) => { if (x.vendorId === vendorId) totalCost += x.price; });
        booking.transportServices?.forEach((x: any) => { if (x.vendorId === vendorId) totalCost += x.price; });
        booking.visaServices?.forEach((x: any) => { if (x.vendorId === vendorId) totalCost += x.price; });
        booking.additionalServices?.forEach((x: any) => { if (x.vendorId === vendorId) totalCost += x.servicePrice; });

        bvp = await tx.bookingVendorPayment.create({
          data: {
            bookingId,
            vendorId,
            originalCost: totalCost,
            remainingBalance: totalCost,
            amountPaid: 0,
            status: 'PENDING',
          }
        });
      }

      const originalCost = bvp.originalCost;
      const prevAmountPaid = bvp.amountPaid;
      let newAmountPaid = prevAmountPaid;
      let newStatus = status.toUpperCase();

      const issuanceDate = await vendorsService.getVendorIssuanceDate(tx, bookingId, vendorId);

      if (newStatus === 'PENDING') {
        newAmountPaid = 0;
        if (prevAmountPaid > 0) {
          // Reversal of previous payments
          await vendorsService.appendLedgerEntry(tx, {
            vendorId,
            bookingId,
            bookingReference: booking.bookingReference,
            eventType: 'REVERSAL',
            debit: prevAmountPaid,
            credit: 0.0,
            notes: `Reversal of vendor payment (reset to UNPAID) for booking #${booking.bookingReference}`,
            createdById: actorId,
            createdAt: issuanceDate,
          });
        }
      } else if (newStatus === 'PAID') {
        newAmountPaid = originalCost;
        const payAmount = originalCost - prevAmountPaid;
        if (payAmount > 0) {
          await vendorsService.appendLedgerEntry(tx, {
            vendorId,
            bookingId,
            bookingReference: booking.bookingReference,
            eventType: 'VENDOR_PAYMENT',
            debit: 0.0,
            credit: payAmount,
            notes: `Full vendor payment recorded manually for booking #${booking.bookingReference}`,
            createdById: actorId,
            createdAt: issuanceDate,
          });
        }
      } else if (newStatus === 'PARTIAL') {
        const pAmt = Number(partialAmount) || 0;
        if (pAmt <= 0) {
          throw new BadRequestException('Partial payment amount must be greater than zero');
        }
        newAmountPaid = prevAmountPaid + pAmt;
        if (newAmountPaid >= originalCost) {
          newAmountPaid = originalCost;
          newStatus = 'PAID';
        }
        await vendorsService.appendLedgerEntry(tx, {
          vendorId,
          bookingId,
          bookingReference: booking.bookingReference,
          eventType: 'VENDOR_PAYMENT',
          debit: 0.0,
          credit: pAmt,
          notes: `Partial vendor payment of ${pAmt} recorded manually for booking #${booking.bookingReference}`,
          createdById: actorId,
          createdAt: issuanceDate,
        });
      }

      const remainingBalance = Math.max(0, originalCost - newAmountPaid);

      // Update BookingVendorPayment
      const updatedBvp = await tx.bookingVendorPayment.update({
        where: { id: bvp.id },
        data: {
          amountPaid: newAmountPaid,
          remainingBalance,
          status: newStatus,
        }
      });

      return updatedBvp;
    });
  }

  /**
   * Retrieves all hotel accommodations with a free cancellation deadline within 5 days (or past),
   * where the booking is not yet CONFIRMED or CANCELLED, and the free cancellation date is still active.
   */
  async getHotelCancellationAlerts() {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const fiveDaysFromNow = new Date();
    fiveDaysFromNow.setDate(fiveDaysFromNow.getDate() + 5);
    fiveDaysFromNow.setHours(23, 59, 59, 999);

    const accommodations = await prisma.accommodationService.findMany({
      where: {
        lastCancellationDate: {
          not: null,
          gte: startOfToday,
          lte: fiveDaysFromNow,
        },
        booking: {
          status: {
            not: BookingStatus.CANCELLED,
          },
        },
      },
      include: {
        vendor: { select: { id: true, name: true, phoneNumber: true } },
        booking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            agentId: true,
            agent: { select: { id: true, name: true, invoiceName: true } },
            passengers: {
              where: { role: 'Leader' },
              select: { firstName: true, lastName: true, phoneNumber: true, email: true },
              take: 1,
            },
          },
        },
      },
      orderBy: {
        lastCancellationDate: 'asc',
      },
    });

    return accommodations
      .map((acc) => {
        const cancelDate = new Date(acc.lastCancellationDate!);
        const diffMs = cancelDate.getTime() - now.getTime();
        const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        const hoursLeft = Math.ceil(diffMs / (1000 * 60 * 60));
        const leadPax = acc.booking.passengers?.[0];

        return {
          id: acc.id,
          bookingId: acc.bookingId,
          bookingReference: acc.booking.bookingReference,
          bookingStatus: acc.booking.status,
          hotelName: acc.hotelName,
          roomType: acc.roomType,
          city: acc.city,
          checkInDate: acc.checkInDate,
          checkOutDate: acc.checkOutDate,
          lastCancellationDate: acc.lastCancellationDate,
          daysLeft,
          hoursLeft,
          isOverdue: diffMs < 0,
          agentId: acc.booking.agentId,
          agentName: acc.booking.agent?.name || 'Unassigned',
          customerName: leadPax ? `${leadPax.firstName || ''} ${leadPax.lastName || ''}`.trim() : 'Valued Customer',
          customerPhone: leadPax?.phoneNumber || '',
          vendorName: acc.vendor?.name || 'Hotel Vendor',
          price: acc.price,
          currency: acc.currency,
        };
      })
      .filter((alert) => !alert.isOverdue && alert.daysLeft >= 0);
  }

  /**
   * Marks a hotel accommodation as booked by removing the free cancellation date.
   * This immediately stops the danger sound and deactivates the cancellation alert.
   */
  async markHotelBooked(bookingId: string, accommodationId: string, actorId?: string) {
    const acc = await prisma.accommodationService.findFirst({
      where: { id: accommodationId, bookingId },
      include: { booking: true },
    });

    if (!acc) {
      throw new NotFoundException('Hotel accommodation not found for this booking.');
    }

    const previousCancellationDate = acc.lastCancellationDate;

    const updated = await prisma.accommodationService.update({
      where: { id: accommodationId },
      data: {
        lastCancellationDate: null,
      },
    });

    await auditLogService.log({
      userId: actorId || acc.booking.userId,
      action: 'Update',
      module: 'Bookings',
      recordId: accommodationId,
      oldValue: { lastCancellationDate: previousCancellationDate },
      newValue: { lastCancellationDate: null, hotelName: acc.hotelName, action: 'Hotel booked - free cancellation removed' },
    });

    return updated;
  }

  /**
   * Fetches all transfer / transport services where free cancellation is within 5 days (or past due)
   * and the parent booking is not CANCELLED.
   */
  async getTransferCancellationAlerts() {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const thresholdDate = new Date();
    thresholdDate.setDate(thresholdDate.getDate() + 5);
    thresholdDate.setHours(23, 59, 59, 999);

    const transports = await prisma.transportService.findMany({
      where: {
        lastCancellationDate: {
          not: null,
          gte: startOfToday,
          lte: thresholdDate,
        },
        booking: {
          status: {
            not: BookingStatus.CANCELLED,
          },
        },
      },
      include: {
        vendor: { select: { id: true, name: true } },
        booking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            agentId: true,
            agent: { select: { id: true, name: true, invoiceName: true } },
            passengers: {
              where: { role: 'Leader' },
              select: { firstName: true, lastName: true, phoneNumber: true, email: true },
              take: 1,
            },
          },
        },
      },
      orderBy: {
        lastCancellationDate: 'asc',
      },
    });

    return transports
      .map((tr) => {
        const cancelDate = new Date(tr.lastCancellationDate!);
        const diffMs = cancelDate.getTime() - now.getTime();
        const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        const hoursLeft = Math.ceil(diffMs / (1000 * 60 * 60));
        const leadPax = tr.booking.passengers?.[0];

        return {
          id: tr.id,
          bookingId: tr.bookingId,
          bookingReference: tr.booking.bookingReference,
          bookingStatus: tr.booking.status,
          vehicleType: tr.vehicleType,
          departureDestination: tr.departureDestination,
          arrivalDestination: tr.arrivalDestination,
          date: tr.date,
          departureTime: tr.departureTime,
          arrivalTime: tr.arrivalTime,
          flightNo: tr.flightNo,
          lastCancellationDate: tr.lastCancellationDate,
          daysLeft,
          hoursLeft,
          isOverdue: diffMs < 0,
          agentId: tr.booking.agentId,
          agentName: tr.booking.agent?.name || 'Unassigned',
          customerName: leadPax ? `${leadPax.firstName || ''} ${leadPax.lastName || ''}`.trim() : 'Valued Customer',
          customerPhone: leadPax?.phoneNumber || '',
          vendorName: tr.vendor?.name || 'Transport Vendor',
          price: tr.price,
          currency: tr.currency,
        };
      })
      .filter((alert) => !alert.isOverdue && alert.daysLeft >= 0);
  }

  /**
   * Marks a transfer / transport service as booked by removing the free cancellation date.
   * This immediately stops the danger sound and deactivates the cancellation alert.
   */
  async markTransferBooked(bookingId: string, transportId: string, actorId?: string) {
    const tr = await prisma.transportService.findFirst({
      where: { id: transportId, bookingId },
      include: { booking: true },
    });

    if (!tr) {
      throw new NotFoundException('Transfer service not found for this booking.');
    }

    const previousCancellationDate = tr.lastCancellationDate;

    const updated = await prisma.transportService.update({
      where: { id: transportId },
      data: {
        lastCancellationDate: null,
      },
    });

    await auditLogService.log({
      userId: actorId || tr.booking.userId,
      action: 'Update',
      module: 'Bookings',
      recordId: transportId,
      oldValue: { lastCancellationDate: previousCancellationDate },
      newValue: {
        lastCancellationDate: null,
        route: `${tr.departureDestination} -> ${tr.arrivalDestination}`,
        action: 'Transfer booked - free cancellation removed',
      },
    });

    return updated;
  }

  /**
   * Adjusts hotel price for a booking (Upgrade or Downgrade/Savings).
   * Scenario A: Agent margin has NOT been paid -> updates price directly, recalculates profit & standard margin.
   * Scenario B: Agent margin HAS been paid -> preserves original records, creates HotelPriceAdjustment,
   * calculates additional or reduced profit and agent margin separately.
   */
  async adjustHotelPrice(
    bookingId: string,
    accommodationId: string,
    data: { newPrice: number; notes?: string; overrideExpired?: boolean },
    actorId: string
  ) {
    const newPrice = Number(data.newPrice);
    if (isNaN(newPrice) || newPrice < 0) {
      throw new BadRequestException('New hotel price must be a valid positive number');
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
        agentMargin: true,
        transactions: true,
        bookingVendorPayments: true,
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const acc = booking.accommodations.find((a) => a.id === accommodationId);
    if (!acc) {
      throw new NotFoundException('Hotel accommodation not found on this booking');
    }

    const baselinePrice = acc.price;
    if (newPrice === baselinePrice) {
      throw new BadRequestException(`New hotel price (£${newPrice}) must be different from current price (£${baselinePrice}).`);
    }

    const isUpgrade = newPrice > baselinePrice;
    const adjustmentType = isUpgrade ? 'UPGRADE' : 'DOWNGRADE';
    const diffAmount = Math.round(Math.abs(newPrice - baselinePrice) * 100) / 100;
    const savedAmount = !isUpgrade ? diffAmount : 0;
    const originalPrice = acc.originalPrice ?? baselinePrice;
    const originalBookingDate = acc.originalBookingDate ?? (acc.issueDate || booking.bookingDate || booking.createdAt);

    const isExpired = acc.lastCancellationDate && new Date(acc.lastCancellationDate) < new Date();
    const expiryNote = isExpired ? ' [Notice: Free-cancellation deadline had passed]' : '';

    const hasPaidMargin =
      booking.agentMargin?.status === 'PAID' ||
      booking.transactions.some(
        (tx) => tx.paymentMethod === 'AGENT PAYOUT' || tx.paymentMethod === 'AGENT_PAYOUT'
      );

    if (!hasPaidMargin) {
      const updatedAcc = await prisma.accommodationService.update({
        where: { id: accommodationId },
        data: {
          originalPrice,
          originalBookingDate,
          price: newPrice,
          isPriceAdjusted: true,
          totalSavedAmount: !isUpgrade ? ((acc.totalSavedAmount || 0) + diffAmount) : acc.totalSavedAmount,
        },
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      if (booking.agentMarginId) {
        try {
          await agentMarginService.recalculateMarginRecord(booking.agentMarginId);
        } catch (err) {
          logger.warn(`Failed to auto-recalculate agent margin for booking ${booking.id}: ${err}`);
        }
      }

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: accommodationId,
        oldValue: { price: baselinePrice },
        newValue: {
          price: newPrice,
          diffAmount,
          adjustmentType,
          scenario: 'A (Margin Unpaid)',
          note: (data.notes || `Hotel price ${isUpgrade ? 'increased' : 'reduced'} directly`) + expiryNote,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'A',
        message: `Hotel price ${isUpgrade ? 'increased' : 'reduced'} directly. Profit and agent margin recalculated.`,
        accommodation: updatedAcc,
        diffAmount,
        adjustmentType,
        savedAmount,
      };
    } else {
      let commissionRate = 0;
      if (booking.agent && booking.agent.slabs && booking.agent.slabs.length > 0 && !booking.agentMarginVoided) {
        const slabs = booking.agent.slabs;
        const matchedSlab = slabs.find(
          (s: any) =>
            booking.totalPrice >= s.minSales && (s.maxSales === null || booking.totalPrice <= s.maxSales)
        );
        if (matchedSlab) {
          commissionRate = matchedSlab.commissionRate;
        } else {
          const highestSlab = slabs.reduce((prev: any, current: any) =>
            prev.minSales > current.minSales ? prev : current
          );
          if (booking.totalPrice > highestSlab.minSales) {
            commissionRate = highestSlab.commissionRate;
          }
        }
      }

      let additionalMargin = 0;
      let additionalProfit = 0;
      let reducedMargin = 0;
      let reducedProfit = 0;

      if (isUpgrade) {
        // Vendor cost increased -> profit is reduced, agent margin is reduced (no additional bonus!)
        reducedMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        reducedProfit = Math.round((diffAmount - reducedMargin) * 100) / 100;
        additionalMargin = 0;
        additionalProfit = 0;
      } else {
        // Vendor cost decreased -> savings generated -> additional profit & additional agent margin!
        additionalMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        additionalProfit = Math.round((diffAmount - additionalMargin) * 100) / 100;
        reducedMargin = 0;
        reducedProfit = 0;
      }

      const vendorCost = booking.bookingVendorPayments.reduce(
        (sum, vp) => sum + (vp.originalCost || 0),
        0
      );
      const vendorRefund =
        (booking.accommodations?.reduce((sum, a) => sum + (a.refundAmount || 0), 0) || 0) +
        (booking.flightServices?.reduce((sum, fs) => sum + (fs.refundAmount || 0), 0) || 0) +
        (booking.transportServices?.reduce((sum, ts) => sum + (ts.refundAmount || 0), 0) || 0) +
        (booking.visaServices?.reduce((sum, vs) => sum + (vs.refundAmount || 0), 0) || 0);
      const originalProfit =
        booking.totalPrice - vendorCost + vendorRefund - (booking.refundAmount || 0) - (booking.cardPaymentCharges || 0);

      const result = await prisma.$transaction(async (tx) => {
        const adjustment = await tx.hotelPriceAdjustment.create({
          data: {
            bookingId: booking.id,
            accommodationId: acc.id,
            baselinePrice,
            newPrice,
            diffAmount,
            savedAmount,
            originalProfit,
            additionalProfit,
            additionalMargin,
            reducedProfit,
            reducedMargin,
            adjustmentType,
            marginRate: commissionRate,
            originalMarginPaid: true,
            additionalMarginPaid: false,
            adjustmentDate: new Date(),
            adjustedById: actorId,
            notes: (data.notes || `Hotel price ${adjustmentType.toLowerCase()}d from £${baselinePrice} to £${newPrice}`) + expiryNote,
          },
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });

        const updatedAcc = await tx.accommodationService.update({
          where: { id: acc.id },
          data: {
            originalPrice,
            originalBookingDate,
            price: newPrice,
            isPriceAdjusted: true,
            totalSavedAmount: !isUpgrade ? (acc.totalSavedAmount || 0) + diffAmount : acc.totalSavedAmount,
          },
        });

        return { adjustment, updatedAcc };
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: acc.id,
        oldValue: { price: baselinePrice },
        newValue: {
          price: newPrice,
          diffAmount,
          adjustmentType,
          additionalProfit,
          additionalMargin,
          reducedProfit,
          reducedMargin,
          scenario: 'B (Margin Paid)',
          adjustmentId: result.adjustment.id,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'B',
        message: `Hotel price ${adjustmentType.toLowerCase()}d. Financial impact recorded separately.`,
        adjustment: result.adjustment,
        accommodation: result.updatedAcc,
        diffAmount,
        adjustmentType,
        savedAmount,
        additionalProfit,
        additionalMargin,
        reducedProfit,
        reducedMargin,
        marginRate: commissionRate,
      };
    }
  }

  /**
   * Adjusts transport price for a booking (Upgrade or Downgrade/Savings).
   */
  async adjustTransportPrice(
    bookingId: string,
    transportId: string,
    data: { newPrice: number; notes?: string },
    actorId: string
  ) {
    const newPrice = Number(data.newPrice);
    if (isNaN(newPrice) || newPrice < 0) {
      throw new BadRequestException('New transport price must be a valid positive number');
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
        agentMargin: true,
        transactions: true,
        bookingVendorPayments: true,
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const tr = booking.transportServices.find((t) => t.id === transportId);
    if (!tr) {
      throw new NotFoundException('Transport service not found on this booking');
    }

    const baselinePrice = tr.price;
    if (newPrice === baselinePrice) {
      throw new BadRequestException(`New price (£${newPrice}) must be different from current price (£${baselinePrice}).`);
    }

    const isUpgrade = newPrice > baselinePrice;
    const adjustmentType = isUpgrade ? 'UPGRADE' : 'DOWNGRADE';
    const diffAmount = Math.round(Math.abs(newPrice - baselinePrice) * 100) / 100;
    const savedAmount = !isUpgrade ? diffAmount : 0;
    const originalPrice = tr.originalPrice ?? baselinePrice;
    const originalBookingDate = tr.originalBookingDate ?? (tr.issueDate || booking.bookingDate || booking.createdAt);

    const hasPaidMargin =
      booking.agentMargin?.status === 'PAID' ||
      booking.transactions.some(
        (tx) => tx.paymentMethod === 'AGENT PAYOUT' || tx.paymentMethod === 'AGENT_PAYOUT'
      );

    if (!hasPaidMargin) {
      const updatedTr = await prisma.transportService.update({
        where: { id: transportId },
        data: {
          originalPrice,
          originalBookingDate,
          price: newPrice,
          isPriceAdjusted: true,
          totalSavedAmount: !isUpgrade ? ((tr.totalSavedAmount || 0) + diffAmount) : tr.totalSavedAmount,
        },
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      if (booking.agentMarginId) {
        try {
          await agentMarginService.recalculateMarginRecord(booking.agentMarginId);
        } catch (err) {
          logger.warn(`Failed to auto-recalculate agent margin for booking ${booking.id}: ${err}`);
        }
      }

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: transportId,
        oldValue: { price: baselinePrice },
        newValue: {
          price: newPrice,
          diffAmount,
          adjustmentType,
          scenario: 'A (Margin Unpaid)',
          note: data.notes || `Transport price ${isUpgrade ? 'increased' : 'reduced'} directly`,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'A',
        message: `Transport price ${isUpgrade ? 'increased' : 'reduced'} directly. Profit and agent margin recalculated.`,
        transport: updatedTr,
        diffAmount,
        adjustmentType,
        savedAmount,
      };
    } else {
      let commissionRate = 0;
      if (booking.agent && booking.agent.slabs && booking.agent.slabs.length > 0 && !booking.agentMarginVoided) {
        const slabs = booking.agent.slabs;
        const matchedSlab = slabs.find(
          (s: any) =>
            booking.totalPrice >= s.minSales && (s.maxSales === null || booking.totalPrice <= s.maxSales)
        );
        if (matchedSlab) {
          commissionRate = matchedSlab.commissionRate;
        } else {
          const highestSlab = slabs.reduce((prev: any, current: any) =>
            prev.minSales > current.minSales ? prev : current
          );
          if (booking.totalPrice > highestSlab.minSales) {
            commissionRate = highestSlab.commissionRate;
          }
        }
      }

      let additionalMargin = 0;
      let additionalProfit = 0;
      let reducedMargin = 0;
      let reducedProfit = 0;

      if (isUpgrade) {
        // Vendor cost increased -> profit is reduced, agent margin is reduced
        reducedMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        reducedProfit = Math.round((diffAmount - reducedMargin) * 100) / 100;
        additionalMargin = 0;
        additionalProfit = 0;
      } else {
        // Vendor cost decreased -> savings generated -> additional profit & additional agent margin
        additionalMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        additionalProfit = Math.round((diffAmount - additionalMargin) * 100) / 100;
        reducedMargin = 0;
        reducedProfit = 0;
      }

      const vendorCost = booking.bookingVendorPayments.reduce(
        (sum, vp) => sum + (vp.originalCost || 0),
        0
      );
      const vendorRefund =
        (booking.accommodations?.reduce((sum, a) => sum + (a.refundAmount || 0), 0) || 0) +
        (booking.flightServices?.reduce((sum, fs) => sum + (fs.refundAmount || 0), 0) || 0) +
        (booking.transportServices?.reduce((sum, ts) => sum + (ts.refundAmount || 0), 0) || 0) +
        (booking.visaServices?.reduce((sum, vs) => sum + (vs.refundAmount || 0), 0) || 0);
      const originalProfit =
        booking.totalPrice - vendorCost + vendorRefund - (booking.refundAmount || 0) - (booking.cardPaymentCharges || 0);

      const result = await prisma.$transaction(async (tx) => {
        const adjustment = await tx.transportPriceAdjustment.create({
          data: {
            bookingId: booking.id,
            transportId: tr.id,
            baselinePrice,
            newPrice,
            diffAmount,
            savedAmount,
            originalProfit,
            additionalProfit,
            additionalMargin,
            reducedProfit,
            reducedMargin,
            adjustmentType,
            marginRate: commissionRate,
            originalMarginPaid: true,
            additionalMarginPaid: false,
            adjustmentDate: new Date(),
            adjustedById: actorId,
            notes: data.notes || `Transport price ${adjustmentType.toLowerCase()}d from £${baselinePrice} to £${newPrice}`,
          },
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });

        const updatedTr = await tx.transportService.update({
          where: { id: tr.id },
          data: {
            originalPrice,
            originalBookingDate,
            price: newPrice,
            isPriceAdjusted: true,
            totalSavedAmount: !isUpgrade ? (tr.totalSavedAmount || 0) + diffAmount : tr.totalSavedAmount,
          },
        });

        return { adjustment, updatedTr };
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: tr.id,
        oldValue: { price: baselinePrice },
        newValue: {
          price: newPrice,
          diffAmount,
          adjustmentType,
          additionalProfit,
          additionalMargin,
          reducedProfit,
          reducedMargin,
          scenario: 'B (Margin Paid)',
          adjustmentId: result.adjustment.id,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'B',
        message: `Transport price ${adjustmentType.toLowerCase()}d. Financial impact recorded separately.`,
        adjustment: result.adjustment,
        transport: result.updatedTr,
        diffAmount,
        adjustmentType,
        savedAmount,
        additionalProfit,
        additionalMargin,
        reducedProfit,
        reducedMargin,
        marginRate: commissionRate,
      };
    }
  }

  /**
   * Adjusts visa price for a booking (Upgrade or Downgrade/Savings).
   */
  async adjustVisaPrice(
    bookingId: string,
    visaId: string,
    data: { newPrice: number; notes?: string },
    actorId: string
  ) {
    const newPrice = Number(data.newPrice);
    if (isNaN(newPrice) || newPrice < 0) {
      throw new BadRequestException('New visa price must be a valid positive number');
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
        agentMargin: true,
        transactions: true,
        bookingVendorPayments: true,
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const vs = booking.visaServices.find((v) => v.id === visaId);
    if (!vs) {
      throw new NotFoundException('Visa service not found on this booking');
    }

    const baselinePrice = vs.price;
    if (newPrice === baselinePrice) {
      throw new BadRequestException(`New price (£${newPrice}) must be different from current price (£${baselinePrice}).`);
    }

    const isUpgrade = newPrice > baselinePrice;
    const adjustmentType = isUpgrade ? 'UPGRADE' : 'DOWNGRADE';
    const diffAmount = Math.round(Math.abs(newPrice - baselinePrice) * 100) / 100;
    const savedAmount = !isUpgrade ? diffAmount : 0;
    const originalPrice = vs.originalPrice ?? baselinePrice;
    const originalBookingDate = vs.originalBookingDate ?? (vs.issueDate || booking.bookingDate || booking.createdAt);

    const hasPaidMargin =
      booking.agentMargin?.status === 'PAID' ||
      booking.transactions.some(
        (tx) => tx.paymentMethod === 'AGENT PAYOUT' || tx.paymentMethod === 'AGENT_PAYOUT'
      );

    if (!hasPaidMargin) {
      const updatedVs = await prisma.visaService.update({
        where: { id: visaId },
        data: {
          originalPrice,
          originalBookingDate,
          price: newPrice,
          isPriceAdjusted: true,
          totalSavedAmount: !isUpgrade ? ((vs.totalSavedAmount || 0) + diffAmount) : vs.totalSavedAmount,
        },
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      if (booking.agentMarginId) {
        try {
          await agentMarginService.recalculateMarginRecord(booking.agentMarginId);
        } catch (err) {
          logger.warn(`Failed to auto-recalculate agent margin for booking ${booking.id}: ${err}`);
        }
      }

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: visaId,
        oldValue: { price: baselinePrice },
        newValue: {
          price: newPrice,
          diffAmount,
          adjustmentType,
          scenario: 'A (Margin Unpaid)',
          note: data.notes || `Visa price ${isUpgrade ? 'increased' : 'reduced'} directly`,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'A',
        message: `Visa price ${isUpgrade ? 'increased' : 'reduced'} directly. Profit and agent margin recalculated.`,
        visa: updatedVs,
        diffAmount,
        adjustmentType,
        savedAmount,
      };
    } else {
      let commissionRate = 0;
      if (booking.agent && booking.agent.slabs && booking.agent.slabs.length > 0 && !booking.agentMarginVoided) {
        const slabs = booking.agent.slabs;
        const matchedSlab = slabs.find(
          (s: any) =>
            booking.totalPrice >= s.minSales && (s.maxSales === null || booking.totalPrice <= s.maxSales)
        );
        if (matchedSlab) {
          commissionRate = matchedSlab.commissionRate;
        } else {
          const highestSlab = slabs.reduce((prev: any, current: any) =>
            prev.minSales > current.minSales ? prev : current
          );
          if (booking.totalPrice > highestSlab.minSales) {
            commissionRate = highestSlab.commissionRate;
          }
        }
      }

      let additionalMargin = 0;
      let additionalProfit = 0;
      let reducedMargin = 0;
      let reducedProfit = 0;

      if (isUpgrade) {
        // Vendor cost increased -> profit is reduced, agent margin is reduced
        reducedMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        reducedProfit = Math.round((diffAmount - reducedMargin) * 100) / 100;
        additionalMargin = 0;
        additionalProfit = 0;
      } else {
        // Vendor cost decreased -> savings generated -> additional profit & additional agent margin
        additionalMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        additionalProfit = Math.round((diffAmount - additionalMargin) * 100) / 100;
        reducedMargin = 0;
        reducedProfit = 0;
      }

      const vendorCost = booking.bookingVendorPayments.reduce(
        (sum, vp) => sum + (vp.originalCost || 0),
        0
      );
      const vendorRefund =
        (booking.accommodations?.reduce((sum, a) => sum + (a.refundAmount || 0), 0) || 0) +
        (booking.flightServices?.reduce((sum, fs) => sum + (fs.refundAmount || 0), 0) || 0) +
        (booking.transportServices?.reduce((sum, ts) => sum + (ts.refundAmount || 0), 0) || 0) +
        (booking.visaServices?.reduce((sum, vs) => sum + (vs.refundAmount || 0), 0) || 0);
      const originalProfit =
        booking.totalPrice - vendorCost + vendorRefund - (booking.refundAmount || 0) - (booking.cardPaymentCharges || 0);

      const result = await prisma.$transaction(async (tx) => {
        const adjustment = await tx.visaPriceAdjustment.create({
          data: {
            bookingId: booking.id,
            visaId: vs.id,
            baselinePrice,
            newPrice,
            diffAmount,
            savedAmount,
            originalProfit,
            additionalProfit,
            additionalMargin,
            reducedProfit,
            reducedMargin,
            adjustmentType,
            marginRate: commissionRate,
            originalMarginPaid: true,
            additionalMarginPaid: false,
            adjustmentDate: new Date(),
            adjustedById: actorId,
            notes: data.notes || `Visa price ${adjustmentType.toLowerCase()}d from £${baselinePrice} to £${newPrice}`,
          },
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });

        const updatedVs = await tx.visaService.update({
          where: { id: vs.id },
          data: {
            originalPrice,
            originalBookingDate,
            price: newPrice,
            isPriceAdjusted: true,
            totalSavedAmount: !isUpgrade ? (vs.totalSavedAmount || 0) + diffAmount : vs.totalSavedAmount,
          },
        });

        return { adjustment, updatedVs };
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: vs.id,
        oldValue: { price: baselinePrice },
        newValue: {
          price: newPrice,
          diffAmount,
          adjustmentType,
          additionalProfit,
          additionalMargin,
          reducedProfit,
          reducedMargin,
          scenario: 'B (Margin Paid)',
          adjustmentId: result.adjustment.id,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'B',
        message: `Visa price ${adjustmentType.toLowerCase()}d. Financial impact recorded separately.`,
        adjustment: result.adjustment,
        visa: result.updatedVs,
        diffAmount,
        adjustmentType,
        savedAmount,
        additionalProfit,
        additionalMargin,
        reducedProfit,
        reducedMargin,
        marginRate: commissionRate,
      };
    }
  }

  /**
   * Adjusts additional service price for a booking (Upgrade or Downgrade/Savings).
   */
  async adjustAdditionalServicePrice(
    bookingId: string,
    additionalServiceId: string,
    data: { newPrice: number; notes?: string },
    actorId: string
  ) {
    const newPrice = Number(data.newPrice);
    if (isNaN(newPrice) || newPrice < 0) {
      throw new BadRequestException('New service price must be a valid positive number');
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        agent: { include: { slabs: { orderBy: { minSales: 'asc' } } } },
        agentMargin: true,
        transactions: true,
        bookingVendorPayments: true,
        accommodations: true,
        flightServices: true,
        transportServices: true,
        visaServices: true,
        additionalServices: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const as = booking.additionalServices.find((a) => a.id === additionalServiceId);
    if (!as) {
      throw new NotFoundException('Additional service not found on this booking');
    }

    const baselinePrice = as.servicePrice;
    if (newPrice === baselinePrice) {
      throw new BadRequestException(`New price (£${newPrice}) must be different from current price (£${baselinePrice}).`);
    }

    const isUpgrade = newPrice > baselinePrice;
    const adjustmentType = isUpgrade ? 'UPGRADE' : 'DOWNGRADE';
    const diffAmount = Math.round(Math.abs(newPrice - baselinePrice) * 100) / 100;
    const savedAmount = !isUpgrade ? diffAmount : 0;
    const originalPrice = as.originalPrice ?? baselinePrice;
    const originalBookingDate = as.originalBookingDate ?? (as.createdAt || booking.bookingDate || booking.createdAt);

    const hasPaidMargin =
      booking.agentMargin?.status === 'PAID' ||
      booking.transactions.some(
        (tx) => tx.paymentMethod === 'AGENT PAYOUT' || tx.paymentMethod === 'AGENT_PAYOUT'
      );

    if (!hasPaidMargin) {
      const updatedAs = await prisma.additionalService.update({
        where: { id: additionalServiceId },
        data: {
          originalPrice,
          originalBookingDate,
          servicePrice: newPrice,
          isPriceAdjusted: true,
          totalSavedAmount: !isUpgrade ? ((as.totalSavedAmount || 0) + diffAmount) : as.totalSavedAmount,
        },
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      if (booking.agentMarginId) {
        try {
          await agentMarginService.recalculateMarginRecord(booking.agentMarginId);
        } catch (err) {
          logger.warn(`Failed to auto-recalculate agent margin for booking ${booking.id}: ${err}`);
        }
      }

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: additionalServiceId,
        oldValue: { servicePrice: baselinePrice },
        newValue: {
          servicePrice: newPrice,
          diffAmount,
          adjustmentType,
          scenario: 'A (Margin Unpaid)',
          note: data.notes || `Additional service price ${isUpgrade ? 'increased' : 'reduced'} directly`,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'A',
        message: `Additional service price ${isUpgrade ? 'increased' : 'reduced'} directly. Profit and agent margin recalculated.`,
        additionalService: updatedAs,
        diffAmount,
        adjustmentType,
        savedAmount,
      };
    } else {
      let commissionRate = 0;
      if (booking.agent && booking.agent.slabs && booking.agent.slabs.length > 0 && !booking.agentMarginVoided) {
        const slabs = booking.agent.slabs;
        const matchedSlab = slabs.find(
          (s: any) =>
            booking.totalPrice >= s.minSales && (s.maxSales === null || booking.totalPrice <= s.maxSales)
        );
        if (matchedSlab) {
          commissionRate = matchedSlab.commissionRate;
        } else {
          const highestSlab = slabs.reduce((prev: any, current: any) =>
            prev.minSales > current.minSales ? prev : current
          );
          if (booking.totalPrice > highestSlab.minSales) {
            commissionRate = highestSlab.commissionRate;
          }
        }
      }

      let additionalMargin = 0;
      let additionalProfit = 0;
      let reducedMargin = 0;
      let reducedProfit = 0;

      if (isUpgrade) {
        // Vendor cost increased -> profit is reduced, agent margin is reduced
        reducedMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        reducedProfit = Math.round((diffAmount - reducedMargin) * 100) / 100;
        additionalMargin = 0;
        additionalProfit = 0;
      } else {
        // Vendor cost decreased -> savings generated -> additional profit & additional agent margin
        additionalMargin = commissionRate > 0
          ? Math.round(diffAmount * (commissionRate / 100) * 100) / 100
          : 0;
        additionalProfit = Math.round((diffAmount - additionalMargin) * 100) / 100;
        reducedMargin = 0;
        reducedProfit = 0;
      }

      const vendorCost = booking.bookingVendorPayments.reduce(
        (sum, vp) => sum + (vp.originalCost || 0),
        0
      );
      const vendorRefund =
        (booking.accommodations?.reduce((sum, a) => sum + (a.refundAmount || 0), 0) || 0) +
        (booking.flightServices?.reduce((sum, fs) => sum + (fs.refundAmount || 0), 0) || 0) +
        (booking.transportServices?.reduce((sum, ts) => sum + (ts.refundAmount || 0), 0) || 0) +
        (booking.visaServices?.reduce((sum, vs) => sum + (vs.refundAmount || 0), 0) || 0);
      const originalProfit =
        booking.totalPrice - vendorCost + vendorRefund - (booking.refundAmount || 0) - (booking.cardPaymentCharges || 0);

      const result = await prisma.$transaction(async (tx) => {
        const adjustment = await tx.additionalServicePriceAdjustment.create({
          data: {
            bookingId: booking.id,
            additionalServiceId: as.id,
            baselinePrice,
            newPrice,
            diffAmount,
            savedAmount,
            originalProfit,
            additionalProfit,
            additionalMargin,
            reducedProfit,
            reducedMargin,
            adjustmentType,
            marginRate: commissionRate,
            originalMarginPaid: true,
            additionalMarginPaid: false,
            adjustmentDate: new Date(),
            adjustedById: actorId,
            notes: data.notes || `Additional service price ${adjustmentType.toLowerCase()}d from £${baselinePrice} to £${newPrice}`,
          },
          include: {
            adjustedBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });

        const updatedAs = await tx.additionalService.update({
          where: { id: as.id },
          data: {
            originalPrice,
            originalBookingDate,
            servicePrice: newPrice,
            isPriceAdjusted: true,
            totalSavedAmount: !isUpgrade ? (as.totalSavedAmount || 0) + diffAmount : as.totalSavedAmount,
          },
        });

        return { adjustment, updatedAs };
      });

      await vendorsService.syncBookingVendorPayments(booking.id);

      await auditLogService.log({
        userId: actorId,
        action: 'Update',
        module: 'Bookings',
        recordId: as.id,
        oldValue: { servicePrice: baselinePrice },
        newValue: {
          servicePrice: newPrice,
          diffAmount,
          adjustmentType,
          additionalProfit,
          additionalMargin,
          reducedProfit,
          reducedMargin,
          scenario: 'B (Margin Paid)',
          adjustmentId: result.adjustment.id,
        },
      });

      await rabbitMQService.publish('booking.updated', { bookingId: booking.id });

      return {
        scenario: 'B',
        message: `Additional service price ${adjustmentType.toLowerCase()}d. Financial impact recorded separately.`,
        adjustment: result.adjustment,
        additionalService: result.updatedAs,
        diffAmount,
        adjustmentType,
        savedAmount,
        additionalProfit,
        additionalMargin,
        reducedProfit,
        reducedMargin,
        marginRate: commissionRate,
      };
    }
  }

  /**
   * Unified method to record payout of additional agent margin across all service adjustment types.
   */
  async payAdditionalServiceMargin(
    bookingId: string,
    serviceType: 'hotel' | 'transport' | 'visa' | 'additional',
    adjustmentId: string,
    actorId: string,
    notes?: string
  ) {
    let adjustment: any = null;
    let serviceLabel = '';

    if (serviceType === 'hotel') {
      adjustment = await prisma.hotelPriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { booking: { include: { agent: true } }, accommodation: true },
      });
      serviceLabel = adjustment?.accommodation?.hotelName || 'Hotel';
    } else if (serviceType === 'transport') {
      adjustment = await prisma.transportPriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { booking: { include: { agent: true } }, transport: true },
      });
      serviceLabel = adjustment?.transport?.vehicleType || 'Transport';
    } else if (serviceType === 'visa') {
      adjustment = await prisma.visaPriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { booking: { include: { agent: true } }, visa: true },
      });
      serviceLabel = `Visa (${adjustment?.visa?.passportNumber || ''})`;
    } else if (serviceType === 'additional') {
      adjustment = await prisma.additionalServicePriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { booking: { include: { agent: true } }, additionalService: true },
      });
      serviceLabel = adjustment?.additionalService?.serviceName || 'Service';
    }

    if (!adjustment || adjustment.bookingId !== bookingId) {
      throw new NotFoundException('Price adjustment record not found for this booking');
    }

    if (adjustment.additionalMarginPaid) {
      throw new BadRequestException('This additional agent margin has already been marked as paid');
    }

    if (adjustment.additionalMargin <= 0) {
      throw new BadRequestException('This price adjustment does not have an additional agent margin to pay');
    }

    const result = await prisma.$transaction(async (tx) => {
      let updatedAdjustment: any;
      const updateData = {
        additionalMarginPaid: true,
        additionalMarginPaidAt: new Date(),
        additionalMarginPaidById: actorId,
      };

      if (serviceType === 'hotel') {
        updatedAdjustment = await tx.hotelPriceAdjustment.update({ where: { id: adjustmentId }, data: updateData });
      } else if (serviceType === 'transport') {
        updatedAdjustment = await tx.transportPriceAdjustment.update({ where: { id: adjustmentId }, data: updateData });
      } else if (serviceType === 'visa') {
        updatedAdjustment = await tx.visaPriceAdjustment.update({ where: { id: adjustmentId }, data: updateData });
      } else if (serviceType === 'additional') {
        updatedAdjustment = await tx.additionalServicePriceAdjustment.update({ where: { id: adjustmentId }, data: updateData });
      }

      const txNote =
        notes ||
        `Additional Agent Margin Payout for ${serviceType.toUpperCase()} Adjustment (${serviceLabel}: +£${adjustment.additionalMargin})`;
      const bookingTx = await tx.bookingTransaction.create({
        data: {
          bookingId: adjustment.bookingId,
          amount: -adjustment.additionalMargin,
          paymentMethod: 'AGENT PAYOUT',
          paidOn: new Date(),
          notes: txNote,
        },
      });

      let ledgerEntry = null;
      if (adjustment.booking.agentId) {
        ledgerEntry = await tx.vendorLedger.create({
          data: {
            agentId: adjustment.booking.agentId,
            eventType: 'AGENT_PAYOUT',
            debit: adjustment.additionalMargin,
            credit: 0,
            runningBalance: 0,
            notes: `Additional Margin Payout - Booking #${adjustment.booking.bookingReference} | ${serviceLabel}`,
            referenceNumber: `ADD-MARGIN-${adjustment.id.slice(-6).toUpperCase()}`,
            createdById: actorId,
          },
        });
      }

      return { updatedAdjustment, bookingTx, ledgerEntry };
    });

    await auditLogService.log({
      userId: actorId,
      action: 'Update',
      module: 'Bookings',
      recordId: adjustmentId,
      oldValue: { additionalMarginPaid: false },
      newValue: {
        additionalMarginPaid: true,
        amount: adjustment.additionalMargin,
        bookingId: adjustment.bookingId,
        serviceType,
      },
    });

    await rabbitMQService.publish('booking.updated', { bookingId: adjustment.bookingId });

    return result;
  }

  /**
   * Backwards compatible method for hotel additional margin payout.
   */
  async payAdditionalHotelMargin(
    bookingId: string,
    adjustmentId: string,
    actorId: string,
    notes?: string
  ) {
    return this.payAdditionalServiceMargin(bookingId, 'hotel', adjustmentId, actorId, notes);
  }

  /**
   * Remove a price adjustment from the booking and restore the service price.
   */
  async deletePriceAdjustment(
    bookingId: string,
    serviceType: 'hotel' | 'transport' | 'visa' | 'additional',
    adjustmentId: string,
    actorId: string
  ) {
    let adjustment: any = null;

    if (serviceType === 'hotel') {
      adjustment = await prisma.hotelPriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { accommodation: true },
      });
    } else if (serviceType === 'transport') {
      adjustment = await prisma.transportPriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { transport: true },
      });
    } else if (serviceType === 'visa') {
      adjustment = await prisma.visaPriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { visa: true },
      });
    } else if (serviceType === 'additional') {
      adjustment = await prisma.additionalServicePriceAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { additionalService: true },
      });
    }

    if (!adjustment || adjustment.bookingId !== bookingId) {
      throw new NotFoundException('Price adjustment record not found for this booking');
    }

    await prisma.$transaction(async (tx) => {
      // 1. If additionalMargin was paid out, delete the corresponding payout transaction
      if (adjustment.additionalMarginPaid && adjustment.additionalMargin > 0) {
        await tx.bookingTransaction.deleteMany({
          where: {
            bookingId: adjustment.bookingId,
            notes: { contains: `${serviceType.toUpperCase()} Adjustment` },
            amount: -adjustment.additionalMargin,
          },
        });
      }

      // 2. Revert service price back to baseline or previous adjustment rate
      if (serviceType === 'hotel' && adjustment.accommodationId) {
        const otherAdjustments = await tx.hotelPriceAdjustment.findMany({
          where: {
            accommodationId: adjustment.accommodationId,
            id: { not: adjustmentId },
          },
          orderBy: { createdAt: 'desc' },
        });

        const targetPrice = otherAdjustments.length > 0 ? otherAdjustments[0].newPrice : adjustment.baselinePrice;
        const isAdjusted = otherAdjustments.length > 0;
        const remainingSaved = otherAdjustments.reduce((sum, a) => sum + (a.savedAmount || 0), 0);

        await tx.accommodationService.update({
          where: { id: adjustment.accommodationId },
          data: {
            price: targetPrice,
            isPriceAdjusted: isAdjusted,
            totalSavedAmount: remainingSaved,
          },
        });
        await tx.hotelPriceAdjustment.delete({ where: { id: adjustmentId } });
      } else if (serviceType === 'transport' && adjustment.transportId) {
        const otherAdjustments = await tx.transportPriceAdjustment.findMany({
          where: {
            transportId: adjustment.transportId,
            id: { not: adjustmentId },
          },
          orderBy: { createdAt: 'desc' },
        });

        const targetPrice = otherAdjustments.length > 0 ? otherAdjustments[0].newPrice : adjustment.baselinePrice;
        const isAdjusted = otherAdjustments.length > 0;
        const remainingSaved = otherAdjustments.reduce((sum, a) => sum + (a.savedAmount || 0), 0);

        await tx.transportService.update({
          where: { id: adjustment.transportId },
          data: {
            price: targetPrice,
            isPriceAdjusted: isAdjusted,
            totalSavedAmount: remainingSaved,
          },
        });
        await tx.transportPriceAdjustment.delete({ where: { id: adjustmentId } });
      } else if (serviceType === 'visa' && adjustment.visaId) {
        const otherAdjustments = await tx.visaPriceAdjustment.findMany({
          where: {
            visaId: adjustment.visaId,
            id: { not: adjustmentId },
          },
          orderBy: { createdAt: 'desc' },
        });

        const targetPrice = otherAdjustments.length > 0 ? otherAdjustments[0].newPrice : adjustment.baselinePrice;
        const isAdjusted = otherAdjustments.length > 0;
        const remainingSaved = otherAdjustments.reduce((sum, a) => sum + (a.savedAmount || 0), 0);

        await tx.visaService.update({
          where: { id: adjustment.visaId },
          data: {
            price: targetPrice,
            isPriceAdjusted: isAdjusted,
            totalSavedAmount: remainingSaved,
          },
        });
        await tx.visaPriceAdjustment.delete({ where: { id: adjustmentId } });
      } else if (serviceType === 'additional' && adjustment.additionalServiceId) {
        const otherAdjustments = await tx.additionalServicePriceAdjustment.findMany({
          where: {
            additionalServiceId: adjustment.additionalServiceId,
            id: { not: adjustmentId },
          },
          orderBy: { createdAt: 'desc' },
        });

        const targetPrice = otherAdjustments.length > 0 ? otherAdjustments[0].newPrice : adjustment.baselinePrice;
        const isAdjusted = otherAdjustments.length > 0;
        const remainingSaved = otherAdjustments.reduce((sum, a) => sum + (a.savedAmount || 0), 0);

        await tx.additionalService.update({
          where: { id: adjustment.additionalServiceId },
          data: {
            servicePrice: targetPrice,
            isPriceAdjusted: isAdjusted,
            totalSavedAmount: remainingSaved,
          },
        });
        await tx.additionalServicePriceAdjustment.delete({ where: { id: adjustmentId } });
      }
    });

    await vendorsService.syncBookingVendorPayments(bookingId);

    await auditLogService.log({
      userId: actorId,
      action: 'Archive',
      module: 'Bookings',
      recordId: adjustmentId,
      oldValue: { ...adjustment },
      newValue: null,
    });

    await rabbitMQService.publish('booking.updated', { bookingId });

    return { success: true, message: 'Price adjustment removed successfully' };
  }

  /**
   * Payout additional agent margin generated from refund surplus.
   */
  async payRefundSurplusMargin(
    bookingId: string,
    amount: number,
    actorId: string,
    notes?: string
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { agent: true },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (!booking.agentId) throw new BadRequestException('This booking does not have an assigned agent');
    if (!amount || amount <= 0) throw new BadRequestException('Invalid margin payout amount');

    const txNote = notes || `Additional Agent Margin Payout for Refund Surplus: £${amount.toFixed(2)}`;
    const result = await prisma.$transaction(async (tx) => {
      const bookingTx = await tx.bookingTransaction.create({
        data: {
          bookingId,
          amount: -amount,
          paymentMethod: 'AGENT PAYOUT',
          notes: txNote,
          paidOn: new Date(),
        },
      });

      let ledgerEntry = null;
      if (booking.agentId) {
        ledgerEntry = await tx.vendorLedger.create({
          data: {
            agentId: booking.agentId,
            eventType: 'AGENT_PAYOUT',
            debit: amount,
            credit: 0,
            runningBalance: 0,
            notes: `Refund Surplus Additional Margin Payout - Booking #${booking.bookingReference}`,
            referenceNumber: `SURPLUS-MARGIN-${booking.id.slice(-6).toUpperCase()}`,
            createdById: actorId,
          },
        });
      }

      return { bookingTx, ledgerEntry };
    });

    await auditLogService.log({
      userId: actorId,
      action: 'Update',
      module: 'Bookings',
      recordId: bookingId,
      oldValue: {},
      newValue: {
        type: 'RefundSurplusMarginPayout',
        amount,
        bookingId,
      },
    });

    await rabbitMQService.publish('booking.updated', { bookingId });

    return result;
  }

  /**
   * Helper: Calculate installment statuses based on waterfall payment allocation and due date
   */
  computeInstallmentSummary(rawInstallments: any[], totalPaid: number) {
    const sorted = [...rawInstallments].sort((a, b) => {
      const dateA = a.dueDate ? new Date(a.dueDate).getTime() : 0;
      const dateB = b.dueDate ? new Date(b.dueDate).getTime() : 0;
      if (dateA !== dateB) return dateA - dateB;
      return (a.installmentNumber || 0) - (b.installmentNumber || 0);
    });

    let runningPaid = Math.max(0, totalPaid);
    const now = new Date();
    // Compare up to end of due date day (23:59:59.999)
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    let nextDueDate: Date | null = null;
    let nextDueAmount = 0;
    let nextDueInstallmentNumber: number | null = null;
    let nextDueTitle: string | null = null;
    let completedCount = 0;
    let hasOverdue = false;

    const computed = sorted.map((inst, index) => {
      const amount = Math.round((Number(inst.amount) || 0) * 100) / 100;
      const allocated = Math.min(amount, runningPaid);
      runningPaid = Math.max(0, Math.round((runningPaid - allocated) * 100) / 100);
      const remainingDue = Math.max(0, Math.round((amount - allocated) * 100) / 100);

      const isCompleted = remainingDue <= 0.001;
      const dueDateObj = inst.dueDate ? new Date(inst.dueDate) : null;
      const isPastDue = dueDateObj ? dueDateObj.getTime() < todayMidnight.getTime() : false;

      let status = "INCOMPLETE";
      if (isCompleted) {
        status = "COMPLETE";
        completedCount++;
      } else if (isPastDue) {
        status = "OVERDUE";
        hasOverdue = true;
      } else {
        status = "INCOMPLETE";
      }

      if (!isCompleted && !nextDueDate) {
        nextDueDate = dueDateObj;
        nextDueAmount = remainingDue;
        nextDueInstallmentNumber = inst.installmentNumber || index + 1;
        nextDueTitle = inst.title || `Installment ${inst.installmentNumber || index + 1}`;
      }

      return {
        ...inst,
        amount,
        paidAmount: allocated,
        remainingDue,
        status,
        isCompleted,
        isOverdue: status === "OVERDUE",
      };
    });

    const totalPlanAmount = Math.round(computed.reduce((s, i) => s + i.amount, 0) * 100) / 100;
    const allCompleted = computed.length > 0 && completedCount === computed.length;

    let planStatus = "IN_PROGRESS";
    if (allCompleted) {
      planStatus = "COMPLETE";
    } else if (hasOverdue) {
      planStatus = "OVERDUE";
    } else {
      planStatus = "IN_PROGRESS";
    }

    return {
      installments: computed,
      planSummary: {
        totalPlanAmount,
        completedCount,
        totalCount: computed.length,
        nextDueDate,
        nextDueAmount,
        nextDueInstallmentNumber,
        nextDueTitle,
        planStatus,
        allCompleted,
        hasOverdue,
      },
    };
  }

  /**
   * Toggle Installment Plan on a booking.
   * If enabling and no installments exist, auto-generates a 2-part schedule.
   */
  async toggleInstallmentPlan(bookingId: string, enabled: boolean, actorId?: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { installments: true, transactions: true },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    await prisma.$transaction(async (tx) => {
      // If enabling and no installments exist, create smart installments matching total price exactly:
      if (enabled && (!booking.installments || booking.installments.length === 0)) {
        const total = booking.totalPrice || 0;
        const clientTransactions = (booking.transactions || []).filter(isCustomerTransaction);
        const clientTxSum = clientTransactions.reduce((sum: number, tx: any) => sum + (Number(tx.amount) || 0), 0);
        const paid = clientTransactions.length > 0 ? clientTxSum : (booking.paidAmount || 0);
        const pending = Math.max(0, Math.round((total - paid) * 100) / 100);

        const depDate = booking.departureDate ? new Date(booking.departureDate) : new Date(Date.now() + 60 * 86400000);
        const finalDue = new Date(Math.max(Date.now() + 7 * 86400000, depDate.getTime() - 14 * 86400000));
        const depositDue = new Date(Date.now() + 3 * 86400000);

        if (paid > 0 && pending > 0) {
          await tx.bookingInstallment.createMany({
            data: [
              {
                bookingId,
                installmentNumber: 1,
                title: 'Deposit / Received Payment',
                amount: Math.round(paid * 100) / 100,
                dueDate: booking.createdAt ? new Date(booking.createdAt) : new Date(),
                status: 'COMPLETE',
              },
              {
                bookingId,
                installmentNumber: 2,
                title: 'Remaining Balance',
                amount: pending,
                dueDate: finalDue,
                status: 'INCOMPLETE',
              },
            ],
          });
        } else {
          const deposit = Math.round((total / 2) * 100) / 100;
          const balance = Math.round((total - deposit) * 100) / 100;

          await tx.bookingInstallment.createMany({
            data: [
              {
                bookingId,
                installmentNumber: 1,
                title: 'Deposit / Initial Payment',
                amount: deposit,
                dueDate: depositDue,
                status: paid >= deposit ? 'COMPLETE' : 'INCOMPLETE',
              },
              {
                bookingId,
                installmentNumber: 2,
                title: 'Final Balance',
                amount: balance,
                dueDate: finalDue,
                status: paid >= total ? 'COMPLETE' : 'INCOMPLETE',
              },
            ],
          });
        }
      }

      await tx.booking.update({
        where: { id: bookingId },
        data: { hasInstallments: enabled },
      });
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Update',
      module: 'Bookings',
      recordId: bookingId,
      oldValue: { hasInstallments: booking.hasInstallments },
      newValue: { hasInstallments: enabled },
    });

    await rabbitMQService.publish('booking.updated', { bookingId });
    return this.findOne(bookingId);
  }

  /**
   * Create an installment for a booking.
   */
  async createInstallment(
    bookingId: string,
    data: { title?: string; amount: number; dueDate: string | Date; notes?: string },
    actorId?: string
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { installments: true },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const amount = Number(data.amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('Installment amount must be greater than 0');
    }
    if (!data.dueDate) {
      throw new Error('Due date is required');
    }

    const currentMax = booking.installments.reduce((max, i) => Math.max(max, i.installmentNumber), 0);
    const nextNumber = currentMax + 1;

    const installment = await prisma.bookingInstallment.create({
      data: {
        bookingId,
        installmentNumber: nextNumber,
        title: data.title?.trim() || `Installment ${nextNumber}`,
        amount: Math.round(amount * 100) / 100,
        dueDate: new Date(data.dueDate),
        notes: data.notes?.trim() || null,
        status: 'INCOMPLETE',
      },
    });

    // Ensure hasInstallments is true
    if (!booking.hasInstallments) {
      await prisma.booking.update({
        where: { id: bookingId },
        data: { hasInstallments: true },
      });
    }

    await auditLogService.log({
      userId: actorId || null,
      action: 'Create',
      module: 'Bookings',
      recordId: installment.id,
      newValue: installment,
    });

    await rabbitMQService.publish('booking.updated', { bookingId });
    return this.findOne(bookingId);
  }

  /**
   * Update an existing installment.
   */
  async updateInstallment(
    bookingId: string,
    installmentId: string,
    data: { title?: string; amount?: number; dueDate?: string | Date; notes?: string },
    actorId?: string
  ) {
    const installment = await prisma.bookingInstallment.findFirst({
      where: { id: installmentId, bookingId },
    });
    if (!installment) throw new NotFoundException('Installment not found');

    const updateData: any = {};
    if (data.title !== undefined) updateData.title = data.title.trim();
    if (data.amount !== undefined) {
      const amount = Number(data.amount);
      if (isNaN(amount) || amount <= 0) throw new Error('Installment amount must be greater than 0');
      updateData.amount = Math.round(amount * 100) / 100;
    }
    if (data.dueDate !== undefined) updateData.dueDate = new Date(data.dueDate);
    if (data.notes !== undefined) updateData.notes = data.notes.trim() || null;

    const updated = await prisma.bookingInstallment.update({
      where: { id: installmentId },
      data: updateData,
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Update',
      module: 'Bookings',
      recordId: installmentId,
      oldValue: installment,
      newValue: updated,
    });

    await rabbitMQService.publish('booking.updated', { bookingId });
    return this.findOne(bookingId);
  }

  /**
   * Delete an installment from a booking and re-number remaining installments.
   */
  async deleteInstallment(bookingId: string, installmentId: string, actorId?: string) {
    const installment = await prisma.bookingInstallment.findFirst({
      where: { id: installmentId, bookingId },
    });
    if (!installment) throw new NotFoundException('Installment not found');

    await prisma.$transaction(async (tx) => {
      await tx.bookingInstallment.delete({ where: { id: installmentId } });

      const remaining = await tx.bookingInstallment.findMany({
        where: { bookingId },
        orderBy: { installmentNumber: 'asc' },
      });

      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i].installmentNumber !== i + 1) {
          await tx.bookingInstallment.update({
            where: { id: remaining[i].id },
            data: { installmentNumber: i + 1 },
          });
        }
      }
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Archive',
      module: 'Bookings',
      recordId: installmentId,
      oldValue: installment,
    });

    await rabbitMQService.publish('booking.updated', { bookingId });
    return this.findOne(bookingId);
  }

  /**
   * Auto-split booking total or client pending balance across N installments.
   */
  async autoSplitInstallments(
    bookingId: string,
    options: number | { numberOfInstallments: number; splitMode?: 'PENDING' | 'TOTAL' },
    actorId?: string
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { installments: true, transactions: true },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const numberOfInstallments = typeof options === 'number' ? options : options.numberOfInstallments;
    const splitMode = (typeof options === 'object' && options.splitMode) ? options.splitMode : 'PENDING';

    const clientTransactions = (booking.transactions || []).filter(isCustomerTransaction);
    const clientTxSum = clientTransactions.reduce((sum: number, tx: any) => sum + (Number(tx.amount) || 0), 0);
    const paid = clientTransactions.length > 0 ? clientTxSum : (booking.paidAmount || 0);
    const total = booking.totalPrice || 0;
    const pending = Math.max(0, Math.round((total - paid) * 100) / 100);

    const depDate = booking.departureDate ? new Date(booking.departureDate) : new Date(Date.now() + 90 * 86400000);
    const nowMs = Date.now();
    const span = Math.max(86400000 * 7, depDate.getTime() - 14 * 86400000 - nowMs);

    await prisma.$transaction(async (tx) => {
      await tx.bookingInstallment.deleteMany({ where: { bookingId } });

      const newRows = [];

      if (splitMode === 'PENDING' && paid > 0 && pending > 0) {
        // Part 1: Paid Deposit / Received Payment (COMPLETE)
        newRows.push({
          bookingId,
          installmentNumber: 1,
          title: 'Deposit / Received Payment',
          amount: Math.round(paid * 100) / 100,
          dueDate: booking.createdAt ? new Date(booking.createdAt) : new Date(),
          status: 'COMPLETE',
        });

        // Split pending balance into N installments
        const n = Math.max(1, Math.min(12, Number(numberOfInstallments) || 2));
        const eachAmount = Math.round((pending / n) * 100) / 100;
        const finalAmount = Math.round((pending - (eachAmount * (n - 1))) * 100) / 100;
        const step = span / n;

        for (let i = 0; i < n; i++) {
          const dueDate = new Date(nowMs + (i + 1) * step);
          const amt = (i === n - 1) ? finalAmount : eachAmount;
          let title = `Installment ${i + 1}`;
          if (n === 1) {
            title = 'Remaining Balance';
          } else if (i === n - 1) {
            title = 'Final Balance';
          }

          newRows.push({
            bookingId,
            installmentNumber: i + 2,
            title,
            amount: amt,
            dueDate,
            status: 'INCOMPLETE',
          });
        }
      } else {
        // TOTAL mode, or pending is 0, or paid is 0
        const n = Math.max(2, Math.min(12, Number(numberOfInstallments) || 3));
        const eachAmount = Math.round((total / n) * 100) / 100;
        const finalAmount = Math.round((total - (eachAmount * (n - 1))) * 100) / 100;
        const step = span / n;

        let remainingPaid = paid;

        for (let i = 0; i < n; i++) {
          const dueDate = new Date(nowMs + (i + 1) * step);
          const amt = (i === n - 1) ? finalAmount : eachAmount;
          let title = `Installment ${i + 1}`;
          if (i === 0) title = 'Deposit / 1st Installment';
          else if (i === n - 1) title = 'Final Balance';

          let status = 'INCOMPLETE';
          if (remainingPaid >= amt && amt > 0) {
            status = 'COMPLETE';
            remainingPaid -= amt;
          }

          newRows.push({
            bookingId,
            installmentNumber: i + 1,
            title,
            amount: amt,
            dueDate,
            status,
          });
        }
      }

      await tx.bookingInstallment.createMany({ data: newRows });
      await tx.booking.update({
        where: { id: bookingId },
        data: { hasInstallments: true },
      });
    });

    await auditLogService.log({
      userId: actorId || null,
      action: 'Update',
      module: 'Bookings',
      recordId: bookingId,
      newValue: { autoSplit: numberOfInstallments, splitMode, total, paid, pending },
    });

    await rabbitMQService.publish('booking.updated', { bookingId });
    return this.findOne(bookingId);
  }
}

export const bookingsService = new BookingsService();

