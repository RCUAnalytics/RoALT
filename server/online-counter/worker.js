import { DurableObject } from "cloudflare:workers";

const EVERY_S = 300;
const TTL_MS = (EVERY_S * 2 + 120) * 1000;
const MAX_IDS = 50_000;
const MAX_PLAYING = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/ping") return new Response("Not found", { status: 404 });
    let id, playing;
    try {
      ({ id, playing = 0 } = await request.json());
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    if (typeof id !== "string" || !UUID.test(id)) return new Response("Bad request", { status: 400 });
    if (!Number.isInteger(playing) || playing < 0) return new Response("Bad request", { status: 400 });
    // A deploy doesn't restart a busy Durable Object: bump the name when Counter's code changes.
    const counter = env.COUNTER.get(env.COUNTER.idFromName("global-v3"));
    return Response.json({ ...(await counter.ping(id, Math.min(playing, MAX_PLAYING))), every: EVERY_S });
  },
};

export class Counter extends DurableObject {
  seen = new Map();
  playing = 0;

  ping(id, playing) {
    const now = Date.now();
    this.drop(id);
    this.seen.set(id, { at: now, playing });
    this.playing += playing;
    for (const [old, { at }] of this.seen) {
      if (now - at <= TTL_MS && this.seen.size <= MAX_IDS) break;
      this.drop(old);
    }
    return { online: this.seen.size, playing: this.playing };
  }

  drop(id) {
    this.playing -= this.seen.get(id)?.playing ?? 0;
    this.seen.delete(id);
  }
}
