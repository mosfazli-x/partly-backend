// Hierarchical category classification codes.
//
// Root categories are three digits: 101-199 for car equipment and 201-299 for
// motorcycle equipment. Every nested level appends two digits from 01 to 99, so
// 101 -> 10101 -> 1010101 identifies a root branch, its second level and a third
// level below it. The code is therefore both a stable identifier and a full path,
// which makes product location fast without walking the tree.

export const CAR_ROOT_MIN = 101
export const CAR_ROOT_MAX = 199
export const MOTORCYCLE_ROOT_MIN = 201
export const MOTORCYCLE_ROOT_MAX = 299
export const MAX_CATEGORY_DEPTH = 5

export type EquipmentType = 'CAR' | 'MOTORCYCLE'

const ROOT_PATTERN = '1(?:0[1-9]|[1-9][0-9])|2(?:0[1-9]|[1-9][0-9])'
const SUFFIX_PATTERN = '0[1-9]|[1-9][0-9]'
const CATEGORY_CODE_RE = new RegExp(`^(?:${ROOT_PATTERN})(?:${SUFFIX_PATTERN})*$`)
const MAX_CODE_LENGTH = 3 + (MAX_CATEGORY_DEPTH - 1) * 2

export function isCategoryCode(value: unknown): value is string {
  return typeof value === 'string' && CATEGORY_CODE_RE.test(value) && value.length <= MAX_CODE_LENGTH
}

export function categoryCodeLevel(code: string | null | undefined): number {
  return isCategoryCode(code) ? (code.length - 3) / 2 + 1 : 0
}

export function categoryRootCode(code: string | null | undefined): string | null {
  return isCategoryCode(code) ? code.slice(0, 3) : null
}

export function categoryParentCode(code: string | null | undefined): string | null {
  return typeof code === 'string' && code.length > 3 ? code.slice(0, -2) : null
}
export const categoryCodeParent = categoryParentCode

export function categoryCodeSuffix(code: string | null | undefined): string | null {
  return isCategoryCode(code) && code.length > 3 ? code.slice(-2) : null
}

export function equipmentTypeOfCode(code: string | null | undefined): EquipmentType | null {
  const root = categoryRootCode(code)
  if (!root) return null
  return root.startsWith('1') ? 'CAR' : 'MOTORCYCLE'
}
export const categoryEquipmentType = equipmentTypeOfCode

/** Returns the first free two-digit suffix below a parent code, or null when full. */
export function nextCategoryCode(parentCode: string | null | undefined, usedCodes: Iterable<string | null | undefined>): string | null {
  if (!isCategoryCode(parentCode)) return null
  const used = new Set(usedCodes)
  for (let index = 1; index <= 99; index++) {
    const code = parentCode + String(index).padStart(2, '0')
    if (!used.has(code)) return code
  }
  return null
}

export type CategoryRow = {
  id: string
  parentId: string | null
  code: string | null
  name: string
  slug: string
  description?: string | null
  icon?: string | null
  sortOrder: number
  productCount?: number
  directProductCount?: number
}

export type CategoryBreadcrumb = { id: string; name: string; slug: string; code: string | null }

export type CategoryNode = CategoryRow & {
  equipmentType: EquipmentType | null
  depth: number
  path: CategoryBreadcrumb[]
  children: CategoryNode[]
}

const byOrder = (a: CategoryRow, b: CategoryRow) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fa')

/** Builds the full, unbounded category tree and fills traversal metadata. */
export function buildCategoryTree<T extends CategoryRow>(rows: T[]): CategoryNode[] {
  const nodes = new Map<string, CategoryNode>()
  for (const row of rows) {
    nodes.set(row.id, {
      ...row,
      directProductCount: row.directProductCount ?? row.productCount ?? 0,
      productCount: 0,
      equipmentType: equipmentTypeOfCode(row.code),
      depth: 0,
      path: [],
      children: [],
    })
  }
  const roots: CategoryNode[] = []
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const visit = (node: CategoryNode, parent: CategoryNode | null) => {
    node.depth = parent ? parent.depth + 1 : 0
    node.path = parent ? [...parent.path, { id: parent.id, name: parent.name, slug: parent.slug, code: parent.code }] : []
    node.children.sort(byOrder)
    let total = node.directProductCount ?? 0
    for (const child of node.children) {
      visit(child, node)
      total += child.productCount ?? 0
    }
    node.productCount = total
  }
  roots.sort(byOrder)
  for (const root of roots) visit(root, null)
  return roots
}

/** Returns the node id plus every descendant id, used to filter a whole branch. */
export function descendantIds(rows: Pick<CategoryRow, 'id' | 'parentId'>[], rootId: string): string[] {
  const children = new Map<string, string[]>()
  for (const row of rows) {
    if (!row.parentId) continue
    const list = children.get(row.parentId) ?? []
    list.push(row.id)
    children.set(row.parentId, list)
  }
  const ids: string[] = []
  const seen = new Set<string>()
  const stack = [rootId]
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    stack.push(...(children.get(id) ?? []))
  }
  return ids.sort()
}

/** Flattens a tree into nodes sorted by depth, useful for search and option lists. */
export function flattenCategoryTree(nodes: CategoryNode[]): CategoryNode[] {
  const list: CategoryNode[] = []
  const visit = (node: CategoryNode) => { list.push(node); node.children.forEach(visit) }
  nodes.forEach(visit)
  return list
}
