// The launch film's building blocks: real captures of the site and the
// client portal (scripts/capture-film.mjs) played in a phone or a browser
// window, with touches, a cursor and lifted cards.
//
// Every time here is an absolute frame of the composition. The music is
// 120 BPM (timeline.json): a beat is 15 frames, a bar 60.
import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Html5Audio, Img, interpolate, Sequence, spring, staticFile, useCurrentFrame } from "remotion";
import { font } from "../brand/fonts";
import { color, EASE } from "../brand/tokens";
import { PhoneFrame, phoneSize, StatusBar } from "../components/Phone";
import captures from "./captures.json";

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

type Pt = { x: number; y: number };
const SIZES = captures as unknown as Record<string, { w: number; h: number }> & { taps: Record<string, Pt> };
/** Where the capture script tapped on a screen, in CSS px. */
export const tapOn = (id: string): Pt => {
  const p = SIZES.taps[id];
  if (!p) throw new Error(`No recorded tap for ${id}: re-run npm run capture-film`);
  return p;
};
export const capSize = (id: string) => {
  const s = SIZES[id];
  if (!s || !("w" in s)) throw new Error(`No capture ${id}: run npm run capture-film`);
  return s;
};
export const capSrc = (id: string) => staticFile(`film/cap/${id}.jpg`);

/** A sound effect from public/film/sfx, starting at `at`. */
export function Sfx({ at, name, volume = 0.5 }: { at: number; name: "tap" | "key" | "pop" | "whoosh" | "swish" | "chime"; volume?: number }) {
  return (
    <Sequence from={at} durationInFrames={45} layout="none">
      <Html5Audio src={staticFile(`film/sfx/${name}.wav`)} volume={volume} />
    </Sequence>
  );
}

/* --------------------------------------------------------------- screens */

export interface Shot {
  id: string;
  at: number;
  /** Scroll positions in CSS px, reached at the frames in `span` (two or more, eased between). */
  scroll?: readonly number[];
  /** Frames the scroll keys fall on; default from `at` to the next shot. */
  span?: readonly number[];
  /** How it arrives: pushed in from the right (a new page), or a quick fade (the same page, changed). */
  enter?: "push" | "fade";
  /** The address bar while it is on screen. */
  url?: string;
}

const PUSH = 14;
const FADE = 5;

export function currentShot(shots: readonly Shot[], frame: number) {
  let i = 0;
  shots.forEach((sh, k) => {
    if (frame >= sh.at) i = k;
  });
  return i;
}

// The site's fixed navigation, which stays put while the page scrolls under
// it (measured on the local site; the desktop's centre tab hangs from the frame).
const FIXED: Record<"m" | "d", { x: number; y: number; w: number; h: number; r: string }[]> = {
  m: [
    { x: 16, y: 16, w: 87, h: 48, r: "16px" },
    { x: 326, y: 16, w: 48, h: 48, r: "16px" },
  ],
  d: [
    { x: 30, y: 26, w: 93, h: 51, r: "17px" },
    { x: 1218, y: 26, w: 182, h: 51, r: "17px" },
    { x: 445, y: 0, w: 453, h: 63, r: "0 0 17px 17px" },
  ],
};
const isSitePage = (id: string) => /\/(home|services|portfolio|about)$/.test(id);

function Page({ shot, s, scroll }: { shot: Shot; s: number; scroll: number }) {
  const { w, h } = capSize(shot.id);
  const src = capSrc(shot.id);
  const device = shot.id.startsWith("d/") ? "d" : "m";
  const site = isSitePage(shot.id);
  return (
    <>
      <Img src={src} style={{ position: "absolute", left: 0, top: 0, width: w * s, height: h * s, transform: `translateY(${-scroll * s}px)` }} />
      {site && device === "d" && <div style={{ position: "absolute", inset: 0, border: `${14 * s}px solid ${color.sand}` }} />}
      {site &&
        scroll > 2 &&
        FIXED[device].map((c, i) => (
          <div
            key={i}
            style={{
              position: "absolute",
              left: c.x * s,
              top: c.y * s,
              width: c.w * s,
              height: c.h * s,
              borderRadius: c.r.split(" ").map((v) => `${parseFloat(v) * s}px`).join(" "),
              backgroundImage: `url(${src})`,
              backgroundSize: `${w * s}px ${h * s}px`,
              backgroundPosition: `${-c.x * s}px ${-c.y * s}px`,
              boxShadow: "0 6px 18px rgba(0,0,0,0.16)",
            }}
          />
        ))}
    </>
  );
}

