// First-run setup guide: welcome, keys (tested), about you, a first custom
// playbook (drafted by Claude or copied from a template), then how a call
// works and how to install. Runs again from Settings.

import { getKeys, saveKeys, structured, MODELS, DEFAULT_MODEL } from "./direct.js";
import { PLAYBOOK_RULES, PLAYBOOK_SCHEMA, CALL_TYPES } from "./prompts.js";
import { BUILTINS, builtinWithProfile, addPlaybook, settings, saveSetting, businessProfile } from "./setup.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LAST = 4;
const NAMES = ["Welcome", "Keys", "About you", "Playbook", "Start"];

let step = 0;
let deps = { toast: () => {}, onDone: () => {} };
let draft = null; // { callType, about, keyterms } kept with the draft being edited
let installPrompt = null;

const isPhone = /Android|iPhone|iPad/i.test(navigator.userAgent);
const isIOS = /iPhone|iPad/i.test(navigator.userAgent);

// --------------------------------------------------------------- testing --

async function testClaude(key, model) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: "user", content: "Reply with OK." }] }),
    signal: AbortSignal.timeout(20000),
  });
  if (res.ok) return "";
  const err = await res.json().catch(() => ({}));
  if (res.status === 401) return "That key was rejected. Copy it again from platform.claude.com.";
  if (/credit balance/i.test(err.error?.message || "")) return "The key works, but the account has no credit. Add some under Billing.";
  return err.error?.message || `Claude answered with error ${res.status}.`;
}

function testDeepgram(key) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (msg) => {
      if (done) return;
      done = true;
      try { ws.close(); } catch {}
      resolve(msg);
    };
    const ws = new WebSocket("wss://api.deepgram.com/v1/listen?model=nova-3", ["token", key]);
    ws.onopen = () => finish("");
    ws.onerror = () => finish("Deepgram refused that key. Copy it again from console.deepgram.com.");
    ws.onclose = () => finish("Deepgram refused that key. Copy it again from console.deepgram.com.");
    setTimeout(() => finish("Couldn't reach Deepgram. Check your internet connection."), 12000);
  });
}

function setCheck(id, ok, text) {
  const el = $(id);
  el.className = `wz-check ${ok === true ? "ok" : ok === false ? "bad" : ""}`;
  el.textContent = text;
}

function showKeyState() {
  const k = getKeys();
  setCheck("wz-anthropic-state", k.anthropic ? true : null, k.anthropic ? "A key is saved. Leave the box empty to keep it." : "");
  setCheck("wz-deepgram-state", k.deepgram ? true : null, k.deepgram ? "A key is saved. Leave the box empty to keep it." : "");
}

async function saveAndTest() {
  const btn = $("wz-test");
  btn.disabled = true;
  btn.textContent = "Testing...";
  const k = getKeys();
  const anthropic = $("wz-anthropic").value.trim() || k.anthropic || "";
  const deepgram = $("wz-deepgram").value.trim() || k.deepgram || "";
  const model = $("wz-model").value;
  let good = 0;
  try {
    if (!anthropic) setCheck("wz-anthropic-state", false, "Paste your Claude key.");
    else {
      setCheck("wz-anthropic-state", null, "Checking...");
      const err = await testClaude(anthropic, model).catch(() => "Couldn't reach Claude. Check your internet connection.");
      setCheck("wz-anthropic-state", !err, err || "Claude is connected.");
      if (!err) good++;
    }
    if (!deepgram) setCheck("wz-deepgram-state", false, "Paste your Deepgram key.");
    else {
      setCheck("wz-deepgram-state", null, "Checking...");
      const err = await testDeepgram(deepgram);
      setCheck("wz-deepgram-state", !err, err || "Deepgram is connected.");
      if (!err) good++;
    }
    // Save whatever was typed, even if a test failed, so nothing is lost.
    saveKeys({ anthropic, deepgram, model });
    $("wz-anthropic").value = "";
    $("wz-deepgram").value = "";
    if (good === 2) deps.toast("Both keys work.", 2500);
  } finally {
    btn.disabled = false;
    btn.textContent = "Save and test keys";
    deps.onDone();
  }
  return good === 2;
}

// ---------------------------------------------------------- about you --

function loadAbout() {
  const biz = businessProfile();
  $("wz-name").value = settings().myName || "";
  $("wz-about").value = biz.about;
  $("wz-answers").value = biz.answers;
  $("wz-keyterms").value = biz.keyterms;
}

