'use strict'

// The C++ binding is built from the pinned upstream sources. Using it directly
// avoids installing a second SQLite addon through an npm lifecycle script.
module.exports = function connect(native, filename, readonly, timeout) {
  const handle = new native.Database(
    filename,
    filename,
    false,
    readonly,
    true,
    timeout,
    null,
    null,
  )
  const database = {
    get open() {
      return handle.open
    },
    get readonly() {
      return handle.readonly
    },
    get inTransaction() {
      return handle.inTransaction
    },
    close() {
      handle.close()
    },
    key(context) {
      return handle.key(context, context.length)
    },
    exec(sql) {
      handle.exec(sql)
    },
    defaultSafeIntegers(...args) {
      handle.defaultSafeIntegers(...args)
    },
    prepare(sql) {
      return handle.prepare(sql, database, false)
    },
    pragma(source, options = {}) {
      if (typeof source !== 'string')
        throw new TypeError('Expected PRAGMA text')
      if (options === null) options = {}
      if (
        typeof options !== 'object' ||
        ('simple' in options && typeof options.simple !== 'boolean')
      ) {
        throw new TypeError('Invalid PRAGMA options')
      }
      const statement = handle.prepare('PRAGMA ' + source, database, true)
      return options.simple ? statement.pluck().get() : statement.all()
    },
    transaction(callback) {
      const wrap =
        (mode) =>
        (...args) => {
          const nested = handle.inTransaction
          handle.exec(nested ? 'SAVEPOINT sm4_nested' : mode)
          try {
            // The public facade rejects promises before the transaction commits.
            const result = callback(...args)
            handle.exec(nested ? 'RELEASE sm4_nested' : 'COMMIT')
            return result
          } catch (error) {
            if (handle.open && handle.inTransaction) {
              handle.exec(
                nested
                  ? 'ROLLBACK TO sm4_nested; RELEASE sm4_nested'
                  : 'ROLLBACK',
              )
            }
            throw error
          }
        }
      return Object.assign(wrap('BEGIN'), {
        deferred: wrap('BEGIN DEFERRED'),
        immediate: wrap('BEGIN IMMEDIATE'),
        exclusive: wrap('BEGIN EXCLUSIVE'),
      })
    },
  }
  return database
}
