#ifndef SM4_SQLITE_CODEC_H
#define SM4_SQLITE_CODEC_H
#include <sqlite3.h>

/* Frozen bytes of file format 1. Never derive them from package metadata. */
#define SM4_FORMAT_1_DB_INFO   "sqlite.sm4.db"
#define SM4_FORMAT_1_PAGE_INFO "sqlite.sm4.page"
#define SM4_FORMAT_1_AAD_INFO  "sqlite.sm4.aad"

#ifdef __cplusplus
extern "C" {
#endif
int sm4_sqlite_register(void);
int sm4_sqlite_selftest(void);
int sm4_sqlite_default_format(void);
int sm4_sqlite_select_format(sqlite3 *db, int *version);
int sm4_sqlite_lock(sqlite3 *db);
int sm4_sqlite_unlock(sqlite3 *db, const void *context, int length, int *version);
#ifdef __cplusplus
}
#endif
#endif
