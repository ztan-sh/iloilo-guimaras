// Pass/fail checks for the 13 Dec 2026 release review fixes (client side).
// Run with: npm test (from the client folder).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');
const landing = read('src/pages/public/LandingPage.jsx');
const booking = read('src/pages/passenger/mobile/MobileBooking.jsx');
const mobileState = read('src/pages/passenger/mobile/MobileState.jsx');
const adminState = read('src/pages/Admin/AdminState.jsx');

test('PASS: admin, staff and legacy trip screens are loaded on demand', () => {
    for (const page of ['Trips', 'AdminRegister', 'AdminLogin', 'AdminWorkspace', 'AdminPreview', 'StaffLogin', 'StaffWorkspace', 'StaffPreview']) {
        assert.match(app, new RegExp(`const ${page} = lazy\\(`), `${page} should use React.lazy`);
        assert.doesNotMatch(app, new RegExp(`^import ${page} from`, 'm'), `${page} should not be imported eagerly`);
    }
    assert.match(app, /<Suspense fallback=\{null\}>/);
});

test('PASS: passenger and landing screens stay in the main bundle (no loading delay)', () => {
    assert.match(app, /^import MobileApp from "\.\/pages\/passenger\/mobile\/MobileState";/m);
    assert.match(app, /^import LandingPage from "\.\/pages\/public\/LandingPage";/m);
});

test('PASS: admin and staff styles keep their original place in the main stylesheet', () => {
    const order = ['./pages/Staff/Staff.css', '@fontsource-variable/geist', './pages/Admin/AdminDesktop.css', './pages/Admin/PaymentVerification.css', './components/operations/Operations.css'];
    const positions = order.map(file => app.indexOf(`import "${file}";`));
    assert.ok(positions.every(index => index >= 0), 'every stylesheet is imported in App.jsx');
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'stylesheets are in the original order');
});

test('PASS: landing photos are compressed WebP files under 1.5 MB each', () => {
    const photos = [...landing.matchAll(/from "\.\.\/\.\.\/assets\/Landing\/([^"]+)"/g)].map(match => match[1]);
    assert.ok(photos.length >= 10);
    for (const name of photos) {
        const file = new URL(`../src/assets/Landing/${name}`, import.meta.url);
        assert.ok(existsSync(file), `${name} exists`);
        const size = statSync(file).size;
        if (size === 0) continue; // empty placeholder images are not shown
        assert.match(name, /\.webp$/, `${name} should be WebP`);
        assert.ok(size < 1.5 * 1024 * 1024, `${name} is ${size} bytes`);
    }
});

test('FAIL guard: a payment retry must not upload the same receipt twice', () => {
    assert.match(booking, /const uploadedReceipt = useRef\(\{ file: null, upload: null \}\);/);
    assert.match(booking, /uploadedReceipt\.current\.file === receipt \? uploadedReceipt\.current\.upload : null/);
    assert.match(booking, /uploadedReceipt\.current = \{ file: receipt, upload \}/);
});

test('PASS: background polling pauses while the app or tab is hidden', () => {
    assert.match(mobileState, /if \(!document\.hidden\) loadNotifications\(\);/);
    assert.match(mobileState, /if \(!document\.hidden\) refreshSchedules\(\);/);
    assert.match(adminState, /!workspaceLoading\.current && !document\.hidden/);
    for (const source of [mobileState, adminState]) {
        assert.match(source, /removeEventListener\(['"]visibilitychange['"]/, 'listeners are cleaned up');
    }
});

test('PASS: the website sends basic security headers', () => {
    const config = JSON.parse(read('vercel.json'));
    const global = config.headers.find(rule => rule.source === '/(.*)');
    assert.ok(global, 'a header rule covers every page');
    const headers = Object.fromEntries(global.headers.map(({ key, value }) => [key, value]));
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
    assert.match(headers['Permissions-Policy'], /camera=\(self\)/, 'the staff QR scanner keeps camera access');
});
