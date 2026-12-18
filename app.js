// Helping Hands · Live Call Coach. Screens and navigation. The call engine is
// in engine.js, the playbook builder in builder.js, and first-time setup and
// the tour in onboarding.js. Everything runs in this browser.

import * as E from "./engine.js";
import { hasKeys, getKeys, saveKeys, forgetKeys, structured, currentProvider, providerName, modelFor, setModel } from "./direct.js";
import { mountPicker, savedModels } from "./aipicker.js";
import { testDeepgram } from "./onboarding.js";
import { OUTCOME_RULES, OUTCOME_SCHEMA, prepBlock, formatTranscript } from "./prompts.js";
import { esc, inline } from "./coach-format.js";
import { CATEGORIES, TEMPLATES } from "./templates.js";
import * as S from "./store.js";
import { initBuilder, openBuilder, showBuilder } from "./builder.js";
import { initOnboarding, openOnboarding, openTour } from "./onboarding.js";

const $ = (id) => document.getElementById(id);
const IS_PHONE = /Android|iPhone|iPad/i.test(navigator.userAgent);
const CAN_SHARE = Boolean(navigator.mediaDevices?.getDisplayMedia) && !IS_PHONE;

export function toast(msg, ms = 5000) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._h);
  toast._h = setTimeout(() => (t.hidden = true), ms);
}
E.hooks.toast = toast;

// ================================================================= router

const SCREENS = ["home", "new", "live", "call", "playbooks", "builder", "calls", "settings"];
const FOCUS = new Set(["new", "live", "builder"]);
const TAB_OF = { home: "home", playbooks: "playbooks", calls: "calls", call: "calls", settings: "settings" };

export function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function route() {
  const [name, arg] = (location.hash.slice(1) || "home").split("/");
  if (E.state.live && name !== "live") {
    history.replaceState(null, "", "#live");
    toast("You're on a call. Press End when you're done.", 3000);
    return show("live");
  }
  if (!E.state.live && name === "live") return go("#home");
  if (name === "onboard") {
    openOnboarding();
    history.replaceState(null, "", "#home");
    return show("home");
  }
  if (!SCREENS.includes(name)) return go("#home");
  show(name, arg ? decodeURIComponent(arg) : "");
}

function show(name, arg) {
  for (const s of SCREENS) $(`s-${s}`).hidden = s !== name;
  document.body.classList.toggle("focus", FOCUS.has(name));
  document.body.classList.toggle("on-live", name === "live");
  for (const a of document.querySelectorAll(".nav-item")) a.classList.toggle("on", a.dataset.tab === TAB_OF[name]);
  if (name !== "live") window.scrollTo(0, 0);
  ({ home: renderHome, new: renderFlow, call: () => openCall(arg), playbooks: renderPlaybooks, builder: showBuilder, calls: renderCalls, settings: renderSettings, live: () => {} })[name]?.();
}

// =================================================================== home

function renderHome() {
  const name = S.settings().myName;
  const h = new Date().getHours();
  $("home-hello").textContent = `${h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"}${name ? `, ${name}` : ""}`;
  const k = hasKeys();
  $("home-setup").hidden = k.claude && k.deepgram;
  const recent = S.recentPlaybooks();
  $("home-recent-pb-wrap").hidden = !recent.length;
  $("home-recent-pb").innerHTML = recent.map((p) => `<button class="chip" data-pb="${esc(p.id)}">${esc(p.name)}</button>`).join("");
  const calls = S.readCalls().slice(0, 3);
  $("home-calls").innerHTML = calls.length ? calls.map(callItem).join("") : `<div class="empty">Your calls and their notes will show up here.</div>`;
  $("home-tour").hidden = Boolean(S.settings().tourDismissed);
  checkWeekly();
}

