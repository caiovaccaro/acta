## Decisions

Reuse the admin activation action and validate drafts before sending a question-specific review message. Reuse the notification outbox for delivery deduplication.

Process retained approved-topic evidence before fresh work, with a seven-day eligibility window for existing topics outside moderation batches. Generate question context and verdict overview bullets from saved stances with the existing budget guard. Checkpoint retained evidence after generation succeeds.

## Verification

Exercise the workflow in disposable PostgreSQL with simulated providers. Live verification uses bounded production slices and actual editorial approvals.

Review links use the existing authenticated admin routes. The admin middleware requires a verified session for the page and the mutation. The worker records pending editorial approval separately from activation. Empty generated content defers completion for a retry. The live production run is a post-deployment acceptance test and uses actual editorial decisions.

Compatibility keeps questions created before this workflow eligible without an editorial marker. The database rejects activation when a tracked draft carries any value other than boolean true. Approval updates activation, validation state and the marker atomically. Admin session checks apply to reads, updates and deletes. Existing approved topic convergence can move questions to a surviving topic, so draft topic immutability is enforced in the edit route.

Weekly reporting aggregates completed runs in the current UTC week and includes source, public and authenticated review links. Run-level review sections use validation-stage draft IDs and the creation interval for newly proposed topics. Older pending topics remain in Admin. Creation and activity sort orders use stable IDs as tie breakers.

The weekly runner spends at most 250 locally counted basic Tavily searches per UTC week. Tavily limits are advisory for email delivery. The worker carries forward tracked current-week crawl requests and retries slices on the same UTC day within the overall runtime and model budget. Consecutive stalled slices stop with an operational failure. The completed weekly email requires clean RSS coverage and no outstanding crawl, analysis or content backlog. It uses a separate durable completion key to replace the earlier progress email once.

The weekly moderation message asks for approval of validated inactive drafts. It cannot depend on those approvals. A separate approved-batch results message verifies public verdicts before delivery. Tavily reserves a credit in a serializable transaction before the remote call, so concurrent runners cannot overspend the weekly cap.

Once three consecutive slices make no progress, report unavailable RSS feeds and terminal crawl failures as exclusions. A report with exclusions still requires successful RSS coverage for at least one feed and zero eligible or pending crawl, analysis, verdict, or content work.

Weekly validation scope uses a UTC week and open approved batches. An older unrelated draft stays pending for a separate editorial decision. Weekly operation does not archive it, buy validation for it, or count it as weekly backlog. The same scope controls selection, the conditional save, and the pending count.

The existing PostgreSQL activation and marker constraints apply to tracked drafts. The admin route records approval and activation in one serializable transaction using the draft version. Automated validation keeps a draft inactive and cannot overwrite one that has already been approved or activated. The database test rejects activation without approval, blocks malformed markers, and checks that only one of eight competing writes can activate a draft. The completion gate holds the weekly email until in-scope automated validation finishes.

## Scheduled approval follow-up

A 15-minute GitHub Actions schedule runs alongside the six-hour source intake. The two workers share a production lease and maintain separate resumable checkpoints. The approval worker begins new question discovery only for approved topics created in the current UTC week and included in that week’s accepted moderation report. It sends one question-review email per batch after validation. After approval, the worker processes retained evidence and emails final status once the generated overview and public verdict are verified.

All automated questions require an explicit boolean approval marker before stance classification, verdict calculation, or content generation. Published results for older automated questions remain available. Further automated processing requires editorial approval. Admin-created seeded questions retain the manual curation path. The admin edit route requires an editorial draft when activating an inactive automated question.

The final email waits for the verified verdict, context, and public overview for every approved question. Incomplete batches log the affected question IDs and remain eligible for the next run. An approval follow-up sends one alert per batch when an approved question remains incomplete for at least 24 hours after its last update. Featured perspectives, quotes, and debate points are conditional and do not gate delivery. The public page labels weighted support, sourced dissent, and debate points separately.
