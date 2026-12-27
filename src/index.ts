import {getFrontend, Menu, Plugin, Setting, showMessage} from "siyuan";
import "./index.css";

type PetState = "idle" | "happy" | "walk" | "sleep" | "drag" | "shy" | "wave" | "spin" | "dance" | "stretch";
type SpriteName = "front" | "side" | "back";
type PetAction = "wave" | "spin" | "dance" | "stretch";

interface PetConfig {
    visible: boolean;
    x: number | null;
    y: number | null;
    scale: number;
    autoWalk: boolean;
    autoSleep: boolean;
    autoPlay: boolean;
    speech: boolean;
}

interface PetDrag {
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
}

const STORAGE_KEY = "siyuan-pet:config:v1";
const TOPBAR_ID = "siyuan-pet-topbar";
const ICON_ID = "iconSiYuanPet";
const BASE_W = 200;
const BASE_H = 228;
const SLEEP_AFTER_MS = 90_000;
const SCALE_MIN = 0.6;
const SCALE_MAX = 1.6;
const SCALE_STEP = 0.15;

const DEFAULT_CONFIG: PetConfig = {
    visible: true,
    x: null,
    y: null,
    scale: 1,
    autoWalk: true,
    autoSleep: true,
    autoPlay: true,
    speech: true,
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const round2 = (value: number): number => Math.round(value * 100) / 100;

const randomOf = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

export default class SiYuanPet extends Plugin {
    private config: PetConfig = {...DEFAULT_CONFIG};
    private root: HTMLDivElement | null = null;
    private body: HTMLDivElement | null = null;
    private sprite: HTMLImageElement | null = null;
    private bubble: HTMLDivElement | null = null;
    private menu: Menu | null = null;
    private assets: Record<SpriteName, string> = {front: "", side: "", back: ""};

    private state: PetState = "idle";
    private pos = {x: 0, y: 0};
    private drag: PetDrag | null = null;
    private lastInteractAt = Date.now();
    private clickTimes: number[] = [];
    private lastAction: PetAction | null = null;
    private unloaded = false;
    private nextPlayAt = 0;

    private bubbleTimer: number | null = null;
    private stateTimer: number | null = null;
    private idleTimer: number | null = null;
    private walkTimeout: number | null = null;
    private walkRaf: number | null = null;

    onload() {
        this.config = this.loadConfig();
        this.assets = {
            front: `/plugins/${this.name}/assets/pet-front.png`,
            side: `/plugins/${this.name}/assets/pet-side.png`,
            back: `/plugins/${this.name}/assets/pet-back.png`,
        };
        (Object.keys(this.assets) as SpriteName[]).forEach((name) => {
            const img = new Image();
            img.src = this.assets[name];
        });

        this.addIcons(`<symbol id="${ICON_ID}" viewBox="0 0 32 32">
<path d="M16 26.2c-.35 0-8.7-5.2-8.7-11.9 0-3.2 2.4-5.8 5.4-5.8 1.5 0 2.7.6 3.3 1.7.6-1.1 1.8-1.7 3.3-1.7 3 0 5.4 2.6 5.4 5.8 0 6.7-8.35 11.9-8.7 11.9z"/>
<circle cx="12.6" cy="16.2" r="1.25" fill="var(--b3-theme-background)"/>
<circle cx="19.4" cy="16.2" r="1.25" fill="var(--b3-theme-background)"/>
</symbol>`);

        this.addTopBar({
            id: TOPBAR_ID,
            icon: ICON_ID,
            title: this.t("topbarTitle"),
            position: "right",
            callback: () => this.toggleVisible(),
        });

        this.addCommand({
            langKey: "commandToggle",
            callback: () => this.toggleVisible(),
        });
        this.addCommand({
            langKey: "commandSleep",
            callback: () => this.toggleSleep(),
        });
        this.addCommand({
            langKey: "commandOpenSettings",
            callback: () => this.openSetting(),
        });

        this.registerSetting();
    }

    onLayoutReady() {
        const frontend = getFrontend();
        if (frontend === "mobile" || frontend === "browser-mobile") {
            return;
        }
        this.mount();
        this.applyVisibility();
        window.addEventListener("resize", this.onResize);
        document.addEventListener("visibilitychange", this.onVisibilityChange);
        this.positionPet();
        this.idleTimer = window.setInterval(() => this.tick(), 1000);
        this.nextPlayAt = Date.now() + 10000 + Math.random() * 12000;
        this.scheduleWalk();
    }

    onunload() {
        this.unloaded = true;
        if (this.idleTimer !== null) {
            window.clearInterval(this.idleTimer);
            this.idleTimer = null;
        }
        if (this.walkTimeout !== null) {
            window.clearTimeout(this.walkTimeout);
            this.walkTimeout = null;
        }
        if (this.stateTimer !== null) {
            window.clearTimeout(this.stateTimer);
            this.stateTimer = null;
        }
        if (this.bubbleTimer !== null) {
            window.clearTimeout(this.bubbleTimer);
            this.bubbleTimer = null;
        }
        if (this.walkRaf !== null) {
            cancelAnimationFrame(this.walkRaf);
            this.walkRaf = null;
        }
        window.removeEventListener("resize", this.onResize);
        document.removeEventListener("visibilitychange", this.onVisibilityChange);
        if (this.menu) {
            this.menu.close();
            this.menu = null;
        }
        this.root?.remove();
        this.root = null;
        this.body = null;
        this.sprite = null;
        this.bubble = null;
        this.drag = null;
        (this.setting as unknown as {close?: () => void})?.close?.();
        this.removeTopBar(TOPBAR_ID);
    }

    async uninstall() {
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch (error) {
            console.warn(`[${this.name}] failed to clear config`, error);
        }
    }

    // ---------------------------------------------------------------- i18n

    private t(key: string, vars: Record<string, string | number> = {}): string {
        const dict = (this.i18n || {}) as unknown as Record<string, unknown>;
        let text = String(dict[key] ?? key);
        Object.keys(vars).forEach((name) => {
            text = text.split("${" + name + "}").join(String(vars[name]));
        });
        return text;
    }

    // ---------------------------------------------------------------- config

    private loadConfig(): PetConfig {
        try {
            const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
            if (raw && typeof raw === "object") {
                return {
                    visible: typeof raw.visible === "boolean" ? raw.visible : DEFAULT_CONFIG.visible,
                    x: typeof raw.x === "number" && Number.isFinite(raw.x) ? raw.x : null,
                    y: typeof raw.y === "number" && Number.isFinite(raw.y) ? raw.y : null,
                    scale: clamp(Number(raw.scale) || 1, SCALE_MIN, SCALE_MAX),
                    autoWalk: typeof raw.autoWalk === "boolean" ? raw.autoWalk : DEFAULT_CONFIG.autoWalk,
                    autoSleep: typeof raw.autoSleep === "boolean" ? raw.autoSleep : DEFAULT_CONFIG.autoSleep,
                    autoPlay: typeof raw.autoPlay === "boolean" ? raw.autoPlay : DEFAULT_CONFIG.autoPlay,
                    speech: typeof raw.speech === "boolean" ? raw.speech : DEFAULT_CONFIG.speech,
                };
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to read config`, error);
        }
        return {...DEFAULT_CONFIG};
    }

    private saveConfig(): void {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
        } catch (error) {
            console.warn(`[${this.name}] failed to write config`, error);
        }
    }

    // ---------------------------------------------------------------- settings

    private registerSetting(): void {
        this.setting = new Setting({
            confirmCallback: () => {
                this.saveConfig();
                this.applyVisibility();
                this.applyScale();
                this.scheduleWalk();
            },
        });

        this.setting.addItem({
            title: this.t("settingVisibleTitle"),
            description: this.t("settingVisibleDesc"),
            createActionElement: () => this.createSwitch(this.config.visible, (checked) => {
                this.config.visible = checked;
                this.applyVisibility();
                this.saveConfig();
            }),
        });

        this.setting.addItem({
            title: this.t("settingScaleTitle"),
            description: this.t("settingScaleDesc"),
            createActionElement: () => this.createSelect([
                ["0.75", this.t("scaleSmall")],
                ["1", this.t("scaleMedium")],
                ["1.25", this.t("scaleLarge")],
                ["1.5", this.t("scaleHuge")],
            ], String(this.config.scale), (value) => {
                this.setScale(parseFloat(value) || 1);
                this.saveConfig();
            }),
        });

        this.setting.addItem({
            title: this.t("settingAutoWalkTitle"),
            description: this.t("settingAutoWalkDesc"),
            createActionElement: () => this.createSwitch(this.config.autoWalk, (checked) => {
                this.config.autoWalk = checked;
                if (checked) {
                    this.scheduleWalk();
                } else {
                    this.cancelWalk();
                }
                this.saveConfig();
            }),
        });

        this.setting.addItem({
            title: this.t("settingAutoPlayTitle"),
            description: this.t("settingAutoPlayDesc"),
            createActionElement: () => this.createSwitch(this.config.autoPlay, (checked) => {
                this.config.autoPlay = checked;
                this.nextPlayAt = Date.now() + 10000 + Math.random() * 12000;
                this.saveConfig();
            }),
        });

        this.setting.addItem({
            title: this.t("settingAutoSleepTitle"),
            description: this.t("settingAutoSleepDesc"),
            createActionElement: () => this.createSwitch(this.config.autoSleep, (checked) => {
                this.config.autoSleep = checked;
                if (!checked && this.state === "sleep") {
                    this.wake();
                }
                this.saveConfig();
            }),
        });

        this.setting.addItem({
            title: this.t("settingSpeechTitle"),
            description: this.t("settingSpeechDesc"),
            createActionElement: () => this.createSwitch(this.config.speech, (checked) => {
                this.config.speech = checked;
                if (!checked) {
                    this.hideBubble();
                }
                this.saveConfig();
            }),
        });

        this.setting.addItem({
            title: this.t("settingResetTitle"),
            description: this.t("settingResetDesc"),
            createActionElement: () => {
                const button = document.createElement("button");
                button.className = "b3-button b3-button--outline";
                button.textContent = this.t("settingResetButton");
                button.addEventListener("click", () => this.resetPosition());
                return button;
            },
        });
    }

    private createSwitch(checked: boolean, onChange: (checked: boolean) => void): HTMLElement {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.className = "b3-switch fn__flex-center";
        input.checked = checked;
        input.addEventListener("change", () => onChange(input.checked));
        return input;
    }

    private createSelect(options: [string, string][], value: string, onChange: (value: string) => void): HTMLElement {
        const select = document.createElement("select");
        select.className = "b3-select fn__size200";
        options.forEach(([optionValue, label]) => {
            const option = document.createElement("option");
            option.value = optionValue;
            option.textContent = label;
            option.selected = optionValue === value;
            select.append(option);
        });
        select.addEventListener("change", () => onChange(select.value));
        return select;
    }

    // ---------------------------------------------------------------- dom

    private mount(): void {
        if (this.root) {
            return;
        }
        const root = document.createElement("div");
        root.className = "siyuan-pet-root";
        root.dataset.state = "idle";
        root.style.setProperty("--pet-scale", String(this.config.scale));
        root.innerHTML = `<div class="siyuan-pet__bubble" aria-hidden="true"></div>`
            + `<div class="siyuan-pet__zzz" aria-hidden="true"><span>z</span><span>z</span><span>z</span></div>`
            + `<span class="siyuan-pet__snot" aria-hidden="true"></span>`
            + `<div class="siyuan-pet__body" role="button" tabindex="0">`
            + `<img class="siyuan-pet__sprite" alt="" draggable="false"></div>`;

        const body = root.querySelector(".siyuan-pet__body") as HTMLDivElement;
        const sprite = root.querySelector(".siyuan-pet__sprite") as HTMLImageElement;
        const bubble = root.querySelector(".siyuan-pet__bubble") as HTMLDivElement;
        sprite.src = this.assets.front;
        sprite.dataset.sprite = "front";
        body.setAttribute("aria-label", this.t("petAria"));
        body.title = this.t("petAria");

        body.addEventListener("pointerdown", this.onPointerDown);
        body.addEventListener("pointermove", this.onPointerMove);
        body.addEventListener("pointerup", this.onPointerUp);
        body.addEventListener("pointercancel", this.onPointerUp);
        body.addEventListener("contextmenu", this.onContextMenu);
        body.addEventListener("keydown", this.onKeyDown);

        this.root = root;
        this.body = body;
        this.sprite = sprite;
        this.bubble = bubble;
        document.body.appendChild(root);
    }

    private petSize(): {w: number; h: number} {
        return {w: BASE_W * this.config.scale, h: BASE_H * this.config.scale};
    }

    private moveTo(x: number, y: number): void {
        const size = this.petSize();
        const maxX = Math.max(0, window.innerWidth - size.w);
        const maxY = Math.max(0, window.innerHeight - size.h);
        this.pos.x = clamp(x, 0, maxX);
        this.pos.y = clamp(y, 0, maxY);
        if (this.root) {
            this.root.style.left = `${Math.round(this.pos.x)}px`;
            this.root.style.top = `${Math.round(this.pos.y)}px`;
        }
    }

    private positionPet(): void {
        const size = this.petSize();
        if (this.config.x === null || this.config.y === null) {
            this.moveTo(window.innerWidth - size.w - 28, window.innerHeight - size.h - 36);
            return;
        }
        this.moveTo(this.config.x, this.config.y);
    }

    private persistPosition(): void {
        this.config.x = this.pos.x;
        this.config.y = this.pos.y;
        this.saveConfig();
    }

    private applyVisibility(): void {
        if (this.root) {
            this.root.style.display = this.config.visible ? "" : "none";
        }
        if (!this.config.visible) {
            this.cancelWalk();
            this.hideBubble();
        } else {
            this.positionPet();
        }
    }

    private applyScale(): void {
        if (this.root) {
            this.root.style.setProperty("--pet-scale", String(this.config.scale));
        }
        this.moveTo(this.pos.x, this.pos.y);
    }

    private setScale(scale: number): void {
        this.config.scale = round2(clamp(scale, SCALE_MIN, SCALE_MAX));
        this.applyScale();
        this.persistPosition();
    }

    // ---------------------------------------------------------------- state

    private setState(next: PetState, duration = 0): void {
        if (this.stateTimer !== null) {
            window.clearTimeout(this.stateTimer);
            this.stateTimer = null;
        }
        this.state = next;
        if (!this.root || !this.sprite) {
            return;
        }
        this.root.dataset.state = next;
        const spriteByState: Record<PetState, SpriteName> = {
            idle: "front",
            happy: "front",
            drag: "front",
            sleep: "front",
            walk: "side",
            shy: "back",
            wave: "front",
            spin: "front",
            dance: "front",
            stretch: "front",
        };
        const name = spriteByState[next];
        if (this.sprite.dataset.sprite !== name) {
            this.sprite.dataset.sprite = name;
            this.sprite.src = this.assets[name];
        }
        if (next === "walk") {
            if (!this.root.dataset.dir) {
                this.root.dataset.dir = "left";
            }
        } else {
            delete this.root.dataset.dir;
        }
        if (next === "happy" || next === "wave" || next === "spin" || next === "dance" || next === "stretch") {
            // restart one-shot / repeated animations when triggered again
            this.sprite.style.animation = "none";
            void this.sprite.offsetWidth;
            this.sprite.style.animation = "";
        }
        if (duration > 0) {
            this.stateTimer = window.setTimeout(() => {
                this.stateTimer = null;
                if (!this.unloaded && this.state === next) {
                    this.setState(this.shouldSleep() ? "sleep" : "idle");
                    this.scheduleWalk();
                }
            }, duration);
        }
    }

    // ---------------------------------------------------------------- idle actions

    private playAction(action: PetAction): void {
        if (this.unloaded || !this.config.visible || this.drag) {
            return;
        }
        this.interact();
        this.cancelWalk();
        this.lastAction = action;
        const durations: Record<PetAction, number> = {wave: 1900, spin: 1100, dance: 2600, stretch: 1700};
        const keys: Record<PetAction, string> = {
            wave: "bubbleWave",
            spin: "bubbleSpin",
            dance: "bubbleDance",
            stretch: "bubbleStretch",
        };
        this.setState(action, durations[action]);
        this.sayRandom(keys[action], true);
        if (action === "dance" || action === "spin") {
            this.spawnHearts();
        }
        this.nextPlayAt = Date.now() + 15000 + Math.random() * 15000;
        this.scheduleWalk();
    }

    private shouldSleep(): boolean {
        return this.config.autoSleep && Date.now() - this.lastInteractAt > SLEEP_AFTER_MS;
    }

    private interact(): void {
        this.lastInteractAt = Date.now();
    }

    private tick(): void {
        if (this.unloaded || !this.config.visible || this.state === "sleep") {
            return;
        }
        if (this.state === "idle" && !this.drag && this.shouldSleep()) {
            this.sleep();
            return;
        }
        if (this.state === "idle" && !this.drag && !document.hidden && this.config.autoPlay && Date.now() >= this.nextPlayAt) {
            const actions: PetAction[] = ["wave", "spin", "dance", "stretch"];
            let pick = randomOf(actions);
            if (pick === this.lastAction) {
                pick = actions[(actions.indexOf(pick) + 1) % actions.length];
            }
            this.playAction(pick);
        }
    }

    private sleep(): void {
        this.cancelWalk();
        this.setState("sleep");
        this.sayRandom("bubbleSleep", true);
    }

    private wake(): void {
        this.interact();
        this.setState("idle");
        this.sayRandom("bubbleWake", true);
        this.scheduleWalk();
    }

    private toggleSleep(): void {
        if (!this.config.visible) {
            this.config.visible = true;
            this.applyVisibility();
            this.saveConfig();
        }
        if (this.state === "sleep") {
            this.wake();
        } else {
            this.sleep();
        }
    }

    private toggleVisible(): void {
        this.config.visible = !this.config.visible;
        this.saveConfig();
        if (this.config.visible) {
            this.applyVisibility();
            this.interact();
            this.setState("idle");
            this.sayRandom("bubbleHello", true);
            this.scheduleWalk();
        } else {
            this.applyVisibility();
            showMessage(this.t("toastHidden"), 3000);
        }
    }

    // ---------------------------------------------------------------- speech

    private say(text: string, force = false): void {
        if (!text || !this.bubble || !this.root || !this.config.visible) {
            return;
        }
        if (!this.config.speech && !force) {
            return;
        }
        if (this.bubbleTimer !== null) {
            window.clearTimeout(this.bubbleTimer);
            this.bubbleTimer = null;
        }
        const bubble = this.bubble;
        bubble.textContent = text;
        const rect = this.root.getBoundingClientRect();
        bubble.classList.toggle("siyuan-pet__bubble--below", rect.top < 90);
        bubble.setAttribute("aria-hidden", "false");
        bubble.classList.remove("is-show");
        void bubble.offsetWidth;
        bubble.classList.add("is-show");
        this.bubbleTimer = window.setTimeout(() => this.hideBubble(), Math.max(2200, 1200 + text.length * 70));
    }

    private hideBubble(): void {
        if (this.bubbleTimer !== null) {
            window.clearTimeout(this.bubbleTimer);
            this.bubbleTimer = null;
        }
        if (this.bubble) {
            this.bubble.classList.remove("is-show");
            this.bubble.setAttribute("aria-hidden", "true");
        }
    }

    private sayRandom(prefix: string, force = false): void {
        const list: string[] = [];
        for (let index = 1; index <= 6; index++) {
            const value = this.t(`${prefix}${index}`);
            if (value !== `${prefix}${index}`) {
                list.push(value);
            }
        }
        if (list.length === 0) {
            return;
        }
        this.say(randomOf(list), force);
    }

    // ---------------------------------------------------------------- pointer

    private onPointerDown = (event: PointerEvent): void => {
        if (event.button !== 0 || !this.root || !this.body) {
            return;
        }
        event.preventDefault();
        this.interact();
        this.cancelWalk();
        if (this.state === "sleep") {
            this.setState("idle");
        }
        const rect = this.root.getBoundingClientRect();
        this.drag = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: rect.left,
            originY: rect.top,
            moved: false,
        };
        try {
            this.body.setPointerCapture(event.pointerId);
        } catch (error) {
            // pointer capture is best-effort
        }
    };

    private onPointerMove = (event: PointerEvent): void => {
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) {
            return;
        }
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved) {
            if (Math.hypot(dx, dy) < 5) {
                return;
            }
            drag.moved = true;
            this.hideBubble();
            this.setState("drag");
        }
        this.moveTo(drag.originX + dx, drag.originY + dy);
    };

    private onPointerUp = (event: PointerEvent): void => {
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) {
            return;
        }
        this.drag = null;
        try {
            this.body?.releasePointerCapture(event.pointerId);
        } catch (error) {
            // ignore
        }
        if (drag.moved) {
            this.persistPosition();
            this.setState("idle");
            this.sayRandom("bubbleDrag", true);
            this.scheduleWalk();
        } else {
            this.react();
        }
    };

    private onContextMenu = (event: MouseEvent): void => {
        event.preventDefault();
        event.stopPropagation();
        this.interact();
        this.cancelWalk();
        this.openPetMenu(event.clientX, event.clientY);
    };

    private onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this.react();
        }
    };

    private onResize = (): void => {
        if (this.root) {
            this.moveTo(this.pos.x, this.pos.y);
        }
    };

    private onVisibilityChange = (): void => {
        if (document.hidden) {
            this.cancelWalk();
        } else if (this.config.visible) {
            this.scheduleWalk();
        }
    };

    private react(): void {
        this.interact();
        const now = Date.now();
        this.clickTimes = this.clickTimes.filter((at) => now - at < 1200);
        this.clickTimes.push(now);
        this.cancelWalk();
        if (this.clickTimes.length >= 4) {
            this.clickTimes = [];
            this.setState("shy", 2000);
            this.sayRandom("bubbleShy", true);
            this.scheduleWalk();
            return;
        }
        this.setState("happy", 760);
        this.spawnHearts();
        this.sayRandom("bubbleClick", true);
        this.scheduleWalk();
    }

    private spawnHearts(): void {
        if (!this.root) {
            return;
        }
        const symbols = ["♥", "✦", "♪"];
        const colors = ["#ff7d9c", "#6fb9ff", "#8f9cff"];
        symbols.forEach((symbol, index) => {
            const el = document.createElement("span");
            el.className = "siyuan-pet__heart";
            el.textContent = symbol;
            el.style.left = `${34 + index * 16 + Math.random() * 6}%`;
            el.style.animationDelay = `${index * 90}ms`;
            el.style.color = colors[index];
            this.root?.appendChild(el);
            window.setTimeout(() => el.remove(), 1400);
        });
    }

    // ---------------------------------------------------------------- menu

    private openPetMenu(x: number, y: number): void {
        this.menu?.close();
        const menu = new Menu("siyuan-pet-menu");
        const sleeping = this.state === "sleep";
        menu.addItem({
            label: this.t("menuActions"),
            submenu: [
                {label: this.t("menuWave"), click: () => this.playAction("wave")},
                {label: this.t("menuSpin"), click: () => this.playAction("spin")},
                {label: this.t("menuDance"), click: () => this.playAction("dance")},
                {label: this.t("menuStretch"), click: () => this.playAction("stretch")},
            ],
        });
        menu.addSeparator();
        menu.addItem({
            label: sleeping ? this.t("menuWake") : this.t("menuSleep"),
            icon: "iconMoon",
            click: () => {
                if (sleeping) {
                    this.wake();
                } else {
                    this.sleep();
                }
            },
        });
        menu.addItem({
            label: this.t("menuHide"),
            icon: "iconEyeoff",
            click: () => this.toggleVisible(),
        });
        menu.addSeparator();
        menu.addItem({
            label: this.t("menuAutoWalk"),
            checked: this.config.autoWalk,
            click: () => {
                this.config.autoWalk = !this.config.autoWalk;
                if (this.config.autoWalk) {
                    this.scheduleWalk();
                } else {
                    this.cancelWalk();
                }
                this.saveConfig();
            },
        });
        menu.addItem({
            label: this.t("menuAutoPlay"),
            checked: this.config.autoPlay,
            click: () => {
                this.config.autoPlay = !this.config.autoPlay;
                this.nextPlayAt = Date.now() + 10000 + Math.random() * 12000;
                this.saveConfig();
            },
        });
        menu.addItem({
            label: this.t("menuSpeech"),
            checked: this.config.speech,
            click: () => {
                this.config.speech = !this.config.speech;
                if (!this.config.speech) {
                    this.hideBubble();
                }
                this.saveConfig();
            },
        });
        menu.addSeparator();
        menu.addItem({
            label: this.t("menuSmaller"),
            click: () => this.setScale(this.config.scale - SCALE_STEP),
        });
        menu.addItem({
            label: this.t("menuBigger"),
            click: () => this.setScale(this.config.scale + SCALE_STEP),
        });
        menu.addItem({
            label: this.t("menuReset"),
            icon: "iconRefresh",
            click: () => this.resetPosition(),
        });
        menu.addSeparator();
        menu.addItem({
            label: this.t("menuSettings"),
            icon: "iconSettings",
            click: () => this.openSetting(),
        });
        this.menu = menu;
        menu.open({x, y, isLeft: false});
    }

    private resetPosition(): void {
        const size = this.petSize();
        this.moveTo(window.innerWidth - size.w - 28, window.innerHeight - size.h - 36);
        this.persistPosition();
        this.sayRandom("bubbleHello", false);
    }

    // ---------------------------------------------------------------- walk

    private scheduleWalk(): void {
        if (this.walkTimeout !== null) {
            window.clearTimeout(this.walkTimeout);
            this.walkTimeout = null;
        }
        if (this.unloaded || !this.config.autoWalk || !this.config.visible) {
            return;
        }
        const delay = 9000 + Math.random() * 14000;
        this.walkTimeout = window.setTimeout(() => {
            this.walkTimeout = null;
            if (this.canWalk()) {
                this.walk();
            } else {
                this.scheduleWalk();
            }
        }, delay);
    }

    private canWalk(): boolean {
        return !this.unloaded
            && this.config.visible
            && this.config.autoWalk
            && !this.drag
            && !document.hidden
            && this.state === "idle"
            && !this.shouldSleep();
    }

    private walk(): void {
        if (!this.root || !this.body) {
            return;
        }
        const size = this.petSize();
        const maxX = Math.max(4, window.innerWidth - size.w - 4);
        const maxY = Math.max(4, window.innerHeight - size.h - 4);
        const startX = this.pos.x;
        const startY = this.pos.y;
        const minBandY = Math.min(maxY, Math.max(4, window.innerHeight * 0.45));
        const targetX = clamp(startX + (Math.random() * 2 - 1) * Math.min(420, window.innerWidth * 0.45), 4, maxX);
        const targetY = clamp(startY + (Math.random() * 2 - 1) * 90, minBandY, maxY);
        const dist = Math.hypot(targetX - startX, targetY - startY);
        if (dist < 30) {
            this.scheduleWalk();
            return;
        }
        const duration = clamp(dist * 9, 1600, 6000);
        this.root.dataset.dir = targetX < startX ? "left" : "right";
        this.setState("walk");
        const started = performance.now();
        const step = (now: number) => {
            if (this.unloaded || this.state !== "walk") {
                return;
            }
            const t = clamp((now - started) / duration, 0, 1);
            const eased = 0.5 - Math.cos(t * Math.PI) / 2;
            this.moveTo(startX + (targetX - startX) * eased, startY + (targetY - startY) * eased);
            if (t < 1) {
                this.walkRaf = requestAnimationFrame(step);
                return;
            }
            this.walkRaf = null;
            this.persistPosition();
            this.setState("idle");
            if (Math.random() < 0.35) {
                this.sayRandom("bubbleWalk", false);
            }
            this.scheduleWalk();
        };
        this.walkRaf = requestAnimationFrame(step);
    }

    private cancelWalk(): void {
        if (this.walkRaf !== null) {
            cancelAnimationFrame(this.walkRaf);
            this.walkRaf = null;
        }
        if (this.state === "walk") {
            this.setState("idle");
        }
        if (this.walkTimeout !== null) {
            window.clearTimeout(this.walkTimeout);
            this.walkTimeout = null;
        }
    }
}
