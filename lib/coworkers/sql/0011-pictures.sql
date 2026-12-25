-- A picture of a part of the person's screen (F15). Its bytes are wiped when the job ends, and after an hour in any case.
ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "fleeting" boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "CoworkerFile_fleeting" ON "CoworkerFile" ("createdAt") WHERE "fleeting";
