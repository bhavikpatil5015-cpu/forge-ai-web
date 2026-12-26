/**
 * Orivelo Linux Engine — Phase 2 Distribution Audit & Selection
 *
 * Honest evaluation of the existing Buildroot 5.6.15 i686 guest and
 * alternative lightweight 32-bit x86 distributions compatible with v86.
 *
 * IMPORTANT:
 * - v86 emulates a 32-bit x86 (i686) CPU. Modern x86_64 or ARM64 packages
 *   CANNOT execute on v86.
 * - The verified Phase 1.1 Buildroot image is preserved as the active default
 *   until a replacement image (Alpine x86 32-bit) passes full browser tests.
 */

export interface LinuxDistributionSpec {
  id: "buildroot-5.6-i686" | "alpine-3.25-x86" | "debian-i386";
  name: string;
  architecture: "i686 (32-bit x86)";
  libc: "uclibc/busybox" | "musl" | "glibc";
  kernelVersion: string;
  packageManager: "none" | "apk" | "apt";
  tlsCertificates: boolean;
  estimatedAssetMb: number;
  cloudflareAssetCompatible: boolean;
  license: string;
  securityNotes: string;
  status: "active-default" | "recommended-phase2-target" | "not-recommended";
  supportsPackages: {
    bash: boolean;
    coreutils: boolean;
    git: boolean;
    curl: boolean;
    wget: boolean;
    caCertificates: boolean;
    nodejs: boolean;
    npm: boolean;
    python3: boolean;
    pip: boolean;
    gcc: boolean;
    gxx: boolean;
    make: boolean;
    cmake: boolean;
    openssl: boolean;
    sqlite: boolean;
    zip: boolean;
    unzip: boolean;
  };
}

export const LINUX_DISTRIBUTIONS: ReadonlyArray<LinuxDistributionSpec> = [
  {
    id: "buildroot-5.6-i686",
    name: "Buildroot Linux (BusyBox ash)",
    architecture: "i686 (32-bit x86)",
    libc: "uclibc/busybox",
    kernelVersion: "5.6.15 (2020-07-20)",
    packageManager: "none",
    tlsCertificates: false,
    estimatedAssetMb: 6.78,
    cloudflareAssetCompatible: true,
    license: "GPL-2.0 (kernel/BusyBox) + BSD-2-Clause (v86)",
    securityNotes:
      "Kernel 5.6.15 is EOL (no upstream security patches since 2020). Safe for isolated offline browser sandbox use only; lacks CA store and package manager.",
    status: "active-default",
    supportsPackages: {
      bash: false,
      coreutils: true, // BusyBox applets
      git: false,
      curl: false,
      wget: true, // BusyBox wget (no modern TLS)
      caCertificates: false,
      nodejs: false,
      npm: false,
      python3: false,
      pip: false,
      gcc: false,
      gxx: false,
      make: false,
      cmake: false,
      openssl: false,
      sqlite: false,
      zip: false,
      unzip: true, // BusyBox unzip
    },
  },
  {
    id: "alpine-3.25-x86",
    name: "Alpine Linux (32-bit x86 / musl)",
    architecture: "i686 (32-bit x86)",
    libc: "musl",
    kernelVersion: "Existing Buildroot 5.6.15 kernel (Alpine 3.25.1 userspace chroot)",
    packageManager: "apk",
    tlsCertificates: true,
    estimatedAssetMb: 3.4,
    cloudflareAssetCompatible: true, // When chunked into <= 8 MiB 9p/ext2 assets
    license: "MIT / GPL-2.0 (Alpine Linux packages)",
    securityNotes:
      "Pinned official Alpine x86 minirootfs; opt-in userspace on the existing offline kernel. No native sockets; package downloads use authenticated HTTPS relay. Package availability depends on repository and resource limits.",
    status: "recommended-phase2-target",
    supportsPackages: {
      bash: true,
      coreutils: true,
      git: true,
      curl: true,
      wget: true,
      caCertificates: true,
      nodejs: true,
      npm: true,
      python3: true,
      pip: true,
      gcc: true,
      gxx: true,
      make: true,
      cmake: true,
      openssl: true,
      sqlite: true,
      zip: true,
      unzip: true,
    },
  },
  {
    id: "debian-i386",
    name: "Debian Bookworm (i386 / glibc)",
    architecture: "i686 (32-bit x86)",
    libc: "glibc",
    kernelVersion: "6.1 LTS",
    packageManager: "apt",
    tlsCertificates: true,
    estimatedAssetMb: 180,
    cloudflareAssetCompatible: false,
    license: "DFSG / GPL-2.0+",
    securityNotes:
      "Too large (~180+ MB rootfs) for mobile Android Chrome RAM and slow first-boot download compared to Alpine x86.",
    status: "not-recommended",
    supportsPackages: {
      bash: true,
      coreutils: true,
      git: true,
      curl: true,
      wget: true,
      caCertificates: true,
      nodejs: true,
      npm: true,
      python3: true,
      pip: true,
      gcc: true,
      gxx: true,
      make: true,
      cmake: true,
      openssl: true,
      sqlite: true,
      zip: true,
      unzip: true,
    },
  },
];

export const ACTIVE_LINUX_DISTRIBUTION = LINUX_DISTRIBUTIONS[0];
export const TARGET_PHASE2_DISTRIBUTION = LINUX_DISTRIBUTIONS[1];
