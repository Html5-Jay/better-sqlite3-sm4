'use strict'

// Each process must see all previous rows and commit one more using the same
// database and credentials. The test key is passed through stdin only.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { openDatabase } = require('better-sqlite3-sm4')
const { file, key, databaseId, step } = JSON.parse(fs.readFileSync(0, 'utf8'))
const secret = Buffer.from(key, 'hex')
let db
try {
  db = openDatabase(file, { key: secret, databaseId, create: step === 0 })
  if (!step) db.exec('CREATE TABLE history(id INTEGER PRIMARY KEY, n INTEGER)')
  assert.deepEqual(
    db.prepare('SELECT n FROM history ORDER BY id').pluck().all(),
    Array.from({ length: step }, (_, i) => i),
  )
  db.transaction(() =>
    db.prepare('INSERT INTO history(n) VALUES (?)').run(step),
  )()
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
} finally {
  secret.fill(0)
  db?.close()
}
