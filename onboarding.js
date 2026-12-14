// First-time setup (welcome, connect keys, about you, done) and the optional
// one-minute tour. They're separate on purpose: setup gets you working, the
// tour just shows what's where.

import { getKeys, saveKeys, DEFAULT_MODEL } from "./direct.js";
import * as S from "./store.js";

const $ = (id) => document.getElementById(id);
let deps = {};
let step = 0;

// -------------------------------------------------------------- key checks

async function testClaude(key) {
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model: getKeys().model || DEFAULT_MODEL, max_tokens: 16, messages: [{ role: "user", content: "Reply with OK." }] }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) return "";
    const err = await res.json().catch(() => ({}));
    if (res.status === 401) return "That key didn't work. Copy it again from platform.claude.com.";
    if (/credit balance/i.test(err.error?.message || "")) return "The key works, but the account has no credit yet. Add some under Billing.";
    return err.error?.message || `Claude answered with error ${res.status}.`;
  } catch {
    return "Couldn't reach Claude. Check your internet connection.";
  }
}

function testDeepgram(key) {
  return new Promise((resolve) => {
    let done = false;
    let ws;
    const finish = (msg) => {
      if (done) return;
      done = true;
      try { ws.close(); } catch {}
      resolve(msg);
    };
    try {
      ws = new WebSocket("wss://api.deepgram.com/v1/listen?model=nova-3", ["token", key]);
    } catch {
      return finish("That key didn't work. Copy it again from console.deepgram.com.");
    }
    ws.onopen = () => finish("");
    ws.onerror = ws.onclose = () => finish("That key didn't work. Copy it again from console.deepgram.com.");
    setTimeout(() => finish("Couldn't reach Deepgram. Check your internet connection."), 12000);
  });
}

function line(id, ok, text) {
  $(id).className = `check-line ${ok === true ? "ok" : ok === false ? "bad" : ""}`;
  $(id).textContent = text;
}

async function connect() {
  const k = getKeys();
  const a = $("ob-anthropic").value.trim() || k.anthropic || "";
  const d = $("ob-deepgram").value.trim() || k.deepgram || "";
  $("ob-error").hidden = true;
  if (!a || !d) {
    if (!a) line("ob-anthropic-state", false, "Paste your Claude key.");
    if (!d) line("ob-deepgram-state", false, "Paste your Deepgram key.");
    return;
  }
  const btn = $("ob-test");
  btn.disabled = true;
  btn.textContent = "Checking…";
  line("ob-anthropic-state", null, "Checking…");
  line("ob-deepgram-state", null, "Checking…");
  const [ea, ed] = await Promise.all([testClaude(a), testDeepgram(d)]);
  line("ob-anthropic-state", !ea, ea || "Connected");
  line("ob-deepgram-state", !ed, ed || "Connected");
  saveKeys({ anthropic: a, deepgram: d });
  $("ob-anthropic").value = "";
  $("ob-deepgram").value = "";
  btn.disabled = false;
  btn.textContent = "Connect";
  if (!ea && !ed) setTimeout(() => show(2), 600);
  else {
    $("ob-error").textContent = "Fix the key marked in red, then press Connect again.";
    $("ob-error").hidden = false;
  }
}

// ------------------------------------------------------------------ frame

function show(n) {
  step = n;
  for (const el of document.querySelectorAll("#onboard .ob-step")) el.hidden = Number(el.dataset.o) !== n;
  if (n === 1) {
    const k = getKeys();
    line("ob-anthropic-state", k.anthropic ? true : null, k.anthropic ? "A key is saved. Paste a new one to replace it." : "");
    line("ob-deepgram-state", k.deepgram ? true : null, k.deepgram ? "A key is saved. Paste a new one to replace it." : "");
    $("ob-error").hidden = true;
  }
  if (n === 2) {
    const biz = S.business();
    $("ob-name").value = S.settings().myName || "";
    $("ob-about").value = biz.about;
    $("ob-answers").value = biz.answers;
  }
  $("onboard").scrollTop = 0;
}

function saveAbout() {
  S.saveSetting("myName", $("ob-name").value.trim());
  S.saveSetting("business", { ...S.business(), about: $("ob-about").value.trim(), answers: $("ob-answers").value.trim() });
}

function close() {
  S.saveSetting("onboarded", true);
  $("onboard").hidden = true;
  document.body.style.overflow = "";
  deps.onDone();
}

export function openOnboarding(at = 0) {
  $("onboard").hidden = false;
  document.body.style.overflow = "hidden";
  show(at);
}

// ------------------------------------------------------------------- tour

const SLIDES = [
  { art: "✦", t: "Two ways to start", d: "From Home, pick <b>Coach me on a call</b> for live suggestions, or <b>Transcribe &amp; summarize</b> for just notes. <b>Practice</b> lets you rehearse with Claude." },
  { art: "▤", t: "Pick a playbook", d: "A playbook tells the coach your goal and how to handle that kind of call. Choose from 30+ templates, or build your own in <b>Playbooks</b>." },
  { art: "💬", t: "Glance, don't read", d: "On the call you get one line to say, a few points, and a heads-up when something matters. Tap <b>Help me now</b> any time." },
  { art: "✓", t: "Notes write themselves", d: "When you end, you get a summary, action items, a follow-up, and calendar details. Every call is saved and searchable under <b>Calls</b>." },
];
let slide = 0;

function renderTour() {
  const s = SLIDES[slide];
  $("tour-slides").innerHTML = `<div class="tour-art">${s.art}</div><h2>${s.t}</h2><p class="sub">${s.d}</p>`;
  $("tour-dots").innerHTML = SLIDES.map((_, n) => `<i class="${n === slide ? "on" : ""}"></i>`).join("");
  $("tour-next").textContent = slide === SLIDES.length - 1 ? "Got it" : "Next";
}

export function openTour() {
  slide = 0;
  renderTour();
  $("tour").showModal();
}

// ------------------------------------------------------------------ wiring

export function initOnboarding(d) {
  deps = d;
  $("onboard").addEventListener("click", (e) => {
    if (e.target.closest("[data-ob-next]")) {
      if (step === 2) saveAbout();
      show(step + 1);
    } else if (e.target.closest("[data-ob-back]")) show(step - 1);
    else if (e.target.closest("[data-ob-skip]")) show(3);
  });
  $("ob-test").addEventListener("click", connect);
  $("ob-practice").addEventListener("click", () => {
    close();
    deps.startPractice();
  });
  $("ob-look").addEventListener("click", () => {
    $("onboard").hidden = true;
    document.body.style.overflow = "";
    deps.go("#home");
  });
  $("ob-home").addEventListener("click", () => {
    close();
    deps.go("#home");
  });
  $("tour-next").addEventListener("click", () => {
    if (slide === SLIDES.length - 1) return $("tour").close();
    slide++;
    renderTour();
  });
  $("tour-skip").addEventListener("click", () => $("tour").close());
}
