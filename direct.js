// Talks to the user's chosen AI (Claude, ChatGPT, Gemini, OpenRouter or any
// OpenAI-compatible service) and Deepgram straight from this device, with the
// keys the user saved in Settings. There is no server: keys never leave this
// device except to go to those services themselves.

import { buildRequest } from "./prompts.js";

const KEYS = "hh-open.keys.v1";

// ------------------------------------------------------------ AI providers
// The user picks one AI to write coaching and notes. Claude is called on its
// own API; everything else speaks the OpenAI-style chat API.

export const PROVIDERS = {
  anthropic: {
    name: "Claude",
    company: "Anthropic",
    keyHint: "sk-ant-…",
    keyUrl: "https://platform.claude.com/settings/keys",
    keySite: "platform.claude.com",
    models: [
      ["claude-opus-5-5", "Claude Opus 5.5 (sharpest, about 1 to 2 cents a suggestion)"],
      ["claude-sonnet-5-5", "Claude Sonnet 5.5 (about half the price)"],
      ["claude-haiku-5-5", "Claude Haiku 5.5 (cheapest, fastest)"],
    ],
    defaultModel: "claude-opus-5-5",
  },
  openai: {
    name: "ChatGPT",
    company: "OpenAI",
    keyHint: "sk-…",
    keyUrl: "https://platform.openai.com/api-keys",
    keySite: "platform.openai.com",
    base: "https://api.openai.com/v1",
    models: [],
    defaultModel: "",
  },
  gemini: {
    name: "Gemini",
    company: "Google",
    keyHint: "AIza…",
    keyUrl: "https://aistudio.google.com/apikey",
    keySite: "aistudio.google.com",
    base: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: [
      ["gemini-flash-latest", "Gemini Flash, latest (fast, low cost)"],
      ["gemini-flash-lite-latest", "Gemini Flash-Lite, latest (cheapest)"],
      ["gemini-pro-latest", "Gemini Pro, latest (sharpest, slower)"],
    ],
    defaultModel: "gemini-flash-latest",
  },
  openrouter: {
    name: "OpenRouter",
    company: "OpenRouter (Grok, Llama, DeepSeek, Mistral and more)",
    keyHint: "sk-or-…",
    keyUrl: "https://openrouter.ai/settings/keys",
    keySite: "openrouter.ai",
    base: "https://openrouter.ai/api/v1",
    models: [],
    defaultModel: "",
  },
  custom: {
    name: "Other",
    company: "any OpenAI-compatible service",
    keyHint: "Paste key",
    keyUrl: "",
    keySite: "",
    base: "",
    models: [],
    defaultModel: "",
  },
};
export const PROVIDER_ORDER = ["anthropic", "openai", "gemini", "openrouter", "custom"];

// Kept for older imports: Claude's models.
export const DEFAULT_MODEL = PROVIDERS.anthropic.defaultModel;
export const MODELS = PROVIDERS.anthropic.models;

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

// The chosen AI. Older installs only ever had Claude.
export const currentProvider = (k = getKeys()) => (PROVIDERS[k.provider] ? k.provider : "anthropic");
export const providerName = (p = currentProvider()) => PROVIDERS[p].name;
export const keyFor = (p, k = getKeys()) => k[p] || "";
export const baseFor = (p, k = getKeys()) => (p === "custom" ? String(k.customBase || "").replace(/\/+$/, "") : PROVIDERS[p].base);

export function modelFor(p = currentProvider(), k = getKeys()) {
  if (p === "anthropic") return k.model || DEFAULT_MODEL;
  return (k.models || {})[p] || PROVIDERS[p].defaultModel || "";
}

export function setModel(p, model) {
  if (p === "anthropic") return saveKeys({ model });
  saveKeys({ models: { ...(getKeys().models || {}), [p]: model } });
}

