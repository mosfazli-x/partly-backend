import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type PrismaClient, Prisma } from '@prisma/client'
import { buildApp } from '../src/app.js'
import { hashToken, newToken } from '../src/security.js'
import { publicProductWhere, availableProductWhere } from '../src/marketplace.js'

test('HTTP contract: authorization, role boundaries, validation and Persian errors', async t => {
  const token = newToken()
  let user = { id: 'u1', name: 'کاربر', phone: '09121111111', role: 'CUSTOMER', status: 'ACTIVE', passwordHash: 'never-expose', shopName: null, address: null }
  let expiresAt = new Date(Date.now() + 60000)
  let deleted = false
  const db = {
    session: {
      findUnique: async ({ where }: any) => !deleted && where.tokenHash === hashToken(token) ? { user, expiresAt } : null,
      deleteMany: async () => { deleted = true; return { count: 1 } },
    },
    user: { findUniqueOrThrow: async () => { const { passwordHash, ...safe } = user; return safe } },
    product: { findMany: async () => [], count: async () => 0 },
    $transaction: async (queries: any[]) => Promise.all(queries),
  } as unknown as PrismaClient
  const app = await buildApp({ db })
  t.after(() => app.close())
  const headers = { authorization: `Bearer ${token}` }
  const privatePaths = ['/api/auth/me', '/api/orders', '/api/vendor/dashboard', '/api/vendor/products', '/api/vendor/orders', '/api/admin/users', '/api/admin/dashboard', '/api/admin/orders', '/api/admin/products', '/api/admin/categories']
  for (const url of privatePaths) {
    const response = await app.inject({ url })
    assert.equal(response.statusCode, 401, url)
    assert.deepEqual(Object.keys(response.json()), ['message'])
    assert.match(response.json().message, /[\u0600-\u06ff]/)
  }
  for (const authorization of ['Bearer forged', `Basic ${token}`, `Bearer ${newToken()}`]) {
    assert.equal((await app.inject({ url: '/api/auth/me', headers: { authorization } })).statusCode, 401)
  }
  const me = await app.inject({ url: '/api/auth/me', headers })
  assert.equal(me.statusCode, 200)
  assert.equal(me.json().id, 'u1')
  assert.equal('passwordHash' in me.json(), false)
  for (const url of ['/api/vendor/dashboard', '/api/admin/dashboard']) assert.equal((await app.inject({ url, headers })).statusCode, 403)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/register', payload: { role: 'ADMIN' } })).statusCode, 400)
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/account', headers, payload: { role: 'ADMIN' } })).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url: '/api/orders', headers, payload: { items: [] } })).statusCode, 400)
  user = { ...user, role: 'VENDOR', status: 'PENDING' }
  assert.equal((await app.inject({ url: '/api/vendor/products', headers })).statusCode, 403)
  user = { ...user, status: 'SUSPENDED' }
  assert.equal((await app.inject({ url: '/api/auth/me', headers })).statusCode, 403)
  user = { ...user, status: 'ACTIVE' }
  expiresAt = new Date(0)
  assert.equal((await app.inject({ url: '/api/auth/me', headers })).statusCode, 401)
  expiresAt = new Date(Date.now() + 60000)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/logout', headers })).statusCode, 200)
  assert.equal((await app.inject({ url: '/api/auth/me', headers })).statusCode, 401)
  const products = await app.inject({ url: '/api/products' })
  assert.deepEqual(products.json(), { products: [], total: 0, page: 1, pages: 0 })
  assert.equal((await app.inject({ url: '/api/products?limit=1000' })).statusCode, 400)
  assert.equal((await app.inject({ url: '/not-found' })).statusCode, 404)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '{' })).statusCode, 400)
})

