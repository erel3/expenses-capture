import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from './parse.js'

// A Freedom Deposit Card statement as the apps hand it over: "layout", then every piece of text
// with its page and place ("page\ty\tx\ttext", StatementImport). Typed by hand: no real names,
// cards or orders. Rows sit in the first column (x 70), their details in the last (x 384),
// wrapped around the row 12.7 pt apart; rows are 26 pt apart.
const piece = (page, y, x, text) => `${page}\t${y}\t${x}\t${text}`
const summary = (labels, sums, page = 1) => labels.map((label, i) => piece(page, 300 - i * 20, 305, `${label} ${sums[i]}₸`))

const RU = ['Платеж', 'Перевод', 'Покупка', 'Снятие', 'Платеж по кредиту', 'Пополнение', 'Сумма в обработке', 'Погашение', 'Овердрафт', 'Другое']

// Page 2 holds the rows, newest first; page 3 the last one, whose details began on page 2.
const rowsPages = [
  piece(2, 720, 83, 'Дата'), piece(2, 720, 222, 'Сумма'), piece(2, 720, 451, 'Детали'),
  // the issue day: partial, left out
  piece(2, 710, 70, '08.12.2026 -1,000.00 ₸ KZT Покупка SHOP ALMATY KZ'),
  piece(2, 674, 70, '07.12.2026 -32,949.00 ₸ KZT Платеж'),
  piece(2, 686.7, 384, 'ТОО "Arbuz Group (Арбуз Груп)" За'),
  piece(2, 674, 384, 'оплату билета/услугу/продукты'),
  piece(2, 661.3, 384, '/товар заказ 0000000 Arbuz'),
  piece(2, 638, 70, '07.12.2026 +482.00 ₸ KZT Пополнение Пополнение. Возврат денег за заказ'),
  piece(2, 628.5, 384, '0000000 Arbuz'),
  piece(2, 602, 70, '06.12.2026 -125.74 $ USD Покупка AWS EMEA LUXEMBOURG LU'),
  piece(2, 576, 70, '06.12.2026 -6.60 $ USD Покупка IPR VCREP TORONTO CA'),
  piece(2, 550, 70, '05.12.2026 -10.00 € EUR Покупка LINKEDIN DUBLIN IE'),
  piece(2, 524, 70, '05.12.2026 +55,000.00 ₸ KZT Пополнение Перевод с карты на карту'),
  piece(2, 480, 70, '04.12.2026 +20,485.35 ₸ KZT Перевод'),
  piece(2, 499, 384, 'Перевод валюты Freedom на счет'),
  piece(2, 486.3, 384, 'KZ000000000000000000. По'),
  piece(2, 473.6, 384, 'договору №SRV-0000000 от'),
  piece(2, 460.9, 384, '05.10.2024'),
  // PDFKit cut this row's line in two
  piece(2, 438, 70, '03.12.2026'), piece(2, 438, 216, '+4.57 ₸ KZT Пополнение Пополнение.'),
  piece(2, 412, 70, '02.12.2026 -200,000.00 ₸ KZT Перевод Тест Т. Безвозмездный перевод'),
  piece(2, 386, 70, '02.12.2026 +3,500.00 ₸ KZT Пополнение Тестова Тест Тестовна .'),
  piece(2, 376.5, 384, 'Безвозмездный перевод'),
  piece(2, 350, 70, '01.12.2026 -1,550.00 ₸ KZT Покупка JETPAY DRINKIT ALMATY KZ'),
  piece(2, 324, 70, '01.12.2026 +1,550.00 ₸ KZT Покупка Возврат. Отмена покупки'),
  piece(2, 298, 70, '30.11.2026 -500.00 ₸ KZT Перевод Между своими счетами'),
  piece(2, 275, 384, 'ТОО "Arbuz Group (Арбуз Груп)" За'),
  piece(2, 58, 164, 'Подлинность справки можете проверить'),
  piece(2, 40, 164, 'https://bankffin.kz/ru/check-receipt'),
  piece(3, 704, 70, '29.11.2026 -10,605.00 ₸ KZT Платеж оплату билета/услугу/продукты'),
  piece(3, 693, 384, '/товар заказ 0000000 Arbuz'),
]
const RU_SUMS = ['-43,554.00', '-220,985.35', '-1,000.00', '0.00', '0.00', '+58,986.57', '0.00', '0.00', '0.00', '0.00']
// Покупка: the tenge rows (-1 000 - 1 550 + 1 550) and the three foreign ones, 68 000 ₸ at the bank.
RU_SUMS[2] = '-69,000.00'
const statement = (sums = RU_SUMS) => ['layout',
  piece(1, 700, 481, 'www.bankffin.kz'),
  piece(1, 545, 56, 'Выписка по карте Deposit Card'),
  piece(1, 514, 56, 'за период с 08.12.2025 по 08.12.2026'),
  piece(1, 367, 59, 'Дата: 08.12.2026'),
  piece(1, 315, 336, 'Краткое содержание операций по карте:'),
  ...summary(RU, sums),
  ...rowsPages,
].join('\n')

