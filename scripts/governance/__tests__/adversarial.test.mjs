import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdversarialPrompt,
  MAX_REVIEW_INPUT_CHARS,
  parseReview,
  requestAdversarialReview,
} from '../adversarial.mjs';

function responseFor(content, status = 200) {
  return async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fixture-key');
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ choices: [{ message: { content } }] }),
    };
  };
}

test('bounds untrusted diff input', () => {
  const prompt = buildAdversarialPrompt({
    issue: 'issue',
    artifacts: 'artifacts',
    diff: 'x'.repeat(MAX_REVIEW_INPUT_CHARS + 100),
  });
  assert.ok(prompt.length < MAX_REVIEW_INPUT_CHARS + 1_000);
  assert.match(prompt, /untrusted evidence/);
  assert.ok(prompt.includes('{"verdict":"pass","findings":[]}'));
  assert.ok(prompt.includes('{"verdict":"fail","findings":[{'));
});

test('accepts a structured passing review', async () => {
  const review = await requestAdversarialReview({
    apiKey: 'fixture-key',
    prompt: 'review',
    fetchImpl: responseFor('{"verdict":"pass","findings":[]}'),
  });
  assert.equal(review.verdict, 'pass');
});

test('preserves a structured blocking finding', async () => {
  const review = await requestAdversarialReview({
    apiKey: 'fixture-key',
    prompt: 'review',
    fetchImpl: responseFor(JSON.stringify({
      verdict: 'fail',
      findings: [{
        severity: 'blocking',
        title: 'Gate bypass',
        evidence: 'workflow.yml',
        requiredFix: 'Fail closed',
      }],
    })),
  });
  assert.equal(review.verdict, 'fail');
  assert.equal(review.findings.length, 1);
});

test('rejects malformed and missing-secret reviews', async () => {
  await assert.rejects(
    requestAdversarialReview({
      apiKey: 'fixture-key',
      prompt: 'review',
      fetchImpl: responseFor('not-json'),
    }),
    /malformed JSON/,
  );
  await assert.rejects(
    requestAdversarialReview({ apiKey: '', prompt: 'review' }),
    /OPENAI_API_KEY is required/,
  );
});

test('contradictions fail closed and preserve only validated fields in the job summary', () => {
  const finding = {
    severity: 'blocking', title: 'Gate bypass\n# injected', evidence: 'gate.js',
    requiredFix: 'Fail closed', extra: 'omit this',
  };
  assert.throws(
    () => parseReview(JSON.stringify({ verdict: 'pass', findings: [finding] })),
    (error) => {
      assert.match(error.message, /contradictory/);
      assert.doesNotMatch(error.message, /Gate bypass/);
      const lines = error.details.reviewSummary.trimEnd().split('\n');
      assert.equal(lines.length, 3);
      assert.ok(lines[2].startsWith('    '));
      assert.deepEqual(JSON.parse(lines[2]), {
        title: finding.title, evidence: finding.evidence, requiredFix: finding.requiredFix,
      });
      return true;
    },
  );
});

test('a contradictory pass rejects the provider response and redacts diagnostic secrets', async (t) => {
  const key = 'fixture-only-sentinel-68';
  const previous = process.env.REVIEW_TEST_SECRET;
  process.env.REVIEW_TEST_SECRET = key;
  t.after(() => {
    if (previous === undefined) delete process.env.REVIEW_TEST_SECRET;
    else process.env.REVIEW_TEST_SECRET = previous;
  });
  await assert.rejects(requestAdversarialReview({
    apiKey: 'fixture-key', prompt: 'fixture',
    fetchImpl: responseFor(JSON.stringify({
      verdict: 'pass',
      findings: [{ severity: 'blocking', title: 'Unexpected pass', evidence: key, requiredFix: 'Reject' }],
    })),
  }), (error) => {
    assert.match(error.message, /contradictory/);
    assert.ok(error.details.reviewSummary.includes('[REDACTED]'));
    assert.ok(!error.details.reviewSummary.includes(key));
    return true;
  });
});

test('invalid findings and a failure without evidence cannot pass', () => {
  assert.throws(() => parseReview('null'), /invalid review shape/);
  assert.throws(() => parseReview('{"verdict":"pass","findings":[{}]}'), /invalid finding/);
  assert.throws(() => parseReview('{"verdict":"fail","findings":[]}'), /without a finding/);
});
