import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scryptSync } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { hashPassword, verifyPassword, newToken, hashToken, HttpError } from '../src/security.js'
import { aggregateStatus, canTransition, jsonValue, vendorOrder, atomic } from '../src/marketplace.js'
import * as v from '../src/validation.js'

const shipping = { name: 'خریدار', phone: '09123456789', address: 'تهران، خیابان نمونه', postalCode: '1234567890' }

test('scrypt is salted, verifies passwords, rejects malformed hashes and supports legacy hashes', async () => {
  const first = await hashPassword('a-strong-password'), second = await hashPassword('a-strong-password')
  assert.notEqual(first, second)
  assert.match(first, /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/)
  assert.equal(await verifyPassword('a-strong-password', first), true)
  assert.equal(await verifyPassword('wrong-password', first), false)
  for (const value of ['', 'sha256:salt:hash', first + ':extra', 'scrypt-v1:x:' + 'a'.repeat(128)]) {
    assert.equal(await verifyPassword('a-strong-password', value), false)
  }
  const salt = 'a'.repeat(32)
  const legacy = `scrypt:${salt}:${scryptSync('old-password', salt, 64).toString('hex')}`
  assert.equal(await verifyPassword('old-password', legacy), true)
})

test('opaque sessions have 256 bits of randomness and only a SHA256 digest is persisted', () => {
  const token = newToken()
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(token, newToken())
  assert.match(hashToken(token), /^[a-f0-9]{64}$/)
  assert.notEqual(hashToken(token), token)
})

test('registration is customer-only and normalizes phone', () => {
  const base = { name: 'کاربر', phone: ' 0912-345-6789 ', password: 'a-strong-password' }
  assert.equal(v.registration.parse(base).phone, '09123456789')
  for (const changes of [{ role: 'ADMIN' }, { role: 'VENDOR' }, { role: 'CUSTOMER' }, { status: 'ACTIVE' }, { password: 'short' }, { shopName: 'فروشگاه' }]) {
    assert.equal(v.registration.safeParse({ ...base, ...changes }).success, false)
  }
  assert.equal(v.registration.safeParse(base).success, true)
})

test('phone normalization accepts local and international Iranian formats', () => {
  for (const input of ['09380354358', '+989380354358', '0989380354358', '00989380354358', '989380354358', '9380354358', '+98 938 035 4358', '+9809380354358', '009809380354358', '۰۹۳۸۰۳۵۴۳۵۸']) {
    assert.equal(v.normalizePhone(input), '09380354358')
  }
  assert.equal(v.credentials.parse({ phone: '+98 (938) 035-4358', password: 'a-strong-password' }).phone, '09380354358')
  for (const input of ['', '123', '0938035435', '093803543580', '08123456789']) {
    assert.equal(v.credentials.safeParse({ phone: input, password: 'a-strong-password' }).success, false)
  }
})

test('checkout rejects duplicates, fractional/negative quantities and client-controlled prices/status', () => {
  const item = { productId: 'p1', quantity: 1 }
  assert.equal(v.checkout.safeParse({ ...shipping, items: [item] }).success, true)
  for (const items of [[], [item, item], [{ ...item, quantity: 0 }], [{ ...item, quantity: 1.5 }], [{ ...item, price: 1 }]]) {
    assert.equal(v.checkout.safeParse({ ...shipping, items }).success, false)
  }
  assert.equal(v.checkout.safeParse({ ...shipping, items: [item], status: 'DELIVERED' }).success, false)
  assert.equal(v.checkout.safeParse({ ...shipping, items: [item], postalCode: '123' }).success, false)
})

test('listing and profile validation blocks mass assignment and unsafe image URLs', () => {
  const listing = { name: 'لنت', description: '', price: 850000, stock: 1, brand: 'پارس', categoryId: 'cat', image: '/products/brake-pad.svg' }
  assert.equal(v.listing.safeParse(listing).success, true)
  for (const changes of [{ price: -1 }, { price: 1.5 }, { stock: -1 }, { vendorId: 'other' }, { status: 'ACTIVE' }, { sku: 'CLIENT-SKU' }, { image: 'javascript:alert(1)' }, { image: '//evil.test/x' }]) {
    assert.equal(v.listing.safeParse({ ...listing, ...changes }).success, false)
  }
  assert.equal(v.listingPatch.safeParse({}).success, false)
  assert.equal(v.profile.safeParse({ role: 'ADMIN' }).success, false)
})

test('listing accepts only the known packaging types and stays optional for legacy listings', () => {
  const listing = { name: 'لنت', description: '', price: 850000, stock: 1, brand: 'پارس', categoryId: 'cat', image: '/products/brake-pad.svg' }
  assert.equal(v.listing.safeParse(listing).success, true)
  for (const packaging of v.packagingTypes) assert.equal(v.listing.safeParse({ ...listing, packaging }).success, true)
  assert.equal(v.listing.safeParse({ ...listing, packaging: null }).success, true)
  for (const packaging of ['carton', 'PAPER', '', 3]) assert.equal(v.listing.safeParse({ ...listing, packaging }).success, false)
})

