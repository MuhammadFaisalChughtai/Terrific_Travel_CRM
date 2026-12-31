import React, { useState, useEffect, useRef, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { formatCurrency } from "@tms/shared-utils";
import { classifyBooking, BOOKING_TYPE_MAP } from "../utils/booking-classifier";
import { toast } from "sonner";
import {
  Wallet,
  ArrowDownRight,
  ArrowUpRight,
  TrendingUp,
  TrendingDown,
  Building2,
  BadgePercent,
  Plus,
  Plane,
  Hotel,
  Car,
  FileText,
  HeartHandshake,
  Upload,
  CheckCircle2,
  Clock,
  AlertCircle,
  PlaneTakeoff,
  PlaneLanding,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Users,
  Trash2,
  Save,
  Search,
  CalendarRange,
  Calendar,
  User,
  X,
  Printer,
  RotateCcw,
  Download,
  CheckCircle,
  Check,
  XCircle,
  Undo,
  Send,
  Mail,
  AlertTriangle,
  Ticket,
  Eye,
  Lock,
  Tag,
  Layers,
  Minus,
  CreditCard,
} from "lucide-react";
// @ts-ignore
import html2pdf from "html2pdf.js";
import Modal from "./Modal";
import HtmlEditorModal from "./HtmlEditorModal";
import PnrFlightModal from "./PnrFlightModal";
import PassengerModal from "./PassengerModal";
import HotelReservationModal from "./HotelReservationModal";
import HotelPriceAdjustmentModal from "./HotelPriceAdjustmentModal";
import ServicePriceAdjustmentModal, { ServiceAdjustmentType } from "./ServicePriceAdjustmentModal";
import TransportReservationModal from "./TransportReservationModal";
import VisaReservationModal from "./VisaReservationModal";
import AdditionalServiceModal from "./AdditionalServiceModal";
import BookingTransactionModal from "./BookingTransactionModal";
import RefundRequestModal from "./RefundRequestModal";
import AdminDirectRefundModal from "./AdminDirectRefundModal";
import { useAuthStore } from "../store/auth.store";
import { usePermission } from "../hooks/usePermission";
import { sortFlightsChronologically, compareFlightsChronologically, parseFlightTimeMinutes } from "../utils/flightSorting";
import {
  printDocument,
  downloadDocument,
  generateBookingInvoiceHtml,
  generateFlightTicketHtml,
  getAirlineKey,
  generateHotelVoucherHtml,
  generateVisaInvoiceHtml,
  generateTransportVoucherHtml,
  generateSpecialServiceInvoiceHtml,
  renderBookingInvoice,
  renderFlightTicket,
  renderHotelVoucher,
  renderTransportVoucher,
  renderVisaInvoice,
  renderSpecialServicesInvoice,
  computeBookingInstallments,
  getFlightAssignedPassengerIds,
} from "../utils/invoiceTemplates";
import { resolveCardPaymentCharges } from "../utils/bookingFinancials";

const getIsConnectingFlight = (
  currentFlight: any,
  nextFlight: any,
): boolean => {
  if (!nextFlight) return false;

  // 1. Explicit check: notes metadata
  if (currentFlight.notes) {
    try {
      const parsed = JSON.parse(currentFlight.notes);
      if (parsed.hasOwnProperty("isConnecting")) {
        return !!parsed.isConnecting;
      }
    } catch (e) {
      // not JSON
    }
  }

  // 2. Implicit check: if arrivedAt code matches next departedFrom code
  const arrAirport = (currentFlight.arrivedAt || "").trim().toUpperCase();
  const nextDepAirport = (nextFlight.departedFrom || "").trim().toUpperCase();

  // Extract airport code if it is in format "Name (Code)" or "Code"
  const extractCode = (str: string) => {
    const match = str.match(/\(([^)]+)\)/);
    return match ? match[1].toUpperCase() : str.toUpperCase();
  };

  const codeA = extractCode(arrAirport);
  const codeB = extractCode(nextDepAirport);

  if (codeA && codeB && codeA === codeB) {
    try {
      const arrDate = new Date(currentFlight.date);
      const depDate = new Date(nextFlight.date);

      const [arrH, arrM] = (currentFlight.arrivalTime || "00:00")
        .split(":")
        .map(Number);
      const [depH, depM] = (nextFlight.departTime || "00:00")
        .split(":")
        .map(Number);

      const arrTime = new Date(
        arrDate.getFullYear(),
        arrDate.getMonth(),
        arrDate.getDate(),
        arrH,
        arrM,
      );
      const depTime = new Date(
        depDate.getFullYear(),
        depDate.getMonth(),
        depDate.getDate(),
        depH,
        depM,
      );

      const diffMs = depTime.getTime() - arrTime.getTime();
      return diffMs > 0 && diffMs <= 24 * 60 * 60 * 1000;
    } catch (e) {
      return false;
    }
  }

  return false;
};

const calculateLayoverTime = (currentFlight: any, nextFlight: any): string => {
  try {
    let arrDateStr = currentFlight.date;
    if (currentFlight.notes) {
      try {
        const parsedNotes = JSON.parse(currentFlight.notes);
        if (parsedNotes.arrivalDate) {
          arrDateStr = parsedNotes.arrivalDate;
        }
      } catch (e) {
        // ignore
      }
    }

    const arrDate = new Date(arrDateStr);
    const depDate = new Date(nextFlight.date);

    const [arrH, arrM] = (currentFlight.arrivalTime || "00:00")
      .split(":")
      .map(Number);
    const [depH, depM] = (nextFlight.departTime || "00:00")
      .split(":")
      .map(Number);

    const arrTime = new Date(
      arrDate.getFullYear(),
      arrDate.getMonth(),
      arrDate.getDate(),
      arrH,
      arrM,
    );
    const depTime = new Date(
      depDate.getFullYear(),
      depDate.getMonth(),
      depDate.getDate(),
      depH,
      depM,
    );

    const diffMs = depTime.getTime() - arrTime.getTime();
    if (diffMs <= 0) return "";

    const totalMins = Math.floor(diffMs / 60000);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;

    if (hrs === 0) {
      return `${mins}m`;
    }
    return `${hrs}h ${mins}m`;
  } catch (e) {
    return "";
  }
};

const parseTimeStr = (timeStr: string) => {
  if (!timeStr) return 0;
  const t = timeStr.trim().toUpperCase();
  const firstPart = t.split('-')[0].trim();
  const isPM = firstPart.includes('P');
  const isAM = firstPart.includes('A');
  let raw = firstPart.replace(/[APM:\s]/g, '');
  if (raw.indexOf(':') !== -1) {
    const parts = raw.split(':');
    let hours = parseInt(parts[0], 10) || 0;
    const minutes = parseInt(parts[1], 10) || 0;
    if (isPM && hours < 12) hours += 12;
    if (isAM && hours === 12) hours = 0;
    return (hours * 60) + minutes;
  }
  let rawDigits = firstPart.replace(/[APM:\s:]/g, '');
  if (rawDigits.length === 3) rawDigits = "0" + rawDigits;
  if (rawDigits.length < 4) {
    const parsed = parseInt(rawDigits, 10);
    return isNaN(parsed) ? 0 : parsed * 60;
  }
  let hours = parseInt(rawDigits.substring(0, 2), 10) || 0;
  const minutes = parseInt(rawDigits.substring(2, 4), 10) || 0;
  if (isPM && hours < 12) hours += 12;
  if (isAM && hours === 12) hours = 0;
  return (hours * 60) + (isNaN(minutes) ? 0 : minutes);
};

interface BookingManagerProps {
  isOpen: boolean;
  bookingId?: string | null;
  bookingReference?: string;
  onClose: () => void;
}

