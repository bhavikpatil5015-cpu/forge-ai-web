"use client";

import { useEffect, useRef } from "react";

interface Particle {
  theta: number;
  phi: number;
  radius: number;
  speed: number;
  size: number;
  alpha: number;
  band: number;
}

interface IntelligenceCoreProps {
  className?: string;
}

function createParticles(count: number): Particle[] {
  const list: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const band = i % 3;
    list.push({
      theta: t * Math.PI * 2 * (band === 0 ? 3 : band === 1 ? 5 : 2),
      phi: Math.acos(1 - 2 * ((i + 0.5) / count)),
      radius: band === 0 ? 1 : band === 1 ? 1.18 : 0.78,
      speed: (band === 0 ? 0.14 : band === 1 ? -0.09 : 0.2) * (0.8 + (i % 7) * 0.06),
      size: band === 2 ? 1.55 : band === 0 ? 1.25 : 0.9,
      alpha: band === 2 ? 0.72 : band === 0 ? 0.52 : 0.32,
      band,
    });
  }
  return list;
}

export function IntelligenceCoreFallback({ className = "" }: IntelligenceCoreProps) {
  return (
    <svg
      viewBox="0 0 600 600"
      className={`orv-core-fallback ${className}`}
      fill="none"
      aria-hidden="true"
    >
      <circle cx="300" cy="300" r="196" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1" />
      <circle cx="300" cy="300" r="142" stroke="currentColor" strokeOpacity="0.22" strokeWidth="0.9" />
      <ellipse
        cx="300"
        cy="300"
        rx="212"
        ry="78"
        transform="rotate(-24 300 300)"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1"
      />
      <ellipse
        cx="300"
        cy="300"
        rx="184"
        ry="64"
        transform="rotate(38 300 300)"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="0.8"
      />
      <circle cx="300" cy="300" r="46" stroke="currentColor" strokeOpacity="0.4" strokeWidth="0.9" />
      <circle cx="300" cy="300" r="2.5" fill="currentColor" fillOpacity="0.7" />
    </svg>
  );
}

