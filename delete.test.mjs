// Delete: a correction that takes a line out of every list and total; purge: the writer of a file
// drops deleted lines (after the undo time) and stored security codes from it, nothing else.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from './parse.js'

const buy = (time, merchant, tenge) => ({ time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body: `Покупка: ${tenge} ₸\n${merchant}\nДоступно: 1 ₸` })
const a = buy('2026-12-01T10:00:00+05:00', 'SHOP A', '1 000')
const b = buy('2026-12-02T10:00:00+05:00', 'SHOP B', '2 000')
const code = { time: '2026-12-03T10:00:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body: 'Вы совершаете платеж в SHOP 1 500 ₸\nКод: 000000' }
const file = [a, b, code].map((n) => JSON.stringify(n)).join('\n') + '\n{torn'
const idOf = (n) => lib.reparseLines(JSON.stringify(n))[0].id
const del = (n, time = '2026-12-05T10:00:00+05:00', edit = 'delete') => JSON.stringify({ time, edit, id: idOf(n) })

test('a deleted payment is gone from the payments and the notifications, and listed as deleted', () => {
  const deleted = []
  const out = lib.reparseLines(file, del(a), undefined, '', deleted)
  assert.deepEqual(out.filter((p) => p.amount).map((p) => p.merchant), ['SHOP B'])
  assert.deepEqual(deleted.map((p) => [p.merchant, p.deletedAt]), [['SHOP A', '2026-12-05T05:00:00.000Z']])
  assert.equal(lib.captured(file, '', del(a)).filter((n) => n.merchant === 'SHOP A').length, 0)
  const restored = del(a) + '\n' + del(a, '2026-12-05T11:00:00+05:00', 'undelete')
  assert.equal(lib.reparseLines(file, restored).filter((p) => p.merchant === 'SHOP A').length, 1, 'undelete brings it back')
})

test('purge drops a deleted line only after the undo time, codes at once, keeps everything else byte for byte', () => {
  const day = 24 * 3600 * 1000
  const deletedAt = Date.parse('2026-12-05T10:00:00+05:00')
  const early = lib.purge(file, del(a), deletedAt + day, 7 * day)
  assert.equal(early.removed, 1, 'only the stored code inside the undo time')
  assert.ok(!early.text.includes('Код'))
  assert.ok(early.text.includes('SHOP A'))
  const late = lib.purge(file, del(a), deletedAt + 8 * day, 7 * day)
  assert.equal(late.removed, 2)
  assert.equal(late.text, [JSON.stringify(b), '{torn'].join('\n') + '\n', 'the rest untouched, the torn line too')
  assert.equal(lib.purge(late.text, del(a), deletedAt + 8 * day, 7 * day).removed, 0, 'nothing left to purge: leave the file')
  const ownDontSave = JSON.stringify({ time: '2026-12-01T00:00:00+05:00', rule: { id: 'own-b', app: 'Kaspi', kind: 'dont-save',
    when: { body: { contains: 'SHOP B' } } } })
  assert.equal(lib.purge(file, '', deletedAt, 0).removed, 1, 'an own Don\'t save never purges: only the built-in code')
  const undone = del(a) + '\n' + del(a, '2026-12-05T11:00:00+05:00', 'undelete')
  assert.equal(lib.purge(file, undone, deletedAt + 30 * day, 7 * day).removed, 1, 'undeleted: never purged')
})

test('a statement row deleted, with the push folded into it, leaves no trace after a reparse', () => {
  const header = JSON.stringify({ statement: 'kaspi-gold', from: '2026-12-01', to: '2026-12-10', issued: '2026-12-11' })
  const row = JSON.stringify({ app: 'Kaspi statement', time: '2026-12-01T12:00:00+05:00', date: '2026-12-01', seq: 1,
    body: '01.12.26 - 1 000,00 ₸ Покупка SHOP A', statement: '2026-12-01_2026-12-10' })
  const text = [header, row, JSON.stringify(a)].join('\n')
  const merged = lib.reparseLines(text).find((p) => p.merchant === 'SHOP A')
  const edits = [merged.id, ...merged.aliases].map((id) => JSON.stringify({ time: '2026-12-05T10:00:00+05:00', edit: 'delete', id })).join('\n')
  assert.equal(lib.reparseLines(text, edits).filter((p) => p.merchant === 'SHOP A').length, 0)
  const purged = lib.purge(text, edits, Date.now(), 0)
  assert.equal(purged.removed, 2, 'the row and the push')
  assert.ok(purged.text.includes('"statement":"kaspi-gold"'), 'the header stays')
})
