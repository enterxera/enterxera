<script lang="ts">
  import ScrollRail from './ScrollRail.svelte';
  import { untrack } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import {
    ArrowLeft,
    Award,
    BookOpen,
    Check,
    ChevronRight,
    Crown,
    ExternalLink,
    Eye,
    EyeOff,
    Film,
    Flame,
    Heart,
    MapPin,
    Maximize2,
    Mic,
    Share2,
    Shield,
    Sparkles,
    Star,
    Swords,
    User,
    Users,
    X,
    Zap,
  } from 'lucide-svelte';
  import { lockBodyScroll, portal } from '../actions/portal';
  import { loadCharacterDossierWithSnapshot } from '../anilistClient';
  import {
    parseCharacterBio,
    type BioInlineToken,
    type CharacterBioStat,
  } from '../shared/characterMarkup';
  function lockPortraitScroll(_node: HTMLElement) { return { destroy: lockBodyScroll() }; }
  import AnimeSkeletonScreen from './AnimeSkeletonScreen.svelte';
  import MangaDossierModal from './MangaDossierModal.svelte';
  import type {
    CharacterDetail,
    CharacterLoreEnrichment,
    CharacterMediaAppearance,
  } from '../../types/anilist';

  interface Props {
    characterId: number;
    onBack: () => void;
    onSelectAnimeId: (malId: number) => void;
    onSelectCharacterId?: (characterId: number) => void;
    onCharacterLoaded?: (detail: CharacterDetail) => void;
  }

  let {
    characterId,
    onBack,
    onSelectAnimeId,
    onSelectCharacterId,
    onCharacterLoaded,
  }: Props = $props();

  let detail = $state<CharacterDetail | null>(null);
  let lore = $state<CharacterLoreEnrichment | null>(null);
  let loadingLore = $state(false);
  let loading = $state(true);
  let errorMsg = $state<string | null>(null);

  let shareCopied = $state(false);
  let portraitLightboxOpen = $state(false);
  let revealAllSpoilers = $state(false);
  let revealedSpoilerIds = $state<Set<number>>(new Set());
  let revealedStatIds = $state<Set<number>>(new Set());
  let revealSpoilerAliases = $state(false);
  let selectedVaLanguage = $state<string>('ALL');
  let activeMediaTab = $state<'ANIME' | 'MANGA'>('ANIME');
  let showAllAppearances = $state(false);
  let showAllAbilities = $state(false);
  let portraitFailed = $state(false);
  let selectedGalleryImage = $state<string | null>(null);
  let mangaModalOpen = $state(false);
  let selectedMangaTarget = $state<{
    anilistId?: number | null;
    malId?: number | null;
    title?: string | null;
    coverImage?: string | null;
  } | null>(null);

  const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  function formatBirthday(dob: CharacterDetail['dateOfBirth']): string | null {
    if (!dob) return null;
    const parts: string[] = [];
    if (dob.month && dob.month >= 1 && dob.month <= 12) {
      parts.push(MONTH_NAMES[dob.month - 1]);
    }
    if (dob.day) {
      parts.push(String(dob.day));
    }
    const monthDay = parts.join(' ');
    if (monthDay && dob.year) return `${monthDay}, ${dob.year}`;
    if (monthDay) return monthDay;
    if (dob.year) return String(dob.year);
    return null;
  }

  function formatCompactNumber(val: number): string {
    return val.toLocaleString('en-US');
  }

  function formatMediaSubline(item: CharacterMediaAppearance): string {
    const bits: string[] = [];
    if (item.format) bits.push(item.format.replace(/_/g, ' '));
    if (item.seasonYear) bits.push(String(item.seasonYear));
    if (item.averageScore) bits.push(`${(item.averageScore / 10).toFixed(1)}/10`);
    return bits.join(' · ');
  }

  function resolveColorSwatch(colorLabel: string | null | undefined): string | null {
    if (!colorLabel) return null;
    const c = colorLabel.toLowerCase();
    if (c.includes('white') || c.includes('silver')) return '#E2E8F0';
    if (c.includes('black')) return '#1E293B';
    if (c.includes('light blue') || c.includes('cyan') || c.includes('aqua')) return '#38BDF8';
    if (c.includes('blue')) return '#2563EB';
    if (c.includes('green') || c.includes('emerald')) return '#10B981';
    if (c.includes('blond') || c.includes('gold') || c.includes('yellow')) return '#FACC15';
    if (c.includes('red') || c.includes('crimson') || c.includes('scarlet')) return '#EF4444';
    if (c.includes('pink') || c.includes('rose')) return '#F472B6';
    if (c.includes('purple') || c.includes('violet')) return '#A855F7';
    if (c.includes('orange') || c.includes('ginger')) return '#F97316';
    if (c.includes('brown') || c.includes('chestnut')) return '#92400E';
    if (c.includes('gray') || c.includes('grey')) return '#94A3B8';
    return null;
  }

  let latestRequestId = 0;

  async function loadCharacter(id: number, bypassCache = false) {
    const token = ++latestRequestId;
    loading = true;
    errorMsg = null;
    lore = null;
    loadingLore = true;
    portraitLightboxOpen = false;
    revealAllSpoilers = false;
    revealedSpoilerIds = new Set();
    revealedStatIds = new Set();
    revealSpoilerAliases = false;
    selectedVaLanguage = 'ALL';
    showAllAppearances = false;
    showAllAbilities = false;
    portraitFailed = false;
    selectedGalleryImage = null;
    mangaModalOpen = false;
    selectedMangaTarget = null;

    try {
      await loadCharacterDossierWithSnapshot(id, {
        forceRefresh: bypassCache,
        isCancelled: () => token !== latestRequestId,
        onDetail: (data, meta) => {
          if (token !== latestRequestId) return;
          detail = data;
          loading = false;
          if (!meta.fromSnapshot || activeMediaTab !== 'MANGA') {
            activeMediaTab =
              data.animeAppearances.length > 0
                ? 'ANIME'
                : data.mangaAppearances.length > 0
                  ? 'MANGA'
                  : 'ANIME';
          }
          onCharacterLoaded?.(data);
        },
        onLore: (enriched) => {
          if (token !== latestRequestId) return;
          lore = enriched;
          loadingLore = false;
        },
      });
    } catch (err) {
      if (token !== latestRequestId) return;
      errorMsg = err instanceof Error ? err.message : 'Unable to load character dossier.';
    } finally {
      if (token === latestRequestId) {
        loading = false;
        loadingLore = false;
      }
    }
  }

  $effect(() => {
    const id = characterId;
    untrack(() => {
      void loadCharacter(id);
    });
  });

  $effect(() => {
    if (!portraitLightboxOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        portraitLightboxOpen = false;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  let parsedBio = $derived(parseCharacterBio(detail?.description));

  function findExtractedStat(pattern: RegExp): CharacterBioStat | undefined {
    return parsedBio.stats.find((s) => pattern.test(s.normalizedKey));
  }

  // Categorized stats extracted from AniList bio
  let combatStats = $derived(
    parsedBio.stats.filter((s) => s.category === 'combat')
  );

  let identityAndLineageStats = $derived(
    parsedBio.stats.filter((s) => s.category === 'identity' || s.category === 'lineage')
  );

  let extractedHeight = $derived(findExtractedStat(/\bheight\b/)?.plainText ?? lore?.height ?? null);
  let extractedWeight = $derived(findExtractedStat(/\bweight\b/)?.plainText ?? lore?.weight ?? null);
  let extractedEyeColor = $derived(
    findExtractedStat(/\beye(s| color)?\b/)?.plainText ?? lore?.eyeColor ?? null
  );
  let extractedHairColor = $derived(
    findExtractedStat(/\bhair( color)?\b/)?.plainText ?? lore?.hairColor ?? null
  );
  let extractedAge = $derived(detail?.age || findExtractedStat(/\bage\b/)?.plainText || null);
  let extractedBlood = $derived(detail?.bloodType || findExtractedStat(/\bblood\b/)?.plainText || null);
  let raceStat = $derived(findExtractedStat(/\b(race|species)\b/));

  let mainRoleCount = $derived(
    detail
      ? detail.animeAppearances.filter((m) => m.characterRole === 'MAIN').length +
          detail.mangaAppearances.filter((m) => m.characterRole === 'MAIN').length
      : 0
  );

  // Deduplicated Wikidata ranks/occupations not already covered by AniList bio stats
  let extraRankEntries = $derived.by(() => {
    if (!lore) return [];
    const existingText = parsedBio.stats.map((s) => s.plainText.toLowerCase()).join(' | ');
    const out: Array<{ label: string; value: string }> = [];
    const unseenRanks = lore.ranks.filter((r) => !existingText.includes(r.toLowerCase()));
    if (unseenRanks.length > 0) {
      out.push({ label: 'Rank / Title', value: unseenRanks.join(' · ') });
    }
    const unseenOccs = lore.occupations.filter((o) => !existingText.includes(o.toLowerCase()));
    if (unseenOccs.length > 0 && !findExtractedStat(/\b(occupation|role|class)\b/)) {
      out.push({ label: 'Classification', value: unseenOccs.join(' · ') });
    }
    return out;
  });

  let extraAffiliations = $derived.by(() => {
    if (!lore?.affiliations.length) return [];
    const existingText = parsedBio.stats.map((s) => s.plainText.toLowerCase()).join(' | ');
    return lore.affiliations.filter((a) => !existingText.includes(a.toLowerCase()));
  });

  let visibleAbilities = $derived.by(() => {
    const list = lore?.abilities ?? [];
    if (showAllAbilities) return list;
    return list.slice(0, 12);
  });

  let hasCombatOrPowerProfile = $derived(
    combatStats.length > 0 ||
      extraRankEntries.length > 0 ||
      (lore?.abilities.length ?? 0) > 0 ||
      (lore?.equipment.length ?? 0) > 0
  );

  let hasIdentityOrLineage = $derived(
    identityAndLineageStats.length > 0 ||
      extraAffiliations.length > 0 ||
      (lore?.clans.length ?? 0) > 0 ||
      (lore?.mentors.length ?? 0) > 0 ||
      (lore?.students.length ?? 0) > 0 ||
      Boolean(lore?.originPlace)
  );

  interface VitalTile {
    label: string;
    value: string;
    mono?: boolean;
    swatch?: string | null;
    isSpoiler?: boolean;
    statId?: number;
  }

  let vitalStatTiles = $derived.by((): VitalTile[] => {
    if (!detail) return [];
    const tiles: VitalTile[] = [];
    if (extractedAge) tiles.push({ label: 'Age', value: extractedAge, mono: true });
    if (extractedHeight) tiles.push({ label: 'Height', value: extractedHeight, mono: true });
    if (extractedWeight) tiles.push({ label: 'Weight', value: extractedWeight, mono: true });
    if (extractedBirthday) tiles.push({ label: 'Birthday', value: extractedBirthday });
    if (extractedBlood) tiles.push({ label: 'Blood Type', value: extractedBlood, mono: true });
    if (detail.gender) tiles.push({ label: 'Gender', value: detail.gender });
    if (extractedEyeColor) {
      tiles.push({
        label: 'Eyes',
        value: extractedEyeColor,
        swatch: resolveColorSwatch(extractedEyeColor),
      });
    }
    if (extractedHairColor) {
      tiles.push({
        label: 'Hair',
        value: extractedHairColor,
        swatch: resolveColorSwatch(extractedHairColor),
      });
    }
    if (raceStat) {
      tiles.push({
        label: raceStat.label,
        value: raceStat.plainText,
        isSpoiler: raceStat.isSpoiler,
        statId: raceStat.id,
      });
    }
    if (mainRoleCount > 0) {
      tiles.push({
        label: 'Main Credits',
        value: `${mainRoleCount} ${mainRoleCount === 1 ? 'Title' : 'Titles'}`,
        mono: true,
      });
    }
    if (detail.favourites > 0) {
      tiles.push({
        label: 'Favorites',
        value: formatCompactNumber(detail.favourites),
        mono: true,
      });
    }
    return tiles;
  });

  let availableVaLanguages = $derived.by(() => {
    if (!detail) return [];
    const seen = new Set<string>();
    const langs: string[] = [];
    for (const va of detail.voiceActors) {
      if (!seen.has(va.language)) {
        seen.add(va.language);
        langs.push(va.language);
      }
    }
    return langs;
  });

  let filteredVoiceActors = $derived.by(() => {
    if (!detail) return [];
    if (selectedVaLanguage === 'ALL') return detail.voiceActors;
    return detail.voiceActors.filter((va) => va.language === selectedVaLanguage);
  });

  let currentMediaList = $derived.by(() => {
    if (!detail) return [];
    return activeMediaTab === 'ANIME' ? detail.animeAppearances : detail.mangaAppearances;
  });

  let visibleMediaList = $derived.by(() => {
    if (showAllAppearances) return currentMediaList;
    return currentMediaList.slice(0, 12);
  });

  function isSpoilerRevealed(spoilerId: number): boolean {
    return revealAllSpoilers || revealedSpoilerIds.has(spoilerId);
  }

  function isStatRevealed(statId: number): boolean {
    return revealAllSpoilers || revealedStatIds.has(statId);
  }

  function toggleSpoiler(spoilerId: number) {
    const next = new Set(revealedSpoilerIds);
    if (next.has(spoilerId)) {
      next.delete(spoilerId);
    } else {
      next.add(spoilerId);
    }
    revealedSpoilerIds = next;
  }

  function toggleStatSpoiler(statId: number) {
    const next = new Set(revealedStatIds);
    if (next.has(statId)) {
      next.delete(statId);
    } else {
      next.add(statId);
    }
    revealedStatIds = next;
  }

  async function handleShare() {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    const title = detail ? `${detail.name} — Character Dossier | EnterXEra Anime` : document.title;
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
        return;
      }
    } catch {
      // Fall back to clipboard copy
    }
    try {
      await navigator.clipboard.writeText(url);
      shareCopied = true;
      setTimeout(() => {
        shareCopied = false;
      }, 2200);
    } catch {
      // Ignore clipboard failures
    }
  }

  function handleAppearanceClick(e: MouseEvent, item: CharacterMediaAppearance) {
    if (item.type === 'ANIME' && item.malId) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      onSelectAnimeId(item.malId);
    } else if (item.type === 'MANGA' && (item.anilistId || item.malId)) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      selectedMangaTarget = {
        anilistId: item.anilistId,
        malId: item.malId,
        title: item.title,
        coverImage: item.coverImage,
      };
      mangaModalOpen = true;
    }
  }

  function handleInlineLinkClick(e: MouseEvent, token: Extract<BioInlineToken, { kind: 'link' }>) {
    if (token.characterId && onSelectCharacterId) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      onSelectCharacterId(token.characterId);
    }
  }

  function pickCombatIconKind(label: string): 'zap' | 'sword' | 'shield' | 'crown' | 'flame' | 'award' {
    const k = label.toLowerCase();
    if (/(bounty|grade|rank|level|tier)/.test(k)) return 'crown';
    if (/(weapon|sword|blade|arm|gear)/.test(k)) return 'sword';
    if (/(fruit|flame|element|magic|chakra)/.test(k)) return 'flame';
    if (/(guard|armor|defense|shield|type|class)/.test(k)) return 'shield';
    if (/(hero|title|occupation|position)/.test(k)) return 'award';
    return 'zap';
  }

  let formattedBirthday = $derived(detail ? formatBirthday(detail.dateOfBirth) : null);
  let extractedBirthday = $derived(
    formattedBirthday || findExtractedStat(/\b(birthday|born|birth date)\b/)?.plainText || null
  );
  let heroBackdropImage = $derived(
    detail?.flagshipMedia?.coverImage || detail?.image || null
  );

  let galleryImages = $derived.by(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (url: string | null | undefined) => {
      if (!url || !/^https?:\/\//i.test(url)) return;
      const clean = url.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      out.push(clean);
    };
    add(detail?.image);
    for (const imgUrl of lore?.galleryImages ?? []) {
      add(imgUrl);
      if (out.length >= 8) break;
    }
    return out;
  });

  let activePortraitUrl = $derived(selectedGalleryImage || detail?.image || galleryImages[0] || null);
