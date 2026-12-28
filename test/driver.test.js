'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { openDatabase, profile, cipher, formatVersion } = require('..')
const emptyPage = require('./vector')

// These are literal file bytes, independent of the driver and npm versions.
const format1Marker = Buffer.from([0x53, 0x4d, 0x34, 0x01])
const unversionedMarker = Buffer.from('SM4G')

function checkMarkers(bytes, marker, wal = false) {
  const start = wal ? 32 : 0
  const stride = wal ? 24 + 4096 : 4096
  assert.ok(bytes.length >= start + stride)
  assert.equal((bytes.length - start) % stride, 0)
  for (let end = start + stride; end <= bytes.length; end += stride)
    assert.deepEqual(bytes.subarray(end - 4, end), marker)
}

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-sm4-test-'))
  const filename = path.join(directory, '测试.sqlite')
  const options = { key: randomBytes(32), databaseId: randomUUID() }
  const connections = []
  t.after(() => {
    for (const db of connections.reverse()) db.close()
    options.key.fill(0)
    fs.rmSync(directory, { recursive: true, force: true })
  })
  function open(extra = {}, file = filename) {
    const db = openDatabase(file, { ...options, ...extra })
    connections.push(db)
    return db
  }
  return { filename, options, open, create: () => open({ create: true }) }
}

test('a new empty database has one authenticated page and reopens readonly', (t) => {
  const f = fixture(t)
  const db = f.create()
  assert.equal(profile, 'better-sqlite3-sm4')
  assert.equal(cipher, 'sm4gcm')
  assert.equal(formatVersion, 1)
  assert.equal(db.formatVersion, 1)
  assert.throws(() => {
    db.formatVersion = 2
  }, TypeError)
  assert.equal(db.pragma('cipher', { simple: true }), cipher)
  db.close()
  const bytes = fs.readFileSync(f.filename)
  assert.equal(bytes.length, 4096)
  checkMarkers(bytes, format1Marker)
  assert.equal(bytes.includes(Buffer.from('SQLite format 3\0')), false)
  const reader = f.open({ readonly: true })
  assert.equal(reader.readonly, true)
  assert.equal(reader.formatVersion, 1)
  assert.equal(reader.pragma('integrity_check', { simple: true }), 'ok')
  assert.throws(() => reader.exec('CREATE TABLE t(x)'), {
    code: 'SQLITE_READONLY',
  })
})

test('opening is explicit and invalid credentials cannot create files', (t) => {
  const f = fixture(t)
  assert.throws(() => f.open(), { code: 'ENOENT' })
  for (const invalid of [
    { key: 'password' },
    { key: Buffer.alloc(16) },
    { databaseId: randomUUID().slice(0, 8) },
    { create: 1 },
    { readonly: true },
    { readOnly: true },
    { formatVersion: 1 },
    { timeout: -1 },
    { nativeBinding: 'other' },
  ]) {
    assert.throws(() => f.open({ create: true, ...invalid }), TypeError)
  }
  for (const name of [
    '',
    ':memory:',
    'file:temp',
    'db\0file',
    'file.sqlite ',
  ]) {
    assert.throws(() => f.open({ create: true }, name), TypeError)
  }
  assert.equal(fs.existsSync(f.filename), false)
  f.create().close()
  const original = fs.readFileSync(f.filename)
  assert.throws(() => f.create(), { code: 'EEXIST' })
  assert.deepEqual(fs.readFileSync(f.filename), original)
})

test('reopening with the wrong key or UUID fails without changing the file', (t) => {
  const f = fixture(t)
  f.create().exec('CREATE TABLE t(x)').close()
  const original = fs.readFileSync(f.filename)
  for (const credentials of [
    { key: randomBytes(32) },
    { databaseId: randomUUID() },
  ]) {
    assert.throws(() => f.open(credentials), { code: 'SQLITE_NOTADB' })
  }
  assert.deepEqual(fs.readFileSync(f.filename), original)
  assert.equal(f.open().pragma('quick_check', { simple: true }), 'ok')
})

