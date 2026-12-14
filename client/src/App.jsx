import React, { Suspense, lazy, useEffect } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import AppErrorBoundary from "./components/common/AppErrorBoundary";
import { hasPassengerSession } from "./services/secureSession";

// The legacy trips page, admin and staff screens load on demand, so the
// passenger app and landing page no longer download their code up front.
const Trips = lazy(() => import("./pages/Trips"));

// Passenger app screens also load on demand, so the public landing page
// only downloads the code it shows. The stylesheets stay in the main bundle
// in their original order (see below), so nothing looks different.
const lazyNamed = (load, name) => lazy(() => load().then(module => ({ default: module[name] })));
const loadMobileState = () => import("./pages/passenger/mobile/MobileState");
const loadMobileAuth = () => import("./pages/passenger/mobile/MobileAuth");
const loadMobileBooking = () => import("./pages/passenger/mobile/MobileBooking");
const loadMobileAccount = () => import("./pages/passenger/mobile/MobileAccount");
const MobileApp = lazy(loadMobileState);
const ClientLogin = lazyNamed(loadMobileAuth, "ClientLogin");
const ClientRegister = lazyNamed(loadMobileAuth, "ClientRegister");
const ClientReset = lazyNamed(loadMobileAuth, "ClientReset");
const ClientDashboard = lazyNamed(loadMobileBooking, "ClientDashboard");
const ClientSchedule = lazyNamed(loadMobileBooking, "ClientSchedule");
const ClientBook = lazyNamed(loadMobileBooking, "ClientBook");
const ClientPayment = lazyNamed(loadMobileBooking, "ClientPayment");
const ClientID = lazyNamed(loadMobileBooking, "ClientID");
const ClientHistory = lazyNamed(loadMobileAccount, "ClientHistory");
const ClientConfirmation = lazyNamed(loadMobileAccount, "ClientConfirmation");
const ClientPass = lazyNamed(loadMobileAccount, "ClientPass");
const ClientProfile = lazyNamed(loadMobileAccount, "ClientProfile");
const ClientEditProfile = lazyNamed(loadMobileAccount, "ClientEditProfile");
const ClientLanguage = lazyNamed(loadMobileAccount, "ClientLanguage");
const ClientNotifications = lazyNamed(loadMobileAccount, "ClientNotifications");
const ClientAge = lazyNamed(loadMobileAccount, "ClientAge");
const ClientGender = lazyNamed(loadMobileAccount, "ClientGender");
const ClientSplash = lazy(() => import("./pages/passenger/mobile/MobileSplash"));
import "./pages/passenger/mobile/Mobile.css";
import "./pages/passenger/mobile/MobileSplash.css";

import LandingPage from "./pages/public/LandingPage";
import GetApp from "./pages/public/GetApp";
import NotFound from "./pages/public/NotFound";

// Styles of the on-demand admin and staff screens stay in the main stylesheet,
// in their original order, so every page looks exactly as before.
import "./pages/Staff/Staff.css";
import "@fontsource-variable/geist";
import "./pages/Admin/AdminDesktop.css";
import "./pages/Admin/PaymentVerification.css";
import "./components/operations/Operations.css";
const AdminRegister = lazy(() => import("./pages/Admin/AdminRegister"));
const AdminLogin = lazy(() => import("./pages/Admin/AdminLogin"));
const AdminForgotPassword = lazy(() => import("./pages/Admin/AdminPasswordRecovery").then(module => ({ default: module.AdminForgotPassword })));
const AdminResetPassword = lazy(() => import("./pages/Admin/AdminPasswordRecovery").then(module => ({ default: module.AdminResetPassword })));
const AdminWorkspace = lazy(() => import("./pages/Admin/AdminWorkspace"));
const AdminPreview = lazy(() => import("./pages/Admin/AdminPreview"));

const StaffLogin = lazy(() => import("./pages/Staff/StaffLogin"));
const StaffWorkspace = lazy(() => import("./pages/Staff/StaffWorkspace"));
const StaffPreview = lazy(() => import("./pages/Staff/StaffPreview"));

const testingAPK = import.meta.env.VITE_TEST_APK === "true";
const previewHost = import.meta.env.DEV || testingAPK
    || ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const localPreview = import.meta.env.VITE_STAFF_PREVIEW === "true" && previewHost;
const localAdminPreview = import.meta.env.VITE_ADMIN_PREVIEW === "true"
    && previewHost;
const localClientPreview = import.meta.env.VITE_CLIENT_PREVIEW === "true"
    && previewHost;
