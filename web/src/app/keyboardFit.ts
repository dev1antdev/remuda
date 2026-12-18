// keyboardFit keeps the page inside the visual viewport while a virtual keyboard is open on a touch screen (iOS does
// not resize the layout viewport): the root's --vv-h is the visual viewport's height while a field is typed in, which
// .app takes for its own height; without a keyboard it is unset and .app keeps 100dvh.
import { useEffect } from "react";
import { isTouch } from "@/lib/prefs";
import { isEditable, keyboardHeight } from "@/lib/viewport";

function editsNow(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  return isEditable(el.tagName.toLowerCase(), el instanceof HTMLInputElement ? el.type : "", el.isContentEditable);
}

export function useKeyboardFit(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!isTouch || !vv) return;
    const root = document.documentElement;
    const fit = () => {
      const h = keyboardHeight(vv, root.clientHeight, editsNow());
      if (h === null) {
        root.style.removeProperty("--vv-h");
        return;
      }
      root.style.setProperty("--vv-h", `${h}px`);
      // iOS shifts the document toward the focused field; the document itself does not scroll here, so this only
      // undoes that shift and leaves every inner scroller where it was
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    const onFocusOut = () => queueMicrotask(fit);
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    document.addEventListener("focusin", fit);
    document.addEventListener("focusout", onFocusOut);
    fit();
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
      document.removeEventListener("focusin", fit);
      document.removeEventListener("focusout", onFocusOut);
      root.style.removeProperty("--vv-h");
    };
  }, []);
}
