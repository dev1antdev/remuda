import { lazy, Suspense, type ComponentType } from "react";

// later is a component fetched on first use, in a chunk of its own: nothing shows while it loads, so a dialog
// appears a moment after the press instead of the page carrying every dialog from the start
export function later<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>): ComponentType<Props> {
  const Loaded = lazy(load) as unknown as ComponentType<Props>;
  return function Later(props: Props) {
    return (
      <Suspense fallback={null}>
        <Loaded {...props} />
      </Suspense>
    );
  };
}
