#!/usr/bin/env node
import { buildSwiftCliHelper } from './swift-cli-helper-macos.mjs'

buildSwiftCliHelper({
  nativeDir: 'dictation-playback-macos',
  executable: 'orca-dictation-playback',
  argv: process.argv.slice(2),
  minimumMacOSVersion: '13.4'
})
