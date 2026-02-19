import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const donationSchema = z.object({
  productId: z.string().regex(uuidRegex, 'Invalid product ID format'),
  amount: z.number().positive('Amount must be positive').max(1000000),
  quantity: z.number().int().positive().max(10000).default(1),
  schoolId: z.string().regex(uuidRegex, 'Invalid school ID format').optional().nullable(),
  isAnonymous: z.boolean().default(false),
  anonymousEmail: z.string().email().max(255).optional().nullable(),
  anonymousName: z.string().max(100).optional().nullable(),
});

const rateLimitMap = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

function checkRateLimit(identifier: string) {
  const now = Date.now();
  const entry = rateLimitMap.get(identifier);
  if (!entry || now > entry.resetTime) {
    rateLimitMap.set(identifier, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true };
  }
  if (entry.count >= RATE_LIMIT_MAX) return { allowed: false };
  entry.count++;
  return { allowed: true };
}

async function bitnobRequest(path: string, method: string, body: unknown, apiKey: string) {
  const res = await fetch(`https://sandboxapi.bitnob.co${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

async function ensureBitnobCustomer(email: string, firstName: string, lastName: string, apiKey: string) {
  const customerRes = await bitnobRequest('/api/v1/customers', 'POST', { email, firstName, lastName }, apiKey);
  if (!customerRes.ok && customerRes.status !== 400) {
    throw new Error(`Bitnob customer creation failed: ${JSON.stringify(customerRes.data)}`);
  }
  const customerId: string =
    customerRes.data?.data?.id ||
    customerRes.data?.data?.customer?.id ||
    customerRes.data?.id;
  if (!customerId) throw new Error('Could not determine Bitnob customer ID');

  const walletRes = await bitnobRequest('/api/v1/wallets', 'POST', {
    customerId, currency: 'USD', label: 'FlowAid Wallet',
  }, apiKey);
  if (!walletRes.ok && walletRes.status !== 400) {
    throw new Error(`Bitnob wallet creation failed: ${JSON.stringify(walletRes.data)}`);
  }

  return {
    customerId,
    walletId: walletRes.data?.data?.id ?? '',
    walletAddress: walletRes.data?.data?.address || walletRes.data?.data?.walletAddress || '',
  };
}

// Wraps column reads that may not exist yet — returns nulls gracefully
async function safeGetBitnobWallet(svc: ReturnType<typeof createClient>, table: string, id: string) {
  try {
    const { data } = await svc
      .from(table)
      .select('bitnob_wallet_id, bitnob_wallet_address, bitnob_customer_id')
      .eq('id', id)
      .single();
    return {
      bitnob_wallet_id: data?.bitnob_wallet_id ?? null,
      bitnob_wallet_address: data?.bitnob_wallet_address ?? null,
      bitnob_customer_id: data?.bitnob_customer_id ?? null,
    };
  } catch {
    return { bitnob_wallet_id: null, bitnob_wallet_address: null, bitnob_customer_id: null };
  }
}

// Wraps column updates that may not exist yet — silently skips if they fail
async function safeUpdate(svc: ReturnType<typeof createClient>, table: string, id: string, updates: Record<string, unknown>) {
  try {
    await svc.from(table).update(updates).eq('id', id);
  } catch (e) {
    console.warn(`safeUpdate(${table}) skipped — column may not exist yet:`, e);
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  const supabaseUrl        = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseAnonKey    = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const bitnobApiKey       = Deno.env.get('BITNOB_API_KEY')?.replace(/^Bearer\s+/i, '').trim() ?? '';

  try {
    const rawBody = await req.json();
    const validation = donationSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ');
      return new Response(JSON.stringify({ error: `Validation failed: ${msg}` }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400,
      });
    }

    const { productId, amount, quantity, schoolId, isAnonymous, anonymousEmail, anonymousName } = validation.data;

    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const rlKey = isAnonymous ? (anonymousEmail || clientIp) : clientIp;
    if (!checkRateLimit(rlKey).allowed) {
      return new Response(JSON.stringify({ error: 'Too many attempts. Try again later.' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 429,
      });
    }

    const svc = createClient(supabaseUrl, supabaseServiceKey);

    let userId: string | null = null;
    let userEmail: string | null = anonymousEmail ?? null;
    let userFullName = anonymousName || 'Donor';
    let donorWalletId: string | null = null;

    if (!isAnonymous) {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: req.headers.get('Authorization')! } },
      });
      const { data: { user }, error: authErr } = await userClient.auth.getUser();
      if (authErr || !user) throw new Error('Unauthorized — please log in');
      userId    = user.id;
      userEmail = user.email ?? null;

      // Only select columns that always exist
      const { data: profile } = await svc.from('profiles').select('full_name').eq('id', userId).single();
      userFullName = profile?.full_name || 'Donor';

      // Safe read of bitnob columns
      const dw = await safeGetBitnobWallet(svc, 'profiles', userId);
      donorWalletId = dw.bitnob_wallet_id;

      if (bitnobApiKey && !donorWalletId && userEmail) {
        try {
          const parts = userFullName.split(' ');
          const { customerId, walletId, walletAddress } = await ensureBitnobCustomer(
            userEmail, parts[0] || 'Donor', parts.slice(1).join(' ') || 'User', bitnobApiKey,
          );
          await safeUpdate(svc, 'profiles', userId, {
            bitnob_customer_id: customerId,
            bitnob_wallet_id: walletId,
            bitnob_wallet_address: walletAddress,
          });
          donorWalletId = walletId;
        } catch (e) { console.error('Donor wallet provision failed:', e); }
      }
    }

    // Fetch product — only stable columns
    const { data: product, error: productErr } = await svc
      .from('products')
      .select('id, name, price, school_id, schools(id, name, profile_id)')
      .eq('id', productId)
      .single();

    if (productErr || !product) throw new Error(`Product not found (id: ${productId})`);

    const schoolRec   = product.schools as { id: string; name: string; profile_id: string } | null;
    const finalSchoolId: string | null = schoolRec?.id || schoolId || product.school_id || null;
    const schoolName  = schoolRec?.name || 'the school';

    let schoolWalletId: string | null = null;
    let schoolWalletAddress: string | null = null;

    if (finalSchoolId) {
      const sw = await safeGetBitnobWallet(svc, 'schools', finalSchoolId);
      schoolWalletId      = sw.bitnob_wallet_id;
      schoolWalletAddress = sw.bitnob_wallet_address;

      if (bitnobApiKey && !schoolWalletId && schoolRec?.profile_id) {
        try {
          const { data: sp } = await svc
            .from('profiles').select('email, full_name').eq('id', schoolRec.profile_id).single();
          if (sp?.email) {
            const parts = (sp.full_name || 'School Admin').split(' ');
            const { customerId, walletId, walletAddress } = await ensureBitnobCustomer(
              sp.email, parts[0], parts.slice(1).join(' ') || 'Admin', bitnobApiKey,
            );
            await safeUpdate(svc, 'schools', finalSchoolId, {
              bitnob_wallet_id: walletId,
              bitnob_wallet_address: walletAddress,
            });
            schoolWalletId      = walletId;
            schoolWalletAddress = walletAddress;
            console.log('School wallet provisioned. Customer:', customerId);
          }
        } catch (e) { console.error('School wallet provision failed:', e); }
      }
    }

    // Create donation — only use columns that always exist
    const donationInsert: Record<string, unknown> = {
      school_id:  finalSchoolId,
      product_id: productId,
      amount,
      quantity,
      status:  'pending',
      purpose: isAnonymous
        ? `Anonymous donation for ${product.name}${anonymousName ? ` from ${anonymousName}` : ''}`
        : `Donation for ${product.name}`,
    };
    if (userId) donationInsert.donor_id = userId;

    const { data: donation, error: donationErr } = await svc
      .from('donations').insert(donationInsert).select().single();

    if (donationErr || !donation) {
      console.error('Donation insert error:', donationErr);
      throw new Error('Failed to create donation record');
    }

    // Try to stamp payment_method (safe if column missing)
    await safeUpdate(svc, 'donations', donation.id, { payment_method: 'bitnob_wallet' });

    // Wallet-to-wallet transfer
    let transferStatus = 'manual_required';
    let transferError: string | null = null;

    if (bitnobApiKey && schoolWalletId) {
      try {
        const payload: Record<string, unknown> = {
          receiverWalletId: schoolWalletId,
          amount,
          currency:    'USD',
          description: `Donation: ${product.name} | Ref: ${donation.id}`,
          reference:   donation.id,
        };
        if (donorWalletId) payload.senderWalletId = donorWalletId;

        const tr = await bitnobRequest('/api/v1/wallets/transfer', 'POST', payload, bitnobApiKey);

        if (tr.ok) {
          transferStatus = 'completed';
          const txHash = tr.data?.data?.reference || tr.data?.data?.id || donation.id;
          await svc.from('donations').update({ status: 'completed', transaction_hash: txHash }).eq('id', donation.id);
        } else {
          transferError = tr.data?.message || `Transfer failed (HTTP ${tr.status})`;
          console.error('Bitnob transfer error:', tr.data);
          await svc.from('donations').update({ status: 'processing', transaction_hash: donation.id }).eq('id', donation.id);
        }
      } catch (e) {
        transferError = String(e);
        await svc.from('donations').update({ status: 'processing' }).eq('id', donation.id);
      }
    } else {
      await svc.from('donations').update({ status: 'processing' }).eq('id', donation.id);
    }

    // Fire confirmation email (non-blocking)
    fetch(`${supabaseUrl}/functions/v1/send-donation-confirmation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${supabaseAnonKey}` },
      body: JSON.stringify({
        email: userEmail,
        donorName: isAnonymous ? anonymousName : userFullName,
        productName: product.name,
        amount, quantity,
        schoolName,
        donationId: donation.id,
        schoolWalletAddress: schoolWalletAddress,
      }),
    }).catch(e => console.error('Email error:', e));

    return new Response(JSON.stringify({
      success:             true,
      donationId:          donation.id,
      schoolWalletAddress: schoolWalletAddress,
      transferStatus,
      transferError,
      message: transferStatus === 'completed'
        ? `$${amount} successfully sent to ${schoolName}!`
        : schoolWalletAddress
          ? `Donation recorded! Send $${amount} to the school's Bitnob wallet:\n${schoolWalletAddress}`
          : `Donation of $${amount} recorded for ${schoolName}. Wallet details will be sent by email.`,
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });

  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'An unexpected error occurred';
    console.error('process-donation fatal error:', msg);
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400,
    });
  }
});
