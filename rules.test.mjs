// The built-in rules: every one reads its own example and is the first match for it, so the
// examples the apps will show are true, and no rule hides behind an earlier one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from './parse.js'

const appName = { Kaspi: 'Kaspi.kz', Freedom: 'Freedom', Halyk: 'Halyk' }
const time = '2026-12-07T12:00:00+05:00'

for (const rule of lib.BUILT_IN_RULES) {
  test(`${rule.id} reads its example`, () => {
    const n = { time, app: appName[rule.app], subtitle: '', ...rule.example }
    assert.equal(lib.ruleFor(n).id, rule.id, 'its example goes to it, not to an earlier rule')
    if (rule.kind === 'dont-save') {
      assert.equal(lib.shouldSave(n), false)
      return
    }
    assert.equal(lib.shouldSave(n), true)
    const p = lib.parse(n)
    assert.equal(p.error, undefined)
    if (rule.kind === 'ignore') {
      assert.equal(p.kind, 'ignore')
      return
    }
    assert.equal(typeof p.amount, 'number', 'reads an amount')
    assert.ok(Number.isFinite(p.amount))
    assert.ok(p.merchant, 'reads a merchant')
    const expected = { payment: undefined, refund: undefined, transfer: undefined, own: 'own' }[rule.kind]
    if (rule.kind !== 'money-in') assert.equal(p.kind, expected)
    if (rule.kind === 'refund') assert.ok(p.amount < 0)
    if (rule.kind === 'payment' || rule.kind === 'transfer') assert.ok(p.amount > 0)
  })
}

test('the example values: amounts, foreign tenge, signs, the sender', () => {
  const read = (app, title, body) => lib.parse({ time, app, title, subtitle: '', body })
  const foreign = read('Kaspi.kz', 'Kaspi Gold', 'Покупка: 95,88 $ (43 674,30 ₸)\nSOME SHOP\nДоступно: 1 ₸')
  assert.deepEqual([foreign.amount, foreign.currency, foreign.kzt, foreign.merchant], [95.88, '$', 43674.3, 'SOME SHOP'])
  const nbsp = read('Kaspi.kz', 'Kaspi Gold', 'Покупка: 3 080 ₸\nYANDEX.GO\nДоступно: 100 000,00 ₸')
  assert.deepEqual([nbsp.amount, nbsp.kzt], [3080, 3080])
  const debit = read('Freedom', 'Покупка Aws emea', '−12,50 $\nДоступно 1 ₸\nСписано с Deposit Card **0000')
  assert.deepEqual([debit.amount, debit.currency, debit.merchant, debit.kzt], [12.5, '$', 'Aws emea', undefined])
  const own = read('Freedom', 'Перевод между своими счетами', '-1 000 ₸\nДоступно 1 ₸')
  assert.equal(own.operation, 'Перевод на свой счет')
  const halyk = read('Halyk', '', 'You received a transfer: 5 000 ₸. Пример Примерович П..: note')
  assert.deepEqual([halyk.amount, halyk.merchant, halyk.payback], [-5000, 'Пример Примерович П.', true])
  const company = read('Halyk', '', 'You received a transfer: 5 000 ₸. ТОО Пример: зарплата')
  assert.deepEqual([company.amount, company.kind], [5000, 'income'])
})

test('a notification no rule knows is kept as received, so a new format is never hidden', () => {
  const n = { time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body: 'Новый формат: 1 000 ₸' }
  assert.deepEqual(lib.parse(n), n)
  assert.equal(lib.shouldSave(n), true)
  const plus = { time, app: 'Freedom', title: 'Что-то новое', subtitle: '', body: '+1 000 ₸' }
  assert.deepEqual(lib.parse(plus), plus, 'a plus counts only under a known title')
})

test('a stored security code is read by no one', () => {
  const code = JSON.stringify({ time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body: 'Вы совершаете платеж в SHOP 1 500 ₸\nКод: 000000' })
  const buy = JSON.stringify({ time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body: 'Покупка: 1 500 ₸\nSHOP\nДоступно: 1 ₸' })
  assert.deepEqual(lib.reparseLines(`${code}\n${buy}`, '').map((p) => p.merchant), ['SHOP'])
  assert.deepEqual(lib.captured(`${code}\n${buy}`).map((p) => p.merchant), ['SHOP'])
})

// The rules files (rules-<device>-<id>.json): own rules, switches, deletes; last line per id wins.
const ad = { time, app: 'Kaspi.kz', title: 'Kaspi Гид', subtitle: '', body: 'Новые предложения недели' }
const purchase = { time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body: 'Покупка: 2 500 ₸\nSMALL\nДоступно: 1 ₸' }
const ignoreAds = { id: 'own-ads', app: 'Kaspi', kind: 'ignore', when: { title: { starts: 'Kaspi Гид' } } }
const lines = (...entries) => entries.map((e, i) => JSON.stringify({ time: `2026-12-07T12:00:0${i}+05:00`, ...e })).join('\n')

