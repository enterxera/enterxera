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
  if (!env?.AI || !env.DISCOVERY_LIMIT) return json({}, {status:503});
  if (request.headers.get('origin') !== url.origin ||
      request.headers.get('content-type') !== 'application/json') return json({}, {status:403});
  const length = Number(request.headers.get('content-length'));
  if (!length || length > 2048) return json({}, {status:413});
  const body = await request.json().catch(() => null);
  const query = typeof body?.query === 'string' && body.query.trim();
  if (!query || query.length > 240) return json({}, {status:400});
  try {
    const quota = await env.DISCOVERY_LIMIT.limit({key:getClientAddress()});
    if (!quota.success) return json({}, {status:429});
    const labels = Object.keys(themes);
    const contexts = Object.entries(themes).map(([name, desc]) => ({text: name + ': ' + desc}));
    const {response} = await env.AI.run('@cf/baai/bge-m3', {query, contexts});
    const genres = response
      .filter(({id, score}) => Number.isInteger(id) && labels[id] && Number.isFinite(score))
      .sort((a,b) => b.score - a.score)
      .slice(0,3)
      .map(({id}) => labels[id]);
    if (!genres.length) throw Error();
    return json({genres});
  } catch {
    return json({}, {status:503});
  }
};
