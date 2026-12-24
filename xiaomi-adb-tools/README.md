# Xiaomi ADB/Fastboot Tools

[![xiaomi-adb-tools-ci](https://github.com/travnie/twojstar/actions/workflows/xiaomi-adb-tools-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/xiaomi-adb-tools-ci.yml)  
![Xiaomi](https://img.shields.io/badge/Xiaomi-FF6900?logo=xiaomi&logoColor=fff&style=flat-square)
[![JavaFX](https://img.shields.io/badge/JavaFX-E76F00?logo=openjdk&logoColor=white&style=flat-square)](https://openjfx.io/) [![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white&style=flat-square)](https://kotlinlang.org/)

> **Agent entry:** Gradle/Kotlin/JavaFX desktop frontend; uses `adb`/`fastboot` from `PATH` when available, otherwise reuses/downloads platform-tools into private app data. **Linux arm64 requires system-installed `adb` and `fastboot`**; the automatic download is not arm64-compatible.
> **Validate / distribution:** [Xiaomi CI](../.github/workflows/xiaomi-adb-tools-ci.yml) builds native archives for five platforms; [download](https://github.com/travnie/twojstar/releases/latest/download/xiaomi-adb-tools.zip).
> **Boundary:** device modifications are consequential; preserve app list/provenance and vetted labels. Original fork license: MIT.

A JavaFX desktop front-end for `adb` and `fastboot`, aimed at Xiaomi devices: uninstall or disable system apps, browse device storage, override DPI and resolution, read device properties, flash partitions and reboot into any mode.

![Xiaomi ADB/Fastboot Tools main window](screenshot.png)

## Provenance

Upstream `Szaki/XiaomiADBFastbootTools` deleted from GitHub. Sources here: last surviving fork `op07n/XiaomiADBFastbootTools` (April 2020), MIT license kept. Differences from that fork:

- Build on a current JDK: Gradle 9, Kotlin 2, JavaFX 21. Gradle 6.3 cannot start on anything past JDK 20, which blocked every other change.
- App Manager defaults to known packages, third-party apps and launcher apps. Search by catalogued name or package ID across the complete inventory; enable **Show all packages** to browse it. Uncatalogued apps use their package ID, not their on-device label. `apps.yml` supplies legacy vetted names; `app-labels.yml` supplies names only. Filters retain checkmarks only for unchanged, still-visible package groups.
- No update check: it asked the deleted upstream repository for its latest release on every launch, so it could only ever fail.
- No `apps.yml` download from the deleted upstream repo; a run never waits on a request that can only fail.
- Data in `~/.local/xiaomi-adb-tools`, not a directory in the home root; JavaFX unpacks its native libraries there too, not into `~/.openjfx`.

## Building and downloads

[![Download Xiaomi ADB Tools ZIP](https://img.shields.io/badge/Download%20Xiaomi%20ADB%20Tools%20ZIP-238636?style=for-the-badge&logo=github&logoColor=white)](https://github.com/travnie/twojstar/releases/latest/download/xiaomi-adb-tools.zip)

CI distributes **only standalone native archives** for Windows x64, Linux x64/arm64 and macOS x64/arm64. Each includes the launcher, JavaFX dependencies and a **Java 25 runtime**; no separately installed Java required.

**Security (CVE-2026-114938):**

- x64 launchers disable the vulnerable HotSpot Base64 intrinsic; ARM64 is not affected by this CVE.
- CI requires Temurin 25.0.5.1+2 and verifies the bundled runtime build number on all five platforms.
- Check `JAVA-RUNTIME.txt` at the extracted app root (macOS: inside `.app/Contents/Resources`); require 25.0.5.1+2-LTS or later. Replace older archives.
- See [Adoptium advisory](https://adoptium.net/news/2026/11/temurin-november-2026-cspu-java4shell/).

Until replacement: close the old app and run the matching commands below from its extracted directory. Launch from the same terminal, not Explorer, Finder or a desktop shortcut.

PowerShell:

```powershell
$env:JAVA_TOOL_OPTIONS = "-XX:+UnlockDiagnosticVMOptions -XX:-UseBASE64Intrinsics"
.\XiaomiADBFastbootTools.exe
```

Command Prompt:

```bat
set "JAVA_TOOL_OPTIONS=-XX:+UnlockDiagnosticVMOptions -XX:-UseBASE64Intrinsics"
XiaomiADBFastbootTools.exe
```

Linux (Bash) / macOS (zsh or Bash):

```bash
export JAVA_TOOL_OPTIONS="-XX:+UnlockDiagnosticVMOptions -XX:-UseBASE64Intrinsics"
# Linux: from inside the extracted app directory
./bin/XiaomiADBFastbootTools
# macOS: from the directory containing the .app bundle
./XiaomiADBFastbootTools.app/Contents/MacOS/XiaomiADBFastbootTools
```

Run only the launcher for your OS; close the terminal to discard the temporary environment setting. On macOS, Finder does not inherit shell variables.

- Unified rolling release `xiaomi-adb-tools.zip` contains the five platform-specific archives. Extract it, then extract the archive matching your system (`.zip` on Windows, `.tar.gz` elsewhere).
- Launch `XiaomiADBFastbootTools.exe` on Windows, `bin/XiaomiADBFastbootTools` on Linux, `XiaomiADBFastbootTools.app` on macOS. Do not separate the launcher from its bundled `runtime` directory.
- JARs are intermediate build inputs for `jpackage`, **not published** as separate downloads. The source build remains reproducible.

Standalone native archive locally: Temurin 25.0.5.1+2 or later in the 25 line and Python 3.13 on the target OS:

```powershell
.\gradlew.bat jarWindowsX64
python scripts/package_native.py --platform windows-x64
```

- Replace `windows-x64` and `jarWindowsX64` with the matching platform and task.
- Native app images must be built on the corresponding operating system and CPU architecture; the CI matrix builds all five.
- macOS images are ad hoc signed, not Developer ID-signed/notarized.
- Linux arm64 requires `adb` and `fastboot` from the system package manager **before the first launch**: Google's automatic download provides only x86-64 Linux binaries.

**Warning: use the program at your own risk.**

## Instructions

### Connecting a device in ADB mode

1. Enable developer options in Android.

    * MIUI: Settings > About device, tap ‘MIUI version’ seven times.
    * Android One: Settings > System > About device, tap ‘Build number’ seven times.

2. Enable USB debugging in Android.

    * MIUI: Settings > Additional settings > Developer options, enable USB debugging.
        * Screen density and Screen resolution modules also need USB debugging (Security settings).
    * Android One: Settings > System > Developer options, enable USB debugging.

3. Connect the device to the computer and launch the application; allow the authorization prompt on the device.

4. Wait for the application to detect the device; device info appears in the top left section.

### Connecting a device in Fastboot mode

1. Hold power and volume down simultaneously until the Fastboot splash screen comes up.

    * From ADB mode: Menu > Reboot device to Fastboot.

2. Connect the device to the computer and launch the application.

3. Wait for the application to detect the device; device info appears in the top left section.

## FAQ & Troubleshooting

**The application doesn't work. Is there anything I should have installed?**

- Standalone app archives include a Java 25 runtime; no Java installation needed.
- Linux: JavaFX still needs system GTK libraries. Windows: the device may need a USB ADB driver.
- Only building from source requires a JDK.

**The app on Windows doesn't detect my device even though it's connected and USB debugging is enabled. What could be the issue?**

Windows most likely doesn't recognise the device in ADB mode. Install a trusted ADB driver package from the device vendor or [Universal ADB Drivers](https://adb.clockworkmod.com/), verify its publisher or digital signature, reboot the PC and try again.

**Do I need an unlocked bootloader or root access to use the app?**

The Flasher, Wiper and Camera2 modules in Fastboot mode require an unlocked bootloader; everything else works without rooting or unlocking.

**What apps are safe to uninstall?**

- Upstream only listed apps it considered safe. The default list focuses on apps, but search and **Show all packages** expose system components too. Visibility is not a safety guarantee; uninstalling essential packages can soft brick the device.
- The **Vetted** column in the Uninstaller and Disabler replaces that list: `yes` = package on the curated list somebody checked; `no` = straight off the device, nobody has vouched for it. Click the column header to sort; look up anything marked `no` before touching it.
- Redmi Note 10 Pro on MIUI 14: 48 vetted rows against 311 unvetted ones.

**What's the difference between uninstalling and disabling?**

- The OS sees which apps are disabled and can re-enable them whenever it pleases; it cannot do the same with uninstalled apps.
- Disabled apps may come back anytime and can be re-enabled in Settings; uninstalled apps return only on reinstall (ADB or APK) or factory reset.
- No difference in system impact, functionality or performance. Uninstalling is the right call for apps that pose a security or privacy risk; disabling is enough for everything else.

**Do uninstalled system apps affect OTA updates?**

No, you are free to install updates without the fear of bricking your device or losing data.

**Do uninstalled system apps come back with updates?**

No, uninstalled apps should only come back when you reinstall them or factory reset your device.

**Why does the Uninstaller hang on some apps?**

Some apps Global MIUI doesn't let you uninstall but Chinese MIUI does; the tool might hang on those. If that happens: close the tools, disconnect the device, uninstall the app manually, then launch the tools again and reconnect the device to proceed.

**How do I regain uninstalled system apps?**

Reinstall them using the Reinstaller module when connected in ADB mode. If the Reinstaller module is disabled because the device doesn't support it, you must perform a factory reset.

**The app is called Xiaomi ADB/Fastboot Tools. Does that mean that it only works with Xiaomi devices?**

ADB and Fastboot are universal interfaces on Android, but some of the app's algorithms and methods are specific to Xiaomi devices, so mostly yes.

**Does this replace MiFlash or MiUnlock?**

No. Fastboot ROM flashing is available so MiFlash can mostly be replaced, but implementing EDL flashing or bootloader unlocking on MIUI would only make the program unnecessarily complex.
