// One payment notification in, one line of payments.json out: the notification as received
// (time, app, title, body) plus, when a parser knows the push, amount, currency, merchant and
// category. The parsed fields are derived: reparse.mjs rewrites them from the received ones.
// This file runs in two places: in the Expenses apps' JavaScriptCore (so: plain JS, no imports,
// `module` only when it exists) and in node for the tests and reparse.mjs.

// A person as banks print one: names, then an initial ("Пример П.", "Əсел Тестқызы Т."); not
// "Зарплата", "В Kaspi Банкомате", "по номеру счета АО …".
const PERSON = /^[\p{L}-]+(?: [\p{L}-]+)* \p{L}\.$/u

// The operations a Kaspi Gold statement lists, longest first (one is a prefix of another).
const STATEMENT_OPS = ['Поступление со своего счета', 'Перевод на свой счет', 'Пополнение', 'Покупка', 'Перевод', 'Разное', 'Снятие']

// A Kaspi Gold statement in Kazakh or English (the bank issues all three): each language's words
// for what the Russian one says. Rows are stored as the PDF gives them, so the row parser reads
// every language; an operation or a summary label not listed here refuses the PDF (checkSummary).
// Kazakh is printed with the Latin schwa ("Əртүрлі"); the Cyrillic one is listed too.
const KASPI_LANGUAGES = [
  {
    period: /за период с (\d\d)\.(\d\d)\.(\d\d) по (\d\d)\.(\d\d)\.(\d\d)/,
    issued: /от (\d{1,2}) ([а-я]+) (\d{4})/,
    months: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
    header: 'Дата Сумма Операция',
    end: ['- Сумма заблокирована', 'Раздел «'],
    skip: ['Приложение к Справке', 'АО «Kaspi Bank»'],
    ops: {},
    summary: {
      'Поступления со своих счетов': 'Поступление со своего счета', 'Переводы на свои счета': 'Перевод на свой счет',
      'Зачисления кредитов': 'Зачисления кредитов', 'Пополнения': 'Пополнение', 'Покупки': 'Покупка',
      'Переводы': 'Перевод', 'Разное': 'Разное', 'Снятия': 'Снятие',
    },
  },
  {
    code: 'kz',
    period: /(\d\d)\.(\d\d)\.(\d\d)ж\. бастап (\d\d)\.(\d\d)\.(\d\d)ж\. дейінгі кезең/,
    issued: /(\d{1,2}) ([а-яәіңғүұқөһ]+) (\d{4}) №/,
    months: ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'],
    header: 'Күні Сомасы Операция',
    end: ['- Сомаға тосқауыл', '«Карта бойынша операциялардың'],
    skip: ['анықтамаға қосымша', '«Kaspi Bank» АҚ'],
    ops: {
      'Өз шотыңыздан түскені': 'Поступление со своего счета', 'Өз шоттарыңыздан түскені': 'Поступление со своего счета',
      'Өз шотыңызға аудару': 'Перевод на свой счет', 'Өз шоттарыңызға аудару': 'Перевод на свой счет',
      'Толықтыру': 'Пополнение', 'Зат сатып алу': 'Покупка', 'Аударым': 'Перевод',
      'Əртүрлі': 'Разное', 'Әртүрлі': 'Разное', 'Ақша алу': 'Снятие',
    },
    summary: {
      'Өз шоттарыңыздан түскені': 'Поступление со своего счета', 'Өз шоттарыңызға аудару': 'Перевод на свой счет',
      'Кредиттер сомасын шотқа түсіру': 'Зачисления кредитов', 'Толықтыру': 'Пополнение', 'Зат сатып алу': 'Покупка',
      'Аударым': 'Перевод', 'Əртүрлі': 'Разное', 'Әртүрлі': 'Разное', 'Ақша алу': 'Снятие',
    },
  },
  {
    code: 'en',
    period: /for the period from (\d\d)\.(\d\d)\.(\d\d) to (\d\d)\.(\d\d)\.(\d\d)/,
    issued: /dated ([A-Z][a-z]+) (\d{1,2}) (\d{4})/,
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    monthFirst: true,
    header: 'Date Amount Transaction',
    end: ['- The amount is blocked', 'The section “'],
    skip: ['Appendix to Statement', 'JSC «Kaspi Bank»'],
    ops: {
      'Receipt from your account': 'Поступление со своего счета', 'Receipts from your accounts': 'Поступление со своего счета',
      'Transfer to your account': 'Перевод на свой счет', 'Transfers to your accounts': 'Перевод на свой счет',
      'Replenishment': 'Пополнение', 'Purchases': 'Покупка', 'Transfers': 'Перевод', 'Others': 'Разное', 'Withdrawals': 'Снятие',
    },
    summary: {
      'Receipts from your accounts': 'Поступление со своего счета', 'Transfers to your accounts': 'Перевод на свой счет',
      'Credit proceeds': 'Зачисления кредитов', 'Replenishment': 'Пополнение', 'Purchases': 'Покупка',
      'Transfers': 'Перевод', 'Others': 'Разное', 'Withdrawals': 'Снятие',
    },
  },
]

// Every language's word for an operation, longest first, with the Russian one it means.
const KASPI_OPS = [
  ...STATEMENT_OPS.map((op) => [op, op]),
  ...KASPI_LANGUAGES.flatMap((l) => Object.entries(l.ops)),
].sort((a, b) => b[0].length - a[0].length)

// The operation a row's text starts with, as the Russian statement names it ("Purchases" -> "Покупка").
function kaspiOp(text) {
  const hit = KASPI_OPS.find(([word]) => text.startsWith(word))
  return hit && { word: hit[0], op: hit[1] }
}

// A foreign payment's final settlement, its own row: "Курсовая разница" in every language.
const SETTLEMENT = /\s*(?:Курсовая разница|Foreign exchange difference|Бағамдық айырма)$/

// No merchant is named in code: categories come from the apps' corrections ("every WOLT payment:
// food", parse.js readEdits), so the parser holds bank formats only and can be shared (owner,
// 2026-12-06). New users start with these (renamed, restyled or deleted like any other) and add
// their own by giving a payment one or in the Categories screen. Symbols are SF Symbols, colours
// the apps' named palette.
const STARTER_CATEGORIES = [
  { name: 'food', symbol: 'fork.knife', color: 'green' },
  { name: 'transport', symbol: 'car.fill', color: 'blue' },
  { name: 'subscriptions', symbol: 'repeat', color: 'purple' },
]

// "3 080" or "100 000,00" (spaces may be NBSP / narrow NBSP) -> 3080, 100000
function number(s) {
  return Number(s.replace(/\s/g, '').replace(',', '.'))
}

// Bank notifications are read by rules: data, not code, so a user can see them, switch one off and
// (later) teach their own from a real notification. First matching rule wins; a notification no
// rule matches is kept as received, with no parsed fields ("not used" in the apps' Raw list), so a
// format nobody has seen yet is never hidden.
//   app       part of the notification's app name, case-insensitive
//   when      title / body: starts | contains | line (a line starts with it); a list means any;
//             every condition given must hold
//   amount    { after: word } the number after the word, { start: true } the body's first number
//             (a sign allowed); { regex } with named groups amount, currency, merchant
//   local     'brackets': "95,88 $ (43 674,30 ₸)", the bank's own tenge
//   merchant  { lineAfter: word } the line after the one starting with it, { titleAfter: [words] }
//             what follows the first word found in the title, { title: true } the whole title
//   kind      payment | refund (negative) | transfer (to someone: transfers) | money-in (from a
//             person a payback, else income: greyed) | own (between own accounts: greyed) |
//             ignore (kept, not money) | dont-save (never written: security codes)
//   example   a made-up notification in the bank's real format, read by rules.test.mjs
// amount is what the payment cost: positive for a purchase, negative for a refund, so a sum of
// amounts in one currency is what was spent. kzt is the amount in tenge: the amount itself for a
// tenge payment, the bank's own conversion when it prints one, absent otherwise.
const BUILT_IN_RULES = [
  // Kaspi Gold. A payment's confirmation code: the code never reaches storage.
  { id: 'kaspi-code', app: 'Kaspi', kind: 'dont-save', when: { body: { starts: 'Вы совершаете платеж', contains: 'Код:' } },
    example: { title: 'Kaspi Gold', body: 'Вы совершаете платеж в SHOP 1 500 ₸\nКод: 000000' } },
  // Money in, "Пополнение: 5 000 ₸\nПример П.": from a person a payback (refund), else (salary,
  // another bank) listed greyed, as in statements.
  // `account`: the card the rule's notifications are about; a push folds only into a statement of
  // the same account (a Kaspi Red push never into a Gold statement), hence the title test.
  { id: 'kaspi-money-in', app: 'Kaspi', kind: 'money-in', account: 'kaspi-gold', when: { title: { starts: 'Kaspi Gold' }, body: { starts: 'Пополнение:' } },
    amount: { after: 'Пополнение:' }, merchant: { lineAfter: 'Пополнение:' },
    example: { title: 'Kaspi Gold', body: 'Пополнение: 5 000 ₸\nПример П.\nДоступно: 1 ₸' } },
  // "Покупка: 3 080 ₸\nYANDEX.GO\nДоступно: 100 000,00 ₸", a foreign one "Покупка: 95,88 $ (43 674,30
  // ₸)\nFACEIT". The merchant is the line after "Покупка: …", wherever that line is: Kaspi sometimes
  // puts a heading first ("Банк продавца обрабатывает вашу покупку\nПокупка: 10 400 ₸\nQULPYNAI").
  { id: 'kaspi-purchase', app: 'Kaspi', kind: 'payment', account: 'kaspi-gold', when: { title: { starts: 'Kaspi Gold' }, body: { line: 'Покупка:' } },
    amount: { after: 'Покупка:' }, local: 'brackets', merchant: { lineAfter: 'Покупка:' },
    example: { title: 'Kaspi Gold', body: 'Покупка: 95,88 $ (43 674,30 ₸)\nSOME SHOP\nДоступно: 1 ₸' } },
  { id: 'kaspi-refund', app: 'Kaspi', kind: 'refund', account: 'kaspi-gold', when: { title: { starts: 'Kaspi Gold' }, body: { line: 'Отмена покупки:' } },
    amount: { after: 'Отмена покупки:' }, local: 'brackets', merchant: { lineAfter: 'Отмена покупки:' },
    example: { title: 'Kaspi Gold', body: 'Отмена покупки: 204,50 ₸\nWOLT.COM\nДоступно: 1 ₸' } },
  // Interest on a Kaspi Deposit: money in, greyed.
  { id: 'kaspi-deposit-interest', app: 'Kaspi', kind: 'money-in', when: { title: { starts: 'Депозиты' }, body: { contains: 'Проценты' } },
    amount: { after: '+' }, merchant: { title: true },
    example: { title: 'Депозиты', body: 'Kaspi Депозит D-000\nПроценты за ноябрь:\n+1 234,56 ₸\nНа Депозите: 1 ₸' } },
  // Not money: limits, declined payments, bonuses, shop orders, restaurant and remote bills paid
  // (no amount in the notification; the statement lists the payment), government notices.
  { id: 'kaspi-limits', app: 'Kaspi', kind: 'ignore',
    when: { body: { starts: ['Вы изменили лимит', 'Превышен лимит', 'Ограничения сняты', 'Ваша покупка отклонена'] } },
    example: { title: 'Kaspi Gold', body: 'Ваша покупка отклонена системой безопасности Kaspi.kz' } },
  { id: 'kaspi-notices', app: 'Kaspi', kind: 'ignore',
    when: { title: { starts: ['Kaspi Бонус', 'Магазин на Kaspi.kz', 'Kaspi Рестораны', 'Удаленная оплата', 'Госуслуги'] } },
    example: { title: 'Kaspi Рестораны', body: 'Ваш счет Кафе оплачен' } },

  // Freedom. "Перевод между своими счетами", "+20 485,35 ₸": a move between own accounts, greyed,
  // named like the statement's own moves.
  { id: 'freedom-own', app: 'Freedom', kind: 'own', account: 'freedom-deposit', when: { title: { contains: 'своими счетами' } },
    amount: { start: true }, merchant: { title: true },
    example: { title: 'Перевод между своими счетами', body: '+20 485,35 ₸\nДоступно 1 ₸\nПополнено Deposit Card **0000' } },
  // "Пополнение с карты другого банка", "+5 000 ₸": the owner's own money from another bank (every
  // one seen matched a Kaspi transfer to the own card, 2026-11-23..12-02).
  { id: 'freedom-top-up', app: 'Freedom', kind: 'own', account: 'freedom-deposit', when: { title: { starts: 'Пополнение с карты другого банка' }, body: { starts: '+' } },
    amount: { start: true }, merchant: { title: true },
    example: { title: 'Пополнение с карты другого банка', body: '+5 000 ₸\nДоступно 1 ₸\nПополнено Deposit Card **0000' } },
  { id: 'freedom-deposit-interest', app: 'Freedom', kind: 'money-in', account: 'freedom-deposit', when: { title: { starts: 'Вознаграждение по депозиту' } },
    amount: { start: true }, merchant: { title: true },
    example: { title: 'Вознаграждение по депозиту Deposit Card', body: '+1,23 ₸\nПроценты за 01.11 - 30.11\nПополнено KZ00000' } },
  // A refund is titled "Возврат денег за заказ Arbuz.kz" with "+588 ₸"; cashback is a plus too, so a
  // plus counts only under a "Возврат" title.
  { id: 'freedom-refund', app: 'Freedom', kind: 'refund', account: 'freedom-deposit', when: { title: { starts: 'Возврат' }, body: { starts: '+' } },
    amount: { start: true }, merchant: { titleAfter: ['за заказ', 'за', 'Покупка', 'Перевод'] },
    example: { title: 'Возврат денег за заказ Arbuz.kz', body: '+588 ₸\nARBUZ\nДоступно 1 KZT\nПополнено Deposit Card **0000' } },
  // A debit starts the body with a minus: title "Списана сумма за заказ Arbuz.kz", "Покупка Aws
  // emea" (the merchant follows "за [заказ]", or the rest of the title), "Перевод Пример П." (a
  // transfer, as in Kaspi statements).
  { id: 'freedom-transfer', app: 'Freedom', kind: 'transfer', account: 'freedom-deposit', when: { title: { starts: 'Перевод ' }, body: { starts: ['-', '−'] } },
    amount: { start: true }, merchant: { titleAfter: ['Перевод'] },
    example: { title: 'Перевод Пример П.', body: '-10 000 ₸\nДоступно 1 ₸\nСписано с Deposit Card **0000' } },
  { id: 'freedom-payment', app: 'Freedom', kind: 'payment', account: 'freedom-deposit', when: { body: { starts: ['-', '−'] } },
    amount: { start: true }, merchant: { titleAfter: ['за заказ', 'за', 'Покупка', 'Перевод'] },
    example: { title: 'Списана сумма за заказ Arbuz.kz', body: '-16 586 ₸\nДоступно 1 ₸\nСписано с Deposit Card **0000' } },
  // Not money: cashback (not tracked), failed payments, orders and deliveries, a statement ready to
  // download ("Выписка готова"), a transfer's delivery note ("Перевод поступил!", sent with the
  // debit itself), a card added to a merchant.
  { id: 'freedom-cashback', app: 'Freedom', kind: 'ignore',
    when: { title: { starts: ['Кешбэк', 'Отмена кешбэка', 'Зафиксировали рекорд по кешбэкам', 'Ваш уровень'] } },
    example: { title: 'Кешбэк за покупку', body: '+165,8 ₸\nARBUZ' } },
  { id: 'freedom-notices', app: 'Freedom', kind: 'ignore',
    when: { title: { starts: ['Ошибка оплаты', 'Заказ ', 'Изменения в заказе', 'Отслеживайте заказ', 'Оцените нас', 'Выписка готова'] } },
    example: { title: 'Заказ оформлен', body: 'Ваш заказ №0000000 оплачен и будет доставлен в течение 40 минут.' } },
  { id: 'freedom-transfer-delivered', app: 'Freedom', kind: 'ignore', when: { body: { contains: 'Перевод поступил' } },
    example: { title: 'Перевод Пример П.', body: '10 000 ₸\nПеревод поступил! 😋' } },
  { id: 'freedom-card-added', app: 'Freedom', kind: 'ignore', when: { body: { contains: 'успешно добавлена' } },
    example: { title: 'Freedom', body: 'Ваша карта 0000***0000 успешно добавлена в SHOP, US' } },

  // Halyk, money in (English app): "You received a transfer: 5 000 ₸. Пример Примерович П..: note"
  // (the sender's initial dot, then one more before the note). Halyk payments stay raw until one
  // is captured.
  { id: 'halyk-money-in', app: 'Halyk', kind: 'money-in', when: { body: { starts: 'You received a transfer:' } },
    amount: { regex: '^You received a transfer:\\s*(?<amount>[\\d\\s]+(?:[.,]\\d+)?)\\s*(?<currency>\\S+?)\\.\\s+(?<merchant>[^:]+?)\\.*(?::\\s*[\\s\\S]*)?$' },
    example: { title: '', body: 'You received a transfer: 5 000 ₸. Пример Примерович П..: note' } },
]

