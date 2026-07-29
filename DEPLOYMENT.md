# Deploying — Netlify Only, No Backend Hosting At All

## What changed, and why this finally works

Every earlier attempt (Render, Railway, Hugging Face, your phone) existed to
solve one problem: something needed to hold a live audio connection open for
the whole conversation, and Netlify can't do that.

This version removes that requirement entirely. The **browser connects
directly to Google's Gemini Live API** over its own WebSocket — no
intermediary server holds anything open. The only server-side code left is
one tiny function that mints a short-lived, locked-down access token and
returns immediately (well under a second), which is exactly what Netlify
Functions are built for.

```
┌─────────────────────────────────────────────┐        ┌─────────────────┐
│  Netlify                                     │        │  Google Gemini  │
│  ┌───────────────┐      ┌──────────────────┐ │        │  Live API       │
│  │ static site    │─────▶│ token function   │─┼───────▶│  (mints token)  │
│  │ (index.html,  │      │ (netlify/         │ │        └────────┬────────┘
│  │  src/*.js)    │      │  functions/       │ │                 │
│  └───────┬───────┘      │  token.js)        │ │                 │
│          │              └──────────────────┘ │                 │
└──────────┼───────────────────────────────────┘                 │
           │            direct WebSocket, audio in/out            │
           └─────────────────────────────────────────────────────▶┘
                                    │
                                    ▼
                          ┌──────────────────┐
                          │  Supabase          │  (browser writes directly,
                          │  (your existing   │   protected by RLS insert-
                          │   project)         │   only policies)
                          └──────────────────┘
```

No Render, no Railway, no Hugging Face, no phone, no Python. Just Netlify +
Supabase (which you already have) + your Google API key.

## What's already done for you

- ✅ Supabase tables have insert-only policies for anonymous browser writes
  (added on top of the ones from before — nothing that could read, edit, or
  delete data is exposed).
- ✅ `netlify/functions/token.js` mints tokens locked to a specific model,
  system prompt, and tool set — this locking matters: an unlocked token has a
  known vulnerability that lets an attacker hijack the session, so it's not
  optional.
- ✅ The whole frontend (`index.html`, `src/*.js`) is built and verified —
  `npm install && npm run build` completed with no errors here.
- ⚠️ **One thing I could not test from here:** an actual browser with a
  microphone talking to a live Gemini session. I've implemented this exactly
  to Google's documented Live API contract, and Google's own ephemeral-token
  feature is labeled "Preview" on their side too — so there's a real chance
  you'll hit a small issue on first real use (e.g. an audio format quirk).
  Tell me the exact error/behavior and I'll fix it immediately.

## Step 1 — Push this to GitHub

Netlify needs to run a build step (`npm run build`) and deploy the function,
so this time it's a GitHub-connected deploy, not drag-and-drop.

```bash
cd procurement-voice-agent
git init && git add . && git commit -m "voice agent, no backend"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/procurement-voice-agent.git
git push -u origin main
```

## Step 2 — Deploy to Netlify

1. https://app.netlify.com → **Add new site** → **Import an existing project** → GitHub → pick the repo.
2. Build settings should auto-fill from `netlify.toml`:
   - Build command: `npm run build`
   - Publish directory: `dist`
   - Functions directory: `netlify/functions`
3. Before deploying, add environment variables (**Site settings → Environment variables**):

   | Key | Value |
   |---|---|
   | `GOOGLE_API_KEY` | a fresh key from https://aistudio.google.com/apikey (rotate any key you've shared in chat) |
   | `VITE_SUPABASE_URL` | `https://rsbkanevpjlvdjyqqabl.supabase.co` |
   | `VITE_SUPABASE_ANON_KEY` | `sb_publishable_nITCcEfV5h2m7m0G-XI4zA_GWkeBWV2` |

4. Deploy. Open the URL Netlify gives you, click **Connect**, allow microphone
   access, and talk.

## Local testing before deploying

```bash
npm install
cp .env.example .env   # fill in GOOGLE_API_KEY
npx netlify dev         # runs both the site and the function locally together
```

(Plain `vite dev` won't work here since it can't run the `netlify/functions`
folder — `netlify dev` (from the `netlify-cli` package, installed on demand by
`npx`) runs both together.)

## Checking data landed in Supabase

Ask me and I can query `procurement_requirements` / `buyer_profiles` directly,
or check yourself in the Supabase dashboard → Table Editor.

## If something breaks

| Symptom | Likely cause |
|---|---|
| "Token request failed" in the connection log | `GOOGLE_API_KEY` missing/invalid in Netlify env vars |
| Connects but no audio either direction | Check browser mic permissions; try Chrome |
| Silence from Ava specifically (your voice registers, hers doesn't) | Possible audio-format mismatch on the playback side — tell me and I'll adjust the decode step |
| "Failed to save requirement" in console | Check the Supabase RLS policies are still in place (Table Editor → table → RLS) |
