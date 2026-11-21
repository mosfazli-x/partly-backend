-- Three-digit classification codes: 100-300 car equipment, 301-501 motorcycle equipment.
-- Existing catalog roots receive stable codes; sub-branches inherit their nearest ancestor.
BEGIN;
ALTER TABLE "Category" ADD COLUMN "code" INTEGER;
WITH "roots" AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "sortOrder", "createdAt", "id") - 1 AS "rn"
  FROM "Category"
  WHERE "parentId" IS NULL
)
UPDATE "Category" AS c
SET "code" = 100 + r."rn" * 10
FROM "roots" AS r
WHERE c."id" = r."id" AND 100 + r."rn" * 10 <= 300;
CREATE UNIQUE INDEX "Category_code_key" ON "Category"("code");
COMMIT;
