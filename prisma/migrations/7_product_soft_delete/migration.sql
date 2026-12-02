-- Archive support for products that are referenced by past orders.
-- A product that has never been ordered is hard-deleted; one that appears in
-- order history is marked here so it disappears from the catalog without
-- breaking financial records.
ALTER TABLE "Product" ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE INDEX "Product_deletedAt_idx" ON "Product"("deletedAt");