test('product vehicle filters share one variant, preserve list options and parse only explicit Gregorian years', async t => {
  const years = [
    '2008–2019', ' 2008 - 2019 ', '2008—2019', '2010', '1886', '2100',
    null, '', 'unknown', '1387–1398', '2019–2008', '2008–', '2008+', 'before 2019',
    '2008–2019 (estimated)', '2008/2019', '2008–2019\nextra', '1885–2019', '2008–2101',
  ]
  const candidates = years.map((years, i) => ({ id: `v${i}`, years }))
  let variantQuery: any
  let listQuery: any
  let countQuery: any
  const db = {
    vehicleVariant: {
      findMany: async (args: any) => { variantQuery = args; return candidates },
      findUnique: async () => ({ id: 'v0' }),
    },
    product: {
      findMany: async (args: any) => { listQuery = args; return [] },
      count: async (args: any) => { countQuery = args; return 5 },
    },
    category: { findMany: async () => [] },
    $transaction: async (queries: any[]) => Promise.all(queries),
  } as unknown as PrismaClient
  const app = await buildApp({ db })
  t.after(() => app.close())
  const scope = { modelId: 'model-1', model: { makeId: 'make-1', make: { type: 'CAR' } } }
  const filters = 'makeId=make-1&modelId=model-1&vehicleType=CAR'
  const response = await app.inject({ url: `/api/products?${filters}&year=2010&q=pad&category=brakes&condition=NEW&min=10&max=100&sort=price-asc&page=2&limit=2` })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json(), { products: [], total: 5, page: 2, pages: 3 })
  assert.deepEqual(variantQuery, { where: scope, select: { id: true, years: true } })
  assert.deepEqual(listQuery.where, { AND: [
    publicProductWhere,
    { OR: ['name', 'sku', 'brand'].map(field => ({ [field]: { contains: 'pad', mode: 'insensitive' } })) },
    { category: { OR: [{ slug: 'brakes' }, { id: 'brakes' }] } },
    { condition: 'NEW' }, { price: { gte: 10, lte: 100 } },
    { fitments: { some: { variant: { ...scope, id: { in: ['v0', 'v1', 'v2', 'v3'] } } } } },
  ] })
  assert.deepEqual(countQuery.where, listQuery.where)
  assert.deepEqual(listQuery.orderBy, [{ price: 'asc' }, { id: 'asc' }])
  assert.equal(listQuery.skip, 2)
  assert.equal(listQuery.take, 2)
  for (const [year, ids] of [[2008, ['v0', 'v1', 'v2']], [2019, ['v0', 'v1', 'v2']], [2020, []], [1886, ['v4']], [2100, ['v5']]] as const) {
    const result = await app.inject({ url: `/api/products?year=${year}` })
    assert.equal(result.statusCode, 200)
    assert.deepEqual(variantQuery.where, {})
    assert.deepEqual(listQuery.where.AND, [publicProductWhere, { fitments: { some: { variant: { id: { in: [...ids] } } } } }])
  }
  for (const [params, variant] of [
    [filters, scope], ['makeId=make-1', { model: { makeId: 'make-1' } }],
    ['modelId=model-1', { modelId: 'model-1' }], ['vehicleType=TRUCK', { model: { make: { type: 'TRUCK' } } }],
  ] as const) {
    variantQuery = undefined
    assert.equal((await app.inject({ url: `/api/products?${params}` })).statusCode, 200)
    assert.equal(variantQuery, undefined, 'no variant lookup without year')
    assert.deepEqual(listQuery.where.AND, [publicProductWhere, { fitments: { some: { variant } } }])
  }
  assert.equal((await app.inject({ url: `/api/catalog/v0?${filters}&year=2010` })).statusCode, 200)
  assert.deepEqual(variantQuery.where, { id: 'v0', ...scope })
  assert.deepEqual(listQuery.where.AND, [publicProductWhere, { fitments: { some: { variant: { ...scope, id: { in: ['v0', 'v1', 'v2', 'v3'] } } } } }])
  assert.equal((await app.inject({ url: '/api/search?q=pad' })).statusCode, 200)
  assert.deepEqual(listQuery.where.AND[0], publicProductWhere)
  for (const params of ['makeId=', 'modelId=%20', 'year=1885', 'year=2101', 'year=2008.5', 'year=unknown', 'vehicleType=BUS']) {
    assert.equal((await app.inject({ url: `/api/products?${params}` })).statusCode, 400, params)
  }
})

test('homepage merchandising hides categories and products that are not available for sale', async t => {
  const productQueries: any[] = []
  let categoryQuery: any
  let brandQuery: any
  const db = {
    orderItem: { groupBy: async () => [] },
    product: {
      fields: { price: { field: 'price' } },
      findMany: async (args: any) => { productQueries.push(args); return [] },
      groupBy: async (args: any) => { brandQuery = args; return [] },
    },
    category: {
      findMany: async (args: any) => {
        categoryQuery = args
        return [
          { id: 'empty', parentId: null, code: '101', name: 'خالی', slug: 'empty', description: null, icon: null, sortOrder: 1, _count: { products: 0 } },
          { id: 'full', parentId: null, code: '102', name: 'پر', slug: 'full', description: null, icon: null, sortOrder: 2, _count: { products: 3 } },
        ]
      },
    },
    $transaction: async (queries: any[]) => Promise.all(queries),
  } as unknown as PrismaClient
  const app = await buildApp({ db })
  t.after(() => app.close())
  const response = await app.inject({ url: '/api/home' })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().categories.map((node: any) => node.slug), ['full'])
  assert.deepEqual(categoryQuery.include._count.select.products, { where: availableProductWhere })
  assert.deepEqual(brandQuery.where, availableProductWhere)
  assert.equal(productQueries.length, 3)
  for (const query of productQueries) {
    const where = JSON.stringify(query.where)
    assert.match(where, /"stock":\{"gt":0\}/)
    assert.match(where, /"status":"ACTIVE"/)
  }
})

test('database errors do not leak SQL, credentials or stack traces', async t => {
  let error: Error = new Prisma.PrismaClientKnownRequestError('sensitive SQL', { code: 'P2002', clientVersion: '6' })
  const db = { product: { findFirst: async () => { throw error } } } as unknown as PrismaClient
  const app = await buildApp({ db })
  t.after(() => app.close())
  assert.equal((await app.inject({ url: '/api/products/example' })).statusCode, 409)
  error = new Error('postgresql://secret:password@host/db')
  const response = await app.inject({ url: '/api/products/example' })
  assert.equal(response.statusCode, 503)
  assert.deepEqual(Object.keys(response.json()), ['message'])
  assert.doesNotMatch(response.body, /password|postgresql|stack/)
})
