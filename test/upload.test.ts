import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import type { PutObjectCommand, S3ClientConfig } from '@aws-sdk/client-s3'
import { buildApp } from '../src/app.js'
import { hashToken, newToken, HttpError } from '../src/security.js'
import { createImageStorage, registerProductImageRoute, MAX_PRODUCT_IMAGE_BYTES } from '../src/storage.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex')
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const mp4 = Buffer.from('00000018667479706D703432000000006D70343269736F6D', 'hex')
const configuredEnv = (): NodeJS.ProcessEnv => ({
  S3_BUCKET: 'test-bucket', S3_REGION: 'test-region', S3_ACCESS_KEY_ID: 'test-access',
  S3_SECRET_ACCESS_KEY: 'test-secret', S3_PUBLIC_BASE_URL: 'https://images.example.com/catalog/',
})
const url = '/api/admin/product-image'

function fixture(env = configuredEnv(), providerError = false) {
  const commands: PutObjectCommand[] = []
  let config: S3ClientConfig | undefined
  let destroyed = false
  const storage = createImageStorage(env, options => {
    config = options
    return {
      async send(command, options) {
        assert.ok(options.abortSignal instanceof AbortSignal)
        commands.push(command)
        if (providerError) throw new Error('provider credentials test-secret https://private.internal')
        return {}
      },
      destroy() { destroyed = true },
    }
  })
  return { storage, commands, get config() { return config }, get destroyed() { return destroyed } }
}

async function uploadApp(f: ReturnType<typeof fixture>) {
  const app = Fastify({ bodyLimit: 65536 })
  app.setErrorHandler((error, _request, reply) => reply.code((error as { statusCode?: number }).statusCode ?? 500).send({ message: (error as Error).message }))
  app.post('/json', async request => request.body)
  await registerProductImageRoute(app, async request => {
    if (request.headers.authorization !== 'test-admin') throw new HttpError(401, 'Unauthorized')
  }, f.storage)
  return app
}
const headers = (mime = 'image/png') => ({ authorization: 'test-admin', 'content-type': mime })

test('upload endpoint uses the real active-admin guard before body parsing', async t => {
  const token = newToken()
  let user = { id: 'admin', role: 'ADMIN', status: 'ACTIVE' }
  let expiresAt = new Date(Date.now() + 60000)
  const db = { session: { findUnique: async ({ where }: any) => where.tokenHash === hashToken(token) ? { user, expiresAt } : null } } as unknown as PrismaClient
  const app = await buildApp({ db })
  t.after(() => app.close())
  const send = (authorization?: string) => app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, payload: '{malformed' })
  for (const authorization of [undefined, 'Bearer invalid', `Bearer ${newToken()}`]) assert.equal((await send(authorization)).statusCode, 401)
  const auth = `Bearer ${token}`
  for (const [role, status] of [['CUSTOMER', 'ACTIVE'], ['VENDOR', 'ACTIVE'], ['ADMIN', 'PENDING'], ['ADMIN', 'SUSPENDED']]) {
    user = { ...user, role, status }
    assert.equal((await send(auth)).statusCode, 403, `${role}/${status}`)
  }
  user = { ...user, role: 'ADMIN', status: 'ACTIVE' }
  expiresAt = new Date(0)
  assert.equal((await send(auth)).statusCode, 401)
  expiresAt = new Date(Date.now() + 60000)
  // An authorized request reaches the upload-only parser, not the JSON parser.
  assert.equal((await send(auth)).statusCode, 415)
  const large = await app.inject({ method: 'POST', url, headers: { 'content-type': 'image/png' }, payload: Buffer.alloc(MAX_PRODUCT_IMAGE_BYTES + 1) })
  assert.equal(large.statusCode, 401)
})