const lines = (text) => lib.parseStatement(text).map((l) => JSON.stringify(l)).join('\n')
const byMerchant = (out, m) => out.filter((p) => p.merchant === m)

test('a Freedom statement: header with the tenge its foreign payments cost, a row per line, the issue day left out', () => {
  const parsed = lib.parseStatement(statement())
  assert.deepEqual(parsed[0], { statement: 'freedom-deposit', from: '2025-12-08', to: '2026-12-08', issued: '2026-12-08', foreign: { 'Покупка': 68000 } })
  assert.equal(parsed.length - 1, 14)
  assert.ok(!parsed.some((l) => l.date === '2026-12-08'))
  const body = (date, seq) => parsed.find((l) => l.date === date && l.seq === seq).body
  // details wrapped around the row, in reading order
  assert.equal(body('2026-12-07', 1), '07.12.2026 +482.00 ₸ KZT Пополнение\nПополнение. Возврат денег за заказ 0000000 Arbuz')
  assert.equal(body('2026-12-07', 2), '07.12.2026 -32,949.00 ₸ KZT Платеж\nТОО "Arbuz Group (Арбуз Груп)" За оплату билета/услугу/продукты /товар заказ 0000000 Arbuz')
  // a row's line cut in two; details begun on the page before
  assert.equal(body('2026-12-03', 1), '03.12.2026 +4.57 ₸ KZT Пополнение\nПополнение.')
  assert.equal(body('2026-11-29', 1), '29.11.2026 -10,605.00 ₸ KZT Платеж\nТОО "Arbuz Group (Арбуз Груп)" За оплату билета/услугу/продукты /товар заказ 0000000 Arbuz')
  assert.equal(body('2026-11-30', 1), '30.11.2026 -500.00 ₸ KZT Перевод\nМежду своими счетами')
})

test('Freedom rows: payments, refunds, paybacks, transfers, own moves, interest', () => {
  const out = lib.reparseLines(lines(statement()))
  const row = (date, seq) => out.find((p) => p.date === date && p.seq === seq)
  const fields = (p) => [p.amount, p.currency, p.kzt, p.merchant, p.category, p.kind, p.payback, p.transfer]
  assert.deepEqual(fields(row('2026-12-07', 2)), [32949, '₸', 32949, 'Arbuz Group (Арбуз Груп)', '', undefined, undefined, undefined])
  assert.deepEqual(fields(row('2026-12-07', 1)), [-482, '₸', -482, 'Arbuz', '', undefined, undefined, undefined])
  // money in from the owner's other bank: listed greyed, as received
  assert.deepEqual(fields(row('2026-12-05', 1)), [55000, '₸', 55000, 'Перевод с карты на карту', undefined, 'own', undefined, undefined])
  assert.equal(row('2026-12-04', 1).kind, 'own')
  assert.deepEqual([row('2026-12-03', 1).kind, row('2026-12-03', 1).amount], ['income', 4.57])
  assert.deepEqual(fields(row('2026-12-02', 2)), [200000, '₸', 200000, 'Тест Т.', 'transfers', undefined, undefined, true])
  assert.deepEqual(fields(row('2026-12-02', 1)), [-3500, '₸', -3500, 'Тестова Тест Тестовна', 'transfers', undefined, true, undefined])
  assert.deepEqual(byMerchant(out, 'Возврат. Отмена покупки').map((p) => p.kzt), [-1550])
  assert.equal(row('2026-11-30', 1).kind, 'own')
  const aws = byMerchant(out, 'AWS EMEA LUXEMBOURG LU')[0]
  assert.deepEqual([aws.amount, aws.currency, aws.account], [125.74, '$', 'freedom-deposit'])
})

test('foreign payments cost what the statement says, shared by amount without rates, by rate with them', () => {
  const foreign = (out) => out.filter((p) => p.app === 'Freedom statement' && p.currency !== '₸')
  const sum = (list) => Math.round(list.reduce((a, p) => a + p.kzt, 0) * 100) / 100
  const plain = foreign(lib.reparseLines(lines(statement())))
  assert.equal(sum(plain), 68000)
  // by amount: 10 € gets 10 / 142.34 of it
  assert.equal(plain.find((p) => p.currency === '€').kzt, Math.round(68000 * 10 / 142.34 * 100) / 100)
  // rates: 1 ₸ = 0.002 $ (500 ₸), 0.0016 € (625 ₸): 71 170 + 6 250 at those rates, scaled to 68 000
  const rates = JSON.stringify({ '2026-12': { usd: 0.002, eur: 0.0016 } })
  const rated = foreign(lib.reparseLines(lines(statement()), '', undefined, '', undefined, rates))
  assert.equal(sum(rated), 68000)
  const scale = 68000 / (132.34 * 500 + 10 * 625)
  assert.equal(rated.find((p) => p.currency === '€').kzt, Math.round(6250 * scale * 100) / 100)
})

