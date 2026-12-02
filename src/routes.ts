import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma, type PrismaClient, type User } from '@prisma/client'
import { randomInt, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { fail, hashPassword, verifyPassword, hashToken, newToken } from './security.js'
import * as v from './validation.js'
import { registerProductImageRoute } from './storage.js'
import { publicProductWhere, availableProductWhere, liveProductWhere, userSelect, productInclude, orderInclude, jsonValue, atomic, createOrder, changeOrderStatus, vendorOrder, deleteProduct } from './marketplace.js'
import { buildCategoryTree, descendantIds, isCategoryCode, categoryCodeLevel, categoryCodeParent, nextCategoryCode, MAX_CATEGORY_DEPTH, type CategoryRow } from './categories.js'

declare module 'fastify' { interface FastifyRequest { user: User | null; sessionHash: string | null } }

export async function marketplaceRoutes(app: FastifyInstance, db: PrismaClient) {
  app.decorateRequest('user', null)
  app.decorateRequest('sessionHash', null)
  const auth = async (request: FastifyRequest) => {
    const header = request.headers.authorization
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) return fail(401, 'برای ادامه وارد حساب شوید')
    const tokenHash = hashToken(header.slice(7))
    const session = await db.session.findUnique({ where: { tokenHash }, include: { user: true } })
    if (!session || session.expiresAt <= new Date()) return fail(401, 'نشست شما منقضی شده است؛ دوباره وارد شوید')
    if (session.user.status === 'SUSPENDED') return fail(403, 'حساب شما تعلیق شده است')
    request.user = session.user
    request.sessionHash = tokenHash
  }
  const vendor = async (r: FastifyRequest) => {
    await auth(r)
    if (r.user!.role !== 'VENDOR' || r.user!.status !== 'ACTIVE') fail(403, 'دسترسی فقط برای فروشنده تأییدشده مجاز است')
  }
  const admin = async (r: FastifyRequest) => { await auth(r); if (r.user!.role !== 'ADMIN' || r.user!.status !== 'ACTIVE') fail(403, 'دسترسی مدیر الزامی است') }
  await registerProductImageRoute(app, admin)
  const authorized = { preHandler: auth }
  const vendorOnly = { preHandler: vendor }
  const adminOnly = { preHandler: admin }
  const params = (r: FastifyRequest) => z.object({ id: v.id }).parse(r.params).id
  const send = jsonValue
  const sessionFor = async (user: Pick<User, 'id'>) => {
    const token = newToken()
    await db.session.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 7 * 86400000) } })
    const safe = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: userSelect })
    return { token, user: safe }
  }
  // Fixed-window, bounded in-memory throttling before any expensive scrypt work.
  const attempts = new Map<string, { count: number; until: number }>()
  const throttle = async (r: FastifyRequest) => {
    const now = Date.now()
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key)
    const key = r.ip
    let entry = attempts.get(key)
    if (!entry) {
      if (attempts.size >= 10000) fail(429, 'درخواست‌های زیادی ارسال شده است؛ کمی صبر کنید')
      entry = { count: 0, until: now + 60000 }; attempts.set(key, entry)
    }
    if (++entry.count > 20) fail(429, 'درخواست‌های زیادی ارسال شده است؛ کمی صبر کنید')
  }
  const dummyHash = await hashPassword(randomUUID())

  app.get('/health', async () => ({ status: 'ok', service: 'partly-api' }))
  app.post('/api/auth/register', { preHandler: throttle }, async (r, reply) => {
    const input = v.registration.parse(r.body)
    const passwordHash = await hashPassword(input.password)
    const user = await db.user.create({ data: { name: input.name, phone: input.phone, passwordHash, role: 'CUSTOMER', status: 'ACTIVE' } })
    reply.code(201)
    return sessionFor(user)
  })
  app.post('/api/auth/login', { preHandler: throttle }, async r => {
    const input = v.credentials.parse(r.body)
    const user = await db.user.findUnique({ where: { phone: input.phone } })
    const valid = await verifyPassword(input.password, user?.passwordHash ?? dummyHash)
    if (!valid || !user) return fail(401, 'شماره تلفن یا رمز عبور نادرست است')
    if (user.status === 'SUSPENDED') return fail(403, 'حساب شما تعلیق شده است')
    return sessionFor(user)
  })
  app.get('/api/auth/me', authorized, async r => db.user.findUniqueOrThrow({ where: { id: r.user!.id }, select: userSelect }))
  app.post('/api/auth/logout', authorized, async r => { await db.session.deleteMany({ where: { tokenHash: r.sessionHash! } }); return { message: 'از حساب خارج شدید' } })
  app.patch('/api/account', authorized, async r => {
    const input = v.profile.parse(r.body)
    if (input.shopName !== undefined && r.user!.role !== 'VENDOR') fail(403, 'نام فروشگاه فقط برای فروشنده قابل تنظیم است')
    return db.user.update({ where: { id: r.user!.id }, data: input, select: userSelect })
  })
  // Brand suggestions for the product form; custom brands are still accepted on save.
  app.get('/api/brands', async () => {
    const rows = await db.product.findMany({ where: liveProductWhere, select: { brand: true }, distinct: ['brand'], orderBy: { brand: 'asc' } })
    return rows.map(row => row.brand)
  })
  app.get('/api/vehicle-types', async r => {    const { type } = z.object({ type: z.enum(['CAR', 'MOTORCYCLE', 'TRUCK']).optional() }).parse(r.query)
    return db.vehicleMake.findMany({ where: type ? { type } : undefined, select: { id: true, name: true, slug: true, type: true, logo: true }, orderBy: { name: 'asc' } })
  })
  app.get('/api/vehicles', async r => {
    const { type } = z.object({ type: z.enum(['CAR', 'MOTORCYCLE', 'TRUCK']).optional() }).parse(r.query)
    return db.vehicleMake.findMany({ where: type ? { type } : undefined, orderBy: { name: 'asc' }, include: { models: { orderBy: { name: 'asc' }, include: { variants: { orderBy: { name: 'asc' } } } } } })
  })
  app.get('/api/vehicles/:makeSlug/models', async r => {
    const { makeSlug } = z.object({ makeSlug: v.id }).parse(r.params)
    const make = await db.vehicleMake.findUnique({ where: { slug: makeSlug }, include: { models: { orderBy: { name: 'asc' }, include: { variants: { orderBy: { name: 'asc' } } } } } })
    return make ?? fail(404, 'سازنده خودرو پیدا نشد')
  })
  // Brand pages need model counts for makes that may not be in the chosen set yet.
  app.get('/api/vehicle-makes/summary', async r => {
    const { type } = z.object({ type: z.enum(['CAR', 'MOTORCYCLE', 'TRUCK']).default('CAR') }).parse(r.query)
    return db.vehicleMake.findMany({
      where: { type }, orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true, faName: true, enName: true, logo: true, _count: { select: { models: true } } },
    })
  })
  const categoryTree = async (productWhere?: Prisma.ProductWhereInput) => {
    const rows = await db.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: productWhere ? { where: productWhere } : true } } },
    })
    return buildCategoryTree(rows.map(row => ({
      id: row.id, parentId: row.parentId, code: row.code, name: row.name, slug: row.slug,
      description: row.description, icon: row.icon, sortOrder: row.sortOrder,
      directProductCount: row._count.products,
    })))
  }
  app.get('/api/categories', async () => categoryTree(publicProductWhere))
  const categoryScope = async (value: string): Promise<Prisma.ProductWhereInput> => {
    // Selecting a branch must include every nested sub-branch, not only the exact node.
    const rows = await db.category.findMany({ select: { id: true, parentId: true, slug: true, code: true } })
    const match = rows.find(row => row.slug === value || row.id === value || row.code === value)
    if (!match) return { category: { OR: [{ slug: value }, { id: value }] } }
    return { categoryId: { in: descendantIds(rows, match.id) } }
  }
  const productFilter = async (input: z.infer<typeof v.query>, variantId?: string): Promise<Prisma.ProductWhereInput> => {
    let variant: Prisma.VehicleVariantWhereInput = {
      ...(variantId ? { id: variantId } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.makeId || input.vehicleType ? { model: {
        ...(input.makeId ? { makeId: input.makeId } : {}),
        ...(input.vehicleType ? { make: { type: input.vehicleType } } : {}),
      } } : {}),
    }
    if (input.year !== undefined) {
      // Only explicit trim-level Gregorian years establish fitment; model production dates do not.
      const candidates = await db.vehicleVariant.findMany({ where: variant, select: { id: true, years: true } })
      const year = input.year
      const ids = candidates.filter(({ years }) => {
        const range = years?.trim().match(/^(\d{4})(?:\s*[-–—]\s*(\d{4}))?$/)
        if (!range) return false
        const from = Number(range[1]), to = Number(range[2] ?? range[1])
        return from >= 1886 && to <= 2100 && from <= to && from <= year && year <= to
      }).map(({ id }) => id)
      // Keep even an empty IN list: unknown years must never broaden the results.
      variant = { ...variant, id: { in: ids } }
    }
    return { AND: [publicProductWhere,
      ...(input.q ? [{ OR: ['name', 'sku', 'brand'].map(field => ({ [field]: { contains: input.q, mode: 'insensitive' } })) }] : []),
      ...(input.category ? [await categoryScope(input.category)] : []),
      ...(input.condition ? [{ condition: input.condition }] : []),
      ...(input.deals ? [{ compareAt: { gt: db.product.fields.price } }] : []),
      ...(input.available ? [{ stock: { gt: 0 } }] : []),
      ...(input.min !== undefined || input.max !== undefined ? [{ price: { gte: input.min, lte: input.max } }] : []),
      ...(Object.keys(variant).length ? [{ fitments: { some: { variant } } }] : []),
    ] }
  }
  app.get('/api/products', async r => {
    const input = v.query.parse(r.query)
    const where = await productFilter(input, input.variantId)
    if (input.sort === 'best-selling') {
      const rankedIds = await bestSellingIds(where)
      const total = rankedIds.length
      const pageIds = rankedIds.slice((input.page - 1) * input.limit, input.page * input.limit)
      const found = await db.product.findMany({ where: { id: { in: pageIds } }, include: productInclude })
      const products = pageIds.map(id => found.find(product => product.id === id)).filter(Boolean)
      return send({ products, total, page: input.page, pages: Math.ceil(total / input.limit) })
    }
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = input.sort === 'newest'
      ? [{ createdAt: 'desc' }, { id: 'asc' }]
      : input.sort === 'discount'
        ? [{ compareAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]
        : [{ price: input.sort === 'price-asc' ? 'asc' : 'desc' }, { id: 'asc' }]
    const [products, total] = await db.$transaction([db.product.findMany({ where, include: productInclude, orderBy, take: input.limit, skip: (input.page - 1) * input.limit }), db.product.count({ where })])
    return send({ products, total, page: input.page, pages: Math.ceil(total / input.limit) })
  })
  // Homepage merchandising: deals, best sellers, newest, top brands and categories in one request.
  app.get('/api/home', async () => {
    const rankedIds = await bestSellingIds(availableProductWhere)
    const [deals, newest, bestPool, brandRows, categories] = await Promise.all([
      db.product.findMany({ where: { AND: [availableProductWhere, { compareAt: { gt: db.product.fields.price } }] }, include: productInclude, orderBy: { createdAt: 'desc' }, take: 8 }),
      db.product.findMany({ where: availableProductWhere, include: productInclude, orderBy: { createdAt: 'desc' }, take: 8 }),
      db.product.findMany({ where: { AND: [availableProductWhere, { id: { in: rankedIds.slice(0, 24) } }] }, include: productInclude }),
      db.product.groupBy({ by: ['brand'], where: availableProductWhere, _count: { brand: true }, orderBy: { _count: { brand: 'desc' } }, take: 12 }),
      categoryTree(availableProductWhere),
    ])
    const bestSellers = rankedIds.slice(0, 8).map(id => bestPool.find(product => product.id === id)).filter(Boolean)
    return send({ deals, bestSellers, newest, brands: brandRows.map(row => ({ name: row.brand, count: row._count.brand })), categories: categories.filter(node => (node.productCount ?? 0) > 0).slice(0, 12) })
  })
  app.get('/api/products/:slug/related', async r => {
    const { slug } = z.object({ slug: v.id }).parse(r.params)
    const product = await db.product.findFirst({ where: { AND: [publicProductWhere, { slug }] }, select: { id: true, categoryId: true, fitments: { select: { variantId: true }, take: 1 } } })
    if (!product) return fail(404, 'کالا پیدا نشد')
    const variantId = product.fitments[0]?.variantId
    const [related, sameVehicle] = await Promise.all([
      db.product.findMany({ where: { AND: [publicProductWhere, { categoryId: product.categoryId, id: { not: product.id } }] }, include: productInclude, orderBy: { createdAt: 'desc' }, take: 8 }),
      variantId ? db.product.findMany({ where: { AND: [publicProductWhere, { id: { not: product.id }, fitments: { some: { variantId } } }] }, include: productInclude, orderBy: { createdAt: 'desc' }, take: 8 }) : [],
    ])
    return send({ related, sameVehicle })
  })
  app.get('/api/products/:slug', async r => {
    const { slug } = z.object({ slug: v.id }).parse(r.params)
    const product = await db.product.findFirst({ where: { AND: [publicProductWhere, { slug }] }, include: productInclude })
    return send(product ?? fail(404, 'کالا پیدا نشد'))
  })
  app.get('/api/catalog/:variantId', async r => {
    const { variantId } = z.object({ variantId: v.id }).parse(r.params)
    const input = v.query.parse(r.query)
    const vehicle = await db.vehicleVariant.findUnique({ where: { id: variantId }, include: { model: { include: { make: true } } } })
    if (!vehicle) return fail(404, 'مدل خودرو پیدا نشد')
    const where = await productFilter(input, variantId)
    const [products, categories] = await Promise.all([
      db.product.findMany({ where, include: productInclude, orderBy: { createdAt: 'desc' } }),
      db.category.findMany({ where: { products: { some: { AND: [publicProductWhere, { fitments: { some: { variantId } } }] } } }, orderBy: { sortOrder: 'asc' } }),
    ])
    return send({ vehicle, products, categories })
  })
  app.get('/api/search', async r => {
    const { q, type } = z.object({ q: z.string().trim().max(200).optional(), type: z.string().max(30).optional() }).parse(r.query)
    if (!q) return { products: [], vehicles: [] }
    const [products, vehicles] = await Promise.all([
      db.product.findMany({ where: await productFilter(v.query.parse({ q })), take: 8, include: productInclude }),
      type === 'products' ? [] : db.vehicleVariant.findMany({ where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { model: { name: { contains: q, mode: 'insensitive' } } }] }, take: 8, include: { model: { include: { make: true } } } }),
    ])
    return send({ products, vehicles })
  })

  app.get('/api/orders', authorized, async r => send(await db.order.findMany({ where: { userId: r.user!.id }, include: orderInclude, orderBy: { createdAt: 'desc' } })))
  app.post('/api/orders', authorized, async (r, reply) => {
    const input = v.checkout.parse(r.body)
    const order = await createOrder(db, r.user!.id, input)
    reply.code(201); return send(order)
  })
  app.get('/api/orders/:id', authorized, async r => {
    const order = await db.order.findUnique({ where: { id: params(r) }, include: orderInclude })
    if (!order) return fail(404, 'سفارش پیدا نشد')
    if (r.user!.role === 'ADMIN' || order.userId === r.user!.id) return send(order)
    if (r.user!.role === 'VENDOR' && r.user!.status === 'ACTIVE' && order.items.some(i => i.vendorId === r.user!.id)) return send(vendorOrder(order, r.user!.id))
    return fail(404, 'سفارش پیدا نشد')
  })

  app.get('/api/vendor/products', vendorOnly, async r => send(await db.product.findMany({ where: { vendorId: r.user!.id, deletedAt: null }, include: productInclude, orderBy: { createdAt: 'desc' } })))
  const galleryOf = (cover: string, extras: string[] = []) => [cover, ...extras.filter(u => u !== cover)]
  const validateRelations = async (tx: Prisma.TransactionClient, input: { categoryId?: string; variantIds?: string[] }) => {
    if (input.categoryId && !await tx.category.findUnique({ where: { id: input.categoryId } })) fail(400, 'دسته‌بندی معتبر نیست')
    if (input.variantIds && (new Set(input.variantIds).size !== input.variantIds.length || await tx.vehicleVariant.count({ where: { id: { in: input.variantIds } } }) !== input.variantIds.length)) fail(400, 'مدل‌های خودرو معتبر نیستند')
  }
  // Product codes are category code + a random three-digit suffix chosen from unused values.
  const generateSku = async (tx: Prisma.TransactionClient, categoryId: string) => {
    const category = await tx.category.findUnique({ where: { id: categoryId }, select: { code: true, slug: true } })
    if (!category) return fail(400, 'دسته‌بندی معتبر نیست')
    const prefix = category.code ?? (category.slug.replace(/[^a-zA-Z0-9]+/g, '').toUpperCase().slice(0, 8) || 'PRT')
    for (let attempt = 0; attempt < 40; attempt++) {
      const sku = `${prefix}-${randomInt(100, 1000)}`
      if (!await tx.product.findUnique({ where: { sku }, select: { id: true } })) return sku
    }
    return fail(409, 'تولید کد کالا ناموفق بود؛ دوباره تلاش کنید')
  }
  // A discount is only meaningful when the original price is above the sale price.
  const assertDiscount = (price: number, compareAt?: number | null) => {
    if (compareAt != null && compareAt <= price) fail(400, 'قیمت قبل از تخفیف باید بیشتر از قیمت فروش باشد')
  }
  // Ranks visible products by the quantity actually ordered, then keeps the public filter.
  const bestSellingIds = async (where: Prisma.ProductWhereInput) => {
    const ranked = await db.orderItem.groupBy({
      by: ['productId'], where: { status: { not: 'CANCELLED' } }, _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
    })
    const ids = ranked.map(row => row.productId)
    if (!ids.length) return []
    const visible = await db.product.findMany({ where: { AND: [where, { id: { in: ids } }] }, select: { id: true } })
    const visibleIds = new Set(visible.map(row => row.id))
    return ids.filter(id => visibleIds.has(id))
  }
  app.post('/api/vendor/products', vendorOnly, async (r, reply) => {
    const input = v.listing.parse(r.body)
    assertDiscount(input.price, input.compareAt)
    const result = await atomic(db, async tx => {
      await validateRelations(tx, input)
      const { variantIds, images, ...data } = input
      return tx.product.create({ data: { ...data, sku: await generateSku(tx, input.categoryId), slug: `product-${randomUUID()}`, tags: [], vendorId: r.user!.id, status: 'PENDING', fitments: { create: variantIds.map(variantId => ({ variantId })) }, images: { create: galleryOf(data.image, images).map((url, position) => ({ url, position })) } }, include: productInclude })
    })
    reply.code(201); return send(result)
  })
  app.patch('/api/vendor/products/:id', vendorOnly, async r => {
    const productId = params(r), input = v.listingPatch.parse(r.body)
    return send(await atomic(db, async tx => {
      const product = await tx.product.findFirst({ where: { id: productId, vendorId: r.user!.id, deletedAt: null } })
      if (!product) return fail(404, 'کالا پیدا نشد')
      if (input.price !== undefined || input.compareAt !== undefined) {
        const nextPrice = input.price ?? Number(product.price)
        const nextCompareAt = input.compareAt !== undefined ? input.compareAt : (product.compareAt ? Number(product.compareAt) : null)
        assertDiscount(nextPrice, nextCompareAt)
      }
      await validateRelations(tx, input)
      // Codes are generated once and stay stable across edits.
      const { variantIds, images, image, ...data } = input
      const stockOnly = Object.keys(input).every(k => k === 'stock')
      const updates: Prisma.ProductUpdateInput = { ...data, ...(stockOnly ? {} : { status: 'PENDING' }), ...(variantIds ? { fitments: { create: variantIds.map(variantId => ({ variantId })) } } : {}) }
      // A new cover keeps the rest of the gallery; a new gallery replaces it wholesale.
      if (image !== undefined) updates.image = image
      if (images !== undefined) {
        const cover = image ?? product.image
        updates.images = { deleteMany: {}, create: galleryOf(cover, images).map((url, position) => ({ url, position })) }
      }
      if (variantIds) await tx.productFitment.deleteMany({ where: { productId } })
      return tx.product.update({ where: { id: productId }, data: updates, include: productInclude })
    }))
  })
  app.delete('/api/vendor/products/:id', vendorOnly, async r => send(await deleteProduct(db, params(r), r.user!.id)))
  app.get('/api/vendor/orders', vendorOnly, async r => {
    const orders = await db.order.findMany({ where: { items: { some: { vendorId: r.user!.id } } }, include: orderInclude, orderBy: { createdAt: 'desc' } })
    return send(orders.map(o => vendorOrder(o, r.user!.id)))
  })
  app.patch('/api/vendor/orders/:id', vendorOnly, async r => send(vendorOrder(await changeOrderStatus(db, params(r), v.orderStatus.parse(r.body).status, r.user!.id), r.user!.id)))
  // ------------------------------------------------------------------
  // Dashboard analytics shared by the vendor and administrator consoles.
  // Every query is bounded so the overview stays cheap on large catalogs.
  // ------------------------------------------------------------------
  const DASHBOARD_DAYS = 14
  const dayStart = (value: Date) => { const copy = new Date(value); copy.setHours(0, 0, 0, 0); return copy }
  const dayKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  const dashboardWindowStart = () => { const start = dayStart(new Date()); start.setDate(start.getDate() - (DASHBOARD_DAYS - 1)); return start }
  type SeriesItem = { price: Prisma.Decimal; quantity: number; status: string }
  /** Daily order count and booked sales for the trailing window, oldest first. */
  const buildSeries = (orders: { createdAt: Date; items: SeriesItem[] }[]) => {
    const start = dashboardWindowStart()
    const buckets = new Map<string, { date: string; orders: number; revenue: number }>()
    for (let index = 0; index < DASHBOARD_DAYS; index++) {
      const day = new Date(start); day.setDate(start.getDate() + index)
      buckets.set(dayKey(day), { date: dayKey(day), orders: 0, revenue: 0 })
    }
    for (const order of orders) {
      const bucket = buckets.get(dayKey(new Date(order.createdAt)))
      if (!bucket) continue
      bucket.orders += 1
      for (const item of order.items) if (item.status !== 'CANCELLED') bucket.revenue += Number(item.price) * item.quantity
    }
    return [...buckets.values()]
  }
  const topProductsOf = (items: { productId: string; name: string; price: Prisma.Decimal; quantity: number }[], take = 5) => {
    const grouped = new Map<string, { id: string; name: string; sold: number; revenue: number }>()
    for (const item of items) {
      const entry = grouped.get(item.productId) ?? { id: item.productId, name: item.name, sold: 0, revenue: 0 }
      entry.sold += item.quantity
      entry.revenue += Number(item.price) * item.quantity
      grouped.set(item.productId, entry)
    }
    return [...grouped.values()].sort((a, b) => b.revenue - a.revenue).slice(0, take)
  }
  const countStatuses = (groups: { status: string; _count: { _all: number } }[]) => Object.fromEntries(groups.map(group => [group.status, group._count._all]))
  const queueProductSelect = { id: true, name: true, sku: true, price: true, image: true, updatedAt: true, vendor: { select: { name: true, shopName: true } } } as const
  const lowStockSelect = { id: true, name: true, sku: true, stock: true, image: true } as const

  app.get('/api/vendor/dashboard', vendorOnly, async r => {
    const vendorId = r.user!.id
    const [products, orders, lowStock, deliveredItems, recentOrders, pendingProducts, pendingItems, lowStockItems, statusGroups, windowOrders] = await Promise.all([
      db.product.count({ where: { vendorId, deletedAt: null } }),
      db.order.count({ where: { items: { some: { vendorId } } } }),
      db.product.count({ where: { vendorId, deletedAt: null, stock: { lte: 5 } } }),
      db.orderItem.findMany({ where: { vendorId, status: 'DELIVERED' }, select: { productId: true, name: true, price: true, quantity: true } }),
      db.order.findMany({ where: { items: { some: { vendorId } } }, take: 5, orderBy: { createdAt: 'desc' }, include: orderInclude }),
      db.product.count({ where: { vendorId, deletedAt: null, status: 'PENDING' } }),
      db.product.findMany({ where: { vendorId, deletedAt: null, status: 'PENDING' }, take: 6, orderBy: { updatedAt: 'desc' }, select: queueProductSelect }),
      db.product.findMany({ where: { vendorId, deletedAt: null, stock: { lte: 5 } }, take: 5, orderBy: { stock: 'asc' }, select: lowStockSelect }),
      db.orderItem.groupBy({ by: ['status'], where: { vendorId }, _count: { _all: true } }),
      db.order.findMany({ where: { items: { some: { vendorId } }, createdAt: { gte: dashboardWindowStart() } }, select: { createdAt: true, items: { select: { price: true, quantity: true, status: true, vendorId: true } } } }),
    ])
    const revenue = deliveredItems.reduce((sum, item) => sum.add(item.price.mul(item.quantity)), new Prisma.Decimal(0))
    const series = buildSeries(windowOrders.map(order => ({ createdAt: order.createdAt, items: order.items.filter(item => item.vendorId === vendorId) })))
    return send({
      stats: { products, orders, lowStock, revenue, pendingProducts },
      series,
      statusCounts: countStatuses(statusGroups),
      recentOrders: recentOrders.map(order => vendorOrder(order, vendorId)),
      pending: pendingItems.map(item => ({ id: item.id, name: item.name, sku: item.sku, price: item.price, image: item.image, updatedAt: item.updatedAt, owner: item.vendor?.shopName || item.vendor?.name || '' })),
      lowStockItems,
      topProducts: topProductsOf(deliveredItems),
      approvals: [],
    })
  })

  app.get('/api/admin/users', adminOnly, async () => db.user.findMany({ select: userSelect, orderBy: { createdAt: 'desc' } }))
  app.patch('/api/admin/users/:id', adminOnly, async r => {
    const userId = params(r), input = v.adminUserPatch.parse(r.body)
    return atomic(db, async tx => {
      const user = await tx.user.findUnique({ where: { id: userId } })
      if (!user) return fail(404, 'کاربر پیدا نشد')
      // Administrators manage their own details through /api/account.
      if (user.role === 'ADMIN') fail(403, 'تغییر حساب مدیر از این مسیر مجاز نیست')
      if (input.shopName !== undefined && user.role !== 'VENDOR') fail(403, 'نام فروشگاه فقط برای فروشنده مجاز است')
      // PENDING only makes sense for a vendor waiting on approval.
      if (input.status === 'PENDING' && user.role !== 'VENDOR') fail(400, 'وضعیت در انتظار فقط برای فروشنده مجاز است')
      const { status, ...profile } = input
      const result = await tx.user.update({ where: { id: userId }, data: { ...profile, ...(status ? { status } : {}) }, select: userSelect })
      if (status && status !== 'ACTIVE') await tx.session.deleteMany({ where: { userId } })
      return result
    })
  })
  app.get('/api/admin/products', adminOnly, async () => send(await db.product.findMany({ where: { deletedAt: null }, include: productInclude, orderBy: { createdAt: 'desc' } })))
  // Store-owned catalog entries have no vendor, so they bypass vendor moderation.
  app.post('/api/admin/products', adminOnly, async (r, reply) => {
    const input = v.listing.parse(r.body)
    assertDiscount(input.price, input.compareAt)
    const result = await atomic(db, async tx => {
      await validateRelations(tx, input)
      const { variantIds, images, ...data } = input
      return tx.product.create({ data: { ...data, sku: await generateSku(tx, input.categoryId), slug: `product-${randomUUID()}`, tags: [], vendorId: null, status: 'ACTIVE', fitments: { create: variantIds.map(variantId => ({ variantId })) }, images: { create: galleryOf(data.image, images).map((url, position) => ({ url, position })) } }, include: productInclude })
    })
    reply.code(201); return send(result)
  })
  app.patch('/api/admin/products/:id', adminOnly, async r => {
    const productId = params(r)
    const body = (r.body ?? {}) as Record<string, unknown>
    // The console queues send `{ status }` alone; that stays a moderation shortcut.
    if (Object.keys(body).length === 1 && 'status' in body) {
      const { status } = z.object({ status: z.enum(['ACTIVE', 'PENDING', 'REJECTED']) }).strict().parse(body)
      return send(await atomic(db, async tx => {
        const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, include: { vendor: true } })
        if (!product) return fail(404, 'کالا پیدا نشد')
        if (status === 'ACTIVE' && product.vendor && (product.vendor.status !== 'ACTIVE' || product.vendor.role !== 'VENDOR')) fail(409, 'ابتدا فروشنده را تأیید کنید')
        return tx.product.update({ where: { id: product.id }, data: { status }, include: productInclude })
      }))
    }
    // Full edit: administrators may correct any listing, including store-owned
    // ones, without sending it back through moderation.
    const input = v.listingPatch.parse(body)
    return send(await atomic(db, async tx => {
      const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null } })
      if (!product) return fail(404, 'کالا پیدا نشد')
      if (input.price !== undefined || input.compareAt !== undefined) {
        const nextPrice = input.price ?? Number(product.price)
        const nextCompareAt = input.compareAt !== undefined ? input.compareAt : (product.compareAt ? Number(product.compareAt) : null)
        assertDiscount(nextPrice, nextCompareAt)
      }
      await validateRelations(tx, input)
      const { variantIds, images, image, ...data } = input
      const updates: Prisma.ProductUpdateInput = { ...data }
      // A new cover keeps the rest of the gallery; a new gallery replaces it wholesale.
      if (image !== undefined) updates.image = image
      if (images !== undefined) {
        const cover = image ?? product.image
        updates.images = { deleteMany: {}, create: galleryOf(cover, images).map((url, position) => ({ url, position })) }
      }
      if (variantIds) {
        await tx.productFitment.deleteMany({ where: { productId } })
        updates.fitments = { create: variantIds.map(variantId => ({ variantId })) }
      }
      return tx.product.update({ where: { id: productId }, data: updates, include: productInclude })
    }))
  })
  app.delete('/api/admin/products/:id', adminOnly, async r => send(await deleteProduct(db, params(r))))
  app.get('/api/admin/orders', adminOnly, async () => send(await db.order.findMany({ include: orderInclude, orderBy: { createdAt: 'desc' } })))
  app.patch('/api/admin/orders/:id', adminOnly, async r => send(await changeOrderStatus(db, params(r), v.orderStatus.parse(r.body).status)))
  app.get('/api/admin/dashboard', adminOnly, async () => {
    const monthStart = new Date(Date.now() - 30 * 86400000)
    const [users, vendors, products, orders, pendingProducts, lowStock, deliveredItems, recentOrders, pendingItems, lowStockItems, approvals, newUsers, statusGroups, windowOrders] = await Promise.all([
      db.user.count(), db.user.count({ where: { role: 'VENDOR' } }), db.product.count({ where: liveProductWhere }), db.order.count(), db.product.count({ where: { deletedAt: null, status: 'PENDING' } }),
      db.product.count({ where: { deletedAt: null, stock: { lte: 5 } } }),
      db.orderItem.findMany({ where: { status: 'DELIVERED' }, select: { productId: true, name: true, price: true, quantity: true } }),
      db.order.findMany({ take: 5, orderBy: { createdAt: 'desc' }, include: orderInclude }),
      db.product.findMany({ where: { deletedAt: null, status: 'PENDING' }, take: 6, orderBy: { updatedAt: 'desc' }, select: queueProductSelect }),
      db.product.findMany({ where: { deletedAt: null, stock: { lte: 5 } }, take: 5, orderBy: { stock: 'asc' }, select: lowStockSelect }),
      db.user.findMany({ where: { role: 'VENDOR', status: 'PENDING' }, take: 5, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, shopName: true, phone: true } }),
      db.user.count({ where: { createdAt: { gte: monthStart } } }),
      db.order.groupBy({ by: ['status'], _count: { _all: true } }),
      db.order.findMany({ where: { createdAt: { gte: dashboardWindowStart() } }, select: { createdAt: true, items: { select: { price: true, quantity: true, status: true } } } }),
    ])
    const revenue = deliveredItems.reduce((sum, item) => sum.add(item.price.mul(item.quantity)), new Prisma.Decimal(0))
    return send({
      stats: { users, vendors, products, orders, pendingProducts, revenue, lowStock, newUsers },
      series: buildSeries(windowOrders),
      statusCounts: countStatuses(statusGroups),
      recentOrders,
      pending: pendingItems.map(item => ({ id: item.id, name: item.name, sku: item.sku, price: item.price, image: item.image, updatedAt: item.updatedAt, owner: item.vendor?.shopName || item.vendor?.name || 'فروشگاه پلاک ۲' })),
      lowStockItems,
      topProducts: topProductsOf(deliveredItems),
      approvals,
    })
  })
  app.get('/api/admin/categories', adminOnly, async () => categoryTree(liveProductWhere))
  app.get('/api/admin/categories/:id', adminOnly, async r => {
    const category = await db.category.findUnique({ where: { id: params(r) }, include: { children: true } })
    return category ?? fail(404, 'دسته‌بندی پیدا نشد')
  })
  type CategoryLite = { id: string; parentId: string | null; code: string | null; sortOrder: number; name: string }
  const categoryChildren = (rows: CategoryLite[], parentId: string) => rows.filter(row => row.parentId === parentId)
  const categorySubtreeHeight = (rows: CategoryLite[], id: string): number => {
    const children = categoryChildren(rows, id)
    return 1 + (children.length ? Math.max(...children.map(child => categorySubtreeHeight(rows, child.id))) : 0)
  }
  // Walks upwards from (and including) the immediate parent, rejecting cycles on the way.
  const categoryAncestry = async (tx: Prisma.TransactionClient, parentId: string | null, categoryId?: string) => {
    const seen = new Set(categoryId ? [categoryId] : [])
    const chain: { id: string; parentId: string | null; code: string | null }[] = []
    let current = parentId
    while (current) {
      if (seen.has(current)) return fail(400, 'ساختار دسته‌بندی نباید چرخه داشته باشد')
      seen.add(current)
      const parent = await tx.category.findUnique({ where: { id: current }, select: { id: true, parentId: true, code: true } })
      if (!parent) return fail(400, 'دسته‌بندی والد پیدا نشد')
      chain.push(parent)
      current = parent.parentId
    }
    return chain
  }
  // Rebuilds codes for a node and every descendant, preserving the two-digit
  // suffix chain below the moved node. Codes are temporarily cleared by the caller.
  const remapCategorySubtree = (rows: CategoryLite[], nodeId: string, nodeCode: string) => {
    const codes = new Map<string, string>([[nodeId, nodeCode]])
    const walk = (parentId: string, newParentCode: string) => {
      const oldParentCode = rows.find(row => row.id === parentId)?.code ?? null
      const used = new Set<string>()
      for (const child of categoryChildren(rows, parentId)) {
        const suffix = child.code && oldParentCode && child.code.startsWith(oldParentCode) ? child.code.slice(oldParentCode.length) : ''
        const kept = /^(?:0[1-9]|[1-9][0-9])$/.test(suffix) && !used.has(newParentCode + suffix)
        const code = kept ? newParentCode + suffix : nextCategoryCode(newParentCode, used)
        if (!code) return fail(400, 'ظرفیت کدهای این شاخه تکمیل شده است')
        used.add(code)
        codes.set(child.id, code)
        walk(child.id, code)
      }
    }
    walk(nodeId, nodeCode)
    return codes
  }
  const prepareCategorySave = async (tx: Prisma.TransactionClient, input: Partial<z.infer<typeof v.category>>, categoryId?: string) => {
    const rows = (await tx.category.findMany({ select: { id: true, parentId: true, code: true, sortOrder: true, name: true } })) as CategoryLite[]
    const existing = categoryId ? rows.find(row => row.id === categoryId) : null
    if (categoryId && !existing) return fail(404, 'دسته‌بندی پیدا نشد')
    const parentId = input.parentId !== undefined ? input.parentId : existing?.parentId ?? null
    const chain = await categoryAncestry(tx, parentId, categoryId)
    const parent = parentId ? rows.find(row => row.id === parentId) : null
    const depth = chain.length + 1
    if (depth > MAX_CATEGORY_DEPTH) return fail(400, `عمق دسته‌بندی حداکثر ${MAX_CATEGORY_DEPTH} سطح است`)
    if (categoryId) {
      const height = categorySubtreeHeight(rows, categoryId)
      if (depth + height - 1 > MAX_CATEGORY_DEPTH) return fail(400, `این شاخه با زیرشاخه‌هایش از ${MAX_CATEGORY_DEPTH} سطح بیشتر می‌شود`)
    }
    const oldCode = existing?.code ?? null
    const parentChanged = !!existing && existing.parentId !== parentId
    let code: string
    if (!parentId) {
      const requested = input.code ?? (oldCode && categoryCodeLevel(oldCode) === 1 ? oldCode : null)
      if (!requested) return fail(400, 'برای دسته‌بندی ریشه کد سه‌رقمی ۱۰۱–۱۹۹ (خودرو) یا ۲۰۱–۲۹۹ (موتورسیکلت) الزامی است')
      if (!isCategoryCode(requested) || categoryCodeLevel(requested) !== 1) return fail(400, 'کد دسته‌بندی ریشه باید سه‌رقمی و در بازه ۱۰۱ تا ۱۹۹ یا ۲۰۱ تا ۲۹۹ باشد')
      code = requested
    } else {
      if (!isCategoryCode(parent?.code)) return fail(400, 'ابتدا برای دسته مادر یک کد معتبر تعیین کنید')
      const parentCode = parent!.code!
      if (input.code) {
        code = input.code
        if (categoryCodeParent(code) !== parentCode || categoryCodeLevel(code) !== depth) {
          return fail(400, `کد زیرشاخه باید «${parentCode}» به‌همراه یک پسوند دو رقمی باشد`)
        }
      } else if (!oldCode || parentChanged) {
        const siblings = categoryChildren(rows, parentId).filter(row => row.id !== categoryId).map(row => row.code)
        const generated = nextCategoryCode(parentCode, siblings)
        if (!generated) return fail(409, 'ظرفیت کدهای این شاخه تکمیل شده است')
        code = generated
      } else {
        if (!isCategoryCode(oldCode) || categoryCodeParent(oldCode) !== parentCode) return fail(400, 'کد فعلی این دسته‌بندی با شاخه مادر همخوانی ندارد')
        code = oldCode
      }
    }
    const remap = categoryId && (code !== oldCode || parentChanged) ? remapCategorySubtree(rows, categoryId, code) : null
    // Hierarchical codes must stay unique across the whole tree.
    const affected = new Set(remap ? remap.keys() : categoryId ? [categoryId] : [])
    const finalCodes = new Set(remap ? remap.values() : [code])
    for (const row of rows) {
      if (affected.has(row.id) || !row.code) continue
      if (finalCodes.has(row.code)) return fail(409, 'این کد دسته‌بندی قبلاً ثبت شده است')
    }
    return { parentId, code, remap }
  }
  const writeCategoryCodes = async (tx: Prisma.TransactionClient, remap: Map<string, string>) => {
    // Clear affected codes first so a renumber can swap suffixes without unique conflicts.
    await tx.category.updateMany({ where: { id: { in: [...remap.keys()] } }, data: { code: null } })
    for (const [id, code] of remap) await tx.category.update({ where: { id }, data: { code } })
  }
  app.post('/api/admin/categories', adminOnly, async (r, reply) => {
    const input = v.category.parse(r.body)
    const result = await atomic(db, async tx => {
      const prepared = await prepareCategorySave(tx, input)
      return tx.category.create({ data: { ...input, parentId: prepared.parentId, code: prepared.code } })
    })
    reply.code(201); return result
  })
  app.patch('/api/admin/categories/:id', adminOnly, async r => {
    const categoryId = params(r), input = v.category.partial().refine(d => Object.keys(d).length > 0).parse(r.body)
    return atomic(db, async tx => {
      const prepared = await prepareCategorySave(tx, input, categoryId)
      if (prepared.remap) await writeCategoryCodes(tx, prepared.remap)
      return tx.category.update({ where: { id: categoryId }, data: { ...input, parentId: prepared.parentId, code: prepared.code } })
    })
  })
  app.delete('/api/admin/categories/:id', adminOnly, async r => {
    const categoryId = params(r)
    return atomic(db, async tx => {
      const category = await tx.category.findUnique({ where: { id: categoryId }, include: { _count: { select: { children: true, products: true } } } })
      if (!category) return fail(404, 'دسته‌بندی پیدا نشد')
      if (category._count.children) return fail(409, 'ابتدا زیرشاخه‌های این دسته‌بندی را جابه‌جا یا حذف کنید')
      if (category._count.products) return fail(409, 'این دسته‌بندی کالا دارد و قابل حذف نیست')
      await tx.category.delete({ where: { id: categoryId } })
      return { id: categoryId, message: 'دسته‌بندی حذف شد' }
    })
  })
}
