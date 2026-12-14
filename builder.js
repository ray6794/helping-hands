// The playbook builder: a step-by-step wizard for making your own playbook.
// Start from a template, have Claude draft it from a description, or start
// blank; then walk through basics, the other person, questions, pushback,
// facts, and a review. Claude can suggest questions and write answers.

import { structured, hasKeys } from "./direct.js";
import { PLAYBOOK_RULES, CALL_TYPES } from "./prompts.js";
import { TEMPLATES, CATEGORIES, COMMON_OBJECTIONS, COMMON_QUESTIONS } from "./templates.js";
import * as S from "./store.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STEPS = ["start", "basics", "who", "questions", "objections", "facts", "review"];
const TITLES = { start: "How do you want to start?", basics: "The basics", who: "The other person", questions: "Questions to ask", objections: "Pushback and answers", facts: "Facts and words", review: "Review" };
const GOAL_IDEAS = {
  "Customer inquiry or quote call": ["Book an estimate or visit this week", "Send a written quote today", "Get photos for a fast quote"],
  "Sales call": ["Book a 20-minute demo", "Get a yes to a trial", "Find the decision maker"],
  "Discovery call": ["Understand the problem and agree on a next meeting", "Qualify budget, timeline and decision maker"],
  "Customer support": ["Fix the problem on this call", "Agree on a fix and a callback time"],
  "Job interview (I'm the candidate)": ["Move to the next round", "Show three strong examples"],
  Negotiation: ["Get a better price or terms in writing", "Reach an agreement without conceding first"],
  "Investor pitch": ["Book a second meeting", "Get an intro to their partner"],
  "Networking or general": ["Find one way to help each other", "Agree on a follow-up"],
};

// The playbook QUESTIONS schema for Claude's suggestions.
const QUESTIONS_SCHEMA = { type: "object", properties: { questions: { type: "array", items: { type: "string" } } }, required: ["questions"], additionalProperties: false };
const ANSWERS_SCHEMA = {
  type: "object",
  properties: { objections: { type: "array", items: { type: "object", properties: { q: { type: "string" }, a: { type: "string" } }, required: ["q", "a"], additionalProperties: false } } },
  required: ["objections"],
  additionalProperties: false,
};
const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    callType: { type: "string" },
    goal: { type: "string" },
    who: { type: "string" },
    win: { type: "string" },
    questions: { type: "array", items: { type: "string" } },
    objections: ANSWERS_SCHEMA.properties.objections,
    facts: { type: "string" },
    keyterms: { type: "string" },
  },
  required: ["name", "callType", "goal", "who", "win", "questions", "objections", "facts", "keyterms"],
  additionalProperties: false,
};

let deps = {};
let pb = null; // the playbook being built
let i = 0;
let tplQuery = "";

const blank = () => ({ id: "", name: "", callType: CALL_TYPES[0], goal: "", who: "", win: "", questions: [], objections: [], facts: "", keyterms: "", notes: "" });

export function openBuilder({ from, copy } = {}) {
  if (from) {
    pb = { ...blank(), ...structuredClone(from), questions: [...(from.questions || [])], objections: (from.objections || []).map((o) => ({ ...o })) };
    if (copy || from.template) {
      pb.id = "";
      pb.name = from.template ? `${from.name} (mine)` : `${from.name} (copy)`;
    }
    i = 1;
  } else {
    pb = blank();
    i = 0;
  }
  deps.go("#builder");
  render();
}

function aboutContext() {
  const biz = S.business();
  return [S.settings().myName && `User's name: ${S.settings().myName}`, biz.about && `About the user's business or role:\n${biz.about}`, biz.answers && `The user's standard answers:\n${biz.answers}`].filter(Boolean).join("\n\n");
}

function playbookSoFar() {
  return [`Playbook name: ${pb.name}`, `Kind of call: ${pb.callType}`, `Goal: ${pb.goal}`, pb.who && `Who they are: ${pb.who}`, pb.facts && `Facts: ${pb.facts}`].filter(Boolean).join("\n");
}

// ------------------------------------------------------------------ steps

