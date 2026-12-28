'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { version: packageVersion } = require('../package.json')
const root = path.resolve(__dirname, '..')
const profile = 'better-sqlite3-sm4'
const formatVersion = 1
const wrapperVersion = '12.11.1'
const electronVersion = '38.5.0'
const cipher = 'sm4gcm'
const targets = {
  node: { abi: '127', runtimeVersion: '22', dir: 'node-abi-127' },
  electron: {
    abi: '139',
    runtimeVersion: electronVersion,
    dir: 'electron-' + electronVersion,
  },
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function artifactDir(
  runtime,
  platform = process.platform,
  arch = process.arch,
) {
  return path.join(root, 'build', platform + '-' + arch, targets[runtime].dir)
}

function buildInfo(runtime, platform = process.platform, arch = process.arch) {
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
  ]
  const digest = crypto.createHash('sha256')
  for (const file of inputs)
    digest
      .update(file)
      .update('\0')
      .update(sha256(path.join(root, file)))
  const { abi, runtimeVersion } = targets[runtime]
  return {
    packageVersion,
    profile,
    formatVersion,
    cipher,
    platform,
    arch,
    runtime,
    abi,
    runtimeVersion,
    wrapperVersion,
    gmsslVersion: '3.2.0',
    sourceSha256: digest.digest('hex'),
  }
}

function checkRuntime(runtime, versions = process.versions) {
  const expected = targets[runtime]
  const version = versions.electron || versions.node.split('.')[0]
  if (
    !expected ||
    version !== expected.runtimeVersion ||
    versions.modules !== expected.abi ||
    Boolean(versions.electron) !== (runtime === 'electron')
  ) {
    throw new Error(
      'Expected Node.js 22 (ABI 127) or Electron ' +
        electronVersion +
        ' (ABI 139) for the selected build',
    )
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
          '. Check supported targets or compile from source.',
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
  const runtime = process.versions.electron ? 'electron' : 'node'
  checkRuntime(runtime)
  const native = require(
    verifyArtifact(artifactDir(runtime), buildInfo(runtime)),
  )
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
  electronVersion,
  targets,
  sha256,
  artifactDir,
  buildInfo,
  checkRuntime,
  verifyArtifact,
  loadBinding,
}
