# tawc（Saya の fork）を組み、x86_64 の Android emulator で動かすための環境。
# 依存は tawc の notes/building.md の「clean Debian trixie」一覧に従う。
FROM debian:trixie
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      git openjdk-21-jdk-headless rustup build-essential make pkg-config curl ca-certificates unzip \
      libarchive-tools file meson ninja-build bison autoconf automake libtool \
      libtool-bin libltdl-dev perl python3 python3-libxml2 xsltproc libexpat1-dev \
      libwayland-dev libwayland-bin libwayland-egl-backend-dev wayland-protocols \
      libvulkan-dev patchelf libx11-dev libx11-xcb-dev libxcb1-dev \
      gcc-aarch64-linux-gnu g++-aarch64-linux-gnu \
      binutils-aarch64-linux-gnu libc6-arm64-cross linux-libc-dev-arm64-cross \
      libpulse0 libgl1 libnss3 libxcomposite1 libxcursor1 libxdamage1 libxi6 libxtst6 libxrandr2 libasound2t64 \
 && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:/opt/android/cmdline-tools/latest/bin:/opt/android/platform-tools:/opt/android/emulator:$PATH
RUN rustup toolchain install 1.93.0 --profile minimal \
      --target aarch64-linux-android,x86_64-linux-android,aarch64-unknown-linux-gnu,x86_64-unknown-linux-gnu \
 && rustup default 1.93.0 \
 && cargo install cargo-ndk --version 4.1.2 --locked && cargo install bindgen-cli --locked
ENV ANDROID_HOME=/opt/android ANDROID_SDK_ROOT=/opt/android
RUN mkdir -p /opt/android/cmdline-tools && cd /tmp \
 && curl -fsSLo t.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip \
 && unzip -q t.zip && mv cmdline-tools /opt/android/cmdline-tools/latest && rm t.zip \
 && yes | sdkmanager --licenses >/dev/null \
 && sdkmanager 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0' 'ndk;27.2.12479018' \
      'emulator' 'system-images;android-36;google_apis;x86_64' >/dev/null
ENV ANDROID_NDK_HOME=/opt/android/ndk/27.2.12479018 JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
# tawc の Gradle が求める build-tools 35（実行ユーザーは SDK に書けないので先に入れる）
RUN sdkmanager 'build-tools;35.0.0' >/dev/null
# check-elf-alignment.sh は gawk の strtonum を使う。CDP の確かめに python3-websocket
RUN apt-get update && apt-get install -y --no-install-recommends gawk python3-websocket && rm -rf /var/lib/apt/lists/*
# ホストのユーザー ID で動かす（成果物をホストのユーザーの持ち物にする）ので、キャッシュを誰でも書けるようにする
RUN chmod -R a+rwX /opt/cargo /opt/rustup && mkdir -p /home/b/.gradle /home/b/.android && chmod -R 777 /home/b
# tawc-audio（audiobridge/build.sh）は PipeWire のヘッダーだけを使う（aarch64-linux-gnu-gcc でクロスコンパイル）
RUN apt-get update && apt-get install -y --no-install-recommends libpipewire-0.3-dev && rm -rf /var/lib/apt/lists/*
