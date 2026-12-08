# RackLog mobile

The native iOS and Android app: a [Capacitor](https://capacitorjs.com) shell
that carries the built web app from `../web` and shows it in a web view.

> **Status: scaffold, not yet built or run on a device.** The projects were
> generated and configured on a machine without Xcode and without the Android
> SDK. Everything under "What the shell adds" is written against the
> documented plugin APIs and still has to be tried on real phones.

## What the shell adds

- **NFC on the iPhone.** Safari gives web pages no NFC. In the app, "NFC-Tag
  lesen" uses the phone's own reader through
  [`@capgo/capacitor-nfc`](https://github.com/Cap-go/capacitor-nfc)
  (`web/src/scanner/nativeNfc.ts`). Android uses the same path.
- **Opens without a connection.** The app's files are on the device, so it
  starts anywhere. Gear and waiting inspections come from the same offline
  store as in the browser (`web/src/offline`).
- **One app for every installation.** On first start the app asks for the
  address of the RackLog server (`web/src/server.ts`, `ServerSetup.tsx`). The
  sign-in screen shows the server and lets the user change it.

The camera scanner is the same WebAssembly scanner as in the browser. It is
deliberately not swapped for the phones' built-in barcode readers: those do
not read Micro QR and rMQR, and the app's own pipeline is what was tuned for
laser-engraved codes.

## How it talks to the server

The web view loads the app from the device (`capacitor://localhost` on iOS,
`https://localhost` on Android), so every API call is cross-origin. Two
settings in `capacitor.config.ts` deal with that:

- `CapacitorHttp` sends `fetch()` calls to other hosts through the phone's
  HTTP stack, where the browser's cross-origin rules do not apply. The server
  needs no CORS configuration.
- `CapacitorCookies` keeps the server's refresh-token cookie in the native
  cookie store.

The server must be reachable over **HTTPS**. Both platforms refuse plain
`http://` addresses by default.

## Build

You need Node.js 24 or newer (the current LTS is best), and Xcode 27 or
newer (iOS) or Android Studio with JDK 21 or newer (Android). The app runs on
iOS 16 and Android 8 (API 26) and up.

```bash
npm install
```

The project was moved to Capacitor 9 with `npx cap migrate` on a machine
without Java, so the Gradle wrapper still has its old scripts. Before the
first Android build, regenerate them once from `android/`:

```bash
./gradlew wrapper --gradle-version 9.8.2 --distribution-type all
```

```bash
npm run ios
```

```bash
npm run android
```

Both build the web app, copy it into the native project (`cap sync`) and open
the IDE. Run it on a device from there.

After changing anything in `../web`, run `npm run sync` again.

### iOS signing and NFC

- Set your team under *Signing & Capabilities* in Xcode.
- NFC needs the **NFC Tag Reading** capability on the App ID, which requires
  a paid Apple Developer account. `App/App.entitlements` already asks for the
  `TAG` session format; without the capability the app will not sign. To try
  the app without NFC, clear *Code Signing Entitlements* in the build
  settings.
- The bundle ID is `org.racklog.app` (`capacitor.config.ts` and the Xcode
  project). Change both if you publish under your own account.

## Keeping web and mobile in step

`@capacitor/core` and `@capgo/capacitor-nfc` are dependencies of **both**
`../web/package.json` (the JavaScript side, bundled into the web app) and
this package (the native side). Keep the versions the same, or the web app
calls a plugin API the native code does not have.

## Tests

`../web/e2e/native.spec.ts` covers the web side of the shell in a desktop
browser that is told it runs in the Android shell: the server choice, that
requests go to the chosen server, and that no service worker is registered.
What the shell itself does (native HTTP, cookies, NFC, camera permission) can
only be tested on a device or emulator.

## Not done yet

- A first run on an iPhone and an Android phone: sign-in, cookie-based
  session refresh, camera permission, NFC read, CSV import and PDF download
  through `CapacitorHttp`.
- Tag IDs read natively against tag IDs read by Web NFC for the same tag. Both
  are the serial number as upper-case hex, but ISO 15693 tags report their
  bytes in a different order on some platforms.
- App icon and splash screen (still Capacitor's defaults).
- Invitation links (`…/#/einladung/<token>`) open the browser, not the app.
- Store listings.
