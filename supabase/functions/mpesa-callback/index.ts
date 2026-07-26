// Public webhook Safaricom calls once the customer accepts/declines/ignores
// the STK push prompt. Matches the order by CheckoutRequestID and records
// the result. Always acknowledges with ResultCode 0 so Safaricom doesn't retry.

import { createClient } from 'jsr:@supabase/supabase-js@2';

function extractMetadataValue(items: any[], name: string) {
  const item = items?.find((i) => i.Name === name);
  return item ? item.Value : null;
}

Deno.serve(async (req) => {
  try {
    const payload = await req.json();
    const callback = payload?.Body?.stkCallback;
    if (!callback?.CheckoutRequestID) {
      return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'Accepted' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    if (callback.ResultCode === 0) {
      const items = callback.CallbackMetadata?.Item || [];
      const receiptNumber = extractMetadataValue(items, 'MpesaReceiptNumber');
      await supabase
        .from('orders')
        .update({ payment_status: 'paid', mpesa_receipt_number: receiptNumber })
        .eq('mpesa_checkout_request_id', callback.CheckoutRequestID);
    } else {
      await supabase
        .from('orders')
        .update({ payment_status: 'failed' })
        .eq('mpesa_checkout_request_id', callback.CheckoutRequestID);
    }

    return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'Accepted' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (_err) {
    // Still acknowledge -- an error here shouldn't cause Safaricom to hammer retries.
    return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'Accepted' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