</script>

<div class="pb-16">
  {#if loading && !detail}
    <AnimeSkeletonScreen variant="detail" label="Loading character dossier..." />
    <div class="mx-auto max-w-[1440px] px-4 pt-8 sm:px-6 lg:px-10">
      <div class="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div class="space-y-6 lg:col-span-8">
          <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/80 p-6 sm:p-8">
            <div class="exe-shimmer h-6 w-48 rounded-lg"></div>
            <div class="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {#each Array.from({ length: 4 }, (_, i) => i) as idx (idx)}
                <div class="exe-shimmer-soft h-20 rounded-2xl"></div>
              {/each}
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {#each Array.from({ length: 6 }, (_, i) => i) as idx (idx)}
              <div class="flex items-center gap-3.5 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-3.5">
                <div class="exe-shimmer h-16 w-12 shrink-0 rounded-xl"></div>
                <div class="flex-1 space-y-2">
                  <div class="exe-shimmer h-4 w-3/4 rounded"></div>
                  <div class="exe-shimmer-soft h-3 w-1/2 rounded"></div>
                </div>
              </div>
            {/each}
          </div>
        </div>
        <div class="lg:col-span-4">
          <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/85 p-6">
            <div class="exe-shimmer h-5 w-40 rounded-lg"></div>
            <div class="mt-5 space-y-4">
              {#each Array.from({ length: 6 }, (_, i) => i) as idx (idx)}
                <div class="flex items-center justify-between border-b border-sky-300/10 pb-3">
                  <div class="exe-shimmer-soft h-3.5 w-20 rounded"></div>
                  <div class="exe-shimmer h-4 w-28 rounded"></div>
                </div>
              {/each}
            </div>
          </div>
        </div>
      </div>
    </div>
  {:else if errorMsg && !detail}
    <div class="mx-auto max-w-[1440px] px-4 pt-28 pb-16 sm:px-6 lg:px-10">
      <div class="mx-auto max-w-xl rounded-3xl border border-sky-300/20 bg-[#08132B]/90 p-8 text-center shadow-[0_24px_60px_rgba(3,10,28,0.6)]">
        <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-300/20 bg-sky-500/15 text-[#38BDF8]">
          <User class="h-7 w-7" />
        </div>
        <h1 class="mt-5 font-display text-2xl font-extrabold text-white">
          Character Dossier Unavailable
        </h1>
        <p class="mt-2.5 text-sm leading-relaxed text-slate-300/80">
          {errorMsg}
        </p>
        <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onclick={onBack}
            class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-300/25 bg-[#0A1734] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:border-cyan-300/50 hover:bg-[#10224A]"
          >
            <ArrowLeft class="h-4 w-4" />
            <span>Back</span>
          </button>
          <button
            type="button"
            onclick={() => loadCharacter(characterId, true)}
            class="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-2.5 text-sm font-bold text-white transition-transform hover:brightness-110 active:scale-[0.98]"
          >
            <span>Retry</span>
          </button>
        </div>
      </div>
    </div>
  {:else if detail}
    <!-- 1. CINEMATIC CHARACTER HERO STAGE -->
    <section class="relative overflow-hidden border-b border-sky-300/15 bg-[#060E20] pt-24 pb-12 sm:pt-28 sm:pb-14 lg:pt-32 lg:pb-16">
      <div class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {#if heroBackdropImage}
          <img
            src={heroBackdropImage}
            alt=""
            decoding="async"
            referrerpolicy="no-referrer"
            class="h-full w-full scale-110 object-cover opacity-22 blur-2xl saturate-125"
          />
        {/if}
        <div
          class="absolute inset-0"
          style="background: radial-gradient(62% 58% at 72% 24%, rgba(37, 99, 235, 0.28), transparent 72%), radial-gradient(45% 50% at 22% 80%, rgba(14, 165, 233, 0.16), transparent 75%), linear-gradient(180deg, rgba(4, 8, 20, 0.45) 0%, rgba(4, 8, 20, 0.88) 65%, #040814 100%);"
        ></div>
      </div>

      <div class="relative z-10 mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10">
        <!-- Top Navigation & Actions Row -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onclick={onBack}
            class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#08132B]/85 px-4 py-2 text-xs font-semibold tracking-wide text-slate-200 backdrop-blur-md transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42] hover:text-white"
          >
            <ArrowLeft class="h-4 w-4 text-[#38BDF8]" />
            <span>Back</span>
          </button>

          <div class="flex flex-wrap items-center gap-2.5">
            {#if parsedBio.spoilerCount > 0}
              <button
                type="button"
                onclick={() => (revealAllSpoilers = !revealAllSpoilers)}
                class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#08132B]/85 px-4 py-2 text-xs font-semibold text-slate-200 backdrop-blur-md transition-colors hover:border-cyan-300/45 hover:text-white"
              >
                {#if revealAllSpoilers}
                  <EyeOff class="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>Hide Spoilers</span>
                {:else}
                  <Eye class="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>Reveal Spoilers ({parsedBio.spoilerCount})</span>
                {/if}
              </button>
            {/if}

            <button
              type="button"
              onclick={handleShare}
              class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#08132B]/85 px-4 py-2 text-xs font-semibold text-slate-200 backdrop-blur-md transition-colors hover:border-cyan-300/45 hover:text-white"
            >
              {#if shareCopied}
                <Check class="h-3.5 w-3.5 text-emerald-400" />
                <span class="text-emerald-300">Link Copied</span>
              {:else}
                <Share2 class="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Share</span>
              {/if}
            </button>

            <a
              href={detail.siteUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#08132B]/85 px-4 py-2 text-xs font-semibold text-slate-200 backdrop-blur-md transition-colors hover:border-cyan-300/45 hover:text-white"
            >
              <span>AniList</span>
              <ExternalLink class="h-3.5 w-3.5 text-[#38BDF8]" />
            </a>
          </div>
        </div>

        <!-- Hero Identity Grid -->
        <div class="mt-6 flex flex-col gap-6 sm:mt-10 sm:flex-row sm:items-center lg:items-end lg:gap-10">
          <!-- Character Portrait & Official Gallery Switcher -->
          <div class="w-44 shrink-0 self-center sm:w-48 lg:self-end lg:w-60">
            {#if activePortraitUrl && !portraitFailed}
              <button
                type="button"
                onclick={() => (portraitLightboxOpen = true)}
                aria-label={`Inspect full portrait of ${detail.name}`}
                class="group relative block aspect-[3/4] w-full overflow-hidden rounded-2xl border border-sky-300/25 bg-[#09152E] shadow-[0_24px_60px_rgba(3,10,28,0.75)] transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
              >
                <img
                  src={activePortraitUrl}
                  alt={detail.name}
                  referrerpolicy="no-referrer"
                  onerror={() => (portraitFailed = true)}
                  class="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div
                  class="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-[#040814]/90 via-[#040814]/45 to-transparent px-3.5 pt-8 pb-3 text-[11px] font-semibold text-slate-200 opacity-90 transition-opacity group-hover:opacity-100"
                >
                  <span>{galleryImages.length > 1 ? `Gallery (${galleryImages.length})` : 'Portrait'}</span>
                  <span class="inline-flex items-center gap-1 text-[#38BDF8]">
                    <Maximize2 class="h-3.5 w-3.5" />
                    <span>Zoom</span>
                  </span>
                </div>
              </button>
            {:else}
              <div class="flex aspect-[3/4] w-full flex-col items-center justify-center rounded-2xl border border-sky-300/20 bg-gradient-to-br from-[#0D1E42] via-[#09152E] to-[#060E20] p-4 text-center shadow-[0_24px_60px_rgba(3,10,28,0.7)]">
                <User class="h-12 w-12 text-[#38BDF8]/65" />
                <span class="mt-2 font-display text-sm font-bold text-slate-200">
                  {detail.name}
                </span>
              </div>
            {/if}

            {#if galleryImages.length > 1}
              <ScrollRail label="character details">
              <div class="no-scrollbar mt-2.5 flex items-center gap-2 overflow-x-auto pb-1">
                {#each galleryImages as imgUrl, idx (imgUrl)}
                  {@const isSelected = activePortraitUrl === imgUrl}
                  <button
                    type="button"
                    onclick={() => {
                      selectedGalleryImage = imgUrl;
                      portraitFailed = false;
                    }}
                    aria-label={`View portrait variant ${idx + 1} for ${detail.name}`}
                    class={`h-12 w-9 shrink-0 overflow-hidden rounded-lg border transition-all ${
                      isSelected
                        ? 'border-[#38BDF8] ring-2 ring-[#38BDF8]/40'
                        : 'border-sky-300/20 opacity-70 hover:border-sky-300/50 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={imgUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-full w-full object-cover object-top"
                    />
                  </button>
                {/each}
              </div>
              </ScrollRail>
            {/if}
          </div>

          <!-- Primary Character Metadata & Actions -->
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
              <span>
                {detail.flagshipMedia?.characterRole
                  ? `${detail.flagshipMedia.characterRole} CHARACTER`
                  : 'CHARACTER ARCHIVE'}
              </span>
              {#if detail.nativeName}
                <span class="text-sky-300/35" aria-hidden="true">·</span>
                <span class="font-medium tracking-normal text-slate-200 normal-case">
                  {detail.nativeName}
                </span>
              {/if}
              {#if lore?.universe}
                <span class="text-sky-300/35" aria-hidden="true">·</span>
                <span class="font-medium tracking-normal text-slate-300 normal-case">
                  {lore.universe}
                </span>
              {/if}
              {#if detail.favourites > 0 || (lore?.malFavorites && lore.malFavorites > 0)}
                <span class="text-sky-300/35" aria-hidden="true">·</span>
                <span class="inline-flex items-center gap-1.5 font-mono text-slate-200 tabular-nums normal-case tracking-normal">
                  <Heart class="h-3.5 w-3.5 fill-rose-400/90 text-rose-400" />
                  <span>
                    {detail.favourites > 0 ? `${formatCompactNumber(detail.favourites)} AniList` : ''}
                    {detail.favourites > 0 && lore?.malFavorites ? ' · ' : ''}
                    {lore?.malFavorites ? `${formatCompactNumber(lore.malFavorites)} MAL` : ''}
                  </span>
                </span>
              {/if}
            </div>

            <h1 class="mt-3 font-display text-3xl font-extrabold tracking-tight text-white [overflow-wrap:anywhere] sm:text-4xl md:text-5xl lg:text-6xl">
              {detail.name}
            </h1>

            {#if detail.alternativeNames.length > 0 || detail.spoilerAliases.length > 0}
              <div class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-slate-300/85">
                <span class="text-xs font-bold tracking-wider text-slate-400 uppercase">Also known as</span>
                {#if detail.alternativeNames.length > 0}
                  <span>{detail.alternativeNames.join(' · ')}</span>
                {/if}
                {#if detail.spoilerAliases.length > 0}
                  {#if detail.alternativeNames.length > 0}
                    <span class="text-sky-300/35" aria-hidden="true">·</span>
                  {/if}
                  <button
                    type="button"
                    onclick={() => (revealSpoilerAliases = !revealSpoilerAliases)}
                    class="inline-flex items-center gap-1.5 rounded-lg border border-sky-300/20 bg-[#0A1734]/90 px-2.5 py-0.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-300/45"
                  >
                    {#if revealSpoilerAliases}
                      <EyeOff class="h-3 w-3 text-[#38BDF8]" />
                      <span>{detail.spoilerAliases.join(' · ')}</span>
                    {:else}
                      <Eye class="h-3 w-3 text-[#38BDF8]" />
                      <span>Spoiler aliases ({detail.spoilerAliases.length})</span>
                    {/if}
                  </button>
                {/if}
              </div>
            {/if}

            <!-- Action CTAs -->
            <div class="mt-6 flex flex-wrap items-center gap-3">
              {#if detail.flagshipMedia?.malId}
                <a
                  href={`/anime/${detail.flagshipMedia.malId}`}
                  onclick={(e) => handleAppearanceClick(e, detail!.flagshipMedia!)}
                  class="inline-flex min-h-11 items-center gap-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#06B6D4] px-5 py-3 text-sm font-bold text-white shadow-[0_12px_30px_rgba(14,165,233,0.34)] transition-transform duration-150 hover:brightness-110 active:scale-[0.98]"
                >
                  <Film class="h-4 w-4 shrink-0" />
                  <span class="max-w-[260px] truncate sm:max-w-[340px]">
                    Open {detail.flagshipMedia.title}
                  </span>
                  <ChevronRight class="h-4 w-4 shrink-0" />
                </a>
              {/if}

              <div class="flex flex-wrap items-center gap-5 px-2 text-xs font-medium text-slate-300/85">
                <span class="inline-flex items-center gap-1.5">
                  <Film class="h-4 w-4 text-[#38BDF8]" />
                  <span class="font-mono tabular-nums font-bold text-white">{detail.animeAppearances.length}</span> Anime
                </span>
                {#if detail.mangaAppearances.length > 0}
                  <span class="inline-flex items-center gap-1.5">
                    <BookOpen class="h-4 w-4 text-[#38BDF8]" />
                    <span class="font-mono tabular-nums font-bold text-white">{detail.mangaAppearances.length}</span> Manga
                  </span>
                {/if}
                {#if detail.voiceActors.length > 0}
                  <span class="inline-flex items-center gap-1.5">
                    <Mic class="h-4 w-4 text-[#38BDF8]" />
                    <span class="font-mono tabular-nums font-bold text-white">{detail.voiceActors.length}</span> Voice Credits
                  </span>
                {/if}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <nav aria-label="Character sections" class="sticky top-[calc(72px_+_env(safe-area-inset-top))] z-30 border-b border-sky-300/15 bg-[#050c1d]/95 backdrop-blur md:top-[calc(64px_+_env(safe-area-inset-top))]">
      <div class="no-scrollbar mx-auto flex max-w-[1440px] gap-2 overflow-x-auto px-4 py-2 sm:px-6 lg:px-10">
        {#each [
          { id: 'stats', label: 'Stats & abilities', visible: hasCombatOrPowerProfile || vitalStatTiles.length || hasIdentityOrLineage || loadingLore },
          { id: 'bio', label: 'Biography', visible: true },
          { id: 'va', label: 'Voice cast', visible: detail.voiceActors.length },
          { id: 'media', label: 'Appearances', visible: detail.animeAppearances.length || detail.mangaAppearances.length }
        ] as item}
          {#if item.visible}
            <button type="button" class="min-h-11 shrink-0 rounded-xl bg-sky-400/10 px-4 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-400/20 focus-visible:outline-cyan-300 sm:text-sm"
              onclick={() => {
                const heading = document.getElementById('character-' + item.id + '-heading');
                heading?.focus({ preventScroll: true });
                heading?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
              }}>{item.label}</button>
          {/if}
        {/each}
      </div>
    </nav>

    <!-- 2. TWO-COLUMN CHARACTER DOSSIER -->
    <div class="mx-auto max-w-[1440px] px-4 pt-8 sm:px-6 sm:pt-10 lg:px-10">
      <div class="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-10">
        <!-- Main Left Column -->
        <div class="space-y-10 lg:col-span-8">
          <!-- A. POWERS, ABILITIES & CHARACTER STATS -->
          {#if hasCombatOrPowerProfile || vitalStatTiles.length > 0 || hasIdentityOrLineage || loadingLore}
            <section aria-labelledby="character-stats-heading" class="space-y-6">
              <div class="flex flex-wrap items-end justify-between gap-3 border-b border-sky-300/15 pb-4">
                <div>
                  <h2 id="character-stats-heading" tabindex="-1" class="scroll-mt-[calc(11rem_+_env(safe-area-inset-top))] font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                    Powers, Abilities & Character Stats
                  </h2>
                  <p class="mt-0.5 text-xs text-slate-400">
                    Verified combat attributes, physical profile, affiliations, and documented abilities
                  </p>
                </div>

                {#if loadingLore}
                  <span class="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300/80">
                    <Sparkles class="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Syncing lore & abilities…</span>
                  </span>
                {/if}
              </div>

              <!-- 1. Vital & Physical Stats Matrix -->
              {#if vitalStatTiles.length > 0}
                <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {#each vitalStatTiles as tile (tile.label)}
                    <div class="rounded-2xl border border-sky-300/15 bg-[#08132B]/85 px-4 py-3.5">
                      <div class="text-[10px] font-bold tracking-[0.14em] text-slate-400 uppercase">
                        {tile.label}
                      </div>
                      {#if tile.isSpoiler && tile.statId}
                        <button
                          type="button"
                          onclick={() => toggleStatSpoiler(tile.statId!)}
                          class={`mt-1.5 inline-flex items-center gap-1.5 text-left text-sm font-bold transition-all ${
                            isStatRevealed(tile.statId!)
                              ? 'text-[#38BDF8]'
                              : 'rounded bg-[#0C1D42] px-1.5 py-0.5 text-transparent blur-[4px] select-none hover:blur-[2px]'
                          }`}
                          title={isStatRevealed(tile.statId!) ? 'Spoiler revealed' : 'Spoiler — click to reveal'}
                        >
                          {tile.value}
                        </button>
                      {:else}
                        <div
                          class={`mt-1.5 flex items-center gap-2 text-sm font-bold text-white ${
                            tile.mono ? 'font-mono tabular-nums' : ''
                          }`}
                        >
                          {#if tile.swatch}
                            <span
                              class="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/30"
                              style={`background-color: ${tile.swatch};`}
                              aria-hidden="true"
                            ></span>
                          {/if}
                          <span class="truncate">{tile.value}</span>
                        </div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}

              <!-- 2. Combat, Powers & Classification Cards -->
              {#if combatStats.length > 0 || extraRankEntries.length > 0}
                <div class="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {#each combatStats as stat (stat.id)}
                    {@const iconKind = pickCombatIconKind(stat.label)}
                    {@const revealed = !stat.isSpoiler || isStatRevealed(stat.id)}
                    <div class="flex items-start gap-3.5 rounded-2xl border border-sky-300/20 bg-gradient-to-br from-[#0A1938]/95 to-[#08132B]/90 p-4 shadow-[0_10px_30px_rgba(3,10,28,0.38)]">
                      <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-300/20 bg-sky-500/12 text-[#38BDF8]">
                        {#if iconKind === 'crown'}
                          <Crown class="h-4.5 w-4.5" />
                        {:else if iconKind === 'sword'}
                          <Swords class="h-4.5 w-4.5" />
                        {:else if iconKind === 'flame'}
                          <Flame class="h-4.5 w-4.5" />
                        {:else if iconKind === 'shield'}
                          <Shield class="h-4.5 w-4.5" />
                        {:else if iconKind === 'award'}
                          <Award class="h-4.5 w-4.5" />
                        {:else}
                          <Zap class="h-4.5 w-4.5" />
                        {/if}
                      </div>

                      <div class="min-w-0 flex-1">
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-[11px] font-bold tracking-[0.12em] text-[#38BDF8] uppercase">
                            {stat.label}
                          </span>
                          {#if stat.isSpoiler}
                            <button
                              type="button"
                              onclick={() => toggleStatSpoiler(stat.id)}
                              class="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-white"
                            >
                              {#if revealed}
                                <EyeOff class="h-3 w-3" />
                                <span>Hide</span>
                              {:else}
                                <Eye class="h-3 w-3" />
                                <span>Reveal</span>
                              {/if}
                            </button>
                          {/if}
                        </div>

                        {#if stat.isSpoiler && !revealed}
                          <button
                            type="button"
                            onclick={() => toggleStatSpoiler(stat.id)}
                            class="mt-1.5 block rounded-lg bg-[#0D1E42] px-2 py-1 text-left text-sm font-bold text-transparent blur-[5px] select-none transition-all hover:blur-[2.5px]"
                          >
                            {stat.plainText}
                          </button>
                        {:else}
                          <div class="mt-1 text-sm font-bold leading-snug text-white">
                            {#each stat.tokens as token, idx (idx)}
                              {#if token.kind === 'text'}
                                {token.text}
                              {:else if token.kind === 'bold'}
                                <strong class="font-extrabold text-white">{token.text}</strong>
                              {:else if token.kind === 'italic'}
                                <em>{token.text}</em>
                              {:else if token.kind === 'link'}
                                <a
                                  href={token.characterId ? `/character/${token.characterId}` : token.href}
                                  target={token.characterId ? undefined : '_blank'}
                                  rel={token.characterId ? undefined : 'noopener noreferrer'}
                                  onclick={(e) => handleInlineLinkClick(e, token)}
                                  class="text-[#38BDF8] underline decoration-sky-400/40 underline-offset-4 hover:text-cyan-300"
                                >
                                  {token.label}
                                </a>
                              {/if}
                            {/each}
                          </div>
                        {/if}
                      </div>
                    </div>
                  {/each}

                  {#each extraRankEntries as rankItem (rankItem.label)}
                    <div class="flex items-start gap-3.5 rounded-2xl border border-sky-300/20 bg-gradient-to-br from-[#0A1938]/95 to-[#08132B]/90 p-4 shadow-[0_10px_30px_rgba(3,10,28,0.38)]">
                      <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-300/20 bg-sky-500/12 text-[#38BDF8]">
                        <Award class="h-4.5 w-4.5" />
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="text-[11px] font-bold tracking-[0.12em] text-[#38BDF8] uppercase">
                          {rankItem.label}
                        </div>
                        <div class="mt-1 text-sm font-bold leading-snug text-white">
                          {rankItem.value}
                        </div>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}

              <!-- 3. Documented Abilities & Techniques Index (Wikidata P2563) -->
              {#if lore && lore.abilities.length > 0}
                <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/85 p-5 sm:p-6">
                  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-sky-300/12 pb-3.5">
                    <div class="flex items-center gap-2">
                      <Zap class="h-4 w-4 text-[#22D3EE]" />
                      <h3 class="font-display text-sm font-extrabold tracking-wide text-white uppercase">
                        Documented Powers & Techniques
                      </h3>
                    </div>
                    <span class="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                      {lore.abilities.length} Indexed
                    </span>
                  </div>

                  <div class="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {#each visibleAbilities as ability (ability)}
                      <div class="flex items-center gap-2.5 rounded-xl border border-sky-300/12 bg-[#09152E]/90 px-3.5 py-2.5 text-xs font-semibold text-slate-100">
                        <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#38BDF8]" aria-hidden="true"></span>
                        <span class="truncate" title={ability}>{ability}</span>
                      </div>
                    {/each}
                  </div>

                  {#if lore.abilities.length > 12}
                    <div class="mt-4 flex justify-center">
                      <button
                        type="button"
                        onclick={() => (showAllAbilities = !showAllAbilities)}
                        class="inline-flex min-h-10 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#09152E] px-4 py-2 text-xs font-bold text-slate-200 transition-colors hover:border-cyan-300/45 hover:text-white"
                      >
                        {showAllAbilities
                          ? 'Show Top 12 Abilities'
                          : `Show All ${lore.abilities.length} Abilities`}
                      </button>
                    </div>
                  {/if}
                </div>
              {/if}

              <!-- 3b. Weapons, Gear & Artifacts (Wikidata P2283) -->
              {#if lore && lore.equipment.length > 0}
                <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/85 p-5 sm:p-6">
                  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-sky-300/12 pb-3.5">
                    <div class="flex items-center gap-2">
                      <Swords class="h-4 w-4 text-[#38BDF8]" />
                      <h3 class="font-display text-sm font-extrabold tracking-wide text-white uppercase">
                        Weapons, Gear & Artifacts
                      </h3>
                    </div>
                    <span class="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                      {lore.equipment.length} Indexed
                    </span>
                  </div>

                  <div class="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {#each lore.equipment as item (item)}
                      <div class="flex items-center gap-2.5 rounded-xl border border-sky-300/12 bg-[#09152E]/90 px-3.5 py-2.5 text-xs font-semibold text-slate-100">
                        <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#22D3EE]" aria-hidden="true"></span>
                        <span class="truncate" title={item}>{item}</span>
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}

              <!-- 4. Affiliations, Lineage & Connections -->
              {#if hasIdentityOrLineage}
                <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/80 p-5 sm:p-6">
                  <h3 class="border-b border-sky-300/12 pb-3 font-display text-sm font-extrabold tracking-wide text-slate-200 uppercase">
                    Affiliations, Connections & Origin
                  </h3>
                  <dl class="mt-3 divide-y divide-sky-300/10 text-sm">
                    {#each identityAndLineageStats.filter((s) => !/\b(race|species)\b/.test(s.normalizedKey)) as stat (stat.id)}
                      {@const revealed = !stat.isSpoiler || isStatRevealed(stat.id)}
                      <div class="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-12 sm:gap-4">
                        <dt class="text-xs font-bold tracking-wider text-slate-400 uppercase sm:col-span-4">
                          {stat.label}
                        </dt>
                        <dd class="text-slate-100 sm:col-span-8">
                          {#if stat.isSpoiler && !revealed}
                            <button
                              type="button"
                              onclick={() => toggleStatSpoiler(stat.id)}
                              class="rounded-md bg-[#0D1E42] px-2 py-0.5 text-left font-medium text-transparent blur-[4px] select-none transition-all hover:blur-[2px]"
                              title="Spoiler — click to reveal"
                            >
                              {stat.plainText}
                            </button>
                          {:else}
                            <div class="font-medium leading-relaxed">
                              {#each stat.tokens as token, idx (idx)}
                                {#if token.kind === 'text'}
                                  {token.text}
                                {:else if token.kind === 'bold'}
                                  <strong class="font-bold text-white">{token.text}</strong>
                                {:else if token.kind === 'italic'}
                                  <em>{token.text}</em>
                                {:else if token.kind === 'link'}
                                  <a
                                    href={token.characterId ? `/character/${token.characterId}` : token.href}
                                    target={token.characterId ? undefined : '_blank'}
                                    rel={token.characterId ? undefined : 'noopener noreferrer'}
                                    onclick={(e) => handleInlineLinkClick(e, token)}
                                    class="font-semibold text-[#38BDF8] underline decoration-sky-400/40 underline-offset-4 hover:text-cyan-300"
                                  >
                                    {token.label}
                                  </a>
                                {/if}
                              {/each}
                            </div>
                          {/if}
                        </dd>
                      </div>
                    {/each}

                    {#if extraAffiliations.length > 0}
                      <div class="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-12 sm:gap-4">
                        <dt class="text-xs font-bold tracking-wider text-slate-400 uppercase sm:col-span-4">
                          Affiliations
                        </dt>
                        <dd class="font-medium text-slate-100 sm:col-span-8">
                          {extraAffiliations.join(' · ')}
                        </dd>
                      </div>
                    {/if}

                    {#if lore && lore.clans.length > 0}
                      <div class="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-12 sm:gap-4">
                        <dt class="text-xs font-bold tracking-wider text-slate-400 uppercase sm:col-span-4">
                          Clan / Lineage
                        </dt>
                        <dd class="font-medium text-slate-100 sm:col-span-8">
                          {lore.clans.join(' · ')}
                        </dd>
                      </div>
                    {/if}

                    {#if lore && lore.mentors.length > 0}
                      <div class="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-12 sm:gap-4">
                        <dt class="text-xs font-bold tracking-wider text-slate-400 uppercase sm:col-span-4">
                          Trained By
                        </dt>
                        <dd class="font-medium text-slate-100 sm:col-span-8">
                          {lore.mentors.join(' · ')}
                        </dd>
                      </div>
                    {/if}

                    {#if lore?.originPlace}
                      <div class="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-12 sm:gap-4">
                        <dt class="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-400 uppercase sm:col-span-4">
                          <MapPin class="h-3.5 w-3.5 text-[#38BDF8]" />
                          <span>Origin / Homeland</span>
                        </dt>
                        <dd class="font-medium text-slate-100 sm:col-span-8">
                          {lore.originPlace}
                        </dd>
                      </div>
                    {/if}

                    {#if lore && lore.students.length > 0}
                      <div class="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-12 sm:gap-4">
                        <dt class="text-xs font-bold tracking-wider text-slate-400 uppercase sm:col-span-4">
                          Students / Disciples
                        </dt>
                        <dd class="font-medium text-slate-100 sm:col-span-8">
                          {lore.students.join(' · ')}
                        </dd>
                      </div>
                    {/if}
                  </dl>
                </div>
              {/if}
            </section>
          {/if}

          <!-- B. BIOGRAPHY & SPOILER-SAFE LORE -->
          <section aria-labelledby="character-bio-heading" class="rounded-3xl border border-sky-300/15 bg-[#08132B]/85 p-6 shadow-[0_18px_48px_rgba(3,10,28,0.45)] sm:p-8">
            <div class="flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/12 pb-4">
              <div>
                <h2 id="character-bio-heading" tabindex="-1" class="scroll-mt-[calc(11rem_+_env(safe-area-inset-top))] font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                  Biography & Background
                </h2>
                <p class="mt-0.5 text-xs text-slate-400">
                  Character profile, backstory, and plot-safe lore notes
                </p>
              </div>

              {#if parsedBio.spoilerCount > 0}
                <button
                  type="button"
                  onclick={() => (revealAllSpoilers = !revealAllSpoilers)}
                  class="inline-flex min-h-10 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#0A1734] px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/45 hover:text-white"
                >
                  {#if revealAllSpoilers}
                    <EyeOff class="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Hide Spoilers</span>
                  {:else}
                    <Eye class="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Reveal All Spoilers</span>
                  {/if}
                </button>
              {/if}
            </div>

            {#if parsedBio.paragraphs.length > 0}
              <div class="mt-5 max-w-[70ch] space-y-4 text-[15px] leading-[1.75] text-slate-200/90">
                {#each parsedBio.paragraphs as paragraph, pIdx (pIdx)}
                  <p>
                    {#each paragraph as token, tIdx (tIdx)}
                      {#if token.kind === 'text'}
                        {token.text}
                      {:else if token.kind === 'bold'}
                        <strong class="font-bold text-white">{token.text}</strong>
                      {:else if token.kind === 'italic'}
                        <em class="italic text-slate-100">{token.text}</em>
                      {:else if token.kind === 'link'}
                        <a
                          href={token.characterId ? `/character/${token.characterId}` : token.href}
                          target={token.characterId ? undefined : '_blank'}
                          rel={token.characterId ? undefined : 'noopener noreferrer'}
                          onclick={(e) => handleInlineLinkClick(e, token)}
                          class="font-medium text-[#38BDF8] underline decoration-sky-400/40 underline-offset-4 transition-colors hover:text-cyan-300 hover:decoration-cyan-300"
                        >
                          {token.label}
                        </a>
                      {:else if token.kind === 'spoiler'}
                        <button
                          type="button"
                          onclick={() => toggleSpoiler(token.id)}
                          aria-expanded={isSpoilerRevealed(token.id)}
                          title={isSpoilerRevealed(token.id) ? 'Click to hide spoiler' : 'Spoiler — click to reveal'}
                          class={`mx-0.5 inline rounded-md px-1.5 py-0.5 text-left transition-all ${
                            isSpoilerRevealed(token.id)
                              ? 'bg-sky-500/15 text-slate-100 ring-1 ring-sky-300/25'
                              : 'bg-[#0C1D42] text-transparent blur-[4px] select-none ring-1 ring-sky-300/20 hover:blur-[2px]'
                          }`}
                        >
                          {#each token.tokens as inner, iIdx (iIdx)}
                            {#if inner.kind === 'text'}
                              {inner.text}
                            {:else if inner.kind === 'bold'}
                              <strong class="font-bold">{inner.text}</strong>
                            {:else if inner.kind === 'italic'}
                              <em>{inner.text}</em>
                            {:else if inner.kind === 'link'}
                              <span class="underline">{inner.label}</span>
                            {/if}
                          {/each}
                        </button>
                      {/if}
                    {/each}
                  </p>
                {/each}
              </div>
            {:else}
              <p class="mt-5 text-sm leading-relaxed text-slate-300/75">
                No extended biography is currently archived for {detail.name}. Explore their recorded stats, voice actor credits, and appearances above and below.
              </p>
            {/if}
          </section>

          <!-- C. VOICE ACTORS (SEIYUU & DUB CAST) -->
          {#if detail.voiceActors.length > 0}
            <section aria-labelledby="character-va-heading">
              <div class="flex flex-wrap items-end justify-between gap-4 border-b border-sky-300/15 pb-4">
                <div>
                  <h2 id="character-va-heading" tabindex="-1" class="scroll-mt-[calc(11rem_+_env(safe-area-inset-top))] font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                    Voice Actors
                  </h2>
                  <p class="mt-0.5 text-xs text-slate-400">
                    Japanese seiyuu and international dub performers across indexed series
                  </p>
                </div>

                {#if availableVaLanguages.length > 1}
                  <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter voice actors by language">
                    <button
                      type="button"
                      onclick={() => (selectedVaLanguage = 'ALL')}
                      class={`min-h-9 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                        selectedVaLanguage === 'ALL'
                          ? 'bg-[#38BDF8] text-[#040814]'
                          : 'border border-sky-300/15 bg-[#09152E] text-slate-300 hover:border-cyan-300/40 hover:text-white'
                      }`}
                    >
                      All ({detail.voiceActors.length})
                    </button>
                    {#each availableVaLanguages as lang (lang)}
                      <button
                        type="button"
                        onclick={() => (selectedVaLanguage = lang)}
                        class={`min-h-9 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                          selectedVaLanguage === lang
                            ? 'bg-[#38BDF8] text-[#040814]'
                            : 'border border-sky-300/15 bg-[#09152E] text-slate-300 hover:border-cyan-300/40 hover:text-white'
                        }`}
                      >
                        {lang}
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>

              <div class="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {#each filteredVoiceActors as va (va.id + ':' + va.language)}
                  <div class="flex items-start gap-4 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-4 transition-colors hover:border-cyan-300/40">
                    {#if va.image}
                      <img
                        src={va.image}
                        alt={va.name}
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        class="h-16 w-12 shrink-0 rounded-xl object-cover object-top"
                      />
                    {:else}
                      <div class="flex h-16 w-12 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#0D1E42] text-sky-300/70">
                        <Mic class="h-5 w-5" />
                      </div>
                    {/if}

                    <div class="min-w-0 flex-1">
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="truncate text-sm font-bold text-white">{va.name}</div>
                          {#if va.nativeName}
                            <div class="truncate text-xs text-slate-400">{va.nativeName}</div>
                          {/if}
                        </div>
                        <span class="shrink-0 text-[11px] font-bold tracking-wider text-[#38BDF8] uppercase">
                          {va.language}
                        </span>
                      </div>

                      {#if va.mediaTitles.length > 0}
                        <p class="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-300/75">
                          {va.mediaTitles.slice(0, 3).join(' · ')}{va.mediaTitles.length > 3 ? ` +${va.mediaTitles.length - 3} more` : ''}
                        </p>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            </section>
          {/if}

          <!-- D. ANIME & MANGA APPEARANCES -->
          {#if detail.animeAppearances.length > 0 || detail.mangaAppearances.length > 0}
            <section aria-labelledby="character-media-heading">
              <div class="flex flex-wrap items-end justify-between gap-4 border-b border-sky-300/15 pb-4">
                <div>
                  <h2 id="character-media-heading" tabindex="-1" class="scroll-mt-[calc(11rem_+_env(safe-area-inset-top))] font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                    Series Appearances
                  </h2>
                  <p class="mt-0.5 text-xs text-slate-400">
                    Click any anime to open its episode &amp; watch-order dossier, or any manga entry for its source dossier
                  </p>
                </div>

                {#if detail.animeAppearances.length > 0 && detail.mangaAppearances.length > 0}
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      onclick={() => {
                        activeMediaTab = 'ANIME';
                        showAllAppearances = false;
                      }}
                      class={`min-h-10 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                        activeMediaTab === 'ANIME'
                          ? 'bg-[#38BDF8] text-[#040814]'
                          : 'border border-sky-300/15 bg-[#09152E] text-slate-300 hover:border-cyan-300/40 hover:text-white'
                      }`}
                    >
                      Anime ({detail.animeAppearances.length})
                    </button>
                    <button
                      type="button"
                      onclick={() => {
                        activeMediaTab = 'MANGA';
                        showAllAppearances = false;
                      }}
                      class={`min-h-10 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                        activeMediaTab === 'MANGA'
                          ? 'bg-[#38BDF8] text-[#040814]'
                          : 'border border-sky-300/15 bg-[#09152E] text-slate-300 hover:border-cyan-300/40 hover:text-white'
                      }`}
                    >
                      Manga & Novel ({detail.mangaAppearances.length})
                    </button>
                  </div>
                {/if}
              </div>

              <div class="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {#each visibleMediaList as media (media.anilistId)}
                  {@const internalAnimeHref = media.type === 'ANIME' && media.malId ? `/anime/${media.malId}` : null}
                  {@const hasMangaModal = media.type === 'MANGA' && Boolean(media.anilistId || media.malId)}
                  {@const cardHref = internalAnimeHref ?? (media.type === 'MANGA' && media.malId ? `https://myanimelist.net/manga/${media.malId}` : media.siteUrl)}
                  {@const isExternal = internalAnimeHref === null && !hasMangaModal}
                  {@const subline = formatMediaSubline(media)}

                  <a
                    href={cardHref}
                    target={isExternal ? '_blank' : undefined}
                    rel={isExternal ? 'noopener noreferrer' : undefined}
                    onclick={(e) => handleAppearanceClick(e, media)}
                    class="group flex items-center gap-4 rounded-2xl border border-sky-300/15 bg-[#09152E]/85 p-3.5 transition-colors hover:border-cyan-300/45 hover:bg-[#0D1E42]"
                  >
                    {#if media.coverImage}
                      <img
                        src={media.coverImage}
                        alt={media.title}
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        class="h-24 w-16 shrink-0 rounded-xl object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    {:else}
                      <div class="flex h-24 w-16 shrink-0 items-center justify-center rounded-xl border border-sky-300/15 bg-[#0C1D42] text-sky-300/60">
                        <Film class="h-5 w-5" />
                      </div>
                    {/if}

                    <div class="min-w-0 flex-1">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-[10px] font-bold tracking-wider text-[#22D3EE] uppercase">
                          {media.characterRole ?? media.type}
                        </span>
                        {#if isExternal}
                          <ExternalLink class="h-3 w-3 shrink-0 text-slate-400 group-hover:text-[#38BDF8]" />
                        {:else if hasMangaModal}
                          <BookOpen class="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-[#38BDF8]" />
                        {:else}
                          <ChevronRight class="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#38BDF8]" />
                        {/if}
                      </div>

                      <div class="mt-1 line-clamp-2 text-sm font-bold leading-snug text-white group-hover:text-[#38BDF8]">
                        {media.title}
                      </div>

                      {#if subline}
                        <div class="mt-1.5 truncate font-mono text-[11px] text-slate-400 tabular-nums">
                          {subline}
                        </div>
                      {/if}
                    </div>
                  </a>
                {/each}
              </div>

              {#if currentMediaList.length > 12}
                <div class="mt-6 flex justify-center">
                  <button
                    type="button"
                    onclick={() => (showAllAppearances = !showAllAppearances)}
                    class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-300/20 bg-[#09152E] px-5 py-2.5 text-xs font-bold tracking-wide text-slate-200 transition-colors hover:border-cyan-300/45 hover:text-white"
                  >
                    {showAllAppearances
                      ? 'Show Top 12 Appearances'
                      : `Show All ${currentMediaList.length} Appearances`}
                  </button>
                </div>
              {/if}
            </section>
          {/if}
        </div>

        <!-- Sticky Right Profile Sheet -->
        <aside class="lg:col-span-4">
          <div class="space-y-6 lg:sticky lg:top-36">
            <!-- Character Vital Specs -->
            <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/90 p-6 shadow-[0_18px_48px_rgba(3,10,28,0.45)]">
              <div class="flex items-center gap-2.5 border-b border-sky-300/12 pb-4">
                <Users class="h-4 w-4 text-[#38BDF8]" />
                <h2 class="font-display text-base font-extrabold tracking-tight text-white">
                  Character Sheet
                </h2>
              </div>

              <dl class="mt-4 divide-y divide-sky-300/10 text-sm">
                <div class="flex items-start justify-between gap-4 py-3">
                  <dt class="text-slate-400">Full Name</dt>
                  <dd class="text-right font-semibold text-white">{detail.name}</dd>
                </div>

                {#if detail.nativeName}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Native Name</dt>
                    <dd class="text-right font-semibold text-slate-100">{detail.nativeName}</dd>
                  </div>
                {/if}

                {#if lore?.creators.length}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Created By</dt>
                    <dd class="text-right font-semibold text-slate-100">{lore.creators.join(', ')}</dd>
                  </div>
                {/if}

                {#if detail.gender}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Gender</dt>
                    <dd class="text-right font-semibold text-slate-100">{detail.gender}</dd>
                  </div>
                {/if}

                {#if extractedAge}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Age</dt>
                    <dd class="text-right font-mono font-semibold text-slate-100 tabular-nums">{extractedAge}</dd>
                  </div>
                {/if}

                {#if extractedHeight}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Height</dt>
                    <dd class="text-right font-mono font-semibold text-slate-100 tabular-nums">{extractedHeight}</dd>
                  </div>
                {/if}

                {#if extractedWeight}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Weight</dt>
                    <dd class="text-right font-mono font-semibold text-slate-100 tabular-nums">{extractedWeight}</dd>
                  </div>
                {/if}

                {#if extractedBirthday}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Birthday</dt>
                    <dd class="text-right font-semibold text-slate-100">{extractedBirthday}</dd>
                  </div>
                {/if}

                {#if extractedBlood}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Blood Type</dt>
                    <dd class="text-right font-mono font-semibold text-slate-100">{extractedBlood}</dd>
                  </div>
                {/if}

                {#if extractedEyeColor}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Eye Color</dt>
                    <dd class="text-right font-semibold text-slate-100">{extractedEyeColor}</dd>
                  </div>
                {/if}

                {#if extractedHairColor}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Hair Color</dt>
                    <dd class="text-right font-semibold text-slate-100">{extractedHairColor}</dd>
                  </div>
                {/if}

                {#if lore?.originPlace}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">Origin</dt>
                    <dd class="text-right font-semibold text-slate-100">{lore.originPlace}</dd>
                  </div>
                {/if}

                {#if detail.favourites > 0}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">AniList Favorites</dt>
                    <dd class="text-right font-mono font-bold text-[#38BDF8] tabular-nums">
                      {formatCompactNumber(detail.favourites)}
                    </dd>
                  </div>
                {/if}

                {#if lore?.malFavorites && lore.malFavorites > 0}
                  <div class="flex items-start justify-between gap-4 py-3">
                    <dt class="text-slate-400">MAL Favorites</dt>
                    <dd class="text-right font-mono font-bold text-[#22D3EE] tabular-nums">
                      {formatCompactNumber(lore.malFavorites)}
                    </dd>
                  </div>
                {/if}

                <div class="flex items-start justify-between gap-4 py-3">
                  <dt class="text-slate-400">Indexed Credits</dt>
                  <dd class="text-right font-mono font-semibold text-slate-100 tabular-nums">
                    {detail.animeAppearances.length} Anime · {detail.mangaAppearances.length} Manga
                  </dd>
                </div>

                <div class="flex items-start justify-between gap-4 pt-3">
                  <dt class="text-slate-400">Archive References</dt>
                  <dd class="flex flex-wrap items-center justify-end gap-3 text-right text-xs font-semibold">
                    <a
                      href={detail.siteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 text-[#38BDF8] hover:text-cyan-300"
                    >
                      <span>AniList</span>
                      <ExternalLink class="h-3 w-3" />
                    </a>
                    {#if lore?.malCharacterId}
                      <a
                        href={`https://myanimelist.net/character/${lore.malCharacterId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-[#38BDF8] hover:text-cyan-300"
                      >
                        <span>MAL</span>
                        <ExternalLink class="h-3 w-3" />
                      </a>
                    {/if}
                    {#if lore?.wikipediaTitle}
                      <a
                        href={`https://en.wikipedia.org/wiki/${encodeURIComponent(lore.wikipediaTitle.replace(/\s+/g, '_'))}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-[#38BDF8] hover:text-cyan-300"
                      >
                        <span>Wikipedia</span>
                        <ExternalLink class="h-3 w-3" />
                      </a>
                    {/if}
                  </dd>
                </div>
              </dl>
            </div>

            <!-- Flagship Anime Spotlight -->
            {#if detail.flagshipMedia}
              {@const flagship = detail.flagshipMedia}
              <div class="rounded-3xl border border-sky-300/15 bg-[#08132B]/90 p-5 shadow-[0_18px_48px_rgba(3,10,28,0.45)]">
                <div class="text-[11px] font-bold tracking-[0.14em] text-[#38BDF8] uppercase">
                  Primary Series Appearance
                </div>

                <div class="mt-3.5 flex items-center gap-3.5">
                  {#if flagship.coverImage}
                    <img
                      src={flagship.coverImage}
                      alt={flagship.title}
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="h-24 w-16 shrink-0 rounded-xl object-cover"
                    />
                  {/if}
                  <div class="min-w-0 flex-1">
                    <div class="line-clamp-2 font-display text-sm font-bold text-white">
                      {flagship.title}
                    </div>
                    <div class="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                      {[flagship.format?.replace(/_/g, ' '), flagship.seasonYear].filter(Boolean).join(' · ')}
                    </div>
                    {#if flagship.averageScore}
                      <div class="mt-1 inline-flex items-center gap-1 font-mono text-xs font-bold text-amber-300 tabular-nums">
                        <Star class="h-3 w-3 fill-amber-300 text-amber-300" />
                        <span>{(flagship.averageScore / 10).toFixed(1)}</span>
                      </div>
                    {/if}
                  </div>
                </div>

                {#if flagship.type === 'ANIME' && flagship.malId}
                  <a
                    href={`/anime/${flagship.malId}`}
                    onclick={(e) => handleAppearanceClick(e, flagship)}
                    class="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-sky-300/25 bg-[#0E2149] px-4 py-2.5 text-xs font-bold text-white transition-colors hover:border-cyan-300/50 hover:bg-[#142C60]"
                  >
                    <span>Explore Series Dossier</span>
                    <ChevronRight class="h-4 w-4 text-[#38BDF8]" />
                  </a>
                {:else}
                  <a
                    href={flagship.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-sky-300/25 bg-[#0E2149] px-4 py-2.5 text-xs font-bold text-white transition-colors hover:border-cyan-300/50 hover:bg-[#142C60]"
                  >
                    <span>View on AniList</span>
                    <ExternalLink class="h-3.5 w-3.5 text-[#38BDF8]" />
                  </a>
                {/if}
              </div>
            {/if}
          </div>
        </aside>
      </div>
    </div>
  {/if}
</div>

<!-- Portrait Lightbox Modal -->
{#if portraitLightboxOpen && activePortraitUrl}
  <div
    use:portal
    use:lockPortraitScroll
    transition:fade={{ duration: 150 }}
    role="dialog"
    aria-modal="true"
    aria-label={`${detail?.name || 'Character'} portrait preview`}
    class="fixed inset-0 z-50 flex items-center justify-center bg-[#020612]/90 p-4 backdrop-blur-md"
  >
    <button
      type="button"
      aria-label="Close portrait preview"
      onclick={() => (portraitLightboxOpen = false)}
      class="absolute inset-0 h-full w-full cursor-default bg-transparent"
    ></button>
    <div
      transition:fly={{ y: 12, duration: 180 }}
      class="relative z-10 max-h-[90vh] max-w-lg overflow-hidden rounded-3xl border border-sky-300/25 bg-[#08132B] p-2 shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
    >
      <button
        type="button"
        onclick={() => (portraitLightboxOpen = false)}
        aria-label="Close portrait preview"
        class="absolute top-4 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-sky-300/25 bg-[#040814]/85 text-white backdrop-blur-md transition-colors hover:border-cyan-300/50 hover:bg-[#0B1730]"
      >
        <X class="h-5 w-5" />
      </button>

      <img
        src={activePortraitUrl}
        alt={detail?.name || 'Character portrait'}
        referrerpolicy="no-referrer"
        class="mx-auto max-h-[74vh] w-auto rounded-2xl object-contain"
      />
      {#if galleryImages.length > 1}
        <ScrollRail label="portraits">
        <div class="no-scrollbar mt-2 flex items-center justify-start gap-2 overflow-x-auto px-2 py-1">
          {#each galleryImages as imgUrl, idx (imgUrl)}
            {@const isSelected = activePortraitUrl === imgUrl}
            <button
              type="button"
              onclick={() => {
                selectedGalleryImage = imgUrl;
                portraitFailed = false;
              }}
              aria-label={`Inspect gallery image ${idx + 1}`}
              class={`h-12 w-9 shrink-0 overflow-hidden rounded-lg border transition-all ${
                isSelected
                  ? 'border-[#38BDF8] ring-2 ring-[#38BDF8]/40'
                  : 'border-sky-300/20 opacity-70 hover:opacity-100'
              }`}
            >
              <img
                src={imgUrl}
                alt=""
                referrerpolicy="no-referrer"
                class="h-full w-full object-cover object-top"
              />
            </button>
          {/each}
        </div>
        </ScrollRail>
      {/if}
      <div class="px-3 pt-2 pb-1.5 text-center">
        <div class="font-display text-sm font-bold text-white">{detail?.name}</div>
        {#if detail?.nativeName}
          <div class="text-xs text-slate-400">{detail.nativeName}</div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<MangaDossierModal
  open={mangaModalOpen}
  anilistId={selectedMangaTarget?.anilistId ?? null}
  malId={selectedMangaTarget?.malId ?? null}
  initialTitle={selectedMangaTarget?.title ?? null}
  initialCover={selectedMangaTarget?.coverImage ?? null}
  onClose={() => (mangaModalOpen = false)}
/>
