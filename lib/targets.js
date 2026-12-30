'use strict'

// Only these stable runtime/major/ABI combinations have release slots.
// Electron embeds Node.js but does not use the standalone Node.js addon.
const targets = [
  ['node', '22', '127'],
  ['node', '24', '137'],
  ['node', '26', '147'],
  ['electron', '38', '139'],
  ['electron', '39', '140'],
  ['electron', '40', '143'],
  ['electron', '41', '145'],
  ['electron', '42', '146'],
  ['electron', '43', '148'],
  ['electron', '44', '149'],
  ['electron', '45', '150'],
].map(([runtime, major, abi]) =>
  Object.freeze({
    runtime,
    major,
    abi,
    dir: runtime + '-abi-' + abi,
    minimumVersion: major + '.0.0',
  }),
)
Object.freeze(targets)

// Newer Node 24/26 ObjectWrap headers remove cleanup hooks during GC.
// The original runtimes can abort when GC runs without an active context.
function headersVersionFor(target, platform = process.platform) {
  // Electron 42.3.0 fixes a GCC/Clang-only intrinsic in cppgc/heap.h for MSVC.
  if (
    platform === 'win32' &&
    target.runtime === 'electron' &&
    target.major === '42'
  )
    return '42.3.0'
  return target.minimumVersion
}

function targetFor(runtime, major) {
  const target = targets.find((t) => t.runtime === runtime && t.major === major)
  if (!target)
    throw new Error('Unsupported build target: ' + runtime + ' ' + major)
  return target
}

function checkRuntime(runtime, versions = process.versions) {
  const actual = versions.electron === undefined ? 'node' : 'electron'
  const version = versions[actual]
  const major =
    typeof version === 'string' &&
    /^([1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.exec(version)?.[1]
  const target = targets.find(
    (t) =>
      t.runtime === runtime &&
      t.runtime === actual &&
      t.major === major &&
      t.abi === versions.modules,
  )
  if (!target) {
    const supported = targets
      .filter((t) => t.runtime === runtime)
      .map((t) => t.major + '.x (ABI ' + t.abi + ')')
    throw new Error(
      'Unsupported runtime: ' +
        actual +
        ' ' +
        version +
        ' (ABI ' +
        versions.modules +
        '). Expected stable ' +
        runtime +
        ' ' +
        supported.join(', '),
    )
  }
  return target
}

module.exports = { targets, targetFor, checkRuntime, headersVersionFor }
