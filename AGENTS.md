# AGENTS.md — pond-desktop

## Project conventions

- Plain ES modules, no runtime dependency. `vendor/` holds libraries copied unchanged (see README).
- Used by [LilyPad Bridge](https://github.com/vipemee/lilypad-bridge) and meant for [HopMap Viewer](https://github.com/vipemee/hopmap-viewer), at a fixed commit: a change here reaches them only when they move to it. Keep both working; say so in `WHATSNEW.md` when a caller has to change.
- What a page may use (`bytes`, `x25519`, `hopmap-pairing`, `qr`, `texts`, `once`) imports nothing of Node. Electron is always given by the caller.
- No error or log holds a path, a name, a login or a secret.
- Wire formats belong to the apps: HopMap `docs/PAIRING-V2.md`, LilyPad Notes `docs/LOCKED.md`.
- Tests: `npm ci && npm test` (Node 22.12 or later). They use this computer only, never a real account. No personal data in this public repository.
- Tasks for the owner are in the checklists of the programs that use the library.

## Working process (shared with the sibling projects, keep identical)

All projects follow the same loop, coordinated by a manager session.

1. **Plan first.** Before any development, create or update `WORKPLAN.md` (repo root): add the items you are about to do, with priority. No code before the plan lists it.
2. **Build.** Do the work. When an item is finished and verified, tick it `[x]` in `WORKPLAN.md` (short note: version/commit).
3. **What's new.** Every fix, improvement or new feature is recorded in `WHATSNEW.md` (repo root), grouped Fixes / Improvements / New features, newest first.
4. **Owner tasks go in `checklist.md`.** Whenever you need the owner to act or decide (pair a phone, approve, test on device, provide a secret...), add `- [ ] <task> (why / how)` to `checklist.md` at the repo root (create it if missing). Tick it when done. Never leave an owner need only in chat.
5. **Report to the manager** after each work item: what was done, what got ticked, what is new in `checklist.md`. Offer proposals as numbered items with lettered options (A, B, C...) so the owner can answer in one letter.
6. Cross-project contract changes (file formats, crypto, pairing) must be written in both `WORKPLAN.md` files.
7. **Releases.** To release, only push the tag and let CI create the GitHub release; never create it or upload assets by hand (no `gh release create`, no manual upload).