test('no rules file: the built-ins as they are', () => {
  assert.equal(lib.activeRules('').length, lib.BUILT_IN_RULES.length)
  assert.equal(lib.parse(ad).kind, undefined)
})

test('an own rule reads what no built-in does, and comes before them', () => {
  const rules = lib.activeRules(lines({ rule: ignoreAds }))
  assert.equal(rules[0].id, 'own-ads')
  assert.equal(lib.parse(ad, undefined, rules).kind, 'ignore')
  const own = { id: 'own-purchase', app: 'Kaspi', kind: 'refund', when: { body: { line: 'Покупка:' } },
    amount: { after: 'Покупка:' }, merchant: { title: true } }
  const first = lib.parse(purchase, undefined, lib.activeRules(lines({ rule: own })))
  assert.deepEqual([first.amount, first.merchant], [-2500, 'Kaspi Gold'], 'the own rule, not kaspi-purchase')
})

test('switching a built-in off leaves its notifications unread; on again reads them', () => {
  const off = lines({ 'rule-off': 'kaspi-purchase' })
  assert.equal(lib.parse(purchase, undefined, lib.activeRules(off)).amount, undefined)
  const on = lines({ 'rule-off': 'kaspi-purchase' }, { 'rule-on': 'kaspi-purchase' })
  assert.equal(lib.parse(purchase, undefined, lib.activeRules(on)).amount, 2500)
})

test('last line per rule wins, by time, whatever file order', () => {
  const changed = { ...ignoreAds, kind: 'dont-save' }
  const text = [
    JSON.stringify({ time: '2026-12-07T12:00:05+05:00', rule: changed }),
    JSON.stringify({ time: '2026-12-07T12:00:01+05:00', rule: ignoreAds })
  ].join('\n')
  assert.equal(lib.shouldSave(ad, text), false)
  assert.equal(lib.shouldSave(ad, lines({ rule: changed }, { 'rule-delete': 'own-ads' })), true)
})

test('an own rule that cannot work is left out, not fatal', () => {
  const broken = [
    { id: 'x1', app: 'Kaspi', kind: 'payment', when: { title: { starts: 'Kaspi' } } }, // money with no amount
    { id: 'x2', app: 'Kaspi', kind: 'payment', amount: { regex: '(' } }, // regex does not compile
    { id: 'x3', kind: 'ignore' }, // no app
    { id: 'x4', app: 'Kaspi', kind: 'dont-save' }, // would throw away every Kaspi notification
    { id: 'kaspi-purchase', app: 'Kaspi', kind: 'ignore' } // a built-in's id
  ]
  const text = lines(...broken.map((rule) => ({ rule }))) + '\n{torn'
  assert.equal(lib.activeRules(text).length, lib.BUILT_IN_RULES.length)
})

test('the rules list: own first, switches, what each example reads', () => {
  const list = lib.ruleList(lines({ rule: ignoreAds }, { 'rule-off': 'kaspi-refund' }))
  assert.deepEqual([list[0].id, list[0].builtIn, list[0].enabled], ['own-ads', false, true])
  assert.equal(list.find((r) => r.id === 'kaspi-refund').enabled, false)
  assert.deepEqual(list.find((r) => r.id === 'kaspi-purchase').reads,
    { amount: 95.88, currency: '$', kzt: 43674.3, merchant: 'SOME SHOP', kind: undefined })
})

test('seen: an unread notification looked at; never touches a payment', () => {
  const text = [ad, purchase].map((n) => JSON.stringify(n)).join('\n')
  const ids = lib.reparseLines(text).map((p) => p.id)
  const seen = ids.map((id) => JSON.stringify({ time, edit: 'seen', id })).join('\n')
  const out = lib.reparseLines(text, seen)
  assert.equal(out.find((p) => p.title === 'Kaspi Гид').seen, true)
  assert.equal(out.find((p) => p.amount === 2500).seen, undefined, 'a payment is never seen-only')
  const read = lib.reparseLines(text, seen, undefined, lines({ rule: ignoreAds }))
  assert.equal(read.find((p) => p.title === 'Kaspi Гид').seen, undefined, 'a rule reads it now')
  const back = seen + '\n' + JSON.stringify({ time: '2026-12-07T13:00:00+05:00', edit: 'unseen', id: ids[0] })
  assert.equal(lib.reparseLines(text, back)[0].seen, undefined)
})

test('reparseLines and captured take the rules', () => {
  const text = [ad, purchase].map((n) => JSON.stringify(n)).join('\n')
  const rules = lines({ rule: ignoreAds })
  assert.equal(lib.captured(text, rules).find((n) => n.title === 'Kaspi Гид').kind, 'ignore')
  assert.equal(lib.captured(text).find((n) => n.title === 'Kaspi Гид').kind, undefined)
  const dontSave = lines({ rule: { ...ignoreAds, kind: 'dont-save' } })
  assert.equal(lib.captured(text, dontSave).length, 1, 'a stored line a dont-save rule covers is skipped')
  assert.equal(lib.reparseLines(text, '', undefined, lines({ 'rule-off': 'kaspi-purchase' })).filter((p) => p.amount).length, 0)
})
