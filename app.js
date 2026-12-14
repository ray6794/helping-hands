// Helping Hands (shareable edition): captures both sides of a call, shows a live
// transcript, and streams coaching from Claude. Everything runs in this
// browser with the user's own keys; there is no server.

import { coach, structured, deepgramSocket, getKeys, saveKeys, forgetKeys, hasKeys, MODELS, DEFAULT_MODEL } from "./direct.js";
import { OUTCOME_RULES, OUTCOME_SCHEMA, prepBlock, formatTranscript } from "./prompts.js";
import { esc, inline, coachHtml } from "./coach-format.js";
import { initSetup, getPrep, keyterms, selectedPlaybook, settings, saveSetting, setLocked, afterCall, callerPhone, briefInfo, businessProfile } from "./setup.js";
import { initWizard, openWizard } from "./wizard.js";

// Looks in the main page and, when popped out, in the floating window.
const $ = (id) => document.getElementById(id) || state.pipWindow?.document.getElementById(id);

const state = {
  live: false,
  startedAt: 0,
  lines: [], // { id, who: "me"|"them", text, interim, open, t }
  sources: [],
  coachCtrl: null,
  coachTimer: null,
  lastCoachText: "",
  timerHandle: null,
  pipWindow: null,
  meSpeaker: 0, // speakerphone mode: which Deepgram voice is you
  room: false,
  themVoices: [], // Deepgram voice numbers heard on their side, in order
};

// ------------------------------------------------------------------ setup --

// Audio choices are remembered between calls. Playbooks, the caller and the
// call brief live in setup.js.
function loadAudioSettings() {
  const set = settings();
  if (set.themSource) $("them-source").value = set.themSource;
  if (set.autoCoach != null) $("auto-coach").checked = set.autoCoach;
  if (set.quiet != null) $("quiet").checked = set.quiet;
}

function saveAudioSettings() {
  saveSetting("themSource", $("them-source").value);
  saveSetting("autoCoach", $("auto-coach").checked);
  saveSetting("quiet", $("quiet").checked);
}

function checkStatus() {
  const k = hasKeys();
  setPill("pill-claude", k.claude ? "ok" : "bad", k.claude ? "Claude" : "Claude: no key");
  setPill("pill-deepgram", k.deepgram ? "ok" : "bad", k.deepgram ? "Transcription" : "Transcription: no key");
  for (const [id, on] of [["ks-anthropic", k.claude], ["ks-deepgram", k.deepgram]]) {
    $(id).textContent = on ? "saved" : "not set";
    $(id).className = `keystate ${on ? "ok" : "bad"}`;
  }
}

function setPill(id, kind, text) {
  const el = $(id);
  el.className = `pill ${kind || ""}`;
  if (text) el.textContent = text;
}

async function listDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
  const fill = (sel, firstLabel) => {
    const keep = sel.value;
    sel.innerHTML = "";
    if (firstLabel) sel.add(new Option(firstLabel, ""));
    devices.forEach((d, i) => sel.add(new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  };
  fill($("me-device"), "Default microphone");
  fill($("them-device"), null);
}

function toast(msg, ms = 6000) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._h);
  toast._h = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------- audio → Deepgram --

class LiveSource {
  constructor(who, stream, onEnded) {
    this.who = who;
    this.stream = stream;
    this.onEnded = onEnded;
    this.stopped = false;
    this.retries = 0;
    this.audioOnly = new MediaStream(stream.getAudioTracks());
    for (const track of stream.getTracks()) track.addEventListener("ended", () => this.onEnded?.());
    this.connect();
  }

  // Opens the socket and a fresh recorder. A dropped connection reconnects on
  // its own, so a network blip doesn't end your coaching mid-call.
  connect() {
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    const recorder = new MediaRecorder(this.audioOnly, mime ? { mimeType: mime } : undefined);
    const ws = deepgramSocket(this.who, keyterms());
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.recorder = recorder;
    const pill = this.who !== "them" ? "pill-me" : "pill-them";

    // Start recording only once the socket is open, so the first chunk
    // (which carries the WebM header) is never dropped.
    ws.onopen = () => {
      this.opened = true;
      if (this.stopped) return ws.close(); // call ended before the socket opened
      recorder.start(250);
      if (this.retries) setPill(pill, "ok", this.who !== "them" ? "Mic on" : "Call audio on");
    };
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0 && ws.readyState === WebSocket.OPEN) ws.send(e.data);
    };
    ws.onmessage = (e) => {
      this.retries = 0;
      const msg = JSON.parse(e.data);
      if (msg.type === "Helping HandsError") this.fatal = true;
      handleDeepgram(this.who, msg);
    };
    ws.onclose = () => {
      try { if (recorder.state !== "inactive") recorder.stop(); } catch {}
      if (this.stopped || !state.live || this.fatal) return;
      if (!this.opened) {
        // Never connected at all: almost always a wrong Deepgram key.
        setPill(pill, "bad", "Transcription refused");
        toast("Deepgram refused the connection. Check your Deepgram key in Settings (and that the account has credit), then start again.", 12000);
        return;
      }
      this.retries++;
      if (this.retries > 6) {
        setPill(pill, "bad", this.who !== "them" ? "Mic lost" : "Call audio lost");
        toast("Lost the transcription connection. Check your internet, then press End call and Start again.", 10000);
        return;
      }
      setPill(pill, "busy", "Reconnecting...");
      setTimeout(() => this.connect(), Math.min(500 * 2 ** this.retries, 8000));
    };
  }

  stop() {
    this.stopped = true;
    try { if (this.recorder.state !== "inactive") this.recorder.stop(); } catch {}
    try { this.ws.close(); } catch {}
    for (const t of this.stream.getTracks()) t.stop();
  }
}

async function getMicStream() {
  const deviceId = $("me-device").value;
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

async function getThemStream() {
  const mode = $("them-source").value;
  if (mode === "none" || mode === "room" || mode === "practice") return null;
  if (mode === "device") {
    const deviceId = $("them-device").value;
    return navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true, // Chrome requires video to share; we only use the audio.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
    systemAudio: "include",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
  });
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('No call audio was shared. Start again and turn on "Share system audio" (whole screen) or "Share tab audio" (a tab).');
  }
  return stream;
}

// --------------------------------------------------------- transcript ----

