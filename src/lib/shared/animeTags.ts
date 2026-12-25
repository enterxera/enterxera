export function normalizeAnimeTags(input: unknown) {
  const tags = new Map<string, { name: string; rank: number }>();
  if (!Array.isArray(input)) return [];
  for (const tag of input) {
    if (!tag || tag.isAdult || tag.isMediaSpoiler || tag.isGeneralSpoiler) continue;
    if (typeof tag.name !== 'string' || !Number.isInteger(tag.rank) || tag.rank < 0 || tag.rank > 100) continue;
    const name = tag.name.replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
    if (!name || name.length > 80) continue;
    const key = name.toLowerCase();
    if ((tags.get(key)?.rank ?? -1) < tag.rank) tags.set(key, { name, rank: tag.rank });
  }
  return [...tags.values()].sort((a, b) => b.rank - a.rank);
}
