// The launch film. One story, two layouts:
//
//   FilmReel  9:16  the site, booking and portal on a phone
//   FilmWide  16:9  the same on a desktop browser with the phone beside it
//
// Every section starts on a downbeat of the soundtrack (timeline.json):
//
//   open     Enzo × NPATEL, then "A new website is live." word by word
//   address  the address typed in; the field morphs into the device
//   home     the drop: the site, posed in 3D, services popping off it
//   pages    a cover flow through services, work, about and booking
//   booking  a consultation booked, every tap on the beat
//   run      the site's own page transition (the break), into…
//   portal   the client portal: cards lift off, progress counts up, a design approved
//   wall     every screen at once
//   end      Enzo's address and invitation; designed and built by NPATEL
import { AbsoluteFill, Html5Audio, Img, interpolate, interpolateColors, staticFile, useCurrentFrame } from "remotion";
import { font, headingStyle } from "../brand/fonts";
import { color, EASE, ground } from "../brand/tokens";
import { CtaPill, Logo } from "../components/Brand";
import { FittedRun } from "../components/FittedRun";
import { phoneSize } from "../components/Phone";
import { AddressBar, Browser, browserSize, capSize, capSrc, clamp, Cursor, Keys, Lift, Phone, phoneScreen, Sfx, type Shot, Tap, tapOn, Toast } from "./kit";
import {
  Backdrop,
  bump,
  caption,
  Chip,
  Coverflow,
  drift,
  Eyebrow,
  Marquee,
  Meter,
  NpatelLogo,
  P,
  Placed,
  plus,
  poseAt,
  Ring,
  sp,
  Success,
  tf,
  Wall,
  Words,
} from "./motion";
import { type Cut, timeline, type Timeline } from "./timeline";

export const DOMAIN = "enzointeriors.co.uk";
export const PORTAL_DOMAIN = "portal.enzointeriors.co.uk";
export const NPATEL_DOMAIN = "npatelgroup.ltd";

/* --------------------------------------------------------------- geometry */

const PHONE_CSS_H = 891; // 844 of page under a 47px status bar (kit.Phone)

const REEL = (() => {
  const w = 600;
  const { height: h, bezel, screenW, screenH } = phoneSize(w, PHONE_CSS_H);
  return { W: 1080, H: 1920, phone: { w, h, cx: 540, cy: 1110, bezel, screenW, screenH, scr: phoneScreen(w) } };
})();

const WIDE = (() => {
  const bw = 1120;
  const b = browserSize(bw);
  const pw = 250;
  return {
    W: 1920,
    H: 1080,
    browser: { w: bw, h: b.height, cx: 1270, cy: 540, s: b.s, bar: b.bar },
    phone: { w: pw, h: phoneSize(pw, PHONE_CSS_H).height, cx: 1766, cy: 700, scr: phoneScreen(pw) },
  };
})();

/* ------------------------------------------------------------------ shots */

const VIEW = { m: 844, d: 900 } as const;
const URLS: Record<string, string> = {
  home: DOMAIN,
  services: `${DOMAIN}/services`,
  portfolio: `${DOMAIN}/portfolio`,
  about: `${DOMAIN}/about`,
  book: `${DOMAIN}/booking`,
  "p-dashboard": `${PORTAL_DOMAIN}/dashboard`,
  "p-kitchen": `${PORTAL_DOMAIN}/projects`,
  "p-wardrobe": `${PORTAL_DOMAIN}/projects`,
  "p-invoices": `${PORTAL_DOMAIN}/invoices`,
  "p-invoice": `${PORTAL_DOMAIN}/invoices`,
  "p-documents": `${PORTAL_DOMAIN}/documents`,
};

/** A page on screen; `scroll` is a fraction of how far that page can scroll. */
interface Seq {
  p: string;
  at: number;
  scroll?: readonly number[];
  span?: readonly number[];
  enter?: "push" | "fade";
}

/** The same sequence as phone ("m") or desktop ("d") captures. */
function shots(dev: "m" | "d", list: readonly Seq[]): Shot[] {
  return list.map(({ p, scroll, ...rest }) => {
    const id = `${dev}/${p}`;
    const max = Math.max(0, capSize(id).h - VIEW[dev]);
    return { ...rest, id, scroll: scroll?.map((f) => f * max), url: URLS[p.startsWith("book") ? "book" : p] };
  });
}

// Where the booking is tapped (frames after the section starts) and which
// recorded tap each one is.
const BOOK_TAPS = [
  [15, "book-1"],
  [30, "book-1b"],
  [45, "book-2"],
  [60, "book-2-time"],
  [75, "book-2b"],
  [120, "book-3b"],
  [135, "book-4"],
] as const;

