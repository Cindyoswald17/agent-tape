# Roadmap

AgentTape prioritizes coding-agent I/O fidelity, sealed portability, TraceDiff and honest verdicts. This roadmap describes scope; it is not a delivery-date promise.

## Supported contract

Sequential, awaited JSON boundaries on Node 22/24; frozen replay; strict matching by default; local artifacts; generic wrappers around existing runtimes. Deployment means installing packages in a Node application or CI runner. Read README limitations before adoption.

## Release gates

- [x] All five verdicts with baseline-first verification and persistent violations.
- [x] Real filesystem/Git/shell example and offline installed-package smoke test.
- [x] Separate CLI workers, deadlines, JSON stdout and bounded logs.
- [x] Atomic no-overwrite artifacts and bounded UTF-8/schema reads.
- [x] Source installation, API, workflow, troubleshooting and contribution guides.
- [x] Automated package assembly and GitHub/npm release workflows.
- [x] Confirm Linux/macOS/Windows Node 22/24 CI for the readiness PR.
- [x] Merge readiness PR #2 after all checks pass, using the owner-approved one-time admin exception; restore review and admin protection.
- [x] Publish the first GitHub Release and verify downloaded assets.
- [x] Owner created npm organization agent-tape with npm account waqas-rashid; package scope updated to @agent-tape/\*.
- [x] Owner enables npm 2FA, publishes initial packages and configures trusted publishers.
- [x] Verify public npm installation, CLI, TypeScript declarations and replay verdicts for 0.1.0.
- [x] Publish through GitHub OIDC and verify registry signatures and provenance attestations.

Public registry versions verified on 2026-12-27: core and CLI are both v0.2.0. See [release evidence](https://github.com/waqas-rashid1/agent-tape/releases/tag/v0.2.0). Changes merged after that release require a new release before they are available from npm.

## Next contributions

- Extend the merged offline MCP example with further explicit integration contracts.
- Add minimized malformed-tape fixtures and deeper matcher/error regressions.
- Improve TraceDiff context and readable terminal output while retaining JSON output for CI.
- Add documentation examples for existing orchestrators without owning their agent loop.
- Use the configurable local benchmark to measure recording/replay resource use; retain workload and runtime context with performance claims.

## Design work before broader support

The published v0.2.0 release includes streaming file integrity/diff, optional sidecars, archives, collected-stream helpers, diagnostics and onboarding. See [the upgrade contract](docs/upgrade-0.2.md). The v0.3.0 source candidate provides file-backed SDK replay, inspection-only journal recovery, explicit parallel groups, pull-based JSON/byte streams and a virtual filesystem port. See [candidate notes](docs/releases/v0.3.0.md). Arbitrary wrapper interleaving, hidden transport framing, effect resumption and host filesystem interception remain outside that contract; do not silently relax these limits.

The 90-day non-goals in README continue to apply. No dashboard, durable runtime, cloud sandbox, gateway, memory service or full eval product is planned in this phase.
