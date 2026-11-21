-- Pack pricing fields for products.
ALTER TABLE "Product"
  ADD COLUMN "packagePrice" DECIMAL(12,2),
  ADD COLUMN "quantityPerPackage" INTEGER,
  ADD COLUMN "markupPercent" DECIMAL(5,2);
