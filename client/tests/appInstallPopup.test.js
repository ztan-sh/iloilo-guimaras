// Checks for the browser tab icon and the "Get the GuimarasGo app" popup.
// Run with: npm test (from the client folder).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
    ANDROID_APK_URL, STORAGE_KEY, DISMISS_FOR, DOWNLOADED_FOR, remember, shouldShowAppPopup
} from '../src/components/common/appInstallPromptRules.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const memoryStorage = () => {
    const data = new Map();
    return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
};
const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

test('PASS: browser tab icons exist and are linked from index.html', () => {
    const html = read('index.html');
    for (const file of ['favicon.ico', 'icons/favicon-32x32.png', 'icons/favicon-16x16.png', 'icons/icon-192x192.png', 'icons/apple-touch-icon.png']) {
        assert.ok(existsSync(new URL(`../public/${file}`, import.meta.url)), `${file} exists`);
        assert.ok(html.includes(`href="/${file}"`), `${file} is linked`);
    }
});

test('PASS: popup download uses the same link as the Get the App page', () => {
    assert.ok(read('src/pages/public/GetApp.jsx').includes(`"${ANDROID_APK_URL}"`));
    const popup = read('src/components/common/AppInstallPrompt.jsx');
    assert.match(popup, /href=\{ANDROID_APK_URL\}/);
    assert.match(popup, /download="GuimarasGo\.apk"/);
});

test('PASS: Get the App link and button are still on the website', () => {
    assert.match(read('src/components/common/Navbar.jsx'), /to="\/get-app"[\s\S]*?>Get the App<\/Link>/);
    assert.match(read('src/pages/public/LandingPage.jsx'), /navigate\("\/get-app"\)/);
});

test('PASS: popup shows for a first-time Android or computer visitor', () => {
    assert.equal(shouldShowAppPopup({ isNativeApp: false, userAgent: android, storage: memoryStorage() }), true);
});

test('PASS: popup never shows inside the installed app, or on iPhone/iPad', () => {
    assert.equal(shouldShowAppPopup({ isNativeApp: true, userAgent: android, storage: memoryStorage() }), false);
    assert.equal(shouldShowAppPopup({ isNativeApp: false, userAgent: iphone, storage: memoryStorage() }), false);
    assert.equal(shouldShowAppPopup({ isNativeApp: false, userAgent: ipad, maxTouchPoints: 5, storage: memoryStorage() }), false);
});

test('PASS: "Not now" hides the popup for 3 days, Download hides it for 30 days', () => {
    const now = 1_800_000_000_000;
    const closed = memoryStorage();
    remember(closed, 'dismissed', now);
    assert.equal(shouldShowAppPopup({ userAgent: android, storage: closed, now: now + DISMISS_FOR - 1 }), false);
    assert.equal(shouldShowAppPopup({ userAgent: android, storage: closed, now: now + DISMISS_FOR }), true);

    const got = memoryStorage();
    remember(got, 'downloaded', now);
    assert.equal(shouldShowAppPopup({ userAgent: android, storage: got, now: now + DOWNLOADED_FOR - 1 }), false);
    assert.equal(shouldShowAppPopup({ userAgent: android, storage: got, now: now + DOWNLOADED_FOR }), true);
});

test('PASS: broken or blocked storage never breaks the page', () => {
    const broken = { getItem: () => '{oops', setItem: () => { throw new Error('blocked'); } };
    assert.doesNotThrow(() => remember(broken, 'dismissed'));
    assert.equal(shouldShowAppPopup({ userAgent: android, storage: broken }), true);
    assert.equal(STORAGE_KEY, 'gg-app-popup');
});
