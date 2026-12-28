// Run: npm test — checks the editor's tree operations against the real family.json.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import * as edit from '../src/lib/edit.ts'
import { validateFamily } from '../src/lib/validate.ts'
import type { FamilyConfig, PersonInput } from '../src/types.ts'

const fileText = readFileSync(new URL('../public/family.json', import.meta.url), 'utf8')
const original = edit.withUids(JSON.parse(fileText) as FamilyConfig)
let passed = 0
const test = (name: string, fn: () => void) => {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}
const findByName = (c: FamilyConfig, name: string): PersonInput => {
  const stack = [c.root]
  while (stack.length) {
    const p = stack.pop()!
    if (p.name === name) return p
    stack.push(...(p.children ?? []))
  }
  throw new Error(`not found: ${name}`)
}
const count = (p: PersonInput): number => 1 + (p.children ?? []).reduce((n, c) => n + count(c), 0)
const total = count(original.root)
const NHO_SINH = 'Cụ Nho Sinh (hiệu Phúc Lượng)'
const QUANG_TA = 'Cụ Quang Tá (hiệu Phúc Đức)'
const QUANG_TAN = 'Cụ Quang Tán (hiệu Phúc Tri)'

test('serialize(unchanged) reproduces family.json byte-for-byte', () => {
  assert.equal(edit.serialize(original), fileText.replace(/\r\n/g, '\n'))
})

test('serialize strips _uid and empty optional fields', () => {
  const uid = findByName(original, 'Đàm An')._uid!
  const c = edit.updateFields(original, uid, { note: '  ', spouse: 'Nguyễn Thị B' })
  const out = edit.serialize(c)
  assert.ok(!out.includes('_uid'))
  assert.ok(out.includes('"spouse": "Nguyễn Thị B"'))
  assert.ok(!('note' in findByName(JSON.parse(out), 'Đàm An')))
  assert.deepEqual(validateFamily(JSON.parse(out)), [])
})

test('updateFields does not mutate the original', () => {
  const uid = findByName(original, 'Đàm An')._uid!
  edit.updateFields(original, uid, { name: 'X' })
  assert.equal(findByName(original, 'Đàm An').name, 'Đàm An')
})

test('addChild appends a new child with a fresh uid', () => {
  const anh = findByName(original, 'Đàm Anh')
  const r = edit.addChild(original, anh._uid!)
  assert.ok(r.uid)
  const kids = findByName(r.config, 'Đàm Anh').children!
  assert.equal(kids.length, 2)
  assert.equal(kids[1]._uid, r.uid)
  assert.equal(count(r.config.root), total + 1)
  const s = edit.summarize(original, r.config)
  assert.deepEqual([s.added.length, s.edited.length, s.moved.length, s.removed.length], [1, 0, 0, 0])
})

test('addSibling inserts right after the person; root has no siblings', () => {
  const ta = findByName(original, QUANG_TA)
  const r = edit.addSibling(original, ta._uid!)
  const kids = findByName(r.config, NHO_SINH).children!
  assert.deepEqual(kids.map((k) => k.name), [QUANG_TA, 'Người mới', QUANG_TAN])
  assert.equal(edit.addSibling(original, original.root._uid!).uid, null)
})

test('reorder swaps siblings and is reported as moved', () => {
  const tan = findByName(original, QUANG_TAN)
  const c = edit.reorder(original, tan._uid!, -1)
  assert.deepEqual(findByName(c, NHO_SINH).children!.map((k) => k.name), [QUANG_TAN, QUANG_TA])
  assert.equal(edit.reorder(c, tan._uid!, -1), c, 'already first → unchanged')
  assert.equal(edit.summarize(original, c).moved.length, 2)
})

test('reparent moves a whole subtree; cannot move under own descendant', () => {
  const toan = findByName(original, 'Cụ Đàm Thận Toàn')
  const dietUid = findByName(original, 'Cụ Điệt')._uid!
  const hoiUid = findByName(original, 'Cụ Đàm Thận Hội')._uid!
  assert.equal(edit.canReparent(original, toan._uid!, hoiUid), false)
  const c = edit.reparent(original, toan._uid!, dietUid)
  assert.equal(count(c.root), total)
  assert.ok(findByName(c, 'Cụ Điệt').children!.some((k) => k.name === 'Cụ Đàm Thận Toàn'))
  assert.equal(count(findByName(c, 'Cụ Đàm Thận Toàn')), count(toan))
  assert.deepEqual(edit.summarize(original, c).moved, ['Cụ Đàm Thận Toàn'])
})

test('remove deletes descendants; younger siblings are not reported as moved', () => {
  const chu = findByName(original, 'Cụ Đàm Thận Chu (hiệu Phúc Giang), tự Đạo Đức')
  const toan = findByName(original, 'Cụ Đàm Thận Toàn')
  const r = edit.remove(original, toan._uid!)
  assert.equal(r.parentUid, chu._uid)
  assert.equal(count(r.config.root), total - count(toan))
  const s = edit.summarize(original, r.config)
  assert.equal(s.removed.length, count(toan))
  assert.equal(s.moved.length, 0)
  assert.equal(edit.remove(original, original.root._uid!).config, original, 'root cannot be removed')
})

test('fingerprint ignores the updated date', () => {
  assert.equal(edit.fingerprint(original), edit.fingerprint({ ...original, updated: '2099-01-01' }))
})

console.log(`\n${passed} tests passed`)
