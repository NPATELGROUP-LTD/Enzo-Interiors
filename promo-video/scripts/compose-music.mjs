// Writes the launch film's soundtrack and UI sounds, from code.
//
//   npm run compose-music   → public/film/music-reel.wav, music-wide.wav, sfx/*.wav
//
// Original music, synthesised here, so it is owned outright and safe to post
// on both Instagram accounts (NCS tracks need a commercial licence for a
// brand promo). Melodic house in the NCS mould: 120 BPM, A minor,
// Am–F–C–G, a pumping supersaw, a plucked hook, a snare-roll build and two
// drops. At 30fps a beat is exactly 15 frames and a bar 60, the grid the
// film cuts on. Bar counts come from src/film/timeline.json, which the film
// reads too, so the two can never drift apart.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "film");
const TL = JSON.parse(await readFile(path.join(ROOT, "src", "film", "timeline.json"), "utf8"));

const SR = 48000;
const BEAT = 60 / TL.bpm;
const BAR = BEAT * 4;
const S16 = BEAT / 4;
const TAIL = TL.tailFrames / TL.fps;
const TAU = Math.PI * 2;

// Seeded noise, so every render of the track is identical.
let seed = 0x2f6e2b1;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const rand01 = () => (rand() + 1) / 2;
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

/* ---------------------------------------------------------------- harmony */

const CHORDS = {
  Am: { root: 33, notes: [57, 60, 64, 69, 72] },
  F: { root: 29, notes: [57, 60, 65, 69, 72] },
  C: { root: 36, notes: [55, 60, 64, 67, 72] },
  G: { root: 31, notes: [55, 59, 62, 67, 71] },
};
const PROG = ["Am", "F", "C", "G"];

// The hook: [sixteenth, midi, length in sixteenths], a 3-3-2 figure per chord.
const HOOK = {
  Am: [[0, 76, 2], [3, 81, 2], [6, 79, 2], [8, 76, 2], [11, 74, 1], [12, 76, 3]],
  F: [[0, 72, 2], [3, 77, 2], [6, 76, 2], [8, 72, 2], [11, 69, 1], [12, 72, 3]],
  C: [[0, 76, 2], [3, 79, 2], [6, 76, 2], [8, 72, 2], [11, 74, 1], [12, 76, 3]],
  G: [[0, 74, 2], [3, 79, 2], [6, 74, 2], [8, 71, 2], [11, 74, 1], [12, 76, 4]],
};

/** One entry per bar: its music section, place in that section, and chord(s). */
function plan(cut) {
  const bars = [];
  for (const [section, n] of TL.cuts[cut]) for (let i = 0; i < n; i++) bars.push(TL.music[section]);
  // Group runs of the same music so each section knows where it starts.
  const out = [];
  let i = 0;
  while (i < bars.length) {
    let j = i;
    while (j < bars.length && bars[j] === bars[i]) j++;
    for (let k = i; k < j; k++) out.push({ music: bars[i], i: k - i, n: j - i });
    i = j;
  }
  for (const b of out) {
    if (b.music === "intro") b.chords = [PROG[b.i % 2]];
    else if (b.music === "build") b.chords = [PROG[2 + (b.i % 2)]];
    else if (b.music === "break") b.chords = ["G"];
    else if (b.music === "outro") b.chords = b.i === 0 ? ["F", "G"] : ["Am"];
    else b.chords = [PROG[b.i % 4]];
  }
  // The intro and build are one phrase: Am F | C G into the drop.
  return out;
}

/* --------------------------------------------------------------- DSP bits */

function biquad(type, f, q) {
  const w = (TAU * Math.min(f, SR * 0.45)) / SR;
  const a = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  let b0, b1, b2;
  if (type === "lp") [b0, b1, b2] = [(1 - c) / 2, 1 - c, (1 - c) / 2];
  else if (type === "hp") [b0, b1, b2] = [(1 + c) / 2, -(1 + c), (1 + c) / 2];
  else [b0, b1, b2] = [a, 0, -a]; // band-pass, 0 dB peak
  const a0 = 1 + a;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * c) / a0, a2: (1 - a) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}
