import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCategoryTree, descendantIds, categoryCodeLevel, categoryCodeSuffix, categoryEquipmentType, categoryParentCode, categoryRootCode, flattenCategoryTree, nextCategoryCode, type CategoryRow } from '../src/categories.js'

test('classification codes split car and motorcycle equipment by root code', () => {
  assert.equal(categoryEquipmentType('101'), 'CAR')
  assert.equal(categoryEquipmentType('199'), 'CAR')
  assert.equal(categoryEquipmentType('201'), 'MOTORCYCLE')
  assert.equal(categoryEquipmentType('299'), 'MOTORCYCLE')
  assert.equal(categoryEquipmentType('10101'), 'CAR')
  assert.equal(categoryEquipmentType('20802'), 'MOTORCYCLE')
  assert.equal(categoryEquipmentType(null), null)
  assert.equal(categoryEquipmentType(''), null)
  assert.equal(categoryEquipmentType('99'), null)
  assert.equal(categoryEquipmentType('300'), null)
})

test('code depth, root, parent and suffix helpers', () => {
  assert.equal(categoryCodeLevel('101'), 1)
  assert.equal(categoryCodeLevel('10101'), 2)
  assert.equal(categoryCodeLevel('1010101'), 3)
  assert.equal(categoryCodeLevel(null), 0)
  assert.equal(categoryRootCode('1010101'), '101')
  assert.equal(categoryRootCode('20802'), '208')
  assert.equal(categoryParentCode('10101'), '101')
  assert.equal(categoryParentCode('101'), null)
  assert.equal(categoryCodeSuffix('1010101'), '01')
})

test('nextCategoryCode picks the first free suffix below a parent', () => {
  assert.equal(nextCategoryCode('101', []), '10101')
  assert.equal(nextCategoryCode('101', ['10101']), '10102')
  assert.equal(nextCategoryCode('101', ['10101', '10102']), '10103')
  assert.equal(nextCategoryCode('10101', ['1010101']), '1010102')
  assert.equal(nextCategoryCode('101', new Array(100).fill(0).map((_, i) => '101' + String(i + 1).padStart(2, '0'))), null)
})

test('category tree keeps depth metadata and aggregates products', () => {
  const rows: CategoryRow[] = [
    { id: 'root', parentId: null, code: '102', name: 'ترمز', slug: 'brakes', sortOrder: 2, directProductCount: 1 },
    { id: 'child', parentId: 'root', code: '10201', name: 'لنت', slug: 'pads', sortOrder: 2, directProductCount: 2 },
    { id: 'grand', parentId: 'child', code: '1020101', name: 'لنت جلو', slug: 'front-pads', sortOrder: 1, directProductCount: 3 },
    { id: 'override', parentId: 'root', code: '10202', name: 'دیسک', slug: 'rotors', sortOrder: 1, directProductCount: 0 },
    { id: 'motorcycle', parentId: null, code: '201', name: 'موتور', slug: 'moto', sortOrder: 1, directProductCount: 4 },
  ]
  const tree = buildCategoryTree(rows)
  assert.deepEqual(tree.map(node => node.id), ['motorcycle', 'root'])
  const brakes = tree[1]
  assert.equal(brakes.code, '102')
  assert.equal(brakes.equipmentType, 'CAR')
  assert.deepEqual(brakes.children.map(node => node.id), ['override', 'child'])
  assert.equal(brakes.children[0].code, '10202')
  assert.equal(brakes.children[0].equipmentType, 'CAR')
  assert.equal(brakes.children[1].code, '10201')
  assert.equal(brakes.children[1].depth, 1)
  assert.equal(brakes.children[1].children[0].depth, 2)
  assert.equal(brakes.children[1].children[0].code, '1020101')
  assert.deepEqual(brakes.children[1].children[0].path.map(item => item.id), ['root', 'child'])
  assert.equal(brakes.productCount, 6)
  assert.equal(brakes.children[1].productCount, 5)
  assert.equal(tree[0].equipmentType, 'MOTORCYCLE')
  assert.deepEqual(flattenCategoryTree(tree).map(node => node.id), ['motorcycle', 'root', 'override', 'child', 'grand'])
})

test('orphaned categories are promoted to roots', () => {
  const tree = buildCategoryTree([
    { id: 'orphan', parentId: 'missing', code: '103', name: 'یتیم', slug: 'orphan', sortOrder: 1 },
    { id: 'root', parentId: null, code: null, name: 'بی‌کد', slug: 'no-code', sortOrder: 2 },
  ])
  assert.deepEqual(tree.map(node => node.id), ['orphan', 'root'])
  assert.equal(tree[0].equipmentType, 'CAR')
  assert.equal(tree[1].equipmentType, null)
})

test('descendant ids include the whole branch and tolerate orphans', () => {
  const rows = [
    { id: 'root', parentId: null },
    { id: 'a', parentId: 'root' },
    { id: 'b', parentId: 'root' },
    { id: 'a1', parentId: 'a' },
    { id: 'a2', parentId: 'a' },
    { id: 'orphan', parentId: 'missing' },
  ]
  assert.deepEqual(descendantIds(rows, 'root').sort(), ['a', 'a1', 'a2', 'b', 'root'].sort())
  assert.deepEqual(descendantIds(rows, 'a'), ['a', 'a1', 'a2'])
  assert.deepEqual(descendantIds(rows, 'unknown'), ['unknown'])
})
