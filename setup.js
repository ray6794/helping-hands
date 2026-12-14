// Call setup: playbooks (reusable templates) + a per-call brief, chosen in a
// short step-by-step wizard and locked while the call is live.

import { structured } from "./direct.js";
import { PLAYBOOK_RULES, PLAYBOOK_SCHEMA, CALL_TYPES } from "./prompts.js";

const PB_KEY = "hh-open.playbooks.v1";

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let toast = () => {};

// ------------------------------------------------------------ built-ins --
// Built-ins are generic and read-only. They use the business profile from
// Settings ("About you"), so each person gets coaching about their own work.

const ANSWERS_NOTE = "Never quote prices, dates or promises unless they're written in these notes or the business profile. If unsure, offer to confirm and follow up.";

export const BUILTINS = [
  {
    id: "b-inquiry",
    name: "Inbound inquiry or quote",
    callType: "Customer inquiry or quote call",
    goal: "Understand what they need and book the next step: a visit, a demo or a written quote.",
    notes: `Who they are: someone who reached out because they have a need right now. They are often comparing a few options and want to know price, timing and whether you can be trusted.
Ask early: what prompted the call, what exactly they need, their timeline, their budget or what they're comparing against, who else is involved in deciding.
Win with: listening first, clear answers, a concrete next step with a day and time.
Likely objections:
- "Just give me a price": explain what the price depends on, give a range only if it's in the notes, and offer the fastest way to a firm number.
- "Someone else is cheaper": ask what's included in their quote, then explain what's included in yours.
- "I need to think about it": ask what they'd want to be sure of, and offer to send something in writing.`,
    keyterms: "",
  },
  {
    id: "b-sales",
    name: "Outbound sales call",
    callType: "Sales call",
    goal: "Earn interest in the first 30 seconds and set up a longer conversation or a demo.",
    notes: `Who they are: busy people who didn't expect your call. They decide in seconds whether to keep listening.
Open with: who you are, why you're calling them specifically, and a question about their situation.
Ask early: how they handle this today, what's frustrating about it, what it costs them, who decides.
Win with: relevance to their situation, short answers, asking for a small next step.
Likely objections:
- "Not interested": acknowledge, ask one question about their current setup, then let them go politely if it still doesn't fit.
- "Send me an email": agree, and ask what would make it worth reading.
- "We already have someone": ask what they like about them and what they'd change.`,
    keyterms: "",
  },
  {
    id: "b-discovery",
    name: "Discovery call",
    callType: "Discovery call",
    goal: "Learn their situation, needs and decision process well enough to propose the right next step.",
    notes: `Who they are: a prospect who agreed to talk but hasn't decided anything.
Ask early: the problem in their words, what they've tried, what success looks like, timeline, budget range, who else decides.
Win with: letting them talk most of the time, summarizing what you heard, agreeing on a next step before hanging up.
Watch for: vague answers to "who decides" and "when", which usually mean the deal isn't real yet.`,
    keyterms: "",
  },
  {
    id: "b-followup",
    name: "Follow-up with an existing customer",
    callType: "Customer inquiry or quote call",
    goal: "Check in, keep them happy and set up the next job, renewal or referral.",
    notes: `Who they are: customers who already know you. The goal is a schedule, not a hard sale.
Ask early: how the last job or purchase worked out, anything new they need, upcoming dates or events.
Win with: remembering details, making the next step easy, asking for a referral when they're happy.`,
    keyterms: "",
  },
  {
    id: "b-support",
    name: "Customer support or complaint",
    callType: "Customer support",
    goal: "Calm things down, understand the problem and agree on how and when it gets fixed.",
    notes: `Who they are: someone frustrated who wants to be heard and wants a fix.
Ask early: what happened, when, what they've already tried, what would make it right for them.
Win with: acknowledging the problem without arguing, repeating back what you heard, a clear plan with a time.
Never promise refunds, credits or dates that aren't in the notes. Offer to check and call back instead.`,
    keyterms: "",
  },
  {
    id: "b-negotiation",
    name: "Negotiation",
    callType: "Negotiation",
    goal: "Reach a fair agreement without giving away more than needed.",
    notes: `Ask early: what matters most to them, their deadline, what alternatives they have.
Win with: trading, not conceding (if you give something, get something), silence after an offer, summarizing agreed points.
Watch for: pressure to decide on the call, and new demands after agreement.`,
    keyterms: "",
  },
  {
    id: "b-interview",
    name: "Job interview (I'm the candidate)",
    callType: "Job interview (I'm the candidate)",
    goal: "Show I'm a strong fit with specific examples and learn whether the job fits me.",
    notes: `Answer with short stories: situation, what I did, the result.
Ask them: what success looks like in 90 days, the biggest challenge in the role, how the team works, next steps in the process.
Never invent experience or numbers that aren't in my notes.`,
    keyterms: "",
  },
  {
    id: "b-general",
    name: "General or personal call",
    callType: "Networking or general",
    goal: "Be clear, friendly and get to a concrete next step.",
    notes: "Keep suggestions short and natural. Help me listen, ask good questions, and end with a clear next step.",
    keyterms: "",
  },
];

