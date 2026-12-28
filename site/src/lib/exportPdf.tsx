// PDF export: draw the tree as a standalone SVG -> rasterise it in sharp pieces -> join the pieces in a PDF with jsPDF.
// (One image for the whole tree would hit the browser's canvas limits and print blurry once the tree is large.)
// Rasterising (instead of PDF text) keeps Vietnamese diacritics correct without shipping a font into jsPDF.
// jsPDF and react-dom/server are loaded on demand, so they don't slow down the first page load.
import type { Family, Person } from '../types.ts'
import { CARD_H, CARD_W, computeLayout, layoutSize, type Layout, type Orientation } from './layout.ts'
import { lineage, normalize } from './tree.ts'
import { TreeGraphic } from '../components/TreeGraphic.tsx'

export type PaperSize = 'fit' | 'a4' | 'a3' | 'a0'
/** compact = smaller text on fewer sheets: the drawing is one sheet wide (or one sheet high). */
export type PaperMode = 'shrink' | 'tile' | 'compact'

export interface ExportOptions {
  family: Family
  /** family.root for the whole tree, or a person to export only their branch. */
  root: Person
  /** With a branch: also draw the direct line from the first ancestor down to it (without the ancestors' siblings). */
  withLine: boolean
  collapsed: Set<string>
  orientation: Orientation
  paper: PaperSize
  mode: PaperMode
}

interface LegendItem {
  label: string
  branch: number
  x: number
  /** Row, starting at 0. */
  row: number
}

export interface ExportPlan {
  layout: Layout
  /** Collapsed people in this drawing (never the ancestors on the direct line). */
  collapsed: Set<string>
  /** Drawing size in px (tree + header + padding). */
  width: number
  height: number
  /** Height of the title + legend block (the legend wraps onto as many rows as it needs). */
  headerH: number
  legend: LegendItem[]
  /** Print scale: PDF points per drawing px. */
  ptPerPx: number
  pages: number
  pageW: number
  pageH: number
  cols: number
  rows: number
  /** Visible people whose children are hidden because their branch is collapsed. */
  hiddenBranches: number
}

const PAPER_PT: Record<Exclude<PaperSize, 'fit'>, [number, number]> = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  a0: [2383.94, 3370.39],
}
const MARGIN = 28 // pt, for A4/A3/A0
const PX_TO_PT = 0.75
// Tiled pages: 13.5px names print at ~8pt on A4/A3, ~10pt on A0.
const TILE_PT_PER_PX: Record<Exclude<PaperSize, 'fit'>, number> = { a4: 0.6, a3: 0.6, a0: PX_TO_PT }
const PRINT_DPI: Record<PaperSize, number> = { fit: 150, a4: 200, a3: 200, a0: 150 }
const MAX_PDF_PT = 14400 // PDF page size limit (200 in)
const PAD = 36
const HEADER_H = 104 // with one legend row
const LEGEND_ROW_H = 22
const MIN_W = 760

/** Ancestors drawn above the exported branch, first ancestor first. */
const lineAbove = (o: ExportOptions): Person[] => (o.withLine ? lineage(o.root).slice(0, -1) : [])

/** Branches that appear in this drawing, wrapped to its width. */
function legendItems(o: ExportOptions, layout: Layout, width: number): LegendItem[] {
  const shown = new Set(layout.nodes.map((n) => n.p.id))
  const above = new Set(lineAbove(o).map((p) => p.id))
  let x = PAD
  let row = 0
  return o.family.branches
    .filter((b) => shown.has(b.id))
    .map((b) => {
      // An ancestor's branch is only partly drawn, so its head count would be misleading.
      const label = above.has(b.id) ? b.name : `${b.name} (${b.descendants + 1})`
      const w = 15 + label.length * 7.4
      if (x > PAD && x + w > width - PAD) {
        x = PAD
        row++
      }
      const item = { label, branch: b.branch, x, row }
      x += w + 22
      return item
    })
}

