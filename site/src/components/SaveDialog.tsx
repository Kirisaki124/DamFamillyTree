import { useEffect, useMemo, useState } from 'react'
import type { FamilyConfig } from '../types.ts'
import { serialize, type ChangeSummary } from '../lib/edit.ts'
import { validateFamily } from '../lib/validate.ts'
import { FAMILY_JSON_PATH, GITHUB_REPO, githubActionsUrl, githubEditUrl } from '../config.ts'

interface Props {
  config: FamilyConfig
  summary: ChangeSummary
  onClose: () => void
  /** User confirms they committed the file on GitHub. */
  onPublished: (savedConfig: FamilyConfig) => void
}

const todayIso = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function NameList({ label, names, tone }: { label: string; names: string[]; tone: string }) {
  if (!names.length) return null
  const shown = names.slice(0, 6)
  return (
    <li className={`chg ${tone}`}>
      <b>
        {label} ({names.length}):
      </b>{' '}
      {shown.join(', ')}
      {names.length > shown.length ? `, … +${names.length - shown.length}` : ''}
    </li>
  )
}

export function SaveDialog({ config, summary, onClose, onPublished }: Props) {
  const updated = useMemo(todayIso, [])
  const text = useMemo(() => serialize(config, { updated }), [config, updated])
  const errors = useMemo(() => validateFamily(JSON.parse(text)), [text])
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle')
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('ok')
    } catch {
      setCopied('fail')
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'family.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const blocked = errors.length > 0

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-labelledby="save-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="save-title">Lưu thay đổi lên GitHub</h2>
          <button type="button" className="icon close" onClick={onClose} aria-label="Đóng">
            ×
          </button>
        </div>

        <ul className="changes">
          <NameList label="Thêm mới" names={summary.added} tone="add" />
          <NameList label="Sửa thông tin" names={summary.edited} tone="edit" />
          <NameList label="Đổi thứ tự / chuyển cha" names={summary.moved} tone="move" />
          <NameList label="Xoá" names={summary.removed} tone="del" />
        </ul>

        {blocked ? (
          <div className="err-box">
            <b>Cần sửa trước khi lưu:</b>
            <ul>
              {errors.slice(0, 8).map((e, i) => (
                <li key={i}>
                  {e.path}: {e.message}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="steps">
            <li>
              <b>Sao chép</b> nội dung file mới (hoặc tải về):
              <div className="btn-row">
                <button type="button" className="primary" onClick={copy}>
                  {copied === 'ok' ? '✓ Đã sao chép' : 'Sao chép nội dung'}
                </button>
                <button type="button" onClick={download}>
                  Tải family.json
                </button>
              </div>
              {copied === 'fail' && <p className="err">Trình duyệt chặn sao chép — hãy dùng “Tải family.json”.</p>}
            </li>
            <li>
              <a href={githubEditUrl()} target="_blank" rel="noreferrer">
                Mở <code>{FAMILY_JSON_PATH}</code> trên GitHub ↗
              </a>{' '}
              (đăng nhập tài khoản có quyền ghi vào <code>{GITHUB_REPO}</code>).
            </li>
            <li>
              Bấm vào nội dung file, nhấn <kbd>Ctrl</kbd>+<kbd>A</kbd> rồi <kbd>Ctrl</kbd>+<kbd>V</kbd> để thay toàn bộ, sau đó bấm{' '}
              <b>Commit changes</b>.
            </li>
            <li>
              Trang web tự cập nhật sau ~1–2 phút (
              <a href={githubActionsUrl()} target="_blank" rel="noreferrer">
                xem tiến trình ↗
              </a>
              ). Không có quyền ghi? Gửi file đã tải cho người quản lý gia phả.
            </li>
          </ol>
        )}

        <p className="note-small">
          Ngày cập nhật trong file sẽ được đặt là <b>{updated}</b>. Bản nháp vẫn được giữ trong trình duyệt này cho tới khi bạn xác nhận đã lưu.
        </p>

        <div className="modal-actions">
          {confirming ? (
            <>
              <span className="muted small">Bạn đã commit trên GitHub?</span>
              <button type="button" onClick={() => setConfirming(false)}>
                Chưa
              </button>
              <button type="button" className="primary" onClick={() => onPublished({ ...config, updated })}>
                Rồi, xoá bản nháp
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={onClose}>
                Đóng
              </button>
              <button type="button" className="primary" disabled={blocked} onClick={() => setConfirming(true)}>
                Đã lưu xong trên GitHub
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
