import pdf1 from '../netlify/pdfs/AI Arsenal for Entrepreneurs.pdf';
import pdf2 from '../netlify/pdfs/Promotion-Ready With AI Prompts.pdf';
import pdf3 from '../netlify/pdfs/The Invisible Assistant.pdf';
import pdf4 from '../netlify/pdfs/The P.A.C.E Academic Writing Toolkit.pdf';
import pdf5 from '../netlify/pdfs/The Sovereign Sanctuary.pdf';

const WALLET = '0xe4c3a86276c87bbe8b9d8a1aff199bb696b5cf53';
const SITE_URL = 'https://cognibook.netlify.app';

// Module-level regex constants
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BASE64_PAD_REGEX = /=/g;
const BASE64_PLUS_REGEX = /\+/g;
const BASE64_SLASH_REGEX = /\//g;
const BASE64URL_DASH_REGEX = /-/g;
const BASE64URL_UNDERSCORE_REGEX = /_/g;
const DURATION_REGEX = /^(\d+)([smhd])$/;
const FILENAME_SANITIZE_REGEX = /[^a-zA-Z0-9]/g;

// PDF Data modules (bundled via wrangler.jsonc rules)
const pdfMap = {
  'AI Arsenal for Entrepreneurs.pdf': pdf1,
  'Promotion-Ready With AI Prompts.pdf': pdf2,
  'The Invisible Assistant.pdf': pdf3,
  'The P.A.C.E Academic Writing Toolkit.pdf': pdf4,
  'The Sovereign Sanctuary.pdf': pdf5,
};

function base64urlEncode(str) {
  return Buffer.from(str).toString('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = str.length % 4;
  if (pad) str += '='.repeat(4 - pad);
  return Buffer.from(str, 'base64').toString();
}

function parseDuration(str) {
  const match = str.match(/^(\d+)([smhd])$/);
  if (!match) return 900;
  const value = parseInt(match[1]);
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return value * unit;
}

// JWT functions using env.JWT_SECRET
function signJWT(payload, expiresIn = '15m', singleUse = false, secret) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const exp = now + parseDuration(expiresIn);
  const jti = crypto.randomUUID();
  
  const claims = { ...payload, iat: now, exp, jti };
  if (singleUse) claims.singleUse = true;
  
  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedClaims = base64urlEncode(JSON.stringify(claims));
  const signature = crypto.createHmac('sha256', secret)
    .update(`${encodedHeader}.${encodedClaims}`)
    .digest('base64');
  const encodedSig = base64urlEncode(signature);
  
  const token = `${encodedHeader}.${encodedClaims}.${encodedSig}`;
  return token;
}

function verifyJWT(token, secret) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    
    const [header, claims, signature] = parts;
    const expectedSig = base64urlEncode(
      crypto.createHmac('sha256', secret)
        .update(`${header}.${claims}`)
        .digest('base64')
    );
    
    if (signature !== expectedSig) return null;
    
    const payload = JSON.parse(base64urlDecode(claims));
    
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.singleUse) {
      // For single-use, we would need a store; we'll skip for stateless
      // In production, use KV to track used tokens
    }
    
    return payload;
  } catch {
    return null;
  }
}

// PayBis, Transak & MoonPay URL builders
function buildPayBisUrl({ amount, orderId, token, paybisApiKey }) {
  const params = new URLSearchParams({
    amount: amount.toFixed(2),
    currency: 'USD',
    wallet: WALLET,
    network: 'polygon',
  });
  const baseUrl = paybisApiKey 
    ? 'https://paybis.com/widget'
    : 'https://paybis.com/buy/usdc/polygon';
  if (paybisApiKey) params.set('api_key', paybisApiKey);
  return `${baseUrl}?${params.toString()}`;
}

function buildTransakUrl({ amount, orderId, token, transakApiKey }) {
  const params = new URLSearchParams({
    amount: amount.toFixed(2),
    currency: 'USD',
    walletAddress: WALLET,
    network: 'polygon',
    cryptoCurrency: 'USDC',
  });
  if (transakApiKey) params.set('apiKey', transakApiKey);
  return `https://global.transak.com/?${params.toString()}`;
}

function buildMoonPayUrl({ amount, orderId, token, moonpayApiKey, moonpaySecretKey }) {
  const params = new URLSearchParams({
    apiKey: moonpayApiKey,
    baseCurrencyCode: 'usd',
    baseCurrencyAmount: amount.toFixed(2),
    currencyCode: 'usdc_polygon',
    network: 'polygon',
    walletAddress: WALLET,
    lockAmount: 'true',
    externalTransactionId: orderId,
  });
  if (moonpaySecretKey) {
    const signature = crypto.createHmac('sha256', moonpaySecretKey)
      .update(params.toString())
      .digest('hex');
    params.set('signature', signature);
  }
  return `https://buy.moonpay.com/?${params.toString()}`;
}

