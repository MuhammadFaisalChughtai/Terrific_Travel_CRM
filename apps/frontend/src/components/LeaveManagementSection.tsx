import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { apiClient } from "../api/client";
import { toast } from "sonner";
import Modal from "./Modal";
import {
  Calendar,
  CalendarPlus,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Users,
  FileText,
  AlertTriangle,
  Trash2,
  HeartPulse,
  Briefcase,
  History,
  Check,
  X,
} from "lucide-react";

interface LeaveBalance {
  agentId: string;
  agentName: string;
  email: string;
  designation?: string | null;
  department?: string | null;
  jobStatus?: string;
  joiningDate: string;
  cycleStart: string;
  cycleEnd: string;
  casual: {
    total: number;
    taken: number;
    approvedTaken: number;
    autoDeducted: number;
    remaining: number;
    pendingDays: number;
  };
  sick: {
    total: number;
    taken: number;
    remaining: number;
    pendingDays: number;
  };
  pendingCount: number;
}

interface LeaveRequestItem {
  id: string;
  agentId: string;
  leaveType: "CASUAL" | "SICK";
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  createdAt: string;
  agent?: {
    id: string;
    name: string;
    email: string;
    designation?: string | null;
    department?: string | null;
    joiningDate?: string | null;
  };
  reviewedBy?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
}

interface LeaveDeductionItem {
  id: string;
  agentId: string;
  leaveType: "CASUAL" | "SICK";
  date: string;
  days: number;
  source: "APPROVED_LEAVE" | "ABSENCE_AUTO_DEDUCTION" | "MANUAL_ADJUSTMENT";
  notes?: string | null;
  createdAt: string;
  agent?: {
    id: string;
    name: string;
    email: string;
    designation?: string | null;
  };
}

function fmtDate(d?: string | null) {
  if (!d) return "—";
  try {
    return format(new Date(d), "dd MMM yyyy");
  } catch {
    return String(d).slice(0, 10);
  }
}

function StatusBadge({ status }: { status: "PENDING" | "APPROVED" | "REJECTED" }) {
  if (status === "APPROVED") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
        <CheckCircle2 size={10} /> Approved
      </span>
    );
  }
  if (status === "REJECTED") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
        <XCircle size={10} /> Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
      <Clock size={10} /> Pending
    </span>
  );
}

function LeaveTypeBadge({ type }: { type: "CASUAL" | "SICK" }) {
  if (type === "SICK") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
        <HeartPulse size={10} /> Sick Leave
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
      <Briefcase size={10} /> Casual Leave
    </span>
  );
}

/**
 * Employee Self-Service Leave Balances, Application Modal & Personal History
 * Embedded inside the "My Attendance" tab. Strictly scoped to the logged-in employee.
 */
