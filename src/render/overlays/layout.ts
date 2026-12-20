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

/** Room kept under the top bar for the cam title and the PiP's own tag when the PiP sits top left. */
export const PIP_TOP_CLEARANCE = 56;

export function letterboxHeight(height: number): number {
  return Math.round(Math.max(0, height) * LETTERBOX_FRACTION);
}

/** Where the body view sits: bottom right by default, top left when touch buttons fill the right. */
export type PipCorner = 'bottom-right' | 'top-left';

/**
 * Corner rect for the body view, keeping the viewport's aspect
 * ratio and sitting above the bottom letterbox bar when there is one.
 */
export function pipRect(
  width: number,
  height: number,
  letterbox: boolean,
  corner: PipCorner = 'bottom-right',
): Rect {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const pipWidth = Math.round(Math.min(w * 0.5, Math.max(PIP_MIN_WIDTH, w * PIP_WIDTH_FRACTION)));
  const pipHeight = Math.max(1, Math.round((pipWidth * h) / w));
  const margin = Math.round(Math.min(w, h) * PIP_MARGIN_FRACTION);
  const barInset = letterbox ? letterboxHeight(h) : 0;
  if (corner === 'top-left') {
    // Below the top letterbox bar, clear of the touch pad (bottom right).
    return {
      x: margin,
      y: barInset + margin + PIP_TOP_CLEARANCE,
      width: pipWidth,
      height: pipHeight,
    };
  }
  return {
    x: w - margin - pipWidth,
    y: h - barInset - margin - pipHeight,
    width: pipWidth,
    height: pipHeight,
  };
}
