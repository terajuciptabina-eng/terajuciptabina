export async function handlePayment(request, env, cors = {}) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  return new Response(JSON.stringify({
    message: "The previous Detailed Quotation payment and promotion flow has been retired. Use the authenticated account subscription endpoint."
  }), {
    status: 410,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors }
  });
}