const anyOf = (v) => (Array.isArray(v) ? v : [v])
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Whether text meets a `when` part: every test given holds, a list meaning any of its words.
function meets(text, test) {
  if (!test) return true
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  return (!test.starts || anyOf(test.starts).some((w) => text.trimStart().startsWith(w)))
    && (!test.contains || anyOf(test.contains).some((w) => text.includes(w)))
    && (!test.line || anyOf(test.line).some((w) => lines.some((l) => l.startsWith(w))))
    // "does not contain": none of the words anywhere (what a rule must never take)
    && (!test.without || !anyOf(test.without).some((w) => text.includes(w)))
}

function ruleMatches(rule, n) {
  return n.app.toLowerCase().includes(rule.app.toLowerCase())
    && meets(n.title, rule.when && rule.when.title) && meets(n.body, rule.when && rule.when.body)
}

// The number banks print: "3 080", "100 000,00", "-16 586" (spaces may be NBSP), then the currency.
const AMOUNT = '([-−+]?)\\s*(\\d[\\d\\s]*(?:,\\d+)?)\\s*(\\S+)(?:\\s*\\((\\d[\\d\\s]*(?:,\\d+)?)\\s*₸\\))?'

// {sign, value, currency, local} as the rule's `amount` finds it, or null.
function readAmount(rule, n) {
  const spec = rule.amount
  if (spec.regex) {
    const g = (n.body.match(new RegExp(spec.regex)) || {}).groups
    return g ? { sign: '', value: number(g.amount), currency: g.currency, merchant: g.merchant } : null
  }
  const m = spec.start
    ? n.body.match(new RegExp(`^\\s*${AMOUNT}`))
    : n.body.match(new RegExp(`${escape(spec.after)}\\s*${AMOUNT}`))
  if (!m) return null
  return { sign: m[1], value: number(m[2]), currency: m[3], local: rule.local === 'brackets' && m[4] ? number(m[4]) : undefined }
}

function readMerchant(rule, n, read) {
  const spec = rule.merchant || {}
  if (read.merchant !== undefined) return read.merchant.trim()
  if (spec.title) return n.title.trim()
  if (spec.lineAfter) {
    const lines = n.body.split(/\r?\n/)
    const at = lines.findIndex((l) => l.trim().startsWith(spec.lineAfter))
    return (lines[at + 1] || '').trim()
  }
  if (spec.titleAfter) {
    for (const word of spec.titleAfter) {
      // (?:^|\s), not \b: JS word boundaries are ASCII only and never match before "за".
      const m = n.title.match(new RegExp(`(?:^|\\s)${word.split(' ').map(escape).join('\\s+')}\\s+(.+)$`))
      if (m) return m[1].trim()
    }
  }
  return ''
}

// What a matching rule reads from a notification: the parsed fields, or null (nothing to read).
function applyRule(rule, n) {
  if (rule.kind === 'ignore') return { kind: 'ignore' }
  const read = readAmount(rule, n)
  if (!read) return null
  const merchant = readMerchant(rule, n, read)
  const { value, currency } = read
  switch (rule.kind) {
    case 'money-in': {
      // A sender ending in a lone initial gets its dot back ("Пример П..: note" read "Пример П").
      const from = /\s\p{L}$/u.test(merchant) ? `${merchant}.` : merchant
      return PERSON.test(from)
        ? { amount: -value, currency, merchant: from, category: 'transfers', payback: true }
        : { amount: value, currency, kzt: value, merchant: from, kind: 'income' }
    }
    case 'own':
      return { amount: value, currency, kzt: value, merchant, kind: 'own',
        operation: read.sign === '+' ? 'Поступление со своего счета' : 'Перевод на свой счет' }
    case 'refund':
    case 'payment':
    case 'transfer': {
      const sign = rule.kind === 'refund' ? -1 : 1
      const hit = { amount: sign * value, currency, merchant }
      if (read.local !== undefined) hit.kzt = sign * read.local
      return rule.kind === 'transfer' ? { ...hit, category: 'transfers', transfer: true } : hit
    }
  }
  return null
}

// The rules files the apps write (rules-<device>-<id>.json), oldest first; the last line per rule
// id wins, every device's together:
//   {"time", "rule": {id, app, kind, …}}     an own rule, added or changed
//   {"time", "rule-off" | "rule-on": id}      a rule (own or built-in) switched
//   {"time", "rule-delete": id}               an own rule gone
//   {"time", "app-on" | "app-off": "Kaspi"}    a bank's built-in rules switched together (Settings
//                                             → Banks, onboarding); a bank with no line is on
// An own rule that cannot work (no app or kind, a money kind without an amount, a regex that does
// not compile) is left out rather than breaking every read.
const KINDS = ['payment', 'refund', 'transfer', 'money-in', 'own', 'ignore', 'dont-save']
const MONEY = ['payment', 'refund', 'transfer', 'money-in', 'own']
function usable(rule) {
  if (!rule || typeof rule !== 'object' || !rule.id || !rule.app || !KINDS.includes(rule.kind)) return false
  if (MONEY.includes(rule.kind) && !(rule.amount && (rule.amount.after || rule.amount.start || rule.amount.regex))) return false
  // Don't save throws a notification away before it is written, for good: never for every
  // notification of an app, only for ones a title or body condition names.
  if (rule.kind === 'dont-save' && !(rule.when && (rule.when.title || rule.when.body))) return false
  try {
    if (rule.amount && rule.amount.regex) new RegExp(rule.amount.regex)
  } catch (_) {
    return false
  }
  return true
}

function readRules(text) {
  const lines = []
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue
    try {
      const e = JSON.parse(line)
      if (e && typeof e === 'object') lines.push(e)
    } catch (_) {
      // a torn line mid-sync: the next read has it whole
    }
  }
  lines.sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0))
  const own = new Map() // id -> rule, in the order first added
  const off = new Set()
  const banksOff = new Set()
  for (const e of lines) {
    if (e['app-off']) banksOff.add(String(e['app-off']))
    else if (e['app-on']) banksOff.delete(String(e['app-on']))
    else if (e.rule && e.rule.id) own.set(e.rule.id, e.rule)
    else if (e['rule-delete']) own.delete(e['rule-delete'])
    else if (e['rule-off']) off.add(e['rule-off'])
    else if (e['rule-on']) off.delete(e['rule-on'])
  }
  const builtIn = new Set(BUILT_IN_RULES.map((r) => r.id))
  return { own: [...own.values()].filter((r) => !builtIn.has(r.id) && usable(r)), off, banksOff }
}

// The banks with built-in rules, by the name their notifications carry (what the automation's
// Notification trigger lists).
const BANKS = [
  { app: 'Kaspi', name: 'Kaspi.kz' },
  { app: 'Freedom', name: 'Freedom' },
  { app: 'Halyk', name: 'Halyk' }
]

