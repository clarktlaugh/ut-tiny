/** Remote-camera overlays: translocator cam and Redeemer nose cam (docs/DESIGN.md §5.1). */
export {
  CamOverlays,
  DISC_NOISE,
  DISRUPTED_STATIC,
  LOW_HEALTH,
  MISSILE_NOISE,
  type CamOverlaysOptions,
} from './camOverlays';
export type { OverlayDocument, OverlayNode } from './dom';
export {
  LETTERBOX_FRACTION,
  PIP_MARGIN_FRACTION,
  PIP_MIN_WIDTH,
  PIP_TOP_CLEARANCE,
  PIP_WIDTH_FRACTION,
  letterboxHeight,
  pipRect,
  type PipCorner,
  type Rect,
} from './layout';
export {
  LABEL_FLASH_HZ,
  WARHEAD_HIT_POINTS,
  discStateLabel,
  distance,
  formatMeters,
  formatSinceLaunch,
  formatSpeed,
  healthFraction,
  overlayModeFor,
  redeemerReadout,
  translocatorReadout,
  type CamOverlayFrame,
  type CamOverlayMode,
  type DiscStateLabel,
  type RedeemerReadout,
  type RedeemerReadoutOptions,
  type TranslocatorReadout,
} from './model';
export { camOverlayPlugin, type CamOverlaysLike } from './plugin';
export { CAM_OVERLAY_CSS, injectCamOverlayStyle } from './style';
