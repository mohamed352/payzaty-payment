require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
const ACCOUNT_NO = process.env.PAYZATY_ACCOUNT_NO;
const SECRET_KEY = process.env.PAYZATY_SECRET_KEY;
const PAYZATY_ENV = (process.env.PAYZATY_ENV || 'production').toLowerCase();
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

const PAYZATY_BASE_URL = PAYZATY_ENV === 'sandbox'
  ? 'https://api.sandbox.payzaty.com'
  : 'https://api.payzaty.com';

// ---------------------------------------------------------------------------
// Checkout reference store
// ---------------------------------------------------------------------------
// We need to map our generated order reference to Payzaty's checkout_id because
// Payzaty does not always append checkout_id to the response_url redirect.
// On Vercel/serverless we use Upstash Redis; locally we fall back to a Map.
// ---------------------------------------------------------------------------
const { Redis } = require('@upstash/redis');

let redis = null;
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

if (REDIS_URL && REDIS_TOKEN) {
  redis = new Redis({
    url: REDIS_URL,
    token: REDIS_TOKEN,
  });
  console.log('[Store] Using Upstash Redis for reference mapping.');
} else {
  console.log('[Store] Redis not configured; using in-memory Map for reference mapping.');
}

const localCheckoutStore = new Map();

async function storeCheckout(reference, checkoutId) {
  try {
    if (redis) {
      // Keep the mapping for 24 hours — more than enough for a payment callback.
      await redis.set(`payzaty:checkout:${reference}`, checkoutId, { ex: 60 * 60 * 24 });
      return;
    }
  } catch (err) {
    console.error('[Store] Redis set failed, falling back to memory:', err.message);
  }
  localCheckoutStore.set(reference, checkoutId);
}

