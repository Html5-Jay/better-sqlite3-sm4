'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { cache, inputs, requiredInputs, verify } = require('./inputs')

fs.mkdirSync(cache, { recursive: true })
for (const name of requiredInputs(process.argv[2] || 'node')) {
  const { file, url } = inputs[name]
  const destination = path.join(cache, file)
  if (!fs.existsSync(destination)) {
    const temp = fs.mkdtempSync(path.join(cache, 'download-'))
    const partial = path.join(temp, file)
    try {
      execFileSync(
        'curl',
        [
          '--fail',
          '--location',
          '--proto',
          '=https',
          '--retry',
          '2',
          '--max-time',
          '180',
          '--output',
          partial,
          url,
        ],
        { stdio: 'inherit' },
      )
      verify(name, partial)
      fs.renameSync(partial, destination)
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }
  verify(name)
  console.log('SHA-256 OK  ' + file)
}
