import { z } from 'zod'

const text = (max = 200) => z.string().trim().min(1).max(max)
const optionalText = (max = 200) => z.string().trim().max(max).nullable().optional()
export const id = text(128)
export function normalizePhone(value: string): string {
  const digits = value
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/\D/g, '')
  const candidates = [
    digits,
    ...['0', '98', '098', '0098', '980', '0980', '00980']
      .filter(prefix => digits.startsWith(prefix))
      .map(prefix => digits.slice(prefix.length)),
  ]
  const national = candidates.find(candidate => /^9\d{9}$/.test(candidate))
  return national ? `0${national}` : ''
}
const phone = z.string().trim().regex(/^[+\d\s()-۰-۹٠-٩]{7,30}$/, 'شماره تلفن نامعتبر است').transform(normalizePhone).refine(value => value.length === 11, 'شماره تلفن نامعتبر است')
export const credentials = z.object({
  phone,
  password: z.string().min(8).max(128),
}).strict()
export const registration = credentials.extend({ name: text(100) }).strict()
export const profile = z.object({ name: text(100).optional(), shopName: optionalText(150), phone: phone.optional(), address: optionalText(2000) }).strict().refine(v => Object.keys(v).length > 0)
// Administrators may correct the details a user registered, and may change status
// in the same request. Role changes stay outside this endpoint on purpose.
export const adminUserPatch = z.object({
  name: text(100).optional(),
  shopName: optionalText(150),
  phone: phone.optional(),
  address: optionalText(2000),
  status: z.enum(['ACTIVE', 'PENDING', 'SUSPENDED']).optional(),
}).strict().refine(v => Object.keys(v).length > 0)
export const packagingTypes = ['CARTON', 'PACK', 'SHRINK_WRAP', 'BOX', 'BAG', 'BOTTLE', 'CAN', 'BULK', 'OTHER'] as const
const imageUrl = (max = 2000) => z.string().trim().max(max).refine(v => /^\/(?!\/)/.test(v) || /^https?:\/\//i.test(v), 'نشانی تصویر نامعتبر است')
export const listing = z.object({
  // Product codes are always generated server-side from the category code and a
  // random three-digit suffix, so clients cannot set or overwrite a sku.
  name: text(200), description: z.string().trim().max(10000),
  price: z.number().int().positive().max(9_999_999_999), stock: z.number().int().min(0).max(1_000_000),
  // Original price before discount; the storefront shows a discount badge only when it is above `price`.
  compareAt: z.number().int().positive().max(9_999_999_999).nullable().optional(),
  packagePrice: z.number().int().positive().max(9_999_999_999).nullable().optional(),
  quantityPerPackage: z.number().int().min(1).max(1_000_000).nullable().optional(),
  markupPercent: z.number().min(0).max(1000).nullable().optional(),
  brand: text(100), categoryId: id,
  image: imageUrl(),
  // Additional gallery images (the cover is `image` itself); at most 9 so the product keeps a cap of 10 images.
  images: z.array(imageUrl()).max(9).default([]).refine(v => new Set(v).size === v.length, 'تصویر تکراری مجاز نیست'),
  condition: z.enum(['NEW', 'REFURBISHED', 'USED']).default('NEW'), packaging: z.enum(packagingTypes).nullable().optional(), variantIds: z.array(id).max(200).default([]),
}).strict()
export const listingPatch = listing.partial().refine(v => Object.keys(v).length > 0)
export const checkout = z.object({
  items: z.array(z.object({ productId: id, quantity: z.number().int().min(1).max(1000) }).strict()).min(1).max(100),
  name: text(100), phone, address: text(2000),
  postalCode: z.string().trim().regex(/^\d{10}$/), note: z.string().trim().max(2000).optional(),
}).strict().refine(v => new Set(v.items.map(i => i.productId)).size === v.items.length, { message: 'کالای تکراری مجاز نیست' })
export const orderStatus = z.object({ status: z.enum(['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED']) }).strict()
export const categoryCode = z.string().trim().regex(
  /^(?:1(?:0[1-9]|[1-9][0-9])|2(?:0[1-9]|[1-9][0-9]))(?:0[1-9]|[1-9][0-9]){0,4}$/,
  'کد دسته‌بندی باید با ۱۰۱ تا ۱۹۹ (خودرو) یا ۲۰۱ تا ۲۹۹ (موتورسیکلت) شروع شود و هر سطح زیرشاخه دو رقم ۰۱ تا ۹۹ داشته باشد',
)
export const category = z.object({ name: text(100), slug: text(150).refine(v => !/[\s/]/.test(v)), description: optionalText(2000), icon: optionalText(100), sortOrder: z.number().int().min(0).max(100000).optional(), parentId: id.nullable().optional(), code: categoryCode.nullable().optional() }).strict()
export const query = z.object({
  q: z.string().trim().max(200).optional(), category: text(150).optional(),
  sort: z.enum(['price-asc', 'price-desc', 'newest', 'best-selling', 'discount']).default('newest'),
  deals: z.union([z.boolean(), z.enum(['true', 'false'])]).transform(value => value === true || value === 'true').optional(),
  available: z.union([z.boolean(), z.enum(['true', 'false'])]).transform(value => value === true || value === 'true').optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20),
  condition: z.enum(['NEW', 'REFURBISHED', 'USED']).optional(),
  vehicleType: z.enum(['CAR', 'MOTORCYCLE', 'TRUCK']).optional(),
  makeId: id.optional(), modelId: id.optional(), variantId: id.optional(),
  year: z.coerce.number().int().min(1886).max(2100).optional(),
  min: z.coerce.number().min(0).max(9_999_999_999).optional(), max: z.coerce.number().min(0).max(9_999_999_999).optional(),
}).refine(v => v.min === undefined || v.max === undefined || v.min <= v.max)