function openLine(who) {
  for (let i = state.lines.length - 1; i >= 0; i--) {
    const l = state.lines[i];
    if (l.who === who && l.open) return l;
  }
  const line = { id: crypto.randomUUID(), who, text: "", interim: "", open: true, t: Date.now() };
  state.lines.push(line);
  return line;
}

function closeLine(who, _switching) {
  const line = state.lines.findLast((l) => l.who === who && l.open);
  if (!line) return;
  if (line.interim) {
    line.text = `${line.text} ${line.interim}`.trim();
    line.interim = "";
  }
  line.open = false;
  if (!line.text) state.lines.splice(state.lines.indexOf(line), 1);
  renderTranscript();
  if (who === "them") pushPhone({ them: line.text });
  if (who === "them" && line.text.split(/\s+/).length >= 3) scheduleAutoCoach();
  if (who === "me" && state.practice) schedulePracticeReply();
}

// ------------------------------------------------------------- practice --
// Claude plays a customer: its lines are spoken aloud and added as "Them",
// you answer by voice, and the normal coaching runs on top.

const SCENARIOS = {
  price: "A potential customer who already has a cheaper quote from someone else and keeps steering back to price. Wants to know why they should pay more. Will ask what's included and whether there are hidden fees.",
  busy: "A busy decision maker squeezed between meetings. Gives short answers, interrupts long explanations, and wants the bottom line: what it costs, how long it takes, what they need to do.",
  skeptic: "A skeptical person who was burned by a similar business or salesperson before. Asks for proof, references and guarantees, and wants everything in writing.",
  think: "A friendly, chatty person who likes the idea but avoids committing. Says they need to think about it or talk to their partner. Needs help finding a small next step.",
  angry: "An upset customer calling about something that went wrong. Interrupts, wants to be heard first, and wants to know exactly how and when it will be fixed.",
};

function schedulePracticeReply() {
  clearTimeout(state.practiceTimer);
  state.practiceTimer = setTimeout(practiceTurn, 1500);
}

async function practiceTurn() {
  if (!state.practice || !state.live || state.customerBusy) return;
  state.customerBusy = true;
  try {
    const scenario = SCENARIOS[$("practice-scenario").value] || SCENARIOS.price;
    let text = await streamFromServer(
      { mode: "customer", scenario, prep: getPrep(), transcript: transcriptForApi() },
      () => {},
      "customerCtrl"
    );
    const ended = /\[END\]/.test(text);
    text = text.replace(/\[END\]/g, "").trim();
    if (!text) return;
    await speak(text);
    addManualLine("them", text);
    if (ended) {
      setCoachState("Practice call finished. Press End call, then Recap for feedback.");
      state.practice = false;
    }
  } catch (err) {
    if (err.name !== "AbortError") toast(err.message, 8000);
  } finally {
    state.customerBusy = false;
  }
}

// Reads the customer's line aloud. While it plays, your mic's transcript is
// ignored so the speakers aren't mistaken for you.
function speak(text) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices().filter((v) => v.lang?.startsWith("en"));
    u.voice = voices.find((v) => /natural|online/i.test(v.name)) || voices[0] || null;
    u.rate = 1.02;
    state.speaking = true;
    const done = () => {
      setTimeout(() => (state.speaking = false), 400);
      resolve();
    };
    u.onend = done;
    u.onerror = done;
    setTimeout(done, 3000 + text.split(/\s+/).length * 450); // in case the browser never reports the end
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

function handleDeepgram(who, msg) {
  if (state.speaking && who === "me" && msg.type === "Results") return;
  if (state.practice && who === "me" && msg.type === "Results" && msg.channel?.alternatives?.[0]?.transcript) clearTimeout(state.practiceTimer);
  if (msg.type === "Helping HandsError") {
    toast(msg.message, 10000);
    setPill(who !== "them" ? "pill-me" : "pill-them", "bad");
    return;
  }
  if (who === "room") return handleRoom(msg);
  if (msg.type === "UtteranceEnd") {
    closeLine(who);
    return;
  }
  if (msg.type !== "Results") return;
  const text = msg.channel?.alternatives?.[0]?.transcript || "";
  if (!text && !msg.speech_final) return;

  if (who === "them" && text) cancelAutoCoach(); // they're still talking
  if (who === "them" && msg.is_final) {
    const spk = dominantSpeaker(msg.channel?.alternatives?.[0]?.words);
    if (spk != null) {
      if (!state.themVoices.includes(spk)) state.themVoices.push(spk);
      const open = state.lines.findLast((l) => l.open && l.who === "them");
      if (open && open.spk != null && open.spk !== spk && open.text) closeLine("them", true);
      openLine("them").spk = spk;
    }
  }
  const line = openLine(who);
  line.updated = Date.now();
  if (msg.is_final) {
    line.text = `${line.text} ${text}`.trim();
    line.interim = "";
  } else {
    line.interim = text;
  }
  renderTranscript();
  if (msg.speech_final) closeLine(who);
}

function dominantSpeaker(words) {
  if (!words?.length || words[0].speaker == null) return null;
  const n = {};
  for (const w of words) n[w.speaker] = (n[w.speaker] || 0) + 1;
  return Number(Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]);
}

// With more than one voice on their side (a board call), number them.
function themLabel(l) {
  if (l.who !== "them" || state.room || state.themVoices.length < 2 || l.spk == null) return "";
  return `Them ${state.themVoices.indexOf(l.spk) + 1}`;
}

// Speakerphone mode: one mic hears both people. Deepgram labels each word with
// a voice number; voice state.meSpeaker is you, any other voice is them.
function roomWho(spk) {
  return spk === state.meSpeaker ? "me" : "them";
}

function handleRoom(msg) {
  if (msg.type === "UtteranceEnd") {
    closeLine("me");
    closeLine("them");
    return;
  }
  if (msg.type !== "Results") return;
  const alt = msg.channel?.alternatives?.[0];
  if (!alt) return;
  if (!msg.is_final) {
    if (!alt.transcript) return;
    const spk = alt.words?.at(-1)?.speaker ?? 0;
    const line = openLine(roomWho(spk));
    line.spk = spk;
    line.updated = Date.now();
    line.interim = alt.transcript;
    if (line.who === "them") cancelAutoCoach();
    renderTranscript();
    return;
  }
  // Group final words into runs by voice.
  for (const l of state.lines) if (l.open) l.interim = "";
  let run = null;
  const flush = () => {
    if (!run) return;
    const who = roomWho(run.spk);
    closeLine(who === "me" ? "them" : "me", true); // the other person stopped
    const line = openLine(who);
    line.spk = run.spk;
    line.updated = Date.now();
    line.text = `${line.text} ${run.words.join(" ")}`.trim();
  };
  for (const w of alt.words || []) {
    const spk = w.speaker ?? 0;
    if (!run || run.spk !== spk) {
      flush();
      run = { spk, words: [] };
    }
    run.words.push(w.punctuated_word || w.word);
  }
  flush();
  renderTranscript();
  if (msg.speech_final) {
    closeLine("me");
    closeLine("them");
  }
}

