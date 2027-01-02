import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { formatCurrency } from "@tms/shared-utils";
import { useAuthStore } from "../store/auth.store";
import { useNavigate } from "react-router-dom";
import Modal from "../components/Modal";
import BookingManager from "../components/BookingManager";
import DashboardDangerCancellationWidget from "../components/DashboardDangerCancellationWidget";
import DashboardMissingHotelConfirmationWidget from "../components/DashboardMissingHotelConfirmationWidget";
import DashboardCustomerPendingPaymentWidget from "../components/DashboardCustomerPendingPaymentWidget";
import {
  TrendingUp,
  Users,
  CalendarRange,
  DollarSign,
  PlaneTakeoff,
  Hotel,
  Compass,
  Percent,
  AlertCircle,
  ExternalLink,
  Eye,
  Search,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Target,
  Trophy,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Legend,
  LabelList,
} from "recharts";
import { useMemo, useState } from "react";

type ChartPeriod = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";
type KpiPeriod = "monthly" | "quarterly" | "yearly" | "all";
type AgentPeriod =
  | "daily"
  | "weekly"
  | "monthly"
  | "quarterly"
  | "yearly"
  | "custom"
  | "all";
type CategoryPeriod =
  | "daily"
  | "weekly"
  | "monthly"
  | "quarterly"
  | "yearly"
  | "all";

function toYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toYM(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function getWeekRangeLabel(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const anchor = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  const day = anchor.getDay();
  const diff = anchor.getDate() - day + (day === 0 ? -6 : 1);
  const start = new Date(anchor);
  start.setDate(diff);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const fmt = (dt: Date) =>
    dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return `${fmt(start)} – ${fmt(end)}`;
}

export default function Dashboard() {
  const queryClient = useQueryClient();
  const todayDate = useMemo(() => new Date(), []);
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>("daily");
  const [kpiPeriod, setKpiPeriod] = useState<KpiPeriod>("all");
  const [agentPeriod, setAgentPeriod] = useState<AgentPeriod>("all");
  const [agentDate, setAgentDate] = useState<string>(() => toYMD(new Date()));
  const [agentMonth, setAgentMonth] = useState<string>(() => toYM(new Date()));
  const [agentYear, setAgentYear] = useState<number>(() => new Date().getFullYear());
  const [agentQuarter, setAgentQuarter] = useState<number>(
    () => Math.floor(new Date().getMonth() / 3) + 1,
  );
  const [agentStartDate, setAgentStartDate] = useState<string>(() => {
    const d = new Date();
    return toYMD(new Date(d.getFullYear(), d.getMonth() - 1, 1));
  });
  const [agentEndDate, setAgentEndDate] = useState<string>(() => toYMD(new Date()));
  const [categoryPeriod, setCategoryPeriod] = useState<CategoryPeriod>("all");
  const [isPendingModalOpen, setIsPendingModalOpen] = useState(false);
  const [pendingPeriod, setPendingPeriod] = useState<string>("all");
  const [pendingSearch, setPendingSearch] = useState("");
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [selectedBookingRef, setSelectedBookingRef] = useState<string | null>(null);
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const cleanRoles = useMemo(() => {
    return (user?.roles || []).map((r: any) => {
      const raw = typeof r === "string" ? r : r?.name || "";
      return raw.toUpperCase().replace(/[\s_-]+/g, "");
    });
  }, [user?.roles]);

  const isAdmin = useMemo(() => {
    return cleanRoles.some((r) =>
      ["ADMIN", "SUPERADMIN", "ADMINISTRATOR", "ROOT"].includes(r)
    );
  }, [cleanRoles]);

  const isFlightExecutive = useMemo(() => {
    return cleanRoles.some((r) => r === "FLIGHTEXECUTIVE");
  }, [cleanRoles]);

  const isManager = useMemo(() => {
    return cleanRoles.some((r) => r.includes("MANAGER") || r === "FLIGHTEXECUTIVE");
  }, [cleanRoles]);

  const isAgent = useMemo(() => {
    return !isAdmin && (cleanRoles.some((r) => r.includes("AGENT")) || isManager);
  }, [cleanRoles, isAdmin, isManager]);

  // Fetch dashboard summary stats (all-time, for category breakdowns + agent leaderboard)
  const { data: statsData, isLoading: statsLoading } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => {
      const res = await apiClient.get("/dashboard/stats");
      return res.data.data;
    },
  });

  // Fetch period-filtered KPI stats
  const { data: periodStatsData, isLoading: periodStatsLoading } = useQuery({
    queryKey: ["dashboard-stats-by-period", kpiPeriod],
    queryFn: async () => {
      const res = await apiClient.get(
        `/dashboard/stats-by-period?period=${kpiPeriod}`,
      );
      return res.data.data;
    },
  });

  // Fetch agent performance stats with full historical date filters
  const { data: agentStatsData, isLoading: agentStatsLoading } = useQuery({
    queryKey: [
      "dashboard-stats-by-period",
      "agent-performance",
      agentPeriod,
      agentDate,
      agentMonth,
      agentYear,
      agentQuarter,
      agentStartDate,
      agentEndDate,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({ period: agentPeriod });
      if (agentPeriod === "daily" || agentPeriod === "weekly") {
        if (agentDate) params.set("date", agentDate);
      } else if (agentPeriod === "monthly") {
        if (agentMonth) params.set("month", agentMonth);
      } else if (agentPeriod === "quarterly") {
        params.set("year", String(agentYear));
        params.set("quarter", String(agentQuarter));
      } else if (agentPeriod === "yearly") {
        params.set("year", String(agentYear));
      } else if (agentPeriod === "custom") {
        if (agentStartDate) params.set("startDate", agentStartDate);
        if (agentEndDate) params.set("endDate", agentEndDate);
      }
      const res = await apiClient.get(
        `/dashboard/stats-by-period?${params.toString()}`,
      );
      return res.data.data;
    },
  });

  // Fetch category breakdown stats
  const { data: categoryStatsData, isLoading: categoryStatsLoading } = useQuery(
    {
      queryKey: ["dashboard-stats-by-period", categoryPeriod],
      queryFn: async () => {
        const res = await apiClient.get(
          `/dashboard/stats-by-period?period=${categoryPeriod}`,
        );
        return res.data.data;
      },
    },
  );

  // Fetch sales targets & awards spotlight for logged-in user
  const { data: salesTargetSummary } = useQuery({
    queryKey: ["sales-targets", "my-summary"],
    queryFn: async () => {
      const res = await apiClient.get("/sales-targets/my-summary");
      return res.data.data;
    },
    retry: false,
  });

  // Fetch trends
  const { data: trendsData, isLoading: trendsLoading } = useQuery({
    queryKey: ["dashboard-trends"],
    queryFn: async () => {
      const res = await apiClient.get("/dashboard/trends");
      return res.data.data;
    },
  });

  // Fetch pending customer bookings (Admin only)
  const { data: pendingData, isLoading: pendingLoading } = useQuery({
    queryKey: [
      "dashboard-customer-pending-bookings",
      pendingPeriod,
      pendingSearch,
    ],
    queryFn: async () => {
      const res = await apiClient.get(
        `/dashboard/customer-pending-bookings?period=${pendingPeriod}&search=${encodeURIComponent(pendingSearch)}`
      );
      return res.data.data;
    },
    enabled: !!isAdmin && isPendingModalOpen,
  });

  // Fallback UI data if loading/empty
  const stats = statsData || {
    totalUsers: 0,
    totalBookings: 0,
    totalRevenue: 0,
    totalMargin: 0,
    totalProfit: 0,
    totalCustomerPending: 0,
    customerPendingBookingsCount: 0,
    flightBookings: 0,
    hotelBookings: 0,
    tourBookings: 0,
  };

  const periodStats = periodStatsData || {
    totalRevenue: 0,
    totalVendorCost: 0,
    totalMargin: 0,
    totalProfit: 0,
    totalCustomerPending: 0,
    customerPendingBookingsCount: 0,
    totalBookings: 0,
  };

  const defaultTrends = {
    daily: [
      { date: "06/10", bookings: 5, revenue: 2200, profit: 800 },
      { date: "06/11", bookings: 8, revenue: 3800, profit: 1300 },
      { date: "06/12", bookings: 12, revenue: 5400, profit: 1900 },
      { date: "06/13", bookings: 6, revenue: 2900, profit: 950 },
      { date: "06/14", bookings: 15, revenue: 6800, profit: 2400 },
      { date: "06/15", bookings: 18, revenue: 7300, profit: 2600 },
    ],
    weekly: [
      { date: "W1", bookings: 25, revenue: 12000, profit: 4100 },
      { date: "W2", bookings: 32, revenue: 15400, profit: 5300 },
      { date: "W3", bookings: 28, revenue: 13900, profit: 4800 },
      { date: "W4", bookings: 45, revenue: 21800, profit: 7600 },
    ],
    monthly: [
      { date: "Jan", bookings: 110, revenue: 53000, profit: 18200 },
      { date: "Feb", bookings: 125, revenue: 61000, profit: 21000 },
      { date: "Mar", bookings: 140, revenue: 68000, profit: 23500 },
      { date: "Apr", bookings: 135, revenue: 65000, profit: 22400 },
      { date: "May", bookings: 160, revenue: 78000, profit: 27000 },
      { date: "Jun", bookings: 185, revenue: 91000, profit: 31500 },
    ],
    quarterly: [
      { date: "Q1 2025", bookings: 375, revenue: 182000, profit: 62700 },
      { date: "Q2 2025", bookings: 480, revenue: 234000, profit: 80800 },
      { date: "Q3 2025", bookings: 520, revenue: 254000, profit: 87600 },
      { date: "Q4 2025", bookings: 445, revenue: 217000, profit: 74800 },
    ],
    yearly: [
      { date: "2024", bookings: 1200, revenue: 580000, profit: 201000 },
      { date: "2025", bookings: 1450, revenue: 710000, profit: 246000 },
      { date: "2026", bookings: 1800, revenue: 890000, profit: 310000 },
    ],
  };

  const activeTrends = useMemo(() => {
    if (trendsData && trendsData[chartPeriod]) {
      return trendsData[chartPeriod];
    }
    return defaultTrends[chartPeriod];
  }, [trendsData, chartPeriod]);

  const kpiPeriodLabel: Record<KpiPeriod, string> = {
    monthly: "This Month",
    quarterly: "This Quarter",
    yearly: "This Year",
    all: "All Time",
  };

  const cards = useMemo(() => {
    const list: Array<{
      name: string;
      value: string | number;
      subtitle?: string;
      icon: any;
      color: string;
      onClick?: () => void;
      isClickable?: boolean;
    }> = [
      {
        name: isAgent && !isAdmin ? "My Revenue" : "Total Revenue",
        value: formatCurrency(periodStats.totalRevenue),
        icon: DollarSign,
        color:
          "from-emerald-500/20 to-teal-500/10 text-emerald-600 dark:text-emerald-400",
      },
      {
        name: isAgent && !isAdmin ? "My Bookings" : "Total Bookings",
        value: periodStats.totalBookings,
        icon: CalendarRange,
        color:
          "from-blue-500/20 to-indigo-500/10 text-blue-600 dark:text-blue-400",
      },
    ];

    if (!isFlightExecutive) {
      list.push({
        name: isAgent && !isAdmin ? "My Margin" : "Total Margin",
        value: formatCurrency(periodStats.totalMargin),
        icon: Percent,
        color:
          "from-violet-500/20 to-purple-500/10 text-violet-600 dark:text-violet-400",
      });
      list.push({
        name: isAgent && !isAdmin ? "My Net Profit" : "Net Profit",
        value: formatCurrency(periodStats.totalProfit),
        icon: TrendingUp,
        color:
          "from-purple-500/20 to-pink-500/10 text-purple-600 dark:text-purple-400",
      });
    }

    if (isAdmin) {
      list.push({
        name: "Customer Pending",
        value: formatCurrency(periodStats.totalCustomerPending || 0),
        subtitle: `${periodStats.customerPendingBookingsCount || 0} Bookings with Balance`,
        icon: AlertCircle,
        color:
          "from-amber-500/20 to-orange-500/10 text-amber-600 dark:text-amber-400",
        onClick: () => setIsPendingModalOpen(true),
        isClickable: true,
      });

      list.push({
        name: "Platform Users",
        value: stats.totalUsers,
        icon: Users,
        color:
          "from-amber-500/20 to-orange-500/10 text-amber-600 dark:text-amber-400",
      });
    }

    return list;
  }, [periodStats, stats, isAgent, isAdmin]);

  const categories = [
    {
      name: "Flight Bookings",
      value: categoryStatsData?.flightBookings ?? stats.flightBookings,
      icon: PlaneTakeoff,
      color: "text-sky-600 dark:text-sky-400",
    },
    {
      name: "Hotel Bookings",
      value: categoryStatsData?.hotelBookings ?? stats.hotelBookings,
      icon: Hotel,
      color: "text-amber-600 dark:text-amber-400",
    },
    {
      name: "Tour Bookings",
      value: categoryStatsData?.tourBookings ?? stats.tourBookings,
      icon: Compass,
      color: "text-rose-600 dark:text-rose-400",
    },
  ];

  const sortedAgents = useMemo(() => {
    const performanceData = agentStatsData
      ? agentStatsData.agentPerformance || []
      : agentPeriod === "all"
        ? stats.agentPerformance || []
        : [];
    return [...performanceData]
      .filter((a: any) => {
        if (a.isActive === false) return false;
        if (a.jobStatus && a.jobStatus.toLowerCase() !== "active") return false;
        return true;
      })
      .sort(
        (a, b) => b.bookingsCount - a.bookingsCount || b.profit - a.profit,
      );
  }, [agentStatsData, agentPeriod, stats.agentPerformance]);

  const topAgents = useMemo(() => {
    if (sortedAgents.length === 0) return [];
    const count = Math.max(1, Math.ceil(sortedAgents.length / 3));
    return sortedAgents.filter((a, idx) => a.bookingsCount > 0 && idx < count);
  }, [sortedAgents]);

  const leastAgents = useMemo(() => {
    if (sortedAgents.length === 0) return [];
    if (sortedAgents.length <= 2) {
      return sortedAgents.filter(
        (a) => a.bookingsCount <= 0 || !topAgents.some((t) => t.id === a.id),
      );
    }
    const startIndex = Math.floor((sortedAgents.length * 2) / 3);
    return sortedAgents.filter(
      (a, idx) => idx >= startIndex || a.bookingsCount <= 0,
    );
  }, [sortedAgents, topAgents]);

  const avgAgents = useMemo(() => {
    return sortedAgents.filter(
      (a) =>
        !topAgents.some((t) => t.id === a.id) &&
        !leastAgents.some((l) => l.id === a.id),
    );
  }, [sortedAgents, topAgents, leastAgents]);

  return (
    <div className="space-y-5 font-sans text-xs">
      {/* Welcome Banner */}
      <div className="p-4 rounded-xl bg-gradient-to-r from-primary/10 via-accent/5 to-transparent border border-border">
        <h2 className="text-base font-bold mb-0.5">
          Welcome to your Travel Operations Hub
        </h2>
        <p className="text-muted-foreground text-xs">
          Comprehensive real-time analytics across bookings, revenues, and
          operational volume.
        </p>
      </div>

      {/* Urgent Missing Hotel Confirmation Alerts (Check-in ≤ 5 Days) */}
      <DashboardMissingHotelConfirmationWidget
        onOpenBooking={(bId, bRef) => {
          setSelectedBookingId(bId);
          setSelectedBookingRef(bRef || null);
        }}
        isAdmin={isAdmin}
      />

      {/* Urgent Customer Payment Pending Alerts (Travel Date ≤ 5 Days) */}
      <DashboardCustomerPendingPaymentWidget
        onOpenBooking={(bId, bRef) => {
          setSelectedBookingId(bId);
          setSelectedBookingRef(bRef || null);
        }}
        isAdmin={isAdmin}
      />

      {/* Urgent Cancellation Danger Deadlines Widget (≤ 5 Days Only) */}
      <DashboardDangerCancellationWidget
        onOpenBooking={(bId, bRef) => {
          setSelectedBookingId(bId);
          setSelectedBookingRef(bRef || null);
        }}
        isAdmin={isAdmin}
      />

      {/* Main KPI Title & Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">
            Financial & Operational Metrics
          </h3>
          <p className="text-[11px] text-muted-foreground">
            Displaying metrics for:{" "}
            <span className="font-semibold text-foreground">
              {kpiPeriodLabel[kpiPeriod]}
            </span>
          </p>
        </div>
        <div className="flex bg-secondary/50 p-0.5 rounded-lg border border-border self-start sm:self-center">
          {(["monthly", "quarterly", "yearly", "all"] as const).map((p) => (
            <button
              key={p}
              onClick={() => setKpiPeriod(p)}
              className={`px-3 py-1 rounded-md text-[10px] font-semibold capitalize transition-all ${
                kpiPeriod === p
                  ? "bg-card text-foreground shadow-sm border border-border/40"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              {p === "all" ? "All Time" : p}
            </button>
          ))}
        </div>
      </div>

      {/* Missed Sales Target Explanation Alert Banner */}
      {salesTargetSummary?.pendingExplanations?.length > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
          <div className="flex items-start sm:items-center gap-2.5 text-xs text-rose-800 dark:text-rose-200">
            <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <strong>Action Required — Missed Sales Target Explanation:</strong>{" "}
              You have{" "}
              <strong>{salesTargetSummary.pendingExplanations.length}</strong>{" "}
              missed target(s) awaiting your explanation of why the target was not achieved.
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate("/sales-targets")}
            className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            Submit Explanation →
          </button>
        </div>
      )}

      {/* Sales Targets & Awards Live Progress Tracker (Daily / Weekly / Monthly Bars) */}
      {(salesTargetSummary?.currentTargets?.daily ||
        salesTargetSummary?.currentTargets?.weekly ||
        salesTargetSummary?.currentTargets?.monthly ||
        (salesTargetSummary?.trackingRows?.length || 0) > 0 ||
        (salesTargetSummary?.recentAwards?.length || 0) > 0) && (
        <div className="p-4 bg-card border border-border rounded-xl shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigate("/sales-targets")}
              className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-foreground hover:text-primary cursor-pointer"
            >
              <Target size={15} className="text-primary" />
              {salesTargetSummary?.canTrackAll
                ? "Sales Target Tracker — All Managers & Agents (Daily / Weekly / Monthly)"
                : salesTargetSummary?.canTrackTeam
                  ? "Team Sales Target Tracker (Daily / Weekly / Monthly)"
                  : "My Sales Targets Progress (Daily / Weekly / Monthly)"}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {salesTargetSummary?.recentAwards
                ?.filter((a: any) =>
                  ["AGENT_OF_DAY", "AGENT_OF_WEEK", "AGENT_OF_MONTH"].includes(a.awardType),
                )
                .slice(0, 3)
                .map((a: any) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => navigate("/sales-targets")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-300 text-[10px] font-bold cursor-pointer"
                  >
                    <Trophy size={11} className="text-amber-500" />
                    {a.awardType === "AGENT_OF_DAY"
                      ? "Agent of Day"
                      : a.awardType === "AGENT_OF_WEEK"
                        ? "Agent of Week"
                        : "Agent of Month"}
                    : {a.agent?.name}
                  </button>
                ))}
              <button
                type="button"
                onClick={() => navigate("/sales-targets")}
                className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
              >
                Manage Targets →
              </button>
            </div>
          </div>

          {/* Personal Daily / Weekly / Monthly Progress Bar Cards (for Agents or anyone with own targets) */}
          {(salesTargetSummary?.currentTargets?.daily ||
            salesTargetSummary?.currentTargets?.weekly ||
            salesTargetSummary?.currentTargets?.monthly) && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(["daily", "weekly", "monthly"] as const).map((k) => {
                const t = salesTargetSummary?.currentTargets?.[k];
                const pct = t ? Math.min(100, Math.max(0, t.overallPercent || 0)) : 0;
                const barColor = !t
                  ? "bg-muted"
                  : t.isAchieved
                    ? "bg-emerald-500"
                    : pct >= 70
                      ? "bg-amber-500"
                      : "bg-rose-500";
                return (
                  <div
                    key={k}
                    onClick={() => navigate("/sales-targets")}
                    className="p-3 rounded-xl bg-secondary/20 border border-border/70 hover:border-primary/40 transition-all cursor-pointer space-y-2"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-black uppercase tracking-wider text-muted-foreground">
                        My {k} Target
                      </span>
                      {t ? (
                        <span
                          className={`font-black ${
                            t.isAchieved
                              ? "text-emerald-600 dark:text-emerald-400"
                              : pct >= 70
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {t.overallPercent}%
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted-foreground italic">Not set</span>
                      )}
                    </div>
                    <div className="w-full bg-secondary rounded-full h-2 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {t && (
                      <div className="flex items-center justify-between text-[10.5px] font-semibold text-muted-foreground">
                        <span>
                          {t.targetBookings > 0
                            ? `${t.achievedBookings} / ${t.targetBookings} bookings`
                            : `${formatCurrency(t.achievedProfit)} / ${formatCurrency(t.targetProfit)}`}
                        </span>
                        <span className="font-mono text-[9.5px]">{t.periodKey}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Admin / Manager Live Tracking Matrix (All Managers & Agents — Daily, Weekly, Monthly Progress Bars) */}
          {salesTargetSummary?.trackingRows?.length > 0 && (
            <div className="overflow-x-auto border border-border/70 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-secondary/30 border-b border-border text-[10px] font-black uppercase text-muted-foreground">
                    <th className="py-2.5 px-3">Manager / Agent</th>
                    <th className="py-2.5 px-3 min-w-[170px]">Daily Progress</th>
                    <th className="py-2.5 px-3 min-w-[170px]">Weekly Progress</th>
                    <th className="py-2.5 px-3 min-w-[170px]">Monthly Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {salesTargetSummary.trackingRows.map((row: any) => {
                    const renderBarCell = (cell: any) => {
                      if (!cell) {
                        return (
                          <span className="text-[10px] text-muted-foreground italic">—</span>
                        );
                      }
                      const clamped = Math.min(100, Math.max(0, cell.overallPercent || 0));
                      const barCls = cell.isAchieved
                        ? "bg-emerald-500"
                        : clamped >= 70
                          ? "bg-amber-500"
                          : "bg-rose-500";
                      return (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10.5px] font-bold">
                            <span className="text-foreground">
                              {cell.targetBookings > 0
                                ? `${cell.achievedBookings}/${cell.targetBookings} bkgs`
                                : `${formatCurrency(cell.achievedProfit)}/${formatCurrency(cell.targetProfit)}`}
                            </span>
                            <span
                              className={
                                cell.isAchieved
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : clamped >= 70
                                    ? "text-amber-600 dark:text-amber-400"
                                    : "text-rose-600 dark:text-rose-400"
                              }
                            >
                              {cell.overallPercent}%
                            </span>
                          </div>
                          <div className="w-full bg-secondary/70 rounded-full h-1.5 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${barCls}`}
                              style={{ width: `${clamped}%` }}
                            />
                          </div>
                        </div>
                      );
                    };

                    return (
                      <tr
                        key={row.key}
                        onClick={() => navigate("/sales-targets")}
                        className={`hover:bg-secondary/20 cursor-pointer ${
                          row.level === "TEAM" ? "bg-indigo-500/5" : ""
                        }`}
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-bold text-foreground flex items-center gap-1.5">
                            {row.level === "TEAM" && (
                              <span className="px-1.5 py-0.2 rounded text-[8.5px] font-black uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                                TEAM
                              </span>
                            )}
                            <span>{row.name}</span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {row.managerName ? `Manager: ${row.managerName}` : row.designation}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">{renderBarCell(row.daily)}</td>
                        <td className="py-2.5 px-3">{renderBarCell(row.weekly)}</td>
                        <td className="py-2.5 px-3">{renderBarCell(row.monthly)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Primary KPI Grid */}
      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 ${isAdmin ? "xl:grid-cols-6" : "xl:grid-cols-4"}`}
      >
        {cards.map((card: any) => {
          const Icon = card.icon;
          return (
            <div
              key={card.name}
              onClick={card.onClick}
              role={card.onClick ? "button" : undefined}
              tabIndex={card.onClick ? 0 : undefined}
              className={`p-4 bg-card border border-border rounded-xl flex items-center justify-between shadow-sm transition-all ${
                card.isClickable
                  ? "cursor-pointer hover:border-amber-500/60 hover:shadow-md hover:scale-[1.01] active:scale-[0.99] group ring-1 ring-amber-500/20"
                  : ""
              } ${
                periodStatsLoading ? "opacity-60 animate-pulse" : "opacity-100"
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                  {card.name}
                  {card.isClickable && (
                    <span className="text-[10px] text-amber-600 dark:text-amber-400 font-medium underline inline-flex items-center gap-0.5 group-hover:text-amber-500">
                      View <ExternalLink size={10} />
                    </span>
                  )}
                </p>
                <h3 className="text-xl font-bold mt-1 text-foreground">{card.value}</h3>
                {card.subtitle && (
                  <p className="text-[10px] text-muted-foreground font-medium mt-0.5">
                    {card.subtitle}
                  </p>
                )}
              </div>
              <div
                className={`p-2.5 rounded-lg bg-gradient-to-br ${card.color}`}
              >
                <Icon size={18} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Category breakdown */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Category Breakdown
          </h4>
          <div className="flex bg-secondary/50 p-0.5 rounded-lg border border-border self-start sm:self-center overflow-x-auto max-w-full">
            {(
              [
                "daily",
                "weekly",
                "monthly",
                "quarterly",
                "yearly",
                "all",
              ] as const
            ).map((p) => (
              <button
                key={p}
                onClick={() => setCategoryPeriod(p)}
                className={`px-3 py-1 rounded-md text-[10px] font-semibold capitalize whitespace-nowrap transition-all ${
                  categoryPeriod === p
                    ? "bg-card text-foreground shadow-sm border border-border/40"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                {p === "all" ? "All Time" : p}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {categories.map((cat) => {
            const Icon = cat.icon;
            return (
              <div
                key={cat.name}
                className="p-3.5 bg-card/60 border border-border rounded-xl flex items-center gap-3 shadow-sm"
              >
                <div className={`p-2.5 rounded-lg bg-secondary ${cat.color}`}>
                  <Icon size={16} />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                    {cat.name}
                  </p>
                  <p className="text-base font-bold mt-0.5">{cat.value}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Charts Section Header & Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card/60 p-4 rounded-xl border border-border">
        <div>
          <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">
            Sales & Standing Trends
          </h4>
          <p className="text-[10px] text-muted-foreground mt-0.5">
            Monitor real-time revenue growth, net profits, and booking volumes
            across periods.
          </p>
        </div>
        <div className="flex bg-secondary/50 p-0.5 rounded-lg border border-border self-start sm:self-center">
          {(["daily", "weekly", "monthly", "quarterly", "yearly"] as const).map(
            (p) => (
              <button
                key={p}
                onClick={() => setChartPeriod(p)}
                className={`px-3 py-1 rounded-md text-[10px] font-semibold capitalize transition-all ${
                  chartPeriod === p
                    ? "bg-card text-foreground shadow-sm border border-border/40"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                {p}
              </button>
            ),
          )}
        </div>
      </div>

      {/* Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Revenue & Profit Area Chart */}
        <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">
              Financial Standing (Revenue & Net Profit)
            </h4>
            <div className="flex items-center gap-1.5 text-[10px] text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-full">
              <TrendingUp size={12} />
              Real-time Analytics
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={activeTrends}
                margin={{ top: 10, right: 10, left: -25, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor="hsl(var(--primary))"
                      stopOpacity={0.4}
                    />
                    <stop
                      offset="95%"
                      stopColor="hsl(var(--primary))"
                      stopOpacity={0}
                    />
                  </linearGradient>
                  <linearGradient id="colorProfit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="date"
                  stroke="hsl(var(--muted-foreground))"
                  fontSize={10}
                  tickLine={false}
                />
                <YAxis
                  stroke="hsl(var(--muted-foreground))"
                  fontSize={10}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "hsl(var(--card))",
                    borderColor: "hsl(var(--border))",
                    borderRadius: "8px",
                    fontSize: "11px",
                  }}
                  labelStyle={{
                    color: "hsl(var(--foreground))",
                    fontWeight: "bold",
                  }}
                />
                <Legend
                  iconSize={10}
                  wrapperStyle={{ fontSize: "10px", paddingTop: "10px" }}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  name="Revenue"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#colorRevenue)"
                />
                {!isFlightExecutive && (
                  <Area
                    type="monotone"
                    dataKey="profit"
                    name="Net Profit"
                    stroke="#10b981"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorProfit)"
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Bookings Bar Chart */}
        <div className="p-4 bg-card border border-border rounded-xl space-y-3 shadow-sm">
          <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">
            Booking Volumes & Activity
          </h4>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={activeTrends}
                margin={{ top: 10, right: 10, left: -25, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="date"
                  stroke="hsl(var(--muted-foreground))"
                  fontSize={10}
                  tickLine={false}
                />
                <YAxis
                  stroke="hsl(var(--muted-foreground))"
                  fontSize={10}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "hsl(var(--card))",
                    borderColor: "hsl(var(--border))",
                    borderRadius: "8px",
                    fontSize: "11px",
                  }}
                />
                <Legend
                  iconSize={10}
                  wrapperStyle={{ fontSize: "10px", paddingTop: "10px" }}
                />
                <Bar
                  dataKey="bookings"
                  name="Bookings"
                  fill="hsl(var(--ring))"
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Agent Performance Section */}
      {true && (() => {
        const currentYear = todayDate.getFullYear();
        const yearOptions = Array.from({ length: 6 }, (_, i) => currentYear - i);
        const totalAgentBookings = sortedAgents.reduce(
          (sum: number, a: any) => sum + (Number(a.bookingsCount) || 0),
          0,
        );

        const shiftDay = (deltaDays: number) => {
          const m = agentDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
          base.setDate(base.getDate() + deltaDays);
          setAgentDate(toYMD(base));
        };

        const shiftMonth = (deltaMonths: number) => {
          const m = agentMonth.match(/^(\d{4})-(\d{2})$/);
          const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date();
          base.setMonth(base.getMonth() + deltaMonths);
          setAgentMonth(toYM(base));
        };

        const agentPeriodLabel = (() => {
          if (agentPeriod === "all") return "All Time";
          if (agentPeriod === "daily") {
            const m = agentDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (m) {
              const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
              return d.toLocaleDateString("en-GB", {
                weekday: "short",
                day: "2-digit",
                month: "short",
                year: "numeric",
              });
            }
            return agentDate;
          }
          if (agentPeriod === "weekly") {
            return `Week: ${getWeekRangeLabel(agentDate)}`;
          }
          if (agentPeriod === "monthly") {
            const m = agentMonth.match(/^(\d{4})-(\d{2})$/);
            if (m) {
              const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
              return d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
            }
            return agentMonth;
          }
          if (agentPeriod === "quarterly") {
            return `Q${agentQuarter} ${agentYear}`;
          }
          if (agentPeriod === "yearly") {
            return `Year ${agentYear}`;
          }
          if (agentPeriod === "custom") {
            return `${agentStartDate || "..."} → ${agentEndDate || "..."}`;
          }
          return agentPeriod;
        })();

        const periodTabs: { id: AgentPeriod; label: string }[] = [
          { id: "daily", label: "Day-wise" },
          { id: "weekly", label: "Week-wise" },
          { id: "monthly", label: "Month-wise" },
          { id: "quarterly", label: "Quarterly" },
          { id: "yearly", label: "Year-wise" },
          { id: "custom", label: "Custom Range" },
          { id: "all", label: "All Time" },
        ];

        return (
        <div className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Agent Performance (Based on Number of Bookings)
            </h4>
            <div className="flex flex-wrap bg-secondary/50 p-0.5 rounded-lg border border-border self-start lg:self-center gap-0.5">
              {periodTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAgentPeriod(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-[10px] font-semibold transition-all cursor-pointer ${
                    agentPeriod === tab.id
                      ? "bg-card text-foreground shadow-sm border border-border/40"
                      : "text-muted-foreground hover:text-foreground border border-transparent"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Historical Date / Month / Quarter / Year / Custom Range Picker Bar */}
          {agentPeriod !== "all" && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 bg-card border border-border/80 rounded-xl shadow-2xs text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Calendar size={14} className="text-primary shrink-0" />

                {agentPeriod === "daily" && (
                  <>
                    <button
                      type="button"
                      onClick={() => shiftDay(-1)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Previous Day"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <input
                      type="date"
                      value={agentDate}
                      onChange={(e) => setAgentDate(e.target.value)}
                      className="bg-background border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    <button
                      type="button"
                      onClick={() => shiftDay(1)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Next Day"
                    >
                      <ChevronRight size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgentDate(toYMD(new Date()))}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-secondary/50 hover:bg-secondary text-foreground border border-border/60 cursor-pointer"
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const y = new Date();
                        y.setDate(y.getDate() - 1);
                        setAgentDate(toYMD(y));
                      }}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-secondary/50 hover:bg-secondary text-foreground border border-border/60 cursor-pointer"
                    >
                      Yesterday
                    </button>
                  </>
                )}

                {agentPeriod === "weekly" && (
                  <>
                    <button
                      type="button"
                      onClick={() => shiftDay(-7)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Previous Week"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <input
                      type="date"
                      value={agentDate}
                      onChange={(e) => setAgentDate(e.target.value)}
                      className="bg-background border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      title="Pick any day inside the desired week"
                    />
                    <button
                      type="button"
                      onClick={() => shiftDay(7)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Next Week"
                    >
                      <ChevronRight size={14} />
                    </button>
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      ({getWeekRangeLabel(agentDate)})
                    </span>
                    <button
                      type="button"
                      onClick={() => setAgentDate(toYMD(new Date()))}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-secondary/50 hover:bg-secondary text-foreground border border-border/60 cursor-pointer"
                    >
                      This Week
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const w = new Date();
                        w.setDate(w.getDate() - 7);
                        setAgentDate(toYMD(w));
                      }}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-secondary/50 hover:bg-secondary text-foreground border border-border/60 cursor-pointer"
                    >
                      Last Week
                    </button>
                  </>
                )}

                {agentPeriod === "monthly" && (
                  <>
                    <button
                      type="button"
                      onClick={() => shiftMonth(-1)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Previous Month"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <input
                      type="month"
                      value={agentMonth}
                      onChange={(e) => setAgentMonth(e.target.value)}
                      className="bg-background border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    <button
                      type="button"
                      onClick={() => shiftMonth(1)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Next Month"
                    >
                      <ChevronRight size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgentMonth(toYM(new Date()))}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-secondary/50 hover:bg-secondary text-foreground border border-border/60 cursor-pointer"
                    >
                      This Month
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const lm = new Date();
                        lm.setMonth(lm.getMonth() - 1);
                        setAgentMonth(toYM(lm));
                      }}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 cursor-pointer"
                    >
                      Last Month
                    </button>
                  </>
                )}

                {agentPeriod === "quarterly" && (
                  <>
                    <select
                      value={agentYear}
                      onChange={(e) => setAgentYear(Number(e.target.value))}
                      className="bg-background border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      {yearOptions.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4].map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setAgentQuarter(q)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-all cursor-pointer ${
                            agentQuarter === q
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-secondary/50 text-muted-foreground border-border hover:text-foreground"
                          }`}
                        >
                          Q{q}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {agentPeriod === "yearly" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAgentYear((y) => y - 1)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Previous Year"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <select
                      value={agentYear}
                      onChange={(e) => setAgentYear(Number(e.target.value))}
                      className="bg-background border border-border rounded-lg px-3 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      {yearOptions.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setAgentYear((y) => y + 1)}
                      className="p-1 rounded-md bg-secondary/60 hover:bg-secondary text-foreground transition-colors cursor-pointer"
                      title="Next Year"
                    >
                      <ChevronRight size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgentYear(currentYear)}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-secondary/50 hover:bg-secondary text-foreground border border-border/60 cursor-pointer"
                    >
                      This Year ({currentYear})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgentYear(currentYear - 1)}
                      className="px-2 py-1 rounded-md text-[10px] font-bold bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 cursor-pointer"
                    >
                      Last Year ({currentYear - 1})
                    </button>
                  </>
                )}

                {agentPeriod === "custom" && (
                  <>
                    <span className="text-[11px] font-bold text-muted-foreground">From:</span>
                    <input
                      type="date"
                      value={agentStartDate}
                      onChange={(e) => setAgentStartDate(e.target.value)}
                      className="bg-background border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    <span className="text-[11px] font-bold text-muted-foreground">To:</span>
                    <input
                      type="date"
                      value={agentEndDate}
                      onChange={(e) => setAgentEndDate(e.target.value)}
                      className="bg-background border border-border rounded-lg px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </>
                )}
              </div>

              <div className="text-[11px] font-bold text-muted-foreground">
                Showing: <span className="text-foreground">{agentPeriodLabel}</span>
                {" · "}
                <span className="text-primary">{totalAgentBookings} booking(s)</span>
              </div>
            </div>
          )}

          {/* Bookings by Agent Vertical Bar Chart */}
          {agentStatsLoading ? (
            <div className="bg-card border border-border/80 rounded-xl p-10 shadow-sm text-center text-xs text-muted-foreground">
              Loading agent performance for {agentPeriodLabel}...
            </div>
          ) : sortedAgents.length > 0 ? (
            <div className="bg-card border border-border/80 rounded-xl p-4 shadow-sm">
              <h5 className="text-[11px] font-bold text-foreground mb-3 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                  Bookings by Agent – {agentPeriodLabel}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                  Total: {totalAgentBookings} booking(s)
                </span>
              </h5>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={sortedAgents}
                    margin={{ top: 15, right: 10, left: 10, bottom: 5 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      className="stroke-border/40"
                    />
                    <XAxis
                      dataKey="name"
                      type="category"
                      className="text-[10px] text-muted-foreground font-semibold"
                      tickLine={false}
                    />
                    <YAxis
                      type="number"
                      className="text-[10px] text-muted-foreground"
                      allowDecimals={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--card)",
                        borderColor: "var(--border)",
                        borderRadius: "8px",
                        fontSize: "11px",
                      }}
                    />
                    <Bar
                      dataKey="bookingsCount"
                      fill="rgb(99, 102, 241)"
                      radius={[4, 4, 0, 0]}
                      barSize={24}
                    >
                      <LabelList
                        dataKey="bookingsCount"
                        position="top"
                        className="fill-foreground text-[10px] font-bold"
                        formatter={(val: any) => (Number(val) > 0 ? val : "")}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="bg-card border border-dashed border-border rounded-xl p-8 text-center text-xs text-muted-foreground">
              No agent bookings recorded for <strong className="text-foreground">{agentPeriodLabel}</strong>.
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Column 1: Top Performing */}
            <div className="p-4 bg-card border border-emerald-500/20 rounded-xl space-y-3 shadow-sm">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold border-b border-border pb-1.5 uppercase tracking-wider text-[10px]">
                <span className="p-1 rounded bg-emerald-500/10">
                  <TrendingUp size={12} />
                </span>
                <span>Top Performers</span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto divide-y divide-border/40">
                {topAgents.length > 0 ? (
                  topAgents.map((a) => (
                    <div
                      key={a.id}
                      className="pt-2 first:pt-0 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-foreground">{a.name}</p>
                        <p className="text-[9px] text-muted-foreground">
                          {a.bookingsCount} booking(s)
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center py-4 text-muted-foreground italic text-[10px]">
                    No top performers recorded
                  </p>
                )}
              </div>
            </div>

            {/* Column 2: Average Performing */}
            <div className="p-4 bg-card border border-blue-500/20 rounded-xl space-y-3 shadow-sm">
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 font-bold border-b border-border pb-1.5 uppercase tracking-wider text-[10px]">
                <span className="p-1 rounded bg-blue-500/10">
                  <TrendingUp size={12} />
                </span>
                <span>Average Performers</span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto divide-y divide-border/40">
                {avgAgents.length > 0 ? (
                  avgAgents.map((a) => (
                    <div
                      key={a.id}
                      className="pt-2 first:pt-0 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-foreground">{a.name}</p>
                        <p className="text-[9px] text-muted-foreground">
                          {a.bookingsCount} booking(s)
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center py-4 text-muted-foreground italic text-[10px]">
                    No average performers recorded
                  </p>
                )}
              </div>
            </div>

            {/* Column 3: Least Performing */}
            <div className="p-4 bg-card border border-rose-500/20 rounded-xl space-y-3 shadow-sm">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold border-b border-border pb-1.5 uppercase tracking-wider text-[10px]">
                <span className="p-1 rounded bg-rose-500/10">
                  <TrendingUp size={12} className="rotate-180" />
                </span>
                <span>Least Performers</span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto divide-y divide-border/40">
                {leastAgents.length > 0 ? (
                  leastAgents.map((a) => (
                    <div
                      key={a.id}
                      className="pt-2 first:pt-0 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-foreground">{a.name}</p>
                        <p className="text-[9px] text-muted-foreground">
                          {a.bookingsCount} booking(s)
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center py-4 text-muted-foreground italic text-[10px]">
                    No least performers recorded
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Customer Pending Bookings Modal (Admin only) */}
      {isAdmin && (
        <Modal
          isOpen={isPendingModalOpen}
          onClose={() => setIsPendingModalOpen(false)}
          title="Customer Pending Bookings"
          maxWidth="6xl"
        >
          <div className="space-y-4">
            {/* Top Bar: Filters & Summary */}
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3 bg-secondary/30 p-3 rounded-lg border border-border">
              {/* Period tabs */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] font-semibold text-muted-foreground mr-1">Period:</span>
                {(["all", "daily", "weekly", "monthly", "quarterly", "yearly"] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => setPendingPeriod(p)}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-semibold capitalize transition-all ${
                      pendingPeriod === p
                        ? "bg-card text-foreground shadow-sm border border-border/60"
                        : "text-muted-foreground hover:text-foreground border border-transparent"
                    }`}
                  >
                    {p === "all" ? "All Time" : p}
                  </button>
                ))}
              </div>

              {/* Total summary badge */}
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold block">Total Pending</span>
                  <span className="text-sm font-extrabold text-amber-600 dark:text-amber-400">
                    {formatCurrency(pendingData?.totalPendingAmount ?? 0)}
                  </span>
                </div>
                <div className="text-right pl-3 border-l border-border">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold block">Bookings</span>
                  <span className="text-sm font-extrabold text-foreground">
                    {pendingData?.count ?? 0}
                  </span>
                </div>
              </div>
            </div>

            {/* Search Box */}
            <div className="relative">
              <Search className="absolute left-3 top-2.5 text-muted-foreground" size={14} />
              <input
                type="text"
                placeholder="Search by Reference, Customer Name, Email, Phone, or Agent..."
                value={pendingSearch}
                onChange={(e) => setPendingSearch(e.target.value)}
                className="w-full bg-card border border-border rounded-lg pl-9 pr-14 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              {pendingSearch && (
                <button
                  onClick={() => setPendingSearch("")}
                  className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground text-[11px] font-medium"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Bookings Table */}
            <div className="border border-border rounded-lg overflow-hidden bg-card">
              <div className="overflow-x-auto max-h-[55vh]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-secondary/60 text-[11px] font-bold text-muted-foreground uppercase tracking-wider sticky top-0 z-10 border-b border-border">
                    <tr>
                      <th className="py-2.5 px-3">Booking Ref</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Agent</th>
                      <th className="py-2.5 px-3 text-right">Total Price</th>
                      <th className="py-2.5 px-3 text-right">Paid</th>
                      <th className="py-2.5 px-3 text-right">Pending Balance</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {pendingLoading ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-muted-foreground animate-pulse">
                          Loading pending customer bookings...
                        </td>
                      </tr>
                    ) : !pendingData?.bookings || pendingData.bookings.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-muted-foreground">
                          No pending customer bookings found.
                        </td>
                      </tr>
                    ) : (
                      pendingData.bookings.map((booking: any) => (
                        <tr
                          key={booking.id}
                          className="hover:bg-secondary/30 transition-colors"
                        >
                          <td className="py-2.5 px-3 font-semibold text-primary whitespace-nowrap">
                            {booking.bookingReference}
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                            {booking.bookingDate
                              ? new Date(booking.bookingDate).toLocaleDateString("en-GB", { timeZone: "Europe/London" })
                              : "N/A"}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-foreground">{booking.customerName}</div>
                            {(booking.customerPhone !== "N/A" || booking.customerEmail !== "N/A") && (
                              <div className="text-[10px] text-muted-foreground">
                                {booking.customerPhone !== "N/A" ? booking.customerPhone : ""}
                                {booking.customerPhone !== "N/A" && booking.customerEmail !== "N/A" ? " • " : ""}
                                {booking.customerEmail !== "N/A" ? booking.customerEmail : ""}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground">
                            {booking.agentName}
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium text-foreground whitespace-nowrap">
                            {formatCurrency(booking.totalPrice)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                            {formatCurrency(booking.paidAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                            {formatCurrency(booking.pendingAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                booking.paymentStatus === "PARTIALLY_PAID"
                                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                                  : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                              }`}
                            >
                              {booking.paymentStatus}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedBookingId(booking.id);
                                setSelectedBookingRef(booking.bookingReference);
                              }}
                              className="px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary rounded text-[11px] font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer"
                              title={`Open Booking #${booking.bookingReference}`}
                            >
                              View <Eye size={11} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex justify-between items-center pt-2">
              <span className="text-[11px] text-muted-foreground">
                Showing {pendingData?.bookings?.length ?? 0} bookings with outstanding customer balances
              </span>
              <button
                type="button"
                onClick={() => setIsPendingModalOpen(false)}
                className="px-4 py-1.5 bg-secondary hover:bg-secondary/80 text-foreground font-semibold rounded-lg text-xs transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Direct Booking Details Modal */}
      {selectedBookingId && (
        <BookingManager
          isOpen={!!selectedBookingId}
          bookingId={selectedBookingId}
          bookingReference={selectedBookingRef || undefined}
          onClose={() => {
            setSelectedBookingId(null);
            setSelectedBookingRef(null);
            queryClient.invalidateQueries({ queryKey: ["cancellation-deadlines"] });
          }}
        />
      )}
    </div>
  );
}
