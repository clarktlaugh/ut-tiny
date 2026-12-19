/**
 * The slice of the DOM the cam overlays touch (docs/DESIGN.md §5.1). Real
 * `Document` and `HTMLElement` satisfy it; tests pass a tiny fake, so no DOM
 * library is needed. It is the HUD's `HudNode` shape, kept separate so the
 * overlays do not depend on the HUD package.
 */
export interface OverlayNode {
  className: string;
  textContent: string | null;
  hidden: boolean | string;
  style: { setProperty(name: string, value: string): void };
  appendChild(child: OverlayNode): unknown;
  setAttribute(name: string, value: string): void;
}

export interface OverlayDocument {
  createElement(tag: string): OverlayNode;
}