function swapSpeakers() {
  state.meSpeaker = state.meSpeaker === 0 ? 1 : 0;
  for (const l of state.lines) if (l.spk != null) l.who = roomWho(l.spk);
  renderTranscript();
  toast("Swapped. Lines marked You and Them are flipped.", 2500);
}

function addManualLine(who, text) {
  closeLine(who);
  state.lines.push({ id: crypto.randomUUID(), who, text, interim: "", open: false, t: Date.now() });
  renderTranscript();
  if (who === "them") {
    pushPhone({ them: text });
    scheduleAutoCoach(true);
  }
}

function renderTranscript() {
  const box = $("transcript");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  box.innerHTML = state.lines
    .map((l) => {
      const label = l.who === "me" ? "You" : themLabel(l) || "Them";
      const interim = l.interim ? ` <span class="interim">${esc(l.interim)}</span>` : "";
      return `<div class="line ${l.who}"><span class="who">${label}</span><span class="text">${esc(l.text)}${interim}</span></div>`;
    })
    .join("");
  if (atBottom) box.scrollTop = box.scrollHeight;
}

function transcriptForApi() {
  return state.lines
    .map((l) => ({ who: l.who, label: themLabel(l).replace("Them ", "person ") || undefined, text: `${l.text} ${l.interim}`.trim() }))
    .filter((l) => l.text);
}

function transcriptAsText() {
  return state.lines
    .filter((l) => l.text)
    .map((l) => `[${new Date(l.t).toLocaleTimeString()}] ${l.who === "me" ? "Me" : themLabel(l) || "Them"}: ${l.text}`)
    .join("\n");
}

// -------------------------------------------------------------- coaching --

function scheduleAutoCoach(immediate = false) {
  if (!$("auto-coach").checked) return;
  cancelAutoCoach();
  state.heardAt = performance.now(); // when their turn was heard as finished
  state.coachTimer = setTimeout(() => requestCoach("auto"), immediate ? 0 : 500);
}

function cancelAutoCoach() {
  clearTimeout(state.coachTimer);
  state.coachTimer = null;
}

async function streamFromServer(body, onText, slot = "coachCtrl") {
  state[slot]?.abort();
  const ctrl = new AbortController();
  state[slot] = ctrl;
  const text = await coach(body, onText, ctrl.signal);
  if (state[slot] === ctrl) state[slot] = null;
  return text;
}

async function requestCoach(mode, question) {
  cancelAutoCoach();
  if (mode !== "ask" && transcriptForApi().length === 0) {
    setCoachState("Waiting for the conversation to start");
    return;
  }
  const quiet = mode === "auto" && $("quiet").checked;
  setCoachState(mode === "auto" ? "Thinking about your reply..." : "Thinking...", "busy");
  const body = { mode, question, quiet, prep: getPrep(), transcript: transcriptForApi() };
  // Speed readout: from the end of their turn (or your tap) to Claude's first words.
  const t0 = mode === "auto" && state.heardAt ? state.heardAt : performance.now();
  let firstAt = 0;
  // In quiet mode Claude answers PASS when nothing needs saying; the last
  // suggestion then stays on screen instead of being replaced.
  const isPass = (t) => "PASS".startsWith(t.trim().toUpperCase()) || t.trim().toUpperCase() === "PASS";
  let archived = false;
  try {
    const text = await streamFromServer(body, (t) => {
      if (quiet && isPass(t)) return;
      if (!firstAt) firstAt = performance.now();
      if (!archived) {
        archiveCoach();
        archived = true;
      }
      renderCoach(t, question);
    });
    if (quiet && isPass(text)) {
      setCoachState("Listening");
      return;
    }
    state.lastCoachText = text;
    const secs = (ms) => (ms / 1000).toFixed(1);
    const speed = "";
    setCoachState(`${mode === "ask" ? "Answer" : "Suggestion"}${speed}`, "ok");
    if (firstAt) (state.speeds ||= []).push(firstAt - t0);
  } catch (err) {
    if (err.name === "AbortError") return;
    setCoachState("Error", "bad");
    toast(err.message, 10000);
  }
}

function setCoachState(text, kind = "") {
  pushPhone({ state: text, kind });
  for (const doc of docs()) {
    const el = doc.getElementById("coach-state");
    if (el) {
      el.textContent = text;
      el.className = `coach-state ${kind}`;
    }
  }
}



// The shareable edition has no phone view; kept as a no-op hook.
function pushPhone() {}

function renderCoach(text, question) {
  pushPhone({ text, question: question || "" });
  for (const doc of docs()) {
    const body = doc.getElementById("coach-body");
    if (body) body.innerHTML = coachHtml(text, question);
  }
}

function archiveCoach() {
  if (!state.lastCoachText) return;
  const item = document.createElement("div");
  item.className = "history-item";
  item.innerHTML = coachHtml(state.lastCoachText);
  $("history").prepend(item);
  while ($("history").children.length > 12) $("history").lastChild.remove();
  state.lastCoachText = "";
}

// ----------------------------------------------------------- call control --

