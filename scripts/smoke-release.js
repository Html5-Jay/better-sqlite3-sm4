'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { root } = require('../lib/artifact')
const { checkRuntime, targetFor } = require('../lib/targets')
const { name, version } = require('../package.json')
const { testInstall } = require('./test-package')
const { versionsFor, withElectron } = require('./ci-electron')

async function smoke(runtime, major) {
  const target = targetFor(runtime, major)
  const archive = path.join(root, 'dist', name + '-' + version + '.tgz')
  const hash = createHash('sha512')
    .update(fs.readFileSync(archive))
    .digest('hex')
  if (hash !== process.env.PACKAGE_SHA512)
    throw new Error('Unexpected release archive')
  const node = checkRuntime('node')
  if (runtime === 'node') {
    if (node !== target) throw new Error('Unexpected Node.js test target')
    testInstall(archive, true)
    return
  }
  for (const v of versionsFor(major)) {
    await withElectron(v, (executable) =>
      testInstall(archive, true, executable),
    )
  }
}

smoke(...process.argv.slice(2)).catch((err) => {
  console.error(err)
  process.exitCode = 1
})
