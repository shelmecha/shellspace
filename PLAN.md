# Next checks

When updating the browser preview, run `node --test scripts/test-demo-storage.mjs` and verify the published page and assets against the local files. Check folder removal, keyboard focus, expanding a draft, reopening saved notes and conflicts between tabs using synthetic notes.

The current milestone is a Windows x64 beta. The focused scope is favorite folders, explicit PowerShell launch and sticky notes. See [current state](STATE.md).

When the controls change, check the [static example](docs/board.png) and [offline guide](docs/guide.md) against the packaged app. Use sample data for every capture. Check that the color picker leaves the first line readable and that typing can still be undone after a color change.

1. **Rehearse the exact ZIP on a clean Windows account.** Use only synthetic data. Verify the checksum before extracting. Browse and select a folder, launch the visible PowerShell window, confirm its directory, save a colored note, drag its corner and restart. Repeat after replacing the binary. Test a fresh account before claiming clean-machine support.
2. **Observe first use.** Have a new tester add a favorite, save a note and find it again without instructions. Record any hesitation. Do not contact testers without permission.
3. **Before distributing binaries**, confirm the release name, distribution terms, third-party obligations, signing and feedback channel. Review the exact package and outgoing history for private material. A hosted release and installing on other systems are separate decisions.

Defer plugins, agent management, cloud sync and a settings screen until the core workflow justifies them.
