# Gmail OAuth setup for password reset email

The API can send password-reset emails through the Gmail API after an administrator connects the `GMAIL_SENDER_EMAIL` mailbox. OAuth credentials and the encrypted refresh token stay on the server; they do not go into Vercel client settings or the Android APK.

## Google Cloud settings

1. In the Google Cloud project, enable **Gmail API**.
2. Configure the OAuth consent screen as **External**. Add `guimarasgo2026@gmail.com` as a test user while configuring it.
3. Create an OAuth client of type **Web application**.
4. Add this exact Authorized redirect URI:

   `https://iloilo-guimaras.onrender.com/api/admin/email/gmail/callback`

5. Save the OAuth client ID and client secret. Do not put the client secret in the frontend, GitHub, or APK.

The server requests `openid`, `email`, and `https://www.googleapis.com/auth/gmail.send`; the callback checks that the authorized Gmail account matches `GMAIL_SENDER_EMAIL`.

## Render environment variables

Set these as private environment variables on the Render service that runs the API:

```env
GMAIL_OAUTH_CLIENT_ID=your-client-id-from-google
GMAIL_OAUTH_CLIENT_SECRET=your-client-secret-from-google
GMAIL_OAUTH_REDIRECT_URI=https://iloilo-guimaras.onrender.com/api/admin/email/gmail/callback
GMAIL_SENDER_EMAIL=guimarasgo2026@gmail.com
GMAIL_OAUTH_STATE_SECRET=generate-a-long-random-secret
GMAIL_TOKEN_ENCRYPTION_KEY=generate-a-base64-encoded-32-byte-key
CLIENT_URL=https://iloilo-guimaras.vercel.app
```

Generate the two server secrets locally in PowerShell (the commands print random secrets; add their output directly to Render, not to the repository):

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Use the first output for `GMAIL_OAUTH_STATE_SECRET` and the second output for `GMAIL_TOKEN_ENCRYPTION_KEY`. Keep the encryption key permanently; losing it means the server cannot decrypt its saved Gmail refresh token, and you will need to reconnect the mailbox.

## Option A (simplest): refresh token in an environment variable

If you created a refresh token in the Google OAuth 2.0 Playground, put it in `GMAIL_REFRESH_TOKEN`. In this mode only these four variables are needed:

```env
GMAIL_OAUTH_CLIENT_ID=your-client-id-from-google
GMAIL_OAUTH_CLIENT_SECRET=your-client-secret-from-google
GMAIL_SENDER_EMAIL=guimarasgo2026@gmail.com
GMAIL_REFRESH_TOKEN=the-refresh-token-from-the-playground
```

Requirements for the Playground token:

- In the Playground settings (gear icon), tick **Use your own OAuth credentials** and enter the same client ID and secret as above. A token made with the Playground's default credentials will not work with your client.
- Add `https://developers.google.com/oauthplayground` as an Authorized redirect URI on that OAuth client.
- Authorize the scope `https://www.googleapis.com/auth/gmail.send` while signed in as the `GMAIL_SENDER_EMAIL` account.
- While the consent screen is in **Testing**, Google expires the token after about 7 days. Publish the consent screen to production for a long-lived token.

A mailbox connected with Option B below takes priority if both exist. `GET /api/admin/email/gmail/status` reports which one is in use in its `source` field.

## Option B: connect the mailbox from the admin account

## Connect the mailbox

After saving the Render settings and letting the API redeploy:

1. Open `https://iloilo-guimaras.vercel.app` in the same browser and sign in as an administrator.
2. Open the browser developer console on that app page. Run this request to get Google's authorization URL. The browser's HttpOnly admin cookie authenticates the request:

   ```js
   fetch("https://iloilo-guimaras.onrender.com/api/admin/email/gmail/connect", {
     method: "POST",
     headers: {
       "Content-Type": "application/json"
     },
     credentials: "include"
   }).then(r => r.json()).then(console.log)
   ```

3. Open the `authorizationUrl` returned by the request, sign in as `guimarasgo2026@gmail.com`, and approve the requested Gmail sending permission. Google returns to the API callback, which encrypts and saves the refresh token in MongoDB.
4. While still signed in as admin, check the connection status:

   ```js
   fetch("https://iloilo-guimaras.onrender.com/api/admin/email/gmail/status", {
     credentials: "include"
   }).then(r => r.json()).then(console.log)
   ```

   A successful setup reports `configured: true` and `connected: true`.

The reset link itself is built using `CLIENT_URL`, so it opens the hosted Vercel reset-password page on mobile. Gmail OAuth changes only the server-side mail delivery; it does not require putting OAuth credentials in the APK. Current Resend settings continue to work as a fallback when Gmail has not been connected.

Google OAuth apps in Testing can have short-lived refresh tokens for Gmail scopes. Before relying on this for all passengers, complete the required Google consent-screen production setup and verification for the requested scope. Do not ask users for their Google passwords, and do not email a default or existing password; this flow sends only the existing one-time, expiring reset link.

## Administrator password reset

The admin sign-in page has a **Forgot password?** link (`/admin/forgot-password`). It uses the same sender as passenger resets: the connected Gmail mailbox through OAuth2, or Resend when Gmail is not connected. No extra environment variables are needed beyond the ones above.

- The emailed link opens `CLIENT_URL/admin/reset-password` and expires after 30 minutes. It works once, and only a SHA-256 hash of it is stored.
- A successful reset signs that administrator out on every device and sends a "your password was changed" email.
- The response is identical for unknown emails, so the page cannot be used to discover administrator addresses.
- If no sender is connected yet, the page tells the administrator to ask another administrator for help. Connect Gmail (above) while you still have a working admin login.
