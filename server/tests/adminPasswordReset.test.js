const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const Admin = require("../models/Admin");
const AuditLog = require("../models/AuditLog");
const emailService = require("../services/emailService");
const gmailOAuthService = require("../services/gmailOAuthService");
const adminRoutes = require("../routes/adminRoutes");

const handler = path => adminRoutes.stack.find(layer => layer.route?.path === path).route.stack.at(-1).handle;
const requestReset = handler("/password-reset/request");
const confirmReset = handler("/password-reset/confirm");
const response = () => ({
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
});
const req = body => ({ body, ip: "127.0.0.1", get: () => "", headers: {} });
const hash = token => crypto.createHash("sha256").update(token).digest("hex");

test.beforeEach(t => {
    t.mock.method(AuditLog, "create", async () => ({}));
    t.mock.method(console, "error", () => {});
});

test("reset request answers the same for unknown emails and sends nothing", async t => {
    t.mock.method(gmailOAuthService, "isConfigured", async () => true);
    const send = t.mock.method(gmailOAuthService, "sendEmail", async () => ({ sent: true }));
    t.mock.method(Admin, "findOne", async () => null);
    const res = response();
    await requestReset(req({ email: "nobody@example.com" }), res);
    assert.equal(res.statusCode, 200);
    assert.match(res.body.message, /If that email belongs to an administrator/);
    assert.equal(send.mock.callCount(), 0);
});

test("reset request stores only a hash and emails a 30-minute link through Gmail", async t => {
    t.mock.method(gmailOAuthService, "isConfigured", async () => true);
    const send = t.mock.method(gmailOAuthService, "sendEmail", async () => ({ sent: true }));
    t.mock.method(Admin, "findOne", async () => ({ _id: "a1", email: "admin@example.com", fullName: "Ana Admin" }));
    const update = t.mock.method(Admin, "updateOne", async () => ({}));
    const res = response();
    await requestReset(req({ email: " Admin@Example.com " }), res);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.devResetUrl, undefined);
    const mail = send.mock.calls[0].arguments[0];
    assert.equal(mail.to, "admin@example.com");
    const token = mail.text.match(/reset-password\?token=([a-f0-9]{64})/)[1];
    const saved = update.mock.calls[0].arguments[1].$set;
    assert.equal(saved.passwordResetTokenHash, hash(token));
    assert.notEqual(saved.passwordResetTokenHash, token);
    const minutes = (saved.passwordResetExpiresAt - Date.now()) / 60000;
    assert.ok(minutes > 29 && minutes <= 30);
});

test("reset request is refused when no email sender is configured", async t => {
    t.mock.method(gmailOAuthService, "isConfigured", async () => false);
    const saved = { ...process.env };
    delete process.env.RESEND_API_KEY;
    t.after(() => { process.env = saved; });
    const res = response();
    await requestReset(req({ email: "admin@example.com" }), res);
    assert.equal(res.statusCode, 503);
});

test("reset confirm enforces the admin password policy and matching passwords", async () => {
    const token = "a".repeat(64);
    let res = response();
    await confirmReset(req({ token, newPassword: "short1!A", confirmPassword: "short1!A" }), res);
    assert.equal(res.statusCode, 400);
    res = response();
    await confirmReset(req({ token, newPassword: "LongEnough#2026", confirmPassword: "Different#2026" }), res);
    assert.match(res.body.message, /do not match/);
    res = response();
    await confirmReset(req({ token: "not-a-token", newPassword: "LongEnough#2026", confirmPassword: "LongEnough#2026" }), res);
    assert.match(res.body.message, /invalid or has expired/);
});

test("reset confirm changes the password once, clears the link and signs out every session", async t => {
    const token = crypto.randomBytes(32).toString("hex");
    const current = await bcrypt.hash("OldPassword#2025", 4);
    t.mock.method(Admin, "findOne", () => ({ select: async () => ({ _id: "a1", password: current }) }));
    const update = t.mock.method(Admin, "findOneAndUpdate", async () => ({ _id: "a1", email: "admin@example.com", fullName: "Ana Admin" }));
    t.mock.method(emailService, "sendAdminPasswordChangedEmail", async () => ({ sent: true }));
    t.mock.method(gmailOAuthService, "isConfigured", async () => false);
    const res = response();
    await confirmReset(req({ token, newPassword: "NewPassword#2026", confirmPassword: "NewPassword#2026" }), res);
    assert.equal(res.statusCode, 200);
    const [filter, change] = update.mock.calls[0].arguments;
    assert.equal(filter.passwordResetTokenHash, hash(token));
    assert.ok(filter.passwordResetExpiresAt.$gt instanceof Date);
    assert.deepEqual(change.$inc, { tokenVersion: 1 });
    assert.deepEqual(change.$unset, { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 });
    assert.ok(await bcrypt.compare("NewPassword#2026", change.$set.password));
});

test("an expired or used link is rejected", async t => {
    t.mock.method(Admin, "findOne", () => ({ select: async () => null }));
    const res = response();
    await confirmReset(req({ token: "b".repeat(64), newPassword: "NewPassword#2026", confirmPassword: "NewPassword#2026" }), res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /invalid or has expired/);
});
