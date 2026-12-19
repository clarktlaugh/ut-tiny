/**
 * The two remote-camera overlays as one DOM component (docs/DESIGN.md §5.1,
 * §11): the translocator cam (letterbox, scanlines, chromatic fringe, state
 * label, body distance, picture-in-picture frame, red flash on body damage)
 * and the Redeemer nose cam (heavy noise, reticle, speed and altitude, launch
 * clock, flashing label, body-health bar, damage warning). It also shows the
 * static burst and the "WARHEAD DESTROYED" message after a shoot-down.
 *
 * Mount it on a client with `camOverlayPlugin`; every frame it projects the
 * client's `ClientFrame` (target, state, pose and `cam` status) onto nodes.
 * The client draws the PiP body view into `cam.pip`; this component only
 * frames it. Build it with a real `document` or the fake in the tests.
 */
import type { OverlayDocument, OverlayNode } from './dom';
import {
  overlayModeFor,
  redeemerReadout,
  translocatorReadout,
  type CamOverlayFrame,
  type CamOverlayMode,
  type RedeemerReadoutOptions,
} from './model';

export interface CamOverlaysOptions extends RedeemerReadoutOptions {
  /**
   * Warning-tone hook: called once per hit the body takes while a remote cam
   * is up, with the running hit count. The overlay flashes on its own; sound
   * is the caller's (the hit sound already plays on the local bus).
   */
  onBodyDamage?: (hits: number) => void;
}

/** Health below which the bar turns red (matches the HUD). */
export const LOW_HEALTH = 0.3;
/** Static opacity over a disrupted disc's feed. */
export const DISRUPTED_STATIC = 0.8;
/** Base noise of each feed. */
export const DISC_NOISE = 0.1;
export const MISSILE_NOISE = 0.28;

export class CamOverlays {
  private readonly doc: OverlayDocument;
  private readonly options: CamOverlaysOptions;

  private readonly disc: OverlayNode;
  private readonly discState: OverlayNode;
  private readonly discDistance: OverlayNode;
  private readonly discHealth: OverlayNode;
  private readonly discHealthNum: OverlayNode;
  private readonly discHealthFill: OverlayNode;
  private readonly discPip: OverlayNode;

  private readonly missile: OverlayNode;
  private readonly missileTitle: OverlayNode;
  private readonly missileSpeed: OverlayNode;
  private readonly missileAltitude: OverlayNode;
  private readonly missileClock: OverlayNode;
  private readonly missileHealth: OverlayNode;
  private readonly missileHealthNum: OverlayNode;
  private readonly missileHealthFill: OverlayNode;
  private readonly missileWarning: OverlayNode;

  private readonly burst: OverlayNode;
  private readonly message: OverlayNode;

  private currentMode: CamOverlayMode = null;
  private lastHits = 0;

  constructor(
    readonly root: OverlayNode,
    doc: OverlayDocument,
    options: CamOverlaysOptions = {},
  ) {
    this.doc = doc;
    this.options = options;
    root.className = 'cam';
    root.hidden = true;

    // Translocator cam.
    this.disc = this.add(root, 'cam-layer cam-feed-disc');
    this.add(this.disc, 'cam-layer cam-noise');
    this.add(this.disc, 'cam-layer cam-scan');
    this.add(this.disc, 'cam-layer cam-vignette');
    this.add(this.disc, 'cam-layer cam-fringe');
    this.add(this.disc, 'cam-layer cam-static');
    this.add(this.disc, 'cam-layer cam-flash');
    this.add(this.disc, 'cam-layer cam-bars');
    this.add(this.disc, 'cam-title').textContent = 'Translocator cam';
    this.discState = this.add(this.disc, 'cam-state');
    const discReadouts = this.add(this.disc, 'cam-readouts');
    this.discDistance = this.add(discReadouts, 'cam-distance');
    this.discHealth = this.add(discReadouts, 'cam-health');
    this.add(this.discHealth, 'label').textContent = 'BODY';
    this.discHealthFill = this.bar(this.discHealth);
    this.discHealthNum = this.add(this.discHealth, 'num');
    this.discPip = this.add(this.disc, 'cam-pip');
    this.add(this.discPip, 'tag').textContent = 'Body';

    // Redeemer nose cam.
    this.missile = this.add(root, 'cam-layer cam-feed-missile');
    this.add(this.missile, 'cam-layer cam-noise');
    this.add(this.missile, 'cam-layer cam-scan');
    this.add(this.missile, 'cam-layer cam-vignette');
    this.add(this.missile, 'cam-layer cam-fringe');
    this.add(this.missile, 'cam-layer cam-flash');
    this.missileTitle = this.add(this.missile, 'cam-title');
    this.missileTitle.textContent = 'Guided missile';
    const reticle = this.add(this.missile, 'cam-reticle');
    this.add(reticle, '', 'i');
    this.add(reticle, 'h', 'b');
    this.add(reticle, 'v', 'b');
    const missileReadouts = this.add(this.missile, 'cam-readouts');
    this.missileSpeed = this.add(missileReadouts, 'cam-speed');
    this.missileAltitude = this.add(missileReadouts, 'cam-altitude');
    this.missileClock = this.add(missileReadouts, 'cam-clock');
    this.missileHealth = this.add(missileReadouts, 'cam-health');
    this.add(this.missileHealth, 'label').textContent = 'BODY';
    this.missileHealthFill = this.bar(this.missileHealth);
    this.missileHealthNum = this.add(this.missileHealth, 'num');
    this.missileWarning = this.add(this.missile, 'cam-warning');
    this.missileWarning.textContent = 'Body under fire';

    // Shoot-down: static, then the message in first person.
    this.burst = this.add(root, 'cam-layer cam-burst');
    this.add(this.burst, 'cam-layer cam-static');
    this.message = this.add(root, 'cam-message');
    this.message.textContent = 'Warhead destroyed';

    this.root.style.setProperty('--static', '1');
    this.showMode(null);
  }

