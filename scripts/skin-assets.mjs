import { cpSync, mkdirSync } from "node:fs";

mkdirSync("packages/coding-agent/dist/skin", { recursive: true });
cpSync("packages/coding-agent/resources", "packages/coding-agent/dist/skin/resources", { recursive: true });

// Bundled modules resolve native helpers beside the bundle, without a separate TUI package.
mkdirSync("packages/coding-agent/dist/bundle/native/win32", { recursive: true });
cpSync("packages/tui/native/win32/prebuilds", "packages/coding-agent/dist/bundle/native/win32/prebuilds", { recursive: true });
