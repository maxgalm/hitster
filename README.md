# Beatgrid

Music bingo for up to 150 people per game. The master plays songs from a list or from music cards.
Everyone guesses and fills a 5x5 board on their own phone.

Beatgrid is an independent project with its own design. It reads the QR codes of
Hitster cards you own, and is not affiliated with Hitster, Jumbo or Spotify.

## Two ways to run it

| | Cloud | Laptop |
| --- | --- | --- |
| Who can host | Anyone who opens the page, many games at once | Whoever runs the laptop, one game |
| Who can join | Anyone with the six-digit code | Only devices on the same Wi-Fi |
| Music | 30-second clips from a song list, or the Hitster app | Beatgrid's scanner and Spotify, for up to five approved accounts |
| Setup | [CLOUD.md](CLOUD.md) | [INSTRUCTIONS.md](INSTRUCTIONS.md) |

Spotify's developer rules don't allow games, which also applies to the laptop version's Spotify connection.

## How it fits together

| Part | Runs on | Does |
| --- | --- | --- |
| `public/` | both | The pages for master, players and big screen. |
| `server/game.js`, `server/room.js` | both | The rules, and who may do and see what. |
| `server/` (the rest) | your laptop | Web server, saved game, and the check that devices are in the same network. |
| `cloud/worker.js` | Cloudflare | Creates games and finds them by code. Each game is its own Durable Object. |
| `cloud/songs.js`, `cloud/migrations/` | Cloudflare | Draws songs from the database and finds their clips at Deezer. |
| `scripts/import-songs.js` | your computer | Checks the song list and loads it into the database. |
| `docs/` | GitHub Pages | Scanner and Spotify remote for the master's phone. Contains no game data. |

The scanner is on GitHub Pages because iPhones only allow the camera and Spotify sign-in
on HTTPS pages. After a scan it opens the laptop's page again, passing only the card number.

## Using it on a laptop

See **[INSTRUCTIONS.md](INSTRUCTIONS.md)** for setup, hosting a game, the rules and fixing problems. In short:

```bash
npm install
npm run new   # start a fresh game; "npm start" continues the saved one
```

## Development

`npm test` checks the rules, network check and scanner logic. `node test/crowd.js` plays a full game with 150 simulated devices.
`npm run cloud` runs the cloud version locally, and `node test/cloud.js` plays full games against it.
Settings are environment variables or lines in `.env`: `PORT`, `LAN_IP`, `DECK_URL`, `DATA_DIR`.

## Credits

Card data: [songseeker-hitster-playlists](https://github.com/andygruber/songseeker-hitster-playlists) (MIT, see `docs/cards-LICENSE`).
QR reading: jsQR (Apache 2.0). QR drawing: qrcode-generator (MIT).
