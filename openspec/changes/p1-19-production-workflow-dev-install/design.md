# Design

## Context

See proposal.md. The production job sets `NODE_ENV=production` for every
step. npm treats that as a production install and omits `tsx`, which
`config:validate:production` invokes directly. Linux CI avoids this because
it installs under `NODE_ENV=test` and sets production only for the
validation step.

## Goals / Non-Goals

**Goals:**
- Keep `NODE_ENV=production` for the slice.
- Install the locked tools that validation, Prisma, and the slice runner need.
- Fail closed if those tools are missing.

**Non-Goals:**
- Changing public site behavior.
- Enabling the schedule or auto-approval.

## Decisions

### 1. Include development tools at install time

`npm ci --include=dev` keeps the lockfile install and restores `tsx`,
Prisma CLI, and other workflow tools. Alternative considered: set
`NODE_ENV=production` only on later steps. That is more fragile because a
later step could still omit tools. Including dev tools is the explicit
contract.

### 2. Policy validation requires the include flag

The existing validator already requires `npm ci`. It will also require
`--include=dev` so a future edit cannot silently restore the failure.

## Control flow

```
checkout -> setup Node -> npm ci --include=dev
  -> prisma generate -> config validate -> migrate -> slice
```

## Trust boundaries

Secrets stay in GitHub Actions secrets. The workflow still has
`contents: read` and does not print secret values.

## Failure modes

- Missing `tsx` fails closed before crawl or spend.
- A lockfile mismatch still fails `npm ci`.

## Rollback

Revert the install command and leave the workflow disabled.

## Test Mapping

- **Unit:** YAML policy requires production `NODE_ENV` and `npm ci --include=dev`.
- **Integration:** production-like validation command finds `tsx`.
- **E2E:** workflow document used by dispatch contains the install contract.