/** Re-tune a filter in place, keeping its state (for sweeps). */
function retune(fl, type, f, q) {
  const n = biquad(type, f, q);
  fl.b0 = n.b0; fl.b1 = n.b1; fl.b2 = n.b2; fl.a1 = n.a1; fl.a2 = n.a2;
}
function run(fl, x) {
  const y = fl.b0 * x + fl.b1 * fl.x1 + fl.b2 * fl.x2 - fl.a1 * fl.y1 - fl.a2 * fl.y2;
  fl.x2 = fl.x1; fl.x1 = x; fl.y2 = fl.y1; fl.y1 = y;
  return y;
}

/** Band-limited saw (PolyBLEP), phase in [0, 1). */
function saw(ph, dt) {
  let v = 2 * ph - 1;
  if (ph < dt) { const t = ph / dt; v -= t + t - t * t - 1; }
  else if (ph > 1 - dt) { const t = (ph - 1) / dt; v -= t * t + t + t + 1; }
  return v;
}

/** Freeverb: eight damped combs into four all-passes, per channel. */
function reverb(inL, inR, { room = 0.86, damp = 0.3 } = {}) {
  const k = SR / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const aps = [556, 441, 341, 225];
  const side = (input, spread) => {
    const out = new Float32Array(input.length);
    const cs = combs.map((d) => ({ buf: new Float32Array(Math.round((d + spread) * k)), i: 0, f: 0 }));
    const as = aps.map((d) => ({ buf: new Float32Array(Math.round((d + spread) * k)), i: 0 }));
    for (let n = 0; n < input.length; n++) {
      const x = input[n] * 0.015;
      let y = 0;
      for (const c of cs) {
        const o = c.buf[c.i];
        c.f = o * (1 - damp) + c.f * damp;
        c.buf[c.i] = x + c.f * room;
        c.i = (c.i + 1) % c.buf.length;
        y += o;
      }
      for (const a of as) {
        const o = a.buf[a.i];
        a.buf[a.i] = y + o * 0.5;
        a.i = (a.i + 1) % a.buf.length;
        y = o - y;
      }
      out[n] = y;
    }
    return out;
  };
  return [side(inL, 0), side(inR, 23)];
}

/** Ping-pong delay, dotted eighth, darkened on every repeat. */
function pingPong(inL, inR, time = S16 * 3, fb = 0.38) {
  const d = Math.round(time * SR);
  const L = new Float32Array(inL.length), R = new Float32Array(inL.length);
  const lp = [biquad("lp", 3500, 0.7), biquad("lp", 3500, 0.7)];
  for (let n = 0; n < inL.length; n++) {
    const fromR = n >= d ? R[n - d] : 0;
    const fromL = n >= d ? L[n - d] : 0;
    L[n] = run(lp[0], (inL[n] + inR[n]) * 0.5 + fromR * fb);
    R[n] = run(lp[1], fromL * fb);
  }
  return [L, R];
}

/* ----------------------------------------------------------------- voices */

function Track(seconds) {
  const len = Math.ceil(seconds * SR);
  const bus = () => [new Float32Array(len), new Float32Array(len)];
  return { len, chords: bus(), pluck: bus(), keys: bus(), bass: bus(), drums: bus(), fx: bus(), verb: bus(), pumps: [] };
}

const panL = (p) => Math.cos(((p + 1) * Math.PI) / 4);
const panR = (p) => Math.sin(((p + 1) * Math.PI) / 4);
function add(bus, i, pan, v) {
  if (i < 0 || i >= bus[0].length) return;
  bus[0][i] += v * panL(pan);
  bus[1][i] += v * panR(pan);
}

const DETUNE = [-24, -15, -7, 0, 7, 15, 24];
const SPREAD = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9];

/** Seven detuned saws per note, spread across the stereo field. */
function supersaw(bus, t, dur, notes, amp, release = 0.12) {
  const start = Math.round(t * SR);
  const n = Math.round((dur + release * 4) * SR);
  for (const midi of notes) {
    for (let v = 0; v < 7; v++) {
      const dt = (mtof(midi) * 2 ** (DETUNE[v] / 1200)) / SR;
      let ph = rand01();
      const gl = panL(SPREAD[v]) * amp, gr = panR(SPREAD[v]) * amp;
      for (let i = 0; i < n; i++) {
        const s = i / SR;
        let env = Math.min(1, s / 0.006);
        if (s > dur) env *= Math.exp(-(s - dur) / release);
        const x = saw(ph, dt) * env;
        ph += dt;
        if (ph >= 1) ph -= 1;
        const j = start + i;
        if (j >= bus[0].length) break;
        bus[0][j] += x * gl;
        bus[1][j] += x * gr;
      }
    }
  }
}

