import 'dotenv/config'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { buildApp } from '../src/app.js'
import { hashPassword, hashToken } from '../src/security.js'

// Never use DATABASE_URL: tests own only a freshly-created random schema.
const testUrl = process.env.TEST_DATABASE_URL
const cwd = fileURLToPath(new URL('..', import.meta.url))
test('PostgreSQL integration: migrations, seed, auth, moderation, isolation and atomic orders', { skip: !testUrl, timeout: 120000 }, async t => {
  const schema = `pluck_test_${randomUUID().replaceAll('-', '')}`
  const url = new URL(testUrl!)
  url.searchParams.set('schema', schema)
  const db = new PrismaClient({ datasourceUrl: url.toString() })
  t.after(async () => {
    try { await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`) }
    finally { await db.$disconnect() }
  })
  await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
  const cli = (script: string, args: string[]) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: { ...process.env, DATABASE_URL: url.toString(), SEED_DEMO_PASSWORD: '' } })
    assert.equal(result.status, 0, result.stdout + result.stderr)
  }
  cli('node_modules/prisma/build/index.js', ['migrate', 'deploy'])
  cli('node_modules/prisma/build/index.js', ['migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma', '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code'])
  const app = await buildApp({ db })
  t.after(() => app.close())
  const password = `Test-${randomUUID()}`
  const safeKeys = ['address', 'id', 'name', 'phone', 'role', 'shopName', 'status']
  const request = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, token?: string, payload?: Record<string, unknown>, status = 200) => {
    const response = await app.inject({ method, url: `/api${path}`, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}), ...(payload !== undefined ? { payload } : {}) })
    assert.equal(response.statusCode, status, `${method} ${path}: ${response.body}`)
    return response.json()
  }
  const register = (phone: string) => request('POST', '/auth/register', undefined, { name: 'کاربر نمونه', phone, password }, 201)
  const createVendor = async (phone: string, shopName: string) => {
    await db.user.create({ data: { name: 'فروشنده نمونه', phone, passwordHash: await hashPassword(password), role: 'VENDOR', status: 'PENDING', shopName } })
    return request('POST', '/auth/login', undefined, { phone, password })
  }
  const customer = await register('09121111111')
  const stranger = await register('09121111112')
  const vendor = await createVendor('09121111113', 'فروشگاه نمونه')
  const otherVendor = await createVendor('09121111114', 'فروشگاه دوم')
  await db.user.create({ data: { name: 'مدیر', phone: '09121111115', passwordHash: await hashPassword(password), role: 'ADMIN' } })
  const admin = await request('POST', '/auth/login', undefined, { phone: '09121111115', password })

  await t.test('registration/login store only hashes and pending vendors cannot manage listings', async () => {
    assert.deepEqual(Object.keys(customer.user).sort(), safeKeys)
    assert.equal(customer.user.role, 'CUSTOMER')
    assert.equal(vendor.user.status, 'PENDING')
    const stored = await db.user.findUniqueOrThrow({ where: { id: customer.user.id } })
    assert.notEqual(stored.passwordHash, password)
    assert.equal((await db.session.findUniqueOrThrow({ where: { tokenHash: hashToken(customer.token) } })).userId, stored.id)
    await request('POST', '/auth/register', undefined, { name: 'duplicate', phone: '09121111111', password }, 409)
    await request('POST', '/auth/register', undefined, { name: 'privileged', phone: '09121111116', password, role: 'VENDOR' }, 400)
    await request('POST', '/auth/login', undefined, { phone: stored.phone, password: 'wrong-password' }, 401)
    await request('GET', '/vendor/products', vendor.token, undefined, 403)
    await request('PATCH', '/admin/users/' + vendor.user.id, admin.token, { status: 'ACTIVE' })
    await request('PATCH', '/admin/users/' + otherVendor.user.id, admin.token, { status: 'ACTIVE' })
    await request('PATCH', '/account', customer.token, { phone: '09123456789', address: 'تهران' })
  })

  const category = await request('POST', '/admin/categories', admin.token, { name: 'ترمز', slug: 'brakes', code: 300 }, 201)
  const child = await request('POST', '/admin/categories', admin.token, { name: 'لنت', slug: 'pads', parentId: category.id }, 201)
  const make = await db.vehicleMake.create({ data: { name: 'خودروساز', slug: 'test-make', type: 'CAR' } })
  const model = await db.vehicleModel.create({ data: { name: 'مدل', slug: 'test-model', makeId: make.id } })
  const variant = await db.vehicleVariant.create({ data: { name: 'تیپ', slug: 'test-variant', modelId: model.id } })
  const listing = { name: 'لنت ترمز', description: 'توضیحات', price: 850000, stock: 3, brand: 'پارس', categoryId: category.id, image: '/products/brake-pad.svg', condition: 'NEW', packaging: 'CARTON', variantIds: [variant.id] }
  const product = await request('POST', '/vendor/products', vendor.token, listing, 201)
  const second = await request('POST', '/vendor/products', otherVendor.token, { ...listing, price: 100000, stock: 5 }, 201)

  await t.test('moderation, public filters, ownership, nested vehicles and catalog compatibility', async () => {
    assert.equal(product.status, 'PENDING')
    assert.equal(product.packaging, 'CARTON')
    assert.match(product.sku, /^300-\d{3}$/)
    assert.equal((await request('GET', '/products')).total, 0)
    await request('GET', '/products/' + product.slug, undefined, undefined, 404)
    await request('PATCH', '/vendor/products/' + product.id, otherVendor.token, { stock: 100 }, 404)
    await request('PATCH', '/vendor/products/' + product.id, vendor.token, { status: 'ACTIVE' }, 400)
    await request('PATCH', '/admin/products/' + product.id, admin.token, { status: 'ACTIVE' })
    await request('PATCH', '/admin/products/' + second.id, admin.token, { status: 'ACTIVE' })
    const publicProducts = await request('GET', '/products?category=brakes&sort=price-asc&page=1&limit=1')
    assert.equal(publicProducts.total, 2)
    assert.equal(publicProducts.pages, 2)
    assert.equal(publicProducts.products[0].price, 100000)
    assert.equal((await request('GET', '/products?q=' + encodeURIComponent(product.sku))).total, 1)
    const detail = await request('GET', '/products/' + product.slug)
    assert.equal(detail.fitments[0].variant.model.make.id, make.id)
    assert.equal(detail.vendor.id, vendor.user.id)
    assert.equal((await request('GET', '/vehicles'))[0].models[0].variants[0].id, variant.id)
    assert.equal((await request('GET', '/catalog/' + variant.id)).products.length, 2)
    assert.equal((await request('GET', '/search?q=' + encodeURIComponent(product.sku))).products.length, 1)
    await request('PATCH', '/admin/categories/' + category.id, admin.token, { parentId: child.id }, 400)
    await request('PATCH', '/admin/categories/' + child.id, admin.token, { name: 'لنت خودرو' })
  })

  await t.test('administrators can correct registered listings and account details', async () => {
    // Store-owned listings accept a full edit while keeping their status and sku.
    const extra = await request('POST', '/admin/products', admin.token, { ...listing, name: 'کالای موقت', price: 300000, stock: 4 }, 201)
    const edited = await request('PATCH', '/admin/products/' + extra.id, admin.token, {
      name: 'کالای ویرایش‌شده', price: 320000, stock: 6, brand: 'برند نو', description: 'توضیح تازه',
      categoryId: category.id, image: '/products/brake-pad.svg', variantIds: [],
    })
    assert.equal(edited.name, 'کالای ویرایش‌شده')
    assert.equal(edited.price, 320000)
    assert.equal(edited.stock, 6)
    assert.equal(edited.brand, 'برند نو')
    assert.equal(edited.status, 'ACTIVE')
    assert.equal(edited.sku, extra.sku)
    assert.equal(edited.fitments.length, 0)
    // The status-only moderation shortcut still works on the same endpoint.
    assert.equal((await request('PATCH', '/admin/products/' + extra.id, admin.token, { status: 'PENDING' })).status, 'PENDING')
    await db.product.delete({ where: { id: extra.id } })

    const updated = await request('PATCH', '/admin/users/' + vendor.user.id, admin.token, { name: 'فروشنده ویرایش‌شده', shopName: 'فروشگاه تازه', address: 'شیراز' })
    assert.equal(updated.name, 'فروشنده ویرایش‌شده')
    assert.equal(updated.shopName, 'فروشگاه تازه')
    assert.equal(updated.address, 'شیراز')
    assert.equal(updated.role, 'VENDOR')
    assert.equal(updated.status, 'ACTIVE')
    // Administrators stay protected and shopName is vendor-only.
    await request('PATCH', '/admin/users/' + admin.user.id, admin.token, { name: 'دیگر' }, 403)
    await request('PATCH', '/admin/users/' + customer.user.id, admin.token, { shopName: 'فروشگاه' }, 403)
  })

  await t.test('category tree exposes inherited classification codes, validates ranges and filters entire branches', async () => {
    const tree = await request('GET', '/categories')
    const root = tree.find((item: any) => item.id === category.id)
    assert.equal(root.code, 300)
    assert.equal(root.effectiveCode, 300)
    assert.equal(root.equipmentType, 'CAR')
    assert.equal(root.children[0].id, child.id)
    assert.equal(root.children[0].code, null)
    assert.equal(root.children[0].effectiveCode, 300)

    await request('POST', '/admin/categories', admin.token, { name: 'بدون کد', slug: 'no-code' }, 400)
    await request('POST', '/admin/categories', admin.token, { name: 'کد کم', slug: 'code-low', code: 99 }, 400)
    await request('POST', '/admin/categories', admin.token, { name: 'کد زیاد', slug: 'code-high', code: 502 }, 400)
    await request('POST', '/admin/categories', admin.token, { name: 'کد تکراری', slug: 'code-duplicate', code: 300 }, 409)

    const motoRoot = await request('POST', '/admin/categories', admin.token, { name: 'موتورسیکلت', slug: 'moto-root', code: 450 }, 201)
    assert.equal(motoRoot.code, 450)
    await request('POST', '/admin/categories', admin.token, { name: 'ناسازگار', slug: 'moto-mismatch', parentId: motoRoot.id, code: 200 }, 400)

    // Products moved into a sub-branch still surface when the parent branch is selected.
    await db.product.update({ where: { id: product.id }, data: { categoryId: child.id } })
    const nested = await request('GET', '/products?category=brakes&limit=100')
    assert.equal(nested.total, 2)
    assert.equal(nested.products.find((item: any) => item.id === product.id).categoryId, child.id)

    await request('DELETE', '/admin/categories/' + category.id, admin.token, undefined, 409)
    await request('DELETE', '/admin/categories/' + motoRoot.id, admin.token)
    await request('GET', '/categories')
  })

  await t.test('vehicle listing filters cannot combine different fitments or infer trim years from model production', async () => {
    const car = await db.vehicleMake.create({ data: { name: 'Filter car', slug: 'filter-car', type: 'CAR' } })
    const truck = await db.vehicleMake.create({ data: { name: 'Filter truck', slug: 'filter-truck', type: 'TRUCK' } })
    const carModel = await db.vehicleModel.create({ data: { name: 'Car model', slug: 'car', makeId: car.id, yearFrom: 2000, yearTo: 2025 } })
    const truckModel = await db.vehicleModel.create({ data: { name: 'Truck model', slug: 'truck', makeId: truck.id } })
    const old = await db.vehicleVariant.create({ data: { name: 'Old', slug: 'old', modelId: carModel.id, years: '2000–2005' } })
    const current = await db.vehicleVariant.create({ data: { name: 'Current', slug: 'current', modelId: carModel.id, years: '2008–2019' } })
    const unknown = await db.vehicleVariant.create({ data: { name: 'Unknown', slug: 'unknown', modelId: carModel.id } })
    const other = await db.vehicleVariant.create({ data: { name: 'Truck', slug: 'truck', modelId: truckModel.id, years: '2010' } })
    const ids: string[] = []
    const add = async (sku: string, variantIds: string[], price: number, status: 'ACTIVE' | 'PENDING' = 'ACTIVE', vendorId?: string) => {
      const row = await db.product.create({ data: {
        name: sku, sku, slug: sku, description: '', brand: 'Filter', categoryId: category.id,
        price, stock: 1, image: '/test.svg', tags: [], status, vendorId,
        fitments: { create: variantIds.map(variantId => ({ variantId })) },
      } })
      ids.push(row.id)
      return row
    }
    try {
      const match = await add('FILTER-MATCH', [current.id], 20)
      const single = await add('FILTER-SINGLE', [other.id], 10)
      await add('FILTER-SPLIT', [old.id, other.id], 5)
      await add('FILTER-UNKNOWN', [unknown.id], 1)
      await add('FILTER-PENDING', [current.id], 1, 'PENDING')
      await add('FILTER-INACTIVE-VENDOR', [current.id], 1, 'ACTIVE', stranger.user.id)
      const list = (filters: string) => request('GET', `/products?q=FILTER-&${filters}`)
      const scope = `makeId=${car.id}&modelId=${carModel.id}&vehicleType=CAR`
      assert.equal((await list(scope)).total, 3)
      assert.deepEqual((await list(`${scope}&year=2010`)).products.map((p: any) => p.id), [match.id])
      for (const year of [2008, 2019]) assert.equal((await list(`${scope}&year=${year}`)).total, 1)
      assert.equal((await list(`${scope}&year=2020`)).total, 0)
      assert.equal((await list(`makeId=${car.id}&modelId=${truckModel.id}`)).total, 0)
      assert.equal((await list(`modelId=${carModel.id}&vehicleType=TRUCK`)).total, 0)
      assert.equal((await list(`makeId=${car.id}&vehicleType=TRUCK`)).total, 0)
      assert.deepEqual((await list(`modelId=${truckModel.id}&year=2010`)).products.map((p: any) => p.id).sort(), [single.id, ids[2]].sort())
      const paged = await list('year=2010&sort=price-asc&page=2&limit=1')
      assert.equal(paged.total, 3)
      assert.equal(paged.pages, 3)
      assert.equal(paged.products[0].id, single.id)
      assert.equal((await request('GET', `/catalog/${old.id}?year=2010`)).products.length, 0)
      assert.equal((await request('GET', `/catalog/${other.id}?makeId=${car.id}`)).products.length, 0)
    } finally {
      await db.product.deleteMany({ where: { id: { in: ids } } })
      await db.vehicleMake.deleteMany({ where: { id: { in: [car.id, truck.id] } } })
    }
  })

  const shipping = { name: 'خریدار', phone: '09123456789', address: 'تهران، خیابان نمونه', postalCode: '1234567890' }
  let order: any
  await t.test('checkout uses server prices, snapshots and all-or-nothing stock changes', async () => {
    await request('POST', '/orders', customer.token, { ...shipping, items: [{ productId: product.id, quantity: 1 }, { productId: second.id, quantity: 99 }] }, 409)
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 3)
    order = await request('POST', '/orders', customer.token, { ...shipping, items: [{ productId: product.id, quantity: 1 }, { productId: second.id, quantity: 2 }] }, 201)
    assert.equal(order.total, 1050000)
    assert.equal(order.paymentMethod, 'COD')
    assert.equal(order.items.length, 2)
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 2)
    await request('PATCH', '/vendor/products/' + product.id, vendor.token, { price: 900000, name: 'نام جدید' })
    const snapshot = await request('GET', '/orders/' + order.id, customer.token)
    assert.equal(snapshot.items.find((i: any) => i.productId === product.id).price, 850000)
    assert.equal(snapshot.items.find((i: any) => i.productId === product.id).name, listing.name)
    await request('PATCH', '/admin/products/' + product.id, admin.token, { status: 'ACTIVE' })
    await request('GET', '/orders/' + order.id, stranger.token, undefined, 404)
  })

  await t.test('vendors see only their items; cancellation restocks once; fulfillment is per vendor', async () => {
    const own = (await request('GET', '/vendor/orders', vendor.token))[0]
    assert.equal(own.items.length, 1)
    assert.equal(own.total, 850000)
    assert.equal('user' in own, false)
    assert.equal((await request('GET', '/orders/' + order.id, otherVendor.token)).items.length, 1)
    await request('PATCH', '/vendor/orders/' + order.id, vendor.token, { status: 'CANCELLED' })
    await request('PATCH', '/vendor/orders/' + order.id, vendor.token, { status: 'CANCELLED' })
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 3)
    await request('PATCH', '/vendor/orders/' + order.id, vendor.token, { status: 'PROCESSING' }, 409)
    await request('PATCH', '/vendor/orders/' + order.id, otherVendor.token, { status: 'SHIPPED' }, 409)
    await request('PATCH', '/vendor/orders/' + order.id, otherVendor.token, { status: 'PROCESSING' })
    await request('PATCH', '/vendor/orders/' + order.id, otherVendor.token, { status: 'SHIPPED' })
    await request('PATCH', '/vendor/orders/' + order.id, otherVendor.token, { status: 'DELIVERED' })
    assert.equal((await request('GET', '/orders/' + order.id, customer.token)).status, 'DELIVERED')
    assert.equal((await request('GET', '/vendor/dashboard', otherVendor.token)).stats.revenue, 200000)
    assert.equal((await request('GET', '/admin/dashboard', admin.token)).stats.revenue, 200000)
  })

  await t.test('concurrent checkout cannot oversell; concurrent admin cancellation restocks exactly once', async () => {
    await request('PATCH', '/vendor/products/' + product.id, vendor.token, { stock: 1 })
    const attempts = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: '/api/orders', headers: { authorization: `Bearer ${customer.token}` }, payload: { ...shipping, items: [{ productId: product.id, quantity: 1 }] } })))
    assert.deepEqual(attempts.map(r => r.statusCode).sort(), [201, 409])
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 0)
    const id = attempts.find(r => r.statusCode === 201)!.json().id
    await Promise.all([1, 2].map(() => request('PATCH', '/admin/orders/' + id, admin.token, { status: 'CANCELLED' })))
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 1)
  })

  await t.test('deleting a product is permanent unless orders reference it, then it is archived', async () => {
    // An unordered listing is removed outright, together with its catalog data.
    const spare = await request('POST', '/admin/products', admin.token, { ...listing, name: 'کالای حذفی', price: 120000, stock: 2 }, 201)
    const deleted = await request('DELETE', '/admin/products/' + spare.id, admin.token)
    assert.equal(deleted.mode, 'deleted')
    assert.equal(await db.product.count({ where: { id: spare.id } }), 0)
    await request('DELETE', '/admin/products/' + spare.id, admin.token, undefined, 404)

    // A listing with order history is archived so the order snapshot stays valid.
    const ordered = await request('POST', '/admin/products', admin.token, { ...listing, name: 'کالای سفارش‌شده', price: 140000, stock: 3 }, 201)
    const placed = await request('POST', '/orders', customer.token, { ...shipping, items: [{ productId: ordered.id, quantity: 2 }] }, 201)
    const archived = await request('DELETE', '/admin/products/' + ordered.id, admin.token)
    assert.equal(archived.mode, 'archived')
    assert.equal(archived.orderCount, 1)
    assert.ok((await db.product.findUniqueOrThrow({ where: { id: ordered.id } })).deletedAt)

    // Archived rows leave every catalog surface but keep the order intact.
    const adminList = await request('GET', '/admin/products', admin.token)
    assert.equal(adminList.some((item: any) => item.id === ordered.id), false)
    const publicList = await request('GET', '/products?limit=100')
    assert.equal(publicList.products.some((item: any) => item.id === ordered.id), false)
    await request('GET', '/products/' + ordered.slug, undefined, undefined, 404)
    const kept = await request('GET', '/orders/' + placed.id, customer.token)
    assert.equal(kept.items[0].name, 'کالای سفارش‌شده')
    assert.equal(kept.total, 280000)
    const dashboard = await request('GET', '/admin/dashboard', admin.token)
    assert.equal(dashboard.stats.products, await db.product.count({ where: { deletedAt: null } }))

    // Archived rows reject further edits and deletes, and vendors cannot delete.
    await request('PATCH', '/admin/products/' + ordered.id, admin.token, { status: 'ACTIVE' }, 404)
    await request('DELETE', '/admin/products/' + ordered.id, admin.token, undefined, 404)
    await request('DELETE', '/vendor/products/' + product.id, customer.token, undefined, 403)
  })

  await t.test('suspension hides active products and revokes sessions; legacy products remain public', async () => {
    await request('PATCH', '/admin/users/' + vendor.user.id, admin.token, { status: 'SUSPENDED' })
    await request('GET', '/auth/me', vendor.token, undefined, 401)
    await request('GET', '/products/' + product.slug, undefined, undefined, 404)
    await request('POST', '/orders', customer.token, { ...shipping, items: [{ productId: product.id, quantity: 1 }] }, 409)
    const legacy = await db.product.create({ data: { name: 'قدیمی', sku: 'LEGACY', slug: 'legacy', description: '', price: 50000, stock: 1, brand: 'پارس', image: '/test.svg', tags: [], categoryId: category.id } })
    assert.equal((await request('GET', '/products/' + legacy.slug)).vendor, null)
    await request('POST', '/auth/logout', customer.token)
    await request('GET', '/auth/me', customer.token, undefined, 401)
  })

  await t.test('Persian seed is idempotent, preserves stock/prices and creates no default accounts', async () => {
    const usersBefore = await db.user.count()
    cli('node_modules/tsx/dist/cli.mjs', ['prisma/seed.ts'])
    const seeded = await db.product.findUniqueOrThrow({ where: { sku: 'BRK-132-001' } })
    assert.equal(seeded.price.toNumber(), 850000)
    await db.product.update({ where: { id: seeded.id }, data: { stock: 2, price: 777777 } })
    const count = await db.product.count()
    cli('node_modules/tsx/dist/cli.mjs', ['prisma/seed.ts'])
    assert.equal(await db.product.count(), count)
    assert.equal(await db.user.count(), usersBefore)
    const unchanged = await db.product.findUniqueOrThrow({ where: { id: seeded.id } })
    assert.equal(unchanged.stock, 2)
    assert.equal(unchanged.price.toNumber(), 777777)
  })
})
