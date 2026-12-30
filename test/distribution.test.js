'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const {
  buildInfo,
  artifactDir,
  verifyArtifact,
  root,
  formatVersion,
} = require('../lib/artifact')
const {
  checkRuntime,
  targets,
  targetFor,
  headersVersionFor,
} = require('../lib/targets')
const { checkBuilds, releaseHosts } = require('../scripts/check-builds')
const { checkFiles } = require('../scripts/test-package')
const {
  requiredInputs,
  verify,
  extract,
  verifiedWrapper,
} = require('../scripts/inputs')
const { runtimeInput, versionsFor } = require('../scripts/ci-electron')
const matrix = require('../scripts/ci-matrix')
const pkg = require('../package.json')

const expected = {
  node: { 22: '127', 24: '137', 26: '147' },
  electron: {
    38: '139',
    39: '140',
    40: '143',
    41: '145',
    42: '146',
    43: '148',
    44: '149',
    45: '150',
  },
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm4-abi-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('selects only the supported stable runtime / major / ABI combinations', () => {
  for (const [runtime, abis] of Object.entries(expected)) {
    for (const [major, modules] of Object.entries(abis)) {
      const target = targetFor(runtime, major)
      for (const suffix of ['.0.0', '.5.0', '.11.23']) {
        const node = runtime === 'node' ? major + suffix : '24.22.0'
        const versions = { node, modules }
        if (runtime === 'electron') versions.electron = major + suffix
        assert.equal(checkRuntime(runtime, versions), target)
        assert.equal(target.dir, runtime + '-abi-' + modules)
        assert.equal(
          artifactDir(target, 'linux', 'x64'),
          path.join(root, 'build', 'linux-x64', target.dir),
        )
        assert.equal(buildInfo(target).runtimeVersion, major)
        assert.throws(
          () => checkRuntime(runtime, { ...versions, modules: '999' }),
          /Unsupported runtime/,
        )
      }
    }
  }
  assert.equal(
    checkRuntime('electron', {
      node: '22.18.0',
      electron: '38.0.0',
      modules: '139',
    }),
    checkRuntime('electron', {
      node: '22.22.0',
      electron: '38.8.6',
      modules: '139',
    }),
  )
})

test('does not fall back to another major, embedded Node, or prerelease', () => {
  for (const [runtime, versions] of [
    ['node', { node: '20.20.0', modules: '115' }],
    ['node', { node: '23.0.0', modules: '131' }],
    ['node', { node: '25.0.0', modules: '141' }],
    ['node', { node: '27.0.0', modules: '147' }],
    ['node', { node: '22.1.0', modules: '137' }],
    ['node', { node: '22.1.0', electron: '38.0.0', modules: '127' }],
    ['node', { node: '24.0.0-rc.1', modules: '137' }],
    ['node', { node: '22', modules: '127' }],
    ['electron', { node: '22.0.0', modules: '139' }],
    ['electron', { electron: '37.10.3', modules: '136' }],
    ['electron', { electron: '38.5.0', modules: '127' }],
    ['electron', { electron: '38.5.0', modules: '140' }],
    ['electron', { electron: '38.0.0-beta.1', modules: '139' }],
    ['electron', { electron: '46.0.0', modules: '150' }],
  ]) {
    assert.throws(
      () => checkRuntime(runtime, versions),
      /Unsupported runtime.*ABI/,
    )
  }
  assert.throws(() => targetFor('electron', '..'), /Unsupported build target/)
})

test('release slots, npm engines and lockfile agree', () => {
  assert.equal(formatVersion, 1)
  assert.equal(
    pkg.engines.node,
    Object.keys(expected.node)
      .map((v) => v + '.x')
      .join(' || '),
  )
  const lock = require('../package-lock.json')
  assert.equal(lock.version, pkg.version)
  assert.equal(lock.packages[''].version, pkg.version)
  assert.deepEqual(lock.packages[''].engines, pkg.engines)
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies)
  assert.equal(targets.length, 11)
  assert.equal(new Set(targets.map((t) => t.dir)).size, 11)
})

