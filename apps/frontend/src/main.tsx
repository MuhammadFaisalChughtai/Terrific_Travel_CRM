import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { useThemeStore } from "./store/theme.store";
import "./index.css";

import DashboardLayout from "./layouts/DashboardLayout";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Dashboard from "./pages/Dashboard";
import Flights from "./pages/Flights";
import Hotels from "./pages/Hotels";
import Tours from "./pages/Tours";
import Bookings from "./pages/Bookings";
import Payments from "./pages/Payments";
// import Reports from "./pages/Reports";
import Notifications from "./pages/Notifications";
import Settings from "./pages/Settings";
import AgentPage from "./pages/Agent";
import VendorPage from "./pages/Vendor";
import LedgerPage from "./pages/Ledger";
import InvoicesPage from "./pages/Invoices";
import InvoiceTemplatesPage from "./pages/InvoiceTemplates";
import PassengerForm from "./pages/PassengerForm";
import UsersPage from "./pages/Users";
import Attendance from "./pages/Attendance";
import AgentMargins from "./pages/AgentMargins";
import BookedServices from "./pages/BookedServices";
import LeadsPage from "./pages/Leads";
import PayrollPage from "./pages/Payroll";
import IssuancePage from "./pages/Issuance";
import SecurityAuditPage from "./pages/SecurityAudit";
import CatalogPage from "./pages/Catalog";
import FreeCancellationPage from "./pages/FreeCancellationPage";
import PendingPaymentsPage from "./pages/PendingPayments";
import SalesTargetsPage from "./pages/SalesTargets";
import { PermissionRoute } from "./components/PermissionRoute";
import { useAuthStore } from "./store/auth.store";
import { apiClient } from "./api/client";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 30000,
      retry: 1,
    },
  },
});

function useSilentRefresh() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const refreshToken = useAuthStore((state) => state.refreshToken);
  const clearAuth = useAuthStore((state) => state.clearAuth);

  useEffect(() => {
    if (!accessToken || !refreshToken) return;

    const parseJwt = (token: string) => {
      try {
        const base64Url = token.split(".")[1];
        const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
        const jsonPayload = decodeURIComponent(
          window.atob(base64)
            .split("")
            .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
            .join("")
        );
        return JSON.parse(jsonPayload);
      } catch (e) {
        return null;
      }
    };

    const payload = parseJwt(accessToken);
    if (!payload || !payload.exp) return;

    const expTime = payload.exp * 1000;
    const timeLeft = expTime - Date.now();
    
    // Refresh 1 minute before expiration. If already close, refresh in 2 seconds.
    const refreshBuffer = 60 * 1000; 
    const delay = Math.max(2000, timeLeft - refreshBuffer);

    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.post("/auth/refresh", { refreshToken });
        const newTokens = res.data.data;
        useAuthStore.setState({
          accessToken: newTokens.accessToken,
          refreshToken: newTokens.refreshToken,
        });
      } catch (err) {
        clearAuth();
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [accessToken, refreshToken, clearAuth]);
}

function useSyncUserPermissions() {
  const accessToken = useAuthStore((state) => state.accessToken);

  useEffect(() => {
    if (!accessToken) return;

    let cancelled = false;
    const syncMe = async () => {
      try {
        const res = await apiClient.get("/auth/me");
        const freshUser = res.data?.data;
        if (!cancelled && freshUser) {
          const currentUser = useAuthStore.getState().user;
          if (currentUser) {
            useAuthStore.setState({
              user: {
                ...currentUser,
                ...freshUser,
                roles: freshUser.roles || currentUser.roles,
                permissions: freshUser.permissions || currentUser.permissions,
              },
            });
          }
        }
      } catch {
        // Ignore transient sync errors; axios interceptor handles 401/403
      }
    };

    syncMe();
    window.addEventListener("focus", syncMe);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", syncMe);
    };
  }, [accessToken]);
}

