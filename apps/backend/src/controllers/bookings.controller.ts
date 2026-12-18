import { Response } from 'express';
import { bookingsService } from '../services/bookings.service';
import { vendorsService } from '../services/vendors.service';
import { asyncHandler } from '../middleware/async.middleware';
import { AuthenticatedRequest } from '../middleware/auth.middleware';
import { minioService } from '../services/minio.service';
import { BookingsPolicy } from '../policies/bookings.policy';

class ForbiddenException extends Error {
  status = 403;
  constructor(message: string) { super(message); this.name = 'ForbiddenException'; }
}

/** Helper: enforce canEdit or throw 403 */
async function requireCanEdit(bookingId: string, user: any): Promise<void> {
  const booking = await bookingsService.findOne(bookingId);
  if (!BookingsPolicy.canEdit(user, booking)) {
    const err = new ForbiddenException('Forbidden: You have view-only access to this booking.');
    throw err;
  }
}

/** Helper: enforce canEditFlights or throw 403 */
async function requireCanEditFlights(bookingId: string, user: any): Promise<void> {
  const booking = await bookingsService.findOne(bookingId);
  if (!BookingsPolicy.canEditFlights(user, booking)) {
    const err = new ForbiddenException('Forbidden: You do not have permission to modify flights on this booking.');
    throw err;
  }
}

/** Helper: enforce canManageInstallments or throw 403 */
async function requireCanManageInstallments(bookingId: string, user: any): Promise<void> {
  const booking = await bookingsService.findOne(bookingId);
  if (!BookingsPolicy.canManageInstallments(user, booking)) {
    const err = new ForbiddenException('Forbidden: Only the assigned agent or an administrator can create, modify, or delete the installment plan.');
    throw err;
  }
}

export const create = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await bookingsService.create(req.user!.id, req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

export const getNextReference = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await bookingsService.getNextReference();
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const findAll = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await bookingsService.findAll(req.user, req.query);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const findOne = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const result = await bookingsService.findOne(id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const updateStatus = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { status } = req.body;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.updateStatus(id, status, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const toggleLock = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  // Only admins can lock/unlock — use canFinalizeMargin-level check
  if (!BookingsPolicy.canLock(req.user)) {
    throw new ForbiddenException('Forbidden: You do not have permission to lock or unlock bookings.');
  }
  const result = await bookingsService.toggleLock(id, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const cancel = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.delete(id, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const finalizeMargin = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { agentId } = req.body;
  if (!BookingsPolicy.canFinalizeMargin(req.user)) {
    throw new ForbiddenException('Forbidden: Only admins can finalize margin.');
  }
  const result = await bookingsService.finalizeMargin(id, agentId);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const updateBookingDetails = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { totalPrice, agentId, departureDate, bookingDate, paidAmount, remainingAmount, leadPassengerName } = req.body;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.updateBookingDetails(
    id,
    { totalPrice, agentId, departureDate, bookingDate, paidAmount, remainingAmount, leadPassengerName },
    req.user!.id
  );
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const addFlightService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEditFlights(id, req.user);
  const result = await bookingsService.addFlightService(id, req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

const isUserAdminOrFlightExecutive = (user?: any) => {
  const roles = user?.roles || [];
  return roles.some((r: any) => {
    const raw = typeof r === 'string' ? r : r?.name || '';
    const clean = raw.toUpperCase().replace(/[\s_-]+/g, '');
    return ['ADMIN', 'SUPERADMIN', 'ROOT', 'ADMINISTRATOR', 'FLIGHTEXECUTIVE'].includes(clean);
  });
};

const isUserAdmin = (user?: any) => {
  const roles = user?.roles || [];
  return roles.some((r: string) => ['ADMIN', 'SUPER_ADMIN', 'Admin', 'Super Admin'].includes(r));
};

export const updateFlightService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, flightServiceId } = req.params;
  await requireCanEditFlights(id, req.user);
  if (!isUserAdminOrFlightExecutive(req.user) && req.body) {
    delete req.body.price;
  }
  const result = await bookingsService.updateFlightService(id, flightServiceId, req.body);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const deleteFlightService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, flightServiceId } = req.params;
  await requireCanEditFlights(id, req.user);
  const result = await bookingsService.deleteFlightService(id, flightServiceId);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const updateFlightsStatus = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEditFlights(id, req.user);
  const result = await bookingsService.updateFlightsStatus(id, req.body, req.user);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const addAccommodationService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.addAccommodationService(id, req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

export const updateAccommodationService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, accommodationId } = req.params;
  await requireCanEdit(id, req.user);
  if (!isUserAdmin(req.user) && req.body) {
    delete req.body.price;
  }
  const result = await bookingsService.updateAccommodationService(id, accommodationId, req.body);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const deleteAccommodationService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, accommodationId } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.deleteAccommodationService(id, accommodationId);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const addTransportService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.addTransportService(id, req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

export const updateTransportService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, transportServiceId } = req.params;
  await requireCanEdit(id, req.user);
  if (!isUserAdmin(req.user) && req.body) {
    delete req.body.price;
  }
  const result = await bookingsService.updateTransportService(id, transportServiceId, req.body);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const deleteTransportService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, transportServiceId } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.deleteTransportService(id, transportServiceId);
  res.status(200).json({
    success: true,
    data: result,
  });
});