export function planExport(o: ExportOptions): ExportPlan {
  const line = lineAbove(o)
  // Each ancestor on the line leads only to the next one.
  const next = new Map(line.map((p, i) => [p.id, [line[i + 1] ?? o.root]]))
  const collapsed = new Set([...o.collapsed].filter((id) => !next.has(id)))
  const layout = computeLayout(line[0] ?? o.root, collapsed, o.orientation, (p) => next.get(p.id) ?? p.children)
  const tree = layoutSize(layout)
  const width = Math.ceil(Math.max(tree.width + PAD * 2, MIN_W))
  const legend = legendItems(o, layout, width)
  const headerH = HEADER_H + (legend.at(-1)?.row ?? 0) * LEGEND_ROW_H
  const height = Math.ceil(tree.height + PAD * 2 + headerH)
  const hiddenBranches = layout.nodes.filter((n) => collapsed.has(n.p.id) && n.p.children.length).length
  const base = { layout, collapsed, width, height, headerH, legend, hiddenBranches }

  if (o.paper === 'fit') {
    const s = Math.min(PX_TO_PT, MAX_PDF_PT / width, MAX_PDF_PT / height)
    return { ...base, ptPerPx: s, pages: 1, pageW: width * s, pageH: height * s, cols: 1, rows: 1 }
  }
  const [a, b] = PAPER_PT[o.paper]
  if (o.mode === 'shrink') {
    const [pageW, pageH] = width > height ? [b, a] : [a, b]
    const s = Math.min((pageW - 2 * MARGIN) / width, (pageH - 2 * MARGIN) / height)
    return { ...base, ptPerPx: s, pages: 1, pageW, pageH, cols: 1, rows: 1 }
  }
  const full = TILE_PT_PER_PX[o.paper]
  const s = o.mode === 'compact' ? Math.min(full, (a - 2 * MARGIN) / Math.min(width, height)) : full
  // Tiled: pick the page orientation that needs fewer sheets.
  const count = (px: number, paper: number) => Math.max(1, Math.ceil((px * s) / (paper - 2 * MARGIN) - 1e-6))
  const tile = (pw: number, ph: number) => {
    const cols = count(width, pw)
    const rows = count(height, ph)
    return { pageW: pw, pageH: ph, cols, rows, pages: cols * rows }
  }
  const portrait = tile(a, b)
  const landscape = tile(b, a)
  const best = landscape.pages <= portrait.pages ? landscape : portrait
  return { ...base, ptPerPx: s, ...best }
}

// ---------- SVG ----------

const EXPORT_CSS = `
svg { font-family: 'Be Vietnam Pro', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; }
.br-x{--bc:#9a8a74}.br-0{--bc:#b4441c}.br-1{--bc:#1f6f8b}.br-2{--bc:#5b7f1f}.br-3{--bc:#8a4fa3}
.br-4{--bc:#b7791f}.br-5{--bc:#2f7d62}.br-6{--bc:#b03a5b}.br-7{--bc:#4a5fc1}
.link{fill:none;stroke:#b9a68a;stroke-width:1.6}
.node .card{fill:#fffdf8;stroke:#d2c0a3;stroke-width:1}
.node .accent{fill:var(--bc)}
.node .gen{font-size:10px;font-weight:700;letter-spacing:.08em;fill:var(--bc)}
.node .death{font-size:10px;fill:#7a6754}
.node .name{font-size:13.5px;font-weight:600;fill:#2b1d12}
.toggle{display:none}
.toggle.is-collapsed{display:inline}
.toggle rect{fill:var(--bc);stroke:var(--bc)}
.toggle text{font-size:11px;font-weight:700;fill:#ffffff}
.h-title{font-size:26px;font-weight:700;fill:#2b1d12}
.h-sub{font-size:13px;fill:#7a6754}
.h-legend{font-size:12.5px;font-weight:500;fill:#2b1d12}
.h-rule{stroke:#e4d7c1;stroke-width:1}
`

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const today = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return { vn: `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`, iso: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` }
}

/** Returns a function that makes a standalone SVG of any rectangle of the drawing. */
async function buildSvg(o: ExportOptions, plan: ExportPlan, fontCss: string): Promise<(r: Rect, w: number, h: number) => string> {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { layout, width, height, headerH } = plan
  const tree = layoutSize(layout)
  const { minX, minY } = layout.bounds
  const tx = (width - tree.width) / 2 + 10 - (minX - CARD_W / 2)
  const ty = headerH + PAD - (minY - CARD_H / 2)

  const graphic = renderToStaticMarkup(<TreeGraphic layout={layout} orientation={o.orientation} collapsed={plan.collapsed} />)

  const isBranch = o.root !== o.family.root
  const gens = layout.nodes.map((n) => n.p.gen)
  const title = `Gia phả ${o.family.name}${isBranch ? ` — Chi ${o.root.name}` : ''}`
  const sub = [
    `${layout.nodes.length} người`,
    `đời ${Math.min(...gens)}–${Math.max(...gens)}`,
    lineAbove(o).length ? `từ cụ tổ đến đời ${o.root.gen} chỉ vẽ trực hệ` : '',
    `xuất ngày ${today().vn}`,
    o.family.updated ? `dữ liệu cập nhật ${o.family.updated}` : '',
    plan.hiddenBranches ? `${plan.hiddenBranches} nhánh đang thu gọn (+n)` : '',
  ]
    .filter(Boolean)
    .join('  ·  ')

  const legendSvg = plan.legend
    .map(({ label, branch, x, row }) => {
      const y = 84 + row * LEGEND_ROW_H
      return `<g class="br-${branch % 8}"><circle cx="${x + 5}" cy="${y}" r="5" fill="var(--bc)"/><text class="h-legend" x="${x + 15}" y="${y + 4.5}">${esc(label)}</text></g>`
    })
    .join('')

  const body = `<style>${fontCss}${EXPORT_CSS}</style>
<rect width="${width}" height="${height}" fill="#ffffff"/>
<text class="h-title" x="${PAD}" y="${PAD + 12}">${esc(title)}</text>
<text class="h-sub" x="${PAD}" y="${PAD + 36}">${esc(sub)}</text>
${legendSvg}
<line class="h-rule" x1="${PAD}" x2="${width - PAD}" y1="${headerH}" y2="${headerH}"/>
<g transform="translate(${tx},${ty})">${graphic}</g>
</svg>`
  return (r, w, h) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${r.x} ${r.y} ${r.w} ${r.h}" preserveAspectRatio="none">
${body}`
}

