import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAdminFlow } from "./AdminPreview";
import { AdminBrand, AdminButton, AdminField, AdminIcon, AdminNotice, useAdminMotion } from "../../components/admin/AdminUI";
import "../Staff/Staff.css";
import "./AdminDesktop.css";
import { clearSessionToken } from "../../services/secureSession";

// Same left-hand introduction panel as the admin sign-in page.
export function AdminSignInIntro({ homePath = "/" }) {
    return <section className="staff-introduction">
        <Link className="staff-home-link" to={homePath} aria-label="GuimarasGo home"><AdminBrand large /></Link>
        <div className="staff-intro-copy">
            <h1>A clearer view of<br />every crossing.</h1>
            <p>Manage schedules, paid tickets and capacity across the Iloilo–Guimaras route.</p>
            <div className="staff-route-illustration">
                <div className="staff-route-terminals"><div><span>DEPARTURE</span><strong>Iloilo</strong></div><div><span>DESTINATION</span><strong>Guimaras</strong></div></div>
                <div className="staff-route-art"><img src="/images/admin/3447e.svg" alt="Ferry route between Iloilo and Guimaras" /></div>
                <small>Passengers &amp; motorcycles only</small>
            </div>
        </div>
        <p className="staff-intro-footer">Iloilo–Guimaras terminal operations</p>
    </section>;
}

const errorMessage = (err, fallback) => err.response?.data?.message || err.message || fallback;

export function AdminForgotPassword() {
    const { api, basePath } = useAdminFlow();
    const root = useRef(null);
    const [email, setEmail] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [sent, setSent] = useState("");
    const [devLink, setDevLink] = useState("");
    useAdminMotion(root, "forgot-password");

    const handleSubmit = async event => {
        event.preventDefault();
        if (loading) return;
        setError(""); setSent(""); setDevLink("");
        setLoading(true);
        try {
            const { data } = await api.post("/admin/password-reset/request", { email: email.trim() });
            setSent(data.message || "If that email belongs to an administrator account, a reset link will arrive shortly.");
            if (typeof data.devResetUrl === "string") setDevLink(data.devResetUrl);
        } catch (err) {
            setError(errorMessage(err, "Unable to send the reset link. Check your connection and try again."));
        } finally { setLoading(false); }
    };

    return <main className="staff-root staff-sign-in admin-desktop" ref={root}>
        <AdminSignInIntro />
        <section className="staff-sign-in-form" aria-labelledby="admin-forgot-title">
            <form onSubmit={handleSubmit}>
                <span className="staff-eyebrow staff-eyebrow-accent">Admin access</span>
                <h2 id="admin-forgot-title">Forgot your password?</h2>
                <p>Enter your administrator email and we'll send you a link to choose a new password.</p>
                <AdminNotice error>{error}</AdminNotice>
                <AdminNotice>{sent}</AdminNotice>
                {devLink && <a className="admin-auth-link" href={devLink}>Open local reset link</a>}
                <AdminField label="Email address" icon="mail" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@guimarasgo.com" autoComplete="username" required disabled={loading} />
                <AdminButton type="submit" disabled={loading}>{loading ? "Sending link…" : "Send reset link"}</AdminButton>
                <Link className="admin-auth-link" to={`${basePath}/login`}>Back to sign in</Link>
            </form>
        </section>
    </main>;
}

export function AdminResetPassword() {
    const { api, basePath } = useAdminFlow();
    const root = useRef(null);
    const [searchParams] = useSearchParams();
    // Read the one-time token once, then remove it from the address bar so it
    // is not kept in browser history or sent as a referrer.
    const [token] = useState(() => searchParams.get("token") || "");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(token ? "" : "This reset link is invalid or has expired. Request a new one.");
    const [done, setDone] = useState("");
    useAdminMotion(root, "reset-password");

    useEffect(() => {
        if (window.location.search.includes("token=")) window.history.replaceState(null, "", window.location.pathname);
    }, []);

    const handleSubmit = async event => {
        event.preventDefault();
        if (loading || !token) return;
        setError("");
        if (password !== confirmPassword) { setError("Passwords do not match."); return; }
        setLoading(true);
        try {
            const { data } = await api.post("/admin/password-reset/confirm", { token, newPassword: password, confirmPassword });
            clearSessionToken("adminToken");
            localStorage.removeItem("adminData");
            setDone(data.message || "Your password has been changed. Sign in with your new password.");
        } catch (err) {
            setError(errorMessage(err, "Unable to reset your password. Check your connection and try again."));
        } finally { setLoading(false); }
    };

    return <main className="staff-root staff-sign-in admin-desktop" ref={root}>
        <AdminSignInIntro />
        <section className="staff-sign-in-form" aria-labelledby="admin-reset-title">
            <form onSubmit={handleSubmit}>
                <span className="staff-eyebrow staff-eyebrow-accent">Admin access</span>
                <h2 id="admin-reset-title">Choose a new password</h2>
                <p>Use at least 12 characters with uppercase and lowercase letters, a number and a symbol.</p>
                <AdminNotice error>{error}</AdminNotice>
                <AdminNotice>{done}</AdminNotice>
                {done ? <Link className="admin-auth-link" to={`${basePath}/login`}>Go to sign in</Link> : <>
                    <AdminField label="New password" icon="password" type={showPassword ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter a new password" autoComplete="new-password" minLength={12} required disabled={loading || !token}>
                        <button type="button" className="staff-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}><AdminIcon name="eye" /></button>
                    </AdminField>
                    <AdminField label="Confirm new password" icon="password" type={showPassword ? "text" : "password"} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="Re-enter the new password" autoComplete="new-password" minLength={12} required disabled={loading || !token} />
                    <AdminButton type="submit" disabled={loading || !token}>{loading ? "Saving…" : "Save new password"}</AdminButton>
                    <Link className="admin-auth-link" to={token ? `${basePath}/login` : `${basePath}/forgot-password`}>{token ? "Back to sign in" : "Request a new link"}</Link>
                </>}
            </form>
        </section>
    </main>;
}