export const hasKeys = () => {
  const k = getKeys();
  const p = currentProvider(k);
  const ai = Boolean(keyFor(p, k)) && (p !== "custom" || Boolean(baseFor(p, k))) && Boolean(modelFor(p, k));
  return { ai, claude: ai, deepgram: Boolean(k.deepgram), provider: p };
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

function claudeHeaders(key, beta) {
  const h = {
    "content-type": "application/json",
    "x-api-key": key,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  };
  if (beta) h["anthropic-beta"] = beta;
  return h;
}

function compatHeaders(p, key) {
  const h = { "content-type": "application/json", authorization: `Bearer ${key}` };
  if (p === "openrouter") {
    h["HTTP-Referer"] = location.origin;
    h["X-Title"] = "Helping Hands";
  }
  return h;
}

function friendly(p, status, err) {
  const name = providerName(p);
  const msg = err?.error?.message || (typeof err?.error === "string" ? err.error : "") || err?.message || "";
  const site = PROVIDERS[p].keySite || "your provider's site";
  if (status === 401 || status === 403) return `${name} rejected your key. Check it in Settings, Change AI.`;
  if (status === 402 || /credit balance|insufficient_quota|exceeded your current quota|billing/i.test(msg)) return `Your ${name} account is out of credit. Add some under Billing at ${site}.`;
  if (status === 404 || /model.*(not found|does not exist)|no endpoints/i.test(msg)) return `${name} doesn't know the model "${modelFor(p)}". Pick another in Settings.`;
  if (status === 429) return `${name} is rate limiting this key. Wait a few seconds and try again.`;
  if (status === 529 || status === 503) return `${name} is busy right now. Try again in a moment.`;
  return msg || `${name} error ${status}`;
}

async function reach(p, doFetch) {
  try {
    return await doFetch();
  } catch (err) {
    if (err.name === "AbortError" || err.name === "TimeoutError") throw err;
    throw new Error(`Couldn't reach ${providerName(p)}. Check your internet connection.`);
  }
}

// Reads a server-sent-events body, calling onEvent with each parsed JSON event.
async function readSSE(res, onEvent) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let evt;
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }
      onEvent(evt);
    }
  }
}

// ------------------------------------------------------------------ Claude

async function streamClaude(params, onText, signal) {
  const k = getKeys();
  const key = keyFor("anthropic", k);
  if (!key) throw new Error("Add your Claude key in Settings first.");
  const base = { model: modelFor("anthropic", k), thinking: { type: "adaptive" }, stream: true, ...params };
  const call = (withFallback) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: claudeHeaders(key, withFallback ? "server-side-fallback-2026-07-01" : ""),
      body: JSON.stringify(withFallback ? { ...base, fallbacks: "default" } : base),
      signal,
    });
  let res = await reach("anthropic", () => call(true));
  if (res.status === 400) res = await reach("anthropic", () => call(false));
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(friendly("anthropic", res.status, err));
  }
  let full = "";
  await readSSE(res, (evt) => {
    if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta") {
      full += evt.delta.text;
      onText(full);
    } else if (evt.type === "error") {
      throw new Error(evt.error?.message || "Claude stream error");
    } else if (evt.type === "message_delta" && evt.delta?.stop_reason === "refusal") {
      throw new Error("Claude declined to answer this one.");
    }
  });
  return full;
}

// ------------------------------------------- ChatGPT, Gemini and the rest

const flatten = (content) => (Array.isArray(content) ? content.map((b) => b.text || "").join("\n\n") : String(content || ""));

function toChat(system, messages) {
  const sys = flatten(system);
  return [...(sys ? [{ role: "system", content: sys }] : []), ...messages.map((m) => ({ role: m.role, content: flatten(m.content) }))];
}

