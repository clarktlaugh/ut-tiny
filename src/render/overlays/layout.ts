/**
 * Screen layout shared by the cam overlays and the client's picture-in-picture
 * pass (docs/DESIGN.md §5.1, §8.3): where the letterbox bars end and where the
 * body view sits. Everything is in CSS pixels with `y` measured from the top,
 * so the DOM overlay and the renderer's scissor rect agree.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Height of each translocator-cam letterbox bar as a fraction of the viewport. */
export const LETTERBOX_FRACTION = 0.11;
/** Width of the picture-in-picture body view as a fraction of the viewport width. */
export const PIP_WIDTH_FRACTION = 0.26;
/** Smallest PiP width, so it stays readable on a phone. */
export const PIP_MIN_WIDTH = 120;
/** Gap between the PiP and the feed edge as a fraction of the shorter side. */
export const PIP_MARGIN_FRACTION = 0.02;

export function letterboxHeight(height: number): number {
  return Math.round(Math.max(0, height) * LETTERBOX_FRACTION);
}

/**
 * Bottom-right corner rect for the body view, keeping the viewport's aspect
 * ratio and sitting above the bottom letterbox bar when there is one.
 */
export function pipRect(width: number, height: number, letterbox: boolean): Rect {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const pipWidth = Math.round(Math.min(w * 0.5, Math.max(PIP_MIN_WIDTH, w * PIP_WIDTH_FRACTION)));
  const pipHeight = Math.max(1, Math.round((pipWidth * h) / w));
  const margin = Math.round(Math.min(w, h) * PIP_MARGIN_FRACTION);
  const bottomInset = letterbox ? letterboxHeight(h) : 0;
  return {
    x: w - margin - pipWidth,
    y: h - bottomInset - margin - pipHeight,
    width: pipWidth,
    height: pipHeight,
  };
}
