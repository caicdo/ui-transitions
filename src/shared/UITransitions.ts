import { Players, TweenService } from "@rbxts/services";

const INFO_FAST = new TweenInfo(0.1, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut);
const INFO_MED = new TweenInfo(0.2, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut);
const INFO_SLOW = new TweenInfo(0.5, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut);

export interface FrameConfig {
	HideHUD?: boolean;
}

export interface ExternalButtonInfo {
	button: GuiButton;
	guiName: string;
	event?: BindableEvent | RemoteEvent;
	args?: unknown;
}

export interface ExternalButtonListInfo {
	ListName: string;
	CanvasPos: Vector2;
}

interface NotificationEntry {
	buttons: GuiObject[];
	target: GuiObject;
	screenGui: ScreenGui;
	list?: ScrollingFrame;
	watch: RBXScriptConnection[];
	dismissed: boolean;
}

interface ButtonTweens {
	iconTween?: Tween;
	scaleTween?: Tween;
}

class UITransitionsClass {
	private readonly playerGui: PlayerGui;
	private hud?: ScreenGui;

	private animatingGuis = false;
	private inanim = new Map<string, ButtonTweens>();
	private currentButton?: GuiObject;

	private readonly handledGuis = new Set<string>();
	private readonly states = new Map<string, boolean>();
	private readonly externalEventCallbacks = new Map<string, (opening: boolean) => void>();
	private readonly buttonsLookAtMe = new Map<GuiObject, boolean>();

	private readonly scaledButtons = new Map<GuiObject, UIScale>();
	private resetToken = 0;

	private hudState = true; // true = HUD docked normally, false = HUD slid off-screen
	private currentGui?: ScreenGui;

	private readonly activeNotifications = new Array<NotificationEntry>();
	private readonly openGuis = new Map<ScreenGui, boolean>();

	constructor() {
		this.playerGui = Players.LocalPlayer.WaitForChild("PlayerGui") as PlayerGui;
	}

	private setNotificationVisible(obj: GuiObject | undefined, visible: boolean): void {
		if (!obj) return;
		const notif = obj.FindFirstChild("Notification");
		if (notif && notif.IsA("GuiObject")) {
			notif.Visible = visible;
		}
	}

	private getVisibilityChain(obj: Instance): GuiObject[] {
		const chain = new Array<GuiObject>();
		let current: Instance | undefined = obj;
		while (current && current.IsA("GuiObject")) {
			chain.push(current);
			current = current.Parent;
		}
		return chain;
	}

	private chainVisible(obj: Instance): boolean {
		let current: Instance | undefined = obj;
		while (current && current.IsA("GuiObject")) {
			if (!current.Visible) return false;
			current = current.Parent;
		}
		return true;
	}

	private sectionInView(section: GuiObject, list: ScrollingFrame): boolean {
		if (!section.Visible) return false;
		// map the section into canvas space to compare it against the scroll window
		const sectionTopInCanvas = section.AbsolutePosition.Y - list.AbsolutePosition.Y + list.CanvasPosition.Y;
		const sectionBottom = sectionTopInCanvas + section.AbsoluteSize.Y;
		const windowTop = list.CanvasPosition.Y;
		const windowBottom = windowTop + list.AbsoluteWindowSize.Y;
		return sectionBottom > windowTop && sectionTopInCanvas < windowBottom;
	}

	private disconnectWatch(entry: NotificationEntry): void {
		for (const conn of entry.watch) {
			conn.Disconnect();
		}
		entry.watch = [];
	}

	private dismiss(entry: NotificationEntry): void {
		if (entry.dismissed) return;
		entry.dismissed = true;
		this.disconnectWatch(entry);
		for (const button of entry.buttons) {
			this.setNotificationVisible(button, false);
		}
		this.setNotificationVisible(entry.target, false);
	}

