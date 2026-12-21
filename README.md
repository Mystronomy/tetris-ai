# Tetris AI

I made a browser extension that plays [Tetris](https://play.tetris.com/) and [Jstris](https://jstris.jezevec10.com/?play=2). It watches the board and uses the same keys I’d press if I were playing. So far, I’ve gotten it through level 30 on Tetris.com.

## Running it

1. [Download the ZIP](https://williamnguyen-dev.github.io/assets/Tetris_AI.zip) and extract it, or clone this repo.
2. Open `chrome://extensions` or `edge://extensions`. Turn on **Developer mode**, click **Load unpacked**, and select the folder with `manifest.json` in it.
3. Open [Jstris Practice](https://jstris.jezevec10.com/?play=2), click the board, and press **F8**. Press **F8** again to stop. On Tetris.com, click **Play** first.

If you already had the game open, refresh the tab. Use solo practice or a private room where bots are allowed and everyone’s on board.

## How it plays

The two sites draw the game differently, so I wrote a [board reader for Tetris.com](vision.js) and [one for Jstris](jstris-vision.js). Both give the bot the same view of the game. Each row is a 10-bit number, with one bit for each square.

The [planner](planner.js) tries the places the current piece can actually reach, including moves that use hold. It scores each board based on things like how high the stack is and how many holes the move would bury. Then it keeps a handful of promising boards and tries the next piece on each one. This is called beam search.

On the **Deep** setting, it can look at up to four pieces on Tetris.com and six on Jstris, counting the one in play. If it runs out of time, it goes with the last search depth it finished.

On Jstris, even moving one square to the left can get tricky. If the left arrow repeats, the piece moves two squares. Tap right to correct it and the same thing can happen again. Now the piece is right back where it started.

That’s why I have the [controller](pilot.js) check where the piece actually ended up after each key press. If it went too far, the bot switches to shorter taps. Before a hard drop, it checks that all four squares will land where the planner intended.

## A few settings worth trying

- To watch it think through a move, turn on the **HUD** and set **Speed** to 1 piece per second.
- For a full run on Tetris.com, try **Max** speed with **Deep**, **Survival**, and **Hold**.
- **High score** leaves room for four-line clears. **Survival** prioritizes keeping the stack low. On Jstris, **Versus** also considers T-spins, combos, and incoming garbage.

<details>
<summary>Controls and troubleshooting</summary>

| Action | Key |
| --- | --- |
| Move | Left or right arrow |
| Rotate clockwise | Up arrow |
| Rotate counterclockwise | Z |
| Hold | C |
| Soft drop | Down arrow |
| Hard drop | Space |

If the bot keeps saying **Waiting for board** on Jstris, try the default solid skin on a standard 10 × 20 board. If that doesn’t help, turn off **Use WebGL** under **Settings → Other** and reload the page.

If you see **Resyncing** a lot, check your key bindings and lower the speed. Keep the game tab visible while the bot is running.

</details>

Everything runs locally in your browser. The extension saves your settings in browser storage.
