import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = 'https://raw.githubusercontent.com/clix-owner/Resources-Clix/main';
const OUT_FILE = path.resolve('static/data/clix-index.json');

const REL_CODE = {
  sequel: 's',
  prequel: 'p',
  side_story: 'ss',
  spin_off: 'so',
  alternative_version: 'av',
  alternative_setting: 'as',
  summary: 'sm',
  parent_story: 'ps',
  full_story: 'fs',
  other: 'o',
  character: 'c',
};

function parseDurationMinutes(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  let total = 0;
  const hrMatch = raw.match(/(\d+)\s*hr/i);
  const minMatch = raw.match(/(\d+)\s*min/i);
  if (hrMatch) total += Number(hrMatch[1]) * 60;
  if (minMatch) total += Number(minMatch[1]);
  return total;
}

function normalizeStatus(raw) {
  const s = String(raw || '').toLowerCase();
  if (s === 'finished_airing' || s === 'finished') return 'FINISHED';
  if (s === 'currently_airing' || s === 'releasing') return 'RELEASING';
  if (s === 'not_yet_aired' || s === 'not_yet_released') return 'NOT_YET_RELEASED';
  return s ? s.toUpperCase() : 'UNKNOWN';
}

function normalizeFormat(raw, category) {
  const f = String(raw || category || '').toLowerCase().trim();
  if (!f || f === 'unknown') return 'SPECIAL';
  return f.toUpperCase();
}

function compactCover(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  const trimmed = url.trim();
  const prefix = 'https://cdn.myanimelist.net/images/anime/';
  if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  return trimmed;
}

function unionNumArrays(...arrays) {
  const set = new Set();
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const v of arr) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0) set.add(n);
    }
  }
  return [...set];
}

