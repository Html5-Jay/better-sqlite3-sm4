'use strict'

// Copy into an empty npm project after installing only the tarball.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomBytes, randomUUID } = require('node:crypto')
const {
  openDatabase,
  profile,
  cipher,
  formatVersion,
} = require('better-sqlite3-sm4')
const pkg = require('better-sqlite3-sm4/package.json')
assert.equal(
  require.resolve('better-sqlite3-sm4'),
  path.join(__dirname, 'node_modules', pkg.name, 'index.js'),
)
assert.deepEqual(Object.keys(pkg.dependencies || {}), [])
for (const name of ['preinstall', 'install', 'postinstall'])
  assert.equal(pkg.scripts[name], undefined)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm4-consumer-'))
const file = path.join(temp, 'test.sqlite')
const credentials = { key: randomBytes(32), databaseId: randomUUID() }
let db
try {
  db = openDatabase(file, { ...credentials, create: true })
  assert.equal(profile, pkg.name)
  assert.equal(formatVersion, 1)
  assert.equal(db.formatVersion, formatVersion)
  assert.equal(cipher, 'sm4gcm')
  assert.equal(db.pragma('cipher', { simple: true }), cipher)
  db.exec('CREATE TABLE notes(id INTEGER PRIMARY KEY, text TEXT)')
  db.transaction(() =>
    db.prepare('INSERT INTO notes(text) VALUES (?)').run('npm-测试数据'),
  )()
  db.close()
  assert.equal(
    fs.readFileSync(file).includes(Buffer.from('npm-测试数据')),
    false,
  )
  assert.throws(
    () => openDatabase(file, { ...credentials, key: randomBytes(32) }),
    { code: 'SQLITE_NOTADB' },
  )
  db = openDatabase(file, { ...credentials, readonly: true })
  // Collect the closed connection and discarded statements while the new
  // connection is live. Old Node runtimes can abort inside ObjectWrap cleanup.
  if (!process.versions.electron) global.gc()
  assert.equal(db.formatVersion, formatVersion)
  assert.equal(
    db.prepare('SELECT text FROM notes').pluck().get(),
    'npm-测试数据',
  )
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  console.log(
    'Installed npm package passed on',
    process.platform,
    process.arch,
    process.versions.electron || process.version,
  )
} finally {
  credentials.key.fill(0)
  db?.close()
  fs.rmSync(temp, { recursive: true, force: true })
}
