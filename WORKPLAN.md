# pond-desktop: workplan

Design: `docs/DESIGN.md` of [lilypad-bridge](https://github.com/vipemee/lilypad-bridge).

## 0.1.0
- [x] PD-1 WebDAV with version tags, a path policy, cut and lost answers; account search (unit tested against a server in memory)
- [x] PD-2 Login Flow v2, revoke (unit tested)
- [x] PD-3 Secrets in the system's key store, one instance, window, calls from the page, start with the computer (unit tested with a stand-in for Electron)
- [x] PD-4 Pairing: X25519 with HopMap's protocol v2 and its vectors, P-256, six digits, QR codes (unit tested)
- [x] PD-5 Texts in several languages, one run at a time (unit tested)
- [x] PD-6 A Nextcloud server in memory for tests
- [ ] PD-7 HopMap Viewer uses it, without any change for its user (work in hopmap-viewer)