test('product codes are optional at creation and pack pricing fields are validated', () => {
  const listing = { name: 'کالا', description: '', price: 850000, stock: 1, brand: 'سایپا', categoryId: 'cat', image: '/products/brake-pad.svg' }
  assert.equal(v.listing.safeParse(listing).success, true)
  const pack = { packagePrice: 8_500_000, quantityPerPackage: 10, markupPercent: 12.5 }
  assert.equal(v.listing.safeParse({ ...listing, ...pack }).success, true)
  assert.equal(v.listing.safeParse({ ...listing, packagePrice: null, quantityPerPackage: null, markupPercent: null }).success, true)
  for (const changes of [{ quantityPerPackage: 0 }, { quantityPerPackage: 1.5 }, { quantityPerPackage: -2 }, { markupPercent: -1 }, { markupPercent: 1001 }, { packagePrice: 0 }, { packagePrice: -5 }]) {
    assert.equal(v.listing.safeParse({ ...listing, ...changes }).success, false)
  }
})

test('discount prices and deals query are validated', () => {
  const listing = { name: 'کالا', description: '', price: 850000, stock: 1, brand: 'سایپا', categoryId: 'cat', image: '/products/brake-pad.svg' }
  assert.equal(v.listing.safeParse({ ...listing, compareAt: 1_000_000 }).success, true)
  assert.equal(v.listing.safeParse({ ...listing, compareAt: null }).success, true)
  for (const compareAt of [0, -1, 1.5]) assert.equal(v.listing.safeParse({ ...listing, compareAt }).success, false)
  assert.equal(v.query.parse({ deals: 'true' }).deals, true)
  assert.equal(v.query.parse({ deals: 'false' }).deals, false)
  assert.equal(v.query.parse({}).deals, undefined)
  for (const sort of ['best-selling', 'discount']) assert.equal(v.query.safeParse({ sort }).success, true)
})

test('pagination is bounded and prices are not scaled from toman', () => {
  assert.deepEqual(v.query.parse({}), { sort: 'newest', page: 1, limit: 20 })
  for (const query of [{ page: 0 }, { limit: 101 }, { sort: 'unknown' }, { min: 10, max: 1 }]) {
    assert.equal(v.query.safeParse(query).success, false)
  }
  assert.deepEqual(jsonValue({ price: new Prisma.Decimal(850000), items: [new Prisma.Decimal('12.5')], at: new Date('2026-01-01') }), { price: 850000, items: [12.5], at: '2026-01-01T00:00:00.000Z' })
})

test('vehicle product query validates IDs and coerces bounded Gregorian years', () => {
  const parsed = v.query.parse({ makeId: ' make-1 ', modelId: ' model-1 ', year: '2008', vehicleType: 'CAR' })
  assert.equal(parsed.makeId, 'make-1')
  assert.equal(parsed.modelId, 'model-1')
  assert.equal(parsed.year, 2008)
  for (const year of ['1886', '2100', 2019]) assert.equal(v.query.safeParse({ year }).success, true)
  for (const year of ['', ' ', 'unknown', '1885', '2101', '2008.5', '2008–2019', null, ['2008', '2009']]) {
    assert.equal(v.query.safeParse({ year }).success, false, String(year))
  }
  for (const key of ['makeId', 'modelId']) {
    for (const value of ['', ' ', null, 123, ['one', 'two']]) assert.equal(v.query.safeParse({ [key]: value }).success, false)
  }
  assert.equal(v.query.parse({}).year, undefined)
})

test('fulfillment transitions are forward-only, cancellation terminal, mixed vendors aggregated', () => {
  assert.equal(canTransition('PENDING', 'PROCESSING'), true)
  assert.equal(canTransition('PENDING', 'SHIPPED'), false)
  assert.equal(canTransition('SHIPPED', 'CANCELLED'), false)
  assert.equal(canTransition('CANCELLED', 'PENDING'), false)
  assert.equal(canTransition('CANCELLED', 'CANCELLED'), true)
  assert.equal(aggregateStatus(['CANCELLED', 'CANCELLED']), 'CANCELLED')
  assert.equal(aggregateStatus(['PENDING', 'CANCELLED']), 'PENDING')
  assert.equal(aggregateStatus(['PROCESSING', 'PENDING']), 'PROCESSING')
  assert.equal(aggregateStatus(['SHIPPED', 'DELIVERED']), 'SHIPPED')
  assert.equal(aggregateStatus(['DELIVERED', 'CANCELLED']), 'DELIVERED')
})

test('vendor projection removes other vendors items, totals and buyer account', () => {
  const order = { id: 'o1', total: new Prisma.Decimal(999999), user: { phone: '09121111111' }, items: [
    { vendorId: 'v1', price: new Prisma.Decimal(850000), quantity: 2, status: 'PENDING' as const },
    { vendorId: 'v2', price: new Prisma.Decimal(1), quantity: 1, status: 'DELIVERED' as const },
  ] }
  const result = vendorOrder(order, 'v1')
  assert.equal(result.items.length, 1)
  assert.equal(result.total.toNumber(), 1700000)
  assert.equal(result.status, 'PENDING')
  assert.equal('user' in result, false)
})

test('serializable transactions retry only write conflicts, not domain failures', async () => {
  let attempts = 0
  const db = { $transaction: async (fn: () => Promise<number>, options: { isolationLevel: string }) => {
    assert.equal(options.isolationLevel, 'Serializable')
    if (++attempts < 3) throw new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: '6' })
    return fn()
  } } as unknown as PrismaClient
  assert.equal(await atomic(db, async () => 42), 42)
  assert.equal(attempts, 3)
  await assert.rejects(atomic(db, async () => { throw new HttpError(409, 'موجودی کافی نیست') }), { statusCode: 409 })
  assert.equal(attempts, 4)
})
