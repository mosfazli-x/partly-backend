import 'dotenv/config'
import { randomInt } from 'node:crypto'
import { PrismaClient, type ProductCondition, type ProductStatus } from '@prisma/client'

const prisma = new PrismaClient()

type Vehicle = [makeSlug: string, modelSlug: string, variantSlug: string]

interface SeedProduct {
  slug: string
  name: string
  brand: string
  categorySlug: string
  price: number
  compareAt?: number | null
  stock: number
  packaging: string
  qtyPerPackage?: number
  image: string
  images?: string[]
  description: string
  specs: [string, string][]
  vehicles?: Vehicle[]
}

const IMAGE = (name: string) => `/products/${name}`

const PRODUCTS: SeedProduct[] = [
  {
    slug: 'brake-pad-front-206-textar',
    name: 'لنت ترمز جلو پژو ۲۰۶',
    brand: 'تکستار',
    categorySlug: 'front-brake-pads',
    price: 1480000,
    compareAt: 1850000,
    stock: 22,
    packaging: 'BOX',
    image: IMAGE('brake-pad.svg'),
    description: 'لنت ترمز جلو برند تکستار، مطابق استاندارد اوریجینال، برای پژو ۲۰۶ (تایپ ۲ و ۳ و ۵ و اس‌دی). جنس نیمه‌فلزی با میان‌گیری بالا.',
    specs: [
      ['تطبيقات', 'پژو ۲۰۶ (تایپ ۲، ۳، ۵، اس‌دی)'],
      ['جنس لنت', 'نیمه‌فلزی'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۶ ماه'],
    ],
    vehicles: [
      ['peugeot', '206', 'type-2'],
      ['peugeot', '206', 'type-3'],
      ['peugeot', '206', 'type-5'],
      ['peugeot', '206', 'sd-v8'],
      ['peugeot', '206', 'sd-v9'],
    ],
  },
  {
    slug: 'brake-pad-front-206-isaco',
    name: 'لنت ترمز جلو پژو ۲۰۶',
    brand: 'ایساکو',
    categorySlug: 'front-brake-pads',
    price: 1850000,
    stock: 10,
    packaging: 'BOX',
    image: IMAGE('brake-pad.svg'),
    description: 'لنت ترمز جلو برند ایساکو، مطابق استاندارد اوریجینال، برای پژو ۲۰۶ تمام تایپ‌ها. جنس نیمه‌فلزی، میان‌گیری بالا.',
    specs: [
      ['تطبيقات', 'پژو ۲۰۶ (تمام تایپ‌ها)'],
      ['جنس لنت', 'نیمه‌فلزی'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۶ ماه'],
    ],
    vehicles: [
      ['peugeot', '206', 'type-2'],
      ['peugeot', '206', 'type-3'],
      ['peugeot', '206', 'type-5'],
      ['peugeot', '206', 'sd-v8'],
      ['peugeot', '206', 'sd-v9'],
    ],
  },
  {
    slug: 'brake-rotor-front-405-isaco',
    name: 'دیسک ترمز جلو پژو ۴۰۵',
    brand: 'ایساکو',
    categorySlug: 'front-brake-rotors',
    price: 2350000,
    compareAt: 2750000,
    stock: 9,
    packaging: 'BOX',
    image: IMAGE('brake-pad.svg'),
    description: 'دیسک ترمز جلو برند ایساکو، مطابق استاندارد اوریجینال، برای پژو ۴۰۵ جی‌ال‌ایکس و پارس.',
    specs: [
      ['تطبيقات', 'پژو ۴۰۵ جی‌ال‌ایکس / پارس'],
      ['جنس دیسک', 'آهن'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['peugeot', '405', 'glx'],
      ['peugeot', 'pars', 'lx'],
      ['peugeot', 'pars', 'xu7'],
    ],
  },
  {
    slug: 'brake-shoe-rear-405-isaco',
    name: 'لنت ترمز کاسهای عقب پژو ۴۰۵',
    brand: 'ایساکو',
    categorySlug: 'drum-brake-shoes',
    price: 1120000,
    stock: 16,
    packaging: 'BOX',
    image: IMAGE('brake-pad.svg'),
    description: 'لنت ترمز کاسهای عقب برند ایساکو، مطابق استاندارد اوریجینال، برای پژو ۴۰۵ جی‌ال‌ایکس و پارس.',
    specs: [
      ['تطبيقات', 'پژو ۴۰۵ جی‌ال‌ایکس / پارس'],
      ['جنس لنت', 'نیمه‌فلزی'],
      ['تعداد در بسته', '۱ ستاده'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['peugeot', '405', 'glx'],
      ['peugeot', 'pars', 'lx'],
    ],
  },
  {
    slug: 'oil-filter-pride-sarkan',
    name: 'فیلتر روغن موتور پراید',
    brand: 'سرکان',
    categorySlug: 'engine-oil-filters',
    price: 165000,
    stock: 80,
    packaging: 'BOX',
    image: IMAGE('service.svg'),
    description: 'فیلتر روغن موتور برند سرکان، نوع کاغذی، برای پراید (۱۳۱، ۱۳۲ و ۱۱۱).',
    specs: [
      ['تطبيقات', 'پراید ۱۳۱ / ۱۳۲ / ۱۱۱'],
      ['جنس فیلتر', 'کاغذی'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۳ ماه'],
    ],
    vehicles: [
      ['pride', '131', 'sedan'],
      ['pride', '132', 'sedan'],
      ['pride', '111', 'hatchback'],
    ],
  },
  {
    slug: 'air-filter-206-safil',
    name: 'فیلتر هوا پژو ۲۰۶',
    brand: 'سافیلتر',
    categorySlug: 'engine-air-filters',
    price: 340000,
    compareAt: 420000,
    stock: 2,
    packaging: 'BOX',
    image: IMAGE('service.svg'),
    description: 'فیلتر هوا برند سافیلتر، نوع کاغذی، برای پژو ۲۰۶ تمام تایپ‌ها.',
    specs: [
      ['تطبيقات', 'پژو ۲۰۶ (تمام تایپ‌ها)'],
      ['جنس فیلتر', 'کاغذی'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۶ ماه'],
    ],
    vehicles: [
      ['peugeot', '206', 'type-2'],
      ['peugeot', '206', 'type-3'],
      ['peugeot', '206', 'type-5'],
      ['peugeot', '206', 'sd-v8'],
      ['peugeot', '206', 'sd-v9'],
    ],
  },
  {
    slug: 'cabin-filter-dena-safil',
    name: 'فیلتر هوای کابین دنا پلاس',
    brand: 'سافیلتر',
    categorySlug: 'cabin-air-filters',
    price: 395000,
    stock: 25,
    packaging: 'BOX',
    image: IMAGE('service.svg'),
    description: 'فیلتر هوای کابین برند سافیلتر، نوع کربن فعال، برای دنا پلاس (همه تایپ‌ها).',
    specs: [
      ['تطبيقات', 'دنا پلاس (همه تایپ‌ها)'],
      ['جنس فیلتر', 'کربن فعال'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۶ ماه'],
    ],
    vehicles: [
      ['dena', 'plus', 'ef7'],
      ['dena', 'plus', 'turbo'],
      ['dena', 'plus', 'turbo-automatic'],
    ],
  },
  {
    slug: 'spark-plug-iridium-ngk',
    name: 'شمع موتور ایریدیوم NGK (بسته ۴ عددی)',
    brand: 'انجی‌ کی',
    categorySlug: 'spark-plugs',
    price: 980000,
    compareAt: 1150000,
    stock: 12,
    packaging: 'PACK',
    qtyPerPackage: 4,
    image: IMAGE('service.svg'),
    description: 'شمع موتور برند NGK، نوع ایریدیوم، فاصله الکترود ۰٫۸ میلی‌متر، بسته ۴ عددی، برای پژو ۲۰۶ و سمند.',
    specs: [
      ['مدل شمع', 'BKR6E (ایریدیوم)'],
      ['تعداد در بسته', '۴ عدد'],
      ['فاصله الکترود', '۰٫۸ میلی‌متر'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['peugeot', '206', 'type-2'],
      ['peugeot', '206', 'type-3'],
      ['peugeot', '206', 'type-5'],
      ['samand', 'lx', 'ef7'],
      ['dena', 'plus', 'ef7'],
    ],
  },
  {
    slug: 'timing-belt-kit-206-gates',
    name: 'کیت تسمه تایم پژو ۲۰۶',
    brand: 'گیتس',
    categorySlug: 'timing-belt-kits',
    price: 4650000,
    compareAt: 5300000,
    stock: 3,
    packaging: 'BOX',
    image: IMAGE('timing-belt.svg'),
    description: 'کیت تسمه تایم برند Gates، شامل تسمه، بلبرینگ‌ها و گسکت، برای پژو ۲۰۶ تمام تایپ‌ها.',
    specs: [
      ['تطبيقات', 'پژو ۲۰۶ (تمام تایپ‌ها)'],
      ['محتوای کیت', 'تسمه، بلبرینگ، گسکت'],
      ['تعداد در بسته', '۱ کیت'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['peugeot', '206', 'type-2'],
      ['peugeot', '206', 'type-3'],
      ['peugeot', '206', 'type-5'],
      ['peugeot', '206', 'sd-v8'],
      ['peugeot', '206', 'sd-v9'],
    ],
  },
  {
    slug: 'shock-front-samand-karn',
    name: 'کمک‌فنر جلو سمند',
    brand: 'کارن',
    categorySlug: 'shock-absorbers-struts',
    price: 3780000,
    stock: 7,
    packaging: 'CARTON',
    image: IMAGE('service.svg'),
    description: 'کمک‌فنر جلو برند کارن، نوع روغنی، برای سمند لکس ای‌اف۷ و سمند سورن.',
    specs: [
      ['تطبيقات', 'سمند لکس ای‌اف۷ / سمند سورن'],
      ['جنس کمک‌فنر', 'روغنی'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۱۸ ماه'],
    ],
    vehicles: [
      ['samand', 'lx', 'ef7'],
      ['samand', 'soren', 'plus'],
    ],
  },
  {
    slug: 'side-mirror-tara-isaco',
    name: 'آینه بغل برقی تارا',
    brand: 'ایساکو',
    categorySlug: 'side-view-mirrors',
    price: 5400000,
    stock: 1,
    packaging: 'BOX',
    image: IMAGE('mirror.svg'),
    description: 'آینه بغل برقی برند ایساکو، شیشه‌ای، برای تارا (دنده‌ای و اتوماتیک).',
    specs: [
      ['تطبيقات', 'تارا (دنده‌ای و اتوماتیک)'],
      ['جنس آینه', 'برقی / شیشه‌ای'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['tara', 'tara', 'manual'],
      ['tara', 'tara', 'automatic'],
    ],
  },
  {
    slug: 'battery-74ah-sepahan',
    name: 'باتری خودرو ۷۴ آمپر سپاهان',
    brand: 'سپاهان',
    categorySlug: 'batteries-cables-terminals',
    price: 8250000,
    stock: 0,
    packaging: 'OTHER',
    image: IMAGE('service.svg'),
    description: 'باتری خودرو برند سپاهان، ظرفیت ۷۴ آمپر/ساعت، تایپ دریاداره‌ای، برای پراید ۱۳۱ و پژو ۴۰۵.',
    specs: [
      ['ظرفیت باتری', '۷۴ آمپر/ساعت'],
      ['تایپ باتری', 'دریاداره‌ای'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['pride', '131', 'sedan'],
      ['peugeot', '405', 'glx'],
    ],
  },
  {
    slug: 'motor-oil-behran-20w50',
    name: 'روغن موتور بهران پیشرو ۲۰W-۵۰',
    brand: 'بهران',
    categorySlug: 'motor-oils',
    price: 1780000,
    stock: 35,
    packaging: 'BOTTLE',
    image: IMAGE('service.svg'),
    description: 'روغن موتور پیشرو برند بهران، کلاس ۲۰W-۵۰، بسته ۴ لیتری، برای انواع موتورهای بنزینی و دیزلی.',
    specs: [
      ['کلاس روغن', '۲۰W-۵۰'],
      ['حجم بسته', '۴ لیتری'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۳ ماه'],
    ],
    vehicles: [],
  },
  {
    slug: 'headlight-206-depo',
    name: 'چراغ جلو پژو ۲۰۶',
    brand: 'دپو',
    categorySlug: 'headlight-assemblies',
    price: 6900000,
    compareAt: 7600000,
    stock: 5,
    packaging: 'BOX',
    image: IMAGE('headlight.svg'),
    description: 'چراغ جلو برند Depo، نوع هالوژن، برای پژو ۲۰۶ تمام تایپ‌ها.',
    specs: [
      ['تطبيقات', 'پژو ۲۰۶ (تمام تایپ‌ها)'],
      ['جنس چراغ', 'هالوژن'],
      ['تعداد در بسته', '۱ عدد'],
      ['گارانتی', '۱۲ ماه'],
    ],
    vehicles: [
      ['peugeot', '206', 'type-2'],
      ['peugeot', '206', 'type-3'],
      ['peugeot', '206', 'type-5'],
    ],
  },
]

async function skuFor(categoryCode: string | undefined): Promise<string> {
  const prefix = (categoryCode ?? 'PRT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'PRT'
  for (let attempt = 0; attempt < 40; attempt++) {
    const sku = `${prefix}-${randomInt(100, 1000)}`
    const exists = await prisma.product.findUnique({ where: { sku }, select: { id: true } })
    if (!exists) return sku
  }
  throw new Error('sku generation failed')
}

async function variantId(makeSlug: string, modelSlug: string, variantSlug: string): Promise<string> {
  const v = await prisma.vehicleVariant.findFirst({
    where: { slug: variantSlug, model: { slug: modelSlug, make: { slug: makeSlug } } },
    select: { id: true },
  })
  if (!v) throw new Error(`variant not found: ${makeSlug}/${modelSlug}/${variantSlug}`)
  return v.id
}

async function main() {
  for (const p of PRODUCTS) {
    const category = await prisma.category.findUnique({
      where: { slug: p.categorySlug },
      select: { id: true, code: true },
    })
    if (!category) throw new Error(`category not found: ${p.categorySlug}`)
    const sku = await skuFor(category.code ?? 'PRT')
    const fitmentIds = p.vehicles ? await Promise.all(p.vehicles.map(([m, mo, v]) => variantId(m, mo, v))) : []
    const packagePrice = p.qtyPerPackage ? Math.round(p.price * p.qtyPerPackage) : p.price
    const existing = await prisma.product.findUnique({ where: { slug: p.slug }, select: { id: true, sku: true } })
    const images = [{ url: p.image, position: 0 }, ...(p.images ?? []).map((url, i) => ({ url, position: i + 1 }))]
    const base = {
      name: p.name,
      brand: p.brand,
      price: p.price,
      compareAt: p.compareAt ?? null,
      stock: p.stock,
      packaging: p.packaging as any,
      quantityPerPackage: p.qtyPerPackage ?? null,
      packagePrice,
      image: p.image,
      description: p.description,
      status: 'ACTIVE' as ProductStatus,
      condition: 'NEW' as ProductCondition,
      tags: [],
      categoryId: category.id,
    }
    const createNested = {
      fitments: { create: fitmentIds.map((id) => ({ variantId: id })) },
      specifications: { create: p.specs.map(([name, value]) => ({ name, value })) },
      images: { create: images },
    }
    const updateNested = {
      fitments: { deleteMany: {}, create: fitmentIds.map((id) => ({ variantId: id })) },
      specifications: { deleteMany: {}, create: p.specs.map(([name, value]) => ({ name, value })) },
      images: { deleteMany: {}, create: images },
    }
    if (existing) {
      await prisma.product.update({ where: { id: existing.id }, data: { ...base, ...updateNested, sku: existing.sku } })
    } else {
      await prisma.product.create({ data: { ...base, ...createNested, sku, slug: p.slug } })
    }
    console.log(`seed: ${p.slug} sku=${sku}`)
  }
  const count = await prisma.product.count()
  console.log(`done: ${count} products total`)
}

main().finally(() => prisma.$disconnect())
