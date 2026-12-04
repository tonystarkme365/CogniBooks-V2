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
  return btoa(str)
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = str.length % 4;
  if (pad) str += '='.repeat(4 - pad);
  return atob(str);
}

function parseDuration(str) {
  const match = str.match(/^(\d+)([smhd])$/);
  if (!match) return 900;
  const value = parseInt(match[1]);
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return value * unit;
}

// Web Crypto HMAC-SHA256 for JWT
async function hmacSha256(secret, message) {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const messageData = encoder.encode(message);
  
  const key = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
  
  const signature = await crypto.subtle.sign('HMAC', key, messageData);
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

// JWT functions using Web Crypto
async function signJWT(payload, expiresIn = '15m', singleUse = false, secret) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const exp = now + parseDuration(expiresIn);
  const jti = crypto.randomUUID();
  
  const claims = { ...payload, iat: now, exp, jti };
  if (singleUse) claims.singleUse = true;
  
  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedClaims = base64urlEncode(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signature = await hmacSha256(secret, signingInput);
  const encodedSig = base64urlEncode(signature);
  
  const token = `${encodedHeader}.${encodedClaims}.${encodedSig}`;
  return token;
}

async function verifyJWT(token, secret) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    
    const [header, claims, signature] = parts;
    const signingInput = `${header}.${claims}`;
    const expectedSig = base64urlEncode(await hmacSha256(secret, signingInput));
    
    if (signature !== expectedSig) return null;
    
    const payload = JSON.parse(base64urlDecode(claims));
    
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.singleUse) {
      // Check TOKEN_STORE KV for usage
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

async function buildMoonPayUrl({ amount, orderId, token, moonpayApiKey, moonpaySecretKey }) {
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
    const signature = await hmacSha256(moonpaySecretKey, params.toString());
    params.set('signature', Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(params.toString())))).map(b => b.toString(16).padStart(2, '0')).join(''));
  }
  return `https://buy.moonpay.com/?${params.toString()}`;
}

// Provider verification
async function verifyPaymentWithProvider(provider, paymentId, expectedAmount, env) {
  console.log(`[WEBHOOK] Verifying payment ${paymentId} for provider ${provider}, amount ${expectedAmount}`);
  
  switch (provider) {
    case 'paybis': {
      if (!env.PAYBIS_API_KEY) return false;
      try {
        const res = await fetch(`https://api.paybis.com/v1/orders/${paymentId}`, {
          headers: { 'Authorization': `Bearer ${env.PAYBIS_API_KEY}` }
        });
        const data = await res.json();
        return data.status === 'completed' && 
               Math.abs(data.amount - expectedAmount) < 0.01 &&
               data.wallet_address?.toLowerCase() === WALLET.toLowerCase();
      } catch { return false; }
    }
    case 'transak': {
      if (!env.TRANSAK_API_KEY) return false;
      try {
        const res = await fetch(`https://api.transak.com/api/v1/order/${paymentId}`, {
          headers: { 'api-key': env.TRANSAK_API_KEY }
        });
        const data = await res.json();
        return data.status === 'COMPLETED' &&
               data.crypto_currency === 'USDC' &&
               data.network === 'polygon' &&
               data.wallet_address?.toLowerCase() === WALLET.toLowerCase();
      } catch { return false; }
    }
    case 'moonpay': {
      if (!env.MOONPAY_API_KEY) return false;
      try {
        const res = await fetch(`https://api.moonpay.com/v3/transactions/${paymentId}`, {
          headers: { 'Authorization': `Bearer ${env.MOONPAY_API_KEY}` }
        });
        const data = await res.json();
        return data.type === 'crypto_purchase_completed' &&
               data.crypto_currency === 'usdc' &&
               data.network === 'polygon' &&
               data.wallet_address?.toLowerCase() === WALLET.toLowerCase();
      } catch { return false; }
    }
    default:
      return false;
  }
}

