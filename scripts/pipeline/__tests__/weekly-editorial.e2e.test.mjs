import { buildEditorialReceipt } from '../editorialReceipt.ts';
import { editorialDraftConflict, editorialUpdateError } from '../../../apps/web/lib/editorialApproval.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../../../modules/db/src/index.ts';
import { findTopicById, convergeTopics } from '../../../modules/db/src/repositories/topicRepository.ts';
import { loadSoakReport } from '../../../modules/db/src/pipeline/soak.ts';
import { createPipelineRun, findResumablePipelineRun } from '../../../modules/db/src/repositories/pipelineRunRepository.ts';
import { runPipelineSlice } from '../../../modules/db/src/pipeline/runSlice.ts';
import { getCurrentVerdict } from '../../../apps/api/src/services/verdictsService.ts';
import { createProductionStageAdapters } from '../productionAdapters.ts';
import { deliverEditorialMail, weekKey } from '../editorialMail.ts';
import { hasEditorialFollowupWork, pendingBatches } from '../editorialCycle.ts';
import { startFixtureServer } from './fixtureServer.mjs';

test('one digest, approval with empty feeds, verified results and safe retries', {
  skip: process.env.RUN_WEEKLY_EDITORIAL_TEST !== '1',
}, async (t) => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/actaweekly_[0-9]+$/);
  const fixture = await startFixtureServer();
  t.after(async () => { await fixture.close(); await prisma.$disconnect(); });
  const outlet = await prisma.outlet.create({ data: {
    name: 'Weekly fixture', ideology: 'Center', rssFeeds: [{ url: fixture.baseUrl + '/feed.xml' }],
  } });
  const env = {
    ACTA_WEEKLY_EDITORIAL: '1', DATABASE_URL: process.env.DATABASE_URL,
    ACTA_PUBLIC_URL: 'https://example.invalid', ACTA_ADMIN_URL: 'https://example.invalid/admin/topics',
    RESEND_API_KEY: 'fixture', PIPELINE_EMAIL_FROM: 'fixture', PIPELINE_EMAIL_TO: 'fixture',
  };
  const mail = new Map();
  let timeout = true;
  let visible = false;
  const transport = async (url, init) => {
    if (init.method !== 'POST') {
      if (!visible) return new Response('', { status: 404 });
      const [, , endpoint, id] = new URL(url).pathname.split('/');
      if (endpoint === 'debate') {
        const verdict = await prisma.verdict.findFirstOrThrow({ where: { questionId: id }, orderBy: { month: 'desc' } });
        return Response.json({ overviewBullets: verdict.overviewBullets, featuredPerspective: null });
      }
      return Response.json(await getCurrentVerdict(id));
    }
    const key = init.headers['Idempotency-Key'];
    assert.ok(key);
    if (mail.has(key)) assert.equal(mail.get(key), init.body);
    mail.set(key, init.body);
    if (timeout) { timeout = false; throw new Error('lost response after acceptance'); }
    return Response.json({ id: 'accepted-' + key });
  };
  const names = ['Fixture climate policy', 'Renewable energy', 'Water use'];
  const checks = ['Public Clarity', 'Alignment with Real Debate', 'Simplicity Without Bias',
    'Anchoring in Current News', 'Explicit Objective', 'Clear Binary Nature', 'Answerable with Evidence'];
  let paid = 0;
  const existing = await prisma.topic.create({ data: { name: 'Energy policy', moderationStatus: 'approved' } });
  const legacy = await prisma.topic.create({ data: { name: 'Energy sector', discoveredFromArticles: ['legacy-evidence'] } });
  await convergeTopics({ targetTopicId: existing.id, sourceTopicIds: [legacy.id] });
  assert.equal(await findTopicById(legacy.id), null);
  const resolved = await findTopicById(legacy.id, true);
  assert.equal(resolved.id, existing.id);
  assert.ok(resolved.discoveredFromArticles.includes('legacy-evidence'));
  const provider = {
    discoverTopicsFromArticles: async (articles, catalog) => {
      assert.ok(catalog.includes(existing.name));
      return { topics: [
        { name: 'Local utility vote', catalogName: existing.name, confidence: 0.9, articleIds: [articles[0].id] },
        ...names.map((name, i) => ({
          name, recurring: true, confidence: 0.95, description: name,
          articleIds: [articles[i].id, articles[(i + 1) % articles.length].id],
        })),
      ] };
    },
    discoverQuestionsFromArticles: async ({ articles, topic }) => ({ questions: topic.id === existing.id ? [] : [{
      questionText: 'Does fixture climate policy work?', confidence: 0.95, articleIds: [articles[0].id],
    }] }),
    validateQuestion: async () => ({ isValid: true, overallConfidence: 0.9,
      checks: checks.map((name) => ({ name, passed: true, confidence: 0.9 })) }),
    generateQuestionContextBlurb: async () => ({ blurb: 'Fixture context' }),
    generateOverviewBullets: async () => ({ bullets: ['Fixture verdict evidence'] }),
    generateFeaturedPerspective: async ({ articles: [article] }) => ({ quote: {
      articleId: article.id, text: 'This fixture climate policy article has enough static text',
    } }),
    extractQuotes: async () => ({ quotes: [{ text: 'This fixture climate policy article has enough static text' }] }),
    batchClassifyStances: async ({ items }) => {
      paid += items.length;
      return items.map(() => ({ stance: 'ProbablyYes', confidence: 0.92, reasoning: 'fixture' }));
    },
  };
  const run = async (interrupt = false) => {
    const adapters = createProductionStageAdapters({ db: prisma, env, llmProvider: provider });
    adapters.tavily_trends.run = async ({ runId }) => {
      if (await prisma.trendSignal.count()) return { kind: "completed", metrics: { degraded: "quota" } };
      await prisma.trendSignal.create({ data: {
        pipelineRunId: runId, query: 'fixture', title: names[0], domain: '127.0.0.1',
        url: fixture.baseUrl + '/article-0',
      } });
      return { kind: 'completed' };
    };
    if (interrupt) adapters.verdict_recalculation.run = async () => { throw new Error('fixture verdict interruption'); };
    const { summary } = await runPipelineSlice({
      argv: ['--max-runtime-minutes=285', '--trigger=scheduled', '--max-new-articles=4', '--max-analysis-articles=4'],
      db: prisma, env: { ...env, PIPELINE_EMAIL_DISABLED: '1' }, adapters,
    });
    if (interrupt) assert.notEqual(summary.status, 'completed');
    else assert.equal(summary.status, 'completed', summary.errorMessage);
    return Object.fromEntries(summary.stages.map(({ stage, metrics }) => [stage, metrics]));
  };
  const first = await run();
  assert.equal(first.topic_discovery.discovered, 3);
  assert.equal(await prisma.topicArticle.count({ where: { topicId: existing.id } }), 1);
  assert.equal(await prisma.question.count(), 0);
  const hidden = ['Robbery investigation', 'Football championship', 'Fatal bus crash', 'The Gaza War'];
  await prisma.topic.createMany({ data: [
    { name: 'Israel Gaza war', moderationStatus: 'rejected' },
    ...hidden.map((name) => ({ name, moderationStatus: 'pending' })),
  ] });
  const fixtureWeek = weekKey(new Date());
  const fixtureMonday = Date.parse(fixtureWeek.slice('weekly/'.length));
  const fixtureTime = (iso) => new Date(fixtureMonday + Date.parse(iso) - Date.parse('2026-12-21T00:00Z'));
  await prisma.topic.updateMany({
    where: { name: { in: names } }, data: { createdAt: fixtureTime('2026-12-21T09:00Z') },
  });
  await prisma.topic.create({ data: { name: 'Old pending fixture', moderationStatus: 'pending',
    createdAt: fixtureTime('2026-12-14T10:00Z') } });
  const send = (time) => deliverEditorialMail(prisma, env, fixtureTime(time), transport, undefined, true);
  await assert.rejects(send('2026-12-21T10:00Z'), /not confirmed/);
  await Promise.all([send('2026-12-21T10:03Z'), send('2026-12-21T10:03Z')]);
  assert.equal(mail.size, 1);
  const digest = await prisma.editorialMail.findUniqueOrThrow({ where: { key: fixtureWeek + '/complete' } });
  assert.equal(digest.topicIds.length, names.length);
  assert.ok(!digest.body.includes('Old pending fixture'));
  for (const name of hidden) assert.ok(!digest.body.includes(name));
  assert.equal(await prisma.topic.count({ where: { name: { in: hidden }, moderationStatus: 'pending' } }), hidden.length);
  for (const name of names) assert.ok([...mail.values()][0].includes(name));
  await prisma.outlet.update({ where: { id: outlet.id }, data: { rssFeeds: [] } });
  await prisma.topic.update({ where: { name: names[0] }, data: { moderationStatus: 'approved' } });
  await prisma.topic.update({ where: { name: names[1] }, data: { moderationStatus: 'rejected' } });
  const second = await run();
  assert.equal(second.article_extraction.claimed, 0);
  assert.equal(second.question_discovery.discovered, 1);
  assert.equal(second.question_validation.validated, 1);
  assert.equal(second.stance_classification.stored, 0);
  assert.equal(paid, 0);
  const draft = await prisma.question.findFirstOrThrow();
  assert.equal(draft.validationStatus, 'validated');
  assert.equal(draft.isActive, false);
  assert.ok((await pendingBatches(prisma, fixtureTime('2026-12-21T10:00Z')))
    .some(({ id }) => id === draft.topicId));
  assert.equal(await prisma.verdict.count(), 0);
  const manual = await prisma.question.create({ data: {
    topicId: draft.topicId, questionText: 'Manual editorial seed', source: 'seeded',
    isActive: true, validationStatus: 'validated',
  } });
  const untracked = await prisma.question.create({ data: {
    topicId: draft.topicId, questionText: 'Untracked automated question',
    source: 'auto_discovered', isActive: true, validationStatus: 'validated',
    createdAt: new Date('2026-12-28T14:00:00Z'),
  } });
  const staleRun = await createPipelineRun({ trigger: 'scheduled' }, prisma);
  const staleMonth = new Date('2026-11-01T00:00:00Z');
  await prisma.pipelineStageRun.create({ data: {
    pipelineRunId: staleRun.id, stage: 'stance_classification',
    cursor: { affectedQuestionIds: [draft.id, untracked.id], reportingMonth: staleMonth.toISOString() },
  } });
  const staleAdapters = createProductionStageAdapters({ db: prisma, env, llmProvider: {} });
  const staleContext = { runId: staleRun.id, heartbeat: async () => {} };
  assert.equal((await staleAdapters.verdict_recalculation.run(staleContext)).metrics.recalculated, 0);
  const manualEligible = await prisma.question.findUniqueOrThrow({ where: { id: manual.id } });
  assert.equal(manualEligible.isActive && manualEligible.source === 'seeded', true);
  assert.equal(await prisma.verdict.count({ where: { questionId: draft.id } }), 0);
  const staleVerdict = await prisma.verdict.create({ data: {
    questionId: draft.id, month: staleMonth, verdictLabel: 'Unclear', confidence: 0, supportShare: 0.5, variance: 1,
  } });
  assert.equal((await staleAdapters.content_generation.run(staleContext)).metrics.processed, 0);
  assert.equal((await prisma.verdict.findUniqueOrThrow({ where: { id: staleVerdict.id } })).overviewBullets, null);
  await prisma.verdict.delete({ where: { id: staleVerdict.id } });
  await prisma.pipelineRun.delete({ where: { id: staleRun.id } });
  await prisma.question.delete({ where: { id: untracked.id } });
  await prisma.question.delete({ where: { id: manual.id } });
  const sendFollowup = () => deliverEditorialMail(prisma, env, fixtureTime('2026-12-22T11:00Z'), transport, undefined, true, [], true);
  await Promise.all([sendFollowup(), sendFollowup()]);
  const review = await prisma.editorialMail.findFirstOrThrow({ where: {
    key: { startsWith: 'question-batch-review/' }, acceptedAt: { not: null },
  } });
  assert.ok(review.body.includes('/admin/questions/' + draft.id + '/edit'));
  assert.equal(mail.size, 2);
  await assert.rejects(prisma.question.update({ where: { id: draft.id }, data: { isActive: true } }),
    /questions_editorial_activation_check/);
  assert.equal((await prisma.question.findUniqueOrThrow({ where: { id: draft.id } })).isActive, false);
  for (const invalid of [null, 'true', 1]) {
    await assert.rejects(prisma.question.update({
      where: { id: draft.id }, data: { validationResults: { editorialApproved: invalid } },
    }), /questions_editorial_marker_type_check/);
  }
  const activate = () => prisma.question.updateMany({
    where: { id: draft.id, updatedAt: draft.updatedAt, isActive: false, validationStatus: 'validated',
      validationResults: { path: ['editorialApproved'], equals: false } },
    data: { isActive: true, validationResults: { editorialApproved: true } },
  });
  const concurrent = await Promise.all(Array.from({ length: 8 }, activate));
  assert.equal(concurrent.filter(({ count }) => count === 1).length, 1);
  assert.equal(concurrent.reduce((total, { count }) => total + count, 0), 1);
  const activated = await prisma.question.findUniqueOrThrow({ where: { id: draft.id } });
  assert.equal(activated.isActive, true);
  assert.equal(activated.validationResults.editorialApproved, true);
  assert.equal(activated.validationStatus, 'validated');
  assert.equal(activated.topicId, draft.topicId);
  const staleEdit = await prisma.question.updateMany({
    where: { id: draft.id, updatedAt: draft.updatedAt, validationStatus: 'validated' },
    data: { topicId: existing.id, isActive: false, validationStatus: 'pending',
      validationResults: { editorialApproved: false } },
  });
  assert.equal(staleEdit.count, 0);
  assert.equal((await prisma.question.findUniqueOrThrow({ where: { id: draft.id } })).topicId, draft.topicId);
  await assert.rejects(prisma.question.update({
    where: { id: draft.id }, data: { validationResults: { editorialApproved: false } },
  }), /questions_editorial_activation_check/);
  const interrupted = await run(true);
  assert.equal(interrupted.stance_classification.stored, 2);
  const generateOverview = provider.generateOverviewBullets;
  let overviewAttempts = 0;
  provider.generateOverviewBullets = async () => { overviewAttempts++; return { bullets: [] }; };
  const deferred = await run();
  assert.equal(deferred.content_generation.deferred, 1);
  assert.equal(paid, 2);
  await send('2026-12-22T11:30Z');
  assert.equal(mail.size, 2);
  await run();
  await run();
  const limited = await run();
  assert.equal(limited.content_generation.retryLimitReached, 1);
  assert.equal(overviewAttempts, 3);
  await prisma.pipelineStageRun.updateMany({
    where: { stage: 'content_generation' },
    data: { heartbeatAt: new Date(Date.now() - 25 * 3600_000) },
  });
  provider.generateOverviewBullets = generateOverview;
  const recovered = await run();
  assert.equal(recovered.verdict_recalculation.recalculated, 1);
  assert.deepEqual((await prisma.verdict.findFirstOrThrow()).overviewBullets, ['Fixture verdict evidence']);
  assert.match((await prisma.verdict.findFirstOrThrow()).featuredPerspective.articleUrl, /fixture|127\.0\.0\.1/);
  assert.ok(await prisma.evidenceBullet.count({ where: { type: 'Why', articleId: { not: null } } }));
  const receiptRun = await prisma.pipelineRun.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
  const pending = await prisma.topic.findUniqueOrThrow({ where: { name: names[2] } });
  const receipt = await buildEditorialReceipt(prisma, receiptRun.id, env.ACTA_PUBLIC_URL, env.ACTA_ADMIN_URL, [pending]);
  assert.match(receipt, /Fixture verdict evidence/);
  assert.match(receipt, /Does fixture climate policy work/);
  assert.match(receipt, /https:\/\/example.invalid\/questions\//);
  assert.ok(!receipt.includes('/admin/topics/' + pending.id + '/edit'));
  assert.match(receipt, /Questions ready for review from this run \(0\)/);
  assert.match(receipt, /New topics awaiting review from this run \(0\)/);

  assert.equal(paid, 2);
  await send('2026-12-22T12:00Z');
  assert.equal(mail.size, 2);
  visible = true;
  // Optional debate sections may be empty on the public response.
  await Promise.all(Array.from({ length: 8 }, () => send('2026-12-22T12:04Z')));
  assert.equal(mail.size, 3);
  const report = () => loadSoakReport({ db: prisma, weeklyEditorial: true, now: fixtureTime('2026-12-30T12:00Z') });
  assert.equal((await report()).email.pendingResults, 0);
  assert.match([...mail.values()][2], /Does fixture climate policy work/);
  assert.equal(await prisma.question.count(), 1);
  await run();
  await send('2026-12-23T12:00Z');
  assert.equal(paid, 2);
  assert.equal(mail.size, 3);
  await send('2026-12-28T12:00Z');
  assert.equal(mail.size, 4);
  await prisma.topic.update({ where: { name: names[2] }, data: { moderationStatus: 'approved' } });
  let attempts = 0;
  provider.discoverQuestionsFromArticles = async ({ articles }) => {
    attempts++;
    return { questions: [{ questionText: 'Is water use rising?', confidence: 0.95, articleIds: [articles[0].id] }] };
  };
  provider.validateQuestion = async () => ({ isValid: true, overallConfidence: 0.99, checks: [] });
  const invalid = await run();
  assert.equal(invalid.question_validation.validated, 0);
  await run();
  assert.equal(attempts, 1);
  assert.equal((await report()).email.pendingResults, 1);
  await send('2026-12-29T12:00Z');
  assert.equal(mail.size, 4);
  assert.equal(await prisma.question.count({ where: { validationStatus: 'needs_reformulation' } }), 1);
  assert.equal(await prisma.editorialMail.count({ where: { acceptedAt: { not: null } } }), 4);
  const legacyDraft = await prisma.question.create({ data: {
    topicId: existing.id, questionText: 'Historical draft', source: 'auto_discovered',
    validationStatus: 'pending', isActive: false, validationResults: { editorialApproved: false },
    createdAt: new Date('2025-01-01T00:00Z'),
  } });
  const historicalTopic = await prisma.topic.create({ data: {
    name: 'Previously approved historical topic', moderationStatus: 'approved',
    editorialBatchId: 'historical-batch',
    createdAt: new Date('2025-01-01T00:00Z'),
  } });
  const scoped = await run();
  assert.equal((await prisma.topic.findUniqueOrThrow({ where: { id: historicalTopic.id } })).editorialBatchId, 'historical-batch');
  assert.equal(scoped.question_validation.processed, 0);
  assert.equal(scoped.question_validation.backlogRemaining, false);
  assert.equal((await prisma.question.findUniqueOrThrow({ where: { id: legacyDraft.id } })).validationStatus, 'pending');
  const now = fixtureTime('2027-01-04T12:00Z');
  const exclusions = ['Fixture News · World RSS unavailable', 'Fixture News · 2 article crawls failed after retries.'];
  const sendCompletion = () => deliverEditorialMail(prisma, env, now, transport, undefined, true, exclusions);
  await Promise.all([sendCompletion(), sendCompletion()]);
  const completed = JSON.parse(mail.get(weekKey(now) + '/complete'));
  assert.ok(!completed.text.includes(historicalTopic.name));
  assert.deepEqual(await pendingBatches(prisma, now), []);
  assert.equal(await hasEditorialFollowupWork(prisma, now), false);
  assert.match(completed.text, /Sources excluded after retries/);
  assert.match(completed.text, /Fixture News · World RSS unavailable/);
  assert.match(completed.html, /Fixture News · 2 article crawls failed after retries/);
  assert.equal(await prisma.editorialMail.count({ where: { key: weekKey(now) + '/complete', acceptedAt: { not: null } } }), 1);

  const followupRun = await createPipelineRun({ mode: 'editorial_followup', trigger: 'scheduled' }, prisma);
  const regularRun = await createPipelineRun({ trigger: 'scheduled' }, prisma);
  assert.equal((await findResumablePipelineRun(prisma))?.id, regularRun.id);
  assert.equal((await findResumablePipelineRun(prisma, new Date(), 'editorial_followup'))?.id, followupRun.id);
});

