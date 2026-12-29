'use strict'

// Only invoked on the GitHub runner. No Electron dependency in consumers.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { cache, requiredInputs } = require('./inputs')
const { fetchVerified } = require('./fetch')
const { targetFor, headersVersionFor } = require('../lib/targets')
const pins = require('./electron-runtimes.json')

function runtimeInput(version, host = process.platform + '-' + process.arch) {
  const sha256 = pins[version]?.[host]
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256))
    throw new Error('Unpinned Electron runtime: ' + version + ' ' + host)
  const file = 'electron-v' + version + '-' + host + '.zip'
  const url =
    'https://github.com/electron/electron/releases/download/v' +
    version +
    '/' +
    file
  return { file, url, sha256 }
}

function versionsFor(major) {
  const target = targetFor('electron', major)
  const versions = Object.keys(pins).filter((v) => v.startsWith(major + '.'))
  if (!versions.includes(target.minimumVersion) || versions.length < 2)
    throw new Error('Incomplete Electron test matrix for ' + major)
  return versions
}

async function withElectron(version, run) {
  const zip = fetchVerified(runtimeInput(version))
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(cache), 'electron-'))
  try {
    await require('extract-zip')(zip, { dir })
    const relative = {
      win32: 'electron.exe',
      linux: 'electron',
      darwin: 'Electron.app/Contents/MacOS/Electron',
    }[process.platform]
    const executable = path.join(dir, relative)
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    const actual = execFileSync(
      executable,
      ['-p', 'process.versions.electron'],
      {
        env,
        encoding: 'utf8',
      },
    ).trim()
    if (actual !== version) throw new Error('Wrong Electron runtime: ' + actual)
    run(executable, env)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function build(major) {
  const target = targetFor('electron', major)
  for (const input of Object.values(requiredInputs(target)))
    fetchVerified(input)
  await withElectron(headersVersionFor(target), (executable, env) => {
    execFileSync(
      process.execPath,
      ['scripts/compile.js', 'electron', major, executable],
      { stdio: 'inherit' },
    )
    execFileSync(executable, ['test/driver.test.js'], { env, stdio: 'inherit' })
  })
}

if (require.main === module) {
  build(process.argv[2]).catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
module.exports = { runtimeInput, versionsFor, withElectron }
