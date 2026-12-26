# Orivelo Linux Engine — Phase 2.3

Base: main after PR #6 (`0a2ee49`). Browser-local only; existing Daytona is unchanged.
No new service, dependency, model, billing, database change or deployment.

## What changed

- `artifact-range.ts`, relay route and adapter: only versioned Alpine x86 APK paths
  can use fixed 8 MiB ranges. Validate exact Content-Range, length, total and each
  redirect; cap assembled files at 64 MiB. Existing auth, request rate limit,
  HTTPS allowlist, 100 MiB/hour browser budget and upstream APK signature
  verification remain. A partial file is never installed. Small files and indexes
  retain ordinary HTTPS GET. No generic TCP, UDP, DNS, CONNECT or open proxy.
- `alpine.ts`: split large artifact staging into bounded chunks, keep signed
  repository indexes fresh for five minutes, allow compressed install plans up
  to 96 MiB (32 MiB for low-memory mobile), cache public artifacts up to 32 MiB
  within the existing 64 MiB cache. The full plan can still exceed limits;
  installed packages consume additional v86 host9p memory. Native Node/npm,
  Python/pip, Git and GCC packages use the real APK dependency solver.
- `disk.ts`, runtime and worker: compressed Alpine root checkpoint, SHA-256
  integrity, atomic owner/project IndexedDB record and optimistic revision
  protection across tabs. Saves on explicit `alpine save` and normal Stop;
  subsequent `alpine setup` or `alpine restore` uses the stored root. Excludes
  bind mounts (/workspace, /dev, /proc) and transient indexes. Restore creates
  mount points anew. Failed checkpoint leaves the guest running rather than
  reporting a successful save. Workspace content is separately persisted.
  This is a root filesystem archive, not a block device or VM hibernation.
- `ide-sync.ts`, IDE terminal/workspace: explicit Pull performs three-way
  reconciliation of IDE baseline, saved IDE and guest files. Competing edits
  prevent import; stale project/drafts prevent commit. Larger file writes
  use bounded binary transfer instead of many serial Base64 lines. Reads are
  serialized with commands and use verified snapshots.
- `alpine fetch <HTTPS URL> [filename]` puts allowlisted resources inside
  Alpine's /root/orivelo-downloads/ without exposing the browser's credentials.
  Tool-specific HTTP operations are not intercepted. For package ecosystems,
  use local artifacts/offline npm or pip, or the existing Daytona option.
  Keep binary build products, .git, dependencies and virtualenvs under /root
  (not the IDE text-only /workspace) if they need to be checkpointed.

## Developer workflow

Choose linux (local) terminal; Start; then use the command bar:

```sh
alpine setup
alpine add nodejs npm
alpine run node --version
alpine run npm --version
alpine add python3 py3-pip git
alpine run python3 --version
alpine run pip --version
alpine run git --version
alpine add gcc
alpine run gcc --version
alpine save
```

Install selectively: GCC alone is roughly 58 MB compressed at the repository
revision inspected, and a full toolchain may exceed the 100 MiB session network
or 64 MiB checkpoint cap. Low-memory mobiles deliberately refuse larger plans.
The kernel remains the existing EOL Buildroot i686 kernel, with Alpine x86
userspace, not an Alpine kernel or 64-bit system.

## Validation

The default regression exercises real v86 workspace hydration/persistence and
three-way conflict handling under Node transport (not browser UI). Unit tests
cover range assembly and limits, scope and conflicting disk saves, IDE merge.
For optional real signed upstream installation and root checkpoint verification:

```sh
ORIVELO_TEST_ALPINE=1 ORIVELO_TEST_DISK_ONLY=1 node --test --test-name-pattern='real v86 Alpine' tests/linux-engine-runtime.integration.mjs
ORIVELO_TEST_ALPINE=1 ORIVELO_TEST_TOOLCHAIN=1 node --test --test-name-pattern='real v86 Alpine' tests/linux-engine-runtime.integration.mjs
ORIVELO_TEST_ALPINE=1 ORIVELO_TEST_GCC=1 node --test --test-name-pattern='real v86 Alpine' tests/linux-engine-runtime.integration.mjs
```

These tests use the real pinned kernel and upstream HTTPS through the local curl
transport, not the deployed authenticated Cloudflare relay. Toolchain tests
are opt-in (substantial downloads); no claim that every package, device or
checkpoint size works. Physical Android UI/heap and live authenticated relay
still require verification. No production deployment or Daytona session was
started. CI is the existing read-only Cloudflare dry-run workflow.
