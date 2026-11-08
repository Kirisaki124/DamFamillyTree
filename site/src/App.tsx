import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Family, FamilyConfig } from './types.ts'
import { buildFamily, lineage, loadFamily, type LoadResult } from './lib/tree.ts'
import * as edit from './lib/edit.ts'
import { TreeView } from './components/TreeView.tsx'
import { Toolbar } from './components/Toolbar.tsx'
import { DetailPanel } from './components/DetailPanel.tsx'
import { ExportDialog } from './components/ExportDialog.tsx'
import { PersonEditor, type EditorApi } from './components/PersonEditor.tsx'
import { SaveDialog } from './components/SaveDialog.tsx'
import type { Orientation } from './lib/layout.ts'

type Theme = 'light' | 'dark'

const store = {
  get(k: string) {
    try { return localStorage.getItem(k) } catch { return null }
  },
  set(k: string, v: string) {
    try { localStorage.setItem(k, v) } catch { /* private mode */ }
  },
}

function initialTheme(): Theme {
  const saved = store.get('theme')
  if (saved === 'light' || saved === 'dark') return saved
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** Collapse everyone at generation >= gen who has children, so the tree shows down to `gen`. */
function collapseFrom(family: Family, gen: number): Set<string> {
  return new Set(family.all.filter((p) => p.gen >= gen && p.children.length).map((p) => p.id))
}

export default function App() {
  const [result, setResult] = useState<LoadResult | null>(null)
  const [theme, setTheme] = useState<Theme>(initialTheme)

  useEffect(() => {
    loadFamily().then(setResult)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    store.set('theme', theme)
  }, [theme])

  if (!result) return <div className="splash">Đang tải gia phả…</div>
  if (!result.ok)
    return (
      <div className="error-screen">
        <h1>{result.title}</h1>
        <p>Sửa các lỗi sau trong <code>family.json</code> rồi tải lại trang:</p>
        <ul>
          {result.errors.map((e, i) => (
            <li key={i}>
              <code>{e.path}</code> — {e.message}
            </li>
          ))}
        </ul>
      </div>
    )
  return <FamilyApp loaded={result.config} theme={theme} onTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} />
}

interface Init {
  original: FamilyConfig
  baseHash: string
  config: FamilyConfig
  editMode: boolean
  staleDraft: boolean
}

/** Restore an unsaved draft from this browser, if any. */
function initEditing(loaded: FamilyConfig): Init {
  const original = edit.withUids(loaded)
  const baseHash = edit.hash(edit.fingerprint(original))
  const draft = edit.loadDraft()
  if (!draft) return { original, baseHash, config: original, editMode: false, staleDraft: false }
  if (edit.fingerprint(draft.config) === edit.fingerprint(original)) {
    edit.saveDraft(null) // the draft has been published — nothing left to keep
    return { original, baseHash, config: original, editMode: false, staleDraft: false }
  }
  return { original, baseHash, config: draft.config, editMode: true, staleDraft: draft.baseHash !== baseHash }
}

