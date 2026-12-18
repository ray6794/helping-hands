// Everything Helping Hands remembers, saved only in this browser:
// your playbooks, saved callers, settings ("About you") and past calls.

import { TEMPLATES, findTemplate } from "./templates.js";

const DATA = "hh2.data";
const CALLS = "hh2.calls";
const REPORTS = "hh2.reports";
export const STORAGE_KEYS = [DATA, CALLS, REPORTS];

const read = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k) || "null") ?? d;
  } catch {
    return d;
  }
};

export function load() {
  let st = read(DATA, null);
  if (!st) st = migrate();
  st.mine ||= [];
  st.contacts ||= [];
  st.settings ||= {};
  st.recent ||= [];
  return st;
}

export function save(st) {
  localStorage.setItem(DATA, JSON.stringify(st));
}

// Carry over anything from the first version of this app.
function migrate() {
  const st = { mine: [], contacts: [], settings: {}, recent: [] };
  const old = read("hh-open.playbooks.v1", null);
  if (old) {
    st.mine = (old.mine || []).map((p) => ({ ...p, cat: "mine" }));
    st.contacts = old.contacts || [];
    const s = old.settings || {};
    st.settings = { myName: s.myName || "", business: s.business || {}, onboarded: Boolean(s.wizardDone) };
  }
  const calls = read("helpinghand.calls.v1", null);
  if (calls) localStorage.setItem(CALLS, JSON.stringify(calls));
  save(st);
  return st;
}