	private startWatching(entry: NotificationEntry): void {
		if (entry.dismissed) return;
		this.disconnectWatch(entry);

		const target = entry.target;
		const list = entry.list;

		const evaluate = () => {
			if (entry.dismissed) return;
			const seen = list ? this.sectionInView(target, list) : this.chainVisible(target);
			if (seen) {
				this.dismiss(entry);
			}
		};

		if (list) {
			entry.watch.push(list.GetPropertyChangedSignal("CanvasPosition").Connect(evaluate));
			entry.watch.push(list.GetPropertyChangedSignal("AbsoluteWindowSize").Connect(evaluate));
			entry.watch.push(target.GetPropertyChangedSignal("AbsolutePosition").Connect(evaluate));
			entry.watch.push(target.GetPropertyChangedSignal("Visible").Connect(evaluate));
		} else {
			for (const obj of this.getVisibilityChain(target)) {
				entry.watch.push(obj.GetPropertyChangedSignal("Visible").Connect(evaluate));
			}
		}

		evaluate();
	}

	private notificationGuiToggle(gui: ScreenGui, opening: boolean): void {
		if (opening) {
			this.openGuis.set(gui, true);
		} else {
			this.openGuis.delete(gui);
		}
		for (const entry of this.activeNotifications) {
			if (entry.dismissed) continue;
			if (entry.screenGui === gui) {
				if (opening) {
					this.startWatching(entry);
				} else {
					this.disconnectWatch(entry);
				}
			}
		}
	}

	private guiExternalEvents(opening: boolean, gui: ScreenGui): void {
		const callback = this.externalEventCallbacks.get(gui.Name);
		if (callback) {
			callback(opening);
		}
		this.notificationGuiToggle(gui, opening);
	}

	private findScrollingFrame(root: Instance, listName?: string): ScrollingFrame | undefined {
		for (const child of root.GetChildren()) {
			if (child.IsA("ScrollingFrame")) {
				if (!listName || child.Name === listName) {
					return child;
				}
			}
			const found = this.findScrollingFrame(child, listName);
			if (found) {
				return found;
			}
		}
		return undefined;
	}

	private getCloseButtons(frames: Record<string, FrameConfig>): Map<string, GuiButton[]> {
		const closeButtons = new Map<string, GuiButton[]>();

		for (const [name] of pairs(frames)) {
			const gui = this.playerGui.FindFirstChild(name);
			const buttons = new Array<GuiButton>();
			closeButtons.set(name, buttons);
			// Never treat the persistent HUD itself as a closable popup, even if it has a
			// button whose name happens to contain "close".
			if (gui && gui.IsA("ScreenGui") && gui !== this.hud) {
				for (const descendant of gui.GetDescendants()) {
					if (descendant.IsA("TextButton") || descendant.IsA("ImageButton")) {
						if (descendant.Name.lower().find("close", 1, true)[0] !== undefined) {
							buttons.push(descendant);
						}
					}
				}
			}
		}

		return closeButtons;
	}

	private getOpenerButtons(frames: Record<string, FrameConfig>, hudButtons: Instance): Map<string, GuiButton> {
		const buttons = new Map<string, GuiButton>();
		for (const [frame] of pairs(frames)) {
			const found = hudButtons.FindFirstChild(frame);
			if (!found) continue;
			buttons.set(frame, found as GuiButton);
		}
		return buttons;
	}

	private buttonsBehavior(b: GuiObject, scale: UIScale, enter: boolean): void {
		this.currentButton = enter ? b : undefined;
		const existing = this.inanim.get(b.Name);
		if (existing) {
			existing.iconTween?.Cancel();
			existing.scaleTween?.Cancel();
		}
		const tweens: ButtonTweens = {};
		this.inanim.set(b.Name, tweens);

		const icon = b.FindFirstChild("Icon");
		if (icon && icon.IsA("ImageLabel") && !icon.GetAttribute("NoRotate")) {
			tweens.iconTween = TweenService.Create(icon, INFO_FAST, { Rotation: enter ? 15 : 0 });
			tweens.iconTween.Play();
		}

		tweens.scaleTween = TweenService.Create(scale, INFO_FAST, { Scale: enter ? 1.05 : 1 });
		tweens.scaleTween.Play();
		tweens.scaleTween.Completed.Wait();
		tweens.scaleTween = undefined;
	}