test('typed bindings, nested transactions, rollback and scoped handles', (t) => {
  const f = fixture(t)
  const db = f.create()
  db.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, text TEXT, bin BLOB)')
  const write = db.prepare('INSERT INTO t VALUES (?,?,?)')
  const payload = Buffer.from([0, 1, 255])
  const id = 9007199254740993n
  const inner = db.transaction(() => {
    write.run(1, 'discard', null)
    throw new Error('cancel')
  })
  const store = db.transaction(function () {
    assert.equal(this, db)
    assert.equal(this.inTransaction, true)
    write.run(id, '你好，SQLite', payload)
    assert.throws(inner, /cancel/)
  })
  store.immediate()
  assert.throws(
    db.transaction(() => {
      write.run(2, 'discard', null)
      return Promise.resolve()
    }),
    /synchronous/,
  )
  const stmt = db.prepare('SELECT * FROM t').safeIntegers()
  assert.equal(stmt.database, db)
  assert.deepEqual(
    [...stmt.iterate()],
    [{ id, text: '你好，SQLite', bin: payload }],
  )
  db.close()
  db.close()
  assert.equal(db.open, false)
  assert.throws(() => stmt.get(), /closed/)
  assert.throws(store, /closed/)
  assert.equal(
    f.open().prepare('SELECT text FROM t').pluck().get(),
    '你好，SQLite',
  )
})

test('public API and native authorizer enforce the SQL policy', (t) => {
  const f = fixture(t)
  const db = f.create()
  for (const name of [
    'key',
    'rekey',
    'backup',
    'serialize',
    'loadExtension',
    'unsafeMode',
    'function',
    'table',
  ])
    assert.equal(db[name], undefined)
  const other = f.filename + '.export'
  const escaped = other.replaceAll("'", "''")
  for (const sql of [
    "PRAGMA cipher='sqlcipher'",
    "PRAGMA rekey='test'",
    'PRAGMA synchronous=OFF',
    'PRAGMA temp_store=FILE',
    'PRAGMA trusted_schema=ON',
    'PRAGMA foreign_keys=OFF',
    'PRAGMA journal_mode=MEMORY',
    'PRAGMA page_size=1024',
    "ATTACH DATABASE '" + escaped + "' AS other",
    "VACUUM INTO '" + escaped + "'",
    "SELECT load_extension('missing')",
    'CREATE VIRTUAL TABLE search USING fts5(text)',
  ])
    assert.throws(() => db.exec(sql), undefined, sql)
  assert.equal(fs.existsSync(other), false)
  assert.equal(db.pragma('temp_store', { simple: true }), 2)
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1)
  assert.ok(db.pragma('synchronous', { simple: true }) >= 2)
})

test('native binding requires one authenticated key before SQL', (t) => {
  const f = fixture(t)
  f.create().close()
  const NativeDatabase = require('better-sqlite3-multiple-ciphers')
  const nativeBinding = require('../lib/artifact').loadBinding()
  const db = new NativeDatabase(f.filename, {
    nativeBinding,
    fileMustExist: true,
  })
  try {
    assert.throws(() => db.exec('SELECT 1'))
    assert.throws(() => db.key(f.options.key))
    const context = Buffer.concat([
      f.options.key,
      Buffer.from(f.options.databaseId.replaceAll('-', ''), 'hex'),
    ])
    db.key(context)
    assert.throws(() => db.key(context))
    assert.equal(db.pragma('cipher', { simple: true }), cipher)
    context.fill(0)
  } finally {
    db.close()
  }
})

test('the driver reads the independent format 1 test vector', (t) => {
  const f = fixture(t)
  const { bytes, key, databaseId } = emptyPage()
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '1d48a6a0576435a2dbaa3168265fb785aca78cefdeef99802765c6ebd3236b60',
  )
  assert.equal(
    bytes.subarray(4060, 4076).toString('hex'),
    'b439f9a03df294ac45ce1ee2e362ae92',
  )
  fs.writeFileSync(f.filename, bytes, { flag: 'wx', mode: 0o600 })
  const db = f.open({ key, databaseId, readonly: true })
  assert.equal(db.formatVersion, 1)
  assert.equal(
    db.prepare('SELECT count(*) FROM sqlite_schema').pluck().get(),
    0,
  )
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
})

