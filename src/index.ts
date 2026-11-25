// Calorie Pet API: a thin proxy that keeps the AI key off the phone.
// The app sends the same chat-completions body it used to send to DeepSeek; this Worker
// checks the app token, a per-device daily quota and the request size, then streams the
// request to DeepSeek with the secret key. It never parses the body, to stay within the
// free plan's 10 ms CPU limit.

export interface Env {
  DEEPSEEK_API_KEY: string;
  APP_TOKEN: string;
  USAGE: KVNamespace;
  DAILY_LIMIT?: string;
}

const UPSTREAM = "https://api.deepseek.com/chat/completions";
const MAX_BODY_BYTES = 4 * 1024 * 1024; // one 1300 px photo is ~0.5–1.5 MB as base64

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method !== "POST" || url.pathname !== "/v1/chat") return error("Not found", 404);

    // Only our app (shared token), and every request names its device for the quota.
    if (req.headers.get("x-app-token") !== env.APP_TOKEN) return error("Unauthorized", 401);
    const device = req.headers.get("x-device-id") ?? "";
    if (!/^[0-9A-F-]{36}$/i.test(device)) return error("Missing device id", 400);

    // Size cap from the header, so the body is never read here: parsing a photo-sized
    // JSON body would burn CPU time (the free plan allows 10 ms per request).
    const length = Number(req.headers.get("content-length") ?? "0");
    if (!length) return error("Missing length", 411);
    if (length > MAX_BODY_BYTES) return error("Request too large", 413);

    // Daily quota per device (KV is eventually consistent, so this is approximate — fine here).
    const day = new Date().toISOString().slice(0, 10);
    const key = `${day}:${device}`;
    const used = Number((await env.USAGE.get(key)) ?? 0);
    if (used >= Number(env.DAILY_LIMIT ?? 60)) return error("Daily limit reached. Try again tomorrow.", 429);

    // Stream the request straight through; waiting on DeepSeek doesn't count as CPU time.
    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(length),
        authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
      },
      body: req.body,
    });
    if (upstream.ok) await env.USAGE.put(key, String(used + 1), { expirationTtl: 60 * 60 * 48 });
    return new Response(upstream.body, { status: upstream.status, headers: { "content-type": "application/json" } });
  },
};

// Same shape as DeepSeek's errors, so the app's error handling keeps working.
function error(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: { message } }), { status, headers: { "content-type": "application/json" } });
}