function AppRouter() {
  const theme = useThemeStore((state) => state.theme);
  const user = useAuthStore((state) => state.user);

  useSilentRefresh();
  useSyncUserPermissions();

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
  }, [theme]);

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={!user ? <Login /> : <Navigate to="/" />}
        />
        {/* <Route path="/register" element={!user ? <Register /> : <Navigate to="/" />} /> */}

        <Route
          path="/"
          element={user ? <DashboardLayout /> : <Navigate to="/login" />}
        >
          <Route index element={<Dashboard />} />
          <Route path="flights" element={<Flights />} />
          <Route path="hotels" element={<Hotels />} />
          <Route path="tours" element={<Tours />} />
          <Route
            path="bookings"
            element={
              <PermissionRoute permission={["bookings:read", "bookings:read_own"]}>
                <Bookings />
              </PermissionRoute>
            }
          />
          <Route
            path="issuance"
            element={
              <PermissionRoute permission={["issuance:manage", "bookings:read", "bookings:read_own"]}>
                <IssuancePage />
              </PermissionRoute>
            }
          />
          <Route
            path="payments"
            element={
              <PermissionRoute permission={["payments:read", "payments:approve", "bookings:read", "bookings:read_own"]}>
                <Payments />
              </PermissionRoute>
            }
          />
          <Route path="notifications" element={<Notifications />} />
          <Route
            path="settings"
            element={
              <PermissionRoute permission={["settings:manage", "roles:manage"]}>
                <Settings />
              </PermissionRoute>
            }
          />
          <Route
            path="agent"
            element={
              <PermissionRoute permission={["agents:read", "agents:manage"]}>
                <AgentPage />
              </PermissionRoute>
            }
          />
          <Route
            path="vendors"
            element={
              <PermissionRoute permission="vendors:read">
                <VendorPage />
              </PermissionRoute>
            }
          />
          <Route
            path="ledger"
            element={
              <PermissionRoute permission="ledger:read">
                <LedgerPage />
              </PermissionRoute>
            }
          />
          <Route
            path="invoices"
            element={
              <PermissionRoute permission="invoices:read">
                <InvoicesPage />
              </PermissionRoute>
            }
          />
          <Route
            path="invoice-templates"
            element={
              <PermissionRoute permission="settings:manage">
                <InvoiceTemplatesPage />
              </PermissionRoute>
            }
          />
          <Route
            path="users"
            element={
              <PermissionRoute permission={["users:read", "users:manage", "roles:manage"]}>
                <UsersPage />
              </PermissionRoute>
            }
          />
          <Route
            path="attendance"
            element={
              <PermissionRoute permission={["attendance:read", "attendance:log", "attendance:manage"]}>
                <Attendance />
              </PermissionRoute>
            }
          />
          <Route
            path="agent-margins"
            element={
              <PermissionRoute permission={["margins:view", "margins:calculate"]}>
                <AgentMargins />
              </PermissionRoute>
            }
          />
          <Route
            path="booked-services"
            element={
              <PermissionRoute permission={["services:read", "services:manage", "bookings:read", "bookings:read_own"]}>
                <BookedServices />
              </PermissionRoute>
            }
          />
          <Route
            path="leads"
            element={
              <PermissionRoute permission="leads:read">
                <LeadsPage />
              </PermissionRoute>
            }
          />
          <Route
            path="payroll"
            element={
              <PermissionRoute permission={["payroll:read", "payroll:manage"]}>
                <PayrollPage />
              </PermissionRoute>
            }
          />
          <Route
            path="security-audit"
            element={
              <PermissionRoute permission="security:audit">
                <SecurityAuditPage />
              </PermissionRoute>
            }
          />
          <Route
            path="catalog"
            element={
              <PermissionRoute permission="catalog:manage">
                <CatalogPage />
              </PermissionRoute>
            }
          />
          <Route
            path="cancellation-deadlines"
            element={
              <PermissionRoute permission={["bookings:read", "bookings:adjust_price"]}>
                <FreeCancellationPage />
              </PermissionRoute>
            }
          />
          <Route path="free-cancellation" element={<Navigate to="/cancellation-deadlines" replace />} />
          <Route
            path="pending-payments"
            element={
              <PermissionRoute permission={["bookings:read", "bookings:read_own"]}>
                <PendingPaymentsPage />
              </PermissionRoute>
            }
          />
          <Route
            path="sales-targets"
            element={
              <PermissionRoute permission={["targets:view_own", "targets:manage_team", "targets:manage_all"]}>
                <SalesTargetsPage />
              </PermissionRoute>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" />} />

        {/* Public — no auth required */}
        <Route path="/passenger-form/:token" element={<PassengerForm />} />
      </Routes>
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            width: "400px", // Set your desired width here
            maxWidth: "100vw", // Prevents overflow on small mobile screens
          },
        }}
        theme={theme as "light" | "dark" | "system"}
        closeButton
        richColors
      />
    </BrowserRouter>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AppRouter />
    </QueryClientProvider>
  </React.StrictMode>,
);
