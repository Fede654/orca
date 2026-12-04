# Contributing to Orca

Thanks for contributing to Orca.

Found a security vulnerability? Do not open a public issue or PR; report it privately as described in [`SECURITY.md`](https://github.com/stablyai/orca/blob/main/.github/SECURITY.md).

## Local Setup

Install Node 24, the pnpm version in `packageManager` in [`package.json`](https://github.com/stablyai/orca/blob/main/package.json), and the Bun version in [`config/.bun-version`](https://github.com/stablyai/orca/blob/main/config/.bun-version). `pnpm install` compiles native modules, so you also need a C++ toolchain and Python 3 (Xcode Command Line Tools on macOS, Visual Studio Build Tools on Windows, `build-essential` and Electron's libraries on Linux).

```bash
pnpm install
pnpm -C mobile install --frozen-lockfile   # mobile/ has its own lockfile; build and lint need it
pnpm dev
```

`pnpm dev` in a linked Git worktree uses its own profile and ports, so instances in different worktrees run side by side.

See [`docs/development.md`](https://github.com/stablyai/orca/blob/main/docs/development.md) for per-OS packages, Corepack and Windows notes, dev profiles and seeding, cross-architecture and Linux (Docker) builds, and troubleshooting.

## Branch Naming

Use a clear, descriptive branch name that reflects the change, such as `fix/ctrl-backspace-delete-word`, `feat/shift-enter-newline`, or `chore/update-contributor-guide`. Avoid vague names like `test`, `misc`, or `changes`.

## Code Guidelines

- Keep changes scoped to a clear user-facing improvement, bug fix, or refactor.
- Orca targets macOS, Linux, and Windows. Guard platform-specific code with runtime checks, use `CmdOrCtrl` in Electron menu accelerators, show `⌘`/`⇧` labels on macOS and `Ctrl+`/`Shift+` elsewhere, and build paths with `path.join`. See [cross-platform support](https://github.com/stablyai/orca/blob/main/docs/agents-md-refs/cross-platform-support.md).
- Orca must work against local repositories, remote servers, and SSH worktrees. Do not assume a process, file, credential, shell, or network path exists only on the local machine.
- Keep generic behavior provider-neutral across CLI agents, integrations, and git providers; guard integration-specific logic behind explicit checks.
- Follow existing architecture, avoid unnecessary work in hot paths, clean up owned resources, and use concrete module names.
- For UI work, follow [`docs/STYLEGUIDE.md`](https://github.com/stablyai/orca/blob/main/docs/STYLEGUIDE.md) and verify behavior across platforms, light/dark mode, and SSH latency.

### Type Declarations: Prefer `.ts` Over `.d.ts`

Put project-owned types in `.ts` files. `.d.ts` is reserved for ambient shims (e.g., `env.d.ts`). `skipLibCheck: true` applies to our own `.d.ts` files too, so an unresolved type reference there silently becomes `any`. CI enforces this for `src/preload/` and `src/shared/`.

## Checks Before Opening a PR

In this fork, run functional tests, suites, the complete gate, broad typechecks and builds in CI, with the `mobile/` dependencies installed there. A local `pnpm check:changed` pass is not required before pushing or opening a PR. The governing policy is [FORK.md](../FORK.md#política-de-validación-del-fork); CI checks, platform smokes and review of both release artifact sets remain mandatory. Before pushing, run basic formatting, syntax checks and lint on touched files with bounded resources, using available tools. These broad commands belong in CI:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

CI can select the applicable typecheck (`pnpm tc`, `pnpm tc:node`, `pnpm tc:web` or `pnpm tc:cli`); these commands are not local prerequisites in the fork.

Tests are the exception: add one only for logic where a silent regression is costly (parsers, security boundaries, data integrity, concurrency invariants), never for UI behavior or wiring; see [test anti-patterns](https://github.com/stablyai/orca/blob/main/docs/agents-md-refs/test-antipatterns.md). If your change affects UI or interaction behavior, verify it on the platforms it could impact.

### Targeting Local Tests

Basic local checks are expected before pushing: formatting, syntax and lint restricted to touched files. Use available tools in the foreground with a timeout and bounded resources, and report each command, scope and result. Do not install or repair a large toolchain just to run them; report the limitation and use CI when that would be necessary. Git review, static inspection and editing remain permitted.

Do not run functional tests, upstream suites, affected-test sweeps, repository-wide lint, heavy type-aware analysis, the full `check:changed` gate, broad typechecks or builds locally. Exceptional validation of fork tooling or patches must be narrow and justified, and reported before execution; it does not authorize functional or heavy checks by default. CI owns functional tests, transitive coverage, the full gate, packages and smokes. Local basic checks cannot replace CI or review of release artifacts.

## Pull Requests

Fill in every section of [`.github/pull_request_template.md`](https://github.com/stablyai/orca/blob/main/.github/pull_request_template.md): an ELI5, what changed and why, a linked issue (required for outside contributors), a before and after (screenshots or videos) for any UI or behavior change (only if there is truly no visual or interaction change, write exactly `N/A` and briefly say why), how you tested it, the risk, its performance impact (one line such as `None, because …` is fine when nothing gets slower or heavier), and under Review a short summary from your AI coding agent covering cross-platform, SSH/remote, agent and integration compatibility, performance, UI quality, and security. Keep each PR small and focused on one topic.

Version bumps, tags, and releases are maintainer-managed. Do not include release version changes unless a maintainer asks. Maintainers cut releases with the [Cut Release](https://github.com/stablyai/orca/actions/workflows/release-cut.yml) workflow.

## Getting Help

Ask questions on [Discord](https://discord.gg/fzjDKHxv8Q), or open an [issue](https://github.com/stablyai/orca/issues/new/choose) for bugs and feature requests.
