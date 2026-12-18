/* The Remotion templates (A8). One composition draws every template: each scene is the plate (the owner's product photo
   or cut-out already composed on a background, never redrawn) under a moving camera, the transition into it, and the
   words in their zones (never over the product's zone). (A8 fix) A scene with layers moves its wall and its floor +
   product apart (parallax: the wall drifts slower in a zoom, sweeps past in a pan); the hook's words are on screen from
   the first frame; Showcase centres a bold headline, Lookbook sets a tag-like headline on the left with the look's
   number; a brand card writes its words big over its panel. Fonts and right-to-left come from the market pack and the
   language registry. */
import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, useCurrentFrame } from "remotion";
import { CARD_HEADLINE_MAX, fitText, HEADLINE_MAX, PRICE_SIZE, SUBTITLE_SIZE, windowAt, type ReelProps, type ReelScene, type Win, type Zone } from "./props";

const box = (z: Zone, W: number, H: number): React.CSSProperties => ({ position: "absolute", left: z.x * W, top: z.y * H, width: z.w * W, height: z.h * H });

function ink(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x333333;
  const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const l = 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  return 1.05 / (l + 0.05) >= (l + 0.05) / (0.007 + 0.05) ? "#ffffff" : "#141414";
}

/** One picture under a camera window (the whole plate, or one of its layers). */
function Layer({ src, w, W, pw, ph }: { src: string; w: Win; W: number; pw: number; ph: number }) {
  const k = W / (w.s * pw);
  return <Img src={src} style={{ position: "absolute", left: 0, top: 0, width: pw, height: ph, maxWidth: "none", transformOrigin: "0 0", transform: `translate(${-w.x * pw * k}px, ${-w.y * ph * k}px) scale(${k})` }} />;
}

function Plate({ s, W, next }: { s: ReelScene; W: number; H: number; next?: ReelScene }) {
  const f = useCurrentFrame();
  const p = f / Math.max(1, s.frames - 1);
  const w = windowAt(s.move, p, s.curve);
  // the transition into this scene (it lies over the last one)
  let opacity = 1, tx = 0, scale = 1;
  if (s.enter > 0 && f < s.enter) {
    const q = f / s.enter;
    if (s.transition === "fade") opacity = q;
    if (s.transition === "slide") tx = (1 - q) * (1 - q) * W;
    if (s.transition === "zoom") { opacity = Math.min(1, q * 1.6); scale = 1.18 - 0.18 * q; }
  }
  // the next scene slides in: this one slides out
  if (next && next.transition === "slide" && next.enter > 0) {
    const startOut = s.frames - next.enter;
    if (f >= startOut) { const q = (f - startOut) / next.enter; tx = -q * q * W * 0.6; }
  }
  // the next scene zooms through: this one pushes on a little
  if (next && next.transition === "zoom" && next.enter > 0) {
    const startOut = s.frames - next.enter;
    if (f >= startOut) scale *= 1 + 0.12 * ((f - startOut) / next.enter);
  }
  const layered = !!(s.back && s.front && s.backMove);
  return (
    <AbsoluteFill style={{ overflow: "hidden", opacity, transform: `translateX(${tx}px) scale(${scale})`, transformOrigin: "50% 50%" }}>
      {layered ? (
        <>
          <Layer src={s.back!} w={windowAt(s.backMove!, p, s.curve)} W={W} pw={s.plateWidth} ph={s.plateHeight} />
          <Layer src={s.front!} w={w} W={W} pw={s.plateWidth} ph={s.plateHeight} />
        </>
      ) : (
        <Layer src={s.plate} w={w} W={W} pw={s.plateWidth} ph={s.plateHeight} />
      )}
    </AbsoluteFill>
  );
}