test('each build and install matrix covers all 33 slots exactly once', () => {
  const hosts = {
    'ubuntu-22.04': 'linux-x64',
    'windows-2022': 'win32-x64',
    'macos-15': 'darwin-arm64',
  }
  const artifacts = new Set()
  const slots = []
  for (const { os, label, nodes, electrons } of matrix) {
    const artifact = os + '-' + label
    assert.ok(!artifacts.has(artifact))
    artifacts.add(artifact)
    if (os !== 'macos-15') assert.equal(nodes.length + electrons.length, 1)
    for (const [runtime, majors] of [
      ['node', nodes],
      ['electron', electrons],
    ]) {
      for (const major of majors) {
        const { dir } = targetFor(runtime, major)
        slots.push(hosts[os] + '/' + dir)
      }
    }
  }
  assert.deepEqual(
    slots.sort(),
    releaseHosts
      .flatMap((host) => targets.map((t) => host + '/' + t.dir))
      .sort(),
  )
  const mac = matrix.filter((job) => job.os === 'macos-15')
  assert.equal(mac.length, 1)
  assert.deepEqual(mac[0].nodes, Object.keys(expected.node))
  assert.deepEqual(mac[0].electrons, Object.keys(expected.electron))
})

test('Windows Electron 42 uses the MSVC fix without raising the minimum runtime', () => {
  const target = targetFor('electron', '42')
  assert.equal(
    checkRuntime('electron', { electron: '42.0.0', modules: '146' }),
    target,
  )
  assert.ok(versionsFor('42').includes('42.0.0'))
  assert.ok(versionsFor('42').includes('42.3.0'))
  const windows = requiredInputs(target, 'win32', 'x64')
  assert.equal(windows.headers.file, 'node-v42.3.0-headers.tar.gz')
  assert.equal(windows.nodeLib.file, 'electron-v42.3.0-win-x64.lib')
  assert.equal(buildInfo(target, 'win32', 'x64').headersVersion, '42.3.0')
  for (const [platform, arch] of [
    ['linux', 'x64'],
    ['darwin', 'arm64'],
  ]) {
    const inputs = requiredInputs(target, platform, arch)
    assert.equal(inputs.headers.file, 'node-v42.0.0-headers.tar.gz')
    assert.equal(buildInfo(target, platform, arch).headersVersion, '42.0.0')
  }
})

test('Node builds use the minimum headers and import library even on newer hosts', () => {
  const pins = require('../scripts/node-headers.json')
  const versions = Object.keys(expected.node).map((major) => major + '.0.0')
  assert.deepEqual(Object.keys(pins).sort(), versions)
  assert.ok(pkg.files.includes('scripts/node-headers.json'))
  for (const [major, modules] of Object.entries(expected.node)) {
    const version = major + '.0.0'
    const target = checkRuntime('node', { node: major + '.1.0', modules })
    assert.equal(checkRuntime('node', { node: version, modules }), target)
    const base = 'https://nodejs.org/dist/v' + version + '/'
    const file = 'node-v' + version + '-headers.tar.gz'
    for (const host of releaseHosts) {
      const [platform, arch] = host.split('-')
      const { headers, nodeLib } = requiredInputs(target, platform, arch)
      assert.equal(buildInfo(target, platform, arch).headersVersion, version)
      assert.equal(headers.directory, 'node-v' + version)
      assert.equal(headers.url, base + file)
      assert.equal(headers.file, file)
      assert.equal(headers.sha256, pins[version].headers)
      assert.match(headers.sha256, /^[a-f0-9]{64}$/)
      if (platform === 'win32') {
        assert.equal(nodeLib.file, 'node-v' + version + '-win-x64.lib')
        assert.equal(nodeLib.url, base + 'win-x64/node.lib')
        assert.equal(nodeLib.sha256, pins[version].nodeLib)
        assert.match(nodeLib.sha256, /^[a-f0-9]{64}$/)
      } else assert.equal(nodeLib, undefined)
    }
  }
})

