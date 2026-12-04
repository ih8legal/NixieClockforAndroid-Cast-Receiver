# Nixie Clock - Cast receiver

The web receiver for the Nixie Clock Android app. A Chromecast (or other Google Cast device) loads this
page and draws a Nixie tube clock itself, using the settings the phone sends over a custom message
channel (`urn:x-cast:com.ih8legal.nixieclock`). It keeps running after the phone leaves.

Plain static files, no build step: `index.html`, `style.css`, `receiver.js` and `img/`.

## Hosting

Pushing to `main` deploys the site to GitHub Pages
(Settings > Pages > Source: **GitHub Actions**). It is then served at:

    https://ih8legal.github.io/NixieClockforAndroid-Cast-Receiver/

Open that address in a normal browser to check it shows a live clock. Settings can be tried with URL
parameters, for example `?effect=4&wave=1&showSeconds=1&use24h=1&leadingZero=1`.

## Using it with Cast

Register this address as a **Custom Receiver** in the
[Google Cast SDK Developer Console](https://cast.google.com/publish), add your Chromecast as a test
device (until the receiver is published), and paste the resulting App ID into the Cast tab of the
Nixie Clock app.

## Credits

Digit images: "Nixie Digits 1.0" by jrandomnoob, CC BY 3.0. See [NOTICE.md](NOTICE.md).
