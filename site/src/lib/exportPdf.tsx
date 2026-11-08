// PDF export: draw the tree as a standalone SVG -> rasterise at high resolution -> place into a PDF with jsPDF.
// Rasterising (instead of PDF text) keeps Vietnamese diacritics correct without shipping a font into jsPDF.
// jsPDF and react-dom/server are loaded on demand, so they don't slow down the first page load.
import type { Family, Person } from '../types.ts'
import { CARD_H, CARD_W, computeLayout, layoutSize, type Layout, type Orientation } from './layout.ts'
import { normalize } from './tree.ts'
import { TreeGraphic } from '../components/TreeGraphic.tsx'

export type PaperSize = 'fit' | 'a4' | 'a3'
export type PaperMode = 'shrink' | 'tile'

export interface ExportOptions {
  family: Family
  /** family.root for the whole tree, or a person to export only their branch. */
  root: Person
  collapsed: Set<string>
  orientation: Orientation
  paper: PaperSize
  mode: PaperMode
}

export interface ExportPlan {
  layout: Layout
  /** Drawing size in px (tree + header + padding). */
  width: number
  height: number
  pages: number
  pageW: number
  pageH: number
  cols: number
  rows: number
  /** Visible people whose children are hidden because their branch is collapsed. */
  hiddenBranches: number
}

const PAPER_PT: Record<'a4' | 'a3', [number, number]> = { a4: [595.28, 841.89], a3: [841.89, 1190.55] }
const MARGIN = 28 // pt, for A4/A3
const TILE_PT_PER_PX = 0.6 // tiled pages: 13.5px names print at ~8pt
const PX_TO_PT = 0.75
const MAX_PDF_PT = 14400 // PDF page size limit (200 in)
const PAD = 36
const HEADER_H = 104
const MIN_W = 760