async function startCall() {
  if (!$("consent").checked) {
    toast("Please confirm the consent box first. Transcribing a call without permission is illegal in some places.");
    $("consent").focus();
    return;
  }
  saveAudioSettings();
  const k = hasKeys();
  if (!k.claude || !k.deepgram) {
    toast("Add your Anthropic and Deepgram keys first. Opening Settings.", 5000);
    $("settings-dialog").showModal();
    return;
  }
  $("btn-start").disabled = true;
  if (state.lines.length) resetCall(); // the last call is already saved under Past calls
  try {
    const mic = await getMicStream();
    let them = null;
    try {
      them = await getThemStream();
    } catch (err) {
      mic.getTracks().forEach((t) => t.stop());
      throw err;
    }
    await listDevices(); // labels are visible once permission is granted

    state.room = $("them-source").value === "room";
    state.themVoices = [];
    state.practice = $("them-source").value === "practice";
    $("btn-swap").hidden = !state.room;
    state.sources = [new LiveSource(state.room ? "room" : "me", mic, () => setPill("pill-me", "bad", "Mic stopped"))];
    setPill("pill-me", "ok", "Mic on");
    if (state.practice) {
      setPill("pill-them", "ok", "Practice customer");
      setTimeout(practiceTurn, 1500); // the customer opens the call
    } else if (state.room) {
      setPill("pill-them", "ok", "Speakerphone");
    } else if (them) {
      state.sources.push(new LiveSource("them", them, () => setPill("pill-them", "bad", "Call audio stopped")));
      setPill("pill-them", "ok", "Call audio on");
    } else {
      setPill("pill-them", "", "Typing their side");
    }

    state.live = true;
  state.speeds = [];
    state.startedAt = Date.now();
    state.timerHandle = setInterval(tick, 1000);
    setLocked(true, $("pill-them").textContent);
    $("btn-stop").hidden = false;
    setStage("live");
    setCoachState("Listening");
    renderCoach("Listening. Suggestions appear here when they finish talking, or press Help me now.");
  } catch (err) {
    const msg = err.name === "NotAllowedError" ? "Permission was denied. Allow the microphone and screen share, then try again." : err.message;
    toast(msg, 10000);
  } finally {
    $("btn-start").disabled = false;
  }
}

function stopCall() {
  state.live = false;
  state.practice = false;
  clearTimeout(state.practiceTimer);
  state.customerCtrl?.abort();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  cancelAutoCoach();
  state.sources.forEach((s) => s.stop());
  state.sources = [];
  state.lines.forEach((l) => l.open && closeLine(l.who));
  clearInterval(state.timerHandle);
  setPill("pill-me", "", "Mic off");
  setPill("pill-them", "", "Call audio off");
  setLocked(false);
  afterCall();
  $("btn-stop").hidden = true;
  setCoachState("Call ended");
  const mins = Math.max(1, Math.round((Date.now() - state.startedAt) / 60000));
  const { me, them, mePct } = talkStats();
  $("after-sub").textContent = me + them ? `${mins} min · you talked ${mePct}% of the time` : `${mins} min · nothing was transcribed`;
  setStage(state.lines.some((l) => l.text) ? "ended" : "idle");
  saveCall();
}

