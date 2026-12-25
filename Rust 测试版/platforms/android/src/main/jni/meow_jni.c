/* MEOW FFI JNI 桥接：把 Kotlin MeowBridge 的 external 方法映射到 Rust C ABI。
 * Rust 侧仅导出纯 C 符号（meow_version / meow_init / meow_call_json / meow_free_string），
 * 这里做 JNI 命名与 jstring <-> char* 转换，避免污染核心 crate。 */
#include <jni.h>
#include <stdint.h>

extern char *meow_version(void);
extern char *meow_init(const char *lang);
extern char *meow_init_ext(const char *lang, const char *data_dir);
extern char *meow_env_report(const char *info_json);
extern char *meow_call_json(const char *method, const char *params_json);
extern void meow_free_string(char *ptr);

static jstring meow_to_jstring(JNIEnv *env, char *s) {
    if (!s) return NULL;
    jstring out = (*env)->NewStringUTF(env, s);
    meow_free_string(s);
    return out;
}

JNIEXPORT jstring JNICALL
Java_com_workbuddy_meow_MeowBridge_meowVersion(JNIEnv *env, jclass cls) {
    (void)cls;
    return meow_to_jstring(env, meow_version());
}

JNIEXPORT jstring JNICALL
Java_com_workbuddy_meow_MeowBridge_meowInit(JNIEnv *env, jclass cls, jstring lang) {
    (void)cls;
    const char *c_lang = lang ? (*env)->GetStringUTFChars(env, lang, NULL) : "zh-CN";
    char *res = meow_init(c_lang ? c_lang : "zh-CN");
    if (lang) (*env)->ReleaseStringUTFChars(env, lang, c_lang);
    return meow_to_jstring(env, res);
}

JNIEXPORT jstring JNICALL
Java_com_workbuddy_meow_MeowBridge_meowInitExt(JNIEnv *env, jclass cls,
                                               jstring lang, jstring data_dir) {
    (void)cls;
    const char *c_lang = lang ? (*env)->GetStringUTFChars(env, lang, NULL) : "zh-CN";
    const char *c_dir = data_dir ? (*env)->GetStringUTFChars(env, data_dir, NULL) : "";
    char *res = meow_init_ext(c_lang ? c_lang : "zh-CN", c_dir ? c_dir : "");
    if (lang) (*env)->ReleaseStringUTFChars(env, lang, c_lang);
    if (data_dir) (*env)->ReleaseStringUTFChars(env, data_dir, c_dir);
    return meow_to_jstring(env, res);
}

JNIEXPORT jstring JNICALL
Java_com_workbuddy_meow_MeowBridge_meowEnvReport(JNIEnv *env, jclass cls, jstring info_json) {
    (void)cls;
    const char *c_info = info_json ? (*env)->GetStringUTFChars(env, info_json, NULL) : "{}";
    char *res = meow_env_report(c_info ? c_info : "{}");
    if (info_json) (*env)->ReleaseStringUTFChars(env, info_json, c_info);
    return meow_to_jstring(env, res);
}

JNIEXPORT jstring JNICALL
Java_com_workbuddy_meow_MeowBridge_meowCallJson(JNIEnv *env, jclass cls,
                                                jstring method, jstring params) {
    (void)cls;
    const char *c_method = method ? (*env)->GetStringUTFChars(env, method, NULL) : "";
    const char *c_params = params ? (*env)->GetStringUTFChars(env, params, NULL) : "{}";
    char *res = meow_call_json(c_method ? c_method : "", c_params ? c_params : "{}");
    if (method) (*env)->ReleaseStringUTFChars(env, method, c_method);
    if (params) (*env)->ReleaseStringUTFChars(env, params, c_params);
    return meow_to_jstring(env, res);
}

JNIEXPORT void JNICALL
Java_com_workbuddy_meow_MeowBridge_meowFreeString(JNIEnv *env, jclass cls, jlong ptr) {
    (void)env;
    (void)cls;
    if (ptr) meow_free_string((char *)(uintptr_t)ptr);
}