test('weekly key changes at UTC Monday across year boundaries', () => {
  assert.equal(weekKey(new Date('2027-01-03T23:59:59Z')), 'weekly/2026-12-28');
  assert.equal(weekKey(new Date('2027-01-04T00:00:00Z')), 'weekly/2027-01-04');
});

test('editorial activation rejects stale versions, moved topics and missing confirmation', () => {
  const current = { updatedAt: new Date('2026-12-22T12:00Z'), topicId: 'original',
    validationStatus: 'validated', validationResults: { editorialApproved: false },
    topic: { moderationStatus: 'approved' } };
  const approval = { expectedUpdatedAt: current.updatedAt.toISOString(), topicId: current.topicId,
    validationStatus: 'validated', isActive: true, approveEditorialQuestion: true };
  assert.equal(editorialDraftConflict(current, approval), null);
  assert.match(editorialDraftConflict(current, { ...approval, expectedUpdatedAt: 'stale' }), /Reload/);
  assert.match(editorialDraftConflict(current, { ...approval, topicId: 'other' }), /cannot change topics/);
  assert.match(editorialDraftConflict(current, { ...approval, approveEditorialQuestion: undefined }), /Explicit approval/);
});

test('question edits reject client-supplied approval records and invalid flags', () => {
  assert.match(editorialUpdateError({ validationResults: { editorialApproved: true } }), /managed by the server/);
  assert.match(editorialUpdateError({ editorialApproved: true }), /managed by the server/);
  assert.match(editorialUpdateError({ approveEditorialQuestion: 'true' }), /must be a boolean/);
  assert.match(editorialUpdateError({ isActive: 1 }), /must be a boolean/);
  assert.match(editorialUpdateError({ isActive: false, approveEditorialQuestion: true, validationStatus: 'validated' }), /must activate/);
  assert.match(editorialUpdateError({ isActive: true, approveEditorialQuestion: true, validationStatus: 'pending' }), /validated question/);
  assert.match(editorialUpdateError({ isActive: true, validationStatus: 'pending' }), /must be validated/);
  assert.equal(editorialUpdateError({ isActive: true, validationStatus: 'validated', approveEditorialQuestion: true }), null);
});