// ─── Passenger controllers ────────────────────────────────────────────────────

export const addPassenger = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.addPassenger(id, req.body);
  res.status(201).json({ success: true, data: result });
});

export const updatePassenger = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.updatePassenger(id, passengerId, req.body);
  res.status(200).json({ success: true, data: result });
});

export const deletePassenger = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.deletePassenger(id, passengerId);
  res.status(200).json({ success: true, data: result });
});

/** Public — no auth required */
export const getPassengerForm = asyncHandler(async (req: any, res: Response) => {
  const { token } = req.params;
  const result = await bookingsService.getPassengerByToken(token);
  res.status(200).json({ success: true, data: result });
});

/** Public — no auth required */
export const submitPassengerForm = asyncHandler(async (req: any, res: Response) => {
  const { token } = req.params;
  const result = await bookingsService.submitPassengerForm(token, req.body);
  res.status(200).json({ success: true, data: result });
});

export const sendPassengerLink = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  const result = await bookingsService.sendPassengerLink(id, passengerId);
  res.status(200).json({ success: true, data: result });
});

export const sendTicketOrder = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { customNotes, pdfBase64, pnr, flightIds, gdsText, passengerIds } = req.body;
  const result = await bookingsService.sendTicketOrder(id, { customNotes, pdfBase64, pnr, flightIds, gdsText, passengerIds }, req.user);
  res.status(200).json({ success: true, data: result });
});



/** Public — no auth required */
export const uploadPassengerPassportScan = asyncHandler(async (req: any, res: Response) => {
  const { token, passengerId } = req.params;
  const result = await bookingsService.uploadPassengerPassportScan(token, passengerId, req.file);
  res.status(200).json({ success: true, data: result });
});

/** Public — no auth required */
export const getPassengerPassportScan = asyncHandler(async (req: any, res: Response) => {
  const { token, passengerId } = req.params;
  const { bucket, key } = await bookingsService.getPassengerPassportScan(token, passengerId);
  const stream = await minioService.getObjectStream(bucket, key);
  const stat = await minioService.statObject(bucket, key);
  res.setHeader('Content-Type', stat.metaData['content-type'] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  stream.pipe(res);
});

/** Public — no auth required */
export const deletePassengerPassportScan = asyncHandler(async (req: any, res: Response) => {
  const { token, passengerId } = req.params;
  const result = await bookingsService.deletePassengerPassportScan(token, passengerId);
  res.status(200).json({ success: true, data: result });
});

/** Public — no auth required */
export const addPassengerDocument = asyncHandler(async (req: any, res: Response) => {
  const { token, passengerId } = req.params;
  const { title, description } = req.body;
  const result = await bookingsService.addPassengerDocument(token, passengerId, title, description, req.file);
  res.status(201).json({ success: true, data: result });
});

/** Public — no auth required */
export const getPassengerDocumentFile = asyncHandler(async (req: any, res: Response) => {
  const { token, documentId } = req.params;
  const { bucket, key } = await bookingsService.getPassengerDocumentFile(token, documentId);
  const stream = await minioService.getObjectStream(bucket, key);
  const stat = await minioService.statObject(bucket, key);
  res.setHeader('Content-Type', stat.metaData['content-type'] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  stream.pipe(res);
});

/** Public — no auth required */
export const deletePassengerDocument = asyncHandler(async (req: any, res: Response) => {
  const { token, documentId } = req.params;
  const result = await bookingsService.deletePassengerDocument(token, documentId);
  res.status(200).json({ success: true, data: result });
});

/** Public — no auth required */
export const addPassengerByFormToken = asyncHandler(async (req: any, res: Response) => {
  const { token } = req.params;
  const result = await bookingsService.addPassengerByFormToken(token);
  res.status(201).json({ success: true, data: result });
});

/** Public — no auth required */
export const deletePassengerByFormToken = asyncHandler(async (req: any, res: Response) => {
  const { token, passengerId } = req.params;
  const result = await bookingsService.deletePassengerByFormToken(token, passengerId);
  res.status(200).json({ success: true, data: result });
});

// ─── Admin passport scan (authenticated) ─────────────────────────────────────

export const adminUploadPassportScan = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  const result = await bookingsService.adminUploadPassportScan(id, passengerId, req.file);
  res.status(200).json({ success: true, data: result });
});

