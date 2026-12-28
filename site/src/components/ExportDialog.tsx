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

const PAPER_LABEL: Record<PaperSize, string> = { fit: 'Một trang lớn', a4: 'A4', a3: 'A3', a0: 'A0' }

export function ExportDialog({ family, selected, collapsed, orientation, onClose, onShowAll }: Props) {
  const canBranch = !!selected && selected.children.length > 0
  const canLine = !!selected?.parent
  const [scope, setScope] = useState<'all' | 'branch' | 'line'>(canBranch && selected !== family.root ? 'branch' : 'all')
  const [paper, setPaper] = useState<PaperSize>('fit')
  const [mode, setMode] = useState<PaperMode>('tile')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<string | null>(null)

  const root = scope !== 'all' && selected ? selected : family.root
  const opts = { family, root, withLine: scope === 'line', collapsed, orientation, paper, mode }
  const plan = useMemo(() => planExport(opts), [family, root, scope, collapsed, orientation, paper, mode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const run = async () => {
    setBusy(true)
    setProgress('')
    setError(null)
    try {
      await exportPdf(opts, (done, total) => setProgress(total > 1 ? ` ${done}/${total}` : ''))
      onClose()
    } catch (e) {
      setError((e as Error).message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const pickPaper = (p: PaperSize) => {
    setPaper(p)
    if (p !== 'a0' && mode === 'compact') setMode('tile')
  }

  const namePt = (13.5 * plan.ptPerPx).toLocaleString('vi-VN', { maximumFractionDigits: 1 })
  const pageDesc =
    paper === 'fit'
      ? `1 trang ${Math.round(plan.pageW / 72 * 2.54)} × ${Math.round(plan.pageH / 72 * 2.54)} cm — phóng to thoải mái trên máy, hoặc in khổ lớn`
      : mode === 'shrink'
        ? `1 trang ${PAPER_LABEL[paper]} ${plan.pageW > plan.pageH ? 'ngang' : 'dọc'} — chữ có thể rất nhỏ`
        : `${plan.pages} trang ${PAPER_LABEL[paper]} ${plan.pageW > plan.pageH ? 'ngang' : 'dọc'} (${plan.rows} hàng × ${plan.cols} cột) — ghép lại thành sơ đồ lớn, chữ tên khoảng ${namePt} pt`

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
          <label className={`opt${canLine ? '' : ' disabled'}`}>
            <input type="radio" name="scope" disabled={!canLine} checked={scope === 'line'} onChange={() => setScope('line')} />
            <span>
              {selected ? `Chi của ${selected.name}, kèm cụ tổ` : 'Một chi, kèm cụ tổ'}
              <small>
                {canLine
                  ? `${selected!.descendants + selected!.gen} người, từ đời 1 — các đời trên chỉ vẽ trực hệ`
                  : selected
                    ? 'Đây là cụ tổ, hãy chọn “Cả cây gia phả”'
                    : 'Bấm chọn một người trên sơ đồ trước'}
              </small>
            </span>
          </label>
        </fieldset>

        <fieldset>
          <legend>Khổ giấy</legend>
          <div className="seg">
            {(['fit', 'a4', 'a3', 'a0'] as PaperSize[]).map((p) => (
              <button key={p} type="button" className={paper === p ? 'on' : ''} disabled={busy} onClick={() => pickPaper(p)}>
                {PAPER_LABEL[p]}
              </button>
            ))}
          </div>
          {paper !== 'fit' && (
            <div className="seg sub">
              <button type="button" className={mode === 'tile' ? 'on' : ''} onClick={() => setMode('tile')}>
                Chia nhiều trang (chữ dễ đọc)
              </button>
              {paper === 'a0' && (
                <button type="button" className={mode === 'compact' ? 'on' : ''} onClick={() => setMode('compact')}>
                  Ít tờ hơn (chữ nhỏ)
                </button>
              )}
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
            {busy ? `Đang tạo PDF…${progress}` : 'Tải PDF'}
          </button>
        </div>
      </div>
    </div>
  )
}
