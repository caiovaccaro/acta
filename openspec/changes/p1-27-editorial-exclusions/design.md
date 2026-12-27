## Context

New incidents can belong to the same excluded category without sharing a topic name.

## Goals / Non-Goals

Reduce repeated review. Keep explicit approvals, prior decisions and saved mail intact.

## Decisions

Use normalized whole words in titles before discovery and in names and descriptions before applying the topic cap. Ask the existing discovery model to exclude indirect references and accept zero candidates. Remove unsupported evidence IDs. Match prior rejections with existing alias, token and fuzzy matching. Apply the same proposal check to pending records when composing new digests and displaying the default admin list.

## Risks / Trade-offs

Unusual phrasing can evade keyword rules. Incidental mentions can hide valid candidates. The admin toggle exposes the reason and permits manual correction. Retries of already prepared mail keep the original payload. Revert the code to restore the previous views.