function FamilyApp({ loaded, theme, onTheme }: { loaded: FamilyConfig; theme: Theme; onTheme: () => void }) {
  const [init] = useState(() => initEditing(loaded))
  const [original, setOriginal] = useState(init.original)
  const [baseHash, setBaseHash] = useState(init.baseHash)
  const [config, setConfig] = useState(init.config)
  const [history, setHistory] = useState<FamilyConfig[]>([])
  const [editMode, setEditMode] = useState(init.editMode)
  const [staleDraft, setStaleDraft] = useState(init.staleDraft)
  const [saveOpen, setSaveOpen] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [justAdded, setJustAdded] = useState<string | null>(null)

  const family = useMemo(() => buildFamily(config), [config])

  const [depth, setDepth] = useState(family.maxGen)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [orientation, setOrientation] = useState<Orientation>(() =>
    store.get('orientation') === 'horizontal' ? 'horizontal' : 'vertical',
  )
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [fitNonce, setFitNonce] = useState(0)
  const [exportOpen, setExportOpen] = useState(false)

  const selected = selectedId ? family.byId.get(selectedId) ?? null : null
  const pathIds = useMemo(() => new Set(selected ? lineage(selected).map((p) => p.id) : []), [selected])

  const summary = useMemo(() => edit.summarize(original, config), [original, config])
  const dirty = useMemo(() => edit.fingerprint(original) !== edit.fingerprint(config), [original, config])

  // Keep the draft in this browser so a reload / closed tab doesn't lose work.
  useEffect(() => {
    edit.saveDraft(dirty ? { baseHash, savedAt: new Date().toISOString(), config } : null)
  }, [config, dirty, baseHash])

  const pick = useCallback(
    (id: string) => {
      const p = family.byId.get(id)
      if (!p) return
      // Expand every ancestor so the person is visible.
      setCollapsed((prev) => {
        const next = new Set(prev)
        for (let a = p.parent; a; a = a.parent) next.delete(a.id)
        return next
      })
      setSelectedId(id)
      setFocus((f) => ({ id, nonce: (f?.nonce ?? 0) + 1 }))
    },
    [family],
  )

  // Select a person that only exists after the next render (newly added / moved).
  const pendingPick = useRef<string | null>(null)
  useEffect(() => {
    const id = pendingPick.current
    if (id && family.byId.has(id)) {
      pendingPick.current = null
      pick(id)
    }
  }, [family, pick])

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const select = useCallback((id: string) => setSelectedId((cur) => (cur === id ? null : id)), [])

  // ---------- editing ----------
  const configRef = useRef(config)
  configRef.current = config

  /** Apply an edit; `record` pushes the previous state onto the undo stack. */
  const commit = useCallback((next: FamilyConfig, record = true) => {
    const prev = configRef.current
    if (next === prev) return
    if (record) setHistory((h) => [...h.slice(-79), prev])
    setConfig(next)
  }, [])

  const historyRef = useRef(history)
  historyRef.current = history
  const undo = useCallback(() => {
    const h = historyRef.current
    if (!h.length) return
    setConfig(h[h.length - 1])
    setHistory(h.slice(0, -1))
  }, [])

  const api: EditorApi = useMemo(
    () => ({
      beginTextEdit: () => setHistory((h) => (h[h.length - 1] === configRef.current ? h : [...h.slice(-79), configRef.current])),
      update: (uid, patch, recordUndo = false) => commit(edit.updateFields(configRef.current, uid, patch), recordUndo),
      addChild: (uid) => {
        const r = edit.addChild(configRef.current, uid)
        if (!r.uid) return
        commit(r.config)
        setCollapsed((prev) => {
          const next = new Set(prev)
          next.delete(uid)
          return next
        })
        pendingPick.current = r.uid
        setJustAdded(r.uid)
      },
      addSibling: (uid) => {
        const r = edit.addSibling(configRef.current, uid)
        if (!r.uid) return
        commit(r.config)
        pendingPick.current = r.uid
        setJustAdded(r.uid)
      },
      reorder: (uid, dir) => commit(edit.reorder(configRef.current, uid, dir)),
      canReparent: (uid, target) => edit.canReparent(configRef.current, uid, target),
      reparent: (uid, target) => {
        commit(edit.reparent(configRef.current, uid, target))
        pendingPick.current = uid
      },
      remove: (uid) => {
        const r = edit.remove(configRef.current, uid)
        commit(r.config)
        if (r.parentUid) pendingPick.current = r.parentUid
        else setSelectedId(null)
      },
    }),
    [commit],
  )

  // Ctrl/Cmd+Z outside text fields = undo the last tree edit.
  useEffect(() => {
    if (!editMode) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select')) return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editMode, undo])

  const discard = () => {
    setConfig(original)
    setHistory([])
    setStaleDraft(false)
    setConfirmDiscard(false)
  }

  const published = (saved: FamilyConfig) => {
    setOriginal(saved)
    setConfig(saved)
    setBaseHash(edit.hash(edit.fingerprint(saved)))
    setHistory([])
    setStaleDraft(false)
    setSaveOpen(false)
    setEditMode(false)
    edit.saveDraft(null)
  }

  return (
    <div className={`app${editMode ? ' editing' : ''}`}>
      <Toolbar
        family={family}
        depth={depth}
        orientation={orientation}
        theme={theme}
        editMode={editMode}
        onPick={pick}
        onDepth={(g) => {
          setDepth(g)
          setCollapsed(collapseFrom(family, g))
          setFitNonce((n) => n + 1)
        }}
        onFit={() => setFitNonce((n) => n + 1)}
        onOrientation={(o) => {
          setOrientation(o)
          store.set('orientation', o)
        }}
        onTheme={onTheme}
        onExport={() => setExportOpen(true)}
        onToggleEdit={() => setEditMode((m) => !m)}
      />

      {(editMode || dirty) && (
        <div className="editbar" role="region" aria-label="Chỉnh sửa">
          <span className="editbar-status">
            <b>{editMode ? '✎ Đang chỉnh sửa' : 'Có bản nháp chưa lưu'}</b>
            {dirty ? ` · ${summary.total} thay đổi (lưu tạm trong trình duyệt này)` : ' · chưa có thay đổi'}
          </span>
          {staleDraft && (
            <span className="editbar-warn">
              ⚠ family.json trên web đã đổi kể từ khi bạn tạo bản nháp — lưu bản nháp sẽ ghi đè thay đổi đó.
            </span>
          )}
          <span className="editbar-actions">
            <button type="button" onClick={undo} disabled={!history.length} title="Hoàn tác (Ctrl+Z)">
              ↶ Hoàn tác
            </button>
            {dirty &&
              (confirmDiscard ? (
                <>
                  <button type="button" className="danger" onClick={discard}>
                    Bỏ hết thay đổi?
                  </button>
                  <button type="button" onClick={() => setConfirmDiscard(false)}>
                    Không
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirmDiscard(true)}>
                  Bỏ thay đổi
                </button>
              ))}
            <button type="button" className="primary" disabled={!dirty} onClick={() => setSaveOpen(true)}>
              Lưu lên GitHub…
            </button>
            {!editMode && (
              <button type="button" onClick={() => setEditMode(true)}>
                Tiếp tục sửa
              </button>
            )}
          </span>
        </div>
      )}

      <main className="stage">
        <TreeView
          root={family.root}
          collapsed={collapsed}
          selectedId={selectedId}
          pathIds={pathIds}
          orientation={orientation}
          focus={focus}
          fitNonce={fitNonce}
          onSelect={select}
          onToggle={toggle}
          onBackground={() => setSelectedId(null)}
        />
        {family.branches.length > 1 && (
          <div className="legend" aria-label="Chú thích các chi">
            <span className="legend-title">Các chi (từ đời {family.branchGeneration})</span>
            {family.branches.map((b) => (
              <button key={b.id} type="button" className={`plink br-${b.branch % 8}`} onClick={() => pick(b.id)}>
                <span className="dot" />
                {b.name}
                <small>{b.descendants} hậu duệ</small>
              </button>
            ))}
          </div>
        )}
        <p className="hint">
          {editMode ? 'Bấm vào một người để sửa, thêm con, đổi thứ tự hoặc xoá' : 'Kéo để di chuyển · cuộn/chụm để phóng to · bấm vào tên để xem chi tiết'}
        </p>
        {selected &&
          (editMode ? (
            <PersonEditor
              family={family}
              person={selected}
              api={api}
              onPick={pick}
              onClose={() => setSelectedId(null)}
              autoFocusName={justAdded === selected.id}
            />
          ) : (
            <DetailPanel person={selected} onPick={pick} onClose={() => setSelectedId(null)} />
          ))}
      </main>

      {exportOpen && (
        <ExportDialog
          family={family}
          selected={selected}
          collapsed={collapsed}
          orientation={orientation}
          onClose={() => setExportOpen(false)}
          onShowAll={() => {
            setDepth(family.maxGen)
            setCollapsed(new Set())
          }}
        />
      )}
      {saveOpen && <SaveDialog config={config} summary={summary} onClose={() => setSaveOpen(false)} onPublished={published} />}
    </div>
  )
}
