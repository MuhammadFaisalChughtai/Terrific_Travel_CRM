import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Pagination from '../components/Pagination';
import { apiClient } from '../api/client';
import { formatCurrency } from '@tms/shared-utils';
import { CreditCard, CheckCircle2, XCircle, Clock, FileText, Check, X, RotateCcw, Columns2, Maximize2 } from 'lucide-react';
import { toast } from 'sonner';
import { useNotificationStore } from '../store/notification.store';
import { usePermission } from '../hooks/usePermission';
import RefundRequestsSection from '../components/RefundRequestsSection';
import BookingManager from '../components/BookingManager';

export default function Payments() {
  const { can } = usePermission();
  const canViewPaymentRequests = can(['payments:read', 'payments:approve']);
  const [activeTab, setActiveTab] = useState<'split' | 'requests' | 'refunds' | 'ledger'>(
    canViewPaymentRequests ? 'split' : 'refunds'
  );
  const queryClient = useQueryClient();
  const addNotification = useNotificationStore((state) => state.addNotification);

  const [requestsPage, setRequestsPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [openBooking, setOpenBooking] = useState<{ id: string; ref?: string } | null>(null);
  const limit = 10;

  const { data: requestsResult, isLoading: isLoadingRequests } = useQuery({
    queryKey: ['payment-requests', 'PENDING', requestsPage],
    queryFn: async () => {
      const offset = (requestsPage - 1) * limit;
      const res = await apiClient.get(`/payments/requests?status=PENDING&limit=${limit}&offset=${offset}`);
      return res.data.data;
    },
    enabled: (activeTab === 'split' || activeTab === 'requests') && canViewPaymentRequests,
  });

  const { data: pendingRefundsBadge } = useQuery({
    queryKey: ['refund-requests', 'pending_approval', 'tab-badge'],
    queryFn: async () => {
      const res = await apiClient.get('/refund-requests?status=pending_approval&limit=1');
      return res.data.data;
    },
  });

  const { data: paymentsResult, isLoading: isLoadingPayments } = useQuery({
    queryKey: ['payments-list', ledgerPage],
    queryFn: async () => {
      const offset = (ledgerPage - 1) * limit;
      const res = await apiClient.get(`/payments?limit=${limit}&offset=${offset}`);
      return res.data.data;
    },
    enabled: activeTab === 'ledger',
  });

  const approveMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiClient.post(`/payments/requests/${id}/approve`);
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['payment-requests'] });
      queryClient.invalidateQueries({ queryKey: ['payments-list'] });
      toast.success('Payment request approved and transaction recorded!');
      const req = requests?.find((r: any) => r.id === id);
      const ref = req?.booking?.bookingReference || req?.bookingId?.substring(0, 8) || "Booking";
      addNotification('Payment Approved', `Payment request for ${ref} has been successfully approved and recorded.`);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Failed to approve request.');
    }
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string, reason: string }) => {
      return apiClient.post(`/payments/requests/${id}/reject`, { reason });
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['payment-requests'] });
      toast.success('Payment request rejected.');
      const req = requests?.find((r: any) => r.id === id);
      const ref = req?.booking?.bookingReference || req?.bookingId?.substring(0, 8) || "Booking";
      addNotification('Payment Rejected', `Payment request for ${ref} was rejected.`);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Failed to reject request.');
    }
  });

  const handleApprove = (id: string) => {
    if (window.confirm("Are you sure you want to approve this request? It will record the transaction and update balances.")) {
      approveMutation.mutate(id);
    }
  };

  const handleReject = (id: string) => {
    const reason = window.prompt("Enter rejection reason:");
    if (reason !== null) {
      rejectMutation.mutate({ id, reason });
    }
  };

  const requests = requestsResult?.items || [];
  const totalRequests = requestsResult?.total || 0;

  const payments = paymentsResult?.items || [];
  const totalPayments = paymentsResult?.total || 0;

  const renderPaymentRequestsContent = () => (
    <div>
      {isLoadingRequests ? (
        <div className="text-center py-8 text-muted-foreground">Loading pending requests...</div>
      ) : requests.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-border rounded-xl">
          <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
          <p className="font-semibold text-foreground">All caught up!</p>
          <p className="text-xs text-muted-foreground">No pending payment requests to review.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground uppercase font-semibold">
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Submitted By</th>
                <th className="py-3 px-3">Booking Ref</th>
                <th className="py-3 px-3">Amount</th>
                <th className="py-3 px-3">Credit Charges</th>
                <th className="py-3 px-3">Method</th>
                <th className="py-3 px-3">Date Submitted</th>
                <th className="py-3 px-3">Receipt</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {requests.map((req: any) => (
                <tr key={req.id} className="hover:bg-secondary/25 transition-colors">
                  <td className="py-3 px-3">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                      Payment
                    </span>
                  </td>
                  <td className="py-3 px-3 font-semibold text-xs whitespace-nowrap">
                    {req.createdBy?.firstName} {req.createdBy?.lastName}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-primary whitespace-nowrap">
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
                        {req.booking?.bookingReference || req.bookingId.substring(0, 8)}
                      </button>
                    ) : (
                      <span>{req.booking?.bookingReference || "—"}</span>
                    )}
                  </td>
                  <td className="py-3 px-3 font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {formatCurrency(req.amount)}
                  </td>
                  <td className="py-3 px-3 font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                    {req.cardPaymentCharges ? formatCurrency(req.cardPaymentCharges) : "-"}
                  </td>
                  <td className="py-3 px-3 text-xs font-semibold whitespace-nowrap">{req.paymentMethod}</td>
                  <td className="py-3 px-3 text-xs text-muted-foreground whitespace-nowrap">
                    {new Date(req.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {req.receiptUrl ? (
                      <a href={req.receiptUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                        <FileText size={14} /> View
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground italic">None</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                    {can("payments:approve") ? (
                      <>
                        <button
                          onClick={() => handleApprove(req.id)}
                          disabled={approveMutation.isPending || rejectMutation.isPending}
                          className="p-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 rounded-md transition-colors"
                          title="Approve"
                        >
                          <Check size={16} />
                        </button>
                        <button
                          onClick={() => handleReject(req.id)}
                          disabled={approveMutation.isPending || rejectMutation.isPending}
                          className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-600 rounded-md transition-colors"
                          title="Reject"
                        >
                          <X size={16} />
                        </button>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground italic">Read-only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        currentPage={requestsPage}
        totalItems={totalRequests}
        itemsPerPage={limit}
        onPageChange={setRequestsPage}
        itemName="pending requests"
      />
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Top Header & View Switcher */}
      <div className="p-5 bg-card border border-border rounded-2xl shadow-sm flex items-center justify-between flex-wrap gap-3">
        <h3 className="text-base font-bold flex items-center gap-2">
          <CreditCard size={20} className="text-primary" />
          Refund &amp; Payment Requests
        </h3>
        
        <div className="flex flex-wrap bg-secondary/20 p-1 rounded-lg gap-0.5">
          {canViewPaymentRequests && (
            <button
              onClick={() => setActiveTab('split')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors flex items-center gap-1.5 ${activeTab === 'split' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
            >
              <Columns2 size={13} />
              Split View
            </button>
          )}
          {canViewPaymentRequests && (
            <button 
              onClick={() => setActiveTab('requests')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors ${activeTab === 'requests' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
            >
              Payment Requests {totalRequests > 0 && <span className="ml-1 bg-primary text-primary-foreground px-1.5 py-0.5 rounded-full text-[9px]">{totalRequests}</span>}
            </button>
          )}
          <button 
            onClick={() => setActiveTab('refunds')}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors ${activeTab === 'refunds' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            Refund Requests {(pendingRefundsBadge?.total || 0) > 0 && <span className="ml-1 bg-rose-600 text-white px-1.5 py-0.5 rounded-full text-[9px]">{pendingRefundsBadge.total}</span>}
          </button>
          {canViewPaymentRequests && (
            <button 
              onClick={() => setActiveTab('ledger')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors ${activeTab === 'ledger' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
            >
              Global Ledger
            </button>
          )}
        </div>
      </div>

      {/* Split Screen View: Payment Requests (Left) + Refund Requests (Right) */}
      {activeTab === 'split' && canViewPaymentRequests && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          {/* Left Panel: Payment Requests */}
          <div className="p-5 bg-card border border-border rounded-2xl shadow-sm space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-border/70">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <CreditCard size={16} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                    Payment Requests
                    {totalRequests > 0 && (
                      <span className="bg-primary text-primary-foreground px-2 py-0.5 rounded-full text-[10px] font-black">
                        {totalRequests}
                      </span>
                    )}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">Pending client payment submissions</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('requests')}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
                title="Expand Payment Requests full width"
              >
                <Maximize2 size={14} />
              </button>
            </div>
            {renderPaymentRequestsContent()}
          </div>

          {/* Right Panel: Refund Requests */}
          <div className="p-5 bg-card border border-rose-500/20 rounded-2xl shadow-sm space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-border/70">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400">
                  <RotateCcw size={16} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                    Refund Requests
                    {(pendingRefundsBadge?.total || 0) > 0 && (
                      <span className="bg-rose-600 text-white px-2 py-0.5 rounded-full text-[10px] font-black">
                        {pendingRefundsBadge.total}
                      </span>
                    )}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">Client refund requests &amp; approvals</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('refunds')}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
                title="Expand Refund Requests full width"
              >
                <Maximize2 size={14} />
              </button>
            </div>
            <RefundRequestsSection />
          </div>
        </div>
      )}

      {activeTab === 'requests' && (
        <div className="p-6 bg-card border border-border rounded-2xl shadow-sm">
          {renderPaymentRequestsContent()}
        </div>
      )}

      {activeTab === 'refunds' && (
        <div className="p-6 bg-card border border-border rounded-2xl shadow-sm">
          <RefundRequestsSection />
        </div>
      )}

      {activeTab === 'ledger' && (
        <div className="p-6 bg-card border border-border rounded-2xl shadow-sm">
          {isLoadingPayments ? (
            <div className="text-center py-8 text-muted-foreground">Loading payments ledger...</div>
          ) : payments.length === 0 ? (
             <div className="text-center py-12 text-muted-foreground">No transactions found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground uppercase font-semibold">
                    <th className="py-3 px-4">Transaction ID</th>
                    <th className="py-3 px-4">Booking ID</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Gateway</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {payments.map((payment: any) => {
                    const statusIcon = 
                      payment.status === 'SUCCESS' ? <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" /> :
                      payment.status === 'PENDING' ? <Clock size={14} className="text-amber-600 dark:text-amber-400" /> :
                      <XCircle size={14} className="text-destructive" />;

                    const statusColor = 
                      payment.status === 'SUCCESS' ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10' :
                      payment.status === 'PENDING' ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10' :
                      'text-destructive bg-destructive/10';

                    return (
                      <tr key={payment.id} className="hover:bg-secondary/25 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-bold text-xs truncate max-w-[150px]">{payment.transactionId || 'N/A'}</td>
                        <td className="py-3.5 px-4 font-mono text-xs">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenBooking({
                                id: payment.bookingId,
                                ref: payment.booking?.bookingReference,
                              })
                            }
                            className="font-mono font-semibold text-primary hover:underline cursor-pointer"
                            title="Open Booking Details"
                          >
                            {payment.booking?.bookingReference || payment.bookingId.substring(0, 8).toUpperCase()}
                          </button>
                        </td>
                        <td className="py-3.5 px-4 font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(payment.amount)}</td>
                        <td className="py-3.5 px-4 text-xs font-semibold">{payment.provider}</td>
                        <td className="py-3.5 px-4">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border border-transparent ${statusColor}`}>
                            {statusIcon}
                            {payment.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-muted-foreground">
                          {new Date(payment.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            currentPage={ledgerPage}
            totalItems={totalPayments}
            itemsPerPage={limit}
            onPageChange={setLedgerPage}
            itemName="transactions"
          />
        </div>
      )}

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
