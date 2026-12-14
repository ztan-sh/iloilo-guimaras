// Rules for the "Get the GuimarasGo app" popup on the public website.
// Kept separate (no React) so they are easy to test.

// Same download address as the "Download Android APK" button on the
// Get the App page (src/pages/public/GetApp.jsx).
export const ANDROID_APK_URL = "https://iloilo-guimaras.vercel.app/download";

export const STORAGE_KEY = "gg-app-popup";
const DAY = 24 * 60 * 60 * 1000;
// After "Not now" or the close button, wait this long before asking again.
export const DISMISS_FOR = 3 * DAY;
// After the visitor pressed Download, wait this long before asking again.
export const DOWNLOADED_FOR = 30 * DAY;

// The app is an Android APK, so there is nothing to install on an iPhone or iPad.
export function isAppleMobile(userAgent = "", maxTouchPoints = 0) {
    if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
    // iPads report themselves as a Mac, but Macs have no touch screen.
    return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

export function readSaved(storage) {
    try {
        const saved = JSON.parse(storage?.getItem(STORAGE_KEY) || "null");
        return saved && typeof saved.until === "number" ? saved : null;
    } catch {
        return null;
    }
}

export function remember(storage, reason, now = Date.now()) {
    const wait = reason === "downloaded" ? DOWNLOADED_FOR : DISMISS_FOR;
    try {
        storage?.setItem(STORAGE_KEY, JSON.stringify({ reason, until: now + wait }));
    } catch {
        // Private browsing can block storage; the popup then just shows next visit.
    }
}

export function shouldShowAppPopup({ isNativeApp, userAgent, maxTouchPoints, storage, now = Date.now() }) {
    if (isNativeApp) return false;
    if (isAppleMobile(userAgent, maxTouchPoints)) return false;
    const saved = readSaved(storage);
    return !saved || saved.until <= now;
}
