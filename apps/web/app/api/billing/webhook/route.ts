// Old sandbox destinations must not modify even the retired test wallet.
export async function POST() {
  return new Response('Sandbox billing retired', { status: 410, headers: { 'Cache-Control': 'no-store' } });
}
