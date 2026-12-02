// Parse every captured line again with the current parse.js and the apps' corrections: run after
// adding a parser, a category or fixing a regex. Prints the result; the inputs are never written
// (`just reparse` puts it in ~/.local/share/expenses/). Probes and repeated pushes are dropped
// (parse.js reparseLines, shared with the Expenses apps).
//   node reparse.mjs [file ...] > out.json      (files given: no corrections applied)
// Without files: iCloud Drive → Shortcuts → Expenses: every <device>-<year>.json and
// archive-*.json (what was captured) and every edits-<device>.json (what the apps corrected). Each
// file has one writer. Lines still in the old layout (Shortcuts/payments.json, manual-*.json) are
// read too until they are archived.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import lib from './parse.js'

const SHORTCUTS = `${homedir()}/Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents`
const FOLDER = `${SHORTCUTS}/Expenses`

const json = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [])

function files() {
  const legacy = json(SHORTCUTS).filter((f) => f === 'payments.json' || /^manual-.+\.json$/.test(f))
    .map((f) => `${SHORTCUTS}/${f}`)
  const data = json(FOLDER).filter((f) => f !== 'upload.json' && !f.startsWith('edits-')).map((f) => `${FOLDER}/${f}`)
  const edits = json(FOLDER).filter((f) => f.startsWith('edits-')).map((f) => `${FOLDER}/${f}`)
  return { data: [...legacy, ...data], edits }
}

const read = (paths) => paths.map((f) => readFileSync(f, 'utf8')).join('\n')
const given = process.argv.slice(2)
const { data, edits } = given.length ? { data: given, edits: [] } : files()
const report = []
for (const n of lib.reparseLines(read(data), read(edits), report)) process.stdout.write(JSON.stringify(n) + '\n')

// What the statements replaced, on stderr (stdout is the data): how many pushes and typed entries
// folded into statement rows, and every push a statement did not list, by name, so a wrong drop
// shows instead of disappearing.
const count = (event) => report.filter((r) => r.event.startsWith(event)).length
process.stderr.write(`statements: ${count('push folded')} pushes and ${count('manual folded')} typed entries merged into their rows\n`)
for (const r of report.filter((r) => r.event !== 'push folded')) { // the rest: next-day folds, drops, edges, replaced rows
  process.stderr.write(`  ${r.event}: ${r.time.slice(0, 16)} ${r.app} ${r.merchant} ${r.kzt}${r.row ? ' -> ' + r.row : ''}\n`)
}
