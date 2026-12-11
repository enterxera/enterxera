import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  verifyAdminSession,
  verifyLoginInput,
  type AdminEnvLike,
} from '../../lib/server/adminAuth';
import {
  readSnapshotForServer,
  saveSnapshotIfChanged,
  type SnapshotEnv,
} from '../../lib/server/snapshotStore';
import { ANILIST_ENDPOINT } from '../../lib/shared/anilistHelpers';

const ANILIST_ADMIN_FETCH = `
query ($malId: Int) {
  Media(idMal: $malId, type: ANIME, isAdult: false) {
    id
    idMal
    title { english romaji native }
    format
    status
    seasonYear
    episodes
    duration
    averageScore
    description(asHtml: false)
    genres
    coverImage { extraLarge large }
    bannerImage
    trailer { id site }
    studios(isMain: true) { nodes { name } }
  }
}
`;

function toSnapshotEnv(platformEnv?: AdminEnvLike): SnapshotEnv {
  return {
    ...(platformEnv ?? {}),
    DB: (platformEnv?.DB ?? platformEnv?.enterxera_db) as SnapshotEnv['DB'],
  };
}

export interface EditableAnimeForm {
  malId: number;
  title: string;
  format: string;
  status: string;
  seasonYear: string;
  episodes: string;
  description: string;
  studios: string;
  genres: string;
  coverImage: string;
  bannerImage: string;
  trailerId: string;
  source: 'snapshot' | 'anilist' | 'new';
}

export const load: PageServerLoad = async ({ cookies, url, platform }) => {
  const env = platform?.env as AdminEnvLike | undefined;
  const session = await verifyAdminSession(cookies, env);

  if (!session.authenticated) {
    return {
      authenticated: false,
      configured: session.configured,
      username: null,
      anime: null as EditableAnimeForm | null,
      malIdQuery: url.searchParams.get('malId') || '',
    };
  }

  const rawMalId = url.searchParams.get('malId') || '';
  const malId = Number(rawMalId);
  let anime: EditableAnimeForm | null = null;

  if (Number.isInteger(malId) && malId > 0) {
    const snapEnv = toSnapshotEnv(env);
    try {
      const hit = await readSnapshotForServer(snapEnv, malId);
      if (hit?.snapshot?.detail) {
        const d = hit.snapshot.detail as unknown as Record<string, unknown>;
        const studiosArr = Array.isArray(d.studios)
          ? d.studios.map((s) => (typeof s === 'string' ? s : (s as { name?: string })?.name || '')).filter(Boolean)
          : [];
        const genresArr = Array.isArray(d.genres) ? d.genres.map(String) : [];
        const editorial = d.editorialSynopsis as { summary?: string } | undefined;
        const trailer = d.trailer as { id?: string } | undefined;
        anime = {
          malId,
          title: String(d.title || ''),
          format: String(d.format || 'TV'),
          status: String(d.status || 'RELEASING'),
          seasonYear: d.seasonYear ? String(d.seasonYear) : '',
          episodes: d.episodes ? String(d.episodes) : '',
          description: String(d.description || editorial?.summary || ''),
          studios: studiosArr.join(', '),
          genres: genresArr.join(', '),
          coverImage: String(d.coverImage || ''),
          bannerImage: String(d.bannerImage || ''),
          trailerId: String(trailer?.id || ''),
          source: 'snapshot',
        };
      }
    } catch {
      // Fall through to AniList
    }

    if (!anime) {
      try {
        const res = await fetch(ANILIST_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: ANILIST_ADMIN_FETCH, variables: { malId } }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            data?: {
              Media?: {
                title?: { english?: string; romaji?: string; native?: string };
                format?: string;
                status?: string;
                seasonYear?: number;
                episodes?: number;
                description?: string;
                genres?: string[];
                coverImage?: { extraLarge?: string; large?: string };
                bannerImage?: string;
                trailer?: { id?: string; site?: string };
                studios?: { nodes?: Array<{ name?: string }> };
              };
            };
          };
          const m = json?.data?.Media;
          if (m) {
            anime = {
              malId,
              title: m.title?.english || m.title?.romaji || m.title?.native || `MAL #${malId}`,
              format: m.format || 'TV',
              status: m.status || 'RELEASING',
              seasonYear: m.seasonYear ? String(m.seasonYear) : '',
              episodes: m.episodes ? String(m.episodes) : '',
              description: (m.description || '').replace(/<[^>]+>/g, '').trim(),
              studios: (m.studios?.nodes || []).map((n) => n.name).filter(Boolean).join(', '),
              genres: (m.genres || []).join(', '),
              coverImage: m.coverImage?.extraLarge || m.coverImage?.large || '',
              bannerImage: m.bannerImage || '',
              trailerId: m.trailer?.site === 'youtube' ? (m.trailer.id || '') : '',
              source: 'anilist',
            };
          }
        }
      } catch {
        // Allow creating a fresh entry
      }
    }

    if (!anime) {
      anime = {
        malId,
        title: '',
        format: 'TV',
        status: 'RELEASING',
        seasonYear: '',
        episodes: '',
        description: '',
        studios: '',
        genres: '',
        coverImage: '',
        bannerImage: '',
        trailerId: '',
        source: 'new',
      };
    }
  }

  return {
    authenticated: true,
    configured: true,
    username: session.username,
    anime,
    malIdQuery: rawMalId,
  };
};

