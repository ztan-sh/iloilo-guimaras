import React, { Suspense, lazy, useEffect } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import AppErrorBoundary from "./components/common/AppErrorBoundary";

// The legacy trips page, admin and staff screens load on demand, so the
// passenger app and landing page no longer download their code up front.
const Trips = lazy(() => import("./pages/Trips"));

import MobileApp from "./pages/passenger/mobile/MobileState";
import { ClientLogin, ClientRegister, ClientReset } from "./pages/passenger/mobile/MobileAuth";
import { ClientDashboard, ClientSchedule, ClientBook, ClientPayment, ClientID } from "./pages/passenger/mobile/MobileBooking";
import { ClientHistory, ClientConfirmation, ClientPass, ClientProfile, ClientEditProfile, ClientLanguage, ClientNotifications, ClientAge, ClientGender } from "./pages/passenger/mobile/MobileAccount";
import ClientSplash from "./pages/passenger/mobile/MobileSplash";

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
                    : <LandingPage />}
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
