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
  await task.destroy()
  if (!items.length) throw new Error('No readable text in this PDF (it may be a scanned image). Download the statement again from net banking as Excel or CSV, or as a PDF "e-statement", and put that in Drive instead.')
  return itemsToRows(items)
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
