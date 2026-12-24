# QuizBlitz

A live multiplayer quiz for in-person events. Players sign in with Google, join with a six-digit
code on their phones and answer at their own pace; the host's screen (on a projector) shows the
join code, live standings and every player's progress.

Nobody is an admin to begin with. After signing in, the home page offers two choices:

- **Hosting class**: there is exactly one for the whole app. The first user to take it becomes
  the host, the only `admin`: they build their own quizzes (drafts, publish/unpublish, edit,
  delete), open a room with a six-digit code, watch players join, start and end games, and use
  the management panel (users, sessions, Redis cache). Everyone else sees it as in use. It is
  freed when the host signs out, or after 15 minutes without requests or an open connection
  (the host is then signed out); their open room is closed and they become a `user` again.
- **Class room**: open to everyone except the host. Players join a room with its code, wait for
  the host to start, play and see the results. A player is in one open room at a time and can
  leave it before it starts.

The two roles are `user` and `admin`; the only way to become `admin` is to take the Hosting class.

Every role check happens on the server. See [docs/requirements.md](docs/requirements.md) for each
required feature, where it is implemented and how it is tested.

## Run it locally

Requires Node 24+, Docker and a Google OAuth client (below).

```sh
cp .env.example .env     # then replace every placeholder (see comments in the file)
npm install
npm run infra:up         # PostgreSQL on 5442, Redis on 6389; waits until both are healthy
npm run db:deploy -w backend   # applies the Prisma migrations
npm run dev              # web on http://localhost:5173, API on port 4000
```

### Google sign-in

Google OAuth 2.0 / OpenID Connect is the only way to sign in.

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), configure the
   OAuth consent screen (External; while in testing mode, add every account that will sign in as
   a test user).
2. Create an OAuth client ID of type **Web application** with the authorized redirect URI
   `http://localhost:4000/auth/callback` (in general `<BACKEND_URL>/auth/callback`), exactly.
3. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
   Never commit them.

### Hosting

Sign in and press **Take the Hosting class** on the home page. To try it with two people on one
computer, use a normal window for the host and an Incognito window for a player. Optionally, give
an account sample quizzes to host (it must have signed in once):

```sh
npm run db:seed -- you@gmail.com         # two published sample quizzes and a draft
```

The sample quizzes are ordinary rows owned by that account. The seed command refuses to run when
`NODE_ENV=production`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | ESLint, including the project security rules |
| `npm run typecheck` | TypeScript check of the frontend |
| `npm test` | Backend unit tests and frontend component tests |
| `npm run test:integration` | Backend tests against real PostgreSQL and Redis (`npm run infra:up` first) |
| `npm run build` | Production build of the frontend |
| `npm run preview -w frontend` | Serves the production build with its security headers on port 4173 |
| `npm run audit` | Dependency scan; fails on high or critical issues |
| `npm run db:migrate` | Create and apply migrations in development |
| `npm run db:deploy -w backend` | Apply existing migrations (CI, production) |
| `npm run db:validate -w backend` | Validate the Prisma schema |
| `npm run db:seed -- <email>` | Add sample quizzes for an account (development only) |

## Layout

- `backend/` – Express API and Socket.IO game engine (JavaScript ES modules, Prisma, Redis)
- `frontend/` – React and TypeScript single-page app
- `docker-compose.yml` – local PostgreSQL and Redis
- `.github/workflows/ci.yml` – lint, typecheck, tests (with real PostgreSQL and Redis), build,
  dependency scan and secret scan on every push and pull request

## Environment

