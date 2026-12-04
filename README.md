# Crumble

Keep your tiny moon alive. Drive a little rover around a low-poly moon, dodge the comets that keep smashing into it (each one makes the moon smaller), and grab glowing core shards to grow it back.

Plays in any modern browser on Windows, Mac, Linux, Android and iPhone. No install, no build step.

## Controls

| | Desktop | Phone |
|---|---|---|
| Steer | `A` / `D` or `←` / `→` | Hold the left or right half of the screen |
| Pause | `Esc` or `P` | Pause button, top right |
| Start / retry | `Space` or `Enter` | Tap the button |

## Rules

- A red ring appears where a comet will land. Be outside it when it hits.
- Every impact shrinks the moon and leaves a crater. Craters slow you down.
- Each core shard grows the moon back a bit and is worth 10 points.
- You lose if a comet hits you or the moon shrinks below radius 15.
- Score = seconds survived + 10 per shard. Your best score is saved in the browser.

## Graphics

Cel-shaded style: toon lighting, ink outlines, wind-swept grass, trees, flowers, rock mesas, drifting clouds, soft shadows and glow. Comets dent the moon for real and burn away the grass and trees around the impact.

There are two quality levels, switchable from the pause menu:

- **High** (default on desktop): glow/bloom, sharper shadows, ~26k grass blades.
- **Low** (default on phones): no bloom, ~10k grass blades, lower resolution. Still looks the same style.

You can force one with `?q=high` or `?q=low` in the URL.

## Run it locally

Browsers block ES modules from `file://`, so serve the folder:

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Put it on GitHub Pages

1. Create a new **public** repository on GitHub (Pages is free for public repos).
2. Upload everything in this folder to the root of the repo (keep the `js`, `css` and `assets` folders).
3. In the repo, go to **Settings → Pages**, set **Source** to *Deploy from a branch*, choose `main` and `/ (root)`, and save.
4. After a minute the game is live at `https://<your-username>.github.io/<repo-name>/`.

## Files

- `index.html`: page and menus
- `css/style.css`: HUD and menu styling
- `js/game.js`: all game code (tweak the `CFG` block at the top to change difficulty)
- `js/vendor/`: Three.js r187 and a few of its addons (MIT license, see `THREE-LICENSE`)

## Testing hooks

`index.html?autoplay` starts a run straight away. `?autoplay&sim=10&bot` fast-forwards 10 seconds with a simple steering bot.