function render() {
  const step = STEPS[i];
  for (const el of document.querySelectorAll("#s-builder .bstep")) el.hidden = el.dataset.b !== step;
  $("b-count").textContent = i === 0 ? "Playbook builder" : `Step ${i} of ${STEPS.length - 1}`;
  $("b-name").textContent = TITLES[step];
  $("b-bar").style.width = `${(i / (STEPS.length - 1)) * 100}%`;
  $("b-next").hidden = step === "start";
  $("b-next").textContent = step === "review" ? "Save playbook" : "Next";
  $("b-save-use").hidden = step !== "review";
  if (step === "start") {
    $("b-ai").hidden = true;
    $("b-tpl").hidden = true;
    for (const b of document.querySelectorAll("[data-start]")) b.classList.remove("on");
  }
  if (step === "basics") {
    $("b-pb-name").value = pb.name;
    $("b-goal").value = pb.goal;
    $("b-types").innerHTML = CALL_TYPES.map((t) => `<button class="chip ${t === pb.callType ? "on" : ""}" data-type="${esc(t)}">${esc(t)}</button>`).join("");
    $("b-goal-ideas").innerHTML = (GOAL_IDEAS[pb.callType] || []).map((g) => `<button class="chip add" data-goal="${esc(g)}">${esc(g)}</button>`).join("");
  }
  if (step === "who") {
    $("b-who").value = pb.who;
    $("b-win").value = pb.win;
  }
  if (step === "questions") renderQuestions();
  if (step === "objections") renderObjections();
  if (step === "facts") {
    $("b-facts").value = pb.facts;
    $("b-keyterms").value = pb.keyterms;
  }
  if (step === "review") renderReview();
  window.scrollTo(0, 0);
}

function read() {
  const step = STEPS[i];
  if (step === "basics") {
    pb.name = $("b-pb-name").value.trim();
    pb.goal = $("b-goal").value.trim();
  }
  if (step === "who") {
    pb.who = $("b-who").value.trim();
    pb.win = $("b-win").value.trim();
  }
  if (step === "questions") pb.questions = [...document.querySelectorAll("#b-questions input")].map((x) => x.value.trim()).filter(Boolean);
  if (step === "objections") {
    pb.objections = [...document.querySelectorAll("#b-objections .pair")].map((p) => ({ q: p.querySelector("input").value.trim(), a: p.querySelector("textarea").value.trim() })).filter((o) => o.q);
  }
  if (step === "facts") {
    pb.facts = $("b-facts").value.trim();
    pb.keyterms = $("b-keyterms").value.trim();
  }
}

function next() {
  read();
  const step = STEPS[i];
  if (step === "basics" && !pb.name) {
    deps.toast("Give the playbook a name.", 3000);
    return $("b-pb-name").focus();
  }
  if (step === "review") return save(false);
  i++;
  render();
}

function back() {
  read();
  if (i === 0 || (i === 1 && pb.id)) return deps.go("#playbooks");
  i--;
  render();
}

// --- questions
function renderQuestions() {
  $("b-questions").innerHTML = pb.questions.map((q, n) => `<div class="edit-row"><input value="${esc(q)}" placeholder="A question to ask" /><button class="icon-btn" data-rmq="${n}" aria-label="Remove">✕</button></div>`).join("") || `<p class="hint">No questions yet. Add your own or tap a suggestion.</p>`;
  const have = new Set(pb.questions.map((q) => q.toLowerCase()));
  $("b-q-ideas").innerHTML = COMMON_QUESTIONS.filter((q) => !have.has(q.toLowerCase())).map((q) => `<button class="chip add" data-addq="${esc(q)}">${esc(q)}</button>`).join("");
}

// --- objections
function renderObjections() {
  $("b-objections").innerHTML =
    pb.objections.map((o, n) => `<div class="edit-row"><div class="pair"><input value="${esc(o.q)}" placeholder="What they say" /><textarea rows="2" placeholder="Your best answer (or let Claude write one)">${esc(o.a)}</textarea></div><button class="icon-btn" data-rmo="${n}" aria-label="Remove">✕</button></div>`).join("") ||
    `<p class="hint">No pushback yet. Add what people say, or tap a common one.</p>`;
  const have = new Set(pb.objections.map((o) => o.q.toLowerCase()));
  $("b-o-ideas").innerHTML = COMMON_OBJECTIONS.filter((q) => !have.has(q.toLowerCase())).map((q) => `<button class="chip add" data-addo="${esc(q)}">${esc(q)}</button>`).join("");
}

