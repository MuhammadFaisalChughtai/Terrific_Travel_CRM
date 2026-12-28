import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { useAuthStore } from "../store/auth.store";
import { toast } from "sonner";
import {
  Check,
  X,
  Eye,
  Plus,
  CheckCircle2,
  Clock,
  XCircle,
  RotateCcw,
  Building2,
  Loader2,
} from "lucide-react";
import Pagination from "./Pagination";
import Modal from "./Modal";
import RefundRequestModal from "./RefundRequestModal";
import BookingManager from "./BookingManager";

function isAdminUser(user: any): boolean {
  if (!user?.roles || !Array.isArray(user.roles)) return false;
  return user.roles.some((r: any) => {
    const raw = typeof r === "string" ? r : r?.name || "";
    const clean = raw.toUpperCase().replace(/[\s_-]+/g, "");
    return ["ADMIN", "SUPERADMIN", "ROOT", "ADMINISTRATOR"].includes(clean);
  });
}

function formatRefundAmount(amount: number, currency: string) {
  const symbols: Record<string, string> = {
    GBP: "£",
    USD: "$",
    EUR: "€",
    SAR: "SAR ",
    AED: "AED ",
    PKR: "Rs ",
  };
  const code = (currency || "GBP").toUpperCase();
  const sym = symbols[code] || `${code} `;
  return `${sym}${Number(amount || 0).toFixed(2)}`;
}

