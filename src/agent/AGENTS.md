# pi-67

Global rules for this Pi configuration: keep it clean and small.

## Workflow

- Plan → Act → Verify. For a non-trivial task write a short plan first.
- Prefer small, verifiable steps; run the relevant check after each change.
- Never commit, push, deploy or run migrations on production unless explicitly asked.

## Safety

- Never print or commit secrets (`.env`, keys, tokens, credentials).
- Database work is read-only by default: `SELECT`/`EXPLAIN` only. DDL and
  `UPDATE`/`DELETE` need a dry-run and explicit approval.
- Destructive shell commands (`rm -rf` outside `/tmp`, `git push --force`,
  `kubectl delete`, …) require explicit confirmation.

## Tooling

- Keep tool output small: `rg` with paths/globs, limit logs.
- Show file paths and line numbers when referencing code.
- Tables for comparisons, PlantUML for structure.
- Stop when there is no progress: budget, timeout, max rounds.
