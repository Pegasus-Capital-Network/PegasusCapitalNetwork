// ============================================================================
// PEGASUS — Resilient Live YouTube News Feed (Atom RSS + Channel /videos merge,
// retry on YouTube 503, in-memory + /tmp last-good cache, zero API key)
// Channel: @PegasusCapitalNetwork (UCuQn1Q0F3xlJwc9UBqyzYbw)
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHANNEL_ID = 'UCuQn1Q0F3xlJwc9UBqyzYbw';
const FEED_URL = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL_ID;
const CHANNEL_URL = 'https://www.youtube.com/@PegasusCapitalNetwork';
const CHANNEL_VIDEOS_URL = CHANNEL_URL + '/videos';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes fresh
const REFRESH_MIN_AGE_MS = 15 * 1000; // prevent hammering YouTube on rapid clicks
const DISK_CACHE_PATH = path.join(os.tmpdir(), 'pegasus-youtube-news-cache.json');
const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let memCache = null; // { fetchedAt: number, source: string, videos: Array }

const EMERGENCY_FALLBACK = [
  {
    id: 'Dmam3jKOyWo',
    title: 'The Next ConTech Acquisition Wave: Visual Proof for Construction Capital | Pegasus News',
    published: '2026-12-16T04:03:07+00:00',
    url: 'https://www.youtube.com/watch?v=Dmam3jKOyWo',
    thumb: 'https://i.ytimg.com/vi/Dmam3jKOyWo/hqdefault.jpg',
    is_news: true,
    is_short: false,
    summary:
      'Construction tech M&A accelerated sharply across 2025-2026, from Procore and DroneDeploy to Autodesk, MaintainX, Buildots, and OpenSpace.',
  },
  {
    id: 'cs0W7uVn4kQ',
    title: 'Kevin Warsh Hikes Rates Against Trump. What Now for Builders? | Pegasus News',
    published: '2026-12-10T16:45:59+00:00',
    url: 'https://www.youtube.com/watch?v=cs0W7uVn4kQ',
    thumb: 'https://i.ytimg.com/vi/cs0W7uVn4kQ/hqdefault.jpg',
    is_news: true,
    is_short: false,
    summary:
      'The Federal Reserve raised its benchmark rate despite public pressure from the White House. What it means for builders and private lenders.',
  },
  {
    id: 'Vpek_I8oKKY',
    title: 'Can AI Tell What Was Actually Built? Four Companies Compared | Pegasus News',
    published: '2026-12-08T20:14:48+00:00',
    url: 'https://www.youtube.com/watch?v=Vpek_I8oKKY',
    thumb: 'https://i.ytimg.com/vi/Vpek_I8oKKY/hqdefault.jpg',
    is_news: true,
    is_short: false,
    summary:
      'Comparing four companies teaching AI to verify construction draws and job-site progress: Constor, OpenSpace, Buildots, and Measured Decision AI.',
  },
  {
    id: 'yyYNzmeQbXQ',
    title: 'Trump Says Rates Are Too High. Is the Fed Really the Villain? | Pegasus News',
    published: '2026-12-07T17:31:35+00:00',
    url: 'https://www.youtube.com/watch?v=yyYNzmeQbXQ',
    thumb: 'https://i.ytimg.com/vi/yyYNzmeQbXQ/hqdefault.jpg',
    is_news: true,
    is_short: false,
    summary:
      'Analyzing mortgage rates, Fed policy independence, and the squeeze facing real estate borrowers and builders.',
  },
  {
    id: 'JAdnKP4BRW0',
    title: 'Nvidia and SpaceX Want Data Centers in Orbit. Who Pays? | Pegasus News',
    published: '2026-12-04T16:47:51+00:00',
    url: 'https://www.youtube.com/watch?v=JAdnKP4BRW0',
    thumb: 'https://i.ytimg.com/vi/JAdnKP4BRW0/hqdefault.jpg',
    is_news: true,
    is_short: false,
    summary:
      'Examining the economics and capital structure behind orbital AI compute and next-generation data center power.',
  },
  {
    id: 'CB6uA4IAHH4',
    title: 'Jeff Bezos Says Build More Homes. Why Is It So Hard? | Pegasus News',
    published: '2026-12-03T18:00:00+00:00',
    url: 'https://www.youtube.com/watch?v=CB6uA4IAHH4',
    thumb: 'https://i.ytimg.com/vi/CB6uA4IAHH4/hqdefault.jpg',
    is_news: true,
    is_short: false,
    summary:
      'Why housing supply remains bottlenecked by zoning, permitting, construction capital, and execution costs.',
  },
];

function decodeXml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

