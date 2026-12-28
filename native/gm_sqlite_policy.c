/* Applied in the native constructor, including when bypassing the JS facade.
 * SQLite authorizes parsed PRAGMAs before the SQLite3MC file-control hook.
 * Keep this allowlist explicit: adding SQL capabilities is a format/driver review.
 */
#include <string.h>
#include <sqlite3.h>
#include "gm_sqlite_codec.h"

static int same(const char *a, const char *b) {
  return a && sqlite3_stricmp(a, b) == 0;
}

static int listed(const char *value, const char *const *list) {
  int i;
  for (i = 0; list[i]; i++) if (same(value, list[i])) return 1;
  return 0;
}

static const char *const inspect_pragmas[] = {
  "table_info", "table_xinfo", "index_info", "index_xinfo", "index_list",
  "foreign_key_list", "foreign_key_check", "integrity_check", "quick_check",
  0
};
static const char *const read_pragmas[] = {
  "cipher", "page_size", "encoding", "schema_version", "page_count",
  "freelist_count", "database_list", "compile_options", "pragma_list",
  "data_version", "function_list", 0
};
static const char *const functions[] = {
  "abs", "avg", "changes", "char", "coalesce", "concat", "concat_ws",
  "count", "date", "datetime", "format", "glob", "group_concat", "hex",
  "if", "ifnull", "iif", "instr", "json", "json_array", "json_array_length",
  "json_error_position", "json_extract", "json_group_array", "json_group_object",
  "json_insert", "json_object", "json_patch", "json_pretty", "json_quote",
  "json_remove", "json_replace", "json_set", "json_type", "json_valid",
  "julianday", "last_insert_rowid", "length", "like", "likelihood", "likely",
  "lower", "ltrim", "max", "min", "nullif", "octet_length", "printf",
  "quote", "random", "randomblob", "replace", "round", "rtrim", "sign",
  "sqlite_source_id", "sqlite_version", "strftime", "string_agg", "substr",
  "substring", "sum", "time", "timediff", "total", "total_changes", "trim",
  "typeof", "unhex", "unicode", "unixepoch", "unlikely", "upper", "zeroblob",
  "row_number", "rank", "dense_rank", "percent_rank", "cume_dist", "ntile",
  "lag", "lead", "first_value", "last_value", "nth_value", 0
};

static int enabled(const char *value) {
  return same(value, "ON") || same(value, "TRUE") || same(value, "YES") || same(value, "1");
}
static int disabled(const char *value) {
  return same(value, "OFF") || same(value, "FALSE") || same(value, "NO") || same(value, "0");
}
static int integer(const char *value, int negative) {
  if (!value || !*value) return 0;
  if (negative && *value == '-') value++;
  if (!*value) return 0;
  while (*value) {
    if (*value < '0' || *value > '9') return 0;
    value++;
  }
  return 1;
}

static int pragma_allowed(const char *name, const char *value) {
  if (listed(name, inspect_pragmas)) return 1;
  if (listed(name, read_pragmas)) return value == 0;
  if (same(name, "journal_mode")) return !value || same(value, "DELETE") || same(value, "WAL");
  if (same(name, "synchronous")) return !value || same(value, "FULL") || same(value, "EXTRA") || same(value, "2") || same(value, "3");
  if (same(name, "temp_store")) return !value || same(value, "MEMORY") || same(value, "2");
  if (same(name, "foreign_keys") || same(name, "query_only") || same(name, "secure_delete")) return !value || enabled(value);
  if (same(name, "trusted_schema")) return !value || disabled(value);
  if (same(name, "locking_mode")) return !value || same(value, "NORMAL");
  if (same(name, "wal_checkpoint")) return !value || same(value, "PASSIVE") || same(value, "FULL") || same(value, "RESTART") || same(value, "TRUNCATE");
  if (same(name, "cache_spill")) return !value || enabled(value) || disabled(value);
  if (same(name, "cache_size")) return !value || integer(value, 1);
  if (same(name, "user_version") || same(name, "application_id") ||
      same(name, "busy_timeout") || same(name, "wal_autocheckpoint")) return !value || integer(value, 0);
  return 0;
}

static int authorizer(void *unused, int operation, const char *a, const char *b,
                      const char *schema, const char *trigger) {
  (void)unused; (void)trigger;
  switch (operation) {
    case SQLITE_ATTACH:
    case SQLITE_DETACH:
    case SQLITE_CREATE_VTABLE:
    case SQLITE_DROP_VTABLE:
      return SQLITE_DENY;
    case SQLITE_PRAGMA:
      return (!schema || same(schema, "main") || same(schema, "temp")) && pragma_allowed(a, b) ? SQLITE_OK : SQLITE_DENY;
    case SQLITE_FUNCTION:
      /* Table-valued inspection PRAGMAs must also pass the PRAGMA callback. */
      if (b && sqlite3_strnicmp(b, "pragma_", 7) == 0)
        return listed(b + 7, inspect_pragmas) || listed(b + 7, read_pragmas) ? SQLITE_OK : SQLITE_DENY;
      return listed(b, functions) ? SQLITE_OK : SQLITE_DENY;
    case SQLITE_READ:
    case SQLITE_UPDATE:
    case SQLITE_INSERT:
    case SQLITE_DELETE:
      if (a && sqlite3_strnicmp(a, "pragma_", 7) == 0)
        return operation == SQLITE_READ && (listed(a + 7, inspect_pragmas) || listed(a + 7, read_pragmas)) ? SQLITE_OK : SQLITE_DENY;
      if (same(a, "sqlite_dbpage") || same(a, "sqlite_dbdata") || same(a, "sqlite_dbptr") ||
          same(a, "zipfile") || same(a, "fsdir")) return SQLITE_DENY;
      return SQLITE_OK;
    default:
      return SQLITE_OK;
  }
}

static int locked(void *unused, int operation, const char *a, const char *b,
                   const char *schema, const char *trigger) {
  (void)unused; (void)operation; (void)a; (void)b; (void)schema; (void)trigger;
  return SQLITE_DENY;
}

int sm4_sqlite_lock(sqlite3 *db) {
  int result = sqlite3_set_authorizer(db, locked, 0);
  if (result == SQLITE_OK) result = sqlite3_db_config(db, SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, 0, 0);
  if (result == SQLITE_OK) result = sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, 0);
  if (result == SQLITE_OK) result = sqlite3_db_config(db, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, 0);
  if (result == SQLITE_OK) result = sqlite3_db_config(db, SQLITE_DBCONFIG_ENABLE_FKEY, 1, 0);
  return result;
}

int sm4_sqlite_unlock(sqlite3 *db, const void *context, int length, int *version) {
  const unsigned char *bytes = context;
  int result;
  if (!context || length != 48 || (bytes[38] & 0xf0) != 0x40 || (bytes[40] & 0xc0) != 0x80) return SQLITE_AUTH;
  result = sm4_sqlite_select_format(db, version);
  if (result != SQLITE_OK) return result;
  result = sqlite3_key(db, context, length);
  if (result != SQLITE_OK) return result;
  /* No JS callbacks run between disabling the initial lock and installing policy. */
  result = sqlite3_set_authorizer(db, 0, 0);
  if (result != SQLITE_OK) return result;
  result = sqlite3_exec(db, "PRAGMA temp_store=MEMORY; PRAGMA synchronous=EXTRA; SELECT count(*) FROM sqlite_schema", 0, 0, 0);
  if (result == SQLITE_OK) result = sqlite3_set_authorizer(db, authorizer, 0);
  if (result != SQLITE_OK) sqlite3_set_authorizer(db, locked, 0);
  return result;
}
