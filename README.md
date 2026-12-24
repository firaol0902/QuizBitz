# QuizBlitz

A live multiplayer quiz for in-person events. A host shows questions on a projector, players
sign in with Google, join with a six-digit code and answer on their phones.

**Status:** the frontend screens are built and run on simulated data. They are not connected to
the backend yet; `frontend/src/services/index.ts` is where mock services are swapped for real ones.
The backend foundation and database schema are in place; login, quizzes and live games are not
built yet.
See [docs/requirements.md](docs/requirements.md) for what is done and what is planned.

## Run it locally

Requires Node 24+ and Docker.

```sh
cp .env.example .env     # then replace every placeholder (see comments in the file)
npm install
npm run infra:up         # PostgreSQL on 5442, Redis on 6389; waits until both are healthy
npm run db:migrate       # applies Prisma migrations to the local database
npm run dev              # web on http://localhost:5173, API on port 4000
```

Then create an account at http://localhost:5173/login, make it an admin and give it sample quizzes:

```sh
npm run admin:promote -- you@example.com   # then reload the page
npm run db:seed -- you@example.com         # two published quizzes and one draft; refused in production
```

The sample quizzes are ordinary rows owned by that admin: edit, host or delete them like any other.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | ESLint, including the project security rules |
| `npm run typecheck` | TypeScript check of the frontend |
| `npm test` | Unit and component tests |
| `npm run test:integration` | Tests against real PostgreSQL and Redis |
| `npm run build` | Production build of the frontend |
| `npm run audit` | Dependency scan; fails on high or critical issues |
| `npm run db:migrate` | Create and apply migrations in development |
| `npm run db:deploy -w backend` | Apply existing migrations (CI, production) |
| `npm run db:validate -w backend` | Validate the Prisma schema |

## Layout

- `backend/` – Express API (JavaScript ES modules, Prisma, Redis)
- `frontend/` – React and TypeScript single-page app
- `docker-compose.yml` – local PostgreSQL and Redis
- `.github/workflows/ci.yml` – lint, tests, build, dependency scan and secret scan

## Environment

The backend validates its configuration at startup and exits with a list of the invalid
variables. It never prints their values. See `.env.example` for every variable.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test` or `production` |
| `FRONTEND_URL`, `BACKEND_URL` | Public origins; https required in production |
| `ALLOWED_ORIGINS` | Comma-separated exact CORS origins; must include `FRONTEND_URL` |
| `SESSION_SECRET` | At least 32 random characters; the example value is refused in production |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL and Redis connection strings |

## API

Successful responses are `{ "data": … }`. Errors are
`{ "error": { "code", "message", "requestId", "details"? } }`, and `requestId` matches the
`X-Request-Id` header and the server log.

- `GET /health` – readiness: PostgreSQL and Redis are reachable; 503 if either is not
- `GET /health/live` – liveness: the process is running
- `GET /api` – API root
- `GET /api/health`, `/api/health/ready`, `/api/health/live` – the same probes under `/api`,
  which the Vite dev proxy forwards

Database design and integrity rules: [docs/database.md](docs/database.md).
