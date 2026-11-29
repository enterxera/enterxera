export type BioInlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'link'; label: string; href: string; characterId?: number };

export type BioToken =
  | BioInlineToken
  | { kind: 'spoiler'; id: number; tokens: BioInlineToken[] };

export type CharacterStatCategory = 'combat' | 'identity' | 'physical' | 'lineage';

export interface CharacterBioStat {
  id: number;
  label: string;
  normalizedKey: string;
  category: CharacterStatCategory;
  isSpoiler: boolean;
  plainText: string;
  tokens: BioInlineToken[];
}

export interface ParsedCharacterBio {
  stats: CharacterBioStat[];
  paragraphs: BioToken[][];
  spoilerCount: number;
}

function sanitizeSafeHttpUrl(rawUrl: string): string | null {
  try {
    const trimmed = rawUrl.trim();
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractInternalCharacterId(url: string): number | undefined {
  const match = url.match(/^https?:\/\/(?:www\.)?anilist\.co\/character\/(\d+)(?:[/?#]|$)/i);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u3000/g, ' ');
}

function normalizeMarkupText(raw: string): string {
  return decodeBasicEntities(raw)
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<\/?(?:p|div)>/gi, '\n')
    .replace(/<(?:b|strong)>(.*?)<\/(?:b|strong)>/gis, '**$1**')
    .replace(/<(?:i|em)>(.*?)<\/(?:i|em)>/gis, '*$1*')
    .replace(/<spoiler>(.*?)<\/spoiler>/gis, '~!$1!~')
    .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gis, '[$2]($1)')
    .replace(/<[^>]+>/g, '');
}

function tokenizeInlineMarkdown(text: string): BioInlineToken[] {
  const tokens: BioInlineToken[] = [];
  const pattern =
    /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|(?<!\*)\*[^*\n]+?\*(?!\*)|(?<!_)_[^_\n]+?_(?!_)|\[[^\]]+\]\([^)]+\))/g;

  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ kind: 'text', text: text.slice(lastIndex, idx) });
    }
    const raw = match[0];
    if ((raw.startsWith('**') && raw.endsWith('**')) || (raw.startsWith('__') && raw.endsWith('__'))) {
      tokens.push({ kind: 'bold', text: raw.slice(2, -2) });
    } else if ((raw.startsWith('*') && raw.endsWith('*')) || (raw.startsWith('_') && raw.endsWith('_'))) {
      tokens.push({ kind: 'italic', text: raw.slice(1, -1) });
    } else if (raw.startsWith('[')) {
      const linkMatch = raw.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const safeHref = sanitizeSafeHttpUrl(linkMatch[2]);
        if (safeHref) {
          const characterId = extractInternalCharacterId(safeHref);
          tokens.push({ kind: 'link', label: linkMatch[1], href: safeHref, characterId });
        } else {
          tokens.push({ kind: 'text', text: linkMatch[1] });
        }
      } else {
        tokens.push({ kind: 'text', text: raw });
      }
    }
    lastIndex = idx + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ kind: 'text', text: text.slice(lastIndex) });
  }

  return tokens;
}

