import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const offrampSchema = z.object({
  amount: z.number().positive().max(100000),
  currency: z.string().min(3).max(3).toUpperCase(),
  accountNumber: z.string().min(6).max(30),
  bankCode: z.string().min(2).max(20),
  accountName: z.string().min(2).max(100),
  reason: z.string().max(200).optional(),
});

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  const supabaseUrl        = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseAnonKey    = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const bitnobApiKey       = Deno.env.get('BITNOB_API_KEY')?.replace(/^Bearer\s+/i, '').trim() ?? '';

  try {
    // Auth required — schools only
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: req.headers.get('Authorization')! } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401,
      });
    }

    const serviceClient = createClient(supabaseUrl, supabaseServiceKey);

    // Step 1: Fetch school using only stable columns (always exist)
    const { data: school, error: schoolError } = await serviceClient
      .from('schools')
      .select('id, name, total_received, wallet_address')
      .eq('profile_id', user.id)
      .single();

    if (schoolError || !school) {
      return new Response(JSON.stringify({ error: 'School not found. Make sure you are logged in as a school.' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404,
      });
    }

    // Step 2: Try to get Bitnob wallet columns (only exist after migration)
    let bitnobWalletId: string | null = null;
    let bitnobWalletAddress: string | null = null;

    try {
      const { data: walletData } = await serviceClient
        .from('schools')
        .select('bitnob_wallet_id, bitnob_wallet_address')
        .eq('id', school.id)
        .single();
      bitnobWalletId      = walletData?.bitnob_wallet_id ?? null;
      bitnobWalletAddress = walletData?.bitnob_wallet_address ?? null;
    } catch {
      // Migration not run yet — columns don't exist
    }

    if (!bitnobWalletId) {
      return new Response(JSON.stringify({
        error: 'Your Bitnob wallet has not been set up yet. It will be created automatically when you receive your first donation. Please try again after receiving a donation.',
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });
    }

    // Step 3: Validate the request body
    const rawBody = await req.json();
    const validation = offrampSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ');
      return new Response(JSON.stringify({ error: `Validation failed: ${msg}` }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400,
      });
    }

    const { amount, currency, accountNumber, bankCode, accountName, reason } = validation.data;

    if (!bitnobApiKey) {
      return new Response(JSON.stringify({ error: 'Payment system not configured. Please contact support.' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503,
      });
    }

    // Step 4: Initiate Bitnob mobile money payout
    const reference = `offramp-${school.id}-${Date.now()}`;
    const offrampPayload = {
      walletId: bitnobWalletId,
      amount,
      currency,
      accountNumber,
      bankCode,
      accountName,
      narration: reason || `FlowAid withdrawal for ${school.name}`,
      reference,
    };

    const res = await fetch('https://sandboxapi.bitnob.co/api/v1/payouts/mobile-money', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${bitnobApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(offrampPayload),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      console.error('Bitnob offramp error:', data);
      return new Response(JSON.stringify({
        error: data?.message || `Offramp failed (HTTP ${res.status})`,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });
    }

    // Step 5: Record withdrawal in donations table
    // Only include columns we know exist; wrap new columns in try/catch
    const withdrawalRecord: Record<string, unknown> = {
      school_id: school.id,
      amount: -amount, // negative = outgoing withdrawal
      status: 'offramp_requested',
      purpose: `Offramp to ${currency} (${accountNumber})`,
      transaction_hash: data?.data?.reference || reference,
    };

    const { error: insertErr } = await serviceClient.from('donations').insert(withdrawalRecord);

    // Try to also set the new columns if they exist
    if (!insertErr) {
      try {
        // Get the just-inserted row's ID and update new columns
        const { data: row } = await serviceClient
          .from('donations')
          .select('id')
          .eq('transaction_hash', data?.data?.reference || reference)
          .single();
        if (row?.id) {
          await serviceClient.from('donations').update({
            payment_method: 'offramp',
            offramp_requested: true,
            offramp_status: 'pending',
          }).eq('id', row.id);
        }
      } catch {
        // New columns not yet available — donation still recorded, no problem
      }
    }

    return new Response(JSON.stringify({
      success: true,
      reference: data?.data?.reference || reference,
      status: data?.data?.status || 'pending',
      schoolWalletAddress: bitnobWalletAddress,
      message: `Withdrawal of ${currency} equivalent initiated. Funds arrive in 1–2 business days.`,
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });

  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'An unexpected error occurred';
    console.error('Offramp error:', msg);
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400,
    });
  }
});
