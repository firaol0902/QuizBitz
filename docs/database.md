# Database design

PostgreSQL 17, managed through Prisma 7 (`backend/prisma/schema.prisma`). Migrations, in order:

| Migration | What it does |
| --- | --- |
| `*_init` | All tables. Its last section holds rules Prisma's schema language cannot express: CHECK constraints and partial unique indexes |
| `*_quiz_status_and_access_expiry` | `Quiz.status` (draft/published), `Quiz.archivedAt`, `Session.accessExpiresAt`; answer-option positions limited to 0–3 |
| `*_password_accounts` | Added email/password accounts (`User.passwordHash`). Superseded by the next migration |
| `*_remove_password_accounts` | Google is the only sign-in method: drops `User.passwordHash` and its index. User rows, roles, quizzes and games are kept |
| `*_self_paced_scoring` | Self-paced games: drops `Game.currentQuestionIndex` (each player's position lives in the game engine); `PlayerAnswer.answerOptionId` becomes nullable to record a question that ran out of time; `pointsAwarded` may be −10 to 10000 (the wrong-answer penalty); `Question.points` is limited to 1–100 with default 10, and existing questions outside that range were set to 10 |
| `*_single_host_slot` | The Hosting class: `HostSlot`, one row at most (CHECK `id = 1`), naming the host and the sign-in that took it. Every existing admin was reset to `user` (admin now only comes from the slot), and games still open in the lobby or running were cancelled. Users, quizzes, finished games and results were kept |

`prisma migrate diff` reports no drift with the hand-written rules in place, so later migrations
do not try to drop them.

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
  their own role: `admin` is set only when a user takes the Hosting class and cleared when it is
  freed, in the same transaction that writes `HostSlot`, so at most one user is ever `admin`.
- **Google identity is `googleSub`, not email.** The subject id is stable; an email can change or
  be reassigned. Email is indexed but not unique. `googleSub` is null only for accounts created
  before Google became the only sign-in method. The first Google sign-in whose email Google has
  verified, and that matches exactly one such account, links it (`user.service.js`); linking
  never touches an account that already has a `googleSub`.
- **Sessions and refresh tokens store only HMAC-SHA256 hashes** keyed with `SESSION_SECRET`
  (`tokenHash`, `CHAR(64)`, unique). A database leak gives no usable credentials.
- **A session is a refresh-token family.** Each refresh token is used once: rotation sets `usedAt`
  and links `replacedById`, which is unique, so a token can only rotate once. Presenting a used
  token again is reuse, and revoking its session revokes the whole family. `Session.expiresAt` is
  an absolute limit (7 days) that refreshing never extends; `Session.accessExpiresAt` is the
  15-minute limit of the current access cookie, renewed by each rotation.
- **Quizzes are drafts until published** (`Quiz.status`); only published quizzes can be hosted.
  A quiz with game history is archived (`archivedAt`) instead of deleted.
- **Quiz content cascades; game history restricts.** Deleting a quiz removes its questions and
  options. A quiz, host or player who appears in a played game cannot be deleted (`RESTRICT`), so
  results are never silently orphaned. Deleting a game removes its players, answers and results.
- **`isCorrect` lives on `AnswerOption`.** It stays secret while a game runs: players are told
  only right or wrong, and the correct options are returned with the results once it has finished.
- **A timed-out question is still a `PlayerAnswer`**, with no option (`answerOptionId` null), so
  every question a player reached has exactly one row and the unique `(gamePlayerId, questionId)`
  still rules out a second answer. `pointsAwarded` is the change actually applied to the score:
  the question's points, or the penalty (up to −10, less when the score was already below 10).
- **Live score vs. final result.** `GamePlayer.score` is the running total during a game.
  `GameResult` is the immutable per-player snapshot written once when the game finishes. Tied
  players share a rank.
- **Game status as an enum** (`lobby`, `in_progress`, `finished`, `cancelled`). The database
  limits the values; the game engine enforces the allowed transitions.

## Integrity rules enforced by the database

| Rule | Mechanism |
| --- | --- |
| One account per Google identity | unique `User.googleSub` |
| One host for the whole app | `HostSlot` primary key with CHECK `id = 1`; unique `userId` and `sessionId` |
| A player answers each question once, even under concurrent submits | unique `(gamePlayerId, questionId)` |
| The chosen option belongs to the answered question | composite FK `(answerOptionId, questionId)` → `AnswerOption(id, questionId)` |
| A result belongs to a player of the same game | composite FK `(gamePlayerId, gameId)` → `GamePlayer(id, gameId)` |
| One result per player | unique `(gamePlayerId, gameId)` (equivalent, since a player has one game) |
| At most one correct option per question | partial unique index on `questionId WHERE isCorrect` |
| Join codes are six digits | CHECK `joinCode ~ '^[0-9]{6}$'` |
| Join codes are unique among joinable games, reusable after | partial unique index `WHERE status IN ('lobby','in_progress')` |
| One seat per user per game; distinct nicknames in a game | unique `(gameId, userId)`, `(gameId, nickname)` |
| Question order is unique within a quiz; option order within a question | unique `(quizId, position)`, `(questionId, position)` |
| At most four options per question | CHECK `position BETWEEN 0 AND 3` (the quiz service requires exactly four) |
| Time limit 5–120 s; question worth 1–100 points; points awarded −10 to 10000; no negative score, time, rank or counts | CHECK constraints |
| Tokens expire after they are created | CHECK `expiresAt > createdAt` |

The services must still check what spans tables or depends on state: at least one correct option
per question, answers only while a question is open, a question belonging to the game's quiz, and
game-state transitions.

`backend/test/integration/database.test.js` exercises every rule above except these: distinct
nicknames, unique option positions, one result per player, and the score, rank and count CHECKs. Those are declared in the migration but not yet tested.
