# Shellspace checkout

Start with [STATE.md](STATE.md) for the current build and [PLAN.md](PLAN.md) for the next checks. [README.md](README.md) covers user controls, backup, recovery and build commands.

The Windows x64 app starts in `main.ts`. Use temporary test profiles and synthetic notes. The user database and working terminals are outside the test environment.

Some local checkouts still have the retired Python prototype in `legacy/` and generated `__pycache__/` folders. Both are ignored. Leave them untouched.

Run `npm test` for source checks and `npm run release` for the local package rehearsal. The generated ZIP belongs in `dist/` and uses [the offline guide](docs/guide.md). Keep local development archives, design conversations and test data out of GitHub. This is a private beta.