/** A run of captures, each scrolling, pushed or faded in turn. */
export function Screens({ shots, s }: { shots: readonly Shot[]; s: number }) {
  const frame = useCurrentFrame();
  const i = currentShot(shots, frame);
  const cur = shots[i];
  const dur = (cur.enter ?? "push") === "push" ? PUSH : FADE;
  const p = i > 0 ? interpolate(frame, [cur.at, cur.at + dur], [0, 1], { ...clamp, easing: EASE.enter }) : 1;
  const layers = p < 1 ? [i - 1, i] : [i];
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {layers.map((k) => {
        const sh = shots[k];
        const next = shots[k + 1];
        const span = sh.span ?? [sh.at + 8, (next?.at ?? sh.at + 150) - 4];
        const scroll = sh.scroll ? interpolate(frame, [...span], [...sh.scroll], { ...clamp, easing: EASE.drift }) : 0;
        let style: CSSProperties = {};
        const push = (cur.enter ?? "push") === "push";
        if (k === i && i > 0) style = push ? { transform: `translateX(${(1 - p) * 100}%)`, boxShadow: `0 0 ${40 * s}px rgba(0,0,0,${0.25 * (1 - p)})` } : { opacity: p };
        if (k < i && push) style = { transform: `translateX(${-p * 30}%)`, filter: `brightness(${1 - p * 0.3})` };
        return (
          <AbsoluteFill key={k} style={{ overflow: "hidden", background: color.cream, ...style }}>
            <Page shot={sh} s={s} scroll={scroll} />
          </AbsoluteFill>
        );
      })}
    </AbsoluteFill>
  );
}

/* ----------------------------------------------------------------- touch */

/** A fingertip: it arrives, presses, and leaves a ring. Sound included. */
export function Tap({ at, x, y, s, sound = true }: { at: number; x: number; y: number; s: number; sound?: boolean }) {
  const frame = useCurrentFrame();
  const t = frame - at;
  const show = t >= -10 && t <= 24;
  const arrive = interpolate(t, [-10, -2], [0, 1], { ...clamp, easing: EASE.enter });
  const press = interpolate(t, [-2, 1, 6], [1, 0.82, 1], clamp);
  const leave = interpolate(t, [10, 20], [1, 0], clamp);
  const ring = interpolate(t, [0, 20], [0, 1], { ...clamp, easing: EASE.settle });
  const d = 46 * s;
  return (
    <>
      {show && (
        <>
          <div
            style={{
              position: "absolute",
              left: x * s - d / 2,
              top: y * s - d / 2,
              width: d,
              height: d,
              borderRadius: d,
              background: "rgba(255,255,255,0.55)",
              border: `${1.5 * s}px solid rgba(16,46,45,0.35)`,
              boxShadow: `0 ${4 * s}px ${14 * s}px rgba(0,0,0,0.25)`,
              opacity: arrive * leave,
              transform: `scale(${(1.25 - 0.25 * arrive) * press})`,
            }}
          />
          {t >= 0 && (
            <div
              style={{
                position: "absolute",
                left: x * s - d,
                top: y * s - d,
                width: d * 2,
                height: d * 2,
                borderRadius: d * 2,
                border: `${2 * s}px solid rgba(255,255,255,0.9)`,
                opacity: (1 - ring) * 0.9,
                transform: `scale(${0.4 + ring * 0.8})`,
              }}
            />
          )}
        </>
      )}
      {sound && <Sfx at={at} name="tap" volume={0.55} />}
    </>
  );
}

