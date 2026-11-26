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

function getValidAnimeEdges(node: RawWatchOrderMediaNode): Array<{
  relationType: string;
  target: RawWatchOrderMediaNode;
}> {
  const out: Array<{ relationType: string; target: RawWatchOrderMediaNode }> = [];
  for (const edge of node.relations?.edges ?? []) {
    if (!edge.node) continue;
    if (edge.node.type !== 'ANIME' || edge.node.isAdult) continue;
    out.push({ relationType: edge.relationType, target: edge.node });
  }
  return out;
}

async function fetchMediaBatchWithRelations(
  ids: number[],
  queryAniList: AniListQueryFn
): Promise<Map<number, RawWatchOrderMediaNode>> {
  const result = new Map<number, RawWatchOrderMediaNode>();
  if (ids.length === 0) return result;

  const CHUNK_SIZE = 10;
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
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
  anchorId: number,
  backwardIds: Set<number>,
  forwardIds: Set<number>,
  alternativePairs: Set<string>
): WatchOrderStep[] {
  const steps: WatchOrderStep[] = [];
  let currentStep = 0;

  for (let i = 0; i < orderedNodes.length; i++) {
    const node = orderedNodes[i];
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
    if (node.id === anchorId) {
      relationToCurrent = 'Current Entry';
    } else if (sharesAltWithPrev || sharesAltWithNext) {
      relationToCurrent = 'Parallel Format';
    } else if (backwardIds.has(node.id)) {
      relationToCurrent = currentStep === 1 ? 'Start Here' : 'Prequel';
    } else if (forwardIds.has(node.id)) {
      relationToCurrent = node.status === 'NOT_YET_RELEASED' ? 'Upcoming Sequel' : 'Sequel';
    }

    steps.push({
      id: node.id,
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
      siteUrl: node.siteUrl,
      isCurrent: node.id === anchorId,
      isUpcoming: node.status === 'NOT_YET_RELEASED',
      relationToCurrent,
    });
  }

  return steps;
}

