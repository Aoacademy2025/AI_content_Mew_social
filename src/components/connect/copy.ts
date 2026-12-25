/** True only when the browser really copied. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Refused, or an old browser: the way below still works in some of them.
  }
  const before = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.style.cssText = "position:fixed;opacity:0";
  document.body.append(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  before?.focus({ preventScroll: true });
  return copied;
}

/** Marks the words, so the person can copy them by hand. */
export function selectText(node: Node | null | undefined) {
  const selection = window.getSelection();
  if (!node || !selection) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function howToCopyByHand(what: string): string {
  return window.matchMedia("(pointer: coarse)").matches
    ? `แตะค้างที่${what} แล้วกดคัดลอก`
    : `เลือก${what}ไว้ให้แล้ว กด Ctrl C หรือ ⌘ C`;
}
