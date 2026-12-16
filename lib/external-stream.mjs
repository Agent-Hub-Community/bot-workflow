export const latestUrl = 'https://aihot.news/api/v1/items?mode=all&window=7d&by=published&limit=100';

// The page size is transport only. A feed timestamp is a discovery hint, not proof of release.
export async function collectLatest(get, { windowStart, cutoff }) {
  const start = Date.parse(windowStart), end = Date.parse(cutoff);
  const items = new Map(), cursors = new Set();
  const url = new URL(latestUrl);
  let pages = 0;
  for (;;) {
    const batch = await get(url.href);
    pages++;
    if (!Array.isArray(batch.items) || !batch.page) throw new Error('Invalid AIHOT page');
    let crossed = false;
    for (const item of batch.items) {
      const time = Date.parse(item.publishedAt);
      if (!Number.isFinite(time) || !item.id) throw new Error('Missing AIHOT timestamp or ID');
      if (time < start) crossed = true;
      else if (time < end) {
        const { id, title, publishedAt, source, links } = item;
        items.set(id, { id, title, publishedAt, source, links });
      }
    }
    if (crossed || batch.page.hasMore === false) {
      return { pages, reachedStart: crossed, items: [...items.values()] };
    }
    const cursor = batch.page.nextCursor;
    if (!cursor || cursors.has(cursor)) throw new Error('AIHOT pagination stalled');
    cursors.add(cursor);
    url.searchParams.set('cursor', cursor);
  }
}
