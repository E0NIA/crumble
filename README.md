# Crumble

Keep your tiny world alive. Pick a home planet, dodge whatever keeps smashing into it (each hit makes the planet smaller), and collect pickups to grow it back.

| Planet | You drive | Dodge | Slows you down | Collect |
|---|---|---|---|---|
| **Meadow Moon** | a rover | falling comets | craters | core shards |
| **Ocean World** | a tugboat | tsunamis that sweep across the sea | whirlpools (they also spin you) and islands | pearl clams |
| **Ice World** | a penguin on a sled | ice cracks that split open into crevasses | slippery frozen lakes (you slide) and crevasse walls | fish |

Each planet keeps its own best score. Choose a planet on the title screen (click a card, or use `←` / `→`), or link straight to one with `?world=meadow`, `?world=ocean` or `?world=ice`.

Plays in any modern browser on Windows, Mac, Linux, Android and iPhone. No install, no build step.

## Controls

| | Desktop | Phone |
|---|---|---|
| Steer | `A` / `D` or `←` / `→` | Hold the left or right half of the screen |
| Pause | `Esc` or `P` | Pause button, top right |
| Start / retry | `Space` or `Enter` | Tap the button |

## Rules (Meadow Moon)

- A red ring appears where a comet will land. Be outside it when it hits.
- Every impact shrinks the moon and leaves a crater. Craters slow you down.
- Each core shard grows the moon back a bit and is worth 10 points.
- You lose if a comet hits you or the moon shrinks below radius 15.
- Score = seconds survived + 10 per shard. Your best score is saved in the browser.

## Rules (Ocean World)

- A dashed red lane with arrows shows where a tsunami will sweep and which way it is going. Get out of the lane before the wave arrives.
- Every wave that crashes shrinks the ocean and leaves a whirlpool behind. Whirlpools slow you, spin you and pull you in.
- Islands are solid: you bounce off the beach.
- Each pearl clam grows the ocean back and is worth 10 points.
- You lose if a tsunami catches you or the ocean drains below radius 15.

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

## Rules (Ice World)

- A red zone with a glowing crack shows where the ice is about to split. Be off it when it opens.
- Every split shrinks the planet and leaves a crevasse. Crevasses are solid walls; after a while they freeze over again.
- Frozen lakes are slippery: you keep sliding the way you were going while you turn.
- Each fish grows the planet back and is worth 10 points.
- You lose if you fall into a crevasse or the ice shrinks below radius 15.

## Code layout

- `js/core.js`: shared engine (renderer, toon materials, particles, sound, game state).
- `js/worlds/meadow.js`, `js/worlds/ocean.js`, `js/worlds/ice.js`: one file per planet (scenery, player, hazards, pickups). A new planet is a new file that returns the same shape.
- `js/game.js`: game loop, planet select, input, camera and HUD.