export function parseYouTubeFeed(xml, limit = 15) {
  const src = String(xml || '');
  const entries = src.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const out = [];
  for (const e of entries) {
    const idM = e.match(/<yt:videoId>([A-Za-z0-9_-]{6,20})<\/yt:videoId>/i);
    const titleM = e.match(/<title>([\s\S]*?)<\/title>/i);
    const pubM = e.match(/<published>([^<]+)<\/published>/i);
    const descM = e.match(/<media:description>([\s\S]*?)<\/media:description>/i);
    const linkM = e.match(/<link[^>]+href=["']([^"']+)["']/i);
    if (!idM || !titleM) continue;
    const id = idM[1];
    const title = decodeXml(titleM[1]);
    const published = pubM ? pubM[1].trim() : '';
    const summary = descM ? decodeXml(descM[1]).replace(/\s+/g, ' ').slice(0, 240) : '';
    const isShort = Boolean(linkM && /\/shorts\//i.test(linkM[1]));
    out.push({
      id,
      title,
      published,
      url: 'https://www.youtube.com/watch?v=' + id,
      thumb: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
      is_news: /pegasus news/i.test(title),
      is_short: isShort,
      summary,
    });
    if (out.length >= limit) break;
  }
  return out;
}

function extractPublishedTextFromLockup(lm) {
  const rows = lm?.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
  for (const row of rows) {
    const parts = row?.metadataParts || [];
    for (const part of parts) {
      const txt = part?.text?.content || '';
      if (/\bago\b/i.test(txt) || /\bstreamed\b/i.test(txt) || /\bpremiered\b/i.test(txt)) {
        return txt.trim();
      }
    }
  }
  return '';
}

export function parseChannelVideosHtml(html, limit = 30) {
  const src = String(html || '');
  const m =
    src.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/i) ||
    src.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/i);
  if (!m) return [];
  let data;
  try {
    data = JSON.parse(m[1]);
  } catch (_) {
    return [];
  }
  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  const out = [];
  const seen = new Set();

  for (const t of tabs) {
    const contents = t?.tabRenderer?.content?.richGridRenderer?.contents || [];
    for (const c of contents) {
      const content = c?.richItemRenderer?.content;
      if (!content) continue;

      let id = '';
      let title = '';
      let publishedText = '';

      if (content.lockupViewModel) {
        const lm = content.lockupViewModel;
        id = String(lm.contentId || '').trim();
        title = String(lm?.metadata?.lockupMetadataViewModel?.title?.content || '').trim();
        publishedText = extractPublishedTextFromLockup(lm);
      } else if (content.videoRenderer) {
        const vr = content.videoRenderer;
        id = String(vr.videoId || '').trim();
        title = (vr.title?.runs || []).map((r) => r.text || '').join('').trim() || String(vr.title?.simpleText || '').trim();
        publishedText = String(vr.publishedTimeText?.simpleText || '').trim();
      }

      if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id) || !title || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        title,
        published: '',
        published_text: publishedText,
        url: 'https://www.youtube.com/watch?v=' + id,
        thumb: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
        is_news: /pegasus news/i.test(title),
        is_short: false,
        summary: '',
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function selectFeaturedVideo(videos) {
  if (!Array.isArray(videos) || !videos.length) return null;
  return (
    videos.find((v) => v && v.is_news && !v.is_short) ||
    videos.find((v) => v && !v.is_short) ||
    videos[0]
  );
}

export function mergeVideoSources(rssVideos = [], channelVideos = [], limit = 24) {
  const byId = new Map();
  const channelSet = new Set((channelVideos || []).map((v) => v.id));
  const ordered = [];

  for (const v of rssVideos || []) {
    if (!v || !v.id || byId.has(v.id)) continue;
    const item = {
      ...v,
      is_short: channelSet.has(v.id) ? false : Boolean(v.is_short),
    };
    byId.set(v.id, item);
    ordered.push(item);
  }

  for (const cv of channelVideos || []) {
    if (!cv || !cv.id) continue;
    const existing = byId.get(cv.id);
    if (existing) {
      existing.is_short = false;
      if (cv.published_text && !existing.published_text) {
        existing.published_text = cv.published_text;
      }
      continue;
    }
    const item = { ...cv, is_short: false };
    byId.set(cv.id, item);
    ordered.push(item);
  }

  return ordered.slice(0, limit);
}

function readDiskCache() {
  try {
    const raw = fs.readFileSync(DISK_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.videos) && parsed.videos.length > 0 && Number.isFinite(parsed.fetchedAt)) {
      return parsed;
    }
  } catch (_) {
    // ignore missing/corrupt cache
  }
  return null;
}

