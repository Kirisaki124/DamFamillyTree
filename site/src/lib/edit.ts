// Editing family.json in the browser.
// The working copy is the same nested FamilyConfig, with a runtime `_uid` on every person so the
// selection / collapsed state survives reordering, moving and deleting. `_uid` is stripped on save.
import type { FamilyConfig, PersonInput, Sex } from '../types.ts'

export type EditableField = 'name' | 'sex' | 'birthDate' | 'deathDate' | 'spouse' | 'note'
export type FieldPatch = Partial<Record<EditableField, string>>

let counter = 0
const newUid = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`

/** Deterministic ids for the loaded file (r, r.0, r.0.1 …) so a saved draft matches the same file next visit. */
export function withUids(config: FamilyConfig): FamilyConfig {
  const c = structuredClone(config)
  const walk = (p: PersonInput, id: string) => {
    p._uid = id
    p.children?.forEach((ch, i) => walk(ch, `${id}.${i}`))
  }
  walk(c.root, 'r')
  return c
}

const PERSON_ORDER: (keyof PersonInput)[] = ['name', 'sex', 'birthDate', 'deathDate', 'spouse', 'note']

function cleanPerson(p: PersonInput): PersonInput {
  const out: Record<string, unknown> = {}
  for (const k of PERSON_ORDER) {
    const v = p[k]
    if (typeof v === 'string' && (v.trim() || k === 'name')) out[k] = v.trim()
  }
  if (p.children?.length) out.children = p.children.map(cleanPerson)
  return out as unknown as PersonInput
}

/** The exact text to write to family.json (stable key order, no runtime fields, no empty values). */
export function serialize(config: FamilyConfig, opts: { updated?: string } = {}): string {
  const out: Record<string, unknown> = {}
  if (config.$schema !== undefined) out.$schema = config.$schema
  if (config.familyName !== undefined) out.familyName = config.familyName
  const updated = opts.updated ?? config.updated
  if (updated !== undefined) out.updated = updated
  if (config.branchGeneration !== undefined) out.branchGeneration = config.branchGeneration
  out.root = cleanPerson(config.root)
  return JSON.stringify(out, null, 2) + '\n'
}

/** Comparable form that ignores the `updated` date. */
export const fingerprint = (config: FamilyConfig) => serialize({ ...config, updated: undefined })

export function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

interface Found {
  node: PersonInput
  parent: PersonInput | null
  index: number
}

function find(root: PersonInput, uid: string): Found | null {
  if (root._uid === uid) return { node: root, parent: null, index: 0 }
  const stack: PersonInput[] = [root]
  while (stack.length) {
    const p = stack.pop()!
    const kids = p.children ?? []
    for (let i = 0; i < kids.length; i++) {
      if (kids[i]._uid === uid) return { node: kids[i], parent: p, index: i }
      stack.push(kids[i])
    }
  }
  return null
}

const isInside = (node: PersonInput, uid: string): boolean =>
  node._uid === uid || (node.children ?? []).some((c) => isInside(c, uid))

/** Apply `fn` to a deep copy. Returns the original object unchanged if `fn` returns false. */
function mutate(config: FamilyConfig, fn: (root: PersonInput) => boolean | void): FamilyConfig {
  const c = structuredClone(config)
  return fn(c.root) === false ? config : c
}

export function updateFields(config: FamilyConfig, uid: string, patch: FieldPatch): FamilyConfig {
  return mutate(config, (root) => {
    const f = find(root, uid)
    if (!f) return false
    for (const [k, v] of Object.entries(patch) as [EditableField, string][]) {
      if (k === 'sex') f.node.sex = v as Sex
      else if (k === 'name') f.node.name = v
      else if (v === '') delete f.node[k]
      else f.node[k] = v
    }
  })
}

export function newPerson(sex: Sex = 'M'): PersonInput {
  return { name: 'Người mới', sex, _uid: newUid() }
}

export function addChild(config: FamilyConfig, parentUid: string): { config: FamilyConfig; uid: string | null } {
  const child = newPerson()
  const next = mutate(config, (root) => {
    const f = find(root, parentUid)
    if (!f) return false
    ;(f.node.children ??= []).push(child)
  })
  return { config: next, uid: next === config ? null : child._uid! }
}

/** New sibling placed right after `uid` (younger brother/sister). */
export function addSibling(config: FamilyConfig, uid: string): { config: FamilyConfig; uid: string | null } {
  const sib = newPerson()
  const next = mutate(config, (root) => {
    const f = find(root, uid)
    if (!f?.parent) return false
    f.parent.children!.splice(f.index + 1, 0, sib)
  })
  return { config: next, uid: next === config ? null : sib._uid! }
}

/** Move up (-1) or down (+1) in birth order among siblings. */
export function reorder(config: FamilyConfig, uid: string, dir: -1 | 1): FamilyConfig {
  return mutate(config, (root) => {
    const f = find(root, uid)
    if (!f?.parent) return false
    const kids = f.parent.children!
    const j = f.index + dir
    if (j < 0 || j >= kids.length) return false
    ;[kids[f.index], kids[j]] = [kids[j], kids[f.index]]
  })
}

/** Can `uid` be moved under `newParentUid`? (not under itself or its own descendants) */
export function canReparent(config: FamilyConfig, uid: string, newParentUid: string): boolean {
  const f = find(config.root, uid)
  if (!f?.parent || f.parent._uid === newParentUid) return false
  return !isInside(f.node, newParentUid)
}

/** Move a person (with all descendants) to become the youngest child of another person. */
export function reparent(config: FamilyConfig, uid: string, newParentUid: string): FamilyConfig {
  if (!canReparent(config, uid, newParentUid)) return config
  return mutate(config, (root) => {
    const f = find(root, uid)!
    const target = find(root, newParentUid)
    if (!target) return false
    f.parent!.children!.splice(f.index, 1)
    if (!f.parent!.children!.length) delete f.parent!.children
    ;(target.node.children ??= []).push(f.node)
  })
}

/** Delete a person and all their descendants. Returns the parent's uid to select next. */
export function remove(config: FamilyConfig, uid: string): { config: FamilyConfig; parentUid: string | null } {
  const f = find(config.root, uid)
  if (!f?.parent) return { config, parentUid: null }
  const parentUid = f.parent._uid ?? null
  const next = mutate(config, (root) => {
    const g = find(root, uid)!
    g.parent!.children!.splice(g.index, 1)
    if (!g.parent!.children!.length) delete g.parent!.children
  })
  return { config: next, parentUid }
}

// ---------- change summary ----------

interface Snap {
  fields: string
  parent: string | null
  kids: string[]
  name: string
}

function snapshot(config: FamilyConfig): Map<string, Snap> {
  const m = new Map<string, Snap>()
  const walk = (p: PersonInput, parent: string | null) => {
    const fields = JSON.stringify(PERSON_ORDER.map((k) => (typeof p[k] === 'string' ? (p[k] as string).trim() : '')))
    m.set(p._uid!, { fields, parent, kids: (p.children ?? []).map((c) => c._uid!), name: p.name })
    p.children?.forEach((c) => walk(c, p._uid!))
  }
  walk(config.root, null)
  return m
}

export interface ChangeSummary {
  added: string[]
  removed: string[]
  edited: string[]
  moved: string[]
  total: number
}

export function summarize(original: FamilyConfig, current: FamilyConfig): ChangeSummary {
  const a = snapshot(original)
  const b = snapshot(current)
  const s: ChangeSummary = { added: [], removed: [], edited: [], moved: [], total: 0 }
  const moved = new Set<string>()
  for (const [uid, cur] of b) {
    const old = a.get(uid)
    if (!old) {
      s.added.push(cur.name)
      continue
    }
    if (old.fields !== cur.fields) s.edited.push(cur.name)
    if (old.parent !== cur.parent) moved.add(uid)
    // Birth-order changes: compare sibling order using only children present under this parent both times.
    const both = (list: string[], other: string[]) => list.filter((k) => other.includes(k))
    const before = both(old.kids, cur.kids)
    const after = both(cur.kids, old.kids)
    after.forEach((k, i) => k !== before[i] && moved.add(k))
  }
  for (const [uid, old] of a) if (!b.has(uid)) s.removed.push(old.name)
  s.moved = [...moved].map((uid) => b.get(uid)!.name)
  s.total = s.added.length + s.removed.length + s.edited.length + s.moved.length
  return s
}

// ---------- draft persistence (this browser only) ----------

const DRAFT_KEY = 'family-draft-v1'

export interface Draft {
  baseHash: string
  savedAt: string
  config: FamilyConfig
}

export function loadDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    return raw ? (JSON.parse(raw) as Draft) : null
  } catch {
    return null
  }
}

export function saveDraft(d: Draft | null): void {
  try {
    if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    else localStorage.removeItem(DRAFT_KEY)
  } catch {
    /* storage unavailable — draft just won't survive a reload */
  }
}
