# stage-lights

[한국어](README.md) · English

**Concert lighting for any three.js scene. Pass in where the fixtures are, and beams, haze, lasers, flames and fireworks run together on one beat.** One file, nothing to download besides three.js. Give Claude Code this address and it lights the scene you already have.

![Blue beams sweep over a stage while flames rise, lasers turn from red to green and fireworks go off one after another](docs/stage.webp)

[**Try it**](https://forexms78.github.io/stage-lights/) · [Use it](#use-it) · [Change it](#change-it-in-words) · [How it works](#how-it-works) · [Measurements](#measurements) · [Flash safety](#flash-safety) · [Limits](#limits)

## Use it

In a project that uses three.js, say this to Claude Code. You don't need to read the code.

```text
Use https://github.com/forexms78/stage-lights
to add concert lighting to this scene. Leave out the lasers.
```

Claude reads [SKILL.md](SKILL.md), downloads what it needs and places the lights to match the size and direction of your scene.

If you'll use it often, install it once. After that, "add stage lighting" is enough, without the address. In Claude Code you can also call it with `/stage-lights`.

Claude Code

```bash
git clone https://github.com/forexms78/stage-lights.git ~/.claude/skills/stage-lights
```

Codex

```bash
git clone https://github.com/forexms78/stage-lights.git ~/.agents/skills/stage-lights
```

Other agents. Pick yours on screen (Node 22.20 or later).

```bash
npx skills add forexms78/stage-lights
```

If you installed with git clone, run `git pull` in that folder to update. For agents other than Claude Code, we have only checked that the files install.

To wire it up by hand, follow [SKILL.md](SKILL.md), which also lists what each fixture type accepts. It is written in Korean, but the code blocks work as they are.

## Change it in words

Ask for changes in plain words, or name the option.

| Say this | Option |
|---|---|
| "Put four beams on each side" | `fixtures` (required). Type, position, direction and color |
| "This stage faces left" | `facing` (default `[0, 0, 1]`). Where the stage looks. Positions and any `direction` you gave stay as they are |
| "Follow this song" | `bpm` (default `120`). Tempo. Also pass the current beat to `update` |
| "Thin out the haze" | `haze` (default `0.85`). Density. `0.4` is clearly thinner. The beams and lasers fade with it, and at 0 they disappear |
| "Turn off lasers and strobes" | `on` (default all on). Turns off `laser` and `strobe`. Flames and fireworks stay |
| "Make it run on weaker devices" | `low` (default `false`). Fewer laser lines, sparks and haze layers |
| "Reduce the motion" | `reducedMotion` (default device setting). Only beams and lasers, moving slowly |

## Why

Put a translucent cone on a 3D stage and the beam looks like a paper hat. What we see at a concert is haze lit by the lamp, and a cone is only a hollow shell. Its edges are sharp, its brightness never falls off and the air inside is uniform.

![Left: two translucent cones with sharp rims. Right: two stage-lights beams whose edges and ends fade out](docs/cone-vs-beam.jpg)

*Same position, same direction. Translucent cones on the left, stage-lights on the right.*

Every light here follows one rule: **haze at that point × density of the light × thickness along the line of sight**.

## How it works

1. **Find the closest point.** For every pixel, a formula gives the point where the line of sight comes closest to the axis of the beam. There is no marching through the volume, which keeps it light.
2. **Multiply three values.** At that one point it reads the thickness, the light density and the haze.
3. **Share the haze.** Beams and lasers read the same haze, so lights that meet brighten and fade together.
4. **Follow one beat chart.** A cycle is 32 beats. Lasers and strobes build over the last four, then flames, CO2 and fireworks go off on the first.

[The full explanation](docs/how-it-works.md) is in Korean.

## Measurements

| Pixels | Every effect on at once | All effects off |
|---|---|---|
| 1440×900 | 4.0 ms | 3.1 to 3.3 ms |
| 2880×1800 | 6.6 to 7.0 ms | 4.9 to 5.3 ms |

Time to draw one frame. At 60 frames per second the budget is 16.7 ms. Measured on the demo (20 beams, 4 lasers, 6 flames, 4 CO2 jets, 5 strobes, 4 fireworks) with bloom, in Chromium on an Apple M5 laptop, as the median of three runs of 60 frames. Other programs were running at the time.

## Flash safety

Fast flashing can trigger seizures in people who are sensitive to light. The [web accessibility guidelines](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html) say no more than three flashes per second. stage-lights stays lower, at **2.1 per second**.

- Up to 120 bpm it flashes once per beat. Above that, once every two beats.
- Even if you change the tempo or pass the beat yourself, the next flash waits 1/2.1 s after the last one.
- A beam sweeping quickly also makes one spot flicker, so the sweeps are slowed down as well.
- With reduced motion turned on, flames, CO2, strobes and fireworks do not appear.
- "Turn off strobes" turns off only the strobe lights. If people who are sensitive to light will see the scene, say "Reduce the motion" instead. That turns off all four.
- It cannot guard against other flashes you add to the scene.
- The strobes were off when the picture at the top was recorded.

`node --test` checks the flash interval and reduced motion.

## Limits

- It is for dark scenes. Light is added on top, so it vanishes against a bright background.
- It draws light in the air only. Floors and people are not lit and cast no shadows. The light of flames and strobes is available as `fx.flash`, which you can copy to a point light.
- It runs on the three.js `WebGLRenderer` only. Checked with 0.187.
- **Not yet opened in Safari, Firefox or on a real phone.**

## License

[MIT](LICENSE). three.js in `vendor/` is under [its authors' MIT license](vendor/LICENSE). Version history is in the [Korean README](README.md#버전-히스토리).
