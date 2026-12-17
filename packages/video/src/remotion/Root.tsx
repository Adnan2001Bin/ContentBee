/* The Remotion root: one composition, "Reel", sized and timed by its input (calculateMetadata). */
import React from "react";
import { Composition } from "remotion";
import { EMPTY_PROPS, type ReelProps } from "./props";
import { Reel } from "./Reel";

export const Root: React.FC = () => (
  <Composition
    id="Reel"
    component={Reel as unknown as React.FC<Record<string, unknown>>}
    defaultProps={EMPTY_PROPS as unknown as Record<string, unknown>}
    durationInFrames={EMPTY_PROPS.frames}
    fps={EMPTY_PROPS.fps}
    width={EMPTY_PROPS.width}
    height={EMPTY_PROPS.height}
    calculateMetadata={({ props }) => {
      const p = props as unknown as ReelProps;
      return { durationInFrames: Math.max(1, p.frames), fps: p.fps, width: p.width, height: p.height };
    }}
  />
);
