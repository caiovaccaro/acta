ALTER TABLE "topics" ADD COLUMN "editorialBatchId" TEXT;
CREATE INDEX "topics_editorialBatchId_idx" ON "topics"("editorialBatchId");
CREATE TABLE "editorial_mail" (
    "key" TEXT PRIMARY KEY,
    "topicIds" TEXT[] NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "providerMessageId" TEXT
);
ALTER TABLE "topic_articles" ADD COLUMN "editorialRunId" TEXT;
ALTER TABLE "topic_articles" ADD COLUMN "questionRunId" TEXT;
