# expenses-capture — the parser of payment notifications

> **Archived (2026-12-08).** The Expenses apps no longer run `parse.js`: it was ported to Swift
> (`ExpensesParser` in [Erel3/expenses](https://github.com/Erel3/expenses)), held to every call
> this suite made into it (golden cases) and to real data. This repository stays as the reference
> that port was checked against; it is not maintained.

`parse.js` reads what the Expenses apps saved: every bank notification as it came, payments typed
in by hand, Kaspi Gold statements and the apps' corrections. It runs in both apps
(JavaScriptCore) and in node (`just test`, `just reparse`).

Everything lives in the Expenses app's iCloud container, **Documents**, as JSON Lines (one JSON
object per line):

| File | Written by | Holds |
|---|---|---|
| `<device>-<year>-<id>.json` | that install of the app | every notification Log Payment saved and every payment typed in that year |
| `edits-<device>-<id>.json` | that install of the app | corrections: a category (for one payment or every payment of a merchant), an amount, hide/unhide, own accounts, subscriptions |
| `kaspi-<from>_<to>[-kz\|-en]-<id>.json`, `freedom-<from>_<to>[-kz\|-en]-<id>.json` | the install that imported it | one statement (Kaspi Gold, Freedom Deposit Card; Russian, Kazakh or English), one line per row; the same statement imported on two devices, or in another language, is another file, read as overlapping statements (every row once) |
| `iPhone-2026.json`, `Mac-2026.json`, `archive-2026.json`, `kaspi-<from>_<to>.json`, `edits-iPhone.json`, `edits-Mac.json` | `Expenses --migrate`, once | what the Shortcuts-based capture wrote until 2026-12-07 |

`<id>` is made once per install, so two devices (or a reinstall) never write the same file. Every
file has one writer and is only ever appended to: iCloud keeps one device's version of a file two
devices write, and a line once vanished that way.

- **Capture**: an automation in the Shortcuts app (Notification → the bank apps → Run
  Immediately) builds a Dictionary `app`, `title`, `subtitle`, `body` from the notification and
  runs the app's **Log Payment** action with it. The app's capture setup screen walks through it.
- **Readers** (the apps, `just reparse`) read every data file together through `reparseLines`,
  which drops probes and repeated pushes, gives each push a stable `id`, merges statements and
  applies the corrections. Hiding keeps a payment listed but not counted; a `delete` correction
  takes it out everywhere, and after 7 days the app that wrote its file rewrites that file
  without it (`purge`, which also drops stored security codes). Nothing else is ever rewritten.
- `just reparse` writes the Mac's copy, `~/.local/share/expenses/payments.json`:

      duckdb -c "select * from read_json('~/.local/share/expenses/payments.json', union_by_name=true)"

- `just test` runs the parser, reparse and statement tests.