function saveAbout() {
  saveSetting("myName", $("wz-name").value.trim());
  saveSetting("business", { about: $("wz-about").value.trim(), answers: $("wz-answers").value.trim(), keyterms: $("wz-keyterms").value.trim() });
}

// ------------------------------------------------------------ playbook --

function renderTemplates() {
  $("wz-templates").innerHTML = BUILTINS.map((b) => `<div class="wz-tpl"><b>${esc(b.name)}</b><span>${esc(b.goal)}</span></div>`).join("");
  $("wz-tpl-pick").innerHTML = BUILTINS.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
}

function pbMode() {
  return document.querySelector('input[name="wzpb"]:checked')?.value || "ai";
}

function syncPbMode() {
  const m = pbMode();
  for (const el of document.querySelectorAll("#wz-pb-mode .choice")) el.classList.toggle("selected", el.querySelector("input").checked);
  $("wz-ai").hidden = m !== "ai";
  $("wz-tpl").hidden = m !== "template";
  if (m === "template") fillFromTemplate();
  else if (m === "skip") $("wz-draft").hidden = true;
  else $("wz-draft").hidden = !draft || draft.from !== "ai";
}

function showDraft(pb, from) {
  draft = { from, callType: pb.callType, about: pb.about || businessProfile().about, keyterms: pb.keyterms || "" };
  $("wz-pb-name").value = pb.name || "";
  $("wz-pb-goal").value = pb.goal || "";
  $("wz-pb-notes").value = pb.notes || "";
  setCheck("wz-pb-state", null, "");
  $("wz-draft").hidden = false;
}

function fillFromTemplate() {
  const b = BUILTINS.find((x) => x.id === $("wz-tpl-pick").value) || BUILTINS[0];
  const biz = businessProfile();
  showDraft(
    {
      ...b,
      name: `${b.name} (mine)`,
      about: biz.about,
      notes: [b.notes, biz.answers && `Standard answers:\n${biz.answers}`].filter(Boolean).join("\n\n"),
      keyterms: biz.keyterms,
    },
    "template"
  );
}

async function draftWithAI() {
  const desc = $("wz-ai-desc").value.trim();
  if (desc.length < 10) return showError("Describe the call in a sentence or two first.");
  if (!getKeys().anthropic) return showError("Add your Claude key in the Keys step first.");
  const btn = $("wz-ai-go");
  btn.disabled = true;
  btn.textContent = "Drafting (about 20 seconds)...";
  hideError();
  try {
    const biz = businessProfile();
    const parts = [`What the user wants a playbook for:\n${desc}`];
    if (settings().myName) parts.push(`User's name: ${settings().myName}`);
    if (biz.about) parts.push(`Business info (facts you may use):\n${biz.about}`);
    if (biz.answers) parts.push(`The user's standard answers (facts you may use):\n${biz.answers}`);
    const pb = await structured({ system: PLAYBOOK_RULES, user: parts.join("\n\n"), schema: PLAYBOOK_SCHEMA });
    if (!CALL_TYPES.includes(pb.callType)) pb.callType = CALL_TYPES[0];
    if (biz.keyterms) pb.keyterms = [biz.keyterms, pb.keyterms].filter(Boolean).join(", ");
    showDraft(pb, "ai");
    deps.toast("Draft ready. Read it, change anything, then Save playbook.", 4000);
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Draft my playbook";
  }
}

function savePlaybook() {
  const name = $("wz-pb-name").value.trim();
  if (!name) return showError("Give the playbook a name.");
  hideError();
  const id = addPlaybook({
    name,
    goal: $("wz-pb-goal").value.trim(),
    notes: $("wz-pb-notes").value.trim(),
    callType: draft?.callType || CALL_TYPES[0],
    about: draft?.about || "",
    keyterms: draft?.keyterms || "",
  });
  if ($("wz-pb-default").checked) saveSetting("unknownPlaybook", id);
  setCheck("wz-pb-state", true, `Saved "${name}". Find it under My playbooks in step 2 of call setup, where you can edit it any time.`);
  draft = null;
}

// ------------------------------------------------------------- finish --

