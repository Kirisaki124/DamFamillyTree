import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import type { Family, Person, Sex } from '../types.ts'
import type { EditableField, FieldPatch } from '../lib/edit.ts'
import { search } from '../lib/tree.ts'

export interface EditorApi {
  /** Call once when a text field gains focus, so the whole edit of that field is one undo step. */
  beginTextEdit: () => void
  update: (uid: string, patch: FieldPatch, recordUndo?: boolean) => void
  addChild: (uid: string) => void
  addSibling: (uid: string) => void
  reorder: (uid: string, dir: -1 | 1) => void
  canReparent: (uid: string, newParentUid: string) => boolean
  reparent: (uid: string, newParentUid: string) => void
  remove: (uid: string) => void
}

interface Props {
  family: Family
  person: Person
  api: EditorApi
  onPick: (id: string) => void
  onClose: () => void
  /** Focus + select the name field (used right after adding a new person). */
  autoFocusName: boolean
}

const TEXT_FIELDS: { key: Exclude<EditableField, 'name' | 'sex' | 'note'>; label: (p: Person) => string; placeholder: string }[] = [
  { key: 'birthDate', label: () => 'Năm sinh', placeholder: 'vd: 1990, Canh Ngọ' },
  { key: 'deathDate', label: () => 'Ngày mất / ngày giỗ', placeholder: 'vd: 15/7 âm lịch' },
  { key: 'spouse', label: (p) => (p.sex === 'F' ? 'Chồng' : 'Vợ'), placeholder: 'Họ tên' },
]

export function PersonEditor({ family, person: p, api, onPick, onClose, autoFocusName }: Props) {
  const nameRef = useRef<HTMLInputElement>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [moving, setMoving] = useState(false)
  const [moveQuery, setMoveQuery] = useState('')
  const isRoot = !p.parent
  const index = p.parent ? p.parent.children.indexOf(p) : 0
  const siblings = p.parent?.children.length ?? 1

  useEffect(() => {
    setConfirmDelete(false)
    setMoving(false)
    setMoveQuery('')
  }, [p.id])

  useEffect(() => {
    if (autoFocusName && nameRef.current) {
      nameRef.current.focus()
      nameRef.current.select()
    }
  }, [autoFocusName, p.id])

  const candidates = useMemo(() => {
    if (!moving) return []
    const list = moveQuery.trim() ? search(family, moveQuery, 40) : family.all.filter((x) => x.children.length > 0)
    return list.filter((x) => api.canReparent(p.id, x.id)).slice(0, 12)
  }, [moving, moveQuery, family, p.id, api])

  const field = (key: EditableField, value: string) => ({
    value,
    onFocus: api.beginTextEdit,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => api.update(p.id, { [key]: e.target.value }),
  })

  return (
    <aside className="panel editor" onClick={(e) => e.stopPropagation()}>
      <div className="panel-head">
        <div>
          <span className="eyebrow">Đời {p.gen} · đang sửa</span>
          <h2>{p.name || <i className="muted">(chưa có tên)</i>}</h2>
        </div>
        <button type="button" className="icon close" onClick={onClose} aria-label="Đóng">
          ×
        </button>
      </div>

      <div className="form">
        <label className={`f${p.name.trim() ? '' : ' invalid'}`}>
          <span>Họ tên *</span>
          <input ref={nameRef} type="text" {...field('name', p.name)} />
          {!p.name.trim() && <em>Tên không được để trống</em>}
        </label>

        <div className="f">
          <span>Giới tính</span>
          <div className="seg">
            {(['M', 'F'] as Sex[]).map((s) => (
              <button key={s} type="button" className={p.sex === s ? 'on' : ''} onClick={() => p.sex !== s && api.update(p.id, { sex: s }, true)}>
                {s === 'M' ? 'Nam' : 'Nữ'}
              </button>
            ))}
          </div>
        </div>

        {TEXT_FIELDS.map((f) => (
          <label key={f.key} className="f">
            <span>{f.label(p)}</span>
            <input type="text" placeholder={f.placeholder} {...field(f.key, p[f.key] ?? '')} />
          </label>
        ))}

        <label className="f">
          <span>Ghi chú</span>
          <textarea rows={3} placeholder="Thông tin thêm…" {...field('note', p.note ?? '')} />
        </label>
      </div>

      <section>
        <h3>Thêm người</h3>
        <div className="btn-row">
          <button type="button" onClick={() => api.addChild(p.id)}>
            + Thêm con
          </button>
          <button type="button" onClick={() => api.addSibling(p.id)} disabled={isRoot} title="Thêm em ngay sau người này">
            + Thêm em
          </button>
        </div>
      </section>

      {!isRoot && (
        <section>
          <h3>Thứ tự & vị trí</h3>
          <p className="muted small">
            Con thứ {index + 1}/{siblings} của{' '}
            <button type="button" className="linkish" onClick={() => onPick(p.parent!.id)}>
              {p.parent!.name}
            </button>
          </p>
          <div className="btn-row">
            <button type="button" onClick={() => api.reorder(p.id, -1)} disabled={index === 0}>
              ↑ Lên trước
            </button>
            <button type="button" onClick={() => api.reorder(p.id, 1)} disabled={index === siblings - 1}>
              ↓ Xuống sau
            </button>
            <button type="button" className={moving ? 'on' : ''} onClick={() => setMoving((m) => !m)}>
              Chuyển sang cha khác…
            </button>
          </div>
          {moving && (
            <div className="mover">
              <input
                type="search"
                autoFocus
                placeholder="Tìm người cha mới…"
                value={moveQuery}
                onChange={(e) => setMoveQuery(e.target.value)}
              />
              <ul>
                {candidates.length === 0 && <li className="muted small">Không có lựa chọn phù hợp</li>}
                {candidates.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => {
                        api.reparent(p.id, c.id)
                        setMoving(false)
                      }}
                    >
                      {c.name}
                      <small>Đời {c.gen}</small>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="muted small">
                {p.name} {p.descendants ? `và ${p.descendants} hậu duệ ` : ''}sẽ trở thành con út của người được chọn.
              </p>
            </div>
          )}
        </section>
      )}

      {!isRoot && (
        <section>
          <h3>Xoá</h3>
          {!confirmDelete ? (
            <button type="button" className="danger" onClick={() => setConfirmDelete(true)}>
              Xoá {p.name || 'người này'}
              {p.descendants ? ` và ${p.descendants} hậu duệ` : ''}
            </button>
          ) : (
            <div className="confirm">
              <p>
                Xoá <b>{p.name}</b>
                {p.descendants ? (
                  <>
                    {' '}
                    và <b>{p.descendants}</b> hậu duệ
                  </>
                ) : null}{' '}
                khỏi cây? Có thể hoàn tác.
              </p>
              <div className="btn-row">
                <button type="button" className="danger" onClick={() => api.remove(p.id)}>
                  Xoá
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)}>
                  Huỷ
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </aside>
  )
}
