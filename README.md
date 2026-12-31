# Beatgrid

Music bingo for up to 150 people on one Wi-Fi. The master scans music cards with a
phone and Spotify plays the song. Everyone guesses and fills a 5x5 board on their own phone.

Beatgrid is an independent project with its own design. It reads the QR codes of
Hitster cards you own, and is not affiliated with Hitster, Jumbo or Spotify.

## How it fits together

| Part | Runs on | Does |
| --- | --- | --- |
| `server/`, `public/` | your laptop | The game. Only devices in the laptop's own network can connect. |
| `docs/` | GitHub Pages | Scanner and Spotify remote for the master's phone. Contains no game data. |

The scanner is on GitHub Pages because iPhones only allow the camera and Spotify sign-in
on HTTPS pages. After a scan it opens the laptop's page again, passing only the card number.

## Using it

See **[INSTRUCTIONS.md](INSTRUCTIONS.md)** for setup, hosting a game, the rules and fixing problems. In short:

```bash
npm install
npm run new   # start a fresh game; "npm start" continues the saved one
```

## Development

`npm test` checks the rules, network check and scanner logic. `node test/crowd.js` plays a full game with 150 simulated devices.
Settings are environment variables or lines in `.env`: `PORT`, `LAN_IP`, `DECK_URL`, `DATA_DIR`.

**Moving to a cloud VM later:** who may connect and which address is shown are decided only in
`server/network.js`. A VM needs a different rule there (for example, same public address as the master) and HTTPS in front.

## Credits

Card data: [songseeker-hitster-playlists](https://github.com/andygruber/songseeker-hitster-playlists) (MIT, see `docs/cards-LICENSE`).
QR reading: jsQR (Apache 2.0). QR drawing: qrcode-generator (MIT).
