import Phaser from "phaser";
import { bridge, input } from "../bridge";
import { CHARACTERS, getCharacter, sheetUrl, type CharacterId } from "../data/characters";
import { platform } from "../platform";
import { sound } from "../services/sound";
import {
  COURSE,
  OBJECT_SIZES,
  PLATFORM_SURFACE_OFFSET,
  lastCheckpointBefore,
  platformSurfaceY,
  sizeOf,
  type ObjectKey,
} from "./course";
import { DEPTH, GROUND_TILE_H, GROUND_TOP, GROUND_Y, PHYS, PLAYER_BODY, PX_PER_METER, VIEW_H } from "./constants";

const PANORAMA_W = 2172;
/** 파노라마 그림 아래쪽(y 612 이후)에는 바닥 그림이 그려져 있어 잘라 낸다. 안 자르면 구덩이 사이로 비쳐서 구덩이가 안 보인다 */
const PANORAMA_CROP_H = 612;
const PIT_COLOR = 0x0b0d2a;
const LANTERN_OFFSET = { x: 20, y: -84 }; // 등불 기둥 그림에서 등불 위치 (바닥 중심 기준)
const UNLIT_TINT = 0x4a4a6a;

interface Checkpoint {
  x: number;
  post: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
  lit: boolean;
}

export interface RunData {
  character: CharacterId;
}

export class RunScene extends Phaser.Scene {
  private character: CharacterId = "yangyang";
  private charScale = 1;
  private body!: Phaser.Types.Physics.Arcade.ImageWithDynamicBody;
  private vis!: Phaser.GameObjects.Sprite;
  private panorama!: Phaser.GameObjects.Image;
  private obstacleBodies!: Phaser.Physics.Arcade.StaticGroup;
  private checkpoints: Checkpoint[] = [];
  private lastCp = 0;
  private coyote = 0;
  private jumpBuffer = 0;
  private jumpCutDone = true;
  private wasOnFloor = true;
  private fallSpeed = 0;
  private bumpCooldown = 0;
  private bobTime = 0;
  private squash = 1;
  private facing = 1;
  private landing = false;
  private respawning = false;
  private arrival: "none" | "walking" | "done" = "none";
  private lastRemaining = -1;

  constructor() {
    super("run");
  }

  init(data: RunData): void {
    this.character = data.character;
    this.charScale = getCharacter(data.character).scale;
    this.checkpoints = [];
    this.lastCp = COURSE.checkpoints[0];
    this.arrival = "none";
    this.respawning = false;
    this.landing = false;
    this.lastRemaining = -1;
    this.facing = 1;
    // 다시 달릴 때 지난 판의 값이 남지 않게
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.jumpCutDone = true;
    this.wasOnFloor = true;
    this.fallSpeed = 0;
    this.bumpCooldown = 0;
    this.bobTime = 0;
    this.squash = 1;
  }

  preload(): void {
    const load = (key: string, url: string) => {
      if (!this.textures.exists(key)) this.load.image(key, url);
    };
    load("panorama", "./assets/bg_far_panorama.png");
    load("ground", "./assets/ground_tile.png");
    (Object.keys(OBJECT_SIZES) as ObjectKey[]).forEach((k) => load(k, `./assets/objects/${k}.png`));
    const sheet = `char-${this.character}`;
    if (!this.textures.exists(sheet)) {
      this.load.spritesheet(sheet, sheetUrl(this.character, 128), { frameWidth: 128, frameHeight: 128 });
    }
  }

