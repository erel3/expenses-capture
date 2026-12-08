import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from './parse.js'

const { parse } = lib
const time = '2026-11-19T19:23:00+05:00'

// The real push from 2026-11-19 (balance changed), thousands separated by NBSP as Kaspi sends them.
const kaspi = {
  time,
  app: 'Kaspi.kz',
  title: 'Kaspi Gold',
  body: 'Покупка: 3\u00a0080 ₸\nYANDEX.GO\nДоступно: 100\u00a0000,00 ₸',
}

test('kaspi purchase keeps the push and adds parsed fields', () => {
  assert.deepEqual(parse(kaspi), {
    ...kaspi,
    amount: 3080,
    account: 'kaspi-gold',
    kzt: 3080,
    currency: '₸',
    merchant: 'YANDEX.GO',
    category: '', // no merchant is named in code: corrections give categories
  })
})

test('one line of JSON', () => {
  assert.ok(!JSON.stringify(parse(kaspi)).includes('\n'))
})

test('decimal amount, plain spaces, unknown merchant', () => {
  const r = parse({ ...kaspi, body: 'Покупка: 12 499,50 ₸\nSOME SHOP\nДоступно: 1 ₸' })
  assert.equal(r.amount, 12499.5)
  assert.equal(r.merchant, 'SOME SHOP')
  assert.equal(r.category, '')
})

test('foreign currency is kept', () => {
  const r = parse({ ...kaspi, body: 'Покупка: 9,99 $\nSTEAMGAMES.COM\nДоступно: 1 ₸' })
  assert.equal(r.amount, 9.99)
  assert.equal(r.currency, '$')
  assert.ok(!('kzt' in r))
})

test('foreign kaspi purchase keeps the tenge the bank converted it to', () => {
  const r = parse({ ...kaspi, body: 'Покупка: 95,88 $ (43 674,30 ₸)\nFACEIT\nДоступно: 1 ₸' })
  assert.equal(r.amount, 95.88)
  assert.equal(r.currency, '$')
  assert.equal(r.kzt, 43674.3)
  assert.equal(r.merchant, 'FACEIT')
})

test('kaspi refund is a negative amount', () => {
  const r = parse({ ...kaspi, body: 'Отмена покупки: 204,50 ₸\nWOLT.COM\nДоступно: 1 ₸' })
  assert.equal(r.amount, -204.5)
  assert.equal(r.kzt, -204.5)
  assert.equal(r.merchant, 'WOLT.COM')
  assert.equal(r.category, '')
})

test('a merchant correction covers every merchant starting with it, the longest wins', () => {
  const line = (merchant) => JSON.stringify({ ...kaspi, body: `Покупка: 1 000 ₸\n${merchant}\nДоступно: 1 ₸` })
  const edit = (merchant, value) => JSON.stringify({ time, edit: 'category', merchant, value })
  const edits = [edit('LINKEDIN', 'subscriptions'), edit('GLOVO', 'food'), edit('GLOVO GLOVO AL0000000', 'gifts')].join('\n')
  const out = lib.reparseLines(['LinkedIn P0000000000', 'GLOVO GLOVO AL1111111', 'GLOVO GLOVO AL0000000', 'UNKNOWN'].map(line).join('\n'), edits)
  assert.deepEqual(out.map((p) => p.category), ['subscriptions', 'food', 'gifts', ''])
  const word = lib.reparseLines(['SMALLWORLD SHOP', 'SMALL', 'WOLT.COM'].map(line).join('\n'),
    [edit('SMALL', 'food'), edit('WOLT', 'food')].join('\n'))
  assert.deepEqual(word.map((p) => p.category), ['', 'food', 'food']) // whole words only
  assert.equal(lib.reparseLines(line('ABR DEL PAPA'), edit('ABR ', 'food'))[0].category, 'food') // a key ending in a space
  // the apps write the name as it recurs: no quotes, no legal form, no invoice code
  const typed = lib.reparseLines(line('TOO "MBE KZ"'), JSON.stringify({ time, edit: 'category', merchant: 'MBE KZ', value: 'post' }))
  assert.equal(typed[0].category, 'post')
})