test('JPEG, PNG and WebP produce durable URLs and server-side PutObject commands', async t => {
  const f = fixture()
  const app = await uploadApp(f)
  t.after(() => app.close())
  const keys = new Set<string>()
  for (const [mime, ext, payload] of [['image/jpeg', 'jpg', jpeg], ['image/png', 'png', png], ['image/webp', 'webp', webp]] as const) {
    const response = await app.inject({ method: 'POST', url, headers: headers(`${mime}; charset=binary`), payload })
    assert.equal(response.statusCode, 201, response.body)
    assert.deepEqual(Object.keys(response.json()), ['image'])
    const command = f.commands.at(-1)!.input
    assert.equal(command.Bucket, 'test-bucket')
    assert.equal(command.ContentType, mime)
    assert.equal(command.ContentLength, payload.length)
    assert.deepEqual(command.Body, payload)
    assert.match(command.Key!, new RegExp(`^products/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.${ext}$`))
    assert.equal(response.json().image, `https://images.example.com/catalog/${command.Key}`)
    assert.equal(command.ACL, undefined)
    keys.add(command.Key!)
  }
  assert.equal(keys.size, 3)
  assert.equal(f.config?.endpoint, 'https://c318409.parspack.net')
  assert.equal(f.config?.forcePathStyle, true)
  assert.deepEqual(f.config?.credentials, { accessKeyId: 'test-access', secretAccessKey: 'test-secret' })
  await app.close()
  assert.equal(f.destroyed, true)
})

test('upload rejects unsupported, empty, spoofed and truncated bodies without S3 calls', async t => {
  const f = fixture()
  const app = await uploadApp(f)
  t.after(() => app.close())
  for (const [mime, payload, status] of [
    ['image/svg+xml', Buffer.from('<svg/>'), 415], ['application/json', Buffer.from('{}'), 415],
    ['text/plain', png, 415], ['application/octet-stream', png, 415],
    ['image/png', Buffer.from('<script>alert(1)</script>'), 415],
    ['image/jpeg', png, 415], ['image/webp', jpeg, 415],
    ['image/png', png.subarray(0, 4), 415], ['image/webp', Buffer.from('RIFF'), 415],
    ['image/png', Buffer.alloc(0), 400],
  ] as const) {
    const response = await app.inject({ method: 'POST', url, headers: headers(mime), payload })
    assert.equal(response.statusCode, status, `${mime}: ${response.body}`)
  }
  assert.equal(f.commands.length, 0)
  assert.equal(f.config, undefined)
})

test('5 MiB limit is inclusive and isolated from other JSON routes', async t => {
  const f = fixture()
  const app = await uploadApp(f)
  t.after(() => app.close())
  const payload = Buffer.alloc(MAX_PRODUCT_IMAGE_BYTES)
  png.copy(payload)
  assert.equal((await app.inject({ method: 'POST', url, headers: headers(), payload })).statusCode, 201)
  assert.equal((await app.inject({ method: 'POST', url, headers: headers(), payload: Buffer.concat([payload, Buffer.from([0])]) })).statusCode, 413)
  assert.equal(f.commands.length, 1)
  const json = await app.inject({ method: 'POST', url: '/json', payload: { ok: true } })
  assert.deepEqual(json.json(), { ok: true })
  assert.equal((await app.inject({ method: 'POST', url: '/json', payload: { value: 'a'.repeat(65536) } })).statusCode, 413)
  assert.equal((await app.inject({ method: 'POST', url: '/json', headers: headers(), payload: png })).statusCode, 415)
})

