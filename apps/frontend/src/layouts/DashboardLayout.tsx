import React, { useState, useEffect } from "react";
import { Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../store/auth.store";
import { usePermission } from "../hooks/usePermission";
import { apiClient } from "../api/client";
import { useThemeStore } from "../store/theme.store";
import { useDashboardStore } from "../store/dashboard.store";
import { useNotificationStore } from "../store/notification.store";
import { toast } from "sonner";
import {
  LayoutDashboard,
  PieChart,
  Plane,
  Hotel,
  Map,
  CalendarRange,
  Compass,
  CreditCard,
  BarChart3,
  Settings,
  Bell,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  User,
  Users,
  Store,
  BookOpen,
  FileText,
  Layers,
  DollarSign,
  Clock,
  Calculator,
  ArrowRightLeft,
  UserCheck,
  ShieldAlert,
  Receipt,
  Ticket,
  Coffee,
  BookMarked,
  AlertTriangle,
  Target,
} from "lucide-react";

const NavbarClocks = React.memo(function NavbarClocks() {
  const [clocks, setClocks] = useState({ uk: "", pkt: "" });

  useEffect(() => {
    const updateNavbarClocks = () => {
      if (document.hidden) return;
      const now = new Date();
      const uk = now.toLocaleTimeString("en-GB", {
        timeZone: "Europe/London",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
      const pkt = now.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Karachi",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
      setClocks((prev) =>
        prev.uk === uk && prev.pkt === pkt ? prev : { uk, pkt },
      );
    };
    updateNavbarClocks();
    const interval = setInterval(updateNavbarClocks, 15000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="hidden sm:flex items-center gap-2 bg-secondary/80 dark:bg-secondary/40 border border-border/80 rounded-xl px-3 py-1.5 text-xs font-semibold shadow-inner">
      <div className="flex items-center gap-1.5 pr-2.5 border-r border-border/60">
        <span className="text-xs">🇬🇧</span>
        <span className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">UK:</span>
        <span className="font-bold font-mono text-foreground text-xs">{clocks.uk || "—"}</span>
      </div>
      <div className="flex items-center gap-1.5 pl-0.5">
        <span className="text-xs">🇵🇰</span>
        <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">PKT:</span>
        <span className="font-bold font-mono text-emerald-700 dark:text-emerald-300 text-xs">{clocks.pkt || "—"}</span>
      </div>
    </div>
  );
});

export default function DashboardLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const { can } = usePermission();

  const { data: pendingApprovals } = useQuery({
    queryKey: ["payment-requests", "PENDING"],
    queryFn: async () => {
      const res = await apiClient.get("/payments/requests?status=PENDING");
      return res.data.data;
    },
    enabled:
      !!user &&
      (can(["payments:read", "payments:approve"]) ||
        user.roles.includes("ADMIN") ||
        user.roles.includes("SUPER_ADMIN")),
  });

  const { data: pendingRefundRequests } = useQuery({
    queryKey: ["refund-requests", "pending_approval", "badge"],
    queryFn: async () => {
      const res = await apiClient.get(
        "/refund-requests?status=pending_approval&limit=1",
      );
      return res.data.data;
    },
    enabled: !!user,
  });

  const totalPendingRequestsCount =
    (Array.isArray(pendingApprovals) ? pendingApprovals.length : 0) +
    (pendingRefundRequests?.total || 0);

  const { data: cancellationData } = useQuery<{
    counts?: { danger?: number };
  }>({
    queryKey: ["cancellation-deadlines"],
    queryFn: async () => {
      const res = await apiClient.get("/dashboard/cancellation-deadlines");
      return res.data.data;
    },
    enabled: !!user,
    staleTime: 60000,
    refetchInterval: 120000,
    refetchIntervalInBackground: false,
  });

  const urgentDangerCount = cancellationData?.counts?.danger || 0;

  const { data: missingHotelData } = useQuery<{
    counts?: { total?: number };
  }>({
    queryKey: ["missing-hotel-confirmations"],
    queryFn: async () => {
      const res = await apiClient.get("/dashboard/missing-hotel-confirmations");
      return res.data.data;
    },
    enabled: !!user,
    staleTime: 60000,
    refetchInterval: 120000,
    refetchIntervalInBackground: false,
  });

  const urgentMissingHotelCount = missingHotelData?.counts?.total || 0;

  const { data: pendingPaymentAlertsData } = useQuery<{
    counts?: { total?: number };
  }>({
    queryKey: ["customer-pending-alerts"],
    queryFn: async () => {
      const res = await apiClient.get("/dashboard/customer-pending-alerts");
      return res.data.data;
    },
    enabled: !!user,
    staleTime: 60000,
    refetchInterval: 120000,
    refetchIntervalInBackground: false,
  });

  const urgentPendingPaymentCount = pendingPaymentAlertsData?.counts?.total || 0;

  const queryClient = useQueryClient();
  const { data: todayAttendance } = useQuery({
    queryKey: ["attendance", "today"],
    queryFn: async () => {
      const res = await apiClient.get("/attendance/today");
      return res.data.data;
    },
    enabled: !!user,
    staleTime: 30000,
    refetchInterval: 60000,
    refetchIntervalInBackground: false,
  });

  const toggleBreakMutation = useMutation({
    mutationFn: async () => {
      if (todayAttendance?.isOnBreak) {
        const res = await apiClient.post("/attendance/end-break");
        return res.data;
      } else {
        const res = await apiClient.post("/attendance/start-break");
        return res.data;
      }
    },
    onSuccess: (data: any) => {
      if (todayAttendance?.isOnBreak) {
        const added = data?.data?.addedMinutes || 0;
        toast.success(`Welcome back! Break ended (${added} min${added === 1 ? '' : 's'}).`);
      } else {
        toast.success("Break started! Enjoy your break.");
      }
      queryClient.invalidateQueries({ queryKey: ["attendance", "today"] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || "Failed to update break status");
    },
  });

  useEffect(() => {
    if (user?.id) {
      apiClient
        .get(`/users/${user.id}`)
        .then((res) => {
          if (res.data?.success && res.data?.data) {
            // Merge so we never wipe out permissions or other token-only fields
            useAuthStore.setState((state) => ({
              user: state.user
                ? { ...state.user, ...res.data.data }
                : res.data.data,
            }));
          }
        })
        .catch((err) => {
          console.error("Failed to sync user profile:", err);
        });
    }
    // Re-run whenever agentId is missing so stale sessions heal without logout
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.agentId === null || user?.agentId === undefined]);

  const theme = useThemeStore((state) => state.theme);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);

  const sidebarOpen = useDashboardStore((state) => state.sidebarOpen);
  const toggleSidebar = useDashboardStore((state) => state.toggleSidebar);

  const notifications = useNotificationStore((state) => state.notifications);
  const fetchNotifications = useNotificationStore(
    (state) => state.fetchNotifications,
  );
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    if (!user?.id) return;
    fetchNotifications();
    const interval = setInterval(() => {
      if (!document.hidden) fetchNotifications();
    }, 60000);
    return () => clearInterval(interval);
  }, [user?.id, fetchNotifications]);

  // Query agent's fines for navbar badge (scoped to current month)
  const { data: myFinesData } = useQuery({
    queryKey: ["fines", "my-fines", "navbar"],
    queryFn: async () => {
      const res = await apiClient.get("/fines/my-fines");
      return res.data.data;
    },
    enabled: !!user,
    staleTime: 60000,
    refetchInterval: 120000,
    refetchIntervalInBackground: false,
  });

  const pendingFinesList =
    myFinesData?.items?.filter((f: any) => {
      if (f.status !== "PENDING") return false;
      const fineDate = new Date(f.date);
      const now = new Date();
      return (
        fineDate.getMonth() === now.getMonth() &&
        fineDate.getFullYear() === now.getFullYear()
      );
    }) || [];

  const currentMonthFineTotal = pendingFinesList.reduce(
    (sum: number, f: any) => sum + (f.amount || 0),
    0
  );
  const currentMonthFineCurrency = pendingFinesList[0]?.currency || "GBP";

  const formatNavbarFine = (amount: number, curr: string) => {
    const code = (curr || "GBP").toUpperCase();
    const symbols: Record<string, string> = {
      GBP: "£",
      USD: "$",
      EUR: "€",
      PKR: "Rs ",
      SAR: "SAR ",
      AED: "AED ",
    };
    const symbol = symbols[code] || `${code} `;
    return `${symbol}${amount.toFixed(2)}`;
  };

  useEffect(() => {
    // Auto-close mobile drawer when route/location changes
    setIsMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleToggle = () => {
    if (window.innerWidth < 768) {
      setIsMobileOpen((prev) => !prev);
    } else {
      toggleSidebar();
    }
  };

  const userHasRole = (allowed: string[]) => {
    if (!user?.roles || !Array.isArray(user.roles)) return false;
    return user.roles.some((r) => {
      const raw = typeof r === "string" ? r : (r as any)?.name || "";
      if (!raw) return false;
      const clean = raw.toUpperCase().replace(/[\s_-]+/g, "");
      if (
        clean === "ADMIN" ||
        clean === "SUPERADMIN" ||
        clean === "ADMINISTRATOR" ||
        clean === "ROOT"
      ) {
        return (
          allowed.includes("Admin") ||
          allowed.includes("SUPERADMIN") ||
          allowed.includes("SUPER_ADMIN")
        );
      }
      if (clean === "TRAVELAGENT" || clean === "AGENT") {
        return allowed.includes("Agent") || allowed.includes("AGENT");
      }
      if (clean === "MANAGER" || clean === "BRANCHMANAGER" || clean === "FLIGHTEXECUTIVE") {
        return (
          allowed.includes("Manager") ||
          allowed.includes("MANAGER") ||
          allowed.includes("Agent") ||
          allowed.includes("AGENT") ||
          allowed.includes("Flight Executive") ||
          allowed.includes("FLIGHT_EXECUTIVE")
        );
      }
      return allowed.some(
        (a) => a.toUpperCase().replace(/[\s_-]+/g, "") === clean
      );
    });
  };

  const menuItems = [
    { name: "Dashboard", path: "/", icon: LayoutDashboard },
    {
      name: "Bookings",
      path: "/bookings",
      icon: CalendarRange,
      permission: ["bookings:read", "bookings:read_own"],
    },
    {
      name: "Issuance Board",
      path: "/issuance",
      icon: Ticket,
      permission: ["issuance:manage", "bookings:read", "bookings:read_own"],
    },
    {
      name: "Free Cancellation",
      path: "/cancellation-deadlines",
      icon: AlertTriangle,
      permission: ["bookings:read", "bookings:adjust_price"],
    },
    {
      name: "Hotel Confirmations",
      path: "/hotels",
      icon: Hotel,
      permission: ["bookings:read", "bookings:read_own", "catalog:manage"],
    },
    {
      name: "Pending Payments",
      path: "/pending-payments",
      icon: CreditCard,
      permission: ["bookings:read", "bookings:read_own"],
    },
    {
      name: "Leads Log Book",
      path: "/leads",
      icon: UserCheck,
      permission: "leads:read",
    },
    {
      name: "Upcoming Tours",
      path: "/tours",
      icon: Compass,
      permission: ["bookings:read", "catalog:manage"],
    },
    {
      name: "Invoices",
      path: "/invoices",
      icon: FileText,
      permission: "invoices:read",
    },
    {
      name: "Agent",
      path: "/agent",
      icon: Users,
      permission: ["agents:read", "agents:manage"],
      roles: ["Admin", "Manager", "Flight Executive"],
    },
    {
      name: "Vendors",
      path: "/vendors",
      icon: Store,
      permission: "vendors:read",
      roles: ["Admin"],
    },
    {
      name: "Ledger",
      path: "/ledger",
      icon: BookOpen,
      permission: "ledger:read",
      roles: ["Admin"],
    },
    {
      name: "Templates",
      path: "/invoice-templates",
      icon: Layers,
      permission: "settings:manage",
      roles: ["Admin"],
    },
    {
      name: "Users",
      path: "/users",
      icon: User,
      permission: ["users:read", "users:manage", "roles:manage"],
      roles: ["Admin"],
    },
    {
      name: "Security & DLP",
      path: "/security-audit",
      icon: ShieldAlert,
      permission: "security:audit",
      roles: ["Admin", "SuperAdmin"],
    },
    {
      name: "Refund & Payment Requests",
      path: "/payments",
      icon: DollarSign,
      permission: ["payments:read", "payments:approve", "bookings:read", "bookings:read_own"],
    },
    {
      name: "Sales Targets",
      path: "/sales-targets",
      icon: Target,
      permission: ["targets:view_own", "targets:manage_team", "targets:manage_all"],
      roles: ["Admin", "Manager", "Agent"],
    },
    {
      name: "Attendance",
      path: "/attendance",
      icon: Clock,
      permission: [
        "attendance:read",
        "attendance:log",
        "attendance:manage",
        "leaves:apply",
        "leaves:read",
        "leaves:manage",
      ],
      roles: ["Admin", "Manager", "Agent"],
    },
    {
      name: "Agent Margins",
      path: "/agent-margins",
      icon: Calculator,
      permission: ["margins:view", "margins:calculate"],
      roles: ["Admin", "Manager", "Agent"],
    },
    {
      name: "Booked Services",
      path: "/booked-services",
      icon: ArrowRightLeft,
      permission: ["services:read", "services:manage", "bookings:read", "bookings:read_own"],
      roles: ["Admin", "Manager", "Flight Executive", "Agent"],
    },
    {
      name: "Catalog",
      path: "/catalog",
      icon: BookMarked,
      permission: "catalog:manage",
      roles: ["Admin", "Manager", "Agent"],
    },
    {
      name: "Payroll",
      path: "/payroll",
      icon: Receipt,
      permission: ["payroll:read", "payroll:manage"],
      roles: ["Admin"],
    },
    {
      name: "Settings",
      path: "/settings",
      icon: Settings,
      permission: ["settings:manage", "roles:manage"],
      roles: ["Admin"],
    },
  ];

  const filteredMenuItems = menuItems.filter((item: any) => {
    if (item.permission) {
      return can(item.permission);
    }
    if (item.roles) {
      return userHasRole(item.roles);
    }
    return true;
  });

  const handleLogout = () => {
    clearAuth();
    navigate("/login");
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Mobile Backdrop Overlay */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs transition-opacity duration-300 md:hidden"
          onClick={() => setIsMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 flex flex-col bg-card border-r border-border transition-all duration-300 ease-in-out
          ${isMobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"}
          md:translate-x-0 md:shadow-none
          ${sidebarOpen ? "md:w-64" : "md:w-20"}
          w-64
        `}
      >
        <div className="flex items-center justify-between h-16 px-6 border-b border-border">
          <div className="flex items-center gap-3 overflow-hidden">
            <span className="text-2xl">✈️</span>
            {(isMobileOpen || sidebarOpen) && (
              <span className="text-lg font-bold bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent whitespace-nowrap">
                Terrific Travel
              </span>
            )}
          </div>
          {/* Close button on mobile */}
          <button
            onClick={() => setIsMobileOpen(false)}
            className="p-1.5 rounded-lg text-muted-foreground hover:bg-secondary md:hidden"
            title="Close Menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 px-4 py-6 space-y-1.5 overflow-y-auto">
          {filteredMenuItems.map((item) => {
            const isActive = location.pathname === item.path;
            const Icon = item.icon;
            const showFull = isMobileOpen || sidebarOpen;
            return (
              <Link
                key={item.name}
                to={item.path}
                onClick={() => setIsMobileOpen(false)}
                className={`relative flex items-center gap-4 px-4 py-3 rounded-xl transition-all ${
                  isActive
                    ? "bg-primary text-primary-foreground font-medium shadow-lg shadow-primary/20"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                <Icon size={20} className="shrink-0" />
                {showFull ? (
                  <span className="text-sm whitespace-nowrap flex-1 flex items-center justify-between w-full">
                    <span>{item.name}</span>
                    {item.name === "Refund & Payment Requests" &&
                      totalPendingRequestsCount > 0 && (
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none flex items-center justify-center ${
                            isActive ? "bg-white text-primary" : "bg-primary text-primary-foreground"
                          }`}
                        >
                          {totalPendingRequestsCount}
                        </span>
                      )}
                    {item.name === "Free Cancellation" &&
                      urgentDangerCount > 0 && (
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none flex items-center justify-center ${
                            isActive ? "bg-white text-rose-600" : "bg-rose-600 text-white animate-pulse"
                          }`}
                        >
                          {urgentDangerCount}
                        </span>
                      )}
                    {item.name === "Hotel Confirmations" &&
                      urgentMissingHotelCount > 0 && (
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none flex items-center justify-center ${
                            isActive ? "bg-white text-rose-600" : "bg-rose-600 text-white animate-pulse"
                          }`}
                        >
                          {urgentMissingHotelCount}
                        </span>
                      )}
                    {item.name === "Pending Payments" &&
                      urgentPendingPaymentCount > 0 && (
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none flex items-center justify-center ${
                            isActive ? "bg-white text-amber-600" : "bg-amber-600 text-white animate-pulse"
                          }`}
                        >
                          {urgentPendingPaymentCount}
                        </span>
                      )}
                  </span>
                ) : (
                  <>
                    {item.name === "Refund & Payment Requests" &&
                      totalPendingRequestsCount > 0 && (
                        <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-card shadow-sm" />
                      )}
                    {item.name === "Free Cancellation" &&
                      urgentDangerCount > 0 && (
                        <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-600 ring-2 ring-card shadow-sm animate-ping" />
                      )}
                    {item.name === "Hotel Confirmations" &&
                      urgentMissingHotelCount > 0 && (
                        <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-600 ring-2 ring-card shadow-sm animate-ping" />
                      )}
                    {item.name === "Pending Payments" &&
                      urgentPendingPaymentCount > 0 && (
                        <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-600 ring-2 ring-card shadow-sm animate-ping" />
                      )}
                  </>
                )}
              </Link>
            );
          })}
        </nav>

        {/* User profile section at the bottom */}
        <div className="p-4 border-t border-border">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="flex items-center justify-center w-10 h-10 rounded-full shrink-0 bg-primary/10 text-primary">
              <User size={20} />
            </div>
            {(isMobileOpen || sidebarOpen) && (
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">
                  {user?.firstName} {user?.lastName}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {user?.email}
                </p>
              </div>
            )}
            {(isMobileOpen || sidebarOpen) && (
              <button
                onClick={handleLogout}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              >
                <LogOut size={16} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={`flex flex-col flex-1 min-w-0 transition-all duration-300 pl-0 ${
          sidebarOpen ? "md:pl-64" : "md:pl-20"
        }`}
      >
        {/* Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between h-16 px-4 sm:px-8 bg-background/80 backdrop-blur border-b border-border">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              onClick={handleToggle}
              className="p-2 rounded-xl hover:bg-secondary text-muted-foreground"
              title="Toggle Menu"
            >
              <Menu size={20} />
            </button>
            <h1 className="text-base sm:text-lg font-bold truncate max-w-[150px] sm:max-w-none">
              {filteredMenuItems.find((m) => m.path === location.pathname)
                ?.name || "Terrific Travel"}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-4">
            {/* Live Dual Timezone Clocks (UK & Pakistan) */}
            <NavbarClocks />

            {/* Quick Break / Unbreak Control for Staff in Navbar */}
            {todayAttendance?.checkInTime && !todayAttendance?.checkOutTime && (
              <button
                onClick={() => toggleBreakMutation.mutate()}
                disabled={toggleBreakMutation.isPending}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all shadow-xs cursor-pointer ${
                  todayAttendance.isOnBreak
                    ? "bg-amber-500 text-white hover:bg-amber-600 animate-pulse border border-amber-600"
                    : "bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                }`}
                title={todayAttendance.isOnBreak ? "Click to Unbreak (Resume Work)" : "Click to Take a Break"}
              >
                <Coffee size={14} />
                <span>{todayAttendance.isOnBreak ? "Unbreak" : "Break"}</span>
              </button>
            )}

            {/* Active Fine Badge for Current Month */}
            {currentMonthFineTotal > 0 && (
              <Link
                to="/attendance"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs font-bold hover:bg-rose-100 dark:hover:bg-rose-900/80 transition-all shadow-sm"
                title="Current Month Pending Fine (Resets at month end)"
              >
                <ShieldAlert size={14} className="animate-pulse text-rose-600 dark:text-rose-400" />
                <span>Fine: {formatNavbarFine(currentMonthFineTotal, currentMonthFineCurrency)}</span>
              </Link>
            )}

            {/* Theme Toggle */}
            <button
              onClick={toggleTheme}
              className="p-2 sm:p-2.5 rounded-xl hover:bg-secondary text-muted-foreground"
            >
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>

            {/* Notifications Alert */}
            <Link
              to="/notifications"
              className="relative p-2 sm:p-2.5 rounded-xl hover:bg-secondary text-muted-foreground"
            >
              <Bell size={18} />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-destructive-foreground">
                  {unreadCount}
                </span>
              )}
            </Link>

            {/* Avatar Dropdown for mobile */}
            {!sidebarOpen && (
              <button
                onClick={handleLogout}
                className="p-2 sm:p-2.5 rounded-xl hover:bg-secondary text-muted-foreground"
                title="Logout"
              >
                <LogOut size={18} />
              </button>
            )}
          </div>
        </header>

        {/* Content Outlet */}
        <main className="flex-1 p-4 sm:p-6 md:p-8 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
