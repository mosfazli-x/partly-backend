-- Packaging type shown to buyers (carton, pack, shrink-wrap, ...).
CREATE TYPE "PackagingType" AS ENUM ('CARTON', 'PACK', 'SHRINK_WRAP', 'BOX', 'BAG', 'BOTTLE', 'CAN', 'BULK', 'OTHER');

-- Nullable so pre-existing listings stay valid until a seller picks a packaging type.
ALTER TABLE "Product" ADD COLUMN "packaging" "PackagingType";
