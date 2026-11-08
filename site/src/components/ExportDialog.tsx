import { useEffect, useMemo, useState } from 'react'
import type { Family, Person } from '../types.ts'
import type { Orientation } from '../lib/layout.ts'
import { exportPdf, planExport, type PaperMode, type PaperSize } from '../lib/exportPdf.tsx'

interface Props {
  family: Family
  selected: Person | null
  collapsed: Set<string>
  orientation: Orientation
  onClose: () => void
  onShowAll: () => void
}

const PAPER_LABEL: Record<PaperSize, string> = { fit: 'Một trang lớn', a4: 'A4', a3: 'A3' }

export function ExportDialog({ family, selected, collapsed, orientation, onClose, onShowAll }: Props) {
  const canBranch = !!selected && selected.children.length > 0
  const [scope, setScope] = useState<'all' | 'branch'>(canBranch && selected !== family.root ? 'branch' : 'all')
  const [paper, setPaper] = useState<PaperSize>('fit')
  const [mode, setMode] = useState<PaperMode>('tile')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const root = scope === 'branch' && selected ? selected : family.root
  const opts = { family, root, collapsed, orientation, paper, mode }
  const plan = useMemo(() => planExport(opts), [family, root, collapsed, orientation, paper, mode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      await exportPdf(opts)
      onClose()
    } catch (e) {
      setError((e as Error).message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const pageDesc =
    paper === 'fit'
      ? `1 trang ${Math.round(plan.pageW / 72 * 2.54)} × ${Math.round(plan.pageH / 72 * 2.54)} cm — phóng to thoải mái trên máy, hoặc in khổ lớn`
      : mode === 'shrink'
        ? `1 trang ${PAPER_LABEL[paper]} ${plan.pageW > plan.pageH ? 'ngang' : 'dọc'} — chữ có thể rất nhỏ`
        : `${plan.pages} trang ${PAPER_LABEL[paper]} ${plan.pageW > plan.pageH ? 'ngang' : 'dọc'} (${plan.rows} hàng × ${plan.cols} cột) — ghép lại thành sơ đồ lớn`

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="export-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="export-title">Xuất sơ đồ ra PDF</h2>
          <button type="button" className="icon close" onClick={onClose} disabled={busy} aria-label="Đóng">
            ×
          </button>
        </div>

        <fieldset>
          <legend>Phạm vi</legend>
          <label className="opt">
            <input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} />
            <span>
              Cả cây gia phả
              <small>{family.all.length} người · {family.maxGen} đời</small>
            </span>
          </label>
          <label className={`opt${canBranch ? '' : ' disabled'}`}>
            <input type="radio" name="scope" disabled={!canBranch} checked={scope === 'branch'} onChange={() => setScope('branch')} />
            <span>
              {selected ? `Chi của ${selected.name}` : 'Một chi (nhánh)'}
              <small>
                {canBranch
                  ? `${selected!.descendants + 1} người, từ đời ${selected!.gen}`
                  : selected
                    ? 'Người này chưa có con'
                    : 'Bấm chọn một người trên sơ đồ trước'}
              </small>
            </span>
          </label>
        </fieldset>

        <fieldset>
          <legend>Khổ giấy</legend>
          <div className="seg">
            {(['fit', 'a4', 'a3'] as PaperSize[]).map((p) => (
              <button key={p} type="button" className={paper === p ? 'on' : ''} onClick={() => setPaper(p)}>
                {PAPER_LABEL[p]}
              </button>
            ))}
          </div>
          {paper !== 'fit' && (
            <div className="seg sub">
              <button type="button" className={mode === 'tile' ? 'on' : ''} onClick={() => setMode('tile')}>
                Chia nhiều trang (chữ dễ đọc)
              </button>
              <button type="button" className={mode === 'shrink' ? 'on' : ''} onClick={() => setMode('shrink')}>
                Thu nhỏ vừa 1 trang
              </button>
            </div>
          )}
          <p className="plan">{pageDesc}</p>
        </fieldset>

        {plan.hiddenBranches > 0 && (
          <p className="warn">
            {plan.hiddenBranches} nhánh đang thu gọn sẽ chỉ hiện dấu <b>+n</b> trong PDF.{' '}
            <button type="button" className="linkish" onClick={onShowAll} disabled={busy}>
              Mở tất cả nhánh
            </button>
          </p>
        )}
        <p className="note-small">Chiều sơ đồ theo chế độ đang xem ({orientation === 'vertical' ? 'dọc' : 'ngang'}).</p>

        {error && <p className="err">Lỗi: {error}</p>}

        <div className="modal-actions">
          <button type="button" onClick={onClose} disabled={busy}>
            Huỷ
          </button>
          <button type="button" className="primary" onClick={run} disabled={busy}>
            {busy ? 'Đang tạo PDF…' : 'Tải PDF'}
          </button>
        </div>
      </div>
    </div>
  )
}
