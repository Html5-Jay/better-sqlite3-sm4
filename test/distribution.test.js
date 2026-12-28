'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {
  checkRuntime,
  buildInfo,
  artifactDir,
  targets,
} = require('../lib/artifact')
const { checkBuilds, releaseHosts } = require('../scripts/check-builds')
const { checkFiles } = require('../scripts/test-package')

test('selects supported Node and Electron ABIs separately', () => {
  checkRuntime('node', { node: '22.22.1', modules: '127' })
  checkRuntime('electron', {
    node: '22.20.0',
    electron: '38.5.0',
    modules: '139',
  })
  for (const versions of [
    { node: '20.1.0', modules: '115' },
    { node: '22.22.1', modules: '139' },
    { node: '22.22.1', electron: '38.5.0', modules: '139' },
  ]) {
    assert.throws(() => checkRuntime('node', versions), /Expected Node/)
  }
  assert.throws(
    () =>
      checkRuntime('electron', {
        node: '22.20.0',
        electron: '38.4.0',
        modules: '139',
      }),
    /Expected Node/,
  )
  assert.throws(
    () =>
      checkRuntime('electron', {
        node: '22.20.0',
        electron: '38.5.0',
        modules: '127',
      }),
    /Expected Node/,
  )
})

test('incomplete platform sets, mixed manifests and altered native files cannot ship', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm4-release-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  assert.throws(() => checkBuilds(true, temp), /Missing builds/)
  const host = process.platform + '-' + process.arch
  const dir = path.join(temp, host, targets.node.dir)
  fs.cpSync(artifactDir('node'), dir, { recursive: true })
  assert.equal(checkBuilds(false, temp).length, 2)
  assert.throws(
    () => checkBuilds(true, temp),
    /Missing builds|Unexpected native platform/,
  )
  const manifest = path.join(dir, 'manifest.json')
  const info = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  for (const name of Object.keys(buildInfo('node'))) {
    fs.writeFileSync(manifest, JSON.stringify({ ...info, [name]: 'mismatch' }))
    assert.throws(() => checkBuilds(false, temp), /mismatch/)
  }
  fs.writeFileSync(manifest, JSON.stringify(info))
  fs.appendFileSync(path.join(dir, 'better_sqlite3.node'), 'broken')
  assert.throws(() => checkBuilds(false, temp), /mismatch/)
})

test('a complete matrix requires two verified modules for each release host', (t) => {
  // These are only metadata fixtures. Never load or package these dummy files.
  const { createHash } = require('node:crypto')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm4-matrix-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  for (const host of releaseHosts) {
    const [platform, arch] = host.split('-')
    for (const runtime of Object.keys(targets)) {
      const dir = path.join(temp, host, targets[runtime].dir)
      fs.mkdirSync(dir, { recursive: true })
      const data = Buffer.from(host + runtime)
      fs.writeFileSync(path.join(dir, 'better_sqlite3.node'), data)
      fs.writeFileSync(
        path.join(dir, 'manifest.json'),
        JSON.stringify({
          ...buildInfo(runtime, platform, arch),
          binarySha256: createHash('sha256').update(data).digest('hex'),
        }),
      )
    }
  }
  const files = checkBuilds(true, temp)
  assert.equal(files.length, 12)
  assert.throws(() => checkFiles([{ path: '.env' }], files), /Unexpected npm/)
  fs.mkdirSync(path.join(temp, 'other-x64'))
  assert.throws(() => checkBuilds(true, temp), /Unexpected native platform/)
})
