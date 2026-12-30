'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { test } = require('node:test')
const { name, version } = require('../package.json')
const {
  shouldPublish,
  integrityOf,
  published,
  publishNpm,
} = require('../scripts/ci-release')

const push = {
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REPOSITORY: 'Html5-Jay/better-sqlite3-sm4',
  GITHUB_REF_TYPE: 'tag',
  GITHUB_REF: 'refs/tags/v' + version,
  GITHUB_SHA: 'a'.repeat(40),
}
const manual = {
  ...push,
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  RELEASE_MODE: 'publish',
}

test('branch pushes and manual verification never publish', () => {
  for (const branch of ['main', 'feature']) {
    const ref = {
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF: 'refs/heads/' + branch,
    }
    assert.equal(shouldPublish({ ...push, ...ref }, assert.fail), false)
    assert.throws(() => shouldPublish({ ...manual, ...ref }, assert.fail))
  }
  assert.equal(
    shouldPublish({ ...manual, RELEASE_MODE: 'verify' }, assert.fail),
    false,
  )
})

test('both release triggers require the exact tag and a commit on main', () => {
  for (const env of [push, manual]) {
    const calls = []
    assert.equal(
      shouldPublish(env, (...args) => {
        calls.push(args)
        return env.GITHUB_SHA
      }),
      true,
    )
    assert.deepEqual(calls, [
      ['rev-parse', env.GITHUB_REF + '^{commit}'],
      ['rev-parse', 'HEAD'],
      [
        'merge-base',
        '--is-ancestor',
        env.GITHUB_SHA,
        'refs/remotes/origin/main',
      ],
    ])
    for (const invalid of [
      { GITHUB_REPOSITORY: 'fork/' + name },
      { GITHUB_REF: 'refs/tags/v' + version + '-rc.1' },
      { GITHUB_REF: 'refs/tags/v999.0.1' },
      { GITHUB_EVENT_NAME: 'pull_request' },
    ]) {
      assert.throws(() =>
        shouldPublish({ ...env, ...invalid }, () => env.GITHUB_SHA),
      )
    }
    assert.throws(() => shouldPublish(env, () => 'moved'))
    assert.throws(
      () =>
        shouldPublish(env, (cmd) => {
          if (cmd === 'merge-base') throw new Error('not merged')
          return env.GITHUB_SHA
        }),
      /not merged/,
    )
  }
})

test('the archive, pack digest and checksum sidecar must agree', () => {
  const bytes = Buffer.from('archive fixture')
  const hash = createHash('sha512').update(bytes).digest()
  const digest = hash.toString('hex')
  const sidecar = digest + '  ' + name + '-' + version + '.tgz\n'
  assert.equal(
    integrityOf(bytes, digest, sidecar),
    'sha512-' + hash.toString('base64'),
  )
  assert.throws(
    () => integrityOf(Buffer.from('wrong'), digest, sidecar),
    /Archive/,
  )
  assert.throws(
    () => integrityOf(bytes, digest, sidecar.replace(name, 'other')),
    /checksum/,
  )
})

test('retry only accepts identical npm bytes and fails on registry errors', async (t) => {
  const versions = {}
  let status = 200
  t.mock.method(global, 'fetch', async (url) => {
    assert.equal(url, 'https://registry.npmjs.org/' + name)
    return Response.json({ name, versions }, { status })
  })
  assert.equal(await published('sha512-fixture'), false)
  versions[version] = { dist: { integrity: 'sha512-fixture' } }
  assert.equal(await published('sha512-fixture'), true)
  await assert.rejects(published('sha512-other'), /Different archive/)
  for (status of [403, 404, 503]) {
    await assert.rejects(published('sha512-fixture'), /registry HTTP/)
  }
})

test('a slow npm listing and a later retry upload the archive only once', async (t) => {
  const integrity = 'sha512-fixture'
  const versions = {}
  t.mock.method(global, 'fetch', async () => Response.json({ name, versions }))
  const upload = t.mock.fn()
  let elapsed = 0
  await publishNpm(integrity, upload, (ms) => {
    elapsed += ms
    if (elapsed >= 180_000) versions[version] = { dist: { integrity } }
  })
  assert.equal(elapsed, 180_000)
  assert.equal(upload.mock.callCount(), 1)
  await publishNpm(integrity, assert.fail, assert.fail)
})

test('a missing npm version times out without another upload', async (t) => {
  t.mock.method(global, 'fetch', async () => Response.json({ name, versions: {} }))
  const upload = t.mock.fn()
  let elapsed = 0
  await assert.rejects(
    publishNpm('sha512-fixture', upload, (ms) => {
      elapsed += ms
      assert.ok(elapsed <= 360_000)
    }),
    /re-run failed jobs/,
  )
  assert.equal(elapsed, 360_000)
  assert.equal(upload.mock.callCount(), 1)
})

test('a conflicting npm digest during propagation fails immediately', async (t) => {
  const versions = {}
  t.mock.method(global, 'fetch', async () => Response.json({ name, versions }))
  const upload = () => {
    versions[version] = { dist: { integrity: 'sha512-other' } }
  }
  await assert.rejects(
    publishNpm('sha512-fixture', upload, assert.fail),
    /Different archive/,
  )
})