// --- review
function renderReview() {
  const sec = (step, label, html) => `<button class="rv" data-jump="${step}"><span>${label}</span>${html || `<em class="empty-v">Not set</em>`}</button>`;
  const list = (a) => (a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  $("b-review").innerHTML = [
    sec("basics", "Name", esc(pb.name)),
    sec("basics", "Kind of call", esc(pb.callType)),
    sec("basics", "Goal", esc(pb.goal)),
    sec("who", "Who they are", esc(pb.who)),
    sec("who", "What wins them over", esc(pb.win)),
    sec("questions", "Questions to ask", list(pb.questions)),
    sec("objections", "Pushback and answers", pb.objections.length ? `<ul>${pb.objections.map((o) => `<li><b>“${esc(o.q)}”</b> ${esc(o.a)}</li>`).join("")}</ul>` : ""),
    sec("facts", "Facts", pb.facts ? `<div style="white-space:pre-wrap">${esc(pb.facts)}</div>` : ""),
    sec("facts", "Words to recognize", esc(pb.keyterms)),
  ].join("");
}

function save(andUse) {
  read();
  if (!pb.name) {
    i = 1;
    render();
    return deps.toast("Give the playbook a name.", 3000);
  }
  const saved = S.savePlaybook(pb);
  deps.toast(`Saved "${saved.name}".`, 2500);
  if (andUse) deps.startFlow(saved.id);
  else deps.go("#playbooks");
}

// ------------------------------------------------------------- Claude help

function needClaude() {
  if (hasKeys().claude) return true;
  deps.toast("Connect your Claude key in Settings to use this.", 4000);
  return false;
}

async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try {
    await fn();
  } catch (err) {
    deps.toast(err.message, 7000);
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

async function draftFromDescription() {
  const desc = $("b-ai-desc").value.trim();
  if (desc.length < 10) return deps.toast("Describe the call in a sentence or two.", 3000);
  if (!needClaude()) return;
  await busy($("b-ai-go"), "Drafting (about 20 seconds)…", async () => {
    const system = `${PLAYBOOK_RULES}
Return these fields instead of a single notes field:
- who: 1 to 3 sentences on who the other person is, what they care about and worry about.
- win: one sentence on what earns the next step.
- questions: 4 to 6 short discovery questions.
- objections: 3 to 5 likely objections, each with a short, honest answer. Use only facts from the user's info; where a fact is missing, say to confirm and follow up.
- facts: facts from the user's description only (prices, policies), as short lines starting with "- ". Empty if none were given.`;
    const out = await structured({ system, user: [`What the user wants a playbook for:\n${desc}`, aboutContext()].filter(Boolean).join("\n\n"), schema: DRAFT_SCHEMA });
    pb = { ...pb, ...out, callType: CALL_TYPES.includes(out.callType) ? out.callType : CALL_TYPES[0] };
    i = 1;
    render();
    deps.toast("Draft ready. Check each step and change anything.", 4000);
  });
}

async function suggestQuestions() {
  read();
  if (!needClaude()) return;
  await busy($("b-q-ai"), "Thinking…", async () => {
    const out = await structured({
      system: "You suggest discovery questions for a phone call playbook. Return 5 short, natural questions the user could ask early in this kind of call. Don't repeat ones they already have.",
      user: [playbookSoFar(), pb.questions.length && `Already have:\n${pb.questions.join("\n")}`, aboutContext()].filter(Boolean).join("\n\n"),
      schema: QUESTIONS_SCHEMA,
      maxTokens: 3000,
    });
    pb.questions = [...pb.questions, ...out.questions.filter((q) => !pb.questions.includes(q))];
    renderQuestions();
  });
}

async function writeAnswers() {
  read();
  if (!needClaude()) return;
  if (!pb.objections.length) {
    pb.objections = COMMON_OBJECTIONS.slice(0, 3).map((q) => ({ q, a: "" }));
  }
  await busy($("b-o-ai"), "Writing…", async () => {
    const out = await structured({
      system: "You write short, honest answers to objections for a phone call playbook. For each objection, write a 1 to 2 sentence answer the user can say or adapt: acknowledge, reframe, then a question or next step. Keep answers that the user already wrote unchanged. Only use facts from the user's info; never invent prices, guarantees or policies, and where a fact is missing say to confirm and follow up.",
      user: [playbookSoFar(), `Objections:\n${pb.objections.map((o) => `- ${o.q}${o.a ? ` | user's answer: ${o.a}` : ""}`).join("\n")}`, aboutContext()].filter(Boolean).join("\n\n"),
      schema: ANSWERS_SCHEMA,
      maxTokens: 4000,
    });
    const byQ = new Map(out.objections.map((o) => [o.q.trim().toLowerCase(), o.a]));
    pb.objections = pb.objections.map((o, n) => ({ q: o.q, a: o.a || byQ.get(o.q.trim().toLowerCase()) || out.objections[n]?.a || "" }));
    renderObjections();
  });
}

// --------------------------------------------------------------- templates

function renderTemplatePicker() {
  const q = tplQuery.toLowerCase();
  const items = TEMPLATES.filter((t) => !q || `${t.name} ${t.goal}`.toLowerCase().includes(q));
  $("b-tpl-list").innerHTML = items
    .map((t) => `<button class="list-item" data-tpl="${t.id}"><span class="li-icon">${CATEGORIES.find((c) => c.id === t.cat)?.icon || "▤"}</span><span class="li-main"><b>${esc(t.name)}</b><small>${esc(t.goal)}</small></span><span>›</span></button>`)
    .join("");
}

// Shown by the router: keeps the playbook being built, or starts a new one.
export function showBuilder() {
  if (!pb) {
    pb = blank();
    i = 0;
  }
  render();
}

// ------------------------------------------------------------------ wiring

export function initBuilder(d) {
  deps = d;
  $("b-next").addEventListener("click", next);
  $("b-back").addEventListener("click", back);
  $("b-close").addEventListener("click", () => deps.go("#playbooks"));
  $("b-save-use").addEventListener("click", () => save(true));
  document.querySelector('#s-builder [data-b="start"]').addEventListener("click", (e) => {
    const b = e.target.closest("[data-start]");
    if (!b) return;
    for (const x of document.querySelectorAll("[data-start]")) x.classList.toggle("on", x === b);
    const mode = b.dataset.start;
    $("b-ai").hidden = mode !== "ai";
    $("b-tpl").hidden = mode !== "template";
    if (mode === "blank") {
      pb = blank();
      i = 1;
      render();
    }
    if (mode === "ai") $("b-ai-desc").focus();
    if (mode === "template") renderTemplatePicker();
  });
  $("b-ai-go").addEventListener("click", draftFromDescription);
  $("b-tpl-search").addEventListener("input", (e) => {
    tplQuery = e.target.value;
    renderTemplatePicker();
  });
  $("b-tpl-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tpl]");
    if (!b) return;
    const t = TEMPLATES.find((x) => x.id === b.dataset.tpl);
    openBuilder({ from: t, copy: true });
  });
  $("s-builder").addEventListener("click", (e) => {
    const t = e.target.closest("[data-type],[data-goal],[data-addq],[data-rmq],[data-addo],[data-rmo],[data-jump]");
    if (!t) return;
    const d = t.dataset;
    if (d.type) {
      read();
      pb.callType = d.type;
      render();
    } else if (d.goal) {
      $("b-goal").value = d.goal;
    } else if (d.addq) {
      read();
      pb.questions.push(d.addq);
      renderQuestions();
    } else if (d.rmq) {
      read();
      pb.questions.splice(Number(d.rmq), 1);
      renderQuestions();
    } else if (d.addo) {
      read();
      pb.objections.push({ q: d.addo, a: "" });
      renderObjections();
    } else if (d.rmo) {
      read();
      pb.objections.splice(Number(d.rmo), 1);
      renderObjections();
    } else if (d.jump) {
      i = STEPS.indexOf(d.jump);
      render();
    }
  });
  $("b-q-add").addEventListener("click", () => {
    read();
    pb.questions.push("");
    renderQuestions();
    [...document.querySelectorAll("#b-questions input")].at(-1)?.focus();
  });
  $("b-o-add").addEventListener("click", () => {
    read();
    pb.objections.push({ q: " ", a: "" });
    renderObjections();
    const last = [...document.querySelectorAll("#b-objections .pair input")].at(-1);
    if (last) {
      last.value = "";
      last.focus();
    }
  });
  $("b-q-ai").addEventListener("click", suggestQuestions);
  $("b-o-ai").addEventListener("click", writeAnswers);
}
