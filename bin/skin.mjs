#!/usr/bin/env node
import { createRequire, enableCompileCache } from "node:module";

enableCompileCache();
createRequire(import.meta.url)("../packages/coding-agent/dist/bundle/cli-runtime.js");