test('unversioned files retain their original format across writes and WAL', (t) => {
  const f = fixture(t)
  const { bytes, key, databaseId } = emptyPage({ unversioned: true })
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '5460828e8c05f9b7f896b6854e1d06c8a11b39f3c054d306228981456ccfc286',
  )
  assert.equal(
    bytes.subarray(4060, 4076).toString('hex'),
    '5a7ef76ef8535a05125e631a4222adb3',
  )
  fs.writeFileSync(f.filename, bytes, { flag: 'wx', mode: 0o600 })
  const read = f.open({ key, databaseId, readonly: true })
  assert.equal(read.formatVersion, null)
  assert.equal(read.pragma('integrity_check', { simple: true }), 'ok')
  read.close()
  assert.deepEqual(fs.readFileSync(f.filename), bytes)
  const db = f.open({ key, databaseId })
  assert.equal(db.formatVersion, null)
  db.pragma('journal_mode=WAL')
  db.pragma('wal_autocheckpoint=0')
  db.exec('CREATE TABLE t(body TEXT)')
  const text = 'a'.repeat(7000)
  db.prepare('INSERT INTO t VALUES (?)').run(text)
  checkMarkers(fs.readFileSync(f.filename + '-wal'), unversionedMarker, true)
  db.close()
  checkMarkers(fs.readFileSync(f.filename), unversionedMarker)
  const source = f.open({ key, databaseId, readonly: true })
  assert.equal(source.formatVersion, null)
  assert.equal(source.prepare('SELECT body FROM t').pluck().get(), text)
  // Simultaneous connections keep separate formats. Copy data to a new file.
  const dest = f.filename + '.new'
  const target = f.open({ create: true }, dest)
  target.exec('CREATE TABLE t(body TEXT)')
  const insert = target.prepare('INSERT INTO t VALUES (?)')
  target.transaction(() => {
    for (const row of source.prepare('SELECT body FROM t').iterate())
      insert.run(row.body)
  })()
  target.close()
  source.close()
  checkMarkers(fs.readFileSync(dest), format1Marker)
  const copied = f.open({ readonly: true }, dest)
  assert.equal(copied.formatVersion, 1)
  assert.equal(copied.pragma('integrity_check', { simple: true }), 'ok')
  assert.equal(copied.prepare('SELECT body FROM t').pluck().get(), text)
})

test('unknown and substituted format markers fail without changing the file', (t) => {
  const f = fixture(t)
  for (const unversioned of [false, true]) {
    const { bytes, key, databaseId } = emptyPage({ unversioned })
    for (const version of [0, 2, 255, unversioned ? 1 : 0x47]) {
      const changed = Buffer.from(bytes)
      changed[4095] = version
      fs.writeFileSync(f.filename, changed, { mode: 0o600 })
      assert.throws(() => f.open({ key, databaseId }), {
        code: 'SQLITE_NOTADB',
      })
      assert.deepEqual(fs.readFileSync(f.filename), changed)
    }
  }
})

test('a different format marker on a data page fails when that page is read', (t) => {
  const f = fixture(t)
  f.create().exec('CREATE TABLE t(x); INSERT INTO t VALUES (42)').close()
  const bytes = fs.readFileSync(f.filename)
  checkMarkers(bytes, format1Marker)
  unversionedMarker.copy(bytes, 2 * 4096 - 4)
  fs.writeFileSync(f.filename, bytes)
  assert.throws(
    () => f.open({ readonly: true }).prepare('SELECT x FROM t').get(),
    { code: 'SQLITE_CORRUPT' },
  )
})

test('modified page content, authentication metadata and truncated files fail closed', (t) => {
  const f = fixture(t)
  f.create().exec('CREATE TABLE t(x)').close()
  const bytes = fs.readFileSync(f.filename)
  for (const offset of [0, 23, 120, 4016, 4048, 4060, 4076, 4092]) {
    const changed = Buffer.from(bytes)
    changed[offset] ^= 1
    fs.writeFileSync(f.filename, changed)
    assert.throws(
      () => f.open({ readonly: true }),
      undefined,
      'offset ' + offset,
    )
  }
  for (const length of [0, 4000, 4097]) {
    fs.writeFileSync(f.filename, bytes.subarray(0, length))
    assert.throws(() => f.open(), /4096-byte/)
  }
})

test('fresh physical writes and independent files get distinct random material', (t) => {
  const f = fixture(t)
  const db = f.create()
  const before = fs.readFileSync(f.filename)
  db.pragma('user_version=12')
  db.close()
  const after = fs.readFileSync(f.filename)
  checkMarkers(after, format1Marker)
  const reader = f.open({ readonly: true })
  assert.equal(reader.pragma('user_version', { simple: true }), 12)
  assert.equal(reader.formatVersion, 1)
  reader.close()
  assert.deepEqual(before.subarray(0, 16), after.subarray(0, 16))
  assert.notDeepEqual(before.subarray(4016, 4048), after.subarray(4016, 4048))
  assert.notDeepEqual(before.subarray(4048, 4060), after.subarray(4048, 4060))
  f.open({ create: true }, f.filename + '.second').close()
  const second = fs.readFileSync(f.filename + '.second')
  assert.notDeepEqual(before.subarray(0, 16), second.subarray(0, 16))
})

