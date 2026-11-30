import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from './parse.js'

// A Kaspi Gold statement as PDFKit gives its text (typed by hand: no real names, card *0000).
const statement = (from, to, rows) => `Приложение к Справке №1 от 25 ноября 2026
ВЫПИСКА
по Kaspi Gold за период с ${from} по ${to}
Дата Сумма Операция Детали
${rows.join('\n')}
АО «Kaspi Bank», БИК CASPKZKA, www.kaspi.kz
- Сумма заблокирована. Банк ожидает подтверждения от платежной системы.
Раздел «Краткое содержание операций по карте»`

const rows = [
  '25.11.26 - 1 900,00 ₸ Покупка YANDEX.GO', // the issue day: partial, left out
  '24.11.26 - 1 400,00 ₸ Покупка ИП ТЕСТ',
  '24.11.26 - 1 400,00 ₸ Покупка ИП ТЕСТ', // two identical coffees
  '24.11.26 - 12 722,00 ₸ Покупка RYADOM',
  '23.11.26 - 14 607,97 ₸ (- 28,74 EUR)',
  'Покупка LinkedIn P0000000000',
  '23.11.26 - 5 000,00 ₸ Перевод На карту Freedom Finance Bank*0000',
  '23.11.26 - 5 305,00 ₸ Перевод Тест Т.',
  '23.11.26 - 149,00 ₸ Разное Комиссия за перевод на карту др. банка',
  '23.11.26 + 200 000,00 ₸ Поступление со своего счета',
  'С Kaspi Депозита',
  '22.11.26 - 581,03 ₸ Покупка FACEIT',
  'Курсовая разница',
  '22.11.26 - 50 000,00 ₸ Снятие Банкомат',
  '22.11.26 + 204,50 ₸ Покупка WOLT.COM',
]
const lines = (text) => lib.parseStatement(text).map((l) => JSON.stringify(l)).join('\n')
const file = lines(statement('25.11.25', '25.11.26', rows))
const byMerchant = (out, m) => out.filter((p) => p.merchant === m)

test('a statement becomes a header and one line per row, the partial issue day left out', () => {
  const parsed = lib.parseStatement(statement('25.11.25', '25.11.26', rows))
  assert.deepEqual(parsed[0], { statement: 'kaspi-gold', from: '2025-11-25', to: '2026-11-25', issued: '2026-11-25' })
  assert.equal(parsed.length - 1, rows.filter((r) => /^\d\d\./.test(r)).length - 1)
  assert.ok(!parsed.some((l) => l.date === '2026-11-25'))
})

test('statement rows: purchases, refunds, foreign, transfers, fees, cash, settlement, money in', () => {
  const out = lib.reparseLines(file)
  assert.deepEqual(byMerchant(out, 'ИП ТЕСТ').map((p) => p.kzt), [1400, 1400]) // two coffees stay two
  const linkedin = byMerchant(out, 'LinkedIn P0000000000')[0]
  assert.deepEqual([linkedin.amount, linkedin.currency, linkedin.kzt, linkedin.category], [28.74, 'EUR', 14607.97, 'subscriptions'])
  assert.equal(byMerchant(out, 'Тест Т.')[0].category, 'transfers')
  assert.equal(byMerchant(out, 'Комиссия за перевод на карту др. банка')[0].category, 'fees')
  assert.equal(byMerchant(out, 'Банкомат')[0].category, 'cash')
  assert.equal(byMerchant(out, 'FACEIT')[0].kzt, 581.03)
  assert.equal(byMerchant(out, 'WOLT.COM')[0].kzt, -204.5)
  // the Kaspi Deposit paying back: listed, greyed (kind), never counted
  const deposit = out.find((p) => p.operation === 'Поступление со своего счета')
  assert.deepEqual([deposit.kind, deposit.kzt], ['own', 200000])
})

test('a transfer to an own card is listed but no spending once marked', () => {
  const edits = JSON.stringify({ time: '2026-11-25T12:00:00+05:00', edit: 'own', value: '*0000' })
  const own = lib.reparseLines(file, edits).find((p) => String(p.merchant).includes('Freedom'))
  assert.deepEqual([own.kind, own.kzt], ['own', 5000])
})

test('money from a person is a payback (refund); salary and other banks are greyed', () => {
  const extra = lines(statement('25.11.25', '25.11.26', [
    '24.11.26 + 5 000,00 ₸ Пополнение Пример П.',
    '24.11.26 + 300 000,00 ₸ Пополнение Зарплата',
    '24.11.26 + 10 000,00 ₸ Пополнение по номеру счета АО "Тест Банк"',
    '24.11.26 - 68 000,00 ₸ Перевод на свой счет',
    'На Kaspi Депозит',
  ]))
  const out = lib.reparseLines(extra)
  const by = (m) => out.find((p) => p.merchant === m)
  assert.deepEqual([by('Пример П.').kzt, by('Пример П.').category, by('Пример П.').kind], [-5000, 'transfers', undefined])
  assert.deepEqual([by('Зарплата').kind, by('Зарплата').kzt], ['income', 300000])
  assert.equal(by('по номеру счета АО "Тест Банк"').kind, 'income')
  assert.equal(by('На Kaspi Депозит').kind, 'own')
  // what counts: only the payback
  assert.equal(out.filter((p) => !p.kind && p.amount !== undefined).reduce((a, p) => a + p.kzt, 0), -5000)
})