// Each attempt adds less: services differ in which options they accept, so a
// 400 drops to the next, plainer request.
async function streamCompat({ system, messages, maxTokens, effort, schema }, onText, signal) {
  const k = getKeys();
  const p = currentProvider(k);
  const key = keyFor(p, k);
  const base = baseFor(p, k);
  const model = modelFor(p, k);
  if (!key || !base || !model) throw new Error(`Finish connecting ${providerName(p)} in Settings first.`);
  let chat = toChat(system, messages);
  const attempts = [];
  const core = { model, messages: chat, stream: true };
  if (p === "openai") {
    const rich = { ...core, max_completion_tokens: maxTokens, reasoning_effort: effort === "medium" ? "low" : "minimal" };
    if (schema) rich.response_format = { type: "json_schema", json_schema: { name: "answer", schema, strict: true } };
    attempts.push(rich);
    const plain = { ...core, max_completion_tokens: maxTokens };
    if (schema) plain.response_format = { type: "json_schema", json_schema: { name: "answer", schema, strict: true } };
    attempts.push(plain);
  } else {
    const rich = { ...core, max_tokens: maxTokens };
    if (p === "gemini") rich.reasoning_effort = effort === "medium" ? "low" : "none";
    if (schema) rich.response_format = { type: "json_schema", json_schema: { name: "answer", schema, strict: true } };
    attempts.push(rich);
    if (p === "gemini") {
      const g = { ...rich };
      delete g.reasoning_effort;
      attempts.push(g);
    }
  }
  if (schema) {
    // Last resort for services without JSON schemas: ask for JSON in words.
    const hint = `\n\nReply with only a JSON object (no code fences) that matches this JSON schema:\n${JSON.stringify(schema)}`;
    const sysChat = chat[0]?.role === "system" ? [{ role: "system", content: chat[0].content + hint }, ...chat.slice(1)] : [{ role: "system", content: hint.trim() }, ...chat];
    attempts.push({ ...core, messages: sysChat, max_tokens: maxTokens, response_format: { type: "json_object" } });
    attempts.push({ ...core, messages: sysChat, max_tokens: maxTokens });
  } else {
    attempts.push({ ...core, max_tokens: maxTokens });
  }

  let res;
  let lastErr = {};
  for (const body of attempts) {
    res = await reach(p, () => fetch(`${base}/chat/completions`, { method: "POST", headers: compatHeaders(p, key), body: JSON.stringify(body), signal }));
    if (res.ok) break;
    lastErr = await res.json().catch(() => ({}));
    if (Array.isArray(lastErr)) lastErr = lastErr[0] || {};
    if (res.status !== 400 && res.status !== 422) break;
  }
  if (!res.ok) throw new Error(friendly(p, res.status, lastErr));
  let full = "";
  let refused = "";
  await readSSE(res, (evt) => {
    if (evt.error) throw new Error(evt.error.message || `${providerName(p)} stream error`);
    const d = evt.choices?.[0]?.delta;
    if (d?.refusal) refused += d.refusal;
    if (typeof d?.content === "string" && d.content) {
      full += d.content;
      onText(full);
    }
  });
  if (!full && refused) throw new Error(`${providerName(p)} declined to answer this one.`);
  return full;
}

function parseJson(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  try {
    return JSON.parse(t || "{}");
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("The AI's answer wasn't in the expected form. Try again.");
  }
}

// --------------------------------------------------------------- public API

// Coaching, recap, follow-up, practice customer and weekly report.
export function coach(body, onText, signal) {
  const { system, messages, effort } = buildRequest(body, "low");
  const maxTokens = body.mode === "recap" || body.mode === "trends" ? 16000 : 4000;
  if (currentProvider() === "anthropic") return streamClaude({ max_tokens: maxTokens, output_config: { effort }, system, messages }, onText, signal);
  return streamCompat({ system, messages, maxTokens, effort }, onText, signal);
}

// A JSON answer that follows a schema (wrap-up form, AI playbook draft).
export async function structured({ system, user, schema, maxTokens = 8000 }, signal) {
  const messages = [{ role: "user", content: user }];
  if (currentProvider() === "anthropic") {
    const text = await streamClaude(
      { max_tokens: maxTokens, output_config: { effort: "medium", format: { type: "json_schema", schema } }, system, messages },
      () => {},
      signal
    );
    return parseJson(text);
  }
  return parseJson(await streamCompat({ system, messages, maxTokens, effort: "medium", schema }, () => {}, signal));
}

// ------------------------------------------------------------ key checks

