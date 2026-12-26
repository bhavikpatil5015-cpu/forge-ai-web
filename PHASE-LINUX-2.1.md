# Linux 2.1 — filesystem stabilization

Base: e43c77d. This increment fixes the observed empty guest workspace,
guest text-file loss on restart, and misleading emulator-initialization timing.

- Hydrate a new VM from the persisted workspace before applying IDE changes.
- Keep a separate IDE baseline per user/project; conflicting edits remain
  in the guest and are reported, not silently overwritten.
- A framed command saves a bounded UTF-8 workspace snapshot, even after a
  nonzero exit. SHA-256 identifies unchanged files and verifies changed reads.
  Explicit Sync and graceful Stop also save; restart is blocked if save fails.
- Keep internal sync traffic out of xterm and public command latency metrics.
  Use the command bar for automatic save; interactive TTY edits require a
  successful Sync or Stop. Abrupt termination during a save is not guaranteed.
- Relay client now sends the existing account-guard header to its sole
  same-origin endpoint. No changes to server authentication or allowlists.

## Boundaries

The current Buildroot kernel remains the offline default. This does not
install Alpine, provide in-guest HTTPS or install packages. A maintained
32-bit guest image, verified distributable artifacts and an authenticated
guest-to-relay transport are prerequisites. No new infrastructure or packages
are provisioned. Daytona is unchanged.

Persistence is for bounded regular UTF-8 files under /workspace, not the
whole guest disk. Binary files, invalid paths and quota failures produce save
errors; do not claim they are persisted. Empty directories, permissions and
symlinks are not restored. Guest changes are saved to the local Linux
workspace, not automatically applied to the IDE/cloud project.

A real kernel regression runs the pinned v86 assets using a Node transport
and an IndexedDB fixture; it exercises hydration, write, restart, conflict and
fresh-instance restore. Production browser/Android performance, actual OPFS
and a live authenticated relay require deployment-specific verification.

The test script uses bounded concurrency and runs the real VM separately to
avoid competing with PGlite for memory on constrained CI hosts. All tests
remain enabled.