/** A desktop pointer gliding between clicks: keys are [frame, x, y] in CSS px, clicks are frames. */
export function Cursor({ keys, clicks, s, from, to }: { keys: readonly (readonly [number, number, number])[]; clicks: readonly number[]; s: number; from: number; to: number }) {
  const frame = useCurrentFrame();
  // The click sounds stay mounted outside the pointer's window so none is cut short.
  const sounds = clicks.map((c) => <Sfx key={c} at={c} name="tap" volume={0.45} />);
  if (frame < from || frame > to) return <>{sounds}</>;
  const at = keys.map((k) => k[0]);
  const x = interpolate(frame, at, keys.map((k) => k[1]), { ...clamp, easing: EASE.drift });
  const y = interpolate(frame, at, keys.map((k) => k[2]), { ...clamp, easing: EASE.drift });
  const fade = interpolate(frame, [from, from + 8, to - 8, to], [0, 1, 1, 0], clamp);
  const press = clicks.reduce((m, c) => Math.min(m, interpolate(frame - c, [-3, 0, 5], [1, 0.84, 1], clamp)), 1);
  return (
    <>
      {clicks.map((c) => {
        const r = interpolate(frame - c, [0, 18], [0, 1], { ...clamp, easing: EASE.settle });
        if (frame < c || frame > c + 18) return null;
        const cx = interpolate(c, at, keys.map((k) => k[1]), clamp);
        const cy = interpolate(c, at, keys.map((k) => k[2]), clamp);
        const d = 70 * s;
        return (
          <div
            key={c}
            style={{
              position: "absolute",
              left: cx * s - d / 2,
              top: cy * s - d / 2,
              width: d,
              height: d,
              borderRadius: d,
              background: "rgba(16,46,45,0.18)",
              opacity: 1 - r,
              transform: `scale(${0.3 + r})`,
            }}
          />
        );
      })}
      <svg
        viewBox="0 0 24 24"
        style={{
          position: "absolute",
          left: x * s - 5 * s,
          top: y * s - 3 * s,
          width: 30 * s,
          height: 30 * s,
          opacity: fade,
          transform: `scale(${press})`,
          transformOrigin: "20% 15%",
          filter: `drop-shadow(0 ${3 * s}px ${5 * s}px rgba(0,0,0,0.35))`,
        }}
      >
        <path d="M5 3l14 8.2-6.3 1.4 3.7 6.9-2.6 1.4-3.7-7L5 18.5z" fill="#111" stroke="#fff" strokeWidth={1.4} strokeLinejoin="round" />
      </svg>
      {sounds}
    </>
  );
}

/** Soft key clicks under a burst of typing. */
export function Keys({ from, count, every = 2, volume = 0.35 }: { from: number; count: number; every?: number; volume?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <Sfx key={i} at={from + i * every + (i % 3 === 1 ? 1 : 0)} name="key" volume={volume * (0.8 + ((i * 7) % 5) / 12)} />
      ))}
    </>
  );
}

/* --------------------------------------------------------------- devices */

const STATUS = 47;
const PHONE_CSS_H = 844 + STATUS;

function chromeOf(id: string): { top: string; ink: "light" | "dark" } {
  if (id.includes("/book-")) return { top: "#f1f0eb", ink: "dark" };
  if (id.includes("/p-")) return id.endsWith("-dark") ? { top: "#1d2b1e", ink: "light" } : { top: "#f1f1e5", ink: "dark" };
  return { top: "#1e1e1c", ink: "light" };
}

/** The screen's origin inside a Phone of this width, for laying things over it. */
export function phoneScreen(width: number) {
  const { bezel, s, height } = phoneSize(width, PHONE_CSS_H);
  return { x: bezel, y: bezel + STATUS * s, s, height };
}

/**
 * A phone playing captures under a status bar tinted like Safari's. `over`
 * is drawn on the page, in the page's own CSS px (touches, toasts).
 */
export function Phone({ width, shots, over }: { width: number; shots: readonly Shot[]; over?: (s: number) => ReactNode }) {
  const frame = useCurrentFrame();
  const { s } = phoneSize(width, PHONE_CSS_H);
  const chrome = chromeOf(shots[currentShot(shots, frame)].id);
  return (
    <PhoneFrame width={width} cssH={PHONE_CSS_H}>
      <AbsoluteFill style={{ background: chrome.top }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: STATUS * s, bottom: 0, overflow: "hidden" }}>
        <Screens shots={shots} s={s} />
        {over?.(s)}
      </div>
      <StatusBar s={s} ink={chrome.ink} />
    </PhoneFrame>
  );
}