test('non-purchase kaspi push is kept as received', () => {
  const n = { ...kaspi, body: 'Перевод: 5 000 ₸\nАлия К.\nДоступно: 1 ₸' }
  assert.deepEqual(parse(n), n)
})

test('unknown app is kept as received', () => {
  const n = { time, app: 'Yandex Go', title: 'Trip', body: 'Paid 3 080 ₸' }
  assert.deepEqual(parse(n), n)
})

test('reparse drops stale parsed fields', () => {
  const stale = { ...kaspi, body: 'Перевод: 1 ₸', amount: 1, merchant: 'X', category: 'food' }
  assert.deepEqual(parse(stale), { ...kaspi, body: 'Перевод: 1 ₸' })
})

// The real Freedom pushes from 2026-11-20 (balance changed).
const freedom = {
  time,
  app: 'Freedom',
  title: 'Списана сумма за заказ Arbuz.kz',
  body: '-16 586 ₸\nДоступно 1 000,00 ₸\nСписано с Deposit Card **0000',
}

test('freedom debit becomes a payment', () => {
  assert.deepEqual(parse(freedom), {
    ...freedom,
    amount: 16586,
    kzt: 16586,
    currency: '₸',
    merchant: 'Arbuz.kz',
    category: '',
    account: 'freedom-deposit',
  })
})

test('freedom cashback is kept as received, marked ignored (not money)', () => {
  const n = { time, app: 'Freedom', title: 'Кешбэк за покупку', body: '+1 658,6 ₸\nARBUZ' }
  assert.deepEqual(parse(n), { ...n, kind: 'ignore' })
})

test('freedom refund is a negative amount', () => {
  const r = parse({
    time,
    app: 'Freedom',
    title: 'Возврат денег за заказ Arbuz.kz',
    body: '+588 ₸\nARBUZ\nДоступно 1 000,00 KZT\nПополнено Deposit Card **0000',
  })
  assert.equal(r.amount, -588)
  assert.equal(r.merchant, 'Arbuz.kz')
  assert.equal(r.category, '')
})

test('freedom cashback cancel is kept as received, marked ignored (not money)', () => {
  const n = { time, app: 'Freedom', title: 'Отмена кешбэка', body: 'ARBUZ\n—58,8 ₸' }
  assert.deepEqual(parse(n), { ...n, kind: 'ignore' })
})

test('freedom debit with an unknown title has no merchant', () => {
  const r = parse({ ...freedom, title: 'Оплата' })
  assert.equal(r.amount, 16586)
  assert.equal(r.merchant, '')
})

test('a body that is not text is still kept', () => {
  const r = parse({ time, app: 'Halyk', title: 'Покупка', body: { odd: 1 } })
  assert.equal(r.app, 'Halyk')
  assert.equal(r.body, '[object Object]')
})

test('a parser that throws keeps the push with the error', (t) => {
  lib.PARSERS.unshift({ match: (n) => n.app === 'Boom', parse: () => { throw new Error('boom') } })
  t.after(() => lib.PARSERS.shift())
  const n = { time, app: 'Boom', title: 't', body: 'b' }
  assert.deepEqual(parse(n), { ...n, error: 'Error: boom' })
  assert.ok(!('error' in parse(kaspi)))
})

test('fields the automation adds are kept', () => {
  assert.equal(parse({ ...kaspi, subtitle: 'Карта *1234' }).subtitle, 'Карта *1234')
})

test('missing time is stamped with local offset', () => {
  assert.match(parse({ ...kaspi, time: undefined }).time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/)
})

test('a manual entry keeps the category picked for it', () => {
  const n = { time, app: 'Manual', title: 'Coffee with Alex', subtitle: 'food', body: '1 500,5' }
  assert.deepEqual(parse(n), { ...n, amount: 1500.5, currency: '₸', merchant: 'Coffee with Alex', kzt: 1500.5, category: 'food' })
  // a reparse sees its own output again: the pick survives
  assert.equal(parse(parse(n)).category, 'food')
})

