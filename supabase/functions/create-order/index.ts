// Creates a customer + order + order_items, then triggers an M-Pesa STK push.
// Runs with the service-role key (auto-injected by Supabase), so it bypasses
// RLS -- this is the only place customer/order rows get written from the
// storefront. The anon key never touches these tables directly.

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';

const MPESA_ENV = Deno.env.get('MPESA_ENV') || 'sandbox';
const MPESA_BASE_URL = MPESA_ENV === 'production'
  ? 'https://api.safaricom.co.ke'
  : 'https://sandbox.safaricom.co.ke';

function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('254') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return '254' + digits.slice(1);
  if (digits.startsWith('7') && digits.length === 9) return '254' + digits;
  if (digits.startsWith('1') && digits.length === 9) return '254' + digits;
  return null;
}

async function getMpesaAccessToken(): Promise<string> {
  const consumerKey = Deno.env.get('MPESA_CONSUMER_KEY')!;
  const consumerSecret = Deno.env.get('MPESA_CONSUMER_SECRET')!;
  const credentials = btoa(`${consumerKey}:${consumerSecret}`);

  const res = await fetch(`${MPESA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${credentials}` },
  });
  if (!res.ok) throw new Error('Could not authenticate with M-Pesa.');
  const data = await res.json();
  return data.access_token;
}

function mpesaTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

async function initiateStkPush(orderId: string, phone: string, amount: number) {
  const shortcode = Deno.env.get('MPESA_SHORTCODE')!;
  const passkey = Deno.env.get('MPESA_PASSKEY')!;
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const timestamp = mpesaTimestamp();
  const password = btoa(`${shortcode}${passkey}${timestamp}`);
  const accessToken = await getMpesaAccessToken();

  const res = await fetch(`${MPESA_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.max(1, Math.round(amount)),
      PartyA: phone,
      PartyB: shortcode,
      PhoneNumber: phone,
      CallBackURL: `${supabaseUrl}/functions/v1/mpesa-callback`,
      AccountReference: `Topa-${orderId.slice(0, 8)}`,
      TransactionDesc: 'Topa Nation order',
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.CheckoutRequestID) {
    throw new Error(data.errorMessage || 'M-Pesa did not accept the payment request.');
  }
  return data.CheckoutRequestID as string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const body = await req.json();
    const { name, phone, email, address, notes, items, subtotal, total } = body;

    if (!name || !phone || !Array.isArray(items) || items.length === 0 || !total) {
      return new Response(JSON.stringify({ error: 'Missing required order details.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const normalizedPhone = normalizePhone(String(phone));
    if (!normalizedPhone) {
      return new Response(JSON.stringify({ error: 'Enter a valid Safaricom phone number, e.g. 0712345678.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data: customer, error: customerError } = await supabase
      .from('customers')
      .upsert(
        { name, phone: normalizedPhone, email: email || null, address: address || null },
        { onConflict: 'phone' },
      )
      .select()
      .single();
    if (customerError) throw new Error('Could not save customer details.');

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert({
        customer_id: customer.id,
        subtotal,
        total,
        shipping_address: address || null,
        notes: notes || null,
      })
      .select()
      .single();
    if (orderError) throw new Error('Could not create the order.');

    const orderItems = items.map((item: any) => ({
      order_id: order.id,
      product_id: item.product_id || null,
      product_name: item.product_name,
      unit_price: item.unit_price,
      quantity: item.quantity,
      color: item.color || null,
    }));
    const { error: itemsError } = await supabase.from('order_items').insert(orderItems);
    if (itemsError) throw new Error('Could not save order items.');

    try {
      const checkoutRequestId = await initiateStkPush(order.id, normalizedPhone, total);
      await supabase.from('orders').update({ mpesa_checkout_request_id: checkoutRequestId }).eq('id', order.id);
      return new Response(JSON.stringify({ orderId: order.id }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    } catch (mpesaError) {
      // Order exists but payment prompt failed to send -- surface this distinctly
      // so the storefront can offer a retry without creating a duplicate order.
      return new Response(
        JSON.stringify({ orderId: order.id, error: (mpesaError as Error).message }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message || 'Something went wrong.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