// Mock provider verification
async function verifyPaymentWithProvider(provider, paymentId, expectedAmount) {
  console.log(`[WEBHOOK] Verifying payment ${paymentId} for provider ${provider}, amount ${expectedAmount}`);
  // In production, implement actual API calls to PayBis/Transak/MoonPay
  return true; // Mock: always verify
}

// Coinbase session token generator
function generateCDPToken(payload, cdpApiKeyName, cdpApiKeyPrivateKey) {
  const header = {
    alg: 'ES256',
    typ: 'JWT',
    kid: cdpApiKeyName,
  };
  
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    ...payload,
    iss: cdpApiKeyName,
    sub: cdpApiKeyName,
    aud: 'coinbase',
    iat: now,
    exp: now + 300, // 5 minutes
  };
  
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedClaims = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  
  const sign = crypto.createSign('SHA256');
  sign.update(signingInput);
  sign.end();
  const signature = sign.sign(cdpApiKeyPrivateKey, 'base64url');
  
  return `${encodedHeader}.${encodedClaims}.${signature}`;
}

// Main fetch handler
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    
    // Handle API routes
    if (path.startsWith('/api/') || path.startsWith('/.netlify/functions/')) {
      // Extract handler name from path
      const handlerName = path.split('/').pop();
      
      // Route to appropriate handler
      switch (handlerName) {
        case 'create-order':
          return handleCreateOrder(request, env);
        case 'payment-webhook':
          return handlePaymentWebhook(request, env);
        case 'order-status':
          return handleOrderStatus(request, env);
        case 'recover-download':
          return handleRecoverDownload(request, env);
        case 'download-ebook':
        case 'download-pdf':
          return handleDownload(request, env);
        case 'coinbase-session':
          return handleCoinbaseSession(request, env);
        default:
          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      }
    }
    
    // Serve static assets (including PDFs via asset binding)
    // For PDFs, we let the asset binding serve them directly (if they are in dist)
    // But our download handlers will fetch PDFs from asset binding and stream them.
    // For all other routes, fall back to asset serving (SPA)
    return env.ASSETS.fetch(request);
  }
};

// Handler implementations

