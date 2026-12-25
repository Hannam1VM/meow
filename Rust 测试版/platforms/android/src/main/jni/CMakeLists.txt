cmake_minimum_required(VERSION 3.22.1)
project(meow_jni C)

# 由 cargo-ndk 产出的 libmeow_ffi.so 位于 platforms/android/jniLibs/<abi>/
# JNI 胶水库通过 IMPORTED 方式链接，并由 Gradle 打包进 APK。
set(MEOW_ABI_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../jniLibs/${ANDROID_ABI}")
if(EXISTS "${MEOW_ABI_DIR}/libmeow_ffi.so")
    add_library(meow_ffi SHARED IMPORTED)
    set_target_properties(meow_ffi PROPERTIES IMPORTED_LOCATION "${MEOW_ABI_DIR}/libmeow_ffi.so")
    add_library(meow_jni SHARED meow_jni.c)
    target_link_libraries(meow_jni meow_ffi)
else()
    message(WARNING "未找到 ${MEOW_ABI_DIR}/libmeow_ffi.so，请先运行 scripts/build-android.sh")
endif()
