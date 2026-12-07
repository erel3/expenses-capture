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
