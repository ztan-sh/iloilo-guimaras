# Iloilo–Guimaras Ticketing

A ticketing application for Iloilo–Guimaras ferry trips. The repository contains a Vite/React client, an Express/Mongoose API, and Android/Capacitor tooling.

## Requirements

- Node.js and npm
- MongoDB configured as a replica set or Atlas deployment. Booking creation uses MongoDB transactions.

## Local setup

1. Copy `server/.env.example` to `server/.env` and set the required values. At minimum, configure `MONGO_URI`, a strong random `JWT_SECRET`, and `ADMIN_REGISTRATION_CODE`. Keep these values private and do not commit `.env` files.
2. Copy `client/.env.example` to `client/.env`. The example points to the local API at `http://localhost:5000/api`.
3. In one terminal, install and run the API:

   ```powershell
   cd server
   npm install
   npm run dev
   ```

4. In another terminal, install and run the client:

   ```powershell
   cd client
   npm install
   npm run dev
   ```

## First administrator and staff accounts

There are no default administrator credentials or seeded administrator account. For a new database, configure `ADMIN_REGISTRATION_CODE` on the API, open `/admin-register` in the client, and create the first administrator using that code. Then sign in at `/admin-login`.

After signing in, create staff accounts from the administrator workspace. Staff sign in at `/staff/login`. Do not use a shared or sample password for production accounts.

If the live site reports “Invalid administrator email or password,” check that the account was created in the MongoDB database used by the live API and that you are entering the registered email and password. The API intentionally shows the same message when the account is missing or the password does not match.

## Build and scripts

From the repository root:

```powershell
npm run build --prefix client
npm test --prefix client
npm test --prefix server
```

The client also provides `npm run lint --prefix client`. The Android testing APK script is `npm run apk:test --prefix client`.
