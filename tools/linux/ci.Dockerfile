# CI's Linux machine, on this PC (tools/ci/local-ci.mjs): the same Ubuntu, Node 24, the browsers at the version package.json pins, and Rust
# with clippy. DejaVu is the default font, as on GitHub: the image's own (a Chinese one) changes what the theme checks measure.
ARG PW_VERSION
FROM mcr.microsoft.com/playwright:v${PW_VERSION}-resolute
RUN apt-get update && apt-get install -y --no-install-recommends build-essential pkg-config libssl-dev curl ca-certificates git xz-utils fonts-dejavu-core fonts-dejavu-mono \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o /tmp/sums && f=$(grep -o 'node-v24[^ ]*linux-x64.tar.xz' /tmp/sums) \
 && curl -fsSL "https://nodejs.org/dist/latest-v24.x/$f" -o "/tmp/$f" && (cd /tmp && grep " $f\$" sums | sha256sum -c -) \
 && tar -xJf "/tmp/$f" -C /usr/local --strip-components=1 && rm "/tmp/$f" /tmp/sums
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal -c clippy
ENV PATH=/root/.cargo/bin:$PATH CI=true CARGO_INCREMENTAL=0
WORKDIR /repo
