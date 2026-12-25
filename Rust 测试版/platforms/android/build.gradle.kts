plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.workbuddy.meow"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.workbuddy.meow.beta"
        minSdk = 24
        targetSdk = 34
        versionCode = 114
        versionName = "1.1.4-beta"
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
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