// Which screen the app is on: setting up, on a call, or after a call. Phones
// show one stage at a time; computers show everything side by side.
function setStage(name) {
  document.body.classList.remove("idle", "live", "ended");
  document.body.classList.add(name);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetCall() {
  state.lines = [];
  state.themVoices = [];
  state.lastCoachText = "";
  renderTranscript();
  $("history").innerHTML = "";
  $("timer").textContent = "00:00";
  for (const doc of docs()) {
    const t = doc.getElementById("talk");
    if (t) t.hidden = true;
    const n = doc.getElementById("nudge");
    if (n) n.hidden = true;
  }
  $("coach-body").innerHTML = state.emptyCoach || "";
  setCoachState("Ready");
}

function newCall() {
  resetCall();
  setStage("idle");
}

// ------------------------------------------------------------ past calls --
const CALLS_KEY = "helpinghand.calls.v1";

function readCalls() {
  try {
    return JSON.parse(localStorage.getItem(CALLS_KEY) || "[]");
  } catch {
    return [];
  }
}

function writeCalls(calls) {
  for (;;) {
    try {
      localStorage.setItem(CALLS_KEY, JSON.stringify(calls));
      return;
    } catch {
      if (!calls.length) return;
      calls.pop(); // storage full: drop the oldest
    }
  }
}

function saveCall() {
  const lines = state.lines.filter((l) => l.text).map(({ who, text, t }) => ({ who, text, t }));
  if (!lines.length) return;
  state.callId = crypto.randomUUID();
  const calls = readCalls();
  calls.unshift({
    id: state.callId,
    at: state.startedAt,
    secs: Math.round((Date.now() - state.startedAt) / 1000),
    profile: [selectedPlaybook()?.name, getPrep().notes.match(/Talking to: (.*)/)?.[1]].filter(Boolean).join(" · "),
    goal: selectedPlaybook()?.goal || "",
    talk: talkStats().mePct,
    phone: callerPhone(),
    playbook: selectedPlaybook()?.name || "",
    lines,
    recap: "",
  });
  writeCalls(calls.slice(0, 40));
}

function attachToCall(fields) {
  const calls = readCalls();
  const c = calls.find((x) => x.id === state.callId);
  if (c) {
    Object.assign(c, fields);
    writeCalls(calls);
  }
}

function attachRecap(text) {
  const calls = readCalls();
  const c = calls.find((x) => x.id === state.callId);
  if (c) {
    c.recap = text;
    writeCalls(calls);
  }
}

function showPastCalls() {
  const calls = readCalls();
  $("calls-body").innerHTML = calls.length
    ? calls
        .map((c) => {
          const first = c.lines.find((l) => l.who === "them")?.text || c.lines[0]?.text || "";
          return `<button class="call-row" data-id="${c.id}">
            <b>${esc(new Date(c.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }))}</b>
            <span>${esc(c.profile || "")} · ${Math.round(c.secs / 60)} min · you talked ${c.talk}%${c.recap ? " · recap" : ""}</span>
            <span class="hint">${esc(first.slice(0, 120))}</span></button>`;
        })
        .join("")
    : `<p class="hint">Calls you end are saved here, in this browser only.</p>`;
  $("calls-dialog").showModal();
}

function openPastCall(id) {
  const c = readCalls().find((x) => x.id === id);
  if (!c) return;
  const transcript = c.lines.map((l) => `${l.who === "me" ? "Me" : "Them"}: ${l.text}`).join("\n");
  $("calls-body").innerHTML =
    `<div class="row-end" style="justify-content:space-between"><button class="ghost small" id="calls-back">Back</button>
      <span><button class="ghost small" id="calls-dl">Download transcript</button>
      <button class="ghost small danger-text" id="calls-del">Delete</button></span></div>` +
    (c.recap ? markdown(c.recap) : `<p class="hint">No recap was written for this call.</p>`) +
    `<h3>Transcript</h3><pre class="pre">${esc(transcript)}</pre>`;
  $("calls-back").onclick = showPastCalls;
  $("calls-dl").onclick = () => download(`helping-hands-call-${new Date(c.at).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.txt`, transcript);
  $("calls-del").onclick = () => {
    writeCalls(readCalls().filter((x) => x.id !== id));
    showPastCalls();
  };
}

function talkStats() {
  let me = 0;
  let them = 0;
  for (const l of state.lines) {
    const n = `${l.text} ${l.interim}`.trim().split(/\s+/).filter(Boolean).length;
    if (l.who === "me") me += n;
    else them += n;
  }
  return { me, them, mePct: me + them ? Math.round((100 * me) / (me + them)) : 0 };
}

// How long you've been talking since they last spoke (for the monologue nudge).
function myStreakSeconds() {
  let start = null;
  for (let i = state.lines.length - 1; i >= 0; i--) {
    const l = state.lines[i];
    if (l.who !== "me") break;
    start = l.t;
  }
  const last = state.lines.at(-1);
  if (!start || last?.who !== "me" || Date.now() - (last.updated || last.t) > 6000) return 0;
  return (Date.now() - start) / 1000;
}

function tick() {
  const s = Math.floor((Date.now() - state.startedAt) / 1000);
  $("timer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  const { me, them, mePct } = talkStats();
  if (me + them > 20) {
    for (const doc of docs()) {
      const el = doc.getElementById("talk");
      if (!el) continue;
      el.hidden = false;
      el.textContent = `You talk ${mePct}%`;
      el.className = `talk ${mePct > 65 ? "high" : ""}`;
    }
  }
  const streak = myStreakSeconds();
  const nudge = streak > 75 ? "You've been talking for over a minute. Pause and ask them a question." : "";
  for (const doc of docs()) {
    const el = doc.getElementById("nudge");
    if (el) {
      el.hidden = !nudge;
      el.textContent = nudge;
    }
  }
}

async function showRecap() {
  const dlg = $("recap-dialog");
  $("recap-body").innerHTML = `<p class="hint">Writing your recap...</p>`;
  dlg.showModal();
  try {
    const text = await streamFromServer(
      { mode: "recap", prep: getPrep(), transcript: transcriptForApi() },
      (t) => ($("recap-body").innerHTML = markdown(t))
    );
    $("recap-body").dataset.raw = text;
    attachRecap(text);
  } catch (err) {
    if (err.name !== "AbortError") $("recap-body").innerHTML = `<p class="bad">${esc(err.message)}</p>`;
  }
}

// ------------------------------------------------------- follow-up text --

function countFollowup() {
  const n = $("fu-text").value.length;
  $("fu-count").textContent = `${n} characters${n > 160 ? ` (${Math.ceil(n / 153)} text segments)` : ""}`;
}

async function openFollowup() {
  const phone = callerPhone();
  $("fu-to").value = phone ? `(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}` : "";
  $("fu-text").value = "";
  $("fu-count").textContent = "Drafting...";
  $("followup-dialog").showModal();
  try {
    const text = await streamFromServer(
      { mode: "followup", prep: getPrep(), transcript: transcriptForApi() },
      (t) => ($("fu-text").value = t),
      "followCtrl"
    );
    $("fu-text").value = text.trim();
    countFollowup();
  } catch (err) {
    if (err.name !== "AbortError") $("fu-count").textContent = err.message;
  }
}

// Opens the phone's own Messages app with the text filled in. Nothing is sent
// until the user presses Send there.
function sendFollowup(e) {
  e.preventDefault();
  const to = $("fu-to").value.replace(/[^\d+]/g, "");
  const body = encodeURIComponent($("fu-text").value);
  const sep = /iPhone|iPad|Mac/i.test(navigator.userAgent) ? "&" : "?";
  location.href = `sms:${to}${sep}body=${body}`;
}

// --------------------------------------------------------------- wrap up --
// After a call: Claude fills in what happened (outcome, appointment date,
// address), you check it, then add it to your calendar and save it.

const WRAP_FIELDS = { outcome: "wu-outcome", customerName: "wu-name", phone: "wu-phone", company: "wu-company", email: "wu-email", address: "wu-address", services: "wu-services", visitDate: "wu-date", visitTime: "wu-time", visitMinutes: "wu-minutes", summary: "wu-summary", nextStep: "wu-next" };

function readWrap() {
  const w = Object.fromEntries(Object.entries(WRAP_FIELDS).map(([k, id]) => [k, $(id).value.trim()]));
  w.visitMinutes = Number(w.visitMinutes) || 30;
  return w;
}

function fillWrap(w) {
  for (const [k, id] of Object.entries(WRAP_FIELDS)) if (w[k] != null && w[k] !== "") $(id).value = w[k];
  syncWrapButtons();
}

function syncWrapButtons() {
  const hasDate = Boolean($("wu-date").value);
  $("wu-cal").disabled = !hasDate;
  $("wu-ics").disabled = !hasDate;
}

async function openWrapUp() {
  const b = briefInfo();
  for (const id of Object.values(WRAP_FIELDS)) $(id).value = "";
  $("wu-minutes").value = 30;
  const call = readCalls().find((x) => x.id === state.callId);
  fillWrap({ customerName: b.contact, company: b.property, phone: b.phone ? `(${b.phone.slice(0, 3)}) ${b.phone.slice(3, 6)}-${b.phone.slice(6)}` : "", ...(call?.wrap || {}) });
  $("wrap-dialog").showModal();
  if (call?.wrap) {
    $("wrap-status").textContent = "Saved earlier. Check it, then add it to your calendar or send it.";
    return;
  }
  $("wrap-status").textContent = "Claude is reading the call...";
  try {
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const weekday = now.toLocaleDateString("en-US", { weekday: "long" });
    const o = await structured({
      system: `${OUTCOME_RULES}\n\n<prep>\n${prepBlock(getPrep())}\n</prep>`,
      user: `Today is ${weekday}, ${today}.\n\n<transcript>\n${formatTranscript(transcriptForApi()) || "(empty)"}\n</transcript>`,
      schema: OUTCOME_SCHEMA,
      maxTokens: 6000,
    });
    // What you typed in setup wins over what Claude heard.
    fillWrap({ ...o, customerName: b.contact || o.customerName, company: b.property || o.company });
    $("wrap-status").textContent = o.won ? "Looks like a win. Check the details below." : "Check the details below and fix anything Claude got wrong.";
    attachToCall({ outcome: o.outcome, won: o.won });
  } catch (err) {
    $("wrap-status").textContent = `Couldn't fill it in automatically: ${err.message}. You can type it in.`;
  }
}

const pad = (n) => String(n).padStart(2, "0");

// Calendar times: local wall-clock time on this device, sent with ctz so Google places them right.
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
function visitRange(w) {
  if (!w.visitDate) return null;
  const [y, m, d] = w.visitDate.split("-").map(Number);
  if (!w.visitTime) {
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return { allDay: true, start: `${y}${pad(m)}${pad(d)}`, end: `${next.getUTCFullYear()}${pad(next.getUTCMonth() + 1)}${pad(next.getUTCDate())}` };
  }
  const [hh, mm] = w.visitTime.split(":").map(Number);
  const startMin = hh * 60 + mm;
  const endMin = startMin + (w.visitMinutes || 30);
  const end = new Date(Date.UTC(y, m - 1, d, 0, endMin));
  return {
    allDay: false,
    start: `${y}${pad(m)}${pad(d)}T${pad(hh)}${pad(mm)}00`,
    end: `${end.getUTCFullYear()}${pad(end.getUTCMonth() + 1)}${pad(end.getUTCDate())}T${pad(end.getUTCHours())}${pad(end.getUTCMinutes())}00`,
  };
}

function eventText(w) {
  const who = [w.customerName, w.company].filter(Boolean).join(", ") || "call follow-up";
  const title = `Appointment: ${who}`;
  const details = [w.phone && `Phone: ${w.phone}`, w.email && `Email: ${w.email}`, w.services && `About: ${w.services}`, w.summary, w.nextStep && `Next step: ${w.nextStep}`, "Booked on a call with Helping Hands."]
    .filter(Boolean)
    .join("\n");
  return { title, details };
}

function calendarUrl(w) {
  const r = visitRange(w);
  if (!r) return "";
  const { title, details } = eventText(w);
  const q = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${r.start}/${r.end}`, details, location: w.address || "", ctz: TZ });
  return `https://calendar.google.com/calendar/render?${q}`;
}

function icsFile(w) {
  const r = visitRange(w);
  if (!r) return "";
  const { title, details } = eventText(w);
  const escI = (s) => String(s).replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const when = r.allDay ? [`DTSTART;VALUE=DATE:${r.start}`, `DTEND;VALUE=DATE:${r.end}`] : [`DTSTART;TZID=${TZ}:${r.start}`, `DTEND;TZID=${TZ}:${r.end}`];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Helping Hands//Call coach//EN", "BEGIN:VEVENT", `UID:${crypto.randomUUID()}@helping-hand`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${escI(title)}`, `LOCATION:${escI(w.address || "")}`, `DESCRIPTION:${escI(details)}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
}

function saveWrap(e) {
  e.preventDefault();
  const w = readWrap();
  attachToCall({ wrap: w, outcome: w.outcome });
  $("wrap-status").textContent = "Saved with this call under Past calls.";
  toast("Saved with this call.", 2500);
}

function wrapNotes() {
  const w = readWrap();
  const label = $("wu-outcome").selectedOptions[0]?.textContent || w.outcome;
  return [
    `Outcome: ${label}`,
    w.customerName && `Name: ${w.customerName}`,
    w.phone && `Phone: ${w.phone}`,
    w.company && `Company: ${w.company}`,
    w.email && `Email: ${w.email}`,
    w.address && `Address: ${w.address}`,
    w.services && `About: ${w.services}`,
    w.visitDate && `Appointment: ${w.visitDate}${w.visitTime ? ` ${w.visitTime}` : ""}`,
    w.summary && `Notes: ${w.summary}`,
    w.nextStep && `Next step: ${w.nextStep}`,
  ].filter(Boolean).join("\n");
}

// ---------------------------------------------------------- weekly report --
const REPORTS_KEY = "helpinghand.reports.v1";
const WEEKLY_SNOOZE = "helpinghand.weeklySnooze";
const WEEK = 7 * 864e5;

function lastReportAt() {
  try {
    return JSON.parse(localStorage.getItem(REPORTS_KEY) || "[]")[0]?.at || 0;
  } catch {
    return 0;
  }
}

// Offer the report once a week when there were calls since the last one.
function checkWeekly() {
  const since = Math.max(lastReportAt(), Date.now() - WEEK);
  const fresh = readCalls().filter((c) => c.at > since).length;
  const snoozed = Date.now() - Number(localStorage.getItem(WEEKLY_SNOOZE) || 0) < 864e5;
  $("weekly-banner").hidden = !(fresh >= 2 && Date.now() - lastReportAt() > WEEK - 864e5 && !snoozed);
}

function callsForReport() {
  const all = readCalls();
  let calls = all.filter((c) => c.at > Date.now() - WEEK);
  if (calls.length < 3) calls = all.slice(0, 15);
  return calls
    .map((c) => {
      const body = c.recap ? `Recap:\n${c.recap.slice(0, 2500)}` : `Transcript excerpt:\n${c.lines.map((l) => `${l.who === "me" ? "ME" : "THEM"}: ${l.text}`).join("\n").slice(0, 3000)}`;
      return `### ${new Date(c.at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
Playbook: ${c.playbook || c.profile || "unknown"} · ${Math.round(c.secs / 60)} min · user talked ${c.talk}% · outcome: ${c.outcome || "not recorded"}
${body}`;
    })
    .join("\n\n");
}

async function weeklyReport() {
  const calls = callsForReport();
  if (!calls) {
    $("calls-body").innerHTML = `<p class="hint">No calls saved yet. The report needs at least one finished call.</p>`;
    return;
  }
  $("calls-body").innerHTML = `<p class="hint">Writing your weekly report...</p>`;
  try {
    const text = await streamFromServer({ mode: "trends", calls }, (t) => ($("calls-body").innerHTML = markdown(t)), "reportCtrl");
    const reports = JSON.parse(localStorage.getItem(REPORTS_KEY) || "[]");
    reports.unshift({ at: Date.now(), text });
    localStorage.setItem(REPORTS_KEY, JSON.stringify(reports.slice(0, 12)));
    $("calls-body").innerHTML =
      `<div class="row-end"><button class="ghost small" id="report-copy">Copy</button><button class="ghost small" id="report-back">Back to calls</button></div>` + markdown(text);
    $("report-copy").onclick = () => navigator.clipboard.writeText(text).then(() => toast("Report copied.", 2000));
    $("report-back").onclick = showPastCalls;
    $("weekly-banner").hidden = true;
  } catch (err) {
    if (err.name !== "AbortError") $("calls-body").innerHTML = `<p class="bad">${esc(err.message)}</p>`;
  }
}

// --------------------------------------------------------- floating card --

function docs() {
  return state.pipWindow ? [document, state.pipWindow.document] : [document];
}

async function popOut() {
  if (!("documentPictureInPicture" in window)) {
    toast("Pop out needs Chrome or Edge version 116 or newer.");
    return;
  }
  if (state.pipWindow) {
    state.pipWindow.close();
    return;
  }
  const coach = $("coach");
  const home = coach.parentElement;
  const pip = await documentPictureInPicture.requestWindow({ width: 400, height: 460 });
  state.pipWindow = pip;
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const l = pip.document.createElement("link");
    l.rel = "stylesheet";
    l.href = link.href;
    pip.document.head.appendChild(l);
  }
  pip.document.title = "Helping Hands";
  pip.document.body.classList.add("pip");
  pip.document.body.appendChild(coach);
  $("btn-pop").textContent = "Dock";
  pip.document.addEventListener("keydown", onKey);
  pip.addEventListener("pagehide", () => {
    home.prepend(coach);
    state.pipWindow = null;
    coach.querySelector("#btn-pop").textContent = "Pop out";
  });
}

// ----------------------------------------------------------------- utils --



function markdown(md) {
  const out = [];
  let list = false;
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (!bullet && list) { out.push("</ul>"); list = false; }
    if (bullet) {
      if (!list) { out.push("<ul>"); list = true; }
      out.push(`<li>${inline(bullet[1])}</li>`);
    } else if (/^#{1,3}\s/.test(line)) {
      out.push(`<h3>${inline(line.replace(/^#+\s*/, ""))}</h3>`);
    } else if (line.trim()) {
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  if (list) out.push("</ul>");
  return out.join("");
}

function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function onKey(e) {
  if (e.altKey && (e.key === "h" || e.key === "H")) {
    e.preventDefault();
    requestCoach("help");
  }
}

// ---------------------------------------------------------------- wiring --

function wire() {
  initSetup({ toast });
  loadAudioSettings();
  checkStatus(true);
  listDevices();
  navigator.mediaDevices?.addEventListener?.("devicechange", listDevices);

  $("auto-coach").addEventListener("change", saveAudioSettings);
  $("quiet").addEventListener("change", saveAudioSettings);
  $("btn-calls").addEventListener("click", showPastCalls);
  $("btn-calls-close").addEventListener("click", () => $("calls-dialog").close());
  $("calls-body").addEventListener("click", (e) => {
    const row = e.target.closest(".call-row");
    if (row) openPastCall(row.dataset.id);
  });
  const syncSource = () => {
    $("them-device-row").hidden = $("them-source").value !== "device";
    $("practice-row").hidden = $("them-source").value !== "practice";
    saveAudioSettings();
  };
  $("them-source").addEventListener("change", syncSource);
  syncSource();

  $("btn-start").addEventListener("click", startCall);
  $("btn-stop").addEventListener("click", stopCall);
  $("btn-recap").addEventListener("click", showRecap);
  $("btn-newcall").addEventListener("click", newCall);
  $("btn-followup-after").addEventListener("click", openFollowup);
  state.emptyCoach = $("coach-body").innerHTML;
  setStage("idle");
  // Phone menu
  const closeMenu = () => {
    document.body.classList.remove("menu-open");
    $("btn-menu").setAttribute("aria-expanded", "false");
  };
  $("btn-menu").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = document.body.classList.toggle("menu-open");
    $("btn-menu").setAttribute("aria-expanded", String(open));
  });
  $("menu").addEventListener("click", closeMenu);
  document.addEventListener("click", (e) => !e.target.closest("#menu") && closeMenu());
  // These live inside the floating card, so they work after Pop out too.
  $("btn-help").addEventListener("click", () => requestCoach("help"));
  $("btn-pop").addEventListener("click", popOut);
  $("ask-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("ask-input").value.trim();
    if (!q) return;
    $("ask-input").value = "";
    requestCoach("ask", q);
  });

  $("manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("manual-input").value.trim();
    if (!text) return;
    $("manual-input").value = "";
    addManualLine($("manual-who").value, text);
  });
  $("btn-swap").addEventListener("click", swapSpeakers);
  $("btn-download").addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    download(`helping-hands-transcript-${stamp}.txt`, transcriptAsText() || "(empty)");
  });
  $("btn-recap-close").addEventListener("click", () => {
    state.coachCtrl?.abort();
    $("recap-dialog").close();
  });
  $("btn-recap-copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("recap-body").dataset.raw || $("recap-body").innerText);
    toast("Recap copied.", 2500);
  });

  $("btn-followup").addEventListener("click", openFollowup);
  $("btn-wrap").addEventListener("click", openWrapUp);
  $("wu-close").addEventListener("click", () => $("wrap-dialog").close());
  $("wu-cal").addEventListener("click", () => {
    const url = calendarUrl(readWrap());
    if (url) window.open(url, "_blank", "noopener");
  });
  $("wu-ics").addEventListener("click", () => {
    const ics = icsFile(readWrap());
    if (ics) download("appointment.ics", ics, "text/calendar");
  });
  for (const id of ["wu-date", "wu-outcome"]) $(id).addEventListener("change", syncWrapButtons);
  $("wrap-form").addEventListener("submit", saveWrap);
  $("wu-copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(wrapNotes());
    toast("Notes copied.", 2000);
  });
  $("btn-weekly").addEventListener("click", () => weeklyReport());
  $("btn-weekly-banner").addEventListener("click", () => {
    $("weekly-banner").hidden = true;
    $("calls-dialog").showModal();
    weeklyReport();
  });
  $("btn-weekly-dismiss").addEventListener("click", () => {
    $("weekly-banner").hidden = true;
    localStorage.setItem(WEEKLY_SNOOZE, String(Date.now()));
  });
  checkWeekly();
  $("fu-close").addEventListener("click", () => {
    state.followCtrl?.abort();
    $("followup-dialog").close();
  });
  $("fu-text").addEventListener("input", countFollowup);
  $("fu-copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("fu-text").value);
    toast("Copied.", 2000);
  });
  $("followup-form").addEventListener("submit", sendFollowup);

  wireSettings();
  initWizard({ toast, onDone: () => { checkStatus(); initSetup({ toast, again: true }); } });
  wireInstall();
  $("btn-guide").addEventListener("click", () => window.open("./guide.html", "_blank", "noopener"));

  document.addEventListener("keydown", onKey);
  window.addEventListener("beforeunload", (e) => {
    if (state.live) e.preventDefault();
  });
}