function mainSeq(T: Timeline): Seq[] {
  const h = T.home.from;
  const b = T.booking.from;
  return [
    // The home page scrolls in steps, a section per two beats.
    { p: "home", at: T.address.from, span: [h + 10, h + 22, h + 40, h + 52, h + 70, h + 82, h + 98, h + 108], scroll: [0, 0.26, 0.26, 0.52, 0.52, 0.76, 0.76, 1] },
    { p: "book-1", at: T.pages.from + 1, enter: "fade" },
    { p: "book-1b", at: b + 17, enter: "fade" },
    { p: "book-2", at: b + 32 },
    { p: "book-2b", at: b + 62, enter: "fade" },
    { p: "book-3", at: b + 77 },
    { p: "book-3b", at: b + 108, enter: "fade" },
    { p: "book-4", at: b + 122 },
    { p: "book-5", at: b + 137, enter: "fade" },
  ];
}

function portalSeq(T: Timeline): Seq[] {
  const q = T.portal.from;
  return [
    { p: "p-dashboard", at: T.run.from },
    { p: "p-kitchen", at: q + 60 },
    { p: "p-wardrobe", at: q + 120 },
    { p: "p-invoice", at: q + 180 },
    { p: "p-documents", at: q + 210 },
  ];
}

// Card edges on the portal pages, measured on the local portal (CSS px).
const CARD_M = {
  waiting: [22, 212, 346, 166],
  appointment: [22, 394, 346, 138],
  due: [22, 757, 346, 194],
  tracker: [22, 210, 346, 229],
  invoice: [22, 234, 346, 413],
  plan: [22, 544, 346, 145],
} as const;
const CARD_D = {
  appointment: [36, 328, 445, 171],
  due: [959, 328, 445, 171],
  tracker: [36, 191, 1368, 229],
} as const;
const APPROVE_M = { x: 117, y: 422 };
const APPROVE_D = { x: 99, y: 336 };

/* ----------------------------------------------------------------- scenes */

interface SceneProps {
  T: Timeline;
  wide: boolean;
}

