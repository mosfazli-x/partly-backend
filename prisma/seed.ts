import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { hashPassword } from '../src/security.js'
const prisma = new PrismaClient()

// Hierarchical classification codes:
// Root categories: 101-199 car equipment, 201-299 motorcycle equipment.
// Every nested level appends two digits (01-99): 101 -> 10101 -> 1010101.
// A code is therefore both a stable identifier and a full category path.
const categories = [
  { name: 'موتور و انتقال قدرت', slug: 'engine-drivetrain', sortOrder: 1, code: '101', parent: null },
  { name: 'بلوک سیلندر و اجزای متحرک', slug: 'engine-block-internals', sortOrder: 101, parent: 'engine-drivetrain', code: '10101' },
  { name: 'سرسیلندر و مکانیزم سوپاپ', slug: 'cylinder-head-valvetrain', sortOrder: 102, parent: 'engine-drivetrain', code: '10102' },
  { name: 'تسمه و زنجیر تایم', slug: 'timing-system-belts-chains', sortOrder: 103, parent: 'engine-drivetrain', code: '10103' },
  { name: 'سیستم روانکاری موتور', slug: 'engine-lubrication-system', sortOrder: 104, parent: 'engine-drivetrain', code: '10104' },
  { name: 'دسته‌موتور و پایه‌ها', slug: 'engine-mounts-brackets', sortOrder: 105, parent: 'engine-drivetrain', code: '10105' },

  { name: 'سیستم ترمز', slug: 'braking-system', sortOrder: 2, code: '102', parent: null },
  { name: 'لنت ترمز', slug: 'brake-pads-and-shoes', sortOrder: 111, parent: 'braking-system', code: '10201' },
  { name: 'دیسک و کاسه چرخ', slug: 'brake-rotors-and-drums', sortOrder: 112, parent: 'braking-system', code: '10202' },
  { name: 'کالیپر و سیلندر چرخ', slug: 'calipers-and-wheel-cylinders', sortOrder: 113, parent: 'braking-system', code: '10203' },
  { name: 'بوستر و پمپ ترمز', slug: 'booster-master-cylinder-lines', sortOrder: 114, parent: 'braking-system', code: '10204' },

  { name: 'تعلیق و فرمان', slug: 'suspension-steering', sortOrder: 3, code: '103', parent: null },
  { name: 'کمک‌فنر و فنر', slug: 'shocks-struts-springs', sortOrder: 121, parent: 'suspension-steering', code: '10301' },
  { name: 'طبق، سیبک و بوش', slug: 'control-arms-ball-joints-bushings', sortOrder: 122, parent: 'suspension-steering', code: '10302' },
  { name: 'سیستم فرمان و هیدرولیک', slug: 'steering-system', sortOrder: 123, parent: 'suspension-steering', code: '10303' },
  { name: 'توپی چرخ و بلبرینگ', slug: 'wheel-hubs-bearings-knuckles', sortOrder: 124, parent: 'suspension-steering', code: '10304' },

  { name: 'برق و روشنایی', slug: 'electrical-lighting', sortOrder: 4, code: '104', parent: null },
  { name: 'باتری، دینام و استارت', slug: 'alternators-starters-battery', sortOrder: 131, parent: 'electrical-lighting', code: '10401' },
  { name: 'سیستم جرقه‌زنی', slug: 'ignition-system', sortOrder: 132, parent: 'electrical-lighting', code: '10402' },
  { name: 'چراغ‌ها و روشنایی', slug: 'lighting-headlights-bulbs', sortOrder: 133, parent: 'electrical-lighting', code: '10403' },
  { name: 'سنسورها و کامپیوتر', slug: 'engine-sensors-actuators', sortOrder: 134, parent: 'electrical-lighting', code: '10404' },

  { name: 'بدنه و قطعات بیرونی', slug: 'body-exterior', sortOrder: 5, code: '105', parent: null },
  { name: 'سپر، جلوپنجره و زه', slug: 'bumpers-grilles-moldings', sortOrder: 141, parent: 'body-exterior', code: '10501' },
  { name: 'آینه و شیشه', slug: 'mirrors-and-windows', sortOrder: 142, parent: 'body-exterior', code: '10502' },
  { name: 'کاپوت، گلگیر و درب', slug: 'exterior-sheet-metal', sortOrder: 143, parent: 'body-exterior', code: '10503' },
  { name: 'برف‌پاک‌کن و شیشه‌شور', slug: 'wiper-washer-systems', sortOrder: 144, parent: 'body-exterior', code: '10504' },

  { name: 'کابین و رفاهی', slug: 'interior-comfort', sortOrder: 6, code: '106', parent: null },
  { name: 'داشبورد و کنسول', slug: 'dashboards-center-consoles', sortOrder: 151, parent: 'interior-comfort', code: '10601' },
  { name: 'صندلی و کمربند ایمنی', slug: 'seats-seatbelts-hardware', sortOrder: 152, parent: 'interior-comfort', code: '10602' },
  { name: 'کولر و بخاری', slug: 'air-conditioning-system', sortOrder: 153, parent: 'interior-comfort', code: '10603' },

  { name: 'سرویس و نگهداری', slug: 'maintenance-fluids', sortOrder: 7, code: '107', parent: null },
  { name: 'فیلترها', slug: 'automotive-filters', sortOrder: 161, parent: 'maintenance-fluids', code: '10701' },
  { name: 'روغن و روانکار', slug: 'engine-oils-transmission-fluids', sortOrder: 162, parent: 'maintenance-fluids', code: '10702' },
  { name: 'مایعات فنی و ضدیخ', slug: 'functional-fluids-additives', sortOrder: 163, parent: 'maintenance-fluids', code: '10703' },

  { name: 'موتور و پیشرانه موتورسیکلت', slug: 'motorcycle-engine', sortOrder: 8, code: '201', parent: null },
  { name: 'سیلندر، پیستون و سرسیلندر', slug: 'motorcycle-engine-internals', sortOrder: 302, parent: 'motorcycle-engine', code: '20101' },
  { name: 'کاربراتور و انژکتور', slug: 'motorcycle-fuel-system', sortOrder: 303, parent: 'motorcycle-engine', code: '20102' },
  { name: 'اگزوز موتورسیکلت', slug: 'motorcycle-exhaust', sortOrder: 304, parent: 'motorcycle-engine', code: '20103' },

  { name: 'سیستم ترمز موتورسیکلت', slug: 'motorcycle-braking', sortOrder: 9, code: '202', parent: null },
  { name: 'لنت و دیسک ترمز', slug: 'motorcycle-brake-pads-discs', sortOrder: 312, parent: 'motorcycle-braking', code: '20201' },
  { name: 'کالیپر و پمپ ترمز', slug: 'motorcycle-brake-calipers', sortOrder: 313, parent: 'motorcycle-braking', code: '20202' },

  { name: 'تعلیق و فرمان موتورسیکلت', slug: 'motorcycle-suspension-steering', sortOrder: 10, code: '203', parent: null },
  { name: 'کمک‌فنر و دوشاخ', slug: 'motorcycle-forks-shocks', sortOrder: 322, parent: 'motorcycle-suspension-steering', code: '20301' },
  { name: 'بلبرینگ و بوش فرمان', slug: 'motorcycle-steering-bearings', sortOrder: 323, parent: 'motorcycle-suspension-steering', code: '20302' },

  { name: 'برق و روشنایی موتورسیکلت', slug: 'motorcycle-electrical', sortOrder: 11, code: '204', parent: null },
  { name: 'باتری و سیستم شارژ', slug: 'motorcycle-batteries-charging', sortOrder: 332, parent: 'motorcycle-electrical', code: '20401' },
  { name: 'شمع، کوئل و CDI', slug: 'motorcycle-ignition', sortOrder: 333, parent: 'motorcycle-electrical', code: '20402' },
  { name: 'چراغ و راهنما', slug: 'motorcycle-lighting', sortOrder: 334, parent: 'motorcycle-electrical', code: '20403' },

  { name: 'بدنه و قطعات بیرونی موتورسیکلت', slug: 'motorcycle-body', sortOrder: 12, code: '205', parent: null },
  { name: 'با ک، گلگیر و قاب', slug: 'motorcycle-fairings-fenders', sortOrder: 342, parent: 'motorcycle-body', code: '20501' },
  { name: 'آینه، دسته و پدال', slug: 'motorcycle-controls-mirrors', sortOrder: 343, parent: 'motorcycle-body', code: '20502' },
  { name: 'صندلی و تزئینات', slug: 'motorcycle-seats-trim', sortOrder: 344, parent: 'motorcycle-body', code: '20503' },

  { name: 'انتقال قدرت موتورسیکلت', slug: 'motorcycle-drivetrain', sortOrder: 13, code: '206', parent: null },
  { name: 'زنجیر، دنده و چرخ‌زنجیر', slug: 'motorcycle-chain-sprockets', sortOrder: 352, parent: 'motorcycle-drivetrain', code: '20601' },
  { name: 'کلاچ و گیربکس', slug: 'motorcycle-clutch-transmission', sortOrder: 353, parent: 'motorcycle-drivetrain', code: '20602' },

  { name: 'چرخ، تایر و رینگ موتورسیکلت', slug: 'motorcycle-wheels-tires', sortOrder: 14, code: '207', parent: null },
  { name: 'تایر و تیوب', slug: 'motorcycle-tires-tubes', sortOrder: 362, parent: 'motorcycle-wheels-tires', code: '20701' },
  { name: 'رینگ و پره چرخ', slug: 'motorcycle-rims-spokes', sortOrder: 363, parent: 'motorcycle-wheels-tires', code: '20702' },

  { name: 'سرویس و مصرفی موتورسیکلت', slug: 'motorcycle-maintenance', sortOrder: 15, code: '208', parent: null },
  { name: 'روغن و فیلتر', slug: 'motorcycle-oils-filters', sortOrder: 372, parent: 'motorcycle-maintenance', code: '20801' },
  { name: 'لوازم مصرفی و مکمل', slug: 'motorcycle-consumables', sortOrder: 373, parent: 'motorcycle-maintenance', code: '20802' },
]
async function main() {
  const password = process.env.SEED_DEMO_PASSWORD
  if (password && (password.length < 10 || password.length > 128)) throw new Error('SEED_DEMO_PASSWORD must be 10–128 characters')
  const createdCategories = new Map<string, string>()
  for (const { parent, ...data } of categories) {
    const category = await prisma.category.upsert({ where: { slug: data.slug }, update: {}, create: { ...data, parentId: parent ? createdCategories.get(parent) ?? null : null } })
    createdCategories.set(data.slug, category.id)
  }
  const make = await prisma.vehicleMake.upsert({ where: { slug: 'saipa' }, update: {}, create: { name: 'سایپا', slug: 'saipa', type: 'CAR' } })
  const model = await prisma.vehicleModel.upsert({ where: { makeId_slug: { makeId: make.id, slug: 'pride' } }, update: {}, create: { makeId: make.id, name: 'پراید', slug: 'pride', yearFrom: 1993, yearTo: 2020 } })
  const variants = []
  for (const data of [
    { name: 'پراید ۱۳۲', slug: 'pride-132', engine: '1.3L M13', years: '2008–2019' },
    { name: 'پراید ۱۱۱', slug: 'pride-111', engine: '1.3L M13', years: '2004–2019' },
    { name: 'پراید صبا', slug: 'pride-saba', engine: '1.3L M13', years: '1993–2005' },
  ]) variants.push(await prisma.vehicleVariant.upsert({ where: { modelId_slug: { modelId: model.id, slug: data.slug } }, update: {}, create: { ...data, modelId: model.id } }))
  let vendorId: string | undefined
  if (password) {
    const passwordHash = await hashPassword(password)
    for (const account of [
      { phone: '09120000001', name: 'مشتری نمونه', role: 'CUSTOMER' as const },
      { phone: '09120000002', name: 'فروشنده نمونه', role: 'VENDOR' as const, shopName: 'قطعات یدکی نمونه' },
      { phone: '09120000003', name: 'مدیر نمونه', role: 'ADMIN' as const },
    ]) {
      const existing = await prisma.user.findUnique({ where: { phone: account.phone } })
      // Never overwrite existing credentials, roles or approval decisions.
      const user = existing ?? await prisma.user.create({ data: { ...account, passwordHash, status: 'ACTIVE' } })
      if (user.role === 'VENDOR' && user.status === 'ACTIVE') vendorId = user.id
    }
  }
  const products = [
    { sku: 'BRK-132-001', name: 'لنت ترمز جلو سرامیکی پراید', slug: 'premium-ceramic-brake-pad-set', price: 850000, compareAt: 980000, stock: 18, brand: 'پارس', image: '/products/brake-pad.svg', category: 'braking-system', packaging: 'BOX' as const },
    { sku: 'ENG-132-014', name: 'کیت تسمه تایم موتور پراید M13', slug: 'm13-timing-belt-kit', price: 1450000, compareAt: 1680000, stock: 7, brand: 'Gates', image: '/products/timing-belt.svg', category: 'engine-drivetrain', packaging: 'PACK' as const },
    { sku: 'SUS-132-006', name: 'ست بوش جلوبندی پراید', slug: 'front-suspension-bushing-set', price: 620000, stock: 26, brand: 'Febest', image: '/products/bushing.svg', category: 'suspension-steering', packaging: 'PACK' as const },
    { sku: 'ELC-132-003', name: 'جفت چراغ جلو LED پراید', slug: 'led-headlight-upgrade-pair', price: 2150000, compareAt: 2490000, stock: 12, brand: 'Osram', image: '/products/headlight.svg', category: 'electrical-lighting', packaging: 'BOX' as const },
    { sku: 'MNT-132-021', name: 'بسته روغن و فیلتر پراید', slug: 'oil-filter-service-bundle', price: 1120000, stock: 42, brand: 'بهران', image: '/products/service.svg', category: 'maintenance-fluids', packaging: 'CARTON' as const },
    { sku: 'BDY-132-011', name: 'آینه بغل چپ پراید', slug: 'door-mirror-assembly-left', price: 480000, stock: 5, brand: 'سایپا', image: '/products/mirror.svg', category: 'body-exterior', packaging: 'BOX' as const },
  ]
  for (const { category, ...data } of products) {
    await prisma.product.upsert({ where: { sku: data.sku }, update: {}, create: {
      ...data, description: `${data.name}، مناسب مدل‌های پراید با کیفیت استاندارد و ضمانت اصالت کالا.`,
      categoryId: createdCategories.get(category)!, vendorId, status: 'ACTIVE', tags: [],
      specifications: { create: [{ name: 'سازگاری', value: 'پراید' }, { name: 'واحد قیمت', value: 'تومان' }] },
      fitments: { create: variants.map(variant => ({ variantId: variant.id })) },
    } })
  }
  console.log(`Seed complete (non-destructive). Demo accounts ${password ? 'enabled for new accounts only' : 'not created'}. Prices are actual toman.`)
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => prisma.$disconnect())
