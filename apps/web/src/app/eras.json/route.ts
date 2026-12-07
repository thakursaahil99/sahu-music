import { ERAS } from '@sahu/shared';
import { getCatalogue } from '@/lib/catalogue-build';

/**
 * /eras.json: the songs of every decade ("Har daur ke gaane"), as built with the site. Small
 * (only the decades), so the home page loads it in the background and a tap on a decade shows
 * its songs at once, right there.
 */
export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  const c = await getCatalogue();
  const rows: Record<string, unknown[]> = {};
  for (const e of ERAS) {
    const r = c?.rows[e.slug];
    if (r?.length) rows[e.slug] = r.slice(0, 24);
  }
  return new Response(JSON.stringify({ at: c?.at ?? 0, rows }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
