import React, { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { toast } from "sonner";
import { Loader2, ShieldCheck, Building2, FileText } from "lucide-react";
import Modal from "./Modal";

interface AdminDirectRefundModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookingId: string;
  bookingReference: string;
  onSuccess?: () => void;
}

const CURRENCIES = ["GBP", "USD", "EUR", "SAR", "AED", "PKR"];
const METHODS = [
  "Bank Transfer",
  "Card Reversal",
  "Cash",
  "Cheque",
  "Other",
];

export default function AdminDirectRefundModal({
  isOpen,
  onClose,
  bookingId,
  bookingReference,
  onSuccess,
}: AdminDirectRefundModalProps) {
  const queryClient = useQueryClient();

  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("GBP");
  const [paymentMethod, setPaymentMethod] = useState("Bank Transfer");
  const [bankMode, setBankMode] = useState<"UK" | "INTL">("UK");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [bankName, setBankName] = useState("");
  const [sortCode, setSortCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [iban, setIban] = useState("");
  const [swiftCode, setSwiftCode] = useState("");
  const [payoutReference, setPayoutReference] = useState("");
  const [transactionReference, setTransactionReference] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (isOpen) {
      setAmount("");
      setCurrency("GBP");
      setPaymentMethod("Bank Transfer");
      setBankMode("UK");
      setAccountHolderName("");
      setBankName("");
      setSortCode("");
      setAccountNumber("");
      setIban("");
      setSwiftCode("");
      setPayoutReference(bookingReference ? `REFUND-${bookingReference}` : "");
      setTransactionReference("");
      setReason("");
    }
  }, [isOpen, bookingReference]);

  const directRefundMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await apiClient.post("/refund-requests/direct", payload);
      return res.data;
    },
    onSuccess: () => {
      toast.success("Direct refund posted immediately to booking ledger.");
      queryClient.invalidateQueries({ queryKey: ["booking", bookingId] });
      queryClient.invalidateQueries({ queryKey: ["refund-requests"] });
      queryClient.invalidateQueries({ queryKey: ["payments-list"] });
      onSuccess?.();
      onClose();
    },
    onError: (err: any) => {
      toast.error(
        err?.response?.data?.message || "Failed to post direct refund.",
      );
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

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

    if (!reason.trim()) {
      toast.error("Complete reason for refund is required.");
      return;
    }

    directRefundMutation.mutate({
      bookingId,
      amount: numericAmount,
      currency,
      paymentMethod,
      accountHolderName: accountHolderName.trim(),
      bankName: bankName.trim(),
      sortCode: bankMode === "UK" ? sortCode.trim() : undefined,
      accountNumber: bankMode === "UK" ? accountNumber.trim() : undefined,
      iban: bankMode === "INTL" ? iban.trim() : undefined,
      swiftCode: bankMode === "INTL" ? swiftCode.trim() : undefined,
      payoutReference: payoutReference.trim() || undefined,
      transactionReference: transactionReference.trim() || undefined,
      reason: reason.trim(),
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Admin Direct Refund"
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4 text-left font-sans text-xs">
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-start gap-2">
          <ShieldCheck size={15} className="shrink-0 mt-0.5" />
          <p>
            <strong>Admin Direct Entry:</strong> This refund posts immediately to booking{" "}
            <span className="font-mono font-bold">{bookingReference || bookingId}</span>{" "}
            without waiting in the approval queue and is logged in the audit trail as{" "}
            <code className="font-mono">admin_direct</code>.
          </p>
        </div>

        {/* Amount, Currency, Method */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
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
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Refund Method *
            </label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Account Details */}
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
                placeholder="Full name on account"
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
                placeholder="e.g. Barclays, HSBC"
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Payout Reference (Optional)
              </label>
              <input
                type="text"
                value={payoutReference}
                onChange={(e) => setPayoutReference(e.target.value)}
                placeholder="Bank payout reference"
                className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Transaction / Bank Ref (Optional)
              </label>
              <input
                type="text"
                value={transactionReference}
                onChange={(e) => setTransactionReference(e.target.value)}
                placeholder="e.g. TXN-984321"
                className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>
        </div>

        {/* Reason */}
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
            <FileText size={12} /> Complete Reason for Refund *
          </label>
          <textarea
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for issuing this direct refund..."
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
            disabled={directRefundMutation.isPending}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            {directRefundMutation.isPending && (
              <Loader2 size={14} className="animate-spin" />
            )}
            Post Direct Refund
          </button>
        </div>
      </form>
    </Modal>
  );
}
