'use strict'

// Keep the native handle private across statements, transaction receivers,
// chainable calls and iterators. SQL restrictions are also enforced in C.
module.exports = function wrapConnection(database, assertIdentity, formatVersion) {
  const assertActive = () => {
    if (!database.open) throw new Error('Database is closed')
    assertIdentity()
  }
  const facade = Object.create(null)
  facade.formatVersion = formatVersion
  function wrapStatement(statement) {
    const result = Object.create(null)
    for (const name of ['run', 'get', 'all', 'columns'])
      result[name] = (...args) => {
        assertActive()
        return statement[name](...args)
      }
    for (const name of ['bind', 'pluck', 'expand', 'raw', 'safeIntegers'])
      result[name] = (...args) => {
        assertActive()
        statement[name](...args)
        return result
      }
    result.iterate = (...args) => {
      assertActive()
      const iterator = statement.iterate(...args)
      return Object.freeze({
        next(...values) {
          assertActive()
          return iterator.next(...values)
        },
        return(...values) {
          assertActive()
          return iterator.return(...values)
        },
        [Symbol.iterator]() {
          return this
        },
      })
    }
    Object.defineProperty(result, 'database', {
      value: facade,
      enumerable: true,
    })
    return Object.freeze(result)
  }
  facade.prepare = (sql) => {
    assertActive()
    return wrapStatement(database.prepare(sql))
  }
  facade.exec = (sql) => {
    assertActive()
    database.exec(sql)
    return facade
  }
  facade.pragma = (...args) => {
    assertActive()
    return database.pragma(...args)
  }
  facade.defaultSafeIntegers = (...args) => {
    assertActive()
    database.defaultSafeIntegers(...args)
    return facade
  }
  facade.transaction = (callback) => {
    assertActive()
    if (typeof callback !== 'function')
      throw new TypeError('Expected a transaction function')
    const transaction = database.transaction((...args) => {
      assertActive()
      const value = callback.apply(facade, args)
      if (value && typeof value.then === 'function')
        throw new TypeError('SQLite transactions must be synchronous')
      return value
    })
    const run = (...args) => {
      assertActive()
      return transaction(...args)
    }
    for (const name of ['deferred', 'immediate', 'exclusive'])
      run[name] = (...args) => {
        assertActive()
        return transaction[name](...args)
      }
    return Object.freeze(run)
  }
  for (const name of ['open', 'readonly', 'inTransaction'])
    Object.defineProperty(facade, name, {
      get: () => {
        if (!database.open) return false
        assertActive()
        return database[name]
      },
      enumerable: true,
    })
  facade.close = () => {
    if (database.open) database.close()
  }
  return Object.freeze(facade)
}
