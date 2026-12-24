-- CreateEnum
CREATE TYPE "QuizStatus" AS ENUM ('draft', 'published');

-- DropIndex
DROP INDEX "Quiz_ownerId_idx";

-- AlterTable
ALTER TABLE "Quiz" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "status" "QuizStatus" NOT NULL DEFAULT 'draft';

-- AlterTable
-- Existing rows (none before authentication shipped) become immediately expired access tokens.
ALTER TABLE "Session" ADD COLUMN     "accessExpiresAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Session" ALTER COLUMN "accessExpiresAt" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "Quiz_ownerId_archivedAt_idx" ON "Quiz"("ownerId", "archivedAt");

-- Four options per question at most: positions 0-3, unique per question.
ALTER TABLE "AnswerOption" DROP CONSTRAINT "AnswerOption_position_check";
ALTER TABLE "AnswerOption" ADD CONSTRAINT "AnswerOption_position_check" CHECK ("position" BETWEEN 0 AND 3);