export const adminGetPassportScan = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  const { bucket, key } = await bookingsService.adminGetPassportScan(id, passengerId);
  const stream = await minioService.getObjectStream(bucket, key);
  const stat = await minioService.statObject(bucket, key);
  res.setHeader('Content-Type', stat.metaData['content-type'] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  stream.pipe(res);
});

export const adminDeletePassportScan = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  const result = await bookingsService.adminDeletePassportScan(id, passengerId);
  res.status(200).json({ success: true, data: result });
});

// ─── Admin additional documents (authenticated) ───────────────────────────────

export const adminAddPassengerDocument = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, passengerId } = req.params;
  const { title, description } = req.body;
  const result = await bookingsService.adminAddPassengerDocument(id, passengerId, title, description, req.file);
  res.status(201).json({ success: true, data: result });
});

export const adminGetPassengerDocumentFile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, documentId } = req.params;
  const { bucket, key } = await bookingsService.adminGetPassengerDocumentFile(id, documentId);
  const stream = await minioService.getObjectStream(bucket, key);
  const stat = await minioService.statObject(bucket, key);
  res.setHeader('Content-Type', stat.metaData['content-type'] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  stream.pipe(res);
});

export const adminDeletePassengerDocument = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, documentId } = req.params;
  const result = await bookingsService.adminDeletePassengerDocument(id, documentId);
  res.status(200).json({ success: true, data: result });
});

export const deleteVendorPayment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, paymentId } = req.params;
  const result = await vendorsService.deleteBookingVendorPayment(id, paymentId);
  res.status(200).json(result);
});

export const deleteTransaction = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, transactionId } = req.params;
  const result = await bookingsService.deleteTransaction(id, transactionId);
  res.status(200).json({ success: true, data: result });
});

export const addVisaService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.addVisaService(id, req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

export const updateVisaService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, visaServiceId } = req.params;
  await requireCanEdit(id, req.user);
  if (!isUserAdmin(req.user) && req.body) {
    delete req.body.price;
  }
  const result = await bookingsService.updateVisaService(id, visaServiceId, req.body);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const deleteVisaService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, visaServiceId } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.deleteVisaService(id, visaServiceId);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const searchAllPassengers = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const query = (req.query.q as string || '').trim();
  const result = await bookingsService.searchAllPassengers(query);
  res.status(200).json({ success: true, data: result });
});

export const addAdditionalService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.addAdditionalService(id, req.body);
  res.status(201).json({
    success: true,
    data: result,
  });
});

export const updateAdditionalService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, serviceId } = req.params;
  await requireCanEdit(id, req.user);
  if (!isUserAdmin(req.user) && req.body) {
    delete req.body.price;
    delete req.body.servicePrice;
  }
  const result = await bookingsService.updateAdditionalService(id, serviceId, req.body);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const deleteAdditionalService = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, serviceId } = req.params;
  await requireCanEdit(id, req.user);
  const result = await bookingsService.deleteAdditionalService(id, serviceId);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getUniqueHotels = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const query = (req.query.search as string || '').trim();
  const result = await bookingsService.getUniqueHotels(query);
  res.status(200).json({ success: true, data: result });
});

export const getBookedServices = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await bookingsService.getBookedServices(req.user!, req.query);
  res.status(200).json({ success: true, data: result });
});

export const toggleBookedServiceDone = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const result = await bookingsService.toggleBookedServiceDone(id);
  res.status(200).json({ success: true, data: result });
});

export const updateVendorPaymentStatus = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) => 
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators can update vendor payment status' });
    return;
  }
  const result = await bookingsService.updateVendorPaymentStatus(req.body, req.user!.id);
  res.status(200).json({ success: true, data: result });
});

export const triggerMissingDetailsReminders = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { runMissingDetailsCheck } = await import('../cron/missing-details-reminder.cron');
  const result = await runMissingDetailsCheck();
  res.status(200).json({ success: true, message: 'Missing details reminders check completed successfully.', data: result });
});

export const getHotelCancellationAlerts = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await bookingsService.getHotelCancellationAlerts();
  res.status(200).json({ success: true, data: result });
});

export const markHotelBooked = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, accommodationId } = req.params;
  const result = await bookingsService.markHotelBooked(id, accommodationId, req.user?.id);
  res.status(200).json({
    success: true,
    message: 'Hotel marked as booked. Free cancellation deadline removed.',
    data: result,
  });
});

export const getTransferCancellationAlerts = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await bookingsService.getTransferCancellationAlerts();
  res.status(200).json({ success: true, data: result });
});

