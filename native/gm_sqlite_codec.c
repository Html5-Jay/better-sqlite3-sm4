/* SM4 SQLite page codec. The page marker and domain strings define the file format.
 * Cryptographic primitives come from unmodified GmSSL 3.2.0, Apache-2.0.
 * This adapter uses the public SQLite3MC CipherDescriptor API (MIT).
 */
#include <stdint.h>
#include <string.h>
#include <sqlite3.h>
#include <gmssl/sm4.h>
#include <gmssl/hkdf.h>
#include <gmssl/rand.h>
#include <gmssl/mem.h>
#include "gm_sqlite_codec.h"

#define GM_PAGE_SIZE 4096
#define GM_RESERVED 80
#define GM_SALT_SIZE 16
#define GM_FIRST_PAGE_OFFSET 24

#define GM_FORMAT_KEY "sm4_sqlite_format"
#define GM_LABEL_SIZE 32
#define GM_LABEL(text) { text, sizeof(text) - 1 }

typedef struct {
  uint8_t bytes[GM_LABEL_SIZE];
  size_t length;
} GmLabel;

typedef struct {
  uint8_t marker[4];
  GmLabel db, page, aad;
} GmFormat;

static const GmFormat gm_format_1 = {
  { 'S', 'M', '4', 0x01 },
  GM_LABEL(SM4_FORMAT_1_DB_INFO),
  GM_LABEL(SM4_FORMAT_1_PAGE_INFO),
  GM_LABEL(SM4_FORMAT_1_AAD_INFO)
};

/* Unversioned pre-release files only. These literal bytes must never follow
 * a package rename. Existing files keep their format, including journal pages.
 */
static const GmFormat gm_unversioned = {
  { 'S', 'M', '4', 'G' },
  GM_LABEL("better-sqlite3-sm4.db"),
  GM_LABEL("better-sqlite3-sm4.page"),
  GM_LABEL("better-sqlite3-sm4.aad")
};
static const GmFormat *const gm_default_format = &gm_format_1;

int sm4_sqlite_default_format(void) {
  return gm_default_format->marker[3];
}

/* Read through SQLite's existing handle before sqlite3_key installs the codec.
 * The marker selects a candidate only. Each page must pass authentication
 * under that single format, including page one before a connection is returned.
 */
int sm4_sqlite_select_format(sqlite3 *db, int *version) {
  sqlite3_file *file = NULL;
  sqlite3_int64 size = 0;
  uint8_t marker[4] = {0};
  const GmFormat *format = gm_default_format;
  int rc = sqlite3_file_control(db, "main", SQLITE_FCNTL_FILE_POINTER, &file);
  if (rc != SQLITE_OK) return rc;
  if (!file || !file->pMethods) return SQLITE_IOERR;
  rc = file->pMethods->xFileSize(file, &size);
  if (rc != SQLITE_OK) return rc;
  if (size != 0) {
    if (size < GM_PAGE_SIZE || size % GM_PAGE_SIZE != 0) return SQLITE_NOTADB;
    rc = file->pMethods->xRead(file, marker, (int)sizeof(marker),
                               GM_PAGE_SIZE - (int)sizeof(marker));
    if (rc != SQLITE_OK) return rc;
    if (memcmp(marker, gm_format_1.marker, sizeof(marker)) == 0) format = &gm_format_1;
    else if (memcmp(marker, gm_unversioned.marker, sizeof(marker)) == 0) format = &gm_unversioned;
    else return SQLITE_NOTADB;
  }
  if (format->db.length > GM_LABEL_SIZE || format->page.length > GM_LABEL_SIZE ||
      format->aad.length > GM_LABEL_SIZE) return SQLITE_ERROR;
  *version = format == &gm_unversioned ? 0 : format->marker[3];
  return sqlite3_set_clientdata(db, GM_FORMAT_KEY, (void *)format, NULL);
}

typedef struct {
  const GmFormat *format;
  uint8_t salt[GM_SALT_SIZE];
  uint8_t database_id[16];
  uint8_t key[32];
  int ready;
} GmCipher;

static void put_be32(uint8_t *out, uint32_t value) {
  out[0] = (uint8_t)(value >> 24);
  out[1] = (uint8_t)(value >> 16);
  out[2] = (uint8_t)(value >> 8);
  out[3] = (uint8_t)value;
}

