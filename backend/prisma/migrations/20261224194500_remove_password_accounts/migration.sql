-- Google is the only sign-in method. Password hashes are removed; the user rows, their roles,
-- quizzes and game history are kept. A row without googleSub is linked on its first Google
-- sign-in with the same verified email.
DROP INDEX "User_password_email_key";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "passwordHash";
