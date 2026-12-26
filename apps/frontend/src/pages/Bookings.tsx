import React, { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../api/client";
import { useBookingStore } from "../store/booking.store";
import { useAuthStore } from "../store/auth.store";
import { usePermission } from "../hooks/usePermission";
import { formatCurrency } from "@tms/shared-utils";
import {
  CalendarRange,
  Plane,
  Hotel,
  Compass,
  Trash2,
  CreditCard,
  Receipt,
  FileText,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Wallet,
  Eye,
  Edit,
  Filter,
  Lock,
  Unlock,
  RotateCw,
  ChevronUp,
  ChevronDown,
  ArrowUpRight,
} from "lucide-react";
import { toast } from "sonner";
import { computeBookingFinancials } from "../utils/bookingFinancials";
import {
  classifyBooking,
  BOOKING_TYPE_MAP,
  BOOKING_TYPE_OPTIONS,
} from "../utils/booking-classifier";
import Pagination from "../components/Pagination";
import Modal from "../components/Modal";
import BookingManager from "../components/BookingManager";
import CreateBookingInitModal from "../components/CreateBookingInitModal";
import {
  printDocument,
  renderBookingInvoice,
  generateBookingInvoiceHtml,
} from "../utils/invoiceTemplates";

export default function Bookings() {
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const { can } = usePermission();
  const hasEditAnyPermission = can("bookings:edit_any");
  const hasManageFlightsPermission = can("flights:manage");
  const [searchParams] = useSearchParams();
  // Role detection
  const cleanRoles = (user?.roles || []).map((r: any) => {
    const raw = typeof r === "string" ? r : r?.name || "";
    return raw.toUpperCase().replace(/[\s_-]+/g, "");
  });
  const isAdmin = cleanRoles.some((r) =>
    ["ADMIN", "SUPERADMIN", "ADMINISTRATOR", "ROOT"].includes(r)
  );
  const isFlightExecutive = cleanRoles.some((r) => r === "FLIGHTEXECUTIVE");
  const isManager = cleanRoles.some((r) => r.includes("MANAGER") || r === "FLIGHTEXECUTIVE");
  const isAgent = !isAdmin && (cleanRoles.some((r) => r.includes("AGENT")) || isManager);

  // Checkout cart Zustand state
  const { flight, hotel, room, tour, clearCart } = useBookingStore();

  // Top horizontal scrollbar logic
  const topScrollRef = useRef<HTMLDivElement>(null);
  const bottomScrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [tableWidth, setTableWidth] = useState(0);

  const handleTopScroll = () => {
    if (bottomScrollRef.current && topScrollRef.current) {
      bottomScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
    }
  };

  const handleBottomScroll = () => {
    if (bottomScrollRef.current && topScrollRef.current) {
      topScrollRef.current.scrollLeft = bottomScrollRef.current.scrollLeft;
    }
  };

  const toggleLockMutation = useMutation({
    mutationFn: async (bookingId: string) => {
      const res = await apiClient.patch(`/bookings/${bookingId}/lock`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      toast.success("Booking lock status updated!");
    },
    onError: (err: any) => {
      toast.error(
        err.response?.data?.message || "Failed to update booking lock status",
      );
    },
  });

  // Finalize Margin Modal states
  const [isFinalizeModalOpen, setIsFinalizeModalOpen] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState<any>(null);
  const [selectedAgentId, setSelectedAgentId] = useState("");

  // Booking Management state
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(
    null,
  );
  const [isInitModalOpen, setIsInitModalOpen] = useState(false);
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);

  // Agent view mode: "mine" = only my bookings, "all" = all agents' bookings
  // Agents default to showing only their own bookings
  const [agentViewMode, setAgentViewMode] = useState<"mine" | "all">("mine");

  // Filters State
  const [filterDepartureDateFrom, setFilterDepartureDateFrom] = useState("");
  const [filterDepartureDateTo, setFilterDepartureDateTo] = useState("");

  const [filterRefVal, setFilterRefVal] = useState("");

  const [filterAgentId, setFilterAgentId] = useState("Any");
  const [filterCustomerName, setFilterCustomerName] = useState("");
  const [filterCustomerEmail, setFilterCustomerEmail] = useState("");

  const [filterStatus, setFilterStatus] = useState("Any");
  const [filterBookingType, setFilterBookingType] = useState("Any");
  const [filterLockedStatus, setFilterLockedStatus] = useState("Any");
  const [filterPaymentStatus, setFilterPaymentStatus] = useState("Any");

  const [filterPhoneVal, setFilterPhoneVal] = useState("");

  const [filterCreatedAtFrom, setFilterCreatedAtFrom] = useState("");
  const [filterCreatedAtTo, setFilterCreatedAtTo] = useState("");

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 20;

  const [sortBy, setSortBy] = useState<string>("bookingDate");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortBy(field);
      setSortOrder("desc");
    }
    setCurrentPage(1);
  };

  // Applied parameters
  const [appliedFilters, setAppliedFilters] = useState<any>({});

  // Auto-apply ?ref= or ?bookingId= query param on page load (deep-link)
  useEffect(() => {
    const refParam = searchParams.get("ref");
    if (refParam) {
      setFilterRefVal(refParam);
      setAppliedFilters({ bookingReference: refParam });
    }
    const bookingIdParam = searchParams.get("bookingId");
    if (bookingIdParam) {
      setSelectedBookingId(bookingIdParam);
    }
  }, [searchParams]);

  // Query existing bookings with dynamic parameters
  const { data: bookingsResult, isLoading } = useQuery({
    queryKey: [
      "bookings",
      JSON.stringify(appliedFilters),
      agentViewMode,
      user?.id,
      user?.agentId,
      currentPage,
      sortBy,
      sortOrder,
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (appliedFilters.departureDateFrom)
        params.append("departureDateFrom", appliedFilters.departureDateFrom);
      if (appliedFilters.departureDateTo)
        params.append("departureDateTo", appliedFilters.departureDateTo);
      if (appliedFilters.bookingReference) {
        params.append("bookingReference", appliedFilters.bookingReference);
        params.append("bookingReferenceOp", "contains");
      }

      // Agent / Own Bookings filter logic:
      // If a specific agent is selected in the filter modal (appliedFilters.agentId !== "Any"), apply it for all roles
      // Otherwise, for agents/managers/flight executives in "mine" view mode, pass onlyMine=true
      if (appliedFilters.agentId && appliedFilters.agentId !== "Any") {
        params.append("agentId", appliedFilters.agentId);
      } else if (isAgent && agentViewMode === "mine") {
        params.append("onlyMine", "true");
        if (user?.agentId) {
          params.append("agentId", user.agentId);
        }
      }

      if (appliedFilters.customerName)
        params.append("customerName", appliedFilters.customerName);
      if (appliedFilters.customerEmail)
        params.append("customerEmail", appliedFilters.customerEmail);
      if (appliedFilters.status && appliedFilters.status !== "Any") {
        params.append("status", appliedFilters.status);
      }
      if (appliedFilters.bookingType && appliedFilters.bookingType !== "Any") {
        params.append("bookingType", appliedFilters.bookingType);
      }
      if (
        appliedFilters.lockedStatus &&
        appliedFilters.lockedStatus !== "Any"
      ) {
        params.append("lockedStatus", appliedFilters.lockedStatus);
      }
      if (
        appliedFilters.paymentStatus &&
        appliedFilters.paymentStatus !== "Any"
      ) {
        params.append("paymentStatus", appliedFilters.paymentStatus);
      }
      if (appliedFilters.customerPhone) {
        params.append("customerPhone", appliedFilters.customerPhone);
      }
      if (appliedFilters.createdAtFrom)
        params.append("createdAtFrom", appliedFilters.createdAtFrom);
      if (appliedFilters.createdAtTo)
        params.append("createdAtTo", appliedFilters.createdAtTo);

      params.append("limit", itemsPerPage.toString());
      params.append("offset", ((currentPage - 1) * itemsPerPage).toString());
      params.append("sortBy", sortBy);
      params.append("sortOrder", sortOrder);

      const res = await apiClient.get(`/bookings?${params.toString()}`);
      return res.data.data;
    },
  });

  useEffect(() => {
    const refParam = searchParams.get("ref");
    if (refParam && bookingsResult?.items) {
      const matched = bookingsResult.items.find(
        (b: any) => b.bookingReference === refParam,
      );
      if (matched && selectedBookingId !== matched.id) {
        setSelectedBookingId(matched.id);
      }
    }
  }, [searchParams, bookingsResult, selectedBookingId]);

  useEffect(() => {
    if (!tableRef.current) return;
    const resizeObserver = new ResizeObserver((entries) => {
      for (let entry of entries) {
        setTableWidth(entry.target.scrollWidth);
      }
    });
    resizeObserver.observe(tableRef.current);
    return () => resizeObserver.disconnect();
  }, [isLoading, bookingsResult]);

  // Query agents list for margin finalization selection
  const { data: agents } = useQuery({
    queryKey: ["agents"],
    queryFn: async () => {
      const res = await apiClient.get("/agents");
      return res.data.data.items || [];
    },
  });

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

  const createBookingMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await apiClient.post("/bookings", data);
      return res.data;
    },
    onSuccess: (res: any) => {
      toast.success("Booking reservation created successfully!");
      clearCart();
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to create booking.");
    },
  });

  // Cancel booking mutation
  const cancelBookingMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/bookings/${id}`);
    },
    onSuccess: () => {
      toast.success("Booking cancelled successfully.");
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
  });

  // Finalize booking margin mutation
  const finalizeMarginMutation = useMutation({
    mutationFn: async ({
      bookingId,
      agentId,
    }: {
      bookingId: string;
      agentId: string;
    }) => {
      const res = await apiClient.patch(
        `/bookings/${bookingId}/finalize-margin`,
        { agentId },
      );
      return res.data;
    },
    onSuccess: () => {
      toast.success("Booking margin finalized and agent wallet credited!");
      setIsFinalizeModalOpen(false);
      setSelectedBooking(null);
      setSelectedAgentId("");
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to finalize margin.");
    },
  });

  const handleCheckout = async (bookingId: string, amount: number) => {
    try {
      toast.info("Redirecting to payment gateway checkout...");
      const res = await apiClient.post("/payments/checkout", {
        bookingId,
        amount,
        provider: "STRIPE",
      });

      // Mock payment trigger hook
      toast.success("Payment successfully processed! Receipt generated.");
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    } catch (err: any) {
      toast.error("Payment checkout failed.");
    }
  };

  const handleReserve = () => {
    const items: any[] = [];
    if (flight) {
      items.push({
        itemType: "FLIGHT",
        flightId: flight.id,
        price: flight.price,
      });
    }
    if (room) {
      items.push({ itemType: "HOTEL", roomId: room.id, price: room.price });
    }
    if (tour) {
      items.push({ itemType: "TOUR", tourId: tour.id, price: tour.price });
    }

    if (items.length === 0) {
      toast.error("Your cart is empty! Select a flight, room, or tour first.");
      return;
    }

    createBookingMutation.mutate(items);
  };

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
    return profit > 0 ? profit * (rate / 100) : 0;
  };

  const bookings = bookingsResult?.items || [];
  const cartPrice =
    (flight?.price || 0) + (room?.price || 0) + (tour?.price || 0);

  const selectedAgent = agents?.find((a: any) => a.id === selectedAgentId);

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedFilters({
      departureDateFrom: filterDepartureDateFrom,
      departureDateTo: filterDepartureDateTo,
      bookingReference: filterRefVal,
      agentId: filterAgentId,
      customerName: filterCustomerName,
      customerEmail: filterCustomerEmail,
      status: filterStatus,
      bookingType: filterBookingType,
      lockedStatus: filterLockedStatus,
      paymentStatus: filterPaymentStatus,
      customerPhone: filterPhoneVal,
      createdAtFrom: filterCreatedAtFrom,
      createdAtTo: filterCreatedAtTo,
    });
    setCurrentPage(1);
    setIsFilterModalOpen(false);
  };

  const handleClearFilters = () => {
    setFilterDepartureDateFrom("");
    setFilterDepartureDateTo("");
    setFilterRefVal("");
    setFilterAgentId("Any");
    setFilterCustomerName("");
    setFilterCustomerEmail("");
    setFilterStatus("Any");
    setFilterBookingType("Any");
    setFilterLockedStatus("Any");
    setFilterPaymentStatus("Any");
    setFilterPhoneVal("");
    setFilterCreatedAtFrom("");
    setFilterCreatedAtTo("");
    setAppliedFilters({});
    setCurrentPage(1);
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h2 className="text-2xl font-black text-foreground flex items-center gap-2">
          <Receipt size={28} className="text-primary" />
          Bookings Management
        </h2>
        <div className="flex items-center gap-2.5">
          {/* Agent view mode toggle — only visible to agents */}
          {isAgent && (
            <div className="inline-flex items-center rounded-lg border border-border overflow-hidden text-xs font-bold shadow-sm">
              <button
                onClick={() => setAgentViewMode("mine")}
                className={`px-3 py-2 transition-colors ${
                  agentViewMode === "mine"
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-secondary/40"
                }`}
                title="Show only my bookings"
              >
                My Bookings
              </button>
              <button
                onClick={() => setAgentViewMode("all")}
                className={`px-3 py-2 transition-colors ${
                  agentViewMode === "all"
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-secondary/40"
                }`}
                title="Show all agents' bookings"
              >
                All Agents
              </button>
            </div>
          )}
          <button
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ["bookings"] });
              queryClient.invalidateQueries({ queryKey: ["templates"] });
              toast.success("Booking list refreshed!");
            }}
            className="bg-card text-foreground border border-border p-2.5 rounded-lg text-sm font-bold shadow-sm transition-all flex items-center justify-center hover:bg-secondary/40 shrink-0"
            title="Refresh Bookings"
          >
            <RotateCw size={15} />
          </button>
          <button
            onClick={() => setIsFilterModalOpen(true)}
            className="bg-card text-foreground border border-border px-3.5 py-2.5 rounded-lg text-xs sm:text-sm font-bold shadow-sm transition-all flex items-center gap-1.5 hover:bg-secondary/40 whitespace-nowrap shrink-0"
            title="Filter Bookings"
          >
            <Filter size={15} />
            <span>Filter</span>
            {Object.keys(appliedFilters).filter(
              (k) => appliedFilters[k] && appliedFilters[k] !== "Any",
            ).length > 0 && (
              <span className="bg-primary text-primary-foreground text-[10px] px-1.5 py-0.5 rounded-full font-black ml-0.5">
                {
                  Object.keys(appliedFilters).filter(
                    (k) => appliedFilters[k] && appliedFilters[k] !== "Any",
                  ).length
                }
              </span>
            )}
          </button>
          <button
            onClick={() => setIsInitModalOpen(true)}
            className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2.5 rounded-lg text-xs sm:text-sm font-bold shadow-md shadow-primary/20 transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title="Create New Booking"
          >
            <CalendarRange size={15} />
            <span>New Booking</span>
          </button>
        </div>
      </div>

      {/* Main Bookings List */}
      <div className="p-6 bg-card border border-border rounded-2xl shadow-sm space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h3 className="text-base font-bold flex items-center gap-2">
            {isAgent && agentViewMode === "mine"
              ? "My Bookings"
              : "All Travel Reservations"}
          </h3>

          {/* Quick Booking Type Classification Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFilterBookingType("Any");
                setAppliedFilters((prev: any) => {
                  const next = { ...prev };
                  delete next.bookingType;
                  return next;
                });
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                !appliedFilters.bookingType || appliedFilters.bookingType === "Any"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-secondary/40 text-muted-foreground border-border hover:bg-secondary hover:text-foreground"
              }`}
            >
              All Types
            </button>
            {BOOKING_TYPE_OPTIONS.map((opt) => {
              const isActive = appliedFilters.bookingType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    const nextVal = isActive ? "Any" : opt.value;
                    setFilterBookingType(nextVal);
                    setAppliedFilters((prev: any) => {
                      const next = { ...prev };
                      if (nextVal === "Any") {
                        delete next.bookingType;
                      } else {
                        next.bookingType = nextVal;
                      }
                      return next;
                    });
                    setCurrentPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                    isActive
                      ? opt.pillActiveClass
                      : "bg-secondary/40 text-muted-foreground border-border hover:bg-secondary hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {isLoading ? (
          <div className="text-center py-12 text-muted-foreground flex flex-col items-center justify-center gap-3">
            <Loader2 className="animate-spin text-primary" size={28} />
            <span className="text-sm font-medium">Loading itineraries...</span>
          </div>
        ) : bookings.length === 0 ? (
          <div className="p-8 text-center bg-secondary/10 border border-dashed border-border rounded-2xl text-muted-foreground">
            No historical reservations logged.
          </div>
        ) : (
          <div className="space-y-0">
            {tableWidth > 0 && (
              <div
                className="overflow-x-auto -mx-6 custom-scrollbar hidden md:block sticky top-16 z-20 bg-card border-b border-border/40"
                ref={topScrollRef}
                onScroll={handleTopScroll}
              >
                <div style={{ width: tableWidth, height: "1px" }}></div>
              </div>
            )}
            <div
              className="overflow-x-auto -mx-6 custom-scrollbar"
              ref={bottomScrollRef}
              onScroll={handleBottomScroll}
            >
              <div className="inline-block min-w-full align-middle">
                <table
                  ref={tableRef}
                  className="min-w-full divide-y divide-border table-auto text-left"
                >
                  <thead>
                    <tr className="bg-secondary/20 text-[11px] uppercase tracking-wider text-muted-foreground font-black border-b border-border">
                      <th className="px-4 py-3 w-12 text-center">No.</th>
                      <th className="px-4 py-3">Ref</th>
                      <th className="px-4 py-3 text-center">Type</th>
                      <th 
                        className="px-4 py-3 cursor-pointer select-none hover:bg-secondary/10 transition-colors"
                        onClick={() => handleSort("bookingDate")}
                      >
                        <div className="flex items-center gap-1">
                          Booking Date
                          {sortBy === "bookingDate" ? (
                            sortOrder === "asc" ? <ChevronUp size={12} className="inline" /> : <ChevronDown size={12} className="inline" />
                          ) : (
                            <ChevronDown size={12} className="opacity-20 inline" />
                          )}
                        </div>
                      </th>
                      <th 
                        className="px-4 py-3 cursor-pointer select-none hover:bg-secondary/10 transition-colors"
                        onClick={() => handleSort("travelDate")}
                      >
                        <div className="flex items-center gap-1">
                          Travel Date
                          {sortBy === "travelDate" ? (
                            sortOrder === "asc" ? <ChevronUp size={12} className="inline" /> : <ChevronDown size={12} className="inline" />
                          ) : (
                            <ChevronDown size={12} className="opacity-20 inline" />
                          )}
                        </div>
                      </th>
                      <th className="px-4 py-3">Passenger</th>
                      <th className="px-4 py-3">Agent</th>
                      <th className="px-4 py-3 text-right">{isAgent ? "Revenue" : "Total Price"}</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Remaining</th>
                      <th className="px-4 py-3 text-right">{isAgent ? "My Profit" : "Profit"}</th>
                      <th className="px-4 py-3 text-right">{isAgent ? "My Margin" : "Agent Margin"}</th>
                      {(!isAgent || isManager) && (
                        <th className="px-4 py-3 text-right">Vendor Due</th>
                      )}
                      <th className="px-4 py-3 text-center">Lock</th>
                      <th 
                        className="px-4 py-3 text-center cursor-pointer select-none hover:bg-secondary/10 transition-colors"
                        onClick={() => handleSort("paymentStatus")}
                      >
                        <div className="flex items-center justify-center gap-1">
                          Payment
                          {sortBy === "paymentStatus" ? (
                            sortOrder === "asc" ? <ChevronUp size={12} className="inline" /> : <ChevronDown size={12} className="inline" />
                          ) : (
                            <ChevronDown size={12} className="opacity-20 inline" />
                          )}
                        </div>
                      </th>
                      <th 
                        className="px-4 py-3 text-center cursor-pointer select-none hover:bg-secondary/10 transition-colors"
                        onClick={() => handleSort("status")}
                      >
                        <div className="flex items-center justify-center gap-1">
                          Status
                          {sortBy === "status" ? (
                            sortOrder === "asc" ? <ChevronUp size={12} className="inline" /> : <ChevronDown size={12} className="inline" />
                          ) : (
                            <ChevronDown size={12} className="opacity-20 inline" />
                          )}
                        </div>
                      </th>
                      <th className="px-4 py-3 text-right pr-6">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/65 text-xs text-foreground bg-card">
                    {bookings.map((booking: any, index: number) => {
                      const firstPassenger = booking.passengers?.[0];
                      const passengerName = firstPassenger
                        ? `${firstPassenger.firstName} ${firstPassenger.lastName}`
                        : booking.user
                          ? `${booking.user.firstName} ${booking.user.lastName} (Account)`
                          : "—";

                      const formatDate = (dateString: any) => {
                        if (!dateString) return "—";
                        const date = new Date(dateString);
                        return date.toLocaleDateString("en-US", {
                          month: "long",
                          day: "2-digit",
                          year: "numeric",
                          timeZone: "Europe/London",
                        });
                      };
                      const formatTime = (dateString: any) => {
                        if (!dateString) return "";
                        const date = new Date(dateString);
                        return date.toLocaleTimeString("en-GB", {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Europe/London",
                        });
                      };
                      const bookingDate = formatDate(
                        booking.bookingDate || booking.createdAt,
                      );
                      const bookingTime = formatTime(
                        booking.bookingDate || booking.createdAt,
                      );
                      const travelDate = formatDate(booking.departureDate);

                      // Calculate accurate financial overview matching Booking Manager modal
                      const fin = computeBookingFinancials(booking);
                      const totalVendorCost = fin.totalVendorCost;
                      const vendorRemaining = fin.vendorRemaining;
                      const rawProfit = fin.rawProfit;
                      const netProfit = fin.profit;
                      const agentMargin = booking.agentId && booking.agent ? fin.agentMargin : null;
                      const displayPaidAmount = fin.paidAmount;
                      const displayRemainingAmount = fin.remainingAmount;
                      // Lock Status Styling - matching user image (dark teal-green or rose-red block)
                      const isLocked = booking.lockedStatus === "LOCKED";
                      const lockBadge = isLocked
                        ? "bg-[#be123c] text-white font-bold px-2.5 py-0.5 rounded-full text-[10px]"
                        : "bg-[#0f766e] text-white font-bold px-2.5 py-0.5 rounded-full text-[10px]";

                      // Payment Status Styling - matching user image (UNPAID gold block)
                      const payStatus =
                        displayRemainingAmount <= 0 && displayPaidAmount > 0
                          ? "PAID"
                          : displayPaidAmount > 0
                            ? "PARTIALLY_PAID"
                            : booking.paymentStatus || "UNPAID";
                      const paymentBadge =
                        payStatus === "PAID"
                          ? "bg-[#0f766e] text-white font-bold px-2.5 py-0.5 rounded-full text-[10px]"
                          : payStatus === "PARTIALLY_PAID"
                            ? "bg-[#c2410c] text-white font-bold px-2.5 py-0.5 rounded-full text-[10px]"
                            : "bg-[#b45309] text-white font-bold px-2.5 py-0.5 rounded-full text-[10px]";

                      // Booking Status
                      const statusText = (booking.status || "").toLowerCase();
                      const statusBadge =
                        booking.status === "CONFIRMED"
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 font-bold px-2.5 py-0.5 rounded-full text-[10px]"
                          : booking.status === "PENDING"
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 font-bold px-2.5 py-0.5 rounded-full text-[10px]"
                            : "bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20 font-bold px-2.5 py-0.5 rounded-full text-[10px]";

                      const userFullName = [user?.firstName, user?.lastName]
                        .filter(Boolean)
                        .join(" ");
                      const isOwner =
                        isAdmin ||
                        booking.createdById === user?.id ||
                        booking.assignedToId === user?.id ||
                        booking.userId === user?.id ||
                        (!!user?.agentId &&
                          booking.agentId === user?.agentId) ||
                        (!user?.agentId &&
                          !!userFullName &&
                          !!booking.agent?.name &&
                          booking.agent.name.trim().toLowerCase() ===
                            userFullName.trim().toLowerCase()) ||
                        (!!user?.email &&
                          !!booking.agent?.email &&
                          booking.agent.email.trim().toLowerCase() ===
                            user.email.trim().toLowerCase());

                      const isRowLocked = booking.lockedStatus === "LOCKED" || booking.isLocked === true;
                      // Can edit this row: admins always, non-admins if not locked and they own it or have edit_any / flights:manage / Flight Executive
                      const canEditRow =
                        isAdmin ||
                        (!isRowLocked &&
                          (isOwner ||
                            isFlightExecutive ||
                            hasEditAnyPermission ||
                            hasManageFlightsPermission));
                      // Can see margin/profit: admins, managers, or the booking owner (Flight Executives strictly excluded)
                      const canViewRowMarginProfit = !isFlightExecutive && (isAdmin || isManager || !isAgent || isOwner);
                      const hasPriceIncrease =
                        (booking.accommodations || []).some((a: any) => a.isPriceAdjusted && a.price > (a.originalPrice || a.price)) ||
                        (booking.transportServices || []).some((t: any) => t.isPriceAdjusted && t.price > (t.originalPrice || t.price)) ||
                        (booking.visaServices || []).some((v: any) => v.isPriceAdjusted && v.price > (v.originalPrice || v.price)) ||
                        (booking.additionalServices || []).some((a: any) => a.isPriceAdjusted && (a.servicePrice || a.price) > (a.originalPrice || a.servicePrice || a.price));

                      return (
                        <tr
                          key={booking.id}
                          className="hover:bg-secondary/5 transition-colors"
                        >
                          <td className="px-4 py-3.5 whitespace-nowrap text-center text-muted-foreground font-mono align-middle">
                            {(bookingsResult?.total ?? bookings.length) - ((currentPage - 1) * itemsPerPage) - index}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap font-semibold font-mono text-primary align-middle">
                            <div className="flex flex-col gap-0.5">
                              <button
                                onClick={() => setSelectedBookingId(booking.id)}
                                className="text-primary hover:text-primary-hover p-1 rounded hover:bg-secondary/35 transition-all text-left"
                                title={canEditRow ? "View / Edit Booking" : "View Booking (Read-Only)"}
                              >
                                {booking.bookingReference ||
                                  booking.id.substring(0, 8).toUpperCase()}
                              </button>
                              {hasPriceIncrease && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[8px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800 w-fit" title="Service price got increased on this booking">
                                  <ArrowUpRight size={8} /> Rate Increased
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-center align-middle">
                            {(() => {
                              const bType = classifyBooking(booking);
                              if (!bType) {
                                return <span className="text-muted-foreground text-xs">—</span>;
                              }
                              const cfg = BOOKING_TYPE_MAP[bType];
                              return (
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide ${cfg.badgeClass}`}
                                  title={`Booking Type: ${cfg.label}`}
                                >
                                  {cfg.label}
                                </span>
                              );
                            })()}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-muted-foreground align-middle">
                            <div className="font-medium text-foreground">{bookingDate}</div>
                            {bookingTime && (
                              <div className="text-[10px] text-muted-foreground/80">{bookingTime} (UK)</div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-muted-foreground align-middle">
                            {travelDate}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap font-medium text-foreground align-middle">
                            {passengerName}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-primary hover:underline cursor-pointer font-medium align-middle">
                            {booking.agent?.name || "—"}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-bold text-foreground align-middle">
                            {formatCurrency(booking.totalPrice)}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-semibold text-emerald-600 dark:text-emerald-400 align-middle">
                            {formatCurrency(displayPaidAmount)}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-semibold text-muted-foreground align-middle">
                            {formatCurrency(displayRemainingAmount)}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-bold text-emerald-600 dark:text-emerald-400 align-middle">
                            {canViewRowMarginProfit ? formatCurrency(netProfit) : "—"}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-semibold text-violet-600 dark:text-violet-400 align-middle">
                            {!canViewRowMarginProfit ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <div className="flex flex-col items-end gap-0.5">
                                <span>
                                  {agentMargin !== null
                                    ? formatCurrency(agentMargin)
                                    : "—"}
                                </span>
                                {booking.agentMarginVoided && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                                      Voided
                                    </span>
                                    {isAdmin && (
                                      <button
                                        type="button"
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          try {
                                            await apiClient.patch(
                                              `/agent-margins/bookings/${booking.id}/toggle-void`,
                                            );
                                            queryClient.invalidateQueries({
                                              queryKey: ["bookings"],
                                            });
                                            toast.success(
                                              "Agent margin unvoided successfully!",
                                            );
                                          } catch (err: any) {
                                            toast.error(
                                              err.response?.data?.message ||
                                                "Failed to unvoid agent margin",
                                            );
                                          }
                                        }}
                                        className="text-[9px] font-bold text-emerald-600 hover:text-emerald-700 underline"
                                        title="Restore / Unvoid this margin calculation"
                                      >
                                        Unvoid
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          {(!isAgent || isManager) && (
                            <td className="px-4 py-3.5 whitespace-nowrap text-right font-semibold text-rose-600 dark:text-rose-400 align-middle">
                              {isOwner ? formatCurrency(vendorRemaining) : "—"}
                            </td>
                          )}
                          <td className="px-4 py-3.5 whitespace-nowrap text-center align-middle">
                            <span
                              className={`inline-block text-[9px] uppercase tracking-wider ${lockBadge}`}
                            >
                              {booking.lockedStatus || "UNLOCKED"}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-center align-middle">
                            <span
                              className={`inline-block text-[9px] uppercase tracking-wider ${paymentBadge}`}
                            >
                              {payStatus}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-center align-middle">
                            <span
                              className={`inline-block text-[9px] uppercase tracking-wider ${statusBadge}`}
                            >
                              {statusText}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right align-middle pr-6">
                            <div className="inline-flex items-center gap-2 justify-end w-full">
                              {/* Locked booking — agents cannot open at all, show lock icon */}
                              {isAgent && !isManager && booking.lockedStatus === "LOCKED" ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    onClick={() =>
                                      toast.error(
                                        "This booking is locked by the administrator and cannot be accessed.",
                                        { duration: 4000 },
                                      )
                                    }
                                    className="text-rose-400 cursor-not-allowed p-1 rounded opacity-60"
                                    title="Booking Locked — Access Denied"
                                  >
                                    <Lock size={15} />
                                  </button>
                                  {booking.status === "CONFIRMED" && (
                                    <>
                                      <span className="text-muted-foreground/30">
                                        |
                                      </span>
                                      <button
                                        onClick={() => {
                                          const template =
                                            getTemplateContent(
                                              "BOOKING_INVOICE",
                                            );
                                          const html = template
                                            ? renderBookingInvoice(
                                                template,
                                                booking,
                                              )
                                            : generateBookingInvoiceHtml(
                                                booking,
                                              );
                                          printDocument(
                                            html,
                                            `Booking_Invoice_${booking.bookingReference || booking.id.substring(0, 8)}`,
                                          );
                                        }}
                                        className="text-muted-foreground hover:text-foreground font-bold text-xs inline-flex items-center gap-1 hover:underline"
                                        title="Print Invoice"
                                      >
                                        <FileText size={14} />
                                        <span>Invoice</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              ) : (
                                <>
                                  {/* View button — available to all who can view the booking */}
                                  <button
                                    onClick={() =>
                                      setSelectedBookingId(booking.id)
                                    }
                                    className="text-primary hover:text-primary-hover p-1 rounded hover:bg-secondary/35 transition-all"
                                    title={canEditRow ? "View / Edit Booking" : "View Booking (Read-Only)"}
                                  >
                                    <Eye size={15} />
                                  </button>

                                  {/* Edit button — for owners, admins, or flight executives */}
                                  {(isOwner || isFlightExecutive) && (
                                    <>
                                      <span className="text-muted-foreground/30">
                                        |
                                      </span>
                                      <button
                                        onClick={() =>
                                          setSelectedBookingId(booking.id)
                                        }
                                        className="text-foreground hover:text-foreground/80 p-1 rounded hover:bg-secondary/35 transition-all"
                                        title={
                                          isOwner
                                            ? "Edit Booking"
                                            : "Edit Flight Services"
                                        }
                                      >
                                        <Edit size={15} />
                                      </button>
                                    </>
                                  )}

                                  {/* Lock/Unlock toggle — Admin only */}
                                  {isAdmin && (
                                    <>
                                      <span className="text-muted-foreground/30">
                                        |
                                      </span>
                                      <button
                                        onClick={() =>
                                          toggleLockMutation.mutate(booking.id)
                                        }
                                        className={`${
                                          booking.lockedStatus === "LOCKED"
                                            ? "text-rose-600 hover:text-rose-700"
                                            : "text-emerald-600 hover:text-emerald-700"
                                        } p-1 rounded hover:bg-secondary/35 transition-all`}
                                        title={
                                          booking.lockedStatus === "LOCKED"
                                            ? "Unlock Booking"
                                            : "Lock Booking"
                                        }
                                        disabled={toggleLockMutation.isPending}
                                      >
                                        {booking.lockedStatus === "LOCKED" ? (
                                          <Lock size={15} />
                                        ) : (
                                          <Unlock size={15} />
                                        )}
                                      </button>
                                    </>
                                  )}

                                  {/* Finalize Margin — admin/manager only, confirmed + no agent yet */}
                                  {/* {!isAgent &&
                                    isOwner &&
                                    booking.status === "CONFIRMED" &&
                                    !booking.agentId && (
                                      <>
                                        <span className="text-muted-foreground/30">
                                          |
                                        </span>
                                        <button
                                          onClick={() => {
                                            setSelectedBooking(booking);
                                            setIsFinalizeModalOpen(true);
                                          }}
                                          className="text-amber-600 hover:text-amber-700 font-bold text-xs inline-flex items-center gap-1 hover:underline"
                                          title="Finalize Margin"
                                        >
                                          <Receipt size={14} />
                                          <span>Finalize</span>
                                        </button>
                                      </>
                                    )} */}

                                  {/* Invoice — available to ALL users for any CONFIRMED booking (agents can view other agents' invoices) */}
                                  {booking.status === "CONFIRMED" && (
                                    <>
                                      <span className="text-muted-foreground/30">
                                        |
                                      </span>
                                      <button
                                        onClick={() => {
                                          const template =
                                            getTemplateContent(
                                              "BOOKING_INVOICE",
                                            );
                                          const html = template
                                            ? renderBookingInvoice(
                                                template,
                                                booking,
                                              )
                                            : generateBookingInvoiceHtml(
                                                booking,
                                              );
                                          printDocument(
                                            html,
                                            `Booking_Invoice_${booking.bookingReference || booking.id.substring(0, 8)}`,
                                          );
                                        }}
                                        className="text-muted-foreground hover:text-foreground font-bold text-xs inline-flex items-center gap-1 hover:underline"
                                        title="Print Invoice"
                                      >
                                        <FileText size={14} />
                                        <span>Invoice</span>
                                      </button>
                                    </>
                                  )}
                                </>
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

            {/* Pagination Controls */}
            <Pagination
              currentPage={currentPage}
              totalItems={bookingsResult?.total || 0}
              itemsPerPage={itemsPerPage}
              onPageChange={setCurrentPage}
              itemName="bookings"
            />
          </div>
        )}
      </div>

      {/* Finalize Margin Modal */}
      <Modal
        isOpen={isFinalizeModalOpen}
        onClose={() => {
          setIsFinalizeModalOpen(false);
          setSelectedBooking(null);
          setSelectedAgentId("");
        }}
        title="Finalize Booking Margin"
        maxWidth="lg"
      >
        {selectedBooking && (
          <div className="space-y-4">
            <div className="bg-secondary/20 p-3 rounded-lg border border-border/80 text-xs space-y-1">
              <p className="font-semibold text-foreground">
                Booking Reference:{" "}
                <span className="font-mono font-bold text-primary">
                  {selectedBooking.id.toUpperCase()}
                </span>
              </p>
              <p className="text-muted-foreground">
                Booking Total Price:{" "}
                <span className="font-bold text-foreground">
                  {formatCurrency(selectedBooking.totalPrice)}
                </span>
              </p>
              {selectedBooking.agentMargin && (
                <p className="text-muted-foreground">
                  Margin Status:{" "}
                  <span
                    className={`font-bold ${
                      selectedBooking.agentMargin.status === "PAID"
                        ? "text-emerald-500"
                        : "text-amber-500"
                    }`}
                  >
                    {selectedBooking.agentMargin.status}
                  </span>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-[9px] font-bold text-muted-foreground uppercase tracking-wide">
                Select Agent
              </label>
              <select
                value={selectedAgentId}
                onChange={(e) => setSelectedAgentId(e.target.value)}
                className="w-full px-3 py-2 bg-secondary/20 border border-border/80 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              >
                <option value="">-- Choose an Agent --</option>
                {agents?.map((agent: any) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} ({agent.client} - {agent.gdsSystem})
                  </option>
                ))}
              </select>
            </div>

            {selectedAgentId &&
              selectedAgent &&
              (() => {
                const selectedFin = computeBookingFinancials(selectedBooking);
                const selectedVendorCost = selectedFin.totalVendorCost;
                const selectedRawProfit = selectedFin.rawProfit;
                const rate = getCommissionRate(
                  selectedBooking.totalPrice,
                  selectedAgent.slabs,
                );
                const marginAmount = selectedFin.potentialMargin;

                return (
                  <div className="border border-border/80 rounded-xl p-4 bg-secondary/10 space-y-3">
                    <div className="flex justify-between items-center text-xs">
                      <div>
                        <h4 className="font-bold text-foreground">
                          {selectedAgent.name}
                        </h4>
                        <p className="text-[10px] text-muted-foreground">
                          Client: {selectedAgent.client} | PCC:{" "}
                          {selectedAgent.pcc}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-muted-foreground uppercase font-semibold">
                          Wallet Balance
                        </span>
                        <p className="font-bold text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(selectedAgent.walletBalance || 0)}
                        </p>
                      </div>
                    </div>

                    {/* Slabs list with matching one highlighted */}
                    <div className="space-y-1.5">
                      <span className="block text-[9px] font-bold text-muted-foreground uppercase tracking-wide">
                        Agent Commission Slabs
                      </span>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                        {selectedAgent.slabs?.map((slab: any) => {
                          const isMatched =
                            selectedBooking.totalPrice >= slab.minSales &&
                            (slab.maxSales === null ||
                              selectedBooking.totalPrice <= slab.maxSales);
                          return (
                            <div
                              key={slab.id}
                              className={`p-2 rounded-lg border flex items-center justify-between transition-all ${
                                isMatched
                                  ? "bg-emerald-500/10 border-emerald-500/40 font-bold text-emerald-800 dark:text-emerald-300"
                                  : "bg-background border-border/50 text-muted-foreground"
                              }`}
                            >
                              <span>
                                {slab.maxSales !== null
                                  ? `${formatCurrency(slab.minSales)} - ${formatCurrency(slab.maxSales)}`
                                  : `${formatCurrency(slab.minSales)}+`}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  isMatched
                                    ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                                    : "bg-secondary text-muted-foreground"
                                }`}
                              >
                                {slab.commissionRate}%
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Calculation breakdown */}
                    <div className="border-t border-border pt-3 flex justify-between items-center text-xs">
                      <div>
                        <span className="text-[9px] font-semibold uppercase text-muted-foreground">
                          Calculated Commission
                        </span>
                        <p className="text-foreground">
                          {formatCurrency(selectedRawProfit)} (Profit) &times;{" "}
                          {rate}%
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-[9px] font-semibold uppercase text-muted-foreground">
                          Margin to Deposit
                        </span>
                        <p className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                          + {formatCurrency(marginAmount)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })()}

            <div className="flex gap-2 justify-end pt-3 border-t border-border/60 mt-4">
              <button
                type="button"
                onClick={() => {
                  setIsFinalizeModalOpen(false);
                  setSelectedBooking(null);
                  setSelectedAgentId("");
                }}
                className="py-1.5 px-4 bg-secondary text-secondary-foreground hover:bg-secondary/80 font-semibold rounded-lg text-xs transition-all border border-border"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedAgentId || finalizeMarginMutation.isPending}
                onClick={() => {
                  if (selectedBooking && selectedAgentId) {
                    finalizeMarginMutation.mutate({
                      bookingId: selectedBooking.id,
                      agentId: selectedAgentId,
                    });
                  }
                }}
                className="py-1.5 px-5 bg-primary text-primary-foreground hover:bg-primary/95 font-semibold rounded-lg text-xs transition-all shadow-md shadow-primary/10 flex items-center gap-1.5 disabled:opacity-50"
              >
                {finalizeMarginMutation.isPending && (
                  <Loader2 size={12} className="animate-spin" />
                )}
                Finalize & Fund Wallet
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Filter Bookings Modal */}
      <Modal
        isOpen={isFilterModalOpen}
        onClose={() => setIsFilterModalOpen(false)}
        title="Filter Bookings"
        maxWidth="2xl"
      >
        <form
          onSubmit={handleApplyFilters}
          className="space-y-5 text-xs text-muted-foreground p-1"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* BOOKING REFERENCE / BULK SEARCH */}
            <div className="space-y-1 md:col-span-2">
              <div className="flex items-center justify-between">
                <label className="font-bold text-muted-foreground uppercase tracking-wider block text-[10px]">
                  BOOKING REFERENCE(S) — BULK SEARCH
                </label>
                {filterRefVal.trim() && (
                  <span className="text-[10px] text-primary font-bold">
                    {filterRefVal.trim().split(/[\s,\n\r\t]+/).filter(Boolean).length} reference(s) detected
                  </span>
                )}
              </div>
              <textarea
                rows={2}
                placeholder="Paste one or multiple booking references (e.g. TT01044, TT01031 or newline-separated)..."
                value={filterRefVal}
                onChange={(e) => setFilterRefVal(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background resize-none font-mono"
              />
            </div>

            {/* CUSTOMER NAME CONTAINS */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                CUSTOMER NAME CONTAINS
              </label>
              <input
                type="text"
                placeholder="Name pattern"
                value={filterCustomerName}
                onChange={(e) => setFilterCustomerName(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              />
            </div>

            {/* CUSTOMER EMAIL CONTAINS */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                CUSTOMER EMAIL CONTAINS
              </label>
              <input
                type="text"
                placeholder="Email pattern"
                value={filterCustomerEmail}
                onChange={(e) => setFilterCustomerEmail(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              />
            </div>

            {/* CUSTOMER PHONE NUMBER */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                CUSTOMER PHONE NUMBER
              </label>
              <input
                type="text"
                placeholder="Phone"
                value={filterPhoneVal}
                onChange={(e) => setFilterPhoneVal(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              />
            </div>

            {/* AGENT filter — available to Admin, Manager, and Agent */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                AGENT
              </label>
              <select
                value={filterAgentId}
                onChange={(e) => setFilterAgentId(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              >
                <option value="Any">Any</option>
                {agents?.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            {/* BOOKING TYPE */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                BOOKING TYPE
              </label>
              <select
                value={filterBookingType}
                onChange={(e) => setFilterBookingType(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              >
                <option value="Any">Any</option>
                {BOOKING_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* STATUS */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                STATUS
              </label>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              >
                <option value="Any">Any</option>
                <option value="PENDING">PENDING</option>
                <option value="CONFIRMED">CONFIRMED</option>
                <option value="CANCELLED">CANCELLED</option>
                <option value="COMPLETED">COMPLETED</option>
              </select>
            </div>

            {/* LOCKED STATUS */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                LOCKED STATUS
              </label>
              <select
                value={filterLockedStatus}
                onChange={(e) => setFilterLockedStatus(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              >
                <option value="Any">Any</option>
                <option value="LOCKED">LOCKED</option>
                <option value="UNLOCKED">UNLOCKED</option>
              </select>
            </div>

            {/* PAYMENT STATUS */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                PAYMENT STATUS
              </label>
              <select
                value={filterPaymentStatus}
                onChange={(e) => setFilterPaymentStatus(e.target.value)}
                className="w-full bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
              >
                <option value="Any">Any</option>
                <option value="PAID">PAID</option>
                <option value="PARTIALLY_PAID">PARTIALLY PAID</option>
                <option value="UNPAID">UNPAID</option>
              </select>
            </div>

            {/* DEPARTURE DATE */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                DEPARTURE DATE (FROM / TO)
              </label>
              <div className="flex gap-2">
                <input
                  type="date"
                  placeholder="From"
                  value={filterDepartureDateFrom}
                  onChange={(e) => setFilterDepartureDateFrom(e.target.value)}
                  className="flex-1 bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
                />
                <input
                  type="date"
                  placeholder="To"
                  value={filterDepartureDateTo}
                  onChange={(e) => setFilterDepartureDateTo(e.target.value)}
                  className="flex-1 bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
                />
              </div>
            </div>

            {/* CREATED AT */}
            <div className="space-y-1">
              <label className="font-bold text-muted-foreground uppercase tracking-wider block">
                CREATED AT (FROM / TO)
              </label>
              <div className="flex gap-2">
                <input
                  type="date"
                  placeholder="From"
                  value={filterCreatedAtFrom}
                  onChange={(e) => setFilterCreatedAtFrom(e.target.value)}
                  className="flex-1 bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
                />
                <input
                  type="date"
                  placeholder="To"
                  value={filterCreatedAtTo}
                  onChange={(e) => setFilterCreatedAtTo(e.target.value)}
                  className="flex-1 bg-secondary/20 border border-border/80 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground transition-all focus:bg-background"
                />
              </div>
            </div>
          </div>

          {/* Modal Footer Action Buttons */}
          <div className="flex gap-2 justify-end pt-4 border-t border-border/60">
            <button
              type="button"
              onClick={handleClearFilters}
              className="py-1.5 px-4 bg-secondary text-secondary-foreground hover:bg-secondary/80 font-semibold rounded-lg text-xs transition-all border border-border"
            >
              Clear Filters
            </button>
            <button
              type="submit"
              className="py-1.5 px-5 bg-primary text-primary-foreground hover:bg-primary/95 font-semibold rounded-lg text-xs transition-all shadow-md shadow-primary/10"
            >
              Apply Filters
            </button>
          </div>
        </form>
      </Modal>

      {/* Initial Create Booking Modal */}
      <CreateBookingInitModal
        isOpen={isInitModalOpen}
        onClose={() => setIsInitModalOpen(false)}
        agents={agents || []}
        user={user}
        onSuccess={(id) => {
          setIsInitModalOpen(false);
          setSelectedBookingId(id);
        }}
      />

      {/* Full Screen Booking Dashboard Modal */}
      <BookingManager
        isOpen={!!selectedBookingId}
        bookingId={selectedBookingId}
        bookingReference={
          bookings.find((b: any) => b.id === selectedBookingId)
            ?.bookingReference
        }
        onClose={() => {
          setSelectedBookingId(null);
        }}
      />
    </div>
  );
}