// --------------------------------------------------------------- settings --

const DATA_KEYS = ["hh-open.playbooks.v1", CALLS_KEY, REPORTS_KEY];

function fillSettings() {
  const k = getKeys();
  $("key-model").innerHTML = MODELS.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");
  $("key-model").value = k.model || DEFAULT_MODEL;
  const biz = businessProfile();
  $("biz-about").value = biz.about;
  $("biz-answers").value = biz.answers;
  $("biz-keyterms").value = biz.keyterms;
  checkStatus();
}

function saveBusiness() {
  saveSetting("business", { about: $("biz-about").value, answers: $("biz-answers").value, keyterms: $("biz-keyterms").value });
}

function exportData(playbooksOnly) {
  const stamp = new Date().toISOString().slice(0, 10);
  let out;
  if (playbooksOnly) {
    const st = JSON.parse(localStorage.getItem("hh-open.playbooks.v1") || "{}");
    if (!st.mine?.length) return toast("You don't have any playbooks of your own yet. Duplicate a built-in or make a new one first.", 5000);
    out = { app: "helping-hands-open", kind: "playbooks", playbooks: st.mine };
    download(`helping-hands-playbooks-${stamp}.json`, JSON.stringify(out, null, 2), "application/json");
  } else {
    out = { app: "helping-hands-open", kind: "backup", data: Object.fromEntries(DATA_KEYS.map((k) => [k, localStorage.getItem(k)])) };
    download(`helping-hands-backup-${stamp}.json`, JSON.stringify(out, null, 2), "application/json");
  }
}

