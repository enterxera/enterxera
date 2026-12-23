import { json, type RequestHandler } from '@sveltejs/kit';

const themes = {
  Action: 'epic battles, powerful rivals, fast fights',
  Adventure: 'journey to explore new worlds with friends',
  Comedy: 'funny lighthearted laughs and goofy friends',
  Drama: 'emotional heartbreaking struggles and tears',
  Fantasy: 'magic, dragons and other worlds',
  Horror: 'scary monsters, terrifying dark stories',
  Mystery: 'detectives solving puzzles and secrets',
  Psychological: 'mind games and twisted mental conflicts',
  Romance: 'falling in love and relationships',
  'Sci-Fi': 'space, robots, time travel and futuristic technology',
  'Slice of Life': 'cozy relaxing everyday life, gentle healing',
  Sports: 'competition, teamwork and training for a tournament',
  Supernatural: 'spirits, ghosts and paranormal powers',
  Thriller: 'suspense, danger and unexpected plot twists'
};

export const POST: RequestHandler = async ({ request, platform, getClientAddress, url }) => {
  const env = platform?.env;
  if (request.headers.get('origin') !== url.origin ||
      request.headers.get('content-type') !== 'application/json') return json({}, {status:403});
  const length = Number(request.headers.get('content-length'));
  if (!length || length > 2048) return json({}, {status:413});
  const body = await request.json().catch(() => null);
  const query = typeof body?.query === 'string' && body.query.trim();
  if (!query || query.length > 240) return json({}, {status:400});
  const labels = Object.keys(themes) as (keyof typeof themes)[];
  const descriptions = labels.map(name => name + ': ' + themes[name]);

  function fallback(reason: string) {
    // Keep the search useful without sending the user's query to logs.
    const terms = new Set<string>(query.toLowerCase().match(/[a-z0-9]+/g) ?? []);
    const genres = labels.filter((_,i) => descriptions[i].toLowerCase()
      .split(/[^a-z0-9]+/).some(word => word.length > 2 && word !== 'and' && terms.has(word)));
    return json({mode:'keywords', reason, genres:genres.slice(0,3)});
  }

  if (!env?.AI) return fallback('ai_binding_missing');
  if (!env.DISCOVERY_LIMIT) return fallback('limiter_missing');
  let stage = 'rate_limit';
  try {
    const quota = await env.DISCOVERY_LIMIT.limit({key:getClientAddress()});
    if (!quota.success) return json({error:'rate_limited'}, {status:429});
    stage = 'inference';
    const result = await env.AI.run('@cf/baai/bge-m3', {text:[query, ...descriptions]});
    stage = 'embedding_format';
    const vectors = result.data ?? result.response;
    if (!Array.isArray(vectors) || vectors.length !== labels.length + 1) return fallback(stage);
    const [input,...candidates] = vectors;
    const norm = Math.hypot(...input);
    if (!norm || !Number.isFinite(norm)) return fallback(stage);
    const scores = candidates.map((vector,i) => {
      const score = vector.length !== input.length ? NaN :
        vector.reduce((sum,value,j) => sum + value * input[j],0) / (norm * Math.hypot(...vector));
      return {genre:labels[i],score};
    });
    if (scores.some(row => !Number.isFinite(row.score))) return fallback(stage);
    const genres = scores.sort((a,b) => b.score-a.score).slice(0,3).map(row=>row.genre);
    return json({mode:'ai', genres});
  } catch {
    console.warn('Discovery unavailable', stage);
    return fallback(stage);
  }
};