/** A plucked saw: the filter snaps shut, the note rings briefly. */
function pluck(bus, t, dur, midi, amp, pan = 0) {
  const start = Math.round(t * SR);
  const n = Math.round((dur + 0.5) * SR);
  const f = mtof(midi);
  const lp = biquad("lp", 6000, 1.1);
  let p1 = rand01(), p2 = rand01(), p3 = 0;
  const d1 = (f * 2 ** (-9 / 1200)) / SR, d2 = (f * 2 ** (9 / 1200)) / SR;
  for (let i = 0; i < n; i++) {
    const s = i / SR;
    if (i % 16 === 0) retune(lp, "lp", 650 + 6500 * Math.exp(-s / 0.075), 1.1);
    let env = Math.min(1, s / 0.002) * Math.exp(-s / 0.32);
    if (s > dur) env *= Math.exp(-(s - dur) / 0.05);
    const x = saw(p1, d1) + saw(p2, d2) + Math.sin(TAU * p3) * 0.6;
    p1 = (p1 + d1) % 1; p2 = (p2 + d2) % 1; p3 = (p3 + f / 2 / SR) % 1;
    add(bus, start + i, pan, run(lp, x) * env * amp);
  }
}

/** FM electric piano, for the quiet sections. */
function keyNote(bus, t, midi, vel, dur, pan) {
  const f = mtof(midi);
  const start = Math.round(t * SR);
  const n = Math.round((dur + 1.4) * SR);
  for (let i = 0; i < n; i++) {
    const s = i / SR;
    const mod = Math.sin(TAU * f * s) * (1.4 * vel * Math.exp(-s * 3.5) + 0.2);
    let env = Math.min(1, s / 0.004) * Math.exp(-s / 1.1);
    if (s > dur) env *= Math.exp(-(s - dur) / 0.3);
    add(bus, start + i, pan, Math.sin(TAU * f * s + mod) * env * vel * 0.26);
  }
}

/** Sub sine plus a filtered saw an octave up, held for the chord. */
function bassNote(bus, t, dur, midi) {
  const start = Math.round(t * SR);
  const n = Math.round((dur + 0.06) * SR);
  const f = mtof(midi);
  const lp = biquad("lp", 420, 0.9);
  let ph = 0, ps = 0;
  const dt = (f * 2) / SR;
  for (let i = 0; i < n; i++) {
    const s = i / SR;
    let env = Math.min(1, s / 0.008);
    if (s > dur) env *= Math.max(0, 1 - (s - dur) / 0.06);
    ps += f / SR;
    const mid = run(lp, saw(ph, dt));
    ph = (ph + dt) % 1;
    add(bus, start + i, 0, (Math.sin(TAU * ps) * 0.4 + mid * 0.2) * env);
  }
}

/* ------------------------------------------------------------------ drums */

function kick(tr, t, vel = 1) {
  tr.pumps.push([t, 1]);
  const start = Math.round(t * SR);
  let ph = 0;
  for (let i = 0; i < 0.42 * SR; i++) {
    const s = i / SR;
    ph += (48 + 175 * Math.exp(-s * 32)) / SR;
    const body = Math.sin(TAU * ph) * (s < 0.03 ? 1 : Math.exp(-(s - 0.03) * 7.5));
    const click = rand() * Math.exp(-s * 900) * 0.5 + Math.sin(TAU * 2100 * s) * Math.exp(-s * 350) * 0.15;
    add(tr.drums, start + i, 0, Math.tanh((body * 1.25 + click) * 1.5) * 0.78 * vel);
  }
}

function clap(tr, t, vel = 1) {
  const start = Math.round(t * SR);
  const bp = biquad("bp", 1350, 0.8);
  let ph = 0;
  for (let i = 0; i < 0.3 * SR; i++) {
    const s = i / SR;
    const burst = [0, 0.008, 0.017].reduce((v, o) => v + (s >= o ? Math.exp(-(s - o) * 170) : 0), 0);
    const tail = s > 0.02 ? Math.exp(-(s - 0.02) * 13) * 0.55 : 0;
    ph += 195 / SR;
    const body = Math.sin(TAU * ph) * Math.exp(-s * 32) * 0.35;
    const v = (run(bp, rand()) * (burst + tail) * 0.5 + body) * vel * 0.55;
    add(tr.drums, start + i, -0.05, v);
    add(tr.verb, start + i, 0, v * 0.5);
  }
}

