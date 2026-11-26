import type {
  WatchOrderCompanionItem,
  WatchOrderResponse,
  WatchOrderStep,
} from '../../types/anilist';

interface RawDate {
  year: number | null;
  month: number | null;
  day: number | null;
}

export interface RawWatchOrderMediaNode {
  id: number;
  idMal?: number | null;
  type: string;
  isAdult: boolean;
  title: {
    english: string | null;
    romaji: string;
  };
  format: string | null;
  status: string | null;
  episodes: number | null;
  duration: number | null;
  season: string | null;
  seasonYear: number | null;
  startDate: RawDate | null;
  averageScore: number | null;
  coverImage: {
    large: string | null;
  } | null;
  siteUrl: string;
  relations?: {
    edges?: Array<{
      relationType: string;
      node: RawWatchOrderMediaNode | null;
    }>;
  };
}

export type AniListQueryFn = <T>(
  query: string,
  variables?: Record<string, unknown>
) => Promise<T>;

const MEDIA_SUMMARY_FIELDS = `
  id
  idMal
  type
  isAdult
  title {
    english
    romaji
  }
  format
  status
  episodes
  duration
  season
  seasonYear
  startDate {
    year
    month
    day
  }
  averageScore
  coverImage {
    large
  }
  siteUrl
`;

const FORMAT_PRIORITY: Record<string, number> = {
  TV: 0,
  ONA: 1,
  MOVIE: 2,
  OVA: 3,
  TV_SHORT: 4,
  SPECIAL: 5,
};

function formatTitle(node: RawWatchOrderMediaNode): string {
  return node.title.english || node.title.romaji || `Anime #${node.id}`;
}

function getDateTuple(node: RawWatchOrderMediaNode): [number, number, number] {
  const y = node.startDate?.year ?? node.seasonYear ?? 9999;
  const m = node.startDate?.month ?? 13;
  const d = node.startDate?.day ?? 32;
  return [y, m, d];
}