function Opening({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const a = T.open.from;
  const f = frame - a;
  if (f < 0 || f > T.open.len + 2) return null;
  const push = interpolate(f, [0, 64], [0.94, 1.05], { ...clamp, easing: EASE.drift });
  const through = interpolate(f, [54, 66], [0, 1], { ...clamp, easing: EASE.exit });
  const times = sp(frame, a + 15, "bounce");
  const wipe = interpolate(frame, [a + 30, a + 44], [100, 0], { ...clamp, easing: EASE.editorial });
  const lift = sp(frame, a + 30, "smooth");
  return (
    <AbsoluteFill>
      {through < 1 && (
        <AbsoluteFill
          style={{
            display: "flex",
            flexDirection: wide ? "row" : "column",
            alignItems: "center",
            justifyContent: "center",
            gap: wide ? 70 : 54,
            transform: `scale(${push * (1 + through * 2.2)})`,
            opacity: 1 - through,
            filter: through > 0 ? `blur(${through * 18}px)` : undefined,
          }}
        >
          <div style={{ transform: `scale(${0.9 + 0.1 * sp(frame, a, "smooth")})` }}>
            <Logo tone="forest" width={wide ? 400 : 500} writeAt={a + 1} duration={24} />
          </div>
          <span
            style={{
              fontFamily: font.body,
              fontWeight: 300,
              fontSize: wide ? 80 : 96,
              lineHeight: 1,
              color: color.sage,
              transform: `scale(${times}) rotate(${(1 - Math.min(1, times)) * -140}deg)`,
            }}
          >
            ×
          </span>
          <div style={{ clipPath: `inset(-5% ${wipe}% -5% 0)`, transform: `translateY(${(1 - lift) * 40}px)` }}>
            <NpatelLogo variant="lockup" ink="forest" width={wide ? 560 : 640} />
          </div>
        </AbsoluteFill>
      )}
      <Words
        lines={
          wide
            ? [[["A", a + 60], ["new", a + 62], ["website", a + 75]], [["is", a + 90], ["live.", a + 105, true]]]
            : [[["A", a + 60], ["new", a + 62]], [["website", a + 75]], [["is", a + 90], ["live.", a + 105, true]]]
        }
        out={a + T.open.len - 8}
        exit="zoom"
        size={wide ? 150 : 176}
        style={{ left: 0, right: 0, top: wide ? 380 - 150 : 960 - 280 }}
      />
      <Sfx at={a + 15} name="pop" volume={0.45} />
      <Sfx at={a + 30} name="swish" volume={0.45} />
      {[60, 75, 90, 105].map((t) => (
        <Sfx key={t} at={a + t} name="tap" volume={0.3} />
      ))}
      <Sfx at={a + T.open.len - 8} name="whoosh" volume={0.35} />
    </AbsoluteFill>
  );
}

/** The address field, then the field becoming the device. */
function Address({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const a = T.address.from;
  const f = frame - a;
  if (f < -2 || f > 104) return null;
  const W = wide ? WIDE.W : REEL.W;
  const H = wide ? WIDE.H : REEL.H;
  const pillW = wide ? 900 : 860;
  const pillH = pillW * 0.12;
  const enter = sp(frame, a, "snap");
  // The target: the phone's screen, or the whole browser window.
  const target = wide
    ? { x: WIDE.browser.cx - WIDE.browser.w / 2, y: WIDE.browser.cy - WIDE.browser.h / 2, w: WIDE.browser.w, h: WIDE.browser.h, r: 16 * WIDE.browser.s }
    : { x: REEL.phone.cx - REEL.phone.w / 2 + REEL.phone.bezel, y: REEL.phone.cy - REEL.phone.h / 2 + REEL.phone.bezel, w: REEL.phone.screenW, h: REEL.phone.screenH, r: REEL.phone.w * 0.155 - REEL.phone.bezel };
  const pill = { x: W / 2 - pillW / 2, y: H / 2 - pillH / 2, w: pillW, h: pillH, r: pillH / 2 };
  const m = interpolate(frame, [a + 62, a + 92], [0, 1], { ...clamp, easing: EASE.run });
  const rect = { x: pill.x + (target.x - pill.x) * m, y: pill.y + (target.y - pill.y) * m, w: pill.w + (target.w - pill.w) * m, h: pill.h + (target.h - pill.h) * m, r: pill.r + (target.r - pill.r) * m };
  const page = interpolate(m, [0.12, 0.5], [0, 1], clamp);
  const s = wide ? WIDE.browser.s : REEL.phone.scr.s;
  const top = wide ? WIDE.browser.bar : 47 * s;
  return (
    <AbsoluteFill>
      {f < 62 && (
        <AbsoluteFill style={{ display: "flex", alignItems: "center", justifyContent: "center", transform: `translateY(${(1 - enter) * 80}px) scale(${0.8 + 0.2 * enter})` }}>
          <AddressBar at={a} typeAt={a + 10} text={DOMAIN} width={pillW} />
        </AbsoluteFill>
      )}
      {f >= 62 && (
        <div
          style={{
            position: "absolute",
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
            borderRadius: rect.r,
            overflow: "hidden",
            background: interpolateColors(m, [0.5, 0.9], ["#ffffff", wide ? "#f6f5f1" : "#1e1e1c"]),
            boxShadow: `0 ${30 + m * 40}px ${70 + m * 60}px -${20}px rgba(16,46,45,${0.35 + m * 0.15})`,
          }}
        >
          <div
            style={{
              position: "absolute",
              left: pillH * 0.36 + pillH * 0.34 + pillH * 0.22,
              top: 0,
              height: pillH,
              display: "flex",
              alignItems: "center",
              fontFamily: font.body,
              fontWeight: 500,
              fontSize: pillH * 0.36,
              color: color.charcoal,
              opacity: 1 - m * 4,
            }}
          >
            {DOMAIN}
          </div>
          <Img
            src={capSrc(wide ? "d/home" : "m/home")}
            style={{ position: "absolute", left: 0, top: (top * rect.w) / target.w, width: rect.w, opacity: page }}
          />
        </div>
      )}
      <Tap at={a + 60} x={(pill.x + pill.w - pill.h * 0.55) / 1.6} y={(pill.y + pill.h / 2) / 1.6} s={1.6} />
      <Keys from={a + 10} count={DOMAIN.length} />
      <Sfx at={a + 62} name="whoosh" volume={0.5} />
    </AbsoluteFill>
  );
}

/** The device that carries the site from the address bar through the booking. */
function MainDevice({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const a = T.address.from;
  const h = T.home.from;
  const g = T.pages.from;
  const b = T.booking.from;
  const r = T.run.from;
  const visible = (frame >= a + 90 && frame < g) || (frame >= b && frame < r + 16);
  if (!visible) return null;

  const CF = wide ? P({ x: 960 - WIDE.browser.cx, s: 0.8 }) : P({ s: 0.84 });
  let pose = poseAt(frame, [
    [a + 90, P()],
    [a + 104, P({ rx: 20, s: 0.9, y: 50 }), "smooth"],
    [h, wide ? P({ rx: 6, ry: -16, rz: 1, s: 1 }) : P({ rx: 6, ry: -14, rz: 1.2, s: 1 }), "snap"],
    [h + 52, wide ? P({ rx: 4, ry: -6, rz: -0.5, s: 1, x: -20 }) : P({ rx: 5, ry: 12, rz: -1.2, s: 1 }), "smooth"],
    [g - 18, CF, 18],
    [b + 2, wide ? P({ rx: 3, ry: -10, s: 0.97 }) : P({ rx: 3, ry: -6, s: 0.98 }), "smooth"],
    [r - 14, P({ s: 0.92, y: -10 }), "smooth"],
  ]);
  const amt = interpolate(frame, [h, h + 14, g - 26, g - 18, b + 6, b + 24, r - 16, r], [0, 1, 1, 0, 0, 0.6, 0.6, 0], clamp);
  pose = plus(pose, drift(frame, amt));
  const blurY = interpolate(frame, [h - 2, h + 1, h + 6], [0, 10, 0], clamp);

  const seq = mainSeq(T);
  const tapFrames = BOOK_TAPS.map(([t, id]) => [b + t, id] as const);
  // A push towards each tap, the way a camera operator would follow a finger.
  for (const [t, id] of tapFrames) {
    const k = bump(frame, t, 8, 20);
    if (k <= 0) continue;
    const p = tapOn(wide ? `d/${id}` : `m/${id}`);
    const dev = wide
      ? { x: p.x * WIDE.browser.s - WIDE.browser.w / 2, y: WIDE.browser.bar + p.y * WIDE.browser.s - WIDE.browser.h / 2 }
      : { x: REEL.phone.scr.x + p.x * REEL.phone.scr.s - REEL.phone.w / 2, y: REEL.phone.scr.y + p.y * REEL.phone.scr.s - REEL.phone.h / 2 };
    pose = plus(pose, { s: 1 + 0.06 * k, x: -dev.x * 0.12 * k, y: -dev.y * 0.12 * k });
  }

  if (!wide) {
    const { phone } = REEL;
    return (
      <AbsoluteFill style={{ perspective: 2400, perspectiveOrigin: `${phone.cx}px ${phone.cy}px` }}>
        <Placed cx={phone.cx} cy={phone.cy} w={phone.w} h={phone.h} pose={pose} blur={[0, blurY]}>
          <Phone
            width={phone.w}
            shots={shots("m", seq)}
            over={(s) => (
              <>
                {tapFrames.map(([t, id]) => (
                  <Tap key={t} at={t} {...tapOn(`m/${id}`)} s={s} />
                ))}
              </>
            )}
          />
        </Placed>
      </AbsoluteFill>
    );
  }

  const { browser, phone } = WIDE;
  // The phone steps out for the cover flow and comes back for the booking.
  const away = interpolate(frame, [g - 18, g - 4, b + 4, b + 22], [0, 1, 1, 0], { ...clamp, easing: EASE.run });
  const pointer = [[b - 2, 1100, 760] as const, ...tapFrames.flatMap(([t, id]) => {
    const p = tapOn(`d/${id}`);
    return [[t - 6, p.x, p.y] as const, [t + 2, p.x, p.y] as const];
  }), [b + 160, 1200, 760] as const];
  return (
    <AbsoluteFill style={{ perspective: 2600, perspectiveOrigin: `${browser.cx}px ${browser.cy}px` }}>
      <AbsoluteFill style={{ transform: tf(pose), transformOrigin: `${browser.cx}px ${browser.cy}px`, transformStyle: "preserve-3d" }}>
        <Placed cx={browser.cx} cy={browser.cy} w={browser.w} h={browser.h} pose={P()} blur={[0, blurY]}>
          <Browser
            width={browser.w}
            shots={shots("d", seq)}
            over={(s) => <Cursor keys={pointer} clicks={tapFrames.map(([t]) => t)} s={s} from={b} to={b + 165} />}
          />
        </Placed>
        <Placed cx={phone.cx} cy={phone.cy} w={phone.w} h={phone.h} pose={P({ x: away * 700, z: 60, ry: -6 })}>
          <Phone
            width={phone.w}
            shots={shots("m", seq)}
            over={(s) => (
              <>
                {tapFrames.map(([t, id]) => (
                  <Tap key={t} at={t} {...tapOn(`m/${id}`)} s={s} sound={false} />
                ))}
              </>
            )}
          />
        </Placed>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** Home: services pop off the screen, huge type slides behind. */
function Home({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const h = T.home.from;
  if (frame < h - 2 || frame > T.booking.from + 20) return null;
  const SERVICES = ["Bespoke Kitchens", "Fitted Bedrooms", "Media Walls", "Fitted Wardrobes"];
  const spots = wide
    ? [
        { x: 640, y: 300, anchor: "left" as const },
        { x: 1830, y: 400, anchor: "right" as const },
        { x: 660, y: 820, anchor: "left" as const },
        { x: 1840, y: 900, anchor: "right" as const },
      ]
    : [
        { x: 70, y: 700, anchor: "left" as const },
        { x: 1010, y: 930, anchor: "right" as const },
        { x: 70, y: 1180, anchor: "left" as const },
        { x: 1010, y: 1430, anchor: "right" as const },
      ];
  const c = wide ? WIDE.browser : REEL.phone;
  return (
    <>
      <Marquee text="Made to measure" top={wide ? 120 : 520} size={wide ? 220 : 250} from={h} to={T.booking.from + 20} speed={wide ? 5 : 6} dir={-1} />
      <Marquee text="Enzo Interiors" top={wide ? 700 : 1420} size={wide ? 220 : 250} from={h} to={T.booking.from + 20} speed={wide ? 5 : 6} dir={1} />
      <Ring at={h} x={c.cx} y={c.cy} size={wide ? 1500 : 1400} tone="sage" width={6} />
      {SERVICES.map((label, i) => (
        <Chip key={label} at={h + 15 + i * 15} out={h + 100 + i * 2} {...spots[i]} label={label} icon={String(i + 1)} size={wide ? 26 : 32} />
      ))}
    </>
  );
}

/** Pages: a cover flow through the site, one page per step. */
function Pages({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const g = T.pages.from;
  const b = T.booking.from;
  if (frame < g || frame > b + 16) return null;
  const step = T.pages.len / 4;
  const PAGES = ["home", "services", "portfolio", "about", "book-1"];
  const LABELS = ["Services", "Our work", "About us", "Booking"];
  let index = 0;
  for (let i = 1; i <= 4; i++) index += sp(frame, g + (i - 1) * step, "snap");
  const prev = (() => {
    let x = 0;
    for (let i = 1; i <= 4; i++) x += sp(frame - 1, g + (i - 1) * step, "snap");
    return x;
  })();
  // Neighbours leave once the booking takes over the device.
  const leave = interpolate(frame, [b, b + 14], [0, 1], { ...clamp, easing: EASE.exit });
  const dev = wide ? WIDE.browser : REEL.phone;
  const cx = wide ? 960 : REEL.phone.cx;
  const spacing = (wide ? 900 : 560) * (1 + leave * 1.2);
  const scale = wide ? 0.8 : 0.84;
  const blurX = Math.min(16, Math.abs(index - prev) * spacing * scale * 0.06);
  const seqFor = (i: number): Seq => {
    const at = g + (i - 1) * step;
    if (i === 0) return { p: "home", at: 0, span: [0, 1], scroll: [1, 1] };
    if (i === 4) return { p: PAGES[i], at: 0 };
    // Each page scrolls while it faces the camera.
    return { p: PAGES[i], at: 0, span: [at + 4, at + step + 2], scroll: [0, wide ? 0.4 : 0.3] };
  };
  return (
    <>
      <AbsoluteFill
        style={{
          perspective: 2400,
          perspectiveOrigin: `${cx}px ${dev.cy}px`,
          transform: `scale(${scale})`,
          transformOrigin: `${cx}px ${dev.cy}px`,
          opacity: 1 - leave * 0.999,
          filter: blurX > 0.6 ? "url(#coverflow-blur)" : undefined,
        }}
      >
        {/* A horizontal-only blur while the row whips from one page to the next. */}
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <filter id="coverflow-blur" x="-20%" y="-5%" width="140%" height="110%">
            <feGaussianBlur stdDeviation={`${blurX} 0`} />
          </filter>
        </svg>
        <Coverflow
          count={5}
          index={index}
          spacing={spacing}
          cx={cx}
          cy={dev.cy}
          w={dev.w}
          h={dev.h}
          hide={(i) => frame >= b && i === 4}
          render={(i) => (wide ? <Browser width={dev.w} shots={shots("d", [seqFor(i)])} /> : <Phone width={dev.w} shots={shots("m", [seqFor(i)])} />)}
        />
      </AbsoluteFill>
      {LABELS.map((label, i) => (
        <Words
          key={label}
          lines={[[[label, g + i * step]]]}
          out={i < 3 ? g + (i + 1) * step - 3 : b - 4}
          size={wide ? 92 : 120}
          style={{ left: 0, right: 0, top: wide ? 70 : 250 }}
        />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <Sfx key={i} at={g + i * step} name="swish" volume={0.4} />
      ))}
    </>
  );
}

/** Booking: the steps as chips, then the tick. */
function Booking({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const b = T.booking.from;
  if (frame < b || frame > T.run.from + 4) return null;
  const STEPS = [
    { at: 16, out: 42, label: "Choose a service" },
    { at: 46, out: 72, label: "Pick a day & time" },
    { at: 80, out: 116, label: "Add your details" },
    { at: 122, out: 136, label: "Confirm" },
  ];
  return (
    <>
      {STEPS.map((st, i) =>
        wide ? (
          <Chip key={i} at={b + st.at} out={b + 172} x={110} y={640 + i * 82} anchor="left" label={st.label} icon={frame >= b + 140 ? "check" : String(i + 1)} size={26} />
        ) : (
          <Chip key={i} at={b + st.at} out={b + st.out} x={i % 2 ? 1020 : 60} y={1560} anchor={i % 2 ? "right" : "left"} label={st.label} icon={String(i + 1)} size={34} />
        ),
      )}
      <Success at={b + 140} out={b + 172} x={wide ? WIDE.browser.cx : REEL.phone.cx} y={wide ? 620 : 1460} size={wide ? 170 : 210} />
      <Keys from={b + 84} count={14} />
    </>
  );
}

/** The break: the site's own page transition. */
function Run({ T, wide }: SceneProps) {
  const r = T.run.from;
  return (
    <AbsoluteFill style={{ zIndex: 50 }}>
      <FittedRun closeAt={r - 6} openAt={r + 44} tempo={1} scale={wide ? 1.3 : 1.1} padX={wide ? 140 : 80} plate={{ index: "03", label: "Client portal", imprint: PORTAL_DOMAIN }} />
      <Words lines={caption("Then, your own", "client portal.", r + 12)} out={r + 40} size={wide ? 104 : 112} tone="cream" style={{ left: 0, right: 0, top: wide ? 170 : 500 }} />
      <Sfx at={r - 6} name="whoosh" volume={0.5} />
      <Sfx at={r + 44} name="whoosh" volume={0.4} />
    </AbsoluteFill>
  );
}

/** The portal on the device: cards lift, progress counts, a design approved. */
function Portal({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const r = T.run.from;
  const q = T.portal.from;
  const w = T.wall.from;
  if (frame < r + 20 || frame > w + 14) return null;
  let pose = poseAt(frame, [
    [r + 20, P({ y: 1300, rx: -34, s: 0.9 })],
    [q - 16, wide ? P({ rx: 5, ry: -14, rz: 1, s: 1 }) : P({ rx: 5, ry: -12, rz: 1, s: 0.98 }), "smooth"],
    [q + 60, wide ? P({ rx: 4, ry: -6, s: 1, x: -20 }) : P({ rx: 4, ry: 10, rz: -1, s: 0.98 }), "smooth"],
    [q + 120, wide ? P({ rx: 5, ry: -12, s: 1 }) : P({ rx: 5, ry: -10, rz: 1, s: 0.98 }), "smooth"],
    [q + 180, wide ? P({ rx: 3, ry: -6, s: 1 }) : P({ rx: 3, ry: 8, s: 0.98 }), "smooth"],
    [w - 10, P({ s: 0.45, y: -30 }), 12],
  ]);
  pose = plus(pose, drift(frame, interpolate(frame, [q - 10, q + 10, w - 16, w - 8], [0, 0.6, 0.6, 0], clamp)));
  const approveAt = q + 150;
  pose = plus(pose, { s: 1 + 0.05 * bump(frame, approveAt, 8, 22) });
  const fade = interpolate(frame, [w - 2, w + 12], [1, 0], clamp);
  const seq = portalSeq(T);
  const cap = [
    { at: q + 2, out: q + 54, a: "Your project,", b: "always in view." },
    { at: q + 62, out: q + 114, a: "Every stage,", b: "tracked live." },
    { at: q + 122, out: q + 174, a: "Approve designs", b: "with one tap." },
    { at: q + 182, out: q + 232, a: "Invoices & files,", b: "always to hand." },
  ];

  const words = cap.map((c) => (
    <Words
      key={c.at}
      lines={caption(c.a, c.b, c.at)}
      out={c.out}
      size={wide ? 60 : 92}
      align={wide ? "left" : "center"}
      style={wide ? { left: 110, top: 430, width: 600 } : { left: 0, right: 0, top: 215 }}
    />
  ));
  const eyebrow = <Eyebrow text="03 — Client portal" at={q} out={w - 6} size={wide ? 22 : 28} style={wide ? { left: 112, top: 384 } : { left: 0, right: 0, top: 160, textAlign: "center" }} />;

  if (!wide) {
    const { phone } = REEL;
    const o = { x: phone.scr.x, y: phone.scr.y };
    const s = phone.scr.s;
    return (
      <>
        <AbsoluteFill style={{ perspective: 2400, perspectiveOrigin: `${phone.cx}px ${phone.cy}px`, opacity: fade }}>
          <Placed cx={phone.cx} cy={phone.cy} w={phone.w} h={phone.h} pose={pose}>
            <Phone
              width={phone.w}
              shots={shots("m", seq)}
              over={(ps) => (
                <>
                  <Tap at={approveAt} {...APPROVE_M} s={ps} />
                  <Toast at={approveAt + 4} out={approveAt + 28} s={ps} title="Design approved" body="Enzo has been told. Next: installation." />
                </>
              )}
            />
            <Lift id="m/p-dashboard" rect={CARD_M.waiting} s={s} origin={o} at={q + 14} out={q + 52} to={{ x: -120, y: -30, scale: 1.08 }} />
            <Lift id="m/p-dashboard" rect={CARD_M.appointment} s={s} origin={o} at={q + 26} out={q + 53} to={{ x: 120, y: 0, scale: 1.08 }} />
            <Lift id="m/p-dashboard" rect={CARD_M.due} s={s} origin={o} at={q + 38} out={q + 54} to={{ x: -100, y: -40, scale: 1.08 }} />
            <Lift id="m/p-kitchen" rect={CARD_M.tracker} s={s} origin={o} at={q + 68} out={q + 112} to={{ x: 0, y: -40, scale: 1.12 }} />
            <Lift id="m/p-invoice" rect={CARD_M.invoice} s={s} origin={o} at={q + 186} out={q + 206} to={{ x: 0, y: -20, scale: 1.06 }} />
            <Lift id="m/p-documents" rect={CARD_M.plan} s={s} origin={o} at={q + 216} out={q + 232} to={{ x: 0, y: -10, scale: 1.12 }} />
          </Placed>
        </AbsoluteFill>
        <Meter at={q + 76} out={q + 114} x={540} y={1440} width={660} label="Kitchen · stage 4 of 5" stage="Installation" value={80} />
        <Success at={approveAt + 6} out={approveAt + 26} x={540} y={1520} size={190} />
        {eyebrow}
        {words}
      </>
    );
  }

  const { browser, phone } = WIDE;
  const o = { x: 0, y: browser.bar };
  const s = browser.s;
  return (
    <>
      <AbsoluteFill style={{ perspective: 2600, perspectiveOrigin: `${browser.cx}px ${browser.cy}px`, opacity: fade }}>
        <AbsoluteFill style={{ transform: tf(pose), transformOrigin: `${browser.cx}px ${browser.cy}px`, transformStyle: "preserve-3d" }}>
          <Placed cx={browser.cx} cy={browser.cy} w={browser.w} h={browser.h} pose={P()}>
            <Browser
              width={browser.w}
              shots={shots("d", seq)}
              over={(bs) => (
                <>
                  <Cursor keys={[[approveAt - 26, 700, 640], [approveAt - 4, APPROVE_D.x, APPROVE_D.y], [approveAt + 2, APPROVE_D.x, APPROVE_D.y], [approveAt + 26, 420, 540]]} clicks={[approveAt]} s={bs} from={approveAt - 26} to={approveAt + 30} />
                  <Toast at={approveAt + 4} out={approveAt + 28} s={bs} title="Design approved" body="Enzo has been told. Next: installation." top={70} left={1440 - 420 - 30} width={420} />
                </>
              )}
            />
            <Lift id="d/p-dashboard" rect={CARD_D.appointment} s={s} origin={o} at={q + 16} out={q + 52} to={{ x: -40, y: -50, scale: 1.14 }} />
            <Lift id="d/p-dashboard" rect={CARD_D.due} s={s} origin={o} at={q + 30} out={q + 54} to={{ x: 20, y: -50, scale: 1.14 }} />
            <Lift id="d/p-kitchen" rect={CARD_D.tracker} s={s} origin={o} at={q + 68} out={q + 112} to={{ x: 0, y: -40, scale: 1.05 }} />
          </Placed>
          <Placed cx={phone.cx} cy={phone.cy} w={phone.w} h={phone.h} pose={P({ z: 60, ry: -6, y: Math.sin(frame / 23) * 6 })}>
            <Phone
              width={phone.w}
              shots={shots("m", seq)}
              over={(ps) => <Toast at={approveAt + 6} out={approveAt + 28} s={ps} title="Design approved" body="Next: installation." />}
            />
            <Lift id="m/p-invoice" rect={CARD_M.invoice} s={phone.scr.s} origin={{ x: phone.scr.x, y: phone.scr.y }} at={q + 186} out={q + 206} to={{ x: -60, y: -20, scale: 1.2 }} />
            <Lift id="m/p-documents" rect={CARD_M.plan} s={phone.scr.s} origin={{ x: phone.scr.x, y: phone.scr.y }} at={q + 216} out={q + 232} to={{ x: -60, y: -10, scale: 1.25 }} />
          </Placed>
        </AbsoluteFill>
      </AbsoluteFill>
      <Meter at={q + 76} out={q + 114} x={420} y={690} width={560} label="Kitchen · stage 4 of 5" stage="Installation" value={80} />
      <Success at={approveAt + 6} out={approveAt + 26} x={browser.cx} y={600} size={160} />
      {eyebrow}
      {words}
    </>
  );
}

/** Every screen at once, the camera pulling back. */
function WallScene({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const w = T.wall.from;
  if (frame < w - 8 || frame > T.end.from + 20) return null;
  const pull = sp(frame, w - 8, "smooth");
  const inn = interpolate(frame, [w - 8, w + 4], [0, 1], clamp);
  const ids = wide
    ? ["d/home", "d/p-dashboard", "d/services", "d/book-2", "d/p-kitchen", "d/portfolio", "d/p-invoice", "d/about", "d/book-5", "d/p-wardrobe", "d/p-documents", "d/p-invoices"]
    : ["m/home", "m/p-dashboard", "m/services", "m/book-2", "m/p-kitchen", "m/portfolio", "m/p-invoice", "m/about", "m/book-5", "m/p-wardrobe", "m/p-documents", "m/book-3b"];
  const W = wide ? WIDE.W : REEL.W;
  const H = wide ? WIDE.H : REEL.H;
  return (
    <AbsoluteFill style={{ opacity: inn }}>
      <AbsoluteFill style={{ perspective: 2000, perspectiveOrigin: "50% 40%" }}>
        <AbsoluteFill style={{ transform: `rotateX(26deg) rotateZ(-14deg) scale(${(wide ? 1.05 : 1.15) * (1.9 - 0.9 * pull)})`, transformOrigin: "50% 50%" }}>
          <Wall ids={ids} cols={wide ? 5 : 4} tileW={wide ? 520 : 330} tileH={wide ? 325 : 714} gap={wide ? 30 : 34} cx={W / 2} cy={H / 2} from={w - 8} speed={wide ? 1.4 : 2} />
        </AbsoluteFill>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(${wide ? "38% 30%" : "60% 22%"} at 50% 50%, rgba(242,240,235,0.95), rgba(242,240,235,0.6) 55%, transparent 100%)` }} />
      <Words lines={[[["One", w + 10], ["platform.", w + 14, true]]]} size={wide ? 130 : 140} style={{ left: 0, right: 0, top: H / 2 - (wide ? 110 : 120) }} />
      <Eyebrow text="Website · Booking · Client portal" at={w + 22} size={wide ? 26 : 30} style={{ left: 0, right: 0, top: H / 2 + (wide ? 50 : 50), textAlign: "center" }} />
      <Sfx at={w - 8} name="whoosh" volume={0.45} />
    </AbsoluteFill>
  );
}

/** The close: Enzo's address and invitation, then who designed and built it. */
function End({ T, wide }: SceneProps) {
  const frame = useCurrentFrame();
  const e = T.end.from;
  if (frame < e - 4) return null;
  const open = sp(frame, e - 4, "smooth");
  const k = wide ? 0.72 : 1;
  const push = interpolate(frame, [e, T.total], [1, 1.05], clamp);
  const rule = interpolate(frame, [e + 56, e + 80], [0, 1], { ...clamp, easing: EASE.settle });
  const wipe = interpolate(frame, [e + 66, e + 82], [100, 0], { ...clamp, easing: EASE.editorial });
  const rise = sp(frame, e + 66, "smooth");
  const dom = sp(frame, e + 16, "snap");
  return (
    <AbsoluteFill style={{ clipPath: `circle(${open * 120}% at 50% 50%)`, zIndex: 60 }}>
      <AbsoluteFill style={{ background: ground.forest }} />
      <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", transform: `scale(${push})` }}>
        <Logo tone="white" width={460 * k} writeAt={e + 4} duration={22} />
        <div style={{ height: 40 * k }} />
        <div
          style={{
            ...headingStyle(84 * k),
            color: color.cream,
            opacity: Math.min(1, dom * 1.6),
            transform: `translateY(${(1 - dom) * 30}px) scale(${1.15 - 0.15 * dom})`,
            filter: `blur(${(1 - Math.min(1, dom)) * 12}px)`,
          }}
        >
          {DOMAIN}
        </div>
        <div style={{ height: 44 * k }} />
        <CtaPill label="Book a free consultation" height={100 * k} enterAt={e + 24} />
        <div style={{ height: 110 * k }} />
        <div style={{ width: 600 * k * rule, height: 1.5, background: "rgba(212,201,181,0.45)" }} />
        <div style={{ height: 50 * k }} />
        <div style={{ position: "relative", height: 30 * k, width: "100%" }}>
          <Eyebrow text="Website · booking · client portal by" at={e + 60} size={22 * k} tone="cream" style={{ left: 0, right: 0, textAlign: "center" }} />
        </div>
        <div style={{ height: 30 * k }} />
        <div style={{ clipPath: `inset(-5% ${wipe}% -5% 0)`, transform: `translateY(${(1 - rise) * 30}px)` }}>
          <NpatelLogo variant="lockup" ink="cream" width={640 * k} />
        </div>
        <div style={{ height: 28 * k }} />
        <div style={{ position: "relative", height: 30 * k, width: "100%" }}>
          <Eyebrow text={NPATEL_DOMAIN} at={e + 78} size={30 * k} tone="cream" style={{ left: 0, right: 0, textAlign: "center" }} />
        </div>
      </AbsoluteFill>
      <Sfx at={e + 66} name="swish" volume={0.4} />
    </AbsoluteFill>
  );
}

/** Section eyebrows and the home/booking captions, which sit over the device. */
function Captions({ T, wide }: SceneProps) {
  const h = T.home.from;
  const b = T.booking.from;
  const words = (lines: ReturnType<typeof caption>, out: number) => (
    <Words lines={lines} out={out} size={wide ? 60 : 92} align={wide ? "left" : "center"} style={wide ? { left: 110, top: 430, width: 600 } : { left: 0, right: 0, top: 215 }} />
  );
  const brow = (text: string, at: number, out: number) => (
    <Eyebrow text={text} at={at} out={out} size={wide ? 22 : 28} style={wide ? { left: 112, top: 384 } : { left: 0, right: 0, top: 160, textAlign: "center" }} />
  );
  return (
    <>
      {brow("01 — The website", h, b - 6)}
      {words(caption("Fitted furniture,", "made to measure.", h + 4), h + T.home.len - 12)}
      {brow("02 — Booking", b, T.run.from - 8)}
      {words(caption("Book a free", "consultation.", b + 2), b + 132)}
      {words(caption("Booked in", "under a minute.", b + 140), T.run.from - 8)}
    </>
  );
}

/* --------------------------------------------------------------- the film */

function Film({ cut }: { cut: Cut }) {
  const T = timeline(cut);
  const wide = cut === "wide";
  const props = { T, wide };
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <Backdrop />
      <Html5Audio src={staticFile(`film/music-${cut}.wav`)} volume={0.9} />
      <Home {...props} />
      <Opening {...props} />
      <Address {...props} />
      <Pages {...props} />
      <MainDevice {...props} />
      <Booking {...props} />
      <Captions {...props} />
      <Portal {...props} />
      <WallScene {...props} />
      <Run {...props} />
      <End {...props} />
    </AbsoluteFill>
  );
}

export const FilmReel = () => <Film cut="reel" />;
export const FilmWide = () => <Film cut="wide" />;
export const REEL_FRAMES = timeline("reel").total;
export const WIDE_FRAMES = timeline("wide").total;
