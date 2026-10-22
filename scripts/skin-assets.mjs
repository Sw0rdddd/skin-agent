import { cpSync, mkdirSync } from "node:fs";

mkdirSync("packages/skin-agent/dist/skin", { recursive: true });
cpSync("packages/skin-agent/resources", "packages/skin-agent/dist/skin/resources", { recursive: true });

// Bundled modules resolve native helpers beside the bundle, without a separate TUI package.
mkdirSync("packages/skin-agent/dist/bundle/native/win32", { recursive: true });
cpSync("packages/tui/native/win32/prebuilds", "packages/skin-agent/dist/bundle/native/win32/prebuilds", { recursive: true });
