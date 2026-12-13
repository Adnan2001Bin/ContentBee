/* Live events (jobs.md §7): after every committed change the engine publishes an event on the workspace's Redis
   channel; the API's SSE route relays it to the browser. Events carry ids only. Losing one is harmless: the page also
   polls while SSE is down. */
import { workspaceChannel, type LiveEvent } from "@contentbee/shared/contract";
import type { Redis } from "ioredis";

export type Listener = (event: LiveEvent) => void;

export interface EventBus {
  emit(workspaceId: string, event: LiveEvent): Promise<void>;
  /** Listens to one workspace; returns the function that stops listening. */
  subscribe(workspaceId: string, listener: Listener): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

/** In one process (tests, the e2e server that runs the worker in the API process). */
export class MemoryEventBus implements EventBus {
  private listeners = new Map<string, Set<Listener>>();
  readonly sent: { workspaceId: string; event: LiveEvent }[] = [];
  async emit(workspaceId: string, event: LiveEvent) {
    this.sent.push({ workspaceId, event });
    for (const l of this.listeners.get(workspaceId) ?? []) l(event);
  }
  async subscribe(workspaceId: string, listener: Listener) {
    const set = this.listeners.get(workspaceId) ?? new Set();
    set.add(listener);
    this.listeners.set(workspaceId, set);
    return async () => void set.delete(listener);
  }
  async close() {
    this.listeners.clear();
  }
}

/** Redis pub/sub: workers publish, every API instance subscribes for its connected browsers. `pub` is a normal
 *  connection; subscriptions use one extra connection (a subscribed Redis connection can do nothing else). */
export class RedisEventBus implements EventBus {
  private sub: Redis | null = null;
  private listeners = new Map<string, Set<Listener>>();
  constructor(private readonly pub: Redis) {}

  async emit(workspaceId: string, event: LiveEvent) {
    await this.pub.publish(workspaceChannel(workspaceId), JSON.stringify(event));
  }

  private async subscriber(): Promise<Redis> {
    if (this.sub) return this.sub;
    const sub = this.pub.duplicate();
    sub.on("message", (channel: string, message: string) => {
      const ws = channel.slice(3);
      let event: LiveEvent;
      try {
        event = JSON.parse(message) as LiveEvent;
      } catch {
        return;
      }
      for (const l of this.listeners.get(ws) ?? []) l(event);
    });
    this.sub = sub;
    return sub;
  }

  async subscribe(workspaceId: string, listener: Listener) {
    const sub = await this.subscriber();
    let set = this.listeners.get(workspaceId);
    if (!set) {
      set = new Set();
      this.listeners.set(workspaceId, set);
      await sub.subscribe(workspaceChannel(workspaceId));
    }
    set.add(listener);
    return async () => {
      set!.delete(listener);
      if (set!.size === 0 && this.listeners.get(workspaceId) === set) {
        this.listeners.delete(workspaceId);
        await sub.unsubscribe(workspaceChannel(workspaceId)).catch(() => {});
      }
    };
  }

  async close() {
    this.listeners.clear();
    await this.sub?.quit().catch(() => {});
    this.sub = null;
  }
}