export function MyLeavesPanel() {
  const queryClient = useQueryClient();
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);
  const [leaveType, setLeaveType] = useState<"CASUAL" | "SICK">("CASUAL");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [endDate, setEndDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [reason, setReason] = useState("");
  const [historyTab, setHistoryTab] = useState<"requests" | "deductions">("requests");

  const { data: summary, isLoading } = useQuery<{
    balance: LeaveBalance;
    requests: LeaveRequestItem[];
    deductions: LeaveDeductionItem[];
  }>({
    queryKey: ["my-leave-summary"],
    queryFn: async () => {
      const res = await apiClient.get("/leaves/my-summary");
      return res.data?.data;
    },
    refetchInterval: 30000,
  });

  const applyMutation = useMutation({
    mutationFn: async (payload: { leaveType: "CASUAL" | "SICK"; startDate: string; endDate: string; reason: string }) => {
      const res = await apiClient.post("/leaves/apply", payload);
      return res.data;
    },
    onSuccess: (res) => {
      toast.success(res.message || "Leave application submitted for approval!");
      queryClient.invalidateQueries({ queryKey: ["my-leave-summary"] });
      queryClient.invalidateQueries({ queryKey: ["admin-leave-requests"] });
      queryClient.invalidateQueries({ queryKey: ["admin-leave-balances"] });
      setIsApplyModalOpen(false);
      setReason("");
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to submit leave application.");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiClient.delete(`/leaves/my-requests/${id}`);
      return res.data;
    },
    onSuccess: () => {
      toast.success("Pending leave request cancelled.");
      queryClient.invalidateQueries({ queryKey: ["my-leave-summary"] });
      queryClient.invalidateQueries({ queryKey: ["admin-leave-requests"] });
      queryClient.invalidateQueries({ queryKey: ["admin-leave-balances"] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to cancel request.");
    },
  });

  const balance = summary?.balance;
  const requests = summary?.requests || [];
  const deductions = summary?.deductions || [];

  const handleApplySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!startDate || !endDate) {
      toast.error("Please select both start and end dates.");
      return;
    }
    if (!reason.trim()) {
      toast.error("Please enter a reason for your leave.");
      return;
    }
    applyMutation.mutate({ leaveType, startDate, endDate, reason: reason.trim() });
  };

  if (isLoading) {
    return (
      <div className="bg-card border border-border rounded-xl p-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin text-primary" />
        Loading your leave balances...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header + Apply Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card border border-border rounded-xl p-4 shadow-xs">
        <div>
          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Calendar className="w-4 h-4 text-primary" />
            My Leave Balance & Applications
          </h3>
          {balance && (
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Joining Date: <strong className="text-foreground">{fmtDate(balance.joiningDate)}</strong> • Active Leave Cycle:{" "}
              <strong className="text-foreground">
                {fmtDate(balance.cycleStart)} – {fmtDate(balance.cycleEnd)}
              </strong>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => setIsApplyModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm transition-all cursor-pointer"
        >
          <CalendarPlus size={14} />
          Apply for Leave
        </button>
      </div>

      {/* 6 Required Leave Balance Counters (Casual & Sick) */}
      {balance && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Casual Leave Card */}
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Briefcase size={16} />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">Casual Leaves (CL)</h4>
                  <p className="text-[10px] text-muted-foreground">Resets annually on 1 January</p>
                </div>
              </div>
              {balance.casual.autoDeducted > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  {balance.casual.autoDeducted} Auto-Deducted
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-lg bg-secondary/40 border border-border/60 text-center">
                <div className="text-[10px] font-bold uppercase text-muted-foreground">Total Casual</div>
                <div className="text-lg font-black text-foreground mt-0.5">{balance.casual.total}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-amber-500/5 border border-amber-500/20 text-center">
                <div className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">CL Taken</div>
                <div className="text-lg font-black text-amber-600 dark:text-amber-400 mt-0.5">{balance.casual.taken}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-500/5 border border-emerald-500/20 text-center">
                <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">CL Remaining</div>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{balance.casual.remaining}</div>
              </div>
            </div>

            <div className="w-full h-1.5 bg-secondary rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-500 rounded-full transition-all"
                style={{ width: `${Math.min(100, (balance.casual.taken / balance.casual.total) * 100)}%` }}
              />
            </div>
          </div>

          {/* Sick Leave Card */}
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                  <HeartPulse size={16} />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">Sick Leaves (SL)</h4>
                  <p className="text-[10px] text-muted-foreground">Resets annually on 1 January</p>
                </div>
              </div>
              {balance.sick.pendingDays > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 border border-amber-500/20">
                  {balance.sick.pendingDays}d Pending
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-lg bg-secondary/40 border border-border/60 text-center">
                <div className="text-[10px] font-bold uppercase text-muted-foreground">Total Sick</div>
                <div className="text-lg font-black text-foreground mt-0.5">{balance.sick.total}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-rose-500/5 border border-rose-500/20 text-center">
                <div className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400">SL Taken</div>
                <div className="text-lg font-black text-rose-600 dark:text-rose-400 mt-0.5">{balance.sick.taken}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-500/5 border border-emerald-500/20 text-center">
                <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">SL Remaining</div>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{balance.sick.remaining}</div>
              </div>
            </div>

            <div className="w-full h-1.5 bg-secondary rounded-full overflow-hidden">
              <div
                className="h-full bg-rose-500 rounded-full transition-all"
                style={{ width: `${Math.min(100, (balance.sick.taken / balance.sick.total) * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Personal Leave History & Deductions */}
      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-secondary/20">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryTab("requests")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                historyTab === "requests"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              My Leave Requests ({requests.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab("deductions")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                historyTab === "deductions"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Leave Deductions Log ({deductions.length})
            </button>
          </div>
        </div>

        {historyTab === "requests" ? (
          requests.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              No leave applications submitted yet. Click <strong>Apply for Leave</strong> above to submit a request.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border bg-secondary/30 text-[10px] font-bold uppercase text-muted-foreground">
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Dates</th>
                    <th className="py-2.5 px-4">Days</th>
                    <th className="py-2.5 px-4">Reason</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Reviewed By</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {requests.map((req) => (
                    <tr key={req.id} className="hover:bg-secondary/20">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <LeaveTypeBadge type={req.leaveType} />
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap font-medium text-foreground">
                        {fmtDate(req.startDate)}
                        {req.startDate !== req.endDate ? ` → ${fmtDate(req.endDate)}` : ""}
                      </td>
                      <td className="py-2.5 px-4 font-bold text-foreground">{req.totalDays}d</td>
                      <td className="py-2.5 px-4 text-muted-foreground max-w-[260px]">
                        <div className="truncate" title={req.reason}>{req.reason}</div>
                        {req.reviewNotes && (
                          <div className="text-[10px] text-primary mt-0.5 truncate" title={req.reviewNotes}>
                            Note: {req.reviewNotes}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <StatusBadge status={req.status} />
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-muted-foreground">
                        {req.reviewedBy
                          ? `${req.reviewedBy.firstName} ${req.reviewedBy.lastName}`.trim()
                          : "—"}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {req.status === "PENDING" && (
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm("Cancel this pending leave request?")) {
                                cancelMutation.mutate(req.id);
                              }
                            }}
                            disabled={cancelMutation.isPending}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                            title="Cancel pending request"
                          >
                            <Trash2 size={11} /> Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : deductions.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No leave deductions recorded in your history yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-secondary/30 text-[10px] font-bold uppercase text-muted-foreground">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Days</th>
                  <th className="py-2.5 px-4">Source</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {deductions.map((d) => (
                  <tr key={d.id} className="hover:bg-secondary/20">
                    <td className="py-2.5 px-4 font-medium text-foreground whitespace-nowrap">{fmtDate(d.date)}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <LeaveTypeBadge type={d.leaveType} />
                    </td>
                    <td className="py-2.5 px-4 font-bold text-foreground">-{d.days}d</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {d.source === "ABSENCE_AUTO_DEDUCTION" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                          <AlertTriangle size={10} /> Absence Auto-Deduct
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                          <CheckCircle2 size={10} /> Approved Leave
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-muted-foreground">{d.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Apply for Leave Modal */}
      <Modal
        isOpen={isApplyModalOpen}
        onClose={() => setIsApplyModalOpen(false)}
        title="Apply for Leave"
      >
        <form onSubmit={handleApplySubmit} className="space-y-4">
          {balance && (
            <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-secondary/40 border border-border text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Casual Leave Remaining</span>
                <span className="text-sm font-black text-sky-600 dark:text-sky-400">
                  {balance.casual.remaining} / {balance.casual.total} days
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Sick Leave Remaining</span>
                <span className="text-sm font-black text-rose-600 dark:text-rose-400">
                  {balance.sick.remaining} / {balance.sick.total} days
                </span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
              Leave Type *
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setLeaveType("CASUAL")}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                  leaveType === "CASUAL"
                    ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300 ring-2 ring-sky-500/20"
                    : "border-border text-muted-foreground hover:bg-secondary"
                }`}
              >
                <Briefcase size={14} /> Casual Leave (CL)
              </button>
              <button
                type="button"
                onClick={() => setLeaveType("SICK")}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                  leaveType === "SICK"
                    ? "border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300 ring-2 ring-rose-500/20"
                    : "border-border text-muted-foreground hover:bg-secondary"
                }`}
              >
                <HeartPulse size={14} /> Sick Leave (SL)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                Start Date *
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (endDate && e.target.value > endDate) {
                    setEndDate(e.target.value);
                  }
                }}
                className="w-full text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                End Date *
              </label>
              <input
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
              Reason for Leave *
            </label>
            <textarea
              required
              rows={3}
              placeholder="Briefly describe the reason for your leave request..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <button
              type="button"
              onClick={() => setIsApplyModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={applyMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-primary-foreground bg-primary hover:bg-primary/90 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {applyMutation.isPending ? <Loader2 size={13} className="animate-spin" /> : <CalendarPlus size={13} />}
              Submit Application
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/**
 * Organization-Wide Leave Management Panel (Admin & Manager ONLY)
 */
export function OrgLeavesManagementPanel({
  canApproveReject = true,
}: {
  canApproveReject?: boolean;
}) {
  const queryClient = useQueryClient();
  const [subTab, setSubTab] = useState<"requests" | "balances" | "deductions">("requests");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [employeeFilter, setEmployeeFilter] = useState<string>("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");

  const [reviewModal, setReviewModal] = useState<{
    request: LeaveRequestItem;
    action: "APPROVE" | "REJECT";
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");

  const { data: balances = [], isLoading: isLoadingBalances } = useQuery<LeaveBalance[]>({
    queryKey: ["admin-leave-balances"],
    queryFn: async () => {
      const res = await apiClient.get("/leaves/admin/balances");
      return res.data?.data || [];
    },
    refetchInterval: 30000,
  });

  const { data: requests = [], isLoading: isLoadingRequests } = useQuery<LeaveRequestItem[]>({
    queryKey: ["admin-leave-requests"],
    queryFn: async () => {
      const res = await apiClient.get("/leaves/admin/requests");
      return res.data?.data || [];
    },
    refetchInterval: 20000,
  });

  const { data: deductions = [], isLoading: isLoadingDeductions } = useQuery<LeaveDeductionItem[]>({
    queryKey: ["admin-leave-deductions"],
    queryFn: async () => {
      const res = await apiClient.get("/leaves/admin/deductions");
      return res.data?.data || [];
    },
    refetchInterval: 30000,
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ id, action, notes }: { id: string; action: "APPROVE" | "REJECT"; notes: string }) => {
      const endpoint = action === "APPROVE" ? `/leaves/${id}/approve` : `/leaves/${id}/reject`;
      const res = await apiClient.patch(endpoint, { reviewNotes: notes });
      return res.data;
    },
    onSuccess: (res) => {
      toast.success(res.message || "Leave request updated!");
      queryClient.invalidateQueries({ queryKey: ["admin-leave-requests"] });
      queryClient.invalidateQueries({ queryKey: ["admin-leave-balances"] });
      queryClient.invalidateQueries({ queryKey: ["admin-leave-deductions"] });
      queryClient.invalidateQueries({ queryKey: ["my-leave-summary"] });
      queryClient.invalidateQueries({ queryKey: ["admin-attendance"] });
      setReviewModal(null);
      setReviewNotes("");
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || "Failed to update leave request.");
    },
  });

  const pendingCount = useMemo(() => requests.filter((r) => r.status === "PENDING").length, [requests]);
  const approvedCount = useMemo(() => requests.filter((r) => r.status === "APPROVED").length, [requests]);
  const autoDeductedTotal = useMemo(
    () => balances.reduce((sum, b) => sum + (b.casual.autoDeducted || 0), 0),
    [balances]
  );

  const filteredRequests = useMemo(() => {
    return requests.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (employeeFilter !== "ALL" && r.agentId !== employeeFilter) return false;
      if (typeFilter !== "ALL" && r.leaveType !== typeFilter) return false;
      return true;
    });
  }, [requests, statusFilter, employeeFilter, typeFilter]);

  const filteredDeductions = useMemo(() => {
    return deductions.filter((d) => {
      if (employeeFilter !== "ALL" && d.agentId !== employeeFilter) return false;
      if (typeFilter !== "ALL" && d.leaveType !== typeFilter) return false;
      return true;
    });
  }, [deductions, employeeFilter, typeFilter]);

  return (
    <div className="space-y-4">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-card border border-border rounded-xl p-4 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1.5">
            <Users size={12} className="text-primary" /> Active Staff Tracked
          </div>
          <div className="text-2xl font-black text-foreground mt-1">{balances.length}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">12 CL + 12 SL allocated/yr</div>
        </div>

        <div className="bg-card border border-amber-500/30 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
            <Clock size={12} /> Pending Requests
          </div>
          <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">{pendingCount}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">Awaiting Admin / Manager review</div>
        </div>

        <div className="bg-card border border-emerald-500/30 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 size={12} /> Approved Leaves
          </div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{approvedCount}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">Auto-synced to Attendance</div>
        </div>

        <div className="bg-card border border-rose-500/30 rounded-xl p-4 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
            <AlertTriangle size={12} /> Absence Auto-Deductions
          </div>
          <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1">{autoDeductedTotal}d</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">Casual leaves deducted for absences</div>
        </div>
      </div>

      {/* Sub-navigation + Filters */}
      <div className="bg-card border border-border rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab("requests")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === "requests" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
            }`}
          >
            <FileText size={13} />
            Leave Requests
            {pendingCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-amber-500 text-white">
                {pendingCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("balances")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === "balances" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
            }`}
          >
            <Users size={13} />
            Employee Leave Balances
          </button>
          <button
            type="button"
            onClick={() => setSubTab("deductions")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === "deductions" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
            }`}
          >
            <History size={13} />
            Deductions &amp; History
          </button>
        </div>

        {subTab !== "balances" && (
          <div className="flex flex-wrap items-center gap-2">
            {subTab === "requests" && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs py-1.5 px-2.5 bg-background border border-border rounded-lg text-foreground"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
              </select>
            )}
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="text-xs py-1.5 px-2.5 bg-background border border-border rounded-lg text-foreground"
            >
              <option value="ALL">All Types</option>
              <option value="CASUAL">Casual Leave (CL)</option>
              <option value="SICK">Sick Leave (SL)</option>
            </select>
            <select
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              className="text-xs py-1.5 px-2.5 bg-background border border-border rounded-lg text-foreground"
            >
              <option value="ALL">All Employees</option>
              {balances.map((b) => (
                <option key={b.agentId} value={b.agentId}>
                  {b.agentName}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Tab 1: Leave Requests Approval Queue */}
      {subTab === "requests" && (
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          {isLoadingRequests ? (
            <div className="p-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-primary" /> Loading leave applications...
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              No leave applications match the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border bg-secondary/30 text-[10px] font-bold uppercase text-muted-foreground">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Leave Dates</th>
                    <th className="py-3 px-4">Days</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {filteredRequests.map((req) => (
                    <tr key={req.id} className="hover:bg-secondary/20">
                      <td className="py-3 px-4">
                        <div className="font-bold text-foreground">{req.agent?.name || "Employee"}</div>
                        <div className="text-[10px] text-muted-foreground">{req.agent?.designation || req.agent?.email}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <LeaveTypeBadge type={req.leaveType} />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-medium text-foreground">
                        {fmtDate(req.startDate)}
                        {req.startDate !== req.endDate ? ` → ${fmtDate(req.endDate)}` : ""}
                      </td>
                      <td className="py-3 px-4 font-bold text-foreground">{req.totalDays}d</td>
                      <td className="py-3 px-4 text-muted-foreground max-w-[260px]">
                        <div className="truncate" title={req.reason}>{req.reason}</div>
                        {req.reviewNotes && (
                          <div className="text-[10px] text-primary mt-0.5 truncate" title={req.reviewNotes}>
                            Review Note: {req.reviewNotes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusBadge status={req.status} />
                        {req.reviewedBy && (
                          <div className="text-[9.5px] text-muted-foreground mt-0.5">
                            by {req.reviewedBy.firstName} {req.reviewedBy.lastName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {req.status === "PENDING" ? (
                          canApproveReject ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewNotes("");
                                  setReviewModal({ request: req, action: "APPROVE" });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                              >
                                <Check size={12} /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewNotes("");
                                  setReviewModal({ request: req, action: "REJECT" });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                              >
                                <X size={12} /> Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] text-muted-foreground italic">View Only</span>
                          )
                        ) : (
                          <span className="text-[10px] text-muted-foreground italic">Processed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: All Employee Leave Balances */}
      {subTab === "balances" && (
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          {isLoadingBalances ? (
            <div className="p-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-primary" /> Loading employee leave balances...
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border bg-secondary/30 text-[10px] font-bold uppercase text-muted-foreground">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Joining Date</th>
                    <th className="py-3 px-4">Active Leave Cycle</th>
                    <th className="py-3 px-4 text-center">CL Total</th>
                    <th className="py-3 px-4 text-center">CL Taken</th>
                    <th className="py-3 px-4 text-center">CL Remaining</th>
                    <th className="py-3 px-4 text-center">SL Total</th>
                    <th className="py-3 px-4 text-center">SL Taken</th>
                    <th className="py-3 px-4 text-center">SL Remaining</th>
                    <th className="py-3 px-4 text-center">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {balances.map((b) => (
                    <tr key={b.agentId} className="hover:bg-secondary/20">
                      <td className="py-3 px-4">
                        <div className="font-bold text-foreground">{b.agentName}</div>
                        <div className="text-[10px] text-muted-foreground">{b.designation || b.email}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-medium text-foreground">{fmtDate(b.joiningDate)}</td>
                      <td className="py-3 px-4 whitespace-nowrap text-[11px] text-muted-foreground">
                        {fmtDate(b.cycleStart)} – {fmtDate(b.cycleEnd)}
                      </td>
                      <td className="py-3 px-4 text-center font-bold">{b.casual.total}</td>
                      <td className="py-3 px-4 text-center font-bold text-amber-600 dark:text-amber-400">
                        {b.casual.taken}
                        {b.casual.autoDeducted > 0 && (
                          <div className="text-[9px] font-normal text-muted-foreground">
                            ({b.casual.autoDeducted} auto)
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-black text-emerald-600 dark:text-emerald-400">
                        {b.casual.remaining}
                      </td>
                      <td className="py-3 px-4 text-center font-bold">{b.sick.total}</td>
                      <td className="py-3 px-4 text-center font-bold text-rose-600 dark:text-rose-400">
                        {b.sick.taken}
                      </td>
                      <td className="py-3 px-4 text-center font-black text-emerald-600 dark:text-emerald-400">
                        {b.sick.remaining}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {b.pendingCount > 0 ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600">
                            {b.pendingCount}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: All Deductions & History */}
      {subTab === "deductions" && (
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          {isLoadingDeductions ? (
            <div className="p-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-primary" /> Loading leave deduction history...
            </div>
          ) : filteredDeductions.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              No leave deductions recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border bg-secondary/30 text-[10px] font-bold uppercase text-muted-foreground">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Deducted</th>
                    <th className="py-3 px-4">Source</th>
                    <th className="py-3 px-4">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {filteredDeductions.map((d) => (
                    <tr key={d.id} className="hover:bg-secondary/20">
                      <td className="py-3 px-4 font-medium text-foreground whitespace-nowrap">{fmtDate(d.date)}</td>
                      <td className="py-3 px-4 font-bold text-foreground">{d.agent?.name || "Employee"}</td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <LeaveTypeBadge type={d.leaveType} />
                      </td>
                      <td className="py-3 px-4 font-bold text-rose-600 dark:text-rose-400">-{d.days}d</td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {d.source === "ABSENCE_AUTO_DEDUCTION" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                            <AlertTriangle size={10} /> Absence Auto-Deduct
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                            <CheckCircle2 size={10} /> Approved Leave
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-muted-foreground">{d.notes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Approve / Reject Confirmation Modal */}
      <Modal
        isOpen={!!reviewModal}
        onClose={() => setReviewModal(null)}
        title={reviewModal?.action === "APPROVE" ? "Approve Leave Application" : "Reject Leave Application"}
      >
        {reviewModal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reviewMutation.mutate({
                id: reviewModal.request.id,
                action: reviewModal.action,
                notes: reviewNotes,
              });
            }}
            className="space-y-4"
          >
            <div className="p-3 rounded-xl bg-secondary/40 border border-border text-xs space-y-1">
              <div className="font-bold text-foreground">{reviewModal.request.agent?.name}</div>
              <div className="flex items-center gap-2">
                <LeaveTypeBadge type={reviewModal.request.leaveType} />
                <span className="font-semibold text-foreground">
                  {fmtDate(reviewModal.request.startDate)}
                  {reviewModal.request.startDate !== reviewModal.request.endDate
                    ? ` → ${fmtDate(reviewModal.request.endDate)}`
                    : ""}{" "}
                  ({reviewModal.request.totalDays} day{reviewModal.request.totalDays > 1 ? "s" : ""})
                </span>
              </div>
              <p className="text-muted-foreground pt-1">Reason: {reviewModal.request.reason}</p>
            </div>

            {reviewModal.action === "APPROVE" && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-700 dark:text-emerald-300">
                Approving will automatically mark these dates as <strong>ON LEAVE</strong> in the Attendance Sheet and deduct{" "}
                <strong>{reviewModal.request.totalDays} day(s)</strong> from the employee&apos;s{" "}
                {reviewModal.request.leaveType === "CASUAL" ? "Casual" : "Sick"} Leave balance.
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                Reviewer Note (Optional)
              </label>
              <textarea
                rows={2}
                placeholder={
                  reviewModal.action === "APPROVE"
                    ? "Optional approval note..."
                    : "Optional reason for rejecting..."
                }
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                className="w-full text-xs py-2 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setReviewModal(null)}
                className="px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reviewMutation.isPending}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white rounded-lg cursor-pointer disabled:opacity-50 ${
                  reviewModal.action === "APPROVE"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-rose-600 hover:bg-rose-700"
                }`}
              >
                {reviewMutation.isPending && <Loader2 size={13} className="animate-spin" />}
                {reviewModal.action === "APPROVE" ? "Confirm Approval" : "Confirm Rejection"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
