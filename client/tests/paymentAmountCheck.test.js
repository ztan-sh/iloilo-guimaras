// Checks for the "confirm the amount you sent" step and the PWD/Senior label.
// Run with: npm test (from the client folder).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paidAmountIssue, parsePaidAmount } from '../src/pages/passenger/mobile/mobileUtils.js';
import { categoryLabel, discountCategory } from '../src/components/operations/operationsStore.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the amount on the receipt is read the way passengers type it', () => {
    assert.equal(parsePaidAmount('355'), 355);
    assert.equal(parsePaidAmount('₱355.00'), 355);
    assert.equal(parsePaidAmount('1,050.5'), 1050.5);
    assert.equal(parsePaidAmount('PHP 70'), 70);
    assert.equal(parsePaidAmount('abc'), null);
    assert.equal(parsePaidAmount('35.555'), null);
});

test('only the exact total passes the payment check', () => {
    assert.equal(paidAmountIssue('355', 355), '');
    assert.equal(paidAmountIssue('355.00', 355), '');
    assert.match(paidAmountIssue('350', 355), /less than the total/);
    assert.match(paidAmountIssue('360', 355), /more than the total/);
    assert.match(paidAmountIssue('', 355), /Enter the amount/);
    assert.match(paidAmountIssue('three', 355), /numbers only/);
});

test('the amount is confirmed before the receipt upload unlocks', () => {
    const booking = read('src/pages/passenger/mobile/MobileBooking.jsx');
    // Step order on the screen: total, then amount, then receipt.
    const step1 = booking.indexOf('Step 1 · Pay the exact total');
    const step2 = booking.indexOf('Step 2 · Confirm the amount you sent');
    const step3 = booking.indexOf('Step 3 · Upload your receipt');
    assert.ok(step1 > 0 && step1 < step2 && step2 < step3);
    // The receipt input stays locked until the amount matches and is ticked.
    assert.match(booking, /label="Payment receipt" type="file" accept="image\/jpeg,image\/png" disabled=\{!amountConfirmed\}/);
    assert.match(booking, /const amountConfirmed = !amountIssue && amountChecked;/);
    // The tick box cannot be ticked while the amounts differ.
    assert.match(booking, /<input type="checkbox" disabled=\{Boolean\(amountIssue\)\}/);
    // Changing the amount or the tick clears a chosen receipt.
    assert.match(booking, /const changeAmount = value => \{ setPaidAmount\(value\); setAmountChecked\(false\); clearReceipt\(\); \};/);
    // Submit stays off until the amount is confirmed and a receipt is chosen.
    assert.match(booking, /disabled=\{c\.busy \|\| submitting \|\| !amountConfirmed \|\| \(!c\.preview && \(!receipt/);
    // The declared amount is sent so the server can re-check it.
    assert.match(booking, /declaredAmount: parsePaidAmount\(paidAmount\)/);
});

test('PWD is shown as PWD/Senior but saved as PWD, so discounts are unchanged', () => {
    assert.equal(categoryLabel('PWD'), 'PWD/Senior');
    assert.equal(categoryLabel('Student'), 'Student');
    assert.equal(discountCategory({ age: 30, category: 'PWD' }), 'PWD');
    assert.equal(discountCategory({ age: 65, category: 'Regular' }), 'Senior');
    for (const file of ['MobileBooking.jsx', 'MobileAuth.jsx', 'MobileAccount.jsx']) {
        const source = read(`src/pages/passenger/mobile/${file}`);
        assert.match(source, /options=\{\['Regular', 'Student', 'PWD'\]\}\s*format=\{categoryLabel\}/, file);
    }
});

test('"Continue at regular fare" shows only while an ID is still waiting for approval', () => {
    const booking = read('src/pages/passenger/mobile/MobileBooking.jsx');
    assert.match(booking, /const pendingIds = eligible\.filter\(p => requestFor\(c\.operations\.requests, p\)\?\.status !== 'approved'\);/);
    assert.match(booking, /\{pendingIds\.length > 0 && <Panel><label className="ggo-check">/);
    assert.doesNotMatch(booking, /\{eligible\.length > 0 && <Panel><label className="ggo-check">/);
    // A box ticked earlier no longer removes the discount once every ID is approved.
    assert.match(booking, /regularFare: Boolean\(d\.regularFare\) && stillPending\.length > 0/);
});
