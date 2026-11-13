// The film's motion language: springs instead of fixed eases, devices posed
// in 3D and always drifting, a directional blur on fast moves, words that
// land on the beat, and UI chips that pop off the screen.
import type { CSSProperties, ReactNode } from "react";
import { useId } from "react";
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame } from "remotion";
import { font, headingStyle } from "../brand/fonts";
import { color, EASE } from "../brand/tokens";
import { capSize, capSrc, clamp, Sfx } from "./kit";

/* ---------------------------------------------------------------- springs */

export const SPRING = {
  /** UI pops: quick, with a small overshoot. */
  snap: { damping: 14, stiffness: 190, mass: 0.7 },
  /** Devices and the camera: weighty, settles without bouncing. */
  smooth: { damping: 22, stiffness: 95, mass: 1 },
  /** Badges and the ×: a livelier bounce. */
  bounce: { damping: 9, stiffness: 160, mass: 0.6 },
} as const;
export type Feel = keyof typeof SPRING;

/** 0 → 1 (with any overshoot) from frame `at`; 0 before it. */
export function sp(frame: number, at: number, feel: Feel = "snap") {
  return frame < at ? 0 : spring({ frame: frame - at, fps: 30, config: SPRING[feel] });
}

/** 0 → 1 → 0 around frame `at`: a push that comes back. */
export function bump(frame: number, at: number, rise = 8, fall = 22) {
  return interpolate(frame - at, [-rise, 0, fall], [0, 1, 0], { ...clamp, easing: Easing.inOut(Easing.sin) });
}

/* ------------------------------------------------------------------ poses */

export interface Pose {
  x: number;
  y: number;
  z: number;
  s: number;
  rx: number;
  ry: number;
  rz: number;
}
export const P = (p: Partial<Pose> = {}): Pose => ({ x: 0, y: 0, z: 0, s: 1, rx: 0, ry: 0, rz: 0, ...p });
const KEYS = ["x", "y", "z", "s", "rx", "ry", "rz"] as const;
export function mix(a: Pose, b: Pose, t: number): Pose {
  const o = { ...a };
  for (const k of KEYS) o[k] = a[k] + (b[k] - a[k]) * t;
  return o;
}
export function plus(a: Pose, b: Partial<Pose>): Pose {
  const o = { ...a };
  for (const k of KEYS) if (b[k] !== undefined) o[k] = k === "s" ? a.s * (b.s as number) : a[k] + (b[k] as number);
  return o;
}
export const tf = (p: Pose) =>
  `translate3d(${p.x}px, ${p.y}px, ${p.z}px) rotateX(${p.rx}deg) rotateY(${p.ry}deg) rotateZ(${p.rz}deg) scale(${p.s})`;

/**
 * A pose over time: from each key's frame it springs towards that key's pose,
 * starting from wherever the previous moves had got to, so a new move can
 * begin before the last has settled and the motion never jumps. A number in
 * place of a spring is an eased move of that many frames, for handoffs that
 * must land exactly on a frame.
 */
export function poseAt(frame: number, keys: readonly (readonly [number, Pose, (Feel | number)?])[]) {
  let p = keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [at, target, feel] = keys[i];
    if (frame < at) break;
    const t = typeof feel === "number" ? interpolate(frame, [at, at + feel], [0, 1], { ...clamp, easing: EASE.run }) : sp(frame, at, feel ?? "smooth");
    p = mix(p, target, t);
  }
  return p;
}

/** A slow, never-repeating hand-held drift, scaled by `amt` (0 = still). */
export const drift = (frame: number, amt: number): Partial<Pose> => ({
  rx: Math.sin(frame / 47) * 2.2 * amt,
  ry: Math.sin(frame / 37 + 1) * 4 * amt,
  rz: Math.sin(frame / 59 + 2) * 0.8 * amt,
  y: Math.sin(frame / 31) * 10 * amt,
});

/**
 * Something placed by its centre and posed in 3D. `blur` smears it along its
 * direction of travel ([x, y] px), the way a camera shutter would.
 */
