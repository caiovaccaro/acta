import { tavilyCoverageNotice } from '../../modules/core/src/tavily/coverage';
import { brandedEditorialMail } from './brandedEditorialMail';
import { buildEditorialReceipt } from './editorialReceipt';
import { topicExclusion } from '../../modules/core/src/analysis/topicDiscovery';
import type { PrismaClient } from '@prisma/client';
import { resolveNotificationConfig, sendResendEmail } from '../../modules/core/src/notifications/resend';
import { pendingBatches } from './editorialCycle';

import { weekKey } from '../../modules/core/src/operations/editorialWeek';
export { weekKey };

export async function deliverEditorialMail(db: PrismaClient, env: NodeJS.ProcessEnv, now = new Date(),
  fetchImpl: typeof fetch = fetch, receiptRunId?: string, completionVerified = false, exclusions: string[] = [], followupOnly = false) {
  const config = resolveNotificationConfig(env);
  if (config.disabled) return;
  if (config.missing || !env.ACTA_PUBLIC_URL || !env.ACTA_ADMIN_URL) throw new Error('Editorial mail configuration missing');
  const base = new URL(config.publicUrl);
  const send = async (key: string, topicIds: string[], subject: string, body: string) => {
    // Persist the exact payload before attempting delivery. An ambiguous
    // timeout must reuse the same body and provider key on the next slice.
    await db.editorialMail.createMany({
      data: [{ key, subject, body, topicIds, createdAt: now }], skipDuplicates: true,
    });
    const row = await db.editorialMail.findUniqueOrThrow({ where: { key } });
    if (row.acceptedAt) return;
    if (now.getTime() - row.createdAt.getTime() >= 23 * 3600_000) {
      throw new Error('Ambiguous mail delivery needs reconciliation before replay');
    }
    const lock = await db.editorialMail.updateMany({
      where: { key, acceptedAt: null, OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(+now - 120_000) } }] },
      data: { claimedAt: now },
    });
    if (!lock.count) return;
    const result = await sendResendEmail({
      kind: key.startsWith('weekly/') ? 'moderation_digest' : 'success', subject: row.subject, text: row.body,
    }, { ...config, fetchImpl, idempotencyKey: key, html: brandedEditorialMail(row.subject, row.body) });
    if (!result.ok || !result.providerMessageId) throw new Error('Editorial mail not confirmed');
    await db.editorialMail.update({ where: { key }, data: { acceptedAt: now, providerMessageId: result.providerMessageId } });
  };

  const batches = await pendingBatches(db, now);
  const week = weekKey(now);
  // A verified release can replace the earlier progress-only email once.
  const digestKey = completionVerified ? week + '/complete' : week;
  const needsDigest = !(await db.editorialMail.findUnique({ where: { key: digestKey } }))?.acceptedAt;
  if (!followupOnly && (needsDigest || receiptRunId)) {
    const rejected = await db.topic.findMany({ where: { moderationStatus: 'rejected' }, select: { name: true } });
    const pending = await db.topic.findMany({
      where: { moderationStatus: 'pending' }, orderBy: { id: 'asc' },
      include: { topicArticles: { include: { article: { select: { url: true, outletId: true } } } } },
    });
    const weekStart = new Date(week.slice('weekly/'.length));
    const topics = pending.filter((topic) => topic.createdAt >= weekStart && topic.createdAt <= now && !topicExclusion(topic, rejected));
    const weeklyRuns = await db.pipelineRun.findMany({
      where: { status: 'completed', finishedAt: { gte: weekStart, lte: now } },
      select: { id: true }, orderBy: { finishedAt: 'asc' },
    });
    const lines = topics.map((topic) => {
      const articles = topic.topicArticles.map(({ article }) => article);
      const outlets = new Set(articles.map(({ outletId }) => outletId));
      const links = articles.slice(0, 3).map(({ url }) => {
        const link = new URL(url);
        return ['http:', 'https:'].includes(link.protocol) ? link.origin + link.pathname : '';
      });
      return [topic.name, `${articles.length} articles from ${outlets.size} outlets`, ...links].join('\n');
    });
    const tavilyStages = await db.pipelineStageRun.findMany({
      where: { pipelineRunId: { in: weeklyRuns.map(({ id }) => id) }, stage: 'tavily_trends' },
      select: { metrics: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const tavilyNotice = tavilyCoverageNotice(tavilyStages.map(({ metrics }) => metrics));
    const receipts: string[] = [];
    if (exclusions.length) receipts.push(['Sources excluded after retries', ...exclusions].join('\n'));
    let articleSlots = 5;
    for (const run of weeklyRuns) {
      const body = await buildEditorialReceipt(db, run.id, config.publicUrl, config.adminUrl, topics, articleSlots);
      receipts.push(body);
      articleSlots -= Number(body.match(/^Extracted articles \((\d+)\)$/m)?.[1] ?? 0);
    }
    if (receipts.length) receipts.push('See all extracted articles in Admin\n' +
      new URL('/admin/articles?sort=desc', config.adminUrl).href);
    const receipt = receipts.length ? ['Acta production activity for the week of ' + weekStart.toISOString().slice(0, 10), ...(tavilyNotice ? [tavilyNotice] : []), ...receipts].join('\n\n') : undefined;
    if (receipt && receiptRunId && !needsDigest) await send('run-receipt/' + receiptRunId, [], 'Acta production activity this week', receipt);
    if (needsDigest) await send(digestKey, topics.map(({ id }) => id), 'Acta weekly moderation',
      [`${topics.length} topics awaiting review`, ...lines,
        ...batches.map(({ name }) => 'Approved, awaiting verified results: ' + name),
        'Review topics: ' + config.adminUrl, ...(receipt ? [receipt] : [])].join('\n\n'));
  }

  const review = completionVerified || followupOnly ? [] : await db.question.findMany({
    where: { source: 'auto_discovered', isActive: false, validationStatus: 'validated',
      validationResults: { path: ['editorialApproved'], equals: false },
      topicId: { in: batches.map(({ id }) => id) },
      topic: { moderationStatus: 'approved' } },
    select: { id: true, questionText: true, topic: { select: { name: true } } },
    orderBy: { id: 'asc' },
  });
  for (const question of review) {
    if (!await db.question.count({ where: { id: question.id, isActive: false, validationStatus: 'validated',
      validationResults: { path: ['editorialApproved'], equals: false },
      topic: { moderationStatus: 'approved' } } })) continue;
    const link = new URL('/admin/questions', config.adminUrl);
    await send('question-review/' + question.id, [], 'Acta question ready for review',
      [question.topic.name, question.questionText, link.href].join('\n\n'));
  }

  for (const batch of new Set(batches.map(({ editorialBatchId }) => editorialBatchId))) {
    const topics = batches.filter(({ editorialBatchId }) => editorialBatchId === batch);
    const batchQuestions = await db.question.findMany({
      where: { topicId: { in: topics.map(({ id }) => id) }, source: 'auto_discovered' },
      select: { id: true, questionText: true, isActive: true, validationStatus: true, topic: { select: { name: true } } },
      orderBy: { id: 'asc' },
    });
    if (batchQuestions.some((question) => question.validationStatus === 'pending')) continue;
    const waiting = batchQuestions.filter((question) => !question.isActive && question.validationStatus === 'validated');
    if (waiting.length) {
      if (followupOnly) await send('question-batch-review/' + batch, topics.map(({ id }) => id),
        'Acta questions ready for editorial approval', waiting.map((question) => [
          question.topic.name, question.questionText,
          new URL('/admin/questions/' + question.id + '/edit', config.adminUrl).href,
        ].join('\n')).join('\n\n'));
      continue;
    }
    const sections: string[] = [];
    const overdue: string[] = [];
    for (const topic of topics) {
      const questions = await db.question.findMany({
        where: { topicId: topic.id, topic: { moderationStatus: 'approved' }, isActive: true, validationStatus: 'validated' },
        include: { verdicts: { orderBy: { month: 'desc' }, take: 1 } },
      });
      const lines: string[] = [];
      const verifiedQuestionIds = new Set<string>();
      for (const question of questions) {
        const verdict = question.verdicts[0];
        if (!verdict || !question.contextBlurb?.trim() || !Array.isArray(verdict.overviewBullets)
          || !verdict.overviewBullets.length) continue;
        const evidence = await db.articleStance.findMany({
          where: { questionId: question.id, articleAnalysisAttempt: { month: verdict.month },
            article: { topicArticles: { some: { topicId: topic.id } }, textContent: { not: '' } } },
          select: { matchedAt: true, article: { select: { outletId: true, url: true, title: true } } },
        });
        if (!evidence.length || evidence.some(({ matchedAt }) => matchedAt > verdict.calculatedAt)) continue;
        const response = await fetchImpl(new URL('/api/verdicts/' + question.id + '/current', base), {
          signal: AbortSignal.timeout(8000), redirect: 'error',
        });
        if (!response.ok) continue;
        const card = await response.json();
        if (card.id !== verdict.id || card.questionId !== question.id || card.month !== verdict.month.toISOString()
          || card.verdictLabel !== verdict.verdictLabel || card.articleCount !== evidence.length || card.outletCount !== new Set(evidence.map(({ article }) => article.outletId)).size) continue;
        const debateResponse = await fetchImpl(new URL('/api/debate/' + question.id, base), {
          signal: AbortSignal.timeout(8000), redirect: 'error',
        });
        if (!debateResponse.ok) continue;
        const debate = await debateResponse.json();
        if (!debate.overviewBullets?.length) continue;
        verifiedQuestionIds.add(question.id);
        lines.push([question.questionText, verdict.verdictLabel + ' · ' + card.month.slice(0, 7),
          `${card.articleCount} articles from ${card.outletCount} outlets`,
          new URL('/questions/' + question.id, base).href,
          ...verdict.overviewBullets.filter((bullet): bullet is string => typeof bullet === 'string').map((bullet) => '• ' + bullet),
          ...evidence.map(({ article }) => {
            const link = new URL(article.url);
            return article.title + '\n' + link.origin + link.pathname + link.search;
          })].join('\n'));
      }
      if (!lines.length || lines.length !== questions.length) {
        const incomplete = questions.filter(({ id }) => !verifiedQuestionIds.has(id));
        console.warn('Final editorial mail awaiting complete public results', {
          batch, topicId: topic.id, questionIds: incomplete.map(({ id }) => id),
        });
        overdue.push(...incomplete.filter(({ updatedAt }) => now.getTime() - updatedAt.getTime() >= 24 * 3600_000)
          .map(({ id, questionText }) => [questionText, new URL('/admin/questions/' + id + '/edit', config.adminUrl).href].join('\n')));
        continue;
      }
      sections.push([topic.name, ...lines].join('\n\n'));
    }
    if (overdue.length && followupOnly) await send('results-delayed/' + batch + '/' + Math.floor(now.getTime() / (24 * 3600_000)), topics.map(({ id }) => id),
      'Acta publication needs attention', ['These approved questions have been awaiting complete public results for at least 24 hours. The pipeline will continue retrying.', ...overdue].join('\n\n'));
    if (sections.length === topics.length) {
      await send('results/' + batch, topics.map(({ id }) => id), 'Acta final status for approved questions', sections.join('\n\n'));
    }
  }
}
