import type { RequestHandler } from './$types';
import { readSnapshotForServer } from '../../../../lib/server/snapshotStore';
import { ANILIST_ENDPOINT } from '../../../../lib/shared/anilistHelpers';

const OG_ANILIST_QUERY = `
query ($malId: Int) {
  Media(idMal: $malId, type: ANIME, isAdult: false) {
    title { english romaji }
    format
    seasonYear
    averageScore
    status
    episodes
    genres
    studios(isMain: true) { nodes { name } }
  }
}
`;

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTitle(title: string, maxChars = 28, maxLines = 3): string[] {
  const words = title.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current.length > maxChars ? `${current.slice(0, maxChars - 1)}…` : current);
  }
  return lines.length ? lines : ['EnterXEra Anime'];
}

export const GET: RequestHandler = async ({ params, platform }) => {
  const malId = Number(params.id);
  if (!Number.isInteger(malId) || malId <= 0) {
    return new Response('Invalid anime ID', { status: 400 });
  }

  let title = `Anime #${malId}`;
  let metaLine = 'ANIME ARCHIVE';
  let scoreText = '';
  let statusText = '';
  let studioText = '';
  let genres: string[] = [];

  try {
    const snapHit = await readSnapshotForServer(
      {
        ...(platform?.env ?? {}),
        DB: platform?.env?.DB ?? platform?.env?.enterxera_db,
      },
      malId
    );
    if (snapHit?.snapshot?.detail?.title) {
      const d = snapHit.snapshot.detail as {
        title: string;
        format?: string | null;
        seasonYear?: number | null;
        episodes?: number | null;
        averageScore?: number | null;
        meanScore?: number | null;
        status?: string | null;
        studios?: Array<string | { name?: string }> | null;
        genres?: string[] | null;
      };
      title = d.title;
      metaLine = [d.format, d.seasonYear, d.episodes ? `${d.episodes} EPS` : null].filter(Boolean).join(' • ') || 'ANIME ARCHIVE';
      const rawScore = d.averageScore ?? d.meanScore ?? null;
      if (rawScore) scoreText = rawScore > 10 ? (rawScore / 10).toFixed(1) : Number(rawScore).toFixed(1);
      if (d.status) statusText = String(d.status).replace(/_/g, ' ');
      if (Array.isArray(d.studios) && d.studios.length > 0) {
        const firstStudio = d.studios[0];
        studioText = typeof firstStudio === 'string' ? firstStudio : (firstStudio?.name || '');
      }
      if (Array.isArray(d.genres)) genres = d.genres.slice(0, 3);
    }
  } catch {
    // Fall through to AniList
  }

  if (title === `Anime #${malId}`) {
    try {
      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: OG_ANILIST_QUERY, variables: { malId } }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            Media?: {
              title?: { english?: string; romaji?: string };
              format?: string;
              seasonYear?: number;
              averageScore?: number;
              status?: string;
              episodes?: number;
              genres?: string[];
              studios?: { nodes?: Array<{ name?: string }> };
            };
          };
        };
        const m = json?.data?.Media;
        if (m) {
          title = m.title?.english || m.title?.romaji || title;
          metaLine = [m.format, m.seasonYear, m.episodes ? `${m.episodes} EPS` : null].filter(Boolean).join(' • ') || metaLine;
          if (m.averageScore) scoreText = (m.averageScore / 10).toFixed(1);
          if (m.status) statusText = m.status.replace(/_/g, ' ');
          if (m.studios?.nodes?.[0]?.name) studioText = m.studios.nodes[0].name;
          if (Array.isArray(m.genres)) genres = m.genres.slice(0, 3);
        }
      }
    } catch {
      // Render fallback card
    }
  }

  const titleLines = wrapTitle(title, 26, 3);
  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="80" y="${250 + idx * 68}" fill="#F8FAFC" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="56" font-weight="800" letter-spacing="-0.02em">${escapeXml(line)}</text>`
    )
    .join('\n');

  const genrePills = genres
    .map((g, idx) => {
      const x = 80 + idx * 170;
      return `
        <rect x="${x}" y="470" width="155" height="38" rx="19" fill="rgba(14,165,233,0.14)" stroke="rgba(56,189,248,0.35)" stroke-width="1.5" />
        <text x="${x + 77}" y="494" text-anchor="middle" fill="#BAE6FD" font-family="system-ui, sans-serif" font-size="16" font-weight="600">${escapeXml(g.slice(0, 14))}</text>
      `;
    })
    .join('\n');

  const scoreBadge = scoreText
    ? `
      <rect x="940" y="72" width="180" height="72" rx="18" fill="rgba(14,165,233,0.15)" stroke="rgba(56,189,248,0.45)" stroke-width="2" />
      <text x="1030" y="102" text-anchor="middle" fill="#7DD3FC" font-family="system-ui, sans-serif" font-size="13" font-weight="700" letter-spacing="0.12em">SCORE</text>
      <text x="1030" y="132" text-anchor="middle" fill="#FFFFFF" font-family="system-ui, sans-serif" font-size="28" font-weight="800">★ ${escapeXml(scoreText)}</text>
    `
    : '';

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#040814" />
      <stop offset="55%" stop-color="#0A142D" />
      <stop offset="100%" stop-color="#0F172A" />
    </linearGradient>
    <radialGradient id="glow" cx="85%" cy="20%" r="55%">
      <stop offset="0%" stop-color="#0EA5E9" stop-opacity="0.28" />
      <stop offset="100%" stop-color="#0EA5E9" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)" />
  <rect width="1200" height="630" fill="url(#glow)" />
  <rect x="36" y="36" width="1128" height="558" rx="28" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="2" />

  <!-- Brand header -->
  <rect x="80" y="76" width="12" height="44" rx="6" fill="#0EA5E9" />
  <text x="106" y="106" fill="#38BDF8" font-family="system-ui, sans-serif" font-size="26" font-weight="800" letter-spacing="0.08em">ENTERXERA ANIME</text>
  <text x="80" y="176" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="20" font-weight="600" letter-spacing="0.1em">${escapeXml(metaLine)}${statusText ? ` • ${escapeXml(statusText)}` : ''}</text>

  ${scoreBadge}
  ${titleSvg}
  ${genrePills}

  <!-- Footer -->
  <line x1="80" y1="538" x2="1120" y2="538" stroke="rgba(148,163,184,0.18)" stroke-width="1.5" />
  <text x="80" y="572" fill="#94A3B8" font-family="system-ui, sans-serif" font-size="18" font-weight="600">${studioText ? `Studio: ${escapeXml(studioText)}` : 'Episode Guides • Watch Order • Airing Countdowns'}</text>
  <text x="1120" y="572" text-anchor="end" fill="#38BDF8" font-family="ui-monospace, monospace" font-size="18" font-weight="700">MAL #${malId}</text>
</svg>`;

  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
};
