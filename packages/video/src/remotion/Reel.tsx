/* The Remotion templates (A8). One composition draws every template: each scene is the plate (the owner's product photo
   or cut-out already composed on a background, never redrawn) under a moving camera, the transition into it, and the
   words in their zones (never over the product's zone). (A8 fix) A scene with layers moves its wall and its floor +
   product apart (parallax: the wall drifts slower in a zoom, sweeps past in a pan); the hook's words are on screen from
   the first frame; Showcase centres a bold headline, Lookbook sets a tag-like headline on the left with the look's
   number; a brand card writes its words big over its panel. Fonts and right-to-left come from the market pack and the
   language registry. */
import React, { useEffect, useState } from "react";
import { AbsoluteFill, Audio, Img, Sequence, continueRender, delayRender, interpolate, useCurrentFrame } from "remotion";
import { CARD_HEADLINE_MAX, fitText, HEADLINE_MAX, PRICE_SIZE, SUBTITLE_SIZE, windowAt, type ReelLook, type ReelProps, type ReelScene, type Win, type Zone } from "./props";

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

/** A tiny seeded random (the same particles on every frame and in every tab). */
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** (A8.5) The look's ambient motion, BEHIND the product (between the wall and the front layer): drifting dust or
 *  embers, slow bokeh, falling confetti, twinkling sparkles; a light band that sweeps once; the haze drifting. */
function Ambient({ look, W, H, f, frames, haze }: { look: ReelLook; W: number; H: number; f: number; frames: number; haze?: string | null }) {
  const a = look.ambient;
  const r = rng(a.seed);
  const t = f / 30;
  const items: React.ReactNode[] = [];
  const n = a.kind === "dust" ? 46 : a.kind === "embers" ? 30 : a.kind === "bokeh" ? 14 : a.kind === "confetti" ? 34 : a.kind === "sparkle" ? 22 : 0;
  for (let i = 0; i < n; i++) {
    const x0 = r() * W, y0 = r() * H, sp = 0.4 + r(), ph = r() * Math.PI * 2, sz = r();
    if (a.kind === "dust" || a.kind === "embers") {
      const y = (((y0 - t * H * 0.012 * sp * (a.kind === "embers" ? 2.4 : 1)) % H) + H) % H;
      const x = x0 + Math.sin(t * 0.6 * sp + ph) * W * 0.012;
      const d = (a.kind === "embers" ? 2 + sz * 4 : 1.5 + sz * 3) * (W / 1080);
      const o = (a.kind === "embers" ? 0.5 : 0.35) * (0.5 + 0.5 * Math.sin(t * 1.3 * sp + ph));
      items.push(<div key={i} style={{ position: "absolute", left: x, top: y, width: d, height: d, borderRadius: 999, background: a.kind === "embers" ? look.accent : look.light, opacity: o, boxShadow: `0 0 ${d * 3}px ${look.accent}` }} />);
    } else if (a.kind === "bokeh") {
      const d = (60 + sz * 140) * (W / 1080);
      const x = x0 + Math.sin(t * 0.25 * sp + ph) * W * 0.02, y = y0 * 0.65 + Math.cos(t * 0.2 * sp + ph) * H * 0.01;
      items.push(<div key={i} style={{ position: "absolute", left: x - d / 2, top: y - d / 2, width: d, height: d, borderRadius: 999, background: `radial-gradient(circle, ${look.light} 0%, ${look.accent} 55%, transparent 72%)`, opacity: 0.1 + 0.12 * (0.5 + 0.5 * Math.sin(t * 0.7 + ph)), filter: `blur(${2 + sz * 4}px)` }} />);
    } else if (a.kind === "confetti") {
      const y = (((y0 + t * H * 0.03 * sp) % H) + H) % H;
      const x = x0 + Math.sin(t * 1.2 * sp + ph) * W * 0.02;
      const d = (8 + sz * 10) * (W / 1080);
      items.push(<div key={i} style={{ position: "absolute", left: x, top: y, width: d, height: d * 2.2, background: i % 2 ? look.accent : look.light, opacity: 0.7, transform: `rotate(${(t * 90 * sp + ph * 57) % 360}deg)` }} />);
    } else if (a.kind === "sparkle") {
      const d = (14 + sz * 26) * (W / 1080);
      const tw = Math.max(0, Math.sin(t * 2.2 * sp + ph));
      items.push(<div key={i} style={{ position: "absolute", left: x0, top: y0 * 0.8, width: d, height: d, transform: `scale(${0.4 + tw * 0.8}) rotate(45deg)`, opacity: tw * 0.85, background: `radial-gradient(circle, #fff 0%, ${look.light} 30%, transparent 70%)` }} />);
    }
  }
  const sweep = a.sweep ? interpolate(f, [frames * 0.15, frames * 0.85], [-0.6, 1.4], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : null;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {haze ? <Img src={haze} style={{ position: "absolute", left: 0, top: 0, width: W * 1.12, height: H, maxWidth: "none", transform: `translateX(${-W * 0.06 + Math.sin(t * 0.18) * W * 0.05}px)`, opacity: 0.95 }} /> : null}
      {items}
      {sweep != null ? <div style={{ position: "absolute", top: -H * 0.2, left: sweep * W - W * 0.2, width: W * 0.4, height: H * 1.4, transform: "rotate(14deg)", background: `linear-gradient(90deg, transparent, ${look.light}33, transparent)`, filter: "blur(18px)" }} /> : null}
    </AbsoluteFill>
  );
}

