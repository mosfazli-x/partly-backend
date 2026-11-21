-- Convert category.code from integer to hierarchical string code.
-- Roots: 101-199 car equipment, 201-299 motorcycle equipment.
-- Nested levels append two digits per level: 101 -> 10101 -> 1010101.
BEGIN;
ALTER TABLE "Category" ALTER COLUMN "code" TYPE TEXT USING "code"::TEXT;

DROP INDEX IF EXISTS "Category_code_key";
CREATE UNIQUE INDEX "Category_code_key" ON "Category"("code");

-- Precompute each category's rank among its siblings. Because every root shares
-- a NULL parentId, PARTITION BY "parentId" ranks roots together, so the first
-- root becomes 101. Each child appends its two-digit sibling rank.
WITH RECURSIVE ranked AS (
  SELECT c.id, c."parentId", c."sortOrder", c."createdAt",
         ROW_NUMBER() OVER (PARTITION BY c."parentId" ORDER BY c."sortOrder", c."createdAt", c.id) AS sib_rank
  FROM "Category" c
),
tree AS (
  SELECT r.id, r."sib_rank", (100 + r.sib_rank)::varchar AS code, 1 AS level
  FROM ranked r
  WHERE r."parentId" IS NULL
  UNION ALL
  SELECT r.id, r."sib_rank", t.code || LPAD(r.sib_rank::text, 2, '0'), t.level + 1
  FROM ranked r
  JOIN tree t ON r."parentId" = t.id
  WHERE r."parentId" IS NOT NULL AND t.level < 8
)
UPDATE "Category" AS c
SET "code" = t.code
FROM tree AS t
WHERE c.id = t.id;
COMMIT;
