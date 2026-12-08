// Parse every captured line again with the current parse.js and the apps' corrections: run after
// adding a parser, a category or fixing a regex. Prints the result; the inputs are never written
// (`just reparse` puts it in ~/.local/share/expenses/). Probes and repeated pushes are dropped
// (parse.js reparseLines, shared with the Expenses apps).
//   node reparse.mjs [file ...] > out.json      (files given: no corrections applied)
// Without files: the Expenses app's iCloud container, Documents: every <device>-<year>[-<id>].json,
// archive-*.json, kaspi-*.json and freedom-*.json (what was captured, typed or imported) and every
// edits-<device>[-<id>].json (what the apps corrected), rules-<device>-<id>.json (own rules and
// switches). Each file has one writer. The Mac app's cached rates against the tenge, when there,
// split a Freedom statement's foreign payments as the app does (parse.js freedomTenge).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import lib from './parse.js'

const FOLDER = `${homedir()}/Library/Mobile Documents/iCloud~com~akim~expenses/Documents`
const RATES = `${homedir()}/Library/Caches/com.akim.expenses/rates-kzt.json`

function files() {
  const names = existsSync(FOLDER) ? readdirSync(FOLDER).filter((f) => f.endsWith('.json') && f !== 'upload.json').sort() : []
  return {
    data: names.filter((f) => !f.startsWith('edits-') && !f.startsWith('rules-')).map((f) => `${FOLDER}/${f}`),
    edits: names.filter((f) => f.startsWith('edits-')).map((f) => `${FOLDER}/${f}`),
    rules: names.filter((f) => f.startsWith('rules-')).map((f) => `${FOLDER}/${f}`),
  }
}

const read = (paths) => paths.map((f) => readFileSync(f, 'utf8')).join('\n')
const given = process.argv.slice(2)
const { data, edits, rules } = given.length ? { data: given, edits: [], rules: [] } : files()
const report = []
const rates = existsSync(RATES) ? JSON.parse(readFileSync(RATES, 'utf8')).months : {}
for (const n of lib.reparseLines(read(data), read(edits), report, read(rules), undefined, rates)) process.stdout.write(JSON.stringify(n) + '\n')

// What the statements replaced, on stderr (stdout is the data): how many pushes and typed entries
// folded into statement rows, and every push a statement did not list, by name, so a wrong drop
// shows instead of disappearing.
const count = (event) => report.filter((r) => r.event.startsWith(event)).length
process.stderr.write(`statements: ${count('push folded')} pushes and ${count('manual folded')} typed entries merged into their rows\n`)
for (const r of report.filter((r) => r.event !== 'push folded')) { // the rest: next-day folds, drops, edges, replaced rows
  process.stderr.write(`  ${r.event}: ${r.time.slice(0, 16)} ${r.app} ${r.merchant} ${r.kzt}${r.row ? ' -> ' + r.row : ''}\n`)
}