function Plate({ s, W, H, next, look }: { s: ReelScene; W: number; H: number; next?: ReelScene; look?: ReelLook | null }) {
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
          {look ? <Ambient look={look} W={W} H={H} f={f + s.from} frames={s.frames} haze={s.haze} /> : null}
          <Layer src={s.front!} w={w} W={W} pw={s.plateWidth} ph={s.plateHeight} />
        </>
      ) : (
        <Layer src={s.plate} w={w} W={W} pw={s.plateWidth} ph={s.plateHeight} />
      )}
    </AbsoluteFill>
  );
}

/** (A8.5) A scene's words in its look: the look's type (bundled fonts for Latin-script words), the inks code measured
 *  on the frame (with a soft scrim only where needed), the headline close above the product, the price as the look says.
 *  Calm looks reveal slowly (a blur clears, a rule grows), lively ones snap in. Mirrors overlay.ts lookOverlay. */
/** Light words get a soft shadow; dark words on a light set look muddy with one. */
const lightHex = (hex: string) => {
  const v = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255 > 0.55;
};

function LookWords({ s, p, last, look }: { s: ReelScene; p: ReelProps; last: boolean; look: ReelLook }) {
  const f = useCurrentFrame();
  const { width: W, height: H, brand, zones, fps } = p;
  const ink = s.ink!;
  const latin = !!s.latin;
  const head = latin ? look.display : { family: brand.displayFont, weight: 800 };
  const body = latin ? look.text : { family: brand.textFont, weight: 600 };
  const upper = latin && look.upper;
  const tracking = latin ? look.tracking : 0;
  const dur = Math.round((look.calm ? 0.55 : 0.25) * fps);
  const inAt = s.first ? 0 : Math.round(Math.min(0.2, s.enter / fps + 0.04) * fps);
  const outAt = last ? p.frames + 1 : s.own - Math.round(0.15 * fps);
  const q = s.first ? (look.calm ? interpolate(f, [0, dur], [0.35, 1], { extrapolateRight: "clamp" }) : 1) : interpolate(f, [inAt, inAt + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const out = last ? 1 : interpolate(f, [outAt, s.own], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const eased = 1 - Math.pow(1 - q, 3);
  const show = Math.min(1, eased * 1.2) * out;
  const blur = look.calm ? (1 - eased) * H * 0.006 : 0;
  const rise = (1 - eased) * H * (look.calm ? 0.008 : 0.02);
  const dir = brand.rtl ? "rtl" : "ltr";
  const raw = s.text.trim();
  const text = upper ? raw.toUpperCase() : raw;
  const card = s.layout === "card";
  const side = p.words === "side" && !card;
  const zone = card ? { x: zones.product.x + zones.product.w * 0.06, y: zones.product.y + zones.product.h * 0.2, w: zones.product.w * 0.88, h: zones.product.h * 0.6 } : s.headline ?? zones.headline;
  const one = !card && !!s.size;
  const fit = one ? { size: s.size!, lines: 1 } : fitText(text, { w: zone.w * W * 0.9, h: zone.h * H * 0.92 }, H, card ? CARD_HEADLINE_MAX : HEADLINE_MAX, card ? 4 : 2);
  const metal = look.fill === "metal";
  const fillStyle: React.CSSProperties = metal
    ? { backgroundImage: `linear-gradient(180deg, ${look.light} 0%, ${look.accent} 48%, ${look.accent} 62%, ${look.light} 100%)`, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.35))" }
    : { color: ink.head.colour, textShadow: ink.head.scrim || !lightHex(ink.head.colour) ? "none" : "0 1px 4px rgba(0,0,0,.25)" };
  const scrim = (sc: { scrim: { colour: string; alpha: number } | null }, pad: number, r: number): React.CSSProperties => (sc.scrim ? { background: hexA(sc.scrim.colour, sc.scrim.alpha), borderRadius: r, padding: `${pad / 2}px ${pad}px`, boxShadow: `0 0 ${pad}px ${hexA(sc.scrim.colour, sc.scrim.alpha * 0.6)}` } : {});
  const badge = s.tip ?? s.look;
  const ruleW = W * 0.07; // overlay.ts RULE_WIDTH
  const row = zones.price;
  const priceSize = Math.min(H * PRICE_SIZE, row.h * H * 0.72);
  return (
    <AbsoluteFill style={{ direction: dir }}>
      {text && (
        <div style={{ ...box(zone, W, H), display: "flex", alignItems: "center", justifyContent: side ? (brand.rtl ? "flex-end" : "flex-start") : "center", opacity: show, transform: `translateY(${rise}px)`, filter: blur ? `blur(${blur}px)` : undefined }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: side ? (brand.rtl ? "flex-end" : "flex-start") : "center", ...scrim(ink.head, fit.size * 0.5, fit.size * 0.4) }}>
            <div style={{ display: "flex", alignItems: "center", gap: fit.size * 0.3 }}>
              {badge ? <span style={{ display: "inline-grid", placeItems: "center", width: fit.size * 1.05, height: fit.size * 1.05, borderRadius: 999, background: look.accent, color: inkOf(look.accent), fontFamily: head.family, fontWeight: head.weight, fontSize: fit.size * 0.6 }}>{badge}</span> : null}
              <span style={{ ...fillStyle, fontFamily: `"${head.family}", ${brand.displayFont}`, fontWeight: head.weight, fontSize: fit.size, lineHeight: 1.15, letterSpacing: `${tracking}em`, whiteSpace: one ? "nowrap" : undefined, textAlign: side ? (brand.rtl ? "right" : "left") : "center" }}>{text}</span>
            </div>
            {look.rule ? <div style={{ width: ruleW * (look.calm ? eased : 1), height: Math.max(2, H * 0.0016), marginTop: fit.size * 0.6, background: metal ? look.accent : ink.head.colour, opacity: 0.9 }} /> : null}
          </div>
        </div>
      )}
      {s.price ? (
        <div style={{ ...box(row, W, H), display: "flex", alignItems: "center", justifyContent: brand.rtl ? "flex-end" : "center", gap: W * 0.012, opacity: show }}>
          {look.price === "plain" ? <div style={{ width: W * 0.06, height: Math.max(2, H * 0.0014), background: metal ? look.accent : ink.row.colour }} /> : null}
          <span style={{ ...(look.price === "plain" ? { ...(metal ? fillStyle : { color: ink.row.colour }), ...scrim(ink.row, W * 0.03, priceSize) } : { background: look.priceFill, color: look.priceInk, borderRadius: look.price === "pill" ? 999 : priceSize * 0.12 }), padding: `${H * 0.006}px ${W * (look.price === "plain" ? 0.03 : 0.05)}px`, fontFamily: `"${head.family}", ${brand.displayFont}`, fontWeight: head.weight, fontSize: priceSize, letterSpacing: `${tracking * 0.5}em` }}>{s.price}</span>
          {look.price === "plain" ? <div style={{ width: W * 0.06, height: Math.max(2, H * 0.0014), background: metal ? look.accent : ink.row.colour }} /> : null}
        </div>
      ) : p.subtitles && s.sub.trim() ? (
        <div style={{ ...box(row, W, H), display: "flex", alignItems: "center", justifyContent: "center", opacity: show }}>
          <span style={{ color: ink.row.colour, ...scrim(ink.row, W * 0.02, H * 0.01), fontFamily: `"${body.family}", ${brand.textFont}`, fontWeight: body.weight, fontSize: fitText(s.sub, { w: row.w * W * 0.92, h: row.h * H * 0.9 }, H, SUBTITLE_SIZE, 2, 1.22).size, lineHeight: 1.22, textAlign: "center", textShadow: ink.row.scrim || !lightHex(ink.row.colour) ? "none" : "0 1px 4px rgba(0,0,0,.3)" }}>{s.sub}</span>
        </div>
      ) : null}
    </AbsoluteFill>
  );
}

const hexA = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const inkOf = (hex: string) => ink(hex);

function Words({ s, p, last }: { s: ReelScene; p: ReelProps; last: boolean }) {
  if (p.look && s.ink) return <LookWords s={s} p={p} last={last} look={p.look} />;
  return <PlainWords s={s} p={p} last={last} />;
}

function PlainWords({ s, p, last }: { s: ReelScene; p: ReelProps; last: boolean }) {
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

/** (A8.5) Loads the look's bundled fonts before the first frame is drawn. */
function useFonts(fonts: ReelProps["fonts"]) {
  const [handle] = useState(() => (fonts?.length ? delayRender("fonts") : null));
  useEffect(() => {
    if (handle == null) return;
    Promise.all((fonts ?? []).map((x) => new FontFace(x.family, `url(${x.url})`, { weight: String(x.weight) }).load().then((ff) => { (document.fonts as unknown as { add: (f: FontFace) => void }).add(ff); })))
      .catch(() => {})
      .finally(() => continueRender(handle));
  }, [handle, fonts]);
}

export const Reel: React.FC<ReelProps> = (p) => {
  const { width: W, height: H } = p;
  useFonts(p.fonts);
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {p.scenes.map((s, i) => (
        <Sequence key={`plate-${i}`} from={s.from} durationInFrames={s.frames} layout="none">
          <Plate s={s} W={W} H={H} next={p.scenes[i + 1]} look={p.look} />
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
