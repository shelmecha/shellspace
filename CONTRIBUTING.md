# Contributing to Shellspace

Use [GitHub Issues](https://github.com/shelmecha/shellspace/issues/new/choose) to report a bug or describe a workflow that could be easier. Include the version and a small example with sample paths and notes. Issues are public. Keep personal details, databases, backups and full board exports private.

## Build and check changes

Follow the Windows x64 [source setup](README.md#run-from-source). Use a separate test data root with `SHELLSPACE_DATA_ROOT` when manually exercising the app. Use synthetic notes and create an isolated Herdr profile before testing its drawer. Leave personal data and working terminals alone.

- Run `npm test` for type checking and isolated tests.
- Run `node --test scripts/test-demo-storage.mjs` for browser storage changes.
- Run `node scripts/release-hygiene.mjs --check` for version and workflow consistency.
- Run `npm run release` to rehearse a release on Windows x64 with the Explorer prerequisites in the [README](README.md#save-from-file-explorer-build-from-source). It writes the release files to `dist/`.

Describe what changed and how you checked it in the pull request. Keep generated ZIPs, fixture databases, local notes and personal screenshots out of the diff. For use and redistribution, see the [beta terms](BETA-TERMS.md).