test('overlapping statements give every row once', () => {
  const older = lines(statement('25.11.24', '25.11.25', ['25.11.25 - 700,00 ₸ Покупка SMALL']))
  const newer = lines(statement('25.11.25', '25.11.26', ['25.11.25 - 700,00 ₸ Покупка SMALL', ...rows]))
  // the older statement was issued later than its end: its last day is whole and kept
  const out = lib.reparseLines([older, newer].join('\n'))
  assert.equal(byMerchant(out, 'SMALL').length, 1)
})

test('pushes of a covered day fold into their statement rows; the rest stay', () => {
  const push = (time, body) => JSON.stringify({ time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body })
  const manual = JSON.stringify({ time: '2026-11-23T18:00:00+05:00', app: 'Manual', title: 'Rent share', subtitle: 'home', body: '5305' })
  const data = [
    file,
    push('2026-11-24T12:39:00+05:00', 'Покупка: 12 722 ₸\nRYADOM\nДоступно: 1 ₸'),
    push('2026-11-23T17:12:00+05:00', 'Покупка: 28,74 € (14 607,97 ₸)\nLinkedIn P0000000000\nДоступно: 1 ₸'),
    push('2026-11-24T20:00:00+05:00', 'Покупка: 999 ₸\nNOT IN THE STATEMENT\nДоступно: 1 ₸'), // statement wins: dropped
    push('2026-11-25T10:43:00+05:00', 'Покупка: 1 900 ₸\nYANDEX.GO\nДоступно: 1 ₸'), // today: not covered, kept
    manual,
  ].join('\n')
  const ryadomPush = lib.reparseLines(data.split('\n').slice(-5).join('\n')).find((p) => p.merchant === 'RYADOM')
  const edits = JSON.stringify({ time: '2026-11-24T13:00:00+05:00', edit: 'category', id: ryadomPush.id, value: 'groceries' })
  const out = lib.reparseLines(data, edits)
  const ryadom = byMerchant(out, 'RYADOM')
  assert.equal(ryadom.length, 1)
  assert.equal(ryadom[0].app, 'Kaspi statement')
  assert.equal(ryadom[0].time, '2026-11-24T12:39:00+05:00') // the push's time
  assert.equal(ryadom[0].category, 'groceries') // a correction made on the push still applies
  assert.equal(byMerchant(out, 'LinkedIn P0000000000').length, 1)
  assert.equal(byMerchant(out, 'NOT IN THE STATEMENT').length, 0)
  assert.equal(byMerchant(out, 'YANDEX.GO').length, 1)
  const rent = out.filter((p) => p.kzt === 5305)
  assert.equal(rent.length, 1) // the manual transfer folded into the statement's
  assert.equal(rent[0].category, 'home')
})

test('a manual cash entry with a card payment\'s amount stays its own payment', () => {
  const cash = JSON.stringify({ time: '2026-11-24T09:00:00+05:00', app: 'Manual', title: 'Coffee', subtitle: 'cash', body: '12722' })
  const card = JSON.stringify({ time: '2026-11-24T09:00:00+05:00', app: 'Manual', title: 'Coffee', subtitle: 'food', body: '1400' })
  const out = lib.reparseLines([file, cash, card].join('\n'))
  assert.equal(out.filter((p) => p.kzt === 12722).length, 2) // RYADOM by card + the cash coffee
  assert.equal(out.filter((p) => p.kzt === 1400).length, 3) // two ИП ТЕСТ coffees + the typed one
})

test('a Kaspi push with a heading before "Покупка:" takes the merchant from the line after it', () => {
  const r = lib.parse({ time: '2026-11-26T20:08:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '',
    body: 'Банк продавца обрабатывает вашу покупку\nПокупка: 10 400 ₸\nQULPYNAI\nДоступно: 1 ₸' })
  assert.deepEqual([r.merchant, r.kzt], ['QULPYNAI', 10400])
})

test('a typed entry folds into the same-name statement purchase of the day before (typed after midnight)', () => {
  // issued on the 28th, so the 25th is a whole day of the statement
  const day = lines(statement('25.11.26', '27.11.26', ['25.11.26 - 12 815,00 ₸ Покупка LANGAME', '25.11.26 - 12 815,00 ₸ Покупка OTHER SHOP'])
    .replace('от 25 ноября 2026', 'от 28 ноября 2026'))
  const typed = JSON.stringify({ time: '2026-11-26T00:02:00+05:00', app: 'Manual', title: 'Langame', subtitle: 'games', body: '12815' })
  const report = []
  const out = lib.reparseLines([day, typed].join('\n'), '', report)
  const langame = out.filter((p) => p.kzt === 12815)
  assert.equal(langame.length, 2) // LANGAME (with the typed one folded in) + OTHER SHOP, not three
  const folded = langame.find((p) => p.merchant === 'LANGAME')
  assert.deepEqual([folded.category, folded.merged], ['games', ['Manual']])
  assert.equal(report.filter((r) => r.event === 'manual folded').length, 1)
})

test('the merge report names every push a statement did not list', () => {
  const push = JSON.stringify({ time: '2026-11-24T20:00:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '',
    body: 'Покупка: 999 ₸\nNOT IN THE STATEMENT\nДоступно: 1 ₸' })
  const report = []
  lib.reparseLines([file, push].join('\n'), '', report)
  assert.deepEqual(report.filter((r) => r.event.startsWith('push dropped')).map((r) => r.merchant), ['NOT IN THE STATEMENT'])
})