function Words({ s, p, last }: { s: ReelScene; p: ReelProps; last: boolean }) {
  const f = useCurrentFrame();
  const { width: W, height: H, brand, zones, fps } = p;
  // the hook's words are there from the first frame; the others come in as their scene settles
  const inAt = s.first ? 0 : Math.round(Math.min(0.2, s.enter / fps + 0.04) * fps);
  const outAt = last ? p.frames + 1 : s.own - Math.round(0.15 * fps);
  const show = (s.first ? 1 : interpolate(f, [inAt, inAt + Math.round(0.22 * fps)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })) * (last ? 1 : interpolate(f, [outAt, s.own], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const rise = (1 - show) * H * 0.015;
  const colour = brand.colors[0] ?? "#3d5a80";
  const dir = brand.rtl ? "rtl" : "ltr";
  const text = s.text.trim();
  const card = s.layout === "card";
  const side = p.words === "side" && !card;
  const zone = card ? { x: zones.product.x + zones.product.w * 0.06, y: zones.product.y + zones.product.h * 0.2, w: zones.product.w * 0.88, h: zones.product.h * 0.6 } : zones.headline;
  // (A8 re-test 2) a product scene's headline is one line at the size fitHeadline chose (measured with the same font)
  const one = !card && !!s.size;
  const fit = one ? { size: s.size!, lines: 1 } : fitText(text, { w: zone.w * W * (side ? 0.8 : 0.9), h: zone.h * H * 0.92 }, H, card ? CARD_HEADLINE_MAX : HEADLINE_MAX, card ? 4 : 2);
  const pad = `${fit.size * 0.22}px ${fit.size * (one ? 0.3 : 0.45)}px`;
  const head: React.CSSProperties = card
    ? { color: ink(colour), textShadow: ink(colour) === "#ffffff" ? "0 3px 18px rgba(0,0,0,.35)" : "none" }
    : side ? { background: colour, color: ink(colour), borderRadius: fit.size * 0.25, padding: pad }
      : p.textStyle === "bold" ? { background: "rgba(16,16,16,0.86)", color: "#fff", borderRadius: fit.size * 0.22, padding: pad }
        : p.textStyle === "label" ? { background: colour, color: ink(colour), borderRadius: 999, padding: pad }
          : { color: "#fff", textShadow: "0 2px 14px rgba(0,0,0,.7)" };
  const justify = side ? (brand.rtl ? "flex-end" : "flex-start") : brand.rtl && !card ? "flex-end" : "center";
  const row = zones.price;
  return (
    <AbsoluteFill style={{ opacity: show, transform: `translateY(${rise}px)`, direction: dir }}>
      {text && (
        <div style={{ ...box(zone, W, H), display: "flex", alignItems: "center", justifyContent: justify }}>
          <div style={{ ...head, fontFamily: brand.displayFont, fontWeight: 800, fontSize: fit.size, lineHeight: 1.12, textAlign: side ? (brand.rtl ? "right" : "left") : "center", maxWidth: one ? "none" : "100%", whiteSpace: one ? "nowrap" : undefined, display: "flex", alignItems: "center", gap: fit.size * 0.35, letterSpacing: one ? 0 : "-0.01em" }}>
            {s.tip || s.look ? <span style={{ display: "inline-grid", placeItems: "center", minWidth: fit.size * 1.15, height: fit.size * 1.15, borderRadius: 999, background: side ? ink(colour) : colour, color: side ? colour : ink(colour), fontSize: fit.size * 0.62 }}>{s.tip ?? s.look}</span> : null}
            <span>{text}</span>
          </div>
        </div>
      )}
      {s.price ? (
        <div style={{ ...box(row, W, H), display: "flex", alignItems: "center", justifyContent: brand.rtl ? "flex-end" : "center" }}>
          <span style={{ background: colour, color: ink(colour), borderRadius: 999, padding: `${H * 0.006}px ${W * 0.05}px`, fontFamily: brand.displayFont, fontWeight: 800, fontSize: Math.min(H * PRICE_SIZE, row.h * H * 0.72), boxShadow: "0 6px 24px rgba(0,0,0,.25)" }}>{s.price}</span>
        </div>
      ) : p.subtitles && s.sub.trim() ? (
        <div style={{ ...box(row, W, H), display: "flex", alignItems: "center", justifyContent: "center" }}>
          <span style={{ background: "rgba(0,0,0,0.62)", color: "#fff", borderRadius: H * 0.008, padding: `${H * 0.004}px ${W * 0.02}px`, fontFamily: brand.textFont, fontWeight: 600, fontSize: fitText(s.sub, { w: row.w * W * 0.92, h: row.h * H * 0.9 }, H, SUBTITLE_SIZE, 2, 1.22).size, lineHeight: 1.22, textAlign: "center" }}>{s.sub}</span>
        </div>
      ) : null}
    </AbsoluteFill>
  );
}

function Logo({ p }: { p: ReelProps }) {
  const { brand, zones, width: W, height: H } = p;
  if (!brand.showLogo) return null;
  const z = zones.logo;
  const size = Math.min(z.w * W, z.h * H);
  const colour = brand.colors[0] ?? "#3d5a80";
  return (
    <div style={{ position: "absolute", left: z.x * W, top: z.y * H, width: size, height: size }}>
      {brand.logo ? <Img src={brand.logo} style={{ width: size, height: size, objectFit: "contain" }} />
        : <div style={{ width: size, height: size, borderRadius: 999, background: colour, color: ink(colour), display: "grid", placeItems: "center", fontFamily: brand.textFont, fontWeight: 700, fontSize: size * 0.38, boxShadow: "0 2px 10px rgba(0,0,0,.2)" }}>{brand.initials.slice(0, 3)}</div>}
    </div>
  );
}

export const Reel: React.FC<ReelProps> = (p) => {
  const { width: W, height: H } = p;
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {p.scenes.map((s, i) => (
        <Sequence key={`plate-${i}`} from={s.from} durationInFrames={s.frames} layout="none">
          <Plate s={s} W={W} H={H} next={p.scenes[i + 1]} />
        </Sequence>
      ))}
      {p.scenes.map((s, i) => (
        <Sequence key={`words-${i}`} from={s.from} durationInFrames={i === p.scenes.length - 1 ? p.frames - s.from : s.own} layout="none">
          <Words s={s} p={p} last={i === p.scenes.length - 1} />
        </Sequence>
      ))}
      <Logo p={p} />
      {p.music ? <Audio src={p.music} /> : null}
    </AbsoluteFill>
  );
};