const SKIP = /embed|whisper|tts|audio|realtime|transcribe|image|dall-e|moderation|search|computer-use|codex|sora|babbage|davinci|aqa|imagen|veo|learnlm|gemma|vision|live|native-audio/i;

// The models this key can use, best guesses first. Empty if the list isn't available.
export async function listModels(p, key, base) {
  if (p === "anthropic") return PROVIDERS.anthropic.models;
  try {
    const res = await fetch(`${base}/models`, { headers: compatHeaders(p, key), signal: AbortSignal.timeout(15000) });
    if (!res.ok) return [];
    const data = await res.json();
    let ids = (data.data || data.models || []).map((m) => ({ id: String(m.id || m.name || "").replace(/^models\//, ""), created: m.created || 0, label: m.name || "" })).filter((m) => m.id && !SKIP.test(m.id));
    if (p === "openai") ids = ids.filter((m) => /^(gpt-|o\d|chatgpt)/.test(m.id)).sort((a, b) => b.created - a.created);
    if (p === "gemini") ids = ids.filter((m) => /^gemini/.test(m.id));
    const preset = PROVIDERS[p].models || [];
    const seen = new Set(preset.map(([v]) => v));
    return [...preset, ...ids.filter((m) => !seen.has(m.id)).map((m) => [m.id, p === "openrouter" && m.label ? `${m.label}` : m.id])].slice(0, 400);
  } catch {
    return PROVIDERS[p].models || [];
  }
}

// For ChatGPT, a sensible default: the newest everyday model that isn't a
// premium "pro" tier, so suggestions come back quickly.
export function pickDefault(p, models) {
  if (PROVIDERS[p].defaultModel) return PROVIDERS[p].defaultModel;
  if (p === "openai") {
    const fast = models.find(([id]) => /^gpt-/.test(id) && /mini|luna/.test(id) && !/pro|\d{4}-\d{2}-\d{2}/.test(id));
    const any = models.find(([id]) => /^gpt-/.test(id) && !/pro|nano|\d{4}-\d{2}-\d{2}/.test(id));
    return (fast || any || models[0] || [""])[0];
  }
  if (p === "openrouter") {
    const want = ["anthropic/claude-sonnet-5-5", "openai/gpt-6-luna", "google/gemini-flash-latest", "x-ai/grok-4"];
    for (const w of want) if (models.some(([id]) => id === w)) return w;
  }
  return (models[0] || [""])[0];
}

// Sends a tiny request; returns "" when the key works, or what went wrong.
export async function testAI(p, key, model, base) {
  const name = providerName(p);
  try {
    let res;
    if (p === "anthropic") {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: claudeHeaders(key),
        body: JSON.stringify({ model: model || DEFAULT_MODEL, max_tokens: 16, messages: [{ role: "user", content: "Reply with OK." }] }),
        signal: AbortSignal.timeout(20000),
      });
    } else {
      const body = { model, messages: [{ role: "user", content: "Reply with OK." }] };
      const send = (b) => fetch(`${base}/chat/completions`, { method: "POST", headers: compatHeaders(p, key), body: JSON.stringify(b), signal: AbortSignal.timeout(30000) });
      res = await send(p === "openai" ? { ...body, max_completion_tokens: 64 } : { ...body, max_tokens: 64 });
      if (res.status === 400) res = await send(body);
    }
    if (res.ok) return "";
    let err = await res.json().catch(() => ({}));
    if (Array.isArray(err)) err = err[0] || {};
    if (res.status === 401 || res.status === 403) return `That key didn't work. Copy it again${PROVIDERS[p].keySite ? ` from ${PROVIDERS[p].keySite}` : ""}.`;
    const msg = err.error?.message || err.message || "";
    if (res.status === 402 || /credit balance|insufficient_quota|quota|billing/i.test(msg)) return "The key works, but the account has no credit yet. Add some under Billing.";
    if (res.status === 404) return `${name} doesn't offer the model "${model}" to this key. Pick another one.`;
    return msg || `${name} answered with error ${res.status}.`;
  } catch {
    return `Couldn't reach ${name}. Check your internet connection${p === "custom" ? " and the address" : ""}.`;
  }
}
