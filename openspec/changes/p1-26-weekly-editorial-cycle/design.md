## Context

The worker ingests current RSS and Tavily URLs under existing crawl and model limits. Human moderation may take longer than the lifetime of a feed item.

## Goals / Non-Goals

Preserve evidence during review and recover after interrupted writes. Exclude automatic topic approval and changes to production scheduling.

## Decisions

The first completed slice of each UTC week snapshots pending topics. A database key and conditional claim serialize sends. Retries reuse the saved body and provider key. An unresolved send older than 23 hours requires reconciliation. A provider ID records acceptance only.

On each run the worker assigns newly approved topics from accepted digests to a batch. Retained articles take priority over fresh work. The worker checkpoints links after verdict storage so interrupted classification can reuse existing attempts. The public verdict must agree with local evidence for every topic before sending results.

## Risks / Trade-offs

A missing verdict holds the entire batch. The weekly digest surfaces outstanding topics. UTC weeks start on Monday. Reverting the workflow flag leaves the additive schema and audit history intact.
