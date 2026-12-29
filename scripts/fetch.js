'use strict'

const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { cache, requiredInputs, verify } = require('./inputs')
const { checkRuntime, targetFor } = require('../lib/targets')

function fetchVerified(input) {
  fs.mkdirSync(cache, { recursive: true })
  const destination = path.join(cache, input.file)
  if (!fs.existsSync(destination)) {
    const temp = fs.mkdtempSync(path.join(cache, 'download-'))
    const partial = path.join(temp, input.file)
    try {
      execFileSync(
        'curl',
        [
          '--fail',
          '--location',
          '--proto',
          '=https',
          '--retry',
          '3',
          '--retry-all-errors',
          '--max-time',
          '300',
          '--output',
          partial,
          input.url,
        ],
        { stdio: 'inherit' },
      )
      verify(input, partial)
      fs.renameSync(partial, destination)
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }
  verify(input)
  console.log('SHA-256 OK  ' + input.file)
  return destination
}

if (require.main === module) {
  const [runtime = 'node', major, ...extra] = process.argv.slice(2)
  if (extra.length || (runtime === 'node' && major !== undefined))
    throw new Error('Usage: node scripts/fetch.js [node | electron <major>]')
  const target =
    runtime === 'node' ? checkRuntime('node') : targetFor(runtime, major)
  for (const input of Object.values(requiredInputs(target)))
    fetchVerified(input)
}
module.exports = { fetchVerified }
