// The sandbox purchase API is retired. Never create or display test wallets.
function retired() {
  return Response.json({ error: 'Тестовая оплата отключена. Используй реальную оплату в Melody.' }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
}
export const GET = retired;
export const POST = retired;
