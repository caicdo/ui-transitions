import { Players } from "@rbxts/services";
import UITransitions from "shared/UITransitions";

const playerGui = Players.LocalPlayer.WaitForChild("PlayerGui");

// Expected PlayerGui layout for this example:
//   HUD (ScreenGui)
//     Main | (or Left + Right)
//     Buttons (Frame)            -- hudButtons: one opener button per screen, named to match
//       Inventory (ImageButton)
//       Settings (ImageButton)
//   Inventory (ScreenGui)
//     Main (Frame)
//       CloseButton (ImageButton)  -- matched by name containing "close"
//   Settings (ScreenGui)
//     Main (Frame)
//       CloseButton (ImageButton)
const hud = playerGui.WaitForChild("HUD") as ScreenGui;
const hudButtons = hud.WaitForChild("Buttons");

UITransitions.Initialize(hud, hudButtons, {
	Inventory: { HideHUD: false },
	Settings: { HideHUD: true },
});

UITransitions.RegisterExternalEvent("Settings", (opening) => {
	if (opening) {
		print("Settings opened — pause gameplay input here");
	} else {
		print("Settings closed — resume gameplay input here");
	}
});

Players.LocalPlayer.CharacterAdded.Connect(() => {
	UITransitions.Reset();
});