test('a manual entry without a category falls back to its merchant\'s correction', () => {
  const typed = JSON.stringify({ time, app: 'Manual', title: 'YANDEX.GO', subtitle: 'other', body: '2480' })
  const edits = JSON.stringify({ time, edit: 'category', merchant: 'YANDEX.GO', value: 'transport' })
  assert.equal(lib.reparseLines(typed, edits)[0].category, 'transport')
  assert.equal(parse({ time, app: 'Manual', title: 'cash', subtitle: 'other', body: '900' }).category, '')
})

test('a manual correction is a negative amount', () => {
  assert.equal(parse({ time, app: 'Manual', title: 'oops', subtitle: 'food', body: '−1500' }).amount, -1500)
})

test('a manual entry with no number is kept raw', () => {
  const n = { time, app: 'Manual', title: 'x', subtitle: 'food', body: '' }
  assert.deepEqual(parse(n), n)
})

test('a Kaspi push of money in: from a person a payback, else greyed', () => {
  const r = parse({ ...kaspi, body: 'Пополнение: 5 000 ₸\nПример П.' })
  assert.deepEqual([r.kzt, r.category, r.kind], [-5000, 'transfers', undefined])
  const salary = parse({ ...kaspi, body: 'Пополнение: 300 000 ₸\nЗарплата' })
  assert.deepEqual([salary.kind, salary.kzt], ['income', 300000])
})

test('a Freedom payment in dollars costs the balance difference, checked against the week\'s rate', () => {
  const line = (time, app, title, body) => JSON.stringify({ time, app, title, subtitle: '', body })
  const kaspi = line('2026-12-02T18:05:00+05:00', 'Kaspi.kz', 'Kaspi Gold', 'Покупка: 9,90 $ (4 554,59 ₸)\nSHOP\nДоступно: 1 ₸')
  const topUp = line('2026-12-02T20:21:00+05:00', 'Freedom', 'Пополнение с карты другого банка', '+55 000 ₸\nДоступно 100 000,00 ₸\nПополнено Deposit Card **0000')
  const aws = line('2026-12-02T20:26:00+05:00', 'Freedom', 'Покупка Aws emea', '-125,74 $\nДоступно 42 222,46 ₸\nСписано с Deposit Card **0000')
  const cost = (lines) => lib.reparseLines(lines.join('\n')).find((p) => p.merchant === 'Aws emea').kzt
  assert.equal(cost([kaspi, topUp, aws]), 57777.54) // 100 000,00 - 42 222,46, $1 = 459,5 ₸ vs Kaspi's 460,06
  // a top-up with no push in between spoils the difference: the week's rate instead
  const spoiled = topUp.replace('100 000,00', '200 000,00')
  assert.equal(cost([kaspi, spoiled, aws]), Math.round(125.74 * (4554.59 / 9.9) * 100) / 100)
  assert.equal(cost([topUp, aws]), undefined) // no rate known: no tenge, as before
})

test('Halyk: money from a person is a payback, money from anyone else greyed', () => {
  const halyk = (body) => parse({ time: '2026-12-03T12:23:00+05:00', app: 'Halyk', title: '', subtitle: '', body })
  const back = halyk('You received a transfer: 106 499 ₸. Пример Примерович П..: Ai tools')
  assert.deepEqual([back.merchant, back.amount, back.kzt, back.category, back.payback], ['Пример Примерович П.', -106499, -106499, 'transfers', true])
  assert.equal(halyk('You received a transfer: 5 000 ₸. Пример П.').merchant, 'Пример П.')
  assert.equal(halyk('You received a transfer: 5 000 ₸. TOO SHOP.').kind, 'income')
  assert.equal(halyk('Up to 20% back with Halyk Restaurants').amount, undefined)
})

