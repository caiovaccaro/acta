# Weekly editorial cycle

This is the release criterion for unattended operation. The Phase 1 technical plan describes individual stages. This document supersedes its per-run email policy for the owner. A successful worker exit alone does not satisfy this criterion.

## First email each week

Run bounded ingestion throughout the week. Fetch RSS, collect Tavily signals, prioritize current URLs and extract articles from approved sources. Keep the source, discovery batch, canonical URL, article and outlet IDs together. Deduplicate across sources. A search snippet or error page cannot count as evidence. If Tavily runs out of quota, record the degraded state and continue RSS.

Use those articles to discover and consolidate candidate topics. Keep new topics pending. Preserve article associations across the moderation delay. At the weekly cutoff send one moderation digest with the candidate topics, source counts, evidence links and authenticated review link. If there are no candidates, say so in that week's digest. Do not send routine run receipts, separate approval acknowledgments or repeated reminders per slice.

## After the owner moderates

Save each decision and enqueue the approved set durably. Replaying an approval must not enqueue another copy. Rejected and undecided topics must stay out of downstream publication. Resume automatically from the approved set without relying on another article appearing in a later feed. Reuse extracted evidence and fetch any missing eligible articles.

For each approved topic, discover questions and validate them for clarity, genuine debate, neutral framing, current evidence, a single objective, binary form and answerability. Reuse matching active questions. Classify relevant articles under the existing budget and relevance controls. Keep audit attempts separate from persisted stances. Recalculate verdicts for the affected question and reporting month. Verify the public result and the contributing article and outlet IDs.

## Second email when results are ready

Send one consolidated results email per approved batch only after every approved topic has at least one validated question, extracted evidence, a linked stance and a saved verdict for that evidence. Every question presented as complete must pass the same checks. Include topic and question links, verdicts, article and outlet counts, reporting period and evidence links. An evidence-backed Unclear verdict is valid. An empty verdict is not. A batch with no approvals requires no results email.

If evidence is insufficient, leave the batch pending, record why and resume on new evidence. Do not lower confidence thresholds, publish an empty result, or send a success email. Surface unresolved work in the next weekly digest. Route worker failures to operational monitoring separately.

## Required demonstration before scheduling

1. Start with new feed items, including a duplicate across RSS and Tavily and a missing page. Prove discovery creates a new pending topic with usable evidence. Existing seeded topics alone cannot pass.
2. Run twice in one week and race two workers. Verify one delivered moderation email using a stable week key and a durable send record. Capture the mail provider ID without storing recipient settings.
3. Approve one topic, reject another and leave one pending. Replay the approval. With empty subsequent feeds, prove the approved topic alone progresses through question discovery, validation, classification and verdict calculation.
4. Interrupt the worker between writes and before notification delivery. Resume with a new lease. Verify no duplicate paid work for saved attempts, claims, questions, verdict rows or mail. Exercise provider timeout after acceptance using the same idempotency key.
5. Simulate exhausted quota, low-confidence responses, stalled dispatch, invalid question and failed verdict storage. Verify no premature results email, no orphaned claims and bounded recovery. Confirm the USD 50 model ceiling and track non-model charges separately against the USD 50 operating target.
6. Verify one delivered results email against the public question pages and supporting database records. Record a trace from weekly batch through both message IDs, moderation decisions, article IDs, question IDs, stance links and verdict IDs. Advance to the next week and verify a new digest can be delivered.

Production evidence must distinguish delivered mail from a provider accepting a request. A placeholder stage, fixture-only demonstration or manual database edit cannot establish unattended readiness.
