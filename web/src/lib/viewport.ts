// The visual viewport's fit for a virtual keyboard: iOS keeps the page at its layout height and only shrinks the
// visual viewport, so the page takes the visual viewport's height while a field is typed in and the keyboard takes a
// real part of the screen — never for the browser's own toolbars or a zoomed page.

// KEYBOARD_MIN is the least a virtual keyboard takes from the screen: a smaller gap is the browser's own toolbars
export const KEYBOARD_MIN = 120;

export function keyboardHeight(visual: { height: number; scale: number }, layoutHeight: number, editing: boolean): number | null {
  if (!editing) return null;
  if (Math.abs(visual.scale - 1) > 0.01) return null;
  if (layoutHeight - visual.height < KEYBOARD_MIN) return null;
  return Math.round(visual.height);
}

// isEditable says whether a focused element asks for a virtual keyboard: a text field (xterm's hidden textarea too),
// a contenteditable, never a checkbox or a button
export function isEditable(tag: string, type: string, contentEditable: boolean): boolean {
  if (contentEditable || tag === "textarea") return true;
  if (tag !== "input") return false;
  return !["checkbox", "radio", "range", "file", "button", "submit"].includes(type.toLowerCase());
}
