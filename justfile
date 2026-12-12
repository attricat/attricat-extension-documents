# Development and release tasks for the Attricat Documents extension.
#
# Attricat installs a zstd-compressed tar archive whose root contains the
# manifest and every artifact path the manifest declares.

extension_id := "attricat-documents"
version := `node -p "require('./manifest.json').version"`
dist_dir := "dist"
archive := dist_dir / extension_id + "-" + version + ".tar.zst"

default: check

fmt:
  cargo fmt --check

lint:
  cargo clippy --workspace --all-targets -- -D warnings

test-server:
  cargo test --workspace

test-client:
  pnpm install --frozen-lockfile
  pnpm run typecheck
  pnpm test

check: fmt lint test-server test-client

# Native UI: the SDK's Vite preset builds dist/ui.js, the one Worker for every
# contribution, and records the UI kit version beside it.
build-client:
  pnpm install --frozen-lockfile
  pnpm run build

# Build a component that imports only the attricat:host@1.4.0 ABI.
# wasm32-wasip2 would import ambient WASI interfaces, which Attricat never links.
build-server:
  #!/usr/bin/env bash
  set -euo pipefail
  command -v wasm-tools >/dev/null || { echo "Install wasm-tools: cargo install wasm-tools --locked" >&2; exit 1; }
  rustup target add wasm32-unknown-unknown
  cargo build --release --target wasm32-unknown-unknown -p attricat-documents-server
  mkdir -p {{dist_dir}}
  wasm-tools component new target/wasm32-unknown-unknown/release/attricat_documents_server.wasm -o {{dist_dir}}/server.wasm
  if wasm-tools component wit {{dist_dir}}/server.wasm | grep -E '^\s*import ' | grep -v 'attricat:host/.*@1\.4\.0'; then
    echo "server.wasm imports something other than attricat:host@1.4.0" >&2; exit 1
  fi

build: check build-client build-server

# The archive Attricat's installer accepts: the manifest, README, icon, both
# artifacts and the native bundle's build record.
pack: build
  rm -f {{archive}}
  pnpm run package
  @echo "Created {{archive}}"

# End-to-end verification against a running Attricat (see e2e/verify.mjs).
# Requires ATTRICAT_URL and ATTRICAT_TOKEN.
e2e:
  node e2e/verify.mjs

clean:
  rm -rf {{dist_dir}} target