export default function IntelligenceCore({ className = "" }: IntelligenceCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isFinePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const isSmall = window.innerWidth < 768;
    const isLowPower =
      typeof navigator !== "undefined" &&
      typeof navigator.hardwareConcurrency === "number" &&
      navigator.hardwareConcurrency <= 4;

    const particleCount = isSmall ? (isLowPower ? 96 : 128) : isLowPower ? 180 : 260;
    const particles = createParticles(particleCount);

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let running = false;
    let isVisible = true;
    let pageVisible = !document.hidden;

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    let scrollFactor = 0;
    let elapsed = 0;
    let lastTime = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, isSmall ? 1.5 : 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const project = (x: number, y: number, z: number, fov: number, cx: number, cy: number) => {
      const depth = fov / (fov + z);
      return { x: cx + x * depth, y: cy + y * depth, depth, z };
    };

    const rotateXY = (x: number, y: number, z: number, rx: number, ry: number) => {
      const cosY = Math.cos(ry);
      const sinY = Math.sin(ry);
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;

      const cosX = Math.cos(rx);
      const sinX = Math.sin(rx);
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;

      return { x: x1, y: y2, z: z2 };
    };

    const drawFrame = (timeSec: number) => {
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const baseR = Math.min(width, height) * (isSmall ? 0.34 : 0.33);
      const fov = baseR * 3.8;

      const rx = -0.34 + pointer.y * 0.28 + Math.sin(timeSec * 0.22) * 0.08 + scrollFactor * 0.35;
      const ry = timeSec * 0.16 + pointer.x * 0.42 + scrollFactor * 0.6;

      // Subtle core luminescence (monochrome radial sheen, no neon/color)
      const halo = ctx.createRadialGradient(cx, cy, baseR * 0.04, cx, cy, baseR * 1.42);
      halo.addColorStop(0, "rgba(255, 255, 255, 0.16)");
      halo.addColorStop(0.28, "rgba(255, 255, 255, 0.065)");
      halo.addColorStop(0.68, "rgba(255, 255, 255, 0.018)");
      halo.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 1.42, 0, Math.PI * 2);
      ctx.fill();

      // Precision orbital rings (sculptural architectural geometry)
      const rings = [
        { r: baseR * 1.18, tiltX: 0.48, tiltZ: -0.35, alpha: 0.24, lw: 0.95, segs: isSmall ? 64 : 96 },
        { r: baseR * 0.98, tiltX: -0.62, tiltZ: 0.52, alpha: 0.36, lw: 1.05, segs: isSmall ? 64 : 96 },
        { r: baseR * 0.78, tiltX: 1.08, tiltZ: 0.14, alpha: 0.26, lw: 0.9, segs: isSmall ? 56 : 84 },
        { r: baseR * 0.56, tiltX: -0.22, tiltZ: -0.92, alpha: 0.3, lw: 0.85, segs: isSmall ? 48 : 72 },
      ];

      for (let i = 0; i < rings.length; i++) {
        const ring = rings[i];
        const phase = timeSec * (0.09 + i * 0.03) * (i % 2 === 0 ? 1 : -1);
        ctx.beginPath();
        for (let s = 0; s <= ring.segs; s++) {
          const a = (s / ring.segs) * Math.PI * 2;
          const x0 = Math.cos(a) * ring.r;
          const y0 = Math.sin(a) * ring.r * 0.96;
          const z0 = Math.sin(a * 2 + phase) * baseR * 0.06;

          const cosZ = Math.cos(ring.tiltZ);
          const sinZ = Math.sin(ring.tiltZ);
          const xz = x0 * cosZ - y0 * sinZ;
          const yz = x0 * sinZ + y0 * cosZ;

          const cosTX = Math.cos(ring.tiltX);
          const sinTX = Math.sin(ring.tiltX);
          const yt = yz * cosTX - z0 * sinTX;
          const zt = yz * sinTX + z0 * cosTX;

          const rot = rotateXY(xz, yt, zt, rx, ry + phase * 0.45);
          const p = project(rot.x, rot.y, rot.z, fov, cx, cy);
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = `rgba(245, 245, 243, ${ring.alpha})`;
        ctx.lineWidth = ring.lw;
        ctx.stroke();
      }

      // Sculptural harmonic shell ribs (meridians)
      const ribCount = isSmall ? 4 : 6;
      for (let r = 0; r < ribCount; r++) {
        const lat = (r / ribCount) * Math.PI;
        const cosL = Math.cos(lat);
        const sinL = Math.sin(lat);
        ctx.beginPath();
        const segs = isSmall ? 48 : 68;
        for (let s = 0; s <= segs; s++) {
          const a = (s / segs) * Math.PI * 2;
          const ripple = 1 + Math.sin(a * 3 + timeSec * 0.55 + r) * 0.04;
          const rad = baseR * 0.72 * ripple;
          const x = Math.cos(a) * rad * cosL;
          const y = Math.sin(a) * rad;
          const z = Math.cos(a) * rad * sinL;
          const rot = rotateXY(x, y, z, rx * 0.85, ry * 1.15);
          const p = project(rot.x, rot.y, rot.z, fov, cx, cy);
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = `rgba(245, 245, 243, ${0.09 + (r % 2) * 0.05})`;
        ctx.lineWidth = 0.75;
        ctx.stroke();
      }

      // Project particles and draw subtle neural filaments between near neighbors
      const projected: Array<{ x: number; y: number; z: number; depth: number; size: number; alpha: number; band: number }> = [];
      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        const theta = pt.theta + timeSec * pt.speed;
        const pulse = 1 + Math.sin(timeSec * 0.9 + pt.phi * 3) * 0.035;
        const r = baseR * pt.radius * pulse;
        const sinP = Math.sin(pt.phi);
        const x = r * sinP * Math.cos(theta);
        const y = r * Math.cos(pt.phi);
        const z = r * sinP * Math.sin(theta);

        const rot = rotateXY(x, y, z, rx, ry);
        const proj = project(rot.x, rot.y, rot.z, fov, cx, cy);
        projected.push({
          x: proj.x,
          y: proj.y,
          z: proj.z,
          depth: proj.depth,
          size: pt.size,
          alpha: pt.alpha,
          band: pt.band,
        });
      }

      // Subtle filament connections (sparse, precision hairline)
      const connectStep = isSmall ? 4 : 3;
      const maxDistSq = Math.pow(baseR * (isSmall ? 0.34 : 0.28), 2);
      ctx.lineWidth = 0.5;
      for (let i = 0; i < projected.length; i += connectStep) {
        const a = projected[i];
        if (a.z > baseR * 0.55) continue;
        for (let j = i + connectStep; j < Math.min(i + 24, projected.length); j += connectStep) {
          const b = projected[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < maxDistSq) {
            const strength = (1 - dSq / maxDistSq) * 0.14;
            ctx.strokeStyle = `rgba(245, 245, 243, ${strength.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      // Depth-sort particles back to front
      projected.sort((a, b) => b.z - a.z);
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        const depthFade = Math.max(0.14, Math.min(1, (p.depth - 0.62) * 1.9));
        const r = Math.max(0.55, p.size * p.depth * (p.band === 2 ? 1.08 : 0.95));
        ctx.fillStyle = `rgba(245, 245, 243, ${(p.alpha * depthFade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Precision central nucleus ring & dot
      const corePulse = 1 + Math.sin(timeSec * 1.35) * 0.06;
      ctx.strokeStyle = "rgba(245, 245, 243, 0.36)";
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 0.16 * corePulse, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2 * corePulse, 0, Math.PI * 2);
      ctx.fill();
    };

    const tick = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      // Frame-rate independent smoothing for consistent feel across 60–120Hz displays.
      const ease = 1 - Math.exp(-3.8 * dt);
      pointer.x += (pointer.tx - pointer.x) * ease;
      pointer.y += (pointer.ty - pointer.y) * ease;

      drawFrame(elapsed);
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (running || reducedMotion || !isVisible || !pageVisible) return;
      running = true;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const stop = () => {
      running = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isFinePointer) return;
      const rect = canvas.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      pointer.tx = Math.max(-1, Math.min(1, nx));
      pointer.ty = Math.max(-1, Math.min(1, ny));
    };

    const handlePointerLeave = () => {
      pointer.tx = 0;
      pointer.ty = 0;
    };

    const handleScroll = () => {
      const y = window.scrollY;
      scrollFactor = Math.max(0, Math.min(1, y / Math.max(1, window.innerHeight)));
    };

    const handleVisibility = () => {
      pageVisible = !document.hidden;
      if (pageVisible && isVisible) start();
      else stop();
    };

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
        if (isVisible && pageVisible) start();
        else stop();
      },
      { threshold: 0.05 },
    );
    io.observe(canvas);

    resize();
    drawFrame(0);

    window.addEventListener("resize", resize, { passive: true });
    window.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("visibilitychange", handleVisibility);
    if (isFinePointer && !reducedMotion) {
      window.addEventListener("pointermove", handlePointerMove, { passive: true });
      document.addEventListener("pointerleave", handlePointerLeave);
    }

    if (!reducedMotion) {
      start();
    }

    return () => {
      stop();
      io.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", handleScroll);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (isFinePointer) {
        window.removeEventListener("pointermove", handlePointerMove);
        document.removeEventListener("pointerleave", handlePointerLeave);
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`orv-core-canvas ${className}`}
      aria-hidden="true"
    />
  );
}