// The group a rule belongs to: a bank with built-in rules when its app is that bank's ("Kaspi.kz"
// -> Kaspi), else its own app name (a bank the user taught: "Jusan").
const groupOf = (rule) => (BANKS.find((b) => String(rule.app).toLowerCase().includes(b.app.toLowerCase())) || { app: rule.app }).app

// Every group with its switch and how many rules it has: the banks with built-in rules, then every
// other app the user made rules for. A switch covers all of a group's rules, built-in and own.
function banks(rulesText) {
  const { own, banksOff } = readRules(rulesText)
  const ownOf = (app) => own.filter((r) => groupOf(r) === app).length
  const builtIn = BANKS.map((b) => ({ ...b, builtIn: true, on: !banksOff.has(b.app),
    rules: BUILT_IN_RULES.filter((r) => r.app === b.app).length + ownOf(b.app) }))
  const taught = [...new Set(own.map(groupOf))].filter((app) => !BANKS.some((b) => b.app === app))
    .map((app) => ({ app, name: app, builtIn: false, on: !banksOff.has(app), rules: ownOf(app) }))
  return [...builtIn, ...taught]
}

// A built-in rule in force: its own switch on, and its bank on. Don't save (security codes) works
// whatever the bank's switch: a code must never be saved.
const builtInOn = (r, off, banksOff) => !off.has(r.id) && (r.kind === 'dont-save' || !banksOff.has(r.app))

// The rules in force: own rules first (a user's rule beats a built-in one), then the built-ins,
// each unless switched off. An own Ignore or Don't save rule is `guarded`: it never takes a
// notification a built-in money rule matches, switched on or off (owner 2026-12-07: an Ignore made
// from a "Kaspi Gold" reaction must never take the Kaspi Gold purchases out of spending).
function activeRules(rulesText) {
  const { own, off, banksOff } = readRules(rulesText)
  const guard = (r) => (MONEY.includes(r.kind) ? r : { ...r, guarded: true })
  const ownOn = (r) => !off.has(r.id) && (r.kind === 'dont-save' || !banksOff.has(groupOf(r)))
  return [...own.filter(ownOn).map(guard), ...BUILT_IN_RULES.filter((r) => builtInOn(r, off, banksOff))]
}

const BUILT_IN_MONEY = BUILT_IN_RULES.filter((r) => MONEY.includes(r.kind))
const isMoneyNote = (n) => BUILT_IN_MONEY.some((r) => ruleMatches(r, n))

// Every rule, for the apps' rules screen: own first, each with whether it is on, and what it reads
// from its example.
function ruleList(rulesText) {
  const { own, off, banksOff } = readRules(rulesText)
  return [...own.map((r) => ({ ...r, builtIn: false })), ...BUILT_IN_RULES.map((r) => ({ ...r, builtIn: true }))]
    .map((r) => {
      const out = { ...r, enabled: !off.has(r.id) }
      if (banksOff.has(groupOf(r))) out.bankOff = true
      if (r.example) {
        try {
          const hit = applyRule(r, { app: r.app, title: String(r.example.title || ''), body: String(r.example.body || '') })
          if (hit) out.reads = { amount: hit.amount, currency: hit.currency, kzt: hit.kzt, merchant: hit.merchant, kind: hit.kind }
        } catch (_) {
          // an example the rule cannot read: shown without what it reads
        }
      }
      return out
    })
}

// Teaching a rule from one notification (the apps' "What is this?"). The amounts a notification
// holds, each with where it starts in the body, for the owner to pick one.
const CURRENCY = /^(₸|\$|€|₽|£|KZT|USD|EUR|RUB|GBP|тг|тенге)/i
function amountsIn(n) {
  const body = String(n.body || '')
  const out = []
  for (const m of body.matchAll(new RegExp(AMOUNT, 'g'))) {
    if (!CURRENCY.test(m[3])) continue
    out.push({ at: m.index, text: m[0].trim(), value: number(m[2]), currency: m[3].match(CURRENCY)[1] })
  }
  return out
}

// The words before the first digit, trimmed: what stays the same from one notification of a
// kind to the next (amounts, balances, card digits and order numbers change).
const stem = (text) => String(text || '').split(/\d/)[0].trim()

// A rule from one notification: `kind`, and for money which amount (`picks.amount`, its `at` from
// amountsIn) and where the merchant is (`picks.merchant`: 'title', or a body line number).
// Tests come from text before the amount (its line's start) and the title's stem; never digits,
// never the merchant itself. Null when nothing stable is left to recognise the notification by.
function suggestRule(n, kind, picks = {}) {
  const note = { app: String(n.app || ''), title: String(n.title || ''), body: String(n.body || '') }
  const rule = { id: picks.id || 'own-new', app: note.app, kind }
  const lines = note.body.split(/\r?\n/)
  const title = stem(note.title)
  if (!MONEY.includes(kind)) {
    // Not money: the title as it starts (ads keep their title), else the body's first line. Never
    // a title payments share ("Kaspi Gold"): the rule would cover every notification under it.
    const shared = BUILT_IN_MONEY.some((r) => r.example && stem(r.example.title) === title
      && note.app.toLowerCase().includes(r.app.toLowerCase()))
    if (title.length >= 3 && !shared) rule.when = { title: { starts: title } }
    else if (stem(lines[0]).length >= 3) rule.when = { body: { starts: stem(lines[0]) } }
    else return null
    return rule
  }
  const amount = amountsIn(note).find((a) => a.at === picks.amount) || amountsIn(note)[0]
  if (!amount) return null
  const lineStart = note.body.lastIndexOf('\n', amount.at - 1) + 1
  const before = note.body.slice(lineStart, amount.at).replace(/[-−+]\s*$/, '').trim()
  if (before) {
    rule.when = { body: { line: before } }
    rule.amount = { after: before }
  } else {
    rule.amount = { start: true }
    if (lineStart !== 0) return null // an amount alone on a later line: nothing to find it by
  }
  if (title.length >= 3) rule.when = { ...rule.when, title: { starts: title } }
  if (!rule.when) return null
  rule.local = 'brackets'
  const at = picks.merchant
  if (at === 'title') rule.merchant = { title: true }
  else if (Number.isInteger(at) && at > 0 && stem(lines[at - 1])) rule.merchant = { lineAfter: stem(lines[at - 1]) }
  else rule.merchant = { title: true }
  return rule
}

// What a rule would do to everything captured: the notifications it would read (with what it reads
// from each), and the spending before and after, in all and by month.
function previewRule(text, editsText, rulesText, rule) {
  const later = JSON.stringify({ time: '9999-12-31T00:00:00Z', rule })
  const withRule = String(rulesText || '') + '\n' + later
  const rules = activeRules(withRule)
  const taken = []
  for (const n of captured(text, rulesText)) {
    if (n.app === 'Manual' || isStatementRow(n) || !ruleMatches(rule, n)) continue
    if (ruleFor(n, rules) !== rules.find((r) => r.id === rule.id)) continue
    const p = parse(n, undefined, rules)
    taken.push({ id: n.id, time: n.time, title: n.title, body: n.body, amount: p.amount, kzt: p.kzt, merchant: p.merchant, kind: p.kind, error: p.error })
  }
  const counted = (list) => list.filter((p) => p.amount !== undefined && !p.kind && !p.hidden && !p.error)
  const byMonth = (list) => {
    const out = new Map()
    for (const p of counted(list)) {
      const month = String(p.time).slice(0, 7)
      const m = out.get(month) || { kzt: 0, count: 0 }
      m.kzt += p.kzt || 0
      m.count += 1
      out.set(month, m)
    }
    return out
  }
  const before = byMonth(reparseLines(text, editsText, undefined, rulesText))
  const after = byMonth(reparseLines(text, editsText, undefined, withRule))
  const months = [...new Set([...before.keys(), ...after.keys()])].sort().reverse()
    .map((month) => {
      const b = before.get(month) || { kzt: 0, count: 0 }
      const a = after.get(month) || { kzt: 0, count: 0 }
      return { month, kzt: Math.round((a.kzt - b.kzt) * 100) / 100, count: a.count - b.count }
    })
    .filter((m) => m.kzt !== 0 || m.count !== 0)
  return { taken: taken.slice(0, 50), count: taken.length, months }
}

// The rule that reads a notification: the first that matches, or none.
const ruleFor = (n, rules = BUILT_IN_RULES) => rules.find((r) => ruleMatches(r, n) && !(r.guarded && isMoneyNote(n)))

// Whether a captured notification may be written at all (Log Payment asks before writing).
function shouldSave(n, rulesText) {
  return allowed(n, activeRules(rulesText))
}

function allowed(n, rules) {
  const note = { app: String(n.app || ''), title: String(n.title || ''), body: String(n.body || '') }
  const rule = ruleFor(note, rules)
  return !rule || rule.kind !== 'dont-save'
}