static void *gm_allocate(sqlite3 *db) {
  const GmFormat *format = sqlite3_get_clientdata(db, GM_FORMAT_KEY);
  GmCipher *cipher;
  if (!format) return NULL;
  cipher = sqlite3_malloc(sizeof(GmCipher));
  if (cipher) {
    memset(cipher, 0, sizeof(*cipher));
    cipher->format = format;
  }
  return cipher;
}

static void gm_free(void *value) {
  if (value) {
    gmssl_secure_clear(value, sizeof(GmCipher));
    sqlite3_free(value);
  }
}

static void gm_clone(void *target, void *source) {
  memcpy(target, source, sizeof(GmCipher));
}

static int gm_legacy(void *value) { (void)value; return 0; }
static int gm_page_size(void *value) { (void)value; return GM_PAGE_SIZE; }
static int gm_reserved(void *value) { (void)value; return GM_RESERVED; }
static unsigned char *gm_salt(void *value) { return ((GmCipher *)value)->salt; }

static void gm_generate_key(void *value, char *password, int length,
                            int rekey, unsigned char *salt) {
  GmCipher *cipher = value;
  const GmFormat *format = cipher->format;
  uint8_t prk[32] = {0};
  gmssl_secure_clear(cipher, sizeof(*cipher));
  /* Input is derived key32 || trusted UUID16, never a passphrase or hex text.
   * Unsupported rekey, wrong length or RNG/KDF failure leaves the codec unusable.
   * GenerateKey has no error return in SQLite3MC; page callbacks fail closed.
   */
  if (rekey || !format || !password || length != 48) goto end;
  if ((((uint8_t *)password)[38] & 0xf0) != 0x40 ||
      (((uint8_t *)password)[40] & 0xc0) != 0x80) goto end;
  memcpy(cipher->database_id, password + 32, 16);
  if (salt) memcpy(cipher->salt, salt, GM_SALT_SIZE);
  else if (rand_bytes(cipher->salt, GM_SALT_SIZE) != 1) goto end;
  if (sm3_hkdf_extract(cipher->salt, GM_SALT_SIZE, (const uint8_t *)password,
                       32, prk) != 1) goto end;
  if (sm3_hkdf_expand(prk, format->db.bytes, format->db.length,
                      sizeof(cipher->key), cipher->key) != 1) goto end;
  cipher->format = format;
  cipher->ready = 1;
end:
  gmssl_secure_clear(prk, sizeof(prk));
  if (!cipher->ready) gmssl_secure_clear(cipher, sizeof(*cipher));
}

static int gm_derive_page_key(const GmCipher *cipher, int page, int length,
                              const uint8_t write_salt[32], SM4_KEY *key) {
  const GmLabel *label = &cipher->format->page;
  uint8_t info[GM_LABEL_SIZE + 8];
  uint8_t prk[32] = {0};
  uint8_t raw_key[16] = {0};
  int result = 0;
  memcpy(info, label->bytes, label->length);
  put_be32(info + label->length, (uint32_t)page);
  put_be32(info + label->length + 4, (uint32_t)length);
  if (sm3_hkdf_extract(write_salt, 32, cipher->key, 32, prk) != 1) goto end;
  if (sm3_hkdf_expand(prk, info, label->length + 8, 16, raw_key) != 1) goto end;
  sm4_set_encrypt_key(key, raw_key);
  result = 1;
end:
  gmssl_secure_clear(prk, sizeof(prk));
  gmssl_secure_clear(raw_key, sizeof(raw_key));
  return result;
}

#define GM_AAD_CAPACITY (GM_LABEL_SIZE + 16 + 16 + 8 + 8 + 4 + 32)
static size_t gm_make_aad(uint8_t out[GM_AAD_CAPACITY], const GmCipher *cipher,
                          int page, int length, const uint8_t *data,
                          const uint8_t *trailer) {
  size_t offset = cipher->format->aad.length;
  memcpy(out, cipher->format->aad.bytes, offset);
  memcpy(out + offset, cipher->salt, 16); offset += 16;
  memcpy(out + offset, cipher->database_id, 16); offset += 16;
  put_be32(out + offset, (uint32_t)page); offset += 4;
  put_be32(out + offset, (uint32_t)length); offset += 4;
  if (page == 1) memcpy(out + offset, data + 16, 8);
  else memset(out + offset, 0, 8);
  offset += 8;
  memcpy(out + offset, trailer + 76, 4); offset += 4;
  memcpy(out + offset, trailer, 32);
  return offset + 32;
}

