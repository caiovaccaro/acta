import { AsyncLocalStorage } from 'node:async_hooks';

// Scope the pipeline's insert-only policy to this refresh. Standalone crawls
// still use the normal retry-aware repository.
export const currentRssBatch = new AsyncLocalStorage();

// Check raw input before URL parsing can silently discard controls or rewrite separators.
export function validCrawlUrl(value) {
    if (typeof value !== 'string' || value.length > 8192
        || !/^https?:\/\//i.test(value) || /[\s\u0000-\u001f\u007f\\]|%0[ad]|%00/i.test(value)
        || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password && url.href.length <= 8192;
}

export async function insertFreshCrawls(db, candidates, normalizeUrl) {
    const byUrl = new Map();
    for (const { url, outletId } of candidates) {
        if (!validCrawlUrl(url)) {
            continue;
        }
        const parsed = new URL(url);
        if (/\/(?:sports?|deportes|esportes|futebol|football|soccer|crime|accidents?)(?:\/|$)/i.test(parsed.pathname)) continue;
        if (parsed.hostname === 'dw.com' || parsed.hostname.endsWith('.dw.com')) parsed.searchParams.delete('maca');
        const normalized = normalizeUrl(parsed.href);
        if (validCrawlUrl(normalized) && !byUrl.has(normalized)) {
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
