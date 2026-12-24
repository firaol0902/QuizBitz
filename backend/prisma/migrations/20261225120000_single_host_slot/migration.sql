-- One Hosting class for the whole app: whoever holds it is the only admin.

-- CreateTable
CREATE TABLE "HostSlot" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "userId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostSlot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HostSlot_userId_key" ON "HostSlot"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "HostSlot_sessionId_key" ON "HostSlot"("sessionId");

-- AddForeignKey
ALTER TABLE "HostSlot" ADD CONSTRAINT "HostSlot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostSlot" ADD CONSTRAINT "HostSlot_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written rules (Prisma cannot express them):
-- a single row, so there is never more than one host.
ALTER TABLE "HostSlot" ADD CONSTRAINT "HostSlot_single_row_check" CHECK ("id" = 1);

-- Nobody is an admin until they take the Hosting class.
UPDATE "User" SET "role" = 'user' WHERE "role" = 'admin';

-- Games opened by former admins can no longer be controlled through the slot; close them.
-- Finished and cancelled games, results and quizzes are kept.
UPDATE "Game" SET "status" = 'cancelled', "endedAt" = CURRENT_TIMESTAMP WHERE "status" IN ('lobby', 'in_progress');
