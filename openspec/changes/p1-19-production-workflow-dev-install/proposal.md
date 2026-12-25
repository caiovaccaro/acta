# Proposal

## Why

CAI-263 exists because the first watched Production pipeline dispatch failed
before configuration validation. The job sets `NODE_ENV=production`, so
`npm ci` omitted `tsx` and the slice never started.

## What Changes

- Install locked development tools in the production workflow even though the
  job runs as production.
- Require that install contract in workflow policy validation.
- Keep secrets unprinted, auto-approval off, and the public site unchanged.

## Capabilities

### New Capabilities

- `production-workflow-dev-install`: Production workflow dependency install
  that keeps validation and slice tools available under `NODE_ENV=production`.

### Modified Capabilities

None.

## Impact

- **Linear issue:** CAI-263.
- **Affected systems:** Production GitHub Actions workflow, workflow policy
  validator, Linux CI.
- **Security:** Secrets remain GitHub secrets and are not printed. No new
  permission is added.
- **Cost:** Standard public runners only. The install step is longer, still
  inside the existing 330-minute timeout.
- **Rollback:** Revert the install command and keep the workflow disabled.
- **Out of scope:** Enabling the six-hour schedule, auto-approval, rewriting
  Neon migration history, and public site changes.
