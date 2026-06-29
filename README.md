# Payzaty Payment Website

A simple Node.js/Express website that lets a customer enter an amount and pay through the Payzaty gateway.

## Features

- Single-page payment form (amount only)
- Auto-generated customer details (no extra fields required)
- Redirects to Payzaty hosted checkout
- Success and cancel pages
- Payment status lookup via Payzaty API

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy the environment template and fill in your Payzaty credentials:
   ```bash
   cp .env.example .env
   ```

3. Edit `.env`:
   ```env
   PAYZATY_ACCOUNT_NO=472929
   PAYZATY_SECRET_KEY=sk_68bbaafc02a04cc68bb89d10c2ecd06e
   PAYZATY_ENV=production
   PORT=3000
   BASE_URL=http://localhost:3000
   ```

   - `PAYZATY_ENV` can be `production` or `sandbox`.
   - `BASE_URL` must be updated to your public URL when deploying.

4. Start the server:
   ```bash
   npm start
   ```

5. Open `http://localhost:3001` in your browser.

## API Endpoints

- `POST /api/create-payment` — Creates a Payzaty checkout and returns the redirect URL.
- `GET /api/callback` — Receives the customer redirect from Payzaty after payment, verifies the real checkout status, and redirects to `success.html` or `cancel.html` accordingly.
- `GET /api/payment-status/:checkoutId` — Fetches the current status of a checkout.
- `GET /api/health` — Health check.

## Notes

- The Payzaty API requires an **Account No** (or Account ID) in addition to the Secret Key. Make sure both are set in `.env`.
- Customer information (name, email, phone) is auto-generated so the user only needs to enter the amount.
- Currency is fixed to SAR.
- **Important:** Payzaty redirects to `response_url` for both successful and failed payments. The `/api/callback` endpoint verifies the actual checkout status via the Payzaty API before deciding which page to show, so failed payments are never displayed as successful on your site.

## Deployment

### Vercel

1. Make sure you are logged in to Vercel CLI:
   ```bash
   npx vercel login
   ```

2. Add environment variables in the Vercel dashboard (Project → Settings → Environment Variables):
   - `PAYZATY_ACCOUNT_NO` = `472929`
   - `PAYZATY_SECRET_KEY` = `sk_68bbaafc02a04cc68bb89d10c2ecd06e`
   - `PAYZATY_ENV` = `production`
   - `BASE_URL` = your deployed Vercel URL (e.g. `https://your-project.vercel.app`)

3. Deploy:
   ```bash
   npx vercel --prod
   ```

### Other platforms

This app can also be deployed to any Node.js hosting platform (Render, Railway, etc.). Just set the environment variables in your hosting dashboard and update `BASE_URL` accordingly.
