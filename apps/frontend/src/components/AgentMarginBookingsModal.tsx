import React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { useAuthStore } from "../store/auth.store";
import { formatCurrency, formatDate } from "@tms/shared-utils";
import { X, Loader2, FileText, CheckCircle, XCircle, Search, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

interface Props {
  margin: any;
  onClose: () => void;
}

export default function AgentMarginBookingsModal({ margin, onClose }: Props) {
  const user = useAuthStore((state) => state.user);
  const isAdmin = user?.roles.includes("SUPER_ADMIN") || user?.roles.includes("ADMIN");
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = React.useState("");
  const [payingBookingId, setPayingBookingId] = React.useState<string | null>(null);

  const { data: bookings, isLoading, refetch } = useQuery({
    queryKey: ["agent-margin-bookings", margin.id],
    queryFn: async () => {
      const res = await apiClient.get(`/agent-margins/${margin.id}/bookings`);
      return res.data.data as any[];
    },
  });

  const handlePayAdditionalMargin = async (b: any) => {
    if (!window.confirm(`Are you sure you want to record payout of this additional agent margin of ${formatCurrency(b.additionalMargin)}? This will record an AGENT PAYOUT transaction and update the agent ledger.`)) {
      return;
    }
    setPayingBookingId(b.id);
    try {
      await apiClient.post(`/bookings/${b.id}/refund-surplus/pay-margin`, {
        amount: b.additionalMargin,
        notes: `Additional Agent Margin Payout for Refund Surplus: ${formatCurrency(b.additionalMargin)}`,
      });
      toast.success("Additional agent margin paid successfully!");
      queryClient.invalidateQueries({ queryKey: ["agent-margin-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
      queryClient.invalidateQueries({ queryKey: ["booking"] });
      refetch();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to pay additional agent margin");
    } finally {
      setPayingBookingId(null);
    }
  };

  const toggleVoidMutation = useMutation({
    mutationFn: async (bookingId: string) => {
      return apiClient.patch(`/agent-margins/bookings/${bookingId}/toggle-void`);
    },
    onSuccess: () => {
      toast.success("Booking qualification updated");
      queryClient.invalidateQueries({ queryKey: ["agent-margin-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to update booking status");
    }
  });

  const unvoidAllMutation = useMutation({
    mutationFn: async () => {
      return apiClient.post(`/agent-margins/${margin.id}/unvoid-all`);
    },
    onSuccess: () => {
      toast.success("All bookings unvoided and margin recalculated successfully");
      queryClient.invalidateQueries({ queryKey: ["agent-margin-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to unvoid all bookings");
    }
  });

  const voidAllMutation = useMutation({
    mutationFn: async () => {
      return apiClient.post(`/agent-margins/${margin.id}/void-all`);
    },
    onSuccess: () => {
      toast.success("All bookings in this period voided successfully");
      queryClient.invalidateQueries({ queryKey: ["agent-margin-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["agent-margins"] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to void all bookings");
    }
  });

  const qualifyingProfit = React.useMemo(() => {
    if (!bookings) return 0;
    return bookings
      .filter((b: any) => !b.agentMarginVoided)
      .reduce((sum: number, b: any) => sum + b.profit, 0);
  }, [bookings]);

  const tokens = React.useMemo(() => {
    if (!searchQuery.trim()) return [];
    return searchQuery
      .toLowerCase()
      .split(/[\s,\n\r\t]+/)
      .map((t) => t.trim())
      .filter(Boolean);
  }, [searchQuery]);

  const filteredBookings = React.useMemo(() => {
    if (!bookings) return [];
    if (tokens.length === 0) return bookings;
    return bookings.filter((b: any) => {
      const ref = (b.bookingReference || "").toLowerCase();
      const customer = (b.customerName || "").toLowerCase();
      return tokens.some((token) => ref.includes(token) || customer.includes(token));
    });
  }, [bookings, tokens]);

  const voidedCount = React.useMemo(() => {
    if (!bookings) return 0;
    return bookings.filter((b: any) => b.agentMarginVoided).length;
  }, [bookings]);

  const totalAdditionalMargin = React.useMemo(() => {
    if (!bookings) return 0;
    return bookings
      .filter((b: any) => !b.agentMarginVoided)
      .reduce((sum: number, b: any) => sum + (b.additionalMargin || 0), 0);
  }, [bookings]);

  return (
    <div className="margin__custom fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-card w-full max-w-5xl rounded-xl shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Margin Bookings
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              Details of eligible bookings included in this calculation. You can unvoid or exclude bookings if needed.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-muted-foreground hover:bg-muted rounded-full transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="h-8 w-8 animate-spin mb-4" />
              Loading bookings...
            </div>
          ) : !bookings || bookings.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground bg-muted/30 rounded-lg border border-border border-dashed">
              No eligible bookings found for this margin record.
            </div>
          ) : (
            <>
              <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-1 max-w-md">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <input
                      type="text"
                      placeholder="Search ref or paste multiple refs..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full bg-background border border-input rounded-xl pl-9 pr-8 py-2 text-xs focus:ring-2 focus:ring-ring"
                    />
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {tokens.length > 0 && (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20 shrink-0">
                      {filteredBookings.length} matched
                    </span>
                  )}
                  <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 shrink-0">
                    Total Profit: {formatCurrency(filteredBookings.reduce((sum: number, b: any) => sum + (!b.agentMarginVoided ? b.profit : 0), 0))}
                  </span>
                  {totalAdditionalMargin > 0 && (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                      Total Addl Margin: +{formatCurrency(totalAdditionalMargin)}
                    </span>
                  )}
                </div>

                {isAdmin && margin?.status !== 'PAID' && (
                  <div className="flex items-center gap-2 shrink-0">
                    {voidedCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm("Are you sure you want to unvoid all bookings for this margin? All bookings will qualify and margin will be recalculated.")) {
                            unvoidAllMutation.mutate();
                          }
                        }}
                        disabled={unvoidAllMutation.isPending}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
                      >
                        {unvoidAllMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle className="h-3.5 w-3.5" />
                        )}
                        <span>Unvoid All Bookings ({voidedCount})</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm("Are you sure you want to void all bookings for this margin?")) {
                            voidAllMutation.mutate();
                          }
                        }}
                        disabled={voidAllMutation.isPending}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
                      >
                        {voidAllMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>Void All Bookings</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {filteredBookings.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground bg-muted/20 rounded-lg border border-border">
                  No bookings matching your search query were found.
                </div>
              ) : (
                <div className="overflow-auto max-h-[55vh] rounded-lg border border-border relative">
                  <table className="w-full text-sm text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border">
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-left">Booking Ref</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-left">Customer</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-left">Booking Date</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-right">Total Cost</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-right">Customer Paid</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-right">Vendor Cost</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-violet-500 text-right">Vendor Refund</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-red-500 text-right">Refund</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-amber-500 text-right">Card Charges</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-right">Net Profit</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-blue-600 dark:text-blue-400 text-right">Additional Margin</th>
                        <th className="sticky top-0 bg-muted/95 px-4 py-3 z-10 font-semibold text-muted-foreground text-center">Status / Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredBookings.map((b: any) => {
                        const canToggle = margin?.status !== 'PAID' && isAdmin;
                        return (
                          <tr
                            key={b.id}
                            className={`hover:bg-muted/30 transition-colors ${b.agentMarginVoided ? 'opacity-70 bg-red-500/5' : ''}`}
                          >
                            <td className="px-4 py-3 font-medium text-primary">
                              <div className="flex items-center gap-1.5">
                                {b.isIncrementalAdjustment && (
                                  <span 
                                    className="text-[9px] uppercase font-bold text-blue-700 bg-blue-100 dark:bg-blue-900/40 dark:text-blue-300 px-1 py-0.5 rounded-sm whitespace-nowrap"
                                    title="Original margin paid. Includes incremental price adjustments (upgrade/downgrade) or refund surplus."
                                  >
                                    ADJ ({b.profit >= 0 ? `+£${b.profit}` : `-£${Math.abs(b.profit)}`})
                                  </span>
                                )}
                                <span>{b.bookingReference}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3">{b.customerName}</td>
                            <td className="px-4 py-3">{formatDate(b.createdAt)}</td>
                            <td className="px-4 py-3 text-right">
                              {formatCurrency(b.totalPrice)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {formatCurrency(b.paidAmount)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {formatCurrency(b.vendorCost)}
                            </td>
                            <td className="px-4 py-3 text-right text-violet-500 font-medium">
                              {b.vendorRefund > 0 ? `+${formatCurrency(b.vendorRefund)}` : '—'}
                            </td>
                            <td className="px-4 py-3 text-right text-red-500 font-medium">
                              {b.refundAmount > 0 ? `-${formatCurrency(b.refundAmount)}` : '—'}
                            </td>
                            <td className="px-4 py-3 text-right text-amber-500 font-medium">
                              {b.cardPaymentCharges > 0 ? `-${formatCurrency(b.cardPaymentCharges)}` : '—'}
                            </td>
                            <td className={`px-4 py-3 text-right font-medium ${b.agentMarginVoided ? 'text-muted-foreground line-through' : b.profit < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                              {b.hasPostPayoutRefundLoss && b.profit < 0 ? (
                                <div className="flex flex-col items-end gap-0.5">
                                  <span className="text-[10px] uppercase font-bold text-rose-600 dark:text-rose-400 tracking-wide">
                                    Refund Profit Deduction
                                  </span>
                                  <span className="text-sm font-bold text-rose-600 dark:text-rose-400">
                                    -{formatCurrency(Math.abs(b.profit))}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                                    Post-Payout Refund (Paid: {formatCurrency(b.originalPaidMargin || 0)})
                                  </span>
                                </div>
                              ) : b.hasRefundSurplus || b.isIncrementalAdjustment ? (
                                <div className="flex flex-col items-end gap-0.5">
                                  <span className="text-[10px] uppercase font-bold text-emerald-600 dark:text-emerald-400 tracking-wide">
                                    Additional Profit
                                  </span>
                                  <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                                    +{formatCurrency(b.profit)}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                                    {b.hasRefundSurplus ? "Retained Refund Surplus" : "Net Adjustment"}
                                  </span>
                                </div>
                              ) : (
                                <div>
                                  <div>{formatCurrency(b.profit)}</div>
                                  {b.additionalProfit > 0 && (
                                    <div className="text-[10px] text-emerald-600 font-bold whitespace-nowrap mt-0.5">+Add: {formatCurrency(b.additionalProfit)}</div>
                                  )}
                                  {b.reducedProfit > 0 && (
                                    <div className="text-[10px] text-rose-500 font-bold whitespace-nowrap mt-0.5">-Red: {formatCurrency(b.reducedProfit)}</div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {b.additionalMargin > 0 ? (
                                <div className="flex flex-col items-end gap-1">
                                  <span className="text-[10px] uppercase font-bold text-blue-600 dark:text-blue-400 tracking-wide">
                                    Additional Agent Margin
                                  </span>
                                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">
                                    +{formatCurrency(b.additionalMargin)}
                                  </span>
                                  {b.additionalMarginPaid ? (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                                      Paid
                                    </span>
                                  ) : (
                                    <div className="flex flex-col items-end gap-1">
                                      <span className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400 uppercase tracking-wide">
                                        Unpaid
                                      </span>
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          disabled={payingBookingId === b.id}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handlePayAdditionalMargin(b);
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-all cursor-pointer shadow-xs whitespace-nowrap"
                                          title="Record payout for additional agent margin"
                                        >
                                          {payingBookingId === b.id ? (
                                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                          ) : (
                                            <CheckCircle2 size={10} />
                                          )}
                                          <span>Pay Addl Margin</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-xs">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {margin?.status === 'PAID' ? (
                                <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                                  PAID
                                </span>
                              ) : (
                                <button
                                  onClick={() => {
                                    if (!canToggle) return;
                                    const confirmMsg = b.agentMarginVoided
                                      ? `Are you sure you want to unvoid booking ${b.bookingReference} and restore its margin qualification?`
                                      : `Are you sure you want to void booking ${b.bookingReference} from margin calculation?`;
                                    if (window.confirm(confirmMsg)) {
                                      toggleVoidMutation.mutate(b.id);
                                    }
                                  }}
                                  disabled={!canToggle || toggleVoidMutation.isPending}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold transition-all shadow-sm ${
                                    b.agentMarginVoided 
                                      ? 'bg-amber-100 text-amber-800 hover:bg-emerald-600 hover:text-white dark:bg-amber-950/40 dark:text-amber-300' 
                                      : 'bg-emerald-100 text-emerald-700 hover:bg-rose-100 hover:text-rose-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                  } ${!canToggle ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}`}
                                  title={
                                    canToggle 
                                      ? (b.agentMarginVoided ? "Click to Unvoid Booking Margin" : "Click to Void Booking Margin")
                                      : "Admin access only"
                                  }
                                >
                                  {b.agentMarginVoided ? (
                                    <>
                                      <XCircle className="h-3.5 w-3.5 text-red-500" />
                                      <span>Voided (Click to Unvoid)</span>
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle className="h-3.5 w-3.5" />
                                      <span>Qualifies</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-muted/30 border-t border-border font-semibold text-sm">
                      <tr>
                        <td colSpan={9} className="px-4 py-3 text-right">
                          Total Profit (Qualifying):
                        </td>
                        <td className="px-4 py-3 text-right text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(qualifyingProfit)}
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
              
              {margin.status === 'PAID' && (
                <div className="mt-4 p-4 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg flex items-start gap-3 text-emerald-800 dark:text-emerald-300 text-sm">
                  <CheckCircle className="h-5 w-5 shrink-0 mt-0.5 text-emerald-600" />
                  <div>
                    <p className="font-semibold mb-1">Commission Paid ({formatCurrency(margin.marginAmount)})</p>
                    <p>
                      This margin record has been marked as <strong>PAID</strong>. The payout is recorded in the agent ledger.
                    </p>
                  </div>
                </div>
              )}
              
              {margin.status !== 'PAID' && (margin.marginPercentage === 0 || margin.status === 'VOIDED') && (
                <div className="mt-4 p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg flex items-start gap-3 text-amber-800 dark:text-amber-300 text-sm">
                  <XCircle className="h-5 w-5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold mb-1">Margin Voided / No Commission Awarded</p>
                    <p>
                      Your total profit ({formatCurrency(qualifyingProfit)}) for this period is less than the minimum required threshold configured in the margin slabs or all bookings have been voided.
                    </p>
                  </div>
                </div>
              )}
              
              {margin.status !== 'PAID' && margin.marginPercentage > 0 && (
                <div className="mt-4 p-4 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg flex items-start gap-3 text-emerald-800 dark:text-emerald-300 text-sm">
                  <CheckCircle className="h-5 w-5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold mb-1">Margin Applied ({margin.marginPercentage}%)</p>
                    <p>
                      Your total profit ({formatCurrency(qualifyingProfit)}) successfully met the margin slab requirements. You have been awarded {formatCurrency(margin.marginAmount)}.
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