/** A tight snare for the roll; `pitch` rises through the build. */
function snare(tr, t, vel, pitch = 1) {
  const start = Math.round(t * SR);
  const hp = biquad("hp", 1600, 0.7);
  let ph = 0;
  for (let i = 0; i < 0.16 * SR; i++) {
    const s = i / SR;
    ph += (185 * pitch) / SR;
    const v = (run(hp, rand()) * Math.exp(-s * 26) * 0.55 + Math.sin(TAU * ph) * Math.exp(-s * 38) * 0.45) * vel * 0.42;
    add(tr.drums, start + i, 0.05, v);
    add(tr.verb, start + i, 0, v * 0.35);
  }
}

function hat(tr, t, vel, open = false) {
  const start = Math.round(t * SR);
  const hp = biquad("hp", open ? 6500 : 8500, 0.7);
  const decay = open ? 0.16 : 0.028;
  for (let i = 0; i < decay * 5 * SR; i++) {
    const s = i / SR;
    add(tr.drums, start + i, open ? -0.2 : 0.25, run(hp, rand()) * Math.exp(-s / decay) * 0.16 * vel);
  }
}

/** A crash: bright noise with a slow tail and a few metallic partials. */
function crash(tr, t, vel = 1) {
  const start = Math.round(t * SR);
  const hp = [biquad("hp", 4200, 0.6), biquad("hp", 4200, 0.6)];
  const partials = [3170, 4510, 5960, 7330];
  for (let i = 0; i < 2.4 * SR; i++) {
    const s = i / SR;
    const env = Math.exp(-s * 1.7) * vel * 0.16;
    const metal = partials.reduce((v, f) => v + Math.sin(TAU * f * s), 0) * 0.04;
    tr.fx[0][start + i] += (run(hp[0], rand()) + metal) * env;
    tr.fx[1][start + i] += (run(hp[1], rand()) + metal) * env;
    if (start + i >= tr.len - 1) break;
  }
}

/** A reversed crash swelling into `t` (the downbeat of a drop). */
function swell(tr, t, dur = BEAT * 2) {
  const start = Math.round((t - dur) * SR);
  const hp = [biquad("hp", 3000, 0.6), biquad("hp", 3000, 0.6)];
  const n = Math.round(dur * SR);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const env = p ** 3 * 0.2;
    add(tr.fx, start + i, -0.4, run(hp[0], rand()) * env);
    add(tr.fx, start + i, 0.4, run(hp[1], rand()) * env);
  }
}

/** Rising, opening noise across `dur` seconds. */
function riser(tr, t, dur, peak = 0.14) {
  const start = Math.round(t * SR);
  const bp = [biquad("bp", 300, 1.4), biquad("bp", 300, 1.4)];
  const n = Math.round(dur * SR);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    if (i % 64 === 0) bp.forEach((b) => retune(b, "bp", 280 * (9000 / 280) ** p, 1.4));
    const env = p ** 2 * peak;
    add(tr.fx, start + i, -0.5, run(bp[0], rand()) * env);
    add(tr.fx, start + i, 0.5, run(bp[1], rand()) * env);
  }
}

/** Falling noise after a drop ends. */
function downlifter(tr, t, dur) {
  const start = Math.round(t * SR);
  const bp = [biquad("bp", 6000, 1.2), biquad("bp", 6000, 1.2)];
  const n = Math.round(dur * SR);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    if (i % 64 === 0) bp.forEach((b) => retune(b, "bp", 6000 * (250 / 6000) ** p, 1.2));
    const env = (1 - p) ** 2 * 0.12;
    add(tr.fx, start + i, -0.4, run(bp[0], rand()) * env);
    add(tr.fx, start + i, 0.4, run(bp[1], rand()) * env);
  }
}

/** The drop: a low boom with a breath of air on top. */
function impact(tr, t, vel = 1) {
  const start = Math.round(t * SR);
  const lp = biquad("lp", 900, 0.7);
  let ph = 0;
  for (let i = 0; i < 2.4 * SR; i++) {
    const s = i / SR;
    ph += (34 + 40 * Math.exp(-s * 6)) / SR;
    const v = (Math.sin(TAU * ph) * Math.exp(-s * 1.6) * 0.55 + run(lp, rand()) * Math.exp(-s * 4) * 0.12) * vel;
    add(tr.drums, start + i, 0, v);
    add(tr.verb, start + i, 0, v * 0.25);
  }
}