export const actions: Actions = {
  login: async ({ request, cookies, platform, url }) => {
    const env = platform?.env as AdminEnvLike | undefined;
    const form = await request.formData();
    const username = String(form.get('username') || '');
    const password = String(form.get('password') || '');

    const check = verifyLoginInput(username, password, env);
    if (!check.configured) {
      return fail(503, {
        loginError: 'ADMIN_USERNAME and ADMIN_PASSWORD are not configured in Cloudflare Dashboard.',
      });
    }
    if (!check.ok) {
      return fail(401, { loginError: 'Invalid username or password.' });
    }

    const token = await createAdminSessionToken(check.username, check.secret);
    cookies.set(ADMIN_COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: url.protocol === 'https:',
      maxAge: 60 * 60 * 24,
    });

    throw redirect(303, '/admin');
  },

  logout: async ({ cookies }) => {
    cookies.delete(ADMIN_COOKIE_NAME, { path: '/' });
    throw redirect(303, '/admin');
  },

  save: async ({ request, cookies, platform }) => {
    const env = platform?.env as AdminEnvLike | undefined;
    const session = await verifyAdminSession(cookies, env);
    if (!session.authenticated) {
      return fail(401, { saveError: 'Session expired. Please log in again.' });
    }

    const form = await request.formData();
    const malId = Number(form.get('malId'));
    const title = String(form.get('title') || '').trim();
    if (!Number.isInteger(malId) || malId <= 0 || !title) {
      return fail(400, { saveError: 'Valid MAL ID and Title are required.' });
    }

    const format = String(form.get('format') || 'TV').trim();
    const status = String(form.get('status') || 'RELEASING').trim();
    const seasonYearRaw = Number(form.get('seasonYear'));
    const episodesRaw = Number(form.get('episodes'));
    const description = String(form.get('description') || '').trim();
    const studios = String(form.get('studios') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const genres = String(form.get('genres') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const coverImage = String(form.get('coverImage') || '').trim();
    const bannerImage = String(form.get('bannerImage') || '').trim();
    const trailerId = String(form.get('trailerId') || '').trim();

    const snapEnv = toSnapshotEnv(env);
    let existingDetail: Record<string, unknown> = {};
    let existingSnapshot: Record<string, unknown> = {};

    try {
      const hit = await readSnapshotForServer(snapEnv, malId);
      if (hit?.snapshot) {
        existingSnapshot = hit.snapshot as unknown as Record<string, unknown>;
        existingDetail = (hit.snapshot.detail as unknown as Record<string, unknown>) || {};
      }
    } catch {
      // Proceed with new snapshot
    }

    const updatedDetail: Record<string, unknown> = {
      ...existingDetail,
      id: Number(existingDetail.id) || malId,
      idMal: malId,
      title,
      format,
      status,
      ...(Number.isInteger(seasonYearRaw) && seasonYearRaw > 1900 ? { seasonYear: seasonYearRaw } : {}),
      ...(Number.isInteger(episodesRaw) && episodesRaw > 0 ? { episodes: episodesRaw } : {}),
      description,
      studios,
      genres,
      ...(coverImage ? { coverImage } : {}),
      ...(bannerImage ? { bannerImage } : {}),
      editorialSynopsis: {
        ...((existingDetail.editorialSynopsis as Record<string, unknown>) || {}),
        summary: description,
        productionBrief: '',
        generatedBy: 'EnterXEra Editorial',
        watchOrderGuide:
          ((existingDetail.editorialSynopsis as Record<string, unknown>)?.watchOrderGuide as string) ||
          '',
        highlights: Array.isArray((existingDetail.editorialSynopsis as Record<string, unknown>)?.highlights)
          ? ((existingDetail.editorialSynopsis as Record<string, unknown>).highlights as string[])
          : [],
        updatedAt: new Date().toISOString(),
      },
      ...(trailerId ? { trailer: { id: trailerId, site: 'youtube' } } : {}),
    };

    const payload = {
      ...existingSnapshot,
      malId,
      updatedAt: new Date().toISOString(),
      detail: updatedDetail,
    };

    const saveRes = await saveSnapshotIfChanged(snapEnv, payload);

    // Purge Cloudflare edge SEO cache so /anime/[id] updates immediately
    const edgeCache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    if (edgeCache) {
      try {
        await edgeCache.delete(`https://edge-cache.enterxera.internal/ssr_mal_anime_seo_v2_${malId}`);
      } catch {
        // Ignore cache purge failure
      }
    }

    if (!saveRes.ok) {
      return fail(500, { saveError: saveRes.error || 'Failed to save metadata snapshot.' });
    }

    return {
      saved: true,
      malId,
      githubCommitted: saveRes.githubCommitted,
      localSaved: saveRes.localSaved,
      message: saveRes.githubCommitted
        ? `Saved & committed MAL #${malId} to GitHub snapshot + purged edge cache.`
        : `Saved MAL #${malId} locally & purged edge cache.`,
    };
  },
};
