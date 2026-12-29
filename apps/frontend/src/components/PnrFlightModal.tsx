import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuthStore } from '../store/auth.store';
import Modal from './Modal';
import { toast } from 'sonner';
import { Loader2, Search, Check, PlaneTakeoff, Info, RefreshCw, Users, UserCheck } from 'lucide-react';
import { sortFlightsChronologically } from '../utils/flightSorting';

interface PnrFlightModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookingId: string;
  bookingYear: number;
  onSuccess: () => void;
  flightToEdit?: any | null;
  initialStep?: 'pnr' | 'form' | 'search';
  bookingPassengers?: any[];
}

interface ParsedFlight {
  flightNo: string;
  pnr: string;
  departedFrom: string;
  arrivedAt: string;
  departTime: string;
  arrivalTime: string;
  date: string; // YYYY-MM-DD
  arrivalDate?: string; // YYYY-MM-DD
  flightClass: string;
}

function getCabinClassFromCode(code: string): string {
  if (!code) return "Economy Class";
  if (code.toLowerCase() === "cancelled") {
    return "Cancelled";
  }
  if (code.toLowerCase().includes("class")) {
    return code;
  }
  const char = code.trim().substring(0, 1).toUpperCase();
  const economyCodes = ["Y", "B", "M", "H", "Q", "K", "V", "L", "U", "T", "X", "G", "S", "N", "O", "W"];
  const premiumEconomyCodes = ["E", "P"];
  const businessCodes = ["C", "J", "D", "I", "Z"];
  const firstCodes = ["F", "A"];
  
  if (firstCodes.includes(char)) return "First Class";
  if (businessCodes.includes(char)) return "Business Class";
  if (premiumEconomyCodes.includes(char)) return "Premium Economy Class";
  return "Economy Class";
}

/**
 * Automatically detects if the arrival date falls into the next calendar year
 * relative to the departure date (e.g. departure: 27 Dec 2026, arrival: 17 Jan).
 * If arrival date is chronologically before departure date and arrival month/day
 * is earlier in the calendar year, rolls arrival year to depYear + 1 (e.g. 17 Jan 2027).
 */
export function autoAdjustArrivalDate(depDateStr: string, arrDateStr: string): string {
  if (!depDateStr || !arrDateStr) return arrDateStr;
  const depParts = depDateStr.split('-').map(Number);
  const arrParts = arrDateStr.split('-').map(Number);
  if (depParts.length !== 3 || arrParts.length !== 3) return arrDateStr;
  const [depY, depM, depD] = depParts;
  const [arrY, arrM, arrD] = arrParts;
  if (!depY || !depM || !depD || !arrY || !arrM || !arrD) return arrDateStr;

  // If arrival date is chronologically before departure date:
  if (arrDateStr < depDateStr) {
    // If the arrival month/day is earlier in the year than departure month/day
    // (e.g., departure Dec 27, arrival Jan 17), then arrival belongs in the following year.
    if (arrY <= depY && (arrM < depM || (arrM === depM && arrD < depD))) {
      return `${depY + 1}-${String(arrM).padStart(2, '0')}-${String(arrD).padStart(2, '0')}`;
    }
  }
  return arrDateStr;
}

