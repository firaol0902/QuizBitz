# Database design

PostgreSQL 17, managed through Prisma 7 (`backend/prisma/schema.prisma`). The initial migration is
`backend/prisma/migrations/*_init/migration.sql`. Its last section holds rules that Prisma's schema
language cannot express: CHECK constraints and partial unique indexes. `prisma migrate diff`
reports no drift with them in place, so later migrations will not try to drop them.

## Relationships

```text
User 1─* Session 1─* RefreshToken ─(replacedBy)→ RefreshToken
User 1─* Quiz 1─* Question 1─* AnswerOption
User 1─* Game (as host)   Quiz 1─* Game
Game 1─* GamePlayer *─1 User
GamePlayer 1─* PlayerAnswer *─1 Question, *─1 AnswerOption
Game 1─* GameResult 1─1 GamePlayer
```

## Modelling decisions

- **UUID primary keys everywhere.** Ids appear in URLs and socket payloads. Random ids can't be
  guessed and don't reveal row counts.
- **Two roles as a Postgres enum** (`user`, `admin`), defaulting to `user`. Nobody can choose
  their own role.
- **Google identity is `googleSub`, not email.** The subject id is stable; an email can change or
  be reassigned. Email is indexed but not unique. `googleSub` is nullable only for development-login
  users, which production disables.
- **Sessions and refresh tokens store only SHA-256 hashes** (`tokenHash`, `CHAR(64)`, unique). A
  database leak gives no usable credentials.
- **A session is a refresh-token family.** Each refresh token is used once: rotation sets `usedAt`
  and links `replacedById`, which is unique, so a token can only rotate once. Presenting a used
  token again is reuse, and revoking its session revokes the whole family. `Session.expiresAt` is
  an absolute limit that refreshing never extends. The authentication stage implements this logic;
  this stage only provides the tables.
- **Quiz content cascades; game history restricts.** Deleting a quiz removes its questions and
  options. A quiz, host or player who appears in a played game cannot be deleted (`RESTRICT`), so
  results are never silently orphaned. Deleting a game removes its players, answers and results.
- **`isCorrect` lives on `AnswerOption`.** It is secret until the reveal, and player-facing queries
  must not select it before then.
- **Live score vs. final result.** `GamePlayer.score` is the running total during a game.
  `GameResult` is the immutable per-player snapshot written once when the game finishes. Tied
  players share a rank.
- **Game status as an enum** (`lobby`, `in_progress`, `finished`, `cancelled`). The database
  limits the values; the game service will enforce the allowed transitions.

## Integrity rules enforced by the database

| Rule | Mechanism |
| --- | --- |
| One account per Google identity | unique `User.googleSub` |
| A player answers each question once, even under concurrent submits | unique `(gamePlayerId, questionId)` |
| The chosen option belongs to the answered question | composite FK `(answerOptionId, questionId)` → `AnswerOption(id, questionId)` |
| A result belongs to a player of the same game | composite FK `(gamePlayerId, gameId)` → `GamePlayer(id, gameId)` |
| One result per player | unique `(gamePlayerId, gameId)` (equivalent, since a player has one game) |
| At most one correct option per question | partial unique index on `questionId WHERE isCorrect` |
| Join codes are six digits | CHECK `joinCode ~ '^[0-9]{6}$'` |
| Join codes are unique among joinable games, reusable after | partial unique index `WHERE status IN ('lobby','in_progress')` |
| One seat per user per game; distinct nicknames in a game | unique `(gameId, userId)`, `(gameId, nickname)` |
| Question order is unique within a quiz; option order within a question | unique `(quizId, position)`, `(questionId, position)` |
| Time limit 5–120 s, points 0–10000, no negative score, points, time, rank or counts | CHECK constraints |
| Tokens expire after they are created | CHECK `expiresAt > createdAt` |

The services must still check what spans tables or depends on state: at least one correct option
per question, answers only while a question is open, a question belonging to the game's quiz, and
game-state transitions.

`backend/test/integration/database.test.js` exercises every rule above except these: distinct
nicknames, unique option positions, one result per player, the question-points range, and the
score, rank and count CHECKs. Those are declared in the migration but not yet tested.