/** Height of a Browser of this width, and its content's origin and scale. */
export function browserSize(width: number) {
  const s = width / 1440;
  const bar = 52 * s;
  return { s, bar, height: bar + 900 * s };
}

/** A desktop browser window, Safari-quiet, its address following the page. */
export function Browser({ width, shots, over }: { width: number; shots: readonly Shot[]; over?: (s: number) => ReactNode }) {
  const frame = useCurrentFrame();
  const { s, bar, height } = browserSize(width);
  const url = shots[currentShot(shots, frame)].url ?? "enzointeriors.co.uk";
  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        borderRadius: 16 * s,
        overflow: "hidden",
        background: "#f6f5f1",
        boxShadow: `0 ${60 * s}px ${120 * s}px -${30 * s}px rgba(16,46,45,0.45), 0 ${20 * s}px ${40 * s}px -${10 * s}px rgba(0,0,0,0.25), 0 0 0 ${1 * s}px rgba(0,0,0,0.08)`,
      }}
    >
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: bar, display: "flex", alignItems: "center", borderBottom: `${1 * s}px solid rgba(0,0,0,0.07)` }}>
        {["#ff5f57", "#febc2e", "#28c840"].map((c, i) => (
          <div key={c} style={{ position: "absolute", left: (22 + i * 22) * s, width: 13 * s, height: 13 * s, borderRadius: 13 * s, background: c }} />
        ))}
        <div
          style={{
            margin: "0 auto",
            width: 520 * s,
            height: 32 * s,
            borderRadius: 9 * s,
            background: "rgba(0,0,0,0.055)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8 * s,
            fontFamily: font.body,
            fontWeight: 500,
            fontSize: 15 * s,
            color: "#3a3a36",
          }}
        >
          <svg viewBox="0 0 24 24" width={13 * s} height={13 * s} fill="none" stroke="#3a3a36" strokeWidth={2.4}>
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          {url}
        </div>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: bar, bottom: 0, overflow: "hidden" }}>
        <Screens shots={shots} s={s} />
        {over?.(s)}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ cards */

/**
 * A card lifted out of the screen: the same pixels, cut out along the card's
 * edge (rect, CSS px of the capture), rising towards the viewer.
 * `origin` is where the capture's (0,0) sits in the parent.
 */
export function Lift({
  id,
  rect,
  s,
  origin,
  at,
  out,
  to = { x: 0, y: 0, scale: 1.12 },
  radius = 16,
  z = 140,
  sound = true,
}: {
  id: string;
  rect: readonly [number, number, number, number];
  s: number;
  origin: Pt;
  at: number;
  out: number;
  to?: { x: number; y: number; scale: number };
  radius?: number;
  /** How far it rises towards the camera (px), when its parent keeps 3D. */
  z?: number;
  sound?: boolean;
}) {
  const frame = useCurrentFrame();
  const pop = sound ? <Sfx at={at} name="pop" volume={0.45} /> : null;
  if (frame < at || frame > out + 12) return pop;
  // A spring with a little overshoot, so the card snaps up and settles.
  const p = spring({ frame: frame - at, fps: 30, config: { damping: 14, stiffness: 170, mass: 0.7 } });
  const q = interpolate(frame, [out, out + 12], [0, 1], { ...clamp, easing: EASE.run });
  const k = p * (1 - q);
  const bob = Math.sin((frame - at) / 13) * 5 * k;
  const { w, h } = capSize(id);
  const [x, y, cw, ch] = rect;
  return (
    <>
      {pop}
      <div
        style={{
          position: "absolute",
          left: origin.x + x * s,
          top: origin.y + y * s,
          width: cw * s,
          height: ch * s,
          borderRadius: radius * s,
          backgroundImage: `url(${capSrc(id)})`,
          backgroundSize: `${w * s}px ${h * s}px`,
          backgroundPosition: `${-x * s}px ${-y * s}px`,
          transform: `translate3d(${to.x * k}px, ${to.y * k + bob}px, ${z * k}px) rotateX(${(1 - Math.min(1, p)) * 18}deg) scale(${1 + (to.scale - 1) * k})`,
          boxShadow: `0 ${40 * k}px ${80 * k}px -${10 * k}px rgba(16,46,45,${0.45 * k}), 0 0 0 ${1.5 * k}px rgba(255,255,255,0.6)`,
          zIndex: 5,
        }}
      />
    </>
  );
}

