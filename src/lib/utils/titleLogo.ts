export interface SplitTitleResult {
  baseTitle: string;
  seasonPart: string | null;
}

const ORDINAL_MAP: Record<string, string> = {
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  '4th': '4',
  '5th': '5',
  '6th': '6',
  '7th': '7',
  '8th': '8',
  '9th': '9',
};

const ROMAN_MAP: Record<string, string> = {
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
};

function cleanSubtitlePart(raw: string): string {
  return raw
    .trim()
    .replace(/^[-–:\s]+|[-–:\s]+$/g, '')
    .replace(/\s*[-–]\s*([^-–]+)\s*[-–]$/, ' · $1')
    .replace(/\s*[-–]\s*([^-\s][^–]+?)\s*[-–]?$/, (_, sub) =>
      sub.trim() ? ` · ${sub.trim()}` : ''
    )
    .replace(/\s+[-–]\s+/g, ' · ');
}

function extractSeasonPartFromText(text: string): SplitTitleResult | null {
  const title = text.trim();
  if (!title) return null;

  // 1. Explicit Final Season / Season X / Xth Season / Part X / Cour X patterns
  const seasonPatterns: RegExp[] = [
    /^(.+?)\s*[:\-–]?\s*((?:The\s+)?Final\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV)|\s*[-–:].+)?)$/i,
    /^(.+?)\s*[:\-–]?\s*(Season\s+\d+(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?(?:\s*[-–:]\s*.+)?)$/i,
    /^(.+?)\s*[:\-–]?\s*(\d+(?:st|nd|rd|th)\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?(?:\s*[-–:]\s*.+)?)$/i,
    /^(.+?)\s*[:\-–]?\s*((?:\d+(?:st|nd|rd|th)\s+)?(?:Part|Cour)\s+(?:\d+|II|III|IV)(?:\s*[-–:]\s*.+)?)$/i,
    /^(.+?)\s*[:\-–]?\s*(\d+(?:st|nd|rd|th)\s+(?:Part|Cour)(?:\s*[-–:]\s*.+)?)$/i,
  ];

  for (const pattern of seasonPatterns) {
    const match = title.match(pattern);
    if (match && match[1].trim().length >= 3) {
      const cleanedBase = match[1].trim().replace(/[:\-–\s]+$/, '');
      const cleanedPart = cleanSubtitlePart(match[2]);
      return {
        baseTitle: cleanedBase,
        seasonPart: cleanedPart,
      };
    }
  }

  // 2. Named Arc subtitles after ":" or "-" (e.g., "Demon Slayer: Kimetsu no Yaiba - Hashira Training Arc")
  const arcAfterDelim = title.match(
    /^(.+?)\s*[:\-–]\s*([A-Z][A-Za-z0-9'’\-\s]{2,36}\s+Arc)$/
  );
  if (arcAfterDelim && arcAfterDelim[1].trim().length >= 4) {
    return {
      baseTitle: arcAfterDelim[1].trim().replace(/[:\-–\s]+$/, ''),
      seasonPart: arcAfterDelim[2].trim(),
    };
  }

  // 3. Roman numeral sequels like "Mob Psycho 100 II" or "Overlord IV"
  const romanMatch = title.match(/^(.+?)\s+(II|III|IV|V)$/);
  if (romanMatch && romanMatch[1].trim().length >= 4) {
    return {
      baseTitle: romanMatch[1].trim(),
      seasonPart: `Season ${ROMAN_MAP[romanMatch[2]] ?? romanMatch[2]}`,
    };
  }

  return null;
}

function extractSeasonTagOnly(text: string): string | null {
  const s = text.trim();
  if (!s) return null;

  const finalMatch = s.match(/\b((?:The\s+)?Final\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?)\b/i);
  if (finalMatch) return finalMatch[1];

  const explicitSeason = s.match(/\b(Season\s+\d+(?:\s*(?:Part|Cour)\s*\d+)?)\b/i);
  if (explicitSeason) return explicitSeason[1];

  const ordSeason = s.match(/\b(\d+(?:st|nd|rd|th))\s+Season(?:\s*(?:Part|Cour)\s*(\d+))?\b/i);
  if (ordSeason) {
    const num = ORDINAL_MAP[ordSeason[1].toLowerCase()] ?? ordSeason[1];
    return ordSeason[2] ? `Season ${num} Part ${ordSeason[2]}` : `Season ${num}`;
  }

  const partCour = s.match(/\b((?:Part|Cour)\s+(?:\d+|II|III|IV))\b/i);
  if (partCour) return partCour[1];

  const ordPart = s.match(/\b(\d+(?:st|nd|rd|th))\s+(Part|Cour)\b/i);
  if (ordPart) {
    const num = ORDINAL_MAP[ordPart[1].toLowerCase()] ?? ordPart[1];
    return `${ordPart[2]} ${num}`;
  }

  const romanMatch = s.match(/\s(II|III|IV|V)$/);
  if (romanMatch) {
    return `Season ${ROMAN_MAP[romanMatch[1]] ?? romanMatch[1]}`;
  }

  return null;
}

/**
 * Splits an official English anime title into its core franchise/series name
 * and any specific Season / Part / Cour / Arc subtitle so multi-season titles
 * display accurate Season & Part lockups alongside official series clearlogos.
 */
export function splitTitleSeasonPart(
  rawTitle: string,
  format?: string | null,
  romajiTitle?: string | null
): SplitTitleResult {
  const title = rawTitle.trim();
  if (!title) {
    return { baseTitle: '', seasonPart: null };
  }

  const primary = extractSeasonPartFromText(title);
  if (primary) {
    return primary;
  }

  // Fallback: check if romajiTitle carries a Season / Part / Cour indicator missing from English title
  if (romajiTitle && romajiTitle.trim() !== title) {
    const romajiTag = extractSeasonTagOnly(romajiTitle);
    if (romajiTag) {
      return {
        baseTitle: title,
        seasonPart: romajiTag,
      };
    }
  }

  // Theatrical films without explicit subtitle
  if (format === 'MOVIE' && !/movie|film/i.test(title)) {
    return {
      baseTitle: title,
      seasonPart: 'Theatrical Film',
    };
  }

  return {
    baseTitle: title,
    seasonPart: null,
  };
}
