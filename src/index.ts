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
    if (req.method === "GET" && (url.pathname === "/privacy" || url.pathname === "/support")) {
      const page = url.pathname === "/privacy" ? PRIVACY_HTML : SUPPORT_HTML;
      return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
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

// The app's privacy policy (linked from the paywall and App Store Connect). A constant string,
// so serving it costs next to no CPU.
const PRIVACY_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Calorie Pet – Privacy Policy</title>
<style>body{font:17px/1.55 -apple-system,system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#222}h1{font-size:28px}h2{font-size:20px;margin-top:28px}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}a{color:#8cf}}</style>
</head><body>
<h1>Calorie Pet – Privacy Policy</h1>
<p><em>Effective 25 December 2026</em></p>
<p>Calorie Pet is made by Nazar Kovalchuk. This policy explains what the app does with your data. In short: almost everything stays on your iPhone. There are no accounts, no ads and no tracking.</p>

<h2>Data that stays on your iPhone</h2>
<p>Your profile and body stats, meal log, history, quests and pet are stored only on your device (and in your device backups). We have no server copy of them.</p>

<h2>Apple Health</h2>
<p>If you allow it, Calorie Pet reads steps, sleep, heart rate, resting heart rate, active energy, weight, height, date of birth and biological sex from Apple Health. It uses them on your device for your pet, quests, trends and calorie goal. Health data is never sent to us, to the AI service or to anyone else, and is never used for advertising. Calorie Pet does not write to Apple Health. You can turn access off anytime in the Health app or in Settings.</p>

<h2>AI meal analysis (Calorie Pet Pro)</h2>
<p>Only after you agree in the app, Calorie Pet sends the following to the AI service so it can estimate what is in your meal:</p>
<ul>
<li>meal photos you take or choose, and any printed text on them (read on your iPhone, for example from a food label),</li>
<li>food names and notes you type for a re-check,</li>
<li>for AI pet reactions: your pet's name and mood, and the food name and calories of the meal you logged.</li>
</ul>
<p>These requests go through the Calorie Pet API (hosted on Cloudflare) to <a href="https://www.deepseek.com">DeepSeek</a>, which runs the AI model and may process the data outside your country, including in China. We do not store your photos or texts. DeepSeek handles the request under its own <a href="https://platform.deepseek.com/downloads/DeepSeek%20Open%20Platform%20Privacy%20Policy.html">privacy policy</a>.</p>
<p>Each request carries a random ID created when you install the app. It is used only to count your daily AI requests and is kept for at most 48 hours. It is not linked to your name, Apple ID or any other identity. Cloudflare may keep short-lived technical logs (such as IP address and request time) for security and reliability.</p>
<p>You can use Calorie Pet without the AI: manual logging and your pet work without sending anything.</p>

<h2>Food search</h2>
<p>When you search for a food in manual entry, the search text is sent to <a href="https://world.openfoodfacts.org/privacy">Open Food Facts</a> to look up nutrition data.</p>

<h2>Purchases</h2>
<p>Subscriptions are handled by Apple. We never see your payment details. Manage or cancel them in Settings › Apple ID › Subscriptions.</p>
<p>To keep track of subscriptions, Calorie Pet uses <a href="https://www.revenuecat.com">RevenueCat</a>. When you start a trial or subscribe, RevenueCat receives the purchase details from Apple and the app (plan, price, country, dates, renewals, cancellations and refunds), linked to a random ID created by the app, not to your name, email or Apple ID. If you installed the app from an Apple Search Ads ad, Apple's attribution service may tell RevenueCat which campaign it was. We use this only to confirm your subscription and to understand how many people subscribe; it is never used for advertising tracking or sold. RevenueCat handles it under its own <a href="https://www.revenuecat.com/privacy">privacy policy</a>.</p>

<h2>Camera and Photos</h2>
<p>The camera is used only to photograph meals. Photos access is used only to save share cards you choose to save.</p>

<h2>Deleting your data</h2>
<p>Use Profile › Reset all data, or delete the app. Because we keep no account or server copy, that removes everything on your device, and the daily counter expires within 48 hours. Subscription records kept by RevenueCat and Apple aren't removed this way; to have the RevenueCat record deleted, email us and we'll delete it.</p>

<h2>Children</h2>
<p>Calorie Pet is not directed at children under 13, and we do not knowingly collect their data.</p>

<h2>Changes</h2>
<p>If this policy changes, the new version will be posted here with a new effective date.</p>

<h2>Contact</h2>
<p>Questions or requests: <a href="mailto:nazar05548@gmail.com">nazar05548@gmail.com</a></p>
</body></html>`;

// Support page for App Store Connect's required Support URL.
const SUPPORT_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Calorie Pet – Support</title>
<style>body{font:17px/1.55 -apple-system,system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#222}h1{font-size:28px}h2{font-size:20px;margin-top:28px}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}a{color:#8cf}}</style>
</head><body>
<h1>Calorie Pet – Support</h1>
<p>Questions, bugs or ideas? Email <a href="mailto:nazar05548@gmail.com">nazar05548@gmail.com</a> and we'll get back to you, usually within two days.</p>

<h2>Subscriptions</h2>
<p><b>Cancel or change your plan:</b> Settings › your name › Subscriptions › Calorie Pet Pro, or in the app: Profile › Manage subscription. Cancel at least 24 hours before renewal to avoid being charged.</p>
<p><b>Restore Pro on a new iPhone:</b> Profile › Restore purchases, signed in with the same Apple ID.</p>
<p><b>Refunds</b> are handled by Apple: <a href="https://reportaproblem.apple.com">reportaproblem.apple.com</a>.</p>

<h2>Common questions</h2>
<p><b>How accurate are the calories?</b> Photo analysis gives an estimate. You can correct any item, tell the AI what's different and re-check, or log food manually. Calorie Pet gives estimates only, not medical advice.</p>
<p><b>Apple Health isn't updating.</b> Open the Health app › Sharing › Apps › Calorie Pet and turn on the data types you want.</p>
<p><b>"You've reached today's AI limit."</b> There's a daily limit on AI requests to keep the service fast for everyone. It resets the next day; manual logging always works.</p>
<p><b>Delete my data:</b> Profile › Reset all data, or delete the app. Everything is stored on your iPhone.</p>

<p><a href="/privacy">Privacy Policy</a></p>
</body></html>`;