export async function resolveWatchOrder(
  anchorId: number,
  queryAniList: AniListQueryFn
): Promise<WatchOrderResponse> {
  const MAX_SPINE_NODES = 40;
  const MAX_ROUNDS = 5;

  const nodesWithRelations = new Map<number, RawWatchOrderMediaNode>();
  const allKnownNodes = new Map<number, RawWatchOrderMediaNode>();

  const initialMap = await fetchMediaBatchWithRelations([anchorId], queryAniList);
  const anchorNode = initialMap.get(anchorId);
  if (!anchorNode) {
    throw new Error('Anime series not found');
  }

  const registerNodeWithRelations = (node: RawWatchOrderMediaNode) => {
    nodesWithRelations.set(node.id, node);
    allKnownNodes.set(node.id, node);
    for (const { target } of getValidAnimeEdges(node)) {
      if (!allKnownNodes.has(target.id)) {
        allKnownNodes.set(target.id, target);
      }
    }
  };

  registerNodeWithRelations(anchorNode);

  // Check if anchor is a companion/side entry with no direct PREQUEL/SEQUEL,
  // and if so, anchor the spine walk at its PARENT series so users still see the full franchise order.
  const anchorEdges = getValidAnimeEdges(anchorNode);
  const hasDirectSpine = anchorEdges.some(
    (e) => e.relationType === 'PREQUEL' || e.relationType === 'SEQUEL'
  );
  const parentEdge = !hasDirectSpine
    ? anchorEdges.find((e) => e.relationType === 'PARENT')
    : undefined;

  let spineRootId = anchorId;
  let attachedViaParentTitle: string | null = null;

  if (parentEdge) {
    spineRootId = parentEdge.target.id;
    attachedViaParentTitle = formatTitle(parentEdge.target);
    const parentBatch = await fetchMediaBatchWithRelations([spineRootId], queryAniList);
    const parentFull = parentBatch.get(spineRootId);
    if (parentFull) {
      registerNodeWithRelations(parentFull);
    }
  }

  const backwardIds = new Set<number>([spineRootId]);
  const forwardIds = new Set<number>([spineRootId]);
  const alternativePairs = new Set<string>();
  const forkAlternativeNodes = new Map<number, { node: RawWatchOrderMediaNode; fromTitle: string }>();

  // Record known ALTERNATIVE pairs from any loaded node
  const recordAlternativesFrom = (node: RawWatchOrderMediaNode) => {
    for (const { relationType, target } of getValidAnimeEdges(node)) {
      if (relationType === 'ALTERNATIVE') {
        alternativePairs.add(edgeKey(node.id, target.id));
      }
    }
  };
  for (const n of nodesWithRelations.values()) recordAlternativesFrom(n);

  // Iterative BFS: walk PREQUEL backwards from spineRootId and SEQUEL forwards from spineRootId
  let backwardFrontier: number[] = [spineRootId];
  let forwardFrontier: number[] = [spineRootId];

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
      for (const { relationType, target } of getValidAnimeEdges(node)) {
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
      const sequelTargets = getValidAnimeEdges(node)
        .filter((e) => e.relationType === 'SEQUEL')
        .map((e) => e.target);

      if (sequelTargets.length === 0) continue;

      // Guard against branching visual-novel/franchise forks (e.g. Fate/Zero S2 -> 4 Fate/stay night routes)
      // while preserving 2-way parallel format adaptations (e.g. Mugen Train Movie + TV Recut).
      let isMultiRouteFork = false;
      if (sequelTargets.length >= 3) {
        // Check if at least two sequel targets are distinct formats/routes
        isMultiRouteFork = true;
      }

      if (isMultiRouteFork) {
        for (const target of sequelTargets) {
          if (!forkAlternativeNodes.has(target.id)) {
            forkAlternativeNodes.set(target.id, { node: target, fromTitle: formatTitle(node) });
          }
        }
        continue;
      }

      for (const target of sequelTargets) {
        if (!forwardIds.has(target.id) && backwardIds.size + forwardIds.size < MAX_SPINE_NODES) {
          forwardIds.add(target.id);
          nextForward.push(target.id);
        }
      }
    }

    // Fetch any newly discovered frontier nodes' relations on the next round
    backwardFrontier = nextBackward;
    forwardFrontier = nextForward;
    if (backwardFrontier.length === 0 && forwardFrontier.length === 0) break;
  }

  // Ensure every spine node has its relations loaded so we can inspect edges & alternatives accurately
  const spineIdSet = new Set<number>([...backwardIds, ...forwardIds]);
  const missingSpineIds = [...spineIdSet].filter((id) => !nodesWithRelations.has(id));
  if (missingSpineIds.length > 0) {
    const fetched = await fetchMediaBatchWithRelations(missingSpineIds, queryAniList);
    for (const node of fetched.values()) {
      registerNodeWithRelations(node);
      recordAlternativesFrom(node);
    }
  }

  // Build directed graph over spineIdSet: edge u -> v means u precedes v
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
    for (const { relationType, target } of getValidAnimeEdges(node)) {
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

  // 1. Release Order (Broadcast / Theatrical Premiere Date ascending)
  const releaseSorted = [...spineNodes].sort(compareByStartDate);

  // 2. Story / Chronological Order (Topological sort respecting PREQUEL -> SEQUEL, tie-broken by startDate)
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
      // Deterministic cycle breaker: lowest in-degree, then earliest startDate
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
    anchorId,
    backwardIds,
    forwardIds,
    alternativePairs
  );
  const chronologicalOrder = buildStepsList(
    chronoSorted,
    anchorId,
    backwardIds,
    forwardIds,
    alternativePairs
  );

  const ordersDiffer =
    releaseOrder.map((s) => s.id).join(',') !== chronologicalOrder.map((s) => s.id).join(',');

  // Collect Companions (SIDE_STORY, SPIN_OFF, PARENT), Alternatives (ALTERNATIVE), and Summaries (SUMMARY)
  const companionsMap = new Map<number, WatchOrderCompanionItem>();
  const alternativesMap = new Map<number, WatchOrderCompanionItem>();
  const summariesMap = new Map<number, WatchOrderCompanionItem>();

  // Prioritize anchorNode first so relatedToTitle is as direct as possible
  const inspectionOrder: RawWatchOrderMediaNode[] = [
    anchorNode,
    ...releaseSorted.filter((n) => n.id !== anchorNode.id),
  ];

  for (const sourceNode of inspectionOrder) {
    const fullSource = nodesWithRelations.get(sourceNode.id) ?? sourceNode;
    const sourceTitle = formatTitle(fullSource);

    for (const { relationType, target } of getValidAnimeEdges(fullSource)) {
      if (spineIdSet.has(target.id)) continue;

      const makeItem = (
        relLabel: WatchOrderCompanionItem['relationType']
      ): WatchOrderCompanionItem => ({
        id: target.id,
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
        isCurrent: target.id === anchorId,
      });

      if (relationType === 'SIDE_STORY' || relationType === 'SPIN_OFF' || relationType === 'PARENT') {
        if (!companionsMap.has(target.id)) {
          companionsMap.set(target.id, makeItem(relationType.replace(/_/g, ' ') as WatchOrderCompanionItem['relationType']));
        }
      } else if (relationType === 'ALTERNATIVE') {
        if (!alternativesMap.has(target.id)) {
          alternativesMap.set(target.id, makeItem('ALTERNATIVE'));
        }
      } else if (relationType === 'SUMMARY') {
        if (!summariesMap.has(target.id)) {
          summariesMap.set(target.id, makeItem('SUMMARY'));
        }
      }
    }
  }

  for (const [id, { node, fromTitle }] of forkAlternativeNodes.entries()) {
    if (!spineIdSet.has(id) && !alternativesMap.has(id)) {
      alternativesMap.set(id, {
        id: node.id,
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
        isCurrent: node.id === anchorId,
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
    animeId: anchorId,
    franchiseTitle,
    isStandalone: releaseOrder.length <= 1 && !attachedViaParentTitle,
    ordersDiffer,
    defaultOrder: 'release',
    attachedViaParentTitle,
    releaseOrder,
    chronologicalOrder,
    companions,
    alternatives,
    summaries,
  };
}
