// =========================================================
// AUTO-LOGIN: SESSION RESTORE HOOK
// =========================================================
//
// When the passenger app opens, this hook restores the saved sign-in:
//
// 1. It checks for a saved session: the Android app's token in secure
//    storage, or the website's HttpOnly session cookie.
// 2. It asks the server who is signed in (GET /auth/me). The server checks
//    the token's signature, expiry and version, so a stolen or revoked
//    token is not accepted.
// 3. Valid session: the profile is loaded, and a passenger who lands on the
//    login or splash screen is taken straight to the dashboard.
//    Expired or revoked session: the saved token is deleted and the passenger
//    is sent to the login screen.
//    No connection: the session is kept so the app can retry later.
//
// =========================================================

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { clearCookieSession, clearSessionToken, hasPassengerSession } from '../../../services/secureSession';

// Screens that are skipped when a saved session is still valid.
const AUTO_LOGIN_PAGES = ['login', 'splash'];

export function useSessionRestore({ preview = false, path = '', publicPage = false, request, onRestored, onExpired, onError }) {
    const navigate = useNavigate();
    const [status, setStatus] = useState(() => (!preview && hasPassengerSession() ? 'restoring' : 'signed-out'));
    // Keep the latest callbacks without restarting the check on every render.
    const callbacks = useRef({});
    callbacks.current = { request, onRestored, onExpired, onError };

    const autoLoginPage = publicPage && AUTO_LOGIN_PAGES.includes(path);

    useEffect(() => {
        if (preview || !hasPassengerSession() || (publicPage && !autoLoginPage)) {
            if (!preview && !hasPassengerSession()) setStatus('signed-out');
            return undefined;
        }

        const controller = new AbortController();
        setStatus('restoring');

        callbacks.current.request('/auth/me', { signal: controller.signal })
            .then(data => {
                if (controller.signal.aborted) return;
                callbacks.current.onRestored?.(data.user || data);
                setStatus('restored');
                if (autoLoginPage) navigate('/dashboard', { replace: true });
            })
            .catch(error => {
                if (error.name === 'AbortError' || controller.signal.aborted) return;
                if (error.status === 401 || error.status === 403) {
                    clearSessionToken('token');
                    clearCookieSession();
                    setStatus('expired');
                    if (!autoLoginPage) callbacks.current.onExpired?.();
                    return;
                }
                // Offline or server asleep: keep the session and show the reason.
                setStatus('offline');
                if (!autoLoginPage) callbacks.current.onError?.(error.message);
            });

        return () => controller.abort();
    }, [preview, publicPage, autoLoginPage, navigate]);

    return status;
}
