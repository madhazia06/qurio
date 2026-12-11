# QURIO backend

Source-grounded Quranic discovery. Node 22 + TypeScript (run directly, no build step), Express 5, Zod, Anthropic SDK, MCP SDK.
The original HTML/CSS/JS front end is served from `public/` and calls the backend when the user allows it.

## Run

```bash
cp .env.example .env     # fill in credentials (all optional: the app degrades gracefully)
npm install
npm run qaf:login        # one-time Qaf sign-in (opens an OAuth page; tokens stored 0600 in data/)
npm start                # http://localhost:3000
npm test                 # 50+ tests, all upstreams faked
npm run typecheck
```

| Service | What it does | Without it |
|---|---|---|
| Quran Foundation (`QF_CLIENT_ID/SECRET`) | Authoritative Arabic, translation, tafsir, audio; verses cross-checked | Bundled `quran.json`; reported as "not cross-checked" |
| LLM: free `LLM_BASE_URL`+`LLM_MODEL` (Gemini, Groq, Ollama…) or paid `ANTHROPIC_API_KEY` | Theme analysis, query expansion, re-ranking, cited reflection | Keyword + theme matching, no reflection |
| Qaf (`npm run qaf:login`) | Classical-book passages (Shamela library) via its MCP server | No scholarly passages; reported in `limitations` |

## Endpoints

| | |
|---|---|
| `GET /api/status` | health + which services are configured |
| `GET /api/quran/chapters` | 114 surahs |
| `GET /api/quran/verse/:key` | one verse (`2:255`) |
| `GET /api/quran/tafsir/:key` | tafsir (needs Quran Foundation) |
| `POST /api/quran/search` | lexical search over the dataset (`expand:true` adds LLM expansion, needs `consent`) |
| `POST /api/qaf/search` | classical books via Qaf (`consent` required) |
| `POST /api/analyze` | themes, emotions, generated queries (`consent` required) |
| `POST /api/discover` | the full pipeline (`consent` required) |

Every endpoint that forwards user text to an external service requires `"consent": true` in the body.

## Accounts

The app now needs a sign-in. `/` redirects to `/login.html` until you have a session.

| | |
|---|---|
| `POST /api/auth/login` | `{username, password}`; sets an HttpOnly, SameSite=Lax session cookie (rate limited) |
| `POST /api/auth/logout` | clears the cookie |
| `GET /api/auth/me` | the signed-in user |
| `GET /api/auth/config` | lists the test accounts, only when they are enabled |
| `GET/PUT /api/me/data` | your notebooks, saved verses and recents (up to 2 MB), always the signed-in user's own |

`/api/analyze`, `/api/discover`, `/api/qaf/search`, `/api/quran/search` and `/api/quran/tafsir/:key` need a session. `/api/status`, chapters and single verses stay public.

**Test accounts** (created at start-up unless `NODE_ENV=production` or `SEED_TEST_USERS=false`):

| username | password |
|---|---|
| `amina` | `Amina#2026` |
| `yusuf` | `Yusuf#2026` |
| `maryam` | `Maryam#2026` |

Passwords are hashed with scrypt. Users live in `data/users.json` and each user's notebooks in `data/user-data/<id>.json`. These are plain JSON files, which is fine for development. Before real users arrive, move them to a database, encrypt journal text at rest and add sign-up, password reset and email verification.

## Ramadan

The Ramadan room sits between My Bookshelf and Explore Topics. It has a countdown ("Ramadan is coming") that turns into "Day n of 30" and then Eid, a shelf with one journal per Ramadan (31 pages: 30 days plus Eid), nine Ramadan topic books, and a "month at a glance" card.

- The journal for the next Ramadan is created automatically two months before it starts. Deleting a journal stops it from being recreated.
- Dates come from the browser's Umm al-Qura calendar. If your country starts a day later, use "Change the start date"; the override is stored per user.
- Journal pages are ordinary notebooks with extra fields (`kind`, `year`, `hijri`, `start`, `day`, `mood`), so they sync through `/api/me/data` with no server changes. They are kept out of My Bookshelf and are never auto-deleted when empty.
- Ticked feelings are added to the text sent for verse matching, with the same consent prompt as any other journal.
- In development (when test accounts are seeded) each test account gets its own set of filled-in journals for 2024 to 2026 once (different people, different stories), so the shelf has something on it. They are normal journals you can edit or delete. Nothing is added in production.