function renderDevice() {
  $("wz-device").innerHTML = isPhone
    ? `<b>On a phone</b><p class="wz-small">Phones don't let apps hear regular phone calls. Use <b>In person or speakerphone</b>: put the call on speaker (or use it in a meeting) and this phone's mic hears both sides. Practice mode works too. For calls on a computer (Zoom, Teams, Meet, a web phone), open this same link in Chrome or Edge on the computer.</p>`
    : `<b>On a computer</b><p class="wz-small">Use Chrome or Edge. For calls on this computer (Zoom, Teams, Meet, a web phone, or your cell through Windows Phone Link), choose <b>On this computer</b> and share your screen or tab <b>with audio</b> when asked. Wear headphones so your mic only hears you.</p>`;
  $("wz-install-how").innerHTML = isIOS
    ? "In Safari, tap the Share button, then <b>Add to Home Screen</b>."
    : isPhone
      ? "In Chrome, open the menu (three dots), then <b>Add to Home screen</b> or <b>Install app</b>."
      : "In Chrome or Edge, click the install icon at the right end of the address bar, or use the button below.";
  $("wz-install").hidden = !installPrompt;
}

// ------------------------------------------------------------- frame --

function showError(msg) {
  $("wz-error").textContent = msg;
  $("wz-error").hidden = false;
}
function hideError() {
  $("wz-error").hidden = true;
}

function show(n) {
  step = Math.max(0, Math.min(LAST, n));
  hideError();
  for (const el of document.querySelectorAll(".wz-step")) el.hidden = Number(el.dataset.wz) !== step;
  $("wz-dots").innerHTML = NAMES.map((t, i) => `<li class="${i === step ? "now" : i < step ? "done" : ""}" data-go="${i}">${t}</li>`).join("");
  $("wz-back").hidden = step === 0;
  $("wz-next").textContent = step === 0 ? "Get started" : step === LAST ? "Finish" : "Next";
  $("wz-practice").hidden = step !== LAST;
  $("wz-later").hidden = step === LAST;
  if (step === 1) {
    $("wz-model").innerHTML = MODELS.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");
    $("wz-model").value = getKeys().model || DEFAULT_MODEL;
    showKeyState();
  }
  if (step === 2) loadAbout();
  if (step === 3) {
    renderTemplates();
    syncPbMode();
  }
  if (step === LAST) renderDevice();
}

async function next() {
  if (step === 1) {
    const typed = $("wz-anthropic").value.trim() || $("wz-deepgram").value.trim();
    const k = getKeys();
    if (typed || !(k.anthropic && k.deepgram)) {
      const ok = await saveAndTest();
      if (!ok) return showError("Fix the key marked in red, or press Next again to continue anyway.") || (next.skipOnce = true);
    }
  }
  if (step === 2) saveAbout();
  if (step === 3 && !$("wz-draft").hidden && $("wz-pb-name").value.trim() && !$("wz-pb-state").textContent) {
    savePlaybook();
  }
  if (step === LAST) return finish();
  show(step + 1);
}

function finish(practice = false) {
  saveSetting("wizardDone", true);
  $("wizard-dialog").close();
  deps.onDone();
  if (practice) {
    const sel = $("them-source");
    sel.value = "practice";
    sel.dispatchEvent(new Event("change"));
    deps.toast("Practice is selected in step 3 of call setup. Pick a pretend customer, wear headphones, tick the box and press Lock in & start call.", 9000);
  }
}

export function openWizard(at = 0) {
  draft = null;
  show(at);
  if (!$("wizard-dialog").open) $("wizard-dialog").showModal();
}

export function initWizard(d) {
  deps = d;
  window.addEventListener("beforeinstallprompt", (e) => (installPrompt = e));
  $("wz-next").addEventListener("click", async () => {
    if (next.skipOnce && step === 1) {
      next.skipOnce = false;
      return show(2);
    }
    next.skipOnce = false;
    await next();
  });
  $("wz-back").addEventListener("click", () => show(step - 1));
  $("wz-later").addEventListener("click", () => {
    if (step === 2) saveAbout();
    finish();
    deps.toast("You can finish setup any time from Settings.", 4000);
  });
  $("wz-practice").addEventListener("click", () => finish(true));
  $("wz-test").addEventListener("click", saveAndTest);
  $("wz-dots").addEventListener("click", (e) => {
    const li = e.target.closest("[data-go]");
    if (li) {
      if (step === 2) saveAbout();
      show(Number(li.dataset.go));
    }
  });
  $("wz-pb-mode").addEventListener("change", syncPbMode);
  $("wz-tpl-pick").addEventListener("change", fillFromTemplate);
  $("wz-ai-go").addEventListener("click", draftWithAI);
  $("wz-pb-save").addEventListener("click", savePlaybook);
  $("wz-install").addEventListener("click", async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    $("wz-install").hidden = true;
  });
  // Escape closes the dialog; treat it like "Finish later".
  $("wizard-dialog").addEventListener("cancel", () => saveSetting("wizardDone", true));
}
