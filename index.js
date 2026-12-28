'use strict'

const connect = require('./lib/database')
const { loadBinding, profile, cipher, formatVersion } = require('./lib/artifact')
const { openFile } = require('./lib/file')
const wrapConnection = require('./lib/connection')

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const optionNames = new Set([
  'key',
  'databaseId',
  'create',
  'readonly',
  'timeout',
])

function openDatabase(filename, options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Expected database options')
  }
  for (const name of Object.keys(options)) {
    if (!optionNames.has(name))
      throw new TypeError('Unknown database option: ' + name)
  }
  const {
    key,
    databaseId,
    create = false,
    readonly = false,
    timeout = 5000,
  } = options
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw new TypeError('Expected a 32-byte key Buffer')
  if (typeof databaseId !== 'string' || !uuidV4.test(databaseId))
    throw new TypeError('Expected a lowercase UUID v4 databaseId')
  if (
    typeof create !== 'boolean' ||
    typeof readonly !== 'boolean' ||
    (create && readonly)
  ) {
    throw new TypeError('Invalid create/readonly combination')
  }
  if (!Number.isInteger(timeout) || timeout < 0 || timeout > 2147483647)
    throw new TypeError('Invalid timeout')

  const nativeBinding = loadBinding()
  const file = openFile(filename, create)
  const context = Buffer.alloc(48)
  let database
  try {
    key.copy(context)
    context.write(databaseId.replaceAll('-', ''), 32, 16, 'hex')
    database = connect(nativeBinding, file.path, readonly, timeout)
    const fileVersion = database.key(context)
    context.fill(0)
    const read = (name) => database.pragma(name, { simple: true })
    if (
      (create && fileVersion !== formatVersion) ||
      read('cipher') !== cipher ||
      read('page_size') !== 4096 ||
      read('temp_store') !== 2 ||
      read('foreign_keys') !== 1 ||
      read('trusted_schema') !== 0 ||
      read('synchronous') < 2
    ) {
      throw new Error('SQLite native policy mismatch')
    }
    // Materialize an authenticated first page even if no table is created.
    if (create) database.pragma('user_version = 0')
    file.assertIdentity()
    return wrapConnection(database, file.assertIdentity, fileVersion)
  } catch (error) {
    if (database?.open) database.close()
    throw error
  } finally {
    context.fill(0)
  }
}

module.exports = { openDatabase, profile, cipher, formatVersion }
