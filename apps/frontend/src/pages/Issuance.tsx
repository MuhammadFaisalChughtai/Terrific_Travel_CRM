import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuthStore } from '../store/auth.store';
import { toast } from 'sonner';
import BookingManager from '../components/BookingManager';
import {
  Plane,
  Building2,
  Layers,
  Clock,
  AlertTriangle,
  Lock,
  Search,
  CheckCircle2,
  Calendar,
  CreditCard,
  UserCheck,
  AlertCircle,
  X,
  Plus,
  RefreshCw,
  FileText,
  Check,
  ChevronRight,
  Filter,
  User as UserIcon,
  Phone,
  Mail,
  Receipt,
  Ticket,
  ShieldCheck,
  Trash2,
  ExternalLink,
  Coins,
} from 'lucide-react';

export interface IssuanceTicket {
  id: string;
  ticketNumber: string;
  type: 'FLIGHT' | 'HOTEL';
  status: 'TO_DO' | 'PENDING' | 'ON_HOLD' | 'ISSUED';
  paymentStatus: string;
  leadGuestName: string;
  guestEmail?: string | null;
  guestPhone?: string | null;
  travelStartDate: string;
  travelEndDate?: string | null;
  totalCost: number;
  currency: string;
  airline?: string | null;
  flightNumbers?: string | null;
  routing?: string | null;
  pnrTicketNumber?: string | null;
  hotelName?: string | null;
  destination?: string | null;
  roomCategory?: string | null;
  boardBasis?: string | null;
  hotelReservationNo?: string | null;
  statusChangedAt: string;
  isLocked: boolean;
  lockedAt?: string | null;
  holdReason?: string | null;
  bookingId?: string | null;
  bookingReference?: string | null;
  serviceId?: string | null;
  createdById?: string | null;
  assignedToId?: string | null;
  isSlaBreached?: boolean;
  elapsedMinutes?: number;
  creatorName?: string;
  assigneeName?: string | null;
  createdAt: string;
  updatedAt?: string;
  vendorId?: string | null;
  vendorName?: string | null;
  reservationNumber?: string | null;
  hotelConfirmationNumber?: string | null;
  bookedPrice?: number | null;
  lastCancellationDate?: string | null;
  otherCurrency?: string | null;
  otherCurrencyAmount?: number | null;
  otherCurrencyType?: string | null;
  conversionRate?: number | null;
}

const COLUMNS = [
  {
    id: 'TO_DO',
    label: 'To Do',
    description: 'New requests waiting for an admin',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    headerBorder: 'border-slate-300',
  },
  {
    id: 'PENDING',
    label: 'Pending',
    description: 'Claimed and currently being processed',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    headerBorder: 'border-sky-400',
  },
  {
    id: 'ON_HOLD',
    label: 'On Hold',
    description: 'Clarification required from agent',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    headerBorder: 'border-amber-400',
  },
  {
    id: 'ISSUED',
    label: 'Issued',
    description: 'Finalized, confirmed & locked',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    headerBorder: 'border-emerald-500',
  },
];

