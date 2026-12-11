#!/usr/bin/env bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")/.." && pwd)"
handler="$(find "$1" -type f -name SafariWebExtensionHandler.swift -print -quit)"
if [[ -z "$handler" ]]; then
  echo "Could not find the generated Swift SafariWebExtensionHandler.swift." >&2
  exit 1
fi
cp "$source_dir/native/SafariWebExtensionHandler.swift" "$handler"
