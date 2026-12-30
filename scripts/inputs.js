'use strict'

const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const childProcess = require('node:child_process')
const { root, sha256, wrapperVersion } = require('../lib/artifact')
const { headersVersionFor } = require('../lib/targets')
const pins = {
  node: require('./node-headers.json'),
  electron: require('./electron-headers.json'),
}
const cache = path.join(root, '.cache')
const gmssl = {
  file: 'GmSSL-3.2.0.tar.gz',
  url: 'https://codeload.github.com/guanzhi/GmSSL/tar.gz/refs/tags/v3.2.0',
  sha256: 'b0bb50f935c1b35c614ff0a7f235b00520b86a3e9a659a681d77be6dadcb5d6b',
}

function requiredInputs(
  target,
  platform = process.platform,
  arch = process.arch,
) {
  if (!['win32', 'linux', 'darwin'].includes(platform))
    throw new Error('Unsupported platform')
  if (platform === 'win32' && arch !== 'x64')
    throw new Error('Windows x64 required')
  const { runtime } = target
  const version = headersVersionFor(target, platform)
  const checksums = pins[runtime]?.[version]
  if (!checksums)
    throw new Error('Missing build inputs for ' + runtime + ' ' + version)
  const node = runtime === 'node'
  const base = node
    ? 'https://nodejs.org/dist/v' + version + '/'
    : 'https://artifacts.electronjs.org/headers/dist/v' + version + '/'
  const file = 'node-v' + version + '-headers.tar.gz'
  const inputs = {
    gmssl,
    headers: {
      file,
      url: base + file,
      sha256: checksums.headers,
      directory: node ? 'node-v' + version : 'node_headers',
    },
  }
  if (platform === 'win32') {
    inputs.nodeLib = {
      file: runtime + '-v' + version + '-win-x64.lib',
      url: base + (node ? 'win-x64/node.lib' : 'x64/node.lib'),
      sha256: checksums.nodeLib,
    }
  }
  return inputs
}

function verify(input, file = path.join(cache, input.file)) {
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      'Missing ' + file + '. Run npm run fetch for the selected target.',
    )
  }
  if (sha256(file) !== input.sha256)
    throw new Error('SHA-256 mismatch for ' + input.file)
  return file
}

function extract(archive, destination) {
  // Git Bash's GNU tar treats a drive prefix such as D: as a remote host.
  // Feed the same verified bytes to both passes, with no paths in tar's argv.
  const options = { cwd: destination, input: fs.readFileSync(archive) }
  const listing = childProcess.execFileSync('tar', ['-tzf', '-'], {
    ...options,
    encoding: 'utf8',
  })
  for (const file of listing.trim().split(/\r?\n/)) {
    if (
      path.win32.isAbsolute(file) ||
      file.includes(':') ||
      file.includes('\\') ||
      file.split('/').includes('..')
    ) {
      throw new Error('Unsafe archive entry')
    }
  }
  childProcess.execFileSync('tar', ['-xzf', '-'], {
    ...options,
    stdio: ['pipe', 'inherit', 'inherit'],
  })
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
module.exports = { cache, requiredInputs, verify, extract, verifiedWrapper }
