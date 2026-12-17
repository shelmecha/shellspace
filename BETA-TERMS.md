# Shellspace 0.1.0-beta.1 for Windows x64

You may install and use this beta for personal use and for work. You may make backup copies for your own use. You may not redistribute Shellspace itself. Share the [release page](https://github.com/shelmecha/shellspace/releases/tag/v0.1.0-beta.1) instead.

These terms apply only to Shellspace. Third-party components retain their own licenses and rights, including redistribution rights under those licenses. You may modify Shellspace for your own use, relink it with modified libraries and reverse engineer it to debug those modifications.

## Rebuilding with a modified runtime

The [source for this beta](https://github.com/shelmecha/shellspace/tree/v0.1.0-beta.1) includes the dependency lockfile and build scripts. The ZIP includes THIRD-PARTY-NOTICES.txt with library notices, license texts and Bun's WebKit build instructions.

1. Check out Shellspace tag `v0.1.0-beta.1` on Windows x64 and run `npm ci` with Node.js 26.4 or later.
2. Use the [Bun 1.4.5 source](https://github.com/oven-sh/bun/tree/a7733435cf40429e3b35c36072769df2052b80f1) and its [relinking instructions](https://github.com/oven-sh/bun/blob/bun-v1.4.5/LICENSE.md) to build Bun with your changes. Use the [pinned WebKit source](https://github.com/oven-sh/WebKit/tree/d6375c72affe0f70222cdcb45012b10f0bf3a9d5).
3. Replace the local build's `node_modules/@oven/bun-windows-x64/bin/bun.exe` with your modified Windows x64 Bun executable. Run `npm run release` to compile and test a local package using that executable.

## Feedback

This beta is unsigned. Report problems through [GitHub Issues](https://github.com/shelmecha/shellspace/issues). Remove private paths and note text first. Never upload your database.
