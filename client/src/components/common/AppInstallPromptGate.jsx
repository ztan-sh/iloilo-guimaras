import React, { Suspense, lazy, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { shouldShowAppPopup } from "./appInstallPromptRules";

// The popup's code and styles download only when it is about to show, so the
// landing page loads exactly as fast as before.
const AppInstallPrompt = lazy(() => import("./AppInstallPrompt"));

// Wait until the page has finished loading, plus a short pause, so the
// visitor sees the page first and the popup never slows the first screen.
const SHOW_AFTER_LOAD_MS = 2000;

export default function AppInstallPromptGate() {
    const [show, setShow] = useState(false);

    useEffect(() => {
        let storage = null;
        try { storage = window.localStorage; } catch { storage = null; }
        const allowed = shouldShowAppPopup({
            isNativeApp: Capacitor.isNativePlatform(),
            userAgent: navigator.userAgent,
            maxTouchPoints: navigator.maxTouchPoints || 0,
            storage
        });
        if (!allowed) return undefined;

        let timer;
        const start = () => { timer = window.setTimeout(() => setShow(true), SHOW_AFTER_LOAD_MS); };
        if (document.readyState === "complete") start();
        else window.addEventListener("load", start, { once: true });
        return () => {
            window.removeEventListener("load", start);
            window.clearTimeout(timer);
        };
    }, []);

    if (!show) return null;
    return <Suspense fallback={null}><AppInstallPrompt onClose={() => setShow(false)} /></Suspense>;
}