/** The portal's own success toast, drawn over the page after an approval. */
export function Toast({ at, out, s, title, body, top = 70, left = 18, width }: { at: number; out: number; s: number; title: string; body: string; top?: number; left?: number; width?: number }) {
  const frame = useCurrentFrame();
  if (frame < at || frame > out + 12) return null;
  const p = interpolate(frame, [at, at + 14], [0, 1], { ...clamp, easing: EASE.editorial });
  const q = interpolate(frame, [out, out + 12], [0, 1], { ...clamp, easing: EASE.exit });
  return (
    <div
      style={{
        position: "absolute",
        left: left * s,
        ...(width ? { width: width * s } : { right: left * s }),
        top: top * s,
        padding: `${14 * s}px ${16 * s}px`,
        borderRadius: 18 * s,
        background: "rgba(16,46,45,0.96)",
        color: color.cream,
        display: "flex",
        gap: 12 * s,
        alignItems: "center",
        boxShadow: `0 ${18 * s}px ${40 * s}px rgba(0,0,0,0.3)`,
        opacity: p * (1 - q),
        transform: `translateY(${(1 - p) * -30 * s - q * 30 * s}px) scale(${0.96 + 0.04 * p})`,
        zIndex: 6,
      }}
    >
      <div style={{ flex: "none", width: 30 * s, height: 30 * s, borderRadius: 30 * s, background: color.sage, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg viewBox="0 0 24 24" width={16 * s} height={16 * s} fill="none" stroke={color.forest} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <div>
        <div style={{ fontFamily: font.body, fontWeight: 600, fontSize: 14.5 * s }}>{title}</div>
        <div style={{ fontFamily: font.body, fontSize: 12.5 * s, opacity: 0.8, marginTop: 2 * s }}>{body}</div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- address */

/** A Safari address field, typed into. */
export function AddressBar({ at, typeAt, text, width, every = 2 }: { at: number; typeAt: number; text: string; width: number; every?: number }) {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + 16], [0, 1], { ...clamp, easing: EASE.editorial });
  const n = Math.max(0, Math.min(text.length, Math.floor((frame - typeAt) / every) + 1));
  const caret = Math.floor(frame / 9) % 2 === 0 || (frame >= typeAt && n < text.length);
  const h = width * 0.12;
  return (
    <div
      style={{
        width,
        height: h,
        borderRadius: h / 2,
        background: "#ffffff",
        boxShadow: `0 ${h * 0.3}px ${h * 0.7}px -${h * 0.2}px rgba(16,46,45,0.35), 0 0 0 1px rgba(16,46,45,0.08)`,
        display: "flex",
        alignItems: "center",
        gap: h * 0.22,
        padding: `0 ${h * 0.36}px`,
        opacity: p,
        transform: `translateY(${(1 - p) * 40}px) scale(${0.94 + 0.06 * p})`,
        fontFamily: font.body,
        fontWeight: 500,
        fontSize: h * 0.36,
        color: color.charcoal,
      }}
    >
      <svg viewBox="0 0 24 24" width={h * 0.34} height={h * 0.34} fill="none" stroke={color.mutedForeground} strokeWidth={2.4} strokeLinecap="round">
        <circle cx="11" cy="11" r="6.5" />
        <path d="M16 16l4.5 4.5" />
      </svg>
      <span style={{ flex: 1, whiteSpace: "nowrap" }}>
        {frame >= typeAt ? text.slice(0, n) : <span style={{ color: "#9b9a92" }}>Search or enter website</span>}
        <span style={{ display: "inline-block", width: 2.5, height: h * 0.42, marginLeft: 2, verticalAlign: "middle", background: color.forest, opacity: caret ? 1 : 0 }} />
      </span>
    </div>
  );
}