async function getCheckout(reference) {
  try {
    if (redis) {
      return await redis.get(`payzaty:checkout:${reference}`);
    }
  } catch (err) {
    console.error('[Store] Redis get failed, falling back to memory:', err.message);
  }
  return localCheckoutStore.get(reference) || null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getAuthHeaders() {
  // Payzaty documentation has used both X-AccountNo and X-AccountID over time.
  // Sending both covers either case without extra configuration.
  return {
    'Content-Type': 'application/json',
    'X-AccountNo': ACCOUNT_NO,
    'X-AccountID': ACCOUNT_NO,
    'X-SecretKey': SECRET_KEY,
  };
}

function buildCustomer(reference) {
  // Auto-generate customer details so the user does not have to enter them.
  return {
    name: 'Customer',
    email: `order_${reference}@payzaty.pay`,
    phone: '+966500000000',
  };
}

/**
 * Determine whether a Payzaty checkout status represents a successful payment.
 * According to Payzaty's docs, the checkout has a `paid` boolean and a
 * `status` string such as Captured, Paid, Pending, Not Captured, etc.
 */
function isPaymentSuccessful(checkout) {
  if (checkout && typeof checkout.paid === 'boolean') {
    return checkout.paid;
  }
  const status = (checkout?.status || '').toLowerCase();
  const successfulStatuses = ['paid', 'captured', 'authorised', 'authorized', 'transferred'];
  return successfulStatuses.includes(status);
}

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------

/**
 * POST /api/create-payment
 *
 * Creates a Payzaty hosted checkout page and returns the redirect URL.
 */
app.post('/api/create-payment', async (req, res) => {
  try {
    let { amount } = req.body;

    // --- Validation ---------------------------------------------------------
    if (amount === undefined || amount === null || amount === '') {
      return res.status(400).json({
        success: false,
        error: 'Amount is required.',
      });
    }

    const numericAmount = parseFloat(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Amount must be a positive number.',
      });
    }

    const reference = `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const currency = 'SAR';
    const customer = buildCustomer(reference);

    const requestBody = {
      amount: numericAmount,
      currency,
      language: 'en',
      reference,
      customer,
      response_url: `${BASE_URL}/api/callback?reference=${encodeURIComponent(reference)}`,
      cancel_url: `${BASE_URL}/cancel.html?reference=${encodeURIComponent(reference)}`,
      payment_methods: ['Card', 'ApplePay', 'STCPay'],
      card_types: ['Mada', 'Visa', 'MasterCard'],
    };

    console.log('[Payzaty] Creating checkout for order:', reference, 'amount:', numericAmount, currency);
    console.log('[Payzaty] Request body:', JSON.stringify(requestBody, null, 2));

    const response = await fetch(`${PAYZATY_BASE_URL}/checkout`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(requestBody),
    });

    let data = {};
    const responseText = await response.text();
    console.log('[Payzaty] Response status:', response.status);
    console.log('[Payzaty] Response body:', responseText);

    if (responseText) {
      try {
        data = JSON.parse(responseText);
      } catch (parseErr) {
        console.error('[Payzaty] Failed to parse response:', parseErr.message);
      }
    }

    if (!response.ok || data.error) {
      console.error('[Payzaty] API error:', JSON.stringify(data));
      return res.status(400).json({
        success: false,
        error: data.error_text || data.error || `Payzaty returned status ${response.status}.`,
        details: data,
      });
    }

    const redirectUrl = data.checkout_url;
    const checkoutId = data.checkout_id;

    // Remember the mapping so the callback can find the checkout even if
    // Payzaty does not send checkout_id back in the redirect URL.
    if (checkoutId) {
      await storeCheckout(reference, checkoutId);
      console.log('[Payzaty] Stored mapping:', reference, '->', checkoutId);
    }

    console.log('[Payzaty] Checkout created — redirect_url:', redirectUrl);

    return res.json({
      success: true,
      checkout_id: data.checkout_id,
      redirect_url: redirectUrl,
    });
  } catch (err) {
    console.error('[Payzaty] Server error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Internal server error. Please try again.',
    });
  }
});

/**
 * GET /api/callback
 *
 * Payzaty redirects the customer here after payment (for both success and
 * failure). We verify the actual checkout status with Payzaty and only then
 * redirect to the real success or cancel page. This prevents showing
 * "Payment Successful" when the Payzaty dashboard reports the payment as failed.
 */
app.get('/api/callback', async (req, res) => {
  try {
    let checkoutId = req.query.checkout_id || req.query.id;
    const reference = req.query.reference;

    // Payzaty may not append checkout_id to response_url, so look it up by
    // our reference if we have one stored.
    if (!checkoutId && reference) {
      const resolvedCheckoutId = await getCheckout(reference);
      if (resolvedCheckoutId) {
        checkoutId = resolvedCheckoutId;
        console.log('[Payzaty] Callback: resolved checkout id from reference', reference, '->', checkoutId);
      }
    }

    if (!checkoutId) {
      console.error('[Payzaty] Callback: missing checkout id (reference:', reference, ')');
      return res.redirect(`/cancel.html?error=missing_checkout_id${reference ? `&reference=${encodeURIComponent(reference)}` : ''}`);
    }

    console.log('[Payzaty] Callback for checkout:', checkoutId, 'reference:', reference);

    const response = await fetch(`${PAYZATY_BASE_URL}/checkout/${checkoutId}`, {
      method: 'GET',
      headers: getAuthHeaders(),
    });

    let data = {};
    const responseText = await response.text();
    console.log('[Payzaty] Callback status response:', responseText);

    if (responseText) {
      try {
        data = JSON.parse(responseText);
      } catch (parseErr) {
        console.error('[Payzaty] Failed to parse callback status response:', parseErr.message);
      }
    }

    if (!response.ok) {
      console.error('[Payzaty] Callback: failed to fetch checkout status', data);
      return res.redirect(`/cancel.html?checkout_id=${encodeURIComponent(checkoutId)}&error=status_lookup_failed`);
    }

    const paid = isPaymentSuccessful(data);
    const status = data.status || 'Unknown';

    console.log('[Payzaty] Callback:', checkoutId, 'status:', status, 'paid:', paid);

    if (paid) {
      return res.redirect(`/success.html?checkout_id=${encodeURIComponent(checkoutId)}`);
    }

    return res.redirect(`/cancel.html?checkout_id=${encodeURIComponent(checkoutId)}&reference=${encodeURIComponent(reference || data.reference || '')}&state=${encodeURIComponent(status)}`);
  } catch (err) {
    console.error('[Payzaty] Callback error:', err.message);
    return res.redirect(`/cancel.html?error=callback_exception`);
  }
});

/**
 * GET /api/payment-status/:checkoutId
 *
 * Queries Payzaty for the current status of a checkout.
 */
app.get('/api/payment-status/:checkoutId', async (req, res) => {
  try {
    const { checkoutId } = req.params;

    if (!checkoutId) {
      return res.status(400).json({
        success: false,
        error: 'Checkout ID is required.',
      });
    }

    console.log('[Payzaty] Querying checkout status:', checkoutId);

    const response = await fetch(`${PAYZATY_BASE_URL}/checkout/${checkoutId}`, {
      method: 'GET',
      headers: getAuthHeaders(),
    });

    let data = {};
    const responseText = await response.text();
    console.log('[Payzaty] Status response:', responseText);

    if (responseText) {
      try {
        data = JSON.parse(responseText);
      } catch (parseErr) {
        console.error('[Payzaty] Failed to parse status response:', parseErr.message);
      }
    }

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        error: data.error_text || data.error || `Payzaty returned status ${response.status}.`,
        details: data,
      });
    }

    return res.json({
      success: true,
      status: data,
    });
  } catch (err) {
    console.error('[Payzaty] Status error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Internal server error. Please try again.',
    });
  }
});

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: PAYZATY_ENV,
  });
});

// ---------------------------------------------------------------------------
// Start server (only when running locally; Vercel uses the exported app)
// ---------------------------------------------------------------------------
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`\n  🚀 Payzaty Payment Server running on port ${PORT}`);
    console.log(`  📍 ${BASE_URL}`);
    console.log(`  🔌 Payzaty environment: ${PAYZATY_ENV} (${PAYZATY_BASE_URL})\n`);
  });
}

module.exports = app;