static int gm_encrypt_page(void *value, int page, unsigned char *data,
                           int length, int reserved) {
  GmCipher *cipher = value;
  SM4_KEY key;
  uint8_t aad[GM_AAD_CAPACITY];
  size_t aad_length;
  uint8_t random[44];
  int result = SQLITE_IOERR;
  const int offset = page == 1 ? GM_FIRST_PAGE_OFFSET : 0;
  const int payload_end = length - GM_RESERVED;
  uint8_t *trailer;
  memset(&key, 0, sizeof(key));
  memset(random, 0, sizeof(random));
  if (!cipher->ready || page < 1 || length != GM_PAGE_SIZE ||
      reserved != GM_RESERVED) return SQLITE_CORRUPT;
  trailer = data + payload_end;
  /* Fresh 256-bit per-write salt and 96-bit GCM IV from the OS CSPRNG.
   * Repeated writes get independently derived SM4 keys; no deterministic nonce.
   */
  if (rand_bytes(random, sizeof(random)) != 1) goto end;
  memcpy(trailer, random, sizeof(random));
  memcpy(trailer + 60, cipher->database_id, 16);
  memcpy(trailer + 76, cipher->format->marker, sizeof(cipher->format->marker));
  if (!gm_derive_page_key(cipher, page, length, trailer, &key)) goto end;
  if (page == 1) memcpy(data, cipher->salt, GM_SALT_SIZE);
  aad_length = gm_make_aad(aad, cipher, page, length, data, trailer);
  if (sm4_gcm_encrypt(&key, trailer + 32, 12, aad, aad_length,
                       data + offset, payload_end - offset, data + offset,
                       16, trailer + 44) != 1) goto end;
  result = SQLITE_OK;
end:
  gmssl_secure_clear(&key, sizeof(key));
  gmssl_secure_clear(random, sizeof(random));
  return result;
}

static int gm_decrypt_page(void *value, int page, unsigned char *data,
                           int length, int reserved, int hmac_check) {
  GmCipher *cipher = value;
  SM4_KEY key;
  uint8_t aad[GM_AAD_CAPACITY];
  size_t aad_length;
  const int offset = page == 1 ? GM_FIRST_PAGE_OFFSET : 0;
  const int payload_end = length - GM_RESERVED;
  int result = page == 1 ? SQLITE_NOTADB : SQLITE_CORRUPT;
  uint8_t *trailer;
  (void)hmac_check; /* Authentication is mandatory, including hmac_check=0. */
  memset(&key, 0, sizeof(key));
  if (!cipher->ready || page < 1 || length != GM_PAGE_SIZE ||
      reserved != GM_RESERVED) return result;
  trailer = data + payload_end;
  if (memcmp(trailer + 76, cipher->format->marker, sizeof(cipher->format->marker)) != 0) goto end;
  if (memcmp(trailer + 60, cipher->database_id, 16) != 0) goto end;
  if (page == 1 && memcmp(data, cipher->salt, GM_SALT_SIZE) != 0) goto end;
  if (!gm_derive_page_key(cipher, page, length, trailer, &key)) goto end;
  aad_length = gm_make_aad(aad, cipher, page, length, data, trailer);
  /* GmSSL's one-shot decrypt checks the full tag before writing plaintext. */
  if (sm4_gcm_decrypt(&key, trailer + 32, 12, aad, aad_length,
                       data + offset, payload_end - offset, trailer + 44,
                       16, data + offset) != 1) goto end;
  if (page == 1) memcpy(data, "SQLite format 3\0", 16);
  result = SQLITE_OK;
end:
  gmssl_secure_clear(&key, sizeof(key));
  return result;
}

int sm4_sqlite_register(void) {
  static const CipherDescriptor descriptor = {
    "sm4gcm", gm_allocate, gm_free, gm_clone, gm_legacy, gm_page_size,
    gm_reserved, gm_salt, gm_generate_key, gm_encrypt_page, gm_decrypt_page
  };
  static const CipherParams params[] = { { "", 0, 0, 0, 0 } };
  return sqlite3mc_register_cipher(&descriptor, params, 1);
}
