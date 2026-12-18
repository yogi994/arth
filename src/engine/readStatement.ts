// Turns a statement file into a grid of cells, entirely in the browser. Nothing is uploaded.
// pdf.js and SheetJS are loaded on demand so they don't slow down app start.
import { itemsToRows, parseCsv } from './statement'
import type { TextItem } from './statement'

export class NeedPassword extends Error {
  wrong: boolean
  constructor(wrong: boolean) { super(wrong ? 'Wrong PDF password' : 'This PDF is password-protected'); this.wrong = wrong }
}

async function readPdf(file: File, password?: string): Promise<string[][]> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  // Character maps and standard fonts: without them some banks' PDFs (HSBC among them) give no text.
  const base = new URL('pdfjs/', document.baseURI).href
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), password, useWasm: false,
    cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`,
  })
  let doc
  try { doc = await task.promise } catch (e) {
    if ((e as Error).name === 'PasswordException') {
      throw new NeedPassword((e as { code?: number }).code === pdfjs.PasswordResponses.INCORRECT_PASSWORD)
    }
    throw new Error('Could not read this PDF.')
  }
  const items: TextItem[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const tc = await page.getTextContent()
    for (const it of tc.items) {
      if (!('str' in it) || !it.str.trim()) continue
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, page: p })
    }
  }
  if (!items.length) {
    // A picture of a statement (HSBC sends these): read it with OCR, on this device.
    try { items.push(...await withTimeout(ocrPages(doc), 4 * 60_000, 'Reading this scanned PDF took too long. Try again on a laptop, or download the statement as Excel/CSV.')) }
    finally { await task.destroy() }
    if (!items.length) throw new Error('No readable text in this PDF, even with OCR. Download the statement again from net banking as Excel or CSV and put that in Drive instead.')
    return itemsToRows(items)
  }
  await task.destroy()
  return itemsToRows(items)
}

/**
 * Renders each page and reads it with Tesseract OCR, entirely in the browser. The engine
 * (~4 MB) and English data (~3 MB) come from Arth's own site, the first time only.
 * Words on one OCR line share its baseline, so itemsToRows keeps them on one row.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ocrPages(doc: any): Promise<TextItem[]> {
  const { createWorker } = await import('tesseract.js')
  const base = new URL('ocr/', document.baseURI).href
  // Needs 'wasm-unsafe-eval' in the page's script-src: without it the engine never starts.
  const worker = await createWorker('eng', 1, {
    workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true,
    errorHandler: (e: unknown) => console.error('OCR', e),
  })
  const items: TextItem[] = []
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const scale = 3 // ~216 dpi: enough for statement print, quick enough on a phone
      const vp = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height)
      await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp, canvas }).promise
      const { data } = await worker.recognize(canvas, {}, { blocks: true })
      for (const b of data.blocks ?? []) for (const para of b.paragraphs) for (const line of para.lines) {
        const y = (vp.height - line.bbox.y1) / scale
        for (const w of line.words) if (w.text.trim()) items.push({ str: w.text, x: w.bbox.x0 / scale, y, w: (w.bbox.x1 - w.bbox.x0) / scale, page: p })
      }
      canvas.width = canvas.height = 0
    }
  } finally { await worker.terminate() }
  return items
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<T>((_, reject) => { t = setTimeout(() => reject(new Error(message)), ms) })]).finally(() => clearTimeout(t))
}

export const isSpreadsheetName = (name: string) => /\.(xlsx?|xlsm|ods)$/i.test(name)

/** Every sheet of a workbook as rows of cells, keyed by sheet name. */
export async function readWorkbook(file: File): Promise<Record<string, (string | number)[][]>> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  return Object.fromEntries(wb.SheetNames.map(n => [n, XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[n], { header: 1, raw: true, defval: '' })]))
}

/** The sheet with the most rows (some banks add a cover sheet). */
export const largestSheet = (book: Record<string, (string | number)[][]>) =>
  Object.values(book).sort((a, b) => b.length - a.length)[0] ?? []

const readSheet = async (file: File) => largestSheet(await readWorkbook(file))

export async function readStatement(file: File, password?: string): Promise<(string | number)[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return readPdf(file, password)
  if (isSpreadsheetName(name)) return readSheet(file)
  return parseCsv(await file.text())
}
