# How to use Beatgrid

Beatgrid is a music bingo for up to 150 people on the same Wi-Fi. One person, the **master**,
scans music cards and plays the songs. Everyone guesses on their own phone and fills a 5x5 bingo board.

- [What you need](#what-you-need)
- [Set up once](#set-up-once)
- [Start a game](#start-a-game)
- [Play a turn](#play-a-turn)
- [Guide for players](#guide-for-players)
- [End, restart or continue](#end-restart-or-continue)
- [Checklist before a party](#checklist-before-a-party)
- [Fix problems](#fix-problems)

> This guide is for hosting on your own laptop. To let anyone start a game from their phone, see [CLOUD.md](CLOUD.md).

## What you need

| Who | Needs |
| --- | --- |
| Host | A laptop with [Node.js](https://nodejs.org) 22.9 or newer |
| Master | A phone with the Spotify app and **Spotify Premium**, plus music cards with QR codes |
| Players | Any phone with a browser. No app, no Spotify, no account |
| Everyone | The same Wi-Fi, which must let devices reach each other |

A TV or projector is optional.

## Set up once

### 1. Get the game

```bash
git clone https://github.com/maxgalm/hitster.git
```

```bash
cd hitster
```

```bash
npm install
```

Run all later commands in this `hitster` folder.

### 2. Turn on the scanner page

The card scanner runs on GitHub Pages. For `maxgalm/hitster` it is already on, at <https://maxgalm.github.io/hitster/>.

Only if you use your own copy of the repository:

1. On GitHub, open **Settings > Pages**.
2. Choose **Deploy from a branch**, branch `main`, folder **`/docs`** (not `/ (root)`), and save.
3. Create a file named `.env` in the `hitster` folder with your own address:
   `DECK_URL=https://YOUR-NAME.github.io/YOUR-REPO/`

### 3. Connect Spotify

Already done for `maxgalm/hitster`. For your own copy:

1. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard) and select **Web API**.
2. Add your scanner page's address as the redirect URI, including the final `/`.
3. Put the app's **Client ID** into `docs/config.js`, then commit and push. Never put the Client Secret there.

**Every master's Spotify account must be allowed.** The account that created the app works. Add any other
account by name and email under **User Management** in the Spotify dashboard. Players don't need this.

## Start a game

1. Connect the laptop to the Wi-Fi your guests will use.
2. Start a new game. On a Mac, this also keeps the laptop awake:

   ```bash
   caffeinate -i npm run new
   ```

   On Windows or Linux, use `npm run new` and turn off sleep mode. Allow incoming connections if you are asked.
3. **Master:** scan the QR code in the terminal and enter your name.
   Keep this code private, because anyone who has it can control the game.
4. **Players:** scan the *second* QR code, shown on the master's phone under "Spieler einladen".
   Or open the address below it and type the six-digit game code.
5. **Big screen (optional):** open the `BIG SCREEN` link from the terminal in a browser connected to the TV.
6. **Master:** choose a category for each color and a **Spielmodus**, then tap **Spiel starten**. Both are then fixed.
   - **Klassisch** (default): most bingos first, then most right answers, then the longest run of right answers.
   - **Punkte**: a bingo gives 3 points, a right answer 1, and the longest run in the game 3 more. A run needs at least
     two right answers in a row; players who share it all get the 3 points. Equal points share a place.
   Here you also choose when inactive players drop out (see below).
   Latecomers can still join with the same code.

### Categories

| Category | Correct when | Checked by |
| --- | --- | --- |
| Interpret | You named the performer | the player |
| Songtitel | You named the song | the player |
| Solo oder Gruppe | You chose the right one; duets count as groups, guests don't | the player |
| Jahrzehnt | The decade matches | the game |
| Genaues Jahr | The year matches | the game |
| Jahr ± 2, ± 3, ± 4 | You are within that many years | the game |
| Vor 2000? | You chose the right side of 2000 | the game |

## Play a turn

These steps are for the master.

1. Pick a category, or tap **Zufällig wählen**. The time to answer is 60 seconds unless you change it.
2. Tap **Karte scannen** and hold the card's QR code in front of the camera. The song starts and your phone
   returns to the game. The first time, connect Spotify and allow the camera.
3. Send your own guess if you are playing along. Don't look at Spotify or the lock screen: they show the title.
4. Tap **Antworten schließen** when most people have answered. A time limit does this by itself.
5. Compare the title, artist and year with the printed card, and correct them if needed. Tap **Für alle auflösen**.
6. A yellow box names the players who are still choosing. Wait until it says **Alle sind fertig**, then tap **Runde abschließen**. You can also tap **Trotzdem abschließen**, but then those players lose their field for this turn. New bingos are announced to everyone.

Wrong song, or something else went wrong? Tap **Runde überspringen** any time before the reveal. Nothing of that
turn counts, everyone is told, and you are back at the category choice. Spotify is paused for you.

**Musiksteuerung** lets you pause, resume, restart the song or choose another speaker.

Tapped the wrong field? Tap it again to take it back and choose another one. This works until the master ends the round.

## Manage players

The menu button **☰** at the top right holds everything besides the current turn.

- **Spieler einladen:** shows the QR code and the game code, so latecomers can join. Players have this entry too.
- **Rangliste:** during the game, open the menu and choose **Rangliste**. It counts finished turns.
- **Spieler entfernen:** open the menu and choose **Spieler entfernen**. Tap **Entfernen** next to a name, or tick several
  names and tap **Ausgewählte entfernen**. Before the start you can also tap a name in the player list.
  Their boards are deleted. They could join again with the code, but get a new board.
- **Inactive players** drop out after 5 minutes, or 10 or 15 if you choose so before you start. Inactive means that Beatgrid is closed
  or the phone is locked. Just not answering doesn't count. Waiting for the start doesn't count either, and when you
  do nothing for more than three minutes, the clock stops until you continue. The master never drops out.

## Guide for players

1. Join with the QR code or the six-digit code, and enter a name.
2. When the song plays, send your guess. You can change it until the master closes the answers.
3. After the reveal:
   - Years and decades are checked for you.
   - For artist, title, and solo or group, say honestly whether you were right.
4. If you were right, mark **one** free field in the color of the current category.
5. Five in a row is a bingo: horizontal, vertical or diagonal. You can get several.

If your phone locks or loses the connection, open the page again in the same browser. Your board is still there, unless you were away longer than the master allows.

To quit early, choose **Spiel verlassen** in the menu. Your board is deleted and you no longer appear in the results.

With the laptop server you can put Beatgrid on an iPhone's Home Screen too (Safari: Share, then **Add to Home Screen**). Browsers offer a real install only for the cloud version, which uses HTTPS.

## End, restart or continue

| You want to | Do this |
| --- | --- |
| Show the final results | Menu, then **Spiel beenden**, after any turn |
| Play again | Tap **Neues Spiel** on the results page |
| Abandon the current game | Master's menu, then **Neu anfangen** |
| Stop the server | Press `Ctrl+C` in the terminal. The game is saved |
| Continue the saved game | `npm start` |
| Start fresh and block old master links | `npm run new`. This deletes the saved game |

After a new game, everyone joins again with the new code.

The final ranking counts bingos first, then correct guesses, then the longest streak.

## Checklist before a party

- [ ] Test at the venue, on its Wi-Fi, with 5 to 10 phones.
- [ ] Ask how many devices the Wi-Fi can handle. 150 can be too many for a home router.
- [ ] Scan a few cards from every box you will use.
- [ ] Play several turns in a row to see that Spotify keeps responding.
- [ ] Plug in the laptop and the master's phone.
- [ ] Start with `npm run new`, so no test players are left.

## Fix problems

| Problem | Solution |
| --- | --- |
| `Could not read package.json` | The terminal is in the wrong folder. Go to the `hitster` folder first. |
| `Port 8080 is already in use` | The game is already running in another terminal. Stop it there with `Ctrl+C`. |
| `.env not found` | Harmless. The file is optional. |
| Phones can't open the page | Use the same Wi-Fi, not mobile data. Guest networks often block devices from each other; use your own router. Check the laptop's firewall. |
| The address in the terminal is wrong | Start with `LAN_IP=192.168.x.x npm start`, using the laptop's real address. |
| The address stopped working | It changes with the Wi-Fi. Restart with `npm start` and use the new QR codes. |
| "Zu viele falsche Codes" | Wait one minute, then try again. |
| A player can't enter anything | Check that the answers are still open. If so, reload the page: the player keeps the name and board. |
| Spotify shows a redirect URI error | The redirect URI in the Spotify dashboard must match the scanner page exactly, including the final `/`. |
| Spotify doesn't allow the account | It needs Premium and must be listed under User Management. Tap **Anderes Spotify-Konto verwenden** to switch. |
| No Spotify player found | Open Spotify, play any song for a second, go back and tap **Liste aktualisieren**. |
| The camera is blocked | Allow camera access for the scanner page in the browser's settings. |
| A card isn't in the list, or Spotify lacks the song | Scan another card. Or play the song yourself, tap **Ohne Scannen starten**, and enter the card's details before the reveal. |

For how the code is organized and tested, see the [README](README.md).
