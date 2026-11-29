/** Focus what takes the place of a control that just unmounted (a panel swapped for its strip, a closed rename), once it has rendered. */
export function focusSoon(selector: string): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
}

/** The strip's toggle: where focus goes as the left panel closes. */
export const LEFT_STRIP_TOGGLE = 'button[aria-label="Show the left panel"]';