/* ------------------------------------------------------------------- mix */

/** Where the chord filter sits, bar by bar (Hz at the start → end of the bar). */
function cutoffFor(b) {
  const p = (k) => (b.i + k) / b.n;
  switch (b.music) {
    case "intro": return [600 * 3 ** p(0), 600 * 3 ** p(1)];
    case "build": return [1800 * 5 ** p(0), 1800 * 5 ** p(1)];
    case "break": return [1100, 4200];
    case "outro": return b.i === 0 ? [7000, 4500] : [3500, 700];
    default: return [8500, 8500];
  }
}

function compose(cut) {
  const bars = plan(cut);
  const tr = Track(bars.length * BAR + TAIL);
  const cut0 = new Float32Array(bars.length + 1);

  bars.forEach((b, k) => {
    const t0 = k * BAR;
    const drop = b.music === "drop" || b.music === "drop2";
    const lastOfSection = b.i === b.n - 1;
    const next = bars[k + 1];
    const nextIsDrop = next && (next.music === "drop" || next.music === "drop2") && next.i === 0;
    [cut0[k]] = cutoffFor(b);

    // Chords: held in the drops and quiet bars, eighth-note stabs through the build.
    const perChord = BAR / b.chords.length;
    b.chords.forEach((name, c) => {
      const { root, notes } = CHORDS[name];
      const t = t0 + c * perChord;
      const end = b.music === "outro" && b.i === 1;
      if (b.music === "build") {
        for (let e = 0; e < 8; e++) {
          if (nextIsDrop && b.i === b.n - 1 && e === 7) continue; // the gap before the drop
          supersaw(tr.chords, t + e * (BEAT / 2), BEAT * 0.32, notes, 0.05, 0.05);
        }
      } else {
        supersaw(tr.chords, t, end ? BAR + TAIL - 0.6 : perChord, notes, drop ? 0.054 : 0.05, end ? 0.6 : 0.1);
      }
      if (b.music !== "intro" && b.music !== "break" && !(b.music === "build")) bassNote(tr.bass, t, end ? BAR : perChord - 0.02, root);
      if (b.music === "build" && b.i === b.n - 1) for (let q = 0; q < 4; q++) if (!(nextIsDrop && q === 3)) bassNote(tr.bass, t + q * BEAT, BEAT * 0.4, root);
    });

    // Melody: plucked hook in the drops (doubled an octave up in the second),
    // electric piano in the intro and break.
    const chord = b.chords[0];
    if (drop) {
      for (const [p, m, l] of HOOK[chord]) {
        pluck(tr.pluck, t0 + p * S16, l * S16 * 0.9, m, 0.2, ((p % 6) / 5) * 0.5 - 0.25);
        if (b.music === "drop2") pluck(tr.pluck, t0 + p * S16, l * S16 * 0.9, m + 12, 0.09, 0.3);
      }
    } else if (b.music === "intro" || b.music === "break") {
      for (const [p, m, l] of HOOK[chord]) keyNote(tr.keys, t0 + p * S16, m, b.music === "intro" ? 0.55 : 0.7, l * S16, ((p % 6) / 5) * 0.6 - 0.3);
    } else if (b.music === "outro" && b.i === 0) {
      for (const [p, m, l] of HOOK.F.slice(0, 3)) pluck(tr.pluck, t0 + p * S16, l * S16 * 0.9, m, 0.18, 0);
      for (const [p, m, l] of HOOK.G.slice(0, 3)) pluck(tr.pluck, t0 + BAR / 2 + p * S16, l * S16 * 0.9, m, 0.18, 0);
    } else if (b.music === "outro") {
      pluck(tr.pluck, t0, BEAT * 2, 81, 0.18, 0);
      keyNote(tr.keys, t0, 69, 0.7, BAR, 0);
    }

    // Drums.
    if (drop) {
      const fill = lastOfSection && next && next.music !== b.music;
      for (let q = 0; q < 4; q++) if (!(fill && q === 3)) kick(tr, t0 + q * BEAT, q === 0 ? 1 : 0.92);
      [1, 3].forEach((q) => clap(tr, t0 + q * BEAT));
      for (let s = 0; s < 16; s++) {
        if (s % 4 === 2) hat(tr, t0 + s * S16, 0.9, true);
        else if (s % 4 !== 0) hat(tr, t0 + s * S16, s % 2 ? 0.45 : 0.6);
      }
      if (fill) for (let s = 12; s < 16; s++) snare(tr, t0 + s * S16, 0.6 + (s - 12) * 0.12, 1.2);
      if (b.i === 0) { impact(tr, t0); crash(tr, t0); }
      else if (b.i % (b.music === "drop2" ? 2 : 4) === 0) crash(tr, t0, 0.7);
      if (fill && next) swell(tr, t0 + BAR, BEAT);
    } else if (b.music === "intro") {
      for (let q = 0; q < 4; q++) tr.pumps.push([t0 + q * BEAT, 0.5]);
      if (b.i === b.n - 1) for (let e = 0; e < 8; e++) hat(tr, t0 + e * (BEAT / 2), e % 2 ? 0.6 : 0.3);
      if (b.i === 0) impact(tr, t0, 0.5);
    } else if (b.music === "build") {
      for (let q = 0; q < 4; q++) tr.pumps.push([t0 + q * BEAT, 0.55]);
      // The roll doubles in speed each half-bar of the build: 4ths, 8ths, 16ths, 32nds.
      const total = b.n * 2;
      for (let h = 0; h < 2; h++) {
        const stage = b.i * 2 + h - (total - 4);
        const step = BEAT / 2 ** Math.max(0, Math.min(3, stage));
        const from = t0 + h * (BAR / 2);
        for (let t = from; t < from + BAR / 2 - 1e-6; t += step) {
          if (nextIsDrop && t >= t0 + BAR - BEAT / 2 - 1e-6) break; // the gap
          const q = (t - t0) / BAR + b.i;
          snare(tr, t, 0.35 + 0.65 * (q / b.n), 1 + 0.9 * (q / b.n));
        }
      }
      if (b.i === 0) riser(tr, t0, BAR * b.n - BEAT / 2);
      if (nextIsDrop && b.i === b.n - 1) swell(tr, t0 + BAR, BEAT * 1.5);
    } else if (b.music === "break") {
      for (let q = 0; q < 4; q++) tr.pumps.push([t0 + q * BEAT, 0.5]);
      downlifter(tr, t0, BEAT * 3);
      riser(tr, t0 + BAR / 2, BAR / 2 - BEAT / 4, 0.12);
      for (let s = 8; s < 16; s++) if (!(nextIsDrop && s === 15)) snare(tr, t0 + s * S16, 0.3 + (s - 8) * 0.08, 1 + (s - 8) * 0.08);
      if (nextIsDrop) swell(tr, t0 + BAR, BEAT);
    } else if (b.music === "outro") {
      if (b.i === 0) {
        impact(tr, t0); crash(tr, t0);
        kick(tr, t0); kick(tr, t0 + BEAT * 2, 0.9);
        clap(tr, t0 + BEAT * 2);
        for (let e = 1; e < 8; e += 2) hat(tr, t0 + e * (BEAT / 2), 0.7, true);
      } else {
        impact(tr, t0, 0.9); crash(tr, t0, 0.8);
        tr.pumps.push([t0, 0.6]);
      }
    }
  });
  cut0[bars.length] = cut0[bars.length - 1];

  // The chord filter, swept per bar.
  const lp = [biquad("lp", 1000, 0.75), biquad("lp", 1000, 0.75)];
  const hpC = [biquad("hp", 170, 0.7), biquad("hp", 170, 0.7)];
  for (let i = 0; i < tr.len; i++) {
    if (i % 32 === 0) {
      const t = i / SR;
      const k = Math.min(bars.length - 1, Math.floor(t / BAR));
      const [a, z] = cutoffFor(bars[k]);
      const f = a * (z / a) ** Math.min(1, (t - k * BAR) / BAR);
      lp.forEach((fl) => retune(fl, "lp", f, 0.75));
    }
    for (let c = 0; c < 2; c++) tr.chords[c][i] = run(hpC[c], run(lp[c], tr.chords[c][i]));
  }

  // Sidechain: everything melodic breathes with the kick (and with ghost
  // kicks where there are no drums), the classic pump.
  const pumps = tr.pumps.sort((a, b) => a[0] - b[0]);
  const duck = (depth, release) => {
    const g = new Float32Array(tr.len).fill(1);
    pumps.forEach(([t, d], k) => {
      const s0 = Math.round(t * SR);
      const s1 = Math.min(tr.len, k + 1 < pumps.length ? Math.round(pumps[k + 1][0] * SR) : tr.len);
      for (let i = s0; i < s1; i++) {
        const s = (i - s0) / SR;
        const x = Math.min(1, s / release);
        g[i] = 1 - depth * d * Math.min(1, s / 0.004) * (1 - x) ** 2;
      }
    });
    return g;
  };
  const duckChords = duck(0.72, 0.36), duckBass = duck(0.9, 0.3), duckLead = duck(0.35, 0.25);

  // Sends.
  const dly = pingPong(tr.pluck[0], tr.pluck[1]);
  const sendL = new Float32Array(tr.len), sendR = new Float32Array(tr.len);
  for (let i = 0; i < tr.len; i++) {
    sendL[i] = tr.chords[0][i] * 0.35 + tr.pluck[0][i] * 0.6 + tr.keys[0][i] * 0.8 + tr.fx[0][i] * 0.6 + tr.verb[0][i];
    sendR[i] = tr.chords[1][i] * 0.35 + tr.pluck[1][i] * 0.6 + tr.keys[1][i] * 0.8 + tr.fx[1][i] * 0.6 + tr.verb[1][i];
  }
  const [wetL, wetR] = reverb(sendL, sendR);

  const out = [new Float32Array(tr.len), new Float32Array(tr.len)];
  const hp = [biquad("hp", 26, 0.7), biquad("hp", 26, 0.7)];
  for (let c = 0; c < 2; c++) {
    const wet = c ? wetR : wetL;
    const d = dly[c];
    for (let i = 0; i < tr.len; i++) {
      const x =
        tr.chords[c][i] * duckChords[i] +
        (tr.pluck[c][i] + d[i] * 0.45) * duckLead[i] +
        tr.keys[c][i] +
        tr.bass[c][i] * duckBass[i] +
        tr.drums[c][i] +
        tr.fx[c][i] +
        wet[i] * 0.85 * duckLead[i];
      out[c][i] = run(hp[c], x);
    }
  }
  return { out: master(out, bars), bars, tr, duckChords };
}

