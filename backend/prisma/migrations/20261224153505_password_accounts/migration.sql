-- AlterTable
ALTER TABLE "User" ADD COLUMN     "passwordHash" VARCHAR(255);

-- Emails are stored lower-cased; one password account per address.
CREATE UNIQUE INDEX "User_password_email_key" ON "User"(lower("email")) WHERE "passwordHash" IS NOT NULL;