export default function IssuancePage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);

  const [filterType, setFilterType] = useState<'ALL' | 'FLIGHT' | 'HOTEL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [draggedTicketId, setDraggedTicketId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<string | null>(null);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [pendingIssueTicket, setPendingIssueTicket] = useState<IssuanceTicket | null>(null);
  const [confirmationCode, setConfirmationCode] = useState('');
  // Hotel issuance finalize fields
  const [hotelReservationNumber, setHotelReservationNumber] = useState('');
  const [hotelConfirmationNumber, setHotelConfirmationNumber] = useState('');
  const [hotelVendorId, setHotelVendorId] = useState('');
  const [hotelBookedPrice, setHotelBookedPrice] = useState('');
  const [hotelCurrency, setHotelCurrency] = useState('GBP');
  const [hotelOtherCurrencyType, setHotelOtherCurrencyType] = useState('SAR');
  const [hotelOtherCurrencyAmount, setHotelOtherCurrencyAmount] = useState('');
  const [hotelConversionRate, setHotelConversionRate] = useState('');
  const [hotelLastCancellationDate, setHotelLastCancellationDate] = useState('');

  const [pendingHoldTicket, setPendingHoldTicket] = useState<IssuanceTicket | null>(null);
  const [holdReasonText, setHoldReasonText] = useState('');
  const [viewTicket, setViewTicket] = useState<IssuanceTicket | null>(null);

  const navigate = useNavigate();
  const [selectedBookingForManager, setSelectedBookingForManager] = useState<{
    id: string;
    reference?: string;
  } | null>(null);
  const [isLoadingBooking, setIsLoadingBooking] = useState(false);

  const handleOpenBooking = async (ticket: { bookingId?: string | null; bookingReference?: string | null }) => {
    const bId = ticket.bookingId?.trim();
    const bRef = ticket.bookingReference?.trim();

    if (bId) {
      setViewTicket(null);
      setSelectedBookingForManager({ id: bId, reference: bRef });
      return;
    }

    if (bRef) {
      setIsLoadingBooking(true);
      try {
        const res = await apiClient.get(`/bookings?bookingReference=${encodeURIComponent(bRef)}&limit=1`);
        const items = res.data?.data?.items || res.data?.items || res.data?.data || [];
        const found = items.find((b: any) => b.bookingReference?.toLowerCase() === bRef.toLowerCase()) || items[0];
        if (found?.id) {
          setViewTicket(null);
          setSelectedBookingForManager({ id: found.id, reference: found.bookingReference });
          return;
        }
      } catch (err) {
        console.error('Failed to lookup booking by reference:', err);
      } finally {
        setIsLoadingBooking(false);
      }

      // Fallback: navigate directly to /bookings?ref=...
      navigate(`/bookings?ref=${encodeURIComponent(bRef)}`);
      return;
    }

    toast.error('No booking reference is associated with this issuance item.');
  };

  // New Request Form State
  const [newType, setNewType] = useState<'FLIGHT' | 'HOTEL'>('FLIGHT');
  const [newLeadGuest, setNewLeadGuest] = useState('');
  const [newGuestEmail, setNewGuestEmail] = useState('');
  const [newGuestPhone, setNewGuestPhone] = useState('');
  const [newTravelStart, setNewTravelStart] = useState('');
  const [newTravelEnd, setNewTravelEnd] = useState('');
  const [newTotalCost, setNewTotalCost] = useState('');
  const [newCurrency, setNewCurrency] = useState('GBP');
  const [newBookingRef, setNewBookingRef] = useState('');
  // Flight fields
  const [newAirline, setNewAirline] = useState('');
  const [newFlightNumbers, setNewFlightNumbers] = useState('');
  const [newRouting, setNewRouting] = useState('');
  // Hotel fields
  const [newHotelName, setNewHotelName] = useState('');
  const [newDestination, setNewDestination] = useState('');
  const [newRoomCategory, setNewRoomCategory] = useState('');
  const [newBoardBasis, setNewBoardBasis] = useState('RO');

  // Strict Role Check: ONLY System Admins can move cards (Flight Executives can only move FLIGHT cards)
  const isSystemAdmin = useMemo(() => {
    if (!user || !user.roles) return false;
    return user.roles.some((r) => {
      const up = r.toUpperCase().replace(/[\s_-]+/g, '');
      return up === 'ADMIN' || up === 'SUPERADMIN';
    });
  }, [user]);

  const isFlightExecutive = useMemo(() => {
    if (!user || !user.roles) return false;
    return user.roles.some((r) => {
      const up = r.toUpperCase().replace(/[\s_-]+/g, '');
      return up === 'FLIGHTEXECUTIVE';
    });
  }, [user]);

  // Fetch Vendors for Hotel Supplier Selection
  const { data: vendorsData, isLoading: isLoadingVendors } = useQuery<any>({
    queryKey: ['vendors-list-issuance'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors?limit=1000');
      const d = res.data?.data;
      if (d && Array.isArray(d.items)) return d.items;
      if (Array.isArray(d)) return d;
      if (res.data && Array.isArray(res.data.items)) return res.data.items;
      if (Array.isArray(res.data)) return res.data;
      return [];
    },
  });

  const vendors: any[] = useMemo(() => {
    return Array.isArray(vendorsData) ? vendorsData : [];
  }, [vendorsData]);

  // Separate hotel/accommodation vendors from other suppliers
  const hotelVendors = useMemo(() => {
    return vendors
      .filter((v: any) => {
        const t = (v.vendorType || '').toLowerCase().trim();
        return t === 'accommodation' || t === 'hotel' || t.includes('hotel') || t.includes('accommodat');
      })
      .sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
  }, [vendors]);

  const otherVendors = useMemo(() => {
    return vendors
      .filter((v: any) => {
        const t = (v.vendorType || '').toLowerCase().trim();
        return !(t === 'accommodation' || t === 'hotel' || t.includes('hotel') || t.includes('accommodat'));
      })
      .sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
  }, [vendors]);

  // Fetch Tickets
  const { data: tickets = [], isLoading, refetch } = useQuery<IssuanceTicket[]>({
    queryKey: ['issuance-tickets', filterType],
    queryFn: async () => {
      const res = await apiClient.get(`/issuance/tickets?type=${filterType}`);
      return res.data?.data || [];
    },
    refetchInterval: 20000,
  });

  // Status update mutation
  const statusMutation = useMutation({
    mutationFn: async (payload: {
      ticketId: string;
      newStatus: string;
      outputConfirmation?: string;
      holdReason?: string;
      vendorId?: string;
      reservationNumber?: string;
      confirmationNumber?: string;
      bookedPrice?: number;
      currency?: string;
      otherCurrencyType?: string;
      otherCurrencyAmount?: number;
      conversionRate?: number;
      lastCancellationDate?: string | null;
    }) => {
      const res = await apiClient.patch(`/issuance/tickets/${payload.ticketId}/status`, {
        newStatus: payload.newStatus,
        outputConfirmation: payload.outputConfirmation,
        holdReason: payload.holdReason,
        vendorId: payload.vendorId,
        reservationNumber: payload.reservationNumber,
        confirmationNumber: payload.confirmationNumber,
        bookedPrice: payload.bookedPrice,
        currency: payload.currency,
        otherCurrencyType: payload.otherCurrencyType,
        otherCurrencyAmount: payload.otherCurrencyAmount,
        conversionRate: payload.conversionRate,
        lastCancellationDate: payload.lastCancellationDate,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issuance-tickets'] });
      queryClient.invalidateQueries({ queryKey: ['booking'] });
      toast.success('Ticket status updated successfully');
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || err.message || 'Failed to update ticket status';
      toast.error(msg);
    },
  });

  // Create ticket mutation
  const createMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await apiClient.post('/issuance/tickets', payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issuance-tickets'] });
      toast.success('Issuance request created successfully');
      setShowCreateModal(false);
      resetNewForm();
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || err.message || 'Failed to create issuance request';
      toast.error(msg);
    },
  });

  // Delete ticket mutation
  const deleteMutation = useMutation({
    mutationFn: async (ticketId: string) => {
      const res = await apiClient.delete(`/issuance/tickets/${ticketId}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issuance-tickets'] });
      toast.success('Issuance request removed from the board');
      setViewTicket(null);
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to remove issuance request';
      toast.error(msg);
    },
  });

  const resetNewForm = () => {
    setNewLeadGuest('');
    setNewGuestEmail('');
    setNewGuestPhone('');
    setNewTravelStart('');
    setNewTravelEnd('');
    setNewTotalCost('');
    setNewBookingRef('');
    setNewAirline('');
    setNewFlightNumbers('');
    setNewRouting('');
    setNewHotelName('');
    setNewDestination('');
    setNewRoomCategory('');
    setNewBoardBasis('RO');
  };

  // Drag & Drop Handlers - Restricted to System Admin and Flight Executives (FLIGHT cards only)
  const canMoveTicket = (ticket: any) => {
    if (isSystemAdmin) return true;
    if (isFlightExecutive && ticket?.type === 'FLIGHT') return true;
    return false;
  };

  const handleDragStart = (e: React.DragEvent, ticketId: string) => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) return;

    if (!canMoveTicket(ticket)) {
      e.preventDefault();
      if (isFlightExecutive && ticket.type === 'HOTEL') {
        toast.error('Permission Denied: Flight Executives are only permitted to move Flight cards. Hotel cards must be processed by Operations or Admins.');
      } else {
        toast.error('Permission Denied: Only System Administrators and Flight Executives can move cards on the Issuance Board.');
      }
      return;
    }
    e.dataTransfer.setData('text/plain', ticketId);
    setDraggedTicketId(ticketId);
  };

  const handleDragOver = (e: React.DragEvent, columnId: string) => {
    if (!isSystemAdmin && !isFlightExecutive) return;
    e.preventDefault();
    if (dragOverColumn !== columnId) {
      setDragOverColumn(columnId);
    }
  };

  const handleDragLeave = () => {
    setDragOverColumn(null);
  };

  const handleDrop = (e: React.DragEvent, targetStatus: string) => {
    e.preventDefault();
    setDragOverColumn(null);
    const ticketId = e.dataTransfer.getData('text/plain') || draggedTicketId;
    setDraggedTicketId(null);

    if (!ticketId) return;

    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket || ticket.status === targetStatus) return;

    // Strict Rule: ONLY System Admin or Flight Executive (for FLIGHT cards only) can move cards
    if (!canMoveTicket(ticket)) {
      if (isFlightExecutive && ticket.type === 'HOTEL') {
        toast.error('Permission Denied: Flight Executives cannot move Hotel cards.');
      } else {
        toast.error('Permission Denied: You do not have permission to move cards on the Issuance Board.');
      }
      return;
    }

    // Rule: Intercept drop onto ISSUED to capture reservation/confirmation/vendor/cost
    if (targetStatus === 'ISSUED') {
      openIssueModal(ticket);
      return;
    }

    // Rule: Intercept drop onto ON_HOLD to capture reason
    if (targetStatus === 'ON_HOLD') {
      setPendingHoldTicket(ticket);
      setHoldReasonText('');
      return;
    }

    // Standard transition
    statusMutation.mutate({ ticketId: ticket.id, newStatus: targetStatus });
  };

  const openIssueModal = (ticket: IssuanceTicket) => {
    setPendingIssueTicket(ticket);
    if (ticket.type === 'HOTEL') {
      setHotelReservationNumber(ticket.reservationNumber || ticket.hotelReservationNo || '');
      setHotelConfirmationNumber(ticket.hotelConfirmationNumber || '');
      setHotelCurrency(ticket.currency || 'GBP');
      setHotelOtherCurrencyType(ticket.otherCurrencyType || ticket.otherCurrency || 'SAR');
      setHotelOtherCurrencyAmount(
        ticket.otherCurrencyAmount !== undefined && ticket.otherCurrencyAmount !== null
          ? String(ticket.otherCurrencyAmount)
          : ''
      );
      setHotelConversionRate(
        ticket.conversionRate !== undefined && ticket.conversionRate !== null
          ? String(ticket.conversionRate)
          : ''
      );

      let matchedVendorId = ticket.vendorId || '';
      if (!matchedVendorId && ticket.vendorName && vendors.length > 0) {
        const found = vendors.find(
          (v: any) => v.name?.toLowerCase().trim() === ticket.vendorName?.toLowerCase().trim()
        );
        if (found) matchedVendorId = found.id;
      }
      setHotelVendorId(matchedVendorId);

      setHotelBookedPrice(
        ticket.bookedPrice !== undefined && ticket.bookedPrice !== null
          ? String(ticket.bookedPrice)
          : ticket.totalCost
          ? String(ticket.totalCost)
          : ''
      );

      if (ticket.lastCancellationDate) {
        try {
          const d = new Date(ticket.lastCancellationDate);
          if (!isNaN(d.getTime())) {
            setHotelLastCancellationDate(d.toISOString().split('T')[0]);
          } else {
            setHotelLastCancellationDate('');
          }
        } catch {
          setHotelLastCancellationDate('');
        }
      } else {
        setHotelLastCancellationDate('');
      }
    } else {
      setConfirmationCode(ticket.pnrTicketNumber || '');
    }
  };

  const handleOtherCurrencyAmountChange = (val: string) => {
    setHotelOtherCurrencyAmount(val);
    const rate = Number(hotelConversionRate);
    if (val && !isNaN(Number(val)) && rate > 0 && hotelCurrency === 'GBP') {
      setHotelBookedPrice((Number(val) / rate).toFixed(2));
    }
  };

  const handleConversionRateChange = (val: string) => {
    setHotelConversionRate(val);
    const rate = Number(val);
    if (val && !isNaN(rate) && rate > 0 && hotelOtherCurrencyAmount && hotelCurrency === 'GBP') {
      setHotelBookedPrice((Number(hotelOtherCurrencyAmount) / rate).toFixed(2));
    }
  };

  const handleBookedPriceChange = (val: string) => {
    setHotelBookedPrice(val);
    const rate = Number(hotelConversionRate);
    if (val && !isNaN(Number(val)) && rate > 0 && hotelCurrency === 'GBP') {
      setHotelOtherCurrencyAmount((Number(val) * rate).toFixed(2));
    }
  };

  // Auto-link vendor by name if vendors load after modal is already opened
  useEffect(() => {
    if (
      pendingIssueTicket &&
      pendingIssueTicket.type === 'HOTEL' &&
      !hotelVendorId &&
      pendingIssueTicket.vendorName &&
      vendors.length > 0
    ) {
      const found = vendors.find(
        (v: any) => v.name?.toLowerCase().trim() === pendingIssueTicket.vendorName?.toLowerCase().trim()
      );
      if (found) {
        setHotelVendorId(found.id);
      }
    }
  }, [pendingIssueTicket, hotelVendorId, vendors]);

  const submitIssueConfirmation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingIssueTicket) return;

    if (pendingIssueTicket.type === 'HOTEL') {
      const resNum = hotelReservationNumber.trim();
      const confNum = hotelConfirmationNumber.trim();
      if (!resNum && !confNum) {
        toast.error('Please enter at least a Hotel Reservation Number.');
        return;
      }

      statusMutation.mutate({
        ticketId: pendingIssueTicket.id,
        newStatus: 'ISSUED',
        outputConfirmation: resNum || confNum,
        reservationNumber: resNum || undefined,
        confirmationNumber: confNum || undefined,
        vendorId: hotelVendorId || undefined,
        bookedPrice: hotelBookedPrice !== '' && !isNaN(Number(hotelBookedPrice)) ? Number(hotelBookedPrice) : undefined,
        currency: hotelCurrency || undefined,
        otherCurrencyType: hotelOtherCurrencyType || undefined,
        otherCurrencyAmount:
          hotelOtherCurrencyAmount !== '' && !isNaN(Number(hotelOtherCurrencyAmount))
            ? Number(hotelOtherCurrencyAmount)
            : undefined,
        conversionRate:
          hotelConversionRate !== '' && !isNaN(Number(hotelConversionRate))
            ? Number(hotelConversionRate)
            : undefined,
        lastCancellationDate: hotelLastCancellationDate ? hotelLastCancellationDate : null,
      });
      setPendingIssueTicket(null);
    } else {
      if (!confirmationCode.trim()) {
        toast.error('Please enter the Airline PNR / Ticket Number.');
        return;
      }
      statusMutation.mutate({
        ticketId: pendingIssueTicket.id,
        newStatus: 'ISSUED',
        outputConfirmation: confirmationCode.trim(),
      });
      setPendingIssueTicket(null);
      setConfirmationCode('');
    }
  };

  const submitHoldReason = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingHoldTicket || !holdReasonText.trim()) return;

    statusMutation.mutate({
      ticketId: pendingHoldTicket.id,
      newStatus: 'ON_HOLD',
      holdReason: holdReasonText.trim(),
    });
    setPendingHoldTicket(null);
    setHoldReasonText('');
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadGuest.trim() || !newTravelStart) {
      toast.error('Please enter the guest name and travel start date.');
      return;
    }

    createMutation.mutate({
      type: newType,
      leadGuestName: newLeadGuest.trim(),
      guestEmail: newGuestEmail.trim() || undefined,
      guestPhone: newGuestPhone.trim() || undefined,
      travelStartDate: newTravelStart,
      travelEndDate: newTravelEnd || undefined,
      totalCost: Number(newTotalCost) || 0,
      currency: newCurrency,
      bookingReference: newBookingRef.trim() || undefined,
      airline: newType === 'FLIGHT' ? newAirline.trim() : undefined,
      flightNumbers: newType === 'FLIGHT' ? newFlightNumbers.trim() : undefined,
      routing: newType === 'FLIGHT' ? newRouting.trim() : undefined,
      hotelName: newType === 'HOTEL' ? newHotelName.trim() : undefined,
      destination: newType === 'HOTEL' ? newDestination.trim() : undefined,
      roomCategory: newType === 'HOTEL' ? newRoomCategory.trim() : undefined,
      boardBasis: newType === 'HOTEL' ? newBoardBasis : undefined,
    });
  };

  // Filter & Search
  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        t.ticketNumber?.toLowerCase().includes(q) ||
        t.leadGuestName?.toLowerCase().includes(q) ||
        t.airline?.toLowerCase().includes(q) ||
        t.flightNumbers?.toLowerCase().includes(q) ||
        t.hotelName?.toLowerCase().includes(q) ||
        t.bookingReference?.toLowerCase().includes(q) ||
        t.pnrTicketNumber?.toLowerCase().includes(q) ||
        t.hotelReservationNo?.toLowerCase().includes(q)
      );
    });
  }, [tickets, searchQuery]);

  return (
    <div className="space-y-5 pb-12">
      {/* TOP HEADER & STATS */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-card border border-border p-5 rounded-2xl shadow-xs">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
              <Ticket className="w-6 h-6 text-primary" />
              <span>Issuance Board</span>
            </h1>
            {isSystemAdmin ? (
              <span className="text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5 rounded-full flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                System Admin Desk
              </span>
            ) : (
              <span className="text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 px-2.5 py-0.5 rounded-full flex items-center gap-1.5">
                <Lock className="w-3 h-3 text-amber-600" />
                View Only (Only System Admin can move cards)
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Unified operations queue for Flights &amp; Hotels. 2-hour SLA tracking with automated status pings and lock controls.
          </p>
        </div>

        {/* CONTROLS */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Top-Level Type Filter Toggles */}
          <div className="flex items-center p-1 bg-secondary rounded-xl border border-border">
            <button
              onClick={() => setFilterType('ALL')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                filterType === 'ALL'
                  ? 'bg-card text-foreground shadow-xs font-bold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-muted-foreground" />
              All
            </button>
            <button
              onClick={() => setFilterType('FLIGHT')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                filterType === 'FLIGHT'
                  ? 'bg-sky-600 text-white shadow-xs font-bold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Plane className="w-3.5 h-3.5" />
              Flights
            </button>
            <button
              onClick={() => setFilterType('HOTEL')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                filterType === 'HOTEL'
                  ? 'bg-emerald-600 text-white shadow-xs font-bold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Hotels
            </button>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search reference, guest, airline, PNR..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-3 py-1.5 text-xs bg-background border border-border rounded-xl focus:outline-none focus:ring-1 focus:ring-primary w-64 text-foreground placeholder:text-muted-foreground"
            />
          </div>

          {/* Refresh button */}
          <button
            onClick={() => refetch()}
            disabled={isLoading}
            className="p-2 rounded-xl border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            title="Refresh Board"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          {/* New Request Button */}
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-primary text-primary-foreground text-xs font-bold rounded-xl shadow-xs hover:bg-primary/90 transition-all"
          >
            <Plus className="w-4 h-4" />
            New Request
          </button>
        </div>
      </div>

      {/* KANBAN BOARD */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 min-h-[640px] items-start">
        {COLUMNS.map((column) => {
          const colTickets = filteredTickets.filter((t) => {
            if (t.status !== column.id) return false;
            if (column.id === 'ISSUED' && !searchQuery.trim()) {
              const issuedTime = new Date(t.statusChangedAt || t.lockedAt || t.updatedAt || t.createdAt).getTime();
              const threeDaysAgoTime = Date.now() - 3 * 24 * 60 * 60 * 1000;
              return issuedTime >= threeDaysAgoTime;
            }
            return true;
          });
          const isDragTarget = dragOverColumn === column.id;

          return (
            <div
              key={column.id}
              onDragOver={(e) => handleDragOver(e, column.id)}
              onDragLeave={handleDragLeave}
              onDrop={(e) => handleDrop(e, column.id)}
              className={`flex flex-col h-full rounded-2xl border transition-all duration-150 p-3.5 bg-card/60 backdrop-blur-xs ${
                isDragTarget
                  ? 'border-primary ring-2 ring-primary/20 bg-primary/5'
                  : 'border-border'
              }`}
            >
              {/* Column Header */}
              <div
                className={`flex items-center justify-between pb-3 mb-3 border-b-2 ${column.headerBorder}`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                      {column.id === 'ISSUED' && filterType === 'HOTEL'
                        ? 'Confirmed (Last 3 Days)'
                        : column.id === 'ISSUED'
                          ? 'Issued (Last 3 Days)'
                          : column.id === 'TO_DO' && filterType === 'HOTEL'
                          ? 'To Confirm'
                          : column.label}
                    </span>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${column.badgeClass}`}
                    >
                      {colTickets.length}
                    </span>
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-0.5">
                    {column.id === 'ISSUED' && filterType === 'HOTEL'
                      ? 'Hotel reservations confirmed within the last 3 days'
                      : column.id === 'ISSUED'
                        ? 'Tickets issued within the last 3 days'
                        : column.description}
                  </p>
                </div>
              </div>

              {/* Cards Container */}
              <div className="flex-1 space-y-2 min-h-[450px]">
                {colTickets.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-44 border border-dashed border-border rounded-xl text-center p-3">
                    <FileText className="w-6 h-6 text-muted-foreground/40 mb-1.5" />
                    <p className="text-xs text-muted-foreground font-medium">
                      No {filterType === 'HOTEL' ? 'hotel reservations' : filterType === 'FLIGHT' ? 'flight tickets' : 'requests'} in this column
                    </p>
                    <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                      {isSystemAdmin ? 'Drag cards here to update status' : 'Only System Admins can move cards'}
                    </p>
                  </div>
                ) : (
                    colTickets.map((ticket) => {
                    const isFlight = ticket.type === 'FLIGHT';
                    const canMoveThis = isSystemAdmin || (isFlightExecutive && isFlight);
                    return (
                      <div
                        key={ticket.id}
                        draggable={canMoveThis}
                        onDragStart={(e) => handleDragStart(e, ticket.id)}
                        onClick={() => setViewTicket(ticket)}
                        className={`group relative bg-card rounded-xl p-2.5 border border-border transition-all duration-150 select-none hover:shadow-xs hover:border-border/80 ${
                          canMoveThis ? 'cursor-grab active:cursor-grabbing hover:shadow-md' : 'cursor-pointer hover:border-primary/50'
                        }`}
                      >
                        {/* Type Badge & Actions */}
                        <div className="flex items-center justify-between mb-1.5">
                          <div className="flex items-center gap-1.5">
                            {isFlight ? (
                              <span className="flex items-center gap-1 text-[9.5px] font-bold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 px-1.5 py-0.5 rounded">
                                <Plane className="w-2.5 h-2.5 text-sky-600 dark:text-sky-400" />
                                Flight
                              </span>
                            ) : (
                              <span className="flex items-center gap-1 text-[9.5px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-1.5 py-0.5 rounded">
                                <Building2 className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                                Hotel
                              </span>
                            )}
                            <span className="text-[9.5px] font-mono text-muted-foreground font-semibold">
                              {ticket.ticketNumber}
                            </span>
                          </div>

                          {/* Quick Actions & Status */}
                          <div className="flex items-center gap-1">
                            {ticket.isLocked && (
                              <span className="flex items-center gap-0.5 text-[9px] font-medium bg-secondary text-muted-foreground px-1.5 py-0.5 rounded border border-border">
                                <Lock className="w-2.5 h-2.5 text-muted-foreground" />
                                Locked
                              </span>
                            )}
                            {canMoveThis && ticket.status !== 'ISSUED' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openIssueModal(ticket);
                                }}
                                className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 opacity-70 hover:opacity-100 transition-all cursor-pointer"
                                title={ticket.type === 'HOTEL' ? 'Confirm & Finalize Reservation' : 'Issue Ticket'}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (
                                  window.confirm(
                                    `Are you sure you want to remove issuance request ${ticket.ticketNumber} (${ticket.leadGuestName}) from the board?`
                                  )
                                ) {
                                  deleteMutation.mutate(ticket.id);
                                }
                              }}
                              disabled={deleteMutation.isPending}
                              className="p-1 rounded text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 opacity-40 group-hover:opacity-100 transition-all cursor-pointer"
                              title="Remove from board"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Lead Guest */}
                        <div className="font-bold text-xs text-foreground tracking-tight line-clamp-1 mb-0.5">
                          {ticket.leadGuestName}
                        </div>

                        {/* Booking Link & Payment Status */}
                        {ticket.bookingReference && (
                          <div className="text-[9.5px] font-semibold mb-1.5 flex items-center justify-between">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenBooking(ticket);
                              }}
                              className="inline-flex items-center gap-1 text-primary hover:text-primary-hover font-bold hover:underline cursor-pointer group/bk"
                              title={`Open Booking ${ticket.bookingReference}`}
                            >
                              <span>Booking: {ticket.bookingReference}</span>
                              <ExternalLink className="w-2.5 h-2.5 opacity-70 group-hover/bk:opacity-100 transition-opacity" />
                            </button>
                            {ticket.paymentStatus && (
                              <span className={`text-[8.5px] uppercase font-bold px-1.5 py-0.2 rounded border ${
                                ticket.paymentStatus === 'PAID'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800'
                                  : 'bg-secondary text-muted-foreground border-border'
                              }`}>
                                {ticket.paymentStatus}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Compact Service Details */}
                        {isFlight ? (
                          <div className="text-[11px] bg-secondary/40 rounded-lg p-2 border border-border/40 space-y-0.5">
                            <div className="flex items-center justify-between font-semibold text-foreground">
                              <span>{ticket.airline || 'Airline'}</span>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {ticket.flightNumbers || '—'}
                              </span>
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              Route: <strong className="text-foreground">{ticket.routing || 'N/A'}</strong>
                            </div>
                            {ticket.pnrTicketNumber && (
                              <div className="text-[10px] font-bold text-sky-600 dark:text-sky-400 pt-0.5 border-t border-border/50 flex items-center justify-between">
                                <span>PNR/Ticket:</span>
                                <span className="font-mono">{ticket.pnrTicketNumber}</span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] bg-secondary/40 rounded-lg p-2 border border-border/40 space-y-0.5">
                            <div className="font-semibold text-foreground truncate">
                              {ticket.hotelName || 'Hotel'}
                            </div>
                            <div className="text-[10px] text-muted-foreground flex items-center justify-between">
                              <span className="truncate max-w-[120px]">{ticket.destination || 'Destination'}</span>
                              <span>
                                {ticket.roomCategory || 'Standard'} ({ticket.boardBasis || 'RO'})
                              </span>
                            </div>
                            {ticket.vendorName && (
                              <div className="text-[10px] text-muted-foreground truncate">
                                <span className="font-medium text-foreground">Vendor:</span> {ticket.vendorName}
                              </div>
                            )}
                            {(ticket.hotelReservationNo || ticket.reservationNumber || ticket.hotelConfirmationNumber) && (
                              <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 pt-0.5 border-t border-border/50 flex flex-col gap-0.5">
                                {(ticket.reservationNumber || ticket.hotelReservationNo) && (
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground font-medium">Res No:</span>
                                    <span className="font-mono text-[9.5px] truncate max-w-[140px]">
                                      {ticket.reservationNumber || ticket.hotelReservationNo}
                                    </span>
                                  </div>
                                )}
                                {ticket.hotelConfirmationNumber && (
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground font-medium">Conf:</span>
                                    <span className="font-mono text-[9.5px] truncate max-w-[140px]">
                                      {ticket.hotelConfirmationNumber}
                                    </span>
                                  </div>
                                )}
                                {ticket.lastCancellationDate && (
                                  <div className="flex items-center justify-between text-[9.5px] text-amber-600 dark:text-amber-400">
                                    <span className="text-muted-foreground font-medium">Free Cancel:</span>
                                    <span className="font-semibold">
                                      {new Date(ticket.lastCancellationDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* On-Hold Clarification Notice */}
                        {ticket.status === 'ON_HOLD' && ticket.holdReason && (
                          <div className="mt-1.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 p-1.5 rounded-lg text-[10px] flex items-start gap-1">
                            <AlertCircle className="w-3 h-3 text-amber-600 shrink-0 mt-0.5" />
                            <div className="line-clamp-2">
                              <strong>Clarification:</strong> {ticket.holdReason}
                            </div>
                          </div>
                        )}

                        {/* Footer Details: Date, Cost */}
                        <div className="mt-2 pt-1.5 border-t border-border flex items-center justify-between text-[10px] text-muted-foreground">
                          <div className="flex items-center gap-1">
                            <Calendar className={`w-3 h-3 ${ticket.type === 'HOTEL' ? 'text-emerald-600 dark:text-emerald-400' : 'text-sky-600 dark:text-sky-400'}`} />
                            {ticket.type === 'HOTEL' ? (
                              <span className="font-medium text-foreground">
                                {new Date(ticket.travelStartDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                                {ticket.travelEndDate ? ` – ${new Date(ticket.travelEndDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}` : ''}
                              </span>
                            ) : (
                              <span>{new Date(ticket.travelStartDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                            )}
                          </div>
                          <div className="text-right">
                            {ticket.type === 'HOTEL' ? (
                              <>
                                {ticket.bookedPrice !== undefined && ticket.bookedPrice !== null && (
                                  <div className="font-bold text-emerald-600 dark:text-emerald-400 text-[10.5px]">
                                    Cost: {ticket.currency} {Number(ticket.bookedPrice).toFixed(2)}
                                  </div>
                                )}
                                <div className="text-[9px] text-muted-foreground">
                                  Quoted: {ticket.currency} {Number(ticket.totalCost).toFixed(2)}
                                </div>
                              </>
                            ) : (
                              <div className="font-bold text-foreground text-[11px]">
                                {ticket.currency} {Number(ticket.totalCost).toFixed(2)}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Sub-footer: Agent details */}
                        <div className="mt-1 flex items-center justify-between text-[9px] text-muted-foreground">
                          <span>By: {ticket.creatorName || 'Agent'}</span>
                          {ticket.assigneeName ? (
                            <span className="flex items-center gap-1 text-primary font-medium">
                              <UserCheck className="w-2.5 h-2.5" />
                              {ticket.assigneeName}
                            </span>
                          ) : (
                            <span className="italic">Unassigned</span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* MANDATORY VALIDATION MODAL FOR MOVING TO "ISSUED" */}
      {pendingIssueTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card rounded-2xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-border">
            <div className="flex items-center justify-between pb-3.5 border-b border-border">
              <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                {pendingIssueTicket.type === 'FLIGHT'
                  ? 'Finalize & Issue Flight Ticket'
                  : 'Finalize & Confirm Hotel Reservation'}
              </h3>
              <button
                onClick={() => setPendingIssueTicket(null)}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-secondary transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={submitIssueConfirmation} className="mt-4 space-y-4">
              {/* Summary Card */}
              <div className="bg-slate-50 dark:bg-slate-900/60 p-3.5 rounded-xl border border-border text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-foreground">
                    <UserIcon className="w-3.5 h-3.5 text-primary" />
                    <span>{pendingIssueTicket.leadGuestName}</span>
                  </div>
                  <span className="font-mono text-[11px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700">
                    {pendingIssueTicket.ticketNumber}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/60 text-muted-foreground">
                  <div className="flex items-center gap-1">
                    <span className="text-[11px]">Booking:</span>
                    {pendingIssueTicket.bookingReference ? (
                      <button
                        type="button"
                        onClick={() => handleOpenBooking(pendingIssueTicket)}
                        className="inline-flex items-center gap-1 font-bold text-primary hover:text-primary-hover hover:underline cursor-pointer"
                        title={`Open Booking ${pendingIssueTicket.bookingReference}`}
                      >
                        <span>{pendingIssueTicket.bookingReference}</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </button>
                    ) : (
                      <span className="font-semibold text-foreground">N/A</span>
                    )}
                  </div>
                  <div className="text-[11px]">
                    Quoted to Client: <strong className="text-foreground">{pendingIssueTicket.currency} {Number(pendingIssueTicket.totalCost).toFixed(2)}</strong>
                  </div>
                </div>

                <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 pt-0.5">
                  {pendingIssueTicket.type === 'FLIGHT' ? (
                    <>
                      <Plane className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      <span className="truncate">{pendingIssueTicket.airline || ''} ({pendingIssueTicket.flightNumbers || ''}) • {pendingIssueTicket.routing || ''}</span>
                    </>
                  ) : (
                    <>
                      <Building2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate font-medium text-foreground">{pendingIssueTicket.hotelName || 'Hotel'}</span>
                      {pendingIssueTicket.destination && <span className="text-muted-foreground">({pendingIssueTicket.destination})</span>}
                    </>
                  )}
                </div>
              </div>

              {pendingIssueTicket.type === 'HOTEL' ? (
                <div className="space-y-3.5">
                  {/* Reservation & Confirmation Numbers */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground mb-1">
                        Hotel Reservation No. *
                      </label>
                      <input
                        type="text"
                        autoFocus
                        required
                        placeholder="e.g. HTL-RES-10492"
                        value={hotelReservationNumber}
                        onChange={(e) => setHotelReservationNumber(e.target.value)}
                        className="w-full text-xs font-semibold py-2 px-3 bg-background border border-border rounded-xl uppercase placeholder:normal-case text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                      />
                      <span className="text-[10px] text-muted-foreground mt-0.5 block truncate">Supplier / internal reservation ID</span>
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground mb-1">
                        Confirmation Number <span className="font-normal text-muted-foreground lowercase">(optional)</span>
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. CNF-892341 (optional)"
                        value={hotelConfirmationNumber}
                        onChange={(e) => setHotelConfirmationNumber(e.target.value)}
                        className="w-full text-xs font-semibold py-2 px-3 bg-background border border-border rounded-xl uppercase placeholder:normal-case text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                      />
                      <span className="text-[10px] text-muted-foreground mt-0.5 block truncate">Official hotel confirmation code</span>
                    </div>
                  </div>

                  {/* Vendor Details & Booked Price with Currency */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground mb-1">
                        Vendor / Supplier Details
                      </label>
                      <select
                        value={hotelVendorId}
                        onChange={(e) => setHotelVendorId(e.target.value)}
                        className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">-- Direct Hotel / No Vendor --</option>
                        {hotelVendorId && !vendors.some((v: any) => v.id === hotelVendorId) && pendingIssueTicket.vendorName && (
                          <option value={hotelVendorId}>
                            {pendingIssueTicket.vendorName} (Current)
                          </option>
                        )}
                        {hotelVendors.length > 0 && (
                          <optgroup label="Hotel & Accommodation Vendors">
                            {hotelVendors.map((v: any) => (
                              <option key={v.id} value={v.id}>
                                {v.name} ({v.vendorType || 'Hotel'})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherVendors.length > 0 && (
                          <optgroup label="Other Suppliers & Vendors">
                            {otherVendors.map((v: any) => (
                              <option key={v.id} value={v.id}>
                                {v.name} ({v.vendorType || 'Supplier'})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {hotelVendors.length === 0 && otherVendors.length === 0 && vendors.map((v: any) => (
                          <option key={v.id} value={v.id}>
                            {v.name} ({v.vendorType || 'Supplier'})
                          </option>
                        ))}
                      </select>
                      <span className="text-[10px] text-muted-foreground mt-0.5 block truncate">Supplier used to book the hotel</span>
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground mb-1">
                        Booked Price &amp; Currency
                      </label>
                      <div className="flex rounded-xl border border-border bg-background overflow-hidden focus-within:ring-2 focus-within:ring-emerald-500 focus-within:border-emerald-500 transition-all">
                        <select
                          value={hotelCurrency}
                          onChange={(e) => setHotelCurrency(e.target.value)}
                          className="bg-secondary/40 border-r border-border px-2.5 py-2 text-xs font-bold text-foreground focus:outline-none cursor-pointer shrink-0"
                        >
                          <option value="GBP">GBP (£)</option>
                          <option value="SAR">SAR (﷼)</option>
                          <option value="USD">USD ($)</option>
                          <option value="EUR">EUR (€)</option>
                          <option value="AED">AED (د.إ)</option>
                          <option value="PKR">PKR (₨)</option>
                          <option value="CAD">CAD (C$)</option>
                          <option value="AUD">AUD (A$)</option>
                          <option value="TRY">TRY (₺)</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={hotelBookedPrice}
                          onChange={(e) => handleBookedPriceChange(e.target.value)}
                          className="w-full min-w-0 px-3 py-2 text-xs font-bold text-foreground bg-transparent focus:outline-none font-mono"
                        />
                      </div>
                      <span className="text-[10px] text-muted-foreground mt-0.5 block truncate">Actual cost price paid to vendor</span>
                    </div>
                  </div>

                  {/* Cancellation Date (Optional) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground mb-1 flex items-center justify-between">
                        <span>
                          Cancellation Date <span className="font-normal text-muted-foreground lowercase">(optional)</span>
                        </span>
                        {hotelLastCancellationDate && (
                          <button
                            type="button"
                            onClick={() => setHotelLastCancellationDate('')}
                            className="text-[10px] text-rose-500 hover:text-rose-600 font-semibold cursor-pointer lowercase"
                          >
                            clear date
                          </button>
                        )}
                      </label>
                      <input
                        type="date"
                        value={hotelLastCancellationDate}
                        onChange={(e) => setHotelLastCancellationDate(e.target.value)}
                        className="w-full text-xs font-semibold py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                      />
                      <span className="text-[10px] text-muted-foreground mt-0.5 block truncate">
                        Last date for free cancellation without penalty (optional)
                      </span>
                    </div>
                  </div>

                  {/* Other Currency & Conversion Options */}
                  <div className="p-3.5 bg-secondary/35 rounded-xl border border-border space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                        <Coins className="w-3.5 h-3.5 text-emerald-600" />
                        Other Currency Options
                      </span>
                      <span className="text-[10px] text-muted-foreground">e.g. Vendor billed in SAR / USD</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="min-w-0">
                        <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">
                          Other Currency
                        </label>
                        <select
                          value={hotelOtherCurrencyType}
                          onChange={(e) => setHotelOtherCurrencyType(e.target.value)}
                          className="w-full text-xs py-2 px-2.5 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                        >
                          <option value="SAR">SAR (﷼)</option>
                          <option value="USD">USD ($)</option>
                          <option value="EUR">EUR (€)</option>
                          <option value="AED">AED (د.إ)</option>
                          <option value="PKR">PKR (₨)</option>
                          <option value="CAD">CAD (C$)</option>
                          <option value="AUD">AUD (A$)</option>
                          <option value="TRY">TRY (₺)</option>
                        </select>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">
                          Amount ({hotelOtherCurrencyType})
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="0.00"
                          value={hotelOtherCurrencyAmount}
                          onChange={(e) => handleOtherCurrencyAmountChange(e.target.value)}
                          className="w-full text-xs py-2 px-2.5 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono font-semibold"
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-1">
                          Conversion Rate
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="e.g. 4.8"
                          value={hotelConversionRate}
                          onChange={(e) => handleConversionRateChange(e.target.value)}
                          className="w-full text-xs py-2 px-2.5 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono font-semibold"
                        />
                      </div>
                    </div>
                    {hotelOtherCurrencyAmount && hotelConversionRate && Number(hotelConversionRate) > 0 && hotelCurrency === 'GBP' && (
                      <div className="flex items-center gap-1.5 p-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg text-[10.5px] text-emerald-800 dark:text-emerald-300 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Auto-calculated Cost: <strong>£{(Number(hotelOtherCurrencyAmount) / Number(hotelConversionRate)).toFixed(2)}</strong> ({hotelOtherCurrencyAmount} {hotelOtherCurrencyType} ÷ {hotelConversionRate})</span>
                      </div>
                    )}
                  </div>

                  <div className="bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800 p-2.5 rounded-xl text-[11px] text-emerald-800 dark:text-emerald-300 leading-relaxed">
                    <strong>Auto-Sync:</strong> Finalizing will update reservation numbers, vendor, and booked cost in booking details and trigger confirmation emails to <strong>hotels@terrifictravel.co.uk</strong>.
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-foreground mb-1.5">
                    Airline PNR / Ticket Number *
                  </label>
                  <input
                    required
                    autoFocus
                    type="text"
                    placeholder="e.g. 7X9KLP or 006-2349817290"
                    value={confirmationCode}
                    onChange={(e) => setConfirmationCode(e.target.value)}
                    className="w-full text-sm font-semibold tracking-wide py-2.5 px-3 bg-background border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 uppercase placeholder:normal-case text-foreground font-mono"
                  />
                  <p className="text-[11px] text-muted-foreground mt-1.5">
                    Submitting this code will finalize the flight ticket, lock the record, and automatically send issuance notification emails.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3.5 border-t border-border">
                <button
                  type="button"
                  onClick={() => setPendingIssueTicket(null)}
                  className="px-4 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-secondary rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    statusMutation.isPending ||
                    (pendingIssueTicket.type === 'FLIGHT'
                      ? !confirmationCode.trim()
                      : !hotelReservationNumber.trim())
                  }
                  className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {statusMutation.isPending
                    ? 'Finalizing...'
                    : pendingIssueTicket.type === 'FLIGHT'
                    ? 'Confirm & Issue Ticket'
                    : 'Confirm & Finalize Reservation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CLARIFICATION HOLD MODAL */}
      {pendingHoldTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card rounded-2xl max-w-md w-full p-6 shadow-2xl border border-border">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-base font-bold text-amber-600 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-500" />
                Place {pendingHoldTicket.type === 'FLIGHT' ? 'Flight' : 'Hotel'} On Hold
              </h3>
              <button
                onClick={() => setPendingHoldTicket(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={submitHoldReason} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-foreground mb-1.5">
                  Reason for Hold (Sent to Agent) *
                </label>
                <textarea
                  required
                  autoFocus
                  rows={3}
                  placeholder="e.g. Payment unverified, fare expired, passenger passport details mismatch..."
                  value={holdReasonText}
                  onChange={(e) => setHoldReasonText(e.target.value)}
                  className="w-full text-xs p-3 bg-background border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 text-foreground"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  The originating agent will be notified immediately via email with this clarification request.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setPendingHoldTicket(null)}
                  className="px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!holdReasonText.trim() || statusMutation.isPending}
                  className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-xl shadow-xs"
                >
                  {statusMutation.isPending ? 'Sending...' : 'Notify Agent & Hold'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE NEW ISSUANCE REQUEST MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-border max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                <Plus className="w-5 h-5 text-primary" />
                Create New Issuance Request
              </h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
              {/* Type Switcher */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Service Type *
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setNewType('FLIGHT')}
                    className={`flex items-center justify-center gap-2 p-2.5 rounded-xl border text-xs font-bold transition-all ${
                      newType === 'FLIGHT'
                        ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 ring-2 ring-sky-500/20'
                        : 'border-border text-muted-foreground hover:text-foreground hover:bg-secondary'
                    }`}
                  >
                    <Plane className="w-4 h-4 text-sky-600" />
                    Flight Booking
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewType('HOTEL')}
                    className={`flex items-center justify-center gap-2 p-2.5 rounded-xl border text-xs font-bold transition-all ${
                      newType === 'HOTEL'
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-2 ring-emerald-500/20'
                        : 'border-border text-muted-foreground hover:text-foreground hover:bg-secondary'
                    }`}
                  >
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    Hotel Reservation
                  </button>
                </div>
              </div>

              {/* Booking Reference if existing */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
                  Booking Reference (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. TT-2026-0042"
                  value={newBookingRef}
                  onChange={(e) => setNewBookingRef(e.target.value)}
                  className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              {/* Lead Guest & Contact */}
              <div className={`grid grid-cols-1 ${newType === 'FLIGHT' ? 'md:grid-cols-2' : ''} gap-3`}>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
                    Lead Guest Name *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. John Doe"
                    value={newLeadGuest}
                    onChange={(e) => setNewLeadGuest(e.target.value)}
                    className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                {newType === 'FLIGHT' && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
                      Guest Email
                    </label>
                    <input
                      type="email"
                      placeholder="guest@example.com"
                      value={newGuestEmail}
                      onChange={(e) => setNewGuestEmail(e.target.value)}
                      className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                )}
              </div>

              {/* Travel Dates & Total Cost */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
                    {newType === 'HOTEL' ? 'Check-In Date *' : 'Departure Date *'}
                  </label>
                  <input
                    required
                    type="date"
                    value={newTravelStart}
                    onChange={(e) => setNewTravelStart(e.target.value)}
                    className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
                    {newType === 'HOTEL' ? 'Check-Out Date *' : 'Return Date (Optional)'}
                  </label>
                  <input
                    type="date"
                    required={newType === 'HOTEL'}
                    value={newTravelEnd}
                    onChange={(e) => setNewTravelEnd(e.target.value)}
                    className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
                    Total Cost (GBP)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={newTotalCost}
                    onChange={(e) => setNewTotalCost(e.target.value)}
                    className="w-full text-xs py-2 px-3 bg-background border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>

              {/* Flight Specific Fields */}
              {newType === 'FLIGHT' && (
                <div className="bg-sky-50/50 dark:bg-sky-950/20 p-3.5 rounded-xl border border-sky-100 dark:border-sky-900/50 space-y-3">
                  <div className="text-xs font-bold text-sky-800 dark:text-sky-300 flex items-center gap-1.5">
                    <Plane className="w-3.5 h-3.5" />
                    Flight Details
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Airline
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Turkish Airlines / Saudia"
                        value={newAirline}
                        onChange={(e) => setNewAirline(e.target.value)}
                        className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Flight Numbers
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. TK 137 / TK 1980"
                        value={newFlightNumbers}
                        onChange={(e) => setNewFlightNumbers(e.target.value)}
                        className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                      Routing
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. BHX -> IST -> JED"
                      value={newRouting}
                      onChange={(e) => setNewRouting(e.target.value)}
                      className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                    />
                  </div>
                </div>
              )}

              {/* Hotel Specific Fields */}
              {newType === 'HOTEL' && (
                <div className="bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 rounded-xl border border-emerald-100 dark:border-emerald-900/50 space-y-3">
                  <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" />
                    Hotel Reservation Details
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Hotel Name
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Pullman Zamzam Makkah"
                        value={newHotelName}
                        onChange={(e) => setNewHotelName(e.target.value)}
                        className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Destination / City
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Makkah, Saudi Arabia"
                        value={newDestination}
                        onChange={(e) => setNewDestination(e.target.value)}
                        className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Room Category
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Deluxe Quad Room"
                        value={newRoomCategory}
                        onChange={(e) => setNewRoomCategory(e.target.value)}
                        className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Board Basis
                      </label>
                      <select
                        value={newBoardBasis}
                        onChange={(e) => setNewBoardBasis(e.target.value)}
                        className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground"
                      >
                        <option value="RO">Room Only (RO)</option>
                        <option value="BB">Bed &amp; Breakfast (BB)</option>
                        <option value="HB">Half Board (HB)</option>
                        <option value="FB">Full Board (FB)</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="px-4 py-2 text-xs font-bold text-white bg-primary hover:bg-primary/90 disabled:opacity-50 rounded-xl shadow-xs transition-colors"
                >
                  {createMutation.isPending ? 'Logging Request...' : 'Create Issuance Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VIEW DETAILS MODAL */}
      {viewTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-border">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                {viewTicket.type === 'FLIGHT' ? (
                  <Plane className="w-5 h-5 text-sky-600" />
                ) : (
                  <Building2 className="w-5 h-5 text-emerald-600" />
                )}
                <h3 className="text-base font-bold text-foreground">
                  {viewTicket.ticketNumber} — {viewTicket.leadGuestName}
                </h3>
              </div>
              <button
                onClick={() => setViewTicket(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3 bg-secondary/60 rounded-xl border border-border">
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Status</span>
                  <span className="font-bold text-foreground">{viewTicket.status}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Service Type</span>
                  <span className="font-bold text-foreground">{viewTicket.type}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Booking Ref</span>
                  {viewTicket.bookingReference ? (
                    <button
                      type="button"
                      onClick={() => handleOpenBooking(viewTicket)}
                      className="inline-flex items-center gap-1.5 font-bold text-primary hover:text-primary-hover hover:underline cursor-pointer mt-0.5"
                      title={`Open Booking ${viewTicket.bookingReference}`}
                    >
                      <span>{viewTicket.bookingReference}</span>
                      <ExternalLink className="w-3 h-3 text-primary" />
                    </button>
                  ) : (
                    <span className="font-bold text-foreground">N/A</span>
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Total Cost</span>
                  <span className="font-bold text-foreground">
                    {viewTicket.currency} {Number(viewTicket.totalCost).toFixed(2)}
                  </span>
                </div>
              </div>

              {viewTicket.type === 'FLIGHT' ? (
                <div className="p-3 bg-sky-50/50 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-900 rounded-xl space-y-1">
                  <p><strong>Airline:</strong> {viewTicket.airline || 'N/A'}</p>
                  <p><strong>Flight(s):</strong> {viewTicket.flightNumbers || 'N/A'}</p>
                  <p><strong>Routing:</strong> {viewTicket.routing || 'N/A'}</p>
                  <p>
                    <strong>Airline PNR / Ticket No:</strong>{' '}
                    <span className="font-bold text-sky-600 dark:text-sky-400">
                      {viewTicket.pnrTicketNumber || 'Not yet issued'}
                    </span>
                  </p>
                </div>
              ) : (
                <div className="p-3 bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 rounded-xl space-y-1.5">
                  <p><strong>Hotel:</strong> {viewTicket.hotelName || 'N/A'}</p>
                  <p><strong>Destination:</strong> {viewTicket.destination || 'N/A'}</p>
                  {viewTicket.vendorName && (
                    <p><strong>Vendor / Supplier:</strong> {viewTicket.vendorName}</p>
                  )}
                  <p>
                    <strong>Check-In Date:</strong>{' '}
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {new Date(viewTicket.travelStartDate).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                    </span>
                  </p>
                  {viewTicket.travelEndDate && (
                    <p>
                      <strong>Check-Out Date:</strong>{' '}
                      <span className="font-semibold text-rose-700 dark:text-rose-400">
                        {new Date(viewTicket.travelEndDate).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                      </span>
                    </p>
                  )}
                  <p><strong>Room Category:</strong> {viewTicket.roomCategory || 'N/A'} ({viewTicket.boardBasis || 'RO'})</p>
                  {viewTicket.reservationNumber && (
                    <p>
                      <strong>Reservation No:</strong>{' '}
                      <span className="font-mono font-bold text-foreground">
                        {viewTicket.reservationNumber}
                      </span>
                    </p>
                  )}
                  <p>
                    <strong>Confirmation No:</strong>{' '}
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                      {viewTicket.hotelConfirmationNumber || 'None (Optional)'}
                    </span>
                  </p>
                  {viewTicket.lastCancellationDate && (
                    <p>
                      <strong>Free Cancellation:</strong>{' '}
                      <span className="font-semibold text-amber-700 dark:text-amber-400">
                        {new Date(viewTicket.lastCancellationDate).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                      </span>
                    </p>
                  )}
                  <div className="pt-1.5 border-t border-emerald-200/60 dark:border-emerald-800/60 flex items-center justify-between text-xs">
                    <span>
                      Cost Price:{' '}
                      <strong className="text-emerald-700 dark:text-emerald-300">
                        {viewTicket.currency} {viewTicket.bookedPrice !== undefined && viewTicket.bookedPrice !== null ? Number(viewTicket.bookedPrice).toFixed(2) : 'N/A'}
                        {viewTicket.otherCurrencyAmount && viewTicket.otherCurrencyType ? ` (${viewTicket.otherCurrencyType} ${Number(viewTicket.otherCurrencyAmount).toFixed(2)})` : ''}
                      </strong>
                    </span>
                    <span>
                      Quoted Price: <strong>{viewTicket.currency} {Number(viewTicket.totalCost).toFixed(2)}</strong>
                    </span>
                  </div>
                </div>
              )}

              {viewTicket.holdReason && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl text-amber-900 dark:text-amber-200">
                  <strong>Hold Clarification:</strong> {viewTicket.holdReason}
                </div>
              )}

              <div className="border-t border-border pt-3 flex items-center justify-between text-muted-foreground text-[11px]">
                <span>Logged by: {viewTicket.creatorName || 'Agent'}</span>
                <span>Assigned to: {viewTicket.assigneeName || 'Unassigned'}</span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      `Are you sure you want to remove issuance request ${viewTicket.ticketNumber} (${viewTicket.leadGuestName}) from the board?`
                    )
                  ) {
                    deleteMutation.mutate(viewTicket.id);
                  }
                }}
                disabled={deleteMutation.isPending}
                className="px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleteMutation.isPending ? 'Removing...' : 'Remove'}
              </button>

              <div className="flex items-center gap-2">
                {viewTicket.bookingReference && (
                  <button
                    type="button"
                    onClick={() => handleOpenBooking(viewTicket)}
                    disabled={isLoadingBooking}
                    className="px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title={`Open Booking ${viewTicket.bookingReference}`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {isLoadingBooking ? 'Opening...' : 'Open Booking'}
                  </button>
                )}
                {(isSystemAdmin || (isFlightExecutive && viewTicket.type === 'FLIGHT')) && viewTicket.status !== 'ISSUED' && (
                  <button
                    type="button"
                    onClick={() => {
                      const t = viewTicket;
                      setViewTicket(null);
                      openIssueModal(t);
                    }}
                    className="px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {viewTicket.type === 'HOTEL' ? 'Finalize Reservation' : 'Issue Ticket'}
                  </button>
                )}
                <button
                  onClick={() => setViewTicket(null)}
                  className="px-4 py-2 text-xs font-semibold bg-secondary text-foreground hover:bg-secondary/80 rounded-xl cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full Screen Booking Dashboard Modal */}
      {selectedBookingForManager && (
        <BookingManager
          isOpen={!!selectedBookingForManager}
          bookingId={selectedBookingForManager.id}
          bookingReference={selectedBookingForManager.reference}
          onClose={() => {
            setSelectedBookingForManager(null);
            queryClient.invalidateQueries({ queryKey: ['issuance-tickets'] });
          }}
        />
      )}
    </div>
  );
}
