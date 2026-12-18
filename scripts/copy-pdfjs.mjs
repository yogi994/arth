// Copies pdf.js character maps and standard fonts into public/ so statements that use
// CJK-style (CID) fonts or the 14 standard PDF fonts can have their text read. Served from
// our own site: nothing is fetched from elsewhere.
import { cpSync, mkdirSync } from 'node:fs'
const from = 'node_modules/pdfjs-dist', to = 'public/pdfjs'
mkdirSync(to, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts']) cpSync(`${from}/${dir}`, `${to}/${dir}`, { recursive: true })