test('versioned inputs are pinned and distinguish every Electron cache entry', () => {
  const filenames = new Set()
  const headerVersions = new Set()
  const versions = []
  for (const target of targets) {
    if (target.runtime !== 'electron') continue
    const inputs = requiredInputs(target, 'win32', 'x64')
    assert.equal(inputs.headers.directory, 'node_headers')
    const windowsVersion = headersVersionFor(target, 'win32')
    assert.equal(
      inputs.nodeLib.url,
      'https://artifacts.electronjs.org/headers/dist/v' +
        windowsVersion +
        '/x64/node.lib',
    )
    assert.equal(
      inputs.headers.file,
      'node-v' + windowsVersion + '-headers.tar.gz',
    )
    assert.ok(!requiredInputs(target, 'darwin', 'arm64').nodeLib)
    assert.ok(!requiredInputs(target, 'linux', 'x64').nodeLib)
    assert.throws(() => requiredInputs(target, 'win32', 'arm64'), /Windows x64/)
    for (const input of [inputs.nodeLib, inputs.headers]) {
      assert.match(input.sha256, /^[a-f0-9]{64}$/)
      assert.ok(!filenames.has(input.file))
      filenames.add(input.file)
    }
    const probes = versionsFor(target.major)
    assert.ok(probes.includes(target.major + '.0.0'))
    for (const host of releaseHosts) {
      const [platform, arch] = host.split('-')
      const version = headersVersionFor(target, platform)
      assert.ok(probes.includes(version))
      assert.equal(buildInfo(target, platform, arch).headersVersion, version)
      assert.equal(
        requiredInputs(target, platform, arch).headers.file,
        'node-v' + version + '-headers.tar.gz',
      )
      headerVersions.add(version)
    }
    for (const version of probes) {
      assert.equal(
        checkRuntime('electron', { electron: version, modules: target.abi }),
        target,
      )
      versions.push(version)
      for (const host of releaseHosts) {
        const input = runtimeInput(version, host)
        assert.match(input.sha256, /^[a-f0-9]{64}$/)
        assert.equal(input.file, 'electron-v' + version + '-' + host + '.zip')
      }
    }
  }
  assert.ok(versions.includes('38.5.0'))
  assert.deepEqual(
    versions.sort(),
    Object.keys(require('../scripts/electron-runtimes.json')).sort(),
  )
  assert.deepEqual(
    Object.keys(require('../scripts/electron-headers.json')).sort(),
    [...headerVersions].sort(),
  )
  assert.throws(() => runtimeInput('38.999.0', 'linux-x64'), /Unpinned/)
})

test('invalid download hashes fail before extraction', (t) => {
  const file = path.join(tempDir(t), 'node.lib')
  fs.writeFileSync(file, 'changed')
  assert.throws(
    () =>
      verify(
        requiredInputs(targetFor('electron', '38'), 'win32', 'x64').nodeLib,
        file,
      ),
    /SHA-256 mismatch/,
  )
})

test('tar receives bytes on stdin and rejects unsafe entries before extraction', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'input.tar.gz')
  const bytes = Buffer.from([0x1f, 0x8b, 0x00, 0xff])
  fs.writeFileSync(file, bytes)
  let listing = 'src/\r\nsrc/file.c\r\n'
  const calls = []
  t.mock.method(childProcess, 'execFileSync', (command, args, options) => {
    assert.equal(command, 'tar')
    assert.equal(options.cwd, dir)
    assert.deepEqual(options.input, bytes)
    calls.push(args)
    return listing
  })
  extract(file, dir)
  assert.deepEqual(calls, [
    ['-tzf', '-'],
    ['-xzf', '-'],
  ])
  for (const entry of [
    '../outside',
    'src/../../outside',
    '/abs',
    'D:/abs',
    'D:local',
    'src\\file',
  ]) {
    calls.length = 0
    listing = 'src/file.c\n' + entry + '\n'
    assert.throws(() => extract(file, dir), /Unsafe archive entry/)
    assert.deepEqual(calls, [['-tzf', '-']])
  }
})

test('upstream policy and V8 patch sites match the locked source', (t) => {
  const dir = tempDir(t)
  const source = verifiedWrapper()
  fs.cpSync(path.join(source, 'src'), path.join(dir, 'src'), {
    recursive: true,
  })
  fs.mkdirSync(path.join(dir, 'deps'))
  fs.copyFileSync(
    path.join(source, 'deps/defines.gypi'),
    path.join(dir, 'deps/defines.gypi'),
  )
  require('../scripts/patch-wrapper')(dir)
  const macros = fs.readFileSync(path.join(dir, 'src/util/macros.cpp'), 'utf8')
  assert.match(
    macros,
    /V8_MAJOR_VERSION >= 15\n#define GET_PROTOTYPE\(obj\) \(\(obj\)->GetPrototype\(\)\)/,
  )
  assert.match(
    macros,
    /V8_MAJOR_VERSION >= 15\n#define PROPERTY_HOLDER\(info\) \(info\).Holder\(\)/,
  )
  assert.match(
    fs.readFileSync(path.join(dir, 'src/objects/database.cpp'), 'utf8'),
    /sm4_sqlite_unlock/,
  )
})