function stripInlineTokensToText(tokens: BioInlineToken[]): string {
  return tokens
    .map((t) => (t.kind === 'link' ? t.label : t.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyStatCategory(rawLabel: string): CharacterStatCategory {
  const key = rawLabel.toLowerCase().trim();
  if (
    /(devil fruit|quirk|cursed|technique|power|abilit|magic|stand\b|breathing|weapon|arm|sword|blade|gear|fighting|martial|style|skill|grade|rank|bounty|tier|class|element|attribute|chakra|nen|kagune|zanpakuto|bankai|noble phantasm|sacred gear|ego|grimoire|esper|level|hero name|villain name|alias|codename|titan|authority|witch factor|stigma|rune|aura|spell)/.test(
      key
    )
  ) {
    return 'combat';
  }
  if (
    /(height|weight|eye|hair|age|birth|blood|sign|zodiac|measurement|bust|waist|hip|skin|build|gender|sex)/.test(
      key
    )
  ) {
    return 'physical';
  }
  if (/(family|relative|parent|father|mother|sibling|brother|sister|spouse|child|clan|lineage|house)/.test(key)) {
    return 'lineage';
  }
  return 'identity';
}

const VALID_STAT_LABEL_MAX_LEN = 38;

function isLikelyStatLabel(label: string): boolean {
  const clean = label.trim();
  if (!clean || clean.length > VALID_STAT_LABEL_MAX_LEN) return false;
  // Avoid false positives on full narrative sentences ending with colon
  if (clean.split(/\s+/).length > 5) return false;
  if (/[.!?]/.test(clean)) return false;
  return true;
}

/**
 * Splits inline concatenated header attributes such as:
 * `__Devil Fruit:__ Gomu __Devil Fruit Type:__ Paramecia~!__True Devil Fruit:__ Nika!~Luffy is...`
 * into clean separate lines before extracting structured stats.
 */
function preprocessStatLines(text: string): string {
  return (
    text
      // Put a line break right before any bold/underline Key: label when preceded by content
      .replace(/([^\n])((?:__|[*]{2})[A-Za-z][A-Za-z0-9 '&/\-()]{1,36}:(?:__|[*]{2}))/g, '$1\n$2')
      // Put a line break right after a spoiler block !~ if prose immediately follows (like !~Luffy is...)
      .replace(/(!~)([^\s\n])/g, '$1\n$2')
  );
}

/**
 * Extracts structured character stats/powers/traits and separates clean biography paragraphs.
 * Handles AniList's __Key:__ Value, **Key:** Value, ~!spoiler!~ wrappers, and section blocks.
 */
export function parseCharacterBio(rawDescription: string | null | undefined): ParsedCharacterBio {
  if (!rawDescription || !rawDescription.trim()) {
    return { stats: [], paragraphs: [], spoilerCount: 0 };
  }

  const normalized = normalizeMarkupText(rawDescription);
  // Keep multiline ~!spoiler!~ compact when inside one section, but allow extracting inner key-value lines
  const prepared = preprocessStatLines(normalized);
  const rawLines = prepared.split('\n');

  const stats: CharacterBioStat[] = [];
  const seenStatKeys = new Set<string>();
  const keptLines: string[] = [];
  let spoilerBlockOpen = false;
  let nextSpoilerId = 1;
  let nextStatId = 1;
  let activeSectionHeader: string | null = null;

  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();

    if (!trimmed) {
      activeSectionHeader = null;
      keptLines.push('');
      continue;
    }

    // Track multiline spoiler state (~! ... !~)
    const startsWithSpoiler = trimmed.startsWith('~!');
    const endsWithSpoiler = trimmed.endsWith('!~');

    // Strip wrapping ~! and !~ if balanced on this line to inspect key-value pattern
    let candidate = trimmed;
    let lineIsSpoiler = spoilerBlockOpen;
    if (startsWithSpoiler && endsWithSpoiler && trimmed.length >= 4) {
      candidate = trimmed.slice(2, -2).trim();
      lineIsSpoiler = true;
    } else if (startsWithSpoiler) {
      candidate = trimmed.slice(2).trim();
      lineIsSpoiler = true;
      spoilerBlockOpen = true;
    } else if (endsWithSpoiler && spoilerBlockOpen) {
      candidate = trimmed.slice(0, -2).trim();
      lineIsSpoiler = true;
      spoilerBlockOpen = false;
    }

    // Detect standalone section headers like `__Status__` or `__Family structure__`
    const sectionHeaderMatch = candidate.match(/^(?:__|[*]{2})([A-Za-z][A-Za-z0-9 '&/\-]{1,34})(?:__|[*]{2})$/);
    if (sectionHeaderMatch && i + 1 < rawLines.length) {
      const nextTrimmed = rawLines[i + 1].trim().replace(/^~!/, '').trim();
      if (/^[A-Za-z][A-Za-z0-9 '&/\-]{1,32}:\s+/.test(nextTrimmed)) {
        activeSectionHeader = sectionHeaderMatch[1].trim();
        continue;
      }
    }

    // Match `**Key:** Value`, `__Key:__ Value`, or `Key: Value` (in header / section block)
    const boldKvMatch = candidate.match(
      /^(?:[-*•]\s*)?(?:__|[*]{2})([^:\n_*]+):(?:__|[*]{2})\s*(.+)$/
    );
    const plainKvMatch =
      !boldKvMatch && (activeSectionHeader !== null || lineIsSpoiler || stats.length > 0 || i < 12)
        ? candidate.match(/^(?:[-*•]\s*)?([A-Za-z][A-Za-z0-9 '&/\-()]{1,30}):\s+(.+)$/)
        : null;

    const kvMatch = boldKvMatch || plainKvMatch;
    if (kvMatch) {
      const rawLabel = kvMatch[1].trim();
      let rawValue = kvMatch[2].trim();

      if (isLikelyStatLabel(rawLabel) && rawValue && rawValue.length <= 260) {
        // Check if value itself wraps a spoiler `~!value!~`
        if (rawValue.startsWith('~!') && rawValue.endsWith('!~') && rawValue.length >= 4) {
          lineIsSpoiler = true;
          rawValue = rawValue.slice(2, -2).trim();
        } else if (rawValue.includes('~!') && rawValue.includes('!~')) {
          lineIsSpoiler = true;
          rawValue = rawValue.replace(/~!([\s\S]*?)!~/g, '$1').trim();
        }

        // Clean trailing unbalanced !~ or leading ~!
        rawValue = rawValue.replace(/^~!/, '').replace(/!~$/, '').trim();

        const normalizedKey = rawLabel.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (rawValue && !seenStatKeys.has(normalizedKey)) {
          seenStatKeys.add(normalizedKey);
          const tokens = tokenizeInlineMarkdown(rawValue);
          const plainText = stripInlineTokensToText(tokens);
          if (plainText) {
            const id = nextStatId++;
            if (lineIsSpoiler) nextSpoilerId++;
            stats.push({
              id,
              label: rawLabel,
              normalizedKey,
              category: classifyStatCategory(rawLabel),
              isSpoiler: lineIsSpoiler,
              plainText,
              tokens,
            });
            continue;
          }
        }
      }
    }

    // If line wasn't a stat entry, restore original line and preserve multiline spoiler boundaries
    keptLines.push(trimmed);
  }

  // Reassemble remaining bio paragraphs cleanly
  const remainingText = keptLines
    .join('\n')
    .replace(/~!([\s\S]*?)!~/g, (_full, inner: string) => {
      const compact = inner.replace(/\n{2,}/g, ' — ').replace(/\n/g, ' ').trim();
      return `~!${compact}!~`;
    });

  const rawParagraphs = remainingText
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').trim())
    .filter((p) => p && !/^[_-]{3,}$/.test(p));

  const paragraphs: BioToken[][] = [];

  for (const para of rawParagraphs) {
    const tokens: BioToken[] = [];
    const spoilerRegex = /~!([\s\S]*?)!~/g;
    let lastIndex = 0;

    for (const match of para.matchAll(spoilerRegex)) {
      const idx = match.index ?? 0;
      if (idx > lastIndex) {
        tokens.push(...tokenizeInlineMarkdown(para.slice(lastIndex, idx)));
      }
      const spoilerBody = (match[1] ?? '').trim();
      if (spoilerBody) {
        tokens.push({
          kind: 'spoiler',
          id: nextSpoilerId++,
          tokens: tokenizeInlineMarkdown(spoilerBody),
        });
      }
      lastIndex = idx + match[0].length;
    }

    if (lastIndex < para.length) {
      tokens.push(...tokenizeInlineMarkdown(para.slice(lastIndex)));
    }

    if (tokens.length > 0) {
      paragraphs.push(tokens);
    }
  }

  return {
    stats,
    paragraphs,
    spoilerCount: nextSpoilerId - 1,
  };
}

export function stripCharacterBioForSeo(rawDescription: string | null | undefined, characterName?: string): string {
  if (!rawDescription || !rawDescription.trim()) {
    return characterName
      ? `Explore ${characterName}'s powers, character stats, biography, voice actors (seiyuu), and anime appearances on EnterXEra Anime.`
      : 'Explore anime character powers, stats, voice actor credits, and appearances on EnterXEra Anime.';
  }

  const parsed = parseCharacterBio(rawDescription);
  const firstProse = parsed.paragraphs
    .map((p) =>
      p
        .filter((t): t is BioInlineToken => t.kind !== 'spoiler')
        .map((t) => (t.kind === 'link' ? t.label : t.text))
        .join('')
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (firstProse) {
    return firstProse.slice(0, 165);
  }

  const nonSpoilerStats = parsed.stats
    .filter((s) => !s.isSpoiler)
    .slice(0, 3)
    .map((s) => `${s.label}: ${s.plainText}`)
    .join(' · ');

  if (nonSpoilerStats) {
    return (characterName ? `${characterName} — ${nonSpoilerStats}` : nonSpoilerStats).slice(0, 165);
  }

  return characterName
    ? `Explore ${characterName}'s powers, character stats, biography, voice actors (seiyuu), and anime appearances on EnterXEra Anime.`
    : 'Explore anime character powers, stats, voice actor credits, and appearances on EnterXEra Anime.';
}
