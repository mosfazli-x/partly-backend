import { randomUUID } from 'node:crypto'
import { PutObjectCommand, S3Client, type S3ClientConfig } from '@aws-sdk/client-s3'
import { fileTypeFromBuffer } from 'file-type'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { fail } from './security.js'

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024
const imageTypes = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const
const unavailable = () => fail(503, 'سرویس بارگذاری تصویر در دسترس نیست؛ دوباره تلاش کنید')

type StorageClient = {
  send(command: PutObjectCommand, options: { abortSignal: AbortSignal }): Promise<unknown>
  destroy(): void
}
export type ImageStorage = {
  upload(body: Buffer, contentType: string): Promise<string>
  close(): void
}

// Read only explicit server configuration; never fall back to ambient AWS credentials.
export function createImageStorage(
  env: NodeJS.ProcessEnv = process.env,
  clientFactory: (config: S3ClientConfig) => StorageClient = config => new S3Client(config),
): ImageStorage {
  let configured: { client: StorageClient; bucket: string; publicBase: string } | undefined
  const configure = () => {
    if (configured) return configured
    try {
      const required = (name: string) => {
        const value = env[name]?.trim()
        if (!value) throw new Error('Missing storage configuration')
        return value
      }
      const httpsUrl = (value: string) => {
        const url = new URL(value)
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Invalid storage URL')
        return url.toString().replace(/\/+$/, '')
      }
      const bucket = required('S3_BUCKET')
      const region = required('S3_REGION')
      const accessKeyId = required('S3_ACCESS_KEY_ID')
      const secretAccessKey = required('S3_SECRET_ACCESS_KEY')
      const publicBase = httpsUrl(required('S3_PUBLIC_BASE_URL'))
      const endpoint = httpsUrl(env.S3_ENDPOINT?.trim() || 'https://c318409.parspack.net')
      const pathStyle = env.S3_FORCE_PATH_STYLE?.trim() || 'true'
      if (pathStyle !== 'true' && pathStyle !== 'false') throw new Error('Invalid path style')
      const client = clientFactory({
        endpoint, region, credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: pathStyle === 'true', maxAttempts: 2,
        // Optional AWS checksum extensions are not supported by every S3-compatible provider.
        requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
      })
      configured = { client, bucket, publicBase }
      return configured
    } catch {
      return unavailable()
    }
  }
  return {
    async upload(body, contentType) {
      const mime = contentType.split(';', 1)[0]!.trim().toLowerCase()
      if (!Object.hasOwn(imageTypes, mime)) return fail(415, 'فقط تصویر JPEG، PNG یا WebP مجاز است')
      if (!body.length) return fail(400, 'تصویر خالی است')
      if (body.length > MAX_PRODUCT_IMAGE_BYTES) return fail(413, 'حجم تصویر نباید بیشتر از ۵ مگابایت باشد')
      let detected
      try { detected = await fileTypeFromBuffer(body) } catch { /* Truncated headers are invalid images. */ }
      if (!detected || detected.mime !== mime) return fail(415, 'محتوای تصویر با نوع اعلام‌شده مطابقت ندارد')
      const { client, bucket, publicBase } = configure()
      const key = `products/${randomUUID()}.${imageTypes[mime as keyof typeof imageTypes]}`
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket, Key: key, Body: body, ContentType: mime,
          ContentLength: body.length, CacheControl: 'public, max-age=31536000, immutable',
        }), { abortSignal: AbortSignal.timeout(20000) })
      } catch {
        // Provider messages can contain credentials, bucket names and internal endpoints.
        return unavailable()
      }
      return `${publicBase}/${key}`
    },
    close() { configured?.client.destroy() },
  }
}

export async function registerProductImageRoute(
  app: FastifyInstance,
  admin: (request: FastifyRequest) => Promise<void>,
  storage: ImageStorage = createImageStorage(),
) {
  await app.register(async upload => {
    // Parsers and limits are isolated from all other routes, including JSON product APIs.
    upload.removeAllContentTypeParsers()
    upload.addContentTypeParser(Object.keys(imageTypes), { parseAs: 'buffer', bodyLimit: MAX_PRODUCT_IMAGE_BYTES }, (_request, body, done) => done(null, body))
    upload.addHook('onClose', async () => storage.close())
    upload.post('/api/admin/product-image', { onRequest: admin, bodyLimit: MAX_PRODUCT_IMAGE_BYTES }, async (request, reply) => {
      if (!Buffer.isBuffer(request.body)) return fail(400, 'بدنه درخواست باید تصویر باشد')
      const image = await storage.upload(request.body, request.headers['content-type'] ?? '')
      return reply.code(201).send({ image })
    })
  })
}
