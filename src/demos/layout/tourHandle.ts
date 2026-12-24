/**
 * `window.__tour` (P99): the small surface both demo modules expose so
 * `scripts/screenshot.ts --demo <slug>` can step any demo through its stops
 * (art tour: the cameras and close-ups; layout demo: the Go-to places) and
 * write one PNG per stop.
 */
export interface TourHandle {
  /** Every stop, in order; `name` is what `goTo` takes. */
  readonly stops: readonly { readonly name: string; readonly title: string }[];
  goTo(name: string): boolean;
  /** `on` once the art bundle has loaded; absent for a demo that never loads art. */
  art?(): string;
}

declare global {
  interface Window {
    /** The running demo's stops, for headless captures. */
    __tour?: TourHandle;
  }
}