// The business profile from Settings, used by built-ins and new playbooks.
export function businessProfile() {
  const b = load().settings.business || {};
  return { about: b.about || "", answers: b.answers || "", keyterms: b.keyterms || "" };
}

function withProfile(pb) {
  if (!pb || !BUILTINS.some((b) => b.id === pb.id)) return pb;
  const biz = businessProfile();
  return {
    ...pb,
    about: biz.about,
    notes: [pb.notes, biz.answers && `Standard answers:\n${biz.answers}`, ANSWERS_NOTE].filter(Boolean).join("\n\n"),
    keyterms: biz.keyterms,
  };
}

// -------------------------------------------------------------- storage --

function load() {
  let st;
  try {
    st = JSON.parse(localStorage.getItem(PB_KEY) || "null");
  } catch {}
  if (!st) st = { mine: [], contacts: [], selected: BUILTINS[0].id, brief: {}, settings: {} };
  st.mine ||= [];
  st.contacts ||= [];
  st.brief ||= {};
  st.settings ||= {};
  st.settings.unknownPlaybook ||= "b-inquiry";
  if (!BUILTINS.some((p) => p.id === st.selected) && !st.mine.some((p) => p.id === st.selected)) st.selected = BUILTINS[0].id;
  return st;
}

function save(st) {
  localStorage.setItem(PB_KEY, JSON.stringify(st));
}