export default function BookingManager({
  isOpen,
  bookingId,
  bookingReference,
  onClose,
}: BookingManagerProps) {
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const [isPnrModalOpen, setIsPnrModalOpen] = useState(false);
  const [pnrModalStep, setPnrModalStep] = useState<"pnr" | "form" | "search">(
    "pnr",
  );
  const [editingFlight, setEditingFlight] = useState<any | null>(null);
  const [isPassengerModalOpen, setIsPassengerModalOpen] = useState(false);
  const [editingPassenger, setEditingPassenger] = useState<any | null>(null);
  const [isHotelModalOpen, setIsHotelModalOpen] = useState(false);
  const [editingAccommodation, setEditingAccommodation] = useState<any | null>(
    null,
  );
  const [isAdjustPriceModalOpen, setIsAdjustPriceModalOpen] = useState(false);
  const [adjustingAccommodation, setAdjustingAccommodation] = useState<any | null>(
    null,
  );
  const [adjustingService, setAdjustingService] = useState<{
    type: ServiceAdjustmentType;
    data: any;
  } | null>(null);
  const [isTransportModalOpen, setIsTransportModalOpen] = useState(false);
  const [editingTransport, setEditingTransport] = useState<any | null>(null);
  const [showPrintDropdown, setShowPrintDropdown] = useState(false);
  const [isVisaModalOpen, setIsVisaModalOpen] = useState(false);
  const [editingVisa, setEditingVisa] = useState<any | null>(null);
  const [isAdditionalModalOpen, setIsAdditionalModalOpen] = useState(false);
  const [editingAdditional, setEditingAdditional] = useState<any | null>(null);
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [isRefundRequestModalOpen, setIsRefundRequestModalOpen] = useState(false);
  const [isDirectRefundModalOpen, setIsDirectRefundModalOpen] = useState(false);
  const [isTicketOrderModalOpen, setIsTicketOrderModalOpen] = useState(false);
  const [ticketOrderPnr, setTicketOrderPnr] = useState<string>("ALL");
  const [ticketOrderPassengerIds, setTicketOrderPassengerIds] = useState<string[]>([]);
  const [ticketOrderGdsText, setTicketOrderGdsText] = useState("");
  const [isMissingPassportModalOpen, setIsMissingPassportModalOpen] = useState(false);
  const [ticketOrderNotes, setTicketOrderNotes] = useState("");
  const [isSendingTicketOrder, setIsSendingTicketOrder] = useState(false);
  const ticketOrderPrintRef = useRef<HTMLDivElement>(null);
  const [isInstallmentModalOpen, setIsInstallmentModalOpen] = useState(false);
  const [editingInstallment, setEditingInstallment] = useState<any | null>(null);
  const [installmentForm, setInstallmentForm] = useState({
    title: "",
    amount: "",
    dueDate: "",
    notes: "",
  });
  const [isAutoSplitModalOpen, setIsAutoSplitModalOpen] = useState(false);
  const [autoSplitCount, setAutoSplitCount] = useState<number>(3);
  const [autoSplitMode, setAutoSplitMode] = useState<"PENDING" | "TOTAL">("PENDING");

  const handleUpdateFlightStatus = async (flightId: string, newStatus: string) => {
    if (!booking) return;
    const toastId = toast.loading(`Updating flight status to ${newStatus.replace(/_/g, " ")}...`);
    try {
      await apiClient.patch(`/bookings/${booking.id}/flights/${flightId}`, {
        status: newStatus,
        issueDate: newStatus === "TICKET_ISSUED" ? new Date().toISOString() : undefined,
      });
      toast.success(`Flight marked as ${newStatus.replace(/_/g, " ")}`, { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to update flight status", { id: toastId });
    }
  };

  const handleUpdatePnrStatus = async (pnrKey: string, newStatus: string) => {
    if (!booking) return;
    const toastId = toast.loading(`Updating PNR ${pnrKey} to ${newStatus.replace(/_/g, " ")}...`);
    try {
      await apiClient.patch(`/bookings/${booking.id}/flights-status`, {
        pnr: pnrKey,
        status: newStatus,
        issueDate: newStatus === "TICKET_ISSUED" ? new Date().toISOString() : undefined,
      });
      toast.success(`PNR ${pnrKey} marked as ${newStatus.replace(/_/g, " ")}`, { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to update PNR status", { id: toastId });
    }
  };

  const formatGdsFlightText = (pnr: string, flights: any[], passengers: any[]) => {
    const lines: string[] = [];
    const sortedFlights = sortFlightsChronologically(flights || []);
    const pnrsFromFlights = Array.from(
      new Set(
        sortedFlights
          .map((f: any) => String(f.pnr || "").trim().toUpperCase())
          .filter(Boolean)
      )
    );
    let activePnrs: string[] = [];
    if (pnr && pnr !== "ALL" && pnr !== "GROUP") {
      if (pnr.includes(",")) {
        activePnrs = pnr.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      } else {
        activePnrs = [pnr.trim().toUpperCase()];
      }
    } else if (pnrsFromFlights.length > 0) {
      activePnrs = pnrsFromFlights;
    } else {
      activePnrs = [pnr ? pnr.trim().toUpperCase() : "PENDING"];
    }

    // Place all active PNRs on the same line separated with 10 spaces
    lines.push(activePnrs.join("          "));

    const paxFormatted: string[] = [];
    (passengers || []).forEach((p: any, idx: number) => {
      const numPrefix = `${idx + 1}.1`;
      const lastName = (p.lastName || "PAX").trim().toUpperCase().replace(/\s+/g, "");
      const firstName = (p.firstName || "").trim().toUpperCase().replace(/\s+/g, "");
      const title = (p.title || "").trim().toUpperCase().replace(/\./g, "");
      const isInfant = (p.age || "").toLowerCase().includes("infant");
      const isChild = (p.age || "").toLowerCase().includes("child");
      if (isInfant) {
        paxFormatted.push(`${numPrefix}I/${lastName}/${firstName} ${title || "INF"}`);
      } else if (isChild) {
        const match = (p.age || "").match(/\d+/);
        const childAge = match ? match[0].padStart(2, "0") : "";
        paxFormatted.push(`${numPrefix}${lastName}/${firstName} ${title || "MSTR"}${childAge ? `*P-C${childAge}` : "*CHD"}`);
      } else {
        paxFormatted.push(`${numPrefix}${lastName}/${firstName} ${title || "MR"}`);
      }
    });

    for (let i = 0; i < paxFormatted.length; i += 2) {
      if (i + 1 < paxFormatted.length) {
        lines.push(`${paxFormatted[i]} ${paxFormatted[i + 1]}`);
      } else {
        lines.push(paxFormatted[i]);
      }
    }

    const extractAirportCode = (str: string) => {
      if (!str) return "XXX";
      const match = str.match(/\(([^)]+)\)/);
      if (match) return match[1].toUpperCase();
      const clean = str.trim().toUpperCase();
      return clean.length === 3 ? clean : clean.substring(0, 3);
    };

    const formatGdsDate = (d: any) => {
      if (!d) return "01JAN";
      try {
        const dateObj = new Date(d);
        const day = String(dateObj.getDate()).padStart(2, "0");
        const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
        const mon = months[dateObj.getMonth()] || "JAN";
        return `${day}${mon}`;
      } catch {
        return "01JAN";
      }
    };

    const formatDayOfWeek = (d: any) => {
      if (!d) return "";
      try {
        const days = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        return days[new Date(d).getDay()] || "";
      } catch {
        return "";
      }
    };

    const formatGdsTime = (timeStr?: string) => {
      if (!timeStr) return "TBA";
      const raw = timeStr.trim().toUpperCase();
      const isPM = raw.includes("PM");
      const isAM = raw.includes("AM");
      const digits = raw.replace(/[^0-9]/g, "");
      if (digits.length === 4) {
        let hours = parseInt(digits.substring(0, 2), 10);
        const mins = digits.substring(2, 4);
        if (isPM && hours < 12) hours += 12;
        if (isAM && hours === 12) hours = 0;
        return `${String(hours).padStart(2, "0")}${mins}`;
      }
      if (digits.length === 3) {
        let hours = parseInt(digits.substring(0, 1), 10);
        const mins = digits.substring(1, 3);
        if (isPM && hours < 12) hours += 12;
        if (isAM && hours === 12) hours = 0;
        return `${String(hours).padStart(2, "0")}${mins}`;
      }
      return timeStr.replace(":", "").trim();
    };

    const paxCount = (passengers || []).length || 1;
    sortedFlights.forEach((f: any, idx: number) => {
      const segNum = String(idx + 1).padStart(2, " ");
      const flightNo = (f.flightNo || "PC 1184").trim().toUpperCase();
      const flightClass = (f.flightClass || "Y").trim().toUpperCase().charAt(0) || "Y";
      const dateStr = formatGdsDate(f.date);
      const depCode = extractAirportCode(f.departedFrom || "");
      const arrCode = extractAirportCode(f.arrivedAt || "");
      const depTime = formatGdsTime(f.departTime);
      const arrTime = formatGdsTime(f.arrivalTime);
      const dow = formatDayOfWeek(f.date);
      lines.push(`${segNum} . ${flightNo.padEnd(8, " ")} ${flightClass}  ${dateStr.padEnd(5, " ")} ${depCode}${arrCode} HK${paxCount}  ${depTime.padEnd(5, " ")} ${arrTime.padEnd(5, " ")} O*      ${dow}`);
    });

    return lines.join("\n");
  };

  const openTicketOrderModal = (pnr: string = "ALL") => {
    if (!booking) return;
    const allPax = booking.passengers || [];
    if (allPax.length === 0) {
      toast.error("No passengers registered in this booking.");
      return;
    }

    // Default to assigning all passengers in the booking
    const defaultPaxIds = allPax.map((p: any) => p.id);
    setTicketOrderPassengerIds(defaultPaxIds);

    setTicketOrderPnr(pnr);
    setTicketOrderNotes("");

    const allFlights = sortFlightsChronologically(booking.flightServices || []);
    const activeFlights =
      pnr === "ALL" || !pnr
        ? allFlights
        : allFlights.filter((f: any) => {
            const raw = (f.pnr || "").trim().toUpperCase();
            const target = pnr.trim().toUpperCase();
            return raw === target || raw.split(/[,;\s]+/).map((s: string) => s.trim()).includes(target);
          });
    const uniquePnrs = Array.from(
      new Set(
        activeFlights
          .map((f: any) => String(f.pnr || "").trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const targetPnrVal =
      pnr === "ALL"
        ? (uniquePnrs.length > 0 ? uniquePnrs.join(", ") : "GROUP")
        : pnr;
    setTicketOrderGdsText(formatGdsFlightText(targetPnrVal, activeFlights, allPax));
    setIsTicketOrderModalOpen(true);
  };

  const handleSendTicketOrder = async () => {
    if (!booking) return;
    if (!booking.flightServices || booking.flightServices.length === 0) {
      toast.error("No flight segments registered in this booking to send ticket order.");
      return;
    }

    if (ticketOrderPassengerIds.length === 0) {
      toast.error("Please assign at least one passenger to this ticket order.");
      return;
    }

    // Check if any ASSIGNED passenger is missing passport scan
    const assignedPax = (booking.passengers || []).filter((p: any) =>
      ticketOrderPassengerIds.includes(p.id)
    );
    const missing = assignedPax.filter(
      (p: any) => !p.passportScanKey || !p.passportScanKey.trim(),
    );
    if (missing.length > 0) {
      const missingNames = missing.map((p: any) => `${p.firstName || ''} ${p.lastName || ''}`.trim()).join(", ");
      toast.error(`Missing passport scan for assigned passenger(s): ${missingNames}`);
      setIsMissingPassportModalOpen(true);
      return;
    }

    setIsSendingTicketOrder(true);
    const scopeMsg = ticketOrderPnr === "ALL" ? "Group ticket order (all PNRs)" : `Ticket order for PNR ${ticketOrderPnr}`;
    const toastId = toast.loading(`Sending ${scopeMsg} to office & ticketing team...`);
    try {
      let pdfBase64: string | null = null;
      if (ticketOrderPrintRef.current) {
        try {
          const opt = {
            margin: [6, 8, 6, 8] as [number, number, number, number],
            image: { type: "jpeg" as const, quality: 0.95 },
            html2canvas: { scale: 2, useCORS: true, letterRendering: true, logging: false },
            jsPDF: { unit: "mm" as const, format: "a4" as const, orientation: "portrait" as const },
          };
          pdfBase64 = await html2pdf().set(opt).from(ticketOrderPrintRef.current).outputPdf("datauristring");
        } catch (pdfErr) {
          console.warn("Could not generate client-side PDF, server HTML attachment will be used:", pdfErr);
        }
      }

      await apiClient.post(`/bookings/${booking.id}/send-ticket-order`, {
        customNotes: ticketOrderNotes.trim() || undefined,
        pdfBase64: pdfBase64 || undefined,
        pnr: ticketOrderPnr,
        gdsText: ticketOrderGdsText.trim() || undefined,
        passengerIds: ticketOrderPassengerIds,
      });

      toast.success(
        `${ticketOrderPnr === "ALL" ? "Group ticket order (All PNRs)" : `Ticket order for PNR ${ticketOrderPnr}`} (${assignedPax.length} pax) for booking ${booking.bookingReference} successfully sent to office@terrifictravel.co.uk & ticketing@terrifictravel.co.uk! Status updated to ORDER SENT.`,
        { id: toastId, duration: 6000 },
      );
      setIsTicketOrderModalOpen(false);
      setTicketOrderNotes("");
      setTicketOrderGdsText("");
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
      queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message || "Failed to send ticket order email.",
        { id: toastId },
      );
    } finally {
      setIsSendingTicketOrder(false);
    }
  };

  const isAdmin =
    user?.roles?.some((r: string) => {
      const normalized = String(r).toUpperCase().replace(/[\s_-]+/g, "");
      return ["ADMIN", "SUPERADMIN", "MANAGER", "BRANCHMANAGER", "ADMINISTRATOR"].includes(normalized);
    }) || false;

  const handleDeleteTransaction = async (txId: string, amount: number) => {
    if (!booking) return;

    if (!isAdmin) {
      toast.error("Only Admins are authorized to delete transaction history.");
      return;
    }

    if (
      !window.confirm(
        `Are you sure you want to delete this payment transaction of ${formatCurrency(
          Math.abs(amount),
        )}? This will remove the record and update financial balances everywhere.`,
      )
    ) {
      return;
    }

    const toastId = toast.loading("Deleting transaction...");
    try {
      await apiClient.delete(`/bookings/${booking.id}/transactions/${txId}`);
      toast.success(
        "Transaction deleted successfully and financial balances updated!",
        { id: toastId },
      );
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["financials"] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["ledgers"] });
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message || "Failed to delete transaction",
        { id: toastId },
      );
    }
  };

  const handleDeletePassenger = async (passengerId: string) => {
    if (!booking) return;
    const passenger = booking.passengers?.find(
      (p: any) => p.id === passengerId,
    );
    if (!passenger) return;

    const isLeader = passenger.role === "Leader";
    const msg = isLeader
      ? "Warning: You are deleting the Lead Passenger. This booking will no longer have a leader. Are you sure you want to proceed?"
      : "Are you sure you want to delete this passenger?";

    if (!window.confirm(msg)) return;

    const toastId = toast.loading("Deleting passenger...");
    try {
      await apiClient.delete(
        `/bookings/${booking.id}/passengers/${passengerId}`,
      );
      toast.success("Passenger deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
      queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to delete passenger", {
        id: toastId,
      });
    }
  };

  const handleDeleteVendorPayment = async (paymentId: string) => {
    if (!booking) return;
    
    if (!window.confirm("Are you sure you want to permanently delete this vendor payment record?")) return;

    const toastId = toast.loading("Deleting vendor payment...");
    try {
      await apiClient.delete(
        `/bookings/${booking.id}/vendor-payments/${paymentId}`,
      );
      toast.success("Vendor payment deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to delete vendor payment", {
        id: toastId,
      });
    }
  };

  const handleDeleteFlight = async (flightServiceId: string) => {
    if (!booking) return;
    if (
      !window.confirm(
        "Are you sure you want to delete this flight service segment?",
      )
    )
      return;

    const toastId = toast.loading("Deleting flight service...");
    try {
      await apiClient.delete(
        `/bookings/${booking.id}/flights/${flightServiceId}`,
      );
      toast.success("Flight service deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
      queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete flight service",
        { id: toastId },
      );
    }
  };

  const handleDeleteAccommodation = async (accommodationId: string) => {
    if (!booking) return;
    if (
      !window.confirm("Are you sure you want to delete this hotel reservation?")
    )
      return;

    const toastId = toast.loading("Deleting hotel reservation...");
    try {
      await apiClient.delete(
        `/bookings/${booking.id}/accommodations/${accommodationId}`,
      );
      toast.success("Hotel reservation deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
      queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete hotel reservation",
        { id: toastId },
      );
    }
  };

  const handleDeleteTransport = async (transportId: string) => {
    if (!booking) return;
    if (
      !window.confirm("Are you sure you want to delete this transport service?")
    )
      return;

    const toastId = toast.loading("Deleting transport service...");
    try {
      await apiClient.delete(
        `/bookings/${booking.id}/transports/${transportId}`,
      );
      toast.success("Transport service deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete transport service",
        { id: toastId },
      );
    }
  };

  const handleDeleteVisa = async (visaServiceId: string) => {
    if (!booking) return;
    if (!window.confirm("Are you sure you want to delete this visa service?"))
      return;

    const toastId = toast.loading("Deleting visa service...");
    try {
      await apiClient.delete(`/bookings/${booking.id}/visas/${visaServiceId}`);
      toast.success("Visa service deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete visa service",
        { id: toastId },
      );
    }
  };

  const handleDeleteAdditional = async (serviceId: string) => {
    if (!booking) return;
    if (
      !window.confirm(
        "Are you sure you want to delete this additional service?",
      )
    )
      return;

    const toastId = toast.loading("Deleting additional service...");
    try {
      await apiClient.delete(
        `/bookings/${booking.id}/additional-services/${serviceId}`,
      );
      toast.success("Additional service deleted successfully", { id: toastId });
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete additional service",
        { id: toastId },
      );
    }
  };

  const [openSections, setOpenSections] = useState({
    financial: true,
    editDetails: true,
    transactions: true,
    vendorPayments: true,
    flights: true,
    passengers: true,
    accommodation: true,
    transportation: true,
    visa: true,
    additional: true,
    documents: true,
  });

  const toggle = (sec: keyof typeof openSections) =>
    setOpenSections((prev) => ({ ...prev, [sec]: !prev[sec] }));

  // Edit booking details state
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [isPrintTicketModalOpen, setIsPrintTicketModalOpen] = useState(false);
  const [printTicketSelectedFlight, setPrintTicketSelectedFlight] = useState<
    any | null
  >(null);
  const [printTicketSelectedPassenger, setPrintTicketSelectedPassenger] =
    useState<string>("all");
  const [printTicketSelectedAirline, setPrintTicketSelectedAirline] = useState<string>("all");
  const [printTicketSplitByAirline, setPrintTicketSplitByAirline] = useState<boolean>(false);
  const [printTicketGroupByNationality, setPrintTicketGroupByNationality] = useState<boolean>(false);
  const [printTicketDocType, setPrintTicketDocType] = useState<"eticket" | "full_package" | "hotel_voucher" | "agent_copy">("eticket");
  const [printTicketSelectedNationality, setPrintTicketSelectedNationality] = useState<string>("all");
  const [printTicketSplitByNationality, setPrintTicketSplitByNationality] = useState<boolean>(false);
  const [printTicketFlightScope, setPrintTicketFlightScope] = useState<"single" | "all">("all");
  const [expandedTx, setExpandedTx] = useState<Record<string, boolean>>({});
  const [isHtmlEditorOpen, setIsHtmlEditorOpen] = useState(false);
  const [htmlEditorContent, setHtmlEditorContent] = useState("");
  const [htmlEditorTitle, setHtmlEditorTitle] = useState("");
  const [editTotalPrice, setEditTotalPrice] = useState("");
  const [editPaidAmount, setEditPaidAmount] = useState("");
  const [editRemainingAmount, setEditRemainingAmount] = useState("");
  const [editAgentId, setEditAgentId] = useState("");
  const [editBookingDate, setEditBookingDate] = useState("");
  const [editDepartureDate, setEditDepartureDate] = useState("");
  const [editLeadPassengerName, setEditLeadPassengerName] = useState("");

  const calculateBookingAmounts = (b: any) => {
    if (!b) return { total: 0, paid: 0, remaining: 0, refund: 0 };
    const isCustomerTx = (tx: any) => {
      if (!tx) return false;
      const methodLower = (tx.paymentMethod || tx.method || "").toLowerCase();
      if (
        methodLower.includes("vendor") ||
        methodLower.includes("discount") ||
        methodLower.includes("agent") ||
        methodLower.includes("payout")
      ) {
        return false;
      }
      if (!tx.notes) return true;
      const notesLower = tx.notes.toLowerCase();
      if (
        notesLower.includes("vendor") ||
        notesLower.includes("discount") ||
        notesLower.includes("agent") ||
        notesLower.includes("payout") ||
        notesLower.includes("refund from vendor")
      ) {
        return false;
      }
      return true;
    };
    const clientTxs = b.transactions?.filter(isCustomerTx) || [];
    const clientTxSum = clientTxs.reduce(
      (sum: number, tx: any) => sum + (Number(tx.amount) || 0),
      0
    );
    const total = Number(b.totalPrice) || 0;
    const refund = Number(b.refundAmount) || 0;
    const effectiveTotal = Math.max(0, total - refund);
    const paid = clientTxSum > 0 ? clientTxSum : (Number(b.paidAmount) || 0);
    const remaining = Math.max(0, effectiveTotal - paid);
    return {
      total: Math.round(total * 100) / 100,
      effectiveTotal: Math.round(effectiveTotal * 100) / 100,
      paid: Math.round(paid * 100) / 100,
      remaining: Math.round(remaining * 100) / 100,
      refund: Math.round(refund * 100) / 100,
    };
  };

  const populateEditState = (b: any) => {
    if (!b) return;
    const leadPax = b.passengers?.find((p: any) => p.role === 'Leader') || b.passengers?.[0];
    const leadPaxName = leadPax ? `${leadPax.firstName || ''} ${leadPax.lastName || ''}`.trim() : '';
    const amounts = calculateBookingAmounts(b);

    setEditTotalPrice(amounts.total > 0 ? amounts.total.toFixed(2) : "");
    setEditPaidAmount(amounts.paid >= 0 ? amounts.paid.toFixed(2) : "");
    setEditRemainingAmount(amounts.remaining >= 0 ? amounts.remaining.toFixed(2) : "");
    setEditAgentId(b.agentId ?? "");
    setEditBookingDate(
      b.bookingDate
        ? new Intl.DateTimeFormat("en-CA", {
            timeZone: "Europe/London",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date(b.bookingDate))
        : "",
    );
    setEditDepartureDate(
      b.departureDate
        ? new Date(b.departureDate).toISOString().split("T")[0]
        : "",
    );
    setEditLeadPassengerName(leadPaxName);
  };

  const startEditing = () => {
    populateEditState(booking);
    setIsEditingDetails(true);
  };

  const cancelEditing = () => {
    setIsEditingDetails(false);
  };

  // Fetch templates for print rendering
  const { data: dbTemplates } = useQuery({
    queryKey: ["templates"],
    queryFn: async () => {
      const res = await apiClient.get("/templates");
      return res.data.data;
    },
    staleTime: 5 * 60 * 1000,
  });

  const getTemplateContent = (type: string) => {
    const t = dbTemplates?.find(
      (x: any) => x.templateType.toUpperCase() === type.toUpperCase(),
    );
    return t?.htmlContent || "";
  };

  // Fetch agents for the agent selector
  const { data: agentsList } = useQuery({
    queryKey: ["agents"],
    queryFn: async () => {
      const res = await apiClient.get("/agents");
      return res.data.data.items || [];
    },
    enabled: isOpen,
  });

  // Fetch real booking information
  const {
    data: booking,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["booking", bookingId],
    queryFn: async () => {
      if (!bookingId) return null;
      const res = await apiClient.get(`/bookings/${bookingId}`);
      return res.data.data;
    },
    enabled: !!bookingId && isOpen,
  });

  const userFullName = [user?.firstName, user?.lastName]
    .filter(Boolean)
    .join(" ");
  const isAdminUser =
    isAdmin ||
    user?.roles?.some((r: string) => {
      const normalized = String(r).toUpperCase().replace(/[\s_-]+/g, "");
      return ["ADMIN", "SUPERADMIN", "ADMINISTRATOR", "ROOT"].includes(normalized);
    });

  const isFlightExecutive = !isAdminUser && user?.roles?.some((r: string) => {
    const normalized = String(r).toUpperCase().replace(/[\s_-]+/g, "");
    return normalized === "FLIGHTEXECUTIVE";
  });

  const isManagerUser = !isAdminUser && user?.roles?.some((r: string) => {
    const normalized = String(r).toUpperCase().replace(/[\s_-]+/g, "");
    return ["MANAGER", "BRANCHMANAGER"].includes(normalized);
  });

  const isBookingOwner =
    booking?.createdById === user?.id ||
    booking?.assignedToId === user?.id ||
    booking?.userId === user?.id ||
    (!!user?.agentId && !!booking?.agentId && booking?.agentId === user?.agentId) ||
    (!user?.agentId &&
      !!userFullName &&
      !!booking?.agent?.name &&
      booking.agent.name.trim().toLowerCase() === userFullName.trim().toLowerCase()) ||
    (!!user?.email &&
      !!booking?.agent?.email &&
      booking.agent.email.trim().toLowerCase() === user.email.trim().toLowerCase());

  const { can } = usePermission();
  const hasEditAnyPermission = can("bookings:edit_any");
  const hasManageFlightsPermission = can("flights:manage");

  const isLocked = booking?.lockedStatus === "LOCKED" || booking?.isLocked === true;

  // canEdit: admins always can; non-admins if booking is not locked AND they either own it or have PBAC 'bookings:edit_any'.
  const isOwner = isAdminUser || (!isLocked && (isBookingOwner || hasEditAnyPermission));
  // canEditFlights: Admins, or non-locked Booking Owners / Flight Executives / users with 'bookings:edit_any' or 'flights:manage'
  const canEditFlights =
    isAdminUser ||
    (!isLocked && (isBookingOwner || isFlightExecutive || hasEditAnyPermission || hasManageFlightsPermission));
  // Alias for explicit intent
  const canEdit = isOwner;

  // Hide margin/profit from agents viewing OTHER agents' bookings
  // Flight Executives are strictly prohibited from viewing agent margin or profit across all bookings
  // Admins, Managers, and booking owner agents can view margin and profit
  const isAgent =
    !!user?.roles?.length &&
    !user?.roles?.some((r: string) => {
      const normalized = String(r).toUpperCase().replace(/[\s_-]+/g, "");
      return ["ADMIN", "SUPERADMIN", "SUPER_ADMIN", "ADMINISTRATOR", "MANAGER", "BRANCHMANAGER", "FLIGHTEXECUTIVE"].includes(normalized);
    });
  const canViewMarginProfit = !isFlightExecutive && (isAdminUser || isManagerUser || isBookingOwner);

  const disableAgentField = !isAdminUser && !isManagerUser;

  // Passenger counts by category (Adult, Child, Youth, Infant)
  const passengerCounts = useMemo(() => {
    const passengers: any[] = booking?.passengers || [];
    let adult = 0;
    let youth = 0;
    let child = 0;
    let infant = 0;

    passengers.forEach((p) => {
      const cat = (p.age || "").trim().toLowerCase();
      if (cat.startsWith("infant")) {
        infant++;
      } else if (cat.startsWith("child")) {
        child++;
      } else if (cat.startsWith("youth")) {
        youth++;
      } else {
        adult++;
      }
    });

    return {
      total: passengers.length,
      adult,
      youth,
      child,
      infant,
    };
  }, [booking?.passengers]);

  const installmentInfo = useMemo(() => {
    if (!booking) {
      return {
        hasInstallments: false,
        installments: [],
        nextDueDate: null,
        nextDueAmount: 0,
        nextDueTitle: null,
        planStatus: "INCOMPLETE",
        completedCount: 0,
        totalCount: 0,
        allCompleted: false,
        hasOverdue: false,
      };
    }
    return computeBookingInstallments(booking);
  }, [booking]);

  // Sync edit state when booking loads
  useEffect(() => {
    if (booking) {
      populateEditState(booking);
    }
  }, [booking?.id]);

  // Mutation: update booking details
  const updateDetailsMutation = useMutation({
    mutationFn: async () => {
      const payload: any = {};
      if (editTotalPrice !== "") payload.totalPrice = Math.round((parseFloat(editTotalPrice) || 0) * 100) / 100;
      if (editPaidAmount !== "") payload.paidAmount = Math.round((parseFloat(editPaidAmount) || 0) * 100) / 100;
      if (editRemainingAmount !== "") payload.remainingAmount = Math.round((parseFloat(editRemainingAmount) || 0) * 100) / 100;
      payload.agentId = editAgentId || null;
      payload.bookingDate = editBookingDate || null;
      payload.departureDate = editDepartureDate || null;
      if (editLeadPassengerName !== undefined) payload.leadPassengerName = editLeadPassengerName;

      const res = await apiClient.patch(`/bookings/${bookingId}`, payload);
      return res.data;
    },
    onSuccess: () => {
      toast.success("Booking details updated!");
      setIsEditingDetails(false);
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to update booking details.",
      );
    },
  });

  // Mutation: toggle margin void / unvoid
  const toggleVoidMutation = useMutation({
    mutationFn: async () => {
      const bId = booking?.id || bookingId;
      return apiClient.patch(`/agent-margins/bookings/${bId}/toggle-void`);
    },
    onSuccess: (res) => {
      const isNowVoided = res.data?.data?.agentMarginVoided;
      toast.success(
        isNowVoided
          ? "Booking margin voided (excluded from commission)."
          : "Booking margin unvoided & restored!"
      );
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margin-bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to update booking void status."
      );
    },
  });

  // Mutation: Toggle installment plan
  const toggleInstallmentPlanMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const bId = booking?.id || bookingId;
      return apiClient.patch(`/bookings/${bId}/installment-plan/toggle`, { enabled });
    },
    onSuccess: (res) => {
      toast.success(
        res.data?.data?.hasInstallments
          ? "Installment plan enabled."
          : "Installment plan disabled."
      );
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to toggle installment plan."
      );
    },
  });

  // Mutation: Create installment
  const createInstallmentMutation = useMutation({
    mutationFn: async (data: { title: string; amount: number; dueDate: string; notes?: string }) => {
      const bId = booking?.id || bookingId;
      return apiClient.post(`/bookings/${bId}/installments`, data);
    },
    onSuccess: () => {
      toast.success("Installment created successfully.");
      setIsInstallmentModalOpen(false);
      setInstallmentForm({ title: "", amount: "", dueDate: "", notes: "" });
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to create installment."
      );
    },
  });

  // Mutation: Update installment
  const updateInstallmentMutation = useMutation({
    mutationFn: async ({
      installmentId,
      data,
    }: {
      installmentId: string;
      data: { title?: string; amount?: number; dueDate?: string; notes?: string };
    }) => {
      const bId = booking?.id || bookingId;
      return apiClient.put(`/bookings/${bId}/installments/${installmentId}`, data);
    },
    onSuccess: () => {
      toast.success("Installment updated successfully.");
      setIsInstallmentModalOpen(false);
      setEditingInstallment(null);
      setInstallmentForm({ title: "", amount: "", dueDate: "", notes: "" });
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to update installment."
      );
    },
  });

  // Mutation: Delete installment
  const deleteInstallmentMutation = useMutation({
    mutationFn: async (installmentId: string) => {
      const bId = booking?.id || bookingId;
      return apiClient.delete(`/bookings/${bId}/installments/${installmentId}`);
    },
    onSuccess: () => {
      toast.success("Installment removed.");
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to delete installment."
      );
    },
  });

  // Mutation: Auto-split installment plan
  const autoSplitMutation = useMutation({
    mutationFn: async (payload: { numberOfInstallments: number; splitMode: "PENDING" | "TOTAL" }) => {
      const bId = booking?.id || bookingId;
      return apiClient.post(`/bookings/${bId}/installment-plan/auto-split`, payload);
    },
    onSuccess: () => {
      toast.success(`Generated ${autoSplitCount}-part installment plan.`);
      setIsAutoSplitModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to auto-split installment plan."
      );
    },
  });

  const handlePayAdditionalMargin = async (serviceType: string, adjustmentId: string) => {
    if (
      !window.confirm(
        "Are you sure you want to record payout of this additional agent margin? This will record an AGENT PAYOUT transaction and update the agent ledger."
      )
    ) {
      return;
    }
    const bId = booking?.id || bookingId;
    try {
      await apiClient.post(`/bookings/${bId}/adjustments/${serviceType}/${adjustmentId}/pay-margin`);
      toast.success("Additional agent margin paid successfully!");
      queryClient.invalidateQueries({ queryKey: ["booking", bId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message ||
          err.response?.data?.error ||
          "Failed to pay additional margin."
      );
    }
  };

  const handleDeleteAdjustment = async (serviceType: string, adjustmentId: string) => {
    if (
      !window.confirm(
        "Are you sure you want to remove this price adjustment from the booking? The service price will be reverted back to its baseline price, and all financial totals will be recalculated."
      )
    ) {
      return;
    }
    const bId = booking?.id || bookingId;
    try {
      await apiClient.delete(`/bookings/${bId}/adjustments/${serviceType}/${adjustmentId}`);
      toast.success("Price adjustment removed successfully!");
      queryClient.invalidateQueries({ queryKey: ["booking", bId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message ||
          err.response?.data?.error ||
          "Failed to remove price adjustment."
      );
    }
  };

  const handlePayRefundAdditionalMargin = async () => {
    if (
      !window.confirm(
        `Are you sure you want to record payout of this additional agent margin of ${formatCurrency(refundAdditionalMargin)} for the refund surplus? This will record an AGENT PAYOUT transaction and update the agent ledger.`
      )
    ) {
      return;
    }
    const bId = booking?.id || bookingId;
    try {
      await apiClient.post(`/bookings/${bId}/refund-surplus/pay-margin`, {
        amount: refundAdditionalMargin,
        notes: `Additional Agent Margin Payout for Refund Surplus: ${formatCurrency(refundAdditionalMargin)}`,
      });
      toast.success("Additional agent margin paid successfully!");
      queryClient.invalidateQueries({ queryKey: ["booking", bId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
    } catch (err: any) {
      toast.error(
        err.response?.data?.message ||
          err.response?.data?.error ||
          "Failed to pay additional margin."
      );
    }
  };

  if (isLoading) {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={`Booking #${bookingReference || "Details"}`}
        maxWidth="4xl"
      >
        <div className="flex flex-col items-center justify-center py-16 space-y-3">
          <Loader2 className="animate-spin text-primary w-8 h-8" />
          <p className="text-[13px] font-bold text-muted-foreground">
            Fetching booking details...
          </p>
        </div>
      </Modal>
    );
  }

  if (error || !booking) {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Error Loading Booking"
        maxWidth="4xl"
      >
        <div className="flex flex-col items-center justify-center py-16 text-center px-4 space-y-3">
          <AlertCircle className="text-destructive w-10 h-10" />
          <div>
            <h3 className="font-bold text-foreground text-[13px]">
              Failed to load booking information
            </h3>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              Please try again or contact your administrator.
            </p>
          </div>
          <button
            onClick={onClose}
            className="px-3 py-1.5 bg-secondary text-foreground rounded-lg font-bold text-[13px] hover:bg-secondary/80 transition-all"
          >
            Close
          </button>
        </div>
      </Modal>
    );
  }

  // Helper functions for matching slabs and calculating margins
  const getCommissionRate = (price: number, slabs: any[]) => {
    if (!slabs || slabs.length === 0) return 0;
    const slab = slabs.find(
      (s: any) =>
        price >= s.minSales && (s.maxSales === null || price <= s.maxSales),
    );
    if (slab) return slab.commissionRate;

    // Fallback: if price exceeds the highest slab's maxSales, use the rate of the slab with the highest minSales
    const highestSlab = slabs.reduce((prev: any, current: any) =>
      prev.minSales > current.minSales ? prev : current,
    );
    if (price > highestSlab.minSales) {
      return highestSlab.commissionRate;
    }
    return 0;
  };

  const calculateMargin = (price: number, profit: number, slabs: any[]) => {
    const rate = getCommissionRate(price, slabs);
    return profit * (rate / 100);
  };

  // Financial Calculations
  const isCustomerTransaction = (tx: any) => {
    if (!tx) return false;
    const methodLower = (tx.paymentMethod || tx.method || "").toLowerCase();
    if (
      methodLower.includes("vendor") ||
      methodLower.includes("discount") ||
      methodLower.includes("agent") ||
      methodLower.includes("payout") ||
      methodLower.includes("fee") ||
      methodLower.includes("charge")
    ) {
      return false;
    }
    if (!tx.notes) return true;
    const notesLower = tx.notes.toLowerCase();
    if (
      notesLower.includes("vendor") ||
      notesLower.includes("discount") ||
      notesLower.includes("agent") ||
      notesLower.includes("payout") ||
      notesLower.includes("refund from vendor") ||
      notesLower.includes("credit card charge") ||
      notesLower.includes("card payment charge") ||
      notesLower.includes("cc charge")
    ) {
      return false;
    }
    return true;
  };

  const clientTransactionsList =
    booking.transactions?.filter(isCustomerTransaction) || [];

  const clientTxSum = clientTransactionsList.reduce(
    (sum: number, tx: any) => sum + (Number(tx.amount) || 0),
    0,
  );

  const cardPaymentCharges = resolveCardPaymentCharges(booking);
  const rawTotalPrice = booking.totalPrice || 0;
  const installmentSum =
    booking.installments?.reduce(
      (s: number, inst: any) => s + (Number(inst.amount) || 0),
      0,
    ) || 0;
  // Ensure credit card charges do not minus from Total Payment
  const totalPrice =
    installmentSum > 0 &&
    cardPaymentCharges > 0 &&
    Math.abs(installmentSum - (rawTotalPrice + cardPaymentCharges)) < 0.05
      ? installmentSum
      : rawTotalPrice;

  const clientRefund = booking.refundAmount || 0;
  // Effective contract price after client refunds / credit notes
  const effectiveTotalPrice = Math.max(0, totalPrice - clientRefund);

  // Net cash received from client
  const paidAmount = clientTxSum > 0 ? clientTxSum : (booking.paidAmount || 0);

  // Gross client cash inflow before refunds
  const grossClientPaid =
    clientTransactionsList
      .filter((tx: any) => (Number(tx.amount) || 0) > 0)
      .reduce((sum: number, tx: any) => sum + (Number(tx.amount) || 0), 0) || paidAmount;

  // Client Pending / Balance Due is based on effective total price minus net received
  const remainingAmount = Math.max(0, effectiveTotalPrice - paidAmount);

  // Vendor Cost Calculations
  const accommodationsCost =
    booking.accommodations?.reduce(
      (sum: number, acc: any) => sum + acc.price,
      0,
    ) || 0;
  const flightsCost =
    booking.flightServices?.reduce(
      (sum: number, fs: any) => sum + fs.price,
      0,
    ) || 0;
  const transportsCost =
    booking.transportServices?.reduce(
      (sum: number, ts: any) => sum + ts.price,
      0,
    ) || 0;
  const visasCost =
    booking.visaServices?.reduce((sum: number, vs: any) => sum + vs.price, 0) ||
    0;
  const additionalServicesCost =
    booking.additionalServices?.reduce(
      (sum: number, as: any) => sum + as.servicePrice,
      0,
    ) || 0;

  const totalVendorCost =
    booking.bookingVendorPayments && booking.bookingVendorPayments.length > 0
      ? booking.bookingVendorPayments.reduce(
          (sum: number, p: any) => sum + (p.originalCost || 0),
          0,
        )
      : accommodationsCost +
        flightsCost +
        transportsCost +
        visasCost +
        additionalServicesCost;

  // Refund Calculations
  const accommodationsRefund =
    booking.accommodations?.reduce(
      (sum: number, acc: any) => sum + (acc.refundAmount || 0),
      0,
    ) || 0;
  const flightsRefund =
    booking.flightServices?.reduce(
      (sum: number, fs: any) => sum + (fs.refundAmount || 0),
      0,
    ) || 0;
  const transportsRefund =
    booking.transportServices?.reduce(
      (sum: number, ts: any) => sum + (ts.refundAmount || 0),
      0,
    ) || 0;
  const visasRefund =
    booking.visaServices?.reduce(
      (sum: number, vs: any) => sum + (vs.refundAmount || 0),
      0,
    ) || 0;

  const totalVendorRefund =
    accommodationsRefund + flightsRefund + transportsRefund + visasRefund;

  const rawProfit =
    totalPrice -
    clientRefund -
    (totalVendorCost - totalVendorRefund) -
    cardPaymentCharges;

  // Potential Margin
  const potentialMargin =
    booking.agentId && booking.agent
      ? calculateMargin(totalPrice, rawProfit, booking.agent.slabs)
      : 0;

  const potentialRate =
    booking.agentId && booking.agent
      ? getCommissionRate(totalPrice, booking.agent.slabs)
      : 0;

  // Calculate Agent Margin: if rawProfit <= 0 or if deducting commission would make profit negative/zero, margin is 0
  let agentMargin = 0;
  let agentCommissionRate = 0;

  if (rawProfit > 0) {
    if (rawProfit - potentialMargin <= 0) {
      agentMargin = 0;
      agentCommissionRate = 0;
    } else {
      agentMargin = potentialMargin;
      agentCommissionRate = potentialRate;
    }
  }

  const originalAgentMargin = agentMargin;

  const hasAgentPayout = booking.transactions?.some(
    (tx: any) => tx.paymentMethod === "AGENT PAYOUT" || tx.paymentMethod === "AGENT_PAYOUT"
  ) || (booking.agentMargin && booking.agentMargin.status === "PAID");

  if (hasAgentPayout || booking.agentMarginVoided) {
    agentMargin = 0;
  }

  // Price adjustments financial calculations across all 4 services
  const hotelPriceAdjustments: any[] = booking.hotelPriceAdjustments || [];
  const transportPriceAdjustments: any[] = booking.transportPriceAdjustments || [];
  const visaPriceAdjustments: any[] = booking.visaPriceAdjustments || [];
  const additionalServicePriceAdjustments: any[] = booking.additionalServicePriceAdjustments || [];

  const allPriceAdjustments: any[] = [
    ...hotelPriceAdjustments.map((a: any) => ({ ...a, serviceType: 'hotel', serviceCategory: 'Hotel' })),
    ...transportPriceAdjustments.map((a: any) => ({ ...a, serviceType: 'transport', serviceCategory: 'Transfer' })),
    ...visaPriceAdjustments.map((a: any) => ({ ...a, serviceType: 'visa', serviceCategory: 'Visa' })),
    ...additionalServicePriceAdjustments.map((a: any) => ({ ...a, serviceType: 'additional', serviceCategory: 'Additional Service' })),
  ];
  const hasAnyPriceAdjustments = allPriceAdjustments.length > 0;

  // Net Refund Surplus (Vendor Refund retained after Customer Refund)
  const netRefundDifference = Math.max(
    0,
    Math.round((totalVendorRefund - clientRefund) * 100) / 100
  );

  // When vendor refund exceeds client refund, the surplus is retained
  // If agent commission applies, it allocates additional margin and additional profit
  const commissionRate = booking.agentId && booking.agent ? (agentCommissionRate || potentialRate || 0) : 0;
  const refundAdditionalMargin =
    netRefundDifference > 0 && commissionRate > 0
      ? Math.round(netRefundDifference * (commissionRate / 100) * 100) / 100
      : 0;
  const refundAdditionalProfit =
    netRefundDifference > 0
      ? Math.round((netRefundDifference - refundAdditionalMargin) * 100) / 100
      : 0;

  const totalHotelSavedAmount = hotelPriceAdjustments.reduce(
    (sum: number, adj: any) => {
      if (adj.adjustmentType !== 'UPGRADE' && adj.newPrice <= adj.baselinePrice) {
        return sum + (adj.savedAmount || adj.diffAmount || 0);
      }
      return sum;
    },
    0
  );

  const totalHotelIncreasedAmount = hotelPriceAdjustments.reduce(
    (sum: number, adj: any) => {
      if (adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) {
        return sum + (adj.diffAmount || Math.max(0, adj.newPrice - adj.baselinePrice));
      }
      return sum;
    },
    0
  );

  const totalAdditionalProfit =
    allPriceAdjustments.reduce(
      (sum: number, adj: any) => {
        if (adj.adjustmentType !== 'UPGRADE' && adj.newPrice <= adj.baselinePrice) {
          return sum + (adj.additionalProfit || 0);
        }
        return sum;
      },
      0
    ) + refundAdditionalProfit;

  const totalReducedProfit = allPriceAdjustments.reduce(
    (sum: number, adj: any) => {
      if (adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) {
        return sum + (adj.reducedProfit || adj.additionalProfit || adj.diffAmount || 0);
      }
      return sum + (adj.reducedProfit || 0);
    },
    0
  );

  const totalAdditionalMargin =
    allPriceAdjustments.reduce(
      (sum: number, adj: any) => {
        if (adj.adjustmentType !== 'UPGRADE' && adj.newPrice <= adj.baselinePrice) {
          return sum + (adj.additionalMargin || 0);
        }
        return sum;
      },
      0
    ) + refundAdditionalMargin;

  const totalReducedMargin = allPriceAdjustments.reduce(
    (sum: number, adj: any) => {
      if (adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) {
        return sum + (adj.reducedMargin || adj.additionalMargin || 0);
      }
      return sum + (adj.reducedMargin || 0);
    },
    0
  );

  const totalSavedAmount = allPriceAdjustments.reduce(
    (sum: number, adj: any) => {
      if (adj.adjustmentType !== 'UPGRADE' && adj.newPrice <= adj.baselinePrice) {
        return sum + (adj.savedAmount || adj.diffAmount || 0);
      }
      return sum;
    },
    0
  );

  // Check if any service rate increased across the booking
  const hasHotelPriceIncrease = (booking.accommodations || []).some(
    (a: any) => a.isPriceAdjusted && (a.price > (a.originalPrice || a.price))
  ) || hotelPriceAdjustments.some((adj: any) => adj.adjustmentType === 'UPGRADE' || (adj.newPrice > adj.baselinePrice));

  const hasTransportPriceIncrease = (booking.transportServices || []).some(
    (t: any) => t.isPriceAdjusted && (t.price > (t.originalPrice || t.price))
  ) || transportPriceAdjustments.some((adj: any) => adj.adjustmentType === 'UPGRADE' || (adj.newPrice > adj.baselinePrice));

  const hasVisaPriceIncrease = (booking.visaServices || []).some(
    (v: any) => v.isPriceAdjusted && (v.price > (v.originalPrice || v.price))
  ) || visaPriceAdjustments.some((adj: any) => adj.adjustmentType === 'UPGRADE' || (adj.newPrice > adj.baselinePrice));

  const hasAdditionalPriceIncrease = (booking.additionalServices || []).some(
    (a: any) => a.isPriceAdjusted && ((a.servicePrice || a.price) > (a.originalPrice || a.servicePrice || a.price))
  ) || additionalServicePriceAdjustments.some((adj: any) => adj.adjustmentType === 'UPGRADE' || (adj.newPrice > adj.baselinePrice));

  const hasAnyPriceIncrease = hasHotelPriceIncrease || hasTransportPriceIncrease || hasVisaPriceIncrease || hasAdditionalPriceIncrease;

  const totalPriceIncreasedAmount = allPriceAdjustments.reduce((sum: number, adj: any) => {
    if (adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice) {
      return sum + (adj.diffAmount || Math.max(0, adj.newPrice - adj.baselinePrice));
    }
    return sum;
  }, 0) || (
    ((booking.accommodations || []).reduce((sum: number, a: any) => a.price > (a.originalPrice || a.price) ? sum + (a.price - (a.originalPrice || a.price)) : sum, 0)) +
    ((booking.transportServices || []).reduce((sum: number, t: any) => t.price > (t.originalPrice || t.price) ? sum + (t.price - (t.originalPrice || t.price)) : sum, 0)) +
    ((booking.visaServices || []).reduce((sum: number, v: any) => v.price > (v.originalPrice || v.price) ? sum + (v.price - (v.originalPrice || v.price)) : sum, 0)) +
    ((booking.additionalServices || []).reduce((sum: number, a: any) => (a.servicePrice || a.price) > (a.originalPrice || a.servicePrice || a.price) ? sum + ((a.servicePrice || a.price) - (a.originalPrice || a.servicePrice || a.price)) : sum, 0))
  );

  const isAdditionalMarginTx = (tx: any) => {
    const notes = (tx.notes || "").toLowerCase();
    return (
      (tx.paymentMethod === "AGENT PAYOUT" || tx.paymentMethod === "AGENT_PAYOUT") &&
      (notes.includes("additional") || notes.includes("refund"))
    );
  };

  const actualOriginalPayout = booking.transactions
    ? Math.abs(
        booking.transactions
          .filter(
            (tx: any) =>
              (tx.paymentMethod === "AGENT PAYOUT" || tx.paymentMethod === "AGENT_PAYOUT") &&
              !isAdditionalMarginTx(tx),
          )
          .reduce((sum: number, tx: any) => sum + tx.amount, 0),
      )
    : 0;

  const actualAdditionalPayout = booking.transactions
    ? Math.abs(
        booking.transactions
          .filter(isAdditionalMarginTx)
          .reduce((sum: number, tx: any) => sum + tx.amount, 0),
      )
    : 0;

  const actualAgentPayout = actualOriginalPayout + actualAdditionalPayout;

  const originalMarginPaidDate = (() => {
    if (booking.agentMargin?.paidDate) {
      return new Date(booking.agentMargin.paidDate).toLocaleDateString("en-GB");
    }
    const origTx = booking.transactions?.find(
      (tx: any) =>
        (tx.paymentMethod === "AGENT PAYOUT" || tx.paymentMethod === "AGENT_PAYOUT") &&
        !isAdditionalMarginTx(tx)
    );
    if (origTx?.paidOn) {
      return new Date(origTx.paidOn).toLocaleDateString("en-GB");
    }
    return null;
  })();

  const postPayoutRefundLoss = hasAgentPayout
    ? Math.max(0, Math.round((clientRefund - totalVendorRefund) * 100) / 100)
    : 0;
  const isPostPayoutRefundSettled = (booking.transactions || []).some(
    (tx: any) => (tx.paymentMethod || "").toUpperCase() === "REFUND PROFIT ADJUSTMENT",
  );
  const postPayoutRefundSettledTx = (booking.transactions || []).find(
    (tx: any) => (tx.paymentMethod || "").toUpperCase() === "REFUND PROFIT ADJUSTMENT",
  );

  const originalProfit = booking.agentMarginVoided
    ? rawProfit - totalAdditionalProfit + totalReducedProfit
    : hasAgentPayout
      ? rawProfit - totalAdditionalProfit + totalReducedProfit - actualOriginalPayout
      : rawProfit - totalAdditionalProfit + totalReducedProfit - originalAgentMargin;

  // Total Profit: if price adjusted or refund surplus exists, baseline original profit + additional profit - reduced profit. Otherwise standard calculation.
  const profit = (hasAnyPriceAdjustments || totalAdditionalProfit > 0 || totalReducedProfit > 0)
    ? originalProfit + totalAdditionalProfit - totalReducedProfit
    : booking.agentMarginVoided
      ? rawProfit
      : hasAgentPayout
        ? rawProfit - actualAgentPayout
        : rawProfit - originalAgentMargin;

  const formatDisplayDate = (d: string | Date | null | undefined) => {
    if (!d) return "—";
    try {
      const date = new Date(d);
      return isNaN(date.getTime())
        ? "—"
        : date.toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          });
    } catch {
      return "—";
    }
  };

  const handleOpenEditInstallment = (inst: any) => {
    setEditingInstallment(inst);
    let formattedDue = "";
    if (inst.dueDate) {
      try {
        const d = new Date(inst.dueDate);
        formattedDue = d.toISOString().split("T")[0];
      } catch (e) {
        formattedDue = "";
      }
    }
    setInstallmentForm({
      title: inst.title || "",
      amount: inst.amount != null ? String(inst.amount) : "",
      dueDate: formattedDue,
      notes: inst.notes || "",
    });
    setIsInstallmentModalOpen(true);
  };

  const handleOpenAddInstallment = () => {
    setEditingInstallment(null);
    const instCount = (booking?.installments || []).length;
    setInstallmentForm({
      title: `Installment ${instCount + 1}`,
      amount: "",
      dueDate: new Date().toISOString().split("T")[0],
      notes: "",
    });
    setIsInstallmentModalOpen(true);
  };

  const handleSaveInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = parseFloat(installmentForm.amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error("Please enter a valid installment amount greater than 0");
      return;
    }
    if (!installmentForm.dueDate) {
      toast.error("Please select a due date");
      return;
    }

    if (editingInstallment) {
      updateInstallmentMutation.mutate({
        installmentId: editingInstallment.id,
        data: {
          title: installmentForm.title || undefined,
          amount: Math.round(parsedAmount * 100) / 100,
          dueDate: installmentForm.dueDate,
          notes: installmentForm.notes || undefined,
        },
      });
    } else {
      createInstallmentMutation.mutate({
        title: installmentForm.title || `Installment ${(booking?.installments || []).length + 1}`,
        amount: Math.round(parsedAmount * 100) / 100,
        dueDate: installmentForm.dueDate,
        notes: installmentForm.notes || undefined,
      });
    }
  };

  const handleDeleteInstallment = (instId: string, instTitle: string) => {
    if (window.confirm(`Are you sure you want to delete "${instTitle}"?`)) {
      deleteInstallmentMutation.mutate(instId);
    }
  };

  const handleAutoSplit = () => {
    autoSplitMutation.mutate({
      numberOfInstallments: autoSplitCount,
      splitMode: autoSplitMode,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Booking #${booking.bookingReference || bookingReference || "Details"}`}
      maxWidth="6xl"
    >
      <div className="bg-secondary/15 text-foreground pb-6 font-sans -mx-5 -mb-5 -mt-5">
        {/* Header Actions */}
        {/* <div className="bg-card border-b border-border px-5 flex items-center justify-between sticky top-0 z-10 shadow-sm">
          <div>
            <p className="text-[13px] font-semibold text-muted-foreground">
              Booking Management Dashboard
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 bg-secondary hover:bg-secondary/80 text-foreground font-bold rounded-lg text-[13px] border border-border shadow-sm transition-all"
            >
              Close
            </button>
          </div>
        </div> */}

        <div className="px-5 mt-4 space-y-4 w-full">
          {/* View-Only / Locked Banner */}
          {!canEdit && (
            <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-lg border text-xs font-medium bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300">
              {isLocked ? (
                <>
                  <Lock size={13} className="shrink-0" />
                  <span><strong>Locked Booking</strong> — This booking is locked. View-only access — no changes can be made.</span>
                </>
              ) : isFlightExecutive ? (
                <>
                  <Plane size={13} className="shrink-0 text-primary" />
                  <span><strong>Flight Executive Access</strong> — You are viewing a booking registered by {booking?.agent?.name || "another agent"}. You can add, edit, and update flight services. Non-flight sections are view-only.</span>
                </>
              ) : (
                <>
                  <Eye size={13} className="shrink-0" />
                  <span><strong>View-Only Access</strong> — You are viewing a booking belonging to {booking?.agent?.name || "another agent"}. No changes can be made.</span>
                </>
              )}
            </div>
          )}

          {/* Price Increased Highlight Banner */}
          {hasAnyPriceIncrease && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border bg-amber-500/10 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700/70 text-amber-900 dark:text-amber-200 shadow-xs">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 shrink-0">
                  <ArrowUpRight size={18} className="stroke-[2.5]" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-[13px] tracking-tight uppercase text-amber-800 dark:text-amber-300">
                      Price Got Increased on this Booking
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/40">
                      +{formatCurrency(totalPriceIncreasedAmount)}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80 font-medium">
                    Vendor service rates have increased from baseline costs. Profit has been adjusted accordingly.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* 0. Booking Details — view / edit */}
          <section>
            <div className="relative overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              {/* Left accent stripe */}
              <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-gradient-to-b from-primary via-primary/50 to-transparent" />

              {/* ── VIEW MODE ── */}
              {!isEditingDetails && (
                <div className="pl-5 pr-4 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-3 flex-1">
                    {/* Total Amount */}
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <Wallet size={10} className="text-muted-foreground" />
                        <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Total Amount
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[15px] font-black text-foreground">
                          {formatCurrency(booking.totalPrice)}
                        </span>
                        {(() => {
                          const bType = classifyBooking(booking);
                          if (!bType) return null;
                          const cfg = BOOKING_TYPE_MAP[bType];
                          return (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-extrabold uppercase tracking-wide ${cfg.badgeClass}`}
                              title={`Booking Classification: ${cfg.label}`}
                            >
                              {cfg.label}
                            </span>
                          );
                        })()}
                        {hasAnyPriceIncrease && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            <ArrowUpRight size={9} /> Rate Increased
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Agent */}
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <Users size={10} className="text-muted-foreground" />
                        <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Assigned Agent
                        </span>
                      </div>
                      <span className="text-[14px] font-bold text-foreground">
                        {booking.agent?.name || (
                          <span className="text-muted-foreground italic text-[12px] font-normal">
                            No agent assigned
                          </span>
                        )}
                      </span>
                    </div>

                    {/* Booking Date (UK) */}
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <Calendar size={10} className="text-primary" />
                        <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest flex items-center gap-1">
                          Booking Date <span className="text-[8px] text-primary font-bold">🇬🇧 UK</span>
                        </span>
                      </div>
                      <span className="text-[14px] font-bold text-foreground">
                        {booking.bookingDate || booking.createdAt ? (
                          <>
                            {new Date(booking.bookingDate || booking.createdAt).toLocaleDateString(
                              "en-GB",
                              { day: "2-digit", month: "short", year: "numeric", timeZone: "Europe/London" },
                            )}
                            <span className="text-[11px] text-muted-foreground font-normal ml-1.5">
                              {new Date(booking.bookingDate || booking.createdAt).toLocaleTimeString("en-GB", {
                                hour: "2-digit",
                                minute: "2-digit",
                                timeZone: "Europe/London",
                              })}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground italic text-[12px] font-normal">
                            Not set
                          </span>
                        )}
                      </span>
                    </div>

                    {/* Departure Date */}
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <CalendarRange
                          size={10}
                          className="text-muted-foreground"
                        />
                        <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Departure / Travel Date
                        </span>
                      </div>
                      <span className="text-[14px] font-bold text-foreground">
                        {booking.departureDate ? (
                          new Date(booking.departureDate).toLocaleDateString(
                            "en-GB",
                            { day: "2-digit", month: "long", year: "numeric" },
                          )
                        ) : (
                          <span className="text-muted-foreground italic text-[12px] font-normal">
                            Not set
                          </span>
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Actions Group */}
                  <div className="flex flex-wrap items-center gap-2 mt-2 lg:mt-0 w-full lg:w-auto justify-start lg:justify-end">
                    {/* Print Invoice Button */}
                    <button
                      type="button"
                      onClick={() =>
                        printDocument(
                          renderBookingInvoice(
                            getTemplateContent("BOOKING_INVOICE"),
                            booking,
                          ),
                          `Booking_Invoice_${booking.bookingReference}`,
                        )
                      }
                      className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg text-xs font-bold transition-all"
                    >
                      <FileText size={12} />
                      Print Invoice
                    </button>

                    {/* Download Invoice Button */}
                    <button
                      type="button"
                      onClick={() =>
                        downloadDocument(
                          renderBookingInvoice(
                            getTemplateContent("BOOKING_INVOICE"),
                            booking,
                          ),
                          `Booking_Invoice_${booking.bookingReference}.pdf`,
                        )
                      }
                      className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 bg-secondary hover:bg-primary/10 border border-border hover:border-primary/30 text-foreground hover:text-primary rounded-lg text-xs font-bold transition-all"
                    >
                      <Download size={12} />
                      Download Invoice
                    </button>

                    {/* Edit Button */}
                    {isOwner && (
                      <button
                        onClick={startEditing}
                        className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 bg-secondary hover:bg-primary/10 border border-border hover:border-primary/30 text-foreground hover:text-primary rounded-lg text-xs font-bold transition-all group/edit"
                      >
                        <Pencil
                          size={12}
                          className="group-hover/edit:scale-110 transition-transform"
                        />
                        Edit
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* ── EDIT MODE ── */}
              {isEditingDetails && (
                <div className="pl-5 pr-4 pt-4 pb-4 space-y-4">
                  {/* Row 1: Booking Name, Booking Date, Departure Date, Assigned Agent */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {/* Booking Name / Lead Passenger */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <User size={10} className="text-primary" />
                        <label className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Booking Name / Passenger
                        </label>
                      </div>
                      <input
                        type="text"
                        value={editLeadPassengerName}
                        onChange={(e) => setEditLeadPassengerName(e.target.value)}
                        className="w-full px-3 py-2.5 bg-secondary/20 border border-border/60 rounded-lg text-sm font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 focus:bg-background transition-all"
                        placeholder="e.g. ALIMUR RAHMAN MIAH"
                        autoFocus
                      />
                    </div>

                    {/* Booking Date */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <Calendar size={10} className="text-primary" />
                        <label className="text-[9px] font-black text-muted-foreground uppercase tracking-widest flex items-center gap-1">
                          Booking Date <span className="text-[8px] text-primary font-bold">🇬🇧 UK Time</span>
                        </label>
                      </div>
                      <input
                        type="date"
                        value={editBookingDate}
                        onChange={(e) => setEditBookingDate(e.target.value)}
                        className="w-full px-3 py-2.5 bg-secondary/20 border border-border/60 rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 focus:bg-background transition-all"
                      />
                    </div>

                    {/* Departure / Travel Date */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <CalendarRange size={10} className="text-primary" />
                        <label className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Departure / Travel Date
                        </label>
                      </div>
                      <input
                        type="date"
                        value={editDepartureDate}
                        onChange={(e) => setEditDepartureDate(e.target.value)}
                        className="w-full px-3 py-2.5 bg-secondary/20 border border-border/60 rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 focus:bg-background transition-all"
                      />
                    </div>

                    {/* Agent */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <Users size={10} className="text-primary" />
                        <label className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Assigned Agent
                        </label>
                      </div>
                      <select
                        value={editAgentId}
                        onChange={(e) => setEditAgentId(e.target.value)}
                        disabled={disableAgentField}
                        className={`w-full px-3 py-2.5 border rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 transition-all ${
                          disableAgentField
                            ? "bg-secondary/40 border-border/40 text-muted-foreground cursor-not-allowed opacity-80"
                            : "bg-secondary/20 border-border/60 cursor-pointer focus:bg-background"
                        }`}
                      >
                        <option value="">— No Agent —</option>
                        {agentsList?.map((agent: any) => (
                          <option key={agent.id} value={agent.id}>
                            {agent.invoiceName ? `${agent.invoiceName} (${agent.name})` : agent.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Row 2: Total Amount, Client Received, Client Pending */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                    {/* Total Amount */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <Wallet size={10} className="text-primary" />
                        <label className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">
                          Total Amount
                        </label>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-primary font-black text-sm pointer-events-none">
                          £
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editTotalPrice}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditTotalPrice(val);
                            const tot = parseFloat(val) || 0;
                            const paid = parseFloat(editPaidAmount) || 0;
                            const newRem = Math.max(0, tot - paid);
                            setEditRemainingAmount(newRem.toFixed(2));
                          }}
                          className="w-full pl-7 pr-3 py-2.5 bg-secondary/20 border border-border/60 rounded-lg text-sm font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 focus:bg-background transition-all"
                          placeholder="0.00"
                        />
                      </div>
                    </div>

                    {/* Client Received */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <ArrowDownRight size={10} className="text-emerald-500" />
                        <label className="text-[9px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
                          Client Received
                        </label>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-500 font-black text-sm pointer-events-none">
                          £
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editPaidAmount}
                          onChange={(e) => {
                            const paid = e.target.value;
                            setEditPaidAmount(paid);
                            const tot = parseFloat(editTotalPrice) || 0;
                            const p = parseFloat(paid) || 0;
                            const newRem = Math.max(0, tot - p);
                            setEditRemainingAmount(newRem.toFixed(2));
                          }}
                          className="w-full pl-7 pr-3 py-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-sm font-bold text-emerald-700 dark:text-emerald-300 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-all"
                          placeholder="0.00"
                        />
                      </div>
                    </div>

                    {/* Client Pending */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <Clock size={10} className="text-orange-500" />
                        <label className="text-[9px] font-black text-orange-600 dark:text-orange-400 uppercase tracking-widest">
                          Client Pending
                        </label>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-orange-500 font-black text-sm pointer-events-none">
                          £
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editRemainingAmount}
                          onChange={(e) => {
                            const rem = e.target.value;
                            setEditRemainingAmount(rem);
                            const tot = parseFloat(editTotalPrice) || 0;
                            const r = parseFloat(rem) || 0;
                            const newPaid = Math.max(0, tot - r);
                            setEditPaidAmount(newPaid.toFixed(2));
                          }}
                          className="w-full pl-7 pr-3 py-2.5 bg-orange-500/10 border border-orange-500/30 rounded-lg text-sm font-bold text-orange-700 dark:text-orange-300 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500 transition-all"
                          placeholder="0.00"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Edit Mode Footer */}
                  <div className="mt-4 pt-3.5 border-t border-border/40 flex items-center justify-between">
                    <button
                      onClick={cancelEditing}
                      className="flex items-center gap-1.5 px-4 py-2 bg-secondary hover:bg-secondary/70 border border-border text-foreground font-bold rounded-lg text-xs transition-all"
                    >
                      <X size={12} />
                      Cancel
                    </button>
                    <button
                      onClick={() => updateDetailsMutation.mutate()}
                      disabled={updateDetailsMutation.isPending}
                      className="flex items-center gap-1.5 px-5 py-2 bg-primary hover:bg-primary/90 active:scale-95 text-primary-foreground font-bold rounded-lg text-xs shadow-md shadow-primary/20 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {updateDetailsMutation.isPending ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Save size={12} />
                      )}
                      {updateDetailsMutation.isPending
                        ? "Saving..."
                        : "Save Changes"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* 1. Financial Overview */}
          <section className="space-y-2">
            <div
              className="flex items-center justify-between cursor-pointer hover:bg-secondary/30 p-1 rounded transition-all"
              onClick={() => toggle("financial")}
            >
              <h2 className="text-[13px] font-bold text-foreground uppercase tracking-wider">
                Financial Overview
              </h2>
              <button className="text-muted-foreground hover:text-foreground">
                {openSections.financial ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
            </div>

            {openSections.financial && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {/* Total Payment / Booking Total */}
                  <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                    <div className="flex items-center gap-1 text-muted-foreground mb-1">
                      <Wallet size={12} />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Booking Total
                      </span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[15px] font-bold text-foreground">
                        {formatCurrency(totalPrice)}
                      </span>
                      {clientRefund > 0 && (
                        <span className="text-[10px] text-muted-foreground font-semibold mt-0.5">
                          Net: {formatCurrency(effectiveTotalPrice)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Total Pending / Balance Due */}
                  <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                    <div className={`flex items-center gap-1 mb-1 ${remainingAmount <= 0 ? "text-emerald-500" : "text-orange-500"}`}>
                      <Clock size={12} />
                      <span className={`text-[10px] font-bold uppercase tracking-wider ${remainingAmount <= 0 ? "text-emerald-500" : "text-orange-500"}`}>
                        Client Pending
                      </span>
                    </div>
                    <div className="flex flex-col">
                      <span className={`text-[15px] font-bold ${remainingAmount <= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-orange-600 dark:text-orange-400"}`}>
                        {formatCurrency(remainingAmount)}
                      </span>
                      {remainingAmount <= 0 && paidAmount > 0 && (
                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-extrabold uppercase tracking-wide mt-0.5">
                          Fully Settled
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Total Received */}
                  <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                    <div className="flex items-center gap-1 text-emerald-500 mb-1">
                      <ArrowDownRight size={12} />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">
                        Client Received
                      </span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[15px] font-bold text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(paidAmount)}
                      </span>
                      {clientRefund > 0 && (
                        <span className="text-[10px] text-muted-foreground font-semibold mt-0.5">
                          Gross: {formatCurrency(grossClientPaid)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Total Spent — Admin/Manager only */}
                  {canViewMarginProfit && !isAgent && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-red-500 mb-1">
                        <ArrowUpRight size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-red-500">
                          Vendor Cost
                        </span>
                      </div>
                      <span className="text-[15px] font-bold text-red-600 dark:text-red-400">
                        {formatCurrency(totalVendorCost)}
                      </span>
                    </div>
                  )}

                  {/* Hotel Savings — if price was adjusted */}
                  {canViewMarginProfit && totalHotelSavedAmount > 0 && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-emerald-300 dark:border-emerald-800/60 bg-emerald-50/20 dark:bg-emerald-950/10 flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-emerald-600 mb-1">
                        <ArrowDownRight size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
                          Saved Hotel Price
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[15px] font-bold text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(totalHotelSavedAmount)}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-semibold">
                          Supplier discount recorded
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Actual Profit (Gross Profit before Agent Margin) */}
                  {canViewMarginProfit && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-teal-600 dark:text-teal-400 mb-1">
                        <TrendingUp size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">
                          Actual Profit
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[15px] font-bold text-teal-700 dark:text-teal-400">
                          {formatCurrency(rawProfit)}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-semibold mt-0.5">
                          Before Agent Margin
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Agent Margin — Separate Original, Additional, & Reduced if price adjusted */}
                  {canViewMarginProfit && (
                    <>
                      {totalAdditionalMargin > 0 || totalReducedMargin > 0 ? (
                        <>
                          {/* Original Margin Card */}
                          <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                            <div className="flex items-center gap-1 text-blue-500 mb-1">
                              <BadgePercent size={12} />
                              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-500">
                                {isAgent ? "Original Margin" : "Orig Agent Margin"}
                              </span>
                            </div>
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-baseline gap-1">
                                <span className="text-[15px] font-bold text-blue-600 dark:text-blue-400">
                                  {formatCurrency(hasAgentPayout ? actualOriginalPayout : originalAgentMargin)}
                                </span>
                                {booking.agentId && booking.agent && (
                                  <span className="text-[12px] font-semibold text-blue-500/70">
                                    ({agentCommissionRate}%)
                                  </span>
                                )}
                              </div>
                              {hasAgentPayout ? (
                                <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 uppercase tracking-wide mt-0.5 flex items-center gap-1">
                                  Paid {originalMarginPaidDate && <span className="text-[9px] font-normal text-muted-foreground">({originalMarginPaidDate})</span>}
                                </span>
                              ) : (
                                <span className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400 uppercase tracking-wide mt-0.5">
                                  Unpaid
                                </span>
                              )}
                              {booking.agentMarginVoided && (
                                <span className="text-[10px] font-extrabold text-red-600 dark:text-red-400 uppercase tracking-wide mt-0.5">
                                  Voided / Not Qualify
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Upgrade Block: Additional Agent Margin */}
                          {totalAdditionalMargin > 0 && (
                            <div className="bg-card p-3.5 rounded-lg shadow-sm border border-blue-300 dark:border-blue-800/60 bg-blue-50/20 dark:bg-blue-950/10 flex flex-col justify-between">
                              <div className="flex items-center gap-1 text-blue-600 dark:text-blue-400 mb-1">
                                <BadgePercent size={12} />
                                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                  {isAgent ? "Addl Margin" : "Additional Agent Margin"}
                                </span>
                              </div>
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-baseline gap-1">
                                  <span className="text-[15px] font-bold text-blue-600 dark:text-blue-400">
                                    +{formatCurrency(totalAdditionalMargin)}
                                  </span>
                                </div>
                                {(actualAdditionalPayout >= totalAdditionalMargin && totalAdditionalMargin > 0) || (allPriceAdjustments.length > 0 && allPriceAdjustments.filter((a: any) => a.additionalMargin > 0).every((a: any) => a.additionalMarginPaid) && refundAdditionalMargin === 0) ? (
                                  <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 uppercase tracking-wide mt-0.5">
                                    Paid
                                  </span>
                                ) : (
                                  <div className="flex flex-col gap-1 mt-0.5">
                                    <span className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400 uppercase tracking-wide">
                                      Unpaid
                                    </span>
                                    {isAdminUser && !isAgent && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const unpaidAdj = allPriceAdjustments.find((a: any) => !a.additionalMarginPaid && a.additionalMargin > 0);
                                          if (unpaidAdj) {
                                            handlePayAdditionalMargin(unpaidAdj.serviceType, unpaidAdj.id);
                                          } else if (refundAdditionalMargin > 0) {
                                            handlePayRefundAdditionalMargin();
                                          }
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-all cursor-pointer shadow-xs w-fit"
                                        title="Record payout for additional agent margin"
                                      >
                                        <CheckCircle2 size={10} />
                                        <span>Pay Addl Margin</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Downgrade Block: Reduced Agent Margin */}
                          {totalReducedMargin > 0 && (
                            <div className="bg-card p-3.5 rounded-lg shadow-sm border border-rose-300 dark:border-rose-800/60 bg-rose-50/20 dark:bg-rose-950/10 flex flex-col justify-between">
                              <div className="flex items-center gap-1 text-rose-600 dark:text-rose-400 mb-1">
                                <BadgePercent size={12} />
                                <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                                  {isAgent ? "Reduced Margin" : "Reduced Agent Margin"}
                                </span>
                              </div>
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-baseline gap-1">
                                  <span className="text-[15px] font-bold text-rose-600 dark:text-rose-400">
                                    -{formatCurrency(totalReducedMargin)}
                                  </span>
                                </div>
                                <span className="text-[10px] font-medium text-muted-foreground mt-0.5">
                                  Reduced on Rate Increase
                                </span>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        /* Standard Single Agent Margin Card */
                        <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                          <div className="flex items-center gap-1 text-blue-500 mb-1">
                            <BadgePercent size={12} />
                            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-500">
                              {isAgent ? "My Margin" : "Agent Margin"}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-baseline gap-1">
                              <span className="text-[15px] font-bold text-blue-600 dark:text-blue-400">
                                {formatCurrency(hasAgentPayout && actualOriginalPayout > 0 ? actualOriginalPayout : agentMargin)}
                              </span>
                              {booking.agentId && booking.agent && (
                                <span className="text-[12px] font-semibold text-blue-500/70">
                                  ({agentCommissionRate}%)
                                </span>
                              )}
                            </div>
                            {hasAgentPayout && (
                              <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 uppercase tracking-wide mt-0.5">
                                Paid{originalMarginPaidDate ? ` (${originalMarginPaidDate})` : ""}
                              </span>
                            )}
                            {postPayoutRefundLoss > 0 && (
                              <div className="flex flex-col gap-0.5 mt-1 pt-1 border-t border-rose-500/20">
                                <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 leading-tight">
                                  Refund Loss: -{formatCurrency(postPayoutRefundLoss)} from Agent Profit
                                </span>
                                <span className={`text-[9.5px] font-bold uppercase tracking-wide ${isPostPayoutRefundSettled ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                                  {isPostPayoutRefundSettled ? "Settled in Agent Margin" : "Pending Next Margin Cycle"}
                                </span>
                              </div>
                            )}
                            {booking.agentMarginVoided && (
                              <span className="text-[10px] font-extrabold text-red-600 dark:text-red-400 uppercase tracking-wide mt-0.5">
                                Voided / Not Qualify
                              </span>
                            )}
                            {isAdminUser && !isAgent && !hasAgentPayout && (
                              <button
                                type="button"
                                onClick={() => {
                                  const msg = booking.agentMarginVoided
                                    ? `Are you sure you want to unvoid booking #${booking.bookingReference} and restore its agent margin qualification?`
                                    : `Are you sure you want to void the agent margin for booking #${booking.bookingReference}?`;
                                  if (window.confirm(msg)) {
                                    toggleVoidMutation.mutate();
                                  }
                                }}
                                disabled={toggleVoidMutation.isPending}
                                className={`mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border transition-all cursor-pointer ${
                                  booking.agentMarginVoided
                                    ? "bg-emerald-500/10 text-emerald-700 hover:bg-emerald-600 hover:text-white border-emerald-500/30 dark:text-emerald-300"
                                    : "bg-rose-500/10 text-rose-700 hover:bg-rose-600 hover:text-white border-rose-500/30 dark:text-rose-300"
                                }`}
                                title={
                                  booking.agentMarginVoided
                                    ? "Click to Unvoid & Restore Agent Margin"
                                    : "Click to Void Agent Margin"
                                }
                              >
                                {toggleVoidMutation.isPending ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : booking.agentMarginVoided ? (
                                  <>
                                    <CheckCircle size={10} />
                                    <span>Unvoid Margin</span>
                                  </>
                                ) : (
                                  <>
                                    <XCircle size={10} />
                                    <span>Void Margin</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Upgrade Block: Additional Profit */}
                  {canViewMarginProfit && totalAdditionalProfit > 0 && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-emerald-300 dark:border-emerald-800/60 bg-emerald-50/20 dark:bg-emerald-950/10 flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-emerald-600 mb-1">
                        <TrendingUp size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
                          Additional Profit
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[15px] font-bold text-emerald-600 dark:text-emerald-400">
                          +{formatCurrency(totalAdditionalProfit)}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-semibold mt-0.5">
                          {refundAdditionalProfit > 0 && allPriceAdjustments.length === 0
                            ? "Retained Refund Surplus"
                            : "Supplier Savings / Refund Surplus"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Rate Increase Block: Reduced Profit */}
                  {canViewMarginProfit && totalReducedProfit > 0 && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-rose-300 dark:border-rose-800/60 bg-rose-50/20 dark:bg-rose-950/10 flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-rose-600 mb-1">
                        <TrendingDown size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">
                          Reduced Profit
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[15px] font-bold text-rose-600 dark:text-rose-400">
                          -{formatCurrency(totalReducedProfit)}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-semibold mt-0.5">
                          Reduced on Rate Increase
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Total Profit */}
                  {canViewMarginProfit && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-emerald-600 mb-1">
                        <TrendingUp size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
                          {isAgent ? "Generated Profit" : "Total Profit"}
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[15px] font-bold text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(profit)}
                        </span>
                        {hasAnyPriceAdjustments && (
                          <span className="text-[10px] text-muted-foreground font-semibold mt-0.5">
                            Orig: {formatCurrency(originalProfit)}
                            {totalAdditionalProfit > 0 && <span className="text-emerald-600 dark:text-emerald-400 font-bold ml-1">+Addl: {formatCurrency(totalAdditionalProfit)}</span>}
                            {totalReducedProfit > 0 && <span className="text-rose-600 dark:text-rose-400 font-bold ml-1">-Red: {formatCurrency(totalReducedProfit)}</span>}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Refund from Vendors — Admin/Manager only */}
                  {canViewMarginProfit && !isAgent && (
                    <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                      <div className="flex items-center gap-1 text-violet-500 mb-1">
                        <RotateCcw size={12} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-violet-500">
                          Refund from Vendors
                        </span>
                      </div>
                      <span className="text-[15px] font-bold text-violet-600 dark:text-violet-400">
                        {formatCurrency(totalVendorRefund)}
                      </span>
                    </div>
                  )}

                  {/* Refund to Client */}
                  <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                    <div className="flex items-center gap-1 text-rose-400 mb-1">
                      <RotateCcw size={12} className="scale-x-[-1]" />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400">
                        Refund to Client
                      </span>
                    </div>
                    <span className="text-[15px] font-bold text-rose-500 dark:text-rose-400">
                      {formatCurrency(clientRefund)}
                    </span>
                  </div>

                  {/* Credit Card Charges */}
                  <div className="bg-card p-3.5 rounded-lg shadow-sm border border-border flex flex-col justify-between">
                    <div className="flex items-center gap-1 text-amber-500 mb-1">
                      <CreditCard size={12} />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-500">
                        Credit Card Charges
                      </span>
                    </div>
                    <span className="text-[15px] font-bold text-amber-600 dark:text-amber-400">
                      {formatCurrency(cardPaymentCharges)}
                    </span>
                  </div>
                </div>

                {/* Expected Margin Warning Banner — Admin/Manager only */}
                {canViewMarginProfit &&
                  !isAgent &&
                  booking.agentId &&
                  booking.agent &&
                  (() => {
                    const agentSlabs = booking.agent.slabs || [];
                    const sortedSlabs = [...agentSlabs].sort(
                      (a: any, b: any) => a.minSales - b.minSales,
                    );
                    const tier1 = sortedSlabs[0];
                    if (!tier1) return null;
                    return (
                      <div className="flex items-center gap-2 px-3 py-2 bg-amber-500/5 border border-amber-500/15 rounded-lg text-[10.5px] text-amber-700 dark:text-amber-300 shadow-sm">
                        <AlertCircle
                          size={13}
                          className="shrink-0 text-amber-500"
                        />
                        <span>
                          This is expected agent margin. If this month's total
                          profit is less than{" "}
                          <strong className="font-bold underline decoration-wavy decoration-amber-500/35">
                            {formatCurrency(tier1.minSales)}
                          </strong>
                          , then this agent margin should be subject to void.
                        </span>
                      </div>
                    );
                  })()}

                {canViewMarginProfit && postPayoutRefundLoss > 0 && (
                  <div className={`flex items-start gap-2 px-3 py-2.5 rounded-lg text-[11px] shadow-sm border ${
                    isPostPayoutRefundSettled
                      ? "bg-emerald-500/5 border-emerald-500/20 text-emerald-800 dark:text-emerald-300"
                      : "bg-rose-500/5 border-rose-500/20 text-rose-800 dark:text-rose-300"
                  }`}>
                    <AlertCircle
                      size={14}
                      className={`shrink-0 mt-0.5 ${isPostPayoutRefundSettled ? "text-emerald-500" : "text-rose-500"}`}
                    />
                    <span>
                      <strong>Post-Payout Refund Adjustment:</strong>{" "}
                      Client was refunded <strong>{formatCurrency(clientRefund)}</strong>
                      {totalVendorRefund > 0 ? ` (vendor refund: ${formatCurrency(totalVendorRefund)})` : ""} after{" "}
                      <strong>{formatCurrency(actualOriginalPayout)}</strong> agent margin was already paid
                      {originalMarginPaidDate ? ` on ${originalMarginPaidDate}` : ""}.{" "}
                      {isPostPayoutRefundSettled ? (
                        <>
                          <strong>-{formatCurrency(postPayoutRefundLoss)}</strong> was deducted from the agent's Total Generated Profit
                          {postPayoutRefundSettledTx?.notes ? ` (${postPayoutRefundSettledTx.notes})` : ""}.
                        </>
                      ) : (
                        <>
                          <strong>-{formatCurrency(postPayoutRefundLoss)}</strong> will automatically be deducted from this agent's{" "}
                          <strong>Total Generated Profit</strong> in the next Agent Margin cycle.
                        </>
                      )}
                    </span>
                  </div>
                )}

                {/* ── Installment Plan Section ── */}
                <div className="mt-3 pt-3 border-t border-border space-y-3">
                  {/* Header & Toggle */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-secondary/30 rounded-lg border border-border">
                    <div className="flex items-start sm:items-center gap-3">
                      <div
                        className={`p-2 rounded-lg shrink-0 ${
                          booking.hasInstallments
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        <CalendarRange size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13px] font-bold text-foreground">
                            Enable Installment Plan
                          </span>
                          {booking.hasInstallments ? (
                            <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              Active
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-muted text-muted-foreground border border-border">
                              Disabled
                            </span>
                          )}
                          {!isOwner && (
                            <span
                              className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 font-semibold"
                              title="Only the assigned agent or admin can create or modify installment plans"
                            >
                              <Lock size={11} /> Agent / Admin Only
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          Break booking balance into customized payment dates and track due milestones.
                        </p>
                      </div>
                    </div>

                    {/* Toggle button */}
                    <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                      <span className="text-xs font-semibold text-muted-foreground">
                        {booking.hasInstallments ? "Enabled" : "Disabled"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(booking.hasInstallments)}
                        disabled={!isOwner || toggleInstallmentPlanMutation.isPending}
                        onClick={() =>
                          toggleInstallmentPlanMutation.mutate(!booking.hasInstallments)
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          !isOwner ? "opacity-50 cursor-not-allowed" : ""
                        } ${
                          booking.hasInstallments
                            ? "bg-primary"
                            : "bg-muted-foreground/30"
                        }`}
                        title={
                          !isOwner
                            ? "Only the assigned agent or admin can toggle installment plans"
                            : "Toggle Installment Plan"
                        }
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            booking.hasInstallments
                              ? "translate-x-5"
                              : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Active Installment Plan Details */}
                  {booking.hasInstallments && (
                    <div className="space-y-3">
                      {/* Summary Cards Grid */}
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {/* Card 1: Next Due Date */}
                        <div className="bg-card p-3 rounded-lg border border-border flex flex-col justify-between">
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                              <Clock
                                size={12}
                                className={
                                  installmentInfo.hasOverdue
                                    ? "text-rose-500"
                                    : "text-primary"
                                }
                              />
                              Next Due Date
                            </span>
                            {installmentInfo.hasOverdue && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/10 text-rose-600 border border-rose-500/20">
                                Overdue
                              </span>
                            )}
                          </div>
                          <div>
                            <div
                              className={`text-[14px] font-bold ${
                                installmentInfo.hasOverdue
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-foreground"
                              }`}
                            >
                              {installmentInfo.nextDueDate
                                ? formatDisplayDate(installmentInfo.nextDueDate)
                                : "All Paid"}
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate font-medium mt-0.5">
                              {installmentInfo.nextDueTitle || "Plan completed"}
                            </div>
                          </div>
                        </div>

                        {/* Card 2: Next Payment Amount */}
                        <div className="bg-card p-3 rounded-lg border border-border flex flex-col justify-between">
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                              <Wallet size={12} className="text-primary" />
                              Next Amount
                            </span>
                          </div>
                          <div>
                            <div className="text-[14px] font-bold text-foreground">
                              {formatCurrency(installmentInfo.nextDueAmount || 0)}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-medium mt-0.5">
                              Due from client
                            </div>
                          </div>
                        </div>

                        {/* Card 3: Installment Progress */}
                        <div className="bg-card p-3 rounded-lg border border-border flex flex-col justify-between">
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                              <CheckCircle size={12} className="text-emerald-500" />
                              Installment Status
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                installmentInfo.allCompleted
                                  ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
                                  : installmentInfo.hasOverdue
                                  ? "bg-rose-500/10 text-rose-600 border border-rose-500/20"
                                  : "bg-amber-500/10 text-amber-600 border border-amber-500/20"
                              }`}
                            >
                              {installmentInfo.allCompleted
                                ? "Complete"
                                : installmentInfo.hasOverdue
                                ? "Overdue"
                                : "In Progress"}
                            </span>
                          </div>
                          <div>
                            <div className="text-[14px] font-bold text-foreground">
                              {installmentInfo.completedCount} /{" "}
                              {installmentInfo.totalCount} Complete
                            </div>
                            <div className="text-[10px] text-muted-foreground font-medium mt-0.5">
                              Cumulative Paid: {formatCurrency(paidAmount)}
                            </div>
                          </div>
                        </div>

                        {/* Card 4: Total Scheduled */}
                        {(() => {
                          const scheduledTotal =
                            installmentInfo.installments.reduce(
                              (sum: number, it: any) => sum + (it.amount || 0),
                              0,
                            );
                          const diff =
                            Math.round((scheduledTotal - totalPrice) * 100) / 100;
                          return (
                            <div className="bg-card p-3 rounded-lg border border-border flex flex-col justify-between">
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                                  <Calendar size={12} className="text-primary" />
                                  Scheduled Total
                                </span>
                              </div>
                              <div>
                                <div className="text-[14px] font-bold text-foreground">
                                  {formatCurrency(scheduledTotal)}
                                </div>
                                <div
                                  className={`text-[10px] font-semibold mt-0.5 ${
                                    diff === 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-amber-600 dark:text-amber-400"
                                  }`}
                                >
                                  {diff === 0
                                    ? "100% of Booking Total"
                                    : diff < 0
                                    ? `Unscheduled: ${formatCurrency(Math.abs(diff))}`
                                    : `Exceeds: +${formatCurrency(diff)}`}
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Installments Table */}
                      <div className="bg-card rounded-lg border border-border overflow-hidden">
                        <div className="px-3.5 py-2.5 bg-secondary/15 border-b border-border flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-[12px] font-bold text-foreground uppercase tracking-wider">
                              Payment Schedule
                            </span>
                            <span className="text-[11px] text-muted-foreground font-medium">
                              ({installmentInfo.installments.length}{" "}
                              {installmentInfo.installments.length === 1
                                ? "part"
                                : "parts"}
                              )
                            </span>
                          </div>

                          {isOwner && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  if (paidAmount > 0 && remainingAmount > 0) {
                                    setAutoSplitMode("PENDING");
                                  } else {
                                    setAutoSplitMode("TOTAL");
                                  }
                                  setIsAutoSplitModalOpen(true);
                                }}
                                className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-secondary hover:bg-secondary/80 text-foreground border border-border rounded-md transition-all cursor-pointer"
                                title="Automatically generate installment schedule"
                              >
                                <Layers size={12} className="text-primary" />{" "}
                                Auto-Split Plan
                              </button>
                              <button
                                type="button"
                                onClick={handleOpenAddInstallment}
                                className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-md transition-all shadow-sm cursor-pointer"
                              >
                                <Plus size={12} /> Add Installment
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[12px]">
                            <thead>
                              <tr className="bg-secondary/10 border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                                <th className="px-3 py-2 w-12 text-center">#</th>
                                <th className="px-3 py-2">Installment Title</th>
                                <th className="px-3 py-2">Due Date</th>
                                <th className="px-3 py-2 text-right">Amount</th>
                                <th className="px-3 py-2 text-right">
                                  Allocated Paid
                                </th>
                                <th className="px-3 py-2 text-right">
                                  Remaining Due
                                </th>
                                <th className="px-3 py-2 text-center">Status</th>
                                <th className="px-3 py-2">Notes</th>
                                {isOwner && (
                                  <th className="px-3 py-2 text-center w-20">
                                    Actions
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {installmentInfo.installments.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={isOwner ? 9 : 8}
                                    className="px-4 py-6 text-center text-muted-foreground text-xs"
                                  >
                                    No installments created yet. Click{" "}
                                    <strong className="text-foreground">
                                      "Add Installment"
                                    </strong>{" "}
                                    or{" "}
                                    <strong className="text-foreground">
                                      "Auto-Split Plan"
                                    </strong>{" "}
                                    to configure payment schedule.
                                  </td>
                                </tr>
                              ) : (
                                installmentInfo.installments.map(
                                  (inst: any, idx: number) => {
                                    return (
                                      <tr
                                        key={inst.id || idx}
                                        className="hover:bg-secondary/10 transition-colors"
                                      >
                                        <td className="px-3 py-2.5 text-center font-bold text-muted-foreground">
                                          {inst.installmentNumber || idx + 1}
                                        </td>
                                        <td className="px-3 py-2.5 font-bold text-foreground">
                                          {inst.title || `Installment ${idx + 1}`}
                                        </td>
                                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                                          <span
                                            className={
                                              inst.status === "OVERDUE"
                                                ? "text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1"
                                                : ""
                                            }
                                          >
                                            {inst.status === "OVERDUE" && (
                                              <AlertTriangle size={12} />
                                            )}
                                            {formatDisplayDate(inst.dueDate)}
                                          </span>
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-bold text-foreground">
                                          {formatCurrency(inst.amount)}
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                                          {formatCurrency(inst.paidAmount || 0)}
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-semibold text-foreground">
                                          {formatCurrency(inst.remainingDue || 0)}
                                        </td>
                                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                          {inst.status === "COMPLETE" ? (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                              <CheckCircle2 size={11} /> Complete
                                            </span>
                                          ) : inst.status === "OVERDUE" ? (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                              <Clock size={11} /> Overdue
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                                              <Clock size={11} /> Incomplete
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-2.5 text-[11px] text-muted-foreground max-w-xs truncate">
                                          {inst.notes || "—"}
                                        </td>
                                        {isOwner && (
                                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                            <div className="flex items-center justify-center gap-1">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleOpenEditInstallment(inst)
                                                }
                                                className="p-1 text-muted-foreground hover:text-primary hover:bg-secondary rounded transition-colors"
                                                title="Edit Installment"
                                              >
                                                <Pencil size={13} />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleDeleteInstallment(
                                                    inst.id,
                                                    inst.title ||
                                                      `Installment ${idx + 1}`,
                                                  )
                                                }
                                                className="p-1 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 rounded transition-colors"
                                                title="Delete Installment"
                                              >
                                                <Trash2 size={13} />
                                              </button>
                                            </div>
                                          </td>
                                        )}
                                      </tr>
                                    );
                                  },
                                )
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. Transaction Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border flex justify-between items-center bg-card cursor-pointer hover:bg-secondary/20 transition-all"
              onClick={() => toggle("transactions")}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <Building2 className="text-primary" size={15} />
                Transaction History
              </h2>
              <div className="flex items-center gap-2">
                {isOwner && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsTransactionModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Plus size={12} /> Add
                  </button>
                )}
                {isOwner && !isAdmin && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsRefundRequestModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <RotateCcw size={12} /> Refund Request
                  </button>
                )}
                {isAdmin && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsDirectRefundModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <RotateCcw size={12} /> Direct Refund
                  </button>
                )}
                <button className="text-muted-foreground">
                  {openSections.transactions ? (
                    <ChevronUp size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )}
                </button>
              </div>
            </div>

            {openSections.transactions && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-secondary/10 border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                      <th className="px-4 py-2">Date</th>
                      <th className="px-4 py-2">Method</th>
                      <th className="px-4 py-2 text-right">Amount</th>
                      <th className="px-4 py-2">Notes</th>
                      {isAdmin && (
                        <th className="px-4 py-2 text-center w-10">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="text-foreground divide-y divide-border">
                    {(() => {
                      const allTransactions = (booking.transactions || []).filter(
                        (tx: any) => !tx.notes?.startsWith("Vendor Payment (Ref:")
                      );

                      if (allTransactions.length === 0) {
                        return (
                          <tr>
                            <td
                              colSpan={isAdmin ? 5 : 4}
                              className="text-center py-4 text-muted-foreground italic text-[12px]"
                            >
                              No transactions recorded.
                            </td>
                          </tr>
                        );
                      }

                      return allTransactions.map((tx: any) => (
                        <tr
                          key={tx.id}
                          className="hover:bg-secondary/5 transition-colors"
                        >
                          <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">
                            {new Date(tx.paidOn).toLocaleDateString("en-US", {
                              month: "short",
                              day: "2-digit",
                              year: "numeric",
                            })}
                          </td>
                          <td className="px-4 py-2 font-semibold uppercase">
                            {tx.paymentMethod}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-bold ${
                              tx.amount < 0
                                ? "text-red-600 dark:text-red-400"
                                : "text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {tx.amount < 0
                              ? "-"
                              : tx.notes
                                    ?.toLowerCase()
                                    .includes("credit card charges")
                                ? "+"
                                : ""}
                            {formatCurrency(Math.abs(tx.amount))}
                          </td>
                          <td className="px-4 py-2 text-muted-foreground">
                            {(() => {
                              if (!tx.notes) return "—";
                              const receiptMatch = tx.notes.match(
                                /(.*)Receipt:\s*((?:https?:\/\/|\/)[^\s|]+)(.*)/i,
                              );

                              let mainText = tx.notes;
                              let receiptLink: React.ReactNode = null;

                              if (receiptMatch) {
                                const before = receiptMatch[1].trim();
                                const url = encodeURI(receiptMatch[2].trim());
                                const after = receiptMatch[3].trim();
                                mainText =
                                  [before, after].filter(Boolean).join(" ") ||
                                  "No additional notes";
                                receiptLink = (
                                  <a
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-orange-500 hover:text-orange-600 hover:underline font-semibold"
                                  >
                                    <FileText size={12} className="shrink-0" />
                                    View Receipt
                                  </a>
                                );
                              }

                              const isExpanded = expandedTx[tx.id] || false;
                              const shouldTruncate = mainText.length > 100;
                              const displayedText =
                                shouldTruncate && !isExpanded
                                  ? `${mainText.substring(0, 100)}...`
                                  : mainText;

                              return (
                                <div className="flex flex-col gap-1 max-w-[500px]">
                                  <span>{displayedText}</span>
                                  {shouldTruncate && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setExpandedTx((prev) => ({
                                          ...prev,
                                          [tx.id]: !isExpanded,
                                        }));
                                      }}
                                      className="text-primary hover:underline text-[10px] font-bold text-left self-start mt-0.5"
                                    >
                                      {isExpanded ? "Show Less" : "Show More"}
                                    </button>
                                  )}
                                  {receiptLink}
                                </div>
                              );
                            })()}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-2 text-center">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteTransaction(tx.id, tx.amount);
                                }}
                                className="p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded transition-colors"
                                title="Delete Transaction (Admin Only)"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          )}
                        </tr>
                      ));
                    })()}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 3. Vendor Payments & Status Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border flex justify-between items-center bg-card cursor-pointer hover:bg-secondary/20 transition-all"
              onClick={() => toggle("vendorPayments")}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <Wallet className="text-primary" size={15} />
                Vendor Payments & Balances
              </h2>
              <button className="text-muted-foreground">
                {openSections.vendorPayments ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
            </div>

            {openSections.vendorPayments && (
              <div className="p-4 space-y-4">
                {/* Vendor Outstanding summary per vendor on this booking */}
                <div className="border border-border/80 rounded-xl overflow-hidden shadow-sm">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-border/60 text-[9px] uppercase tracking-wider text-muted-foreground font-bold bg-secondary/15">
                        <th className="py-2 px-3">Vendor</th>
                        <th className="py-2 px-3 text-right">Original Cost</th>
                        <th className="py-2 px-3 text-right">Amount Paid</th>
                        <th className="py-2 px-3 text-right">
                          Remaining Balance
                        </th>
                        <th className="py-2 px-3 text-center">
                          Payment Status
                        </th>
                        {(user?.roles?.includes("ADMIN") || user?.roles?.includes("SUPER_ADMIN")) && (
                          <th className="py-2 px-3 text-center w-10"></th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40 font-medium">
                      {booking.bookingVendorPayments &&
                      booking.bookingVendorPayments.length > 0 ? (
                        booking.bookingVendorPayments.map((vp: any) => (
                          <tr key={vp.id} className="hover:bg-secondary/5">
                            <td className="py-2.5 px-3 font-semibold text-primary">
                              {vp.vendor.name}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-foreground/80">
                              {formatCurrency(vp.originalCost)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                              {formatCurrency(vp.amountPaid)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-bold text-foreground">
                              {formatCurrency(vp.remainingBalance)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                  vp.status === "PAID"
                                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                                    : vp.status === "PARTIAL"
                                      ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                                      : "bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20"
                                }`}
                              >
                                {vp.status}
                              </span>
                            </td>
                            {(user?.roles?.includes("ADMIN") || user?.roles?.includes("SUPER_ADMIN")) && (
                              <td className="py-2.5 px-3 text-center">
                                {vp.originalCost === 0 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteVendorPayment(vp.id);
                                    }}
                                    className="text-red-500/70 hover:text-red-600 transition-colors p-1 hover:bg-red-50 dark:hover:bg-red-500/10 rounded"
                                    title="Delete Orphaned Vendor Payment"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-4 text-center text-muted-foreground text-[11px]"
                          >
                            No vendor payment allocations initialized.
                            assignment services to vendors first.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Allocation Timeline / Payment History */}
                <div className="space-y-2">
                  <h3 className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Payment Allocation History
                  </h3>
                  <div className="space-y-2">
                    {booking.vendorPaymentAllocations && booking.vendorPaymentAllocations.length > 0 ? (
                      [...booking.vendorPaymentAllocations]
                        .sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
                        .map((alloc: any) => (
                        <div
                          key={alloc.id}
                          className={`flex items-start justify-between gap-3 p-3 border rounded-lg text-[11px] ${
                            alloc.isReversed
                              ? "border-red-500/20 bg-red-500/5 text-red-700 dark:text-red-400"
                              : "border-border bg-secondary/15 text-foreground"
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 font-bold">
                              <span className="text-primary font-mono">
                                {alloc.vendorPayment.referenceNumber}
                              </span>
                              <span>•</span>
                              <span className="text-muted-foreground">
                                {alloc.vendorPayment.paymentMethod}
                              </span>
                            </div>
                            <p className="text-[10px] text-muted-foreground">
                              Processed By:{" "}
                              {alloc.vendorPayment.createdBy
                                ? `${alloc.vendorPayment.createdBy.firstName} ${alloc.vendorPayment.createdBy.lastName}`
                                : "System"}{" "}
                              • {new Date(alloc.createdAt).toLocaleString()}
                            </p>
                            {alloc.vendorPayment.notes && (
                              <p className="text-[10px] italic text-muted-foreground/80">
                                Notes: {alloc.vendorPayment.notes}
                              </p>
                            )}
                          </div>
                          <div className="text-right">
                            <span className="block font-black text-xs">
                              {alloc.isReversed ? "-" : "+"}
                              {formatCurrency(alloc.amount)}
                            </span>
                            {alloc.isReversed && (
                              <span className="block text-[8px] font-bold uppercase tracking-wider text-red-500 mt-0.5">
                                Reversed
                              </span>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="py-4 text-center text-muted-foreground text-[11px] border border-dashed rounded-lg">
                        No payment allocations found for this booking.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* ── Passenger Details Section ──────────────────────── */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border bg-card cursor-pointer hover:bg-secondary/20 transition-all flex justify-between items-center"
              onClick={() => toggle("passengers")}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1.5">
                  <Users className="text-primary" size={15} />
                  <span>Passenger Details</span>
                </h2>

                {booking.passengers?.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {/* Total Passengers */}
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 text-[10.5px] font-bold shadow-2xs"
                      title="Total Passengers"
                    >
                      <span className="text-[9px] uppercase tracking-wider text-primary/70">Total</span>
                      <span>{passengerCounts.total}</span>
                    </span>

                    {/* Adult */}
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-bold shadow-2xs"
                      title="Total Adults (15+ yrs)"
                    >
                      <span className="text-[9px] uppercase tracking-wider opacity-75">Adult</span>
                      <span>{passengerCounts.adult}</span>
                    </span>

                    {/* Youth */}
                    {(passengerCounts.youth > 0 || booking.passengers.length > 0) && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold shadow-2xs ${
                          passengerCounts.youth > 0
                            ? "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                            : "bg-secondary/40 text-muted-foreground/60 border-border/40"
                        }`}
                        title="Total Youths (12-15 yrs)"
                      >
                        <span className="text-[9px] uppercase tracking-wider opacity-75">Youth</span>
                        <span>{passengerCounts.youth}</span>
                      </span>
                    )}

                    {/* Child */}
                    {(passengerCounts.child > 0 || booking.passengers.length > 0) && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold shadow-2xs ${
                          passengerCounts.child > 0
                            ? "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800"
                            : "bg-secondary/40 text-muted-foreground/60 border-border/40"
                        }`}
                        title="Total Children (2-12 yrs)"
                      >
                        <span className="text-[9px] uppercase tracking-wider opacity-75">Child</span>
                        <span>{passengerCounts.child}</span>
                      </span>
                    )}

                    {/* Infant */}
                    {(passengerCounts.infant > 0 || booking.passengers.length > 0) && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold shadow-2xs ${
                          passengerCounts.infant > 0
                            ? "bg-pink-50 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-800"
                            : "bg-secondary/40 text-muted-foreground/60 border-border/40"
                        }`}
                        title="Total Infants (under 2 yrs)"
                      >
                        <span className="text-[9px] uppercase tracking-wider opacity-75">Infant</span>
                        <span>{passengerCounts.infant}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isOwner && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingPassenger(null);
                      setIsPassengerModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Plus size={12} /> Add Passenger
                  </button>
                )}
                <button className="text-muted-foreground">
                  {openSections.passengers ? (
                    <ChevronUp size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )}
                </button>
              </div>
            </div>

            {openSections.passengers && (
              <div className="overflow-x-auto">
                {booking.passengers?.length > 0 ? (
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="bg-secondary/10 border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                        <th className="px-3 py-2 text-left">Name</th>
                        <th className="px-3 py-2 text-left">Age / DOB</th>
                        <th className="px-3 py-2 text-left">Contact</th>
                        <th className="px-3 py-2 text-left">Passport</th>
                        <th className="px-3 py-2 text-left">Role</th>
                        <th className="px-3 py-2 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {booking.passengers.map((p: any) => {
                        const ageCat = p.age || "";
                        let ageBadge =
                          "bg-emerald-100 text-emerald-700 border-emerald-200";
                        if (ageCat.startsWith("Infant"))
                          ageBadge =
                            "bg-pink-100 text-pink-700 border-pink-200";
                        else if (ageCat.startsWith("Child"))
                          ageBadge =
                            "bg-blue-100 text-blue-700 border-blue-200";
                        else if (ageCat.startsWith("Youth"))
                          ageBadge =
                            "bg-amber-100 text-amber-700 border-amber-200";
                        return (
                          <tr
                            key={p.id}
                            className="hover:bg-secondary/10 transition-all"
                          >
                            {/* Name */}
                            <td className="px-3 py-2">
                              <div className="font-bold text-foreground uppercase">
                                {p.title} {p.firstName} {p.lastName}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {p.nationality || "—"}
                              </div>
                              {p.specialAssistance && (
                                <span
                                  className="inline-flex items-center mt-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30"
                                  title={`Special Assistance: ${p.specialAssistance}`}
                                >
                                  {p.specialAssistance}
                                </span>
                              )}
                            </td>
                            {/* Age */}
                            <td className="px-3 py-2">
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${ageBadge}`}
                              >
                                {ageCat || "Adult"}
                              </span>
                              {p.dateOfBirth && (
                                <div className="text-[10px] text-muted-foreground mt-0.5">
                                  {new Date(p.dateOfBirth).toLocaleDateString(
                                    "en-GB",
                                    {
                                      day: "2-digit",
                                      month: "short",
                                      year: "numeric",
                                    },
                                  )}
                                </div>
                              )}
                            </td>
                            {/* Contact */}
                            <td className="px-3 py-2">
                              <div className="text-foreground">
                                {p.email || "—"}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {p.phoneNumber || "—"}
                              </div>
                            </td>
                            {/* Passport & E-Ticket */}
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-1.5 font-mono text-foreground">
                                <span>{p.passportNumber || "—"}</span>
                                {p.passportScanKey ? (
                                  <span
                                    className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-500/15 text-emerald-600 border border-emerald-500/30"
                                    title="Passport image uploaded"
                                  >
                                    Scan ✓
                                  </span>
                                ) : (
                                  <span
                                    className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-500/15 text-rose-600 border border-rose-500/30"
                                    title="Passport image missing"
                                  >
                                    No Scan
                                  </span>
                                )}
                              </div>
                              {(() => {
                                const raw = (p.eticket || p.ticketNo || "").trim();
                                if (!raw) return null;

                                if (raw.startsWith("{") && raw.endsWith("}")) {
                                  try {
                                    const parsed = JSON.parse(raw);
                                    const entries = Object.entries(parsed).filter(([_, v]) => !!v);
                                    if (entries.length > 0) {
                                      return (
                                        <div className="flex flex-col gap-1 mt-1 max-w-[240px]">
                                          {entries.map(([carrier, val]: [string, any]) => {
                                            const etktNum = typeof val === "object" && val !== null ? val.eticket || "" : String(val);
                                            const pnrNum = typeof val === "object" && val !== null ? val.pnr || "" : "";
                                            return (
                                              <div key={carrier} className="text-[10px] bg-sky-50 text-sky-900 dark:bg-sky-950/40 dark:text-sky-300 border border-sky-200 dark:border-sky-800 p-1.5 rounded-md flex flex-col font-mono leading-tight shadow-2xs">
                                                <span className="font-extrabold text-[9px] text-sky-700 dark:text-sky-400 uppercase tracking-tight">✈️ {carrier}</span>
                                                {etktNum && <span className="text-[10px]">Tkt: <strong className="font-bold">{etktNum}</strong></span>}
                                                {pnrNum && <span className="text-[10px]">PNR: <strong className="font-bold text-sky-600 dark:text-sky-400">{pnrNum}</strong></span>}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      );
                                    }
                                  } catch (e) {}
                                }

                                return (
                                  <div className="text-[10px] font-mono text-sky-600 dark:text-sky-400 font-bold mt-0.5">
                                    Tkt: {raw}
                                  </div>
                                );
                              })()}
                              {p.passportExpiryDate && (
                                <div className="text-[10px] text-muted-foreground">
                                  Exp:{" "}
                                  {new Date(
                                    p.passportExpiryDate,
                                  ).toLocaleDateString("en-GB", {
                                    day: "2-digit",
                                    month: "short",
                                    year: "numeric",
                                  })}
                                </div>
                              )}
                            </td>
                            {/* Role */}
                            <td className="px-3 py-2">
                              <span className="text-[10px] font-semibold text-muted-foreground">
                                {p.role}
                              </span>
                            </td>
                            {/* Actions */}
                            <td className="px-3 py-2">
                              {isOwner ? (
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    onClick={() => {
                                      setEditingPassenger(p);
                                      setIsPassengerModalOpen(true);
                                    }}
                                    className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-primary transition-all"
                                    title="Edit Passenger"
                                  >
                                    <Pencil size={11} />
                                  </button>
                                  <button
                                    onClick={() => handleDeletePassenger(p.id)}
                                    className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-rose-600 transition-all"
                                    title="Delete Passenger"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              ) : (
                                <div className="text-center text-muted-foreground">
                                  —
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-center py-4 text-muted-foreground italic text-[12px]">
                    No passengers added yet.
                  </p>
                )}
              </div>
            )}
          </section>
          {/* 3. Flight Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border bg-card cursor-pointer hover:bg-secondary/20 transition-all flex justify-between items-center"
              onClick={() => toggle("flights")}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <Plane className="text-primary" size={15} />
                Flights & PNR
              </h2>
              <div className="flex items-center gap-2">
                {canEditFlights && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingFlight(null);
                        setPnrModalStep("form");
                        setIsPnrModalOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary font-bold rounded-lg text-xs transition-colors cursor-pointer border border-primary/20 shadow-2xs"
                    >
                      <Plus size={13} /> Add Flight
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingFlight(null);
                        setPnrModalStep("pnr");
                        setIsPnrModalOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary font-bold rounded-lg text-xs transition-colors cursor-pointer border border-primary/20 shadow-2xs"
                    >
                      <Plus size={13} /> PNR Converter
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingFlight(null);
                        setPnrModalStep("search");
                        setIsPnrModalOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary font-bold rounded-lg text-xs transition-colors cursor-pointer border border-primary/20 shadow-2xs"
                    >
                      <Search size={13} /> Add Existing Flight
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (
                      booking &&
                      booking.flightServices &&
                      booking.flightServices.length > 0
                    ) {
                      setPrintTicketSelectedFlight(sortFlightsChronologically(booking.flightServices)[0]);
                      setPrintTicketFlightScope("all");
                      setPrintTicketSelectedPassenger("all");
                      setIsPrintTicketModalOpen(true);
                    } else {
                      toast.error(
                        "No flights registered in this booking to print.",
                      );
                    }
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 font-bold rounded-lg text-xs transition-colors cursor-pointer border border-sky-500/20 shadow-2xs"
                >
                  <Printer size={13} /> Print Tickets
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (
                      !booking ||
                      !booking.flightServices ||
                      booking.flightServices.length === 0
                    ) {
                      toast.error(
                        "No flight segments registered in this booking to send ticket order.",
                      );
                      return;
                    }

                    openTicketOrderModal("ALL");
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-orange-500/10 hover:bg-orange-500/20 text-orange-600 dark:text-orange-400 font-bold rounded-lg text-xs transition-all cursor-pointer border border-orange-500/20 shadow-2xs active:scale-95"
                  title="Send Flight Ticket Order directly to office@terrifictravel.co.uk and ticketing@terrifictravel.co.uk"
                >
                  <Send size={13} /> Send Ticket Order
                </button>
                <button className="text-muted-foreground p-1 hover:text-foreground transition-colors">
                  {openSections.flights ? (
                    <ChevronUp size={16} />
                  ) : (
                    <ChevronDown size={16} />
                  )}
                </button>
              </div>
            </div>

            {openSections.flights && (
              <div className="px-4 py-3 bg-card space-y-3">
                <div className="space-y-2">
                  {booking.flightServices?.length > 0 ? (
                    (() => {
                      // 1. Group flight segments by PNR (case-insensitive, fallback to "No PNR Assigned" if empty)
                      const groups: { [key: string]: any[] } = {};
                      booking.flightServices.forEach((fs: any) => {
                        const rawPnr = (fs.pnr || "").trim();
                        const pnrKey =
                          !rawPnr ||
                          rawPnr.toLowerCase() === "pending" ||
                          rawPnr.toLowerCase() === "n/a"
                            ? "No PNR Assigned"
                            : rawPnr.toUpperCase();
                        if (!groups[pnrKey]) {
                          groups[pnrKey] = [];
                        }
                        groups[pnrKey].push(fs);
                      });

                      // 2. Sort flights inside each group chronologically (date first, then departure time)
                      const sortedGroups: { [key: string]: any[] } = {};
                      Object.keys(groups).forEach((key) => {
                        sortedGroups[key] = sortFlightsChronologically(groups[key]);
                      });

                      // 3. Sort PNR groups by the earliest flight date & time of the group
                      const sortedPnrKeys = Object.keys(sortedGroups).sort((keyA, keyB) => {
                        if (keyA === "No PNR Assigned") return 1;
                        if (keyB === "No PNR Assigned") return -1;
                        return compareFlightsChronologically(sortedGroups[keyA][0], sortedGroups[keyB][0]);
                      });

                      // Helper to parse airport strings like "DUBAI INTERNATIONAL AIRPORT AL (DXB)"
                      const parseAirportInfo = (rawStr: string) => {
                        if (!rawStr) return { code: "", name: "" };
                        const match = rawStr.match(/\(([^)]+)\)/);
                        const code = match ? match[1].trim().toUpperCase() : "";
                        let name = rawStr.replace(/\([^)]+\)/g, "").trim().replace(/\s+/g, " ");
                        const titleCase = (s: string) =>
                          s
                            .toLowerCase()
                            .split(" ")
                            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
                            .join(" ");
                        return {
                          code: code || (rawStr.length <= 4 ? rawStr.toUpperCase() : rawStr.slice(0, 3).toUpperCase()),
                          name: titleCase(name),
                        };
                      };

                      // 4. Render the groups
                      return sortedPnrKeys.map((pnrKey) => {
                        const sortedFlights = sortedGroups[pnrKey];
                        return (
                          <div key={pnrKey} className="space-y-2.5 border-b border-border/40 pb-4 last:border-0 last:pb-0">
                            {/* PNR Header */}
                            {(() => {
                              let groupRouteSummary = "";
                              if (sortedFlights.length === 1) {
                                const dep = parseAirportInfo(sortedFlights[0].departedFrom).code;
                                const arr = parseAirportInfo(sortedFlights[0].arrivedAt).code;
                                groupRouteSummary = dep && arr ? `${dep} → ${arr}` : "";
                              } else if (sortedFlights.length > 1) {
                                const points: string[] = [];
                                sortedFlights.forEach((f: any, i: number) => {
                                  const dep = parseAirportInfo(f.departedFrom).code;
                                  const arr = parseAirportInfo(f.arrivedAt).code;
                                  if (i === 0 && dep) points.push(dep);
                                  if (arr) points.push(arr);
                                });
                                groupRouteSummary = points.join(" → ");
                              }

                              const statuses = sortedFlights.map((f: any) => (f.status || "CONFIRMED").toUpperCase());
                              const allIssued = statuses.length > 0 && statuses.every((s: string) => s === "TICKET_ISSUED");
                              const anySent = statuses.some((s: string) => s === "ORDER_SENT");
                              const allCancelled = statuses.length > 0 && statuses.every((s: string) => s === "CANCELLED");

                              let pnrBadgeClass = "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30";
                              let pnrIcon = <Check size={11} />;
                              let pnrLabel = "Confirmed";

                              if (allIssued) {
                                pnrBadgeClass = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
                                pnrIcon = <CheckCircle2 size={11} />;
                                pnrLabel = "Tickets Issued";
                              } else if (anySent) {
                                pnrBadgeClass = "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30";
                                pnrIcon = <Mail size={11} />;
                                pnrLabel = "Order Sent";
                              } else if (allCancelled) {
                                pnrBadgeClass = "bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30";
                                pnrIcon = <XCircle size={11} />;
                                pnrLabel = "Cancelled";
                              }

                              return (
                                <div className="flex flex-wrap items-center justify-between bg-secondary/40 dark:bg-secondary/20 px-3.5 py-2 rounded-xl border border-border/60 gap-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <div className="flex items-center gap-1.5">
                                      <span className="w-2 h-2 bg-primary rounded-full animate-pulse flex-shrink-0" />
                                      <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                                        PNR Journey
                                      </span>
                                    </div>
                                    {pnrKey === "No PNR Assigned" ? (
                                      <span className="text-xs font-semibold text-muted-foreground">
                                        No PNR Assigned {groupRouteSummary && `(${groupRouteSummary})`}
                                      </span>
                                    ) : (
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        {pnrKey.split(/[,;\s]+/).map((pnrItem: string) => (
                                          <strong
                                            key={pnrItem}
                                            className="text-primary bg-primary/10 border border-primary/25 px-2 py-0.5 rounded font-mono font-bold text-xs shadow-2xs"
                                          >
                                            {pnrItem}
                                          </strong>
                                        ))}
                                        {groupRouteSummary && (
                                          <span className="text-xs font-bold text-foreground/85 flex items-center gap-1 ml-1">
                                            <span className="text-primary font-bold">✈</span> {groupRouteSummary}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-2 flex-wrap">
                                    {/* PNR Status Badge & Quick Dropdown */}
                                    <div className="relative group/pnrstatus">
                                      <button
                                        type="button"
                                        onClick={(e) => e.stopPropagation()}
                                        className={`inline-flex items-center gap-1 text-[10.5px] font-bold uppercase px-2.5 py-0.5 rounded-lg border shadow-2xs transition-all cursor-pointer select-none ${pnrBadgeClass}`}
                                        title="Click to update status for all segments in this PNR"
                                      >
                                        {pnrIcon}
                                        <span>{pnrLabel}</span>
                                        <ChevronDown size={10} className="opacity-70 group-hover/pnrstatus:rotate-180 transition-transform" />
                                      </button>
                                      <div className="absolute right-0 top-full mt-1 z-30 hidden group-hover/pnrstatus:flex flex-col bg-popover border border-border rounded-xl shadow-xl py-1 min-w-[160px]">
                                        <div className="px-3 py-1 text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/60">
                                          Update PNR Status
                                        </div>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleUpdatePnrStatus(pnrKey, "CONFIRMED");
                                          }}
                                          className="px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer text-foreground"
                                        >
                                          <Check size={13} className="text-sky-500" /> Confirmed
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleUpdatePnrStatus(pnrKey, "ORDER_SENT");
                                          }}
                                          className="px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer text-foreground"
                                        >
                                          <Mail size={13} className="text-indigo-500" /> Order Sent
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleUpdatePnrStatus(pnrKey, "TICKET_ISSUED");
                                          }}
                                          className="px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer text-foreground"
                                        >
                                          <CheckCircle2 size={13} className="text-emerald-500" /> Tickets Issued
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleUpdatePnrStatus(pnrKey, "CANCELLED");
                                          }}
                                          className="px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer text-rose-600"
                                        >
                                          <XCircle size={13} className="text-rose-500" /> Cancelled
                                        </button>
                                      </div>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openTicketOrderModal(pnrKey);
                                      }}
                                      className="flex items-center gap-1.5 px-2.5 py-1 bg-orange-500/10 hover:bg-orange-500/20 text-orange-600 dark:text-orange-400 font-bold rounded-lg text-xs transition-all cursor-pointer border border-orange-500/20 shadow-2xs active:scale-95"
                                      title={`Send Ticket Order specifically for PNR ${pnrKey}`}
                                    >
                                      <Send size={11} /> Send PNR Order
                                    </button>
                                    <span className="text-[10px] bg-secondary text-muted-foreground border border-border/50 px-2 py-0.5 rounded-md font-bold uppercase tracking-wider">
                                      {sortedFlights.length} {sortedFlights.length === 1 ? "segment" : "segments"}
                                    </span>
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Group Segment Cards */}
                            <div className="space-y-2.5">
                              {sortedFlights.map((fs: any, idx: number) => {
                                const nextFlight = sortedFlights[idx + 1];
                                const isConnecting = getIsConnectingFlight(fs, nextFlight);
                                const layoverTime = isConnecting ? calculateLayoverTime(fs, nextFlight) : "";

                                const depInfo = parseAirportInfo(fs.departedFrom || "");
                                const arrInfo = parseAirportInfo(fs.arrivedAt || "");
                                const transitHub = arrInfo.code || arrInfo.name;

                                let parsedNotes: any = null;
                                if (fs.notes) {
                                  try {
                                    parsedNotes = JSON.parse(fs.notes);
                                  } catch (e) {}
                                }
                                const depTerminal = parsedNotes?.depTerminal;
                                const arrTerminal = parsedNotes?.arrTerminal;
                                const nationalityOnly =
                                  parsedNotes?.associatedNationality &&
                                  parsedNotes.associatedNationality !== "ALL"
                                    ? parsedNotes.associatedNationality
                                    : null;
                                const assignedPaxIds: string[] = Array.isArray(
                                  parsedNotes?.assignedPassengerIds,
                                )
                                  ? parsedNotes.assignedPassengerIds
                                  : [];
                                const assignedPaxList =
                                  assignedPaxIds.length > 0 && booking.passengers
                                    ? booking.passengers.filter((p: any) =>
                                        assignedPaxIds.includes(p.id),
                                      )
                                    : [];
                                const airlineName = getAirlineKey(fs);

                                return (
                                  <React.Fragment key={fs.id}>
                                    <div className="w-full pb-0.5">
                                      <div className={`border border-border/70 bg-card hover:bg-card/95 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-4 hover:border-primary/40 hover:shadow-md transition-all text-xs shadow-2xs relative overflow-hidden group w-full ${fs.status === 'CANCELLED' ? 'opacity-60 saturate-50' : ''}`}>
                                        {isConnecting && (
                                          <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-amber-500"></div>
                                        )}
                                        {idx > 0 && getIsConnectingFlight(sortedFlights[idx - 1], fs) && (
                                          <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-sky-500"></div>
                                        )}

                                        {/* Left: Flight & PNR Info */}
                                        <div className="flex items-start gap-3 w-full lg:w-auto lg:min-w-[200px] lg:max-w-[260px] flex-shrink-0">
                                          <div className="w-10 h-10 bg-primary/10 text-primary border border-primary/20 rounded-xl flex items-center justify-center font-bold text-sm shadow-2xs flex-shrink-0 mt-0.5">
                                            <Plane size={18} className="text-primary group-hover:rotate-12 transition-transform" />
                                          </div>
                                          <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <h4 className="font-black text-foreground text-base tracking-tight">
                                                {fs.flightNo}
                                              </h4>
                                              <span className="text-[10px] bg-secondary text-foreground/80 border border-border/70 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                                                {fs.flightClass || "Economy (Y)"}
                                              </span>
                                              {parsedNotes?.checkInType === "SELF" ? (
                                                <span className="text-[10px] bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                                                  Self Check-in
                                                </span>
                                              ) : (
                                                <span className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                                                  Auto Check-in
                                                </span>
                                              )}
                                            </div>

                                            {airlineName && (
                                              <p className="text-[11px] font-semibold text-muted-foreground truncate max-w-[200px] mt-0.5" title={airlineName}>
                                                {airlineName}
                                              </p>
                                            )}

                                            {fs.date && (
                                              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground font-medium mt-1">
                                                <Calendar size={11} className="text-primary/70 flex-shrink-0" />
                                                <span className="text-foreground/90 font-semibold">
                                                  {new Date(fs.date).toLocaleDateString("en-GB", {
                                                    weekday: "short",
                                                    day: "2-digit",
                                                    month: "short",
                                                    year: "numeric",
                                                  })}
                                                </span>
                                              </div>
                                            )}

                                            <div className="flex flex-wrap items-center gap-1.5 mt-2">
                                              {/* PNR & Reference Pills */}
                                              {(() => {
                                                const gds = fs.gdsPnr || fs.pnr;
                                                const air = fs.airlinePnr;
                                                const ref = fs.thirdPartyBookingReference;

                                                if (!gds && !air && !ref) return null;

                                                return (
                                                  <>
                                                    {gds && (
                                                      <span
                                                        className="bg-primary/10 text-primary border border-primary/25 px-1.5 py-0.5 rounded font-mono font-bold text-[10px] tracking-wide"
                                                        title="GDS PNR / Record Locator"
                                                      >
                                                        {fs.gdsPnr ? `GDS: ${fs.gdsPnr}` : gds}
                                                      </span>
                                                    )}
                                                    {air && (
                                                      <span
                                                        className="bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/25 px-1.5 py-0.5 rounded font-mono font-bold text-[10px] tracking-wide"
                                                        title="Airline PNR"
                                                      >
                                                        Air: {air}
                                                      </span>
                                                    )}
                                                    {ref && (
                                                      <span
                                                        className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 px-1.5 py-0.5 rounded font-mono font-bold text-[10px] tracking-wide"
                                                        title="Third Party Booking Reference"
                                                      >
                                                        Ref: {ref}
                                                      </span>
                                                    )}
                                                  </>
                                                );
                                              })()}

                                              {/* Interactive Flight Status Badge */}
                                              {(() => {
                                                const s = (fs.status || "CONFIRMED").toUpperCase();
                                                let badgeCls = "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30";
                                                let ic = <Check size={10} />;
                                                let txt = "Confirmed";

                                                if (s === "ORDER_SENT") {
                                                  badgeCls = "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30";
                                                  ic = <Mail size={10} />;
                                                  txt = "Order Sent";
                                                } else if (s === "TICKET_ISSUED") {
                                                  badgeCls = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
                                                  ic = <CheckCircle2 size={10} />;
                                                  txt = "Ticket Issued";
                                                } else if (s === "CANCELLED") {
                                                  badgeCls = "bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30";
                                                  ic = <XCircle size={10} />;
                                                  txt = "Cancelled";
                                                }

                                                return (
                                                  <div className="relative group/fsstatus inline-flex items-center">
                                                    <button
                                                      type="button"
                                                      onClick={(e) => e.stopPropagation()}
                                                      className={`inline-flex items-center gap-1 text-[9.5px] font-bold uppercase px-2 py-0.5 rounded-md border shadow-2xs cursor-pointer select-none transition-all ${badgeCls}`}
                                                      title="Click to change flight status"
                                                    >
                                                      {ic}
                                                      <span>{txt}</span>
                                                      <ChevronDown size={8} className="opacity-70 group-hover/fsstatus:rotate-180 transition-transform" />
                                                    </button>
                                                    <div className="absolute left-0 top-full mt-1 z-30 hidden group-hover/fsstatus:flex flex-col bg-popover border border-border rounded-xl shadow-xl py-1 min-w-[150px]">
                                                      <div className="px-2.5 py-1 text-[8.5px] font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/60">
                                                        Update Flight Status
                                                      </div>
                                                      <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); handleUpdateFlightStatus(fs.id, "CONFIRMED"); }}
                                                        className={`px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer ${s === "CONFIRMED" ? "text-primary" : "text-foreground"}`}
                                                      >
                                                        <Check size={12} className="text-sky-500" /> Confirmed
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); handleUpdateFlightStatus(fs.id, "ORDER_SENT"); }}
                                                        className={`px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer ${s === "ORDER_SENT" ? "text-primary" : "text-foreground"}`}
                                                      >
                                                        <Mail size={12} className="text-indigo-500" /> Order Sent
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); handleUpdateFlightStatus(fs.id, "TICKET_ISSUED"); }}
                                                        className={`px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer ${s === "TICKET_ISSUED" ? "text-primary" : "text-foreground"}`}
                                                      >
                                                        <CheckCircle2 size={12} className="text-emerald-500" /> Ticket Issued
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); handleUpdateFlightStatus(fs.id, "CANCELLED"); }}
                                                        className={`px-3 py-1.5 text-left text-xs font-bold hover:bg-secondary/60 flex items-center gap-2 cursor-pointer ${s === "CANCELLED" ? "text-primary" : "text-rose-600"}`}
                                                      >
                                                        <XCircle size={12} className="text-rose-500" /> Cancelled
                                                      </button>
                                                    </div>
                                                  </div>
                                                );
                                              })()}

                                              {/* Issue Date Pill if Ticket Issued */}
                                              {fs.issueDate && fs.status === "TICKET_ISSUED" && (
                                                <span className="text-[9.5px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-md font-bold inline-flex items-center gap-1">
                                                  Issued: {new Date(fs.issueDate).toLocaleDateString("en-GB")}
                                                </span>
                                              )}

                                              {isConnecting && (
                                                <span className="text-[9.5px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-md font-bold uppercase">
                                                  Connecting
                                                </span>
                                              )}

                                              {nationalityOnly && (
                                                <span className="text-[9.5px] bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 px-2 py-0.5 rounded-md font-bold uppercase inline-flex items-center gap-1">
                                                  🌐 {nationalityOnly} Only
                                                </span>
                                              )}

                                              {assignedPaxList.length > 0 && (
                                                <span
                                                  className="text-[9.5px] bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-md font-bold inline-flex items-center gap-1 cursor-help"
                                                  title={`Assigned to this flight: ${assignedPaxList.map((p: any) => `${p.title ? `${p.title} ` : ""}${p.firstName} ${p.lastName}`).join(", ")}`}
                                                >
                                                  <Users size={10} />
                                                  {assignedPaxList.length === 1
                                                    ? `${assignedPaxList[0].firstName} ${assignedPaxList[0].lastName}`
                                                    : `${assignedPaxList.length} Pax Assigned`}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        </div>

                                        {/* Middle: Route & Times & Baggage */}
                                        <div className="flex-1 w-full min-w-0 bg-secondary/30 dark:bg-secondary/20 rounded-xl p-3 sm:p-4 border border-border/60">
                                          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-5">
                                            {/* Departure */}
                                            <div className="flex flex-col items-start min-w-0">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="font-black text-foreground text-lg sm:text-xl tracking-tight leading-none whitespace-nowrap">
                                                  {fs.departTime || "—"}
                                                </span>
                                                <span className="font-mono font-bold text-xs px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 shrink-0">
                                                  {depInfo.code}
                                                </span>
                                                {depTerminal && (
                                                  <span className="text-[9px] bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 px-1 py-0.5 rounded font-black uppercase shrink-0">
                                                    T{depTerminal}
                                                  </span>
                                                )}
                                              </div>
                                              <p className="text-[11.5px] text-muted-foreground font-semibold mt-1 leading-snug break-words" title={fs.departedFrom}>
                                                {depInfo.name || fs.departedFrom}
                                              </p>
                                            </div>

                                            {/* Flight Path Graphic */}
                                            <div className="flex flex-col items-center justify-center px-2 sm:px-4 shrink-0 min-w-[70px] sm:min-w-[100px]">
                                              <span className="text-[9px] font-bold text-muted-foreground/70 uppercase tracking-widest mb-1">
                                                Direct
                                              </span>
                                              <div className="w-full flex items-center relative">
                                                <div className="w-2 h-2 rounded-full border-2 border-primary bg-card shrink-0" />
                                                <div className="h-[2px] flex-1 bg-gradient-to-r from-primary/30 via-primary to-primary/30 relative">
                                                  <Plane className="w-3.5 h-3.5 text-primary absolute left-1/2 -top-[7px] -translate-x-1/2 transform transition-transform group-hover:translate-x-1" />
                                                </div>
                                                <div className="w-2 h-2 rounded-full bg-primary shrink-0" />
                                              </div>
                                            </div>

                                            {/* Arrival */}
                                            <div className="flex flex-col items-end min-w-0 text-right">
                                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                                {arrTerminal && (
                                                  <span className="text-[9px] bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 px-1 py-0.5 rounded font-black uppercase shrink-0">
                                                    T{arrTerminal}
                                                  </span>
                                                )}
                                                <span className="font-mono font-bold text-xs px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 shrink-0">
                                                  {arrInfo.code}
                                                </span>
                                                <span className="font-black text-foreground text-lg sm:text-xl tracking-tight leading-none whitespace-nowrap">
                                                  {fs.arrivalTime || "—"}
                                                </span>
                                              </div>
                                              <p className="text-[11.5px] text-muted-foreground font-semibold mt-1 leading-snug break-words text-right" title={fs.arrivedAt}>
                                                {arrInfo.name || fs.arrivedAt}
                                              </p>
                                            </div>
                                          </div>

                                          {/* Baggage Micro-Pills */}
                                          {(fs.baggage || fs.carryOnBaggage || fs.personalItem) && (
                                            <div className="flex flex-wrap items-center justify-start sm:justify-center gap-1.5 mt-3 pt-2.5 border-t border-border/40">
                                              {fs.baggage && (
                                                <span className="inline-flex items-center gap-1 bg-background text-foreground/85 border border-border/70 px-2 py-0.5 rounded-md text-[10px] font-medium shadow-2xs">
                                                  <span>🧳</span> Checked: <strong className="font-bold text-foreground">{fs.baggage}</strong>
                                                </span>
                                              )}
                                              {fs.carryOnBaggage && (
                                                <span className="inline-flex items-center gap-1 bg-background text-foreground/85 border border-border/70 px-2 py-0.5 rounded-md text-[10px] font-medium shadow-2xs">
                                                  <span>🛍️</span> Hand Carry: <strong className="font-bold text-foreground">{fs.carryOnBaggage}</strong>
                                                </span>
                                              )}
                                              {fs.personalItem && (
                                                <span className="inline-flex items-center gap-1 bg-background text-foreground/85 border border-border/70 px-2 py-0.5 rounded-md text-[10px] font-medium shadow-2xs">
                                                  <span>🎒</span> Personal Item: <strong className="font-bold text-foreground">{fs.personalItem}</strong>
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>

                                        {/* Right: Price & Vertical Action Icons */}
                                        <div className="flex items-center lg:items-center justify-between lg:justify-end w-full lg:w-auto gap-3.5 flex-shrink-0 self-stretch lg:self-center border-t lg:border-t-0 border-border/50 pt-3 lg:pt-0">
                                          <div className="text-left lg:text-right flex-shrink-0">
                                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
                                              Total Fare
                                            </span>
                                            <p className="font-black text-primary text-xl tracking-tight leading-tight">
                                              {formatCurrency(fs.price)}
                                            </p>
                                            {fs.agentQuotedPrice !== undefined && fs.agentQuotedPrice !== null && (
                                              <p className="text-[10.5px] text-muted-foreground font-medium mt-0.5">
                                                Quoted: <span className="font-semibold text-foreground/80">{formatCurrency(fs.agentQuotedPrice)}</span>
                                              </p>
                                            )}
                                          </div>

                                          {/* Grouped Action Toolbar (Vertical layout on desktop) */}
                                          <div className="flex flex-row lg:flex-col items-center gap-1 bg-secondary/50 dark:bg-secondary/30 border border-border/60 rounded-xl p-1 shadow-2xs shrink-0">
                                            <button
                                              type="button"
                                              onClick={async (e) => {
                                                e.stopPropagation();
                                                try {
                                                  await apiClient.post(`/issuance/tickets/from-booking/${booking.id}`, {
                                                    type: "FLIGHT",
                                                    serviceId: fs.id,
                                                  });
                                                  toast.success(`Issuance request created for Flight ${fs.flightNo}! Sent to Issuance Board.`);
                                                } catch (err: any) {
                                                  toast.error(err.response?.data?.error || "Failed to create issuance request");
                                                }
                                              }}
                                              className="p-1.5 hover:bg-sky-500/15 text-muted-foreground hover:text-sky-600 dark:hover:text-sky-400 rounded-lg transition-colors cursor-pointer"
                                              title="Request Flight Issuance (Send to Issuance Board)"
                                            >
                                              <Ticket size={15} />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setPrintTicketSelectedFlight(fs);
                                                setPrintTicketFlightScope("single");
                                                setPrintTicketSelectedPassenger("all");
                                                setIsPrintTicketModalOpen(true);
                                              }}
                                              className="p-1.5 hover:bg-emerald-500/15 text-muted-foreground hover:text-emerald-600 dark:hover:text-emerald-400 rounded-lg transition-colors cursor-pointer"
                                              title="Print E-Ticket"
                                            >
                                              <Printer size={15} />
                                            </button>
                                            {canEditFlights && (
                                              <>
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setEditingFlight(fs);
                                                    setPnrModalStep("form");
                                                    setIsPnrModalOpen(true);
                                                  }}
                                                  className="p-1.5 hover:bg-primary/15 text-muted-foreground hover:text-primary rounded-lg transition-colors cursor-pointer"
                                                  title="Edit Flight"
                                                >
                                                  <Pencil size={15} />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleDeleteFlight(fs.id);
                                                  }}
                                                  className="p-1.5 hover:bg-rose-500/15 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                                                  title="Delete Flight"
                                                >
                                                  <Trash2 size={15} />
                                                </button>
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    </div>

                                    {isConnecting && (
                                      <div className="flex items-center justify-center py-2 relative my-1">
                                        <div className="absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-[2px] bg-gradient-to-b from-amber-500 to-sky-500 opacity-30 z-0"></div>
                                        <div className="flex items-center gap-1.5 px-4 py-1.5 bg-amber-500/15 border border-amber-500/30 rounded-full text-amber-800 dark:text-amber-200 text-[10.5px] font-bold shadow-2xs relative z-10 hover:scale-[1.02] transition-transform backdrop-blur-sm">
                                          <Clock size={12} className="text-amber-600 dark:text-amber-400 animate-pulse" />
                                          <span>
                                            Transit Time: <strong className="text-amber-950 dark:text-amber-100 font-black">{layoverTime}</strong> in transit at <strong className="text-amber-950 dark:text-amber-100 font-black">{transitHub}</strong>
                                          </span>
                                        </div>
                                      </div>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </div>
                          </div>
                        );
                      });
                    })()
                  ) : (
                    <p className="text-center py-3 text-muted-foreground italic text-[12px]">
                      No flights registered.
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 4. Accommodation Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border flex justify-between items-center bg-card cursor-pointer hover:bg-secondary/20 transition-all"
              onClick={() => toggle("accommodation")}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <Hotel className="text-primary" size={15} />
                Hotel Details
              </h2>
              <div className="flex items-center gap-2">
                {isOwner && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingAccommodation(null);
                      setIsHotelModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Plus size={12} /> Add
                  </button>
                )}
                <button className="text-muted-foreground">
                  {openSections.accommodation ? (
                    <ChevronUp size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )}
                </button>
              </div>
            </div>

            {openSections.accommodation && (
              <div className="p-3">
                {booking.accommodations?.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[...booking.accommodations]
                      .sort((a: any, b: any) => new Date(a.checkInDate).getTime() - new Date(b.checkInDate).getTime())
                      .map((acc: any) => (
                      <div
                        key={acc.id}
                        className="border border-border rounded-lg p-2.5 relative text-[12px]"
                      >
                        <span className={`absolute -top-2.5 left-2 bg-card px-1.5 py-0.2 text-[8px] font-bold rounded uppercase border ${
                          acc.hotelConfirmationNumber || acc.confirmationNumber
                            ? 'text-emerald-600 border-emerald-300 dark:border-emerald-800'
                            : acc.reservationNumber
                            ? 'text-sky-600 border-sky-300 dark:border-sky-800'
                            : 'text-amber-600 border-amber-300 dark:border-amber-800'
                        }`}>
                          {acc.hotelConfirmationNumber || acc.confirmationNumber
                            ? 'Confirmed'
                            : acc.reservationNumber
                            ? 'Reserved'
                            : 'Pending'}
                        </span>

                        <div className="flex justify-between items-start mt-0.5">
                          <h4 className="font-bold text-foreground">
                            {acc.hotelName} {acc.city ? `(${acc.city})` : ""}
                          </h4>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                printDocument(
                                  renderHotelVoucher(
                                    getTemplateContent("HOTEL_VOUCHER"),
                                    booking,
                                    acc,
                                  ),
                                  `Hotel_Voucher_${acc.hotelName.replace(/\s+/g, "_")}`,
                                );
                              }}
                              className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                              title="Print Hotel Voucher"
                            >
                              <FileText size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  await apiClient.post(`/issuance/tickets/from-booking/${booking.id}`, {
                                    type: "HOTEL",
                                    serviceId: acc.id,
                                  });
                                  toast.success(`Issuance request created for ${acc.hotelName}! Sent to Issuance Board.`);
                                } catch (err: any) {
                                  toast.error(err.response?.data?.error || "Failed to create issuance request");
                                }
                              }}
                              className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                              title="Request Hotel Issuance (Send to Issuance Board)"
                            >
                              <Ticket size={11} />
                            </button>
                            {(isAdminUser || isManagerUser) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAdjustingService({ type: 'hotel', data: acc });
                                }}
                                className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                                title="Adjust Hotel Price (Upgrade / Downgrade)"
                              >
                                <Tag size={11} />
                              </button>
                            )}
                            {isOwner && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingAccommodation(acc);
                                    setIsHotelModalOpen(true);
                                  }}
                                  className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-primary transition-all"
                                  title="Edit Hotel"
                                >
                                  <Pencil size={11} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteAccommodation(acc.id);
                                  }}
                                  className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-rose-600 transition-all"
                                  title="Delete Hotel"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="space-y-0.5 mt-1.5">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground text-[12px]">
                              In:
                            </span>
                            <span className="font-medium text-foreground text-[12px]">
                              {new Date(acc.checkInDate).toLocaleDateString(
                                "en-US",
                                {
                                  month: "short",
                                  day: "2-digit",
                                  year: "numeric",
                                },
                              )}{" "}
                              {acc.checkInTime ? `@ ${acc.checkInTime}` : ""}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground text-[12px]">
                              Out:
                            </span>
                            <span className="font-medium text-foreground text-[12px]">
                              {new Date(acc.checkOutDate).toLocaleDateString(
                                "en-US",
                                {
                                  month: "short",
                                  day: "2-digit",
                                  year: "numeric",
                                },
                              )}{" "}
                              {acc.checkOutTime ? `@ ${acc.checkOutTime}` : ""}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground text-[12px]">
                              Room:
                            </span>
                            <span className="font-medium text-foreground text-[12px]">
                              {acc.roomType} x {acc.qty || 1} (
                              {acc.mealType || "Room Only"})
                            </span>
                          </div>
                          {acc.vendor?.name && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground text-[12px]">
                                Vendor / Supplier:
                              </span>
                              <span className="font-semibold text-foreground text-[12px]">
                                {acc.vendor.name}
                              </span>
                            </div>
                          )}
                          {acc.reservationNumber && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground text-[12px]">
                                Reservation No:
                              </span>
                              <span className="font-mono font-medium text-foreground text-[12px]">
                                {acc.reservationNumber}
                              </span>
                            </div>
                          )}
                          {(acc.hotelConfirmationNumber || acc.confirmationNumber) && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground text-[12px]">
                                Confirmation No:
                              </span>
                              <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-[12px]">
                                {acc.hotelConfirmationNumber || acc.confirmationNumber}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between pt-0.5 border-t border-border/40">
                            <span className="text-muted-foreground font-bold text-[12px]">
                              Booked Price:
                            </span>
                            <span className="font-bold text-foreground text-[12px]">
                              {formatCurrency(acc.price)}
                            </span>
                          </div>
                          {acc.isPriceAdjusted && (() => {
                            const orig = acc.originalPrice ?? acc.price;
                            const isIncrease = acc.price > orig;
                            const diff = Math.abs(acc.price - orig);

                            return (
                              <div className={`mt-1.5 p-1.5 rounded border flex flex-col gap-0.5 text-[11px] ${
                                isIncrease
                                  ? "bg-amber-500/10 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700/60"
                                  : "bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50"
                              }`}>
                                <div className={`flex items-center justify-between font-bold ${
                                  isIncrease
                                    ? "text-amber-800 dark:text-amber-300"
                                    : "text-emerald-800 dark:text-emerald-300"
                                }`}>
                                  <span className="flex items-center gap-1">
                                    {isIncrease ? (
                                      <>
                                        <ArrowUpRight size={11} className="text-amber-600 dark:text-amber-400" />
                                        Rate Increased (+{formatCurrency(diff)})
                                      </>
                                    ) : (
                                      <>
                                        <ArrowDownRight size={11} className="text-emerald-600 dark:text-emerald-400" />
                                        Price Adjusted (Saved: {formatCurrency(acc.totalSavedAmount || diff)})
                                      </>
                                    )}
                                  </span>
                                  {acc.originalPrice && (
                                    <span className="line-through text-muted-foreground font-semibold">
                                      Orig: {formatCurrency(acc.originalPrice)}
                                    </span>
                                  )}
                                </div>
                                {acc.originalBookingDate && (
                                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                                    <span>Booked: {new Date(acc.originalBookingDate).toLocaleDateString("en-GB")}</span>
                                    {acc.priceAdjustments?.[0]?.adjustmentDate && (
                                      <span>Adjusted: {new Date(acc.priceAdjustments[0].adjustmentDate).toLocaleDateString("en-GB")}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          {acc.agentQuotedPrice !== undefined && acc.agentQuotedPrice !== null && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground text-[12px]">
                                Quoted Price:
                              </span>
                              <span className="font-semibold text-muted-foreground text-[12px]">
                                {formatCurrency(acc.agentQuotedPrice)}
                              </span>
                            </div>
                          )}

                          {acc.lastCancellationDate && (() => {
                            const cancelDate = new Date(acc.lastCancellationDate);
                            const now = new Date();
                            const diffDays = Math.ceil((cancelDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
                            const isDanger = diffDays <= 5 && !["CONFIRMED", "CANCELLED"].includes(booking?.status);

                            return (
                              <div
                                className={`mt-2 p-2 rounded border flex flex-col gap-1.5 transition-colors ${
                                  isDanger
                                    ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800"
                                    : "bg-secondary/40 border-border/40"
                                }`}
                              >
                                <div className="flex items-center justify-between text-[11px]">
                                  <span
                                    className={`font-semibold flex items-center gap-1 ${
                                      isDanger ? "text-rose-700 dark:text-rose-300" : "text-muted-foreground"
                                    }`}
                                  >
                                    {isDanger && <AlertTriangle size={13} className="text-rose-600 animate-pulse" />}
                                    Free Cancellation:
                                  </span>
                                  <span
                                    className={`font-bold ${
                                      isDanger ? "text-rose-700 dark:text-rose-300" : "text-foreground"
                                    }`}
                                  >
                                    {cancelDate.toLocaleDateString("en-GB", {
                                      day: "2-digit",
                                      month: "short",
                                      year: "numeric",
                                      timeZone: "Europe/London",
                                    })}
                                    {isDanger && (
                                      <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-black bg-rose-600 text-white">
                                        {diffDays <= 0 ? "EXPIRES TODAY" : `${diffDays}d LEFT`}
                                      </span>
                                    )}
                                  </span>
                                </div>

                                <div className="flex gap-1.5 w-full">
                                  {(isAdminUser || isManagerUser) && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setAdjustingService({ type: 'hotel', data: acc });
                                      }}
                                      className="flex-1 py-1 px-2 flex items-center justify-center gap-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-bold shadow-xs transition-colors"
                                      title="Adjust hotel price (Upgrade / Downgrade)"
                                    >
                                      <Tag size={11} />
                                      <span>Adjust Price</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      try {
                                        await apiClient.patch(
                                          `/bookings/${booking.id}/accommodations/${acc.id}/mark-booked`
                                        );
                                        toast.success("Hotel marked as booked! Cancellation deadline removed and alarm stopped.");
                                        queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
                                        queryClient.invalidateQueries({ queryKey: ["bookings"] });
                                        queryClient.invalidateQueries({ queryKey: ["hotel-cancellation-alerts"] });
                                      } catch (err: any) {
                                        toast.error(err.response?.data?.error || "Failed to mark hotel booked");
                                      }
                                    }}
                                    className="flex-1 py-1 px-2 flex items-center justify-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-bold shadow-xs transition-colors"
                                    title="Click when hotel is booked to remove cancellation date and silence the danger alert"
                                  >
                                    <CheckCircle2 size={11} />
                                    <span>Hotel Booked</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-center py-3 text-muted-foreground italic text-[12px]">
                    No hotels registered.
                  </p>
                )}

                {/* Hotel Price Adjustments Audit Table */}
                {hotelPriceAdjustments.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-border/80">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Tag size={12} className="text-primary" />
                        Hotel Price Adjustment &amp; Upgrade/Downgrade History
                      </span>
                      <div className="flex items-center gap-2">
                        {totalHotelIncreasedAmount > 0 && (
                          <span className="text-[11px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-300 dark:border-amber-800">
                            Rate Increased: +{formatCurrency(totalHotelIncreasedAmount)}
                          </span>
                        )}
                        {totalHotelSavedAmount > 0 && (
                          <span className="text-[11px] font-extrabold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-800">
                            Total Saved: {formatCurrency(totalHotelSavedAmount)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="overflow-x-auto rounded border border-border bg-card">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-secondary/40 text-muted-foreground uppercase text-[9px] font-bold border-b border-border">
                          <tr>
                            <th className="py-1.5 px-2.5">Date</th>
                            <th className="py-1.5 px-2">Hotel</th>
                            <th className="py-1.5 px-2">Type</th>
                            <th className="py-1.5 px-2">Baseline</th>
                            <th className="py-1.5 px-2">New Rate</th>
                            <th className="py-1.5 px-2">Diff</th>
                            <th className="py-1.5 px-2">Profit Impact</th>
                            <th className="py-1.5 px-2">Margin Impact</th>
                            <th className="py-1.5 px-2">Adjusted By</th>
                            <th className="py-1.5 px-2.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {hotelPriceAdjustments.map((adj: any) => {
                            const isIncrease = adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice;
                            const diff = adj.diffAmount || Math.abs(adj.newPrice - adj.baselinePrice);
                            const reducedProf = adj.reducedProfit > 0 ? adj.reducedProfit : (isIncrease ? (adj.additionalProfit || diff) : 0);
                            const addlProf = !isIncrease ? (adj.additionalProfit || adj.savedAmount || diff) : 0;
                            const reducedMarg = adj.reducedMargin > 0 ? adj.reducedMargin : 0;
                            const addlMarg = !isIncrease ? adj.additionalMargin : 0;

                            return (
                              <tr key={adj.id} className="hover:bg-secondary/20 transition-colors">
                                <td className="py-1.5 px-2.5 font-medium whitespace-nowrap">
                                  {new Date(adj.adjustmentDate).toLocaleDateString("en-GB")}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {adj.accommodation?.hotelName || "Hotel"}
                                </td>
                                <td className="py-1.5 px-2">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                    isIncrease
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                  }`}>
                                    {isIncrease ? 'RATE INCREASE' : 'SAVINGS'}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {formatCurrency(adj.baselinePrice)}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {formatCurrency(adj.newPrice)}
                                </td>
                                <td className={`py-1.5 px-2 font-extrabold ${isIncrease ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                  {isIncrease ? `+${formatCurrency(diff)}` : `-${formatCurrency(diff)}`}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    <span className="text-rose-600 dark:text-rose-400">-{formatCurrency(reducedProf)}</span>
                                  ) : addlProf > 0 ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">+{formatCurrency(addlProf)}</span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    reducedMarg > 0 ? (
                                      <span className="text-rose-600 dark:text-rose-400">
                                        -{formatCurrency(reducedMarg)}
                                        {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                      </span>
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )
                                  ) : addlMarg > 0 ? (
                                    <span className="text-blue-600 dark:text-blue-400">
                                      +{formatCurrency(addlMarg)}
                                      {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                    </span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {adj.adjustedBy ? `${adj.adjustedBy.firstName} ${adj.adjustedBy.lastName}` : "Admin"}
                                </td>
                                <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {!isIncrease && addlMarg > 0 ? (
                                      adj.additionalMarginPaid ? (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                          Paid {adj.additionalMarginPaidAt && `(${new Date(adj.additionalMarginPaidAt).toLocaleDateString('en-GB')})`}
                                        </span>
                                      ) : (
                                        isAdminUser && !isAgent ? (
                                          <button
                                            type="button"
                                            onClick={() => handlePayAdditionalMargin('hotel', adj.id)}
                                            className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                                          >
                                            Pay Margin
                                          </button>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                            Unpaid
                                          </span>
                                        )
                                      )
                                    ) : null}
                                    {(isAdminUser || isManagerUser || isOwner) && (
                                      <button
                                        type="button"
                                        title="Remove price adjustment from booking"
                                        onClick={() => handleDeleteAdjustment('hotel', adj.id)}
                                        className="p-1 text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded transition-colors cursor-pointer"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 5. Transportation Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border flex justify-between items-center bg-card cursor-pointer hover:bg-secondary/20 transition-all"
              onClick={() => toggle("transportation")}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <Car className="text-primary" size={15} />
                Transfers
              </h2>
              <div className="flex items-center gap-2">
                {isOwner && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingTransport(null);
                      setIsTransportModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Plus size={12} /> Add
                  </button>
                )}
                {booking.transportServices?.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowPrintDropdown(!showPrintDropdown);
                      }}
                      className="flex items-center gap-1 px-2 py-0.5 bg-emerald-600/10 text-emerald-600 hover:bg-emerald-600/20 font-bold rounded text-[12px] transition-colors"
                    >
                      <Printer size={12} /> Print Vouchers
                    </button>
                    {showPrintDropdown && (
                      <>
                        <div
                          className="fixed inset-0 z-20 cursor-default"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowPrintDropdown(false);
                          }}
                        />
                        <div className="absolute right-0 mt-1 w-48 bg-card border border-border rounded-lg shadow-lg py-1 z-30 text-[11px] font-medium text-foreground">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowPrintDropdown(false);
                              printDocument(
                                renderTransportVoucher(
                                  getTemplateContent("TRANSPORT_VOUCHER"),
                                  booking,
                                  "all",
                                ),
                                `Combined_Transfers_${booking.bookingReference || booking.id.substring(0, 8)}`,
                              );
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-secondary/40 transition-colors flex items-center gap-1.5"
                          >
                            <Printer size={11} className="text-muted-foreground" />
                            Print All (Combined)
                          </button>
                          
                          <div className="border-t border-border/60 my-1" />
                          <div className="px-3 py-1 text-[9px] uppercase font-bold text-muted-foreground tracking-wider">
                            By Vendor
                          </div>
                          
                          {(() => {
                            const transportServices = booking.transportServices || [];
                            const vendorGroups: { [vendorName: string]: any[] } = {};
                            transportServices.forEach((ts: any) => {
                              const vendorName = ts.vendor?.name || "Unassigned Vendor";
                              if (!vendorGroups[vendorName]) {
                                vendorGroups[vendorName] = [];
                              }
                              vendorGroups[vendorName].push(ts);
                            });
                            
                            return Object.entries(vendorGroups).map(([vendorName, services]) => (
                              <button
                                key={vendorName}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowPrintDropdown(false);
                                  printDocument(
                                    renderTransportVoucher(
                                      getTemplateContent("TRANSPORT_VOUCHER"),
                                      booking,
                                      services,
                                    ),
                                    `${vendorName.replace(/\s+/g, '_')}_Transfers_${booking.bookingReference || booking.id.substring(0, 8)}`,
                                  );
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-secondary/40 transition-colors flex items-center gap-1.5"
                              >
                                <Printer size={11} className="text-muted-foreground" />
                                {vendorName} Voucher
                              </button>
                            ));
                          })()}
                        </div>
                      </>
                    )}
                  </div>
                )}
                <button className="text-muted-foreground">
                  {openSections.transportation ? (
                    <ChevronUp size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )}
                </button>
              </div>
            </div>

            {openSections.transportation && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-secondary/10 border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                      <th className="px-4 py-2">Vehicle</th>
                      <th className="px-4 py-2">Route / Details</th>
                      <th className="px-4 py-2 text-right">Price</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="text-foreground divide-y divide-border">
                    {booking.transportServices?.length > 0 ? (
                      [...booking.transportServices]
                        .sort((a: any, b: any) => {
                          const dateDiff = new Date(a.date).getTime() - new Date(b.date).getTime();
                          if (dateDiff !== 0) return dateDiff;
                          return parseTimeStr(a.departureTime) - parseTimeStr(b.departureTime);
                        })
                        .map((ts: any) => (
                        <tr
                          key={ts.id}
                          className="hover:bg-secondary/5 transition-colors"
                        >
                          <td className="px-4 py-2.5 font-medium flex items-center gap-1 text-[12px]">
                            <Car size={12} className="text-muted-foreground" />
                            {ts.vehicleType}
                          </td>
                          <td className="px-4 py-2.5 text-[12px]">
                            <p className="font-semibold text-foreground text-[13px]">
                              {ts.departureDestination} &rarr;{" "}
                              {ts.arrivalDestination}
                            </p>
                            <div className="flex flex-col gap-0.5 mt-0.5 text-[10px] text-muted-foreground">
                              <p>
                                Date:{" "}
                                {new Date(ts.date).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "2-digit",
                                  year: "numeric",
                                })}{" "}
                                {ts.departureTime
                                  ? `at ${ts.departureTime}`
                                  : ""}
                                {ts.arrivalTime ? ` - ${ts.arrivalTime}` : ""}
                              </p>
                              {ts.flightNo && (
                                <p className="text-primary font-medium">
                                  {ts.flightNo.includes("/") || ts.flightNo.includes(",") ? "Flights: " : "Flight: "}
                                  {ts.flightNo}
                                </p>
                              )}
                              {ts.passengerName && (
                                <p className="text-emerald-600 font-medium">
                                  Passenger: {ts.passengerName}
                                </p>
                              )}

                              {ts.lastCancellationDate && (() => {
                                const cancelDate = new Date(ts.lastCancellationDate);
                                const now = new Date();
                                const diffDays = Math.ceil((cancelDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
                                const isDanger = diffDays <= 5 && !["CONFIRMED", "CANCELLED"].includes(booking?.status);

                                return (
                                  <div
                                    className={`mt-1.5 p-1.5 rounded border flex flex-wrap items-center justify-between gap-1.5 text-[11px] ${
                                      isDanger
                                        ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                                        : "bg-secondary/40 border-border/40 text-muted-foreground"
                                    }`}
                                  >
                                    <div className="flex items-center gap-1 font-semibold">
                                      {isDanger && <AlertTriangle size={12} className="text-rose-600 animate-pulse shrink-0" />}
                                      <span>Cancel By: {cancelDate.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Europe/London" })}</span>
                                      {isDanger && (
                                        <span className="ml-1 px-1.5 py-0.2 rounded text-[9px] font-black bg-rose-600 text-white">
                                          {diffDays <= 0 ? "EXPIRES TODAY" : `${diffDays}d LEFT`}
                                        </span>
                                      )}
                                    </div>

                                    <button
                                      type="button"
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        try {
                                          await apiClient.patch(
                                            `/bookings/${booking.id}/transports/${ts.id}/mark-booked`
                                          );
                                          toast.success("Transfer marked as booked! Cancellation deadline removed and alarm stopped.");
                                          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
                                          queryClient.invalidateQueries({ queryKey: ["bookings"] });
                                          queryClient.invalidateQueries({ queryKey: ["hotel-cancellation-alerts"] });
                                          queryClient.invalidateQueries({ queryKey: ["transfer-cancellation-alerts"] });
                                        } catch (err: any) {
                                          toast.error(err.response?.data?.error || "Failed to mark transfer booked");
                                        }
                                      }}
                                      className="py-0.5 px-2 flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-bold shadow-xs transition-colors shrink-0"
                                      title="Click when transfer is booked to remove cancellation date and silence the danger alert"
                                    >
                                      <CheckCircle2 size={11} />
                                      <span>Transfer Booked</span>
                                    </button>
                                  </div>
                                );
                              })()}
                              {ts.isPriceAdjusted && (() => {
                                const orig = ts.originalPrice ?? ts.price;
                                const isIncrease = ts.price > orig;
                                const diff = Math.abs(ts.price - orig);

                                return (
                                  <div className={`mt-1.5 p-1.5 rounded border flex flex-col gap-0.5 text-[11px] ${
                                    isIncrease
                                      ? "bg-amber-500/10 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700/60"
                                      : "bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50"
                                  }`}>
                                    <div className={`flex items-center justify-between font-bold ${
                                      isIncrease
                                        ? "text-amber-800 dark:text-amber-300"
                                        : "text-emerald-800 dark:text-emerald-300"
                                    }`}>
                                      <span className="flex items-center gap-1">
                                        {isIncrease ? (
                                          <>
                                            <ArrowUpRight size={11} className="text-amber-600 dark:text-amber-400" />
                                            Rate Increased (+{formatCurrency(diff)})
                                          </>
                                        ) : (
                                          <>
                                            <ArrowDownRight size={11} className="text-emerald-600 dark:text-emerald-400" />
                                            Price Adjusted (Saved: {formatCurrency(ts.totalSavedAmount || diff)})
                                          </>
                                        )}
                                      </span>
                                      {ts.originalPrice && (
                                        <span className="line-through text-muted-foreground font-semibold">
                                          Orig: {formatCurrency(ts.originalPrice)}
                                        </span>
                                      )}
                                    </div>
                                    {ts.originalBookingDate && (
                                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                                        <span>Booked: {new Date(ts.originalBookingDate).toLocaleDateString("en-GB")}</span>
                                        {ts.priceAdjustments?.[0]?.adjustmentDate && (
                                          <span>Adjusted: {new Date(ts.priceAdjustments[0].adjustmentDate).toLocaleDateString("en-GB")}</span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right text-[12px]">
                            <div className="font-bold text-foreground">{formatCurrency(ts.price)}</div>
                            {ts.agentQuotedPrice !== undefined && ts.agentQuotedPrice !== null && (
                              <div className="text-[10px] text-muted-foreground mt-0.5">Quoted: {formatCurrency(ts.agentQuotedPrice)}</div>
                            )}
                            {ts.confirmationNumber && (
                              <div className="text-[10px] text-muted-foreground mt-0.5 font-medium">Conf: {ts.confirmationNumber}</div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[12px]">
                            <div className="flex gap-1 justify-end">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  printDocument(
                                    renderTransportVoucher(
                                      getTemplateContent("TRANSPORT_VOUCHER"),
                                      booking,
                                      ts,
                                    ),
                                    `Transfer_Voucher_${ts.id.substring(0, 4)}`,
                                  );
                                }}
                                className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                                title="Print Transport Voucher"
                              >
                                <FileText size={11} />
                              </button>
                              {(isAdminUser || isManagerUser) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAdjustingService({ type: 'transport', data: ts });
                                  }}
                                  className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                                  title="Adjust Transfer Price (Upgrade / Downgrade)"
                                >
                                  <Tag size={11} />
                                </button>
                              )}
                              {isOwner && (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingTransport(ts);
                                      setIsTransportModalOpen(true);
                                    }}
                                    className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-primary transition-all"
                                    title="Edit Transport"
                                  >
                                    <Pencil size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteTransport(ts.id);
                                    }}
                                    className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-rose-600 transition-all"
                                    title="Delete Transport"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td
                          colSpan={4}
                          className="text-center py-4 text-muted-foreground italic text-[12px]"
                        >
                          No transfers registered.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                {/* Transport Price Adjustments History Table */}
                {transportPriceAdjustments.length > 0 && (
                  <div className="mt-3 p-3 border-t border-border/80">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Tag size={12} className="text-primary" />
                        Transfer Price Adjustment &amp; Upgrade/Downgrade History
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded border border-border bg-card">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-secondary/40 text-muted-foreground uppercase text-[9px] font-bold border-b border-border">
                          <tr>
                            <th className="py-1.5 px-2.5">Date</th>
                            <th className="py-1.5 px-2">Transfer</th>
                            <th className="py-1.5 px-2">Type</th>
                            <th className="py-1.5 px-2">Baseline</th>
                            <th className="py-1.5 px-2">New Rate</th>
                            <th className="py-1.5 px-2">Diff</th>
                            <th className="py-1.5 px-2">Profit Impact</th>
                            <th className="py-1.5 px-2">Margin Impact</th>
                            <th className="py-1.5 px-2">Adjusted By</th>
                            <th className="py-1.5 px-2.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {transportPriceAdjustments.map((adj: any) => {
                            const isIncrease = adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice;
                            const diff = adj.diffAmount || Math.abs(adj.newPrice - adj.baselinePrice);
                            const reducedProf = adj.reducedProfit > 0 ? adj.reducedProfit : (isIncrease ? (adj.additionalProfit || diff) : 0);
                            const addlProf = !isIncrease ? (adj.additionalProfit || adj.savedAmount || diff) : 0;
                            const reducedMarg = adj.reducedMargin > 0 ? adj.reducedMargin : 0;
                            const addlMarg = !isIncrease ? adj.additionalMargin : 0;

                            return (
                              <tr key={adj.id} className="hover:bg-secondary/20 transition-colors">
                                <td className="py-1.5 px-2.5 font-medium whitespace-nowrap">
                                  {new Date(adj.adjustmentDate).toLocaleDateString("en-GB")}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {adj.transportService?.vehicleType || "Transfer"}
                                </td>
                                <td className="py-1.5 px-2">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                    isIncrease
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                  }`}>
                                    {isIncrease ? 'RATE INCREASE' : 'SAVINGS'}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {formatCurrency(adj.baselinePrice)}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {formatCurrency(adj.newPrice)}
                                </td>
                                <td className={`py-1.5 px-2 font-extrabold ${isIncrease ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                  {isIncrease ? `+${formatCurrency(diff)}` : `-${formatCurrency(diff)}`}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    <span className="text-rose-600 dark:text-rose-400">-{formatCurrency(reducedProf)}</span>
                                  ) : addlProf > 0 ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">+{formatCurrency(addlProf)}</span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    reducedMarg > 0 ? (
                                      <span className="text-rose-600 dark:text-rose-400">
                                        -{formatCurrency(reducedMarg)}
                                        {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                      </span>
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )
                                  ) : addlMarg > 0 ? (
                                    <span className="text-blue-600 dark:text-blue-400">
                                      +{formatCurrency(addlMarg)}
                                      {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                    </span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {adj.adjustedBy ? `${adj.adjustedBy.firstName} ${adj.adjustedBy.lastName}` : "Admin"}
                                </td>
                                <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {!isIncrease && addlMarg > 0 ? (
                                      adj.additionalMarginPaid ? (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                          Paid {adj.additionalMarginPaidAt && `(${new Date(adj.additionalMarginPaidAt).toLocaleDateString('en-GB')})`}
                                        </span>
                                      ) : (
                                        isAdminUser && !isAgent ? (
                                          <button
                                            type="button"
                                            onClick={() => handlePayAdditionalMargin('transport', adj.id)}
                                            className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                                          >
                                            Pay Margin
                                          </button>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                            Unpaid
                                          </span>
                                        )
                                      )
                                    ) : null}
                                    {(isAdminUser || isManagerUser || isOwner) && (
                                      <button
                                        type="button"
                                        title="Remove price adjustment from booking"
                                        onClick={() => handleDeleteAdjustment('transport', adj.id)}
                                        className="p-1 text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded transition-colors cursor-pointer"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 6. Visa Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border flex justify-between items-center bg-card cursor-pointer hover:bg-secondary/20 transition-all"
              onClick={() => toggle("visa")}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <FileText className="text-primary" size={15} />
                Visa Processing
              </h2>
              <div className="flex items-center gap-2">
                {isOwner && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingVisa(null);
                      setIsVisaModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Plus size={12} /> Add
                  </button>
                )}
                {booking.visaServices?.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      printDocument(
                        renderVisaInvoice(
                          getTemplateContent("VISA_INVOICE"),
                          booking,
                          "all",
                        ),
                        `Combined_Visa_Invoice_${booking.bookingReference || booking.id.substring(0, 8)}`,
                      );
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-emerald-600/10 text-emerald-600 hover:bg-emerald-600/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Printer size={12} /> Print All
                  </button>
                )}
                <button className="text-muted-foreground">
                  {openSections.visa ? (
                    <ChevronUp size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )}
                </button>
              </div>
            </div>

            {openSections.visa && (
              <div className="p-3 space-y-2">
                {booking.visaServices?.length > 0 ? (
                  [...booking.visaServices]
                    .sort((a: any, b: any) => new Date(a.issueDate).getTime() - new Date(b.issueDate).getTime())
                    .map((vs: any) => (
                    <div
                      key={vs.id}
                      className="border border-border rounded-lg p-2 flex items-center justify-between hover:bg-secondary/10 transition-colors text-[12px]"
                    >
                      <div className="flex items-center gap-3">
                        <div>
                          <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                            Passport
                          </p>
                          <p className="font-semibold text-foreground font-mono text-[13px]">
                            {vs.passportNumber}
                          </p>
                        </div>
                        <div>
                          <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                            Type
                          </p>
                          <p className="font-semibold text-foreground text-[13px]">
                            {vs.visaType}
                          </p>
                        </div>
                        <div>
                          <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                            Price
                          </p>
                          <p className="font-semibold text-foreground text-[13px]">
                            {formatCurrency(vs.price)}
                          </p>
                        </div>
                        {vs.agentQuotedPrice !== undefined && vs.agentQuotedPrice !== null && (
                          <div>
                            <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                              Quoted Price
                            </p>
                            <p className="font-semibold text-muted-foreground text-[13px]">
                              {formatCurrency(vs.agentQuotedPrice)}
                            </p>
                          </div>
                        )}
                        {vs.confirmationNumber && (
                          <div>
                            <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                              Conf No
                            </p>
                            <p className="font-medium text-foreground text-[13px]">
                              {vs.confirmationNumber}
                            </p>
                          </div>
                        )}
                        {vs.isPriceAdjusted && (() => {
                          const orig = vs.originalPrice ?? vs.price;
                          const isIncrease = vs.price > orig;
                          const diff = Math.abs(vs.price - orig);

                          return (
                            <div className={`p-1 px-2 rounded border flex flex-col gap-0.5 text-[10px] ${
                              isIncrease
                                ? "bg-amber-500/10 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700/60"
                                : "bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50"
                            }`}>
                              <div className={`flex items-center gap-1.5 font-bold ${
                                isIncrease
                                  ? "text-amber-800 dark:text-amber-300"
                                  : "text-emerald-800 dark:text-emerald-300"
                              }`}>
                                <span className="flex items-center gap-1">
                                  {isIncrease ? (
                                    <>
                                      <ArrowUpRight size={10} className="text-amber-600 dark:text-amber-400" />
                                      Rate Increased (+{formatCurrency(diff)})
                                    </>
                                  ) : (
                                    <>
                                      <ArrowDownRight size={10} className="text-emerald-600 dark:text-emerald-400" />
                                      Price Adjusted (Saved: {formatCurrency(vs.totalSavedAmount || diff)})
                                    </>
                                  )}
                                </span>
                                {vs.originalPrice && (
                                  <span className="line-through text-muted-foreground font-semibold">
                                    Orig: {formatCurrency(vs.originalPrice)}
                                  </span>
                                )}
                              </div>
                              {vs.originalBookingDate && (
                                <div className="flex items-center gap-2 text-[9px] text-muted-foreground">
                                  <span>Booked: {new Date(vs.originalBookingDate).toLocaleDateString("en-GB")}</span>
                                  {vs.priceAdjustments?.[0]?.adjustmentDate && (
                                    <span>Adjusted: {new Date(vs.priceAdjustments[0].adjustmentDate).toLocaleDateString("en-GB")}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            printDocument(
                              renderVisaInvoice(
                                getTemplateContent("VISA_INVOICE"),
                                booking,
                                vs,
                              ),
                              `Visa_Invoice_${vs.passportNumber}`,
                            );
                          }}
                          className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                          title="Print Visa Invoice"
                        >
                          <FileText size={11} />
                        </button>
                        {(isAdminUser || isManagerUser) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAdjustingService({ type: 'visa', data: vs });
                            }}
                            className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                            title="Adjust Visa Price (Upgrade / Downgrade)"
                          >
                            <Tag size={11} />
                          </button>
                        )}
                        {isOwner && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingVisa(vs);
                                setIsVisaModalOpen(true);
                              }}
                              className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-primary transition-all"
                              title="Edit Visa"
                            >
                              <Pencil size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteVisa(vs.id);
                              }}
                              className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-rose-600 transition-all"
                              title="Delete Visa"
                            >
                              <Trash2 size={11} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center py-3 text-muted-foreground italic text-[12px]">
                    No visa services registered.
                  </p>
                )}

                {/* Visa Price Adjustments History Table */}
                {visaPriceAdjustments.length > 0 && (
                  <div className="mt-3 p-3 border-t border-border/80">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Tag size={12} className="text-primary" />
                        Visa Price Adjustment &amp; Upgrade/Downgrade History
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded border border-border bg-card">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-secondary/40 text-muted-foreground uppercase text-[9px] font-bold border-b border-border">
                          <tr>
                            <th className="py-1.5 px-2.5">Date</th>
                            <th className="py-1.5 px-2">Passport / Type</th>
                            <th className="py-1.5 px-2">Type</th>
                            <th className="py-1.5 px-2">Baseline</th>
                            <th className="py-1.5 px-2">New Rate</th>
                            <th className="py-1.5 px-2">Diff</th>
                            <th className="py-1.5 px-2">Profit Impact</th>
                            <th className="py-1.5 px-2">Margin Impact</th>
                            <th className="py-1.5 px-2">Adjusted By</th>
                            <th className="py-1.5 px-2.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {visaPriceAdjustments.map((adj: any) => {
                            const isIncrease = adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice;
                            const diff = adj.diffAmount || Math.abs(adj.newPrice - adj.baselinePrice);
                            const reducedProf = adj.reducedProfit > 0 ? adj.reducedProfit : (isIncrease ? (adj.additionalProfit || diff) : 0);
                            const addlProf = !isIncrease ? (adj.additionalProfit || adj.savedAmount || diff) : 0;
                            const reducedMarg = adj.reducedMargin > 0 ? adj.reducedMargin : 0;
                            const addlMarg = !isIncrease ? adj.additionalMargin : 0;

                            return (
                              <tr key={adj.id} className="hover:bg-secondary/20 transition-colors">
                                <td className="py-1.5 px-2.5 font-medium whitespace-nowrap">
                                  {new Date(adj.adjustmentDate).toLocaleDateString("en-GB")}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {adj.visaService?.passportNumber || "Visa"} ({adj.visaService?.visaType || ""})
                                </td>
                                <td className="py-1.5 px-2">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                    isIncrease
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                  }`}>
                                    {isIncrease ? 'RATE INCREASE' : 'SAVINGS'}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {formatCurrency(adj.baselinePrice)}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {formatCurrency(adj.newPrice)}
                                </td>
                                <td className={`py-1.5 px-2 font-extrabold ${isIncrease ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                  {isIncrease ? `+${formatCurrency(diff)}` : `-${formatCurrency(diff)}`}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    <span className="text-rose-600 dark:text-rose-400">-{formatCurrency(reducedProf)}</span>
                                  ) : addlProf > 0 ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">+{formatCurrency(addlProf)}</span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    reducedMarg > 0 ? (
                                      <span className="text-rose-600 dark:text-rose-400">
                                        -{formatCurrency(reducedMarg)}
                                        {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                      </span>
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )
                                  ) : addlMarg > 0 ? (
                                    <span className="text-blue-600 dark:text-blue-400">
                                      +{formatCurrency(addlMarg)}
                                      {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                    </span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {adj.adjustedBy ? `${adj.adjustedBy.firstName} ${adj.adjustedBy.lastName}` : "Admin"}
                                </td>
                                <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {!isIncrease && addlMarg > 0 ? (
                                      adj.additionalMarginPaid ? (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                          Paid {adj.additionalMarginPaidAt && `(${new Date(adj.additionalMarginPaidAt).toLocaleDateString('en-GB')})`}
                                        </span>
                                      ) : (
                                        isAdminUser && !isAgent ? (
                                          <button
                                            type="button"
                                            onClick={() => handlePayAdditionalMargin('visa', adj.id)}
                                            className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                                          >
                                            Pay Margin
                                          </button>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                            Unpaid
                                          </span>
                                        )
                                      )
                                    ) : null}
                                    {(isAdminUser || isManagerUser || isOwner) && (
                                      <button
                                        type="button"
                                        title="Remove price adjustment from booking"
                                        onClick={() => handleDeleteAdjustment('visa', adj.id)}
                                        className="p-1 text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded transition-colors cursor-pointer"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 7. Additional Services Section */}
          <section className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
            <div
              className="px-4 py-3 border-b border-border flex justify-between items-center bg-card cursor-pointer hover:bg-secondary/20 transition-all"
              onClick={() => toggle("additional" as any)}
            >
              <h2 className="text-[13px] font-bold text-foreground flex items-center gap-1">
                <HeartHandshake className="text-primary" size={15} />
                Additional Services
              </h2>
              <div className="flex items-center gap-2">
                {isOwner && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingAdditional(null);
                      setIsAdditionalModalOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Plus size={12} /> Add
                  </button>
                )}
                {booking.additionalServices?.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      printDocument(
                        renderSpecialServicesInvoice(
                          getTemplateContent("SPECIAL_SERVICES"),
                          booking,
                          "all",
                        ),
                        `Combined_Special_Services_${booking.bookingReference || booking.id.substring(0, 8)}`,
                      );
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 bg-emerald-600/10 text-emerald-600 hover:bg-emerald-600/20 font-bold rounded text-[12px] transition-colors"
                  >
                    <Printer size={12} /> Print All
                  </button>
                )}
                <button className="text-muted-foreground">
                  {openSections.additional ? (
                    <ChevronUp size={14} />
                  ) : (
                    <ChevronDown size={14} />
                  )}
                </button>
              </div>
            </div>

            {openSections.additional && (
              <div className="p-3 space-y-2">
                {booking.additionalServices?.length > 0 ? (
                  [...booking.additionalServices]
                  .sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
                  .map((as: any) => (
                    <div
                      key={as.id}
                      className="border border-border rounded-lg p-2 flex items-center justify-between hover:bg-secondary/10 transition-colors text-[12px]"
                    >
                      <div className="flex items-center gap-3">
                        <div>
                          <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                            Vendor
                          </p>
                          <p className="font-semibold text-foreground text-[13px]">
                            {as.vendor?.name || as.customVendorName || "—"}
                          </p>
                        </div>
                        <div>
                          <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                            Service Name
                          </p>
                          <p className="font-semibold text-foreground text-[13px]">
                            {as.serviceName}
                          </p>
                        </div>
                        <div>
                          <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                            Price
                          </p>
                          <p className="font-semibold text-foreground text-[13px]">
                            {formatCurrency(as.servicePrice)}
                          </p>
                        </div>
                        {as.agentQuotedPrice !== undefined && as.agentQuotedPrice !== null && (
                          <div>
                            <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                              Quoted Price
                            </p>
                            <p className="font-semibold text-muted-foreground text-[13px]">
                              {formatCurrency(as.agentQuotedPrice)}
                            </p>
                          </div>
                        )}
                        {as.confirmationNumber && (
                          <div>
                            <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                              Conf No
                            </p>
                            <p className="font-medium text-foreground text-[13px]">
                              {as.confirmationNumber}
                            </p>
                          </div>
                        )}
                        {as.serviceDescription && (
                          <div className="hidden md:block">
                            <p className="text-[8px] text-muted-foreground font-bold uppercase mb-0.5">
                              Description
                            </p>
                            <p className="text-muted-foreground text-[12px] truncate max-w-[200px]">
                              {as.serviceDescription}
                            </p>
                          </div>
                        )}
                        {as.isPriceAdjusted && (() => {
                          const orig = as.originalPrice ?? as.servicePrice;
                          const isIncrease = as.servicePrice > orig;
                          const diff = Math.abs(as.servicePrice - orig);

                          return (
                            <div className={`p-1 px-2 rounded border flex flex-col gap-0.5 text-[10px] ${
                              isIncrease
                                ? "bg-amber-500/10 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700/60"
                                : "bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50"
                            }`}>
                              <div className={`flex items-center gap-1.5 font-bold ${
                                isIncrease
                                  ? "text-amber-800 dark:text-amber-300"
                                  : "text-emerald-800 dark:text-emerald-300"
                              }`}>
                                <span className="flex items-center gap-1">
                                  {isIncrease ? (
                                    <>
                                      <ArrowUpRight size={10} className="text-amber-600 dark:text-amber-400" />
                                      Rate Increased (+{formatCurrency(diff)})
                                    </>
                                  ) : (
                                    <>
                                      <ArrowDownRight size={10} className="text-emerald-600 dark:text-emerald-400" />
                                      Price Adjusted (Saved: {formatCurrency(as.totalSavedAmount || diff)})
                                    </>
                                  )}
                                </span>
                                {as.originalPrice && (
                                  <span className="line-through text-muted-foreground font-semibold">
                                    Orig: {formatCurrency(as.originalPrice)}
                                  </span>
                                )}
                              </div>
                              {as.originalBookingDate && (
                                <div className="flex items-center gap-2 text-[9px] text-muted-foreground">
                                  <span>Booked: {new Date(as.originalBookingDate).toLocaleDateString("en-GB")}</span>
                                  {as.priceAdjustments?.[0]?.adjustmentDate && (
                                    <span>Adjusted: {new Date(as.priceAdjustments[0].adjustmentDate).toLocaleDateString("en-GB")}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            printDocument(
                              renderSpecialServicesInvoice(
                                getTemplateContent("SPECIAL_SERVICES"),
                                booking,
                                as,
                              ),
                              `Special_Service_${as.id.substring(0, 4)}`,
                            );
                          }}
                          className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                          title="Print Service Invoice"
                        >
                          <FileText size={11} />
                        </button>
                        {(isAdminUser || isManagerUser) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAdjustingService({ type: 'additional', data: as });
                            }}
                            className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-emerald-600 transition-all"
                            title="Adjust Additional Service Price (Upgrade / Downgrade)"
                          >
                            <Tag size={11} />
                          </button>
                        )}
                        {isOwner && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingAdditional(as);
                                setIsAdditionalModalOpen(true);
                              }}
                              className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-primary transition-all"
                              title="Edit Service"
                            >
                              <Pencil size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteAdditional(as.id);
                              }}
                              className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-rose-600 transition-all"
                              title="Delete Service"
                            >
                              <Trash2 size={11} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center py-3 text-muted-foreground italic text-[12px]">
                    No additional services registered.
                  </p>
                )}

                {/* Additional Service Price Adjustments History Table */}
                {additionalServicePriceAdjustments.length > 0 && (
                  <div className="mt-3 p-3 border-t border-border/80">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Tag size={12} className="text-primary" />
                        Additional Service Price Adjustment &amp; Upgrade/Downgrade History
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded border border-border bg-card">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-secondary/40 text-muted-foreground uppercase text-[9px] font-bold border-b border-border">
                          <tr>
                            <th className="py-1.5 px-2.5">Date</th>
                            <th className="py-1.5 px-2">Service Name</th>
                            <th className="py-1.5 px-2">Type</th>
                            <th className="py-1.5 px-2">Baseline</th>
                            <th className="py-1.5 px-2">New Rate</th>
                            <th className="py-1.5 px-2">Diff</th>
                            <th className="py-1.5 px-2">Profit Impact</th>
                            <th className="py-1.5 px-2">Margin Impact</th>
                            <th className="py-1.5 px-2">Adjusted By</th>
                            <th className="py-1.5 px-2.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {additionalServicePriceAdjustments.map((adj: any) => {
                            const isIncrease = adj.adjustmentType === 'UPGRADE' || adj.newPrice > adj.baselinePrice;
                            const diff = adj.diffAmount || Math.abs(adj.newPrice - adj.baselinePrice);
                            const reducedProf = adj.reducedProfit > 0 ? adj.reducedProfit : (isIncrease ? (adj.additionalProfit || diff) : 0);
                            const addlProf = !isIncrease ? (adj.additionalProfit || adj.savedAmount || diff) : 0;
                            const reducedMarg = adj.reducedMargin > 0 ? adj.reducedMargin : 0;
                            const addlMarg = !isIncrease ? adj.additionalMargin : 0;

                            return (
                              <tr key={adj.id} className="hover:bg-secondary/20 transition-colors">
                                <td className="py-1.5 px-2.5 font-medium whitespace-nowrap">
                                  {new Date(adj.adjustmentDate).toLocaleDateString("en-GB")}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {adj.additionalService?.serviceName || "Service"}
                                </td>
                                <td className="py-1.5 px-2">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                    isIncrease
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                  }`}>
                                    {isIncrease ? 'RATE INCREASE' : 'SAVINGS'}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {formatCurrency(adj.baselinePrice)}
                                </td>
                                <td className="py-1.5 px-2 font-bold text-foreground">
                                  {formatCurrency(adj.newPrice)}
                                </td>
                                <td className={`py-1.5 px-2 font-extrabold ${isIncrease ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                  {isIncrease ? `+${formatCurrency(diff)}` : `-${formatCurrency(diff)}`}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    <span className="text-rose-600 dark:text-rose-400">-{formatCurrency(reducedProf)}</span>
                                  ) : addlProf > 0 ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">+{formatCurrency(addlProf)}</span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 font-bold">
                                  {isIncrease ? (
                                    reducedMarg > 0 ? (
                                      <span className="text-rose-600 dark:text-rose-400">
                                        -{formatCurrency(reducedMarg)}
                                        {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                      </span>
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )
                                  ) : addlMarg > 0 ? (
                                    <span className="text-blue-600 dark:text-blue-400">
                                      +{formatCurrency(addlMarg)}
                                      {adj.marginRate > 0 && <span className="text-[9px] text-muted-foreground ml-0.5">({adj.marginRate}%)</span>}
                                    </span>
                                  ) : (
                                    <span>—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {adj.adjustedBy ? `${adj.adjustedBy.firstName} ${adj.adjustedBy.lastName}` : "Admin"}
                                </td>
                                <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {!isIncrease && addlMarg > 0 ? (
                                      adj.additionalMarginPaid ? (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                          Paid {adj.additionalMarginPaidAt && `(${new Date(adj.additionalMarginPaidAt).toLocaleDateString('en-GB')})`}
                                        </span>
                                      ) : (
                                        isAdminUser && !isAgent ? (
                                          <button
                                            type="button"
                                            onClick={() => handlePayAdditionalMargin('additional', adj.id)}
                                            className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                                          >
                                            Pay Margin
                                          </button>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                            Unpaid
                                          </span>
                                        )
                                      )
                                    ) : null}
                                    {(isAdminUser || isManagerUser || isOwner) && (
                                      <button
                                        type="button"
                                        title="Remove price adjustment from booking"
                                        onClick={() => handleDeleteAdjustment('additional', adj.id)}
                                        className="p-1 text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded transition-colors cursor-pointer"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      <PnrFlightModal
        isOpen={isPnrModalOpen}
        onClose={() => {
          setIsPnrModalOpen(false);
          setEditingFlight(null);
        }}
        bookingId={booking.id}
        bookingYear={
          booking.departureDate
            ? new Date(booking.departureDate).getFullYear()
            : new Date().getFullYear()
        }
        bookingPassengers={booking.passengers}
        flightToEdit={editingFlight}
        initialStep={pnrModalStep}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
          queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
          queryClient.invalidateQueries({ queryKey: ["bookings"] });
        }}
      />

      <PassengerModal
        isOpen={isPassengerModalOpen}
        onClose={() => {
          setIsPassengerModalOpen(false);
          setEditingPassenger(null);
        }}
        bookingId={booking.id}
        passengerToEdit={editingPassenger}
        bookingPassengers={booking.passengers}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
          queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
          queryClient.invalidateQueries({ queryKey: ["bookings"] });
        }}
      />

      <HotelReservationModal
        isOpen={isHotelModalOpen}
        onClose={() => {
          setIsHotelModalOpen(false);
          setEditingAccommodation(null);
        }}
        bookingId={booking.id}
        accommodationToEdit={editingAccommodation}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
          queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
          queryClient.invalidateQueries({ queryKey: ["bookings"] });
        }}
      />

      <HotelPriceAdjustmentModal
        isOpen={isAdjustPriceModalOpen}
        onClose={() => {
          setIsAdjustPriceModalOpen(false);
          setAdjustingAccommodation(null);
        }}
        booking={booking}
        accommodation={adjustingAccommodation}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
          queryClient.invalidateQueries({ queryKey: ["bookings"] });
          queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
          queryClient.invalidateQueries({ queryKey: ["hotel-cancellation-alerts"] });
        }}
      />

      {adjustingService && (
        <ServicePriceAdjustmentModal
          isOpen={!!adjustingService}
          onClose={() => setAdjustingService(null)}
          booking={booking}
          serviceType={adjustingService.type}
          service={adjustingService.data}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
            queryClient.invalidateQueries({ queryKey: ["bookings"] });
            queryClient.invalidateQueries({ queryKey: ["issuance-tickets"] });
            queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
            queryClient.invalidateQueries({ queryKey: ["hotel-cancellation-alerts"] });
            queryClient.invalidateQueries({ queryKey: ["transfer-cancellation-alerts"] });
          }}
        />
      )}

      <TransportReservationModal
        key={editingTransport ? `edit-transport-${editingTransport.id}` : 'new-transport'}
        isOpen={isTransportModalOpen}
        onClose={() => {
          setIsTransportModalOpen(false);
          setEditingTransport(null);
        }}
        bookingId={booking.id}
        booking={booking}
        transportToEdit={editingTransport}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
        }}
      />

      <VisaReservationModal
        key={editingVisa ? `edit-visa-${editingVisa.id}` : 'new-visa'}
        isOpen={isVisaModalOpen}
        onClose={() => {
          setIsVisaModalOpen(false);
          setEditingVisa(null);
        }}
        bookingId={booking.id}
        booking={booking}
        visaToEdit={editingVisa}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
        }}
      />

      <AdditionalServiceModal
        isOpen={isAdditionalModalOpen}
        onClose={() => {
          setIsAdditionalModalOpen(false);
          setEditingAdditional(null);
        }}
        bookingId={booking.id}
        serviceToEdit={editingAdditional}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
        }}
      />

      <BookingTransactionModal
        isOpen={isTransactionModalOpen}
        onClose={() => setIsTransactionModalOpen(false)}
        bookingId={booking.id}
        bookingReference={booking.bookingReference}
        booking={booking}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
        }}
      />

      <RefundRequestModal
        isOpen={isRefundRequestModalOpen}
        onClose={() => setIsRefundRequestModalOpen(false)}
        bookingId={booking.id}
        bookingReference={booking.bookingReference}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
          queryClient.invalidateQueries({ queryKey: ["refund-requests"] });
        }}
      />

      <AdminDirectRefundModal
        isOpen={isDirectRefundModalOpen}
        onClose={() => setIsDirectRefundModalOpen(false)}
        bookingId={booking.id}
        bookingReference={booking.bookingReference}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
          queryClient.invalidateQueries({ queryKey: ["refund-requests"] });
        }}
      />

      {/* Installment Add / Edit Modal */}
      <Modal
        isOpen={isInstallmentModalOpen}
        onClose={() => {
          setIsInstallmentModalOpen(false);
          setEditingInstallment(null);
        }}
        title={editingInstallment ? "Edit Installment" : "Add Installment"}
        maxWidth="md"
      >
        <form
          onSubmit={handleSaveInstallment}
          className="p-4 space-y-4 text-left font-sans"
        >
          <p className="text-xs text-muted-foreground">
            Configure installment milestone amount and deadline date. Paid allocation updates automatically as client payments are logged.
          </p>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Installment Title / Milestone
            </label>
            <input
              type="text"
              required
              value={installmentForm.title}
              onChange={(e) =>
                setInstallmentForm({ ...installmentForm, title: e.target.value })
              }
              placeholder="e.g. Deposit, 2nd Installment, Final Balance"
              className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-full font-medium"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Installment Amount (£)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={installmentForm.amount}
                onChange={(e) =>
                  setInstallmentForm({ ...installmentForm, amount: e.target.value })
                }
                placeholder="0.00"
                className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-full font-bold"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Due Date
              </label>
              <input
                type="date"
                required
                value={installmentForm.dueDate}
                onChange={(e) =>
                  setInstallmentForm({
                    ...installmentForm,
                    dueDate: e.target.value,
                  })
                }
                className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-full font-medium"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={installmentForm.notes}
              onChange={(e) =>
                setInstallmentForm({ ...installmentForm, notes: e.target.value })
              }
              placeholder="Add payment method instructions or conditions..."
              className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-full resize-none font-medium"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => {
                setIsInstallmentModalOpen(false);
                setEditingInstallment(null);
              }}
              className="px-3 py-1.5 text-xs font-bold bg-secondary hover:bg-secondary/80 text-foreground rounded-lg transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                createInstallmentMutation.isPending ||
                updateInstallmentMutation.isPending
              }
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg transition-all shadow-sm cursor-pointer"
            >
              {(createInstallmentMutation.isPending ||
                updateInstallmentMutation.isPending) && (
                <Loader2 size={12} className="animate-spin" />
              )}
              {editingInstallment ? "Update Installment" : "Save Installment"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Auto-Split Plan Modal */}
      <Modal
        isOpen={isAutoSplitModalOpen}
        onClose={() => setIsAutoSplitModalOpen(false)}
        title="Auto-Split Installment Plan"
        maxWidth="lg"
      >
        <div className="p-5 space-y-5 text-left font-sans">
          <div>
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              1. Select Amount to Split
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Option A: Client Pending Balance */}
              <button
                type="button"
                disabled={remainingAmount <= 0}
                onClick={() => setAutoSplitMode("PENDING")}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                  autoSplitMode === "PENDING"
                    ? "bg-primary/10 border-primary ring-1 ring-primary"
                    : remainingAmount <= 0
                    ? "opacity-50 cursor-not-allowed bg-secondary/20 border-border"
                    : "bg-secondary/40 hover:bg-secondary/70 border-border"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Client Pending Balance
                    </span>
                    {autoSplitMode === "PENDING" && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-primary text-primary-foreground">
                        <Check size={10} /> Selected
                      </span>
                    )}
                  </div>
                  <div className="text-lg font-black text-foreground">
                    {formatCurrency(remainingAmount)}
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground mt-2">
                  {paidAmount > 0 ? (
                    <>
                      Keeps <strong>{formatCurrency(paidAmount)}</strong> as received payment (Complete), and splits remaining <strong>{formatCurrency(remainingAmount)}</strong> into installments.
                    </>
                  ) : (
                    <>Splits remaining client pending balance across installments.</>
                  )}
                </p>
              </button>

              {/* Option B: Total Booking Amount */}
              <button
                type="button"
                onClick={() => setAutoSplitMode("TOTAL")}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                  autoSplitMode === "TOTAL"
                    ? "bg-primary/10 border-primary ring-1 ring-primary"
                    : "bg-secondary/40 hover:bg-secondary/70 border-border"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Total Booking Amount
                    </span>
                    {autoSplitMode === "TOTAL" && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-primary text-primary-foreground">
                        <Check size={10} /> Selected
                      </span>
                    )}
                  </div>
                  <div className="text-lg font-black text-foreground">
                    {formatCurrency(totalPrice)}
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground mt-2">
                  Divides the entire booking total of <strong>{formatCurrency(totalPrice)}</strong> across {autoSplitCount} equal installments.
                </p>
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                2. How Many Installments?
              </h4>
              <span className="text-xs font-bold text-primary">
                {autoSplitCount} {autoSplitCount === 1 ? "part" : "parts"}
                {autoSplitMode === "PENDING" && paidAmount > 0 && " (+ 1 paid deposit)"}
              </span>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap gap-1.5 mb-3">
              {[2, 3, 4, 5, 6, 8, 10, 12].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setAutoSplitCount(cnt)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                    autoSplitCount === cnt
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-secondary/50 text-foreground border-border hover:bg-secondary"
                  }`}
                >
                  {cnt} Parts
                </button>
              ))}
            </div>

            {/* Custom Stepper */}
            <div className="flex items-center gap-3">
              <div className="flex items-center border border-border rounded-lg overflow-hidden bg-background">
                <button
                  type="button"
                  onClick={() => setAutoSplitCount(Math.max(autoSplitMode === "PENDING" ? 1 : 2, autoSplitCount - 1))}
                  className="px-3 py-1.5 text-xs font-bold bg-secondary/50 hover:bg-secondary text-foreground transition-all cursor-pointer"
                >
                  <Minus size={14} />
                </button>
                <input
                  type="number"
                  min={autoSplitMode === "PENDING" ? 1 : 2}
                  max={12}
                  value={autoSplitCount}
                  onChange={(e) => {
                    const val = parseInt(e.target.value) || (autoSplitMode === "PENDING" ? 1 : 2);
                    setAutoSplitCount(Math.max(autoSplitMode === "PENDING" ? 1 : 2, Math.min(12, val)));
                  }}
                  className="w-16 text-center text-xs font-black bg-transparent border-0 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setAutoSplitCount(Math.min(12, autoSplitCount + 1))}
                  className="px-3 py-1.5 text-xs font-bold bg-secondary/50 hover:bg-secondary text-foreground transition-all cursor-pointer"
                >
                  <Plus size={14} />
                </button>
              </div>
              <span className="text-xs text-muted-foreground">
                Base to divide:{" "}
                <strong className="text-foreground">
                  {formatCurrency(autoSplitMode === "PENDING" ? remainingAmount : totalPrice)}
                </strong>{" "}
                (approx.{" "}
                <strong className="text-foreground">
                  {formatCurrency(
                    (autoSplitMode === "PENDING" ? remainingAmount : totalPrice) / (autoSplitCount || 1)
                  )}
                </strong>{" "}
                per installment)
              </span>
            </div>
          </div>

          {/* Schedule Preview */}
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <Calendar size={14} className="text-primary" /> Projected Schedule Preview
              </span>
              <span className="text-emerald-600 dark:text-emerald-400 font-black flex items-center gap-1">
                <CheckCircle2 size={13} /> Scheduled Total: {formatCurrency(totalPrice)} (100% Match)
              </span>
            </div>

            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {(() => {
                const previewRows: any[] = [];
                if (autoSplitMode === "PENDING" && paidAmount > 0 && remainingAmount > 0) {
                  previewRows.push({
                    title: "Deposit / Received Payment",
                    amount: paidAmount,
                    status: "COMPLETE",
                    badge: "Received",
                  });
                  const n = Math.max(1, autoSplitCount);
                  const each = Math.round((remainingAmount / n) * 100) / 100;
                  const finalAmt = Math.round((remainingAmount - each * (n - 1)) * 100) / 100;
                  for (let i = 0; i < n; i++) {
                    const amt = i === n - 1 ? finalAmt : each;
                    previewRows.push({
                      title: n === 1 ? "Remaining Balance" : i === n - 1 ? "Final Balance" : `Installment ${i + 1}`,
                      amount: amt,
                      status: "INCOMPLETE",
                      badge: "Scheduled",
                    });
                  }
                } else {
                  const n = Math.max(1, autoSplitCount);
                  const base = autoSplitMode === "PENDING" ? remainingAmount : totalPrice;
                  const each = Math.round((base / n) * 100) / 100;
                  const finalAmt = Math.round((base - each * (n - 1)) * 100) / 100;
                  let remPaid = paidAmount;
                  for (let i = 0; i < n; i++) {
                    const amt = i === n - 1 ? finalAmt : each;
                    const isPaid = remPaid >= amt && amt > 0;
                    if (isPaid) remPaid -= amt;
                    previewRows.push({
                      title: i === 0 ? "Deposit / 1st Installment" : i === n - 1 ? "Final Balance" : `Installment ${i + 1}`,
                      amount: amt,
                      status: isPaid ? "COMPLETE" : "INCOMPLETE",
                      badge: isPaid ? "Covered" : "Scheduled",
                    });
                  }
                }

                return previewRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-secondary/30 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-secondary flex items-center justify-center text-[10px] font-bold text-muted-foreground">
                        {idx + 1}
                      </span>
                      <span className="font-medium text-foreground">{row.title}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-foreground">{formatCurrency(row.amount)}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          row.status === "COMPLETE"
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                            : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                        }`}
                      >
                        {row.badge}
                      </span>
                    </div>
                  </div>
                ));
              })()}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-700 dark:text-blue-300">
            <strong>Note:</strong> Generating this plan will replace existing installments with this exact schedule totaling <strong>{formatCurrency(totalPrice)}</strong> with zero discrepancy.
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setIsAutoSplitModalOpen(false)}
              className="px-3 py-1.5 text-xs font-bold bg-secondary hover:bg-secondary/80 text-foreground rounded-lg transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={autoSplitMutation.isPending}
              onClick={handleAutoSplit}
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg transition-all shadow-sm cursor-pointer"
            >
              {autoSplitMutation.isPending && (
                <Loader2 size={12} className="animate-spin" />
              )}
              Generate Installment Plan
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isPrintTicketModalOpen}
        onClose={() => setIsPrintTicketModalOpen(false)}
        title="Select Ticket Print Option"
      >
        <div className="p-4 flex flex-col gap-4 text-left font-sans">
          <p className="text-xs text-muted-foreground">
            Customize ticket generation by passenger, airline carrier, or output print format.
          </p>

          {/* Ticket Document Type / Functionality Mode */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Ticket Document Type / Functionality Mode
            </label>
            <select
              value={printTicketDocType}
              onChange={(e: any) => setPrintTicketDocType(e.target.value)}
              className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full font-bold"
            >
              <option value="eticket">Official Flight E-Ticket &amp; Itinerary (Default)</option>
              <option value="full_package">Full Package Itinerary (Flight + Hotel + Transport)</option>
              <option value="hotel_voucher">Hotel / Accommodation Voucher Only</option>
              <option value="agent_copy">Agent Operations &amp; Internal Audit Record</option>
            </select>
          </div>

          {/* Flight Segments to Include */}
          {booking?.flightServices && booking.flightServices.length > 1 && printTicketSelectedFlight && (
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                Flight Segments to Include
              </label>
              <select
                value={printTicketFlightScope}
                onChange={(e) => setPrintTicketFlightScope(e.target.value as "single" | "all")}
                className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full font-bold"
              >
                <option value="single">
                  Selected Flight Only ({printTicketSelectedFlight.flightNo}: {printTicketSelectedFlight.departedFrom} ➔ {printTicketSelectedFlight.arrivedAt})
                </option>
                <option value="all">
                  All Flights Combined / Full Itinerary ({booking.flightServices.length} Flights)
                </option>
              </select>
            </div>
          )}

          {/* Select Passenger */}
          {(() => {
            const assignedIds = getFlightAssignedPassengerIds(printTicketSelectedFlight);
            const isFlightRestricted = printTicketFlightScope === "single" && assignedIds.length > 0;
            const assignedPax = (booking?.passengers || []).filter((p: any) => assignedIds.includes(p.id));

            return (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Select Passenger
                  </label>
                  {isFlightRestricted && (
                    <span className="text-[9px] text-indigo-600 dark:text-indigo-400 font-bold bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800">
                      {assignedPax.length} of {booking?.passengers?.length || 0} Assigned to Flight
                    </span>
                  )}
                </div>
                <select
                  value={printTicketSelectedPassenger}
                  onChange={(e) => setPrintTicketSelectedPassenger(e.target.value)}
                  className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full font-medium"
                >
                  <option value="all">
                    {isFlightRestricted
                      ? `All Assigned Passengers for this Flight (${assignedPax.map((p: any) => p.firstName).join(", ")})`
                      : "Full Family / All Passengers (Top Header Summary)"}
                  </option>
                  {booking?.passengers?.map((p: any) => {
                    const isAssigned = assignedIds.length === 0 || assignedIds.includes(p.id);
                    return (
                      <option key={p.id} value={p.id}>
                        {((p.title ? `${p.title} ` : "") + `${p.firstName || ""} ${p.lastName || ""}`).toUpperCase()} ({p.role || "Passenger"})
                        {isFlightRestricted ? (isAssigned ? " ✓ (Assigned)" : " (Not Assigned)") : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
            );
          })()}

          {/* Filter / Split by Nationality */}
          {(() => {
            const availableNationalities: string[] = Array.from(
              new Set<string>(
                (booking?.passengers || [])
                  .map((p: any) => (p.nationality || "").trim().toUpperCase())
                  .filter(Boolean),
              ),
            );

            return (
              <>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Filter by Passenger Nationality
                  </label>
                  <select
                    value={printTicketSelectedNationality}
                    onChange={(e) => setPrintTicketSelectedNationality(e.target.value)}
                    className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full font-medium"
                  >
                    <option value="all">All Nationalities / All Passengers</option>
                    {availableNationalities.map((nat) => (
                      <option key={nat} value={nat}>
                        {nat} Passengers Only
                      </option>
                    ))}
                  </select>
                </div>

                {availableNationalities.length > 1 && printTicketSelectedNationality === "all" && (
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      Print Format (Multiple Nationalities Detected)
                    </label>
                    <select
                      value={printTicketSplitByNationality ? "split" : "single"}
                      onChange={(e) => setPrintTicketSplitByNationality(e.target.value === "split")}
                      className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full font-medium"
                    >
                      <option value="single">Single Combined Ticket (All Nationalities on 1 Document)</option>
                      <option value="split">Multiple Tickets (Separate Page Break per Nationality)</option>
                    </select>
                  </div>
                )}
              </>
            );
          })()}

          {/* Filter by Airline */}
          {(() => {
            const availableAirlines: string[] = Array.from(
              new Set<string>(
                (booking?.flightServices || []).map((fs: any) => getAirlineKey(fs)),
              ),
            );
            return (
              <>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Filter by Airline / Carrier
                  </label>
                  <select
                    value={printTicketSelectedAirline}
                    onChange={(e) => setPrintTicketSelectedAirline(e.target.value)}
                    className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full"
                  >
                    <option value="all">All Airlines / Full Consolidated Itinerary</option>
                    {availableAirlines.map((airline) => (
                      <option key={airline} value={airline}>
                        {airline}
                      </option>
                    ))}
                  </select>
                </div>

                {availableAirlines.length > 1 && printTicketSelectedAirline === "all" && (
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      Print Format (Multiple Airlines Detected)
                    </label>
                    <select
                      value={printTicketSplitByAirline ? "split" : "single"}
                      onChange={(e) => setPrintTicketSplitByAirline(e.target.value === "split")}
                      className="text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full"
                    >
                      <option value="single">Single Consolidated Page (All Airlines Combined)</option>
                      <option value="split">Multiple Tickets (Separate Page Break per Airline)</option>
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-2 mt-1 pt-2.5 border-t border-border/50">
                  <input
                    type="checkbox"
                    id="groupByNationalityBookingMgr"
                    checked={printTicketGroupByNationality}
                    onChange={(e) => setPrintTicketGroupByNationality(e.target.checked)}
                    className="rounded border-border text-primary focus:ring-primary w-4 h-4 cursor-pointer"
                  />
                  <label htmlFor="groupByNationalityBookingMgr" className="text-xs font-bold text-foreground cursor-pointer flex items-center gap-1.5">
                    <span>Group Passengers by Nationality Headers on Ticket</span>
                  </label>
                </div>
              </>
            );
          })()}

          <div className="flex justify-end gap-2 mt-4 pt-3 border-t border-border/60">
            <button
              type="button"
              onClick={() => setIsPrintTicketModalOpen(false)}
              className="px-4 py-1.5 bg-secondary text-foreground font-bold rounded-lg text-xs hover:bg-secondary/80 transition-all border border-border cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (booking && printTicketSelectedFlight) {
                  printDocument(
                    renderFlightTicket(
                      getTemplateContent("FLIGHT_TICKET"),
                      booking,
                      printTicketSelectedFlight,
                      printTicketSelectedPassenger === "all"
                        ? null
                        : printTicketSelectedPassenger,
                      printTicketSelectedAirline,
                      printTicketSplitByAirline,
                      printTicketGroupByNationality,
                      printTicketDocType,
                      printTicketSelectedNationality,
                      printTicketSplitByNationality,
                      printTicketFlightScope,
                    ),
                    `${printTicketDocType.toUpperCase()}_${booking?.bookingReference || printTicketSelectedFlight.flightNo}`,
                  );
                }
                setIsPrintTicketModalOpen(false);
              }}
              className="px-4 py-1.5 bg-primary text-white font-bold rounded-lg text-xs hover:bg-primary/90 transition-all cursor-pointer flex items-center gap-1.5"
            >
              Print Ticket
            </button>
          </div>
        </div>
      </Modal>

      {/* Send Flight Ticket Order Modal */}
      {isTicketOrderModalOpen && booking && (
        <Modal
          isOpen={isTicketOrderModalOpen}
          onClose={() => !isSendingTicketOrder && setIsTicketOrderModalOpen(false)}
          title="Send Flight Ticket Order"
          maxWidth="4xl"
        >
          {(() => {
            const amounts = calculateBookingAmounts(booking);
            const leadPax =
              booking.passengers?.find((p: any) => p.role === "Leader") ||
              booking.passengers?.[0];
            const leadPaxName = leadPax
              ? `${leadPax.title || ""} ${leadPax.firstName || ""} ${leadPax.lastName || ""}`.trim()
              : "N/A";
            const pnrList =
              Array.from<string>(
                new Set(
                  (booking.flightServices || [])
                    .map((f: any) => String(f.pnr || "").trim())
                    .filter(Boolean),
                ),
              ).join(", ") || "PENDING";

            const allFlights = sortFlightsChronologically(booking.flightServices || []);
            const availablePnrs: string[] = Array.from<string>(
              new Set(
                allFlights
                  .map((f: any) => String(f.pnr || "").trim())
                  .filter(Boolean),
              ),
            );

            // Filter flights based on selected ticketOrderPnr
            const activeFlights =
              ticketOrderPnr === "ALL" || !ticketOrderPnr
                ? allFlights
                : allFlights.filter((f: any) => {
                    const raw = (f.pnr || "").trim().toUpperCase();
                    const target = ticketOrderPnr.trim().toUpperCase();
                    return raw === target || raw.split(/[,;\s]+/).map((s: string) => s.trim()).includes(target);
                  });

            const activePnrList =
              ticketOrderPnr === "ALL" || !ticketOrderPnr
                ? pnrList
                : ticketOrderPnr;

            const actorName =
              [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
              (user as any)?.name ||
              "Operations Agent";
            const actorRole =
              user?.roles && user.roles.length > 0
                ? user.roles[0]
                : (user as any)?.role || (isAdmin ? "Admin" : "Agent");
            const actorEmail = user?.email || null;
            const actorPhone = (user as any)?.phoneNumber || null;

            const bookingAgentName =
              booking.agent?.name ||
              (booking.createdBy
                ? `${booking.createdBy.firstName} ${booking.createdBy.lastName}`.trim()
                : null) ||
              actorName;
            const bookingAgentDesignation =
              booking.agent?.designation || "Travel Consultant";
            const bookingAgentEmail =
              booking.agent?.payrollEmail ||
              booking.agent?.email ||
              booking.createdBy?.email ||
              actorEmail;
            const bookingAgentPhone =
              booking.agent?.phoneNumber ||
              booking.createdBy?.phoneNumber ||
              actorPhone;
            const isDifferentAgent =
              bookingAgentName &&
              bookingAgentName.trim().toLowerCase() !== actorName.trim().toLowerCase();

            const activeUniquePnrs = Array.from(
              new Set(
                activeFlights
                  .map((f: any) => String(f.pnr || "").trim().toUpperCase())
                  .filter(Boolean)
              )
            );
            const emailTargetPnr =
              ticketOrderPnr === "ALL" || !ticketOrderPnr
                ? (activeUniquePnrs.length > 0 ? activeUniquePnrs.join(", ") : "GROUP")
                : ticketOrderPnr;

            const assignedPassengers = (booking.passengers || []).filter((p: any) =>
              ticketOrderPassengerIds.includes(p.id)
            );

            const selectPnrScope = (selectedPnr: string) => {
              setTicketOrderPnr(selectedPnr);
              const targetFlights =
                selectedPnr === "ALL" || !selectedPnr
                  ? allFlights
                  : allFlights.filter((f: any) => {
                      const raw = (f.pnr || "").trim().toUpperCase();
                      const target = selectedPnr.trim().toUpperCase();
                      return (
                        raw === target ||
                        raw.split(/[,;\s]+/).map((s: string) => s.trim()).includes(target)
                      );
                    });
              const targetUniquePnrs = Array.from(
                new Set(
                  targetFlights
                    .map((f: any) => String(f.pnr || "").trim().toUpperCase())
                    .filter(Boolean)
                )
              );
              const targetPnrVal =
                selectedPnr === "ALL"
                  ? (targetUniquePnrs.length > 0 ? targetUniquePnrs.join(", ") : "GROUP")
                  : selectedPnr;
              setTicketOrderGdsText(
                formatGdsFlightText(targetPnrVal, targetFlights, assignedPassengers),
              );
            };

            const togglePassengerAssignment = (paxId: string) => {
              const next = ticketOrderPassengerIds.includes(paxId)
                ? ticketOrderPassengerIds.filter((id) => id !== paxId)
                : [...ticketOrderPassengerIds, paxId];
              setTicketOrderPassengerIds(next);
              const newAssigned = (booking.passengers || []).filter((p: any) => next.includes(p.id));
              setTicketOrderGdsText(formatGdsFlightText(emailTargetPnr, activeFlights, newAssigned));
            };

            const selectAllPassengers = () => {
              const allIds = (booking.passengers || []).map((p: any) => p.id);
              setTicketOrderPassengerIds(allIds);
              setTicketOrderGdsText(formatGdsFlightText(emailTargetPnr, activeFlights, booking.passengers || []));
            };

            const deselectAllPassengers = () => {
              setTicketOrderPassengerIds([]);
              setTicketOrderGdsText(formatGdsFlightText(emailTargetPnr, activeFlights, []));
            };

            return (
              <div className="space-y-4 font-sans text-xs">
                {/* Dispatch & Routing Banner */}
                <div className="p-3.5 bg-gradient-to-r from-orange-500/15 via-amber-500/10 to-transparent border border-orange-500/30 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="p-1.5 rounded-lg bg-orange-500 text-white shadow-xs">
                        <Mail size={14} />
                      </span>
                      <div>
                        <h4 className="font-bold text-foreground text-sm">
                          Official Ticket Order Dispatch
                        </h4>
                        <p className="text-[11px] text-muted-foreground">
                          Directly notifies the Ticketing department to issue tickets for this booking.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold bg-orange-500/20 text-orange-600 dark:text-orange-400 px-2.5 py-1 rounded-md border border-orange-500/30">
                        PNR: {emailTargetPnr}
                      </span>
                      <span className="text-[11px] font-mono font-bold bg-secondary text-foreground px-2 py-1 rounded-md border border-border">
                        Folder: {booking.bookingReference}
                      </span>
                    </div>
                  </div>

                  {/* Sender & Recipients */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 border-t border-orange-500/20 text-[11px]">
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <span className="font-bold uppercase tracking-wider text-[10px]">From:</span>
                      <span className="font-mono font-semibold text-foreground bg-background/60 px-2 py-0.5 rounded border border-border">
                        terrifictravelltd@gmail.com
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <span className="font-bold uppercase tracking-wider text-[10px]">To:</span>
                      <span
                        className="font-mono font-semibold text-foreground bg-background/60 px-2 py-0.5 rounded border border-border truncate"
                        title="office@terrifictravel.co.uk, ticketing@terrifictravel.co.uk"
                      >
                        office@terrifictravel.co.uk, ticketing@terrifictravel.co.uk
                      </span>
                    </div>
                  </div>
                </div>

                {/* PNR Option Selector: Group Order vs Individual PNR */}
                <div className="p-3 bg-secondary/40 border border-border rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                      <Plane size={13} className="text-primary" />
                      <span>Ticket Order Scope (Send Separately by PNR or Group):</span>
                    </label>
                    <span className="text-[11px] font-mono font-bold text-orange-600 dark:text-orange-400">
                      {ticketOrderPnr === "ALL" ? "Group Order (All PNRs)" : `Separate PNR: ${ticketOrderPnr}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => selectPnrScope("ALL")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
                        ticketOrderPnr === "ALL"
                          ? "bg-orange-600 text-white border-orange-600 shadow-xs"
                          : "bg-card text-muted-foreground border-border hover:bg-secondary/60 hover:text-foreground"
                      }`}
                    >
                      <Users size={12} /> All PNRs (Group Order &bull; {allFlights.length} Segments)
                    </button>
                    {availablePnrs.map((pnrItem: string) => {
                      const count = allFlights.filter((f: any) => {
                        const raw = (f.pnr || "").trim().toUpperCase();
                        const target = pnrItem.trim().toUpperCase();
                        return raw === target || raw.split(/[,;\s]+/).map((s: string) => s.trim()).includes(target);
                      }).length;
                      const isSelected = ticketOrderPnr.trim().toUpperCase() === pnrItem.trim().toUpperCase();

                      return (
                        <button
                          key={pnrItem}
                          type="button"
                          onClick={() => selectPnrScope(pnrItem)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
                            isSelected
                              ? "bg-orange-600 text-white border-orange-600 shadow-xs"
                              : "bg-card text-muted-foreground border-border hover:bg-secondary/60 hover:text-foreground"
                          }`}
                        >
                          <Send size={11} /> PNR: {pnrItem} ({count} seg{count !== 1 ? "s" : ""})
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Manual Passenger Assignment Selector */}
                <div className="p-3 bg-secondary/40 border border-border rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                      <Users size={13} className="text-primary" />
                      <span>Assign Passengers to this Ticket Order:</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                        {assignedPassengers.length} of {(booking.passengers || []).length} Assigned
                      </span>
                      <button
                        type="button"
                        onClick={selectAllPassengers}
                        className="text-[10px] text-primary hover:underline font-semibold cursor-pointer"
                      >
                        Select All
                      </button>
                      <span className="text-muted-foreground text-[10px]">&bull;</span>
                      <button
                        type="button"
                        onClick={deselectAllPassengers}
                        className="text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {(booking.passengers || []).map((p: any, idx: number) => {
                      const isAssigned = ticketOrderPassengerIds.includes(p.id);
                      const hasPassport = Boolean(p.passportScanKey && p.passportScanKey.trim());
                      const fullName = `${p.title ? p.title + ' ' : ''}${p.firstName || ''} ${p.lastName || ''}`.trim() || `Passenger #${idx + 1}`;

                      return (
                        <div
                          key={p.id || idx}
                          onClick={() => togglePassengerAssignment(p.id)}
                          className={`p-2.5 rounded-lg border transition-all cursor-pointer flex items-start gap-2.5 select-none ${
                            isAssigned
                              ? "bg-card border-orange-500/50 ring-1 ring-orange-500/20 shadow-xs"
                              : "bg-secondary/20 border-border/70 opacity-60 hover:opacity-100 hover:bg-secondary/40"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isAssigned}
                            onChange={() => {}}
                            className="mt-0.5 rounded text-orange-600 focus:ring-orange-500 cursor-pointer pointer-events-none"
                          />
                          <div className="flex-1 min-w-0 space-y-0.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold text-foreground truncate">
                                {fullName}
                              </span>
                              {p.role === "Leader" && (
                                <span className="text-[9px] font-extrabold px-1 py-0.2 rounded bg-amber-500/15 text-amber-600 shrink-0">
                                  LEAD
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground flex items-center gap-1.5">
                              <span>{p.age || "Adult"}</span>
                              {p.passportNumber && (
                                <>
                                  <span>&bull;</span>
                                  <span className="font-mono">{p.passportNumber}</span>
                                </>
                              )}
                            </div>
                            <div className="pt-0.5">
                              {hasPassport ? (
                                <span className="inline-flex items-center gap-1 text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                                  <CheckCircle2 size={10} /> Passport Uploaded
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[9px] font-bold text-rose-600 dark:text-rose-400">
                                  <AlertCircle size={10} /> Missing Passport Scan
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Monospace GDS Flight & Passenger Block (Editable) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                      <FileText size={12} className="text-primary" />
                      <span>GDS PNR Flight & Passenger Details (Editable Monospace)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const targetUniquePnrs = Array.from(
                          new Set(
                            activeFlights
                              .map((f: any) => String(f.pnr || "").trim().toUpperCase())
                              .filter(Boolean)
                          )
                        );
                        const targetPnrVal =
                          ticketOrderPnr === "ALL"
                            ? (targetUniquePnrs.length > 0 ? targetUniquePnrs.join(", ") : "GROUP")
                            : ticketOrderPnr;
                        setTicketOrderGdsText(
                          formatGdsFlightText(targetPnrVal, activeFlights, assignedPassengers),
                        );
                      }}
                      className="text-[10px] text-primary hover:underline cursor-pointer"
                    >
                      Reset to Auto-formatted GDS
                    </button>
                  </div>
                  <textarea
                    rows={8}
                    value={ticketOrderGdsText}
                    onChange={(e) => setTicketOrderGdsText(e.target.value)}
                    className="w-full font-mono text-[11px] bg-neutral-900 text-neutral-100 p-3 rounded-lg border border-neutral-700 leading-relaxed tracking-wide focus:outline-none focus:ring-1 focus:ring-primary shadow-inner"
                    placeholder="PNR, passengers, and flight segments..."
                  />
                  <p className="text-[10px] text-muted-foreground">
                    This monospace block will be dispatched directly to the ticketing team. You can refine or paste raw terminal segments here.
                  </p>
                </div>

                {/* Email Dispatch Preview (Outlook Format) */}
                <div className="border border-border rounded-xl overflow-hidden bg-card shadow-xs">
                  <div className="px-3 py-2 bg-secondary/60 border-b border-border font-bold text-[11px] uppercase tracking-wider text-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-primary">
                      <Mail size={12} /> Email Preview (Outlook Layout)
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      Subject: Kindly issue the PNR: {emailTargetPnr} Folder: {booking.bookingReference}
                    </span>
                  </div>
                  <div className="p-3.5 bg-background font-sans text-xs space-y-2.5 text-foreground leading-relaxed">
                    <div className="text-[11px] font-semibold text-muted-foreground pb-2 border-b border-border/60 space-y-0.5">
                      <div><strong>To:</strong> office@terrifictravel.co.uk, ticketing@terrifictravel.co.uk</div>
                      <div><strong>From:</strong> terrifictravelltd@gmail.com</div>
                      <div><strong>Subject:</strong> Kindly issue the PNR: {emailTargetPnr} Folder: {booking.bookingReference}</div>
                    </div>
                    <div className="pt-1 space-y-2">
                      <div>Dear Team,</div>
                      <div>Kindly issue the below PNR:</div>
                      <div className="bg-muted/40 p-2.5 rounded border border-border/70 font-mono text-[11px] whitespace-pre-wrap leading-relaxed text-foreground">
                        {ticketOrderGdsText || "No PNR details"}
                      </div>

                      {/* Passenger Passport Details in Email */}
                      {assignedPassengers.length > 0 && (
                        <div className="space-y-1 pt-1">
                          <div className="text-[11px] font-bold text-foreground uppercase tracking-wider">
                            Passenger Passport Details:
                          </div>
                          <div className="border border-border/80 rounded-lg overflow-x-auto">
                            <table className="w-full text-left text-[11px] border-collapse">
                              <thead>
                                <tr className="bg-secondary/50 text-muted-foreground border-b border-border/70 text-[10px] uppercase font-bold">
                                  <th className="p-1.5 text-center w-6">#</th>
                                  <th className="p-1.5">Passenger Name</th>
                                  <th className="p-1.5">Type</th>
                                  <th className="p-1.5">Date of Birth</th>
                                  <th className="p-1.5">Nationality</th>
                                  <th className="p-1.5">Passport Number</th>
                                  <th className="p-1.5">Expiry Date</th>
                                  <th className="p-1.5">Country of Issue</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/50">
                                {assignedPassengers.map((p: any, idx: number) => {
                                  const fullName = `${p.title || ""} ${p.firstName || ""} ${p.lastName || ""}`.trim();
                                  const dob = p.dateOfBirth ? new Date(p.dateOfBirth).toLocaleDateString("en-GB") : "N/A";
                                  const exp = p.passportExpiryDate ? new Date(p.passportExpiryDate).toLocaleDateString("en-GB") : "N/A";
                                  const passNo = p.passportNumber || "N/A";
                                  const nat = p.nationality || "N/A";
                                  const issue = p.passportIssuingCountry || nat || "N/A";
                                  const type = p.age || "Adult";

                                  return (
                                    <tr key={p.id || idx} className="hover:bg-secondary/20">
                                      <td className="p-1.5 text-center text-muted-foreground font-semibold">{idx + 1}</td>
                                      <td className="p-1.5 font-bold text-foreground">{fullName}</td>
                                      <td className="p-1.5 text-muted-foreground">{type}</td>
                                      <td className="p-1.5 text-foreground">{dob}</td>
                                      <td className="p-1.5 text-foreground">{nat}</td>
                                      <td className="p-1.5 font-mono font-bold text-sky-600 dark:text-sky-400">{passNo}</td>
                                      <td className="p-1.5 text-foreground">{exp}</td>
                                      <td className="p-1.5 text-foreground">{issue}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1 pt-0.5">
                            <CheckCircle2 size={11} /> Passenger passport scan copies ({assignedPassengers.length}) are attached directly to this email.
                          </div>
                        </div>
                      )}

                      {ticketOrderNotes.trim() && (
                        <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded text-[11px]">
                          <strong className="text-amber-700 dark:text-amber-400 block">Special Instructions / Notes:</strong>
                          <span className="text-foreground whitespace-pre-wrap">{ticketOrderNotes}</span>
                        </div>
                      )}

                      {/* Professional Corporate Signature Card (Outlook Preview Layout) */}
                      <div className="mt-4 pt-3.5 border-t-2 border-orange-500 rounded-lg bg-card/60 p-3">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                          <div className="md:col-span-4 flex flex-col items-center justify-center p-2 text-center md:border-r border-orange-500/20">
                            <img
                              src="/terrific_logo_full.png"
                              alt="Terrific Travel"
                              className="w-[145px] max-h-[50px] object-contain mx-auto"
                              onError={(e: any) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                            <span className="mt-1.5 text-[9px] font-bold tracking-wider text-orange-600 dark:text-orange-400 uppercase">
                              ATOL Protected &bull; Certified
                            </span>
                          </div>
                          <div className="md:col-span-8 space-y-1 text-[11px] pl-0 md:pl-2">
                            <div className="text-muted-foreground text-[10px]">Kind Regards,</div>
                            <div className="font-bold text-foreground text-xs">
                              {actorName} <span className="font-semibold text-orange-600 dark:text-orange-400">| {actorRole}</span>
                            </div>
                            {(actorEmail || actorPhone) && (
                              <div className="text-muted-foreground text-[11px]">
                                {actorEmail && <span><strong>Email:</strong> {actorEmail}</span>}
                                {actorEmail && actorPhone && <span> &bull; </span>}
                                {actorPhone && <span><strong>Phone:</strong> {actorPhone}</span>}
                              </div>
                            )}
                            {isDifferentAgent && (
                              <div className="p-1.5 rounded bg-muted/50 border border-border/50 text-[10px] text-muted-foreground space-y-0.5">
                                <div><strong className="text-foreground">Booking Owner Agent:</strong> {bookingAgentName}{bookingAgentDesignation ? ` (${bookingAgentDesignation})` : ""}</div>
                                <div>
                                  {bookingAgentEmail && <span>Email: {bookingAgentEmail}</span>}
                                  {bookingAgentEmail && bookingAgentPhone && <span> &bull; </span>}
                                  {bookingAgentPhone && <span>Phone: {bookingAgentPhone}</span>}
                                </div>
                              </div>
                            )}
                            <div className="pt-1.5 border-t border-border/40 text-[10px] text-muted-foreground space-y-0.5 leading-tight">
                              <div className="font-extrabold text-foreground text-[11px]">Terrific Travel Ltd</div>
                              <div><strong>Direct:</strong> 01215 291 670 &bull; <strong>Office:</strong> office@terrifictravel.co.uk</div>
                              <div><strong>Web:</strong> www.terrifictravel.co.uk &bull; <strong>Office:</strong> Office 1, 11 Walford Road, Birmingham, B11 1NP</div>
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 pt-1.5 border-t border-dashed border-border/50 text-[9px] text-muted-foreground leading-tight">
                          CONFIDENTIALITY NOTICE: This email and any attachments are confidential and intended solely for the use of the recipient. Terrific Travel Ltd is registered in England and Wales.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Agent & Financial Status Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Agent Details */}
                  <div className="p-3 bg-secondary/30 border border-border rounded-xl space-y-2">
                    <div className="flex items-center gap-1.5 text-primary font-bold text-[11px] uppercase tracking-wider border-b border-border pb-1.5">
                      <User size={12} /> Assigned Agent Information
                    </div>
                    <div className="space-y-1 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Agent Name:</span>
                        <span className="font-bold text-foreground">
                          {booking.agent?.invoiceName ? (
                            <>
                              <span>{booking.agent.invoiceName}</span>
                              {booking.agent.name !== booking.agent.invoiceName && (
                                <span className="ml-1 text-[10px] text-muted-foreground font-normal">
                                  ({booking.agent.name})
                                </span>
                              )}
                            </>
                          ) : (
                            booking.agent?.name || "Unassigned"
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Email:</span>
                        <span className="font-medium text-foreground">
                          {booking.agent?.payrollEmail || booking.agent?.email || "N/A"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Phone:</span>
                        <span className="font-medium text-foreground">
                          {booking.agent?.phoneNumber || "N/A"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Lead Passenger:</span>
                        <span className="font-bold text-foreground">{leadPaxName}</span>
                      </div>
                    </div>
                  </div>

                  {/* Financial Details */}
                  <div className="p-3 bg-secondary/30 border border-border rounded-xl space-y-2">
                    <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-bold text-[11px] uppercase tracking-wider border-b border-border pb-1.5">
                      <Wallet size={12} /> Financial Status
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-center">
                      <div className="p-1.5 bg-card border border-border rounded-lg">
                        <span className="text-[10px] text-muted-foreground block">Total Price</span>
                        <span className="text-xs font-bold text-foreground">
                          {formatCurrency(amounts.total)}
                        </span>
                      </div>
                      <div className="p-1.5 bg-card border border-border rounded-lg">
                        <span className="text-[10px] text-muted-foreground block">Amount Paid</span>
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(amounts.paid)}
                        </span>
                      </div>
                      <div className="p-1.5 bg-card border border-border rounded-lg">
                        <span className="text-[10px] text-muted-foreground block">Amount Left</span>
                        <span
                          className={`text-xs font-extrabold ${amounts.remaining > 0 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600"}`}
                        >
                          {formatCurrency(amounts.remaining)}
                        </span>
                      </div>
                      <div className="p-1.5 bg-card border border-border rounded-lg flex flex-col justify-center items-center">
                        <span className="text-[10px] text-muted-foreground block">Status</span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            booking.paymentStatus === "PAID"
                              ? "bg-emerald-500/10 text-emerald-600"
                              : booking.paymentStatus === "PARTIALLY_PAID"
                              ? "bg-amber-500/10 text-amber-600"
                              : "bg-rose-500/10 text-rose-600"
                          }`}
                        >
                          {booking.paymentStatus}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Flight Segments Summary */}
                <div className="border border-border rounded-xl overflow-hidden bg-card">
                  <div className="px-3 py-2 bg-secondary/50 border-b border-border font-bold text-[11px] uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-sky-600 dark:text-sky-400">
                      <Plane size={12} /> Attached Flight Segments ({activeFlights.length})
                    </span>
                    <span className="font-mono text-[10px] text-foreground">PNR: {emailTargetPnr}</span>
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-border/60">
                    {activeFlights.map((f: any, idx: number) => (
                      <div key={f.id || idx} className="p-2.5 flex items-center justify-between text-xs hover:bg-secondary/20">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                              {f.flightNo || "TBA"}
                            </span>
                            <span className="font-medium text-foreground">
                              {f.departedFrom} &rarr; {f.arrivedAt}
                            </span>
                            {f.flightClass && (
                              <span className="text-[10px] text-muted-foreground">({f.flightClass})</span>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Date: {f.date ? new Date(f.date).toLocaleDateString("en-GB") : "N/A"} &bull; Time:{" "}
                            {f.departTime || "TBA"} - {f.arrivalTime || "TBA"}
                          </div>
                        </div>
                        <div className="text-right text-[10px] text-muted-foreground">
                          <div>
                            Checked:{" "}
                            <strong className="text-foreground">
                              {f.checkedBaggage || f.baggage || "Standard"}
                            </strong>
                          </div>
                          <div>
                            Hand:{" "}
                            <strong className="text-foreground">
                              {f.carryOnBaggage || "7kg"}
                            </strong>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Passengers Summary */}
                <div className="border border-border rounded-xl overflow-hidden bg-card">
                  <div className="px-3 py-2 bg-secondary/50 border-b border-border font-bold text-[11px] uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-primary">
                      <Users size={12} /> Assigned Passenger Details ({assignedPassengers.length})
                    </span>
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-border/60">
                    {assignedPassengers.map((p: any, idx: number) => (
                      <div key={p.id || idx} className="p-2.5 flex items-center justify-between text-xs hover:bg-secondary/20">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-foreground">
                              {idx + 1}. {(p.title || "").toUpperCase()}{" "}
                              {(p.firstName || "").toUpperCase()}{" "}
                              {(p.lastName || "").toUpperCase()}
                            </span>
                            {p.role === "Leader" && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-600 text-[9px] font-extrabold">
                                LEAD
                              </span>
                            )}
                            <span className="text-[10px] text-muted-foreground">
                              ({p.age || "Adult"})
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            DOB: {p.dateOfBirth ? new Date(p.dateOfBirth).toLocaleDateString("en-GB") : "N/A"}{" "}
                            &bull; Nat: {p.nationality || "N/A"}
                          </div>
                        </div>
                        <div className="text-right text-[11px] flex flex-col items-end gap-1">
                          <div className="font-mono font-bold text-foreground">
                            Passport: {p.passportNumber || "N/A"}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Exp:{" "}
                            {p.passportExpiryDate
                              ? new Date(p.passportExpiryDate).toLocaleDateString("en-GB")
                              : "N/A"}
                          </div>
                          {p.passportScanKey ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 text-[9px] font-bold border border-emerald-500/30">
                              <CheckCircle2 size={10} /> Scan Attached
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-600 text-[9px] font-bold border border-rose-500/30">
                              <AlertCircle size={10} /> Missing Scan
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Passport Scans Verified & Attached Notice */}
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-xl flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="p-1 rounded-md bg-emerald-500 text-white shadow-2xs">
                      <CheckCircle2 size={13} />
                    </span>
                    <div>
                      <span className="font-bold text-foreground text-xs block">
                        Assigned Passenger Passport Scans Attached ({assignedPassengers.length})
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        All assigned passenger passport scans are verified and will be attached directly to the email for the ticketing team.
                      </span>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-500/20">
                    Ready to Dispatch
                  </span>
                </div>

                {/* Notes & Instructions Textarea */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-foreground uppercase tracking-wider flex items-center gap-1">
                    <span>Special Ticketing Instructions / Notes (Optional)</span>
                  </label>
                  <textarea
                    rows={3}
                    value={ticketOrderNotes}
                    onChange={(e) => setTicketOrderNotes(e.target.value)}
                    placeholder="e.g. Urgent ticketing required before 17:00 today. Please confirm seat assignment on flight EK22..."
                    className="w-full bg-background border border-border rounded-lg p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>

                {/* Modal Actions */}
                <div className="flex justify-end items-center gap-2 pt-3 border-t border-border/60">
                  <button
                    type="button"
                    disabled={isSendingTicketOrder}
                    onClick={() => setIsTicketOrderModalOpen(false)}
                    className="px-4 py-1.5 bg-secondary text-foreground font-bold rounded-lg text-xs hover:bg-secondary/80 transition-all border border-border cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSendingTicketOrder}
                    onClick={handleSendTicketOrder}
                    className="px-5 py-1.5 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-lg text-xs transition-all shadow-sm cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isSendingTicketOrder ? (
                      <>
                        <Loader2 size={13} className="animate-spin" /> Sending Ticket Order...
                      </>
                    ) : (
                      <>
                        <Send size={13} /> Send Ticket Order Email ({emailTargetPnr})
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Missing Passport Scan Warning Modal */}
      {isMissingPassportModalOpen && booking && (
        <Modal
          isOpen={isMissingPassportModalOpen}
          onClose={() => setIsMissingPassportModalOpen(false)}
          title="Upload Passport to Send Ticket Order"
          maxWidth="xl"
        >
          {(() => {
            const passengers = booking.passengers || [];
            const missingPassports = passengers.filter(
              (p: any) => !p.passportScanKey || !p.passportScanKey.trim(),
            );
            const uploadedCount = passengers.length - missingPassports.length;

            return (
              <div className="space-y-4 font-sans text-xs">
                {/* Warning Alert Banner */}
                <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-start gap-3">
                  <div className="p-2 rounded-lg bg-amber-500 text-white shrink-0 mt-0.5 shadow-2xs">
                    <AlertTriangle size={18} />
                  </div>
                  <div className="space-y-1">
                    <h4 className="font-bold text-amber-800 dark:text-amber-400 text-sm">
                      Passport Scans Required Before Ticket Order
                    </h4>
                    <p className="text-[11px] text-amber-900/80 dark:text-amber-300/80 leading-relaxed">
                      All passenger passport images must be uploaded and attached to the ticket order email.
                      The ticketing team cannot issue tickets without verified passport images.
                    </p>
                    <div className="pt-1 flex items-center gap-2 font-mono text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-700 dark:text-rose-400 font-bold">
                        {missingPassports.length} Missing Scan{missingPassports.length !== 1 ? "s" : ""}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-bold">
                        {uploadedCount} Uploaded
                      </span>
                    </div>
                  </div>
                </div>

                {/* Passenger Verification List */}
                <div className="border border-border rounded-xl overflow-hidden bg-card">
                  <div className="px-3 py-2 bg-secondary/50 border-b border-border font-bold text-[11px] uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-primary">
                      <Users size={12} /> Passenger Passport Verification ({passengers.length})
                    </span>
                    <span className="text-[10px] text-muted-foreground">Action Required</span>
                  </div>
                  <div className="divide-y divide-border/60 max-h-60 overflow-y-auto">
                    {passengers.map((p: any, idx: number) => {
                      const hasScan = !!(p.passportScanKey && p.passportScanKey.trim());
                      return (
                        <div
                          key={p.id || idx}
                          className={`p-3 flex items-center justify-between gap-3 ${
                            !hasScan ? "bg-rose-500/5 hover:bg-rose-500/10" : "hover:bg-secondary/20"
                          } transition-colors`}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-foreground truncate">
                                {idx + 1}. {(p.title || "").toUpperCase()} {(p.firstName || "").toUpperCase()} {(p.lastName || "").toUpperCase()}
                              </span>
                              {p.role === "Leader" && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-600 text-[9px] font-extrabold shrink-0">
                                  LEAD
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground flex items-center gap-2">
                              <span>Passport: <strong className="font-mono text-foreground">{p.passportNumber || "Not Provided"}</strong></span>
                              &bull;
                              <span>DOB: {p.dateOfBirth ? new Date(p.dateOfBirth).toLocaleDateString("en-GB") : "N/A"}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {hasScan ? (
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-600 border border-emerald-500/30 flex items-center gap-1">
                                <CheckCircle2 size={12} /> Scan Uploaded
                              </span>
                            ) : (
                              <>
                                <span className="px-2 py-1 rounded-md text-[10px] font-bold bg-rose-500/15 text-rose-600 border border-rose-500/30 flex items-center gap-1">
                                  <AlertCircle size={12} /> Missing Scan
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsMissingPassportModalOpen(false);
                                    setEditingPassenger(p);
                                    setIsPassengerModalOpen(true);
                                    toast.info(
                                      `Please upload passport scan for ${p.firstName || "passenger"} ${p.lastName || ""}`,
                                    );
                                  }}
                                  className="px-2.5 py-1 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded text-[11px] transition-all shadow-xs flex items-center gap-1 cursor-pointer"
                                >
                                  <Upload size={11} /> Upload
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Footer Controls */}
                <div className="flex items-center justify-between pt-2 border-t border-border/60">
                  <span className="text-[11px] text-muted-foreground">
                    Upload all passport scans in the Passengers section to dispatch the ticket order.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsMissingPassportModalOpen(false)}
                      className="px-4 py-1.5 bg-secondary text-foreground font-bold rounded-lg text-xs hover:bg-secondary/80 transition-all border border-border cursor-pointer"
                    >
                      Close
                    </button>
                    {missingPassports.length === 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMissingPassportModalOpen(false);
                          openTicketOrderModal(ticketOrderPnr || "ALL");
                        }}
                        className="px-4 py-1.5 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-lg text-xs transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Send size={12} /> Proceed to Send Ticket Order
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}
    </Modal>
  );
}
