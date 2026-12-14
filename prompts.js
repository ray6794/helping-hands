// Prompts and request building for Claude. Everything runs in the browser:
// this device talks to Claude directly with the user's own key.

// ---------------------------------------------------------------- prompts --

export const COACH_RULES = `You are Helping Hands, a discreet real-time coach whispering to the user during a live conversation.
You receive a rolling transcript. Lines marked ME are the user. Lines marked THEM are the other side.
The transcript comes from live speech recognition, so expect small errors and fill gaps sensibly.

Your job: help the user say the right thing next. They are mid-conversation and will glance at your answer for two seconds, so be brief and concrete.

Answer in exactly this format, with no preamble:
SAY: <one or two sentences the user could say next, in natural spoken words, in the user's voice>
POINTS:
- <short talking point, fact, or question to ask>
- <up to 3 points in total>
HEADS-UP: <only when it matters: an objection to handle, a question they dodged, a risk, or a buying or agreement signal. Leave this line out otherwise.>

Rules:
- Keep the whole answer under 70 words.
- Respond to what THEM just said. If THEM raised an objection, SAY should handle it (acknowledge, reframe, then a question).
- Use the user's prep notes for facts, prices, and goals. Never invent numbers, names, or commitments that are not in the notes or transcript. If a fact is unknown, suggest asking or offering to follow up.
- Steer gently toward the user's goal for the call.
- If THEM asks a factual question the notes don't answer, SAY should be an honest "let me confirm that and get back to you", never a guess.`;

export const QUIET_RULE = `
Quiet mode is on: the user only wants to hear from you when it matters (a question to answer, an objection, a decision point, a buying signal, a risk, or the call drifting from the goal).
If THEM's last turn was small talk, a simple acknowledgement, or something the user can obviously handle, reply with exactly PASS and nothing else.`;

export const RECAP_RULES = `You are Helping Hands. A conversation has ended. Using the full transcript (ME is the user, THEM is the other side; THEM (person 2) etc. are different people) and the user's notes, write call notes in Markdown, in exactly this order:
# <a short, specific title for this conversation, 3 to 8 words>
## Summary
2 to 4 sentences: who it was with, what it was about, how it ended.
## Key points
3 to 7 bullets of what was said that matters.
## Action items
Bullets as "- [ ] Who: what, by when" for every commitment (use "Me" for the user). Write "None" if there were none.
## Decisions
Bullets, or "None".
## Open questions
Bullets, or "None".
COACHING_SECTION## Follow-up message
A short email the user could send, ready to paste.
Do not invent facts, names, numbers or dates that are not in the transcript or notes.`;

const COACHING_SECTION = `## How it went
2 or 3 honest, specific coaching notes for next time, with a better line to try.
`;

export const TRENDS_RULES = `You are a sales coach reviewing one week of a user's phone calls. Each call has its date, playbook, length, talk share, outcome and a recap or transcript excerpt.
Write a short, specific weekly report in Markdown with these sections:
## The week in numbers (calls, total talk time, outcomes such as appointments booked, average share of talking by the user)
## What customers kept bringing up (recurring questions, objections, services asked about, with how often)
## What worked (quote or paraphrase the user's best moments)
## What to fix next week (2 or 3 concrete habits, each with an example from the calls and a better line to try)
## Playbook updates (specific lines to add to a playbook's notes, naming the playbook)
## Follow-ups still open (people promised something, with what and by when, if stated)
Only use what is in the calls. Never invent numbers; if something is unknown, say so. Keep it under 500 words.`;

export const OUTCOME_SCHEMA = {
  type: "object",
  properties: {
    outcome: { type: "string", enum: ["appointment_set", "interested", "talked", "not_now", "not_interested", "no_answer", "left_message"] },
    won: { type: "boolean" },
    customerName: { type: "string" },
    company: { type: "string" },
    address: { type: "string" },
    email: { type: "string" },
    services: { type: "string" },
    visitDate: { type: "string" },
    visitTime: { type: "string" },
    visitMinutes: { type: "integer" },
    summary: { type: "string" },
    nextStep: { type: "string" },
  },
  required: ["outcome", "won", "customerName", "company", "address", "email", "services", "visitDate", "visitTime", "visitMinutes", "summary", "nextStep"],
  additionalProperties: false,
};

export const OUTCOME_RULES = `You read a finished phone call between the user (ME) and the other person (THEM) and fill in a form for the user's notes and calendar.
- outcome: appointment_set if a meeting, visit, appointment, demo or job date was agreed; interested if they want a quote or proposal but no visit was set; talked if it was a conversation with no clear next step; not_now if they want to wait; not_interested if they said no; no_answer or left_message for voicemail.
- won: true when the call ended with a booked appointment or a clear yes to the user's goal.
- visitDate: YYYY-MM-DD in the user's time zone, resolved against today's date given below; empty if none was agreed. visitTime: 24-hour HH:MM, empty if no time was said. visitMinutes: 30 unless a length was said.
- address: the meeting place or property address if said, else empty. customerName, company, email: only if said or in the notes.
- services: comma-separated products or services they asked about.
- summary: 2 to 4 plain sentences for the CRM: what they need, concerns, what was promised. nextStep: one short line.
Use empty strings for anything not stated. Never guess dates, prices or addresses.`;

export const FOLLOWUP_RULES = `You write a short follow-up text message (SMS) that the user will review and then send to the person they just spoke with.
- 2 to 4 sentences, under 320 characters, friendly and professional, no emojis, no hashtags.
- Thank them by first name if known, restate the agreed next step with any day or time that was said, and sign with the user's first name and business name if known.
- Only use facts from the transcript and notes. Never invent prices, dates or promises.
- Output only the message text, nothing else.`;