async function importData(file) {
  let obj;
  try {
    obj = JSON.parse(await file.text());
  } catch {
    return toast("That file isn't a Helping Hands backup.", 5000);
  }
  if (obj?.app !== "helping-hands-open") return toast("That file isn't a Helping Hands backup.", 5000);
  if (obj.kind === "playbooks") {
    const st = JSON.parse(localStorage.getItem("hh-open.playbooks.v1") || "null") || { mine: [], contacts: [], brief: {}, settings: {} };
    st.mine ||= [];
    let added = 0;
    for (const pb of obj.playbooks || []) {
      if (!pb?.name) continue;
      st.mine.push({ ...pb, id: `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` });
      added++;
    }
    localStorage.setItem("hh-open.playbooks.v1", JSON.stringify(st));
    initSetup({ toast, again: true });
    return toast(`Added ${added} playbook${added === 1 ? "" : "s"}.`, 4000);
  }
  if (!confirmInline("Importing a full backup replaces the playbooks, callers and past calls on this device.")) return;
  for (const [k, v] of Object.entries(obj.data || {})) if (DATA_KEYS.includes(k) && typeof v === "string") localStorage.setItem(k, v);
  location.reload();
}

// A second click within 6 seconds confirms (no browser dialogs).
function confirmInline(msg) {
  const now = Date.now();
  if (confirmInline.msg === msg && now - confirmInline.at < 6000) {
    confirmInline.msg = "";
    return true;
  }
  confirmInline.msg = msg;
  confirmInline.at = now;
  toast(`${msg} Do it again within 6 seconds to confirm.`, 6000);
  return false;
}

