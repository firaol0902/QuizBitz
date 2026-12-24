# QuizBlitz project instructions

Live multiplayer quiz for in-person events. The host shows questions on a projector; players join
with a six-digit code on their phones, answer in real time and compete on a live leaderboard.
Three experiences: player (`user`), host (`admin`), management panel (`admin`).

Act as a senior full-stack engineer and architect. The goal is a working, secure, demonstrable
buildathon project, not just a visually impressive prototype.

## Decisions
- Players must sign in with Google. There is no guest join.
- Exactly two roles: `user` and `admin`, enforced on the server.
- Progress and stage list: `docs/requirements.md`. Keep it truthful.
- Prisma CLI and client stay on the same version. TypeScript stays below 6.1 while
  typescript-eslint requires it.

## Mandatory deliverables
- CI/CD: GitHub Actions builds and tests on every push.
- Authentication: OAuth2/OIDC login, refresh-token rotation, at least two roles, protected routes.
- Security: XSS and CSRF protection, strict CORS, a dependency scan, no secrets in the repo.
- Caching: at least one endpoint cached in Redis with a TTL, with visible hits and misses.

## Stack
- Frontend: React, TypeScript, Vite, React Router, Tailwind CSS, Socket.IO Client, components.
- Backend: Node.js, Express, JavaScript ES modules, PostgreSQL, Prisma, Redis, Socket.IO.
- Auth: Google OAuth2/OIDC, secure HttpOnly cookies, refresh rotation, CSRF protection, RBAC.
- Testing and infrastructure: Vitest, React Testing Library, Supertest, GitHub Actions,
  Docker Compose, dependency scanning.

## Non-negotiable security rules
- Never use dangerouslySetInnerHTML or unsafe HTML; render user content as React text.
- No inline scripts and no executable user-generated content.
- All API requests go through the central frontend client with `credentials: 'same-origin'`.
- Read the `csrf_token` cookie and send it as `X-CSRF-Token`.
- On 401, call `POST /auth/refresh` once, then retry the original request once.
- Never store auth tokens in localStorage or sessionStorage.
- Strict CORS. Validate all input on the backend. Authorize backend routes by role on the server.
- Never expose secrets in frontend code or Git.
- Never expose correct answers before the reveal.
- Prevent duplicate answers and enforce game-state transitions on the server.

## Engineering principles
- Modular architecture, separated concerns, no unnecessary abstractions.
- Keep frontend, backend, database and infrastructure responsibilities separate.
- Consistent naming and error handling; comment logic that is not obvious.
- No fake security features. No critical functionality left as TODO comments.
- Do not claim something works unless it is implemented and tested. Never silently skip failed tests.
- Configure through environment variables, keep `.env.example` current, maintain the docs.

## Working process
1. Inspect the existing project, dependencies and conflicts before changing anything.
2. Implement only the current stage.
3. Run the relevant tests and fix errors before finishing.
4. Explain important decisions; report modified files, tests run with actual results, and
   remaining issues honestly.
5. Stop and wait for approval before the next stage.
6. If a requirement is ambiguous, explain it and recommend a safe implementation.
