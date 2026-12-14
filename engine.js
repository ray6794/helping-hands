// The call engine: captures audio, streams it to Deepgram for the live
// transcript, asks Claude for coaching, and runs practice mode. The screens
// live in app.js; this module only touches the coach card and transcript.

import { coach, deepgramSocket } from "./direct.js";
import { esc, coachHtml } from "./coach-format.js";

export const state = {
  live: false,
  call: null, // { mode: "coach"|"notes", source, scenario, autoCoach, quiet, prep, keyterms, meDevice, themDevice }
  startedAt: 0,
  lines: [],
  sources: [],
  coachCtrl: null,
  coachTimer: null,
  lastCoachText: "",
  timerHandle: null,
  pipWindow: null,
  meSpeaker: 0,
  room: false,
  themVoices: [],
};

export const hooks = { toast: () => {}, onPracticeDone: () => {} };
const toast = (...a) => hooks.toast(...a);
const $ = (id) => document.getElementById(id) || state.pipWindow?.document.getElementById(id);

export function setPill(id, kind, text) {
  const el = $(id);
  if (!el) return;
  el.className = `pill ${kind || ""}`;
  if (text) el.textContent = text;
}

// ------------------------------------------------------- audio → Deepgram --

export class LiveSource {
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
    const ws = deepgramSocket(this.who, state.call.keyterms);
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

export async function getMicStream() {
  const deviceId = (state.call.meDevice || "");
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

export async function getThemStream() {
  const mode = state.call.source;
  if (mode === "none" || mode === "room" || mode === "practice") return null;
  if (mode === "device") {
    const deviceId = state.call.themDevice || "";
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

export function closeLine(who, _switching) {
  const line = state.lines.findLast((l) => l.who === who && l.open);
  if (!line) return;
  if (line.interim) {
    line.text = `${line.text} ${line.interim}`.trim();
    line.interim = "";
  }
  line.open = false;
  if (!line.text) state.lines.splice(state.lines.indexOf(line), 1);
  renderTranscript();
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

export async function practiceTurn() {
  if (!state.practice || !state.live || state.customerBusy) return;
  state.customerBusy = true;
  try {
    const scenario = SCENARIOS[state.call.scenario] || SCENARIOS.price;
    let text = await streamFromServer(
      { mode: "customer", scenario, prep: state.call.prep, transcript: transcriptForApi() },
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

export function swapSpeakers() {
  state.meSpeaker = state.meSpeaker === 0 ? 1 : 0;
  for (const l of state.lines) if (l.spk != null) l.who = roomWho(l.spk);
  renderTranscript();
  toast("Swapped. Lines marked You and Them are flipped.", 2500);
}

export function addManualLine(who, text) {
  closeLine(who);
  state.lines.push({ id: crypto.randomUUID(), who, text, interim: "", open: false, t: Date.now() });
  renderTranscript();
  if (who === "them") {
    scheduleAutoCoach(true);
  }
}

export function renderTranscript() {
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

export function transcriptForApi() {
  return state.lines
    .map((l) => ({ who: l.who, label: themLabel(l).replace("Them ", "person ") || undefined, text: `${l.text} ${l.interim}`.trim() }))
    .filter((l) => l.text);
}

export function transcriptAsText() {
  return state.lines
    .filter((l) => l.text)
    .map((l) => `[${new Date(l.t).toLocaleTimeString()}] ${l.who === "me" ? "Me" : themLabel(l) || "Them"}: ${l.text}`)
    .join("\n");
}

// -------------------------------------------------------------- coaching --

function scheduleAutoCoach(immediate = false) {
  if (state.call.mode === "notes" || !state.call.autoCoach) return;
  cancelAutoCoach();
  state.heardAt = performance.now(); // when their turn was heard as finished
  state.coachTimer = setTimeout(() => requestCoach("auto"), immediate ? 0 : 500);
}

export function cancelAutoCoach() {
  clearTimeout(state.coachTimer);
  state.coachTimer = null;
}

export async function streamFromServer(body, onText, slot = "coachCtrl") {
  state[slot]?.abort();
  const ctrl = new AbortController();
  state[slot] = ctrl;
  const text = await coach(body, onText, ctrl.signal);
  if (state[slot] === ctrl) state[slot] = null;
  return text;
}

export async function requestCoach(mode, question) {
  cancelAutoCoach();
  if (mode !== "ask" && transcriptForApi().length === 0) {
    setCoachState("Waiting for the conversation to start");
    return;
  }
  const quiet = mode === "auto" && state.call.quiet;
  setCoachState(mode === "auto" ? "Thinking about your reply..." : "Thinking...", "busy");
  const body = { mode, question, quiet, prep: state.call.prep, transcript: transcriptForApi() };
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
  } catch (err) {
    if (err.name === "AbortError") return;
    setCoachState("Error", "bad");
    toast(err.message, 10000);
  }
}

export function setCoachState(text, kind = "") {
  for (const doc of docs()) {
    const el = doc.getElementById("coach-state");
    if (el) {
      el.textContent = text;
      el.className = `coach-state ${kind}`;
    }
  }
}



// The shareable edition has no phone view; kept as a no-op hook.

export function renderCoach(text, question) {
  for (const doc of docs()) {
    const body = doc.getElementById("coach-body");
    if (body) body.innerHTML = coachHtml(text, question);
  }
}

export function archiveCoach() {
  if (!state.lastCoachText) return;
  const item = document.createElement("div");
  item.className = "history-item";
  item.innerHTML = coachHtml(state.lastCoachText);
  $("history").prepend(item);
  while ($("history").children.length > 12) $("history").lastChild.remove();
  state.lastCoachText = "";
}

export function talkStats() {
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

export function tick() {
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
  const nudge = streak > 75 && state.call?.mode !== "notes" ? "You've been talking for over a minute. Pause and ask them a question." : "";
  for (const doc of docs()) {
    const el = doc.getElementById("nudge");
    if (el) {
      el.hidden = !nudge;
      el.textContent = nudge;
    }
  }
}

// --------------------------------------------------------- floating card --

export function docs() {
  return state.pipWindow ? [document, state.pipWindow.document] : [document];
}

export async function popOut() {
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

// ------------------------------------------------------------ call control

// Starts capturing. Throws a friendly Error if permission is refused.
export async function startCall(call) {
  state.call = call;
  state.lines = [];
  state.themVoices = [];
  state.lastCoachText = "";
  state.meSpeaker = 0;
  renderTranscript();
  const mic = await getMicStream().catch((err) => {
    throw new Error(err.name === "NotAllowedError" ? "Helping Hands needs your microphone. Allow it in the browser (the lock icon in the address bar), then try again." : err.message);
  });
  let them = null;
  try {
    them = await getThemStream();
  } catch (err) {
    mic.getTracks().forEach((t) => t.stop());
    throw new Error(err.name === "NotAllowedError" ? "Screen sharing was cancelled, so Helping Hands can't hear the call. Try again and pick the screen or tab with the call." : err.message);
  }
  state.room = call.source === "room";
  state.practice = call.source === "practice";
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
    setPill("pill-them", "", "Type their side");
  }
  state.live = true;
  state.startedAt = Date.now();
  clearInterval(state.timerHandle);
  state.timerHandle = setInterval(tick, 1000);
  tick();
  if (call.mode === "notes") {
    setCoachState("Transcribing");
  } else {
    setCoachState("Listening");
    renderCoach("Listening. A suggestion appears when they finish talking. Tap Help me now any time.");
  }
}

// Stops capturing and returns the finished call (or null if nothing was said).
export function stopCall() {
  state.live = false;
  state.practice = false;
  clearTimeout(state.practiceTimer);
  state.customerCtrl?.abort();
  state.coachCtrl?.abort();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  cancelAutoCoach();
  state.sources.forEach((s) => s.stop());
  state.sources = [];
  state.lines.forEach((l) => l.open && closeLine(l.who));
  clearInterval(state.timerHandle);
  setPill("pill-me", "", "Mic off");
  setPill("pill-them", "", "Call audio off");
  if (state.pipWindow) state.pipWindow.close();
  const lines = state.lines.filter((l) => l.text).map((l) => ({ who: l.who, text: l.text, t: l.t, label: themLabel(l) || undefined }));
  if (!lines.length) return null;
  return {
    id: crypto.randomUUID(),
    at: state.startedAt,
    secs: Math.round((Date.now() - state.startedAt) / 1000),
    talk: talkStats().mePct,
    lines,
  };
}

export async function listMics() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
}
