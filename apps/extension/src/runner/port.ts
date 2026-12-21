/* Messages between the service worker and the driver runner in a platform tab (a chrome.runtime Port). */
import type { ErrorCode } from "@contentbee/shared/rules/browser-protocol";
import type { StepResult } from "../drivers/common";

export type MediaMeta = { name: string; mime: string; chunks: number };

export type PortIn =
  | {
      t: "run";
      platform: string;
      action: string;
      body: unknown;
      data?: unknown;
      pace: { min: number; max: number };
      scale: number;
      media: MediaMeta[];
      /** A post button was already pressed in an earlier step of this job. */
      submitted: boolean;
    }
  | { t: "chunk"; m: number; c: number; b64: string };

export type PortOut =
  | { t: "ready" }
  | { t: "progress"; step: string }
  | { t: "submitted" }
  /** If the page goes away from now on, go on with this step (see DriverCtx.onLeave). */
  | { t: "leave"; next: { url: string; action: string; data?: unknown } }
  | { t: "chunk"; m: number; c: number }
  | { t: "step"; result: StepResult }
  | { t: "fail"; code: ErrorCode; message: string; stage: "before_submit" | "after_submit" };

/** Media goes to the page in base64 chunks of at most this many bytes (runtime messages are JSON). */
export const CHUNK_BYTES = 6 * 1024 * 1024;
