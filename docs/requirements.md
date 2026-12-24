# Requirement tracking

A requirement is marked done only when it is implemented and covered by tests that pass.
"Verified locally" means on a developer machine against real PostgreSQL 17 and Redis 7.

## Mandatory requirements

| # | Requirement | Status | Implementation | Evidence |
| --- | --- | --- | --- | --- |
| 1 | GitHub Actions builds and tests on every push | Done; first GitHub run still to be confirmed | `.github/workflows/ci.yml`: on `push` (all branches) and `pull_request`: lint, typecheck, backend unit tests, migrations, integration tests against PostgreSQL and Redis service containers, frontend tests, production build, `npm audit`, gitleaks | Every step passes locally with the same commands |
| 2 | OAuth2/OIDC login | Done; a real Google sign-in needs the redirect URI registered (see README) | `backend/src/modules/auth/google.js`, `auth.routes.js`: authorization-code flow with PKCE (S256), `state` and `nonce` in a signed, HttpOnly, 10-minute cookie; ID token verified against Google's JWKS (RS256, issuer, audience, expiry, nonce, `email_verified`). Google is the only sign-in method | `backend/test/integration/auth.test.js`: full flow against a local signing key standing in for Google; tampered or expired state, wrong nonce, issuer, audience, unverified email, cancelled consent, open-redirect `returnTo` |
| 2 | Refresh-token rotation | Done | `session.service.js`: 15-minute access cookie, 7-day absolute session; each refresh token is single-use (conditional update), reuse revokes the whole session and disconnects its sockets; tokens stored only as HMAC-SHA256 hashes; logout and admin revocation | `auth.test.js`: rotation, reuse detection, concurrent refresh, expiry, logout; `admin.test.js`: revocation |
| 3 | Two roles with protected routes | Done | `user` / `admin` enum; `requireAuth` on every API route and `requireRole('admin')` on the management panel (`/api/admin/…`); `requireRole('admin')` also on quiz authoring and opening rooms; everyone starts as `user`, and the only way to become `admin` is to take the single Hosting class (`host.service.js`), which returns the role to `user` on sign-out or after 15 minutes idle; no request can set a role directly; Socket.IO handshake authenticated | `host.test.js` (one host, races, sign-out, idle), `admin.test.js` (403 for users, no role-change route), `quizzes.test.js`, `games.test.js`; `frontend/src/App.test.tsx`: route guards |
| 4 | XSS protection | Done | User content rendered as React text only; ESLint bans `dangerouslySetInnerHTML`; strict CSP (`script-src 'self'`, no inline scripts) in the built `index.html` and as a header from the preview server, with `X-Frame-Options`, `nosniff`, `Referrer-Policy`; Helmet headers on the API | `player.test.tsx` "renders nicknames as text, never markup"; built app loaded in headless Chrome under the CSP with no violations (an inline-script control page was blocked, proving violations are reported) |
| 5 | CSRF protection | Done | Double-submit token (`csrf_token` cookie echoed in `X-CSRF-Token`) on every state-changing request, rotated at sign-in; SameSite cookies; Origin check; OAuth `state` prevents login CSRF | `auth.test.js`, `admin.test.js` (requests without the header get 403); `frontend/src/lib/apiClient.test.ts` |
| 6 | Strict CORS | Done | `strictCors.js`: exact origins from `ALLOWED_ORIGINS`, unknown origins rejected with 403 (not just missing headers); Socket.IO `allowRequest` origin check; no wildcards | `backend/test/unit/app.test.js`, `games.test.js` (socket from a foreign origin refused) |
| 7 | Dependency scan | Done | `npm audit --audit-level=high` in CI; Dependabot for npm and GitHub Actions (`.github/dependabot.yml`); `effect` and `mysql2` (Prisma CLI only) pinned to patched versions via `overrides` | Local `npm audit`: 0 vulnerabilities |
| 8 | No secrets in the repository | Done | `.env` git-ignored, only `.env.example` with placeholders committed; CI uses throwaway values; gitleaks in CI over full history | gitleaks: no leaks in git history; in the working tree it flags only the ignored `.env` |
| 9 | Redis-cached endpoint with a TTL | Done | `GET /api/games/:id/leaderboard`, key `leaderboard:<gameId>`, TTL 3600 s, written through when scores change; PostgreSQL fallback (BYPASS) when Redis is down | `games.test.js`: HIT after answers are scored, MISS after the key is removed, then HIT; `leaderboard.test.js`: fallback counts no fake hits |
| 10 | Visible hits and misses | Done | `X-Cache` header and `cache.status`/`ttlSeconds` in the body; the game results page shows HIT/MISS/unavailable and can reload the ranking; the admin Cache page shows the real Redis counters, keys and TTLs, and can evict a key so the next read is a real MISS | `admin.test.js` (counters, eviction is admin-only and CSRF-protected), `player.test.tsx`, `admin.test.tsx` |

## Application features

| Feature | Status |
| --- | --- |
| Quiz management: exactly four options and one correct answer, time limits, points per question (1–100, set by the host), drafts, publish/unpublish, edit, delete (archived when it has game history), owner checks | Done, `quizzes.test.js`, `host.test.tsx` |
| Live games over Socket.IO, self-paced: the host starts the game, then each player moves to their next question automatically after answering or timing out, with a per-player timer; right/wrong and points shown after each answer, correct options only in the final results; a correct answer earns the question's points, a wrong or missing one costs 10 (score never below 0); one answer per question per player; host sees live progress and previews every question with Previous/Next without affecting players; ends when all players finish or the host ends it (scores kept) | Done, `games.test.js` (real sockets), `leaderboard.test.js` (scoring), `database.test.js` (constraints), `host.test.tsx`, `player.test.tsx` |
| Player history and saved results | Done |
| Hosting class and Class room: after sign-in, the first user to take the Hosting class becomes the only host (admin) for the whole app, enforced by a one-row database table; others see it as in use and can only join the Class room; freed on sign-out, or after 15 minutes without requests or a live connection (the host is signed out and their open room closed); the host cannot play, and a player in an open room cannot take the Hosting class; one open room at a time; players can leave a room before it starts | Done, `host.test.js`, `games.test.js`, `App.test.tsx`, `player.test.tsx` |
| Admin panel (the host): users with their roles (read-only), sessions and revocation, cache | Done, `admin.test.js`, `admin.test.tsx` |

## Known limitations

- The live-game engine keeps running games in one server process (persisted to PostgreSQL;
  games interrupted by a restart are cancelled at startup). Running several API instances would
  need a shared adapter.
- Production hosting is not defined. Whatever serves the frontend build must send the headers in
  `frontend/vite.config.ts` (`frame-ancestors` cannot be set from the meta tag).