export const markTransferBooked = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, transportId } = req.params;
  const result = await bookingsService.markTransferBooked(id, transportId, req.user?.id);
  res.status(200).json({
    success: true,
    message: 'Transfer marked as booked. Free cancellation deadline removed.',
    data: result,
  });
});

export const adjustHotelPrice = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can adjust hotel prices' });
    return;
  }
  const { id, accommodationId } = req.params;
  const result = await bookingsService.adjustHotelPrice(id, accommodationId, req.body, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const payAdditionalHotelMargin = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can pay agent margins' });
    return;
  }
  const { id, adjustmentId } = req.params;
  const { notes } = req.body;
  const result = await bookingsService.payAdditionalHotelMargin(id, adjustmentId, req.user!.id, notes);
  res.status(200).json({
    success: true,
    message: 'Additional agent margin payout recorded successfully',
    data: result,
  });
});

export const adjustTransportPrice = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can adjust transport prices' });
    return;
  }
  const { id, transportId } = req.params;
  const result = await bookingsService.adjustTransportPrice(id, transportId, req.body, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const adjustVisaPrice = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can adjust visa prices' });
    return;
  }
  const { id, visaId } = req.params;
  const result = await bookingsService.adjustVisaPrice(id, visaId, req.body, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const adjustAdditionalServicePrice = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can adjust service prices' });
    return;
  }
  const { id, additionalServiceId } = req.params;
  const result = await bookingsService.adjustAdditionalServicePrice(id, additionalServiceId, req.body, req.user!.id);
  res.status(200).json({
    success: true,
    data: result,
  });
});

export const payAdditionalServiceMargin = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can pay agent margins' });
    return;
  }
  const { id, serviceType, adjustmentId } = req.params;
  const { notes } = req.body;
  const result = await bookingsService.payAdditionalServiceMargin(id, serviceType as any, adjustmentId, req.user!.id, notes);
  res.status(200).json({
    success: true,
    message: 'Additional agent margin payout recorded successfully',
    data: result,
  });
});

export const deletePriceAdjustment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER', 'ADMINISTRATOR', 'ROOT'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can remove price adjustments' });
    return;
  }
  const { id, serviceType, adjustmentId } = req.params;
  const result = await bookingsService.deletePriceAdjustment(id, serviceType as any, adjustmentId, req.user!.id);
  res.status(200).json({
    success: true,
    message: 'Price adjustment removed successfully',
    data: result,
  });
});

export const payRefundSurplusMargin = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const isAllowed = req.user!.roles.some((role: string) =>
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'BRANCH_MANAGER'].includes(role.toUpperCase())
  );
  if (!isAllowed) {
    res.status(403).json({ success: false, message: 'Only administrators or managers can pay agent margins' });
    return;
  }
  const { id } = req.params;
  const { amount, notes } = req.body;
  const result = await bookingsService.payRefundSurplusMargin(id, Number(amount), req.user!.id, notes);
  res.status(200).json({
    success: true,
    message: 'Refund surplus agent margin payout recorded successfully',
    data: result,
  });
});

export const toggleInstallmentPlan = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { enabled } = req.body;
  await requireCanManageInstallments(id, req.user);
  const result = await bookingsService.toggleInstallmentPlan(id, Boolean(enabled), req.user!.id);
  res.status(200).json({
    success: true,
    message: enabled ? 'Installment plan enabled successfully' : 'Installment plan disabled successfully',
    data: result,
  });
});

export const createInstallment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  await requireCanManageInstallments(id, req.user);
  const result = await bookingsService.createInstallment(id, req.body, req.user!.id);
  res.status(201).json({
    success: true,
    message: 'Installment created successfully',
    data: result,
  });
});

export const updateInstallment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, installmentId } = req.params;
  await requireCanManageInstallments(id, req.user);
  const result = await bookingsService.updateInstallment(id, installmentId, req.body, req.user!.id);
  res.status(200).json({
    success: true,
    message: 'Installment updated successfully',
    data: result,
  });
});

export const deleteInstallment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, installmentId } = req.params;
  await requireCanManageInstallments(id, req.user);
  const result = await bookingsService.deleteInstallment(id, installmentId, req.user!.id);
  res.status(200).json({
    success: true,
    message: 'Installment deleted successfully',
    data: result,
  });
});

export const autoSplitInstallments = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { numberOfInstallments, splitMode } = req.body;
  await requireCanManageInstallments(id, req.user);
  const result = await bookingsService.autoSplitInstallments(
    id,
    {
      numberOfInstallments: Number(numberOfInstallments) || 3,
      splitMode: splitMode === 'TOTAL' ? 'TOTAL' : 'PENDING',
    },
    req.user!.id
  );
  res.status(200).json({
    success: true,
    message: 'Installment plan generated successfully',
    data: result,
  });
});


