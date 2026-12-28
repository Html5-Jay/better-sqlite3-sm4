'use strict'

// Fixed public test vector, generated outside the native implementation.
// Only this synthetic page uses deterministic salt and nonce values.
const { hkdf, sm4 } = require('sm-crypto-v2')

function be32(value) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}

module.exports = function emptyPage({ unversioned = false } = {}) {
  const key = Buffer.alloc(32, 0x42)
  const databaseId = '123e4567-e89b-42d3-a456-426614174000'
  const id = Buffer.from(databaseId.replaceAll('-', ''), 'hex')
  const salt = Buffer.alloc(16, 0x23)
  const writeSalt = Buffer.alloc(32, 0x45)
  const iv = Buffer.alloc(12, 0x45)
  // Deliberately independent of package.json and the native constants.
  const domain = unversioned ? 'better-sqlite3-sm4' : 'sqlite.sm4'
  const marker = unversioned
    ? Buffer.from('SM4G')
    : Buffer.from([0x53, 0x4d, 0x34, 0x01])
  const bytes = Buffer.alloc(4096)
  salt.copy(bytes)
  bytes.writeUInt16BE(4096, 16)
  Buffer.from([1, 1, 80, 64, 32, 32]).copy(bytes, 18)
  for (const [offset, n] of [
    [24, 1],
    [28, 1],
    [44, 4],
    [56, 1],
    [92, 1],
    [96, 3051002],
  ])
    bytes.writeUInt32BE(n, offset)
  bytes[100] = 13
  bytes.writeUInt16BE(4016, 105)
  const dbKey = hkdf(key, salt, Buffer.from(domain + '.db'), 32)
  const pageKey = hkdf(
    dbKey,
    writeSalt,
    Buffer.concat([
      Buffer.from(domain + '.page'),
      be32(1),
      be32(4096),
    ]),
    16,
  )
  const aad = Buffer.concat([
    Buffer.from(domain + '.aad'),
    salt,
    id,
    be32(1),
    be32(4096),
    bytes.subarray(16, 24),
    marker,
    writeSalt,
  ])
  const output = sm4.encrypt(bytes.subarray(24, 4016), pageKey, {
    mode: 'gcm',
    padding: 'none',
    output: 'array',
    iv,
    associatedData: aad,
  })
  return {
    key,
    databaseId,
    bytes: Buffer.concat([
      bytes.subarray(0, 24),
      Buffer.from(output.output),
      writeSalt,
      iv,
      Buffer.from(output.tag),
      id,
      marker,
    ]),
  }
}
