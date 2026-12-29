import { useEffect, useRef } from 'react';
import { useConsoleStore, type GrainPourEvent } from '../stores/console-store.js';

interface GrainParticle {
  ch: string;
  startAt: number;
  duration: number;
  jitterX: number;
  rxSeed: number;
  rySeed: number;
  rzSeed: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  depthSeed: number;
  caught: boolean;
}

interface GrainStream {
  agentId: string;
  offsetX: number;
  startY: number;
  color: string;
  glow: string;
  ring: string;
  chipEl: HTMLElement;
  particles: GrainParticle[];
}

interface ImpactRing {
  x: number;
  y: number;
  color: string;
  age: number;
  life: number;
}

interface BucketSpring {
  compress: number;
  vel: number;
  glow: number;
  glowColor: string;
  el: HTMLElement;
}

const TONE_PALETTE: Record<
  GrainPourEvent['tone'],
  { color: string; glow: string; ring: string }
> = {
  cyan: {
    color: '#7dd3fc',
    glow: 'rgba(56, 189, 248, 0.85)',
    ring: 'rgba(56, 189, 248, 0.5)',
  },
  emerald: {
    color: '#6ee7b7',
    glow: 'rgba(16, 185, 129, 0.85)',
    ring: 'rgba(52, 211, 153, 0.5)',
  },
  amber: {
    color: '#fcd34d',
    glow: 'rgba(245, 158, 11, 0.90)',
    ring: 'rgba(251, 191, 36, 0.55)',
  },
};

const MAX_CONCURRENT_STREAMS = 10;
const MAX_TILT_RAD = (62 * Math.PI) / 180;
const MAX_BALLOON_SQUASH = 0.12;
const SPRING_STIFFNESS = 285;
const SPRING_DAMPING = 18;

interface GrainPourOverlayProps {
  containerRef: React.RefObject<HTMLElement | null>;
}

/**
 * 原生 HTML5 Canvas 2D“谷粒入桶”汇流特效浮层：
 * - 沿用多方向动态弧线路径；
 * - 持续时长与消息字数同步，直至最后一字落下；
 * - 每粒字符具备独立随机 3D 三轴空间翻滚透视与受光闪烁；
 * - 落字对图标施加「底边锚定 + 顶部下压 + 两侧腰鼓」气球弹簧形变，停落立刻回弹。
 */