export function parseAllPNRText(
  text: string,
  defaultYear: number,
  referenceDate?: string | Date | null
): ParsedFlight[] {
  if (!text) return [];

  const results: ParsedFlight[] = [];

  // 1. Find global PNR
  let globalPnr = '';
  const rlMatch = text.match(/(?:RL|RECORD|LOCATOR|BOOKING REF|PNR)[:\s]+([A-Z0-9]{6})/i);
  if (rlMatch) {
    globalPnr = rlMatch[1].toUpperCase();
  } else {
    const allSixCharWords = text.match(/\b([A-Z0-9]{6})\b/g);
    if (allSixCharWords) {
      const candidate = allSixCharWords.find(w => !/^\d+$/.test(w));
      if (candidate) {
        globalPnr = candidate.toUpperCase();
      }
    }
  }

  // 2. Find all flight segments
  const amadeusRegex = /([A-Z0-9]{2})\s*([0-9]{1,4})\s+([A-Z])\s+([0-9]{1,2})([A-Z]{3})\s+([A-Z]{3})[\s/]*([A-Z]{3})\s*(?:[A-Z]{2}\d+)?\s*([0-9]{2}:?[0-9]{2})\s+([#+*]?\s*[0-9]{2}:?[0-9]{2}(?:\s*[#+*]\s*\d)?)/gi;
  const sabreRegex = /([A-Z0-9]{2})\s*([0-9]{1,4})\s*([A-Z])\s+([0-9]{1,2})([A-Z]{3})\s+(?:[A-Z]{1,3}\s+)?([A-Z]{3})[\s/]*([A-Z]{3})(?:\s+[A-Z0-9]{2,4})?(?:\*[A-Z]{2}\d+)?\s+([0-9]{3,4}[APap]?|[0-9]{2}:?[0-9]{2})\s+([#+*]?\s*[0-9]{3,4}[APap]?(?:\s*[#+*]\s*\d)?)/gi;
  const sabreRegexFallback = /(?:^\d+\s+)?([A-Z0-9]{2})\s*([0-9]{1,4})\s*([A-Z]?)\s+([0-9]{1,2})([A-Z]{3})\s+(?:[A-Z0-9]{1,4}\s+)*?([A-Z]{3})[\s/]*([A-Z]{3})\s+(?:[A-Z0-9]{2,4}\s+)*?([0-9]{3,4}[APap]?|[0-9]{2}:?[0-9]{2})\s+([#+*]?\s*[0-9]{3,4}[APap]?(?:\s*[#+*]\s*\d)?)/gi;

  let matches = [...text.matchAll(amadeusRegex)];
  if (matches.length === 0) {
    matches = [...text.matchAll(sabreRegex)];
  }
  if (matches.length === 0) {
    matches = [...text.matchAll(sabreRegexFallback)];
  }

  const monthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  const formatTime = (t: string) => {
    const ampmMatch = t.match(/([0-9]{1,4})\s*([AP][M]?)/i);
    if (ampmMatch) {
      let nums = ampmMatch[1];
      const isPm = ampmMatch[2].toUpperCase().startsWith('P');
      nums = nums.padStart(4, '0');
      let hours = parseInt(nums.substring(0, 2), 10);
      const mins = nums.substring(2, 4);
      if (isPm && hours < 12) hours += 12;
      if (!isPm && hours === 12) hours = 0;
      return `${String(hours).padStart(2, '0')}:${mins}`;
    }
    const timeMatch = t.match(/[0-9]{2}:?[0-9]{2}/);
    if (!timeMatch) return t;
    const clean = timeMatch[0].replace(':', '');
    return `${clean.substring(0, 2)}:${clean.substring(2, 4)}`;
  };

  // Parse a date-only local midnight from an ISO/date string or Date without timezone drift
  const toLocalMidnight = (val?: string | Date | null): Date | null => {
    if (!val) return null;
    if (typeof val === 'string') {
      const m = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) {
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      }
    }
    const parsed = new Date(val);
    if (isNaN(parsed.getTime())) return null;
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  };

  const today = new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const refMidnight = toLocalMidnight(referenceDate);

  // Determine the baseline year for the first segment without letting timezone/hour offsets
  // or a 1-2 day difference from booking.departureDate falsely bump 2027 -> 2028.
  let currentYear = refMidnight ? refMidnight.getFullYear() : defaultYear;
  let prevDateObj: Date | null = null;
  const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

  for (const match of matches) {
    const airline = match[1].toUpperCase();
    const flightNum = match[2];
    const flightClass = match[3].toUpperCase();
    const day = parseInt(match[4], 10);
    const monthStr = match[5].toUpperCase();
    const departedFrom = match[6].toUpperCase();
    const arrivedAt = match[7].toUpperCase();
    const rawDepartTime = match[8];
    const rawArrivalTime = match[9];

    const monthIndex = monthNames.indexOf(monthStr);
    let formattedDate = '';
    let depDateObj: Date | null = null;
    if (monthIndex !== -1) {
      let d = new Date(currentYear, monthIndex, day);

      if (!prevDateObj) {
        // First segment in this PNR paste:
        // If no explicit booking departure reference year was provided (or it's the current year),
        // and the parsed date is clearly in the past relative to today (> 2 days ago),
        // roll forward ONCE into next year (e.g. on 29 Dec 2026, "15JAN" -> 15 Jan 2027).
        if (!refMidnight) {
          if (todayMidnight.getTime() - d.getTime() > TWO_DAYS_MS) {
            currentYear++;
            d = new Date(currentYear, monthIndex, day);
          }
        } else {
          // If booking.departureDate is e.g. 2026-12-30 and the first PNR segment is "15JAN"
          // (more than 2 months earlier in the calendar year), roll forward to 2027.
          // If booking.departureDate is already 2027-02-15 and segment is "15FEB" (or "14FEB"),
          // it stays cleanly in 2027 and NEVER jumps to 2028.
          const refMonthDiff = refMidnight.getMonth() - monthIndex;
          if (refMonthDiff >= 6) {
            currentYear++;
            d = new Date(currentYear, monthIndex, day);
          }
        }
      } else if (prevDateObj.getTime() - d.getTime() > TWO_DAYS_MS) {
        // Subsequent segment: only roll into the next year if chronologically earlier by > 2 days
        // (prevents same-day or 1-day GDS ordering differences from bumping 2027 -> 2028)
        currentYear++;
        d = new Date(currentYear, monthIndex, day);
      }

      depDateObj = d;
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      formattedDate = `${yyyy}-${mm}-${dd}`;
    }

    let arrivalDate = formattedDate;

    // 1. Check if an explicit arrival date is given on the remainder of the line (e.g. 17JAN or 17JAN27)
    const matchIndex = match.index ?? 0;
    const matchEnd = matchIndex + match[0].length;
    const restOfLine = text.slice(matchEnd).split(/[\r\n]+/)[0] || "";
    const explicitDateMatch = restOfLine.match(/\b([0-9]{1,2})\s*([A-Z]{3})(?:([0-9]{2,4}))?\b/i);
    let hasExplicitArrivalDate = false;

    if (explicitDateMatch && monthNames.includes(explicitDateMatch[2].toUpperCase())) {
      const expDay = parseInt(explicitDateMatch[1], 10);
      const expMonthStr = explicitDateMatch[2].toUpperCase();
      const expMonthIndex = monthNames.indexOf(expMonthStr);
      let expYear = explicitDateMatch[3] ? parseInt(explicitDateMatch[3], 10) : currentYear;
      if (expYear < 100) expYear += 2000;

      // If no explicit year in text, detect cross-year rollover:
      if (!explicitDateMatch[3]) {
        if (expMonthIndex < monthIndex || (expMonthIndex === monthIndex && expDay < day)) {
          expYear = currentYear + 1;
        }
      }

      const expDateObj = new Date(expYear, expMonthIndex, expDay);
      const yyyy = expDateObj.getFullYear();
      const mm = String(expDateObj.getMonth() + 1).padStart(2, '0');
      const dd = String(expDateObj.getDate()).padStart(2, '0');
      arrivalDate = `${yyyy}-${mm}-${dd}`;
      hasExplicitArrivalDate = true;
    }

    // 2. Rollover days (+1, +2, #1, *1) if no explicit arrival date
    if (!hasExplicitArrivalDate && formattedDate && monthIndex !== -1 && depDateObj) {
      let rolloverDays = 0;
      const timeMatch = rawArrivalTime.match(/[0-9]{2}:?[0-9]{2}/);
      const timeStr = timeMatch ? timeMatch[0] : "";
      const remaining = rawArrivalTime.replace(timeStr, "").trim();

      if (remaining) {
        const numMatch = remaining.match(/(\d+)/);
        if (numMatch && parseInt(numMatch[1], 10) > 0) {
          rolloverDays = parseInt(numMatch[1], 10);
        } else if (/[#+*]/.test(remaining)) {
          rolloverDays = 1;
        }
      }

      if (rolloverDays > 0) {
        const arrDateObj = new Date(depDateObj);
        arrDateObj.setDate(arrDateObj.getDate() + rolloverDays);
        const yyyy = arrDateObj.getFullYear();
        const mm = String(arrDateObj.getMonth() + 1).padStart(2, '0');
        const dd = String(arrDateObj.getDate()).padStart(2, '0');
        arrivalDate = `${yyyy}-${mm}-${dd}`;
      }
    }

    // 3. Absolute safety: ensure arrivalDate is never before departure date
    if (formattedDate && arrivalDate && arrivalDate < formattedDate) {
      arrivalDate = autoAdjustArrivalDate(formattedDate, arrivalDate);
    }

    // Update tracking for sequential segments
    if (arrivalDate) {
      const [ay, am, ad] = arrivalDate.split('-').map(Number);
      prevDateObj = new Date(ay, am - 1, ad);
      currentYear = ay;
    } else if (depDateObj) {
      prevDateObj = depDateObj;
      currentYear = depDateObj.getFullYear();
    }

    results.push({
      flightNo: `${airline} ${flightNum}`,
      pnr: globalPnr,
      departedFrom,
      arrivedAt,
      departTime: formatTime(rawDepartTime),
      arrivalTime: formatTime(rawArrivalTime),
      date: formattedDate,
      arrivalDate,
      flightClass
    });
  }

  return results;
}

export default function PnrFlightModal({
  isOpen,
  onClose,
  bookingId,
  bookingYear,
  onSuccess,
  flightToEdit = null,
  initialStep = 'pnr',
  bookingPassengers = [],
}: PnrFlightModalProps) {
  const user = useAuthStore((state) => state.user);
  const cleanRoles = (user?.roles || []).map((r: any) => {
    const raw = typeof r === "string" ? r : r?.name || "";
    return raw.toUpperCase().replace(/[\s_-]+/g, "");
  });
  const isAdmin = cleanRoles.some(r => ['ADMIN', 'SUPERADMIN', 'ADMINISTRATOR', 'ROOT'].includes(r));
  const isFlightExecutive = cleanRoles.some(r => r === 'FLIGHTEXECUTIVE');
  const isPriceDisabled = !!flightToEdit && !isAdmin && !isFlightExecutive;

  const [step, setStep] = useState<'pnr' | 'search' | 'form'>('pnr');
  const [pnrText, setPnrText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  // Search by customer state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSearchBooking, setSelectedSearchBooking] = useState<any | null>(null);

  // Form State
  const [vendorId, setVendorId] = useState('');
  const [flightNo, setFlightNo] = useState('');
  const [pnr, setPnr] = useState('');
  const [gdsPnr, setGdsPnr] = useState('');
  const [airlinePnr, setAirlinePnr] = useState('');
  const [thirdPartyBookingReference, setThirdPartyBookingReference] = useState('');
  const [departedFrom, setDepartedFrom] = useState('');
  const [arrivedAt, setArrivedAt] = useState('');
  const [departTime, setDepartTime] = useState('');
  const [arrivalTime, setArrivalTime] = useState('');
  const [date, setDate] = useState('');
  const [arrivalDate, setArrivalDate] = useState('');
  const [flightClass, setFlightClass] = useState('Economy Class');
  const [status, setStatus] = useState('CONFIRMED');
  const [price, setPrice] = useState('0');
  const [agentQuotedPrice, setAgentQuotedPrice] = useState('');
  const [confirmationNumber, setConfirmationNumber] = useState('');
  const [baggage, setBaggage] = useState('23 KG');
  const [carryOnBaggage, setCarryOnBaggage] = useState('7 KG');
  const [checkedBaggage, setCheckedBaggage] = useState('');
  const [personalItem, setPersonalItem] = useState('1 Personal Item Bag');
  const [issueDate, setIssueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [checkInType, setCheckInType] = useState<'AUTO' | 'SELF'>('AUTO');
  const [associatedNationality, setAssociatedNationality] = useState<string>('ALL');
  const [passengerAssignmentMode, setPassengerAssignmentMode] = useState<'ALL' | 'SPECIFIC'>('ALL');
  const [assignedPassengerIds, setAssignedPassengerIds] = useState<string[]>([]);
  const [refundAmount, setRefundAmount] = useState('0.0');
  const [fineAmount, setFineAmount] = useState('0.0');
  const [depTerminal, setDepTerminal] = useState('');
  const [arrTerminal, setArrTerminal] = useState('');

  // Handle open state reset & edit population
  useEffect(() => {
    if (isOpen) {
      if (flightToEdit) {
        setStep('form');
        setVendorId(flightToEdit.vendorId || '');
        setFlightNo(flightToEdit.flightNo || '');
        const initialGds = flightToEdit.gdsPnr || flightToEdit.pnr || '';
        setPnr(flightToEdit.pnr || initialGds);
        setGdsPnr(initialGds);
        setAirlinePnr(flightToEdit.airlinePnr || '');
        setThirdPartyBookingReference(flightToEdit.thirdPartyBookingReference || '');
        const initialDeparted = flightToEdit.departedFrom || '';
        const initialArrived = flightToEdit.arrivedAt || '';
        setDepartedFrom(initialDeparted);
        setArrivedAt(initialArrived);

        if (initialDeparted.trim().length === 3) {
          apiClient.get(`/flights/airports/${initialDeparted.trim()}`)
            .then(res => {
              if (res.data?.success && res.data?.data?.name) {
                setDepartedFrom(`${res.data.data.name} (${res.data.data.code.toUpperCase()})`);
              }
            })
            .catch(err => console.warn(err));
        }

        if (initialArrived.trim().length === 3) {
          apiClient.get(`/flights/airports/${initialArrived.trim()}`)
            .then(res => {
              if (res.data?.success && res.data?.data?.name) {
                setArrivedAt(`${res.data.data.name} (${res.data.data.code.toUpperCase()})`);
              }
            })
            .catch(err => console.warn(err));
        }

        setDepartTime(flightToEdit.departTime || '');
        setArrivalTime(flightToEdit.arrivalTime || '');
        
        let formattedDate = '';
        if (flightToEdit.date) {
          const d = new Date(flightToEdit.date);
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, '0');
          const dd = String(d.getDate()).padStart(2, '0');
          formattedDate = `${yyyy}-${mm}-${dd}`;
        }
        setDate(formattedDate);
        
        setFlightClass(getCabinClassFromCode(flightToEdit.flightClass || 'Economy Class'));
        setPrice(String(flightToEdit.price || 0));
        setAgentQuotedPrice(flightToEdit.agentQuotedPrice ? String(flightToEdit.agentQuotedPrice) : '');
        setConfirmationNumber(flightToEdit.confirmationNumber || '');
        setRefundAmount(String(flightToEdit.refundAmount || 0));
        setFineAmount(String(flightToEdit.fineAmount || 0));
        setBaggage(flightToEdit.baggage || '23 KG');
        setCarryOnBaggage(flightToEdit.carryOnBaggage || '7 KG');
        setCheckedBaggage(flightToEdit.checkedBaggage || '');
        setPersonalItem(flightToEdit.personalItem || '1 Personal Item Bag');

        let initialIsConnecting = false;
        let initialCheckInType: 'AUTO' | 'SELF' = 'AUTO';
        let initialNotesText = flightToEdit.notes || '';
        let initialDepTerminal = '';
        let initialArrTerminal = '';
        let initialArrivalDate = formattedDate;
        let initialAssociatedNat = 'ALL';
        let initialAssignmentMode: 'ALL' | 'SPECIFIC' = 'ALL';
        let initialAssignedIds: string[] = [];
        if (flightToEdit.notes) {
          try {
            const parsed = JSON.parse(flightToEdit.notes);
            initialIsConnecting = !!parsed.isConnecting;
            initialCheckInType = parsed.checkInType === 'SELF' ? 'SELF' : 'AUTO';
            initialDepTerminal = parsed.depTerminal || '';
            initialArrTerminal = parsed.arrTerminal || '';
            initialNotesText = parsed.actualNotes || '';
            initialArrivalDate = parsed.arrivalDate || formattedDate;
            initialAssociatedNat = parsed.associatedNationality || 'ALL';
            if (Array.isArray(parsed.assignedPassengerIds) && parsed.assignedPassengerIds.length > 0) {
              initialAssignmentMode = 'SPECIFIC';
              initialAssignedIds = parsed.assignedPassengerIds;
            }
          } catch (e) {
            // normal string
          }
        }
        setNotes(initialNotesText);
        setIsConnecting(initialIsConnecting);
        setCheckInType(initialCheckInType);
        setAssociatedNationality(initialAssociatedNat);
        setPassengerAssignmentMode(initialAssignmentMode);
        setAssignedPassengerIds(initialAssignedIds);
        setDepTerminal(initialDepTerminal);
        setArrTerminal(initialArrTerminal);
        setArrivalDate(initialArrivalDate);

        let formattedIssueDate = '';
        if (flightToEdit.issueDate) {
          const d = new Date(flightToEdit.issueDate);
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, '0');
          const dd = String(d.getDate()).padStart(2, '0');
          formattedIssueDate = `${yyyy}-${mm}-${dd}`;
        }
        setIssueDate(formattedIssueDate);
        setStatus(flightToEdit.status || 'CONFIRMED');
      } else {
        setStep(initialStep);
        setPnrText('');
        setVendorId('');
        setFlightNo('');
        setPnr('');
        setGdsPnr('');
        setAirlinePnr('');
        setThirdPartyBookingReference('');
        setDepartedFrom('');
        setArrivedAt('');
        setDepartTime('');
        setArrivalTime('');
        setDate('');
        setArrivalDate('');
        setFlightClass('Economy Class');
        setStatus('CONFIRMED');
        setPrice('0');
        setAgentQuotedPrice('');
        setConfirmationNumber('');
        setBaggage('23 KG');
        setCarryOnBaggage('7 KG');
        setCheckedBaggage('');
        setPersonalItem('1 Personal Item Bag');
        setIssueDate('');
        setNotes('');
        setIsConnecting(false);
        setCheckInType('AUTO');
        setAssociatedNationality('ALL');
        setPassengerAssignmentMode('ALL');
        setAssignedPassengerIds([]);
        setRefundAmount('0.0');
        setFineAmount('0.0');
        setDepTerminal('');
        setArrTerminal('');
        setSearchQuery('');
        setSelectedSearchBooking(null);
      }
    }
  }, [isOpen, flightToEdit, initialStep]);

  // Fetch Vendors
  const { data: vendorsData, isLoading: isLoadingVendors } = useQuery({
    queryKey: ['vendors'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors?limit=100');
      return res.data.data.items || [];
    },
    enabled: isOpen
  });

  const flightVendors = vendorsData?.filter((v: any) => v.vendorType?.toLowerCase() === 'flight') || [];

  // Fetch Current Booking details to get all flight segments
  const { data: currentBookingData } = useQuery({
    queryKey: ['booking-detail-modal-propagate', bookingId],
    queryFn: async () => {
      if (!bookingId) return null;
      const res = await apiClient.get(`/bookings/${bookingId}`);
      return res.data?.data || null;
    },
    enabled: isOpen && !!bookingId,
  });

  const extractAirportCode = (str?: string) => {
    if (!str) return "";
    const match = str.match(/\(([^)]+)\)/);
    return match ? match[1].toUpperCase() : str.trim().toUpperCase();
  };

  const otherSegments = useMemo(() => {
    if (!currentBookingData?.flightServices) return [];
    return currentBookingData.flightServices.filter(
      (fs: any) => !flightToEdit || fs.id !== flightToEdit.id
    );
  }, [currentBookingData?.flightServices, flightToEdit?.id]);

  const [selectedSegmentsToPropagate, setSelectedSegmentsToPropagate] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      setSelectedSegmentsToPropagate([]);
    }
  }, [isOpen, flightToEdit]);

  // Fetch Bookings based on search query
  const { data: allBookings, isLoading: isAllBookingsLoading } = useQuery({
    queryKey: ['bookings-search-modal', searchQuery],
    queryFn: async () => {
      const queryParams = new URLSearchParams();
      queryParams.append('limit', '10');
      if (searchQuery.trim()) {
        queryParams.append('search', searchQuery.trim());
      }
      const res = await apiClient.get(`/bookings?${queryParams.toString()}`);
      return res.data.data.items || [];
    },
    enabled: isOpen && step === 'search'
  });

  // Backend handles filtering, just pass through
  const filteredSearchBookings = useMemo(() => {
    if (!allBookings) return [];
    return allBookings;
  }, [allBookings]);

  const handleDepartedFromChange = async (val: string) => {
    setDepartedFrom(val);
    if (val.trim().length === 3) {
      try {
        const res = await apiClient.get(`/flights/airports/${val.trim()}`);
        if (res.data?.success && res.data?.data?.name) {
          setDepartedFrom(`${res.data.data.name} (${res.data.data.code.toUpperCase()})`);
        }
      } catch (err) {
        // Ignore lookup error when typing
      }
    }
  };

  const handleArrivedAtChange = async (val: string) => {
    setArrivedAt(val);
    if (val.trim().length === 3) {
      try {
        const res = await apiClient.get(`/flights/airports/${val.trim()}`);
        if (res.data?.success && res.data?.data?.name) {
          setArrivedAt(`${res.data.data.name} (${res.data.data.code.toUpperCase()})`);
        }
      } catch (err) {
        // Ignore lookup error when typing
      }
    }
  };

  const handleConvert = async () => {
    if (isSubmitting) return;
    if (!pnrText.trim()) {
      toast.error("Please paste a PNR block first");
      return;
    }

    // Reference date from booking departure date (or earliest existing flight if departureDate is unset)
    let refDate: string | null = currentBookingData?.departureDate || null;
    if (!refDate && otherSegments && otherSegments.length > 0) {
      const dates = otherSegments
        .map((s: any) => s.date)
        .filter(Boolean)
        .sort();
      if (dates.length > 0) {
        refDate = dates[0];
      }
    }

    const parsedFlights = parseAllPNRText(pnrText, bookingYear, refDate);
    if (!parsedFlights || parsedFlights.length === 0) {
      toast.error("Could not parse any flight segments. Please check format.");
      return;
    }

    setIsSubmitting(true);
    try {
      // Find default Polani vendor
      const polaniVendor = flightVendors.find((v: any) => v.name.toLowerCase().includes('polani'));
      const defaultVendorId = polaniVendor ? polaniVendor.id : (flightVendors[0]?.id || "");

      if (!defaultVendorId) {
        toast.error("No flight vendors found. Please create a vendor first.");
        setIsSubmitting(false);
        return;
      }

      let successCount = 0;
      for (const parsed of parsedFlights) {
        let finalDeparted = parsed.departedFrom;
        let finalArrived = parsed.arrivedAt;

        try {
          const depRes = await apiClient.get(`/flights/airports/${parsed.departedFrom}`);
          if (depRes.data?.success && depRes.data?.data?.name) {
            finalDeparted = `${depRes.data.data.name} (${depRes.data.data.code.toUpperCase()})`;
          }
        } catch (err) {
          console.warn(`Failed to fetch departure airport for code: ${parsed.departedFrom}`, err);
        }

        try {
          const arrRes = await apiClient.get(`/flights/airports/${parsed.arrivedAt}`);
          if (arrRes.data?.success && arrRes.data?.data?.name) {
            finalArrived = `${arrRes.data.data.name} (${arrRes.data.data.code.toUpperCase()})`;
          }
        } catch (err) {
          console.warn(`Failed to fetch arrival airport for code: ${parsed.arrivedAt}`, err);
        }

        const segDate = parsed.date;
        const segArrivalDate = autoAdjustArrivalDate(parsed.date, parsed.arrivalDate || parsed.date);

        const payload = {
          vendorId: defaultVendorId,
          flightNo: parsed.flightNo,
          pnr: parsed.pnr,
          gdsPnr: parsed.pnr,
          airlinePnr: null,
          thirdPartyBookingReference: null,
          departedFrom: finalDeparted,
          arrivedAt: finalArrived,
          departTime: parsed.departTime,
          arrivalTime: parsed.arrivalTime,
          date: new Date(`${segDate}T12:00:00Z`).toISOString(),
          flightClass: getCabinClassFromCode(parsed.flightClass),
          price: 0,
          refundAmount: 0,
          fineAmount: 0,
          baggage: "23 KG",
          carryOnBaggage: "7 KG",
          checkedBaggage: null,
          personalItem: "1 Personal Item Bag",
          notes: JSON.stringify({
            isConnecting: false,
            checkInType: "AUTO",
            depTerminal: "",
            arrTerminal: "",
            actualNotes: "",
            arrivalDate: segArrivalDate,
          }),
          issueDate: null,
        };

        await apiClient.post(`/bookings/${bookingId}/flights`, payload);
        successCount++;
      }

      toast.success(`${successCount} flight segment(s) added successfully!`);
      onSuccess();
      onClose();
      
      // Reset Modal State
      setStep('pnr');
      setPnrText('');
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to add flight segments");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleManualEntry = () => {
    setStep('form');
  };

  const handleImportAllSegments = async () => {
    if (!selectedSearchBooking || !selectedSearchBooking.flightServices || selectedSearchBooking.flightServices.length === 0) {
      toast.error("No flight segments available to import.");
      return;
    }

    setIsImporting(true);
    try {
      for (const fs of selectedSearchBooking.flightServices) {
        const payload = {
          vendorId: fs.vendorId,
          flightNo: fs.flightNo,
          pnr: fs.pnr,
          gdsPnr: fs.gdsPnr || fs.pnr,
          airlinePnr: fs.airlinePnr || null,
          thirdPartyBookingReference: fs.thirdPartyBookingReference || null,
          departedFrom: fs.departedFrom,
          arrivedAt: fs.arrivedAt,
          departTime: fs.departTime,
          arrivalTime: fs.arrivalTime,
          date: fs.date,
          flightClass: fs.flightClass || "Y",
          price: fs.price || 0,
          baggage: fs.baggage || "23 KG",
          carryOnBaggage: fs.carryOnBaggage || "7 KG",
          checkedBaggage: fs.checkedBaggage || "",
          personalItem: fs.personalItem || "1 Personal Item Bag",
          notes: fs.notes || null,
          issueDate: fs.issueDate || null
        };
        await apiClient.post(`/bookings/${bookingId}/flights`, payload);
      }
      toast.success(`Successfully imported all ${selectedSearchBooking.flightServices.length} flight segments!`);
      onSuccess();
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to import flight segments.");
    } finally {
      setIsImporting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorId) {
      toast.error("Please select a vendor");
      return;
    }
    if (!flightNo || !departedFrom || !arrivedAt || !date) {
      toast.error("Please fill in all required fields (Flight No, Route, Date)");
      return;
    }

    if (passengerAssignmentMode === 'SPECIFIC' && assignedPassengerIds.length === 0) {
      toast.error("Please select at least one passenger for this flight, or choose 'All Passengers'");
      return;
    }

    setIsSubmitting(true);
    try {
      const finalArrivalDate = autoAdjustArrivalDate(date, arrivalDate || date);
      const notesJson = JSON.stringify({
        isConnecting,
        checkInType,
        depTerminal: depTerminal || "",
        arrTerminal: arrTerminal || "",
        associatedNationality: associatedNationality || "ALL",
        assignedPassengerIds: passengerAssignmentMode === 'SPECIFIC' ? assignedPassengerIds : [],
        actualNotes: notes || "",
        arrivalDate: finalArrivalDate,
      });
      const payload = {
        vendorId,
        flightNo,
        pnr: gdsPnr || pnr || airlinePnr || "",
        gdsPnr: gdsPnr || null,
        airlinePnr: airlinePnr || null,
        thirdPartyBookingReference: thirdPartyBookingReference || null,
        departedFrom,
        arrivedAt,
        departTime,
        arrivalTime,
        date: new Date(`${date}T12:00:00Z`).toISOString(),
        flightClass,
        price: Number(price) || 0,
        refundAmount: Number(refundAmount) || 0,
        fineAmount: Number(fineAmount) || 0,
        baggage: baggage || null,
        carryOnBaggage: carryOnBaggage || null,
        checkedBaggage: checkedBaggage || null,
        personalItem: personalItem || null,
        notes: notesJson,
        issueDate: issueDate ? new Date(`${issueDate}T12:00:00Z`).toISOString() : null,
        status,
        agentQuotedPrice: agentQuotedPrice ? Number(agentQuotedPrice) : null,
        confirmationNumber: confirmationNumber || null,
      };

      if (flightToEdit) {
        await apiClient.patch(`/bookings/${bookingId}/flights/${flightToEdit.id}`, payload);
      } else {
        await apiClient.post(`/bookings/${bookingId}/flights`, payload);
      }

      if (selectedSegmentsToPropagate.length > 0) {
        let updatedCount = 0;
        for (const otherId of selectedSegmentsToPropagate) {
          const otherFs = otherSegments.find((s: any) => s.id === otherId);
          if (otherFs) {
            await apiClient.patch(`/bookings/${bookingId}/flights/${otherId}`, {
              vendorId: vendorId,
              pnr: gdsPnr || pnr || airlinePnr || "",
              gdsPnr: gdsPnr || null,
              airlinePnr: airlinePnr || null,
              thirdPartyBookingReference: thirdPartyBookingReference || null,
            });
            updatedCount++;
          }
        }
        toast.success(
          `Successfully saved flight service and applied Vendor, PNRs & References to ${updatedCount} other segment(s)!`
        );
      } else {
        toast.success(
          flightToEdit
            ? "Flight service updated successfully!"
            : "Flight service added successfully!"
        );
      }

      onSuccess();
      onClose();
      
      // Reset Modal State
      setStep('pnr');
      setPnrText('');
      setVendorId('');
      setFlightNo('');
      setPnr('');
      setGdsPnr('');
      setAirlinePnr('');
      setThirdPartyBookingReference('');
      setDepartedFrom('');
      setArrivedAt('');
      setDepartTime('');
      setArrivalTime('');
      setDate('');
      setArrivalDate('');
      setFlightClass('Y');
      setStatus('CONFIRMED');
      setPrice('0');
      setAgentQuotedPrice('');
      setConfirmationNumber('');
      setBaggage('');
      setCarryOnBaggage('');
      setCheckedBaggage('');
      setIssueDate('');
      setNotes('');
      setRefundAmount('0.0');
      setFineAmount('0.0');
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to save flight service");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={flightToEdit ? "Edit Flight Details" : "Add Flight Service"}
      maxWidth="4xl"
    >
      {/* Step Navigation Tabs (Only visible when not editing) */}
      {!flightToEdit && (
        <div className="flex border-b border-border mb-4 font-sans text-xs">
          <button
            type="button"
            onClick={() => setStep('form')}
            className={`flex-1 py-2 text-center font-bold uppercase tracking-wider ${
              step === 'form' ? "border-b-2 border-primary text-primary" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Manual Entry
          </button>
          <button
            type="button"
            onClick={() => setStep('pnr')}
            className={`flex-1 py-2 text-center font-bold uppercase tracking-wider ${
              step === 'pnr' ? "border-b-2 border-primary text-primary" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            PNR Converter
          </button>
          <button
            type="button"
            onClick={() => setStep('search')}
            className={`flex-1 py-2 text-center font-bold uppercase tracking-wider ${
              step === 'search' ? "border-b-2 border-primary text-primary" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Search by Customer
          </button>
        </div>
      )}

      {/* Step 1: PNR converter */}
      {step === 'pnr' && !flightToEdit && (
        <div className="space-y-4 font-sans text-xs">
          <div className="bg-primary/5 border border-primary/20 rounded-lg p-3">
            <h4 className="font-bold text-foreground mb-1 uppercase tracking-wider text-[10px]">
              GDS PNR Raw Data
            </h4>
            <p className="text-[10px] text-muted-foreground mb-2">
              Paste your entire multi-leg GDS PNR block (Amadeus, Sabre, Galileo format) to instantly auto-fill all flight segments.
            </p>
            <textarea
              className="w-full h-32 p-2.5 border border-border rounded-lg text-xs focus:ring-1 focus:ring-primary focus:border-primary bg-background text-foreground shadow-inner placeholder:text-muted-foreground/60 whitespace-pre"
              placeholder="e.g.
1 . QR 330 T 20OCT LGWDOH HK1 0900 1740 O* TU 1
2 . QR 1188 T 20OCT DOHJED HK1 1835 2105 O* TU 1"
              value={pnrText}
              onChange={(e) => setPnrText(e.target.value)}
            />
          </div>

          <div className="sticky -bottom-5 bg-card flex justify-between items-center gap-2 py-3 px-5 border-t border-border -mx-5 z-10">
            <button
              onClick={handleManualEntry}
              className="px-4 py-1.5 bg-secondary text-foreground font-bold rounded-lg text-xs hover:bg-secondary/80 transition-all border border-border cursor-pointer"
            >
              Enter Manually
            </button>
            <button
              type="button"
              onClick={handleConvert}
              disabled={!pnrText.trim() || isSubmitting}
              className="px-5 py-1.5 bg-primary text-primary-foreground font-bold rounded-lg text-xs hover:bg-primary/95 disabled:opacity-50 transition-all shadow-md cursor-pointer flex items-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Converting PNR...</span>
                </>
              ) : (
                <span>Convert &amp; Continue</span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Search by Customer */}
      {step === 'search' && !flightToEdit && (
        <div className="space-y-4 font-sans text-xs">
          <div className="bg-secondary/10 p-3 rounded-lg border border-border/80">
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1.5">
              Search Booking by Customer / Passenger Name
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 text-muted-foreground" size={14} />
              <input
                type="text"
                placeholder="Type customer name, passenger name, or booking reference..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSelectedSearchBooking(null);
                }}
                className="w-full pl-9 pr-3 py-2 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-full text-xs font-semibold"
              />
            </div>
          </div>

          {/* Search results & Import actions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left: Search matching list */}
            <div className="border border-border rounded-lg overflow-hidden max-h-[220px] overflow-y-auto bg-card divide-y divide-border/60">
              {isAllBookingsLoading ? (
                <div className="flex items-center justify-center py-8 gap-2 text-muted-foreground">
                  <Loader2 size={14} className="animate-spin text-primary" />
                  <span>Fetching bookings...</span>
                </div>
              ) : searchQuery.trim() === "" ? (
                <div className="py-8 text-center text-muted-foreground italic">Type above to search bookings</div>
              ) : filteredSearchBookings.length > 0 ? (
                filteredSearchBookings.map((b: any) => (
                  <div
                    key={b.id}
                    onClick={() => setSelectedSearchBooking(b)}
                    className={`p-2.5 hover:bg-secondary/20 cursor-pointer transition-colors ${
                      selectedSearchBooking?.id === b.id ? "bg-primary/5" : ""
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-primary">{b.bookingReference}</span>
                      {selectedSearchBooking?.id === b.id && <Check size={14} className="text-primary font-black" />}
                    </div>
                    <p className="text-[10px] text-foreground font-semibold mt-0.5">
                      Client: {b.user?.firstName || ""} {b.user?.lastName || ""}
                    </p>
                    {(() => {
                      const leader = b.passengers?.find((p: any) => p.role === "Leader");
                      return leader ? (
                        <p className="text-[10px] text-foreground font-semibold mt-0.5">
                          Lead Passenger: {leader.firstName} {leader.lastName}
                        </p>
                      ) : null;
                    })()}
                    <p className="text-[9px] text-muted-foreground mt-0.5">
                      Segments: {b.flightServices?.length || 0} flight(s)
                    </p>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center text-muted-foreground">No bookings found matching query.</div>
              )}
            </div>

            {/* Right: Selected booking preview & actions */}
            <div className="border border-border rounded-lg p-3 bg-secondary/5 space-y-3">
              <h5 className="font-black uppercase tracking-wider text-[9px] text-primary border-b border-border pb-1">
                Flight Segments Preview
              </h5>
              
              {selectedSearchBooking ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 max-h-[140px] overflow-y-auto">
                    {selectedSearchBooking.flightServices && selectedSearchBooking.flightServices.length > 0 ? (
                      sortFlightsChronologically(selectedSearchBooking.flightServices).map((fs: any) => (
                        <div key={fs.id} className="flex gap-2 p-1.5 bg-card border border-border/40 rounded">
                          <PlaneTakeoff size={14} className="text-primary mt-0.5" />
                          <div className="flex-1 min-w-0 text-[10px]">
                            <p className="font-bold truncate text-foreground">
                              {fs.flightNo} — {fs.departedFrom} to {fs.arrivedAt}
                            </p>
                            <p className="text-[9px] text-muted-foreground">
                              PNR: {fs.pnr || "N/A"} | Date: {new Date(fs.date).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="text-center py-4 text-muted-foreground italic text-[10px]">
                        No flights recorded in this booking.
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleImportAllSegments}
                    disabled={isImporting || !selectedSearchBooking.flightServices || selectedSearchBooking.flightServices.length === 0}
                    className="w-full py-1.5 bg-primary text-primary-foreground font-bold rounded-lg text-xs hover:bg-primary/90 disabled:opacity-50 transition-all flex items-center justify-center gap-1 cursor-pointer"
                  >
                    {isImporting ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        <span>Importing flight segments...</span>
                      </>
                    ) : (
                      <span>Import All Flight Segments</span>
                    )}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 text-center text-muted-foreground">
                  <Info size={18} className="text-muted-foreground/50 mb-1" />
                  <p className="text-[10px] font-semibold">Select a booking from the search results to preview segments</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Flight form input details */}
      {step === 'form' && (
        <form onSubmit={handleSubmit} className="space-y-3.5 font-sans text-xs">
          {isLoadingVendors ? (
            <div className="flex flex-col items-center justify-center py-8 space-y-2">
              <Loader2 className="animate-spin text-primary w-6 h-6" />
              <p className="text-[10px] font-bold text-muted-foreground">Loading flight vendors...</p>
            </div>
          ) : (
            <>
              {/* Form Grid */}
              <div className="grid grid-cols-2 gap-3">
                {/* Vendor Dropdown */}
                <div className="flex flex-col gap-1 col-span-2">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Flight Vendor *
                  </label>
                  <select
                    required
                    value={vendorId}
                    onChange={(e) => setVendorId(e.target.value)}
                    className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  >
                    <option value="">-- Select Flight Vendor --</option>
                    {flightVendors.map((v: any) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.phoneNumber})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Flight Number */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Flight Number *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. SV 116"
                    value={flightNo}
                    onChange={(e) => setFlightNo(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* GDS PNR */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    GDS PNR
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 3J63XY"
                    value={gdsPnr}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setGdsPnr(val);
                      setPnr(val);
                    }}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary font-mono uppercase"
                  />
                </div>

                {/* Airline PNR */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Airline PNR
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. FV63LM"
                    value={airlinePnr}
                    onChange={(e) => setAirlinePnr(e.target.value.toUpperCase())}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary font-mono uppercase"
                  />
                </div>

                {/* Third Party Booking Reference */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Third Party Booking Reference
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. POL-982341"
                    value={thirdPartyBookingReference}
                    onChange={(e) => setThirdPartyBookingReference(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary font-mono"
                  />
                </div>

                {/* Bulk Propagate Vendor & PNR Option Card */}
                {otherSegments.length > 0 && (
                  <div className="col-span-2 p-3 bg-primary/5 rounded-xl border border-primary/20 space-y-2.5 my-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-[11px] font-extrabold text-primary flex items-center gap-1.5 uppercase tracking-wide">
                        <RefreshCw size={13} className="text-primary" /> Apply Same Vendor, PNRs &amp; References to Other Segments
                      </label>
                      <span className="text-[9px] bg-primary/10 text-primary font-bold px-2 py-0.5 rounded-full uppercase border border-primary/20">
                        {otherSegments.length} Other Segment(s) Available
                      </span>
                    </div>

                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      Select which other flight legs in this booking should also update to Vendor:{" "}
                      <strong className="text-foreground">
                        {flightVendors.find((v: any) => v.id === vendorId)?.name || "Selected Vendor"}
                      </strong>
                      {gdsPnr ? (
                        <>
                          {" "}and GDS PNR: <strong className="font-mono text-primary font-bold">{gdsPnr}</strong>
                        </>
                      ) : pnr ? (
                        <>
                          {" "}and PNR: <strong className="font-mono text-primary font-bold">{pnr}</strong>
                        </>
                      ) : null}
                      {airlinePnr ? (
                        <>
                          {", "}Airline PNR: <strong className="font-mono text-primary font-bold">{airlinePnr}</strong>
                        </>
                      ) : null}
                      {thirdPartyBookingReference ? (
                        <>
                          {", "}3rd Party Ref: <strong className="font-mono text-primary font-bold">{thirdPartyBookingReference}</strong>
                        </>
                      ) : null}
                    </p>

                    <div className="flex items-center gap-2 text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => setSelectedSegmentsToPropagate(otherSegments.map((s: any) => s.id))}
                        className="text-primary hover:underline"
                      >
                        Select All ({otherSegments.length})
                      </button>
                      <span className="text-muted-foreground">•</span>
                      <button
                        type="button"
                        onClick={() => setSelectedSegmentsToPropagate([])}
                        className="text-muted-foreground hover:underline"
                      >
                        Deselect All
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                      {otherSegments.map((s: any) => {
                        const isChecked = selectedSegmentsToPropagate.includes(s.id);
                        const dep = extractAirportCode(s.departedFrom);
                        const arr = extractAirportCode(s.arrivedAt);
                        const sectorLabel = dep && arr ? `${dep} → ${arr}` : `${s.departedFrom || ""} → ${s.arrivedAt || ""}`;

                        return (
                          <label
                            key={s.id}
                            className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-all ${
                              isChecked
                                ? "bg-primary/10 border-primary/50 text-foreground font-bold shadow-sm"
                                : "bg-card border-border/60 text-muted-foreground hover:border-border"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedSegmentsToPropagate([...selectedSegmentsToPropagate, s.id]);
                                } else {
                                  setSelectedSegmentsToPropagate(
                                    selectedSegmentsToPropagate.filter((id) => id !== s.id)
                                  );
                                }
                              }}
                              className="rounded text-primary focus:ring-primary h-3.5 w-3.5"
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="text-[11px] font-bold text-foreground truncate">
                                ✈️ {sectorLabel}
                              </span>
                              <span className="text-[9px] text-muted-foreground font-mono truncate">
                                {s.flightNo || "Flight"} · {s.gdsPnr ? `GDS: ${s.gdsPnr}` : (s.pnr ? `PNR: ${s.pnr}` : "No PNR")}
                                {s.airlinePnr ? ` · Air: ${s.airlinePnr}` : ""}
                                {s.thirdPartyBookingReference ? ` · Ref: ${s.thirdPartyBookingReference}` : ""}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Departed From */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Departed From *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. London Heathrow Airport"
                    value={departedFrom}
                    onChange={(e) => handleDepartedFromChange(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Departure Terminal */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Departure Terminal
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. T2 or Terminal 4"
                    value={depTerminal}
                    onChange={(e) => setDepTerminal(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Arrived At */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Arrived At *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. King Abdulaziz International Airport"
                    value={arrivedAt}
                    onChange={(e) => handleArrivedAtChange(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Arrival Terminal */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Arrival Terminal
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Terminal 3"
                    value={arrTerminal}
                    onChange={(e) => setArrTerminal(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Depart Time */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Departure Time
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 12:30"
                    value={departTime}
                    onChange={(e) => setDepartTime(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Arrive Time */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Arrival Time
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 14:00"
                    value={arrivalTime}
                    onChange={(e) => setArrivalTime(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Flight Date */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Flight Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => {
                      const newDate = e.target.value;
                      setDate(newDate);
                      if (!arrivalDate || arrivalDate === date) {
                        setArrivalDate(newDate);
                      } else if (arrivalDate && newDate) {
                        const [newDepY, newDepM, newDepD] = newDate.split('-').map(Number);
                        const [arrY, arrM, arrD] = arrivalDate.split('-').map(Number);
                        if (newDepY && arrM && arrD) {
                          if (arrM < newDepM || (arrM === newDepM && arrD < newDepD)) {
                            setArrivalDate(`${newDepY + 1}-${String(arrM).padStart(2, '0')}-${String(arrD).padStart(2, '0')}`);
                          } else {
                            setArrivalDate(`${newDepY}-${String(arrM).padStart(2, '0')}-${String(arrD).padStart(2, '0')}`);
                          }
                        }
                      }
                    }}
                    onBlur={() => {
                      if (date && arrivalDate) {
                        setArrivalDate(autoAdjustArrivalDate(date, arrivalDate));
                      }
                    }}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Arrival Date */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Arrival Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={arrivalDate}
                    onChange={(e) => {
                      const newArr = e.target.value;
                      setArrivalDate(autoAdjustArrivalDate(date, newArr));
                    }}
                    onBlur={() => {
                      if (date && arrivalDate) {
                        setArrivalDate(autoAdjustArrivalDate(date, arrivalDate));
                      }
                    }}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Issue Date */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Issue Date
                  </label>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Flight Class */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Flight Class
                  </label>
                  <select
                    value={flightClass}
                    onChange={(e) => setFlightClass(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  >
                    <option value="Economy Class">Economy Class</option>
                    <option value="Premium Economy Class">Premium Economy Class</option>
                    <option value="Business Class">Business Class</option>
                    <option value="First Class">First Class</option>
                  </select>
                </div>

                {/* Flight Status */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Flight Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary font-medium"
                  >
                    <option value="CONFIRMED">CONFIRMED (Confirmed)</option>
                    <option value="ORDER_SENT">ORDER SENT (In Ticketing Queue)</option>
                    <option value="TICKET_ISSUED">TICKET ISSUED (Tickets Issued)</option>
                    <option value="CANCELLED">CANCELLED (Cancelled)</option>
                  </select>
                </div>

                {/* Price */}
                <div className="flex flex-col gap-1 bg-secondary/10 p-2.5 rounded-lg border border-border/40 col-span-1">
                  <label className="text-[10px] font-bold text-primary uppercase tracking-wider">
                    Vendor Cost Price (GBP) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    disabled={isPriceDisabled}
                    placeholder="0.00"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className={`text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary font-bold text-foreground w-full ${
                      isPriceDisabled ? 'opacity-65 cursor-not-allowed bg-secondary/30' : ''
                    }`}
                  />
                  {isPriceDisabled && (
                    <span className="text-[9px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                      🔒 Price can only be edited by Admin or Flight Executive
                    </span>
                  )}
                </div>

                {/* Agent Quoted Price */}
                <div className="flex flex-col gap-1 bg-secondary/5 p-2.5 rounded-lg border border-border/40 col-span-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Agent Quoted Price (GBP)
                  </label>
                  <input
                    type="number"
                    step="any"
                    placeholder="0.00"
                    value={agentQuotedPrice}
                    onChange={(e) => setAgentQuotedPrice(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full"
                  />
                </div>

                {/* E-Ticket Numbers / Confirmation Numbers */}
                <div className="flex flex-col gap-1 col-span-1 md:col-span-2">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    E-Ticket Numbers / Confirmation Numbers (Multiple supported)
                  </label>
                  <textarea
                    rows={2}
                    name="eticket"
                    placeholder="Enter E-Ticket Numbers (e.g. 953-1234567890, 953-1234567891, 953-1234567892)"
                    value={confirmationNumber}
                    onChange={(e) => setConfirmationNumber(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full font-mono resize-y"
                  />
                </div>

                {/* Refund Amount */}
                <div className="flex flex-col gap-1 col-span-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Refund Amount (GBP)
                  </label>
                  <input
                    type="number"
                    step="any"
                    placeholder="0.00"
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full"
                  />
                </div>

                {/* Fine Amount */}
                <div className="flex flex-col gap-1 col-span-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Fine Amount (GBP)
                  </label>
                  <input
                    type="number"
                    step="any"
                    placeholder="0.00"
                    value={fineAmount}
                    onChange={(e) => setFineAmount(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full"
                  />
                </div>

                {/* Checked-in Bag */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Checked-in Bag
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 25 KG"
                    value={baggage}
                    onChange={(e) => setBaggage(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Hand Carry / Carry-on Baggage */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Hand Carry / Cabin Bag
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 7 KG"
                    value={carryOnBaggage}
                    onChange={(e) => setCarryOnBaggage(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Personal Item Bag */}
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Personal Item Bag
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 1 Laptop Bag / Small Backpack"
                    value={personalItem}
                    onChange={(e) => setPersonalItem(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                </div>

                {/* Flight Type / Connecting Flight */}
                <div className="flex flex-col gap-1 col-span-2 bg-primary/5 border border-primary/20 p-3 rounded-xl">
                  <span className="text-[10px] font-bold text-primary uppercase tracking-wider mb-1">
                    Flight Destination & Layover Type
                  </span>
                  <div className="flex items-center gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                      <input
                        type="radio"
                        name="isConnecting"
                        checked={!isConnecting}
                        onChange={() => setIsConnecting(false)}
                        className="accent-primary"
                      />
                      <span>Final Destination Flight (No Layover after this flight)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                      <input
                        type="radio"
                        name="isConnecting"
                        checked={isConnecting}
                        onChange={() => setIsConnecting(true)}
                        className="accent-primary"
                      />
                      <span>Connecting Flight (Layovers apply before next segment)</span>
                    </label>
                  </div>
                </div>

                {/* Check-In Type (Auto Check-in vs Self Check-in) */}
                <div className="flex flex-col gap-1 col-span-2 bg-emerald-500/5 border border-emerald-500/20 p-3 rounded-xl">
                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider mb-1">
                    Check-In Type
                  </span>
                  <div className="flex flex-wrap items-center gap-5">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                      <input
                        type="radio"
                        name="checkInType"
                        checked={checkInType === 'AUTO'}
                        onChange={() => setCheckInType('AUTO')}
                        className="accent-emerald-600"
                      />
                      <span>Auto Check-in (Default)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                      <input
                        type="radio"
                        name="checkInType"
                        checked={checkInType === 'SELF'}
                        onChange={() => setCheckInType('SELF')}
                        className="accent-amber-600"
                      />
                      <span>Self Check-in</span>
                    </label>
                  </div>
                </div>

                {/* Associated Passenger Nationality */}
                <div className="flex flex-col gap-1.5 col-span-2 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 p-3 rounded-xl">
                  <label className="text-[10px] font-extrabold text-sky-900 dark:text-sky-300 uppercase tracking-wider flex items-center justify-between">
                    <span className="flex items-center gap-1.5">ASSOCIATED PASSENGER NATIONALITY</span>
                    <span className="text-[9px] bg-sky-100 dark:bg-sky-900 text-sky-800 dark:text-sky-200 px-2 py-0.5 rounded font-normal normal-case">
                      Controls which nationality E-Ticket prints this flight
                    </span>
                  </label>
                  <select
                    value={associatedNationality}
                    onChange={(e) => setAssociatedNationality(e.target.value)}
                    className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground font-bold focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full cursor-pointer"
                  >
                    <option value="ALL">All Nationalities (Default - Visible on all passenger tickets)</option>
                    {Array.from(
                      new Set<string>(
                        (bookingPassengers || [])
                          .map((p: any) => (p.nationality || "").trim().toUpperCase())
                          .filter(Boolean),
                      ),
                    ).map((nat) => (
                      <option key={nat} value={nat}>
                        {nat} Passengers Only
                      </option>
                    ))}
                  </select>
                </div>

                {/* Assigned Passengers for this Flight */}
                <div className="flex flex-col gap-2.5 col-span-2 bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-800/60 p-3.5 rounded-xl">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-extrabold text-indigo-950 dark:text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Users size={13} className="text-indigo-600 dark:text-indigo-400" />
                      <span>ASSIGNED PASSENGERS FOR THIS FLIGHT</span>
                    </label>
                    <span className="text-[9px] bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 px-2 py-0.5 rounded font-medium">
                      {passengerAssignmentMode === 'ALL'
                        ? `All Passengers (${bookingPassengers?.length || 0})`
                        : `${assignedPassengerIds.length} of ${bookingPassengers?.length || 0} Assigned`}
                    </span>
                  </div>

                  <p className="text-[11px] text-muted-foreground leading-snug">
                    Select whether all passengers on this booking are flying this segment, or assign specific passenger(s) only. Tickets will print based on this selection.
                  </p>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPassengerAssignmentMode('ALL');
                      }}
                      className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                        passengerAssignmentMode === 'ALL'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-background text-foreground border-border hover:bg-secondary/60'
                      }`}
                    >
                      <Users size={13} />
                      <span>All Passengers ({bookingPassengers?.length || 0})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPassengerAssignmentMode('SPECIFIC');
                        if (assignedPassengerIds.length === 0 && bookingPassengers && bookingPassengers.length > 0) {
                          setAssignedPassengerIds([bookingPassengers[0].id]);
                        }
                      }}
                      className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                        passengerAssignmentMode === 'SPECIFIC'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-background text-foreground border-border hover:bg-secondary/60'
                      }`}
                    >
                      <UserCheck size={13} />
                      <span>Specific Passenger(s)</span>
                    </button>
                  </div>

                  {passengerAssignmentMode === 'SPECIFIC' && (
                    <div className="mt-1 pt-2.5 border-t border-indigo-200/60 dark:border-indigo-800/40 flex flex-col gap-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-muted-foreground font-medium text-[10px]">
                          Check all passengers who are traveling on this flight:
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAssignedPassengerIds((bookingPassengers || []).map((p: any) => p.id))}
                            className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                          <span className="text-muted-foreground text-[10px]">|</span>
                          <button
                            type="button"
                            onClick={() => setAssignedPassengerIds([])}
                            className="text-[10px] text-muted-foreground hover:text-foreground font-bold hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {(!bookingPassengers || bookingPassengers.length === 0) ? (
                        <p className="text-xs text-muted-foreground italic py-1">
                          No passengers found in this booking yet.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                          {bookingPassengers.map((p: any) => {
                            const isChecked = assignedPassengerIds.includes(p.id);
                            const fullName = `${p.title ? `${p.title} ` : ''}${p.firstName || ''} ${p.lastName || ''}`.trim() || 'Unnamed Passenger';
                            return (
                              <label
                                key={p.id}
                                className={`flex items-center gap-2.5 p-2 rounded-lg border cursor-pointer transition-all ${
                                  isChecked
                                    ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 text-foreground shadow-2xs'
                                    : 'bg-background/80 border-border/80 text-muted-foreground hover:bg-secondary/40'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setAssignedPassengerIds((prev) => [...prev, p.id]);
                                    } else {
                                      setAssignedPassengerIds((prev) => prev.filter((id) => id !== p.id));
                                    }
                                  }}
                                  className="rounded border-border text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                                />
                                <div className="flex-1 min-w-0 flex flex-col">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-bold truncate text-foreground">{fullName}</span>
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-secondary text-secondary-foreground font-medium">
                                      {p.role || 'Passenger'}
                                    </span>
                                  </div>
                                  {(p.nationality || p.passportNumber) && (
                                    <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                                      {p.nationality && <span>🌐 {p.nationality}</span>}
                                      {p.passportNumber && <span>🛂 {p.passportNumber}</span>}
                                    </div>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Notes */}
                <div className="flex flex-col gap-1 col-span-2">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Enter additional flight notes or instructions..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full"
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="sticky -bottom-5 bg-card flex justify-between items-center gap-2 py-3 px-5 border-t border-border/60 -mx-5 z-10">
                {!flightToEdit ? (
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-1.5 bg-secondary text-foreground font-bold rounded-lg text-xs hover:bg-secondary/80 transition-all border border-border cursor-pointer"
                  >
                    Cancel
                  </button>
                ) : (
                  <div />
                )}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 px-5 py-1.5 bg-primary text-primary-foreground font-bold rounded-lg text-xs hover:bg-primary/95 disabled:opacity-50 transition-all shadow-md cursor-pointer"
                >
                  {isSubmitting && <Loader2 size={12} className="animate-spin" />}
                  {flightToEdit ? "Save Changes" : "Add Flight Service"}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </Modal>
  );
}
