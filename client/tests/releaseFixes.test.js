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

test('PASS: the landing page stays in the main bundle (no loading delay)', () => {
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
    assert.ok(photos.length >= 9);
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

test('PASS: the landing hero is preloaded, with a smaller copy for phones', () => {
    const html = read('index.html');
    assert.match(html, /location\.pathname === "\/"/, 'preload only on the landing page');
    assert.match(html, /hero-mobile\.webp/);
    assert.match(html, /hero-desktop\.webp/);
    assert.match(html, /\(max-width: 768px\)/);
    assert.match(landing, /@media \(max-width: 768px\)/, 'CSS uses the same breakpoint as the preload');
    for (const name of ['hero-mobile.webp', 'hero-desktop.webp']) {
        const size = statSync(new URL(`../public/images/landing/${name}`, import.meta.url)).size;
        assert.ok(size > 0 && size < 700 * 1024, `${name} is ${size} bytes`);
    }
});

test('PASS: fonts load without blocking the first paint', () => {
    const html = read('index.html');
    assert.doesNotMatch(landing, /@import url\('https:\/\/fonts\.googleapis/);
    assert.match(html, /rel="preconnect" href="https:\/\/fonts\.gstatic\.com"/);
    assert.match(html, /rel="preload" as="style"[^>]+onload="this\.onload=null;this\.rel='stylesheet'"/);
});

test('PASS: below-the-fold landing photos wait until the first screen has loaded', () => {
    assert.match(landing, /\.gg-media-ready \.gg-cta::before/);
    assert.match(landing, /src=\{belowFoldReady \? images\.dock : undefined\}/);
});

test('PASS: SEO basics are in place (description, robots.txt, sitemap)', () => {
    const html = read('index.html');
    const description = html.match(/<meta name="description" content="([^"]+)"/);
    assert.ok(description && description[1].length >= 50 && description[1].length <= 160);
    assert.match(read('public/robots.txt'), /^User-agent: \*/m);
    assert.match(read('public/robots.txt'), /Sitemap: https:\/\/iloilo-guimaras\.vercel\.app\/sitemap\.xml/);
    assert.match(read('public/sitemap.xml'), /<loc>https:\/\/iloilo-guimaras\.vercel\.app\/<\/loc>/);
});

test('PASS: passenger screens are loaded on demand, but their styles stay in the main stylesheet', () => {
    assert.match(app, /const MobileApp = lazy\(loadMobileState\);/);
    assert.match(app, /^import "\.\/pages\/passenger\/mobile\/Mobile\.css";/m);
});