## Putting it online (free)

Code on GitHub, the server on Render (free web service), accounts and journals in Neon (free PostgreSQL).

1. **Database.** Create a free project at neon.com and copy its connection string (it starts with `postgres://`).
2. **GitHub.** Push this folder to a private repository. `.env` and `data/` are already git-ignored.
3. **Render.** New > Blueprint, pick the repository. Render reads `render.yaml`. When asked, paste `DATABASE_URL` and your keys (`QF_CLIENT_ID`, `QF_CLIENT_SECRET`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). `SESSION_SECRET` is generated for you.
4. **Open the address Render shows.** Sign in with amina / Amina#2026 (or yusuf, maryam). Tables are created on first start.

Notes
- The free web service sleeps after 15 minutes without visitors; the first request afterwards takes about a minute.
- With `DATABASE_URL` set, nothing is written to local files, so restarts and redeploys keep everyone's data.
- `SEED_TEST_USERS=true` keeps the three demo accounts in production. They are public. Set it to `false` once real accounts exist.
- Without `DATABASE_URL` the server uses files under `data/`, as on your own computer.

### Hosts that use Docker

A `Dockerfile` is included, so any host that builds a container from a GitHub repository works (Back4app Containers, SnapDeploy, Render, Fly.io and others). Set the same environment variables as above (`NODE_ENV=production`, `TRUST_PROXY=1`, `SESSION_SECRET`, `SEED_TEST_USERS`, `DATABASE_URL`, and the API keys), and set the app port to `3000` if the host asks.

### Vercel

`api/index.mjs` is the whole server bundled into one file, and `vercel.json` sends `/api/*` to it. The `public/` folder is served as static files.

1. Import the GitHub repository in Vercel (framework preset: Other; leave the build and install settings alone).
2. Add environment variables: `NODE_ENV=production`, `SESSION_SECRET` (long random text), `SEED_TEST_USERS=true`, `DATABASE_URL` (Neon), and the API keys. `PUBLIC_BASE_URL` and `TRUST_PROXY` are filled in automatically.
3. After changing anything under `src/`, run `npm run build:vercel` and commit the updated `api/index.mjs`.

Serverless means no files survive between requests, so `DATABASE_URL` is required here.

**Qaf on Vercel:** with `DATABASE_URL` set, the Qaf sign-in is stored in the database (table `qurio_kv`) instead of a file. Sign in once from your own computer: put `DATABASE_URL=<your Neon string>` in your local `.env`, run `npm run qaf:login`, and finish the sign-in in the browser. The deployed site then reuses and refreshes that sign-in. Re-run the command if Qaf ever asks you to sign in again.

## How `/api/discover` stays grounded

1. **Analyse** the text (LLM, or local theme fallback). Journal text is wrapped as untrusted data.
2. **Retrieve** candidates from the local dataset with BM25 (phrases, stemming, per-surah diversity cap).
3. **Re-rank** with the LLM, which may only pick keys from the candidate list.
4. **Verify**: each verse is fetched from Quran Foundation and its Arabic compared (diacritic-insensitive) with the dataset.
5. **Scholarly search** via Qaf, in parallel (results cached; Qaf has a weekly search allowance).
6. **Explain** from numbered evidence (`V1`, `T1`, `Q1`…). Statements are dropped unless they cite real evidence, contain no Arabic, mention only retrieved verse references, and back any hadith claim with a tafsir/Qaf passage.
7. **Respond** with themes, verses, tafsir, passages, citations, explanation and an explicit `limitations` list.

## Known gaps / next steps

- Semantic embeddings are not implemented yet; retrieval is BM25 + LLM query expansion + LLM re-ranking. The `QuranIndex` is the place to add a vector/hybrid stage (e.g. pgvector).
- The Qaf result parser is defensive (field names are discovered at runtime) but has not been run against the live service.
- CSP still allows inline script/style because the front end is a single file.
- Persistence is still browser LocalStorage; accounts and PostgreSQL are a later phase.
