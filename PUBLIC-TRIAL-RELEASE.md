# Public trial release

2026-12-27: The GitHub Pages website publishes the approved static snapshot in `public-trial-release/`. It keeps the existing browser-local 15-minute trial clock and links to the now-live official account-based edition at https://play.dronesoccerlab.com/. Existing offline customers retain their original entry. The static snapshot is not the paid edition. No private backend, member database, credentials, or production-license configuration is included. The root source and prior production workflows remain unchanged except for the Pages artifact destination and integrity check.

To update the trial, replace the snapshot with a tested static build, exclude operator-only and unpublished materials, regenerate release.json SHA-256 entries, and run the trial browser smoke test before pushing.
