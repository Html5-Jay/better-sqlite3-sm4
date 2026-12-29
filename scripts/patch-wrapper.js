'use strict'
const fs = require('node:fs')
const path = require('node:path')

// Only patch the isolated copy after verifying the complete upstream source tree.
module.exports = function patchWrapper(wrapper) {
  const initializer = path.join(wrapper, 'src/better_sqlite3.cpp')
  const original = fs.readFileSync(initializer, 'utf8')
  const needle = '\tAddon::ConfigureURI();'
  if (original.split(needle).length !== 2)
    throw new Error('Native module initializer changed')
  fs.writeFileSync(
    initializer,
    '#include "../gm-codec/gm_sqlite_codec.h"\n' +
      original.replace(
        needle,
        `${needle}
\tstatic std::once_flag gm_once;
\tstatic int gm_status = SQLITE_ERROR;
\tstd::call_once(gm_once, []() {
\t\tif (sm4_sqlite_selftest() == SQLITE_OK) gm_status = sm4_sqlite_register();
\t});
\tif (gm_status != SQLITE_OK) {
\t\tisolate->ThrowException(v8::Exception::Error(v8::String::NewFromUtf8Literal(isolate, "SM4 SQLite codec self-test/registration failed")));
\t\treturn;
\t}
\texports->Set(context, v8::String::NewFromUtf8Literal(isolate, "gmSqliteProfile"),
\t\tv8::String::NewFromUtf8Literal(isolate, "better-sqlite3-sm4")).FromJust();
\texports->Set(context, v8::String::NewFromUtf8Literal(isolate, "gmSqliteFormatVersion"),
\t\tv8::Integer::New(isolate, sm4_sqlite_default_format())).FromJust();`,
      ),
  )

  function patch(file, before, after) {
    const name = path.join(wrapper, file)
    const source = fs.readFileSync(name, 'utf8').replace(/\r\n/g, '\n')
    if (source.split(before).length !== 2)
      throw new Error(`Expected exactly one policy patch site: ${file}`)
    fs.writeFileSync(name, source.replace(before, after))
  }
  // V8 15 restored the original names and removed the V2 aliases in Electron 45.
  patch(
    'src/util/macros.cpp',
    '#define GET_PROTOTYPE(obj) ((obj)->GetPrototypeV2())',
    `#if V8_MAJOR_VERSION >= 15
#define GET_PROTOTYPE(obj) ((obj)->GetPrototype())
#else
#define GET_PROTOTYPE(obj) ((obj)->GetPrototypeV2())
#endif`,
  )
  patch(
    'src/util/macros.cpp',
    '#define PROPERTY_HOLDER(info) (info).HolderV2()',
    `#if V8_MAJOR_VERSION >= 15
#define PROPERTY_HOLDER(info) (info).Holder()
#else
#define PROPERTY_HOLDER(info) (info).HolderV2()
#endif`,
  )

  // Keep Database::State's prefix layout intact (Statement uses reinterpret_cast).
  patch(
    'src/objects/database.hpp',
    '\tstd::set<Backup*, CompareBackup> backups;',
    '\tstd::set<Backup*, CompareBackup> backups;\n\tbool gm_keyed;',
  )
  patch(
    'src/objects/database.cpp',
    '\tbackups() {',
    '\tbackups(), gm_keyed(false) {',
  )
  for (const method of [
    'rekey',
    'backup',
    'serialize',
    'function',
    'aggregate',
    'table',
    'loadExtension',
    'unsafeMode',
  ]) {
    const line = new RegExp(
      `^[ \\t]*SetPrototypeMethod\\(isolate, data, t, "${method}", JS_${method}\\);$`,
      'm',
    )
    const file = path.join(wrapper, 'src/objects/database.cpp')
    const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    if (!line.test(source)) throw new Error(`Native API changed: ${method}`)
    fs.writeFileSync(file, source.replace(line, ''))
  }
  patch(
    'src/objects/database.cpp',
    '\tsqlite3* db_handle;\n\tv8::String::Utf8Value utf8(isolate, filename);',
    '\tif (in_memory || node::Buffer::HasInstance(buffer)) { ThrowTypeError("SM4-GCM requires a file database"); return; }\n\tsqlite3* db_handle;\n\tv8::String::Utf8Value utf8(isolate, filename);',
  )
  patch(
    'src/objects/database.cpp',
    '\tUseContext;\n\tDatabase* db = new Database',
    '\tif (sm4_sqlite_lock(db_handle) != SQLITE_OK) { sqlite3_close(db_handle); ThrowError("SM4-GCM policy initialization failed"); return; }\n\tUseContext;\n\tDatabase* db = new Database',
  )
  const databaseCpp = path.join(wrapper, 'src/objects/database.cpp')
  const keyMethod = fs
    .readFileSync(databaseCpp, 'utf8')
    .replace(/\r\n/g, '\n')
    .match(/NODE_METHOD\(Database::JS_key\) \{[\s\S]*?\n\}/)?.[0]
  if (!keyMethod) throw new Error('Native key method changed')
  patch(
    'src/objects/database.cpp',
    keyMethod,
    `NODE_METHOD(Database::JS_key) {
  Database* db = Unwrap<Database>(info.This());
  REQUIRE_ARGUMENT_OBJECT(first, v8::Local<v8::Object> key);
  REQUIRE_ARGUMENT_INT32(second, unsigned int len);
  REQUIRE_DATABASE_OPEN(db);
  REQUIRE_DATABASE_NOT_BUSY(db);
  if (db->gm_keyed || !node::Buffer::HasInstance(key) || node::Buffer::Length(key) != 48 || len != 48) {
    ThrowTypeError("SM4-GCM requires one key32+UUID16 initialization"); return;
  }
  db->gm_keyed = true;
  int version = 0;
  int status = sm4_sqlite_unlock(db->db_handle, node::Buffer::Data(key), len, &version);
  if (status != SQLITE_OK) db->ThrowSqliteError(db->addon, "SM4-GCM key or file format validation failed", status);
  else if (version == 0) info.GetReturnValue().SetNull();
  else info.GetReturnValue().Set(version);
}`,
  )
  patch(
    'deps/defines.gypi',
    "'SQLITE_DEFAULT_WAL_SYNCHRONOUS=1',",
    "'SQLITE_DEFAULT_WAL_SYNCHRONOUS=2',\n    'SQLITE_DEFAULT_SYNCHRONOUS=3',\n    'SQLITE_TEMP_STORE=3',\n    'SQLITE_TRUSTED_SCHEMA=0',",
  )
}
