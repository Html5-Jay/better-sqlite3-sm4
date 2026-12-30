'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { version: packageVersion } = require('../package.json')
const { checkRuntime, headersVersionFor } = require('./targets')
const root = path.resolve(__dirname, '..')
const profile = 'better-sqlite3-sm4'
const formatVersion = 1
const wrapperVersion = '12.11.1'
const cipher = 'sm4gcm'

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function artifactDir(target, platform = process.platform, arch = process.arch) {
  return path.join(root, 'build', platform + '-' + arch, target.dir)
}

function buildInfo(target, platform = process.platform, arch = process.arch) {
  const headersVersion = headersVersionFor(target, platform)
  const inputs = [
    'native/gm_sqlite_codec.c',
    'native/gm_sqlite_codec.h',
    'native/gm_sqlite_selftest.c',
    'native/gm_sqlite_policy.c',
    'native/binding.gyp',
    'scripts/compile.js',
    'scripts/patch-wrapper.js',
    'scripts/inputs.js',
    'scripts/verify-build.js',
    'lib/artifact.js',
    'lib/targets.js',
    'scripts/node-headers.json',
    'scripts/electron-headers.json',
  ]
  const digest = crypto.createHash('sha256')
  for (const file of inputs)
    digest
      .update(file)
      .update('\0')
      .update(sha256(path.join(root, file)))
  return {
    packageVersion,
    profile,
    formatVersion,
    cipher,
    platform,
    arch,
    runtime: target.runtime,
    abi: target.abi,
    runtimeVersion: target.major,
    headersVersion,
    wrapperVersion,
    gmsslVersion: '3.2.0',
    sourceSha256: digest.digest('hex'),
  }
}

function verifyArtifact(dir, expected) {
  const addon = path.join(dir, 'better_sqlite3.node')
  const manifest = path.join(dir, 'manifest.json')
  for (const file of [manifest, addon]) {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(
        'Missing native module for ' +
          expected.platform +
          '-' +
          expected.arch +
          ' ' +
          expected.runtime +
          ' ABI ' +
          expected.abi +
          '. Check the installed package and native files.',
      )
    }
  }
  const info = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  if (
    Object.keys(expected).some((k) => info[k] !== expected[k]) ||
    sha256(addon) !== info.binarySha256
  ) {
    throw new Error(
      'Native build mismatch. Check package integrity or recompile for this runtime.',
    )
  }
  return addon
}

class SqliteError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'SqliteError'
    this.code = code
  }
}

let binding
function loadBinding() {
  if (binding) return binding
  const target = checkRuntime(
    process.versions.electron === undefined ? 'node' : 'electron',
  )
  const native = require(verifyArtifact(artifactDir(target), buildInfo(target)))
  if (
    native.gmSqliteProfile !== profile ||
    native.gmSqliteFormatVersion !== formatVersion
  )
    throw new Error('Unexpected SQLite profile or file format version')
  // Initialize before any native connection can raise a SQLite exception.
  native.setErrorConstructor(SqliteError)
  native.isInitialized = true
  binding = native
  return binding
}

module.exports = {
  root,
  profile,
  formatVersion,
  cipher,
  wrapperVersion,
  sha256,
  artifactDir,
  buildInfo,
  verifyArtifact,
  loadBinding,
}