const mobilePages = {
login: <ClientLoginEntry />, register: <ClientRegister />, dashboard: <ClientDashboard />, schedule: <ClientSchedule />,
    'book-trip': <ClientBook />, payment: <ClientPayment />, 'maya-payment': <ClientPayment />, confirmation: <ClientConfirmation />,
    bookings: <ClientHistory tickets />, history: <ClientHistory />, 'boarding-pass': <ClientPass />, profile: <ClientProfile />,
    'edit-profile': <ClientEditProfile />, language: <ClientLanguage />, notifications: <ClientNotifications />,
    'reset-password': <ClientReset />, 'reset-sent': <ClientReset />, 'passenger-age': <ClientAge />, 'passenger-gender': <ClientGender />, splash: <ClientSplash />,
    'id-photo': <ClientID />, 'id-review': <ClientID />, 'id-required': <ClientID />, 'id-status': <ClientID />,
    'id-approved': <ClientID />, 'id-attention': <ClientID />
};

const ANDROID_RELEASE_URL =
    "https://github.com/ztan-sh/iloilo-guimaras/releases/latest/download/GuimarasGo.apk";

function ApkDownloadRedirect() {
    useEffect(() => {
        window.location.replace(ANDROID_RELEASE_URL);
    }, []);

    return <main role="status" style={{ padding: "2rem", textAlign: "center" }}>
        Opening the GuimarasGo Android download…
    </main>;
}

// Auto-login: when the Android app opens with a saved session, go straight to
// the passenger dashboard; the session is checked there (useSessionRestore).
function AppHome() {
    if (Capacitor.isNativePlatform() && hasPassengerSession()) return <Navigate to="/dashboard" replace />;
    return <LandingPage />;
}

function ClientLoginEntry() {
    return <ClientLogin />;
}

function App() {
    return (
        <AppErrorBoundary>
            <Suspense fallback={null}>
            <Routes>

            {/* =========================================
                PUBLIC LANDING PAGE
            ========================================= */}
            <Route
                path="/"
                element={testingAPK && localClientPreview
                    ? <Navigate to="/preview/client/dashboard" replace />
                    : <AppHome />}
            />

            {/* Public APK link used by the landing page QR code. */}
            <Route path="/download" element={<ApkDownloadRedirect />} />

            {/* GET THE APP */}
            <Route
                path="/get-app"
                element={<GetApp />}
            />

            {/* =========================================
                PASSENGER / TOURIST
            ========================================= */}

            <Route element={<MobileApp />}>
                {Object.entries(mobilePages).map(([path, element]) => <Route key={path} path={`/${path}`} element={element} />)}
            </Route>
            {localClientPreview && <Route path="/preview/client" element={<MobileApp preview />}>
                <Route index element={<Navigate to="dashboard" replace />} />
                {Object.entries(mobilePages).map(([path, element]) => <Route key={path} path={path} element={element} />)}
            </Route>}

            {/* TRIPS */}
            <Route
                path="/trips"
                element={<Trips />}
            />

            {/* =========================================
                ADMIN
            ========================================= */}

            {/* ADMIN REGISTER */}
            <Route
                path="/admin-register"
                element={<AdminRegister />}
            />

            {/* ADMIN LOGIN */}
            <Route
                path="/admin-login"
                element={<AdminLogin />}
            />
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/admin/forgot-password" element={<AdminForgotPassword />} />
            <Route path="/admin/reset-password" element={<AdminResetPassword />} />
            <Route path="/admin/*" element={<AdminWorkspace />} />
            {localAdminPreview && <Route path="/preview/admin" element={<AdminPreview />}>
                <Route path="login" element={<AdminLogin />} />
                <Route path="*" element={<AdminWorkspace />} />
            </Route>}

            {/* ADMIN DASHBOARD */}
            <Route
                path="/admin-dashboard"
                element={<Navigate to="/admin/overview" replace />}
            />

            {/* =========================================
                STAFF
            ========================================= */}

            {/* STAFF LOGIN */}
            <Route
                path="/staff/login"
                element={<StaffLogin />}
            />

            {/* STAFF QR SCANNER */}
            <Route
                path="/staff/*"
                element={<StaffWorkspace />}
            />

            {localPreview && <Route path="/preview/staff" element={<StaffPreview />}>
                <Route path="login" element={<StaffLogin />} />
                <Route path="*" element={<StaffWorkspace />} />
            </Route>}

            <Route path="*" element={<NotFound />} />

            </Routes>
            </Suspense>
        </AppErrorBoundary>
    );
}

export default App;
