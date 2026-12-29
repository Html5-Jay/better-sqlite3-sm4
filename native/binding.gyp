{
  'includes': ['deps/common.gypi'],
  'targets': [
    {
      'target_name': 'gmssl',
      'type': 'static_library',
      'include_dirs': ['gmssl/include'],
      'direct_dependent_settings': {'include_dirs': ['gmssl/include']},
      'defines': ['DEBUG=0'],
      'sources': [
        'gmssl/src/sm4.c', 'gmssl/src/sm4_ctr.c', 'gmssl/src/sm4_gcm.c',
        'gmssl/src/sm3.c', 'gmssl/src/sm3_hmac.c', 'gmssl/src/hkdf.c',
        'gmssl/src/hmac.c', 'gmssl/src/digest.c', 'gmssl/src/ghash.c',
        'gmssl/src/gf128.c', 'gmssl/src/hex.c', 'gmssl/src/debug.c'
      ],
      'conditions': [
        ['OS=="mac"', {'sources': ['gmssl/src/rand_apple.c']}],
        ['OS=="win"', {'sources': ['gmssl/src/rand_win.c']}],
        ['OS=="linux"', {'sources': ['gmssl/src/rand_unix.c']}]
      ]
    },
    {
      'target_name': 'better_sqlite3',
      'dependencies': ['deps/sqlite3.gyp:sqlite3', 'gmssl'],
      'sources': [
        'src/better_sqlite3.cpp',
        'gm-codec/gm_sqlite_codec.c',
        'gm-codec/gm_sqlite_selftest.c',
        'gm-codec/gm_sqlite_policy.c'
      ],
      'cflags_cc': ['-std=c++20'],
      'xcode_settings': {
        'OTHER_CPLUSPLUSFLAGS': ['-std=c++20', '-stdlib=libc++'],
        'OTHER_LDFLAGS': ['-framework Security'],
        'MACOSX_DEPLOYMENT_TARGET': '11.0'
      },
      'msvs_settings': {'VCCLCompilerTool': {'AdditionalOptions': ['/std:c++20']}},
      'conditions': [
        ['OS=="win"', {'libraries': ['advapi32.lib']}],
        # GCC rejects [[deprecated]] before V8_EXPORT on String::Value in
        # Electron 43-45. Drop only node-gyp's opt-in V8 annotation there.
        ['OS=="linux" and node_module_version in [148, 149, 150]', {
          'defines!': ['V8_DEPRECATION_WARNINGS=1']
        }],
        ['OS=="linux"', {'ldflags': ['-Wl,-Bsymbolic', '-Wl,--exclude-libs,ALL']}]
      ]
    }
  ]
}
