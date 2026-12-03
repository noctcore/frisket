<!--
Title: a conventional commit with a scope, for example `fix(sidecar): stop a turn that outlives the interrupt timeout`.
Keep this short. CONTRIBUTING.md has the long version.
-->

## Summary

<!-- What changes and why, in one or two sentences. -->

Closes #

## Test plan

<!-- Commands run, cases covered, what a reviewer can try. Say which OS you ran it on. -->

## Gate

<!-- Paste the summary at the end of `pnpm gate`, or the targeted checks you ran and why they are enough. -->

## Screenshots

<!-- For a UI change: before and after, light and dark. Delete this section otherwise. -->

## Checklist

- [ ] A changeset in `.changeset/` (`pnpm changeset`) if the change is visible to someone using the app; an empty one (`pnpm changeset --empty`) for other changes under `apps/desktop/`
- [ ] `pnpm gate` passes locally
- [ ] Wire changes ran `pnpm codegen` and committed the regenerated files
- [ ] The PR carries a type label and `area: *` labels (copy them from the issue it closes)
- [ ] No secrets, tokens, real hostnames or personal paths in code, fixtures or docs
- [ ] Commits are small `type(scope): lowercase summary` commits, with no em or en dashes and no AI attribution lines
