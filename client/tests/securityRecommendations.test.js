import test from "node:test";
import assert from "node:assert/strict";

// Minimal browser storage for the session module.
const memoryStorage = () => {
    const data = new Map();
    return { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k), clear: () => data.clear() };
};
globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();

const session = await import("../src/services/secureSession.js");
const { isSignedBoardingPass, parseSignedBoardingPass } = await import("../src/utils/qrUtils.js");
const staffUtils = await import("../src/pages/Staff/staffUtils.js");

const fakeKeystore = () => {
    const data = new Map();
    return { data, get: async k => (data.has(k) ? data.get(k) : null), set: async (k, v) => { data.set(k, v); }, remove: async k => data.delete(k) };
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test("Android: an old localStorage token moves into secure storage and is removed from localStorage", async () => {
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem("token", "old-passenger-jwt");
    sessionStorage.setItem("staffToken", "old-staff-jwt");
    const store = fakeKeystore();
    await session.initSecureSession({ native: true, store });
    assert.equal(store.data.get("token"), "old-passenger-jwt");
    assert.equal(store.data.get("staffToken"), "old-staff-jwt");
    assert.equal(localStorage.getItem("token"), null);
    assert.equal(sessionStorage.getItem("staffToken"), null);
    assert.equal(session.getSessionToken("token"), "old-passenger-jwt");
    assert.equal(session.hasPassengerSession(), true);
});

test("Android: sign-in and sign-out only touch secure storage", async () => {
    localStorage.clear(); sessionStorage.clear();
    const store = fakeKeystore();
    await session.initSecureSession({ native: true, store });
    assert.equal(session.hasPassengerSession(), false);
    session.setSessionToken("token", "new-jwt");
    await flush();
    assert.equal(store.data.get("token"), "new-jwt");
    assert.equal(localStorage.getItem("token"), null);
    assert.equal(session.getSessionToken("token"), "new-jwt");
    session.clearSessionToken("token");
    await flush();
    assert.equal(store.data.has("token"), false);
    assert.equal(session.getSessionToken("token"), "");
});

test("Android: the saved token is restored on the next app start", async () => {
    localStorage.clear(); sessionStorage.clear();
    const store = fakeKeystore();
    store.data.set("token", "saved-jwt");
    await session.initSecureSession({ native: true, store });
    assert.equal(session.getSessionToken("token"), "saved-jwt");
});

test("Website: no token is stored; the cookie-session marker survives a browser restart", async () => {
    localStorage.clear(); sessionStorage.clear();
    await session.initSecureSession({ native: false });
    assert.equal(session.hasPassengerSession(), false);
    session.markCookieSession();
    assert.equal(localStorage.getItem("ggo-cookie-session"), "active");
    assert.equal(session.hasPassengerSession(), true);
    session.clearCookieSession();
    assert.equal(session.hasPassengerSession(), false);
});

test("signed boarding pass QR codes are recognized; plain references are not", () => {
    const qr = "GGO1|3f2c8a3e-6a8b-4f43-9a5b-0d6b1f1f2a10|0123456789abcdef|1797733800|fedcba9876543210|abcDEF_123-xyz";
    assert.equal(isSignedBoardingPass(qr), true);
    assert.equal(staffUtils.isSignedBoardingPass(qr), true);
    assert.equal(parseSignedBoardingPass(qr).departureTimestamp, 1797733800);
    for (const value of ["GG-ABCDEFGHJK", '{"type":"FERRY_TICKET","bookingReference":"GG-123456"}', "GGO1|missing|fields"]) {
        assert.equal(staffUtils.isSignedBoardingPass(value), false);
    }
});

test("Android start-up never waits on the plugin proxy (white-screen regression)", async () => {
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem("token", "old-passenger-jwt");
    const base = fakeKeystore();
    // Like a Capacitor plugin: every property, even "then", is a method.
    const pluginLike = new Proxy(base, { get: (target, prop) => (prop in target ? target[prop] : () => Promise.reject(new Error(`${String(prop)}() is not implemented`))) });
    const started = Date.now();
    await session.initSecureSession({ native: true, store: pluginLike });
    assert.ok(Date.now() - started < 1000);
    assert.equal(session.getSessionToken("token"), "old-passenger-jwt");
    session.setSessionToken("token", "next-jwt");
    await flush();
    assert.equal(base.data.get("token"), "next-jwt");
});

test("Android start-up still finishes when secure storage hangs", async () => {
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem("token", "old-passenger-jwt");
    const stuck = { get: () => new Promise(() => {}), set: () => new Promise(() => {}), remove: () => new Promise(() => {}) };
    await session.initSecureSession({ native: true, store: stuck });
    // Signed in from the old copy, which is kept because it was not moved.
    assert.equal(session.getSessionToken("token"), "old-passenger-jwt");
    assert.equal(localStorage.getItem("token"), "old-passenger-jwt");
});