async function handleCreateOrder(request, env) {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405, headers: { 'Content-Type': 'application/json' } });
  }
  
  try {
    const { productId, email, name } = await request.json();
    
    if (!productId || !email || !name) {
      return new Response(JSON.stringify({ error: 'Missing required fields: productId, email, name' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    
    const product = getProduct(productId);
    if (!product) {
      return new Response(JSON.stringify({ error: 'Product not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    
    if (!EMAIL_REGEX.test(email)) {
      return new Response(JSON.stringify({ error: 'Invalid email address' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    
    // Create order (using KV or in-memory for demo)
    // In production, use ORDER_STORE KV
    const order = createOrder({
      productId,
      email,
      name: name.trim(),
      amount: product.price,
      provider: 'paybis',
    });
    
    // Generate JWT for payment session (15 min expiry)
    const paymentToken = signJWT({ orderId: order.id, productId: product.id, amount: product.price }, '15m', false, env.JWT_SECRET);
    
    // Build payment URLs
    const paybisUrl = buildPayBisUrl({ amount: product.price, orderId: order.id, token: paymentToken, paybisApiKey: env.PAYBIS_API_KEY || '' });
    const transakUrl = buildTransakUrl({ amount: product.price, orderId: order.id, token: paymentToken, transakApiKey: env.TRANSAK_API_KEY || '' });
    const moonpayUrl = buildMoonPayUrl({ amount: product.price, orderId: order.id, token: paymentToken, moonpayApiKey: env.MOONPAY_API_KEY || '', moonpaySecretKey: env.MOONPAY_SECRET_KEY || '' });
    
    return new Response(JSON.stringify({
      orderId: order.id,
      amount: product.price,
      product: { id: product.id, title: product.title },
      paybisUrl,
      transakUrl,
      moonpayUrl,
      paymentToken,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    console.error('Create order error:', err);
    return new Response(JSON.stringify({ error: 'Internal server error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}

async function handlePaymentWebhook(request, env) {
  const url = new URL(request.url);
  const { token, paymentId, status, amount, provider } = Object.fromEntries(url.searchParams);
  
  // Handle direct callback without token (PayBis/Transak standard flow)
  if (!token && paymentId) {
    const order = await getOrderByPaymentId(paymentId);
    if (order) return handleVerifiedPayment(order, paymentId, provider, env);
    return new Response(JSON.stringify({ error: 'Order not found for payment' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Verify our JWT token
  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing token' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  const payload = verifyJWT(token, env.JWT_SECRET);
  if (!payload) {
    return new Response(JSON.stringify({ error: 'Invalid or expired token' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }
  
  const order = await getOrder(payload.orderId);
  if (!order) {
    return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  if (order.status !== 'pending') {
    return new Response(JSON.stringify({ error: `Order already ${order.status}` }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Verify amount matches
  const paidAmount = amount ? parseFloat(amount) : payload.amount;
  if (Math.abs(paidAmount - order.amount) > 0.01) {
    return new Response(JSON.stringify({ error: 'Amount mismatch' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Verify with provider if paymentId provided
  if (paymentId) {
    const verified = await verifyPaymentWithProvider(provider || order.provider, paymentId, order.amount);
    if (!verified) {
      return new Response(JSON.stringify({ error: 'Payment verification failed' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
  }
  
  return handleVerifiedPayment(order, paymentId, provider || order.provider, env);
}

async function handleVerifiedPayment(order, paymentId, provider, env) {
  // Update order (using KV in production)
  const updated = updateOrder(order.id, {
    status: 'completed',
    paymentId,
    completedAt: Date.now(),
  });
  
  if (!updated) {
    return new Response(JSON.stringify({ error: 'Failed to update order' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Generate download token (24h expiry, single-use)
  const downloadToken = signJWT(
    { orderId: order.id, productId: order.productId },
    '24h',
    true,
    env.JWT_SECRET
  );
  
  const downloadUrl = `${new URL(request.url).origin}/.netlify/functions/download-pdf?token=${downloadToken}`;
  
  // Send email with download link
  await sendDownloadEmail(order.email, downloadUrl, getProduct(order.productId)?.title || 'Your eBook');
  
  // Redirect to success page with download token
  const redirectUrl = `${new URL(request.url).origin}/#success?token=${downloadToken}`;
  
  return new Response(null, {
    status: 302,
    headers: { Location: redirectUrl },
  });
}

async function handleOrderStatus(request, env) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get('orderId');
  const token = url.searchParams.get('token');
  
  if (!orderId && !token) {
    return new Response(JSON.stringify({ error: 'Missing orderId or token' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  let order;
  if (token) {
    const payload = verifyJWT(token, env.JWT_SECRET);
    if (!payload) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }
    order = await getOrder(payload.orderId);
  } else {
    order = await getOrder(orderId);
  }
  
  if (!order) {
    return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const product = getProduct(order.productId);
  let downloadUrl = null;
  if (order.status === 'completed') {
    const downloadToken = signJWT(
      { orderId: order.id, productId: order.productId },
      '24h',
      true,
      env.JWT_SECRET
    );
    downloadUrl = `${new URL(request.url).origin}/.netlify/functions/download-pdf?token=${downloadToken}`;
  }
  
  return new Response(JSON.stringify({
    orderId: order.id,
    status: order.status,
    product: product ? { id: product.id, title: product.title, price: product.price } : null,
    downloadUrl,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function handleRecoverDownload(request, env) {
  const url = new URL(request.url);
  const { orderId, email } = Object.fromEntries(url.searchParams);
  
  if (!orderId && !email) {
    return new Response(JSON.stringify({ error: 'Missing orderId or email' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  let orders;
  if (orderId) {
    const order = await getOrder(orderId);
    orders = order ? [order] : [];
  } else {
    // In production, use KV to query by email
    orders = []; // placeholder
  }
  
  if (orders.length === 0) {
    return new Response(JSON.stringify({ error: 'No orders found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const completedOrders = orders.filter(o => o.status === 'completed');
  if (completedOrders.length === 0) {
    return new Response(JSON.stringify({ error: 'No completed orders found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Re-issue download tokens for completed orders
  const results = completedOrders.map(order => {
    const downloadToken = signJWT(
      { orderId: order.id, productId: order.productId },
      '24h',
      true,
      env.JWT_SECRET
    );
    const downloadUrl = `${new URL(request.url).origin}/.netlify/functions/download-pdf?token=${downloadToken}`;
    // In production, send email via sendDownloadEmail
    return { orderId: order.id, downloadUrl };
  });
  
  return new Response(JSON.stringify({ orders: results }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function handleDownload(request, env) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  
  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing download token' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  const payload = verifyJWT(token, env.JWT_SECRET);
  if (!payload) {
    return new Response(JSON.stringify({ error: 'Invalid or expired download token' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  
  // For single-use, we would check KV; here we skip for stateless demo
  
  const product = getProduct(payload.productId);
  if (!product) {
    return new Response(JSON.stringify({ error: 'Product not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Check if PDF exists in our map
  const pdfBuffer = pdfMap[product.pdfPath];
  if (!pdfBuffer) {
    return new Response(JSON.stringify({ error: 'PDF file not found on server' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const filename = `${product.title.replace(FILENAME_SANITIZE_REGEX, '_')}.pdf`;
  
  return new Response(pdfBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': pdfBuffer.byteLength.toString(),
      'Cache-Control': 'no-store, must-revalidate, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleCoinbaseSession(request, env) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405, headers: { 'Content-Type': 'application/json' } });
  }
  
  try {
    if (!env.CDP_API_KEY_NAME || !env.CDP_API_KEY_PRIVATE_KEY) {
      return new Response(JSON.stringify({ error: 'Coinbase CDP not configured' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    
    const url = new URL(request.url);
    const amount = url.searchParams.get('amount');
    
    if (!amount) {
      return new Response(JSON.stringify({ error: 'Missing amount parameter' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    
    const amountUsd = parseFloat(amount);
    if (isNaN(amountUsd) || amountUsd <= 0) {
      return new Response(JSON.stringify({ error: 'Invalid amount' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    
    // Generate CDP session token
    const sessionToken = generateCDPToken({
      addresses: [{
        address: WALLET,
        blockchains: ['polygon'],
      }],
      assets: ['USDC'],
      presetFiatAmount: amount,
      fiatCurrency: 'USD',
      defaultAsset: 'USDC',
      defaultNetwork: 'polygon',
      partnerUserId: `order_${Date.now()}`,
    }, env.CDP_API_KEY_NAME, env.CDP_API_KEY_PRIVATE_KEY);
    
    // Build Coinbase Onramp URL
    const params = new URLSearchParams({
      sessionToken,
      defaultAsset: 'USDC',
      defaultNetwork: 'polygon',
      presetFiatAmount: amount,
      fiatCurrency: 'USD',
      partnerUserId: `order_${Date.now()}`,
    });
    
    const coinbaseUrl = `https://coinbase.com/buy?${params.toString()}`;
    
    // Redirect to Coinbase Onramp
    return new Response(null, {
      status: 302,
      headers: {
        Location: coinbaseUrl,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err) {
    console.error('Coinbase session error:', err);
    return new Response(JSON.stringify({ error: 'Failed to create Coinbase session' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}

// Utility functions (copied from netlify functions)

function getProduct(id) {
  const products = [
    { id: 1, title: 'AI Arsenal for Entrepreneurs', pdfPath: 'AI Arsenal for Entrepreneurs.pdf', price: 29.99 },
    { id: 2, title: 'Promotion-Ready with AI Prompts', pdfPath: 'Promotion-Ready With AI Prompts.pdf', price: 27.99 },
    { id: 3, title: 'The P.A.C.E Academic Writing Toolkit', pdfPath: 'The P.A.C.E Academic Writing Toolkit.pdf', price: 24.99 },
    { id: 4, title: 'The Invisible Assistant', pdfPath: 'The Invisible Assistant.pdf', price: 24.99 },
    { id: 5, title: 'The Sovereign Sanctuary', pdfPath: 'The Sovereign Sanctuary.pdf', price: 24.99 },
  ];
  return products.find(p => p.id === parseInt(id));
}

function createOrder({ productId, email, name, amount, provider }) {
  // In production, use ORDER_STORE KV
  return {
    id: crypto.randomUUID(),
    productId: parseInt(productId),
    email,
    name,
    amount: parseFloat(amount),
    provider,
    status: 'pending',
    paymentId: null,
    createdAt: Date.now(),
    completedAt: null,
  };
}

async function getOrder(id) {
  // In production, use ORDER_STORE KV
  return null;
}

async function getOrderByPaymentId(paymentId) {
  // In production, use ORDER_STORE KV
  return null;
}

function updateOrder(id, updates) {
  // In production, use ORDER_STORE KV
  return null;
}

async function sendDownloadEmail(email, downloadUrl, productTitle) {
  console.log(`[EMAIL] Download link sent to ${email} for "${productTitle}"`);
  console.log(`[EMAIL] Download URL: ${downloadUrl}`);
  return true;
}

// crypto is available globally in Cloudflare Workers
const crypto = globalThis.crypto;