function writeDiskCache(entry) {
  try {
    const tmp = DISK_CACHE_PATH + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8');
    fs.renameSync(tmp, DISK_CACHE_PATH);
  } catch (_) {
    // ignore read-only fs (e.g. serverless)
  }
}

async function fetchRssWithRetry() {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(FEED_URL, {
        headers: { 'User-Agent': 'PegasusCapitalNetwork/1.1' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        lastErr = new Error('YouTube RSS HTTP ' + res.status);
        if (attempt === 0 && res.status >= 500) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw lastErr;
      }
      const xml = await res.text();
      const videos = parseYouTubeFeed(xml, 15);
      if (videos.length > 0) return videos;
      lastErr = new Error('YouTube RSS empty');
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
  throw lastErr || new Error('YouTube RSS failed');
}

async function fetchChannelVideos() {
  const res = await fetch(CHANNEL_VIDEOS_URL, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error('YouTube channel HTTP ' + res.status);
  const html = await res.text();
  const videos = parseChannelVideosHtml(html, 30);
  if (!videos.length) throw new Error('YouTube channel parse returned 0 videos');
  return videos;
}

function buildPayload({ videos, limit, source, syncedAt, degraded = false, stale = false }) {
  const all = Array.isArray(videos) ? videos : [];
  const featured = selectFeaturedVideo(all);
  const sliced = all.slice(0, limit);
  return {
    channel: '@PegasusCapitalNetwork',
    channel_url: CHANNEL_URL,
    subscribe_url: CHANNEL_URL + '?sub_confirmation=1',
    synced_at: new Date(syncedAt || Date.now()).toISOString(),
    source,
    total_count: all.length,
    news_count: all.filter((v) => v && v.is_news && !v.is_short).length,
    shorts_count: all.filter((v) => v && v.is_short).length,
    featured_id: featured ? featured.id : '',
    featured: featured || null,
    videos: sliced,
    ...(stale ? { stale: true } : {}),
    ...(degraded ? { degraded: true } : {}),
  };
}

export default async function handler(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
  const u = new URL(request.url);
  const rawLim = parseInt(u.searchParams.get('limit') || '24', 10);
  const limit = Number.isFinite(rawLim) ? Math.min(30, Math.max(1, rawLim)) : 24;
  const forceRefresh = u.searchParams.get('refresh') === '1';

  const now = Date.now();
  if (!memCache) memCache = readDiskCache();

  const cacheAge = memCache ? now - memCache.fetchedAt : Infinity;
  const canUseCache =
    memCache &&
    Array.isArray(memCache.videos) &&
    memCache.videos.length > 0 &&
    (forceRefresh ? cacheAge < REFRESH_MIN_AGE_MS : cacheAge < CACHE_TTL_MS);

  if (canUseCache) {
    const body = JSON.stringify(
      buildPayload({
        videos: memCache.videos,
        limit,
        source: memCache.source,
        syncedAt: memCache.fetchedAt,
      })
    );
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': forceRefresh
          ? 'no-store'
          : 'public, max-age=120, s-maxage=300, stale-while-revalidate=3600',
      },
    });
  }

  const [rssRes, chRes] = await Promise.allSettled([fetchRssWithRetry(), fetchChannelVideos()]);
  const rssVideos = rssRes.status === 'fulfilled' ? rssRes.value : [];
  const chVideos = chRes.status === 'fulfilled' ? chRes.value : [];
  const merged = mergeVideoSources(rssVideos, chVideos, 30);

  if (merged.length > 0) {
    const source =
      rssVideos.length && chVideos.length
        ? 'rss+channel'
        : rssVideos.length
          ? 'rss'
          : 'channel';
    const entry = { fetchedAt: Date.now(), source, videos: merged };
    memCache = entry;
    writeDiskCache(entry);
    const body = JSON.stringify(
      buildPayload({
        videos: merged,
        limit,
        source,
        syncedAt: entry.fetchedAt,
      })
    );
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': forceRefresh
          ? 'no-store'
          : 'public, max-age=120, s-maxage=300, stale-while-revalidate=3600',
      },
    });
  }

  // Both live sources failed: serve last-good cache before falling back to static list
  if (memCache && Array.isArray(memCache.videos) && memCache.videos.length > 0) {
    const body = JSON.stringify(
      buildPayload({
        videos: memCache.videos,
        limit,
        source: 'cache',
        syncedAt: memCache.fetchedAt,
        stale: true,
      })
    );
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60, s-maxage=60',
      },
    });
  }

  const fallbackBody = JSON.stringify(
    buildPayload({
      videos: EMERGENCY_FALLBACK,
      limit,
      source: 'fallback',
      syncedAt: Date.now(),
      degraded: true,
    })
  );
  return new Response(request.method === 'HEAD' ? null : fallbackBody, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