test('Freedom: a move between own accounts is listed greyed, never counted', () => {
  const r = parse({ time: '2026-12-04T23:21:00+05:00', app: 'Freedom', title: 'Перевод между своими счетами', subtitle: '',
    body: '+20 485,35 ₸\nДоступно 1 000,00 ₸\nПополнено Deposit Card **0000' })
  assert.deepEqual([r.kind, r.kzt, r.operation], ['own', 20485.35, 'Поступление со своего счета'])
})

test('subscriptions: monthly steady charges, a price change, usage priced, stopped, and the owner\'s word', () => {
  const month = (i, day = 10) => `2026-${String(i).padStart(2, "0")}-${String(day).padStart(2, "0")}T12:00:00+05:00`
  const buy = (time, kzt, merchant) => JSON.stringify({ time, app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '',
    body: `Покупка: ${kzt} ₸\n${merchant}\nДоступно: 1 ₸` })
  const lines = [
    ...[5, 6, 7, 8, 9, 10].map((i) => buy(month(i), 1999, 'MUSIC PLUS')),
    ...[11].map((i) => buy(month(i), 2499, 'MUSIC PLUS')), // the price went up
    ...[6, 7, 8, 9, 10, 11].map((i, n) => buy(month(i, 2), [1200, 4100, 900, 3000, 5200, 2100][n], 'CLOUD')), // priced by use, always on time
    ...[3, 4, 5, 6].map((i) => buy(month(i, 15), 2500, 'OLD STREAM')), // stopped in June
    buy(month(9, 1), 3000, 'CAFE'), buy(month(9, 20), 2800, 'CAFE'), buy(month(11, 3), 3100, 'CAFE'), // irregular
    ...[8, 9, 10, 11].map((i) => buy(month(i, 4), 500 + i, 'BAKERY')), // regular, but the owner said no
    buy(month(11, 4), 777, 'SPORT CLUB'), // once, the owner said yes
  ].join('\n')
  const edits = [
    JSON.stringify({ time: '2026-11-20T10:00:00+05:00', edit: 'subscription', merchant: 'BAKERY', value: 'no' }),
    JSON.stringify({ time: '2026-11-20T10:00:00+05:00', edit: 'subscription', merchant: 'SPORT CLUB', value: 'yes' }),
  ].join('\n')
  const subs = lib.subscriptions(lib.reparseLines(lines, edits), edits, new Date('2026-11-20T12:00:00+05:00'))
  const by = (key) => subs.find((s) => s.key === key)
  assert.deepEqual(subs.map((s) => s.key), ['CLOUD', 'SPORT CLUB', 'MUSIC PLUS', 'OLD STREAM'])
  assert.deepEqual([by('MUSIC PLUS').kzt, by('MUSIC PLUS').previous, by('MUSIC PLUS').next, by('MUSIC PLUS').varies], [2499, 1999, '2026-12-10', undefined])
  assert.equal(by('CLOUD').varies, true)
  assert.equal(by('OLD STREAM').stopped, true)
  assert.equal(by('SPORT CLUB').confirmed, true)
})

test('a recurring key drops invoice numbers and quotes', () => {
  const key = (merchant) => lib.reparseLines(JSON.stringify({ time: '2026-11-23T17:12:00+05:00', app: 'Kaspi.kz', title: 'Kaspi Gold', subtitle: '',
    body: `Покупка: 1 000 ₸\n${merchant}\nДоступно: 1 ₸` }))[0].recurring
  assert.equal(key('LinkedIn P0000000000'), 'LINKEDIN')
  assert.equal(key('TOO "MBE  KZ"'), 'MBE KZ')
  assert.deepEqual(['Spotify P46E56FF4F', 'Spotify AB', 'SPOTIFY'].map(key), ['SPOTIFY', 'SPOTIFY', 'SPOTIFY'])
  assert.deepEqual(['ИП GOOD', 'IP GOOD', 'STEAMGAMES.COM 4259522985', 'ТОО ALTYN DALA 2026'].map(key), ['GOOD', 'GOOD', 'STEAMGAMES.COM', 'ALTYN DALA 2026'])
})
