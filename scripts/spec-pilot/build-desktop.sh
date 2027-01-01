#!/bin/bash
# Build a local, ad-hoc signed Pilot X preview with the matching SiMeet service.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="${EAD_PILOT_ROOT:-../EAD_Pilot}"
app=$(npm --prefix "$root" run pilot:desktop:mac | tee /dev/stderr | tail -1)
[[ -d "$app/Contents/Resources/app" && "$app" == */build/pilot-x.noindex/*/Pilot\ X.app ]]
node scripts/spec-pilot/package-desktop.mjs "$app/Contents/Resources/app"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
