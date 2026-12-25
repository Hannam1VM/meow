#ifndef MEOW_FFI_H
#define MEOW_FFI_H
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

char *meow_version(void);
char *meow_init(const char *lang);
char *meow_call_json(const char *method, const char *params_json);
char *meow_last_error(void);
void meow_free_string(char *ptr);

#ifdef __cplusplus
}
#endif
#endif
