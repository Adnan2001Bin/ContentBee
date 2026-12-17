/* The Remotion templates (A8). One composition draws every template: each scene is the plate (the owner's product photo
   or cut-out already composed on a background, never redrawn) under a moving camera, the transition into it, and the
   words in their zones (never over the product's zone). Showcase, Lookbook, Slideshow and Tips differ in their camera
   moves, transitions and music mood (chosen by code, shared/rules/video.ts) and in small touches drawn here (the tip
   number, the price pill). Fonts and right-to-left come from the market pack and the language registry. */
import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, useCurrentFrame } from "remotion";
import { headlineSize, PRICE_SIZE, SUBTITLE_SIZE, windowAt, type ReelProps, type ReelScene, type Zone } from "./props";

const box = (z: Zone, W: number, H: number): React.CSSProperties => ({ position: "absolute", left: z.x * W, top: z.y * H, width: z.w * W, height: z.h * H });

function ink(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x333333;
  const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const l = 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  return 1.05 / (l + 0.05) >= (l + 0.05) / (0.007 + 0.05) ? "#ffffff" : "#141414";
}


function Plate({ s, W, next }: { s: ReelScene; W: number; H: number; next?: ReelScene }) {
  const f = useCurrentFrame();
  const w = windowAt(s.move, f / Math.max(1, s.frames - 1));
  const k = W / (w.s * s.plateWidth);
  // the transition into this scene (it lies over the last one)
  let opacity = 1, tx = 0, scale = 1;
  if (s.enter > 0 && f < s.enter) {
    const q = f / s.enter;
    if (s.transition === "fade") opacity = q;
    if (s.transition === "slide") tx = (1 - q) * W;
    if (s.transition === "zoom") { opacity = q; scale = 1.15 - 0.15 * q; }
  }
  // the next scene slides in: this one slides out
  if (next && next.transition === "slide" && next.enter > 0) {
    const startOut = s.frames - next.enter;
    if (f >= startOut) tx = -((f - startOut) / next.enter) * W;
  }
  return (
    <AbsoluteFill style={{ overflow: "hidden", opacity, transform: `translateX(${tx}px) scale(${scale})`, transformOrigin: "50% 50%" }}>
      <Img
        src={s.plate}
        style={{ position: "absolute", left: 0, top: 0, width: s.plateWidth, height: s.plateHeight, maxWidth: "none", transformOrigin: "0 0", transform: `translate(${-w.x * s.plateWidth * k}px, ${-w.y * s.plateHeight * k}px) scale(${k})` }}
      />
    </AbsoluteFill>
  );
}

function Words({ s, p, last }: { s: ReelScene; p: ReelProps; last: boolean }) {
  const f = useCurrentFrame();
  const { width: W, height: H, brand, zones, fps } = p;
  const inAt = Math.round(Math.min(0.25, s.enter / fps + 0.05) * fps);
  const outAt = last ? p.frames + 1 : s.own - Math.round(0.2 * fps);
  const show = interpolate(f, [inAt, inAt + Math.round(0.3 * fps)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) * (last ? 1 : interpolate(f, [outAt, s.own], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const rise = (1 - show) * H * 0.012;
  const colour = brand.colors[0] ?? "#3d5a80";
  const dir = brand.rtl ? "rtl" : "ltr";
  const head: React.CSSProperties =
    p.textStyle === "bold" ? { background: "rgba(20,20,20,0.82)", color: "#fff", borderRadius: H * 0.008, padding: `${H * 0.008}px ${W * 0.025}px` }
      : p.textStyle === "label" ? { background: colour, color: ink(colour), borderRadius: 999, padding: `${H * 0.008}px ${W * 0.03}px` }
        : { color: "#fff", textShadow: "0 2px 12px rgba(0,0,0,.65)" };
  return (
    <AbsoluteFill style={{ opacity: show, transform: `translateY(${rise}px)`, direction: dir }}>
      {s.text.trim() && (
        <div style={{ ...box(zones.headline, W, H), display: "flex", alignItems: "center", justifyContent: brand.rtl ? "flex-end" : "center" }}>
          <div style={{ ...head, fontFamily: brand.displayFont, fontWeight: 700, fontSize: headlineSize(s.text, H), lineHeight: 1.15, textAlign: brand.rtl ? "right" : "center", maxWidth: "100%", display: "flex", alignItems: "center", gap: W * 0.02 }}>
            {s.tip ? <span style={{ display: "inline-grid", placeItems: "center", minWidth: H * 0.04, height: H * 0.04, borderRadius: 999, background: colour, color: ink(colour), fontSize: H * 0.022 }}>{s.tip}</span> : null}
            <span>{s.text}</span>
          </div>
        </div>
      )}
      {s.price && (
        <div style={{ ...box(zones.price, W, H), display: "flex", alignItems: "center", justifyContent: brand.rtl ? "flex-end" : "center" }}>
          <span style={{ background: colour, color: ink(colour), borderRadius: 999, padding: `${H * 0.004}px ${W * 0.035}px`, fontFamily: brand.displayFont, fontWeight: 700, fontSize: H * PRICE_SIZE }}>{s.price}</span>
        </div>
      )}
      {p.subtitles && s.sub.trim() && (
        <div style={{ ...box(zones.subtitle, W, H), display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <span style={{ background: "rgba(0,0,0,0.55)", color: "#fff", borderRadius: H * 0.006, padding: `${H * 0.004}px ${W * 0.015}px`, fontFamily: brand.textFont, fontWeight: 500, fontSize: H * SUBTITLE_SIZE, lineHeight: 1.25, textAlign: "center" }}>{s.sub}</span>
        </div>
      )}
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
        : <div style={{ width: size, height: size, borderRadius: 999, background: colour, color: ink(colour), display: "grid", placeItems: "center", fontFamily: brand.textFont, fontWeight: 700, fontSize: size * 0.38 }}>{brand.initials.slice(0, 3)}</div>}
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
