# CI helpers

Both workflows in `.github/workflows/` are active and run on every push to `main`:

- `pages.yml` builds the site with `tools/build-web.sh dist` and deploys it to GitHub Pages:
  https://ahmediftikhar02.github.io/8BallPool-Simulator/
- `android.yml` builds the Android APK with Capacitor, publishes it as the latest
  release (`app-build-N`) and deletes older app builds, keeping the newest 3.

Files used by the Android build:

- `android/MainActivity.java` replaces Capacitor's generated activity: immersive
  full screen (status bar and bottom navigation bar hidden, edge to edge under
  the camera cutout, bars come back only briefly on an edge swipe).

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
