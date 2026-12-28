'use strict'

const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const {
  root,
  sha256,
  wrapperVersion,
  electronVersion,
} = require('../lib/artifact')

const cache = path.join(root, '.cache')
const electronBase =
  'https://artifacts.electronjs.org/headers/dist/v' + electronVersion + '/'
const inputs = {
  gmssl: {
    file: 'GmSSL-3.2.0.tar.gz',
    url: 'https://codeload.github.com/guanzhi/GmSSL/tar.gz/refs/tags/v3.2.0',
    sha256: 'b0bb50f935c1b35c614ff0a7f235b00520b86a3e9a659a681d77be6dadcb5d6b',
  },
  headers: {
    file: 'node-v38.5.0-headers.tar.gz',
    url: electronBase + 'node-v38.5.0-headers.tar.gz',
    sha256: 'b80f9363ef5ae01ea24fef9b094c7aa92f276994f13da04c4c6dbd0e278afdc7',
  },
  nodeLib: {
    file: 'node.lib',
    url: electronBase + 'x64/node.lib',
    sha256: '875ce74afa6ca8f24019798027eb0b57f6bec63e3f477b9188eac37018dfa474',
  },
}

function requiredInputs(runtime) {
  if (!['win32', 'linux', 'darwin'].includes(process.platform))
    throw new Error('Unsupported platform')
  if (process.platform === 'win32' && process.arch !== 'x64')
    throw new Error('Windows x64 required')
  if (runtime === 'node') return ['gmssl']
  if (runtime !== 'electron')
    throw new Error('Expected node or electron as target')
  return process.platform === 'win32'
    ? ['gmssl', 'headers', 'nodeLib']
    : ['gmssl', 'headers']
}

function verify(name, file = path.join(cache, inputs[name].file)) {
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      'Missing ' + file + '. Run npm run fetch for the selected target.',
    )
  }
  if (sha256(file) !== inputs[name].sha256)
    throw new Error('SHA-256 mismatch for ' + inputs[name].file)
  return file
}

// Patches depend on the full source tree, including build flags and helper files.
function verifiedWrapper() {
  const pkg = require.resolve('better-sqlite3-multiple-ciphers/package.json')
  if (require(pkg).version !== wrapperVersion)
    throw new Error('Expected wrapper ' + wrapperVersion)
  const dir = path.dirname(pkg)
  const hash = crypto.createHash('sha256')
  function visit(relative) {
    for (const name of fs.readdirSync(path.join(dir, relative)).sort()) {
      const child = relative + '/' + name
      const file = path.join(dir, child)
      const stat = fs.lstatSync(file)
      if (stat.isDirectory()) visit(child)
      else if (stat.isFile())
        hash
          .update(child)
          .update('\0')
          .update(fs.readFileSync(file))
          .update('\0')
      else throw new Error('Unsupported file in wrapper sources')
    }
  }
  visit('src')
  visit('deps')
  if (
    hash.digest('hex') !==
    'ccc3f66cc124907b79dfa5a90d0c550fe1bf03304f08b5d5c6dd374cceb39ca6'
  ) {
    throw new Error(
      'Upstream source tree changed. Check package-lock.json and reinstall with npm ci --ignore-scripts.',
    )
  }
  return dir
}
module.exports = { cache, inputs, requiredInputs, verify, verifiedWrapper }
