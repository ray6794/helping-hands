# Helping Hands · Live Call Coach (shareable edition)

A live call coach anyone can open from a link, install on their phone or computer, and make their own. It listens to a call, writes a live transcript, and suggests what to say next, then writes a recap, a follow-up text and a calendar event.

This is a **separate copy** of Ray's Cole's Clean Hands "Helping Hand" app. Nothing in it touches Ray's app, his keys, his playbooks or his data.

## How it's different from Ray's app

| | Ray's Helping Hand | Helping Hands (this one) |
|---|---|---|
| Branding | Cole's Clean Hands | Helping Hands · Live Call Coach, its own logo |
| Runs on | A Node engine on the laptop or Legion | Any browser. Static files only, no server |
| Keys | In the engine's `.env` | Each person's own keys, saved only in their browser |
| Playbooks | Clean Hands built-ins | 8 generic built-ins plus a setup wizard that builds your own |
| Quo, Clean Hands app, Legion, phone view | Yes | Not included |
| Sharing | Not shareable | Share a link. Playbooks can be exported and imported |

## Files

- `index.html`, `app.js`, `setup.js`, `wizard.js`, `direct.js`, `prompts.js`, `coach-format.js`, `style.css`: the app.
- `guide.html`: the Getting started manual (the **Help** button in the app).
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
- During a call, audio goes straight to Deepgram and text goes straight to Anthropic, using that person's keys.
- Keys are stored in the browser, so people should only save them on their own devices with a screen lock. Backups never include keys.