test('missing or invalid configuration fails safely without constructing an S3 client', async t => {
  const cases: NodeJS.ProcessEnv[] = [{}]
  for (const name of ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_BASE_URL']) cases.push({ ...configuredEnv(), [name]: '' })
  cases.push(
    { ...configuredEnv(), S3_ENDPOINT: 'not-a-url' },
    { ...configuredEnv(), S3_PUBLIC_BASE_URL: 'https://user:password@images.example.com' },
    { ...configuredEnv(), S3_PUBLIC_BASE_URL: 'https://images.example.com/?signature=temporary' },
    { ...configuredEnv(), S3_PUBLIC_BASE_URL: 'http://images.example.com' },
    { ...configuredEnv(), S3_FORCE_PATH_STYLE: 'invalid' },
  )
  for (const env of cases) {
    const f = fixture(env)
    const app = await uploadApp(f)
    t.after(() => app.close())
    const response = await app.inject({ method: 'POST', url, headers: headers(), payload: png })
    assert.equal(response.statusCode, 503)
    assert.deepEqual(Object.keys(response.json()), ['message'])
    assert.doesNotMatch(response.body, /test-secret|test-access|password|signature|stack|S3_/)
    assert.equal(f.config, undefined)
    assert.equal(f.commands.length, 0)
  }
})

test('provider failures are sanitized and custom endpoint/path style are configurable', async t => {
  const f = fixture({ ...configuredEnv(), S3_ENDPOINT: 'https://storage.example.com', S3_FORCE_PATH_STYLE: 'false' }, true)
  const app = await uploadApp(f)
  t.after(() => app.close())
  const response = await app.inject({ method: 'POST', url, headers: headers(), payload: png })
  assert.equal(response.statusCode, 503)
  assert.deepEqual(Object.keys(response.json()), ['message'])
  assert.doesNotMatch(response.body, /provider|credentials|test-secret|private|stack/)
  assert.equal(f.config?.endpoint, 'https://storage.example.com')
  assert.equal(f.config?.forcePathStyle, false)
})

function proxyFixture(objects = new Map<string, Buffer>()) {
  const commands: any[] = []
  const storage = createImageStorage({ ...configuredEnv(), S3_PUBLIC_BASE_URL: '/api/product-images/' }, () => ({
    async send(command: any, options: { abortSignal: AbortSignal }) {
      assert.ok(options.abortSignal instanceof AbortSignal)
      commands.push(command)
      if (command instanceof GetObjectCommand) {
        const body = objects.get(String(command.input.Key))
        if (!body) {
          const error = Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } })
          throw error
        }
        return { Body: { transformToByteArray: async () => new Uint8Array(body) } }
      }
      return {}
    },
    destroy() {},
  }))
  return { storage, commands }
}

test('relative public base serves uploaded objects through the API without public bucket access', async t => {
  const objects = new Map<string, Buffer>()
  const f = proxyFixture(objects)
  const app = await uploadApp(f)
  t.after(() => app.close())
  const uploaded = await app.inject({ method: 'POST', url, headers: headers(), payload: png })
  assert.equal(uploaded.statusCode, 201, uploaded.body)
  const image = uploaded.json().image as string
  assert.match(image, /^\/api\/product-images\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/)
  const key = image.slice('/api/product-images/'.length)
  objects.set(key, png)
  const read = await app.inject({ method: 'GET', url: image })
  assert.equal(read.statusCode, 200, read.body)
  assert.equal(read.headers['content-type'], 'image/png')
  assert.equal(read.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(read.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(read.rawPayload, png)
  assert.ok(f.commands.at(-1) instanceof GetObjectCommand)
})

test('image reads reject unknown, malformed and traversing keys without provider calls', async t => {
  const f = proxyFixture(new Map())
  const app = await uploadApp(f)
  t.after(() => app.close())
  const missing = await app.inject({ method: 'GET', url: '/api/product-images/products/00000000-0000-4000-8000-000000000000.png' })
  assert.equal(missing.statusCode, 404)
  assert.equal(f.commands.length, 1)
  for (const url of [
    '/api/product-images/products/not-a-key.png',
    '/api/product-images/products/..%2F..%2Fsecret.png',
    '/api/product-images/products/00000000-0000-4000-8000-000000000000.svg',
  ]) {
    const response = await app.inject({ method: 'GET', url })
    assert.ok([400, 404].includes(response.statusCode), `${url}: ${response.statusCode}`)
  }
  assert.equal(f.commands.length, 1)
})

test('GIF images and MP4 videos upload and are served with their own content types', async t => {
  const objects = new Map<string, Buffer>()
  const f = proxyFixture(objects)
  const app = await uploadApp(f)
  t.after(() => app.close())
  for (const [mime, ext, payload] of [['image/gif', 'gif', gif], ['video/mp4', 'mp4', mp4]] as const) {
    const uploaded = await app.inject({ method: 'POST', url, headers: headers(mime), payload })
    assert.equal(uploaded.statusCode, 201, uploaded.body)
    const image = uploaded.json().image as string
    assert.match(image, new RegExp(`\\.${ext}$`))
    const key = image.slice('/api/product-images/'.length)
    objects.set(key, payload)
    const read = await app.inject({ method: 'GET', url: image })
    assert.equal(read.statusCode, 200)
    assert.equal(read.headers['content-type'], mime)
    assert.deepEqual(read.rawPayload, payload)
  }
})
