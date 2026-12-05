#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
: "${sdk:?Defina ANDROID_HOME}"
: "${TALESEED_KEYSTORE:?Aponte TALESEED_KEYSTORE para um keystore de teste fora do repositório}"
: "${TALESEED_STORE_PASS:?Defina TALESEED_STORE_PASS}"
export TALESEED_STORE_PASS
bt="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
out="$(pwd)/android/build"
base=android/app/src/main
rm -rf "$out"/{assets,classes,generated,dex}
mkdir -p "$out"/{assets,classes,generated,dex}
PYTHONPATH="$PWD" python android/generate-assets.py "$out/assets"
"$bt/aapt2" compile --dir "$base/res" -o "$out/res.zip"
"$bt/aapt2" link -I "$platform" --manifest "$base/AndroidManifest.xml" --min-sdk-version 29 --target-sdk-version 35 --version-code 1 --version-name 0.1.0 --java "$out/generated" -A "$out/assets" -o "$out/unsigned.apk" "$out/res.zip"
find "$base/java" "$out/generated" -name '*.java' -print0 | xargs -0 javac --release 17 -encoding UTF-8 -classpath "$platform" -d "$out/classes"
find "$out/classes" -name '*.class' -print0 | xargs -0 "$bt/d8" --min-api 29 --lib "$platform" --output "$out/dex"
(cd "$out/dex"; zip -q -j "$out/unsigned.apk" classes*.dex)
"$bt/zipalign" -f 4 "$out/unsigned.apk" "$out/aligned.apk"
"$bt/apksigner" sign --ks "$TALESEED_KEYSTORE" --ks-pass env:TALESEED_STORE_PASS --ks-key-alias taleseed-test --out "$out/TaleSeed-Android-0.1.0.apk" "$out/aligned.apk"
"$bt/apksigner" verify --verbose "$out/TaleSeed-Android-0.1.0.apk"
