// Lets the checkout page poll payment status for the order it just created,
// without granting the anon key any direct table access. Returns only the
// minimal fields needed -- no customer PII.

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const url = new URL(req.url);
  const orderId = url.searchParams.get('id');
  if (!orderId) {
    return new Response(JSON.stringify({ error: 'Missing order id.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data, error } = await supabase
    .from('orders')
    .select('status, payment_status, total')
    .eq('id', orderId)
    .single();

  if (error || !data) {
    return new Response(JSON.stringify({ error: 'Order not found.' }), {
      status: 404,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify(data), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
