import React, { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { toast } from "sonner";
import { Loader2, RotateCcw, Building2, FileText, Search } from "lucide-react";
import Modal from "./Modal";

interface RefundRequestModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookingId?: string;
  bookingReference?: string;
  onSuccess?: () => void;
}

const CURRENCIES = ["GBP", "USD", "EUR", "SAR", "AED", "PKR"];

export default function RefundRequestModal({
  isOpen,
  onClose,
  bookingId,
  bookingReference,
  onSuccess,
}: RefundRequestModalProps) {
  const queryClient = useQueryClient();

  const [selectedBookingId, setSelectedBookingId] = useState(bookingId || "");
  const [bookingSearch, setBookingSearch] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("GBP");
  const [bankMode, setBankMode] = useState<"UK" | "INTL">("UK");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [bankName, setBankName] = useState("");
  const [sortCode, setSortCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [iban, setIban] = useState("");
  const [swiftCode, setSwiftCode] = useState("");
  const [payoutReference, setPayoutReference] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (isOpen) {
      setSelectedBookingId(bookingId || "");
      setBookingSearch("");
      setAmount("");
      setCurrency("GBP");
      setBankMode("UK");
      setAccountHolderName("");
      setBankName("");
      setSortCode("");
      setAccountNumber("");
      setIban("");
      setSwiftCode("");
      setPayoutReference(bookingReference ? `REFUND-${bookingReference}` : "");
      setReason("");
    }
  }, [isOpen, bookingId, bookingReference]);

  const { data: bookingsData, isLoading: isLoadingBookings } = useQuery({
    queryKey: ["refund-modal-bookings", bookingSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: "50" });
      if (bookingSearch.trim()) params.set("search", bookingSearch.trim());
      const res = await apiClient.get(`/bookings?${params.toString()}`);
      const payload = res.data?.data;
      return Array.isArray(payload) ? payload : payload?.items || payload?.bookings || [];
    },
    enabled: isOpen && !bookingId,
  });

  const submitMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await apiClient.post("/refund-requests", payload);
      return res.data;
    },
    onSuccess: () => {
      toast.success("Refund request submitted for admin approval.");
      queryClient.invalidateQueries({ queryKey: ["refund-requests"] });
      if (selectedBookingId) {
        queryClient.invalidateQueries({ queryKey: ["booking", selectedBookingId] });
      }
      onSuccess?.();
      onClose();
    },
    onError: (err: any) => {
      toast.error(
        err?.response?.data?.message || "Failed to submit refund request.",
      );
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const targetBookingId = bookingId || selectedBookingId;
    if (!targetBookingId) {
      toast.error("Please select a booking.");
      return;
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error("Please enter a valid refund amount greater than 0.");
      return;
    }

    if (!accountHolderName.trim() || !bankName.trim()) {
      toast.error("Account holder name and bank name are required.");
      return;
    }

    if (bankMode === "UK" && (!sortCode.trim() || !accountNumber.trim())) {
      toast.error("Sort Code and Account Number are required.");
      return;
    }

    if (bankMode === "INTL" && !iban.trim() && !swiftCode.trim()) {
      toast.error("IBAN or SWIFT/BIC code is required.");
      return;
    }

    if (!payoutReference.trim()) {
      toast.error("Payout reference is required.");
      return;
    }

    if (!reason.trim()) {
      toast.error("Complete reason for refund is required.");
      return;
    }

    submitMutation.mutate({
      bookingId: targetBookingId,
      amount: numericAmount,
      currency,
      paymentMethod: "Bank Transfer",
      accountHolderName: accountHolderName.trim(),
      bankName: bankName.trim(),
      sortCode: bankMode === "UK" ? sortCode.trim() : undefined,
      accountNumber: bankMode === "UK" ? accountNumber.trim() : undefined,
      iban: bankMode === "INTL" ? iban.trim() : undefined,
      swiftCode: bankMode === "INTL" ? swiftCode.trim() : undefined,
      payoutReference: payoutReference.trim(),
      reason: reason.trim(),
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Submit Refund Request"
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4 text-left font-sans text-xs">
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 flex items-start gap-2">
          <RotateCcw size={15} className="shrink-0 mt-0.5" />
          <p>
            Refund requests are queued as <strong>Pending Approval</strong> and must be reviewed and approved by an Admin before the booking ledger is updated.
          </p>
        </div>

        {/* Booking Reference / Selector */}
        {bookingId ? (
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Originating Booking
            </label>
            <input
              type="text"
              readOnly
              value={bookingReference || bookingId}
              className="w-full px-3 py-2 rounded-lg bg-secondary/40 border border-border font-mono font-semibold text-foreground"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Select Booking *
            </label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-2.5 text-muted-foreground" />
              <input
                type="text"
                value={bookingSearch}
                onChange={(e) => setBookingSearch(e.target.value)}
                placeholder="Search by booking reference or passenger..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <select
              required
              value={selectedBookingId}
              onChange={(e) => {
                setSelectedBookingId(e.target.value);
                const chosen = (bookingsData || []).find(
                  (b: any) => b.id === e.target.value,
                );
                if (chosen?.bookingReference && !payoutReference) {
                  setPayoutReference(`REFUND-${chosen.bookingReference}`);
                }
              }}
              className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="">
                {isLoadingBookings ? "Loading bookings..." : "-- Choose a Booking --"}
              </option>
              {(bookingsData || []).map((b: any) => (
                <option key={b.id} value={b.id}>
                  {b.bookingReference || b.id.slice(0, 8)} — Total: £{Number(b.totalPrice || 0).toFixed(2)} (Paid: £{Number(b.paidAmount || 0).toFixed(2)})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Amount & Currency */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Refund Amount *
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Currency *
            </label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Payout / Account Details */}
        <div className="p-3.5 rounded-xl bg-secondary/20 border border-border space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Building2 size={14} className="text-primary" />
              Payout / Account Details
            </h4>
            <div className="flex bg-background border border-border rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setBankMode("UK")}
                className={`px-2.5 py-1 rounded text-[11px] font-bold transition-colors ${
                  bankMode === "UK"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                UK Sort / Acc
              </button>
              <button
                type="button"
                onClick={() => setBankMode("INTL")}
                className={`px-2.5 py-1 rounded text-[11px] font-bold transition-colors ${
                  bankMode === "INTL"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                IBAN / SWIFT
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Account Holder Name *
              </label>
              <input
                type="text"
                required
                value={accountHolderName}
                onChange={(e) => setAccountHolderName(e.target.value)}
                placeholder="Full name on bank account"
                className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Bank Name *
              </label>
              <input
                type="text"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="e.g. Barclays, HSBC, Lloyds"
                className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          {bankMode === "UK" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  Sort Code *
                </label>
                <input
                  type="text"
                  required
                  value={sortCode}
                  onChange={(e) => setSortCode(e.target.value)}
                  placeholder="e.g. 20-45-67"
                  className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  Account Number *
                </label>
                <input
                  type="text"
                  required
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="e.g. 12345678"
                  className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  IBAN *
                </label>
                <input
                  type="text"
                  required={!swiftCode.trim()}
                  value={iban}
                  onChange={(e) => setIban(e.target.value)}
                  placeholder="e.g. GB29 NWBK 6016 1331 9268 19"
                  className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  SWIFT / BIC
                </label>
                <input
                  type="text"
                  value={swiftCode}
                  onChange={(e) => setSwiftCode(e.target.value)}
                  placeholder="e.g. NWBKGB2L"
                  className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Payout Reference *
            </label>
            <input
              type="text"
              required
              value={payoutReference}
              onChange={(e) => setPayoutReference(e.target.value)}
              placeholder="Reference to include on bank transfer"
              className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
        </div>

        {/* Complete Reason */}
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
            <FileText size={12} /> Complete Reason for Refund *
          </label>
          <textarea
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Provide full details explaining why this refund is requested (cancellation details, supplier confirmation, customer agreement, etc.)..."
            className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-secondary hover:bg-secondary/80 text-foreground font-semibold transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitMutation.isPending}
            className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            {submitMutation.isPending && (
              <Loader2 size={14} className="animate-spin" />
            )}
            Submit Refund Request
          </button>
        </div>
      </form>
    </Modal>
  );
}
