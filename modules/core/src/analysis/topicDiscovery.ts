import { excludedCategory } from './editorialExclusions';
import type { Topic } from '@prisma/client';
import type { LLMProvider, TopicDiscoveryResult } from '../llm/provider';
import type { DiscoveredTopic } from '../llm/types';

export interface TopicDiscoveryConfig {
  maxTopics?: number;
  confidenceThreshold?: number;
  tokenOverlapThreshold?: number;
  fuzzyThreshold?: number;
}

const TOPIC_ALIASES: Record<string, string[]> = {
  'israel gaza war': ['gaza war', 'israel gaza', 'gaza conflict', 'gaza'],
  'russia ukraine war': ['ukraine war', 'russia ukraine', 'ukraine conflict'],
  'us election': ['u.s. election', 'american election', 'presidential election'],
};

export async function discoverTopics(
  articles: Array<{ id: string; title: string; textContent: string; excerpt?: string | null }>,
  existingTopics: Topic[],
  llmProvider: LLMProvider,
  config: TopicDiscoveryConfig = {}
): Promise<DiscoveredTopic[]> {
  const { maxTopics = 10, confidenceThreshold = 0.6 } = config;

  const eligible = articles.filter(({ title }) => !excludedCategory(title));
  if (!eligible.length) return [];

  const titles = new Map(eligible.map(({ id, title }) => [id, title.trim().toLowerCase()]));
  const rejected = existingTopics.filter((topic) => topic.moderationStatus === 'rejected');
  const catalog = existingTopics.filter((t) => t.moderationStatus !== 'rejected' && !topicExclusion(t, rejected))
    .sort((a, b) => a.moderationStatus.localeCompare(b.moderationStatus) || a.name.localeCompare(b.name));
  const targets = new Map(catalog.map((topic) => [topic.name, topic]));
  const aliases = new Map<string, Topic>();
  for (const topic of catalog) {
    if (!Array.isArray(topic.discoveredFromArticles)) continue;
    for (const record of topic.discoveredFromArticles) {
      if (!record || typeof record !== 'object' || Array.isArray(record)
        || record.type !== 'convergence' || !Array.isArray(record.sourceTopics)) continue;
      for (const source of record.sourceTopics) {
        if (source && typeof source === 'object' && !Array.isArray(source) && typeof source.name === 'string') {
          aliases.set(normalizeTopicName(source.name), topic);
        }
      }
    }
  }
  const result: TopicDiscoveryResult = await llmProvider.discoverTopicsFromArticles(eligible, Array.from(targets.keys()));
  const assigned = new Map<string, DiscoveredTopic>();
  const proposals: DiscoveredTopic[] = [];
  for (const candidate of result.topics ?? []) {
    if (!candidate.name?.trim() || !(candidate.confidence >= confidenceThreshold)
      || topicExclusion(candidate, rejected)) continue;
    const articleIds = Array.from(new Set(candidate.articleIds.filter((id) => titles.has(id))));
    if (!articleIds.length) continue;
    const explicit = candidate.catalogName != null;
    const target = explicit ? targets.get(candidate.catalogName!)
      : targets.get(candidate.name) ?? aliases.get(normalizeTopicName(candidate.name)) ?? matchDiscoveredTopic(candidate, catalog, {
        tokenOverlapThreshold: config.tokenOverlapThreshold ?? 0.7,
        fuzzyThreshold: config.fuzzyThreshold ?? 0.88,
      })?.topic;
    if (explicit && !target) continue;
    const prior = target ? assigned.get(target.id) : matchDiscoveredTopic(candidate, proposals, {
      tokenOverlapThreshold: 0.7, fuzzyThreshold: 0.88,
    })?.topic;
    if (prior) {
      prior.articleIds = Array.from(new Set([...prior.articleIds, ...articleIds]));
      prior.confidence = Math.max(prior.confidence, candidate.confidence);
    } else if (target) {
      assigned.set(target.id, { ...candidate, name: target.name, matchedTopicId: target.id, articleIds });
    } else if (candidate.recurring === true) {
      proposals.push({ ...candidate, matchedTopicId: undefined, articleIds });
    }
  }
  // Existing assignments do not consume the new-topic allowance.
  const supported = proposals.filter((p) => new Set(p.articleIds.map((id) => titles.get(id))).size >= 2);
  return [...Array.from(assigned.values()), ...supported.slice(0, maxTopics)];
}

