# UITransitions

A lightweight menu/GUI transition engine for Roblox. It handles the part of a game's UI shell
that's almost always hand-rolled and almost never reusable: sliding screens in and out,
coordinating which screen is "currently open," hiding/restoring the HUD while a menu is up,
hover-scale feedback on icon buttons, and a small "unseen content" dot indicator that clears
itself once the player actually looks at (or scrolls to) the thing it's pointing at.

It has **zero dependencies on any other module** — no config files, no other systems to wire in
first. Every game-specific behavior (what happens when a particular screen opens, what data to
refresh, what to pause) is registered from the outside through `RegisterExternalEvent`.

Extracted and cleaned up from a larger production RP game where it drives the whole UI shell
(inventory, map, settings, shop, etc.) across a dozen-plus screens.

Written in [TypeScript](https://roblox-ts.com/) (compiled to Luau via roblox-ts) — see
[Installation](#installation) for the build step.

## Features

- Slide-in/slide-out screen transitions, driven entirely by `TweenService`
- Automatic opener-button ↔ ScreenGui wiring by name, plus a manual path (`HandleExternalButton`)
  for buttons that live outside the standard HUD button container
- HUD hide/restore while a designated menu is open (`HideHUD` per screen)
- Hover-scale + icon-tilt feedback on any button, wired automatically or via `AnimateButtons`
- A notification-dot system (`AddNotification`) that dismisses itself when the target becomes
  visible on screen — including scrolling into view inside a `ScrollingFrame`
- A `LookAtMe` attention-pulse helper for drawing the eye to something (e.g. an unclaimed reward)
- `Reset()` to snap every screen back to closed after a character respawn
- One extension point (`RegisterExternalEvent`) for all game-specific side effects — nothing
  game-specific lives inside the module itself

## Installation

This is a [roblox-ts](https://roblox-ts.com/) project synced into Roblox with [Rojo](https://rojo.space/).

Prerequisites: Node.js 18+, npm, and Rojo 7+ (pinned in [rokit.toml](rokit.toml) — run
`rokit install` if you use [Rokit](https://github.com/rojo-rbx/rokit)).

```bash
npm install        # installs roblox-ts + Roblox API type definitions
npm run build       # compiles src/**/*.ts -> out/**/*.luau
rojo build -o UITransitions.rbxlx   # or `rojo serve` while Studio has the Rojo plugin connected
```

`npm run watch` recompiles on save instead of a one-shot build — pair it with `rojo serve` for
live sync into Studio. `default.project.json`'s `$path`s point at `out/`, not `src/` — that's
where the compiler writes; point your own Rojo project at `out/shared/UITransitions.luau` (it
belongs in `ReplicatedStorage`, since only the client requires it but Rojo projects conventionally
keep reusable modules under `ReplicatedStorage.Shared`) if you're integrating this into a larger
place file rather than building it standalone.

## Expected GUI structure

UITransitions doesn't create any GUI — it expects `ScreenGui`s that already exist in
`PlayerGui`, each shaped like:

```
SomeScreenGui (ScreenGui)
  Main (Frame)              -- required; this is what actually slides
    CloseButton (...)       -- any Text/ImageButton whose name contains "close"
```

and a persistent HUD `ScreenGui` with a `Main` frame, or a `Left`/`Right` pair, that
`moveHUD` slides off-screen when a `HideHUD = true` menu opens.

## Quick start

```ts
import UITransitions from "shared/UITransitions";

UITransitions.Initialize(hud, hudButtons, {
	Inventory: { HideHUD: false },
	Settings: { HideHUD: true },
});

// Anything game-specific happens here, not inside the module:
UITransitions.RegisterExternalEvent("Settings", (opening) => {
	if (opening) {
		pauseGameplayInput();
	} else {
		resumeGameplayInput();
	}
});

game.GetService("Players").LocalPlayer.CharacterAdded.Connect(() => {
	UITransitions.Reset();
});
```

See [`src/client/Example.client.ts`](src/client/Example.client.ts) for a complete, runnable
example (including the expected `PlayerGui` layout as comments) and the doc comment above every
public method in [`src/shared/UITransitions.ts`](src/shared/UITransitions.ts) for the full API.

## API surface

| Method | Purpose |
|---|---|
| `Initialize(hud, hudButtons, frames)` | Wire every `{screenName = {HideHUD}}` entry to its opener button and close buttons |
| `HandleExternalButton(vitalInfo, listInfo?)` | Wire a single button outside the HUD button container; optionally scroll a nested list on open |
| `OpenGui(gui)` | Open a screen programmatically (e.g. from a `ProximityPrompt` or `RemoteEvent`) |
| `CloseCurrentGui()` | Close whatever screen is currently open |
| `RegisterExternalEvent(guiName, callback)` | The extension point — hook game logic to a screen's open/close |
| `AddNotification(buttons, target)` / `DismissNotification(target)` | "Unseen content" dot that self-clears when `target` is seen |
| `AnimateButtons(buttons)` | Add hover-scale feedback to buttons not passed into `Initialize` |
| `LookAtMe(button, bool)` | Pulse an attention ring on `button.LookAtMe` until turned off |
| `Reset()` | Snap all screens closed and restore the HUD (call on respawn) |

## License

MIT — see [LICENSE](LICENSE).
