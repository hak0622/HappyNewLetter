import Phaser from "phaser";
import type { CharacterId } from "../data/characters";
import { BASE_W, PHYS, VIEW_H } from "./constants";
import { RunScene } from "./RunScene";

export interface GameApi {
  start(character: CharacterId): void;
  pause(): void;
  resume(): void;
  stop(): void;
  isPaused(): boolean;
}

export function createGame(parent: HTMLElement): Promise<GameApi> {
  return new Promise((resolve) => {
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: BASE_W,
      height: VIEW_H,
      backgroundColor: "#1b1f4a",
      pixelArt: true, // 픽셀아트: 확대할 때 nearest 보간
      scale: {
        mode: Phaser.Scale.EXPAND, // 높이 720을 보여 주고 가로는 기기 비율만큼 늘린다
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      physics: {
        default: "arcade",
        arcade: { gravity: { x: 0, y: PHYS.gravity }, debug: new URLSearchParams(location.search).has("physics") },
      },
      input: { keyboard: false, mouse: false, touch: false },
      audio: { noAudio: true }, // 사운드는 services/sound.ts에서 따로 관리
      banner: false,
    });
    game.scene.add("run", RunScene, false);
    if (import.meta.env.DEV) (window as unknown as { __phaser: Phaser.Game }).__phaser = game;

    let paused = false;
    const api: GameApi = {
      start(character) {
        paused = false;
        const sm = game.scene;
        if (sm.isActive("run") || sm.isPaused("run")) sm.stop("run");
        sm.start("run", { character });
      },
      pause() {
        if (game.scene.isActive("run")) {
          game.scene.pause("run");
          paused = true;
        }
      },
      resume() {
        if (game.scene.isPaused("run")) game.scene.resume("run");
        paused = false;
      },
      stop() {
        game.scene.stop("run");
        paused = false;
      },
      isPaused() {
        return paused;
      },
    };
    game.events.once(Phaser.Core.Events.READY, () => resolve(api));
  });
}