export function deduplicateTopics(
  discovered: DiscoveredTopic[],
  existing: Topic[],
  config: TopicDiscoveryConfig = {}
): DiscoveredTopic[] {
  const { tokenOverlapThreshold = 0.7, fuzzyThreshold = 0.88 } = config;

  const dedupedByName = new Map<string, DiscoveredTopic>();
  for (const topic of discovered) {
    const normalized = normalizeTopicName(topic.name);
    const existingBest = dedupedByName.get(normalized);
    if (!existingBest || topic.confidence > existingBest.confidence) {
      dedupedByName.set(normalized, topic);
    }
  }

  const results: DiscoveredTopic[] = [];
  const dedupedTopics = Array.from(dedupedByName.values());
  for (const topic of dedupedTopics) {
    const match = matchDiscoveredTopic(topic, existing, {
      tokenOverlapThreshold,
      fuzzyThreshold,
    });
    if (match) {
      results.push({
        ...topic,
        matchedTopicId: match.topic.id,
        matchConfidence: match.confidence,
        matchReason: match.reason,
      });
    } else {
      results.push({
        ...topic,
        matchReason: 'none',
      });
    }
  }

  return results;
}

export function topicExclusion(
  topic: { name: string; description?: string | null },
  rejected: Array<Pick<Topic, 'name'>>,
) {
  return excludedCategory(topic.name) || excludedCategory(topic.description ?? '')
    || (matchDiscoveredTopic(topic, rejected, { tokenOverlapThreshold: 0.7, fuzzyThreshold: 0.88 })
      ? 'previously rejected' : null);
}

function matchDiscoveredTopic<T extends Pick<Topic, 'name'>>(
  topic: { name: string },
  existing: T[],
  config: { tokenOverlapThreshold: number; fuzzyThreshold: number }
): { topic: T; confidence: number; reason: 'exact' | 'alias' | 'token_overlap' | 'fuzzy' } | null {
  const normalized = normalizeTopicName(topic.name);
  if (!normalized) return null;

  let best: { topic: T; confidence: number; reason: 'exact' | 'alias' | 'token_overlap' | 'fuzzy' } | null = null;

  for (const candidate of existing) {
    const candidateNormalized = normalizeTopicName(candidate.name);
    if (!candidateNormalized) continue;

    if (candidateNormalized === normalized) {
      return { topic: candidate, confidence: 1, reason: 'exact' };
    }

    if (isAliasMatch(normalized, candidateNormalized)) {
      best = { topic: candidate, confidence: 0.95, reason: 'alias' };
      continue;
    }

    const overlap = tokenOverlapScore(normalized, candidateNormalized);
    if (overlap >= config.tokenOverlapThreshold) {
      if (!best || overlap > best.confidence) {
        best = { topic: candidate, confidence: overlap, reason: 'token_overlap' };
      }
      continue;
    }

    const similarity = jaroWinkler(normalized, candidateNormalized);
    if (similarity >= config.fuzzyThreshold) {
      if (!best || similarity > best.confidence) {
        best = { topic: candidate, confidence: similarity, reason: 'fuzzy' };
      }
    }
  }

  return best;
}

function normalizeTopicName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\u2019']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !STOPWORDS.has(word))
    .join(' ')
    .trim();
}

const STOPWORDS = new Set([
  'the',
  'and',
  'or',
  'of',
  'for',
  'with',
  'from',
  'on',
  'in',
  'to',
  'a',
  'an',
]);

function isAliasMatch(normalized: string, candidate: string): boolean {
  const normalizedAliases = TOPIC_ALIASES[candidate] || [];
  if (normalizedAliases.map(normalizeTopicName).includes(normalized)) {
    return true;
  }
  const reverseAliases = TOPIC_ALIASES[normalized] || [];
  return reverseAliases.map(normalizeTopicName).includes(candidate);
}

function tokenOverlapScore(a: string, b: string): number {
  const tokensA = new Set(a.split(/\s+/).filter(Boolean));
  const tokensB = new Set(b.split(/\s+/).filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  const tokensAList = Array.from(tokensA);
  const tokensBList = Array.from(tokensB);
  const intersection = new Set(tokensAList.filter((t) => tokensB.has(t)));
  const union = new Set([...tokensAList, ...tokensBList]);
  return intersection.size / union.size;
}

function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  const maxDistance = Math.floor(Math.max(a.length, b.length) / 2) - 1;
  const matchesA = new Array(a.length).fill(false);
  const matchesB = new Array(b.length).fill(false);

  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - maxDistance);
    const end = Math.min(i + maxDistance + 1, b.length);
    for (let j = start; j < end; j++) {
      if (matchesB[j]) continue;
      if (a[i] !== b[j]) continue;
      matchesA[i] = true;
      matchesB[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!matchesA[i]) continue;
    while (!matchesB[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const m = matches;
  const jaro =
    (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;

  const prefixLength = Math.min(4, commonPrefixLength(a, b));
  const scalingFactor = 0.1;
  return jaro + prefixLength * scalingFactor * (1 - jaro);
}

function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(4, a.length, b.length);
  let count = 0;
  for (let i = 0; i < limit; i++) {
    if (a[i] === b[i]) count++;
    else break;
  }
  return count;
}