/**
 * Loudness: the drops brought to a set RMS, then a look-ahead peak limiter
 * (3 ms, 80 ms release) under a soft ceiling, and a fade over the tail.
 */
function master(out, bars) {
  // Measure on the drop bars only, so the quiet intro does not set the level.
  let sum = 0, count = 0;
  bars.forEach((b, k) => {
    if (b.music !== "drop" && b.music !== "drop2") return;
    for (let i = Math.round(k * BAR * SR); i < Math.round((k + 1) * BAR * SR); i++) {
      sum += out[0][i] ** 2 + out[1][i] ** 2;
      count += 2;
    }
  });
  const gain = 0.24 / Math.sqrt(sum / count);
  const n = out[0].length;
  const look = Math.round(0.003 * SR);
  const rel = 1 - Math.exp(-1 / (0.08 * SR));
  const ceiling = 0.9;
  const peak = new Float32Array(n);
  for (let i = 0; i < n; i++) peak[i] = Math.max(Math.abs(out[0][i]), Math.abs(out[1][i])) * gain;
  // Sliding max over the look-ahead window.
  const ahead = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let m = peak[i];
    for (let j = 1; j <= look && i + j < n; j++) if (peak[i + j] > m) m = peak[i + j];
    ahead[i] = m;
  }
  let g = 1;
  const fade = Math.round(TAIL * SR);
  for (let i = 0; i < n; i++) {
    const target = ahead[i] > ceiling ? ceiling / ahead[i] : 1;
    g = target < g ? target : g + (target - g) * rel;
    const f = n - i < fade ? (n - i) / fade : 1;
    for (const ch of out) ch[i] = (Math.tanh(ch[i] * gain * g) / Math.tanh(ceiling)) * 0.95 * f;
  }
  return out;
}

