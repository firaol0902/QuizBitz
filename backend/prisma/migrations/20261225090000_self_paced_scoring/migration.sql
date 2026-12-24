-- Self-paced games: each player moves through the questions alone, so the game no longer has
-- one current question.
ALTER TABLE "Game" DROP COLUMN "currentQuestionIndex";

-- A question whose time ran out is recorded with no chosen option. The composite foreign key
-- (answerOptionId, questionId) is not checked when answerOptionId is null.
ALTER TABLE "PlayerAnswer" ALTER COLUMN "answerOptionId" DROP NOT NULL;

-- Wrong and timed-out answers cost up to 10 points; totals still never go below 0
-- (GamePlayer_score_check and GameResult_finalScore_check are unchanged). The upper bound keeps
-- answers recorded under the earlier scoring (up to 1000 points) valid.
ALTER TABLE "PlayerAnswer" DROP CONSTRAINT "PlayerAnswer_pointsAwarded_check";
ALTER TABLE "PlayerAnswer" ADD CONSTRAINT "PlayerAnswer_pointsAwarded_check"
  CHECK ("pointsAwarded" BETWEEN -10 AND 10000);

-- Quiz authors now set each question's points, 1 to 100. Points could not be set before, so
-- existing questions all hold the old default (1000); they get the new default instead.
-- Answers already recorded keep the points they were awarded.
ALTER TABLE "Question" ALTER COLUMN "points" SET DEFAULT 10;
UPDATE "Question" SET "points" = 10 WHERE "points" NOT BETWEEN 1 AND 100;
ALTER TABLE "Question" DROP CONSTRAINT "Question_points_check";
ALTER TABLE "Question" ADD CONSTRAINT "Question_points_check" CHECK ("points" BETWEEN 1 AND 100);