// Lines no bank rule reads: typed entries and statement rows. Each parser returns the parsed
// fields, or null for a line it cannot read.
const PARSERS = [
  {
    // A payment typed in by hand (the apps' Add Expense, the Log Expense action; earlier the Log
    // Expense shortcut): cash, transfers, anything that sends no push. Title = what it was,
    // subtitle = the category picked, body = the amount in tenge ("1500", "1 500,5", "-1500" for a
    // correction). The picked category wins over the merchant's correction; "other" means none.
    match: (n) => n.app === 'Manual',
    parse(n) {
      const amount = number(n.body.replace(/[−–]/g, '-'))
      if (!n.body.trim() || !Number.isFinite(amount)) return null
      const picked = n.subtitle && n.subtitle !== 'other' ? String(n.subtitle) : ''
      return { amount, currency: '₸', merchant: n.title.trim(), ...(picked ? { category: picked } : {}) }
    },
  },
  {
    // A row of a Kaspi Gold statement (PDF, imported by the apps; parseStatement below), its text
    // as PDFKit gives it: "23.11.26 - 14 607,97 ₸ (- 28,74 EUR)\nПокупка LinkedIn P0000000000", or
    // "22.11.26 - 581,03 ₸ Покупка FACEIT\nКурсовая разница" (a foreign payment's final settlement).
    // Spending only (owner, 2026-11-25). Every row is listed; what is no spending carries `kind`
    // and is shown greyed, out of every total: "income" (salary, ATM cash-in, other banks) and
    // "own" (the Kaspi Deposit and own accounts, both ways). Money from a PERSON is a refund
    // (a payback for something paid together): negative spending in `transfers`.
    match: (n) => n.app === 'Kaspi statement',
    parse(n) {
      const lines = n.body.split('\n')
      const m = lines[0].match(/^\d\d\.\d\d\.\d\d ([-+]) ([\d\s]+,\d\d) ₸ ?(.*)$/)
      if (!m) return null
      const parts = [m[3], ...lines.slice(1)].map((l) => l.trim()).filter(Boolean)
      const fx = (parts[0] || '').match(/^\(([-+]) ([\d\s]+,\d\d) ([A-Z]{3})\)$/)
      if (fx) parts.shift()
      const rest = parts.join('\n')
      const found = kaspiOp(rest)
      if (!found) return null
      const op = found.op
      let details = rest.slice(found.word.length).replace(/\s+/g, ' ').trim()
      const settlement = SETTLEMENT.test(details)
      if (settlement) details = details.replace(SETTLEMENT, '')
      const spent = (m[1] === '-' ? 1 : -1) * number(m[2])
      const common = { dateOnly: true, operation: op, merchant: details }
      const money = fx
        ? { amount: (fx[1] === '-' ? 1 : -1) * number(fx[2]), currency: fx[3], kzt: spent }
        : { amount: spent, currency: '₸', kzt: spent }
      if (m[1] === '+' && op !== 'Покупка') {
        if (op === 'Пополнение' && PERSON.test(details)) return { ...common, ...money, category: 'transfers', payback: true }
        // shown as money in (positive), never counted
        const kind = op === 'Поступление со своего счета' ? 'own' : 'income'
        return { ...common, ...money, amount: -money.amount, kzt: -money.kzt, kind }
      }
      if (op === 'Перевод на свой счет') return { ...common, ...money, kind: 'own' }
      if (op === 'Перевод') return { ...common, ...money, category: 'transfers', transfer: true }
      if (op === 'Разное') return { ...common, ...money, category: 'fees' }
      if (op === 'Снятие') return { ...common, ...money, category: 'cash' }
      return { ...common, ...money, ...(settlement ? { settlement: true } : {}) }
    },
  },
  {
    // A row of a Freedom Deposit Card statement (parseFreedomStatement): "07.12.2026 -32,949.00 ₸
    // KZT Платеж" and its details, "ТОО "Arbuz Group (Арбуз Груп)" За оплату …". The operation is
    // printed in the statement's language; the details are the bank's own text, Russian in every
    // copy. A payment in another currency ("-6.60 $ USD Покупка IPR VCREP") carries no tenge: a
    // Freedom push folded into it lends its own, otherwise reparseLines works it out (freedomTenge).
    // Spending only, as for Kaspi: money from a person is a payback, own moves and income greyed.
    match: (n) => n.app === 'Freedom statement',
    parse(n) {
      const [head, details = ''] = n.body.split('\n')
      const m = head.match(/^\d\d\.\d\d\.\d{4} ([-+])([\d,]+\.\d\d) (\S+) ([A-Z]{3}) (.+)$/)
      const op = m && FREEDOM_OPS.get(m[5])
      if (!op) return null
      const value = Number(m[2].replace(/,/g, ''))
      const spent = (m[1] === '-' ? 1 : -1) * value
      const money = { amount: spent, currency: m[3], ...(m[4] === 'KZT' ? { kzt: spent } : {}) }
      const common = { dateOnly: true, operation: op, merchant: details }
      const gift = details.split('Безвозмездный перевод')
      const person = gift.length > 1 ? gift[0].replace(/\s+\.\s*$/, '').trim() : ''
      const named = person && person !== '.' ? person : ''
      const ownMove = /Перевод с карты на карту|Между своими счетами|Перевод валюты Freedom/.test(details)
      const asMoneyIn = (kind) => ({ ...common, ...money, amount: -money.amount, ...(money.kzt !== undefined ? { kzt: -money.kzt } : {}), kind })
      if (m[1] === '+') {
        if (ownMove) return asMoneyIn('own')
        if (named) return { ...common, ...money, merchant: named, category: 'transfers', payback: true }
        // "Пополнение. Возврат денег за заказ 0000000 Arbuz", "Возврат. Отмена покупки": a refund.
        if (/Возврат/.test(details) || op === 'Покупка' || op === 'Платеж') {
          const order = details.match(/за заказ\s+\d*\s*(.+)$/)
          return { ...common, ...money, merchant: order ? order[1].trim() : details }
        }
        // Deposit interest ("Пополнение. Выплата процентов по вкладу"), other money in.
        return asMoneyIn('income')
      }
      if (op === 'Перевод') {
        if (/Между своими счетами/.test(details)) return { ...common, ...money, kind: 'own' }
        return { ...common, ...money, merchant: named || details, category: 'transfers', transfer: true }
      }
      // "ТОО "Arbuz Group (Арбуз Груп)" За оплату …": the company, without its legal form.
      if (op === 'Платеж') {
        const company = details.split(/\s+За\s+/)[0].replace(/^(?:ТОО|ИП|АО)\s+/, '').replace(/["«»]/g, '').trim()
        return { ...common, ...money, merchant: company || details }
      }
      if (op === 'Снятие') return { ...common, ...money, category: 'cash' }
      if (op === 'Другое') return { ...common, ...money, category: 'fees' }
      // A loan or an overdraft paid back: the spending was the purchase.
      if (op === 'Платеж по кредиту' || op === 'Погашение' || op === 'Овердрафт') return { ...common, ...money, kind: 'own' }
      return { ...common, ...money }
    },
  },
]

// A statement's rows, by the app their lines carry, and the account they are of.
const STATEMENT_APPS = { 'Kaspi statement': 'kaspi-gold', 'Freedom statement': 'freedom-deposit' }
const isStatementRow = (n) => Object.hasOwn(STATEMENT_APPS, n.app)

// Local time with its offset, e.g. 2026-11-19T19:23:05+05:00
function localIso(d) {
  const p = (x) => String(x).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const a = Math.abs(off)
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `${off < 0 ? '-' : '+'}${p(Math.floor(a / 60))}:${p(a % 60)}`
  )
}

// n: what the automation sent ({app, title, subtitle, body}, any other field kept as is), plus
// time and old parsed fields when re-parsing. time is kept when present, stamped otherwise; old
// parsed fields are dropped and computed again.
function parse(n, now = new Date(), rules = BUILT_IN_RULES) {
  const received = { ...n }
  for (const k of ['time', 'amount', 'kzt', 'currency', 'merchant', 'category', 'error', 'id', 'hidden', 'edited',
    'kind', 'dateOnly', 'operation', 'transfer', 'settlement', 'aliases', 'merged', 'payback', 'ownKey', 'ownQuestion', 'recurring']) {
    delete received[k]
  }
  const note = {
    time: n.time || localIso(now),
    ...received,
    app: String(n.app || ''),
    title: String(n.title || ''),
    body: String(n.body || ''),
  }
  // Capturing every push matters more than parsing it: a parser that throws on a format nobody
  // has seen yet must not cost the line, so the push is kept with the error instead.
  try {
    const rule = note.app === 'Manual' || isStatementRow(note) ? undefined : ruleFor(note, rules)
    const parser = rule ? undefined : PARSERS.find((p) => p.match(note))
    const hit = rule ? applyRule(rule, note) : parser ? parser.parse(note) : null
    if (!hit) return note
    // The account its money moved on: the rule's, or a statement row's (its file's header kind).
    const account = rule ? rule.account : isStatementRow(note) ? note.account || STATEMENT_APPS[note.app] : undefined
    if (account && hit.amount !== undefined) hit.account = account
    // Money in, a move between own accounts: understood, listed greyed, never counted.
    if (hit.amount === undefined || hit.kind) return { ...note, ...hit }
    const kzt = hit.kzt ?? (hit.currency === '₸' ? hit.amount : undefined)
    return {
      ...note,
      ...hit,
      ...(kzt === undefined ? {} : { kzt }),
      // A parser's own category (a manual entry's pick, a statement's transfer); corrections add the rest.
      category: hit.category || '',
    }
  } catch (e) {
    return { ...note, error: String(e) }
  }
}

// The automation sometimes runs twice for one push: on 2026-11-23 a Freedom debit and its cashback
// each landed twice, a second apart, every field the same but `time` (the shortcut stamps it), the
// balance in the body included, while the bank app showed one payment. A real second payment
// changes the balance the body prints, so the same app, title, subtitle and body within a minute
// is the same push.
const SAME_PUSH_MS = 60000

// A push's id: a hash of what was received, so it never changes and corrections can point at it.
// FNV-1a, twice with different seeds, 16 hex digits.
function pushId(n) {
  // `seq` (a statement row's place in its day) only when present: older ids stay what they were.
  const fields = [n.time, n.app, n.title, n.body, ...(n.seq === undefined ? [] : [n.seq])]
  const text = fields.map((v) => String(v ?? '')).join('|')
  const fnv = (seed) => {
    let h = seed >>> 0
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0
    return h.toString(16).padStart(8, '0')
  }
  return fnv(2166136261) + fnv(0x811c9dc5 ^ 0x5bd1e995)
}

// Corrections the apps write (edits-<device>.json), oldest first; the last one wins per target.
//   {"time", "edit": "category", "id" | "merchant", "value"}   this payment / every payment of a merchant
//   {"time", "edit": "amount", "id", "value"}                  its tenge
//   {"time", "edit": "hide" | "unhide", "id"}
// A payment's own category beats its merchant's. A merchant correction covers every merchant that
// starts with it, up to a word's end ("GLOVO" covers "GLOVO GLOVO ALSQ11URK", an order code each
// time; "SMALL" not "SMALLWORLD"); the longest that fits wins, so "WOLT.COM" beats "WOLT".
function readEdits(text) {
  const edits = { category: new Map(), merchant: new Map(), amount: new Map(), hidden: new Map(), seen: new Map(), deleted: new Map(), own: new Set(), notOwn: new Set(), subscription: new Map(),
    styles: new Map(STARTER_CATEGORIES.map((c) => [c.name, { ...c }])), order: null, base: 'KZT' }
  const lines = []
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue
    try {
      const e = JSON.parse(line)
      if (e && typeof e === 'object' && e.edit) lines.push(e)
    } catch (_) {
      // a torn line mid-sync: the next read has it whole
    }
  }
  // By the moment, not the text: the two apps may write times in different offsets.
  lines.sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0))
  for (const e of lines) {
    if (e.edit === 'category' && e.id) edits.category.set(e.id, String(e.value ?? ''))
    // A merchant rule with "value": null is taken away (the Categories screen).
    else if (e.edit === 'category' && e.merchant && e.value === null) edits.merchant.delete(String(e.merchant).toUpperCase())
    else if (e.edit === 'category' && e.merchant) edits.merchant.set(String(e.merchant).toUpperCase(), String(e.value ?? ''))
    // The category list itself, in the same time order, so a rename or delete changes only the
    // corrections made before it (a category made again later under the old name is a new one):
    //   {"edit": "category-style", "name", "symbol", "color"}: made, or given a look
    //   {"edit": "category-rename", "name": A, "value": B}: A becomes B; into an existing B, a merge
    //   {"edit": "category-delete", "name"}: gone; its payments fall back to their merchant's rule,
    //     or none
    //   {"edit": "category-order", "value": [names]}: the pickers' and the screen's order
    else if (e.edit === 'category-style' && e.name) {
      const name = String(e.name)
      edits.styles.set(name, { ...edits.styles.get(name), name, ...(e.symbol ? { symbol: String(e.symbol) } : {}), ...(e.color ? { color: String(e.color) } : {}) })
    } else if (e.edit === 'category-rename' && e.name && e.value && e.name !== e.value) {
      const from = String(e.name)
      const to = String(e.value)
      for (const map of [edits.category, edits.merchant]) for (const [k, v] of map) if (v === from) map.set(k, to)
      const style = edits.styles.get(from)
      edits.styles.delete(from)
      if (style || edits.styles.has(to)) edits.styles.set(to, { ...style, ...edits.styles.get(to), name: to })
      if (edits.order) edits.order = edits.order.map((n) => (n === from ? to : n))
    } else if (e.edit === 'category-delete' && e.name) {
      const name = String(e.name)
      edits.category.forEach((v, k) => v === name && edits.category.delete(k))
      edits.merchant.forEach((v, k) => v === name && edits.merchant.delete(k))
      edits.styles.delete(name)
    } else if (e.edit === 'category-order' && Array.isArray(e.value)) edits.order = e.value.map(String)
    // {"edit": "base-currency", "value": "USD"}: what the apps show totals in. parse.js keeps
    // every amount in tenge (`kzt`); the apps convert.
    else if (e.edit === 'base-currency' && /^[A-Z]{3}$/.test(String(e.value))) edits.base = String(e.value)
    else if (e.edit === 'amount' && e.id && Number.isFinite(Number(e.value))) edits.amount.set(e.id, Number(e.value))
    else if ((e.edit === 'hide' || e.edit === 'unhide') && e.id) edits.hidden.set(e.id, e.edit === 'hide')
    // {"edit": "seen", "id"}: a notification no rule reads (an ad), looked at, nothing to do.
    // Unlike hide it never touches money: a rule made later still reads it and counts it.
    else if ((e.edit === 'seen' || e.edit === 'unseen') && e.id) edits.seen.set(e.id, e.edit === 'seen')
    // {"edit": "delete" | "undelete", "id"}: gone from every list and total on every device; the
    // writer of the line's file purges it from the file once the undo time is over (`purge`).
    else if ((e.edit === 'delete' || e.edit === 'undelete') && e.id) {
      edits.deleted.set(e.id, e.edit === 'delete' ? Date.parse(e.time) || 0 : undefined)
    }
    // {"edit": "own", "value": "*0000"}: a transfer whose details hold this is to the owner's own
    // card or account, so no spending. "not-own" takes it back, and is the answer "not mine" to the
    // apps' question: either answer ends the question.
    // {"edit": "subscription", "merchant": "YANDEX.PLUS", "value": "yes" | "no"}: the owner's word
    // on whether a merchant's charges are a subscription, over what subscriptions() would guess.
    else if (e.edit === 'subscription' && e.merchant) edits.subscription.set(String(e.merchant), e.value === 'yes')
    else if ((e.edit === 'own' || e.edit === 'not-own') && e.value) {
      const mine = e.edit === 'own'
      edits[mine ? 'own' : 'notOwn'].add(String(e.value))
      edits[mine ? 'notOwn' : 'own'].delete(String(e.value))
    }
  }
  return edits
}

