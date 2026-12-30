'use strict'

// Pack once. Only the archive that passes the clean consumer test is released.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { root } = require('../lib/artifact')
const { checkBuilds } = require('./check-builds')
const pkg = require('../package.json')

function checkFiles(files, builds) {
  const allowed = new Set([
    'package.json',
    'README.md',
    'LICENSE',
    ...builds,
    ...pkg.files.filter((file) => !file.includes('*')),
    ...fs
      .readdirSync(path.join(root, 'lib'))
      .filter((n) => n.endsWith('.js'))
      .map((n) => 'lib/' + n),
    ...fs
      .readdirSync(path.join(root, 'native'))
      .filter((n) => /\.[ch]$/.test(n))
      .map((n) => 'native/' + n),
    ...fs
      .readdirSync(path.join(root, 'licenses'))
      .filter((n) => n.endsWith('.txt'))
      .map((n) => 'licenses/' + n),
  ])
  assert.deepEqual(
    files.map((entry) => entry.path).sort(),
    [...allowed].sort(),
    'Unexpected npm package contents',
  )
}

function npm(cwd, args) {
  return execFileSync(
    process.execPath,
    [process.env.npm_execpath, ...args, '--offline', '--no-audit', '--no-fund'],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
}

function testInstall(archive, release, electron) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm4-install-'))
  try {
    fs.writeFileSync(path.join(temp, 'package.json'), '{"private":true}')
    npm(temp, [
      'install',
      '--ignore-scripts',
      '--no-save',
      '--package-lock=false',
      archive,
    ])
    const folder = path.join(temp, 'node_modules', pkg.name)
    const installed = JSON.parse(
      fs.readFileSync(path.join(folder, 'package.json'), 'utf8'),
    )
    assert.equal(installed.name, pkg.name)
    assert.equal(installed.version, pkg.version)
    assert.deepEqual(
      fs.readFileSync(path.join(folder, 'README.md')),
      fs.readFileSync(path.join(root, 'README.md')),
      'Installed package README differs from the release source',
    )
    checkBuilds(release, path.join(folder, 'build'))
    const cli = path.join(temp, 'consumer.cjs')
    fs.copyFileSync(path.join(root, 'test/consumer.cjs'), cli)
    execFileSync(process.execPath, ['--expose-gc', cli], {
      cwd: temp,
      stdio: 'inherit',
      env: { ...process.env, NODE_PATH: '' },
    })
    if (electron) {
      const electronEnv = {
        ...process.env,
        NODE_PATH: '',
        ELECTRON_RUN_AS_NODE: '1',
      }
      execFileSync(electron, [cli], {
        cwd: temp,
        stdio: 'inherit',
        env: electronEnv,
      })
      const interop = path.join(temp, 'interop.cjs')
      fs.copyFileSync(path.join(root, 'test/interop.cjs'), interop)
      const data = {
        file: path.join(temp, 'interop.sqlite'),
        key: randomBytes(32).toString('hex'),
        databaseId: randomUUID(),
      }
      for (const [step, runtime] of [
        process.execPath,
        electron,
        process.execPath,
      ].entries()) {
        execFileSync(runtime, [interop], {
          cwd: temp,
          stdio: ['pipe', 'inherit', 'inherit'],
          input: JSON.stringify({ ...data, step }),
          env:
            runtime === electron
              ? electronEnv
              : { ...process.env, NODE_PATH: '' },
        })
      }
      console.log('Node.js → Electron → Node.js round trip passed')
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

function testPackage() {
  if (!process.env.npm_execpath) throw new Error('Run npm run test:package')
  const release = process.argv.includes('--release')
  const builds = checkBuilds(release)
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm4-pack-'))
  try {
    const [result] = JSON.parse(
      npm(root, ['pack', '--json', '--pack-destination', temp]),
    )
    const archive = path.join(temp, result.filename)
    assert.equal(result.filename, pkg.name + '-' + pkg.version + '.tgz')
    checkFiles(result.files, builds)
    const bytes = fs.readFileSync(archive)
    assert.equal(
      result.integrity,
      'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    )
    testInstall(archive, release)
    if (release) {
      const dist = path.join(root, 'dist')
      fs.mkdirSync(dist, { recursive: true })
      fs.copyFileSync(archive, path.join(dist, result.filename))
      fs.writeFileSync(
        path.join(dist, result.filename + '.sha512'),
        createHash('sha512').update(bytes).digest('hex') +
          '  ' +
          result.filename +
          '\n',
      )
    }
    console.log(
      'Verified ' +
        result.filename +
        ' (' +
        result.entryCount +
        ' files, ' +
        result.size +
        ' bytes)',
    )
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

if (require.main === module) testPackage()
module.exports = { checkFiles, testInstall }
