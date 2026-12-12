import { input } from "../bridge";
import { sound } from "../services/sound";

type Key = "left" | "right" | "jump";

function press(key: Key, down: boolean): void {
  if (key === "jump") {
    if (down && !input.jump) input.jumpPressed = true;
    input.jump = down;
  } else {
    input[key] = down;
  }
}

export function resetInput(): void {
  input.left = input.right = input.jump = input.jumpPressed = false;
  document.querySelectorAll(".ctrl.down").forEach((b) => b.classList.remove("down"));
}

/** 화면 버튼(멀티터치)과 키보드를 입력 상태에 연결한다 */
export function bindControls(root: HTMLElement): void {
  root.querySelectorAll<HTMLButtonElement>(".ctrl").forEach((btn) => {
    const key = btn.dataset.key as Key;
    const down = (e: PointerEvent) => {
      e.preventDefault();
      sound.unlock();
      btn.setPointerCapture(e.pointerId);
      btn.classList.add("down");
      press(key, true);
    };
    const up = () => {
      btn.classList.remove("down");
      press(key, false);
    };
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("lostpointercapture", up);
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  });

  const keyMap: Record<string, Key> = {
    ArrowLeft: "left",
    KeyA: "left",
    ArrowRight: "right",
    KeyD: "right",
    Space: "jump",
    ArrowUp: "jump",
    KeyW: "jump",
  };
  window.addEventListener("keydown", (e) => {
    const key = keyMap[e.code];
    // 게임 중(조작 버튼이 보일 때)에만. 입력 화면에서 스페이스로 버튼을 누르는 것도 막지 않는다
    if (!key || root.hidden || (e.target as HTMLElement)?.tagName === "INPUT") return;
    e.preventDefault();
    sound.unlock();
    if (!e.repeat) press(key, true);
  });
  window.addEventListener("keyup", (e) => {
    const key = keyMap[e.code];
    if (key) press(key, false);
  });
  window.addEventListener("blur", resetInput);
}
