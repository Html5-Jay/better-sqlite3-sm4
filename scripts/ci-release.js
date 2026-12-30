'use strict'

// No dependencies or npm credentials are installed in the publishing jobs.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const { targets } = require('../lib/targets')
const { name, version } = require('../package.json')

const repository = 'Html5-Jay/better-sqlite3-sm4'
const registry = 'https://registry.npmjs.org/'
const tag = 'v' + version
const stable = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const filename = name + '-' + version + '.tgz'
const archive = 'dist/' + filename
const checksum = archive + '.sha512'

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function shouldPublish(env, runGit = git) {
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    if (env.RELEASE_MODE === 'verify') return false
    assert.equal(env.RELEASE_MODE, 'publish')
  } else {
    assert.equal(env.GITHUB_EVENT_NAME, 'push')
    if (env.GITHUB_REF_TYPE !== 'tag') return false
  }
  assert.equal(env.GITHUB_REPOSITORY, repository)
  assert.equal(name, 'better-sqlite3-sm4')
  assert.match(tag, stable)
  assert.equal(env.GITHUB_REF, 'refs/tags/' + tag)
  assert.equal(
    runGit('rev-parse', env.GITHUB_REF + '^{commit}'),
    env.GITHUB_SHA,
  )
  assert.equal(runGit('rev-parse', 'HEAD'), env.GITHUB_SHA)
  runGit(
    'merge-base',
    '--is-ancestor',
    env.GITHUB_SHA,
    'refs/remotes/origin/main',
  )
  return true
}

function integrityOf(bytes, expected, sidecar) {
  const hash = createHash('sha512').update(bytes).digest()
  assert.equal(hash.toString('hex'), expected, 'Archive differs from pack')
  assert.equal(
    sidecar,
    expected + '  ' + filename + '\n',
    'Invalid checksum file',
  )
  return 'sha512-' + hash.toString('base64')
}

// Treat a network error or an unexpected registry response as a failure.
// A retry may reuse an already published version only if the bytes match.
async function published(integrity) {
  const response = await fetch(registry + name, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw new Error('npm registry HTTP ' + response.status)
  const pkg = await response.json()
  assert.equal(pkg.name, name)
  const existing = pkg.versions[version]
  if (!existing) return false
  assert.equal(
    existing.dist.integrity,
    integrity,
    'Different archive already on npm',
  )
  return true
}

// The registry may take several minutes to list a successful upload. Both
// jobs must see the original digest, even when they hit different replicas.
async function waitForPublication(integrity, sleep = delay) {
  const interval = 15_000
  const maxWait = 6 * 60_000
  for (let waited = 0; waited <= maxWait; waited += interval) {
    if (waited > 0) await sleep(interval)
    if (await published(integrity)) return
    if (waited < maxWait && waited % 60_000 === 0) {
      console.log('Waiting for npm to list ' + name + '@' + version)
    }
  }
  throw new Error(
    'npm has not confirmed the archive. Check the registry, then re-run failed jobs with the original archive.',
  )
}

async function publishNpm(integrity, run = execFileSync, sleep = delay) {
  if (await published(integrity)) {
    console.log('Identical npm archive already published')
    return
  }
  run(
    'npm',
    [
      'publish',
      './' + archive,
      '--ignore-scripts',
      '--access',
      'public',
      '--provenance',
      '--registry=' + registry,
    ],
    { stdio: 'inherit' },
  )
  await waitForPublication(integrity, sleep)
}

function releaseNotes() {
  const previous = git('tag', '--merged', 'HEAD^', '--sort=-version:refname')
    .split('\n')
    .find((v) => v !== tag && stable.test(v))
  const range = previous ? previous + '..HEAD' : 'HEAD'
  const changes = git('log', '--no-merges', '--format=- %s (%h)', range)
  const majors = (runtime) =>
    targets
      .filter((t) => t.runtime === runtime)
      .map((t) => t.major + '.x')
      .join('、')
  return [
    '安装 `npm install ' + name + '@' + version + '`',
    '',
    '预编译模块支持 Windows x64、Linux x64（glibc）和 macOS arm64。',
    '',
    '- Node.js ' + majors('node'),
    '- Electron ' + majors('electron'),
    '',
    '## 更新记录',
    '',
    changes,
    '',
    '[npm 上的版本](https://www.npmjs.com/package/' +
      name +
      '/v/' +
      version +
      ')',
  ].join('\n')
}

function gh(...args) {
  return execFileSync('gh', ['release', ...args, '--repo', repository], {
    encoding: 'utf8',
  }).trim()
}

function githubRelease() {
  // A draft allows a failed upload to resume without replacing public assets.
  const releases = JSON.parse(
    gh('list', '--json', 'tagName,isDraft', '--limit', '100'),
  )
  if (!releases.some((r) => r.tagName === tag)) {
    gh(
      'create',
      tag,
      '--verify-tag',
      '--draft',
      '--title',
      tag,
      '--notes',
      releaseNotes(),
    )
  }
  const info = JSON.parse(gh('view', tag, '--json', 'assets,isDraft'))
  for (const file of [archive, checksum]) {
    const asset = info.assets.find((a) => 'dist/' + a.name === file)
    if (!asset) {
      gh('upload', tag, file)
    } else {
      const digest = createHash('sha256')
        .update(fs.readFileSync(file))
        .digest('hex')
      assert.equal(
        asset.digest,
        'sha256:' + digest,
        'Different release asset: ' + file,
      )
    }
  }
  if (info.isDraft) gh('edit', tag, '--draft=false')
  console.log(gh('view', tag, '--json', 'url', '--jq', '.url'))
}

async function main(command) {
  const publish = shouldPublish(process.env)
  if (command === 'plan') {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'publish=' + publish + '\n')
    return
  }
  assert.ok(publish, 'Publication requires a version tag on main')
  const integrity = integrityOf(
    fs.readFileSync(archive),
    process.env.PACKAGE_SHA512,
    fs.readFileSync(checksum, 'utf8'),
  )
  if (command === 'npm') return publishNpm(integrity)
  assert.equal(command, 'github')
  await waitForPublication(integrity)
  githubRelease()
}

if (require.main === module) {
  main(process.argv[2]).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
module.exports = { shouldPublish, integrityOf, published, publishNpm }
