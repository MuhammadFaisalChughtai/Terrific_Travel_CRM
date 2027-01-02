import React, { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { formatCurrency } from "@tms/shared-utils";
import { useAuthStore } from "../store/auth.store";
import { usePermission } from "../hooks/usePermission";
import Modal from "../components/Modal";
import { toast } from "sonner";
import {
  Target,
  Trophy,
  Award,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Users,
  Trash2,
  MessageSquareWarning,
  ClipboardCheck,
  Sparkles,
  Loader2,
  Calendar,
} from "lucide-react";

type PeriodType = "DAILY" | "WEEKLY" | "MONTHLY";

const EXPLANATION_CATEGORIES = [
  "Low Lead Volume",
  "Price / Fare Competition",
  "Lead Quality / Non-Responsive Clients",
  "Supplier / Fare Availability Issues",
  "Leave / Absence / Shift Change",
  "Follow-up / Conversion Delay",
  "Other",
];

function toYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toYM(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function statusBadge(status: string) {
  switch (status) {
    case "ACHIEVED":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
          <CheckCircle2 size={11} /> Achieved
        </span>
      );
    case "MISSED_PENDING_EXPLANATION":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
          <AlertTriangle size={11} /> Explanation Required
        </span>
      );
    case "MISSED_EXPLAINED":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
          <MessageSquareWarning size={11} /> Explained (Pending Review)
        </span>
      );
    case "REVIEWED":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
          <ClipboardCheck size={11} /> Reviewed
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
          In Progress
        </span>
      );
  }
}

function awardLabel(type: string) {
  switch (type) {
    case "AGENT_OF_DAY":
      return {
        title: "Agent of the Day",
        badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
      };
    case "AGENT_OF_WEEK":
      return {
        title: "Agent of the Week",
        badge: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
      };
    case "AGENT_OF_MONTH":
      return {
        title: "Agent of the Month",
        badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
      };
    default:
      return {
        title: "High Sales Consultant",
        badge: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
      };
  }
}

