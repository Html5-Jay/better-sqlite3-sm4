'use strict'

const fs = require('node:fs')
const path = require('node:path')

function stat(name, optional = false) {
  const info = fs.lstatSync(name, { bigint: true, throwIfNoEntry: !optional })
  if (info && (!info.isFile() || info.nlink !== 1n)) {
    throw new Error('Expected a regular single-link database file')
  }
  return info
}
function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino
}

// Use a private application-owned directory. These checks detect accidental
// replacement, but cannot serialize access by a hostile filesystem writer.
function openFile(filename, create) {
  if (
    typeof filename !== 'string' ||
    !filename ||
    filename !== filename.trim() ||
    filename.includes('\0') ||
    filename === ':memory:' ||
    /^file:/i.test(filename) ||
    /[\\/]$/.test(filename) ||
    ['.', '..'].includes(path.basename(filename))
  ) {
    throw new TypeError('Expected a local database filename')
  }
  const directory = fs.realpathSync(path.dirname(filename))
  const parent = fs.lstatSync(directory, { bigint: true })
  const file = path.join(directory, path.basename(filename))
  function checkSidecars(exclusive) {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (stat(file + suffix, true) && exclusive)
        throw new Error('Existing SQLite sidecar')
    }
  }
  checkSidecars(create)
  if (create) fs.closeSync(fs.openSync(file, 'wx', 0o600))
  const original = stat(file)
  if (!create && (original.size === 0n || original.size % 4096n !== 0n)) {
    throw new Error('Expected a nonempty database with 4096-byte pages')
  }
  return {
    path: file,
    assertIdentity() {
      if (
        !sameFile(parent, fs.lstatSync(directory, { bigint: true })) ||
        !sameFile(original, stat(file))
      ) {
        throw new Error('Database file or directory was replaced')
      }
      checkSidecars(false)
    },
  }
}
module.exports = { openFile }
