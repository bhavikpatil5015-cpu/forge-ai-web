# Orivelo Linux Phase 2.2 — Opt-in Alpine package engine

## Implemented
- Phase 2.1 merged into main: c0082cd88600b1fd6f536e266d5f7aa527c9839d (PR #4).
- Existing pinned v86 and Buildroot 5.6.15 i686 kernel remain unchanged. Official Alpine 3.25.1 **x86 minirootfs** is fetched on demand through authenticated same-origin HTTPS relay, pinned to its published SHA-256, cached locally, extracted into the private 9p filesystem, and used through chroot. This is Alpine userspace, **not** a new kernel. No additional paid service or credentials.
- Real APK dependency solving via signed repository indexes and `apk fetch --simulate --recursive --url`; bounded transfers into guest host9p and real offline `apk add` with normal signature verification. No signature bypass. Main/community x86 only; dependency count, size and transfer limits enforced.
- User-triggered HTTPS GET download into guest, not a guest network card or unrestricted proxy. No model calls, Daytona auto-start, external WebSocket relay, native sockets, or new dependencies.
- Reuse public versioned package cache, discard temporary compressed guest packages after installation, transfer binary artifacts over 9p rather than sending megabytes over serial, and avoid loading all cached binaries at once for eviction. Android physical runtime performance is **not measured**.
- Workspace text persistence and conflict protection from Phase 2.1 preserved. Bind-mounted workspace inside Alpine. Successful package names stored in separate account/project-scoped recipe; explicit restore recreates the environment using signed indexes and cached package artifacts where available. The recipe is not a version lock or complete root filesystem snapshot.

## Try in IDE
Choose `linux (local)`, click Start, enter commands using the **command bar**, not the raw xterm TTY:
```
alpine setup
alpine add bash
alpine run bash --version
alpine run printf hello > hello.txt
alpine restore
alpine fetch https://dl-cdn.alpinelinux.org/alpine/v3.25/main/x86/APKINDEX.tar.gz
ls -l /mnt/orivelo-download
```
Full command execution continues to work through the Buildroot shell. The package engine only activates on explicit Alpine commands. On a failed/partial setup, restart local Linux before retrying. Package recipe restore is explicit and may fetch updated versions.

## Evidence and limits
- Official Alpine release metadata (https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86/latest-releases.yaml), downloaded archive SHA-256 `791a9ba30055c227a16aa05a0a21fc8c5c25c148861b0ce238c6082ca892d17e`, 3,564,403 bytes. Runtime fetches from pinned v3.25.1 URL; no third-party archive redistributed by this PR.
- Real v86 kernel, Node transport backed by actual VM, official HTTPS downloads via curl (test-only substitute for authenticated production relay), fake-indexeddb: Alpine 3.25.1, apk-tools 3.0.12-r0, i686; signed Bash 5.3.9-r2 installed, executed, duplicate install avoided, workspace write and fresh VM restore verified. Run `ORIVELO_TEST_ALPINE=1 node --test --test-name-pattern="real v86 Alpine" tests/linux-engine-runtime.integration.mjs` in a network-enabled test environment.
- CI regular regression suite is offline; live upstream test is opt-in to avoid mutable repository dependencies.
- **Not verified:** actual production authenticated relay, browser worker with Alpine, Android physical performance, native apk/curl/npm/pip/git networking, Node/Python/GCC installation or builds. Per-response 8 MiB limit blocks larger artifacts; 32 MiB compressed install budget and memory-resident 9p filesystem limit heavy tasks. Existing Daytona remains optional fallback.
- Full disk/rootfs, binary project files, arbitrary home directory changes, installed package filesystem state, symlinks/permissions, interactive unsaved edits are not persisted. Only bounded text workspace and package recipe/cache are covered. Existing offline kernel is EOL; a maintained guest kernel and secure direct network stack are separate work.