	private handleMouseEnter(b: GuiObject): void {
		let scale = b.FindFirstChild("Scale") as UIScale | undefined;
		if (!scale) {
			scale = new Instance("UIScale");
			scale.Parent = b;
			scale.Name = "Scale";
			scale.Scale = 1;
		}
		const resolvedScale = scale;
		this.scaledButtons.set(b, resolvedScale);
		b.MouseEnter.Connect(() => {
			if (this.currentButton) {
				this.buttonsBehavior(this.currentButton, this.currentButton.FindFirstChild("Scale") as UIScale, false);
			}
			this.buttonsBehavior(b, resolvedScale, true);
		});
		b.MouseLeave.Connect(() => {
			this.buttonsBehavior(b, resolvedScale, false);
		});
	}

	private moveHUD(show: boolean): void {
		if (this.hudState === show || this.hud === undefined) return;
		const main = this.hud.FindFirstChild("Main") as Frame | undefined;
		const right = this.hud.FindFirstChild("Right") as Frame | undefined;
		const left = this.hud.FindFirstChild("Left") as Frame | undefined;

		if (main) {
			TweenService.Create(main, INFO_MED, {
				Position: show ? UDim2.fromScale(0.5, 0.5) : UDim2.fromScale(1.5, 0.5),
			}).Play();
		} else if (right && left) {
			TweenService.Create(left, INFO_MED, {
				Position: show ? UDim2.fromScale(0.5, 0.5) : UDim2.fromScale(-0.5, 0.5),
			}).Play();
			TweenService.Create(right, INFO_MED, {
				Position: show ? UDim2.fromScale(0.5, 0.5) : UDim2.fromScale(1.5, 0.5),
			}).Play();
		} else {
			return;
		}
		this.hudState = show;
	}

	private moveGui(gui: ScreenGui, enter: boolean): void {
		const main = gui.FindFirstChild("Main") as Frame | undefined;
		if (!main) return;
		gui.Enabled = true;

		this.currentGui = enter ? gui : undefined;
		TweenService.Create(main, INFO_MED, {
			Position: enter ? UDim2.fromScale(0.5, 0.45) : UDim2.fromScale(1.5, 0.45),
		}).Play();
		if (this.states.get(gui.Name)) this.moveHUD(!enter);

		const token = this.resetToken;
		task.wait(INFO_MED.Time);
		if (token !== this.resetToken) return;
		gui.Enabled = enter;
	}

	private manageClosing(gui: ScreenGui, force?: boolean): void {
		if (force) {
			this.moveGui(gui, false);
			this.animatingGuis = false;
		} else {
			if (this.animatingGuis) return;
			this.animatingGuis = true;
			this.moveGui(gui, false);
			this.animatingGuis = false;
		}
		this.guiExternalEvents(false, gui);
	}

	private manageOpening(gui: ScreenGui): void {
		if (this.animatingGuis) return;
		this.animatingGuis = true;

		if (this.currentGui) {
			if (this.currentGui === gui) {
				this.manageClosing(gui, true);
				return;
			} else {
				// Fire the replaced gui's close event too, so its external side effects still run.
				const previousGui = this.currentGui;
				this.guiExternalEvents(false, previousGui);
				task.spawn(() => {
					this.moveGui(previousGui, false);
				});
			}
		}
		this.guiExternalEvents(true, gui);
		this.moveGui(gui, true);
		this.animatingGuis = false;
	}