/* ------------------------------------------------------------------- SFX */

function sfx(seconds, fn) {
  const len = Math.round(seconds * SR);
  const out = [new Float32Array(len), new Float32Array(len)];
  for (let i = 0; i < len; i++) {
    const v = fn(i / SR, i);
    out[0][i] = Array.isArray(v) ? v[0] : v;
    out[1][i] = Array.isArray(v) ? v[1] : v;
  }
  return out;
}

const SFX = {
  // A soft glass tap for a click/touch.
  tap: () => {
    const hp = biquad("hp", 2500, 0.7);
    return sfx(0.09, (s) => (Math.sin(TAU * 1850 * s) * 0.35 + run(hp, rand()) * 0.25) * Math.exp(-s * 70) * 0.7);
  },
  // A key on a soft keyboard.
  key: () => {
    const bp = biquad("bp", 3200, 1.4);
    return sfx(0.05, (s) => run(bp, rand()) * Math.exp(-s * 140) * 0.55);
  },
  // A UI element popping into place: a quick falling blip.
  pop: () => {
    let ph = 0;
    return sfx(0.12, (s) => {
      ph += (420 + 900 * Math.exp(-s * 60)) / SR;
      return Math.sin(TAU * ph) * Math.exp(-s * 38) * 0.45;
    });
  },
  // Air moving past: for screens sliding in.
  whoosh: () => {
    const bp = biquad("bp", 800, 0.8);
    let k = 0;
    return sfx(0.6, (s) => {
      if (k++ % 64 === 0) retune(bp, "bp", 500 + 2500 * Math.sin(Math.PI * (s / 0.6)), 0.8);
      return run(bp, rand()) * Math.sin(Math.PI * (s / 0.6)) ** 2 * 0.45;
    });
  },
  // A fast whip: bright to dark in a third of a second.
  swish: () => {
    const bp = [biquad("bp", 4000, 0.9), biquad("bp", 4000, 0.9)];
    let k = 0;
    return sfx(0.34, (s) => {
      const p = s / 0.34;
      if (k++ % 32 === 0) bp.forEach((b) => retune(b, "bp", 4500 * (500 / 4500) ** p, 0.9));
      const env = Math.sin(Math.PI * p ** 0.6) ** 2 * 0.5;
      return [run(bp[0], rand()) * env * (1 - p * 0.6), run(bp[1], rand()) * env * (0.4 + p * 0.6)];
    });
  },
  // Success: two bell notes a fourth apart (E6, A6), in the track's key.
  chime: () =>
    sfx(1.2, (s) => {
      const bell = (f, at) => (s < at ? 0 : Math.sin(TAU * f * (s - at) + Math.sin(TAU * f * 3.5 * (s - at)) * 0.6 * Math.exp(-(s - at) * 6)) * Math.exp(-(s - at) * 4));
      return (bell(1318.51, 0) + bell(1760, 0.08)) * 0.22;
    }),
};