export default function SalesTargets() {
  const user = useAuthStore((s) => s.user);
  const { can } = usePermission();
  const queryClient = useQueryClient();

  const isAdmin = useMemo(() => {
    return (user?.roles || []).some((r: any) => {
      const raw = typeof r === "string" ? r : r?.name || "";
      return ["ADMIN", "SUPERADMIN", "ADMINISTRATOR", "ROOT"].includes(
        raw.toUpperCase().replace(/[\s_-]+/g, ""),
      );
    });
  }, [user?.roles]);

  const canManageAll = isAdmin || can("targets:manage_all");
  const canManageTeam = canManageAll || can("targets:manage_team");

  const [activeTab, setActiveTab] = useState<
    "targets" | "explanations" | "awards" | "teams"
  >("targets");

  const [periodFilter, setPeriodFilter] = useState<PeriodType | "ALL">("ALL");

  // Assign Target Modal state
  const [isAssignOpen, setIsAssignOpen] = useState(false);
  const [assignLevel, setAssignLevel] = useState<"TEAM" | "AGENT">(
    canManageAll ? "TEAM" : "AGENT",
  );
  const [assignPeriodType, setAssignPeriodType] = useState<PeriodType>("MONTHLY");
  const [assignPeriodDate, setAssignPeriodDate] = useState<string>(() => toYMD(new Date()));
  const [assignPeriodMonth, setAssignPeriodMonth] = useState<string>(() => toYM(new Date()));
  const [assignManagerId, setAssignManagerId] = useState<string>("");
  const [assignAgentId, setAssignAgentId] = useState<string>("");
  const [assignTargetBookings, setAssignTargetBookings] = useState<string>("10");
  const [assignTargetProfit, setAssignTargetProfit] = useState<string>("");
  const [assignNotes, setAssignNotes] = useState<string>("");

  // Submit Explanation Modal state
  const [explainTarget, setExplainTarget] = useState<any | null>(null);
  const [explainCategory, setExplainCategory] = useState<string>(EXPLANATION_CATEGORIES[0]);
  const [explainText, setExplainText] = useState<string>("");
  const [explainActionPlan, setExplainActionPlan] = useState<string>("");

  // Manager/Admin Review Modal state
  const [reviewTarget, setReviewTarget] = useState<any | null>(null);
  const [reviewNote, setReviewNote] = useState<string>("");

  // Evaluate Awards Modal state
  const [evalPeriodType, setEvalPeriodType] = useState<PeriodType>("DAILY");
  const [evalDate, setEvalDate] = useState<string>(() => {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    return toYMD(y);
  });
  const [evalMonth, setEvalMonth] = useState<string>(() => toYM(new Date()));

  const { data: teamsData } = useQuery({
    queryKey: ["sales-targets", "teams"],
    queryFn: async () => {
      const res = await apiClient.get("/sales-targets/teams");
      return res.data.data;
    },
  });

  const { data: targets = [], isLoading: loadingTargets } = useQuery<any[]>({
    queryKey: ["sales-targets", "list", periodFilter],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (periodFilter !== "ALL") params.set("periodType", periodFilter);
      const res = await apiClient.get(`/sales-targets?${params.toString()}`);
      return res.data.data || [];
    },
  });

  const { data: awards = [], isLoading: loadingAwards } = useQuery<any[]>({
    queryKey: ["sales-targets", "awards"],
    queryFn: async () => {
      const res = await apiClient.get("/sales-targets/awards");
      return res.data.data || [];
    },
  });

  const assignMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await apiClient.post("/sales-targets", payload);
      return res.data.data;
    },
    onSuccess: () => {
      toast.success("Sales target saved successfully!");
      setIsAssignOpen(false);
      setAssignNotes("");
      queryClient.invalidateQueries({ queryKey: ["sales-targets"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to save sales target.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/sales-targets/${id}`);
    },
    onSuccess: () => {
      toast.success("Target deleted.");
      queryClient.invalidateQueries({ queryKey: ["sales-targets"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to delete target.");
    },
  });

  const explainMutation = useMutation({
    mutationFn: async ({ id, category, explanationText, actionPlan }: any) => {
      const res = await apiClient.post(`/sales-targets/${id}/explanation`, {
        category,
        explanationText,
        actionPlan,
      });
      return res.data.data;
    },
    onSuccess: () => {
      toast.success("Missed-target explanation submitted for review.");
      setExplainTarget(null);
      setExplainText("");
      setExplainActionPlan("");
      queryClient.invalidateQueries({ queryKey: ["sales-targets"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to submit explanation.");
    },
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ id, reviewNote }: any) => {
      const res = await apiClient.patch(`/sales-targets/${id}/review`, { reviewNote });
      return res.data.data;
    },
    onSuccess: () => {
      toast.success("Explanation marked as reviewed.");
      setReviewTarget(null);
      setReviewNote("");
      queryClient.invalidateQueries({ queryKey: ["sales-targets"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to review explanation.");
    },
  });

  const assignTeamMemberMutation = useMutation({
    mutationFn: async ({ agentId, managerId }: { agentId: string; managerId: string | null }) => {
      const res = await apiClient.patch("/sales-targets/teams/assign", {
        agentId,
        managerId,
      });
      return res.data.data;
    },
    onSuccess: () => {
      toast.success("Team assignment updated!");
      queryClient.invalidateQueries({ queryKey: ["sales-targets", "teams"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to assign team member.");
    },
  });

  const evaluateAwardsMutation = useMutation({
    mutationFn: async ({ periodType, periodKey }: { periodType: PeriodType; periodKey: string }) => {
      const res = await apiClient.post("/sales-targets/awards/evaluate", {
        periodType,
        periodKey,
      });
      return res.data.data;
    },
    onSuccess: (data) => {
      const count = data?.issuedAwards?.length || 0;
      toast.success(
        count > 0
          ? `Issued ${count} award(s) for ${data.periodKey}!`
          : `Evaluated ${data.periodKey} — no qualifying bookings found for awards.`,
      );
      queryClient.invalidateQueries({ queryKey: ["sales-targets"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to evaluate awards.");
    },
  });

  const teamTargets = useMemo(
    () => targets.filter((t) => t.level === "TEAM"),
    [targets],
  );
  const agentTargets = useMemo(
    () => targets.filter((t) => t.level === "AGENT"),
    [targets],
  );
  const missedTargets = useMemo(
    () =>
      targets.filter((t) =>
        ["MISSED_PENDING_EXPLANATION", "MISSED_EXPLAINED", "REVIEWED"].includes(t.status),
      ),
    [targets],
  );
  const pendingExplainCount = useMemo(
    () =>
      targets.filter((t) => t.status === "MISSED_PENDING_EXPLANATION").length,
    [targets],
  );

  const myAgentId = teamsData?.myAgentId || null;

  const handleAssignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const periodKey =
      assignPeriodType === "MONTHLY" ? assignPeriodMonth : assignPeriodDate;
    assignMutation.mutate({
      periodType: assignPeriodType,
      periodKey,
      level: assignLevel,
      managerId: assignLevel === "TEAM" ? assignManagerId : undefined,
      agentId: assignLevel === "AGENT" ? assignAgentId : undefined,
      targetBookings: Number(assignTargetBookings) || 0,
      targetProfit: Number(assignTargetProfit) || 0,
      notes: assignNotes.trim() || undefined,
    });
  };

  const renderProgressBar = (percent: number, achieved: boolean) => {
    const clamped = Math.min(100, Math.max(0, percent || 0));
    const color = achieved
      ? "bg-emerald-500"
      : clamped >= 70
        ? "bg-amber-500"
        : "bg-rose-500";
    return (
      <div className="w-full bg-secondary/60 rounded-full h-2 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${color}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-foreground flex items-center gap-2">
            <Target size={26} className="text-primary" />
            Sales Targets &amp; Awards
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Daily, Weekly &amp; Monthly sales targets (Admin → Manager → Team), automatic High Sales Consultant awards, and missed-target accountability.
          </p>
        </div>

        {canManageTeam && (
          <div className="flex flex-wrap items-center gap-2">
            {canManageAll && (
              <button
                type="button"
                onClick={() => {
                  setAssignLevel("TEAM");
                  setIsAssignOpen(true);
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} /> Assign Team Target
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAssignLevel("AGENT");
                setIsAssignOpen(true);
              }}
              className="px-3.5 py-2 rounded-lg text-xs font-bold bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> Assign Agent Target
            </button>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex flex-wrap gap-1">
          {[
            { id: "targets", label: "Targets & Progress", icon: Target },
            {
              id: "explanations",
              label: "Missed Targets & Explanations",
              icon: MessageSquareWarning,
              badge: pendingExplainCount,
            },
            { id: "awards", label: "Awards & Hall of Fame", icon: Trophy },
            ...(canManageAll ? [{ id: "teams", label: "Team Setup", icon: Users }] : []),
          ].map((tab: any) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/40"
                }`}
              >
                <Icon size={14} />
                {tab.label}
                {tab.badge > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-600 text-white">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {activeTab === "targets" && (
          <div className="flex bg-secondary/40 p-0.5 rounded-lg border border-border">
            {(["ALL", "DAILY", "WEEKLY", "MONTHLY"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriodFilter(p)}
                className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition-all cursor-pointer ${
                  periodFilter === p
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {p === "ALL" ? "All Periods" : p}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: TARGETS & PROGRESS */}
      {activeTab === "targets" && (
        <div className="space-y-6">
          {loadingTargets ? (
            <div className="p-12 text-center text-muted-foreground flex flex-col items-center gap-2">
              <Loader2 className="animate-spin text-primary" size={24} />
              <span className="text-xs font-medium">Calculating live sales target progress...</span>
            </div>
          ) : (
            <>
              {/* Manager Team Targets */}
              {teamTargets.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Users size={14} className="text-indigo-500" />
                    Manager Team Targets (Admin → Manager)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {teamTargets.map((t) => (
                      <div
                        key={t.id}
                        className="p-4 bg-card border border-indigo-500/25 rounded-2xl shadow-sm space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                                {t.periodType} TEAM
                              </span>
                              <span className="text-[11px] font-mono font-bold text-muted-foreground">
                                {t.periodKey}
                              </span>
                            </div>
                            <h4 className="text-sm font-black text-foreground mt-1">
                              {t.manager?.name || "Manager"}'s Team
                            </h4>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {statusBadge(t.status)}
                            {canManageAll && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm("Delete this team target?")) {
                                    deleteMutation.mutate(t.id);
                                  }
                                }}
                                className="p-1 text-muted-foreground hover:text-rose-600 rounded"
                                title="Delete Target"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5 text-xs">
                          {t.targetBookings > 0 && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground font-semibold">Bookings:</span>
                              <span className="font-black text-foreground">
                                {t.achievedBookings} / {t.targetBookings} ({t.bookingsPercent}%)
                              </span>
                            </div>
                          )}
                          {t.targetProfit > 0 && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground font-semibold">Profit:</span>
                              <span className="font-black text-emerald-600 dark:text-emerald-400">
                                {formatCurrency(t.achievedProfit)} / {formatCurrency(t.targetProfit)} ({t.profitPercent}%)
                              </span>
                            </div>
                          )}
                          {renderProgressBar(t.overallPercent, t.isAchieved)}
                        </div>

                        <div className="pt-2 border-t border-border/60 flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>
                            Allocated to Team:{" "}
                            <strong className="text-foreground">
                              {t.allocatedBookings} / {t.targetBookings} bookings
                            </strong>
                          </span>
                          <span>{t.childTargets?.length || 0} agent(s)</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Individual Agent Targets */}
              <div className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Target size={14} className="text-primary" />
                  Individual Agent Targets
                </h3>
                {agentTargets.length === 0 ? (
                  <div className="p-10 text-center bg-card border border-dashed border-border rounded-2xl text-xs text-muted-foreground">
                    No agent sales targets assigned yet for this filter.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {agentTargets.map((t) => {
                      const isMyTarget = myAgentId && t.agentId === myAgentId;
                      return (
                        <div
                          key={t.id}
                          className={`p-4 bg-card border rounded-2xl shadow-sm space-y-3 ${
                            t.status === "MISSED_PENDING_EXPLANATION"
                              ? "border-rose-500/40"
                              : t.isAchieved
                                ? "border-emerald-500/30"
                                : "border-border"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-primary/10 text-primary">
                                  {t.periodType}
                                </span>
                                <span className="text-[11px] font-mono font-bold text-muted-foreground">
                                  {t.periodKey}
                                </span>
                                {t.isHighSalesConsultant && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-black bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30">
                                    <Sparkles size={9} /> High Sales Consultant
                                  </span>
                                )}
                              </div>
                              <h4 className="text-sm font-black text-foreground mt-1">
                                {t.agent?.name || "Agent"}
                              </h4>
                              {t.manager?.name && (
                                <p className="text-[10px] text-muted-foreground">
                                  Manager: {t.manager.name}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {statusBadge(t.status)}
                              {canManageTeam && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (window.confirm("Delete this agent target?")) {
                                      deleteMutation.mutate(t.id);
                                    }
                                  }}
                                  className="p-1 text-muted-foreground hover:text-rose-600 rounded"
                                  title="Delete Target"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="space-y-1.5 text-xs">
                            {t.targetBookings > 0 && (
                              <div className="flex justify-between">
                                <span className="text-muted-foreground font-semibold">Bookings:</span>
                                <span className="font-black text-foreground">
                                  {t.achievedBookings} / {t.targetBookings} ({t.bookingsPercent}%)
                                </span>
                              </div>
                            )}
                            {t.targetProfit > 0 && (
                              <div className="flex justify-between">
                                <span className="text-muted-foreground font-semibold">Profit:</span>
                                <span className="font-black text-emerald-600 dark:text-emerald-400">
                                  {formatCurrency(t.achievedProfit)} / {formatCurrency(t.targetProfit)} ({t.profitPercent}%)
                                </span>
                              </div>
                            )}
                            {renderProgressBar(t.overallPercent, t.isAchieved)}
                          </div>

                          {t.notes && (
                            <p className="text-[11px] text-muted-foreground italic bg-secondary/20 px-2.5 py-1.5 rounded-lg">
                              “{t.notes}”
                            </p>
                          )}

                          {t.status === "MISSED_PENDING_EXPLANATION" && (isMyTarget || canManageAll) && (
                            <button
                              type="button"
                              onClick={() => {
                                setExplainTarget(t);
                                setExplainCategory(EXPLANATION_CATEGORIES[0]);
                                setExplainText("");
                                setExplainActionPlan("");
                              }}
                              className="w-full py-2 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <MessageSquareWarning size={14} />
                              Submit Explanation (Why Target Was Missed)
                            </button>
                          )}

                          {t.status === "MISSED_EXPLAINED" && canManageTeam && (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTarget(t);
                                setReviewNote("");
                              }}
                              className="w-full py-1.5 rounded-lg text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <ClipboardCheck size={14} />
                              Review Agent Explanation
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: MISSED TARGETS & EXPLANATIONS */}
      {activeTab === "explanations" && (
        <div className="bg-card border border-border rounded-2xl shadow-sm overflow-hidden">
          {missedTargets.length === 0 ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
              No missed targets requiring explanation right now!
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-secondary/30 border-b border-border text-[10px] font-black uppercase text-muted-foreground">
                    <th className="py-3 px-4">Agent</th>
                    <th className="py-3 px-4">Period</th>
                    <th className="py-3 px-4">Achieved vs Target</th>
                    <th className="py-3 px-4">Explanation &amp; Action Plan</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {missedTargets.map((t) => {
                    const isMyTarget = myAgentId && t.agentId === myAgentId;
                    return (
                      <tr key={t.id} className="hover:bg-secondary/20">
                        <td className="py-3 px-4 font-bold text-foreground">
                          {t.agent?.name || t.manager?.name || "—"}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-bold text-primary">{t.periodType}</span>
                          <div className="text-[10px] font-mono text-muted-foreground">
                            {t.periodKey}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {t.targetBookings > 0 && (
                            <div>
                              Bookings: <strong>{t.achievedBookings} / {t.targetBookings}</strong>
                            </div>
                          )}
                          {t.targetProfit > 0 && (
                            <div>
                              Profit: <strong>{formatCurrency(t.achievedProfit)} / {formatCurrency(t.targetProfit)}</strong>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 max-w-md">
                          {t.explanationText ? (
                            <div className="space-y-1">
                              <span className="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold bg-secondary text-foreground">
                                {t.explanationCategory || "Reason"}
                              </span>
                              <p className="text-foreground leading-snug">{t.explanationText}</p>
                              {t.actionPlan && (
                                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                  <strong>Action Plan:</strong> {t.actionPlan}
                                </p>
                              )}
                              {t.managerReviewNote && (
                                <p className="text-[11px] text-sky-700 dark:text-sky-400">
                                  <strong>Manager Note:</strong> {t.managerReviewNote}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-rose-600 font-semibold italic">
                              Awaiting explanation from agent...
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">{statusBadge(t.status)}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {t.status === "MISSED_PENDING_EXPLANATION" && (isMyTarget || canManageAll) && (
                            <button
                              type="button"
                              onClick={() => {
                                setExplainTarget(t);
                                setExplainCategory(EXPLANATION_CATEGORIES[0]);
                                setExplainText("");
                                setExplainActionPlan("");
                              }}
                              className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                            >
                              Write Explanation
                            </button>
                          )}
                          {t.status === "MISSED_EXPLAINED" && canManageTeam && (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTarget(t);
                                setReviewNote("");
                              }}
                              className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-sky-600 hover:bg-sky-700 text-white cursor-pointer"
                            >
                              Mark Reviewed
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AWARDS & HALL OF FAME */}
      {activeTab === "awards" && (
        <div className="space-y-4">
          {canManageTeam && (
            <div className="p-4 bg-card border border-border rounded-2xl shadow-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <Trophy size={16} className="text-amber-500" />
                <span className="font-bold text-foreground">
                  Crown Agent of the Day / Week / Month &amp; High Sales Consultants:
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={evalPeriodType}
                  onChange={(e) => setEvalPeriodType(e.target.value as PeriodType)}
                  className="bg-background border border-border rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="DAILY">Daily (Agent of the Day)</option>
                  <option value="WEEKLY">Weekly (Agent of the Week)</option>
                  <option value="MONTHLY">Monthly (Agent of the Month)</option>
                </select>
                {evalPeriodType === "MONTHLY" ? (
                  <input
                    type="month"
                    value={evalMonth}
                    onChange={(e) => setEvalMonth(e.target.value)}
                    className="bg-background border border-border rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                  />
                ) : (
                  <input
                    type="date"
                    value={evalDate}
                    onChange={(e) => setEvalDate(e.target.value)}
                    className="bg-background border border-border rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                  />
                )}
                <button
                  type="button"
                  disabled={evaluateAwardsMutation.isPending}
                  onClick={() =>
                    evaluateAwardsMutation.mutate({
                      periodType: evalPeriodType,
                      periodKey: evalPeriodType === "MONTHLY" ? evalMonth : evalDate,
                    })
                  }
                  className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {evaluateAwardsMutation.isPending ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Award size={14} />
                  )}
                  Evaluate &amp; Issue Awards
                </button>
              </div>
            </div>
          )}

          {loadingAwards ? (
            <div className="p-10 text-center text-xs text-muted-foreground">Loading awards...</div>
          ) : awards.length === 0 ? (
            <div className="p-12 text-center bg-card border border-dashed border-border rounded-2xl text-xs text-muted-foreground">
              <Trophy size={32} className="mx-auto text-amber-400 mb-2" />
              No awards recorded yet. Awards are issued automatically each night at 00:15 UK time, or click <strong>Evaluate &amp; Issue Awards</strong> above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {awards.map((a) => {
                const meta = awardLabel(a.awardType);
                return (
                  <div
                    key={a.id}
                    className="p-4 bg-card border border-border rounded-2xl shadow-sm flex items-start gap-3"
                  >
                    <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-500 shrink-0">
                      <Trophy size={20} />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${meta.badge}`}
                        >
                          {meta.title}
                        </span>
                        <span className="text-[10px] font-mono font-bold text-muted-foreground">
                          {a.periodKey}
                        </span>
                      </div>
                      <h4 className="text-sm font-black text-foreground truncate">
                        {a.agent?.name}
                      </h4>
                      <div className="flex items-center gap-3 text-[11px] font-semibold text-muted-foreground">
                        <span>{a.bookingsCount} booking(s)</span>
                        <span>•</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                          {formatCurrency(a.totalProfit)}
                        </span>
                      </div>
                      {a.notes && (
                        <p className="text-[10px] text-muted-foreground">{a.notes}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: TEAM SETUP (ADMIN ONLY) */}
      {activeTab === "teams" && canManageAll && (
        <div className="bg-card border border-border rounded-2xl shadow-sm overflow-hidden">
          <div className="p-4 border-b border-border flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-foreground">Assign Agents to Manager Teams</h3>
              <p className="text-[11px] text-muted-foreground">
                Each Manager can assign Daily, Weekly &amp; Monthly targets and review missed-target explanations for their assigned team.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-secondary/30 border-b border-border text-[10px] font-black uppercase text-muted-foreground">
                  <th className="py-3 px-4">Staff / Agent</th>
                  <th className="py-3 px-4">Designation</th>
                  <th className="py-3 px-4">Assigned Manager</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {(teamsData?.allAgents || []).map((ag: any) => (
                  <tr key={ag.id} className="hover:bg-secondary/20">
                    <td className="py-3 px-4">
                      <div className="font-bold text-foreground">{ag.name}</div>
                      <div className="text-[10px] text-muted-foreground">{ag.email}</div>
                    </td>
                    <td className="py-3 px-4 text-muted-foreground">
                      {ag.designation || "Sales Executive"}
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={ag.managerId || ""}
                        onChange={(e) =>
                          assignTeamMemberMutation.mutate({
                            agentId: ag.id,
                            managerId: e.target.value || null,
                          })
                        }
                        className="bg-background border border-border rounded-lg px-3 py-1.5 text-xs font-semibold text-foreground"
                      >
                        <option value="">— No Manager (Direct to Admin) —</option>
                        {(teamsData?.managers || [])
                          .filter((m: any) => m.id !== ag.id)
                          .map((m: any) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ASSIGN TARGET MODAL */}
      <Modal
        isOpen={isAssignOpen}
        onClose={() => setIsAssignOpen(false)}
        title={
          assignLevel === "TEAM"
            ? "Assign Team Sales Target (To Manager)"
            : "Assign Sales Target (To Agent)"
        }
        maxWidth="md"
      >
        <form onSubmit={handleAssignSubmit} className="space-y-4 text-xs p-1">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Period Type *
              </label>
              <select
                value={assignPeriodType}
                onChange={(e) => setAssignPeriodType(e.target.value as PeriodType)}
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
              >
                <option value="DAILY">Daily Target</option>
                <option value="WEEKLY">Weekly Target (Mon–Sun)</option>
                <option value="MONTHLY">Monthly Target</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                {assignPeriodType === "MONTHLY"
                  ? "Select Month *"
                  : assignPeriodType === "WEEKLY"
                    ? "Any Date in Week *"
                    : "Select Date *"}
              </label>
              {assignPeriodType === "MONTHLY" ? (
                <input
                  type="month"
                  required
                  value={assignPeriodMonth}
                  onChange={(e) => setAssignPeriodMonth(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
                />
              ) : (
                <input
                  type="date"
                  required
                  value={assignPeriodDate}
                  onChange={(e) => setAssignPeriodDate(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
                />
              )}
            </div>
          </div>

          {assignLevel === "TEAM" ? (
            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Select Manager *
              </label>
              <select
                required
                value={assignManagerId}
                onChange={(e) => setAssignManagerId(e.target.value)}
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
              >
                <option value="">Choose Manager...</option>
                {(teamsData?.managers || []).map((m: any) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.designation || "Manager"})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Select Agent *
              </label>
              <select
                required
                value={assignAgentId}
                onChange={(e) => setAssignAgentId(e.target.value)}
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
              >
                <option value="">Choose Agent...</option>
                {(teamsData?.agents || []).map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.manager?.name ? `(Team: ${a.manager.name})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Target Bookings (Count)
              </label>
              <input
                type="number"
                min={0}
                value={assignTargetBookings}
                onChange={(e) => setAssignTargetBookings(e.target.value)}
                placeholder="e.g. 15"
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Target Profit (£) (Optional)
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={assignTargetProfit}
                onChange={(e) => setAssignTargetProfit(e.target.value)}
                placeholder="e.g. 2500"
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
              Notes / Focus Areas (Optional)
            </label>
            <textarea
              rows={2}
              value={assignNotes}
              onChange={(e) => setAssignNotes(e.target.value)}
              placeholder="e.g. Focus on Ramadan Umrah packages & follow-up leads..."
              className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <button
              type="button"
              onClick={() => setIsAssignOpen(false)}
              className="px-4 py-2 rounded-lg bg-secondary text-foreground font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={assignMutation.isPending}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              {assignMutation.isPending && <Loader2 size={13} className="animate-spin" />}
              Save Target
            </button>
          </div>
        </form>
      </Modal>

      {/* SUBMIT MISSED-TARGET EXPLANATION MODAL */}
      <Modal
        isOpen={!!explainTarget}
        onClose={() => setExplainTarget(null)}
        title="Explain Why Sales Target Was Not Achieved"
        maxWidth="md"
      >
        {explainTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              explainMutation.mutate({
                id: explainTarget.id,
                category: explainCategory,
                explanationText: explainText,
                actionPlan: explainActionPlan,
              });
            }}
            className="space-y-4 text-xs p-1"
          >
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-800 dark:text-rose-200 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <Calendar size={13} />
                {explainTarget.periodType} Target ({explainTarget.periodKey})
              </div>
              <div>
                Achieved:{" "}
                <strong>
                  {explainTarget.achievedBookings} / {explainTarget.targetBookings} bookings
                </strong>
                {explainTarget.targetProfit > 0 && (
                  <>
                    {" · "}
                    <strong>
                      {formatCurrency(explainTarget.achievedProfit)} /{" "}
                      {formatCurrency(explainTarget.targetProfit)}
                    </strong>
                  </>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Primary Reason Category *
              </label>
              <select
                value={explainCategory}
                onChange={(e) => setExplainCategory(e.target.value)}
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-semibold"
              >
                {EXPLANATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Detailed Explanation * (min 20 characters)
              </label>
              <textarea
                required
                minLength={20}
                rows={4}
                value={explainText}
                onChange={(e) => setExplainText(e.target.value)}
                placeholder="Explain clearly what prevented hitting the target (lead flow, pricing objections, conversion blockers, etc.)..."
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Action Plan for Next Period (Optional)
              </label>
              <textarea
                rows={2}
                value={explainActionPlan}
                onChange={(e) => setExplainActionPlan(e.target.value)}
                placeholder="What will you adjust in the next period to hit your target?"
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setExplainTarget(null)}
                className="px-4 py-2 rounded-lg bg-secondary text-foreground font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={explainMutation.isPending}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {explainMutation.isPending && <Loader2 size={13} className="animate-spin" />}
                Submit Explanation
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MANAGER / ADMIN REVIEW EXPLANATION MODAL */}
      <Modal
        isOpen={!!reviewTarget}
        onClose={() => setReviewTarget(null)}
        title="Review Missed-Target Explanation"
        maxWidth="md"
      >
        {reviewTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reviewMutation.mutate({
                id: reviewTarget.id,
                reviewNote,
              });
            }}
            className="space-y-4 text-xs p-1"
          >
            <div className="p-3 rounded-xl bg-secondary/30 border border-border space-y-1.5">
              <div className="font-bold text-foreground">
                {reviewTarget.agent?.name} — {reviewTarget.periodType} ({reviewTarget.periodKey})
              </div>
              <div className="text-[11px] font-semibold text-primary">
                Category: {reviewTarget.explanationCategory || "Other"}
              </div>
              <p className="text-foreground whitespace-pre-wrap">{reviewTarget.explanationText}</p>
              {reviewTarget.actionPlan && (
                <p className="text-emerald-700 dark:text-emerald-400">
                  <strong>Action Plan:</strong> {reviewTarget.actionPlan}
                </p>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-muted-foreground mb-1">
                Manager / Admin Coaching Note (Optional)
              </label>
              <textarea
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Add feedback or coaching steps for the agent..."
                className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 rounded-lg bg-secondary text-foreground font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reviewMutation.isPending}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {reviewMutation.isPending && <Loader2 size={13} className="animate-spin" />}
                Mark as Reviewed
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
