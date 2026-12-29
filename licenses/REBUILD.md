# Rebuild Shellspace with a modified runtime

Shellspace.exe includes the Bun runtime, which links LGPL libraries. You may modify those libraries, relink the app and reverse engineer it to debug your changes.

1. Check out the Shellspace tag that matches `Shellspace.exe --version` on Windows x64, for example `v0.2.0-beta.2` for version 0.2.0-beta.2. Run `npm ci` with Node.js 26.4 or later. The source is at https://github.com/shelmecha/shellspace.
2. Use the [Bun 1.4.5 source](https://github.com/oven-sh/bun/tree/a7733435cf40429e3b35c36072769df2052b80f1) and its [relinking instructions](https://github.com/oven-sh/bun/blob/bun-v1.4.5/LICENSE.md) to build Bun with your changes. Use the [pinned WebKit source](https://github.com/oven-sh/WebKit/tree/d6375c72affe0f70222cdcb45012b10f0bf3a9d5).
3. Replace `node_modules/@oven/bun-windows-x64/bin/bun.exe` with your modified Windows x64 Bun executable. Run `npm run release` to compile and test a local package using that executable.