The backend validates its configuration at startup and exits with a list of the invalid
variables. It never prints their values. See `.env.example` for every variable.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test` or `production` |
| `FRONTEND_URL`, `BACKEND_URL` | Public origins; https required in production |
| `ALLOWED_ORIGINS` | Comma-separated exact CORS origins; must include `FRONTEND_URL` |
| `SESSION_SECRET` | At least 32 random characters; keys the token hashes and OAuth cookie |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client; required in production |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL and Redis connection strings |

## Security model

- **Sessions:** an opaque 15-minute access cookie (`qb_session`) and a 7-day refresh cookie
  (`qb_refresh`, sent only to `/auth`), both HttpOnly; only HMAC hashes are stored. Each refresh
  token works once; presenting a used one revokes the whole session. The browser never sees a
  token: no localStorage or sessionStorage.
- **CSRF:** every state-changing request must echo the `csrf_token` cookie in `X-CSRF-Token`;
  cookies are SameSite; unknown `Origin` headers are rejected.
- **CORS:** only the exact origins in `ALLOWED_ORIGINS`, including for the Socket.IO handshake.
- **XSS:** user content is rendered as React text only (ESLint bans `dangerouslySetInnerHTML`);
  a strict Content-Security-Policy (`script-src 'self'`, no inline scripts) is in the built
  `index.html` and sent by the preview server together with `X-Frame-Options`, `nosniff` and
  related headers; the API sends Helmet's headers. Whatever hosts the production build must send
  the same headers (see `frontend/vite.config.ts`).
- **Answers** never reach players during a game: a player is told only whether they were right
  and the points, and the correct options appear in the results once the game has finished.
  Answers (one per question), scores, timers and game-state transitions are enforced on the server.

## API

Successful responses are `{ "data": … }`. Errors are
`{ "error": { "code", "message", "requestId", "details"? } }`, and `requestId` matches the
`X-Request-Id` header and the server log.

| Route | Who |
| --- | --- |
| `GET /health`, `/health/live`, `/api/health*` | anyone (readiness and liveness) |
| `GET /auth/providers`, `GET /auth/login`, `GET /auth/callback` | anyone (Google sign-in) |
| `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` | the signed-in user |
| `POST /api/games/join`, `POST /api/games/:id/leave`, `GET /api/me/games` | signed-in users |
| `GET /api/games/:id/leaderboard` | the game's host and players; **Redis-cached**, see below |
| `GET /api/games/:id/results` | the game's host and players |
| `GET /api/host/status`, `POST /api/host/claim` | signed-in users (who holds the Hosting class; take it when free) |
| `/api/quizzes…`, `POST /api/games`, `GET /api/host/overview` | the host (admin), scoped to their own quizzes and games |
| `/api/admin/…` (users, sessions, cache, cache eviction) | the host (admin) |

Live games use Socket.IO on the same origin (`game:watch`, `game:answer`, `host:start`,
`host:end`; the server sends `game:state`).

### How a game runs

- The host opens a lobby from a published quiz; players join with the six-digit code. The host
  starts the game, and nobody can join after that.
- **Self-paced:** each player moves through the questions alone. Every question has its own
  timer per player. After an answer (or when time runs out) the player sees for about two
  seconds whether they were right and the points, then their next question opens by itself.
- **Scoring:** the host sets the points for each question in the quiz builder (a whole number
  from 1 to 100, default 10), so harder questions can be worth more. A correct answer earns
  exactly those points; a wrong or missing answer costs 10 points, never taking a score below 0.
- **Host screen:** live standings with every player's progress and score, and a preview of
  every question with its correct answer, points and live answer counts. Previous/Next move
  through the preview only; it never changes what players see.
- The game finishes when every player has answered the last question, or when the host ends
  it, which keeps the scores so far as the final results (ending a lobby cancels the game).
  The results page then shows each question's correct answer and the player's own answer.

### Caching

`GET /api/games/:id/leaderboard` is served from Redis (`leaderboard:<gameId>`, TTL 3600 s). The
engine writes the board through to Redis whenever scores change. Each response reports where it
came from, in the `X-Cache` header and in the body (`cache.status`, `cache.ttlSeconds`):
`HIT` (Redis), `MISS` (computed from PostgreSQL, then stored) or `BYPASS` (Redis unavailable).
The game results page shows that status; the admin Cache page shows the real hit and miss
counters, the cached keys with their remaining TTL, and can evict a key so the next read misses.

Database design and integrity rules: [docs/database.md](docs/database.md).