/* ------------------------------------------------------------------ files */

function wav([L, R]) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
  }
  return buf;
}

/** RMS in dBFS of [from, to) seconds of a stereo pair. */
function dbfs([L, R], from, to) {
  let s = 0, c = 0;
  for (let i = Math.round(from * SR); i < Math.min(L.length, Math.round(to * SR)); i++) { s += L[i] ** 2 + R[i] ** 2; c += 2; }
  return c ? 10 * Math.log10(s / c + 1e-12) : -120;
}

async function main() {
  await mkdir(path.join(OUT, "sfx"), { recursive: true });
  for (const cut of Object.keys(TL.cuts)) {
    const t = Date.now();
    const { out, bars, tr } = compose(cut);
    const frames = bars.length * BAR * TL.fps + TL.tailFrames;
    if (Math.abs(out[0].length / SR - frames / TL.fps) > 0.01) throw new Error(`music-${cut}: length does not match ${frames} frames`);
    await writeFile(path.join(OUT, `music-${cut}.wav`), wav(out));
    let peak = 0;
    for (const ch of out) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    if (!(peak > 0.3 && peak <= 1)) throw new Error(`music-${cut}: peak ${peak} out of range`);
    console.log(`  music-${cut}.wav  ${bars.length} bars, ${(out[0].length / SR).toFixed(1)} s, peak ${peak.toFixed(2)}  (${Date.now() - t} ms)`);
    if (process.argv.includes("--levels")) {
      // Per-bar loudness of the master and of each bus (pre-master, dB).
      console.log("  bar  section  master  chords  pluck   keys   bass  drums     fx");
      bars.forEach((b, k) => {
        const a = k * BAR, z = a + BAR;
        const row = [out, tr.chords, tr.pluck, tr.keys, tr.bass, tr.drums, tr.fx].map((x) => dbfs(x, a, z).toFixed(1).padStart(6));
        console.log(`  ${String(k).padStart(3)}  ${b.music.padEnd(7)} ${row.join(" ")}`);
      });
    }
  }
  for (const [name, make] of Object.entries(SFX)) await writeFile(path.join(OUT, "sfx", `${name}.wav`), wav(make()));
  console.log(`  sfx: ${Object.keys(SFX).join(", ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
