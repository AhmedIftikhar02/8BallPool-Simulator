# CI helpers

Both workflows in `.github/workflows/` are active and run on every push to `main`:

- `pages.yml` builds the site with `tools/build-web.sh dist` and deploys it to GitHub Pages:
  https://ahmediftikhar02.github.io/8BallPool-Simulator/
- `android.yml` builds the Android APK with Capacitor, publishes it as the latest
  release (`app-build-N`) and deletes older app builds, keeping the newest 3.

Files used by the Android build:

- `native/MainActivity.java` replaces Capacitor's generated activity: immersive
  full screen (status bar and bottom navigation bar hidden, edge to edge under
  the camera cutout, bars come back only briefly on an edge swipe).

## Live updates in the Android app

The app loads the live site (`server.url` in `capacitor.config.json`), so every
push that deploys GitHub Pages reaches installed phones the next time the app
opens. No reinstall needed. If the phone is offline on the very first launch,
the copy bundled in the APK is shown instead (`errorPath`); after that the
site's service worker keeps an offline copy.

A new APK is only needed when native things change (icon, orientation,
`MainActivity.java`, Capacitor version).

## App signing key (set once)

Android only installs an APK over an existing one when both are signed with the
same key. Without the secrets below, every CI build gets a new random debug key
and phones must uninstall the old app first (which also wipes its settings).

Create a key once, on any computer with Java:

```bash
keytool -genkeypair -v -keystore release.keystore -alias pool -keyalg RSA -keysize 2048 -validity 10000
```

Then add four repository secrets under Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | output of `base64 -i release.keystore` (one line) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password you chose |
| `ANDROID_KEY_ALIAS` | `pool` (or the alias you used) |
| `ANDROID_KEY_PASSWORD` | the key password (same as the keystore password if you pressed Enter) |

Keep `release.keystore` and its password somewhere safe and never commit it: a
lost key means one more uninstall, a leaked key lets others sign "updates".

## Optional: TURN relay for online play

Online 1v1 connects the two phones directly. Some networks (many mobile-data
carriers, strict office or campus Wi-Fi) block direct connections; a TURN relay
fixes that. Create one (for example a free Metered.ca or Twilio account) and add
three repository secrets under Settings → Secrets and variables → Actions:

| Secret | Example |
|---|---|
| `TURN_URLS` | `turn:global.relay.example.com:443?transport=tcp,turns:global.relay.example.com:443` |
| `TURN_USERNAME` | the username from the provider |
| `TURN_CREDENTIAL` | the password / credential from the provider |

The next push builds them into the web and Android versions. Without them the
game uses STUN only, as before.
