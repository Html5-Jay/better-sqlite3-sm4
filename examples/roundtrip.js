'use strict'

const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { openDatabase } = require('..')

// Disposable demo only. Real applications must persist both credentials safely.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-sm4-'))
const file = path.join(dir, 'notes.sqlite')
const key = randomBytes(32)
const databaseId = randomUUID()
let db
try {
  db = openDatabase(file, { key, databaseId, create: true })
  db.exec('CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
  db.prepare('INSERT INTO notes(body) VALUES (?)').run('你好，SQLite')
  db.close()

  db = openDatabase(file, { key, databaseId, readonly: true })
  const row = db.prepare('SELECT body FROM notes WHERE id = ?').get(1)
  assert.equal(row.body, '你好，SQLite')
  console.log(db.pragma('cipher', { simple: true }), row.body)
} finally {
  key.fill(0)
  db?.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
