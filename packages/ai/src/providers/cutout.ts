/* Background removal (A7, specs/ai/architecture.md §21). Agents talk only to `CutoutProvider`; the service gives a
   mask, and the cut-out itself is always the photo's own pixels with that mask (packages/media cutoutFromMask), so
   no service can change the product.

   - PhotoroomCutout: Photoroom's Remove Background API (POST https://sdk.photoroom.com/v1/segment, multipart
     `image_file`, header `x-api-key`; checked in Photoroom's docs 2026-12-17). A key starting with `sandbox_` is the
     free sandbox (watermarked, up to ~1,000 calls a month and 100 a day): its calls cost $0. 402 = no credits left,
     429 = rate limited, 401/403 = a bad key. The key is never logged or put in an error.
   - FakeCutout: a mask made by code from the photo's border colour (tests, the e2e server); never a network. */
import { borderMask } from "@contentbee/media";
import { AiError } from "../types";

export type CutoutResult = {
  /** The service's answer: a PNG whose alpha (or grey level) is the mask. Its RGB is used only on soft edges. */
  png: Buffer;
  /** Whether the PNG's RGB may be used on soft edges (a real service cleans the old background off the edge). */
  edgeRgb: boolean;
  /** What it cost, in micro-dollars (the provider's price from config; $0 in the sandbox). */
  costMicros: number;
  /** Shown in ai_usage (`model`). */
  model: string;
};

export interface CutoutProvider {
  /** "photoroom", "fake". */
  readonly name: string;
  /** The service runs on its free test key (a `sandbox_` prefix; watermarked results). Never the key itself. */
  readonly sandbox?: boolean;
  /** The price of one call before it runs (for the meter's reservation). */
  estimateMicros(): number;
  /** One mask for a photo (JPEG, upright). Throws AiError: `cap` for the service's own limit (402), `unavailable`
   *  (network, 429, 5xx), `invalid` (bad key, refused photo). */
  cutout(photo: Buffer, opts?: { signal?: AbortSignal }): Promise<CutoutResult>;
}

export type PhotoroomOptions = { apiKey: string; priceMicros: number; fetch?: typeof fetch; baseURL?: string; timeoutMs?: number };

export class PhotoroomCutout implements CutoutProvider {
  readonly name = "photoroom";
  constructor(private readonly o: PhotoroomOptions) {}

  get sandbox() {
    return this.o.apiKey.startsWith("sandbox_");
  }

  estimateMicros() {
    return this.o.priceMicros;
  }

  async cutout(photo: Buffer, opts: { signal?: AbortSignal } = {}): Promise<CutoutResult> {
    const form = new FormData();
    form.append("image_file", new Blob([new Uint8Array(photo)], { type: "image/jpeg" }), "photo.jpg");
    form.append("format", "png");
    form.append("channels", "rgba");
    form.append("size", "full");
    form.append("crop", "false");
    const f = this.o.fetch ?? fetch;
    const timeout = AbortSignal.timeout(this.o.timeoutMs ?? 60_000);
    let res: Response;
    try {
      res = await f(`${this.o.baseURL ?? "https://sdk.photoroom.com"}/v1/segment`, { method: "POST", headers: { "x-api-key": this.o.apiKey, accept: "image/png, application/json" }, body: form, signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout });
    } catch {
      throw new AiError("unavailable", "The background removal service didn't answer.", { model: this.model });
    }
    const type = res.headers.get("content-type") ?? "";
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      // the API may also answer JSON with a base64 image
      const png = type.includes("json") ? Buffer.from((JSON.parse(buf.toString("utf8")) as { base64img?: string }).base64img ?? "", "base64") : buf;
      if (png.length < 8 || png[0] !== 0x89 || png[1] !== 0x50) throw new AiError("invalid", "The background removal service sent something that isn't an image.", { model: this.model, retryable: false });
      return { png, edgeRgb: true, costMicros: this.sandbox ? 0 : this.o.priceMicros, model: this.model };
    }
    const detail = await res.text().then((t) => readDetail(t)).catch(() => "");
    if (res.status === 402) throw new AiError("cap", "The background removal service's limit is used up.", { model: this.model, retryable: false, detail: "provider" });
    if (res.status === 429) throw new AiError("unavailable", "The background removal service is busy (too many images at once).", { model: this.model, detail });
    if (res.status >= 500) throw new AiError("unavailable", "The background removal service had a problem.", { model: this.model, detail });
    if (res.status === 401 || res.status === 403) throw new AiError("invalid", "The background removal key isn't accepted. Check CUTOUT_API_KEY.", { model: this.model, retryable: false });
    throw new AiError("invalid", "The background removal service couldn't use this photo.", { model: this.model, retryable: false, detail });
  }

  private get model() {
    return this.sandbox ? "segment-sandbox" : "segment";
  }
}

/** The service's own words, short, never with the key (it is never in the body anyway). */
function readDetail(body: string): string {
  try {
    const j = JSON.parse(body) as { detail?: string; error?: { message?: string }; message?: string };
    return String(j.detail ?? j.error?.message ?? j.message ?? "").slice(0, 200);
  } catch {
    return body.slice(0, 200);
  }
}

export type FakeCutoutFailure = "limit" | "unavailable" | "invalid";

export class FakeCutout implements CutoutProvider {
  readonly name = "fake";
  readonly calls: number[] = [];
  private failures: FakeCutoutFailure[] = [];
  constructor(private readonly priceMicros = 20_000) {}

  estimateMicros() {
    return this.priceMicros;
  }

  failNext(...f: FakeCutoutFailure[]): this {
    this.failures.push(...f);
    return this;
  }

  async cutout(photo: Buffer): Promise<CutoutResult> {
    this.calls.push(photo.length);
    const fail = this.failures.shift();
    if (fail === "limit") throw new AiError("cap", "The background removal service's limit is used up.", { model: "fake-segment", retryable: false, detail: "provider" });
    if (fail === "unavailable") throw new AiError("unavailable", "The background removal service didn't answer.", { model: "fake-segment" });
    if (fail === "invalid") throw new AiError("invalid", "The background removal service couldn't use this photo.", { model: "fake-segment", retryable: false });
    return { png: await borderMask(photo), edgeRgb: false, costMicros: this.priceMicros, model: "fake-segment" };
  }
}
