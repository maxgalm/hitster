# Beatgrid in the cloud

Anyone who opens the page can start a game from their phone. No laptop, no shared Wi-Fi and no approved
Spotify account are needed. The master plays the songs with the official Hitster app.

## Publish it

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and [Node.js](https://nodejs.org) 22.9 or newer.
Run these in the `hitster` folder:

1. Install everything:

   ```bash
   npm install
   ```

2. Sign in to Cloudflare. A browser window opens and asks for permission:

   ```bash
   npx wrangler login
   ```

3. Publish. The first time, Cloudflare asks you to choose a name for your `workers.dev` address:

   ```bash
   npm run deploy
   ```

The last lines show your address, such as `https://beatgrid.<your-name>.workers.dev`. Share it with anyone who wants to play.
After changing the code, run `npm run deploy` again. Avoid doing that during a game.

To take the page offline and delete all games, run `npx wrangler delete`.

## Host a game

You need Hitster cards and the Hitster app.

1. Open the address and tap **Spiel erstellen**, then **Neues Spiel erstellen**. Enter your name.
2. Players scan the QR code on your screen, or open the address and type the six-digit code.
3. Choose a category for each color, the **Spielmodus** (**Klassisch** or **Punkte**) and when inactive players drop
   out, then tap **Spiel starten**.

Latecomers can join at any time: open the menu **☰** and choose **Spieler einladen** to show the QR code and game code.

Each turn:

1. Pick a category and tap **Runde starten**.
2. Switch to the Hitster app, scan a card and play the song. Don't look at the title if you are guessing too.
3. Return to Beatgrid and send your own guess. Tap **Antworten schließen** when most people have answered.
4. Enter what the card says and tap **Für alle auflösen**. Only what the category needs is required.
5. Wait for **Alle sind fertig**, then tap **Runde abschließen**.

To drop a turn before the reveal, tap **Runde überspringen**. Nothing of it counts. Stop the song in the Hitster app\nyourself; Beatgrid can't control it.\n\nKeep using the same phone and browser as master, because that browser holds the key to your game.
Don't use a private window: closing it loses the key. [INSTRUCTIONS.md](INSTRUCTIONS.md#categories) describes the categories, how to [manage players](INSTRUCTIONS.md#manage-players) and the rules.

## Install it like an app

Nothing to download from a store. Open the game's address once, then:

| Device | How |
| --- | --- |
| iPhone, iPad | Safari: Share button, then **Add to Home Screen** |
| Android | Chrome: menu, then **Install app** or **Add to Home screen** |
| MacBook | Safari: **File → Add to Dock**. Chrome: the install icon in the address bar |

The icon opens Beatgrid full screen. Installing is optional: guests can scan the QR code and play in the browser. On iPhones the installed app and Safari don't share their memory, so stay in the one you joined with until the game ends.

## Good to know

- **It is public.** Anyone with the address can start a game, and anyone with a game's code can join that game.
- **What is stored:** the names players choose, their answers and boards. A game is deleted 24 hours after its last action.
- **Spiel schließen und verlassen**, in the master's menu, ends the game for everyone and deletes it right away.
- **Neu anfangen** keeps the same code, but everyone must join again.
- **Free limits:** Cloudflare's free plan has [daily limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).
  If one is used up, games stop working until midnight UTC. A party is far below them.
- **Limits per internet connection:** 10 new games and 20 wrong codes a minute.