export function GrainPourOverlay({ containerRef }: GrainPourOverlayProps) {
  const { grainEffectEnabled, subscribeGrainPour } = useConsoleStore();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!grainEffectEnabled) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const streams: GrainStream[] = [];
    const rings: ImpactRing[] = [];
    const springs = new Map<string, BucketSpring>();
    let rafId = 0;
    let lastTime = performance.now();
    let directionFlip = 0;

    const getBucketEl = (chipEl: HTMLElement): HTMLElement =>
      chipEl.querySelector<HTMLElement>('[data-grain-bucket]') ?? chipEl;

    const getSpring = (agentId: string, chipEl: HTMLElement): BucketSpring => {
      const el = getBucketEl(chipEl);
      let sp = springs.get(agentId);
      if (!sp) {
        sp = { compress: 0, vel: 0, glow: 0, glowColor: TONE_PALETTE.cyan.ring, el };
        springs.set(agentId, sp);
      } else {
        sp.el = el;
      }
      return sp;
    };

    const resetBucketStyles = (el: HTMLElement) => {
      el.style.transform = '';
      el.style.borderRadius = '';
      el.style.boxShadow = '';
    };

    const renderFrame = (now: number) => {
      const canvas = canvasRef.current;
      const host = containerRef.current;
      if (!canvas || !host) {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.032, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const dpr = window.devicePixelRatio || 1;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = 0;
        return;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const hostRect = host.getBoundingClientRect();

      let writeIdx = 0;
      for (let i = 0; i < streams.length; i += 1) {
        const stream = streams[i]!;
        if (!stream.chipEl.isConnected) continue;

        const bucketEl = getBucketEl(stream.chipEl);
        const bucketRect = bucketEl.getBoundingClientRect();
        const targetX = bucketRect.left - hostRect.left + bucketRect.width / 2;
        const targetY = bucketRect.top - hostRect.top + 3;
        const targetVisible =
          targetX >= -16 && targetX <= w + 16 && targetY >= 40 && targetY <= h + 16;

        const startX = Math.max(14, Math.min(w - 14, targetX + stream.offsetX));
        const ctrlX = targetX + stream.offsetX * 0.32;
        const ctrlY = Math.max(24, targetY * 0.55);

        let anyAlive = false;

        for (const pt of stream.particles) {
          const elapsed = now - pt.startAt;
          if (elapsed < 0) {
            anyAlive = true;
            continue;
          }
          const rawT = elapsed / pt.duration;
          if (rawT >= 1) {
            if (!pt.caught && targetVisible) {
              pt.caught = true;
              const sp = getSpring(stream.agentId, stream.chipEl);
              sp.vel += (MAX_BALLOON_SQUASH - sp.compress) * 32;
              sp.compress = Math.min(
                MAX_BALLOON_SQUASH,
                sp.compress + MAX_BALLOON_SQUASH * 0.34,
              );
              sp.glow = Math.min(1, sp.glow + 0.52);
              sp.glowColor = stream.ring;
              if (rings.length < 18) {
                rings.push({ x: targetX, y: targetY, color: stream.ring, age: 0, life: 0.26 });
              }
            }
            continue;
          }

          anyAlive = true;
          if (!targetVisible) continue;

          const t = rawT * rawT * 0.55 + rawT * 0.45;
          const inv = 1 - t;
          const x =
            inv * inv * startX +
            2 * inv * t * ctrlX +
            t * t * targetX +
            pt.jitterX * (1 - t);
          const y = inv * inv * stream.startY + 2 * inv * t * ctrlY + t * t * targetY;

          const depthBoost = 1 + pt.depthSeed * 0.16 * (1 - rawT);
          const fontSize = (15.5 - (15.5 - 6.8) * rawT) * depthBoost;
          const baseAlpha =
            rawT < 0.12 ? rawT / 0.12 : rawT > 0.85 ? (1 - rawT) / 0.15 : 0.98;

          // 3D 三轴欧拉角透视投影 (Rz * Ry * Rx) + 左前光源法线明暗
          const rx = pt.rxSeed * MAX_TILT_RAD + pt.spinX * (MAX_TILT_RAD * 0.75) * rawT;
          const ry = pt.rySeed * MAX_TILT_RAD + pt.spinY * (MAX_TILT_RAD * 0.85) * rawT;
          const rz = pt.rzSeed * (MAX_TILT_RAD * 0.65) + pt.spinZ * (MAX_TILT_RAD * 0.5) * rawT;

          const cx = Math.cos(rx);
          const sx = Math.sin(rx);
          const cy = Math.cos(ry);
          const sy = Math.sin(ry);
          const cz = Math.cos(rz);
          const sz = Math.sin(rz);

          const ux = cy * cz;
          const uy = cy * sz;
          const uz = -sy;

          const vx = sx * sy * cz - cx * sz;
          const vy = sx * sy * sz + cx * cz;
          const vz = sx * cy;

          const nx = uy * vz - uz * vy;
          const ny = uz * vx - ux * vz;
          const nz = ux * vy - uy * vx;
          const lightDot = nx * -0.45 + ny * -0.55 + nz * 0.7;
          const lightAlpha =
            0.42 + 0.58 * Math.min(1, Math.abs(lightDot) * 0.95 + Math.abs(nz) * 0.25);

          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, baseAlpha * lightAlpha));
          ctx.translate(x, y);
          const persp = 1 + nz * 0.08;
          ctx.transform(ux * persp, uy * persp, vx * persp, vy * persp, 0, 0);
          ctx.font = `700 ${fontSize.toFixed(1)}px "SF Mono", "PingFang SC", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.shadowColor = stream.glow;
          ctx.shadowBlur = (lightDot > 0.35 ? 8 : 4) * (1 - rawT * 0.35);
          ctx.fillStyle = lightDot > 0.62 ? '#ffffff' : stream.color;
          ctx.fillText(pt.ch, 0, 0);
          ctx.restore();
        }

        if (anyAlive) {
          streams[writeIdx] = stream;
          writeIdx += 1;
        }
      }
      streams.length = writeIdx;

      let ringWrite = 0;
      for (let i = 0; i < rings.length; i += 1) {
        const r = rings[i]!;
        r.age += dt;
        if (r.age >= r.life) continue;
        rings[ringWrite++] = r;
        const p = r.age / r.life;
        ctx.save();
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = (1 - p) * 0.78;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, 4 + p * 12, 1.5 + p * 3.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      rings.length = ringWrite;

      let anySpringActive = false;
      for (const [agentId, sp] of springs.entries()) {
        if (!sp.el.isConnected) {
          springs.delete(agentId);
          continue;
        }
        const accel = -SPRING_STIFFNESS * sp.compress - SPRING_DAMPING * sp.vel;
        sp.vel += accel * dt;
        sp.compress += sp.vel * dt;
        sp.glow = Math.max(0, sp.glow - dt * 3.4);

        const active =
          Math.abs(sp.compress) > 0.001 || Math.abs(sp.vel) > 0.012 || sp.glow > 0.01;
        if (active) {
          anySpringActive = true;
          const scaleY = 1 - sp.compress;
          const scaleX = 1 + sp.compress * 1.15;
          sp.el.style.transform = `scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;
          const topRx = (9 + sp.compress * 36).toFixed(1);
          const topRy = Math.max(3.5, 9 - sp.compress * 26).toFixed(1);
          const botRx = (9 + sp.compress * 24).toFixed(1);
          const botRy = (9 - sp.compress * 9).toFixed(1);
          sp.el.style.borderRadius = `${topRx}px ${topRx}px ${botRx}px ${botRx}px / ${topRy}px ${topRy}px ${botRy}px ${botRy}px`;
          sp.el.style.boxShadow =
            sp.glow > 0.02 ? `0 0 ${Math.round(14 * sp.glow)}px ${sp.glowColor}` : '';
        } else {
          resetBucketStyles(sp.el);
          springs.delete(agentId);
        }
      }

      if (streams.length > 0 || rings.length > 0 || anySpringActive) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        rafId = 0;
        ctx.clearRect(0, 0, w, h);
      }
    };

    const unsubscribe = subscribeGrainPour((ev) => {
      const host = containerRef.current;
      if (!host) return;
      const chipEl = host.querySelector<HTMLElement>(`[data-testid="launcher-chip-${ev.agentId}"]`);
      if (!chipEl) return;

      const chipRect = chipEl.getBoundingClientRect();
      if (chipRect.width === 0 || chipRect.height === 0) return;

      const sign = directionFlip % 2 === 0 ? -1 : 1;
      directionFlip += 1;
      const magnitude = 68 + (directionFlip % 3) * 28;
      const offsetX = sign * magnitude;

      const chars = Array.from(ev.text.replace(/\s+/g, '')).slice(0, 220);
      if (chars.length === 0) return;

      const baseCadence = 34;
      const cadence =
        chars.length <= 45
          ? baseCadence
          : Math.max(18, Math.round(baseCadence * (1 - Math.min(0.42, (chars.length - 45) / 280))));
      const flightMs = 700;

      const palette = TONE_PALETTE[ev.tone];
      const now = performance.now();
      const particles: GrainParticle[] = chars.map((ch, idx) => ({
        ch,
        startAt: now + idx * cadence,
        duration: flightMs + (idx % 3) * 24,
        jitterX: Math.sin(idx * 1.9) * 3,
        rxSeed: (Math.random() * 2 - 1) * 0.85 + Math.cos(idx * 2.13) * 0.15,
        rySeed: (Math.random() * 2 - 1) * 0.85 + Math.sin(idx * 1.77) * 0.15,
        rzSeed: (Math.random() * 2 - 1) * 0.7,
        spinX: (Math.random() * 2 - 1) * 1.6,
        spinY: (Math.random() * 2 - 1) * 1.9,
        spinZ: (Math.random() * 2 - 1) * 1.1,
        depthSeed: Math.random() * 2 - 1,
        caught: false,
      }));

      if (streams.length >= MAX_CONCURRENT_STREAMS) {
        streams.shift();
      }
      streams.push({
        agentId: ev.agentId,
        offsetX,
        startY: -12,
        color: palette.color,
        glow: palette.glow,
        ring: palette.ring,
        chipEl,
        particles,
      });

      if (!rafId) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(renderFrame);
      }
    });

    return () => {
      unsubscribe();
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const sp of springs.values()) {
        resetBucketStyles(sp.el);
      }
      springs.clear();
    };
  }, [containerRef, grainEffectEnabled, subscribeGrainPour]);

  if (!grainEffectEnabled) return null;

  return (
    <canvas
      ref={canvasRef}
      data-testid="grain-pour-canvas"
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none z-20"
    />
  );
}
