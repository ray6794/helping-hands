# Helping Hands · Live Call Coach (shareable edition)

A live call coach and AI note-taker anyone can open from a link, install on their phone or computer, and make their own.

- **Coach me on a call:** live transcript plus suggestions on what to say while you talk.
- **Transcribe & summarize:** just the transcript, then Krisp-style notes (summary, key points, action items, decisions, open questions, follow-up).
- **Practice a call:** the AI plays the other person out loud.
- **Pick your AI:** Claude (recommended), ChatGPT, Gemini, OpenRouter (Grok, Llama, DeepSeek, Mistral and more) or any OpenAI-compatible service, with your own key.

After every call: notes, a timestamped transcript, a follow-up text draft and a calendar event. Every call is saved and searchable.

This is a **separate copy** of Ray's Cole's Clean Hands "Helping Hand" app. Nothing in it touches Ray's app, his keys, his playbooks or his data.

## How it's different from Ray's app

| | Ray's Helping Hand | Helping Hands (this one) |
|---|---|---|
| Branding | Cole's Clean Hands | Helping Hands · Live Call Coach, its own logo |
| Runs on | A Node engine on the laptop or Legion | Any browser. Static files only, no server |
| Keys | In the engine's `.env` | Each person's own keys, saved only in their browser |
| Playbooks | Clean Hands built-ins | 33 templates in 7 groups plus a step-by-step builder (the AI can draft one for you) |
| Notes-only mode | No | Transcribe & summarize, with a searchable calls library |
| Quo, Clean Hands app, Legion, phone view | Yes | Not included |
| Sharing | Not shareable | Share a link. Playbooks can be exported and imported |

## Files

- `index.html`, `style.css`, `app.js`: screens, router and the call flow (Home, Playbooks, Calls, Settings).
- `engine.js`: audio capture, live transcript, coaching, practice partner, pop-out card.
- `builder.js`: the playbook builder. `onboarding.js`: first-time setup and the separate tour.
- `templates.js`: the template library. `store.js`: everything saved in the browser.
- `direct.js`, `aipicker.js`, `prompts.js`, `coach-format.js`: calls to the chosen AI and Deepgram, the AI picker, and the prompts.
- `guide.html`: the Getting started manual (linked from Settings, Help).
- `icon.svg` and PNGs, `manifest.webmanifest`, `sw.js`: logo, install-to-home-screen and offline shell.

All paths are relative, so it works from any https address, including a sub-folder such as `https://name.github.io/helping-hands/`.

## Hosting it (one time)

It must be served over **https** (browsers only allow the microphone on https). Any static host works:

- **GitHub Pages:** put these files in a repository, then Settings, Pages, deploy from the main branch. Free for public repositories.
- **Netlify Drop:** drag this folder onto <https://app.netlify.com/drop>.
- **Cloudflare Pages** or any web host: upload these files.

To try it on your own computer without hosting: run `python -m http.server 8080` in this folder and open <http://localhost:8080>.

Updating: replace the files on the host. Installed copies pick up the new version the next time they open online.

## Privacy and security

- No accounts and no server. Keys, playbooks, callers and past calls live in each person's browser storage.
- During a call, audio goes straight to Deepgram and text goes straight to the AI they picked, using that person's keys.
- Keys are stored in the browser, so people should only save them on their own devices with a screen lock. Backups never include keys.
