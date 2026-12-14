// =========================================================
// SECURE SESSION STORAGE
// =========================================================
//
// Where sign-in tokens are kept:
//
// - Android app: in the Android Keystore through
//   @aparajita/capacitor-secure-storage. Each value is encrypted with
//   AES-GCM using a key that never leaves the Keystore, then saved in the
//   app's private storage. Other apps and the WebView's localStorage cannot
//   read it.
// - Website: the server keeps the session in an HttpOnly cookie that page
//   scripts cannot read, so no token is stored in the browser at all.
//
// Tokens are read once when the app starts (initSecureSession) and kept in
// memory, so the rest of the app can read them without waiting.
//
// Older app versions saved tokens in localStorage. On the first start of this
// version they are moved into secure storage and deleted from localStorage.
//
// =========================================================

import { Capacitor } from "@capacitor/core";

export const SESSION_KEYS = Object.freeze(["token", "staffToken", "adminToken"]);

// Not secret: only remembers that this browser signed in with a session cookie,
// so the app knows to ask the server whether that cookie is still valid.
const COOKIE_SESSION_KEY = "ggo-cookie-session";

const memory = new Map();
let secureStore = null;
let ready = false;

// Tests may pass { native, store } to initSecureSession; the app never does.
let nativeOverride = null;
const nativeApp = () => nativeOverride ?? Capacitor.isNativePlatform();
const legacyValue = key => {
    try { return localStorage.getItem(key) || sessionStorage.getItem(key) || ""; } catch { return ""; }
};
const removeLegacy = key => {
    try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
};

// IMPORTANT: a Capacitor plugin is a Proxy that answers *every* property,
// including "then". Returning it from an async function (or a .then callback)
// makes JavaScript treat it as a promise and wait forever, which left the
// Android app on a white screen. So this function resolves to nothing, and
// callers use `secureStore` directly afterwards.
const loadSecureStore = async () => {
    if (!secureStore) {
        const plugin = await import("@aparajita/capacitor-secure-storage");
        secureStore = plugin.SecureStorage;
    }
};

// Never let storage hold up app start-up for more than a moment.
const STARTUP_TIMEOUT_MS = 2500;
const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Secure storage did not respond in time.")), ms);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});

// Call once before the app renders. On the website this does nothing.
export async function initSecureSession({ native, store: testStore } = {}) {
    if (native !== undefined) { nativeOverride = native; ready = false; memory.clear(); }
    if (testStore) secureStore = testStore;
    if (ready || !nativeApp()) { ready = true; return; }
    try {
        await withTimeout((async () => {
            await loadSecureStore();
            const found = new Map();
            for (const key of SESSION_KEYS) {
                let value = await secureStore.get(key);
                if (typeof value !== "string") value = "";
                const legacy = legacyValue(key);
                if (!value && legacy) {
                    // One-time move from localStorage into the Keystore.
                    await secureStore.set(key, legacy);
                    value = legacy;
                }
                found.set(key, value);
            }
            // Delete the old copies only after every key was read and saved.
            for (const [key, value] of found) {
                if (value) memory.set(key, value); else memory.delete(key);
                removeLegacy(key);
            }
        })(), STARTUP_TIMEOUT_MS);
    } catch (error) {
        // If secure storage is unavailable, keep this run signed in from the
        // old location rather than signing the passenger out.
        console.warn("Secure storage is unavailable:", error?.message || error);
        for (const key of SESSION_KEYS) {
            const legacy = legacyValue(key);
            if (legacy) memory.set(key, legacy);
        }
    }
    ready = true;
}

export function getSessionToken(key = "token") {
    if (nativeApp()) return memory.get(key) || "";
    return legacyValue(key);
}

export function setSessionToken(key, value) {
    if (!value) { clearSessionToken(key); return; }
    if (!nativeApp()) {
        // Websites use HttpOnly cookies; this only keeps older code paths working.
        try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
        return;
    }
    memory.set(key, value);
    removeLegacy(key);
    loadSecureStore()
        .then(() => secureStore.set(key, value))
        .catch(error => console.warn("Unable to save the session securely:", error?.message || error));
}

export function clearSessionToken(key) {
    memory.delete(key);
    removeLegacy(key);
    if (nativeApp()) {
        loadSecureStore()
            .then(() => secureStore.remove(key))
            .catch(() => { /* nothing stored */ });
    }
}

export function markCookieSession() {
    try {
        localStorage.setItem(COOKIE_SESSION_KEY, "active");
        sessionStorage.removeItem(COOKIE_SESSION_KEY);
    } catch { /* storage unavailable */ }
}

export function clearCookieSession() {
    try {
        localStorage.removeItem(COOKIE_SESSION_KEY);
        sessionStorage.removeItem(COOKIE_SESSION_KEY);
    } catch { /* storage unavailable */ }
}

export function hasCookieSession() {
    try {
        return localStorage.getItem(COOKIE_SESSION_KEY) === "active" || sessionStorage.getItem(COOKIE_SESSION_KEY) === "active";
    } catch { return false; }
}

export const hasPassengerSession = () => Boolean(getSessionToken("token") || hasCookieSession());
