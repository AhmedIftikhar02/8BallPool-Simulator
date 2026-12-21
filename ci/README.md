# CI workflows (to activate)

GitHub only lets a workflow file be added by someone with the `workflow` permission.
Move each file to `.github/workflows/` once, from the GitHub website:

1. Open `ci/pages.yml` → pencil (Edit) → change the file name box to `.github/workflows/pages.yml` → Commit changes.
2. Do the same for `ci/android.yml` → `.github/workflows/android.yml`.
3. Settings → Pages → Build and deployment → Source: **GitHub Actions**.

- `pages.yml` publishes the game to https://ahmediftikhar02.github.io/8BallPool-Simulator/
- `android.yml` builds the Android APK and attaches it to the latest release.
