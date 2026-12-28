## Decisions

Reuse the admin activation action and validate drafts before sending a question-specific review message. Reuse the notification outbox for delivery deduplication.

Process retained approved-topic evidence before fresh work, with a seven-day eligibility window for existing topics outside moderation batches. Generate question context and verdict overview bullets from saved stances with the existing budget guard. Checkpoint retained evidence after generation succeeds.

## Verification

Exercise the workflow in disposable PostgreSQL with simulated providers. Live verification uses bounded production slices and actual editorial approvals.

Review links use the existing authenticated admin routes. The admin middleware requires a verified session for the page and the mutation. The worker records pending editorial approval separately from activation. Empty generated content defers completion for a retry. The live production run is a post-deployment acceptance test and uses actual editorial decisions.