	private handleGuisMovement(
		frames: Record<string, FrameConfig>,
		closeButtons: Map<string, GuiButton[]>,
		openerButtons: Map<string, GuiButton>,
	): void {
		for (const [name] of pairs(frames)) {
			const gui = this.playerGui.FindFirstChild(name);
			if (!gui) {
				warn(`[UITransitions] no ScreenGui named ${name}`);
				continue;
			}
			if (!gui.IsA("ScreenGui")) continue;
			const opener = openerButtons.get(gui.Name);
			const closers = closeButtons.get(gui.Name);
			const main = gui.FindFirstChild("Main") as Frame | undefined;
			if (!opener || !closers || !main) continue;
			this.handledGuis.add(name);

			main.Position = UDim2.fromScale(1.5, 0.45);
			gui.Enabled = false;

			opener.MouseButton1Click.Connect(() => {
				this.manageOpening(gui);
			});
			for (const closer of closers) {
				closer.MouseButton1Click.Connect(() => {
					this.manageClosing(gui);
				});
			}
		}
	}

	public CloseCurrentGui(): void {
		if (!this.currentGui) return;
		this.manageClosing(this.currentGui, true);
	}

	public Initialize(hud: ScreenGui, hudButtons: Instance, frames: Record<string, FrameConfig>): void {
		this.hud = hud;
		for (const button of hudButtons.GetChildren()) {
			if (button.IsA("ImageButton") || button.IsA("TextButton")) {
				this.handleMouseEnter(button);
			}
		}

		for (const [name, frame] of pairs(frames)) {
			this.states.set(name, frame.HideHUD ?? false);
		}

		const closeButtons = this.getCloseButtons(frames);
		const openerButtons = this.getOpenerButtons(frames, hudButtons);

		this.handleGuisMovement(frames, closeButtons, openerButtons);
	}

	public HandleExternalButton(vitalInfo: ExternalButtonInfo, listInfo?: ExternalButtonListInfo): void {
		const { button, guiName, event, args } = vitalInfo;

		if (!button || !guiName) return;
		const gui = this.playerGui.FindFirstChild(guiName);
		if (!gui) {
			warn(`[UITransitions] no ScreenGui found named ${guiName}`);
			return;
		}
		if (!gui.IsA("ScreenGui")) {
			warn(`[UITransitions] ${guiName} is not a ScreenGui`);
			return;
		}

		if (!this.handledGuis.has(guiName)) {
			const main = gui.FindFirstChild("Main") as Frame | undefined;
			if (main) {
				main.Position = UDim2.fromScale(1.5, 0.45);
			}
			gui.Enabled = false;
		}

		let tweenToCanvas: Tween | undefined;
		if (listInfo && listInfo.ListName && listInfo.CanvasPos) {
			const list = this.findScrollingFrame(gui, listInfo.ListName);
			if (list) {
				tweenToCanvas = TweenService.Create(list, INFO_MED, { CanvasPosition: listInfo.CanvasPos });
			}
		}

		button.MouseButton1Click.Connect(() => {
			this.manageOpening(gui);
			tweenToCanvas?.Play();
			if (event) {
				if (event.IsA("BindableEvent")) {
					event.Fire(args);
				} else if (event.IsA("RemoteEvent")) {
					event.FireServer(args);
				}
			}
		});

		if (this.handledGuis.has(guiName)) return;
		this.handledGuis.add(guiName);

		const closeButtons = this.getCloseButtons({ [guiName]: { HideHUD: this.states.get(guiName) } });
		for (const closer of closeButtons.get(guiName) ?? []) {
			closer.MouseButton1Click.Connect(() => {
				this.manageClosing(gui);
			});
		}
	}

