// Talks to Claude and Deepgram straight from this device, with the keys the
// user saved in Settings. There is no server: keys never leave this browser
// except to go to Anthropic and Deepgram themselves.

import { buildRequest } from "./prompts.js";

const KEYS = "hh-open.keys.v1";

export const DEFAULT_MODEL = "claude-opus-5-5";
export const MODELS = [
  ["claude-opus-5-5", "Claude Opus 5.5 (sharpest, about 1 to 2 cents a suggestion)"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5 (about half the price)"],
  ["claude-haiku-5-5", "Claude Haiku 5.5 (cheapest, less sharp)"],
];

export function getKeys() {
  try {
    return JSON.parse(localStorage.getItem(KEYS) || "{}") || {};
  } catch {
    return {};
  }
}

export function saveKeys(patch) {
  const k = { ...getKeys(), ...patch };
  for (const [name, v] of Object.entries(k)) if (v === "") delete k[name];
  localStorage.setItem(KEYS, JSON.stringify(k));
}

export function forgetKeys() {
  localStorage.removeItem(KEYS);
}

export const hasKeys = () => {
  const k = getKeys();
  return { claude: Boolean(k.anthropic), deepgram: Boolean(k.deepgram) };
};

const DG_PARAMS = {
  model: "nova-3",
  language: "en-US",
  smart_format: "true",
  interim_results: "true",
  utterance_end_ms: "1200",
  endpointing: "300",
};

export function deepgramSocket(who, keyterms = "") {
  const k = getKeys();
  if (!k.deepgram) throw new Error("Add your Deepgram key in Settings first.");
  const params = { ...DG_PARAMS, language: k.language || "en-US" };
  let url = `wss://api.deepgram.com/v1/listen?${new URLSearchParams(params)}`;
  if (who === "room" || who === "them") url += "&diarize=true";
  for (const t of keyterms.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 50)) url += `&keyterm=${encodeURIComponent(t)}`;
  // Browsers can't set headers on a WebSocket, so Deepgram takes the key as a subprotocol.
  return new WebSocket(url, ["token", k.deepgram]);
}

function claudeHeaders(k, beta) {
  const h = {
    "content-type": "application/json",
    "x-api-key": k.anthropic,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  };
  if (beta) h["anthropic-beta"] = beta;
  return h;
}

function friendly(status, err) {
  if (status === 401) return "Claude rejected your Anthropic key. Check it in Settings.";
  if (status === 402 || /credit balance/i.test(err?.error?.message || "")) return "Your Anthropic account is out of credit. Add some under Billing at platform.claude.com.";
  if (status === 429) return "Claude is rate limiting this key. Wait a few seconds and try again.";
  if (status === 529) return "Claude is busy right now. Try again in a moment.";
  return err?.error?.message || `Claude error ${status}`;
}

// Streams a Claude reply. onText gets the full text so far.
async function streamClaude(params, onText, signal) {
  const k = getKeys();
  if (!k.anthropic) throw new Error("Add your Anthropic key in Settings first.");
  const base = { model: k.model || DEFAULT_MODEL, thinking: { type: "adaptive" }, stream: true, ...params };
  const call = (withFallback) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: claudeHeaders(k, withFallback ? "server-side-fallback-2026-07-01" : ""),
      body: JSON.stringify(withFallback ? { ...base, fallbacks: "default" } : base),
      signal,
    });
  let res;
  try {
    res = await call(true);
    if (res.status === 400) res = await call(false);
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("Couldn't reach Claude. Check your internet connection.");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(friendly(res.status, err));
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let full = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      let evt;
      try {
        evt = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta") {
        full += evt.delta.text;
        onText(full);
      } else if (evt.type === "error") {
        throw new Error(evt.error?.message || "Claude stream error");
      } else if (evt.type === "message_delta" && evt.delta?.stop_reason === "refusal") {
        throw new Error("Claude declined to answer this one.");
      }
    }
  }
  return full;
}

// Coaching, recap, follow-up, practice customer and weekly report.
export function coach(body, onText, signal) {
  const { system, messages, effort } = buildRequest(body, "low");
  return streamClaude(
    { max_tokens: body.mode === "recap" || body.mode === "trends" ? 16000 : 4000, output_config: { effort }, system, messages },
    onText,
    signal
  );
}

// A JSON answer that follows a schema (wrap-up form, AI playbook draft).
export async function structured({ system, user, schema, maxTokens = 8000 }, signal) {
  const text = await streamClaude(
    {
      max_tokens: maxTokens,
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content: user }],
    },
    () => {},
    signal
  );
  return JSON.parse(text || "{}");
}