// What an own-account answer is about: the card's end a transfer names ("На карту Halyk
// Bank*0001" -> "*0001"). Only a card can be told apart: "На карту другого банка Super App P2P" or
// "На Kaspi Gold" may be anyone's, so they stay spending and are never asked (owner, 2026-12-03).
function ownKey(details) {
  return (String(details || '').match(/\*\d{4}/) || [])[0]
}

// A transfer that may be to the owner's own card: to a card, not to a person (owner, 2026-12-03:
// ask, and count it as spending until answered).
const ASK_OWN = /^(?:На карту|To card|Картаға) /

function applyEdits(p, edits) {
  // A row merged from a push or a manual entry answers to their ids too: a correction made on the
  // push before the statement came keeps working.
  const ids = [p.id, ...(p.aliases || [])]
  const latest = (map) => ids.map((id) => map.get(id)).find((v) => v !== undefined)
  // A transfer to an own card: listed, greyed, no spending. One to a card nobody answered for yet
  // carries the question (`ownQuestion`) and counts meanwhile.
  const key = p.transfer && ownKey(p.merchant)
  if (key) {
    p.ownKey = key
    if (edits.own.has(key)) p.kind = 'own'
    else if (ASK_OWN.test(p.merchant || '') && !edits.notOwn.has(key)) p.ownQuestion = true
  }
  const changed = []
  // What subscriptions() groups a payment's charges by, and what a "subscription" edit names.
  if (p.amount !== undefined && !p.kind && !p.transfer) p.recurring = recurringKey(p.merchant)
  if (p.amount !== undefined) {
    const own = latest(edits.category)
    // The name as printed or as it recurs ("MBE KZ" for 'TOO "MBE KZ"'): what the apps write.
    const names = [String(p.merchant || '').toUpperCase(), p.recurring || recurringKey(p.merchant)].filter(Boolean)
    // Whole words only: "WOLT" covers "WOLT.COM", "SMALL" never "SMALLWORLD SHOP".
    const word = /[\p{L}\p{N}]/u
    const fits = [...edits.merchant.keys()].filter((k) => names.some((name) => name.startsWith(k)
      && !(word.test(k[k.length - 1] || '') && word.test(name[k.length] || ''))))
    const merchant = fits.length ? edits.merchant.get(fits.sort((a, b) => b.length - a.length)[0]) : undefined
    const picked = own ?? merchant
    if (picked !== undefined && picked !== p.category) {
      p.category = picked === 'other' ? '' : picked
      changed.push('category')
    }
    const amount = latest(edits.amount)
    if (amount !== undefined) {
      p.kzt = amount
      changed.push('amount')
    }
  }
  if (latest(edits.hidden)) p.hidden = true
  if (p.amount === undefined && !p.kind && latest(edits.seen)) p.seen = true
  if (changed.length) p.edited = changed
  return p
}

