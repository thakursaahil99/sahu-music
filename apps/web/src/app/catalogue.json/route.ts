import { getCatalogue } from '@/lib/catalogue-build';

/**
 * /catalogue.json: every category's songs as built with the site (the language and mood rows hold
 * the original songs from YouTube). The player uses it for "More like this" and to keep playing
 * similar songs when the queue ends, without spending YouTube quota in the browser.
 */
export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  const c = await getCatalogue();
  const body = c ? { at: c.at, hits: c.hits, chart: c.chart, rows: c.rows } : { at: 0, hits: [], chart: [], rows: {} };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
