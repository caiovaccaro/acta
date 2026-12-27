# Proposal

## Why

A completed extraction run can leave the owner without topics to review or evidence-backed results after approval. Routine run receipts obscure those decisions.

## What Changes

Send one weekly moderation digest, retain extracted articles across human review, resume approved work and send one verified results message for each approved batch.

## Capabilities

### New Capabilities

- `weekly-editorial-cycle` covers moderation, analysis recovery and mail delivery.

## Impact

Linear issue CAI-270. The weekly reliability report checks digest acceptance and outstanding approved batches.

The production runner, topic editor, Prisma schema and Resend adapter change. Scheduling stays disabled pending the operational demonstration in documentation/weekly-editorial-cycle.md.
