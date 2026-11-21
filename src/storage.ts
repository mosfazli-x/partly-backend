import { randomUUID } from 'node:crypto'
import { GetObjectCommand, PutObjectCommand, S3Client, type S3ClientConfig } from '@aws-sdk/client-s3'
import { fileTypeFromBuffer } from 'file-type'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { fail } from './security.js'

export const MAX_PRODUCT_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_PRODUCT_VIDEO_BYTES = 50 * 1024 * 1024
export const MAX_PRODUCT_MEDIA_BYTES = MAX_PRODUCT_VIDEO_BYTES
// SVG is deliberately excluded: it can execute script when served from the API origin.
const mediaTypes = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/heic': 'heic', 'image/heif': 'heif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v',
  'video/x-msvideo': 'avi', 'video/mpeg': 'mpeg', 'video/3gpp': '3gp', 'video/x-matroska': 'mkv',
} as const
const extensions = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', bmp: 'image/bmp', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', m4v: 'video/x-m4v',
  avi: 'video/x-msvideo', mpeg: 'video/mpeg', '3gp': 'video/3gpp', mkv: 'video/x-matroska',
} as const
const objectKey = /^products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp|gif|avif|bmp|tiff|heic|heif|mp4|webm|ogv|mov|m4v|avi|mpeg|3gp|mkv)$/
const isVideo = (mime: string) => mime.startsWith('video/')
const unavailable = () => fail(503, 'سرویس بارگذاری تصویر در دسترس نیست؛ دوباره تلاش کنید')

type StorageClient = {
  send(command: PutObjectCommand | GetObjectCommand, options: { abortSignal: AbortSignal }): Promise<any>
  destroy(): void
}
export type ImageStorage = {
  upload(body: Buffer, contentType: string): Promise<string>
  read(key: string): Promise<{ body: Buffer; contentType: string }>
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
      // A root-relative base (for example /api/product-images) keeps the bucket private and
      // serves objects through this API instead of requiring public bucket access.
      const publicBaseUrl = (value: string) => {
        if (value.startsWith('/') && !value.startsWith('//')) {
          if (/[?#]/.test(value) || value.includes('..') || !value.replace(/\/+$/, '')) throw new Error('Invalid storage path')
          return value.replace(/\/+$/, '')
        }
        return httpsUrl(value)
      }
      const bucket = required('S3_BUCKET')
      const region = required('S3_REGION')
      const accessKeyId = required('S3_ACCESS_KEY_ID')
      const secretAccessKey = required('S3_SECRET_ACCESS_KEY')
      const publicBase = publicBaseUrl(required('S3_PUBLIC_BASE_URL'))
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
      if (!Object.hasOwn(mediaTypes, mime)) return fail(415, 'فقط تصویر JPEG، PNG، WebP، GIF، AVIF، BMP، TIFF یا HEIC و ویدیوی MP4، WebM، OGG، MOV، M4V، AVI، MPEG، 3GP یا MKV مجاز است')
      if (!body.length) return fail(400, 'فایل خالی است')
      if (body.length > (isVideo(mime) ? MAX_PRODUCT_VIDEO_BYTES : MAX_PRODUCT_IMAGE_BYTES)) return fail(413, 'حجم فایل بیش از حد مجاز است')
      let detected
      try { detected = await fileTypeFromBuffer(body) } catch { /* Truncated headers are invalid media. */ }
      if (!detected || detected.mime !== mime) return fail(415, 'محتوای فایل با نوع اعلام‌شده مطابقت ندارد')
      const { client, bucket, publicBase } = configure()
      const key = `products/${randomUUID()}.${mediaTypes[mime as keyof typeof mediaTypes]}`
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
    async read(key) {
      // Only keys produced by upload() are readable; this blocks path traversal and listing.
      if (!objectKey.test(key)) return fail(404, 'تصویر پیدا نشد')
      const { client, bucket } = configure()
      let output: { Body?: { transformToByteArray(): Promise<Uint8Array> } }
      try {
        output = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(20000) })
      } catch (error) {
        const missing = (error as { name?: string }).name === 'NoSuchKey' || (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404
        return missing ? fail(404, 'تصویر پیدا نشد') : unavailable()
      }
      if (!output.Body) return fail(404, 'تصویر پیدا نشد')
      const ext = key.slice(key.lastIndexOf('.') + 1) as keyof typeof extensions
      return { body: Buffer.from(await output.Body.transformToByteArray()), contentType: extensions[ext] }
    },
    close() { configured?.client.destroy() }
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
    upload.addContentTypeParser(Object.keys(mediaTypes), { parseAs: 'buffer', bodyLimit: MAX_PRODUCT_MEDIA_BYTES }, (_request, body, done) => done(null, body))
    upload.addHook('onClose', async () => storage.close())
    upload.post('/api/admin/product-image', { onRequest: admin, bodyLimit: MAX_PRODUCT_MEDIA_BYTES }, async (request, reply) => {
      if (!Buffer.isBuffer(request.body)) return fail(400, 'بدنه درخواست باید تصویر یا ویدیو باشد')
      const image = await storage.upload(request.body, request.headers['content-type'] ?? '')
      return reply.code(201).send({ image })
    })
    // Public, unauthenticated image reads for product URLs generated by upload().
    upload.get('/api/product-images/products/:file', async (request, reply) => {
      const { file } = request.params as { file: string }
      const image = await storage.read(`products/${file}`)
      return reply
        .header('Content-Type', image.contentType)
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .header('X-Content-Type-Options', 'nosniff')
        .send(image.body)
    })
  })
}
