// A menu behind a button: Radix's DropdownMenu in the design system's clothes. The keyboard walks it, typing jumps, Esc
// closes, it opens where there is room — inside the window, scrolling when it is taller than the room — and follows its
// button. Every row is a word, with an icon, a hint or a shortcut beside it when they help; a row that steps a value
// (keepOpen) leaves the menu open for the next step.

import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon, { type IconName } from "./icons";
import Logo from "./Logo";
import Tip from "./Tip";

// A row may carry logo instead of icon: the agent's own mark, for a picker's tabs and panes.
export type MenuItem =
  | { id?: string; label: string; icon?: IconName; logo?: string; hint?: string; shortcut?: string; checked?: boolean; danger?: boolean; disabled?: boolean; keepOpen?: boolean; onSelect: () => void }
  | { sep: true }
  | { heading: string };

// items may be a function: a row's menu then works its rows out only when it opens, not at every redraw of the row. A
// click in the menu stays there: React carries a portal's events up its own tree, into the row the button sits in.
// open and onOpenChange hold it from outside, for a row that opens its menu on a right-click too.
// onOpenAutoFocus is the focus scope's mount handler inside Radix's menu content: its runtime reads it, its public
// type leaves it out. keepFieldFocus uses it to stay out of an editable field the menu was opened over
type FocusKeep = { onOpenAutoFocus?: (event: Event) => void };

export default function Menu({ trigger, tip, items, align = "end", side = "bottom", label, open, onOpenChange, keepFieldFocus = false }: { trigger: ReactNode; tip?: ReactNode; items: MenuItem[] | (() => MenuItem[]); align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right"; label?: string; open?: boolean; onOpenChange?: (open: boolean) => void; keepFieldFocus?: boolean }) {
  const opener = <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>;
  // one opened over an editable field — the phone composer's ⋯ — leaves that field's focus where it is, so the
  // keyboard stays up and the layout does not shift under the finger; opened from its own focused trigger (the
  // keyboard's Enter) it still takes the focus in, so the arrows walk the rows
  const keep: FocusKeep = keepFieldFocus
    ? {
        onOpenAutoFocus: (event) => {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.closest("textarea, input, [contenteditable='true']")) event.preventDefault();
        },
      }
    : {};
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
      {tip ? <Tip text={tip}>{opener}</Tip> : opener}
      <DropdownMenu.Portal>
        <DropdownMenu.Content {...keep} className="menu" align={align} side={side} sideOffset={6} collisionPadding={8} hideWhenDetached aria-label={label} onClick={(e) => e.stopPropagation()}>
          <MenuRows items={typeof items === "function" ? items() : items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuRows({ items }: { items: MenuItem[] }) {
  return (
    <>
      {items.map((item, i) =>
        "sep" in item ? (
          <DropdownMenu.Separator key={i} className="menu-sep" />
        ) : "heading" in item ? (
          <DropdownMenu.Label key={i} className="menu-heading">
            {item.heading}
          </DropdownMenu.Label>
        ) : (
          <Row key={i} item={item} />
        ),
      )}
    </>
  );
}

// Row is a menu's one item: a CheckboxItem when the row carries a mark, so a screen reader hears whether it is on.
function Row({ item }: { item: Exclude<MenuItem, { sep: true } | { heading: string }> }) {
  const className = `menu-item${item.danger ? " danger" : ""}${item.checked ? " checked" : ""}`;
  const onSelect = (e: Event) => {
    if (item.keepOpen) e.preventDefault();
    item.onSelect();
  };
  const body = (
    <>
      <span className="menu-icon">{item.checked ? <Icon name="check" size={14} /> : item.logo ? <Logo agent={item.logo} /> : item.icon ? <Icon name={item.icon} size={14} /> : null}</span>
      <span className="menu-text">
        {item.label}
        {item.hint && <small>{item.hint}</small>}
      </span>
      {item.shortcut && <kbd className="menu-kbd">{item.shortcut}</kbd>}
    </>
  );
  if (item.checked === undefined) {
    return (
      <DropdownMenu.Item className={className} data-item={item.id} disabled={item.disabled} onSelect={onSelect}>
        {body}
      </DropdownMenu.Item>
    );
  }
  return (
    <DropdownMenu.CheckboxItem className={className} data-item={item.id} checked={item.checked} disabled={item.disabled} onSelect={onSelect}>
      {body}
    </DropdownMenu.CheckboxItem>
  );
}

// MenuAt is a menu at a point — where a right-click landed, or under a row's button on a touch screen — open from its
// first render, closing on a pick, Esc or a click elsewhere; the point is an empty anchor laid over the page's body, so
// no container of the caller's moves it.
export function MenuAt({ at, items, label, onClose }: { at: { x: number; y: number }; items: MenuItem[]; label?: string; onClose: () => void }) {
  return (
    <DropdownMenu.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      {createPortal(
        <DropdownMenu.Trigger asChild>
          <span className="menu-anchor" style={{ left: at.x, top: at.y }} aria-hidden="true" />
        </DropdownMenu.Trigger>,
        document.body,
      )}
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="start" side="bottom" sideOffset={2} collisionPadding={8} aria-label={label} onClick={(e) => e.stopPropagation()}>
          <MenuRows items={items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
