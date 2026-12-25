plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

android {
    namespace = "com.workbuddy.meow"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.workbuddy.meow.beta"
        minSdk = 24
        targetSdk = 34
        versionCode = 120
        versionName = "1.2"
        ndk {
            // 发布包为 arm64 单 ABI（覆盖全部现代安卓机），避免内置 Python 运行时体积翻倍
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        create("release") {
            if (project.hasProperty("MEOW_STORE_FILE")) {
                storeFile = file(project.property("MEOW_STORE_FILE") as String)
                storePassword = project.property("MEOW_STORE_PASSWORD") as String
                keyAlias = project.property("MEOW_KEY_ALIAS") as String
                keyPassword = project.property("MEOW_KEY_PASSWORD") as String
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // 正式签名通过 -PMEOW_STORE_FILE / -PMEOW_STORE_PASSWORD / -PMEOW_KEY_ALIAS / -PMEOW_KEY_PASSWORD 传入
            signingConfig = if (project.hasProperty("MEOW_STORE_FILE")) signingConfigs.getByName("release") else null
        }
    }

    // JNI 胶水库 libmeow_jni.so 与 Rust libmeow_ffi.so 均由 scripts/build-android.sh
    // 用 NDK clang 直接编译进 jniLibs/<abi>/，避免 CMake 在中文路径下崩溃。
    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("jniLibs")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        viewBinding = false
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.13.1")
}

// 随 APK 内置 CPython 3.13 + 字体反混淆所需的 numpy / Pillow / fontTools，
// 首次启动由 MeowPython 自动布置并校验，无需用户手动安装 Python 或 pip。
chaquopy {
    defaultConfig {
        version = "3.13"
        buildPython("python")
        pip {
            // 仅使用 PyPI（提供 cp313 Android_24 wheel），跳过本环境不可达的 chaquo 附加源
            options("--index-url", "https://pypi.org/simple")
            install("numpy==2.6.0rc1")
            install("fonttools")
        }
    }
}