// A merchant as its charges recur: upper case, no quotes, no invoice code (a last word of 6 or more
// letters and digits with a digit in it: "LinkedIn P0000000000", "Spotify P46E56FF4F" since
// 2026-09, "STEAMGAMES.COM 4259522985"), no legal form ("Spotify AB" and "SPOTIFY", "ИП GOOD" and
// "IP GOOD" are one merchant), one space.
function recurringKey(merchant) {
  return String(merchant || '').toUpperCase().replace(/["«»]/g, ' ')
    .replace(/[\s*]+(?=[A-Z0-9]*\d)[A-Z0-9]{6,}(?:[\s,].*)?$/, '')
    .replace(/^(?:ТОО|TOO|ИП|IP)\s+/, '').replace(/[\s,]+(?:AB|LLC|INC\.?|LTD\.?|LIMITED|B\.V\.?|GMBH)$/, '')
    .replace(/\s+/g, ' ').trim()
}

// Subscriptions (owner, 2026-12-06): merchants charged on a regular interval (monthly, every two
// months, yearly), from the payments reparseLines gave (corrections applied). Charges under a
// tenth of the merchant's usual one are left out (a 69 ₸ fee beside 10 000 ₸ internet), and
// charges under 10 days apart are one bill (a retry, a split: the larger kept). A merchant counts
// when its last bills (up to 7) are at least 3, two thirds of their gaps within 20% of the usual
// gap (25 days or more), and the price steady: the bills at the latest price (within 3%) are 3 or
// more, or the ones before them were within 10% of each other (`previous`: the price changed).
// Neither steady nor wild but always on time over 4 bills: priced by use (AWS), `varies`. Foreign
// charges are compared in their own currency, so the exchange rate is no price change. The owner's
// "subscription" edits win both ways. Each: the latest price, the next charge expected (the last
// + the usual gap), `stopped` when that is over a week past; stopped over a year ago: left out.
const DAY = 86400000
function subscriptions(list, editsText, now = new Date()) {
  const edits = readEdits(editsText)
  const groups = new Map()
  for (const p of list) {
    if (!p.recurring || p.hidden || p.settlement || p.category === 'cash' || !(p.kzt > 0)) continue
    if (!groups.has(p.recurring)) groups.set(p.recurring, [])
    groups.get(p.recurring).push(p)
  }
  const at = (p) => Date.parse(p.time) || 0
  const price = (p) => (p.currency && p.currency !== '₸' ? p.amount : p.kzt)
  const close = (a, b, share) => Math.abs(a - b) <= share * Math.max(Math.abs(a), Math.abs(b))
  const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const today = localIso(now).slice(0, 10)
  const out = []
  for (const [key, charges] of groups) {
    const said = edits.subscription.get(key)
    if (said === false) continue
    const usual = median(charges.map((c) => c.kzt))
    const bills = []
    for (const c of charges.filter((c) => c.kzt >= usual / 10).sort((a, b) => at(a) - at(b))) {
      const prev = bills[bills.length - 1]
      if (prev && at(c) - at(prev) < 10 * DAY) {
        if (c.kzt >= prev.kzt) bills[bills.length - 1] = c
      } else bills.push(c)
    }
    if (!bills.length) continue
    const recent = bills.slice(-7)
    const gaps = recent.slice(1).map((c, i) => (at(c) - at(recent[i])) / DAY)
    const gap = gaps.length ? median(gaps) : 30
    const onTime = gaps.filter((g) => close(g, gap, 0.2))
    const regular = recent.length >= 3 && gap >= 25 && onTime.length >= Math.ceil((gaps.length * 2) / 3)
    const last = recent[recent.length - 1]
    let run = 0
    while (run < recent.length && close(price(recent[recent.length - 1 - run]), price(last), 0.03)) run++
    const before = recent.slice(0, recent.length - run).slice(-3).map(price)
    const steady = run >= 3 || (before.length >= 2 && before.every((v) => close(v, median(before), 0.1)))
    const usage = recent.length >= 4 && onTime.length === gaps.length
    if (!said && !(regular && (steady || usage))) continue
    // A monthly, quarterly or yearly bill comes on the same day of the month (10.11 -> 10.12).
    const months = [1, 2, 3, 6, 12].find((m) => close(gap, m * 30.44, 0.15))
    const next = months ? shiftMonth(dayOf(last), months) : shiftDay(dayOf(last), Math.round(gap))
    if (shiftDay(dayOf(last), 365) < today) continue
    const previous = run < recent.length && run <= 3 && steady ? recent[recent.length - 1 - run] : undefined
    out.push({
      key,
      merchant: last.merchant,
      category: last.category,
      kzt: last.kzt,
      amount: last.amount,
      currency: last.currency,
      ...(previous ? { previous: previous.kzt } : {}),
      ...(!steady && recent.length >= 3 ? { varies: true } : {}),
      bills: bills.length,
      last: last.time,
      next,
      interval: Math.round(gap),
      ...(shiftDay(next, 7) < today ? { stopped: true } : {}),
      ...(said ? { confirmed: true } : {}),
    })
  }
  // Coming next first, the stopped ones last.
  return out.sort((a, b) => Number(Boolean(a.stopped)) - Number(Boolean(b.stopped)) || a.next.localeCompare(b.next))
}

// Every category: the made ones (starters included, unless renamed or deleted), the ones
// corrections gave, in the owner's order (the rest after, by name), then "other". Each with its
// symbol and colour when it has them, and the merchant rules that give it. The apps' pickers and
// the Categories screen.
function categories(editsText) {
  const edits = readEdits(editsText)
  const names = [...new Set([...edits.styles.keys(), ...[...edits.category.values(), ...edits.merchant.values()].sort()])]
    .filter((c) => c && c !== 'other')
  const order = edits.order || []
  const at = (n) => (order.includes(n) ? order.indexOf(n) : order.length)
  const sorted = names.map((n, i) => [n, i]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(([n]) => n)
  const merchants = (name) => [...edits.merchant].filter(([, v]) => v === name).map(([k]) => k).sort()
  return [...sorted, 'other'].map((name) => {
    const style = edits.styles.get(name) || {}
    const out = { name }
    if (style.symbol) out.symbol = style.symbol
    if (style.color) out.color = style.color
    const rules = merchants(name)
    if (rules.length) out.merchants = rules
    return out
  })
}

// The currency the apps show totals in: the last base-currency correction, else tenge.
function baseCurrency(editsText) {
  return readEdits(editsText).base
}

// Every data file's text joined (JSON Lines) -> parsed pushes, oldest first: probes and repeated
// pushes dropped, everything else kept, payments or not, each with its `id` and the corrections
// from `editsText` applied. Used by reparse.mjs and by the Expenses apps (run in JavaScriptCore),
// so all count the same. A line that is not JSON (iCloud mid-sync, a torn append) is kept as a
// push titled "unreadable line" rather than dropped or fatal.
// Every line of the data files read: pushes and statement rows (`lines`), statement headers, and
// lines that are no JSON. Probe lines (a hand run asking the write permission) are no push.
function readLines(text, rules = BUILT_IN_RULES) {
  const lines = []
  const unreadable = []
  const statements = []
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue
    let n
    try {
      n = JSON.parse(line)
    } catch (e) {
      unreadable.push({ time: '', app: '', title: 'unreadable line', body: line, error: String(e), id: pushId({ body: line }) })
      continue
    }
    // A hand run of a shortcut appends one probe line (it asks the write permission once); it is
    // no payment.
    if (!n || typeof n !== 'object' || n.probe) continue
    // A security code saved before its Don't save rule existed: read by no one (the purge that
    // removes it from the file is to come).
    if (n.app && !allowed(n, rules)) continue
    // A statement file's first line: the days it covers, not a push.
    if (n.statement && !n.app) {
      statements.push(n)
      continue
    }
    lines.push(n)
  }
  return { lines, unreadable, statements }
}

// `deletedOut`, when given, receives what a delete correction took out (Recently Deleted).
// `rates`: monthly rates against the tenge ({"2026-03": {"usd": 0.00195, …}}, the apps' cache of
// the currency API), for Freedom statement payments in another currency (freedomTenge).
function reparseLines(text, editsText, report, rulesText, deletedOut, rates) {
  const edits = readEdits(editsText)
  const rules = activeRules(rulesText)
  // Every line first, then in time order: the files are read one after another (Mac-2026.json
  // sorts before archive-2026.json), and the duplicate rule below must meet each push after the
  // earlier ones, or an older line looks like a repeat of a newer one and is dropped (seen
  // 2026-11-25: a manual "Testing 200" from 15:25 vanished behind the same entry from 16:05).
  const { lines, unreadable, statements } = readLines(text, rules)
  const sameRows = new Map()
  const rows = ownRows(lines, statements, report, sameRows)
  const at = (n) => Date.parse(n.time) || 0
  rows.sort((a, b) => at(a) - at(b))
  const seen = new Map() // push without time -> when it was last seen, in ms
  // The same line twice (time included) is one push, wherever it sits: a file and its archive
  // copy, read side by side while the old layout is being moved.
  const ids = new Set()
  const out = []
  for (const n of rows) {
    const id = pushId(n)
    if (ids.has(id)) continue
    ids.add(id)
    // Only a bank push can arrive twice (the automation ran twice for one notification). A manual
    // entry is typed on purpose: two identical ones a minute apart are two payments (owner,
    // 2026-11-25: skip only the notification's real duplicate).
    // Not statement rows either: the bank's own list, every row a payment (two identical coffees on
    // one day carry the same noon time); overlapping statements meet through the ids instead.
    if (n.app !== 'Manual' && !isStatementRow(n)) {
      const key = JSON.stringify([n.app, n.title, n.subtitle, n.body])
      const before = seen.get(key)
      seen.set(key, at(n))
      if (before !== undefined && at(n) - before < SAME_PUSH_MS) continue
    }
    const p = parse(n, undefined, rules)
    p.id = id
    if (sameRows.has(n)) p.aliases = sameRows.get(n)
    out.push(p)
  }
  foreignInTenge(out)
  const folded = mergeStatements(out, statements, report)
  freedomTenge(folded, statements, lines, rates)
  const merged = folded.map((p) => applyEdits(p, edits))
  const deletedAt = (p) => [p.id, ...(p.aliases || [])].map((id) => edits.deleted.get(id)).find((t) => t !== undefined)
  const kept = []
  for (const p of merged) {
    const at = deletedAt(p)
    if (at === undefined) kept.push(p)
    else deletedOut?.push({ ...p, deletedAt: new Date(at).toISOString() })
  }
  return [...kept, ...unreadable]
}

// One data file of this install without the lines it may drop for good: a deleted line once the
// undo time (`keepMs`) is over, and a line a BUILT-IN Don't save rule covers (a security code
// captured before its rule). An own Don't save rule never purges: a mistaken one must not erase
// history. Every other line stays byte for byte, torn and unreadable ones too.
// -> {text, removed}; `removed` 0 means: leave the file alone.
function purge(fileText, editsText, nowMs, keepMs) {
  const edits = readEdits(editsText)
  const codes = BUILT_IN_RULES.filter((r) => r.kind === 'dont-save')
  const kept = []
  let removed = 0
  for (const line of String(fileText || '').split('\n')) {
    if (!line.trim()) continue
    let n
    try {
      n = JSON.parse(line)
    } catch (_) {
      kept.push(line)
      continue
    }
    if (n && typeof n === 'object' && n.app) {
      const at = edits.deleted.get(pushId(n))
      const code = !allowed({ app: String(n.app), title: String(n.title || ''), body: String(n.body || '') }, codes)
      if (code || (at !== undefined && at <= nowMs - keepMs)) {
        removed += 1
        continue
      }
    }
    kept.push(line)
  }
  return { text: kept.length ? kept.join('\n') + '\n' : '', removed }
}

// The account a statement (its header's kind: "kaspi-gold") and its rows are of.
const statementAccount = (s) => s.statement || 'kaspi-gold'
const rowAccount = (n) => n.account || STATEMENT_APPS[n.app]

// Whether statement `s` lists `day` whole: from <= day < to, and `to` itself only when the
// statement was issued later (the issue day is partial and never written).
function covers(s, day) {
  return s.from <= day && (day < s.to || Boolean(s.issued && day === s.to && s.issued > s.to))
}

// Every day takes its rows from ONE statement: the latest issued that covers it. Two statements
// overlap (03.11–02.12 after 25.11.25–24.11.26), and the bank may have changed a row between them
// (a held amount settled differently): matching rows by id alone would then count both versions.
// Every push as it was captured (bank pushes and typed entries, the same line once; no statement
// rows), parsed and with the id reparseLines gives it, newest first: what the apps' Raw list
// shows, each marked by whether reparseLines used it (a payment, a greyed row, folded into a
// statement row through its `aliases`) or not (no parser for it, a repeat, not in the statement).
function captured(text, rulesText, editsText) {
  const rules = activeRules(rulesText)
  const deleted = readEdits(editsText).deleted
  const { lines, unreadable } = readLines(text, rules)
  const out = new Map()
  for (const n of lines) {
    if (isStatementRow(n)) continue
    const id = pushId(n)
    if (deleted.get(id) !== undefined) continue
    if (!out.has(id)) out.set(id, { ...parse(n, undefined, rules), id })
  }
  const at = (p) => Date.parse(p.time) || 0
  return [...[...out.values()].sort((a, b) => at(b) - at(a)), ...unreadable]
}

// The rows the later statement replaced and does not list the same are reported, never silent.
// What tells one statement's rows from another's: its period, and its language when not Russian.
const statementName = (s) => `${s.from}_${s.to}${s.language ? `-${s.language}` : ''}`
// A statement row's payment, in any language: account, day, place in the day, signed amount.
const rowKey = (n) => {
  // "07.12.26 - 1 845,00 ₸" (Kaspi), "07.12.2026 -32,949.00 ₸" (Freedom)
  const m = String(n.body).match(/^\S+ ([-+]) ?([\d\s,.]+?) (\S+)/)
  return `${rowAccount(n)}|${n.date}|${n.seq}|${m ? m[1] + m[2].replace(/\s/g, '') + m[3] : n.body}`
}
function ownRows(lines, statements, report, sameRows = new Map()) {
  if (!statements.length) return lines
  const name = statementName
  const owners = new Map()
  // Per account: a Gold statement never owns a day of another card's statement.
  const owner = (day, account) => {
    const key = `${account}|${day}`
    if (!owners.has(key)) {
      // The latest issued; issued the same day, the Russian copy before the Kazakh and English.
      const rank = (s) => `${s.issued || s.to}|${s.to}|${['en', 'kz', undefined].indexOf(s.language)}`
      const newest = statements.filter((s) => statementAccount(s) === account && covers(s, day))
        .sort((a, b) => rank(b).localeCompare(rank(a)))[0]
      owners.set(key, newest && name(newest))
    }
    return owners.get(key)
  }
  const mine = (n) => {
    if (!isStatementRow(n) || !n.statement) return true
    const own = owner(n.date, rowAccount(n))
    return !own || own === n.statement
  }
  const kept = lines.filter(mine)
  const listed = new Set(kept.filter(isStatementRow).map((n) => `${n.date}|${n.seq}|${n.body}`))
  // The same payment in another statement (another language, or the same rows issued again): the
  // same account, day, place in the day and amount. The row shown answers to its id as well, so
  // a correction made on either copy follows the payment.
  const same = new Map()
  for (const n of kept) if (isStatementRow(n) && n.statement) same.set(rowKey(n), n)
  for (const n of lines) {
    if (mine(n)) continue
    const shown = same.get(rowKey(n))
    if (shown) {
      const id = pushId(n)
      if (id !== pushId(shown)) sameRows.set(shown, [...(sameRows.get(shown) || []), id])
      continue
    }
    if (!listed.has(`${n.date}|${n.seq}|${n.body}`)) {
      report?.push({ event: 'statement row replaced by a later statement', time: n.time, app: n.app, merchant: n.body.replace(/\n/g, ' '), kzt: undefined })
    }
  }
  return kept
}

// A Freedom payment in another currency prints no tenge ("Покупка Aws emea", "-125,74 $", seen
// 2026-12-02), but every Freedom push prints the balance after it ("Доступно 1 000,00 ₸"): the
// balance before (the previous Freedom push, within a day) minus the one after is what it cost.
// An operation that sent no push (deposit interest) would spoil the difference, so it is trusted
// only within 3% of the rate the bank gave for that currency within a week (Kaspi prints
// "9,90 $ (4 554,59 ₸)"); otherwise the amount is converted at that rate. Owner, 2026-11-25:
// approximate is fine, the rate of that day or week. Neither known: no tenge, as before.
const DAY_MS = 86400000
function foreignInTenge(list) {
  const balance = (p) => {
    const m = p.body.match(/Доступно:?\s*([\d\s]+(?:,\d+)?)\s*(?:₸|KZT)/)
    return m ? number(m[1]) : undefined
  }
  const at = (p) => Date.parse(p.time) || 0
  const rates = list.filter((p) => p.currency && p.currency !== '₸' && p.amount && p.kzt)
  const rate = (p) => rates.filter((r) => r.currency === p.currency && Math.abs(at(r) - at(p)) <= 7 * DAY_MS)
    .sort((a, b) => Math.abs(at(a) - at(p)) - Math.abs(at(b) - at(p)))
    .map((r) => Math.abs(r.kzt / r.amount))[0]
  let before
  for (const p of list) {
    if (p.app !== 'Freedom') continue
    const after = balance(p)
    if (p.amount && p.currency && p.currency !== '₸' && p.kzt === undefined) {
      const known = rate(p)
      const spent = before && after !== undefined && at(p) - at(before.push) <= DAY_MS ? Math.round((before.value - after) * 100) / 100 : undefined
      if (known && spent !== undefined && Math.sign(spent) === Math.sign(p.amount) && Math.abs(Math.abs(spent / p.amount) - known) <= 0.03 * known) p.kzt = spent
      else if (known) p.kzt = Math.round(p.amount * known * 100) / 100
    }
    if (after !== undefined) before = { push: p, value: after }
  }
}

// A Freedom statement row in another currency has no tenge (owner, 2026-12-08: the push's, else
// the month's rate, scaled). The statement says what all of them cost in tenge per operation
// (`foreign`): the rows a Freedom push lent its tenge keep it, the rest share what is left, each
// by its amount at its month's rate (the nearest month's; by the amount alone with no rates), so
// the statement's rows add up to the bank's figure to the tiyn. When another statement shows some
// of those days, the share is unknown: the rows left take the rate alone.
const CURRENCY_CODES = { '$': 'usd', '€': 'eur', '₽': 'rub', '¥': 'cny', '₺': 'try', '£': 'gbp' }
function freedomTenge(list, statements, lines, ratesInput) {
  const rates = typeof ratesInput === 'string' ? JSON.parse(ratesInput || '{}') : ratesInput || {}
  const months = Object.keys(rates).sort()
  const monthIndex = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))
  const inTenge = (p) => {
    const month = String(p.time).slice(0, 7)
    const nearest = rates[month] ? month : months.slice().sort((a, b) => Math.abs(monthIndex(a) - monthIndex(month)) - Math.abs(monthIndex(b) - monthIndex(month)))[0]
    const rate = nearest && rates[nearest][CURRENCY_CODES[p.currency] || String(p.currency).toLowerCase()]
    return rate > 0 ? p.amount / rate : undefined
  }
  const round = (x) => Math.round(x * 100) / 100
  for (const s of statements) {
    if (!s.foreign) continue
    const name = statementName(s)
    for (const [op, spent] of Object.entries(s.foreign)) {
      const foreignRow = (p) => p.app === 'Freedom statement' && p.statement === name && p.operation === op && p.currency !== '₸'
      const rows = list.filter((p) => foreignRow(p) && p.amount !== undefined)
      const open = rows.filter((p) => p.kzt === undefined)
      if (!open.length) continue
      const listed = new Set(lines.filter((n) => n.app === 'Freedom statement' && n.statement === name).map((n) => parse(n)).filter(foreignRow).map(pushId))
      const estimates = open.map(inTenge)
      if (rows.length !== listed.size) {
        open.forEach((p, i) => { if (estimates[i] !== undefined) p.kzt = round(estimates[i]) })
        continue
      }
      const rest = spent - rows.filter((p) => p.kzt !== undefined).reduce((sum, p) => sum + p.kzt, 0)
      const weights = estimates.every((e) => e !== undefined) ? estimates : open.map((p) => p.amount)
      const total = weights.reduce((a, b) => a + b, 0)
      if (!total) continue
      let given = 0
      open.forEach((p, i) => {
        p.kzt = i === open.length - 1 ? round(rest - given) : round(rest * weights[i] / total)
        given += p.kzt
      })
    }
  }
}

