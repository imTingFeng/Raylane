# Design

## Decisions

1. Resolve Electron profiles to Raylane directories. Keep the Windows destination accessibility check and let Chromium initialize its own keys. Skip automatic legacy storage reads. A user with older preferences must explicitly choose what to copy.
2. Use the signed importer and the existing scan and import actions. The additive source label is `cobyte`. Exact profile roots and their userdata folders are recognized. Discovering another profile does not implicitly add its accounts to a CoByte selection or vice versa.
3. The Settings view binds review to its environment and shows source, destination, categories and database replacement consequences. No categories or Defender exclusions are preselected. Restart is independent. Agent requests still need local human approval.
4. A non-overwriting import skips an existing database or an existing staged snapshot. Selected replacements follow the existing backup and restart workflow. Copying a complete database remains a replacement operation, not a per-thread merge.

## Validation and recovery

Use disposable homes with distinct server identities and histories. Check that changing only keybindings produces a restorable backup and leaves the source, target database and signing identity intact. Run the control-plane and browser tests. Verify the development catalog against the rebuilt importer. Ship the bundle and catalog together or return both to their prior revision. Development keys cannot authorize a release.

The original test commit `48ac4519` remains unavailable. The regression cases here are independent. Live credentials, installed applications and cross-device pairing are outside this change.