// Metadata fixtures only. Never load the synthetic files or include them in a package.
function fixture(base, host, target) {
  const [platform, arch] = host.split('-')
  const dir = path.join(base, host, target.dir)
  fs.mkdirSync(dir, { recursive: true })
  const bytes = Buffer.from('fixture ' + host + '/' + target.dir)
  const info = {
    ...buildInfo(target, platform, arch),
    binarySha256: createHash('sha256').update(bytes).digest('hex'),
  }
  const manifest = path.join(dir, 'manifest.json')
  const addon = path.join(dir, 'better_sqlite3.node')
  fs.writeFileSync(addon, bytes)
  fs.writeFileSync(manifest, JSON.stringify(info))
  return { dir, addon, manifest, info }
}

test('each manifest binds package, source, host, runtime, ABI and binary', (t) => {
  const base = tempDir(t)
  const target = targetFor('electron', '38')
  const { dir, addon, manifest, info } = fixture(base, 'win32-x64', target)
  const expectedInfo = buildInfo(target, 'win32', 'x64')
  assert.equal(verifyArtifact(dir, expectedInfo), addon)
  for (const field of Object.keys(info)) {
    fs.writeFileSync(manifest, JSON.stringify({ ...info, [field]: 'mismatch' }))
    assert.throws(() => verifyArtifact(dir, expectedInfo), /mismatch/)
  }
  fs.writeFileSync(manifest, JSON.stringify(info))
  assert.throws(
    () =>
      verifyArtifact(
        dir,
        buildInfo(targetFor('electron', '39'), 'win32', 'x64'),
      ),
    /mismatch/,
  )
  fs.appendFileSync(addon, 'corrupted')
  assert.throws(() => verifyArtifact(dir, expectedInfo), /mismatch/)
  fs.unlinkSync(addon)
  assert.throws(
    () => verifyArtifact(dir, expectedInfo),
    /Missing native module/,
  )
})

test('local validation requires the active Node ABI, not just any Node build', (t) => {
  const base = tempDir(t)
  const here = process.platform + '-' + process.arch
  const active = checkRuntime('node')
  fixture(
    base,
    here,
    targets.find((target) => target.runtime === 'node' && target !== active),
  )
  assert.throws(() => checkBuilds(false, base), /Missing builds/)
  fixture(base, here, active)
  assert.equal(checkBuilds(false, base).length, 4)
  assert.throws(() => checkBuilds(true, base), /Missing builds/)
})

test('the distribution needs exactly 33 targets, with no old or unexpected files', (t) => {
  const base = tempDir(t)
  for (const host of releaseHosts)
    for (const target of targets) fixture(base, host, target)
  const files = checkBuilds(true, base)
  assert.equal(files.length, 66)
  assert.throws(
    () => checkFiles([{ path: 'docs-local/release.md' }], files),
    /Unexpected npm/,
  )
  const unexpected = path.join(base, 'other-x64')
  fs.mkdirSync(unexpected)
  assert.throws(() => checkBuilds(true, base), /Unexpected native platform/)
  fs.rmdirSync(unexpected)
  const bad = path.join(base, 'win32-x64', 'electron-38.5.0')
  fs.mkdirSync(bad)
  assert.throws(() => checkBuilds(true, base), /Unexpected native target/)
  fs.rmdirSync(bad)
  const extra = path.join(base, 'linux-x64', 'node-abi-127', 'debug.pdb')
  fs.writeFileSync(extra, 'unexpected')
  assert.throws(() => checkBuilds(true, base), /Unexpected native file/)
  fs.unlinkSync(extra)
  fs.rmSync(path.join(base, 'darwin-arm64', 'electron-abi-150'), {
    recursive: true,
  })
  assert.throws(
    () => checkBuilds(true, base),
    /Missing builds: darwin-arm64\/electron-abi-150/,
  )
})