// ---------- fonts ----------

const FONT_CSS_URL = 'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap'
let fontCssPromise: Promise<string> | null = null

/** Inline the site's web font as data: URIs so it renders inside the SVG image. Falls back to system fonts. */
function embeddedFontCss(): Promise<string> {
  fontCssPromise ??= (async () => {
    try {
      const css = await (await fetch(FONT_CSS_URL)).text()
      const urls = [...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))]
      const data = new Map(
        await Promise.all(
          urls.map(async (u) => {
            const blob = await (await fetch(u)).blob()
            const dataUrl = await new Promise<string>((res, rej) => {
              const r = new FileReader()
              r.onload = () => res(r.result as string)
              r.onerror = rej
              r.readAsDataURL(blob)
            })
            return [u, dataUrl] as const
          }),
        ),
      )
      return css.replace(/url\((https:[^)]+)\)/g, (_, u: string) => `url(${data.get(u)})`)
    } catch {
      fontCssPromise = null // retry next time
      return ''
    }
  })()
  return fontCssPromise
}

// ---------- raster + PDF ----------

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const MAX_PIECE_PX = 4000 // per side: 16 MP, within every browser's canvas limit (Safari's is ~16.7 MP)

/** Image px per drawing px: sharp enough for print, and small drawings stay sharp when zoomed on screen. */
function rasterScale(o: ExportOptions, plan: ExportPlan): number {
  const print = (plan.ptPerPx * PRINT_DPI[o.paper]) / 72
  return Math.min(2.5, Math.max(print, Math.sqrt(16_000_000 / (plan.width * plan.height))))
}

/**
 * Cut a rectangle of the drawing into pieces that each fit one canvas.
 * Pieces start on whole image pixels: browsers snap text to pixels, so otherwise text would shift at the joins.
 */
function splitRect(r: Rect, scale: number): Rect[] {
  const cols = Math.ceil((r.w * scale) / MAX_PIECE_PX)
  const rows = Math.ceil((r.h * scale) / MAX_PIECE_PX)
  const w = Math.ceil((r.w * scale) / cols) / scale
  const h = Math.ceil((r.h * scale) / rows) / scale
  return Array.from({ length: cols * rows }, (_, i) => ({ x: r.x + (i % cols) * w, y: r.y + Math.floor(i / cols) * h, w, h }))
}