export const newId = () => `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------------------------------------------------------------- settings

export const settings = () => load().settings;

export function saveSetting(key, value) {
  const st = load();
  st.settings[key] = value;
  save(st);
}

export function business() {
  const b = settings().business || {};
  return { about: b.about || "", answers: b.answers || "", keyterms: b.keyterms || "" };
}

// --------------------------------------------------------------- playbooks

export const myPlaybooks = () => load().mine;

export function findPlaybook(id) {
  return findTemplate(id) || load().mine.find((p) => p.id === id) || null;
}

export function savePlaybook(pb) {
  const st = load();
  const entry = { ...pb, template: false, cat: "mine", id: pb.id && !pb.template && st.mine.some((p) => p.id === pb.id) ? pb.id : newId(), updated: Date.now() };
  const i = st.mine.findIndex((p) => p.id === entry.id);
  if (i >= 0) st.mine[i] = entry;
  else st.mine.unshift(entry);
  save(st);
  return entry;
}

export function deletePlaybook(id) {
  const st = load();
  st.mine = st.mine.filter((p) => p.id !== id);
  st.recent = st.recent.filter((x) => x !== id);
  save(st);
}

export function markUsed(id) {
  const st = load();
  st.recent = [id, ...st.recent.filter((x) => x !== id)].slice(0, 6);
  save(st);
}

export function recentPlaybooks() {
  return load().recent.map(findPlaybook).filter(Boolean);
}

export function allPlaybooks() {
  return [...myPlaybooks(), ...TEMPLATES];
}

// The playbook as text for Claude.
export function playbookText(pb) {
  if (!pb) return "";
  const parts = [];
  if (pb.who) parts.push(`Who they are: ${pb.who}`);
  if (pb.questions?.length) parts.push(`Ask early:\n${pb.questions.map((q) => `- ${q}`).join("\n")}`);
  if (pb.win) parts.push(`Win with: ${pb.win}`);
  if (pb.objections?.length) parts.push(`Likely objections and good answers:\n${pb.objections.filter((o) => o.q).map((o) => `- "${o.q}": ${o.a || "(handle honestly)"}`).join("\n")}`);
  if (pb.facts) parts.push(`Facts for this kind of call:\n${pb.facts}`);
  if (pb.notes) parts.push(pb.notes);
  return parts.join("\n\n");
}

// ----------------------------------------------------------------- callers

export const normPhone = (s) => {
  const d = String(s || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
export const prettyPhone = (d) => (d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d || "");

export const contacts = () => load().contacts;

export function findContact(phone) {
  const n = normPhone(phone);
  return n ? load().contacts.find((c) => c.phone === n) : null;
}

export function rememberCaller({ phone, name, company, notes, playbook }) {
  const n = normPhone(phone);
  if (!n) return;
  const st = load();
  const entry = { phone: n, name: name || "", property: company || "", notes: notes || "", playbook, last: Date.now() };
  const i = st.contacts.findIndex((c) => c.phone === n);
  if (i >= 0) st.contacts[i] = { ...st.contacts[i], ...entry };
  else st.contacts.unshift(entry);
  save(st);
}

export function updateContact(phone, patch) {
  const st = load();
  const c = st.contacts.find((x) => x.phone === phone);
  if (c) Object.assign(c, patch);
  save(st);
}

export function removeContact(phone) {
  const st = load();
  st.contacts = st.contacts.filter((x) => x.phone !== phone);
  save(st);
}

// --------------------------------------------------------- what Claude sees

const NO_INVENT = "Never quote prices, dates or promises unless they're written in these notes. If unsure, suggest offering to confirm and follow up.";

export function buildPrep(call) {
  const pb = findPlaybook(call.playbookId);
  const biz = business();
  const brief = [
    call.name && `Talking to: ${call.name}`,
    call.phone && `Their number: ${prettyPhone(normPhone(call.phone))}`,
    call.company && `Company or place: ${call.company}`,
    call.notes && `What I know about this call:\n${call.notes}`,
  ].filter(Boolean).join("\n");
  return {
    name: settings().myName || "",
    callType: pb?.callType || (call.mode === "notes" ? "Meeting or conversation" : ""),
    goal: pb?.goal || "",
    about: pb?.about || biz.about,
    notes: [
      brief && `THIS CALL\n${brief}`,
      pb && `PLAYBOOK: ${pb.name}\n${playbookText(pb)}`,
      biz.answers && `My standard answers:\n${biz.answers}`,
      NO_INVENT,
    ].filter(Boolean).join("\n\n"),
  };
}

export function buildKeyterms(call) {
  const pb = findPlaybook(call.playbookId);
  return [pb?.keyterms, business().keyterms, call.name, call.company]
    .filter(Boolean).join(",").split(/[,\n]/).map((k) => k.trim()).filter(Boolean).slice(0, 50).join(",");
}

// ------------------------------------------------------------- past calls

export function readCalls() {
  return read(CALLS, []);
}

export function writeCalls(calls) {
  for (;;) {
    try {
      localStorage.setItem(CALLS, JSON.stringify(calls));
      return;
    } catch {
      if (!calls.length) return;
      calls.pop(); // storage full: drop the oldest
    }
  }
}

export function updateCall(id, patch) {
  const calls = readCalls();
  const c = calls.find((x) => x.id === id);
  if (c) {
    Object.assign(c, patch);
    writeCalls(calls);
  }
  return c;
}

export const readReports = () => read(REPORTS, []);
export function addReport(text) {
  const r = readReports();
  r.unshift({ at: Date.now(), text });
  localStorage.setItem(REPORTS, JSON.stringify(r.slice(0, 12)));
}

// ---------------------------------------------------------------- sandbox
// A restore point is a copy of everything except keys. It survives a reset.
const SNAP = "hh-sandbox.snapshot";
export function snapshotInfo() {
  try {
    const s = JSON.parse(localStorage.getItem(SNAP) || "null");
    return s && { at: s.at, calls: (s.data[CALLS] ? JSON.parse(s.data[CALLS]) : []).length, playbooks: (JSON.parse(s.data[DATA] || "{}").mine || []).length };
  } catch {
    return null;
  }
}
export function saveSnapshot() {
  const data = {};
  for (const k of STORAGE_KEYS) if (localStorage.getItem(k) != null) data[k] = localStorage.getItem(k);
  localStorage.setItem(SNAP, JSON.stringify({ at: Date.now(), data }));
}
export function restoreSnapshot() {
  const s = JSON.parse(localStorage.getItem(SNAP) || "null");
  if (!s) return false;
  for (const k of STORAGE_KEYS) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(s.data)) localStorage.setItem(k, v);
  return true;
}
export function deleteSnapshot() {
  localStorage.removeItem(SNAP);
}
export function resetApp(keepKeys) {
  for (const k of Object.keys(localStorage)) {
    if (keepKeys && (k === "hh-open.keys.v1" || k === "hh-open.models.v1")) continue;
    if (/^(hh|hh2|hh-open|helpinghand)[.]/.test(k)) localStorage.removeItem(k);
  }
  sessionStorage.clear();
}