function wireSettings() {
  $("btn-settings").addEventListener("click", () => {
    fillSettings();
    $("settings-dialog").showModal();
  });
  $("btn-settings-close").addEventListener("click", () => $("settings-dialog").close());
  $("settings-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const patch = { model: $("key-model").value };
    const a = $("key-anthropic").value.trim();
    const d = $("key-deepgram").value.trim();
    if (a) patch.anthropic = a;
    if (d) patch.deepgram = d;
    saveKeys(patch);
    $("key-anthropic").value = "";
    $("key-deepgram").value = "";
    checkStatus();
    toast("Saved on this device.", 2500);
  });
  $("btn-forget-keys").addEventListener("click", () => {
    if (!confirmInline("This removes both keys from this device.")) return;
    forgetKeys();
    checkStatus();
    toast("Keys removed from this device.", 3000);
  });
  for (const id of ["biz-about", "biz-answers", "biz-keyterms"]) $(id).addEventListener("input", saveBusiness);
  $("btn-export").addEventListener("click", () => exportData(false));
  $("btn-export-pb").addEventListener("click", () => exportData(true));
  $("btn-import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) importData(f);
  });
  $("btn-wipe").addEventListener("click", () => {
    if (!confirmInline("This erases your keys, playbooks, callers and past calls from this device.")) return;
    for (const k of Object.keys(localStorage)) if (k.startsWith("hh-open.") || k.startsWith("helpinghand.")) localStorage.removeItem(k);
    location.reload();
  });
  $("btn-wizard").addEventListener("click", () => {
    $("settings-dialog").close();
    openWizard();
  });
}

// "Install app" button, where the browser offers one.
function wireInstall() {
  let prompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    prompt = e;
    $("btn-install").hidden = false;
  });
  $("btn-install").addEventListener("click", async () => {
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice.catch(() => {});
    prompt = null;
    $("btn-install").hidden = true;
  });
  window.addEventListener("appinstalled", () => ($("btn-install").hidden = true));
}

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

wire();
fillSettings();
// Pop out only exists in desktop Chrome and Edge.
if (!("documentPictureInPicture" in window)) $("btn-pop").hidden = true;
if (/Android|iPhone|iPad/i.test(navigator.userAgent)) for (const k of document.querySelectorAll("#btn-help kbd")) k.hidden = true;
if (!settings().wizardDone) openWizard();