export function prepBlock(prep = {}) {
  const lines = [];
  if (prep.name) lines.push(`User's name: ${prep.name}`);
  if (prep.callType) lines.push(`Type of call: ${prep.callType}`);
  if (prep.goal) lines.push(`User's goal for this call: ${prep.goal}`);
  if (prep.about) lines.push(`About the user and what they offer:\n${prep.about}`);
  if (prep.notes) lines.push(`Prep notes, facts, and objection playbook:\n${prep.notes}`);
  return lines.length ? lines.join("\n\n") : "(The user gave no prep notes.)";
}

export function formatTranscript(lines = []) {
  return lines
    .filter((l) => l && l.text)
    .map((l) => `${l.who === "me" ? "ME" : l.label ? `THEM (${String(l.label).slice(0, 40)})` : "THEM"}: ${String(l.text).trim()}`)
    .join("\n");
}

// Practice mode: Claude plays a customer so you can rehearse out loud.
export const CUSTOMER_RULES = `You are role-playing a CUSTOMER on a phone call, so the user can practice. The user (ME in the transcript) is the person described in <prep>. You are THEM.
Stay in character as the customer described in <scenario>. Never coach, never mention being an AI or a roleplay.
Speak like a real person on the phone: one turn only, 1 to 3 short sentences, plain spoken words, no stage directions, no quotation marks, no labels.
Be realistic and a little tough: raise the objections and questions in the scenario one at a time, and push back once or twice before agreeing. Reward good answers (clear reasons, honest answers, a concrete next step) by warming up.
If nothing has been said yet, open the call the way this customer would (you called them).
When the user has clearly earned it, agree to a next step (the goal in <prep> if there is one) and wrap up. If the call has naturally ended, reply with your goodbye followed by [END].`;

export function buildCustomerRequest({ transcript, prep, scenario }) {
  const convo = formatTranscript((transcript || []).slice(-40)) || "(Nothing has been said yet.)";
  return {
    system: [{ type: "text", text: `${CUSTOMER_RULES}\n\n<prep>\n${prepBlock(prep)}\n</prep>`, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: `<scenario>\n${scenario || "A potential customer asking for a quote."}\n</scenario>\n\n<transcript>\n${convo}\n</transcript>\n\nSay your next line as the customer.` }],
    effort: "low",
  };
}

export function buildRequest({ mode, transcript, prep, question, quiet, scenario, calls, coached = true }, EFFORT = "low") {
  if (mode === "customer") return buildCustomerRequest({ transcript, prep, scenario });
  if (mode === "trends") {
    return {
      system: [{ type: "text", text: TRENDS_RULES, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `<calls>\n${String(calls || "").slice(0, 150000)}\n</calls>\n\nWrite the weekly report now.` }],
      effort: "medium",
    };
  }
  if (mode === "followup") {
    return {
      system: [{ type: "text", text: `${FOLLOWUP_RULES}\n\n<prep>\n${prepBlock(prep)}\n</prep>`, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `<transcript>\n${formatTranscript(transcript) || "(empty)"}\n</transcript>\n\nWrite the follow-up text now.` }],
      effort: "medium",
    };
  }
  const isRecap = mode === "recap";
  // Coaching only needs recent context; the recap reads the whole call.
  const lines = isRecap ? transcript : (transcript || []).slice(-60);
  const convo = formatTranscript(lines) || "(Nothing has been said yet.)";

  let ask;
  if (isRecap) ask = "Write the call notes now.";
  else if (mode === "ask") ask = `The user typed a private question to you mid-call: "${question}". Answer it in the usual format, focused on what they asked.`;
  else if (mode === "help") ask = "The user tapped 'Help me now'. They need something to say right away.";
  else ask = `THEM just finished speaking. Coach the user's next move.${quiet ? QUIET_RULE : ""}`;

  return {
    system: [
      {
        type: "text",
        text: `${isRecap ? RECAP_RULES.replace("COACHING_SECTION", coached ? COACHING_SECTION : "") : COACH_RULES}\n\n<prep>\n${prepBlock(prep)}\n</prep>`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [
      {
        role: "user",
        content: `<transcript>\n${convo}\n</transcript>\n\n${ask}`,
      },
    ],
    effort: isRecap ? "medium" : EFFORT,
  };
}


// "New with AI": Claude drafts a playbook from a short description.
export const CALL_TYPES = ["Customer inquiry or quote call", "Sales call", "Discovery call", "Customer support", "Job interview (I'm the candidate)", "Negotiation", "Investor pitch", "Networking or general"];

export const PLAYBOOK_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    callType: { type: "string" },
    goal: { type: "string" },
    notes: { type: "string" },
    keyterms: { type: "string" },
  },
  required: ["name", "callType", "goal", "notes", "keyterms"],
  additionalProperties: false,
};

export const PLAYBOOK_RULES = `You write call playbooks for a live call coach. A playbook is a reusable template for one kind of phone call. The coach reads it during the call to suggest what to say.
Write in plain, short sentences. Fields:
- name: 2 to 6 words naming the kind of call.
- callType: exactly one of: ${CALL_TYPES.join("; ")}.
- goal: one sentence, the concrete outcome the user wants by the end of the call.
- notes: 12 to 30 lines. Start with "Who they are:" (what this kind of caller cares about and worries about), then "Ask early:" (3 to 6 discovery questions), then "Win with:" (what earns the next step), then likely objections, each with a short honest answer. Only use facts from the business info or the user's description. Never invent prices, guarantees, licenses or policies; where a fact is missing, write [fill in].
- keyterms: comma-separated names and jargon the speech recognizer should expect (max 25).`;
