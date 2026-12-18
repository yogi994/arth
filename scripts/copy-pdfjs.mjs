// Copies pdf.js character maps and standard fonts, and the Tesseract OCR engine with its
// English data, into public/ so they're served from our own site: nothing is fetched from
// elsewhere. pdf.js needs the first for PDFs with CID / standard fonts; OCR reads statements
// that are pictures (HSBC).
import { cpSync, mkdirSync } from 'node:fs'
const from = 'node_modules/pdfjs-dist', to = 'public/pdfjs'
mkdirSync(to, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts']) cpSync(`${from}/${dir}`, `${to}/${dir}`, { recursive: true })

const ocr = 'public/ocr'
mkdirSync(ocr, { recursive: true })
cpSync('node_modules/tesseract.js/dist/worker.min.js', `${ocr}/worker.min.js`)
for (const v of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) cpSync(`node_modules/tesseract.js-core/${v}.wasm.js`, `${ocr}/${v}.wasm.js`)
cpSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${ocr}/eng.traineddata.gz`)