test('WAL pages, concurrent reader, recovery from a stable snapshot and checkpoint', (t) => {
  const f = fixture(t)
  const db = f.create()
  const text = 'WAL_SYNTHETIC_中文_' + 'x'.repeat(6000)
  db.pragma('journal_mode=WAL')
  db.pragma('wal_autocheckpoint=0')
  db.exec('CREATE TABLE notes(body TEXT)')
  db.prepare('INSERT INTO notes VALUES (?)').run(text)
  const wal = fs.readFileSync(f.filename + '-wal')
  assert.ok(wal.length > 4096)
  assert.equal(wal.includes(Buffer.from('WAL_SYNTHETIC_')), false)
  checkMarkers(wal, format1Marker, true)
  const query = 'SELECT body FROM notes'
  const reader = f.open({ readonly: true })
  assert.equal(reader.prepare(query).pluck().get(), text)
  reader.close()
  // The sole writer is paused. This is a test fixture, not a live backup API.
  const copy = f.filename + '.snapshot'
  fs.copyFileSync(f.filename, copy)
  fs.copyFileSync(f.filename + '-wal', copy + '-wal')
  const recovered = f.open({}, copy)
  assert.equal(recovered.prepare(query).pluck().get(), text)
  recovered.close()
  assert.equal(db.pragma('wal_checkpoint(TRUNCATE)')[0].busy, 0)
  db.close()
  assert.equal(f.open().prepare(query).pluck().get(), text)
  assert.equal(
    fs.readFileSync(f.filename).includes(Buffer.from('WAL_SYNTHETIC_')),
    false,
  )
})

test('rollback journal holds encrypted page images and rollback restores values', (t) => {
  const f = fixture(t)
  const db = f.create()
  db.pragma('journal_mode=DELETE')
  db.exec('CREATE TABLE t(x)')
  const sample = 'JOURNAL_SYNTHETIC_' + 'b'.repeat(7000)
  db.prepare('INSERT INTO t VALUES (?)').run(sample)
  db.exec("BEGIN IMMEDIATE; UPDATE t SET x = 'pending'")
  try {
    const journal = fs.readFileSync(f.filename + '-journal')
    assert.ok(journal.length > 4096)
    assert.equal(journal.includes(Buffer.from('JOURNAL_SYNTHETIC_')), false)
    assert.equal(journal.includes(format1Marker), true)
  } finally {
    db.exec('ROLLBACK')
  }
  assert.equal(db.prepare('SELECT x FROM t').pluck().get(), sample)
})

test('exclusive creation checks sidecars and rejects linked files', (t) => {
  const f = fixture(t)
  fs.writeFileSync(f.filename + '-wal', 'synthetic')
  assert.throws(() => f.create(), /sidecar/)
  assert.equal(fs.existsSync(f.filename), false)
  const other = f.filename + '.hardlink'
  fs.linkSync(f.filename + '-wal', other)
  assert.throws(() => f.open({}, other), /single-link/)
  if (process.platform !== 'win32') {
    fs.symlinkSync(other, f.filename + '.symlink')
    assert.throws(() => f.open({}, f.filename + '.symlink'), /single-link/)
  }
})

test('independent worker contexts can reopen the same authenticated file', async (t) => {
  const { Worker } = require('node:worker_threads')
  const f = fixture(t)
  f.create().exec('CREATE TABLE x(value); INSERT INTO x VALUES (42)').close()
  const source = [
    "const {workerData, parentPort}=require('node:worker_threads')",
    'const {openDatabase}=require(workerData.driver)',
    'const db=openDatabase(workerData.file,{key:Buffer.from(workerData.key),databaseId:workerData.id,readonly:true})',
    "try { parentPort.postMessage(db.prepare('SELECT value FROM x').pluck().get()) } finally { db.close() }",
  ].join('\n')
  const run = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(source, {
        eval: true,
        workerData: {
          driver: require.resolve('..'),
          file: f.filename,
          key: f.options.key,
          id: f.options.databaseId,
        },
      })
      let value
      worker.on('message', (result) => {
        value = result
      })
      worker.once('error', reject)
      worker.once('exit', (code) =>
        code ? reject(new Error('Worker exited ' + code)) : resolve(value),
      )
    })
  assert.deepEqual(await Promise.all([run(), run()]), [42, 42])
})