test('a Freedom push folds into its row by amount, lends its time and its tenge; the rest share what is left', () => {
  const push = { time: '2026-12-06T20:26:04+05:00', app: 'Freedom', title: 'Покупка Aws emea', body: '-125,74 $\nДоступно 1 ₸\nСписано с Deposit Card **0000' }
  const before = { time: '2026-12-06T10:00:00+05:00', app: 'Freedom', title: 'Списана сумма за заказ Arbuz.kz', body: '-1 ₸\nДоступно 57 778,54 ₸\nСписано с Deposit Card **0000' }
  const arbuz = { time: '2026-12-07T09:00:00+05:00', app: 'Freedom', title: 'Списана сумма за заказ Arbuz.kz', body: '-32 949 ₸\nДоступно 1 ₸\nСписано с Deposit Card **0000' }
  // the bank's dollar rate that week, from a Kaspi push: what the Freedom balance difference is checked against
  const rate = { time: '2026-12-05T18:05:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Gold', body: 'Покупка: 9,90 $ (4 554,59 ₸)\nSHOP\nДоступно: 1 ₸' }
  const stray = { time: '2026-12-03T09:00:00+05:00', app: 'Freedom', title: 'Списана сумма за заказ Arbuz.kz', body: '-777 ₸\nДоступно 1 ₸\nСписано с Deposit Card **0000' }
  const report = []
  const out = lib.reparseLines([lines(statement()), ...[rate, before, push, arbuz, stray].map((n) => JSON.stringify(n))].join('\n'), '', report)
  const aws = byMerchant(out, 'AWS EMEA LUXEMBOURG LU')[0]
  // the balance before minus after: 57 777,54 ₸
  assert.deepEqual([aws.kzt, aws.time, aws.merged], [57777.54, push.time, ['Freedom']])
  const arbuzRow = out.find((p) => p.date === '2026-12-07' && p.seq === 2)
  assert.deepEqual([arbuzRow.time, arbuzRow.aliases.length], [arbuz.time, 1])
  assert.ok(!out.some((p) => p.app === 'Freedom' && p.amount !== undefined), 'pushes of covered days are folded or dropped')
  assert.ok(report.some((r) => r.event === 'push dropped (not in the statement)' && r.kzt === 777))
  const rest = out.filter((p) => p.app === 'Freedom statement' && p.currency !== '₸' && p !== aws)
  assert.equal(Math.round(rest.reduce((a, p) => a + p.kzt, 0) * 100) / 100, Math.round((68000 - 57777.54) * 100) / 100)
})

test('a Freedom statement whose rows do not add up is refused; transfers count both ways', () => {
  const wrong = RU_SUMS.slice()
  wrong[0] = '-43,553.00'
  assert.throws(() => lib.parseStatement(statement(wrong)), /Платеж: the rows add up to/)
  const transfers = RU_SUMS.slice()
  transfers[1] = '-180,014.65' // out minus in: not how the bank counts
  assert.throws(() => lib.parseStatement(statement(transfers)), /Перевод/)
})

test('an English or Kazakh Freedom statement reads like the Russian one', () => {
  const EN = ['Payment', 'Transfer', 'Acquiring', 'Withdrawal', 'Credit payment', 'Replenishment', 'Pending amount', 'Repayment', 'Overdraft', 'Others']
  const KZ = ['Төлем', 'Аудару', 'Сатып алу', 'Қолма-қол ақша алу', 'Несие бойынша төлем', 'Толықтыру', 'Сома қарастырылып жатыр', 'Қарызды өтеу', 'Овердрафт', 'Басқа']
  const translate = (words, period, date) => {
    let text = statement().replace('за период с 08.12.2025 по 08.12.2026', period).replace('Дата: 08.12.2026', date)
    RU.forEach((op, i) => {
      text = text.replace(`\t${op} ${RU_SUMS[i]}₸`, `\t${words[i]} ${RU_SUMS[i]}₸`)
      text = text.replace(new RegExp(`(KZT|USD|EUR) ${op}(?= |$)`, 'gm'), `$1 ${words[i]}`)
    })
    return text
  }
  const read = (text) => lib.reparseLines(lines(text)).map((p) => [p.date, p.seq, p.merchant, p.amount, p.kzt, p.category, p.kind, p.operation])
  const ru = read(statement())
  for (const [code, text] of [
    ['en', translate(EN, 'for the period from 08.12.2025 to 08.12.2026', 'Date: 08.12.2026')],
    ['kz', translate(KZ, '08.12.2025-08.12.2026 кезеңі үшін Deposit Card картасының есебі', 'Күні: 08.12.2026')],
  ]) {
    assert.ok(!/KZT (Платеж|Покупка|Перевод|Пополнение)/.test(text))
    assert.equal(lib.parseStatement(text)[0].language, code)
    assert.deepEqual(read(text), ru)
  }
})

test('the layout of a statement nobody reads yet is anonymized with its places kept', () => {
  const text = lib.anonymizeStatement(statement())
  assert.ok(text.startsWith('layout\n'))
  assert.ok(text.includes('2\t674\t70\t00.00.0000 -00,000.00 ₸ KZT Платеж'))
  assert.ok(!/Arbuz|Тест/.test(text))
})