  /** The overlay shown by the last `update`. */
  get mode(): CamOverlayMode {
    return this.currentMode;
  }

  /** Project one frame onto the overlay nodes. */
  update(frame: CamOverlayFrame): void {
    const mode = overlayModeFor(frame.target, frame.cam);
    this.showMode(mode);
    if (mode === 'translocator') this.updateDisc(frame);
    else if (mode === 'redeemer') this.updateMissile(frame);

    const hits = frame.cam.bodyHits;
    if (hits > this.lastHits && (mode === 'translocator' || mode === 'redeemer')) {
      this.options.onBodyDamage?.(hits);
    }
    this.lastHits = hits;
  }

  private showMode(mode: CamOverlayMode): void {
    this.currentMode = mode;
    this.root.hidden = mode === null;
    this.root.className = mode === null ? 'cam' : `cam cam-active cam-mode-${mode}`;
    this.disc.hidden = mode !== 'translocator';
    this.missile.hidden = mode !== 'redeemer';
    this.burst.hidden = mode !== 'burst';
    this.message.hidden = mode !== 'message';
  }

  private updateDisc(frame: CamOverlayFrame): void {
    const r = translocatorReadout(frame);
    if (!r) return;
    this.discState.textContent = r.state;
    this.discState.className = `cam-state ${r.state.toLowerCase().replace(' ', '-')}`;
    this.discDistance.textContent = r.distanceText;
    this.setHealth(
      this.discHealth,
      this.discHealthFill,
      this.discHealthNum,
      r.health,
      r.healthText,
    );
    this.discPip.hidden = r.pip === null;
    if (r.pip) {
      this.root.style.setProperty('--pip-x', `${r.pip.x}px`);
      this.root.style.setProperty('--pip-y', `${r.pip.y}px`);
      this.root.style.setProperty('--pip-w', `${r.pip.width}px`);
      this.root.style.setProperty('--pip-h', `${r.pip.height}px`);
    }
    this.root.style.setProperty('--flash', r.flash.toFixed(3));
    this.root.style.setProperty('--noise', DISC_NOISE.toFixed(3));
    this.root.style.setProperty('--static', (r.staticLevel * DISRUPTED_STATIC).toFixed(3));
  }

  private updateMissile(frame: CamOverlayFrame): void {
    const r = redeemerReadout(frame, this.options);
    if (!r) return;
    this.missileTitle.className = r.labelOn ? 'cam-title' : 'cam-title blink';
    this.missileSpeed.textContent = r.speedText;
    this.missileAltitude.textContent = r.altitudeText;
    this.missileClock.textContent = r.sinceLaunchText;
    this.setHealth(
      this.missileHealth,
      this.missileHealthFill,
      this.missileHealthNum,
      r.health,
      r.healthText,
    );
    this.missileWarning.hidden = r.warning <= 0;
    this.root.style.setProperty('--flash', r.warning.toFixed(3));
    this.root.style.setProperty('--noise', MISSILE_NOISE.toFixed(3));
    this.root.style.setProperty('--static', '0');
  }

  private setHealth(
    row: OverlayNode,
    fill: OverlayNode,
    num: OverlayNode,
    health: number,
    text: string,
  ): void {
    row.className = health < LOW_HEALTH ? 'cam-health low' : 'cam-health';
    fill.style.setProperty('width', `${Math.round(health * 100)}%`);
    num.textContent = text;
  }

  private add(parent: OverlayNode, className: string, tag = 'div'): OverlayNode {
    const el = this.doc.createElement(tag);
    el.className = className;
    parent.appendChild(el);
    return el;
  }

  private bar(row: OverlayNode): OverlayNode {
    const track = this.add(row, 'track');
    return this.add(track, 'fill');
  }
}
