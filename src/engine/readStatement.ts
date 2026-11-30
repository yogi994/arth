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
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password, useWasm: false })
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
  if (!items.length) throw new Error('This PDF has no text (it may be a scanned image). Download the statement as PDF/Excel from net banking instead.')
  return itemsToRows(items)
}

async function readSheet(file: File): Promise<(string | number)[][]> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  // Use the sheet with the most rows (some banks add a cover sheet).
  const sheets = wb.SheetNames.map(n => XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[n], { header: 1, raw: true, defval: '' }))
  return sheets.sort((a, b) => b.length - a.length)[0] ?? []
}

export async function readStatement(file: File, password?: string): Promise<(string | number)[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return readPdf(file, password)
  if (/\.(xlsx?|xlsm|ods)$/.test(name)) return readSheet(file)
  return parseCsv(await file.text())
}
