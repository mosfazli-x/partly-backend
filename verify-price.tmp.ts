import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const sku = 'VERIFY-PRICE-1'
let productId = ''
try {
  await db.product.deleteMany({ where: { sku } })
  const category = await db.category.findFirst({ orderBy: { sortOrder: 'asc' } })
  if (!category) throw new Error('no category to attach the verification product to')
  const product = await db.product.create({
    data: {
      sku, name: 'بررسی نمایش قیمت', slug: `verify-price-${Date.now()}`, description: 'توضیح',
      price: 1_250_000, stock: 2, brand: 'تست', image: '/products/brake-pad.svg', tags: [],
      packaging: 'CARTON', categoryId: category.id, status: 'ACTIVE', vendorId: null,
    },
  })
  productId = product.id
  const response = await fetch(`http://localhost:3000/products/${product.slug}`)
  const html = await response.text()
  const checks: Record<string, boolean> = {
    status: response.status === 200,
    unitPriceLabel: html.includes('قیمت واحد'),
    thousandsUnit: html.includes('هزار تومان'),
    separatedNumber: html.includes('۱٬۲۵۰') || html.includes('1,250') || html.includes('۱,۲۵۰'),
    words: html.includes('یک میلیون و دویست و پنجاه هزار تومان'),
    conditionRemoved: !html.includes('وضعیت کالا'),
  }
  console.log(checks)
  if (Object.values(checks).some(ok => !ok)) throw new Error(`failed checks: ${Object.entries(checks).filter(([, ok]) => !ok).map(([key]) => key).join(', ')}`)
} finally {
  if (productId) await db.product.delete({ where: { id: productId } }).catch(() => {})
  await db.$disconnect()
}
