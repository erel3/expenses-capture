import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from './parse.js'

// A Kaspi Gold statement as PDFKit gives its text (typed by hand: no real names, card *0000).
// Its summary block adds the rows up per kind of operation, as the bank prints it.
const LABELS = [['Поступление со своего счета', 'Поступления со своих счетов'], ['Перевод на свой счет', 'Переводы на свои счета'],
  ['Пополнение', 'Пополнения'], ['Покупка', 'Покупки'], ['Перевод', 'Переводы'], ['Разное', 'Разное'], ['Снятие', 'Снятия']]
const summary = (rows) => {
  const cents = new Map()
  for (const r of rows.join('\n').split(/\n(?=\d\d\.\d\d\.\d\d )/)) {
    const m = r.match(/^\S+ ([-+]) ([\d ]+,\d\d) ₸(?: \(.*?\))?\s*([\s\S]*)$/)
    const [, label] = LABELS.find(([op]) => m[3].startsWith(op))
    cents.set(label, (cents.get(label) || 0) + (m[1] === '-' ? -1 : 1) * Math.round(Number(m[2].replace(/ /g, '').replace(',', '.')) * 100))
  }
  return LABELS.map(([, label]) => {
    const c = cents.get(label) || 0
    return `${label} ${c < 0 ? '-' : '+'} ${(Math.abs(c) / 100).toFixed(2).replace('.', ',')} ₸`
  }).join('\n')
}
const statement = (from, to, rows) => `Приложение к Справке №1 от 25 ноября 2026
${summary(rows)}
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
  const out = lib.reparseLines(file, JSON.stringify({ time: '2026-11-01T00:00:00+05:00', edit: 'category', merchant: 'LINKEDIN', value: 'subscriptions' }))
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
    push('2026-11-23T20:00:00+05:00', 'Покупка: 999 ₸\nNOT IN THE STATEMENT\nДоступно: 1 ₸'), // statement wins: dropped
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
  const push = JSON.stringify({ time: '2026-11-23T20:00:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '',
    body: 'Покупка: 999 ₸\nNOT IN THE STATEMENT\nДоступно: 1 ₸' })
  const report = []
  lib.reparseLines([file, push].join('\n'), '', report)
  assert.deepEqual(report.filter((r) => r.event.startsWith('push dropped')).map((r) => r.merchant), ['NOT IN THE STATEMENT'])
})

const kaspiPush = (time, body) => JSON.stringify({ time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '', body })

test('a push with no row on a statement\'s last day stays: the bank may list it on the issue day', () => {
  const out = lib.reparseLines([file, kaspiPush('2026-11-24T23:58:00+05:00', 'Покупка: 999 ₸\nLATE SHOP\nДоступно: 1 ₸')].join('\n'))
  assert.equal(byMerchant(out, 'LATE SHOP').length, 1)
})

test('a push stamped after midnight folds into the same-name row of the day before', () => {
  const report = []
  const out = lib.reparseLines([file, kaspiPush('2026-11-25T00:01:00+05:00', 'Покупка: 12 722 ₸\nRYADOM\nДоступно: 1 ₸')].join('\n'), '', report)
  const ryadom = byMerchant(out, 'RYADOM')
  assert.equal(ryadom.length, 1)
  assert.equal(ryadom[0].app, 'Kaspi statement')
  assert.equal(report[0].event, 'push folded (next to its day)')
})

test('overlapping statements that differ: each day comes from the later one, the change reported', () => {
  // the older one (issued 25.11) held 1 400 ₸ at ИП ТЕСТ, the newer (issued 28.11) lists it settled at 1 450
  const newer = lines(statement('24.11.26', '25.11.26', ['24.11.26 - 1 450,00 ₸ Покупка ИП ТЕСТ', '24.11.26 - 1 400,00 ₸ Покупка ИП ТЕСТ', '24.11.26 - 12 722,00 ₸ Покупка RYADOM'])
    .replace('от 25 ноября 2026', 'от 28 ноября 2026'))
  const report = []
  const out = lib.reparseLines([file, newer].join('\n'), '', report)
  assert.deepEqual(byMerchant(out, 'ИП ТЕСТ').map((p) => p.kzt).sort(), [1400, 1450])
  assert.equal(byMerchant(out, 'RYADOM').length, 1)
  assert.equal(report.filter((r) => r.event.startsWith('statement row replaced')).length, 1)
  assert.equal(byMerchant(out, 'LinkedIn P0000000000').length, 1) // the 23rd: only the older one covers it
})

test('a transfer to a card asks whether it is the owner\'s; either answer ends the question', () => {
  const card = lines(statement('20.11.26', '27.11.26', ['23.11.26 - 9 000,00 ₸ Перевод На карту Halyk Bank*0001', '23.11.26 - 5 305,00 ₸ Перевод Тест Т.'])
    .replace('от 25 ноября 2026', 'от 28 ноября 2026'))
  const halyk = (edits) => lib.reparseLines(card, edits).find((p) => p.kzt === 9000)
  assert.equal(halyk('').ownQuestion, true)
  assert.equal(halyk('').ownKey, '*0001')
  assert.equal(halyk('').kind, undefined) // counted until answered
  assert.equal(lib.reparseLines(card).find((p) => p.kzt === 5305).ownQuestion, undefined) // a person: never asked
  const answer = (edit) => JSON.stringify({ time: '2026-11-28T10:00:00+05:00', edit, value: '*0001' })
  assert.deepEqual([halyk(answer('own')).kind, halyk(answer('own')).ownQuestion], ['own', undefined])
  assert.deepEqual([halyk(answer('not-own')).kind, halyk(answer('not-own')).ownQuestion], [undefined, undefined])
})

test('Freedom purchases and transfers titled "Покупка X" / "Перевод X" keep the name', () => {
  const freedom = (title, body) => lib.parse({ time: '2026-12-02T20:26:00+05:00', app: 'Freedom', title, subtitle: '', body })
  const aws = freedom('Покупка Aws emea', '-125,74 $\nДоступно: 1 ₸\nСписано с Deposit Card **0000')
  assert.deepEqual([aws.merchant, aws.amount, aws.currency, aws.kzt], ['Aws emea', 125.74, '$', undefined])
  const sent = freedom('Перевод Тест Т.', '-200 000 ₸\nДоступно: 1 ₸\nСписано с Deposit Card **0000')
  assert.deepEqual([sent.merchant, sent.kzt, sent.category, sent.transfer], ['Тест Т.', 200000, 'transfers', true])
  assert.equal(freedom('Перевод Тест Т.', '200 000 ₸\nПеревод поступил!').amount, undefined) // the receipt, no sign
})

test('a statement whose rows do not add up to its own summary is refused', () => {
  const text = statement('25.11.25', '25.11.26', rows).replace(/^Покупки - ([\d ]+),(\d\d) ₸/m, 'Покупки - 1,00 ₸')
  assert.throws(() => lib.parseStatement(text), /Покупка: the rows add up to/)
  assert.throws(() => lib.parseStatement(statement('25.11.25', '25.11.26', rows).replace(/^Покупки.*\n/m, '').replace(/^\S+ [-+] .*₸\n/gm, '')), /no summary/)
})

test('a transfer naming no card is spending, never asked', () => {
  const two = lines(statement('20.11.26', '27.11.26', ['23.11.26 - 1 000,00 ₸ Перевод На карту другого банка Super App P2P', '22.11.26 - 2 000,00 ₸ Перевод На Kaspi Gold'])
    .replace('от 25 ноября 2026', 'от 28 ноября 2026'))
  const transfers = lib.reparseLines(two).filter((p) => p.transfer)
  assert.deepEqual(transfers.map((p) => [p.ownQuestion, p.ownKey, p.kind]), [[undefined, undefined, undefined], [undefined, undefined, undefined]])
})

test('captured lists every push once, newest first, with the id its statement row names in aliases', () => {
  const day = lines(statement('25.11.26', '27.11.26', ['25.11.26 - 12 815,00 ₸ Покупка LANGAME'])
    .replace('от 25 ноября 2026', 'от 28 ноября 2026'))
  const typed = JSON.stringify({ time: '2026-11-26T00:02:00+05:00', app: 'Manual', title: 'Langame', subtitle: 'games', body: '12815' })
  const ad = JSON.stringify({ time: '2026-11-26T09:00:00+05:00', app: 'Halyk', title: 'Up to 20% back', subtitle: '', body: 'Pay in venues' })
  const text = [day, typed, ad, typed, '{"probe":true}', 'not json'].join('\n')
  const all = lib.captured(text)
  assert.deepEqual(all.map((p) => p.app), ['Halyk', 'Manual', ''], 'no statement rows, no probe, the typed line once, unreadable last')
  const row = lib.reparseLines(text).find((p) => p.merchant === 'LANGAME')
  assert.deepEqual(row.aliases, [all[1].id])
  assert.equal(all[1].kzt, 12815, 'parsed like reparseLines parses it')
})

test('a push of another card never folds into a Gold statement, nor is dropped by it', () => {
  // A Kaspi Red purchase: no built-in rule reads it (the Gold rules test the title); an own rule does,
  // with no account, so the Gold statement leaves it alone.
  const red = JSON.stringify({ time: '2026-11-23T20:00:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Red', subtitle: '',
    body: 'Покупка: 999 ₸\nRED SHOP\nДоступно: 1 ₸' })
  assert.equal(lib.parse(JSON.parse(red)).amount, undefined, 'not a Gold notification')
  const own = JSON.stringify({ time: '2026-11-01T00:00:00+05:00', rule: { id: 'own-red', app: 'Kaspi', kind: 'payment',
    when: { title: { starts: 'Kaspi Red' } }, amount: { after: 'Покупка:' }, merchant: { lineAfter: 'Покупка:' } } })
  const report = []
  const out = lib.reparseLines([file, red].join('\n'), '', report, own)
  assert.equal(byMerchant(out, 'RED SHOP').length, 1, 'kept: a statement of another account says nothing about it')
  assert.equal(report.filter((r) => r.merchant === 'RED SHOP').length, 0)
})

test('statement rows and Gold pushes carry their account', () => {
  const out = lib.reparseLines(file)
  assert.ok(out.filter((p) => p.app === 'Kaspi statement' && p.amount !== undefined).every((p) => p.account === 'kaspi-gold'))
})

test('an anonymized statement keeps the layout and the bank words, nothing personal', () => {
  const text = 'Выписка по карте Jusan *1234 за период 01.11.26 - 30.11.26\nИванов Иван Иванович\n05.11.26  - 2 500,00 ₸  Покупка  SMALL SHOP\n06.11.26  - 10 000,00 ₸  Перевод  Петров П.'
  const out = lib.anonymizeStatement(text)
  assert.equal(out.split('\n').length, 4)
  assert.equal(out.length, text.length, 'every character in its place')
  for (const secret of ['1234', 'Иванов', 'Иван', 'SMALL', 'SHOP', 'Петров', 'П.', '2 500', '10 000']) assert.ok(!out.includes(secret), secret)
  for (const kept of ['Выписка', 'Покупка', 'Перевод', 'Jusan', '₸', 'за период']) assert.ok(out.includes(kept), kept)
  assert.ok(out.includes('Жжжжжж Жжжж'), 'a name masked letter by letter, case kept')
  assert.ok(out.includes('00.00.00  - 0 000,00 ₸'), 'digits zeroed')
})

// The same statement as Kaspi issues it in Kazakh and in English: every word the bank prints
// translated, the rows' merchants and people kept.
const IN = {
  kz: [
    ['Приложение к Справке №1 от 25 ноября 2026', '25 қараша 2026 №1 анықтамаға қосымша'],
    [/по Kaspi Gold за период с (\S+) по (\S+)/, '$1ж. бастап $2ж. дейінгі кезеңге Kaspi Gold бойынша'],
    ['Дата Сумма Операция Детали', 'Күні Сомасы Операция Толығырақ'],
    ['АО «Kaspi Bank», БИК CASPKZKA', '«Kaspi Bank» АҚ, БСК CASPKZKA'],
    ['- Сумма заблокирована. Банк ожидает подтверждения от платежной системы.', '- Сомаға тосқауыл қойылған.'],
    ['Раздел «Краткое содержание операций по карте»', '«Карта бойынша операциялардың қысқаша мазмұны» бөлімі'],
    [/^Поступления со своих счетов /m, 'Өз шоттарыңыздан түскені '], [/^Переводы на свои счета /m, 'Өз шоттарыңызға аудару '],
    [/^Пополнения /m, 'Толықтыру '], [/^Покупки /m, 'Зат сатып алу '], [/^Переводы /m, 'Аударым '], [/^Разное /m, 'Əртүрлі '],
    [/^Снятия /m, 'Ақша алу '],
    [/₸ Покупка /g, '₸ Зат сатып алу '], [/^Покупка /gm, 'Зат сатып алу '], [/₸ Перевод На карту /g, '₸ Аударым Картаға '],
    [/₸ Перевод /g, '₸ Аударым '], [/₸ Разное /g, '₸ Əртүрлі '], [/₸ Снятие /g, '₸ Ақша алу '],
    [/₸ Поступление со своего счета/g, '₸ Өз шотыңыздан түскені'], ['Курсовая разница', 'Бағамдық айырма'],
  ],
  en: [
    ['Приложение к Справке №1 от 25 ноября 2026', 'Appendix to Statement No.1 dated November 25 2026'],
    [/по Kaspi Gold за период с (\S+) по (\S+)/, 'balance statement for the period from $1 to $2 Kaspi Gold'],
    ['Дата Сумма Операция Детали', 'Date Amount Transaction Details'],
    ['АО «Kaspi Bank», БИК CASPKZKA', 'JSC «Kaspi Bank», BIC CASPKZKA'],
    ['- Сумма заблокирована. Банк ожидает подтверждения от платежной системы.', '- The amount is blocked.'],
    ['Раздел «Краткое содержание операций по карте»', 'The section “Transaction summary”'],
    [/^Поступления со своих счетов /m, 'Receipts from your accounts '], [/^Переводы на свои счета /m, 'Transfers to your accounts '],
    [/^Пополнения /m, 'Replenishment '], [/^Покупки /m, 'Purchases '], [/^Переводы /m, 'Transfers '], [/^Разное /m, 'Others '],
    [/^Снятия /m, 'Withdrawals '],
    [/₸ Покупка /g, '₸ Purchases '], [/^Покупка /gm, 'Purchases '], [/₸ Перевод На карту /g, '₸ Transfers To card '],
    [/₸ Перевод /g, '₸ Transfers '], [/₸ Разное /g, '₸ Others '], [/₸ Снятие /g, '₸ Withdrawals '],
    [/₸ Поступление со своего счета/g, '₸ Receipt from your account'], ['Курсовая разница', 'Foreign exchange difference'],
  ],
}
const translate = (text, words) => words.reduce((t, [from, to]) => t.replace(from, to), text)

test('a Kazakh or English statement reads exactly like the Russian one', () => {
  const ru = statement('25.11.25', '25.11.26', rows)
  const read = (text) => lib.reparseLines(lines(text)).map((p) =>
    [p.date, p.seq, (p.merchant || '').replace(/^(?:Картаға|To card) /, 'На карту '), p.amount, p.currency, p.kzt, p.category, p.kind, p.operation, p.settlement, p.ownKey, p.ownQuestion])
  const parsed = lib.parseStatement(ru)
  for (const [code, words] of Object.entries(IN)) {
    const text = translate(ru, words)
    assert.ok(!/Покупк|Перевод|Пополнени|Поступлени|Разное|Снятие|Курсовая/.test(text), text)
    assert.deepEqual(lib.parseStatement(text)[0], { ...parsed[0], language: code })
    assert.deepEqual(read(text), read(ru))
  }
  // A summary that does not add up is refused in any language.
  assert.throws(() => lib.parseStatement(translate(ru, IN.en).replace(/^Purchases - ([\d ]+),(\d\d) ₸/m, 'Purchases - 1,00 ₸')), /Покупка: the rows add up to/)
})

test('copies of one statement in several languages: one shown, a correction follows the payment', () => {
  const ru = statement('25.11.25', '25.11.26', rows)
  const kz = lines(translate(ru, IN.kz))
  const en = lines(translate(ru, IN.en))
  const linkedinOf = (text, edits) => lib.reparseLines(text, edits).find((p) => p.amount === 28.74)
  // A correction made while only the English copy was imported.
  const enRow = linkedinOf(en)
  const edit = JSON.stringify({ time: '2026-11-30T10:00:00+05:00', edit: 'category', id: enRow.id, value: 'work' })
  for (const files of [[en, file], [file, kz, en], [kz, en]]) {
    const out = lib.reparseLines(files.join('\n'), edit)
    assert.equal(out.filter((p) => p.amount !== undefined).length, lib.reparseLines(file).filter((p) => p.amount !== undefined).length, 'each payment once')
    assert.equal(out.find((p) => p.amount === 28.74).category, 'work')
  }
  // The Russian copy shown when it is there (same issue day), the Kazakh one before the English.
  assert.equal(linkedinOf([en, file, kz].join('\n')).merchant, 'LinkedIn P0000000000')
  assert.match(linkedinOf([en, kz].join('\n')).statement, /-kz$/)
})
