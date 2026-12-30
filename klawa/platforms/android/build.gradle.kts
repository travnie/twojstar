import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
}

// Release signing comes from the environment. Without it the release APK stays unsigned, as in PR CI.
val signingValues = listOf("KEYSTORE_PATH", "KEYSTORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD")
    .map { providers.environmentVariable("KLAWA_$it").orNull?.takeIf(String::isNotBlank) }
require(signingValues.all { it == null } || signingValues.none { it == null }) {
    "Set all four KLAWA_ signing variables, or none"
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

android {
    namespace = "io.github.travnie.klawa.android"
    compileSdk {
        version = release(libs.versions.androidCompileSdk.get().toInt()) {
            minorApiLevel = libs.versions.androidCompileSdkMinor.get().toInt()
        }
    }

    defaultConfig {
        applicationId = "io.github.travnie.klawa"
        minSdk = libs.versions.androidMinSdk.get().toInt()
        targetSdk = libs.versions.androidCompileSdk.get().toInt()
        versionCode = 1
        versionName = "0.1.0-dev"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    signingConfigs {
        val (path, storeSecret, alias, keySecret) = signingValues
        if (path != null) {
            create("release") {
                storeFile = file(path)
                storePassword = storeSecret
                keyAlias = alias
                keyPassword = keySecret
            }
        }
    }

    buildTypes {
        debug {
            // installs next to a release, which is signed with another key
            applicationIdSuffix = ".dev"
        }
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

dependencies {
    implementation(project(":core"))
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.litert.lm.android)
    testImplementation(libs.junit4)
}