  create(): void {
    this.makeTextures();
    this.makeAnimations();

    this.panorama = this.add.image(0, 0, "panorama").setOrigin(0, 0).setScrollFactor(0).setDepth(0);
    this.panorama.setCrop(0, 0, PANORAMA_W, PANORAMA_CROP_H);
    this.cameras.main.setBackgroundColor(PIT_COLOR);

    // 바닥 조각: 구덩이가 있어서 무한 스크롤이 아니라 맵에 이어 붙인다
    const groundBodies = this.physics.add.staticGroup();
    for (const [a, b] of COURSE.ground) {
      const w = b - a;
      const tile = this.add.tileSprite(a, GROUND_TOP, w, GROUND_TILE_H, "ground").setOrigin(0, 0).setDepth(DEPTH.ground);
      tile.tilePositionX = ((a % 676) + 676) % 676; // 조각이 달라도 무늬가 이어지게
      const zone = this.add.zone(a + w / 2, GROUND_Y + 200, w, 400);
      groundBodies.add(zone);
    }

    // 장식 (충돌 없음, 캐릭터 뒤)
    for (const d of COURSE.decor) {
      this.add.image(d.x, GROUND_Y + 6, d.key).setOrigin(0.5, 1).setDepth(DEPTH.decorBack);
    }

    // 발판: 위에서만 밟히는 한 방향 발판
    const platformBodies = this.physics.add.staticGroup();
    for (const p of COURSE.platforms) {
      const { w } = sizeOf(p.key);
      const top = platformSurfaceY(p);
      this.add.image(p.x, top - PLATFORM_SURFACE_OFFSET, p.key).setOrigin(0, 0).setDepth(DEPTH.platform);
      const zone = this.add.zone(p.x + w / 2, top + 10, w - 12, 20);
      platformBodies.add(zone);
      const body = zone.body as Phaser.Physics.Arcade.StaticBody;
      body.checkCollision.down = false;
      body.checkCollision.left = false;
      body.checkCollision.right = false;
    }

    // 장애물: 앞을 막기만 한다 (넉백 없음). 위에 올라설 수는 있다
    this.obstacleBodies = this.physics.add.staticGroup();
    for (const o of COURSE.obstacles) {
      let y = GROUND_Y + 4;
      let maxW = 0;
      for (const key of o.keys) {
        const { w, h } = sizeOf(key);
        this.add.image(o.x, y, key).setOrigin(0.5, 1).setDepth(DEPTH.obstacle);
        y -= h - 6;
        maxW = Math.max(maxW, w);
      }
      const height = GROUND_Y - y;
      const zone = this.add.zone(o.x, GROUND_Y - height / 2 + 2, maxW * 0.78, height - 4);
      this.obstacleBodies.add(zone);
    }

    // 체크포인트(등불 기둥): 지나가면 불이 켜진다
    for (const x of COURSE.checkpoints) {
      const post = this.add.image(x, GROUND_Y + 6, "hanging_lantern_post").setOrigin(0.5, 1).setDepth(DEPTH.checkpoint);
      const glow = this.add
        .image(x + LANTERN_OFFSET.x, GROUND_Y + LANTERN_OFFSET.y, "glow")
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(DEPTH.fx)
        .setAlpha(0);
      const cp: Checkpoint = { x, post, glow, lit: false };
      this.checkpoints.push(cp);
      if (x === COURSE.checkpoints[0]) this.lightCheckpoint(cp, true);
      else post.setTint(UNLIT_TINT);
    }

    // 홍살문 (통과하는 문이라 충돌 없음)
    this.add.image(COURSE.gateX, GROUND_Y + 6, "korean_hongsalmun_gate").setOrigin(0.5, 1).setScale(1.25).setDepth(DEPTH.decorBack);

    // 캐릭터: 충돌은 보이지 않는 몸통, 그림은 따로 (둥실·납작 효과를 몸통과 분리)
    const bw = PLAYER_BODY.w * this.charScale;
    const bh = PLAYER_BODY.h * this.charScale;
    this.body = this.physics.add.image(COURSE.startX, GROUND_Y - bh / 2, "px").setVisible(false);
    this.body.body.setSize(bw, bh);
    this.body.setCollideWorldBounds(true);
    this.vis = this.add.sprite(COURSE.startX, GROUND_Y, `char-${this.character}`, 0).setOrigin(0.5, 126 / 128).setDepth(DEPTH.player);
    this.vis.setScale(this.charScale);
    this.vis.play(this.anim("idle"));

    this.physics.world.setBounds(COURSE.minX, -2000, COURSE.length - COURSE.minX, 5000);
    this.physics.world.setBoundsCollision(true, true, false, false);
    this.physics.add.collider(this.body, groundBodies);
    this.physics.add.collider(this.body, platformBodies);
    this.physics.add.collider(this.body, this.obstacleBodies);

    const cam = this.cameras.main;
    cam.setRoundPixels(true);
    cam.startFollow(this.body, true, 0.15, 1);
    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this));

    this.emitProgress(true);
    bridge.emit("ready", undefined);
  }

  /** 화면 크기가 바뀌면 카메라·배경을 다시 맞춘다 */
  private layout(): void {
    const w = this.scale.width;
    const h = this.scale.height;
    const cam = this.cameras.main;
    // 화면이 16:9보다 세로로 길면 위쪽 하늘을 더 보여 주고, 바닥은 항상 아래에 둔다
    const top = Math.min(0, VIEW_H - h);
    cam.setBounds(0, top, COURSE.length, Math.max(VIEW_H, h));
    cam.setFollowOffset(-w / 6, 0); // 캐릭터를 화면 왼쪽 약 1/3에
    // 파노라마 아래 끝을 바닥 타일 윗면 조금 아래에 맞춘다 (구덩이 아래는 어두운 색)
    const groundOnScreen = GROUND_TOP - top + 16;
    const s = Math.max(groundOnScreen / PANORAMA_CROP_H, w / PANORAMA_W);
    this.panorama.setScale(s);
    this.panorama.y = groundOnScreen - PANORAMA_CROP_H * s;
    this.updatePanorama();
  }

  private makeTextures(): void {
    if (this.textures.exists("px")) return;
    const g = this.make.graphics({}, false);
    g.fillStyle(0xffffff, 1).fillRect(0, 0, 2, 2);
    g.generateTexture("px", 2, 2);
    g.clear();
    // 반짝이 (작은 마름모)
    g.fillStyle(0xffffff, 1).fillPoints(
      [new Phaser.Math.Vector2(4, 0), new Phaser.Math.Vector2(8, 4), new Phaser.Math.Vector2(4, 8), new Phaser.Math.Vector2(0, 4)],
      true,
    );
    g.generateTexture("spark", 8, 8);
    g.clear();
    // 등불 빛 (겹친 원으로 흐릿한 원)
    for (let r = 48; r > 0; r -= 4) {
      g.fillStyle(0xffc860, 0.05).fillCircle(48, 48, r);
    }
    g.generateTexture("glow", 96, 96);
    g.destroy();
  }

  private anim(name: string): string {
    return `${this.character}-${name}`;
  }

  private makeAnimations(): void {
    for (const c of CHARACTERS) {
      const sheet = `char-${c.id}`;
      if (!this.textures.exists(sheet) || this.anims.exists(`${c.id}-idle`)) continue;
      const frames = (from: number) => this.anims.generateFrameNumbers(sheet, { start: from, end: from + 3 });
      this.anims.create({ key: `${c.id}-idle`, frames: frames(0), frameRate: 6, repeat: -1 });
      this.anims.create({ key: `${c.id}-run`, frames: frames(4), frameRate: 12, repeat: -1 });
      this.anims.create({ key: `${c.id}-jump`, frames: frames(8), frameRate: 12, repeat: 0 });
      this.anims.create({ key: `${c.id}-land`, frames: frames(12), frameRate: 20, repeat: 0 });
    }
  }

  private lightCheckpoint(cp: Checkpoint, silent = false): void {
    if (cp.lit) return;
    cp.lit = true;
    cp.post.clearTint();
    this.tweens.add({ targets: cp.glow, alpha: { from: 0, to: 1 }, scale: { from: 0.4, to: 1 }, duration: 400, ease: "Back.Out" });
    this.tweens.add({ targets: cp.glow, alpha: 0.75, duration: 900, yoyo: true, repeat: -1, delay: 400, ease: "Sine.InOut" });
    if (!silent) {
      sound.play("checkpoint");
      platform.haptic("light");
      this.burst(cp.x + LANTERN_OFFSET.x, GROUND_Y + LANTERN_OFFSET.y, 0xffd36b, 14);
    }
  }

  private burst(x: number, y: number, tint: number, count: number): void {
    const p = this.add.particles(x, y, "spark", {
      speed: { min: 80, max: 260 },
      lifespan: 700,
      scale: { start: 1.6, end: 0 },
      tint,
      gravityY: 200,
      emitting: false,
    });
    p.setDepth(DEPTH.fx);
    p.explode(count);
    this.time.delayedCall(900, () => p.destroy());
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 1 / 20);
    const b = this.body.body;
    const onFloor = b.blocked.down;

    if (this.arrival === "walking") {
      b.setVelocityX(220);
      if (this.body.x >= COURSE.gateX) this.vanish();
    } else if (this.arrival === "none" && !this.respawning) {
      this.control(dt, onFloor);
    }

    // 착지 감지
    if (onFloor && !this.wasOnFloor) this.onLand();
    if (!onFloor) this.fallSpeed = b.velocity.y;
    this.wasOnFloor = onFloor;

    this.updateAnimation(onFloor);
    this.updateVisual(dt, onFloor);
    this.checkCheckpoints();
    this.updatePanorama();
    this.emitProgress();

    if (this.body.y > VIEW_H + 300 && !this.respawning) this.respawn();
    if (this.arrival === "none" && this.body.x >= COURSE.gateX - 280) this.arrival = "walking";
  }

  private control(dt: number, onFloor: boolean): void {
    const b = this.body.body;
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const target = dir * PHYS.runSpeed;
    const vx = b.velocity.x;
    const step = PHYS.accel * dt;
    b.setVelocityX(Math.abs(target - vx) <= step ? target : vx + Math.sign(target - vx) * step);
    if (dir !== 0) this.facing = dir;

    this.coyote = onFloor ? PHYS.coyoteTime : Math.max(0, this.coyote - dt);
    if (input.jumpPressed) {
      input.jumpPressed = false;
      this.jumpBuffer = PHYS.jumpBuffer;
    } else {
      this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    }

    if (this.jumpBuffer > 0 && this.coyote > 0) {
      b.setVelocityY(-PHYS.jumpVelocity);
      this.jumpBuffer = 0;
      this.coyote = 0;
      this.jumpCutDone = false;
      this.landing = false;
      this.vis.play(this.anim("jump"));
      sound.play("jump");
      platform.haptic("light");
    }
    // 점프 버튼을 일찍 떼면 낮게 뛴다
    if (!this.jumpCutDone && !input.jump && b.velocity.y < 0) {
      b.setVelocityY(b.velocity.y * PHYS.jumpCut);
      this.jumpCutDone = true;
    }

    // 장애물에 막혔을 때: 밀려나지 않고 살짝 흔들리기만
    this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    const pushing = (dir > 0 && b.blocked.right) || (dir < 0 && b.blocked.left);
    if (pushing && this.bumpCooldown === 0 && this.body.x > COURSE.minX + 80 && this.body.x < COURSE.length - 200) {
      this.bumpCooldown = 0.6;
      sound.play("bump");
      this.tweens.add({ targets: this.vis, angle: { from: -6 * dir, to: 0 }, duration: 220, ease: "Sine.Out" });
    }
  }

  private onLand(): void {
    if (this.fallSpeed > 250) {
      this.landing = true;
      this.vis.play(this.anim("land"));
      this.vis.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => (this.landing = false));
      this.squash = 0.78; // 납작해졌다가 복원
      sound.play("land");
    }
    this.fallSpeed = 0;
  }

  private updateAnimation(onFloor: boolean): void {
    if (this.arrival === "done") return;
    // 점프 없이 발판 끝에서 떨어질 때도 공중 자세로
    if (!onFloor) {
      if (this.vis.anims.currentAnim?.key !== this.anim("jump")) this.vis.play(this.anim("jump"));
      return;
    }
    if (this.landing) return;
    const moving = Math.abs(this.body.body.velocity.x) > 30;
    const key = this.anim(moving ? "run" : "idle");
    if (this.vis.anims.currentAnim?.key !== key) this.vis.play(key);
  }

  private updateVisual(dt: number, onFloor: boolean): void {
    const b = this.body.body;
    const feetY = this.body.y + b.height / 2;
    // 대기 중 둥실
    const idle = onFloor && Math.abs(b.velocity.x) < 30 && !this.landing;
    this.bobTime = idle ? this.bobTime + dt : 0;
    const bob = idle ? Math.sin(this.bobTime * 4) * 3 - 3 : 0;
    this.squash += (1 - this.squash) * Math.min(1, dt * 12);
    this.vis.setPosition(this.body.x, feetY + bob);
    this.vis.setScale(this.charScale * (2 - this.squash), this.charScale * this.squash);
    this.vis.setFlipX(this.facing < 0);
  }

  private checkCheckpoints(): void {
    for (const cp of this.checkpoints) {
      if (!cp.lit && this.body.x >= cp.x) {
        this.lightCheckpoint(cp);
        this.lastCp = Math.max(this.lastCp, cp.x);
      }
    }
  }

  /** 구덩이에 떨어지면 가장 가까운 지난 체크포인트에서 다시 */
  private respawn(): void {
    this.respawning = true;
    sound.play("fall");
    platform.haptic("medium");
    const x = lastCheckpointBefore(COURSE, this.lastCp) + 60;
    this.body.body.setVelocity(0, 0);
    this.body.setPosition(x, GROUND_Y - this.body.body.height / 2 - 4);
    this.body.body.reset(x, GROUND_Y - this.body.body.height / 2 - 4);
    this.facing = 1;
    this.vis.setAlpha(0);
    this.tweens.add({
      targets: this.vis,
      alpha: { from: 0, to: 1 },
      duration: 120,
      repeat: 3,
      yoyo: true,
      onComplete: () => {
        this.vis.setAlpha(1);
        this.respawning = false;
      },
    });
  }

  private updatePanorama(): void {
    if (!this.panorama) return;
    const w = this.scale.width;
    const shown = PANORAMA_W * this.panorama.scaleX;
    const progress = Phaser.Math.Clamp(this.body ? this.body.x / COURSE.gateX : 0, 0, 1);
    this.panorama.x = -(shown - w) * progress;
  }

  private emitProgress(force = false): void {
    const remaining = Math.max(0, Math.ceil((COURSE.gateX - (this.body?.x ?? 0)) / PX_PER_METER));
    if (force || remaining !== this.lastRemaining) {
      this.lastRemaining = remaining;
      bridge.emit("progress", { remaining });
    }
  }

  /** 홍살문에 도착: 캐릭터가 빛과 함께 사라지고, 소원이 하늘로 (UI가 이어받음) */
  private vanish(): void {
    this.arrival = "done";
    this.body.body.setVelocity(0, 0);
    this.body.body.setAllowGravity(false);
    this.vis.play(this.anim("idle"));
    sound.play("arrive");
    platform.haptic("success");
    this.burst(this.vis.x, this.vis.y - 60, 0xfff1b0, 30);
    this.vis.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.tweens.add({
      targets: this.vis,
      alpha: 0,
      y: this.vis.y - 40,
      duration: 700,
      ease: "Quad.In",
      onComplete: () => {
        const cam = this.cameras.main;
        const rect = this.game.canvas.getBoundingClientRect();
        const sx = ((this.vis.x - cam.worldView.x) / cam.width) * rect.width + rect.left;
        const sy = ((this.vis.y - 60 - cam.worldView.y) / cam.height) * rect.height + rect.top;
        bridge.emit("arrived", { x: sx, y: sy });
      },
    });
  }
}
