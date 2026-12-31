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

## One-time setup

1. **Laptop:** install [Node.js](https://nodejs.org) 22.9 or newer, then run `npm install` in this folder.
2. **GitHub Pages:** in the repository, open Settings > Pages, choose "Deploy from a branch",
   branch `main`, folder `/docs`. The scanner appears at `https://maxgalm.github.io/hitster/`.
3. **Spotify** (the master needs Premium): create an app at
   [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), select "Web API", and add
   the redirect URI `https://maxgalm.github.io/hitster/` exactly like that, with the final slash.
   Put its Client ID (never the Client Secret) into `docs/config.js` and push.

## Playing

1. Connect laptop and phones to the same Wi-Fi and run `npm start`. Allow incoming connections if macOS asks.
2. Scan the QR code in the terminal with the **master's** phone. It gives control of the game, so keep it private.
3. Set a category for each color. Players scan the code on the master's phone, or open the address and type the four digits.
4. Open the big screen link on a TV or projector if you like.
5. Open Spotify on the phone and play any song for a second, so that it shows up as a player.
6. Each turn: pick a category, scan a card, close the answers, check the card, reveal, finish the turn.

Keep the laptop awake and plugged in: `caffeinate -i npm start` on a Mac. If the server stops, start it
again. The game is saved in `data/` and phones reconnect by themselves.

**Starting over:** the master can tap "Start over with a new game" at any point. To also lock out a phone
that opened the master link earlier, stop the server with `Ctrl+C` and run `npm run new`. That deletes the
saved game and creates a new master link.

## Rules

- A correct answer lets you mark one free field in the color of the current category.
- Decades and years are checked against the card. Artist, title and solo/group are judged by each player.
- A bingo is five in a row: horizontal, vertical or diagonal. New bingos are announced after the turn.
- Final ranking: bingos, then correct guesses, then longest streak.

## If something doesn't work

- **Phones can't open the page:** guest and venue Wi-Fi often stops devices from reaching each other
  ("client isolation"). Use a normal network or your own router. Test this at the venue beforehand.
- **Wrong address shown:** start with `LAN_IP=192.168.x.x npm start`.
- **No Spotify player found:** iPhones suspend Spotify when it has been silent for a while. Open it, play
  something briefly, go back. A Spotify Connect speaker is more dependable.
- **Spotify refuses the account:** it needs Premium and must be listed under "User Management" of the Spotify
  app. "Use another Spotify account" on the scanner page switches accounts.
- **Card not in the list:** start the song yourself, use "Start without scanning", and enter the card's details at the reveal.

## Development

`npm test` checks the rules, network check and scanner logic. `node test/crowd.js` plays a full game with 150 simulated devices.
Settings are environment variables or lines in `.env`: `PORT`, `LAN_IP`, `DECK_URL`, `DATA_DIR`.

**Moving to a cloud VM later:** who may connect and which address is shown are decided only in
`server/network.js`. A VM needs a different rule there (for example, same public address as the master) and HTTPS in front.

## Credits

Card data: [songseeker-hitster-playlists](https://github.com/andygruber/songseeker-hitster-playlists) (MIT, see `docs/cards-LICENSE`).
QR reading: jsQR (Apache 2.0). QR drawing: qrcode-generator (MIT).
