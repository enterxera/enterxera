import type {
  AnimeCharacterVoice,
  AnimeRelationItem,
  AnimeStaffMember,
  EditorialSynopsis,
} from '../../types/anilist';

interface EditorialSynopsisInput {
  id: number;
  title: string;
  romajiTitle: string;
  format: string;
  status: string;
  season: string | null;
  seasonYear: number | null;
  episodes: number | null;
  duration: number | null;
  averageScore: number | null;
  popularity: number;
  favourites: number;
  genres: string[];
  source: string | null;
  studios: string[];
  tags: Array<{ name: string; rank: number }>;
  staff: AnimeStaffMember[];
  characters: AnimeCharacterVoice[];
  relations: AnimeRelationItem[];
}

const GENRE_TONE_PHRASES: Record<string, string[]> = {
  Action: ['high-stakes kinetic battles', 'choreographed combat sequences', 'relentless kinetic momentum'],
  Adventure: ['expansive frontier world-building', 'a journey across uncharted territory', 'grand-scale exploration'],
  Comedy: ['sharp comedic timing', 'character-driven humor', 'wry situational wit'],
  Drama: ['emotionally resonant character arcs', 'intimate interpersonal tension', 'grounded dramatic stakes'],
  Fantasy: ['arcane lore across richly imagined realms', 'mythic world mechanics', 'supernatural world-building'],
  Horror: ['unsettling atmospheric dread', 'claustrophobic suspense', 'visceral psychological tension'],
  Mecha: ['tactical mechanical warfare', 'high-concept pilot rivalries', 'large-scale armored conflicts'],
  Mystery: ['layered investigative intrigue', 'carefully planted narrative clues', 'twisting puzzle-box storytelling'],
  Psychological: ['razor-sharp mind games', 'moral ambiguity under pressure', 'deep psychological introspection'],
  Romance: ['slow-burn emotional chemistry', 'heartfelt romantic tension', 'evolving relationship dynamics'],
  'Sci-Fi': ['speculative technological concepts', 'futuristic world systems', 'ambitious science-fiction themes'],
  'Slice of Life': ['warm everyday vignettes', 'unhurried observational charm', 'comforting routine-driven storytelling'],
  Sports: ['fierce competitive rivalry', 'disciplined athletic growth', 'adrenaline-charged match choreography'],
  Supernatural: ['otherworldly phenomena bleeding into daily life', 'occult mysteries', 'paranormal encounters'],
  Thriller: ['tightly wound suspense', 'escalating cat-and-mouse tension', 'breathless plot reversals'],
};

const SOURCE_LABELS: Record<string, string> = {
  MANGA: 'a serialized manga property',
  LIGHT_NOVEL: 'an acclaimed light novel series',
  ORIGINAL: 'an original anime screenplay',
  VISUAL_NOVEL: 'a branching visual novel',
  VIDEO_GAME: 'an interactive video game universe',
  WEB_NOVEL: 'a serialized web novel',
  NOVEL: 'prose fiction',
  OTHER: 'an external multimedia work',
};

function pickVariant<T>(items: readonly T[], seed: number): T {
  return items[Math.abs(seed) % items.length];
}