const newId = () => `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function findPlaybook(st, id) {
  return withProfile(BUILTINS.find((p) => p.id === id)) || st.mine.find((p) => p.id === id);
}

export function selectedPlaybook() {
  const st = load();
  return findPlaybook(st, st.selected);
}

export function settings() {
  return load().settings;
}

export function saveSetting(key, value) {
  const st = load();
  st.settings[key] = value;
  save(st);
}

// What the coach sees: the playbook plus this call's brief.
export function getPrep() {
  const st = load();
  const pb = findPlaybook(st, st.selected) || BUILTINS[0];
  const b = st.brief;
  const brief = [
    b.contact && `Talking to: ${b.contact}`,
    b.phone && `Their number: ${b.phone}`,
    b.property && `Company or place: ${b.property}`,
    b.details && `What I know about this call:\n${b.details}`,
  ].filter(Boolean).join("\n");
  return {
    name: st.settings.myName || "",
    callType: pb.callType,
    goal: pb.goal,
    about: pb.about,
    notes: [
      brief && `THIS CALL\n${brief}`,
      pb.notes && `PLAYBOOK: ${pb.name}\n${pb.notes}`,
    ].filter(Boolean).join("\n\n"),
  };
}

export function keyterms() {
  const st = load();
  const pb = findPlaybook(st, st.selected) || {};
  const extra = [st.brief.contact, st.brief.property].filter(Boolean).join(",");
  return `${pb.keyterms || ""},${extra}`.split(/[,\n]/).map((k) => k.trim()).filter(Boolean).slice(0, 50).join(",");
}

// ---------------------------------------------------------------- wizard --

let step = 1;

function showStep(n) {
  step = n;
  for (const el of document.querySelectorAll("#setup-wizard .step")) el.hidden = Number(el.dataset.step) !== n;
  for (const el of document.querySelectorAll("#setup-wizard .steps li")) {
    const s = Number(el.dataset.step);
    el.className = s === n ? "now" : s < n ? "done" : "";
  }
  if (n === 3) renderSourceChoices();
}

function renderPlaybookList() {
  const st = load();
  const card = (p, mine) => `
    <div class="pb-card ${p.id === st.selected ? "selected" : ""}" data-id="${p.id}" role="radio" aria-checked="${p.id === st.selected}" tabindex="0">
      <div class="pb-top"><b>${esc(p.name)}</b><span class="tag ${mine ? "mine" : ""}">${mine ? "Mine" : "Built-in"}</span></div>
      <div class="pb-goal">${esc(p.goal || "No goal set")}</div>
      <div class="pb-actions">
        <button type="button" class="ghost small" data-act="open">${mine ? "Edit" : "View"}</button>
        <button type="button" class="ghost small" data-act="dup">Duplicate</button>
      </div>
    </div>`;
  $("pb-list").innerHTML =
    (st.mine.length ? `<div class="pb-group">My playbooks</div>${st.mine.map((p) => card(p, true)).join("")}` : "") +
    `<div class="pb-group">Built-in</div>${BUILTINS.map((p) => card(p, false)).join("")}`;
}

function selectPlaybook(id) {
  const st = load();
  st.selected = id;
  save(st);
  renderPlaybookList();
  showMatch();
}

function duplicate(id) {
  const st = load();
  const src = findPlaybook(st, id);
  if (!src) return;
  const copy = { ...src, id: newId(), name: `${src.name} (my copy)` };
  st.mine.unshift(copy);
  st.selected = copy.id;
  save(st);
  renderPlaybookList();
  openEditor(copy.id);
}

// Used by the first-run wizard.
export function addPlaybook(pb) {
  const st = load();
  const entry = { callType: "Networking or general", goal: "", about: "", notes: "", keyterms: "", ...pb, id: newId() };
  st.mine.unshift(entry);
  st.selected = entry.id;
  save(st);
  renderPlaybookList();
  fillUnknownSelect();
  return entry.id;
}

export function builtinWithProfile(id) {
  return withProfile(BUILTINS.find((p) => p.id === id));
}

export function myPlaybooks() {
  return load().mine;
}

// ---------------------------------------------------------------- editor --

const PB_FIELDS = ["name", "callType", "goal", "about", "notes", "keyterms"];
let editingId = null;

export function openEditor(id, draft) {
  const st = load();
  const pb = draft || findPlaybook(st, id);
  if (!pb) return;
  const builtIn = !draft && BUILTINS.some((b) => b.id === pb.id);
  editingId = draft ? null : pb.id;
  for (const f of PB_FIELDS) {
    const el = $(`pb-${f}`);
    el.value = pb[f] || "";
    el.disabled = builtIn;
  }
  if (!$("pb-callType").value) $("pb-callType").selectedIndex = 0;
  $("pb-title").textContent = draft ? "New playbook (draft)" : builtIn ? "Built-in playbook" : "Edit playbook";
  $("pb-ro-note").hidden = !builtIn;
  $("pb-save").hidden = builtIn;
  $("pb-delete").hidden = builtIn || !!draft;
  $("pb-dup").hidden = !!draft;
  $("pb-dialog").showModal();
}

function saveEditor() {
  const data = Object.fromEntries(PB_FIELDS.map((f) => [f, $(`pb-${f}`).value.trim()]));
  if (!data.name) {
    toast("Give the playbook a name.", 3000);
    $("pb-name").focus();
    return;
  }
  const st = load();
  if (editingId) {
    const i = st.mine.findIndex((p) => p.id === editingId);
    if (i >= 0) st.mine[i] = { ...st.mine[i], ...data };
  } else {
    const pb = { id: newId(), ...data };
    st.mine.unshift(pb);
    editingId = pb.id;
  }
  st.selected = editingId;
  save(st);
  $("pb-dialog").close();
  renderPlaybookList();
  fillUnknownSelect();
  toast("Playbook saved.", 2000);
}

function deleteEditing() {
  if (!editingId) return;
  const st = load();
  st.mine = st.mine.filter((p) => p.id !== editingId);
  if (st.selected === editingId) st.selected = BUILTINS[0].id;
  save(st);
  $("pb-dialog").close();
  renderPlaybookList();
  toast("Playbook deleted.", 2000);
}

function blankDraft() {
  const sel = selectedPlaybook() || BUILTINS[0];
  const biz = businessProfile();
  return { name: "", callType: sel.callType, goal: "", about: sel.about || biz.about, notes: biz.answers ? `Standard answers:\n${biz.answers}` : "", keyterms: sel.keyterms || biz.keyterms };
}

async function draftWithAI() {
  const description = $("ai-desc").value.trim();
  if (description.length < 10) {
    toast("Describe the kind of call in a sentence or two.", 3000);
    return;
  }
  const base = $("ai-base").checked ? selectedPlaybook() : null;
  const btn = $("ai-go");
  btn.disabled = true;
  btn.textContent = "Drafting...";
  try {
    const parts = [`What the user wants a playbook for:\n${description}`];
    const myName = settings().myName;
    if (myName) parts.push(`User's name: ${myName.slice(0, 80)}`);
    const about = base?.about || businessProfile().about;
    if (about) parts.push(`Business info (facts you may use):\n${about.slice(0, 6000)}`);
    if (base?.notes) parts.push(`An existing playbook to borrow from where it fits:\nName: ${base.name}\n${base.notes.slice(0, 6000)}`);
    const pb = await structured({ system: PLAYBOOK_RULES, user: parts.join("\n\n"), schema: PLAYBOOK_SCHEMA });
    if (!CALL_TYPES.includes(pb.callType)) pb.callType = CALL_TYPES[0];
    pb.about = about;
    const out = { playbook: pb };
    $("ai-dialog").close();
    $("ai-desc").value = "";
    openEditor(null, out.playbook);
    toast("Draft ready. Review it, change anything, then Save.", 4000);
  } catch (err) {
    toast(err.message, 8000);
  } finally {
    btn.disabled = false;
    btn.textContent = "Draft playbook";
  }
}

