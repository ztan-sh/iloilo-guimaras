const test = require("node:test");
const assert = require("node:assert/strict");
const EmailProviderConfig = require("../models/EmailProviderConfig");
const gmail = require("../services/gmailOAuthService");

const withEnv = (t, values) => {
    const saved = { ...process.env };
    for (const key of ["GMAIL_REFRESH_TOKEN", "GMAIL_OAUTH_CLIENT_ID", "GMAIL_OAUTH_CLIENT_SECRET", "GMAIL_SENDER_EMAIL", "GMAIL_OAUTH_STATE_SECRET", "GMAIL_TOKEN_ENCRYPTION_KEY", "GMAIL_OAUTH_REDIRECT_URI"]) delete process.env[key];
    Object.assign(process.env, values);
    t.after(() => { process.env = saved; });
};

test("GMAIL_REFRESH_TOKEN alone (with client id, secret and sender) enables Gmail sending", async t => {
    withEnv(t, { GMAIL_REFRESH_TOKEN: "env-refresh-token", GMAIL_OAUTH_CLIENT_ID: "cid", GMAIL_OAUTH_CLIENT_SECRET: "secret", GMAIL_SENDER_EMAIL: "Sender@Gmail.com" });
    t.mock.method(EmailProviderConfig, "findOne", () => ({ select: async () => null }));
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push({ url, options });
        if (String(url).includes("oauth2.googleapis.com/token")) return { ok: true, json: async () => ({ access_token: "access" }) };
        return { ok: true, text: async () => "" };
    });
    assert.equal(await gmail.isConfigured(), true);
    const status = await gmail.getStatus();
    assert.equal(status.connected, true);
    assert.equal(status.source, "GMAIL_REFRESH_TOKEN");
    const result = await gmail.sendEmail({ to: "admin@example.com", subject: "Hi", text: "Hello" });
    assert.equal(result.sent, true);
    assert.equal(new URLSearchParams(calls[0].options.body).get("refresh_token"), "env-refresh-token");
    assert.equal(calls[1].options.headers.Authorization, "Bearer access");
    const raw = Buffer.from(JSON.parse(calls[1].options.body).raw, "base64url").toString();
    assert.match(raw, /From: GuimarasGo <sender@gmail.com>/);
});

test("without a refresh token or connected mailbox, Gmail stays off", async t => {
    withEnv(t, { GMAIL_OAUTH_CLIENT_ID: "cid", GMAIL_OAUTH_CLIENT_SECRET: "secret", GMAIL_SENDER_EMAIL: "sender@gmail.com" });
    t.mock.method(EmailProviderConfig, "findOne", () => ({ select: async () => null }));
    assert.equal(await gmail.isConfigured(), false);
});
