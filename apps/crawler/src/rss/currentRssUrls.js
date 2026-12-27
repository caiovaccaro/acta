import { AsyncLocalStorage } from 'node:async_hooks';

// Scope the pipeline's insert-only policy to this refresh. Standalone crawls
// still use the normal retry-aware repository.
export const currentRssBatch = new AsyncLocalStorage();

export async function insertFreshCrawls(db, candidates, normalizeUrl) {
    const byUrl = new Map();
    for (const { url, outletId } of candidates) {
        if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol)) {
            continue;
        }
        const normalized = normalizeUrl(url);
        if (!byUrl.has(normalized)) {
            byUrl.set(normalized, { url: normalized, outletId, status: 'pending' });
        }
    }
    if (!byUrl.size) return [];
    const articles = await db.article.findMany({
        where: { url: { in: [...byUrl.keys()] } },
        select: { url: true },
    });
    for (const article of articles) byUrl.delete(article.url);
    if (!byUrl.size) return [];

    // A duplicate URL, including a failed or pending request, belongs to
    // another batch. Never mutate it or claim it in this run.
    const inserted = await db.crawlRequest.createManyAndReturn({
        data: [...byUrl.values()],
        skipDuplicates: true,
        select: { id: true },
    });
    return inserted.map(({ id }) => id);
}
