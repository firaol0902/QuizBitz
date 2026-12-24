# Requirement tracking

A requirement is marked done only when it is implemented and tested.

| Requirement | Status | Where |
| --- | --- | --- |
| GitHub Actions builds and tests on every push | Written; first run needs a GitHub repository | `.github/workflows/ci.yml` |
| Google OAuth2/OIDC login, required for players | Planned: authentication stage | |
| Refresh-token rotation | Planned: authentication stage | |
| `user` and `admin` roles with protected routes | Planned: authentication stage | |
| XSS protection | Partial: React text rendering, lint bans on unsafe HTML, API CSP. CSP for the web app comes with production serving | `eslint.config.js`, `backend/src/app.js` |
| CSRF protection | Planned: authentication stage | |
| Strict CORS | Done | `backend/src/middleware/strictCors.js` |
| Dependency scan | Written: `npm audit` in CI, Dependabot. Local audit clean; `effect` and `mysql2` (Prisma CLI only) pinned to patched versions via `overrides` | `.github/`, `package.json` |
| No secrets in the repository | `.env` ignored; secret scan in CI | `.gitignore`, `.github/workflows/ci.yml` |
| Database schema with integrity constraints | Done: 10 models, migration, constraint tests | `backend/prisma/`, `docs/database.md` |
| Input validation infrastructure | Done: Zod `validate` middleware, tested; no routes take input yet | `backend/src/middleware/validate.js` |
| Redis-cached endpoint with TTL and visible hits/misses | Planned: quiz list, with an `X-Cache: HIT` or `MISS` header and hit/miss counters | |

## Stages

Each stage is defined by its own prompt and starts only after the previous one is approved.

1. Project analysis and foundation
2. Frontend UI and design, using clearly separated mock data (done; not connected to the backend)
3. Backend foundation and database setup (implemented, awaiting approval)
4. Authentication and session management (specified, not started)
5. Later stages are not specified yet. Still to cover: quiz API with Redis caching, real-time
   game engine, admin management, hardening and deployment.
