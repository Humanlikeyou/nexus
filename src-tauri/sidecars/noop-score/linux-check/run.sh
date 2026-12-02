#!/usr/bin/env bash
# Box/Linux check of NOOP's Apple Health import on a synthetic export.zip. Needs a NOOP source checkout
# (NOOP_SRC, a scratch copy: this adds a test file and, on Linux only, a FoundationXML import to
# XlsxSheet.swift) and a Swift 6 toolchain. On the Mac the same file runs under `swift test` unchanged.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
pkg="${NOOP_SRC:?set NOOP_SRC to a scratch NOOP checkout}/Packages/StrandImport"
cp "$here/SyntheticExportZipTests.swift" "$pkg/Tests/StrandImportTests/"
# Linux only: GRDB needs an SQLite built with SQLITE_ENABLE_SNAPSHOT (Debian's lacks it). Point
# SQLITE_SO at one (gcc -O2 -fPIC -shared -DSQLITE_ENABLE_SNAPSHOT sqlite3.c -o libsqlite3.so). Not needed on the Mac.
extra=() # macOS bash 3.2: an empty array under set -u needs the ${a[@]+...} form below
if [[ -n "${SQLITE_SO:-}" ]]; then extra=(-Xlinker "$SQLITE_SO"); export LD_LIBRARY_PATH="$(dirname "$SQLITE_SO")"; fi
cd "$pkg" && SYNTH_XML="$here/synthetic-export.xml" swift test ${extra[@]+"${extra[@]}"} --filter SyntheticExportZipTests