async function rasterize(svg: string, w: number, h: number): Promise<string> {
  const img = new Image()
  await new Promise<void>((res, rej) => {
    img.onload = () => res()
    img.onerror = () => rej(new Error('Không dựng được ảnh sơ đồ'))
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  })
  await img.decode().catch(() => {})
  await new Promise((r) => setTimeout(r, 120)) // let embedded fonts settle
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ canvas')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  const jpeg = canvas.toDataURL('image/jpeg', 0.92)
  canvas.width = canvas.height = 0 // free the memory now, not at the next garbage collection
  if (!jpeg.startsWith('data:image/jpeg')) throw new Error('Trình duyệt không đủ bộ nhớ để tạo ảnh')
  return jpeg
}

export function exportFileName(o: ExportOptions): string {
  const slug = (s: string) => normalize(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const branch = o.root !== o.family.root ? `-chi-${slug(o.root.name)}${o.withLine ? '-tu-cu-to' : ''}` : ''
  return `gia-pha-${slug(o.family.name)}${branch}-${today().iso}.pdf`
}

export async function exportPdf(o: ExportOptions, onProgress: (done: number, total: number) => void = () => {}): Promise<void> {
  const plan = planExport(o)
  const [{ jsPDF }, fontCss] = await Promise.all([import('jspdf'), embeddedFontCss()])
  const svgOf = await buildSvg(o, plan, fontCss)
  const scale = rasterScale(o, plan)

  const { pageW, pageH, ptPerPx } = plan
  const orientation = pageW > pageH ? 'landscape' : 'portrait'
  const doc = new jsPDF({ unit: 'pt', format: [pageW, pageH], orientation, compress: true })
  doc.setProperties({ title: `Gia phả ${o.family.name}`, subject: 'Sơ đồ gia phả', creator: 'Gia phả web' })

  // Which rectangle of the drawing goes on each page, and where.
  const whole: Rect = { x: 0, y: 0, w: plan.width, h: plan.height }
  const tiled = o.paper !== 'fit' && o.mode !== 'shrink'
  const tw = pageW - 2 * MARGIN
  const th = pageH - 2 * MARGIN
  const pages: { rect: Rect; left: number; top: number; r: number; c: number }[] = []
  if (tiled) {
    const w = tw / ptPerPx
    const h = th / ptPerPx
    for (let r = 0; r < plan.rows; r++)
      for (let c = 0; c < plan.cols; c++) {
        const x = c * w
        const y = r * h
        const rect = { x, y, w: Math.min(w, plan.width - x), h: Math.min(h, plan.height - y) }
        pages.push({ rect, left: MARGIN, top: MARGIN, r, c })
      }
  } else {
    pages.push({ rect: whole, left: (pageW - plan.width * ptPerPx) / 2, top: (pageH - plan.height * ptPerPx) / 2, r: 0, c: 0 })
  }

  const work = pages.map((p) => splitRect(p.rect, scale))
  const total = work.reduce((n, l) => n + l.length, 0)
  let done = 0
  onProgress(done, total)
  for (const [i, page] of pages.entries()) {
    if (i > 0) doc.addPage([pageW, pageH], orientation)
    const { rect, left, top } = page
    for (const piece of work[i]) {
      // Overlap the next piece by 2 image px so PDF viewers don't show hairlines at the joins.
      const pxW = Math.max(1, Math.ceil(Math.min(piece.w * scale + 2, (rect.x + rect.w - piece.x) * scale) - 1e-6))
      const pxH = Math.max(1, Math.ceil(Math.min(piece.h * scale + 2, (rect.y + rect.h - piece.y) * scale) - 1e-6))
      const w = pxW / scale
      const h = pxH / scale
      const img = await rasterize(svgOf({ x: piece.x, y: piece.y, w, h }, pxW, pxH), pxW, pxH)
      doc.addImage(img, 'JPEG', left + (piece.x - rect.x) * ptPerPx, top + (piece.y - rect.y) * ptPerPx, w * ptPerPx, h * ptPerPx, `p${done}`, 'FAST')
      onProgress(++done, total)
    }
    if (tiled) {
      doc.setDrawColor(220, 205, 180)
      doc.setLineWidth(0.5)
      doc.rect(MARGIN, MARGIN, tw, th)
      doc.setFontSize(8)
      doc.setTextColor(140, 120, 100)
      doc.text(`${i + 1} / ${plan.pages}    [${page.r + 1}, ${page.c + 1}]`, pageW - MARGIN, pageH - MARGIN / 2 + 3, { align: 'right' })
    }
  }
  doc.save(exportFileName(o))
}