// ------------------------------------------------------ step 1: caller --
// Known numbers pick their own playbook and fill in who they are. Unknown
// numbers use the playbook chosen in Settings (General unless changed).

export const normPhone = (s) => {
  const d = String(s || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
const prettyPhone = (d) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);

function findContact(st, phone) {
  const n = normPhone(phone);
  return n ? st.contacts.find((c) => c.phone === n) : null;
}

const BRIEF_IDS = { phone: "brief-phone", contact: "brief-contact", property: "brief-property", details: "brief-details" };

function loadBrief() {
  const b = load().brief;
  for (const [k, id] of Object.entries(BRIEF_IDS)) $(id).value = b[k] || "";
  $("brief-remember").checked = b.remember !== false;
  showMatch();
}

function saveBrief() {
  const st = load();
  const prev = st.brief;
  st.brief = Object.fromEntries(Object.entries(BRIEF_IDS).map(([k, id]) => [k, $(id).value]));
  st.brief.remember = $("brief-remember").checked;
  if (normPhone(prev.phone) === normPhone(st.brief.phone)) {
    st.brief.matched = prev.matched;
  }
  save(st);
}

export const callerPhone = () => normPhone(load().brief.phone);

// Set up for a given caller number.
export function incomingCall(phone) {
  const n = normPhone(phone);
  if (!n) return;
  clearBrief();
  $("brief-phone").value = prettyPhone(n);
  onPhoneInput();
  showStep(1);
}

// Runs as the number is typed or pasted.
function onPhoneInput() {
  saveBrief();
  const st = load();
  const n = normPhone(st.brief.phone);
  if (!n) return showMatch();
  if (st.brief.matched === n) return showMatch(); // already applied for this number
  const c = findContact(st, n);
  if (c) {
    st.brief.contact = c.name || "";
    st.brief.property = c.property || "";
    st.brief.details = c.notes || "";
    if (findPlaybook(st, c.playbook)) st.selected = c.playbook;
  } else if (findPlaybook(st, st.settings.unknownPlaybook)) {
    st.selected = st.settings.unknownPlaybook;
  }
  st.brief.matched = n;
  save(st);
  loadBrief();
  renderPlaybookList();
}

function showMatch() {
  const st = load();
  const n = normPhone($("brief-phone").value);
  const el = $("brief-match");
  if (!n) {
    el.className = "match";
    el.textContent = $("brief-phone").value.trim() ? "Keep typing: 10 digits." : "Type or paste the caller's number. Leave it empty for an outgoing or unknown call.";
    return;
  }
  const c = findContact(st, n);
  const pb = findPlaybook(st, st.selected);
  el.className = `match ${c ? "known" : "new"}`;
  el.innerHTML = c
    ? `<b>Known caller:</b> ${esc(c.name || prettyPhone(n))}. Using <b>${esc(pb?.name || "")}</b>.`
    : `<b>New number.</b> Using <b>${esc(pb?.name || "")}</b> (your playbook for unknown callers).`;
}

export function clearBrief() {
  const st = load();
  st.brief = { remember: st.brief.remember };
  save(st);
  loadBrief();
}

// Called when the call locks in: remember this caller and the playbook used.
function rememberCaller() {
  const st = load();
  const b = st.brief;
  const n = normPhone(b.phone);
  if (!n || b.remember === false) return;
  const entry = { phone: n, name: (b.contact || "").trim(), property: (b.property || "").trim(), notes: (b.details || "").trim(), playbook: st.selected, last: Date.now() };
  const i = st.contacts.findIndex((c) => c.phone === n);
  if (i >= 0) st.contacts[i] = { ...st.contacts[i], ...entry };
  else st.contacts.unshift(entry);
  save(st);
}

function renderContacts() {
  const st = load();
  const opts = (sel) =>
    [...st.mine, ...BUILTINS].map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  $("contacts-body").innerHTML = st.contacts.length
    ? `<table class="contacts"><thead><tr><th>Number</th><th>Name</th><th>Company</th><th>Playbook</th><th></th></tr></thead><tbody>` +
      st.contacts
        .map(
          (c) => `<tr data-phone="${c.phone}">
          <td>${esc(prettyPhone(c.phone))}</td>
          <td><input data-f="name" value="${esc(c.name)}" /></td>
          <td><input data-f="property" value="${esc(c.property)}" /></td>
          <td><select data-f="playbook">${opts(c.playbook)}</select></td>
          <td><button type="button" class="ghost small" data-act="del">Remove</button></td></tr>`
        )
        .join("") +
      `</tbody></table>`
    : `<p class="hint">No saved callers yet. When you lock in a call with a number and "Remember this caller" checked, it's saved here with the playbook you used.</p>`;
}

function editContact(e) {
  const row = e.target.closest("tr[data-phone]");
  if (!row) return;
  const st = load();
  const c = st.contacts.find((x) => x.phone === row.dataset.phone);
  if (!c) return;
  if (e.target.dataset.act === "del") {
    st.contacts = st.contacts.filter((x) => x !== c);
    save(st);
    renderContacts();
    return;
  }
  const f = e.target.dataset.f;
  if (f) {
    c[f] = e.target.value;
    save(st);
  }
}

function fillUnknownSelect() {
  const st = load();
  $("unknown-playbook").innerHTML = [...st.mine, ...BUILTINS]
    .map((p) => `<option value="${p.id}" ${p.id === st.settings.unknownPlaybook ? "selected" : ""}>${esc(p.name)}</option>`)
    .join("");
  $("my-name").value = st.settings.myName || "";
}

// Phones can't share call audio, so they get in-person mode first.
const CAN_SHARE = Boolean(navigator.mediaDevices?.getDisplayMedia) && !/Android|iPhone|iPad/i.test(navigator.userAgent);
const SOURCES = [
  ...(CAN_SHARE ? [{ v: "share", t: "On this computer", d: "Zoom, Teams, Meet, a web phone, or your cell through Phone Link. You'll share your screen or tab with audio." }] : []),
  { v: "room", t: CAN_SHARE ? "Speakerphone" : "In person or speakerphone", d: CAN_SHARE ? "Your cell is on speaker next to this computer. The mic hears both of you." : "A site walk or meeting, or a call on speaker from another phone. This phone's mic hears everyone." },
  { v: "practice", t: "Practice", d: "Claude plays a pretend customer so you can rehearse out loud. Wear headphones." },
  { v: "device", t: "Audio device", d: "Advanced: a loopback or virtual cable carries their side." },
  { v: "none", t: "Just my mic", d: "Only you are transcribed. Type their key lines yourself." },
];

function renderSourceChoices() {
  let cur = $("them-source").value || (CAN_SHARE ? "share" : "room");
  if (!SOURCES.some((x) => x.v === cur)) cur = "room";
  $("them-source").value = cur;
  $("source-choices").innerHTML = SOURCES.map(
    (s) => `<label class="choice ${s.v === cur ? "selected" : ""}"><input type="radio" name="src" value="${s.v}" ${s.v === cur ? "checked" : ""}/>
      <span><b>${s.t}</b><small>${s.d}</small></span></label>`
  ).join("");
}

// --------------------------------------------------------------- locking --

export function setLocked(locked, sourceLabel) {
  if (locked) rememberCaller();
  $("setup-wizard").hidden = locked;
  $("setup-locked").hidden = !locked;
  if (!locked) return;
  const st = load();
  const pb = findPlaybook(st, st.selected) || BUILTINS[0];
  const b = st.brief;
  const src = SOURCES.find((s) => s.v === $("them-source").value);
  $("locked-summary").innerHTML = `
    <div><span>Playbook</span><b>${esc(pb.name)}</b></div>
    <div><span>Goal</span>${esc(pb.goal || "None")}</div>
    ${b.contact || b.phone ? `<div><span>Talking to</span>${esc([b.contact, normPhone(b.phone) && prettyPhone(normPhone(b.phone))].filter(Boolean).join(" · "))}</div>` : ""}
    ${b.property ? `<div><span>Company</span>${esc(b.property)}</div>` : ""}
    ${b.details ? `<div><span>Notes</span>${esc(b.details)}</div>` : ""}
    <div><span>Audio</span>${esc(sourceLabel || src?.t || "")}</div>`;
}

export function afterCall() {
  showStep(1); // the next call is usually a different caller
}

// ------------------------------------------------------------------ init --

export function initSetup(deps) {
  if (deps.again) {
    // Fresh data from another device: just redraw.
    renderPlaybookList();
    fillUnknownSelect();
    return;
  }
  toast = deps.toast;
  const st = load();
  save(st); // persist a migration
  renderPlaybookList();
  loadBrief();
  showStep(1);

  $("pb-list").addEventListener("click", (e) => {
    const cardEl = e.target.closest(".pb-card");
    if (!cardEl) return;
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "open") openEditor(cardEl.dataset.id);
    else if (act === "dup") duplicate(cardEl.dataset.id);
    else selectPlaybook(cardEl.dataset.id);
  });
  $("pb-list").addEventListener("keydown", (e) => {
    const cardEl = e.target.closest(".pb-card");
    if (cardEl && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      selectPlaybook(cardEl.dataset.id);
    }
  });
  $("pb-new-blank").addEventListener("click", () => openEditor(null, blankDraft()));
  $("pb-new-ai").addEventListener("click", () => $("ai-dialog").showModal());
  $("ai-cancel").addEventListener("click", () => $("ai-dialog").close());
  $("ai-form").addEventListener("submit", (e) => {
    e.preventDefault();
    draftWithAI();
  });
  $("pb-form").addEventListener("submit", (e) => {
    e.preventDefault();
    saveEditor();
  });
  $("pb-close").addEventListener("click", () => $("pb-dialog").close());
  $("pb-delete").addEventListener("click", deleteEditing);
  $("pb-dup").addEventListener("click", () => {
    const id = editingId;
    $("pb-dialog").close();
    if (id) duplicate(id);
  });

  $("brief-phone").addEventListener("input", onPhoneInput);
  for (const id of ["brief-contact", "brief-property", "brief-details"]) $(id).addEventListener("input", saveBrief);
  $("brief-remember").addEventListener("change", saveBrief);
  $("brief-clear").addEventListener("click", () => {
    clearBrief();
    $("brief-phone").focus();
  });
  $("btn-contacts").addEventListener("click", () => {
    renderContacts();
    $("contacts-dialog").showModal();
  });
  $("contacts-close").addEventListener("click", () => {
    $("contacts-dialog").close();
    showMatch();
  });
  $("contacts-body").addEventListener("change", editContact);
  $("contacts-body").addEventListener("click", (e) => e.target.dataset.act === "del" && editContact(e));

  fillUnknownSelect();
  $("btn-settings").addEventListener("click", fillUnknownSelect);
  $("unknown-playbook").addEventListener("change", (e) => {
    saveSetting("unknownPlaybook", e.target.value);
    showMatch();
  });
  $("my-name").addEventListener("input", (e) => saveSetting("myName", e.target.value.trim()));

  $("source-choices").addEventListener("change", (e) => {
    if (e.target.name !== "src") return;
    $("them-source").value = e.target.value;
    $("them-source").dispatchEvent(new Event("change"));
    renderSourceChoices();
  });

  for (const b of document.querySelectorAll("#setup-wizard [data-next]")) b.addEventListener("click", () => showStep(step + 1));
  for (const b of document.querySelectorAll("#setup-wizard [data-back]")) b.addEventListener("click", () => showStep(step - 1));
  for (const li of document.querySelectorAll("#setup-wizard .steps li")) li.addEventListener("click", () => showStep(Number(li.dataset.step)));
}

// The current caller and playbook, for wrap-up and the CRM.
export function briefInfo() {
  const st = load();
  const pb = findPlaybook(st, st.selected) || BUILTINS[0];
  return { ...st.brief, phone: normPhone(st.brief.phone), playbook: pb.name, playbookId: pb.id };
}
