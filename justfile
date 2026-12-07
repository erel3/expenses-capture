test:
  node --test

# The Mac's copy. The iCloud files are only ever appended to by the apps: rewriting one here
# could drop a line an app appended meanwhile, or one iCloud had not brought over yet.
store := env_var('HOME') / ".local/share/expenses"

# Parse every file again with the current parse.js into the Mac's copy.
reparse:
  mkdir -p "{{store}}"
  node reparse.mjs > "{{store}}/payments.json.new"
  mv "{{store}}/payments.json.new" "{{store}}/payments.json"
