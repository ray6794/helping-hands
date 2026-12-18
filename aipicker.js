// "Your AI" picker, used in first-time setup and in Settings > Change AI.
// The user picks Claude, ChatGPT, Gemini, OpenRouter or any OpenAI-compatible
// service, pastes their own key, and we check it before saving.

import { PROVIDERS, PROVIDER_ORDER, getKeys, saveKeys, currentProvider, keyFor, baseFor, modelFor, setModel, listModels, pickDefault, testAI } from "./direct.js";
import { esc } from "./coach-format.js";

const LISTS = "hh-open.models.v1";

export function savedModels(p) {
  try {
    return (JSON.parse(localStorage.getItem(LISTS) || "{}") || {})[p] || PROVIDERS[p].models || [];
  } catch {
    return PROVIDERS[p].models || [];
  }
}

function rememberModels(p, list) {
  let all = {};
  try {
    all = JSON.parse(localStorage.getItem(LISTS) || "{}") || {};
  } catch {}
  all[p] = list;
  localStorage.setItem(LISTS, JSON.stringify(all));
}

const STEPS = {
  anthropic: `<li>Open <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a> and sign in.</li><li>Add about $5 under <b>Billing</b>.</li><li>Create a key under <b>API keys</b> and paste it here.</li>`,
  openai: `<li>Open <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com</a> and sign in with your ChatGPT login.</li><li>Add about $5 under <b>Billing</b>. A ChatGPT Plus plan doesn't include API use.</li><li>Create a new secret key and paste it here.</li>`,
  gemini: `<li>Open <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com</a> and sign in with Google.</li><li>Press <b>Create API key</b> (there's a free tier; turn on billing for heavier use).</li><li>Paste the key here.</li>`,
  openrouter: `<li>Open <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">openrouter.ai</a> and sign in.</li><li>Add about $5 under <b>Credits</b>.</li><li>Create a key, paste it here, then pick any model (Grok, Llama, DeepSeek, Mistral, Claude, GPT and more).</li>`,
  custom: `<li>Use any service that speaks the OpenAI chat API and allows browser apps (for example Groq, Together or a local LM Studio).</li><li>Paste its API address, ending in <b>/v1</b>, the model name and your key.</li>`,
};

// Mounts the picker into `root`. `prefix` keeps element ids unique.
export function mountPicker(root, prefix) {
  const id = (s) => `${prefix}-${s}`;
  const el = (s) => document.getElementById(id(s));
  let chosen = currentProvider();

  root.innerHTML = `
    <div class="kc-head"><b>Your AI</b><span>writes the coaching and notes</span></div>
    <div class="chips small ai-chips" id="${id("chips")}">${PROVIDER_ORDER.map((p) => `<button type="button" class="chip" data-p="${p}">${esc(PROVIDERS[p].name)}${p === "anthropic" ? " ★" : ""}</button>`).join("")}</div>
    <p class="hint" id="${id("about")}"></p>
    <ol id="${id("steps")}"></ol>
    <label id="${id("base-row")}" hidden>API address <input id="${id("base")}" placeholder="https://api.example.com/v1" autocomplete="off" inputmode="url" /></label>
    <label id="${id("custom-model-row")}" hidden>Model name <input id="${id("custom-model")}" placeholder="llama-3.3-70b" autocomplete="off" /></label>
    <input id="${id("key")}" type="password" autocomplete="off" />
    <label id="${id("model-row")}" hidden>Model <select id="${id("model")}"></select></label>
    <p class="check-line" id="${id("state")}"></p>`;

  function fillModels(p, selected) {
    const list = savedModels(p);
    const sel = el("model");
    if (!list.length) {
      el("model-row").hidden = true;
      return;
    }
    sel.innerHTML = list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
    sel.value = list.some(([v]) => v === selected) ? selected : list[0][0];
    el("model-row").hidden = false;
  }

  function render() {
    const k = getKeys();
    const info = PROVIDERS[chosen];
    for (const b of el("chips").querySelectorAll(".chip")) b.classList.toggle("on", b.dataset.p === chosen);
    el("about").innerHTML =
      chosen === "anthropic"
        ? "<b>Claude</b> by Anthropic. Recommended: the coaching was tuned on it."
        : chosen === "custom"
          ? "Any OpenAI-compatible service."
          : `<b>${esc(info.name)}</b> by ${esc(info.company)}.`;
    el("steps").innerHTML = STEPS[chosen];
    el("key").placeholder = info.keyHint;
    el("base-row").hidden = el("custom-model-row").hidden = chosen !== "custom";
    if (chosen === "custom") {
      el("base").value = k.customBase || "";
      el("custom-model").value = modelFor("custom", k);
    }
    const saved = keyFor(chosen, k);
    line(saved ? true : null, saved ? `A ${info.name} key is saved. Paste a new one to replace it.` : "");
    if (chosen === "custom") el("model-row").hidden = true;
    else fillModels(chosen, modelFor(chosen, k));
  }

  function line(ok, text) {
    el("state").className = `check-line ${ok === true ? "ok" : ok === false ? "bad" : ""}`;
    el("state").textContent = text;
  }

  el("chips").addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    chosen = b.dataset.p;
    render();
  });

  render();

  return {
    reset() {
      chosen = currentProvider();
      el("key").value = "";
      render();
    },
    // Checks the key and, if it works, makes this the AI the app uses.
    // Returns "" on success, or a message for the user.
    async connect() {
      const k = getKeys();
      const p = chosen;
      const name = PROVIDERS[p].name;
      const key = el("key").value.trim() || keyFor(p, k);
      if (!key) {
        line(false, `Paste your ${name} key.`);
        return `Paste your ${name} key.`;
      }
      let base = baseFor(p, k);
      if (p === "custom") {
        base = el("base").value.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
        if (!/^https?:\/\//.test(base)) {
          line(false, "Paste the service's API address, starting with https://.");
          return "Add the API address.";
        }
      }
      line(null, "Checking…");
      let model;
      if (p === "custom") {
        model = el("custom-model").value.trim();
        if (!model) {
          const list = await listModels(p, key, base);
          model = pickDefault(p, list);
        }
        if (!model) {
          line(false, "Type the model name.");
          return "Type the model name.";
        }
      } else {
        const list = p === "anthropic" ? PROVIDERS.anthropic.models : await listModels(p, key, base);
        if (list.length) rememberModels(p, list);
        const picked = el("model-row").hidden ? "" : el("model").value;
        const prev = modelFor(p, k);
        model = (picked && list.some(([v]) => v === picked) && picked) || (list.some(([v]) => v === prev) && prev) || pickDefault(p, list) || prev;
        if (!model) {
          line(false, `Couldn't load ${name}'s models with this key. Check the key.`);
          return "Check the key.";
        }
      }
      const err = await testAI(p, key, model, base);
      if (err) {
        line(false, err);
        fillModels(p, model);
        return err;
      }
      saveKeys({ provider: p, [p]: key, ...(p === "custom" ? { customBase: base } : {}) });
      setModel(p, model);
      el("key").value = "";
      fillModels(p, model);
      line(true, `${name} connected (${model}).`);
      return "";
    },
  };
}