	public AddNotification(buttons: GuiObject[], target: GuiObject): void {
		if (!target) return;
		const screenGui = target.FindFirstAncestorWhichIsA("ScreenGui");
		if (!screenGui) {
			warn("[UITransitions] notification target has no ScreenGui ancestor");
			return;
		}

		const parent = target.Parent;
		const entry: NotificationEntry = {
			buttons: [],
			target: target,
			screenGui: screenGui,
			list: parent && parent.IsA("ScrollingFrame") ? parent : undefined,
			watch: [],
			dismissed: false,
		};

		for (const button of buttons) {
			if (button && button.IsA("GuiObject")) {
				entry.buttons.push(button);
				this.setNotificationVisible(button, true);
			}
		}
		this.setNotificationVisible(target, true);

		this.activeNotifications.push(entry);

		if (this.openGuis.get(screenGui)) {
			this.startWatching(entry);
		}
	}

	public DismissNotification(target: GuiObject): void {
		for (const entry of this.activeNotifications) {
			if (entry.target === target && !entry.dismissed) {
				this.dismiss(entry);
			}
		}
	}

	// ScreenGuis with ResetOnSpawn disabled keep whatever visual state they were left in, so a
	// respawn has to roll it back by hand — call this from CharacterAdded.
	public Reset(): void {
		this.resetToken += 1;
		this.animatingGuis = false;

		if (this.currentGui) {
			const gui = this.currentGui;
			this.currentGui = undefined;
			this.guiExternalEvents(false, gui);
			const main = gui.FindFirstChild("Main") as Frame | undefined;
			if (main) main.Position = UDim2.fromScale(1.5, 0.45);
			gui.Enabled = false;
		}

		for (const [, tweens] of this.inanim) {
			tweens.iconTween?.Cancel();
			tweens.scaleTween?.Cancel();
		}
		this.inanim = new Map();
		this.currentButton = undefined;

		for (const [button, scale] of this.scaledButtons) {
			scale.Scale = 1;
			const icon = button.FindFirstChild("Icon");
			if (icon && icon.IsA("ImageLabel")) {
				icon.Rotation = 0;
			}
		}

		if (this.hud) {
			const main = this.hud.FindFirstChild("Main") as Frame | undefined;
			const right = this.hud.FindFirstChild("Right") as Frame | undefined;
			const left = this.hud.FindFirstChild("Left") as Frame | undefined;
			if (main) main.Position = UDim2.fromScale(0.5, 0.5);
			if (right) right.Position = UDim2.fromScale(0.5, 0.5);
			if (left) left.Position = UDim2.fromScale(0.5, 0.5);
		}
		this.hudState = true;
	}

	public OpenGui(gui: ScreenGui): void {
		this.manageOpening(gui);
	}

	public RegisterExternalEvent(guiName: string, callback: (opening: boolean) => void): void {
		this.externalEventCallbacks.set(guiName, callback);
	}

	public AnimateButtons(buttons: GuiObject[]): void {
		for (const button of buttons) {
			if (button.IsA("ImageButton") || button.IsA("TextButton")) {
				this.handleMouseEnter(button);
			}
		}
	}

	public LookAtMe(button: GuiObject, bool: boolean): void {
		if (!button || !button.IsA("GuiObject") || !button.FindFirstChild("LookAtMe")) return;
		if (this.buttonsLookAtMe.get(button) && bool) return;
		this.buttonsLookAtMe.set(button, bool);
		if (!bool) return;

		const lookAtMe = button.FindFirstChild("LookAtMe") as Frame;
		const a1 = TweenService.Create(lookAtMe, INFO_MED, { BackgroundTransparency: 0.1 });
		const a2 = TweenService.Create(lookAtMe, INFO_SLOW, {
			Size: UDim2.fromScale(1.5, 1.5),
			BackgroundTransparency: 1,
		});
		lookAtMe.Visible = true;
		while (this.buttonsLookAtMe.get(button)) {
			lookAtMe.BackgroundTransparency = 1;
			lookAtMe.Size = UDim2.fromScale(1, 1);

			a1.Play();
			task.wait(a1.TweenInfo.Time);
			a2.Play();
			task.wait(a2.TweenInfo.Time + 0.3);
		}
	}
}

export default new UITransitionsClass();