async function fetchJson(filename) {
  const url = `${BASE_URL}/${filename}`;
  console.log(`[clix-sync] Downloading ${url}...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${filename}: HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const [listFull, merged, complete] = await Promise.all([
    fetchJson('anime-list-full.json'),
    fetchJson('anime_merged.json'),
    fetchJson('anime_all_complete.json'),
  ]);

  const allComplete = Object.values(complete.by_category || {}).flat();
  const byMal = new Map();

  // 1. Seed from anime-list-full.json (IDs & basic format)
  for (const r of listFull) {
    const malId = Number(r?.mal_id);
    if (!Number.isInteger(malId) || malId <= 0) continue;
    byMal.set(malId, {
      mal_id: malId,
      anilist_id: Number(r.anilist_id) > 0 ? Number(r.anilist_id) : 0,
      format: r.type || '',
      category: r.type || '',
      rating: '',
      relations: [],
      franchise_mal_ids: [],
      parent_mal_ids: [],
      related_movies: [],
      related_ovas: [],
      related_onas: [],
      related_specials: [],
    });
  }

  // 2. Merge anime_merged.json
  for (const r of merged) {
    const malId = Number(r?.mal_id);
    if (!Number.isInteger(malId) || malId <= 0) continue;
    const prev = byMal.get(malId) || { mal_id: malId };
    byMal.set(malId, {
      ...prev,
      ...r,
      anilist_id: Number(r.anilist_id) > 0 ? Number(r.anilist_id) : prev.anilist_id || 0,
      relations: Array.isArray(r.relations) ? r.relations : prev.relations || [],
      franchise_mal_ids: unionNumArrays(prev.franchise_mal_ids, r.franchise_mal_ids),
      related_movies: unionNumArrays(prev.related_movies, r.related_movies),
      related_ovas: unionNumArrays(prev.related_ovas, r.related_ovas),
      related_onas: unionNumArrays(prev.related_onas, r.related_onas),
      related_specials: unionNumArrays(prev.related_specials, r.related_specials),
      parent_mal_ids: unionNumArrays(prev.parent_mal_ids, r.parent_mal_ids),
    });
  }

  // 3. Merge anime_all_complete.json (authoritative full relations & categorized lists)
  for (const r of allComplete) {
    const malId = Number(r?.mal_id);
    if (!Number.isInteger(malId) || malId <= 0) continue;
    const prev = byMal.get(malId) || { mal_id: malId };
    const combinedRels = new Map();
    for (const rel of [...(prev.relations || []), ...(r.relations || [])]) {
      if (!rel?.mal_id || !rel?.relation_type) continue;
      combinedRels.set(`${rel.mal_id}:${rel.relation_type}`, rel);
    }

    byMal.set(malId, {
      ...prev,
      ...r,
      anilist_id: Number(r.anilist_id) > 0 ? Number(r.anilist_id) : prev.anilist_id || 0,
      title_english: r.title_english || prev.title_english || '',
      title_romaji: r.title_romaji || prev.title_romaji || '',
      cover_image: r.cover_image || prev.cover_image || '',
      format: r.format || prev.format || r.category || '',
      rating: r.rating || prev.rating || '',
      relations: [...combinedRels.values()],
      franchise_mal_ids: unionNumArrays(prev.franchise_mal_ids, r.franchise_mal_ids),
      parent_mal_ids: unionNumArrays(prev.parent_mal_ids, r.parent_mal_ids),
      related_movies: unionNumArrays(prev.related_movies, r.related_movies),
      related_ovas: unionNumArrays(prev.related_ovas, r.related_ovas),
      related_onas: unionNumArrays(prev.related_onas, r.related_onas),
      related_specials: unionNumArrays(prev.related_specials, r.related_specials),
    });
  }

  const nodes = {};
  const aniToMal = {};
  const rels = {};

  for (const [malId, r] of byMal.entries()) {
    if (String(r.rating || '').toLowerCase() === 'rx') continue;

    const aniId = Number(r.anilist_id) > 0 ? Number(r.anilist_id) : 0;
    const titleEn = String(r.title_english || '').trim();
    const titleRo = String(r.title_romaji || '').trim();
    const fmt = normalizeFormat(r.format, r.category);
    const status = normalizeStatus(r.status);
    const eps = Number(r.episodes) > 0 ? Number(r.episodes) : 0;
    const dur = parseDurationMinutes(r.duration);
    const year = Number(r.season_year || r.start_date?.year || 0) || 0;
    const score = typeof r.score === 'number' && r.score > 0 ? Math.round(r.score * 10) : 0;
    const img = compactCover(r.cover_image);

    nodes[malId] = [aniId, titleEn, titleRo, fmt, status, eps, dur, year, score, img];
    if (aniId > 0) {
      aniToMal[aniId] = malId;
    }

    const compactEdges = [];
    for (const rel of r.relations || []) {
      const targetId = Number(rel.mal_id);
      const code = REL_CODE[String(rel.relation_type || '').toLowerCase()];
      if (!Number.isInteger(targetId) || targetId <= 0 || !code) continue;
      compactEdges.push([targetId, code]);
    }

    const f = unionNumArrays(r.franchise_mal_ids);
    const p = unionNumArrays(r.parent_mal_ids);
    const m = unionNumArrays(r.related_movies);
    const o = unionNumArrays(r.related_ovas);
    const n = unionNumArrays(r.related_onas);
    const s = unionNumArrays(r.related_specials);

    if (compactEdges.length || f.length || p.length || m.length || o.length || n.length || s.length) {
      const entry = {};
      if (f.length) entry.f = f;
      if (p.length) entry.p = p;
      if (m.length) entry.m = m;
      if (o.length) entry.o = o;
      if (n.length) entry.n = n;
      if (s.length) entry.s = s;
      if (compactEdges.length) entry.r = compactEdges;
      rels[malId] = entry;
    }
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const payload = {
    v: 1,
    generatedAt: new Date().toISOString(),
    a: aniToMal,
    n: nodes,
    g: rels,
  };
  const json = JSON.stringify(payload);
  fs.writeFileSync(OUT_FILE, json, 'utf8');
  console.log(
    `[clix-sync] Wrote ${OUT_FILE}: ${(json.length / 1024 / 1024).toFixed(2)} MB (${Object.keys(nodes).length} anime, ${Object.keys(aniToMal).length} AniList mappings)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
