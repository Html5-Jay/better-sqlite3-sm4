'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { buildInfo, sha256, checkRuntime } = require('../lib/artifact')
const [runtime, dir] = process.argv.slice(2)

checkRuntime(runtime)
const file = path.join(dir, 'better_sqlite3.node')
const info = buildInfo(runtime)
const native = require(file)
if (
  native.gmSqliteProfile !== info.profile ||
  native.gmSqliteFormatVersion !== info.formatVersion
)
  throw new Error('Unexpected native SQLite profile or file format version')
fs.writeFileSync(
  path.join(dir, 'manifest.json'),
  JSON.stringify(
    {
      ...info,
      binarySha256: sha256(file),
    },
    null,
    2,
  ) + '\n',
  { flag: 'wx' },
)
