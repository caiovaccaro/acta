import { CheerioCrawler, Configuration, RequestQueue } from 'crawlee';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    CrawlStatus,
    MAX_RETRY_ATTEMPTS,
    normalizeUrl,
    prisma,
    resetStuckInProgressRequests,
} from '@acta/db';
import { cheerioRouter } from '../crawlers/articleCrawler.js';
import { currentRssUrls, resetCurrentRssUrls } from '../rss/currentRssUrls.js';

Configuration.getGlobalConfig().set('persistStorage', false);
Configuration.getGlobalConfig().set('storageClientOptions', {
    localDataDirectory: join(tmpdir(), `acta-pipeline-crawlee-${process.pid}`),
});

function rssFeedsForOutlet(outlet) {
    const raw = outlet.rssFeeds || [];
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw
        .map((feed) => {
            if (typeof feed === 'string') {
                return { name: null, url: feed };
            }
            if (feed && typeof feed === 'object') {
                return { name: feed.name || null, url: feed.url || feed.link || null };
            }
            return null;
        })
        .filter((feed) => Boolean(feed?.url));
}

async function openIsolatedQueue(prefix) {
    return RequestQueue.open(`${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
}

function outletConfigFromRecord(outlet) {
    return {
        name: outlet.name,
        ideology: outlet.ideology,
        rssFeeds: rssFeedsForOutlet(outlet),
        paywallType: 'None',
        requiresAuth: false,
        contentPolicy: 'full-text',
        rateLimit: { maxRPS: 5, jitterMs: 100 },
    };
}

export async function recoverStuckCrawlRequests(staleRequestThresholdMinutes = 60) {
    return resetStuckInProgressRequests(staleRequestThresholdMinutes);
}

async function pendingCrawlIdsForUrls(urls) {
    const normalized = [];
    for (const url of urls) {
        try {
            normalized.push(normalizeUrl(url));
        } catch {
            // Skip feed links that cannot be normalized.
        }
    }
    if (normalized.length === 0) {
        return [];
    }
    const pending = await prisma.crawlRequest.findMany({
        where: {
            status: CrawlStatus.pending,
            url: { in: [...new Set(normalized)] },
        },
        select: { id: true },
    });
    return pending.map((request) => request.id);
}

export async function refreshDatabaseOutletFeeds() {
    await recoverStuckCrawlRequests();
    resetCurrentRssUrls();
    const outlets = await prisma.outlet.findMany({
        orderBy: { name: 'asc' },
    });
    const requestsBefore = await prisma.crawlRequest.count();
    let feedsProcessed = 0;
    let feedsFailed = 0;

    for (const outlet of outlets) {
        const outletConfig = outletConfigFromRecord(outlet);
        const rssRequests = outletConfig.rssFeeds.map((feed) => ({
            url: feed.url,
            label: 'rss',
            userData: {
                source: outlet.name,
                feedUrl: feed.url,
                feedName: feed.name,
                outletConfig,
            },
        }));
        if (rssRequests.length === 0) {
            continue;
        }
        const rssCrawler = new CheerioCrawler({
            requestQueue: await openIsolatedQueue('rss'),
            requestHandler: cheerioRouter,
            maxRequestsPerCrawl: rssRequests.length,
            additionalMimeTypes: ['application/rss+xml', 'application/atom+xml'],
            maxConcurrency: 5,
            requestHandlerTimeoutSecs: 60,
        });
        try {
            await rssCrawler.run(rssRequests);
            feedsProcessed += rssRequests.length;
        } catch (error) {
            feedsFailed += rssRequests.length;
            console.error(`RSS refresh failed for ${outlet.name}:`, error.message);
        }
    }

    const requestsAfter = await prisma.crawlRequest.count();
    const currentCrawlIds = await pendingCrawlIdsForUrls(currentRssUrls());
    return {
        outlets: outlets.length,
        feedsProcessed,
        feedsFailed,
        discovered: Math.max(0, requestsAfter - requestsBefore),
        currentCrawlIds,
    };
}

export async function extractClaimedCrawlRequests(claimedIds) {
    if (claimedIds.length === 0) {
        return { extracted: 0, failed: 0, unfinished: 0 };
    }

    const claimed = await prisma.crawlRequest.findMany({
        where: { id: { in: claimedIds } },
        include: { outlet: true },
    });
    const articleRequests = claimed.map((request) => ({
        url: request.url,
        label: 'article',
        userData: {
            crawlRequestId: request.id,
            outletId: request.outletId,
            source: request.outlet?.name || 'unknown',
            outletConfig: request.outlet
                ? outletConfigFromRecord(request.outlet)
                : null,
        },
    }));

    const articleCrawler = new CheerioCrawler({
        requestQueue: await openIsolatedQueue('articles'),
        requestHandler: cheerioRouter,
        maxRequestsPerCrawl: articleRequests.length,
        maxConcurrency: Math.min(articleRequests.length, 5),
        requestHandlerTimeoutSecs: 60,
    });

    try {
        await articleCrawler.run(articleRequests);
    } catch (error) {
        console.error('Claimed article extraction completed partially:', error.message);
    }

    const unfinished = await prisma.crawlRequest.findMany({
        where: {
            id: { in: claimedIds },
            status: CrawlStatus.in_progress,
        },
        select: { id: true, attempts: true },
    });
    const exhaustedIds = unfinished
        .filter((request) => request.attempts >= MAX_RETRY_ATTEMPTS)
        .map((request) => request.id);
    const retryIds = unfinished
        .filter((request) => request.attempts < MAX_RETRY_ATTEMPTS)
        .map((request) => request.id);
    if (exhaustedIds.length > 0) {
        await prisma.crawlRequest.updateMany({
            where: { id: { in: exhaustedIds } },
            data: {
                status: CrawlStatus.failed,
                errorMessage: `Extraction failed after ${MAX_RETRY_ATTEMPTS} attempts`,
            },
        });
    }
    if (retryIds.length > 0) {
        await prisma.crawlRequest.updateMany({
            where: { id: { in: retryIds } },
            data: { status: CrawlStatus.pending },
        });
    }

    const grouped = await prisma.crawlRequest.groupBy({
        by: ['status'],
        where: { id: { in: claimedIds } },
        _count: true,
    });
    const countByStatus = Object.fromEntries(
        grouped.map(({ status, _count }) => [status, _count]),
    );
    return {
        extracted: countByStatus[CrawlStatus.done] ?? 0,
        failed: countByStatus[CrawlStatus.failed] ?? 0,
        unfinished: countByStatus[CrawlStatus.pending] ?? 0,
    };
}