function formatHumanList(values: string[]): string {
  if (values.length === 0) return '';
  if (values.length === 1) return values[0];
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(', ')}, and ${values[values.length - 1]}`;
}

function formatFormatLabel(format: string): string {
  switch (format) {
    case 'MOVIE':
      return 'theatrical anime feature';
    case 'OVA':
      return 'original video animation (OVA)';
    case 'ONA':
      return 'original net animation (ONA)';
    case 'TV_SHORT':
      return 'short-form television series';
    case 'SPECIAL':
      return 'special anime broadcast';
    default:
      return 'television anime series';
  }
}

function describeSeasonRelease(season: string | null, seasonYear: number | null): string {
  if (season && seasonYear) {
    const cleanSeason = season.charAt(0).toUpperCase() + season.slice(1).toLowerCase();
    return `${cleanSeason} ${seasonYear}`;
  }
  if (seasonYear) return String(seasonYear);
  return 'recent anime lineups';
}

function describeFormatScope(format: string, episodes: number | null, duration: number | null): string {
  if (format === 'MOVIE') {
    return duration ? `a focused ${duration}-minute theatrical runtime` : 'a feature-length theatrical presentation';
  }
  if (episodes && episodes > 0) {
    const courLabel =
      episodes >= 20 && episodes <= 28
        ? 'two-cour'
        : episodes >= 10 && episodes <= 14
          ? 'single-cour'
          : `${episodes}-episode`;
    return duration
      ? `a ${courLabel} structure spanning ${episodes} episodes at roughly ${duration} minutes each`
      : `a ${courLabel} run of ${episodes} episodes`;
  }
  return duration
    ? `an ongoing serialized format averaging ${duration} minutes per installment`
    : 'an ongoing serialized broadcast run';
}

export function buildEditorialSynopsis(input: EditorialSynopsisInput): EditorialSynopsis {
  const {
    id,
    title,
    format,
    status,
    season,
    seasonYear,
    episodes,
    duration,
    averageScore,
    popularity,
    favourites,
    genres,
    source,
    studios,
    tags,
    staff,
    characters,
    relations,
  } = input;

  const formatWord = formatFormatLabel(format);
  const seasonText = describeSeasonRelease(season, seasonYear);
  const studioText = studios.length > 0 ? formatHumanList(studios.slice(0, 2)) : null;
  const sourcePhrase = source ? SOURCE_LABELS[source] ?? `${source.toLowerCase().replace(/_/g, ' ')} material` : null;

  // Pick 2 distinct tonal phrases derived from genres
  const tonePhrases: string[] = [];
  for (const genre of genres.slice(0, 3)) {
    const bank = GENRE_TONE_PHRASES[genre];
    if (bank) {
      tonePhrases.push(pickVariant(bank, id + tonePhrases.length * 7));
    }
  }
  const toneSummary =
    tonePhrases.length > 0
      ? formatHumanList(tonePhrases.slice(0, 2))
      : 'distinctive visual storytelling and character drama';

  // Top themes (non-spoiler AniList tags ranked highest)
  const topTagNames = tags
    .filter((t) => t.rank >= 55)
    .slice(0, 3)
    .map((t) => t.name.toLowerCase());

  // Main characters (prioritize MAIN role)
  const mainCharacters = characters
    .filter((c) => c.role.toUpperCase() === 'MAIN')
    .slice(0, 3)
    .map((c) => c.characterName);
  const leadCharacters =
    mainCharacters.length > 0
      ? mainCharacters
      : characters.slice(0, 2).map((c) => c.characterName);

  // Key staff
  const director = staff.find((s) => /\bdirector\b/i.test(s.role) && !/sound|art|animation/i.test(s.role));
  const composer = staff.find((s) => /\bmusic\b|\bcomposer\b/i.test(s.role));
  const writer = staff.find((s) => /series composition|script|screenplay/i.test(s.role));

  // Sentence 1: Hook & classification
  const openers = [
    `${title} is a ${seasonText} ${formatWord} that weaves together ${toneSummary}.`,
    `Blending ${toneSummary}, ${title} stands out within ${seasonText} as a compelling ${formatWord}.`,
    `Set apart by ${toneSummary}, ${title} delivers a focused ${formatWord} experience from ${seasonText}.`,
  ];
  const opener = pickVariant(openers, id);

  // Sentence 2: Cast + Themes + Source roots
  const leadFragments: string[] = [];
  if (leadCharacters.length > 0) {
    leadFragments.push(
      `Centered around ${formatHumanList(leadCharacters)}, the narrative explores key motifs such as ${
        topTagNames.length > 0 ? formatHumanList(topTagNames) : genres.slice(0, 2).join(' and ').toLowerCase() || 'resilience and transformation'
      }`
    );
  } else if (topTagNames.length > 0) {
    leadFragments.push(
      `Its story threads prominently highlight ${formatHumanList(topTagNames)}`
    );
  }
  if (sourcePhrase) {
    leadFragments.push(
      leadFragments.length > 0
        ? `, adapting ${sourcePhrase} for the screen.`
        : `Adapted from ${sourcePhrase}, the story steadily builds momentum across changing stakes.`
    );
  } else if (leadFragments.length > 0) {
    leadFragments.push('.');
  }

  const summary = [opener, leadFragments.join('')].filter(Boolean).join(' ');

  // Production brief paragraph
  const studioClause = studioText
    ? `Animated by ${studioText}`
    : 'Crafted by an experienced animation unit';
  const staffPieces: string[] = [];
  if (director) staffPieces.push(`direction by ${director.name}`);
  if (writer && writer.name !== director?.name) staffPieces.push(`series composition from ${writer.name}`);
  if (composer) staffPieces.push(`an original score composed by ${composer.name}`);

  const creativeLine =
    staffPieces.length > 0
      ? `${studioClause} with ${formatHumanList(staffPieces)}, the production spans ${describeFormatScope(format, episodes, duration)}.`
      : `${studioClause}, the production spans ${describeFormatScope(format, episodes, duration)}.`;

  let receptionLine = '';
  if (averageScore && popularity > 0) {
    const tier =
      averageScore >= 85
        ? 'widespread critical acclaim'
        : averageScore >= 75
          ? 'strong audience approval'
          : 'steady genre following';
    const article =
      averageScore === 8 || averageScore === 11 || averageScore === 18 || (averageScore >= 80 && averageScore <= 89)
        ? 'an'
        : 'a';
    receptionLine = ` It holds ${tier} with ${article} ${averageScore}% average rating across ${popularity.toLocaleString()} tracked viewers and ${favourites.toLocaleString()} community favorites.`;
  } else if (status === 'RELEASING') {
    receptionLine = ' New installments are currently airing on a weekly broadcast schedule.';
  } else if (status === 'NOT_YET_RELEASED') {
    receptionLine = ' The project is currently slated as an upcoming premiere.';
  }

  const productionBrief = `${creativeLine}${receptionLine}`;

  // Franchise watch-order guide
  const prequels = relations.filter((r) => r.relationType === 'PREQUEL' || r.relationType === 'PARENT');
  const sequels = relations.filter((r) => r.relationType === 'SEQUEL');
  const sideEntries = relations.filter((r) =>
    ['SIDE STORY', 'SPIN OFF', 'ALTERNATIVE'].includes(r.relationType)
  );

  let watchOrderGuide = '';
  if (prequels.length > 0 && sequels.length > 0) {
    watchOrderGuide = `Watch Order Note: This installment continues directly from "${prequels[0].title}". Viewers should finish the preceding entry first before proceeding onward to "${sequels[0].title}".`;
  } else if (prequels.length > 0) {
    watchOrderGuide = `Watch Order Note: Catch up with "${prequels[0].title}" prior to starting ${title} so returning character arcs and world events carry full weight.`;
  } else if (sequels.length > 0) {
    watchOrderGuide = `Watch Order Note: ${title} serves as the primary starting point for this storyline, leading directly into "${sequels[0].title}" next.`;
  } else if (sideEntries.length > 0) {
    watchOrderGuide = `Watch Order Note: Enjoy ${title} as the main entry first, with "${sideEntries[0].title}" available afterward as optional companion material.`;
  } else {
    watchOrderGuide = `Watch Order Note: ${title} stands as a self-contained ${format.toLowerCase().replace(/_/g, ' ')} entry—no prior franchise viewing is required before watching Episode 1.`;
  }

  // Concise structured highlights
  const highlights: string[] = [];
  if (genres.length > 0) {
    highlights.push(`Primary Profile: ${genres.slice(0, 3).join(' · ')}`);
  }
  if (studioText) {
    highlights.push(`Animation Studio: ${studioText}`);
  }
  if (leadCharacters.length > 0) {
    highlights.push(`Key Focus Cast: ${leadCharacters.join(', ')}`);
  }
  highlights.push(
    prequels.length > 0
      ? `Series Continuity: Direct sequel / continuation of ${prequels[0].title}`
      : sequels.length > 0
        ? `Series Continuity: Entry point (${sequels.length} sequel ${sequels.length === 1 ? 'link' : 'links'})`
        : 'Series Continuity: Standalone viewing experience'
  );

  return {
    summary,
    productionBrief,
    watchOrderGuide,
    highlights,
    generatedBy: 'EnterXEra Editorial Engine',
  };
}