function callItem(c) {
  const icon = c.mode === "notes" ? "✎" : c.source === "practice" ? "▶" : "✦";
  const title = c.title || c.name || c.playbook || "Call";
  const when = new Date(c.at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const bits = [when, `${Math.max(1, Math.round(c.secs / 60))} min`, c.mode === "notes" ? "Notes" : c.playbook].filter(Boolean).join(" · ");
  return `<button class="list-item" data-call="${esc(c.id)}"><span class="li-icon">${icon}</span><span class="li-main"><b>${esc(title)}</b><small>${esc(bits)}</small></span><span>›</span></button>`;
}

// ============================================================ new call flow

const STEPS = {
  coach: ["playbook", "who", "where", "ready"],
  notes: ["who", "where", "ready"],
  practice: ["playbook", "where", "ready"],
};
const STEP_NAMES = { playbook: "Pick a playbook", who: "Who it's with", where: "Where the call is", ready: "Ready" };
let flow = null;
let pickCat = "all";

function startFlow(mode, playbookId) {
  const set = S.settings();
  flow = {
    mode,
    steps: STEPS[mode].filter((s) => !(s === "playbook" && playbookId)),
    i: 0,
    playbookId: playbookId || "",
    who: { phone: "", name: "", company: "", notes: "", remember: true },
    source: mode === "practice" ? "practice" : set.lastSource && set.lastSource !== "practice" ? set.lastSource : CAN_SHARE ? "share" : "room",
    scenario: "price",
  };
  if (flow.source === "share" && !CAN_SHARE) flow.source = "room";
  for (const id of ["who-phone", "who-name", "who-company", "who-notes"]) $(id).value = "";
  $("who-remember").checked = true;
  $("opt-consent").checked = false;
  $("opt-quiet").checked = set.quiet !== false;
  $("opt-auto").checked = set.autoCoach !== false;
  go("#new");
}

function renderFlow() {
  if (!flow) return go("#home");
  const step = flow.steps[flow.i];
  const n = flow.steps.length;
  $("flow-count").textContent = `Step ${flow.i + 1} of ${n}`;
  $("flow-name").textContent = flow.mode === "notes" && step === "who" ? "What's this about" : STEP_NAMES[step];
  $("flow-bar").style.width = `${((flow.i + 1) / n) * 100}%`;
  for (const el of document.querySelectorAll("#s-new .fstep")) el.hidden = el.dataset.f !== step;
  $("flow-skip").hidden = step !== "who";
  $("flow-next").textContent = step === "ready" ? (flow.mode === "notes" ? "Start transcribing" : "Start the call") : "Next";
  $("flow-next").hidden = step === "playbook";
  if (step === "playbook") renderPicker();
  if (step === "who") renderWho();
  if (step === "where") renderWhere();
  if (step === "ready") renderReady();
}

function flowNext() {
  const step = flow.steps[flow.i];
  if (step === "who") readWho();
  if (step === "ready") return beginCall();
  if (flow.i < flow.steps.length - 1) {
    flow.i++;
    renderFlow();
    window.scrollTo(0, 0);
  }
}

function flowBack() {
  if (flow.steps[flow.i] === "who") readWho();
  if (flow.i === 0) return go("#home");
  flow.i--;
  renderFlow();
}

// ---- step: playbook
function playbookCard(p) {
  const cat = p.template ? CATEGORIES.find((c) => c.id === p.cat)?.name : "Yours";
  return `<button class="pb ${p.template ? "" : "mine"}" data-pick="${esc(p.id)}"><span class="pb-cat">${esc(cat || "")}</span><b>${esc(p.name)}</b><small>${esc(p.goal || "")}</small></button>`;
}

function filterPlaybooks(q, cat) {
  q = q.trim().toLowerCase();
  const match = (p) => !q || `${p.name} ${p.goal} ${p.who || ""}`.toLowerCase().includes(q);
  const mine = S.myPlaybooks().filter((p) => match(p) && (cat === "all" || cat === "mine"));
  const lib = TEMPLATES.filter((p) => match(p) && (cat === "all" || cat === p.cat));
  return { mine, lib };
}

function catChips(el, current, withMine) {
  const cats = [{ id: "all", name: "All" }, ...(withMine && S.myPlaybooks().length ? [{ id: "mine", name: "Yours" }] : []), ...CATEGORIES];
  el.innerHTML = cats.map((c) => `<button class="chip ${c.id === current ? "on" : ""}" data-cat="${c.id}">${c.icon ? `${c.icon} ` : ""}${esc(c.name)}</button>`).join("");
}

function renderPicker() {
  catChips($("pick-cats"), pickCat, true);
  const { mine, lib } = filterPlaybooks($("pick-search").value, pickCat);
  const recent = !$("pick-search").value && pickCat === "all" ? S.recentPlaybooks().slice(0, 3) : [];
  let html = "";
  if (recent.length) html += `<div class="group-title">Recently used</div><div class="cards">${recent.map(playbookCard).join("")}</div>`;
  if (mine.length) html += `<div class="group-title">Yours</div><div class="cards">${mine.map(playbookCard).join("")}</div>`;
  for (const c of CATEGORIES) {
    const items = lib.filter((p) => p.cat === c.id);
    if (items.length) html += `<div class="group-title">${c.icon} ${esc(c.name)}</div><div class="cards">${items.map(playbookCard).join("")}</div>`;
  }
  $("pick-list").innerHTML = html || `<div class="empty">No playbooks match. Try another word, or build your own.</div>`;
}

// ---- step: who
function renderWho() {
  const notes = flow.mode === "notes";
  $("who-title").textContent = notes ? "What's this conversation?" : "Who's it with?";
  $("who-notes-label").firstChild.textContent = notes ? "What it's about (helps the notes) " : "What you already know ";
  $("who-phone").value = flow.who.phone;
  $("who-name").value = flow.who.name;
  $("who-company").value = flow.who.company;
  $("who-notes").value = flow.who.notes;
  $("who-remember").checked = flow.who.remember;
  const people = S.contacts().slice(0, 6);
  $("who-recent").innerHTML = people.map((c) => `<button class="chip" data-person="${esc(c.phone)}">${esc(c.name || S.prettyPhone(c.phone))}</button>`).join("");
  showMatch();
}

function readWho() {
  flow.who = { phone: $("who-phone").value.trim(), name: $("who-name").value.trim(), company: $("who-company").value.trim(), notes: $("who-notes").value.trim(), remember: $("who-remember").checked };
}

function showMatch() {
  const c = S.findContact($("who-phone").value);
  const el = $("who-match");
  if (!c) return (el.hidden = true);
  const pb = S.findPlaybook(c.playbook);
  el.hidden = false;
  el.innerHTML = `<b>${esc(c.name || "Saved person")}</b> is saved.${pb && flow.mode === "coach" ? ` Last time you used <b>${esc(pb.name)}</b>.` : ""}`;
}

function fillPerson(phone) {
  const c = S.findContact(phone);
  if (!c) return;
  $("who-phone").value = S.prettyPhone(c.phone);
  $("who-name").value = c.name || "";
  $("who-company").value = c.property || "";
  if (!$("who-notes").value) $("who-notes").value = c.notes || "";
  showMatch();
}

// ---- step: where
const SOURCES = [
  { v: "share", t: "On this computer", d: "Zoom, Teams, Meet, a web or desktop phone, or your cell through Windows Phone Link. You'll share your screen or a tab with audio.", when: () => CAN_SHARE },
  { v: "room", t: IS_PHONE ? "Speakerphone or in person" : "Speakerphone or in the room", d: "A call on speaker, or a meeting. This device's mic hears everyone and tells the voices apart." },
  { v: "none", t: "Just my side", d: "Only your voice is transcribed. You can type their key lines.", when: (m) => m !== "notes" },
  { v: "device", t: "Audio device (advanced)", d: "A loopback or virtual cable carries their side.", when: () => !IS_PHONE },
  { v: "practice", t: "Practice", d: "The AI plays the other person out loud. Wear headphones.", when: (m) => m === "practice" },
];

function renderWhere() {
  const list = SOURCES.filter((s) => (flow.mode === "practice" ? s.v === "practice" : s.v !== "practice") && (!s.when || s.when(flow.mode)));
  if (!list.some((s) => s.v === flow.source)) flow.source = list[0].v;
  $("where-sub").textContent = flow.mode === "practice" ? "Pick who the AI should play." : "So Helping Hands knows how to listen.";
  $("where-list").innerHTML = list
    .map((s, i) => `<label class="choice ${s.v === flow.source ? "on" : ""}"><input type="radio" name="src" value="${s.v}" ${s.v === flow.source ? "checked" : ""}/><span><b>${s.t}${i === 0 && list.length > 1 ? `<span class="badge">Recommended</span>` : ""}</b><small>${s.d}</small></span></label>`)
    .join("");
  $("scenario-row").hidden = flow.source !== "practice";
  $("scenario").value = flow.scenario;
  $("them-device-row").hidden = flow.source !== "device";
  fillMics();
}

async function fillMics() {
  const mics = await E.listMics().catch(() => []);
  for (const [sel, first] of [[$("me-device"), "Default microphone"], [$("them-device"), null]]) {
    const keep = sel.value;
    sel.innerHTML = "";
    if (first) sel.add(new Option(first, ""));
    mics.forEach((d, i) => sel.add(new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }
}

// ---- step: ready
function renderReady() {
  const pb = S.findPlaybook(flow.playbookId);
  const src = SOURCES.find((s) => s.v === flow.source);
  const w = flow.who;
  const edit = (step) => (flow.steps.includes(step) ? `<a data-edit="${step}">Change</a>` : "");
  const rows = [
    ["Mode", flow.mode === "notes" ? "Transcribe &amp; summarize" : flow.mode === "practice" ? "Practice" : "Live coaching", ""],
    pb && ["Playbook", esc(pb.name), edit("playbook")],
    flow.mode !== "practice" && ["With", esc([w.name, w.company, w.phone].filter(Boolean).join(" · ") || "Not set"), edit("who")],
    ["Audio", esc(flow.source === "practice" ? $("scenario").selectedOptions[0]?.textContent || "Practice" : src?.t || ""), edit("where")],
  ].filter(Boolean);
  $("ready-summary").innerHTML = rows.map(([k, v, e]) => `<div class="sum-row"><span>${k}</span><div>${v}</div>${e}</div>`).join("");
  const tips = {
    share: ["When the browser asks what to share, pick <b>Entire screen</b> and turn on <b>Also share system audio</b>, or pick the <b>tab</b> with the call and keep <b>Share tab audio</b> on.", "Wear headphones so your mic only hears you."],
    room: ["Put the call on speaker near this device, or place it between you in a meeting.", "If it mixes up who's who, tap <b>Swap you / them</b>."],
    none: ["Only your voice is transcribed. Type their key lines in the box under the transcript."],
    device: ["Pick the device that carries their audio under Microphone on the previous step."],
    practice: ["Wear headphones. The AI speaks first; answer out loud.", "End the call when you've reached a next step, then read your notes for feedback."],
  }[flow.source] || [];
  $("ready-tips").innerHTML = `<b>Tips</b><ul>${tips.map((t) => `<li>${t}</li>`).join("")}</ul>`;
  $("coach-toggles").hidden = flow.mode === "notes";
}

async function beginCall() {
  if (!$("opt-consent").checked) {
    toast("Please tick the consent box first. Transcribing a call without permission is illegal in some places.");
    $("opt-consent").focus();
    return;
  }
  const k = hasKeys();
  if (!k.claude || !k.deepgram) {
    toast("Connect your AI and Deepgram keys first.");
    return openOnboarding(1);
  }
  const call = {
    mode: flow.mode === "notes" ? "notes" : "coach",
    practice: flow.mode === "practice",
    source: flow.source,
    scenario: $("scenario").value,
    autoCoach: $("opt-auto").checked,
    quiet: $("opt-quiet").checked,
    meDevice: $("me-device").value,
    themDevice: $("them-device").value,
    playbookId: flow.playbookId,
    ...flow.who,
  };
  call.prep = S.buildPrep(call);
  call.keyterms = S.buildKeyterms(call);
  S.saveSetting("lastSource", call.source === "practice" ? S.settings().lastSource : call.source);
  S.saveSetting("quiet", call.quiet);
  S.saveSetting("autoCoach", call.autoCoach);
  const btn = $("flow-next");
  btn.disabled = true;
  try {
    await E.startCall(call);
  } catch (err) {
    toast(err.message, 9000);
    return;
  } finally {
    btn.disabled = false;
  }
  if (call.playbookId) S.markUsed(call.playbookId);
  if (call.remember && call.phone) S.rememberCaller({ ...call, playbook: call.playbookId });
  document.body.classList.toggle("notes-mode", call.mode === "notes");
  $("live-label").textContent = call.mode === "notes" ? "Transcribing" : call.practice ? "Practice" : "Coaching";
  $("btn-swap").hidden = call.source !== "room";
  $("history").innerHTML = "";
  $("earlier").open = false;
  go("#live");
}

function endCall() {
  const call = E.state.call;
  const rec = E.stopCall();
  document.body.classList.remove("notes-mode");
  if (!rec) {
    toast("Nothing was transcribed, so there's nothing to save.", 4000);
    return go("#home");
  }
  const pb = S.findPlaybook(call.playbookId);
  Object.assign(rec, {
    mode: call.mode,
    source: call.source,
    playbook: pb?.name || "",
    playbookId: call.playbookId,
    name: call.name,
    company: call.company,
    phone: S.normPhone(call.phone),
    prep: call.prep,
    title: "",
    notes: "",
  });
  const calls = S.readCalls();
  calls.unshift(rec);
  S.writeCalls(calls.slice(0, 60));
  fresh = rec.id;
  go(`#call/${rec.id}`);
}

// ================================================================ call view

let current = null;
let fresh = "";

function openCall(id) {
  current = S.readCalls().find((c) => c.id === id);
  if (!current) return go("#calls");
  $("call-menu").hidden = true;
  $("after-bar").hidden = fresh !== id;
  $("call-back").hidden = fresh === id;
  showCallTab("notes");
  renderCallHead();
  renderTranscriptTab();
  $("fu-to").value = current.phone ? S.prettyPhone(current.phone) : "";
  $("fu-text").value = current.followup || "";
  countFollowup();
  loadWrap();
  if (current.notes) renderNotes(current.notes);
  else if (fresh === id) writeNotes();
  else $("notes-body").innerHTML = `<p class="loading">No notes yet.</p><button class="btn primary small" id="notes-make">Write notes</button>`;
}

function renderCallHead() {
  const c = current;
  $("call-title").textContent = c.title || c.name || c.playbook || "Call notes";
  $("call-meta").textContent = [new Date(c.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), `${Math.max(1, Math.round(c.secs / 60))} min`, c.mode === "notes" ? "Transcribed" : `you talked ${c.talk}%`].join(" · ");
}

function showCallTab(t) {
  for (const b of document.querySelectorAll("#call-tabs button")) b.classList.toggle("on", b.dataset.t === t);
  for (const el of document.querySelectorAll("#s-call .tab")) el.hidden = el.dataset.t !== t;
}

const apiLines = (c) => c.lines.map((l) => ({ who: l.who, label: l.label?.replace("Them ", "person ") || undefined, text: l.text }));

async function writeNotes() {
  const c = current;
  $("notes-body").innerHTML = `<p class="loading">Writing your notes…</p>`;
  try {
    const text = await E.streamFromServer({ mode: "recap", coached: c.mode !== "notes", prep: c.prep, transcript: apiLines(c) }, (t) => {
      if (current?.id === c.id) renderNotes(t);
    }, "notesCtrl");
    const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() || "";
    S.updateCall(c.id, { notes: text, title });
    if (current?.id === c.id) {
      Object.assign(current, { notes: text, title });
      renderCallHead();
    }
  } catch (err) {
    if (err.name !== "AbortError") $("notes-body").innerHTML = `<p class="bad">${esc(err.message)}</p><button class="btn small" id="notes-make">Try again</button>`;
  }
}

function renderNotes(md) {
  $("notes-body").innerHTML = markdown(md);
}

function renderTranscriptTab() {
  const c = current;
  const t0 = c.lines[0]?.t || c.at;
  const ts = (t) => {
    const s = Math.max(0, Math.round((t - t0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  $("tr-body").innerHTML = c.lines
    .map((l) => `<div class="line ${l.who}"><span class="who">${l.who === "me" ? "You" : esc(l.label || "Them")}<span class="ts">${ts(l.t)}</span></span><span class="text">${esc(l.text)}</span></div>`)
    .join("");
}

const transcriptText = (c) => c.lines.map((l) => `[${new Date(l.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}] ${l.who === "me" ? "Me" : l.label || "Them"}: ${l.text}`).join("\n");
const fileStamp = (c) => new Date(c.at).toISOString().slice(0, 16).replace(/[:T]/g, "-");

// ---- follow-up
function countFollowup() {
  const n = $("fu-text").value.length;
  $("fu-count").textContent = n ? `${n} characters${n > 160 ? ` (${Math.ceil(n / 153)} text segments)` : ""}` : "";
}

async function draftFollowup() {
  const c = current;
  $("fu-count").textContent = "Drafting…";
  try {
    const text = await E.streamFromServer({ mode: "followup", prep: c.prep, transcript: apiLines(c) }, (t) => ($("fu-text").value = t), "followCtrl");
    $("fu-text").value = text.trim();
    S.updateCall(c.id, { followup: text.trim() });
    countFollowup();
  } catch (err) {
    if (err.name !== "AbortError") $("fu-count").textContent = err.message;
  }
}

function sendFollowup() {
  const to = $("fu-to").value.replace(/[^\d+]/g, "");
  const body = encodeURIComponent($("fu-text").value);
  const sep = /iPhone|iPad|Mac/i.test(navigator.userAgent) ? "&" : "?";
  location.href = `sms:${to}${sep}body=${body}`;
}

// ---- calendar and details
const WRAP_FIELDS = { outcome: "wu-outcome", customerName: "wu-name", phone: "wu-phone", company: "wu-company", email: "wu-email", address: "wu-address", services: "wu-services", visitDate: "wu-date", visitTime: "wu-time", visitMinutes: "wu-minutes", summary: "wu-summary", nextStep: "wu-next" };
const pad = (n) => String(n).padStart(2, "0");
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function readWrap() {
  const w = Object.fromEntries(Object.entries(WRAP_FIELDS).map(([k, id]) => [k, $(id).value.trim()]));
  w.visitMinutes = Number(w.visitMinutes) || 30;
  return w;
}

function fillWrap(w) {
  for (const [k, id] of Object.entries(WRAP_FIELDS)) if (w[k] != null && w[k] !== "") $(id).value = w[k];
  syncWrap();
}

function syncWrap() {
  const has = Boolean($("wu-date").value);
  $("wu-cal").disabled = !has;
  $("wu-ics").disabled = !has;
}

function loadWrap() {
  for (const id of Object.values(WRAP_FIELDS)) $(id).value = "";
  $("wu-outcome").value = "talked";
  $("wu-minutes").value = 30;
  const c = current;
  fillWrap({ customerName: c.name, company: c.company, phone: c.phone ? S.prettyPhone(c.phone) : "", ...(c.wrap || {}) });
  $("wrap-status").textContent = c.wrap ? "Saved with this call. Add it to your calendar or copy the details." : "The AI can pull out any appointment and the contact details from the call.";
}

async function findWrap() {
  const c = current;
  const btn = $("wu-find");
  btn.disabled = true;
  $("wrap-status").textContent = "The AI is reading the call…";
  try {
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const o = await structured({
      system: `${OUTCOME_RULES}\n\n<prep>\n${prepBlock(c.prep || {})}\n</prep>`,
      user: `Today is ${now.toLocaleDateString("en-US", { weekday: "long" })}, ${today}.\n\n<transcript>\n${formatTranscript(apiLines(c)) || "(empty)"}\n</transcript>`,
      schema: OUTCOME_SCHEMA,
      maxTokens: 6000,
    });
    fillWrap({ ...o, customerName: c.name || o.customerName, company: c.company || o.company });
    $("wrap-status").textContent = o.visitDate ? "Found an appointment. Check the details, then add it to your calendar." : "No appointment was set on this call. Check the details below.";
  } catch (err) {
    $("wrap-status").textContent = `Couldn't fill it in: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

function visitRange(w) {
  if (!w.visitDate) return null;
  const [y, m, d] = w.visitDate.split("-").map(Number);
  if (!w.visitTime) {
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return { allDay: true, start: `${y}${pad(m)}${pad(d)}`, end: `${next.getUTCFullYear()}${pad(next.getUTCMonth() + 1)}${pad(next.getUTCDate())}` };
  }
  const [hh, mm] = w.visitTime.split(":").map(Number);
  const end = new Date(Date.UTC(y, m - 1, d, 0, hh * 60 + mm + (w.visitMinutes || 30)));
  return { allDay: false, start: `${y}${pad(m)}${pad(d)}T${pad(hh)}${pad(mm)}00`, end: `${end.getUTCFullYear()}${pad(end.getUTCMonth() + 1)}${pad(end.getUTCDate())}T${pad(end.getUTCHours())}${pad(end.getUTCMinutes())}00` };
}

function eventText(w) {
  const who = [w.customerName, w.company].filter(Boolean).join(", ") || "follow-up";
  const details = [w.phone && `Phone: ${w.phone}`, w.email && `Email: ${w.email}`, w.services && `About: ${w.services}`, w.summary, w.nextStep && `Next step: ${w.nextStep}`].filter(Boolean).join("\n");
  return { title: `Appointment: ${who}`, details };
}

function wrapText() {
  const w = readWrap();
  return [`Outcome: ${$("wu-outcome").selectedOptions[0]?.textContent}`, w.customerName && `Name: ${w.customerName}`, w.phone && `Phone: ${w.phone}`, w.email && `Email: ${w.email}`, w.company && `Company: ${w.company}`, w.address && `Address: ${w.address}`, w.services && `About: ${w.services}`, w.visitDate && `Appointment: ${w.visitDate} ${w.visitTime || ""}`.trim(), w.summary && `Notes: ${w.summary}`, w.nextStep && `Next step: ${w.nextStep}`].filter(Boolean).join("\n");
}

// ================================================================ playbooks

let libCat = "all";

function renderPlaybooks() {
  const mine = S.myPlaybooks();
  $("pb-mine-wrap").hidden = !mine.length;
  $("pb-mine").innerHTML = mine.map(playbookCard).join("");
  catChips($("lib-cats"), libCat, false);
  const { lib } = filterPlaybooks($("lib-search").value, libCat);
  $("pb-count").textContent = `${TEMPLATES.length} templates`;
  $("pb-lib").innerHTML = lib.map(playbookCard).join("") || `<div class="empty">No templates match.</div>`;
}

export function previewPlaybook(id) {
  const p = S.findPlaybook(id);
  if (!p) return;
  const list = (a) => `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const sec = (t, h) => (h ? `<div class="pv-sec"><span>${t}</span>${h}</div>` : "");
  $("pb-sheet-body").innerHTML =
    `<span class="hint">${p.template ? esc(CATEGORIES.find((c) => c.id === p.cat)?.name || "Template") : "Your playbook"}</span><h2>${esc(p.name)}</h2>` +
    sec("Goal", esc(p.goal || "")) +
    sec("Who they are", esc(p.who || "")) +
    sec("Questions to ask", p.questions?.length ? list(p.questions) : "") +
    sec("Pushback and answers", (p.objections || []).filter((o) => o.q).map((o) => `<div class="obj"><b>“${esc(o.q)}”</b><br>${esc(o.a || "")}</div>`).join("")) +
    sec("What wins them over", esc(p.win || "")) +
    sec("Facts", p.facts ? `<div style="white-space:pre-wrap">${esc(p.facts)}</div>` : "") +
    sec("Notes", p.notes ? `<div style="white-space:pre-wrap">${esc(p.notes)}</div>` : "") +
    (p.template ? `<p class="hint">Templates use what you wrote in Settings, About you, for your business facts and prices.</p>` : "");
  $("pb-sheet-foot").innerHTML = p.template
    ? `<button class="btn ghost" data-sheet="close">Close</button><button class="btn" data-sheet="customize">Customize</button><button class="btn primary" data-sheet="use">Use for a call</button>`
    : `<button class="btn ghost danger-text" data-sheet="delete">Delete</button><button class="btn" data-sheet="share">Share</button><button class="btn" data-sheet="edit">Edit</button><button class="btn primary" data-sheet="use">Use for a call</button>`;
  $("pb-sheet").dataset.id = id;
  $("pb-sheet").showModal();
}

function sheetAction(act) {
  const id = $("pb-sheet").dataset.id;
  const p = S.findPlaybook(id);
  if (act === "close") return $("pb-sheet").close();
  $("pb-sheet").close();
  if (act === "use") startFlow("coach", id);
  if (act === "customize") openBuilder({ from: p, copy: true });
  if (act === "edit") openBuilder({ from: p });
  if (act === "share") download(`playbook-${p.name.replace(/\W+/g, "-").toLowerCase()}.json`, JSON.stringify({ app: "helping-hands", kind: "playbooks", playbooks: [p] }, null, 2), "application/json");
  if (act === "delete") {
    if (!confirmTwice(`Delete "${p.name}"?`)) return previewPlaybook(id);
    S.deletePlaybook(id);
    renderPlaybooks();
    toast("Playbook deleted.", 2500);
  }
}

// ==================================================================== calls

function renderCalls() {
  const q = $("calls-search").value.trim().toLowerCase();
  const calls = S.readCalls().filter((c) => !q || [c.title, c.name, c.company, c.playbook, c.notes, ...c.lines.map((l) => l.text)].join(" ").toLowerCase().includes(q));
  $("calls-list").innerHTML = calls.length ? calls.map(callItem).join("") : `<div class="empty">${q ? "No calls match that search." : "No calls yet. Your calls and their notes will be saved here, on this device only."}</div>`;
}

const WEEK = 7 * 864e5;
function checkWeekly() {
  const last = S.readReports()[0]?.at || 0;
  const fresh = S.readCalls().filter((c) => c.at > Math.max(last, Date.now() - WEEK)).length;
  const snoozed = Date.now() - (S.settings().weeklySnooze || 0) < 864e5;
  $("weekly-banner").hidden = !(fresh >= 3 && Date.now() - last > WEEK - 864e5 && !snoozed);
}

async function weeklyReport() {
  const all = S.readCalls();
  let calls = all.filter((c) => c.at > Date.now() - WEEK);
  if (calls.length < 3) calls = all.slice(0, 15);
  const box = $("report-box");
  box.hidden = false;
  if (!calls.length) return (box.innerHTML = `<p class="loading">The report needs at least one finished call.</p>`);
  const text = calls
    .map((c) => `### ${new Date(c.at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}\nPlaybook: ${c.playbook || (c.mode === "notes" ? "transcribe only" : "none")} · ${Math.round(c.secs / 60)} min · user talked ${c.talk}% · outcome: ${c.wrap?.outcome || "not recorded"}\n${c.notes ? `Notes:\n${c.notes.slice(0, 2500)}` : `Transcript excerpt:\n${c.lines.map((l) => `${l.who === "me" ? "ME" : "THEM"}: ${l.text}`).join("\n").slice(0, 3000)}`}`)
    .join("\n\n");
  box.innerHTML = `<p class="loading">Writing your weekly report…</p>`;
  try {
    const out = await E.streamFromServer({ mode: "trends", calls: text }, (t) => (box.innerHTML = markdown(t)), "reportCtrl");
    S.addReport(out);
  } catch (err) {
    if (err.name !== "AbortError") box.innerHTML = `<p class="bad">${esc(err.message)}</p>`;
  }
}

// ================================================================= settings

function renderSnap() {
  const s = S.snapshotInfo();
  $("snap-state").textContent = s
    ? `Restore point from ${new Date(s.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}: ${s.playbooks} of your playbook${s.playbooks === 1 ? "" : "s"}, ${s.calls} call${s.calls === 1 ? "" : "s"}.`
    : "No restore point yet.";
  $("btn-snap-restore").hidden = $("btn-snap-delete").hidden = !s;
}

function renderSettings() {
  renderSnap();
  const k = hasKeys();
  for (const [id, on] of [["ks-anthropic", k.claude], ["ks-deepgram", k.deepgram]]) {
    $(id).textContent = on ? "Connected" : "Not set";
    $(id).className = `keystate ${on ? "ok" : "bad"}`;
  }
  const p = currentProvider();
  $("ks-ai-label").textContent = `AI: ${providerName(p)} (coaching and notes)`;
  $("set-model-label").textContent = `${providerName(p)} model`;
  const list = savedModels(p);
  const cur = modelFor(p);
  const opts = list.some(([v]) => v === cur) || !cur ? list : [[cur, cur], ...list];
  $("set-model").innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
  $("set-model").value = cur;
  $("set-model-row").hidden = !opts.length;
  const set = S.settings();
  const biz = S.business();
  $("set-name").value = set.myName || "";
  $("set-about").value = biz.about;
  $("set-answers").value = biz.answers;
  $("set-keyterms").value = biz.keyterms;
  $("set-quiet").checked = set.quiet !== false;
  $("set-auto").checked = set.autoCoach !== false;
  const people = S.contacts();
  $("contacts-list").innerHTML = people.length
    ? people.map((c) => `<div class="list-item"><span class="li-icon">☺</span><span class="li-main"><b>${esc(c.name || S.prettyPhone(c.phone))}</b><small>${esc([S.prettyPhone(c.phone), c.property, S.findPlaybook(c.playbook)?.name].filter(Boolean).join(" · "))}</small></span><button class="btn small ghost danger-text" data-forget="${esc(c.phone)}">Remove</button></div>`).join("")
    : `<div class="empty">People you call are saved here when "Remember this person" is on.</div>`;
}

function saveAbout() {
  S.saveSetting("myName", $("set-name").value.trim());
  S.saveSetting("business", { about: $("set-about").value, answers: $("set-answers").value, keyterms: $("set-keyterms").value });
}

function exportData(playbooksOnly) {
  const stamp = new Date().toISOString().slice(0, 10);
  if (playbooksOnly) {
    const mine = S.myPlaybooks();
    if (!mine.length) return toast("You don't have playbooks of your own yet. Build or customize one first.", 4000);
    return download(`helping-hands-playbooks-${stamp}.json`, JSON.stringify({ app: "helping-hands", kind: "playbooks", playbooks: mine }, null, 2), "application/json");
  }
  const data = Object.fromEntries(S.STORAGE_KEYS.map((k) => [k, localStorage.getItem(k)]));
  download(`helping-hands-backup-${stamp}.json`, JSON.stringify({ app: "helping-hands", kind: "backup", data }, null, 2), "application/json");
}

async function importData(file) {
  let obj;
  try {
    obj = JSON.parse(await file.text());
  } catch {
    return toast("That file isn't a Helping Hands file.");
  }
  if (!/helping-hand/.test(obj?.app || "")) return toast("That file isn't a Helping Hands file.");
  if (obj.kind === "playbooks") {
    let n = 0;
    for (const pb of obj.playbooks || []) {
      if (!pb?.name) continue;
      S.savePlaybook({ ...pb, id: "" });
      n++;
    }
    toast(`Added ${n} playbook${n === 1 ? "" : "s"}. Find them under Playbooks.`, 4000);
    return;
  }
  if (!confirmTwice("Importing a full backup replaces the playbooks, people and calls on this device.")) return;
  for (const [k, v] of Object.entries(obj.data || {})) if (S.STORAGE_KEYS.includes(k) && typeof v === "string") localStorage.setItem(k, v);
  location.reload();
}

// ==================================================================== utils

// A second tap within 6 seconds confirms (no browser pop-ups).
export function confirmTwice(msg) {
  const now = Date.now();
  if (confirmTwice.msg === msg && now - confirmTwice.at < 6000) {
    confirmTwice.msg = "";
    return true;
  }
  confirmTwice.msg = msg;
  confirmTwice.at = now;
  toast(`${msg} Tap again to confirm.`, 6000);
  return false;
}

export function markdown(md) {
  const out = [];
  let list = false;
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (!bullet && list) {
      out.push("</ul>");
      list = false;
    }
    if (bullet) {
      if (!list) {
        out.push("<ul>");
        list = true;
      }
      const todo = bullet[1].match(/^\[( |x)\]\s*(.*)$/i);
      out.push(todo ? `<li class="todo"><label class="check"><input type="checkbox" ${todo[1] !== " " ? "checked" : ""}/> <span>${inline(todo[2])}</span></label></li>` : `<li>${inline(bullet[1])}</li>`);
    } else if (/^#\s/.test(line)) out.push(`<h1>${inline(line.replace(/^#\s*/, ""))}</h1>`);
    else if (/^#{2,3}\s/.test(line)) out.push(`<h3>${inline(line.replace(/^#+\s*/, ""))}</h3>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push("</ul>");
  return out.join("");
}

export function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const copy = (text, msg = "Copied.") => navigator.clipboard.writeText(text).then(() => toast(msg, 2000), () => toast("Couldn't copy on this device."));

// =================================================================== wiring

function wire() {
  window.addEventListener("hashchange", route);
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-go],[data-pb],[data-call],[data-pick],[data-cat],[data-person],[data-edit],[data-sheet],[data-forget]");
    if (!t) return;
    const d = t.dataset;
    if (d.go === "#builder") openBuilder();
    else if (d.go) go(d.go);
    else if (d.pb) startFlow("coach", d.pb);
    else if (d.call) go(`#call/${d.call}`);
    else if (d.pick) {
      if (t.closest("#pick-list")) {
        flow.playbookId = d.pick;
        flowNext();
      } else previewPlaybook(d.pick);
    } else if (d.cat) {
      if (t.closest("#pick-cats")) (pickCat = d.cat), renderPicker();
      else (libCat = d.cat), renderPlaybooks();
    } else if (d.person) fillPerson(d.person);
    else if (d.edit) {
      flow.i = flow.steps.indexOf(d.edit);
      renderFlow();
    } else if (d.sheet) sheetAction(d.sheet);
    else if (d.forget) {
      S.removeContact(d.forget);
      renderSettings();
    }
  });

  // Home
  $("start-coach").addEventListener("click", () => startFlow("coach"));
  $("start-notes").addEventListener("click", () => startFlow("notes"));
  $("start-practice").addEventListener("click", () => startFlow("practice"));
  $("btn-tour-home").addEventListener("click", openTour);
  $("btn-tour-dismiss").addEventListener("click", () => {
    S.saveSetting("tourDismissed", true);
    $("home-tour").hidden = true;
  });
  $("btn-weekly-banner").addEventListener("click", () => {
    go("#calls");
    weeklyReport();
  });
  $("btn-weekly-dismiss").addEventListener("click", () => {
    S.saveSetting("weeklySnooze", Date.now());
    $("weekly-banner").hidden = true;
  });

  // New call flow
  $("flow-next").addEventListener("click", flowNext);
  $("flow-skip").addEventListener("click", () => {
    for (const id of ["who-phone", "who-name", "who-company", "who-notes"]) $(id).value = "";
    flowNext();
  });
  $("flow-back").addEventListener("click", flowBack);
  $("flow-close").addEventListener("click", () => go("#home"));
  $("pick-search").addEventListener("input", renderPicker);
  $("who-phone").addEventListener("input", () => {
    showMatch();
    const c = S.findContact($("who-phone").value);
    if (c && !$("who-name").value) fillPerson(c.phone);
  });
  $("where-list").addEventListener("change", (e) => {
    if (e.target.name !== "src") return;
    flow.source = e.target.value;
    renderWhere();
  });
  $("scenario").addEventListener("change", () => (flow.scenario = $("scenario").value));

  // Live
  $("btn-stop").addEventListener("click", endCall);
  $("btn-help").addEventListener("click", () => E.requestCoach("help"));
  $("btn-pop").addEventListener("click", E.popOut);
  $("ask-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("ask-input").value.trim();
    if (!q) return;
    $("ask-input").value = "";
    E.requestCoach("ask", q);
  });
  $("manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("manual-input").value.trim();
    if (!text) return;
    $("manual-input").value = "";
    E.addManualLine($("manual-who").value, text);
  });
  $("btn-swap").addEventListener("click", E.swapSpeakers);
  document.addEventListener("keydown", (e) => {
    if (E.state.live && e.altKey && (e.key === "h" || e.key === "H")) {
      e.preventDefault();
      E.requestCoach("help");
    }
  });
  window.addEventListener("beforeunload", (e) => E.state.live && e.preventDefault());

  // Call view
  $("call-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-t]");
    if (b) showCallTab(b.dataset.t);
  });
  $("call-back").addEventListener("click", () => history.length > 1 ? history.back() : go("#calls"));
  $("after-done").addEventListener("click", () => {
    fresh = "";
    go("#home");
  });
  $("call-more").addEventListener("click", (e) => {
    e.stopPropagation();
    $("call-menu").hidden = !$("call-menu").hidden;
  });
  document.addEventListener("click", (e) => !e.target.closest("#call-menu") && ($("call-menu").hidden = true));
  $("notes-body").addEventListener("click", (e) => e.target.id === "notes-make" && writeNotes());
  $("notes-redo").addEventListener("click", writeNotes);
  $("notes-copy").addEventListener("click", () => current?.notes && copy(current.notes, "Notes copied."));
  $("call-copy-all").addEventListener("click", () => current?.notes && copy(current.notes, "Notes copied."));
  $("tr-copy").addEventListener("click", () => copy(transcriptText(current), "Transcript copied."));
  const dl = () => download(`helping-hands-${fileStamp(current)}.txt`, `${current.title || "Call"}\n\n${current.notes ? `${current.notes}\n\n---\n\n` : ""}${transcriptText(current)}`);
  $("tr-dl").addEventListener("click", dl);
  $("call-dl").addEventListener("click", dl);
  $("call-del").addEventListener("click", () => {
    if (!confirmTwice("Delete this call and its notes?")) return;
    S.writeCalls(S.readCalls().filter((c) => c.id !== current.id));
    fresh = "";
    go("#calls");
  });
  $("fu-draft").addEventListener("click", draftFollowup);
  $("fu-text").addEventListener("input", countFollowup);
  $("fu-copy").addEventListener("click", () => copy($("fu-text").value));
  $("fu-send").addEventListener("click", sendFollowup);
  $("wu-find").addEventListener("click", findWrap);
  $("wu-date").addEventListener("change", syncWrap);
  $("wu-copy").addEventListener("click", () => copy(wrapText(), "Details copied."));
  $("wu-cal").addEventListener("click", () => {
    const w = readWrap();
    const r = visitRange(w);
    if (!r) return;
    const { title, details } = eventText(w);
    window.open(`https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${r.start}/${r.end}`, details, location: w.address || "", ctz: TZ })}`, "_blank", "noopener");
  });
  $("wu-ics").addEventListener("click", () => {
    const w = readWrap();
    const r = visitRange(w);
    if (!r) return;
    const { title, details } = eventText(w);
    const escI = (s) => String(s).replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const when = r.allDay ? [`DTSTART;VALUE=DATE:${r.start}`, `DTEND;VALUE=DATE:${r.end}`] : [`DTSTART;TZID=${TZ}:${r.start}`, `DTEND;TZID=${TZ}:${r.end}`];
    download("appointment.ics", ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Helping Hands//Call coach//EN", "BEGIN:VEVENT", `UID:${crypto.randomUUID()}@helping-hands`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${escI(title)}`, `LOCATION:${escI(w.address || "")}`, `DESCRIPTION:${escI(details)}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"), "text/calendar");
  });
  $("wu-save").addEventListener("click", () => {
    const w = readWrap();
    S.updateCall(current.id, { wrap: w });
    current.wrap = w;
    toast("Saved with this call.", 2500);
  });

  // Playbooks
  $("lib-search").addEventListener("input", renderPlaybooks);
  $("pb-sheet").addEventListener("click", (e) => e.target === $("pb-sheet") && $("pb-sheet").close());

  // Calls
  $("calls-search").addEventListener("input", renderCalls);
  $("btn-weekly").addEventListener("click", weeklyReport);

  // Settings
  for (const id of ["set-name", "set-about", "set-answers", "set-keyterms"]) $(id).addEventListener("input", saveAbout);
  $("set-model").addEventListener("change", () => setModel(currentProvider(), $("set-model").value));
  $("set-quiet").addEventListener("change", () => S.saveSetting("quiet", $("set-quiet").checked));
  $("set-auto").addEventListener("change", () => S.saveSetting("autoCoach", $("set-auto").checked));
  let keyPicker;
  $("btn-keys").addEventListener("click", () => {
    if (!keyPicker) keyPicker = mountPicker($("key-ai"), "key-ai");
    else keyPicker.reset();
    $("key-deepgram-state").textContent = "";
    $("keys-sheet").showModal();
  });
  $("keys-close").addEventListener("click", () => $("keys-sheet").close());
  $("keys-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter || $("keys-form").querySelector("[type=submit]");
    btn.disabled = true;
    btn.textContent = "Checking…";
    const d = $("key-deepgram").value.trim();
    const [ea, ed] = await Promise.all([keyPicker.connect(), d ? testDeepgram(d) : Promise.resolve("")]);
    if (d) {
      $("key-deepgram-state").className = `check-line ${ed ? "bad" : "ok"}`;
      $("key-deepgram-state").textContent = ed || "Connected";
      if (!ed) {
        saveKeys({ deepgram: d });
        $("key-deepgram").value = "";
      }
    }
    btn.disabled = false;
    btn.textContent = "Save";
    renderSettings();
    if (!ea && !ed) {
      $("keys-sheet").close();
      toast(`Saved. Helping Hands now uses ${providerName()}.`, 3000);
    }
  });
  $("btn-forget-keys").addEventListener("click", () => {
    if (!confirmTwice("Remove all your keys from this device?")) return;
    forgetKeys();
    $("keys-sheet").close();
    renderSettings();
  });
  $("btn-export").addEventListener("click", () => exportData(false));
  $("btn-export-pb").addEventListener("click", () => exportData(true));
  $("btn-import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) importData(f);
  });
  $("btn-wipe").addEventListener("click", () => {
    const keep = $("reset-keep-keys").checked;
    if (!confirmTwice(keep ? "Reset the app to brand new (keys kept)?" : "Reset the app to brand new, keys included?")) return;
    S.resetApp(keep);
    location.replace(location.pathname);
  });
  $("btn-snap-save").addEventListener("click", () => {
    if (S.snapshotInfo() && !confirmTwice("Replace your restore point with how things are now?")) return;
    S.saveSnapshot();
    renderSnap();
    toast("Restore point saved. Play around, then come back here to undo it all.");
  });
  $("btn-snap-restore").addEventListener("click", () => {
    if (!confirmTwice("Go back to the restore point? Anything since then is lost.")) return;
    S.restoreSnapshot();
    location.replace(location.pathname + "#settings");
    location.reload();
  });
  $("btn-snap-delete").addEventListener("click", () => {
    if (!confirmTwice("Delete the restore point?")) return;
    S.deleteSnapshot();
    renderSnap();
  });
  $("btn-tour").addEventListener("click", openTour);
  $("btn-onboard-again").addEventListener("click", () => openOnboarding(0));

  if (!("documentPictureInPicture" in window)) $("btn-pop").hidden = true;
}

// ==================================================================== start

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

wire();
initBuilder({ toast, go, startFlow: (id) => startFlow("coach", id), confirmTwice });
initOnboarding({ toast, go, startPractice: () => startFlow("practice"), onDone: () => route() });
route();
if (!S.settings().onboarded) openOnboarding(0);