function compareByStartDate(a: RawWatchOrderMediaNode, b: RawWatchOrderMediaNode): number {
  const [ay, am, ad] = getDateTuple(a);
  const [by, bm, bd] = getDateTuple(b);
  if (ay !== by) return ay - by;
  if (am !== bm) return am - bm;
  if (ad !== bd) return ad - bd;
  const pa = FORMAT_PRIORITY[a.format ?? 'TV'] ?? 9;
  const pb = FORMAT_PRIORITY[b.format ?? 'TV'] ?? 9;
  if (pa !== pb) return pa - pb;
  return a.id - b.id;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function resolveMalId(
  node: RawWatchOrderMediaNode,
  aniToMalMap?: Record<string, number>
): number | null {
  if (node.idMal && node.idMal > 0) return node.idMal;
  const mapped = aniToMalMap?.[String(node.id)];
  return mapped && mapped > 0 ? mapped : null;
}

function getValidAnimeEdges(
  node: RawWatchOrderMediaNode,
  aniToMalMap?: Record<string, number>
): Array<{
  relationType: string;
  target: RawWatchOrderMediaNode;
  targetMalId: number;
}> {
  const out: Array<{
    relationType: string;
    target: RawWatchOrderMediaNode;
    targetMalId: number;
  }> = [];
  for (const edge of node.relations?.edges ?? []) {
    if (!edge.node) continue;
    if (edge.node.type !== 'ANIME' || edge.node.isAdult) continue;
    const targetMalId = resolveMalId(edge.node, aniToMalMap);
    if (!targetMalId) continue;
    out.push({ relationType: edge.relationType, target: edge.node, targetMalId });
  }
  return out;
}

async function fetchAnchorByMalId(
  anchorMalId: number,
  queryAniList: AniListQueryFn
): Promise<RawWatchOrderMediaNode | null> {
  const gql = `
    query WatchOrderAnchor($idMal: Int!) {
      Media(idMal: $idMal, type: ANIME) {
        ${MEDIA_SUMMARY_FIELDS}
        relations {
          edges {
            relationType
            node {
              ${MEDIA_SUMMARY_FIELDS}
            }
          }
        }
      }
    }
  `;
  const data = await queryAniList<{ Media: RawWatchOrderMediaNode | null }>(gql, {
    idMal: anchorMalId,
  });
  const media = data.Media;
  if (!media || media.isAdult || media.type !== 'ANIME') return null;
  return media;
}

async function fetchMediaBatchWithRelations(
  aniIds: number[],
  queryAniList: AniListQueryFn
): Promise<Map<number, RawWatchOrderMediaNode>> {
  const result = new Map<number, RawWatchOrderMediaNode>();
  if (aniIds.length === 0) return result;

  const CHUNK_SIZE = 10;
  for (let i = 0; i < aniIds.length; i += CHUNK_SIZE) {
    const chunk = aniIds.slice(i, i + CHUNK_SIZE);
    const aliases = chunk
      .map(
        (id, idx) => `
          m${idx}: Media(id: ${id}, type: ANIME) {
            ${MEDIA_SUMMARY_FIELDS}
            relations {
              edges {
                relationType
                node {
                  ${MEDIA_SUMMARY_FIELDS}
                }
              }
            }
          }
        `
      )
      .join('\n');

    const gql = `query WatchOrderBatch {\n${aliases}\n}`;
    const data = await queryAniList<Record<string, RawWatchOrderMediaNode | null>>(gql);
    for (let idx = 0; idx < chunk.length; idx++) {
      const media = data[`m${idx}`];
      if (media && !media.isAdult && media.type === 'ANIME') {
        result.set(media.id, media);
      }
    }
  }

  return result;
}

function formatParallelLabel(
  node: RawWatchOrderMediaNode,
  sibling: RawWatchOrderMediaNode,
  indexInGroup: number
): string {
  if (node.format !== sibling.format) {
    if (node.format === 'MOVIE') return 'Movie Version';
    if (node.format === 'TV') return 'TV Recut';
    if (node.format === 'ONA') return 'ONA Version';
    if (node.format === 'OVA') return 'OVA Version';
    if (node.format === 'SPECIAL') return 'Special';
  }
  return indexInGroup === 0 ? 'Option A' : 'Option B';
}

function buildStepsList(
  orderedNodes: RawWatchOrderMediaNode[],
  anchorAniId: number,
  backwardIds: Set<number>,
  forwardIds: Set<number>,
  alternativePairs: Set<string>,
  aniToMalMap?: Record<string, number>
): WatchOrderStep[] {
  const steps: WatchOrderStep[] = [];
  let currentStep = 0;

  for (let i = 0; i < orderedNodes.length; i++) {
    const node = orderedNodes[i];
    const malId = resolveMalId(node, aniToMalMap);
    if (!malId) continue;

    const prevNode = i > 0 ? orderedNodes[i - 1] : null;
    const nextNode = i < orderedNodes.length - 1 ? orderedNodes[i + 1] : null;

    const sharesAltWithPrev = prevNode
      ? alternativePairs.has(edgeKey(node.id, prevNode.id))
      : false;
    const sharesAltWithNext = nextNode
      ? alternativePairs.has(edgeKey(node.id, nextNode.id))
      : false;

    if (!sharesAltWithPrev) {
      currentStep += 1;
    }

    let parallelLabel: string | null = null;
    if (sharesAltWithPrev && prevNode) {
      parallelLabel = formatParallelLabel(node, prevNode, 1);
    } else if (sharesAltWithNext && nextNode) {
      parallelLabel = formatParallelLabel(node, nextNode, 0);
    }

    let relationToCurrent = 'Continuity';
    if (node.id === anchorAniId) {
      relationToCurrent = 'Current Entry';
    } else if (sharesAltWithPrev || sharesAltWithNext) {
      relationToCurrent = 'Parallel Format';
    } else if (backwardIds.has(node.id)) {
      relationToCurrent = currentStep === 1 ? 'Start Here' : 'Prequel';
    } else if (forwardIds.has(node.id)) {
      relationToCurrent = node.status === 'NOT_YET_RELEASED' ? 'Upcoming Sequel' : 'Sequel';
    }

    steps.push({
      id: malId,
      malId,
      anilistId: node.id,
      stepNumber: currentStep,
      parallelLabel,
      title: formatTitle(node),
      romajiTitle: node.title.romaji || formatTitle(node),
      format: node.format ?? 'TV',
      status: node.status ?? 'UNKNOWN',
      episodes: node.episodes ?? null,
      duration: node.duration ?? null,
      season: node.season ?? null,
      seasonYear: node.seasonYear ?? null,
      startYear: node.startDate?.year ?? node.seasonYear ?? null,
      startMonth: node.startDate?.month ?? null,
      startDay: node.startDate?.day ?? null,
      averageScore: node.averageScore ?? null,
      coverImage: node.coverImage?.large ?? null,
      siteUrl: `https://myanimelist.net/anime/${malId}`,
      isCurrent: node.id === anchorAniId,
      isUpcoming: node.status === 'NOT_YET_RELEASED',
      relationToCurrent,
    });
  }

  return steps;
}

export async function resolveWatchOrder(
  anchorMalId: number,
  queryAniList: AniListQueryFn,
  aniToMalMap?: Record<string, number>
): Promise<WatchOrderResponse> {
  const MAX_SPINE_NODES = 40;
  const MAX_ROUNDS = 5;

  const nodesWithRelations = new Map<number, RawWatchOrderMediaNode>();
  const allKnownNodes = new Map<number, RawWatchOrderMediaNode>();

  const anchorNode = await fetchAnchorByMalId(anchorMalId, queryAniList);
  if (!anchorNode) {
    throw new Error('Anime series not found');
  }
  const anchorAniId = anchorNode.id;

  const registerNodeWithRelations = (node: RawWatchOrderMediaNode) => {
    nodesWithRelations.set(node.id, node);
    allKnownNodes.set(node.id, node);
    for (const { target } of getValidAnimeEdges(node, aniToMalMap)) {
      if (!allKnownNodes.has(target.id)) {
        allKnownNodes.set(target.id, target);
      }
    }
  };

  registerNodeWithRelations(anchorNode);

  const anchorEdges = getValidAnimeEdges(anchorNode, aniToMalMap);
  const hasDirectSpine = anchorEdges.some(
    (e) => e.relationType === 'PREQUEL' || e.relationType === 'SEQUEL'
  );
  const parentEdge = !hasDirectSpine
    ? anchorEdges.find((e) => e.relationType === 'PARENT')
    : undefined;

  let spineRootAniId = anchorAniId;
  let attachedViaParentTitle: string | null = null;

  if (parentEdge) {
    spineRootAniId = parentEdge.target.id;
    attachedViaParentTitle = formatTitle(parentEdge.target);
    const parentBatch = await fetchMediaBatchWithRelations([spineRootAniId], queryAniList);
    const parentFull = parentBatch.get(spineRootAniId);
    if (parentFull) {
      registerNodeWithRelations(parentFull);
    }
  }

  const backwardIds = new Set<number>([spineRootAniId]);
  const forwardIds = new Set<number>([spineRootAniId]);
  const alternativePairs = new Set<string>();
  const forkAlternativeNodes = new Map<
    number,
    { node: RawWatchOrderMediaNode; malId: number; fromTitle: string }
  >();

  const recordAlternativesFrom = (node: RawWatchOrderMediaNode) => {
    for (const { relationType, target } of getValidAnimeEdges(node, aniToMalMap)) {
      if (relationType === 'ALTERNATIVE') {
        alternativePairs.add(edgeKey(node.id, target.id));
      }
    }
  };
  for (const n of nodesWithRelations.values()) recordAlternativesFrom(n);

  let backwardFrontier: number[] = [spineRootAniId];
  let forwardFrontier: number[] = [spineRootAniId];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const missingIds = new Set<number>();

    for (const id of [...backwardFrontier, ...forwardFrontier]) {
      if (!nodesWithRelations.has(id)) missingIds.add(id);
    }

    if (missingIds.size > 0) {
      const fetched = await fetchMediaBatchWithRelations([...missingIds], queryAniList);
      for (const node of fetched.values()) {
        registerNodeWithRelations(node);
        recordAlternativesFrom(node);
      }
    }

    const nextBackward: number[] = [];
    for (const id of backwardFrontier) {
      const node = nodesWithRelations.get(id);
      if (!node) continue;
      for (const { relationType, target } of getValidAnimeEdges(node, aniToMalMap)) {
        if (relationType === 'PREQUEL') {
          if (!backwardIds.has(target.id) && backwardIds.size + forwardIds.size < MAX_SPINE_NODES) {
            backwardIds.add(target.id);
            nextBackward.push(target.id);
          }
        }
      }
    }

    const nextForward: number[] = [];
    for (const id of forwardFrontier) {
      const node = nodesWithRelations.get(id);
      if (!node) continue;
      const sequelTargets = getValidAnimeEdges(node, aniToMalMap)
        .filter((e) => e.relationType === 'SEQUEL');

      if (sequelTargets.length === 0) continue;

      const isMultiRouteFork = sequelTargets.length >= 3;

      if (isMultiRouteFork) {
        for (const { target, targetMalId } of sequelTargets) {
          if (!forkAlternativeNodes.has(target.id)) {
            forkAlternativeNodes.set(target.id, {
              node: target,
              malId: targetMalId,
              fromTitle: formatTitle(node),
            });
          }
        }
        continue;
      }

      for (const { target } of sequelTargets) {
        if (!forwardIds.has(target.id) && backwardIds.size + forwardIds.size < MAX_SPINE_NODES) {
          forwardIds.add(target.id);
          nextForward.push(target.id);
        }
      }
    }

    backwardFrontier = nextBackward;
    forwardFrontier = nextForward;
    if (backwardFrontier.length === 0 && forwardFrontier.length === 0) break;
  }

  const spineIdSet = new Set<number>([...backwardIds, ...forwardIds]);
  const missingSpineIds = [...spineIdSet].filter((id) => !nodesWithRelations.has(id));
  if (missingSpineIds.length > 0) {
    const fetched = await fetchMediaBatchWithRelations(missingSpineIds, queryAniList);
    for (const node of fetched.values()) {
      registerNodeWithRelations(node);
      recordAlternativesFrom(node);
    }
  }

  const adjacency = new Map<number, Set<number>>();
  const inDegree = new Map<number, number>();
  for (const id of spineIdSet) {
    adjacency.set(id, new Set<number>());
    inDegree.set(id, 0);
  }

  const addDirectedEdge = (from: number, to: number) => {
    if (from === to) return;
    if (!spineIdSet.has(from) || !spineIdSet.has(to)) return;
    const neighbors = adjacency.get(from);
    if (!neighbors || neighbors.has(to)) return;
    neighbors.add(to);
    inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
  };

  for (const id of spineIdSet) {
    const node = nodesWithRelations.get(id);
    if (!node) continue;
    for (const { relationType, target } of getValidAnimeEdges(node, aniToMalMap)) {
      if (!spineIdSet.has(target.id)) continue;
      if (relationType === 'SEQUEL') {
        addDirectedEdge(id, target.id);
      } else if (relationType === 'PREQUEL') {
        addDirectedEdge(target.id, id);
      }
    }
  }

  const spineNodes = [...spineIdSet]
    .map((id) => allKnownNodes.get(id))
    .filter((n): n is RawWatchOrderMediaNode => Boolean(n));

  const releaseSorted = [...spineNodes].sort(compareByStartDate);

  const remaining = new Set<number>(spineIdSet);
  const workingInDegree = new Map<number, number>(inDegree);
  const chronoSorted: RawWatchOrderMediaNode[] = [];

  while (remaining.size > 0) {
    const zeroNodes = [...remaining]
      .filter((id) => (workingInDegree.get(id) ?? 0) === 0)
      .map((id) => allKnownNodes.get(id)!)
      .sort(compareByStartDate);

    let chosen: RawWatchOrderMediaNode;
    if (zeroNodes.length > 0) {
      chosen = zeroNodes[0];
    } else {
      const fallback = [...remaining]
        .map((id) => ({
          node: allKnownNodes.get(id)!,
          deg: workingInDegree.get(id) ?? 0,
        }))
        .sort((a, b) => (a.deg !== b.deg ? a.deg - b.deg : compareByStartDate(a.node, b.node)));
      chosen = fallback[0].node;
    }

    chronoSorted.push(chosen);
    remaining.delete(chosen.id);

    for (const nextId of adjacency.get(chosen.id) ?? []) {
      if (remaining.has(nextId)) {
        workingInDegree.set(nextId, Math.max(0, (workingInDegree.get(nextId) ?? 1) - 1));
      }
    }
  }

  const releaseOrder = buildStepsList(
    releaseSorted,
    anchorAniId,
    backwardIds,
    forwardIds,
    alternativePairs,
    aniToMalMap
  );
  const chronologicalOrder = buildStepsList(
    chronoSorted,
    anchorAniId,
    backwardIds,
    forwardIds,
    alternativePairs,
    aniToMalMap
  );

  const ordersDiffer =
    releaseOrder.map((s) => s.id).join(',') !== chronologicalOrder.map((s) => s.id).join(',');

  const companionsMap = new Map<number, WatchOrderCompanionItem>();
  const alternativesMap = new Map<number, WatchOrderCompanionItem>();
  const summariesMap = new Map<number, WatchOrderCompanionItem>();

  const inspectionOrder: RawWatchOrderMediaNode[] = [
    anchorNode,
    ...releaseSorted.filter((n) => n.id !== anchorNode.id),
  ];

  for (const sourceNode of inspectionOrder) {
    const fullSource = nodesWithRelations.get(sourceNode.id) ?? sourceNode;
    const sourceTitle = formatTitle(fullSource);

    for (const { relationType, target, targetMalId } of getValidAnimeEdges(
      fullSource,
      aniToMalMap
    )) {
      if (spineIdSet.has(target.id)) continue;

      const makeItem = (
        relLabel: WatchOrderCompanionItem['relationType']
      ): WatchOrderCompanionItem => ({
        id: targetMalId,
        anilistId: target.id,
        malId: targetMalId,
        title: formatTitle(target),
        romajiTitle: target.title.romaji || formatTitle(target),
        format: target.format ?? 'ANIME',
        status: target.status ?? 'UNKNOWN',
        episodes: target.episodes ?? null,
        duration: target.duration ?? null,
        seasonYear: target.seasonYear ?? target.startDate?.year ?? null,
        averageScore: target.averageScore ?? null,
        coverImage: target.coverImage?.large ?? null,
        relationType: relLabel,
        relatedToTitle: sourceTitle,
        isCurrent: targetMalId === anchorMalId,
      });

      if (relationType === 'SIDE_STORY' || relationType === 'SPIN_OFF' || relationType === 'PARENT') {
        if (!companionsMap.has(targetMalId)) {
          companionsMap.set(
            targetMalId,
            makeItem(relationType.replace(/_/g, ' ') as WatchOrderCompanionItem['relationType'])
          );
        }
      } else if (relationType === 'ALTERNATIVE') {
        if (!alternativesMap.has(targetMalId)) {
          alternativesMap.set(targetMalId, makeItem('ALTERNATIVE'));
        }
      } else if (relationType === 'SUMMARY') {
        if (!summariesMap.has(targetMalId)) {
          summariesMap.set(targetMalId, makeItem('SUMMARY'));
        }
      }
    }
  }

  for (const [aniId, { node, malId, fromTitle }] of forkAlternativeNodes.entries()) {
    if (!spineIdSet.has(aniId) && !alternativesMap.has(malId)) {
      alternativesMap.set(malId, {
        id: malId,
        anilistId: node.id,
        malId,
        title: formatTitle(node),
        romajiTitle: node.title.romaji || formatTitle(node),
        format: node.format ?? 'ANIME',
        status: node.status ?? 'UNKNOWN',
        episodes: node.episodes ?? null,
        duration: node.duration ?? null,
        seasonYear: node.seasonYear ?? node.startDate?.year ?? null,
        averageScore: node.averageScore ?? null,
        coverImage: node.coverImage?.large ?? null,
        relationType: 'ALTERNATIVE',
        relatedToTitle: fromTitle,
        isCurrent: malId === anchorMalId,
      });
    }
  }

  const sortCompanionByDate = (a: WatchOrderCompanionItem, b: WatchOrderCompanionItem) => {
    const ya = a.seasonYear ?? 9999;
    const yb = b.seasonYear ?? 9999;
    if (ya !== yb) return ya - yb;
    return a.id - b.id;
  };

  const companions = [...companionsMap.values()].sort(sortCompanionByDate);
  const alternatives = [...alternativesMap.values()].sort(sortCompanionByDate);
  const summaries = [...summariesMap.values()].sort(sortCompanionByDate);

  const firstEntry = releaseOrder[0];
  const franchiseTitle = firstEntry ? firstEntry.title : formatTitle(anchorNode);

  return {
    animeId: anchorMalId,
    anchorMalId,
    anchorAnilistId: anchorAniId,
    franchiseTitle,
    isStandalone: releaseOrder.length <= 1 && !attachedViaParentTitle,
    ordersDiffer,
    defaultOrder: 'release',
    attachedViaParentTitle,
    releaseOrder,
    chronologicalOrder,
    movies: companions.filter((i) => i.format === 'MOVIE'),
    ovas: companions.filter((i) => i.format === 'OVA'),
    onas: companions.filter((i) => i.format === 'ONA'),
    specials: companions.filter((i) => i.format === 'SPECIAL' || i.format === 'TV_SPECIAL'),
    sideStories: companions,
    alternatives,
    summaries,
    companions,
  };
}