// "2026-11-23" moved by `d` days.
function shiftDay(day, d) {
  const t = new Date(`${day}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + d)
  return t.toISOString().slice(0, 10)
}

// "2026-01-31" moved by `m` months, the day kept or the month's last ("2026-02-28").
function shiftMonth(day, m) {
  const [y, mo, d] = day.split('-').map(Number)
  const first = new Date(Date.UTC(y, mo - 1 + m, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(d, last))
  return first.toISOString().slice(0, 10)
}

// The local day of a line ("2026-11-23"): what statements and pushes are matched by.
function dayOf(p) {
  return String(p.time || '').slice(0, 10)
}

const sameMerchant = (a, b) => {
  const x = String(a || '').toUpperCase().trim()
  const y = String(b || '').toUpperCase().trim()
  return Boolean(x && y) && (x.startsWith(y) || y.startsWith(x))
}

// Statements win (owner, 2026-11-25) for every day one covers (from <= day < to; `to` itself only
// when the statement was issued later, i.e. the day is whole): the bank's list is complete there.
// A Kaspi Gold push of such a day is folded into its statement row (same tenge, the same or a cut
// merchant first): the row takes the push's exact time and keeps its id as an alias, so
// corrections made on the push still apply; a push with no row is dropped. A manual entry with
// the same tenge on that day is folded into a statement TRANSFER the same way (never a cash entry,
// never into a card purchase: those are two payments), its category kept when the row has none;
// an unmatched manual entry stays (cash, another bank). Days no statement covers are left as they are.
function mergeStatements(list, statements, report) {
  if (!statements.length) return list
  const note = (event, p, row) => report?.push({ event, time: p.time, app: p.app, merchant: p.merchant, kzt: p.kzt, row: row?.merchant })
  // A day is covered for one account: a push folds only into its own account's statement rows.
  const covered = (day, account) => statements.some((s) => statementAccount(s) === account && covers(s, day))
  const coveredAny = (day) => statements.some((s) => covers(s, day))
  const rows = new Map() // account|day -> statement payment rows
  const byDay = new Map() // day -> every account's rows (typed entries fold into any)
  for (const p of list) {
    if (isStatementRow(p) && p.amount !== undefined) {
      const day = dayOf(p)
      const key = `${p.account}|${day}`
      if (!rows.has(key)) rows.set(key, [])
      rows.get(key).push(p)
      if (!byDay.has(day)) byDay.set(day, [])
      byDay.get(day).push(p)
    }
  }
  const rowsOf = (p, day) => rows.get(`${p.account}|${day}`) || []
  const used = new Set()
  const fold = (row, other, { time }) => {
    used.add(row)
    row.aliases = [...(row.aliases || []), other.id]
    row.merged = [...(row.merged || []), other.app]
    if (time) {
      row.time = other.time
      row.dateOnly = false
    }
    // A Freedom payment in another currency: the statement gives no tenge, the push may.
    if (row.kzt === undefined && other.kzt !== undefined) row.kzt = other.kzt
  }
  // A push of an account some statement lists (a rule gave it `account`).
  const accountPush = (p) => !isStatementRow(p) && Boolean(p.account) && p.amount !== undefined
  // Pushes find their rows first, all of them on their own day, then the rest on the day before or
  // after with the same name (a push stamped 00:01 for a payment the bank dates the day before; at
  // a statement's edge that neighbour may be the only covered day).
  const near = (p) => [-1, 0, 1].some((d) => covered(shiftDay(dayOf(p), d), p.account))
  const pushes = list.filter((p) => accountPush(p) && near(p))
  const matched = new Map() // push -> [row, how]
  const take = (p, candidates, how, needName) => {
    // The same tenge; a row without tenge (Freedom, another currency): the same amount and currency.
    const same = (r) => r.kzt !== undefined ? r.kzt === p.kzt : r.amount === p.amount && r.currency === p.currency
    const free = candidates.filter((r) => !used.has(r) && same(r))
    const row = free.find((r) => sameMerchant(r.merchant, p.merchant)) || (needName ? undefined : free[0])
    if (!row) return
    used.add(row)
    matched.set(p, [row, how])
  }
  for (const p of pushes) take(p, rowsOf(p, dayOf(p)), 'push folded', false)
  for (const p of pushes.filter((q) => !matched.has(q))) {
    // Freedom names a payment differently in a push and in its statement ("Arbuz.kz", "Arbuz Group
    // (Арбуз Груп)"): there the amount alone decides.
    take(p, [-1, 1].flatMap((d) => rowsOf(p, shiftDay(dayOf(p), d))), 'push folded (next to its day)', p.account === 'kaspi-gold')
  }
  const out = []
  for (const p of list) {
    const day = dayOf(p)
    if (matched.has(p)) {
      const [row, how] = matched.get(p)
      fold(row, p, { time: true })
      note(how, p, row)
      continue
    }
    if (accountPush(p) && covered(day, p.account)) {
      // Statement wins: a push the bank did not list is no payment of that card. Only inside a
      // statement, though: on its first or last day the payment may sit on the day outside it
      // (posted after the issue), so the push stays until a statement covers that day too.
      if (covered(shiftDay(day, -1), p.account) && covered(shiftDay(day, 1), p.account)) {
        note('push dropped (not in the statement)', p)
        continue
      }
      note('push kept (no row; at the edge of a statement)', p)
      out.push(p)
      continue
    }
    const manual = p.app === 'Manual' && p.amount !== undefined
    // A typed entry may belong to the day before or after (typed after midnight).
    if (!manual || ![-1, 0, 1].some((d) => coveredAny(shiftDay(day, d)))) {
      out.push(p)
      continue
    }
    // A typed entry folds only into what it can be: a statement transfer of that day with the same
    // tenge, or a statement purchase with the same tenge and the same name (typed "Langame", the
    // bank's "LANGAME") on that day or one either side (typed after midnight). Never a cash entry,
    // never a different name: a cash coffee of 1 500 ₸ and a card's 1 500 ₸ are two payments.
    const free = (byDay.get(day) || []).filter((r) => !used.has(r) && r.kzt === p.kzt)
    const around = [-1, 0, 1].flatMap((d) => byDay.get(shiftDay(day, d)) || [])
      .filter((r) => !used.has(r) && r.kzt === p.kzt)
    const row = p.category === 'cash' ? undefined
      : (free.find((r) => r.transfer) || around.find((r) => !r.transfer && sameMerchant(r.merchant, p.merchant || p.title)))
    if (!row) {
      out.push(p)
      continue
    }
    note('manual folded', p, row)
    fold(row, p, { time: false })
    if (p.category && (!row.category || row.category === 'transfers')) row.category = p.category
  }
  return out
}

// The statement's own summary ("Покупки - 1 181 493,61 ₸", one line per kind of operation) against
// the rows read: every kind must add up to the tiyn, the issue day included, or the import is
// refused (a page read wrong, a row split in two, a new operation nobody parses). Owner,
// 2026-12-03: a statement replaces the pushes, so it must be 100% right.
// The statement's own summary against its rows, per operation, to the tiyn: a PDF whose rows do
// not add up is refused (owner, 2026-12-03: a statement replaces the pushes, so it must be right).
function checkSummary(full, rows, language) {
  const cents = (s) => Math.round(Math.abs(number(s)) * 100)
  const labels = Object.keys(language.summary).sort((x, y) => y.length - x.length)
  const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const said = new Map()
  for (const m of full.matchAll(new RegExp(`^(${labels.map(escape).join('|')}) [-+] ([\\d\\s]+,\\d\\d) ₸`, 'gm'))) {
    const op = language.summary[m[1]]
    if (!said.has(op)) said.set(op, cents(m[2]))
  }
  if (!said.has('Покупка')) throw new Error('no summary of operations found')
  const sums = new Map()
  for (const r of rows) {
    const m = r.join('\n').match(/^\d\d\.\d\d\.\d\d ([-+]) ([\d\s]+,\d\d) ₸\s*(?:\([-+] [\d\s]+,\d\d [A-Z]{3}\)\s*)?([\s\S]*)$/)
    const found = m && kaspiOp(m[3])
    if (!found) throw new Error(`a row nobody reads: ${r[0]}`)
    sums.set(found.op, (sums.get(found.op) || 0) + (m[1] === '-' ? -1 : 1) * Math.round(number(m[2]) * 100))
  }
  for (const op of new Set([...said.keys(), ...sums.keys()])) {
    const read = Math.abs(sums.get(op) || 0)
    if (read !== (said.get(op) ?? 0)) {
      throw new Error(`${op}: the rows add up to ${(read / 100).toFixed(2)} ₸, the statement says ${((said.get(op) ?? 0) / 100).toFixed(2)} ₸`)
    }
  }
}

// A statement of a bank nobody reads yet, made safe to send (the apps' "Request support"): the
// layout kept, every digit 0, every word masked letter by letter (Latin x, Cyrillic ж, case kept)
// unless it is a statement's own vocabulary: operation kinds, column names, bank names. Names,
// merchants, card and account numbers never survive. The user sees the result before sending.
const STATEMENT_WORDS = new Set(`
  выписка дата даты сумма суммы операция операции детали описание покупка покупки перевод переводы
  пополнение пополнения снятие снятия разное поступление поступления зачисление зачисления кредитов
  кредит со своего своих свой свои счета счетов счет счёт на с по от за до период остаток доступно
  баланс карта карты карте номер валюта комиссия комиссии возврат отмена кешбэк итого начальный
  конечный лимит платеж платёж платежи оплата сумма приход расход дебет кредит в и из банк банка
  мобильный перевод между депозит проценты вознаграждение тенге тг
  statement date amount operation operations details description purchase purchases transfer
  transfers deposit deposits withdrawal withdrawals balance card account period from to total fee
  fees refund payment payments cash currency credit debit opening closing available income expense
  kaspi gold red halyk freedom jusan forte bcc homebank kzt usd eur rub
  replenishment receipt receipts others your accounts acquiring repayment overdraft pending
  күні сомасы толығырақ толықтыру аударым аудару зат сатып алу ақша əртүрлі әртүрлі шот шоттар
  шотыңыздан шоттарыңыздан шотыңызға шоттарыңызға түскені картаға карта бойынша кезең кезеңге
  бастап дейінгі қолжетімді валютасы төлем басқа
`.split(/\s+/).filter(Boolean))
function anonymizeStatement(text) {
  // A layout (layoutRows) keeps every piece's page and place: only its text is masked.
  if (String(text).startsWith(LAYOUT)) {
    return LAYOUT + String(text).slice(LAYOUT.length).split('\n').map((l) => {
      const parts = l.split('\t')
      return parts.length < 4 ? l : [...parts.slice(0, 3), anonymizeStatement(parts.slice(3).join('\t'))].join('\t')
    }).join('\n')
  }
  return String(text || '').replace(/\d/g, '0').replace(/[\p{L}]+/gu, (word) => {
    // A lone lowercase letter is a preposition (в, с, и); a capital one may be a name's initial.
    if (STATEMENT_WORDS.has(word.toLowerCase()) || (word.length === 1 && word === word.toLowerCase())) return word
    return [...word].map((ch) => {
      const upper = ch !== ch.toLowerCase()
      const mask = /[\u0400-\u04FF]/.test(ch) ? 'ж' : 'x'
      return upper ? mask.toUpperCase() : mask
    }).join('')
  })
}

// Kaspi Gold statement text (PDFKit, every page joined) -> the lines its file holds: a header
// {"statement": "kaspi-gold", "from", "to", "issued"} and one line per row {"app": "Kaspi
// statement", "time" (the day, noon), "date", "seq", "body", "statement"}. `seq` is the row's place
// in its day counted from the day's oldest, so the same day read from two overlapping statements
// gets the same ids and two identical coffees stay two. The day the statement was issued on is
// partial: its rows are left out (the next statement brings it whole). Throws on anything else.
function parseStatement(text) {
  if (String(text).startsWith(LAYOUT)) return parseFreedomStatement(String(text))
  const all = String(text).split('\n').map((l) => l.trim())
  const full = all.join('\n')
  if (!/Kaspi Gold/.test(full)) throw new Error('not a Kaspi Gold statement')
  const language = KASPI_LANGUAGES.find((l) => l.period.test(full))
  if (!language) throw new Error('no statement period found')
  const period = full.match(language.period)
  const iso = (d, m, y) => `20${y}-${m}-${d}`
  const from = iso(period[1], period[2], period[3])
  const to = iso(period[4], period[5], period[6])
  const issuedMatch = full.match(language.issued)
  const [day, month, year] = issuedMatch
    ? (language.monthFirst ? [issuedMatch[2], issuedMatch[1], issuedMatch[3]] : [issuedMatch[1], issuedMatch[2], issuedMatch[3]])
    : []
  const monthIndex = month ? language.months.indexOf(month) : -1
  const issued = monthIndex >= 0 ? `${year}-${String(monthIndex + 1).padStart(2, '0')}-${day.padStart(2, '0')}` : to
  const start = all.findIndex((l) => l.startsWith(language.header))
  if (start < 0) throw new Error('no operations table found')
  const rows = []
  for (const line of all.slice(start + 1)) {
    if (language.end.some((e) => line.startsWith(e))) break
    if (!line || language.skip.some((s) => line.includes(s)) || line.startsWith(language.header)) continue
    if (/^\d\d\.\d\d\.\d\d [-+] /.test(line)) rows.push([line])
    else if (rows.length) rows[rows.length - 1].push(line)
  }
  checkSummary(full, rows, language)
  // A Kazakh or English copy is its own statement (file, name): it never replaces the Russian one
  // of the same period, and ownRows shows one of them per day.
  const name = statementName({ from, to, language: language.code })
  const byDay = new Map()
  for (const r of rows) {
    const [d, m, y] = r[0].slice(0, 8).split('.')
    const date = iso(d, m, y)
    if (!byDay.has(date)) byDay.set(date, [])
    byDay.get(date).push(r.join('\n'))
  }
  const out = [{ statement: 'kaspi-gold', from, to, issued, ...(language.code ? { language: language.code } : {}) }]
  for (const [date, bodies] of byDay) {
    if (date === issued) continue
    // The statement lists a day newest first: count from its oldest.
    bodies.slice().reverse().forEach((body, i) => {
      out.push({ app: 'Kaspi statement', time: `${date}T12:00:00+05:00`, date, seq: i + 1, body, statement: name })
    })
  }
  return out
}

// A Freedom Deposit Card statement (bankffin.kz) in Russian, English or Kazakh: what the period and
// the issue day are called, and every operation (the same words in the summary and in the rows)
// with the Russian one it means.
const FREEDOM_LANGUAGES = [
  {
    period: /за период с (\d\d)\.(\d\d)\.(\d{4}) по (\d\d)\.(\d\d)\.(\d{4})/,
    issued: /^Дата: (\d\d)\.(\d\d)\.(\d{4})$/m,
    ops: ['Платеж', 'Перевод', 'Покупка', 'Снятие', 'Платеж по кредиту', 'Пополнение', 'Сумма в обработке', 'Погашение', 'Овердрафт', 'Другое'],
  },
  {
    code: 'en',
    period: /for the period from (\d\d)\.(\d\d)\.(\d{4}) to (\d\d)\.(\d\d)\.(\d{4})/,
    issued: /^Date: (\d\d)\.(\d\d)\.(\d{4})$/m,
    ops: ['Payment', 'Transfer', 'Acquiring', 'Withdrawal', 'Credit payment', 'Replenishment', 'Pending amount', 'Repayment', 'Overdraft', 'Others'],
  },
  {
    code: 'kz',
    period: /(\d\d)\.(\d\d)\.(\d{4})-(\d\d)\.(\d\d)\.(\d{4})\s+кезеңі/,
    issued: /^Күні: (\d\d)\.(\d\d)\.(\d{4})$/m,
    ops: ['Төлем', 'Аудару', 'Сатып алу', 'Қолма-қол ақша алу', 'Несие бойынша төлем', 'Толықтыру', 'Сома қарастырылып жатыр', 'Қарызды өтеу', 'Овердрафт', 'Басқа'],
  },
]
const FREEDOM_OPS = new Map(FREEDOM_LANGUAGES.flatMap((l) => l.ops.map((word, i) => [word, FREEDOM_LANGUAGES[0].ops[i]])))

// The text of a PDF whose rows PDFKit's plain text interleaves (Freedom: a row's details wrap
// around it in their own column, and rows meet at a page break) comes from the apps as its pieces
// with their place: "layout", then one "page\ty\tx\ttext" line per piece (StatementImport). A row
// starts with its date in the first column; the details column's pieces (x ≈ 384) belong to the
// row whose block they sit in: a row's details are centred on it, ~12.7 pt apart, and rows are
// ≥ 22 pt apart. Details left at the bottom of a page go to the next page's first row, details at
// the top of a page with no row to the previous page's last one.
const LAYOUT = 'layout\n'
function layoutRows(text) {
  const pieces = text.slice(LAYOUT.length).split('\n').filter(Boolean).map((l) => {
    const [page, y, x, ...rest] = l.split('\t')
    return { page: Number(page), y: Number(y), x: Number(x), text: rest.join('\t') }
  })
  const rows = []
  let carry = []
  for (const page of [...new Set(pieces.map((p) => p.page))]) {
    const on = pieces.filter((p) => p.page === page)
    const items = on.filter((p) => p.x >= 60 && p.x < 150 && /^\d\d\.\d\d\.\d{4}(?: [-+]|$)/.test(p.text)).map((start) => ({
      y: start.y,
      row: {
        y: start.y,
        // The row's own columns; PDFKit may cut its line in two ("01.12.2026", "+4.57 ₸ KZT …").
        head: on.filter((p) => p.x < 370 && Math.abs(p.y - start.y) < 2).sort((a, b) => a.x - b.x).map((p) => p.text).join(' '),
        details: [],
      },
    }))
    for (const p of on) if (p.x >= 380 && p.x < 390) items.push({ y: p.y, text: p.text })
    items.sort((a, b) => b.y - a.y)
    const blocks = []
    let last
    for (const item of items) {
      if (last === undefined || last - item.y > 16) blocks.push([])
      blocks[blocks.length - 1].push(item)
      last = item.y
    }
    blocks.forEach((block, i) => {
      const own = block.filter((item) => item.row)
      const details = block.filter((item) => !item.row)
      if (!own.length) {
        if (i === 0 && rows.length && !carry.length) rows[rows.length - 1].details.push(...details.map((d) => ({ y: -Infinity, text: d.text })))
        else if (i === blocks.length - 1) carry = details.map((d) => ({ y: Infinity, text: d.text }))
        else throw new Error(`details with no row on page ${page}`)
        return
      }
      if (own.length > 1) throw new Error(`two rows read as one on page ${page}`)
      const row = own[0].row
      row.details = [...carry, ...details]
      carry = []
      rows.push(row)
    })
  }
  if (carry.length) throw new Error('details with no row at the end')
  return { rows, text: pieces.map((p) => p.text).join('\n') }
}

// Freedom Deposit Card statement (layoutRows) -> a header {"statement": "freedom-deposit", "from",
// "to", "issued", "foreign"} and one line per row {"app": "Freedom statement", …} as for Kaspi.
// Checked against the bank's summary per operation, to the tiyn: the bank counts a transfer in as
// well as out (both as minus), and an operation's payments in another currency in tenge, which
// the rows do not give: what the summary says beyond the tenge rows is kept as `foreign`
// ({"Покупка": 233968.81}, spent), so the rows' tenge can be made to add up to it (freedomTenge).
function parseFreedomStatement(text) {
  if (!text.includes('bankffin.kz')) throw new Error('not a Freedom statement')
  const { rows, text: full } = layoutRows(text)
  const language = FREEDOM_LANGUAGES.find((l) => l.period.test(full))
  if (!language) throw new Error('no statement period found')
  const p = full.match(language.period)
  const from = `${p[3]}-${p[2]}-${p[1]}`
  const to = `${p[6]}-${p[5]}-${p[4]}`
  const i = full.match(language.issued)
  const issued = i ? `${i[3]}-${i[2]}-${i[1]}` : to
  const cents = (s) => Math.round(Number(s.replace(/,/g, '')) * 100)
  const said = new Map()
  for (const m of full.matchAll(/^(.+?) ([-+]?[\d,]+\.\d\d)₸$/gm)) {
    const op = language.ops.includes(m[1]) && FREEDOM_OPS.get(m[1])
    if (op && !said.has(op)) said.set(op, cents(m[2]))
  }
  if (!said.has('Покупка')) throw new Error('no summary of operations found')
  const tenge = new Map()
  const foreign = new Map()
  const lines = []
  for (const row of rows) {
    const m = row.head.match(/^(\d\d)\.(\d\d)\.(\d{4}) ([-+])([\d,]+\.\d\d) (\S+) ([A-Z]{3}) (.+)$/)
    const word = m && language.ops.filter((o) => m[8] === o || m[8].startsWith(`${o} `)).sort((a, b) => b.length - a.length)[0]
    if (!word) throw new Error(`a row nobody reads: ${row.head.slice(0, 10)}`)
    const op = FREEDOM_OPS.get(word)
    const c = (m[4] === '-' ? -1 : 1) * cents(m[5])
    if (m[7] === 'KZT') tenge.set(op, (tenge.get(op) || 0) + (op === 'Перевод' ? -Math.abs(c) : c))
    else foreign.set(op, (foreign.get(op) || 0) + c)
    // The line's own text after the operation sits on the row's line, among its details.
    const inline = m[8].slice(word.length).trim()
    const details = [...row.details, ...(inline ? [{ y: row.y, text: inline }] : [])].sort((a, b) => b.y - a.y)
    lines.push({
      date: `${m[3]}-${m[2]}-${m[1]}`,
      body: `${m[1]}.${m[2]}.${m[3]} ${m[4]}${m[5]} ${m[6]} ${m[7]} ${word}\n${details.map((d) => d.text).join(' ').replace(/\s+/g, ' ').trim()}`,
    })
  }
  const spentAbroad = {}
  for (const op of new Set([...said.keys(), ...tenge.keys(), ...foreign.keys()])) {
    const rest = (said.get(op) || 0) - (tenge.get(op) || 0)
    if (!foreign.has(op)) {
      if (rest) throw new Error(`${op}: the rows add up to ${((tenge.get(op) || 0) / 100).toFixed(2)} ₸, the statement says ${((said.get(op) || 0) / 100).toFixed(2)} ₸`)
      continue
    }
    // What the payments in another currency cost, in tenge: the same direction as they went.
    if (!rest || Math.sign(rest) !== Math.sign(foreign.get(op))) throw new Error(`${op}: the payments in other currencies do not add up`)
    spentAbroad[op] = -rest / 100
  }
  const name = statementName({ from, to, language: language.code })
  const out = [{ statement: 'freedom-deposit', from, to, issued, ...(language.code ? { language: language.code } : {}), ...(Object.keys(spentAbroad).length ? { foreign: spentAbroad } : {}) }]
  const byDay = new Map()
  for (const l of lines) {
    if (!byDay.has(l.date)) byDay.set(l.date, [])
    byDay.get(l.date).push(l.body)
  }
  for (const [date, bodies] of byDay) {
    if (date === issued) continue
    bodies.slice().reverse().forEach((body, n) => {
      out.push({ app: 'Freedom statement', time: `${date}T12:00:00+05:00`, date, seq: n + 1, body, statement: name })
    })
  }
  return out
}

if (typeof module !== 'undefined') module.exports = { parse, reparseLines, captured, parseStatement, categories, subscriptions, pushId, shouldSave, ruleFor, ruleList, activeRules, banks, amountsIn, suggestRule, previewRule, anonymizeStatement, purge, baseCurrency, BUILT_IN_RULES, PARSERS }