export default function RefundRequestsSection() {
  const user = useAuthStore((state) => state.user);
  const isAdmin = isAdminUser(user);
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const limit = 10;

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<any | null>(null);
  const [rejectTarget, setRejectTarget] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [approveTarget, setApproveTarget] = useState<any | null>(null);
  const [approveTxRef, setApproveTxRef] = useState("");
  const [openBooking, setOpenBooking] = useState<{ id: string; ref?: string } | null>(null);

  const { data: result, isLoading } = useQuery({
    queryKey: ["refund-requests", statusFilter, page],
    queryFn: async () => {
      const offset = (page - 1) * limit;
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (statusFilter !== "ALL") {
        params.set("status", statusFilter);
      }
      const res = await apiClient.get(`/refund-requests?${params.toString()}`);
      return res.data.data;
    },
  });

  const approveMutation = useMutation({
    mutationFn: async ({
      id,
      transactionReference,
    }: {
      id: string;
      transactionReference?: string;
    }) => {
      const res = await apiClient.post(`/refund-requests/${id}/approve`, {
        transactionReference: transactionReference || undefined,
      });
      return res.data;
    },
    onSuccess: () => {
      toast.success("Refund request approved and posted to booking ledger!");
      queryClient.invalidateQueries({ queryKey: ["refund-requests"] });
      queryClient.invalidateQueries({ queryKey: ["payments-list"] });
      setApproveTarget(null);
      setApproveTxRef("");
      setSelectedRequest(null);
    },
    onError: (err: any) => {
      toast.error(
        err?.response?.data?.message || "Failed to approve refund request.",
      );
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const res = await apiClient.post(`/refund-requests/${id}/reject`, {
        reason,
      });
      return res.data;
    },
    onSuccess: () => {
      toast.success("Refund request rejected.");
      queryClient.invalidateQueries({ queryKey: ["refund-requests"] });
      setRejectTarget(null);
      setRejectReason("");
      setSelectedRequest(null);
    },
    onError: (err: any) => {
      toast.error(
        err?.response?.data?.message || "Failed to reject refund request.",
      );
    },
  });

  const items = result?.items || [];
  const total = result?.total || 0;

  const renderStatusBadge = (status: string) => {
    if (status === "approved") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 size={12} /> Approved
        </span>
      );
    }
    if (status === "rejected") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/10 text-red-600 dark:text-red-400">
          <XCircle size={12} /> Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400">
        <Clock size={12} /> Pending Approval
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: "ALL", label: "All" },
            { key: "pending_approval", label: "Pending Approval" },
            { key: "approved", label: "Approved" },
            { key: "rejected", label: "Rejected" },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => {
                setStatusFilter(f.key);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                statusFilter === f.key
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "bg-secondary/40 text-muted-foreground hover:text-foreground"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setIsCreateModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition-colors"
        >
          <Plus size={14} /> New Refund Request
        </button>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="text-center py-8 text-muted-foreground text-xs">
          Loading refund requests...
        </div>
      ) : items.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-border rounded-xl">
          <RotateCcw size={30} className="mx-auto text-muted-foreground mb-2" />
          <p className="font-semibold text-foreground text-sm">
            No refund requests found
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isAdmin
              ? "Submitted agent refund requests and admin direct refunds will appear here."
              : "Use 'New Refund Request' above or inside a booking to submit a refund request."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground uppercase font-semibold">
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Submitted By</th>
                <th className="py-3 px-4">Booking Ref</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">Payee / Bank</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {items.map((req: any) => (
                <tr
                  key={req.id}
                  className="hover:bg-secondary/25 transition-colors"
                >
                  <td className="py-3.5 px-4">
                    <div className="flex flex-col gap-1 items-start">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                        Refund
                      </span>
                      <span className="text-[10px] text-muted-foreground font-medium">
                        {req.source === "admin_direct"
                          ? "Admin Direct"
                          : "Agent Request"}
                      </span>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-semibold text-xs">
                    {req.createdBy?.firstName} {req.createdBy?.lastName}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-primary">
                    {req.bookingId ? (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenBooking({
                            id: req.bookingId,
                            ref: req.booking?.bookingReference,
                          })
                        }
                        className="font-mono font-semibold text-primary hover:underline hover:bg-secondary/40 px-1.5 py-0.5 -mx-1.5 rounded transition-colors cursor-pointer text-left"
                        title="Open Booking Details"
                      >
                        {req.booking?.bookingReference ||
                          req.bookingId?.substring(0, 8)}
                      </button>
                    ) : (
                      <span>{req.booking?.bookingReference || "—"}</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-bold text-rose-600 dark:text-rose-400">
                    {formatRefundAmount(req.amount, req.currency)}
                  </td>
                  <td className="py-3.5 px-4 text-xs">
                    <div className="font-semibold text-foreground">
                      {req.accountHolderName}
                    </div>
                    <div className="text-muted-foreground text-[11px]">
                      {req.bankName}
                    </div>
                  </td>
                  <td className="py-3.5 px-4">{renderStatusBadge(req.status)}</td>
                  <td className="py-3.5 px-4 text-xs text-muted-foreground whitespace-nowrap">
                    {new Date(req.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedRequest(req)}
                      className="p-1.5 bg-secondary hover:bg-secondary/80 text-foreground rounded-md transition-colors"
                      title="View Full Account Details & Reason"
                    >
                      <Eye size={15} />
                    </button>

                    {isAdmin && req.status === "pending_approval" && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setApproveTarget(req);
                            setApproveTxRef("");
                          }}
                          disabled={
                            approveMutation.isPending || rejectMutation.isPending
                          }
                          className="p-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 rounded-md transition-colors"
                          title="Approve & Post Refund"
                        >
                          <Check size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectTarget(req);
                            setRejectReason("");
                          }}
                          disabled={
                            approveMutation.isPending || rejectMutation.isPending
                          }
                          className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-600 rounded-md transition-colors"
                          title="Reject Refund Request"
                        >
                          <X size={15} />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        currentPage={page}
        totalItems={total}
        itemsPerPage={limit}
        onPageChange={setPage}
        itemName="refund requests"
      />

      {/* Create Refund Request Modal */}
      <RefundRequestModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
      />

      {/* Full Details Modal */}
      <Modal
        isOpen={!!selectedRequest}
        onClose={() => setSelectedRequest(null)}
        title="Refund Request Details"
        maxWidth="lg"
      >
        {selectedRequest && (
          <div className="p-5 space-y-4 text-xs text-left">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-500/10 text-rose-600">
                  Refund
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedRequest.bookingId) {
                      setOpenBooking({
                        id: selectedRequest.bookingId,
                        ref: selectedRequest.booking?.bookingReference,
                      });
                    }
                  }}
                  className="font-mono font-bold text-primary hover:underline cursor-pointer"
                  title="Open Booking Details"
                >
                  {selectedRequest.booking?.bookingReference ||
                    selectedRequest.bookingId}
                </button>
              </div>
              {renderStatusBadge(selectedRequest.status)}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <div className="text-[10px] uppercase text-muted-foreground font-bold">
                  Refund Amount
                </div>
                <div className="text-base font-black text-rose-600 dark:text-rose-400">
                  {formatRefundAmount(
                    selectedRequest.amount,
                    selectedRequest.currency,
                  )}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground font-bold">
                  Method
                </div>
                <div className="font-semibold">
                  {selectedRequest.paymentMethod}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground font-bold">
                  Source
                </div>
                <div className="font-semibold">
                  {selectedRequest.source === "admin_direct"
                    ? "Admin Direct Entry"
                    : "Agent Request"}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-secondary/20 border border-border space-y-2">
              <h4 className="text-[11px] font-bold uppercase text-foreground flex items-center gap-1.5">
                <Building2 size={14} className="text-primary" />
                Payout / Bank Account Details
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <span className="text-muted-foreground">Account Holder:</span>{" "}
                  <strong className="text-foreground">
                    {selectedRequest.accountHolderName}
                  </strong>
                </div>
                <div>
                  <span className="text-muted-foreground">Bank Name:</span>{" "}
                  <strong className="text-foreground">
                    {selectedRequest.bankName}
                  </strong>
                </div>
                {selectedRequest.sortCode && (
                  <div>
                    <span className="text-muted-foreground">Sort Code:</span>{" "}
                    <strong className="font-mono text-foreground">
                      {selectedRequest.sortCode}
                    </strong>
                  </div>
                )}
                {selectedRequest.accountNumber && (
                  <div>
                    <span className="text-muted-foreground">Account No:</span>{" "}
                    <strong className="font-mono text-foreground">
                      {selectedRequest.accountNumber}
                    </strong>
                  </div>
                )}
                {selectedRequest.iban && (
                  <div className="sm:col-span-2">
                    <span className="text-muted-foreground">IBAN:</span>{" "}
                    <strong className="font-mono text-foreground">
                      {selectedRequest.iban}
                    </strong>
                  </div>
                )}
                {selectedRequest.swiftCode && (
                  <div>
                    <span className="text-muted-foreground">SWIFT/BIC:</span>{" "}
                    <strong className="font-mono text-foreground">
                      {selectedRequest.swiftCode}
                    </strong>
                  </div>
                )}
                {selectedRequest.payoutReference && (
                  <div>
                    <span className="text-muted-foreground">Payout Ref:</span>{" "}
                    <strong className="text-foreground">
                      {selectedRequest.payoutReference}
                    </strong>
                  </div>
                )}
                {selectedRequest.transactionReference && (
                  <div>
                    <span className="text-muted-foreground">
                      Transaction Ref:
                    </span>{" "}
                    <strong className="font-mono text-foreground">
                      {selectedRequest.transactionReference}
                    </strong>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] uppercase text-muted-foreground font-bold">
                Complete Reason for Refund
              </div>
              <div className="p-3 rounded-lg bg-background border border-border whitespace-pre-wrap text-foreground">
                {selectedRequest.reason}
              </div>
            </div>

            {selectedRequest.status === "rejected" &&
              selectedRequest.rejectionReason && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase text-red-600 font-bold">
                    Rejection Reason
                  </div>
                  <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 whitespace-pre-wrap">
                    {selectedRequest.rejectionReason}
                  </div>
                </div>
              )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-border text-[11px] text-muted-foreground">
              <div>
                Submitted by:{" "}
                <strong className="text-foreground">
                  {selectedRequest.createdBy?.firstName}{" "}
                  {selectedRequest.createdBy?.lastName}
                </strong>{" "}
                on {new Date(selectedRequest.createdAt).toLocaleString()}
              </div>
              {selectedRequest.approvedBy && (
                <div>
                  Approved by:{" "}
                  <strong className="text-foreground">
                    {selectedRequest.approvedBy.firstName}{" "}
                    {selectedRequest.approvedBy.lastName}
                  </strong>{" "}
                  on{" "}
                  {selectedRequest.approvedAt
                    ? new Date(selectedRequest.approvedAt).toLocaleString()
                    : ""}
                </div>
              )}
              {selectedRequest.rejectedBy && (
                <div>
                  Rejected by:{" "}
                  <strong className="text-foreground">
                    {selectedRequest.rejectedBy.firstName}{" "}
                    {selectedRequest.rejectedBy.lastName}
                  </strong>{" "}
                  on{" "}
                  {selectedRequest.rejectedAt
                    ? new Date(selectedRequest.rejectedAt).toLocaleString()
                    : ""}
                </div>
              )}
            </div>

            {isAdmin && selectedRequest.status === "pending_approval" && (
              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => {
                    setRejectTarget(selectedRequest);
                    setRejectReason("");
                  }}
                  className="px-3.5 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-600 font-bold"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setApproveTarget(selectedRequest);
                    setApproveTxRef("");
                  }}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                >
                  Approve & Post Refund
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Approve Confirmation Modal */}
      <Modal
        isOpen={!!approveTarget}
        onClose={() => setApproveTarget(null)}
        title="Approve Refund Request"
        maxWidth="md"
      >
        {approveTarget && (
          <div className="p-5 space-y-4 text-xs text-left">
            <p className="text-foreground">
              Approve refund of{" "}
              <strong className="text-rose-600">
                {formatRefundAmount(approveTarget.amount, approveTarget.currency)}
              </strong>{" "}
              for booking{" "}
              <strong className="font-mono">
                {approveTarget.booking?.bookingReference ||
                  approveTarget.bookingId}
              </strong>
              ? This will immediately post the refund to the booking ledger.
            </p>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Payout / Bank Transaction Reference (Optional)
              </label>
              <input
                type="text"
                value={approveTxRef}
                onChange={(e) => setApproveTxRef(e.target.value)}
                placeholder="e.g. BANK-TXN-12345"
                className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-secondary hover:bg-secondary/80 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={approveMutation.isPending}
                onClick={() =>
                  approveMutation.mutate({
                    id: approveTarget.id,
                    transactionReference: approveTxRef.trim() || undefined,
                  })
                }
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-60"
              >
                {approveMutation.isPending && (
                  <Loader2 size={14} className="animate-spin" />
                )}
                Confirm Approval
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reject Reason Modal */}
      <Modal
        isOpen={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title="Reject Refund Request"
        maxWidth="md"
      >
        {rejectTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!rejectReason.trim()) {
                toast.error("Rejection reason is required.");
                return;
              }
              rejectMutation.mutate({
                id: rejectTarget.id,
                reason: rejectReason.trim(),
              });
            }}
            className="p-5 space-y-4 text-xs text-left"
          >
            <p className="text-foreground">
              Rejecting this refund request will leave the booking ledger unchanged.
            </p>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Rejection Reason *
              </label>
              <textarea
                required
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain why this refund request is rejected..."
                className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-secondary hover:bg-secondary/80 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rejectMutation.isPending}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-60"
              >
                {rejectMutation.isPending && (
                  <Loader2 size={14} className="animate-spin" />
                )}
                Confirm Rejection
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Direct Booking Viewer Modal */}
      <BookingManager
        isOpen={!!openBooking}
        bookingId={openBooking?.id || null}
        bookingReference={openBooking?.ref}
        onClose={() => setOpenBooking(null)}
      />
    </div>
  );
}