export function planExport(o: ExportOptions): ExportPlan {
  const layout = computeLayout(o.root, o.collapsed, o.orientation)
  const tree = layoutSize(layout)
  const width = Math.ceil(Math.max(tree.width + PAD * 2, MIN_W))
  const height = Math.ceil(tree.height + PAD * 2 + HEADER_H)
  const hiddenBranches = layout.nodes.filter((n) => o.collapsed.has(n.p.id) && n.p.children.length).length

  if (o.paper === 'fit') {
    const s = Math.min(PX_TO_PT, MAX_PDF_PT / width, MAX_PDF_PT / height)
    return { layout, width, height, pages: 1, pageW: width * s, pageH: height * s, cols: 1, rows: 1, hiddenBranches }
  }
  const [a, b] = PAPER_PT[o.paper]
  if (o.mode === 'shrink') {
    const [pageW, pageH] = width > height ? [b, a] : [a, b]
    return { layout, width, height, pages: 1, pageW, pageH, cols: 1, rows: 1, hiddenBranches }
  }
  // Tiled: pick the page orientation that needs fewer sheets.
  const tile = (pw: number, ph: number) => {
    const cols = Math.ceil((width * TILE_PT_PER_PX) / (pw - 2 * MARGIN))
    const rows = Math.ceil((height * TILE_PT_PER_PX) / (ph - 2 * MARGIN))
    return { pageW: pw, pageH: ph, cols, rows, pages: cols * rows }
  }
  const portrait = tile(a, b)
  const landscape = tile(b, a)
  const best = landscape.pages <= portrait.pages ? landscape : portrait
  return { layout, width, height, hiddenBranches, ...best }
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

async function buildSvg(o: ExportOptions, plan: ExportPlan, fontCss: string): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { layout, width, height } = plan
  const tree = layoutSize(layout)
  const { minX, minY } = layout.bounds
  const tx = (width - tree.width) / 2 + 10 - (minX - CARD_W / 2)
  const ty = HEADER_H + PAD - (minY - CARD_H / 2)

  const graphic = renderToStaticMarkup(<TreeGraphic layout={layout} orientation={o.orientation} collapsed={o.collapsed} />)

  const isBranch = o.root !== o.family.root
  const gens = layout.nodes.map((n) => n.p.gen)
  const title = `Gia phả ${o.family.name}${isBranch ? ` — Chi ${o.root.name}` : ''}`
  const sub = [
    `${layout.nodes.length} người`,
    `đời ${Math.min(...gens)}–${Math.max(...gens)}`,
    `xuất ngày ${today().vn}`,
    o.family.updated ? `dữ liệu cập nhật ${o.family.updated}` : '',
    plan.hiddenBranches ? `${plan.hiddenBranches} nhánh đang thu gọn (+n)` : '',
  ]
    .filter(Boolean)
    .join('  ·  ')

  // Legend: branches that appear in this drawing.
  const shown = new Set(layout.nodes.map((n) => n.p.id))
  const legend = o.family.branches.filter((b) => shown.has(b.id))
  let lx = PAD
  const legendSvg = legend
    .map((b) => {
      const label = `${b.name} (${b.descendants + 1})`
      const item = `<g class="br-${b.branch % 8}"><circle cx="${lx + 5}" cy="84" r="5" fill="var(--bc)"/><text class="h-legend" x="${lx + 15}" y="88.5">${esc(label)}</text></g>`
      lx += 15 + label.length * 7.4 + 22
      return item
    })
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>${fontCss}${EXPORT_CSS}</style>
<rect width="100%" height="100%" fill="#ffffff"/>
<text class="h-title" x="${PAD}" y="${PAD + 12}">${esc(title)}</text>
<text class="h-sub" x="${PAD}" y="${PAD + 36}">${esc(sub)}</text>
${legendSvg}
<line class="h-rule" x1="${PAD}" x2="${width - PAD}" y1="${HEADER_H}" y2="${HEADER_H}"/>
<g transform="translate(${tx},${ty})">${graphic}</g>
</svg>`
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

async function rasterize(svg: string, width: number, height: number): Promise<string> {
  // Keep the canvas under ~24 MP (Safari's limit is ~16.7 MP; Chrome allows more) and 16k px per side.
  const scale = Math.min(2.5, Math.sqrt(16_000_000 / (width * height)), 16000 / width, 16000 / height)
  const img = new Image()
  await new Promise<void>((res, rej) => {
    img.onload = () => res()
    img.onerror = () => rej(new Error('Không dựng được ảnh sơ đồ'))
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  })
  await img.decode().catch(() => {})
  await new Promise((r) => setTimeout(r, 120)) // let embedded fonts settle
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ canvas')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.92)
}

export function exportFileName(o: ExportOptions): string {
  const slug = (s: string) => normalize(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const branch = o.root !== o.family.root ? `-chi-${slug(o.root.name)}` : ''
  return `gia-pha-${slug(o.family.name)}${branch}-${today().iso}.pdf`
}

export async function exportPdf(o: ExportOptions): Promise<void> {
  const plan = planExport(o)
  const [{ jsPDF }, fontCss] = await Promise.all([import('jspdf'), embeddedFontCss()])
  const svg = await buildSvg(o, plan, fontCss)
  const img = await rasterize(svg, plan.width, plan.height)

  const { pageW, pageH } = plan
  const doc = new jsPDF({ unit: 'pt', format: [pageW, pageH], orientation: pageW > pageH ? 'landscape' : 'portrait', compress: true })
  doc.setProperties({ title: `Gia phả ${o.family.name}`, subject: 'Sơ đồ gia phả', creator: 'Gia phả web' })

  if (o.paper === 'fit') {
    doc.addImage(img, 'JPEG', 0, 0, pageW, pageH, 'tree', 'FAST')
  } else if (o.mode === 'shrink') {
    const s = Math.min((pageW - 2 * MARGIN) / plan.width, (pageH - 2 * MARGIN) / plan.height)
    const w = plan.width * s
    const h = plan.height * s
    doc.addImage(img, 'JPEG', (pageW - w) / 2, (pageH - h) / 2, w, h, 'tree', 'FAST')
  } else {
    const tw = pageW - 2 * MARGIN
    const th = pageH - 2 * MARGIN
    const w = plan.width * TILE_PT_PER_PX
    const h = plan.height * TILE_PT_PER_PX
    let k = 0
    for (let r = 0; r < plan.rows; r++) {
      for (let c = 0; c < plan.cols; c++) {
        if (k++ > 0) doc.addPage([pageW, pageH], pageW > pageH ? 'landscape' : 'portrait')
        doc.saveGraphicsState()
        doc.rect(MARGIN, MARGIN, tw, th, null)
        doc.clip()
        doc.discardPath()
        // Same alias -> the image is embedded once and reused on every page.
        doc.addImage(img, 'JPEG', MARGIN - c * tw, MARGIN - r * th, w, h, 'tree', 'FAST')
        doc.restoreGraphicsState()
        doc.setDrawColor(220, 205, 180)
        doc.setLineWidth(0.5)
        doc.rect(MARGIN, MARGIN, tw, th)
        doc.setFontSize(8)
        doc.setTextColor(140, 120, 100)
        doc.text(`${k} / ${plan.pages}    [${r + 1}, ${c + 1}]`, pageW - MARGIN, pageH - MARGIN / 2 + 3, { align: 'right' })
      }
    }
  }
  doc.save(exportFileName(o))
}