// Coinbase session token generator (uses ES256 - requires Web Crypto sign)
async function generateCDPToken(payload, cdpApiKeyName, cdpApiKeyPrivateKey) {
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
    exp: now + 300,
  };
  
  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedClaims = base64urlEncode(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  
  // Import private key for ES256
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    str2ab(cdpApiKeyPrivateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  
  const encodedSig = base64urlEncode(btoa(String.fromCharCode(...new Uint8Array(signature))));
  
  return `${encodedHeader}.${encodedClaims}.${encodedSig}`;
}

function str2ab(str) {
  const buf = new ArrayBuffer(str.length);
  const bufView = new Uint8Array(buf);
  for (let i = 0, strLen = str.length; i < strLen; i++) {
    bufView[i] = str.charCodeAt(i);
  }
  return buf;
}

// KV helper functions
async function kvGet(store, key) {
  const value = await store.get(key);
  return value ? JSON.parse(value) : null;
}

async function kvPut(store, key, value, expirationTtl) {
  await store.put(key, JSON.stringify(value), { expirationTtl });
}

async function kvDelete(store, key) {
  await store.delete(key);
}

async function kvList(store, prefix) {
  const list = await store.list({ prefix });
  const results = [];
  for (const key of list.keys) {
    const value = await store.get(key.name);
    if (value) results.push(JSON.parse(value));
  }
  return results;
}

// Main fetch handler
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    
    // Handle API routes
    if (path.startsWith('/api/') || path.startsWith('/.netlify/functions/')) {
      const handlerName = path.split('/').pop();
      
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
    
    const order = {
      id: crypto.randomUUID(),
      productId: parseInt(productId),
      email,
      name: name.trim(),
      amount: product.price,
      provider: 'paybis',
      status: 'pending',
      paymentId: null,
      createdAt: Date.now(),
      completedAt: null,
    };
    
    // Store in ORDER_STORE KV
    await kvPut(env.ORDER_STORE, `order:${order.id}`, order);
    await kvPut(env.ORDER_STORE, `order:payment:${order.id}`, order);
    await kvPut(env.ORDER_STORE, `order:email:${email}:${order.id}`, order);
    
    const paymentToken = await signJWT({ orderId: order.id, productId: product.id, amount: product.price }, '15m', false, env.JWT_SECRET);
    
    const paybisUrl = buildPayBisUrl({ amount: product.price, orderId: order.id, token: paymentToken, paybisApiKey: env.PAYBIS_API_KEY || '' });
    const transakUrl = buildTransakUrl({ amount: product.price, orderId: order.id, token: paymentToken, transakApiKey: env.TRANSAK_API_KEY || '' });
    const moonpayUrl = await buildMoonPayUrl({ amount: product.price, orderId: order.id, token: paymentToken, moonpayApiKey: env.MOONPAY_API_KEY || '', moonpaySecretKey: env.MOONPAY_SECRET_KEY || '' });
    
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
  
  // Idempotency check
  if (paymentId) {
    const idempotencyKey = `webhook:${provider}:${paymentId}`;
    const existing = await env.IDEMPOTENCY_STORE.get(idempotencyKey);
    if (existing) {
      return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  }
  
  // Handle direct callback without token (PayBis/Transak standard flow)
  if (!token && paymentId) {
    const orders = await kvList(env.ORDER_STORE, `order:payment:`);
    const order = orders.find(o => o.paymentId === paymentId);
    if (order) return handleVerifiedPayment(order, paymentId, provider, env, request);
    return new Response(JSON.stringify({ error: 'Order not found for payment' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing token' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload) {
    return new Response(JSON.stringify({ error: 'Invalid or expired token' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }
  
  const order = await kvGet(env.ORDER_STORE, `order:${payload.orderId}`);
  if (!order) {
    return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  if (order.status !== 'pending') {
    return new Response(JSON.stringify({ error: `Order already ${order.status}` }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  const paidAmount = amount ? parseFloat(amount) : payload.amount;
  if (Math.abs(paidAmount - order.amount) > 0.01) {
    return new Response(JSON.stringify({ error: 'Amount mismatch' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  if (paymentId) {
    const verified = await verifyPaymentWithProvider(provider || order.provider, paymentId, order.amount, env);
    if (!verified) {
      return new Response(JSON.stringify({ error: 'Payment verification failed' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
  }
  
  return handleVerifiedPayment(order, paymentId, provider || order.provider, env, request);
}

async function handleVerifiedPayment(order, paymentId, provider, env, request) {
  const updated = { ...order, status: 'completed', paymentId, completedAt: Date.now() };
  
  await kvPut(env.ORDER_STORE, `order:${order.id}`, updated);
  if (paymentId) await kvPut(env.ORDER_STORE, `order:payment:${paymentId}`, updated);
  await kvPut(env.ORDER_STORE, `order:email:${order.email}:${order.id}`, updated);
  
  // Mark idempotency
  if (paymentId) {
    await env.IDEMPOTENCY_STORE.put(`webhook:${provider}:${paymentId}`, 'completed', { expirationTtl: 86400 * 7 });
  }
  
  const downloadToken = await signJWT(
    { orderId: order.id, productId: order.productId },
    '24h',
    true,
    env.JWT_SECRET
  );
  
  // Store single-use token in TOKEN_STORE
  const tokenPayload = await verifyJWT(downloadToken, env.JWT_SECRET);
  if (tokenPayload?.jti) {
    await kvPut(env.TOKEN_STORE, `token:${tokenPayload.jti}`, { used: false, exp: tokenPayload.exp }, 86400);
  }
  
  const downloadUrl = `${new URL(request.url).origin}/.netlify/functions/download-pdf?token=${downloadToken}`;
  
  await sendDownloadEmail(order.email, downloadUrl, getProduct(order.productId)?.title || 'Your eBook');
  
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
    const payload = await verifyJWT(token, env.JWT_SECRET);
    if (!payload) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }
    order = await kvGet(env.ORDER_STORE, `order:${payload.orderId}`);
  } else {
    order = await kvGet(env.ORDER_STORE, `order:${orderId}`);
  }
  
  if (!order) {
    return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const product = getProduct(order.productId);
  let downloadUrl = null;
  if (order.status === 'completed') {
    const downloadToken = await signJWT(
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
  
  let orders = [];
  if (orderId) {
    const order = await kvGet(env.ORDER_STORE, `order:${orderId}`);
    orders = order ? [order] : [];
  } else {
    orders = await kvList(env.ORDER_STORE, `order:email:${email}:`);
  }
  
  if (orders.length === 0) {
    return new Response(JSON.stringify({ error: 'No orders found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const completedOrders = orders.filter(o => o.status === 'completed');
  if (completedOrders.length === 0) {
    return new Response(JSON.stringify({ error: 'No completed orders found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const results = completedOrders.map(async (order) => {
    const downloadToken = await signJWT(
      { orderId: order.id, productId: order.productId },
      '24h',
      true,
      env.JWT_SECRET
    );
    const downloadUrl = `${new URL(request.url).origin}/.netlify/functions/download-pdf?token=${downloadToken}`;
    return { orderId: order.id, downloadUrl };
  });
  
  const resolvedResults = await Promise.all(results);
  
  return new Response(JSON.stringify({ orders: resolvedResults }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function handleDownload(request, env) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  
  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing download token' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  
  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload) {
    return new Response(JSON.stringify({ error: 'Invalid or expired download token' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Check single-use token in TOKEN_STORE
  if (payload.singleUse && payload.jti) {
    const tokenEntry = await kvGet(env.TOKEN_STORE, `token:${payload.jti}`);
    if (!tokenEntry || tokenEntry.used) {
      return new Response(JSON.stringify({ error: 'Download token already used' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
  }
  
  const product = getProduct(payload.productId);
  if (!product) {
    return new Response(JSON.stringify({ error: 'Product not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  const pdfBuffer = pdfMap[product.pdfPath];
  if (!pdfBuffer) {
    return new Response(JSON.stringify({ error: 'PDF file not found on server' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  
  // Mark token as used
  if (payload.singleUse && payload.jti) {
    const tokenEntry = await kvGet(env.TOKEN_STORE, `token:${payload.jti}`);
    if (tokenEntry) {
      tokenEntry.used = true;
      await kvPut(env.TOKEN_STORE, `token:${payload.jti}`, tokenEntry, 86400);
    }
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
    
    const sessionToken = await generateCDPToken({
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
    
    const params = new URLSearchParams({
      sessionToken,
      defaultAsset: 'USDC',
      defaultNetwork: 'polygon',
      presetFiatAmount: amount,
      fiatCurrency: 'USD',
      partnerUserId: `order_${Date.now()}`,
    });
    
    const coinbaseUrl = `https://coinbase.com/buy?${params.toString()}`;
    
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

// Utility functions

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

async function sendDownloadEmail(email, downloadUrl, productTitle) {
  // In production, integrate with Resend/SendGrid
  console.log(`[EMAIL] Download link sent to ${email} for "${productTitle}"`);
  console.log(`[EMAIL] Download URL: ${downloadUrl}`);
  return true;
}