## Decisions

Reuse the admin activation action and validate drafts before sending a question-specific review message. Reuse the notification outbox for delivery deduplication.

Process retained approved-topic evidence before fresh work, with a seven-day eligibility window for existing topics outside moderation batches. Generate question context and verdict overview bullets from saved stances with the existing budget guard. Checkpoint retained evidence after generation succeeds.

## Verification

Exercise the workflow in disposable PostgreSQL with simulated providers. Live verification uses bounded production slices and actual editorial approvals.
