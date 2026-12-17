#!/usr/bin/env bash
# Builds dist/voice-diet-assistant.zip, ready to upload to AWS Lambda.
# Needs Node.js 22 or newer and the "zip" command. Run from the repository root:
#   bash tools/build-zip.sh
set -euo pipefail
cd "$(dirname "$0")/../lambda"
rm -rf node_modules
npm ci --omit=dev
mkdir -p ../dist
rm -f ../dist/voice-diet-assistant.zip
zip -qr ../dist/voice-diet-assistant.zip index.js config.js dietPlan.js reminders.js leadWords.js package.json package-lock.json node_modules
echo "Built dist/voice-diet-assistant.zip"
