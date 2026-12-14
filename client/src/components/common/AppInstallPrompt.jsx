import React, { useEffect } from "react";
import { ANDROID_APK_URL, remember } from "./appInstallPromptRules";
import "./AppInstallPrompt.css";

function storage() {
    try { return window.localStorage; } catch { return null; }
}

export default function AppInstallPrompt({ onClose }) {
    const dismiss = () => {
        remember(storage(), "dismissed");
        onClose();
    };

    useEffect(() => {
        const escape = event => { if (event.key === "Escape") dismiss(); };
        document.addEventListener("keydown", escape);
        return () => document.removeEventListener("keydown", escape);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const downloaded = () => {
        remember(storage(), "downloaded");
        // Let the browser start the download first, then close the popup.
        window.setTimeout(onClose, 300);
    };

    return (
        <div className="gg-app-popup" role="dialog" aria-modal="false" aria-labelledby="gg-app-popup-title" aria-describedby="gg-app-popup-text">
            <button type="button" className="gg-app-popup-close" onClick={dismiss} aria-label="Close">
                <span aria-hidden="true">×</span>
            </button>

            <div className="gg-app-popup-head">
                <img src="/icons/app-popup-logo.png" alt="" width="56" height="56" decoding="async" />
                <div>
                    <p className="gg-app-popup-eyebrow">GuimarasGo for Android</p>
                    <h2 id="gg-app-popup-title">Get the GuimarasGo app</h2>
                </div>
            </div>

            <p id="gg-app-popup-text" className="gg-app-popup-text">
                Book ferry tickets faster and keep your QR ticket on your phone.
                Download the free Android app.
            </p>

            <div className="gg-app-popup-actions">
                <a
                    href={ANDROID_APK_URL}
                    className="gg-app-popup-download"
                    download="GuimarasGo.apk"
                    onClick={downloaded}
                >
                    <span aria-hidden="true">↓</span> Download app
                </a>
                <button type="button" className="gg-app-popup-later" onClick={dismiss}>
                    Not now
                </button>
            </div>
        </div>
    );
}
