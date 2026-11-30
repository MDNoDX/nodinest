"use client";
import { useEffect, useRef } from "react";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

/**
 * A glowing sphere of particles (canvas 2D, no library). It turns slowly,
 * breathes while idle, swirls while thinking and ripples with the voice:
 * `level()` returns the current loudness 0…1 (mic while listening, the reply
 * while speaking). The loudness is normalised to the voice's own recent peak,
 * so a quiet voice moves it as much as a loud one; the colour follows the
 * state (listening cool blue, thinking violet, speaking amber, paused dim).
 */
export function VoiceOrb({
  state,
  level,
  className,
}: {
  state: OrbState;
  level: () => number;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ state, level });
  useEffect(() => {
    live.current = { state, level };
  });

  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Points evenly spread over a sphere (Fibonacci lattice); fewer on a small orb.
    const N = c.getBoundingClientRect().width < 200 ? 420 : 1300;
    const pts = Array.from({ length: N }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / N;
      const r = Math.sqrt(1 - y * y);
      const a = i * Math.PI * (3 - Math.sqrt(5));
      return { x: Math.cos(a) * r, y, z: Math.sin(a) * r, seed: Math.random() * Math.PI * 2 };
    });
    let raf = 0;
    let t = 0;
    let rot = 0;
    let amp = 0;
    let peak = 0.15;
    let spin = 0.004;
    let last = performance.now();
    const COLORS: Record<OrbState, number[]> = {
      idle: [200, 140, 60],
      listening: [90, 190, 255],
      thinking: [170, 120, 255],
      speaking: [255, 150, 30],
    };
    const col = [255, 150, 30];
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const { width, height } = c.getBoundingClientRect();
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(c);

    const frame = () => {
      const { state: s, level: lv } = live.current;
      // The same speed at 60 and 120 Hz (dt in 60 Hz frames, capped after a pause).
      const now = performance.now();
      const dt = Math.min(3, (now - last) / 16.67);
      last = now;
      const raw = s === "speaking" || s === "listening" ? lv() : 0;
      peak = Math.max(peak * Math.pow(0.996, dt), raw, 0.06);
      const target = Math.min(1, (raw / peak) * 0.9);
      // Quick to rise with the voice, slower to fall.
      amp += (target - amp) * (target > amp ? 0.5 : 0.12) * Math.min(1, dt);
      spin += ((s === "thinking" ? 0.022 : s === "speaking" ? 0.009 : 0.004) - spin) * 0.05 * dt;
      t += (reduce ? 0.004 : 0.016) * dt;
      rot += (reduce ? spin * 0.25 : spin) * dt;
      const want = COLORS[s];
      for (let i = 0; i < 3; i++) col[i] += (want[i] - col[i]) * 0.06 * dt;
      const W = c.width;
      const H = c.height;
      const R = Math.min(W, H) * 0.3;
      g.clearRect(0, 0, W, H);
      // Soft glow behind the sphere.
      const glow = g.createRadialGradient(W / 2, H / 2, R * 0.2, W / 2, H / 2, R * 1.9);
      const [c0, c1, c2] = col.map(Math.round);
      glow.addColorStop(0, `rgba(${c0},${c1},${c2},${0.22 + amp * 0.35})`);
      glow.addColorStop(0.5, `rgba(${c0},${c1},${c2},0.06)`);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = glow;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = "lighter";
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const tilt = 0.35;
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);
      const breathe = 1 + Math.sin(t * 1.4) * 0.015;
      for (const p of pts) {
        // Ripples over the surface, stronger when the voice is loud.
        const wave =
          Math.sin(p.y * 6 + t * 3 + p.seed) * 0.5 +
          Math.sin(p.x * 5 - t * 2.3) * 0.35 +
          (s === "speaking" ? Math.sin(p.z * 9 + t * 7) * 0.25 : 0);
        const swirl = s === "thinking" ? Math.sin(p.seed + t * 4) * 0.04 : 0;
        const k = breathe + amp * 0.34 * wave + swirl;
        let x = p.x * cos - p.z * sin;
        let z = p.x * sin + p.z * cos;
        let y = p.y;
        const y2 = y * ct - z * st;
        z = y * st + z * ct;
        y = y2;
        x *= k;
        y *= k;
        z *= k;
        const depth = (z + 1.4) / 2.8; // 0 (back) … 1 (front)
        const persp = 1 / (1.9 - z * 0.45);
        const px = W / 2 + x * R * persp * 1.6;
        const py = H / 2 + y * R * persp * 1.6;
        const size = (0.6 + depth * 1.8) * (W / 600) * (1 + amp * 0.6);
        const hot = Math.max(0, Math.min(1, depth * 0.8 + amp * 0.4 + wave * 0.1));
        const r = Math.round(col[0] + (255 - col[0]) * hot * 0.5);
        const gg = Math.round(col[1] + (255 - col[1]) * hot * 0.5);
        const b = Math.round(col[2] + (255 - col[2]) * hot * 0.5);
        // Paused / idle: the sphere rests, dimmer.
        g.fillStyle = `rgba(${r},${gg},${b},${(0.12 + depth * 0.75) * (s === "idle" ? 0.6 : 1)})`;
        g.fillRect(px - size, py - size, size * 2, size * 2);
      }
      g.globalCompositeOperation = "source-over";
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={canvas} className={className} aria-hidden />;
}