export function Placed({
  cx,
  cy,
  w,
  h,
  pose,
  blur,
  children,
  style,
}: {
  cx: number;
  cy: number;
  w: number;
  h: number;
  pose: Pose;
  blur?: readonly [number, number];
  children: ReactNode;
  style?: CSSProperties;
}) {
  const id = `mb${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const on = blur && (blur[0] > 0.6 || blur[1] > 0.6);
  return (
    <>
      {on && (
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <filter id={id} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={`${blur[0]} ${blur[1]}`} />
          </filter>
        </svg>
      )}
      <div
        style={{
          position: "absolute",
          left: cx - w / 2,
          top: cy - h / 2,
          width: w,
          height: h,
          transform: tf(pose),
          transformStyle: on ? undefined : "preserve-3d",
          filter: on ? `url(#${id})` : undefined,
          ...style,
        }}
      >
        {children}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ words */

/** [text, frame it lands, accent?] */
export type Word = readonly [string, number, boolean?];

/**
 * Words that land one by one: each springs down from a little larger and
 * blurred into sharp focus. They leave by rolling up, or by flying through
 * the camera (`exit: "zoom"`).
 */
export function Words({
  lines,
  out,
  size,
  tone = "forest",
  align = "center",
  exit = "up",
  style,
}: {
  lines: readonly (readonly Word[])[];
  out?: number;
  size: number;
  tone?: "forest" | "cream";
  align?: "center" | "left";
  exit?: "up" | "zoom";
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const ink = tone === "forest" ? color.forest : color.cream;
  const accent = tone === "forest" ? "#6f8a73" : color.sage;
  if (out !== undefined && frame > out + 16) return null;
  let n = 0;
  return (
    <div style={{ position: "absolute", ...style }}>
      {lines.map((line, li) => (
        <div
          key={li}
          style={{
            ...headingStyle(size),
            display: "flex",
            justifyContent: align === "center" ? "center" : "flex-start",
            gap: size * 0.24,
            whiteSpace: "nowrap",
            lineHeight: 1.04,
          }}
        >
          {line.map(([text, at, acc]) => {
            const k = n++;
            const p = sp(frame, at, "snap");
            const q = out === undefined ? 0 : interpolate(frame, [out + k, out + k + 9], [0, 1], { ...clamp, easing: EASE.exit });
            const settle = Math.min(1, p);
            const t =
              exit === "zoom"
                ? `scale(${(1.22 - 0.22 * p) * (1 + q * 1.8)})`
                : `translateY(${(1 - p) * 0.42 - q * 0.6}em) scale(${1.22 - 0.22 * p})`;
            return (
              <span
                key={k}
                style={{
                  display: "inline-block",
                  color: acc ? accent : ink,
                  opacity: Math.min(1, p * 1.8) * (1 - q),
                  transform: t,
                  filter: `blur(${(1 - settle) * 16 + q * 14}px)`,
                }}
              >
                {text}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** A two-line caption whose words land three frames apart; the last line in the accent. */
export function caption(a: string, b: string, at: number): Word[][] {
  const words = (s: string, from: number, acc: boolean) => s.split(" ").map((w, i): Word => [w, from + i * 3, acc]);
  const first = words(a, at, false);
  return [first, words(b, at + first.length * 3 + 2, true)];
}

/** The site's index eyebrow ("01 — The website"), sliding in on a spring. */
export function Eyebrow({ text, at, out, size, tone = "forest", style }: { text: string; at: number; out?: number; size: number; tone?: "forest" | "cream"; style?: CSSProperties }) {
  const frame = useCurrentFrame();
  const p = sp(frame, at, "smooth");
  const q = out === undefined ? 0 : interpolate(frame, [out, out + 10], [0, 1], { ...clamp, easing: EASE.exit });
  if (p <= 0 || q >= 1) return null;
  return (
    <div
      style={{
        position: "absolute",
        fontFamily: font.display,
        fontWeight: 600,
        fontSize: size,
        letterSpacing: "0.28em",
        textTransform: "uppercase",
        color: tone === "forest" ? color.forestLight : color.sand,
        opacity: Math.min(1, p) * (1 - q),
        transform: `translateY(${(1 - p) * 24 - q * 16}px)`,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {text}
    </div>
  );
}

/** Huge outlined type sliding behind everything, for depth. */
export function Marquee({ text, top, size, from, to, speed, dir }: { text: string; top: number; size: number; from: number; to: number; speed: number; dir: 1 | -1 }) {
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [from, from + 10, to - 10, to], [0, 1, 1, 0], clamp);
  if (fade <= 0) return null;
  return (
    <div
      style={{
        position: "absolute",
        top,
        left: 0,
        whiteSpace: "nowrap",
        fontFamily: font.wide,
        fontWeight: 900,
        fontStretch: "125%",
        fontSize: size,
        lineHeight: 1,
        letterSpacing: "-0.02em",
        color: "transparent",
        WebkitTextStroke: `2px rgba(16,46,45,0.16)`,
        opacity: fade,
        transform: `translateX(${-1200 + dir * (frame - from) * speed}px)`,
      }}
    >
      {`${text} · `.repeat(5)}
    </div>
  );
}

/* ------------------------------------------------------------------ chips */

export type ChipIcon = "check" | "dot" | string;

/** A small white UI card that pops off the screen and floats while it is read. */
export function Chip({
  at,
  out,
  x,
  y,
  label,
  icon = "dot",
  size = 30,
  anchor = "center",
  sound = true,
}: {
  at: number;
  out: number;
  x: number;
  y: number;
  label: string;
  icon?: ChipIcon;
  size?: number;
  anchor?: "left" | "center" | "right";
  sound?: boolean;
}) {
  const frame = useCurrentFrame();
  const pop = sound ? <Sfx at={at} name="pop" volume={0.4} /> : null;
  if (frame < at || frame > out + 10) return pop;
  const p = sp(frame, at, "snap");
  const q = interpolate(frame, [out, out + 9], [0, 1], { ...clamp, easing: EASE.exit });
  const d = size * 1.5;
  const shift = anchor === "center" ? "-50%" : anchor === "right" ? "-100%" : "0%";
  return (
    <>
      {pop}
      <div
        style={{
          position: "absolute",
          left: x,
          top: y,
          display: "flex",
          alignItems: "center",
          gap: size * 0.45,
          padding: `${size * 0.42}px ${size * 0.9}px ${size * 0.42}px ${size * 0.42}px`,
          borderRadius: 999,
          background: "rgba(255,255,255,0.96)",
          boxShadow: `0 ${size * 0.8}px ${size * 1.8}px -${size * 0.4}px rgba(16,46,45,0.38), 0 0 0 1px rgba(16,46,45,0.06)`,
          fontFamily: font.body,
          fontWeight: 600,
          fontSize: size,
          color: color.forest,
          whiteSpace: "nowrap",
          opacity: Math.min(1, p * 2) * (1 - q),
          transform: `translate(${shift}, -50%) translateY(${(1 - p) * 40 + Math.sin((frame - at) / 11) * 5}px) scale(${(0.6 + 0.4 * p) * (1 - q * 0.3)}) rotate(${(1 - p) * -6}deg)`,
          zIndex: 20,
        }}
      >
        <div
          style={{
            width: d,
            height: d,
            borderRadius: d,
            flex: "none",
            background: icon === "check" ? color.forest : "#e7ebe6",
            color: icon === "check" ? color.cream : color.forest,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: font.display,
            fontSize: size * 0.8,
            fontWeight: 700,
          }}
        >
          {icon === "check" ? (
            <svg viewBox="0 0 24 24" width={d * 0.55} height={d * 0.55} fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          ) : icon === "dot" ? (
            <div style={{ width: d * 0.32, height: d * 0.32, borderRadius: d, background: color.sage }} />
          ) : (
            icon
          )}
        </div>
        {label}
      </div>
    </>
  );
}

/** A ring that bursts outward from a point. */
export function Ring({ at, x, y, size, tone = "forest", width = 3 }: { at: number; x: number; y: number; size: number; tone?: "forest" | "cream" | "sage"; width?: number }) {
  const frame = useCurrentFrame();
  const t = frame - at;
  if (t < 0 || t > 28) return null;
  const p = interpolate(t, [0, 28], [0, 1], { ...clamp, easing: EASE.settle });
  const ink = tone === "forest" ? "rgba(16,46,45,0.5)" : tone === "sage" ? "rgba(138,158,140,0.8)" : "rgba(242,240,235,0.9)";
  return (
    <div
      style={{
        position: "absolute",
        left: x - size / 2,
        top: y - size / 2,
        width: size,
        height: size,
        borderRadius: size,
        border: `${width}px solid ${ink}`,
        opacity: 1 - p,
        transform: `scale(${0.2 + p})`,
        zIndex: 25,
      }}
    />
  );
}

/** The big success tick: a forest disc that bounces in and draws its check. */
export function Success({ at, out, x, y, size }: { at: number; out: number; x: number; y: number; size: number }) {
  const frame = useCurrentFrame();
  const chime = <Sfx at={at} name="chime" volume={0.55} />;
  if (frame < at || frame > out + 12) return chime;
  const p = sp(frame, at, "bounce");
  const draw = interpolate(frame, [at + 5, at + 15], [0, 1], { ...clamp, easing: EASE.settle });
  const q = interpolate(frame, [out, out + 10], [0, 1], { ...clamp, easing: EASE.exit });
  return (
    <>
      {chime}
      <Ring at={at + 2} x={x} y={y} size={size * 1.9} tone="sage" width={size * 0.03} />
      <Ring at={at + 7} x={x} y={y} size={size * 2.5} tone="sage" width={size * 0.02} />
      <div
        style={{
          position: "absolute",
          left: x - size / 2,
          top: y - size / 2,
          width: size,
          height: size,
          borderRadius: size,
          background: color.forest,
          boxShadow: `0 ${size * 0.25}px ${size * 0.5}px -${size * 0.1}px rgba(16,46,45,0.55)`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          opacity: 1 - q,
          transform: `scale(${p * (1 - q * 0.4)})`,
          zIndex: 26,
        }}
      >
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="none" stroke={color.cream} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - draw} />
        </svg>
      </div>
    </>
  );
}

/** A progress card whose number counts up as its bar fills. */
export function Meter({ at, out, x, y, width, label, stage, value }: { at: number; out: number; x: number; y: number; width: number; label: string; stage: string; value: number }) {
  const frame = useCurrentFrame();
  const pop = <Sfx at={at} name="pop" volume={0.4} />;
  if (frame < at || frame > out + 10) return pop;
  const p = sp(frame, at, "snap");
  const fill = interpolate(frame, [at + 6, at + 30], [0, value], { ...clamp, easing: EASE.settle });
  const q = interpolate(frame, [out, out + 9], [0, 1], { ...clamp, easing: EASE.exit });
  const u = width / 600;
  return (
    <>
      {pop}
      <div
        style={{
          position: "absolute",
          left: x - width / 2,
          top: y,
          width,
          padding: `${30 * u}px ${36 * u}px`,
          borderRadius: 34 * u,
          background: "rgba(255,255,255,0.97)",
          boxShadow: `0 ${30 * u}px ${70 * u}px -${16 * u}px rgba(16,46,45,0.45), 0 0 0 1px rgba(16,46,45,0.06)`,
          opacity: Math.min(1, p * 2) * (1 - q),
          transform: `translateY(${(1 - p) * 60}px) scale(${0.85 + 0.15 * p})`,
          zIndex: 22,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <div>
            <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 20 * u, letterSpacing: "0.24em", textTransform: "uppercase", color: color.mutedForeground }}>{label}</div>
            <div style={{ fontFamily: font.heading, fontWeight: 600, fontSize: 40 * u, letterSpacing: "-0.03em", color: color.forest, marginTop: 6 * u }}>{stage}</div>
          </div>
          <div style={{ fontFamily: font.heading, fontWeight: 700, fontSize: 92 * u, letterSpacing: "-0.05em", color: color.forest, fontVariantNumeric: "tabular-nums" }}>
            {Math.round(fill)}
            <span style={{ fontSize: 44 * u, color: "#6f8a73" }}>%</span>
          </div>
        </div>
        <div style={{ marginTop: 20 * u, height: 16 * u, borderRadius: 16 * u, background: "#e7ebe6", overflow: "hidden" }}>
          <div style={{ width: `${fill}%`, height: "100%", borderRadius: 16 * u, background: `linear-gradient(90deg, ${color.sage}, ${color.forest})` }} />
        </div>
      </div>
    </>
  );
}

/* --------------------------------------------------------------- layouts */

/**
 * Cover flow: items on a row, the one at `index` facing the camera, the
 * rest turned away and set back. `index` is fractional while it moves.
 */
export function Coverflow({
  count,
  index,
  spacing,
  cx,
  cy,
  w,
  h,
  render,
  hide,
  angle = 44,
  depth = 340,
}: {
  count: number;
  index: number;
  spacing: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  render: (i: number) => ReactNode;
  hide?: (i: number) => boolean;
  angle?: number;
  depth?: number;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const d = i - index;
        if (Math.abs(d) > 2.6 || hide?.(i)) return null;
        const c = Math.max(-1, Math.min(1, d));
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: cx - w / 2,
              top: cy - h / 2,
              width: w,
              height: h,
              transform: `translate3d(${d * spacing}px, 0, ${-Math.abs(d) * depth}px) rotateY(${-c * angle}deg)`,
              zIndex: 100 - Math.round(Math.abs(d) * 10),
              opacity: interpolate(Math.abs(d), [1.8, 2.5], [1, 0], clamp),
            }}
          >
            {render(i)}
          </div>
        );
      })}
    </>
  );
}

/** A tilted wall of screens in columns, drifting in opposite directions. */
export function Wall({ ids, cols, tileW, tileH, gap, cx, cy, from, speed = 1.6 }: { ids: readonly string[]; cols: number; tileW: number; tileH: number; gap: number; cx: number; cy: number; from: number; speed?: number }) {
  const frame = useCurrentFrame();
  const rows = Math.ceil((ids.length * 2) / cols) + 1;
  const width = cols * tileW + (cols - 1) * gap;
  return (
    <div style={{ position: "absolute", left: cx - width / 2, top: cy - (rows * (tileH + gap)) / 2, width, display: "flex", gap }}>
      {Array.from({ length: cols }, (_, c) => (
        <div key={c} style={{ display: "flex", flexDirection: "column", gap, transform: `translateY(${(c % 2 ? -1 : 1) * (frame - from) * speed + (c % 2 ? -tileH * 0.5 : 0)}px)` }}>
          {Array.from({ length: rows }, (_, r) => {
            const id = ids[(c * 3 + r * 5) % ids.length];
            const { w } = capSize(id);
            return (
              <div key={r} style={{ width: tileW, height: tileH, borderRadius: tileW * (w > 1000 ? 0.025 : 0.09), overflow: "hidden", boxShadow: "0 30px 60px -20px rgba(16,46,45,0.45)", background: color.white }}>
                <Img src={capSrc(id)} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top" }} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- brands */

const NPATEL = { lockup: 4546 / 1204, stacked: 1064 / 1030, mark: 899 / 656 } as const;

/** NPATEL Group's own logo (public/npatel, trimmed from the brand pack), in one of the film's two inks. */
export function NpatelLogo({ variant, width, ink, style }: { variant: keyof typeof NPATEL; width: number; ink: "cream" | "forest"; style?: CSSProperties }) {
  return <Img src={staticFile(`npatel/${variant}-${ink}.png`)} style={{ display: "block", width, height: width / NPATEL[variant], ...style }} />;
}

/** The cream ground with two soft glows that wander, so nothing is ever quite still. */
export function Backdrop() {
  const frame = useCurrentFrame();
  const a = { x: 80 + Math.sin(frame / 90) * 10, y: 10 + Math.cos(frame / 70) * 8 };
  const b = { x: 12 + Math.cos(frame / 80) * 10, y: 88 + Math.sin(frame / 60) * 8 };
  return (
    <AbsoluteFill
      style={{
        background:
          `radial-gradient(55% 40% at ${a.x}% ${a.y}%, rgba(138,158,140,0.28), transparent 70%),` +
          `radial-gradient(55% 38% at ${b.x}% ${b.y}%, rgba(212,201,181,0.55), transparent 70%), ${color.cream}`,
      }}
    />
  );
}
