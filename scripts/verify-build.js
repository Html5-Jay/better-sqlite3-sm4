'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { buildInfo, sha256 } = require('../lib/artifact')
const { checkRuntime } = require('../lib/targets')
const [runtime, expectedDir, host, dir] = process.argv.slice(2)

// This runs inside the target executable, not necessarily the build host's Node.
const target = checkRuntime(runtime)
if (
  target.dir !== expectedDir ||
  process.platform + '-' + process.arch !== host
)
  throw new Error('Target executable does not match the selected native build')

const file = path.join(dir, 'better_sqlite3.node')
const info = buildInfo(target)
const native = require(file)
if (
  native.gmSqliteProfile !== info.profile ||
  native.gmSqliteFormatVersion !== info.formatVersion
)
  throw new Error('Unexpected native SQLite profile or file format version')
fs.writeFileSync(
  path.join(dir, 'manifest.json'),
  JSON.stringify({ ...info, binarySha256: sha256(file) }, null, 2) + '\n',
  { flag: 'wx' },
)
