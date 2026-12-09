// ============================================================================
// PEGASUS — Live YouTube News Feed (Atom RSS -> cached JSON, zero API key)
// Channel: @PegasusCapitalNetwork (UCuQn1Q0F3xlJwc9UBqyzYbw)
// ============================================================================

const CHANNEL_ID = 'UCuQn1Q0F3xlJwc9UBqyzYbw';
const FEED_URL = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL_ID;
const CHANNEL_URL = 'https://www.youtube.com/@PegasusCapitalNetwork';

function decodeXml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

export function parseYouTubeFeed(xml, limit = 12) {
  const src = String(xml || '');
  const entries = src.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const out = [];
  for (const e of entries) {
    const idM = e.match(/<yt:videoId>([A-Za-z0-9_-]{6,20})<\/yt:videoId>/i);
    const titleM = e.match(/<title>([\s\S]*?)<\/title>/i);
    const pubM = e.match(/<published>([^<]+)<\/published>/i);
    const descM = e.match(/<media:description>([\s\S]*?)<\/media:description>/i);
    if (!idM || !titleM) continue;
    const id = idM[1];
    const title = decodeXml(titleM[1]);
    const published = pubM ? pubM[1].trim() : '';
    const summary = descM ? decodeXml(descM[1]).replace(/\s+/g, ' ').slice(0, 220) : '';
    out.push({
      id,
      title,
      published,
      url: 'https://www.youtube.com/watch?v=' + id,
      thumb: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
      is_news: /pegasus news/i.test(title),
      summary,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export default async function handler(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
  const u = new URL(request.url);
  const rawLim = parseInt(u.searchParams.get('limit') || '12', 10);
  const limit = Number.isFinite(rawLim) ? Math.min(15, Math.max(1, rawLim)) : 12;

  try {
    const res = await fetch(FEED_URL, {
      headers: { 'User-Agent': 'PegasusCapitalNetwork/1.0' },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) throw new Error('YouTube feed HTTP ' + res.status);
    const xml = await res.text();
    const videos = parseYouTubeFeed(xml, limit);
    const body = JSON.stringify({
      channel: '@PegasusCapitalNetwork',
      channel_url: CHANNEL_URL,
      subscribe_url: CHANNEL_URL + '?sub_confirmation=1',
      videos,
    });
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400',
      },
    });
  } catch (err) {
    const fallback = JSON.stringify({
      channel: '@PegasusCapitalNetwork',
      channel_url: CHANNEL_URL,
      subscribe_url: CHANNEL_URL + '?sub_confirmation=1',
      videos: [
        {
          id: 'JOvxuvzWVqc',
          title: 'Pegasus Capital Network in 3 Minutes: One Network, Four Business Worlds',
          published: '2026-11-30T14:09:04+00:00',
          url: 'https://www.youtube.com/watch?v=JOvxuvzWVqc',
          thumb: 'https://i.ytimg.com/vi/JOvxuvzWVqc/hqdefault.jpg',
          is_news: false,
          summary: '',
        },
      ],
      degraded: true,
    });
    return new Response(request.method === 'HEAD' ? null : fallback, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60, s-maxage=120',
      },
    });
  }
}
