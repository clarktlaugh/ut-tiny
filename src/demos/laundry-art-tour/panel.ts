/**
 * The tour's panels (P76): the left toolbar (Back, Next, Free walk / Tour,
 * Macro, Options), the caption bar under the crosshair and the Options sheet
 * with the toggles that go into Copy feedback (quality preset, Art / Grey
 * box, Detail layer, Ambience, Markers). Built on the walkabout's sheet and
 * toolbar helpers so it looks and behaves the same on a phone.
 */
import type { QualityPreset } from '../../render/post';
import { QUALITY_PRESETS } from '../../render/post';
import { createSheet, createToolbar, el, type Sheet } from '../laundry-walkabout/sheet';
import type { TourMode } from './query';
import type { TourStop } from './stops';

export interface TourToggles {
  readonly quality: QualityPreset;
  readonly art: boolean;
  readonly detail: boolean;
  readonly ambience: boolean;
  readonly markers: boolean;
}

export interface TourPanelOptions {
  root: HTMLElement;
  toggles: TourToggles;
  onBack(): void;
  onNext(): void;
  /** Free walk from the tour, or back to the tour from free walk. */
  onFreeToggle(): void;
  onMacro(): void;
  onQuality(level: QualityPreset): void;
  /** Art on or the grey box; the demo reloads. */
  onArt(on: boolean): void;
  onDetail(on: boolean): void;
  onAmbience(on: boolean): void;
  onMarkers(on: boolean): void;
}

export interface TourPanel {
  readonly sheet: Sheet;
  /** Show the stop and mode in the caption bar. */
  setStop(index: number, count: number, stop: TourStop, mode: TourMode): void;
  /** The distance line under the caption (what the crosshair ray found), or empty. */
  setSurface(text: string): void;
  setMode(mode: TourMode): void;
  setToggles(toggles: TourToggles): void;
  dispose(): void;
}

interface Choice<T extends string> {
  value: T;
  label: string;
}

function choiceRow<T extends string>(
  title: string,
  hint: string,
  choices: readonly Choice<T>[],
  onPick: (value: T) => void,
): { element: HTMLElement; set(value: T): void } {
  const row = el('div', 'lw-row lat-row');
  const head = el('div', 'lw-row-head');
  head.append(el('span', undefined, title), el('span', 'lw-row-value', hint));
  const buttons = el('div', 'lw-presets');
  const byValue = new Map<T, HTMLButtonElement>();
  for (const c of choices) {
    const b = el('button', 'lw-preset', c.label);
    b.type = 'button';
    b.dataset.value = c.value;
    b.addEventListener('click', () => onPick(c.value));
    buttons.append(b);
    byValue.set(c.value, b);
  }
  row.append(head, buttons);
  return {
    element: row,
    set(value) {
      for (const [v, b] of byValue) {
        b.classList.toggle('lw-on', v === value);
        b.setAttribute('aria-pressed', String(v === value));
      }
    },
  };
}

const ON_OFF: readonly Choice<'on' | 'off'>[] = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];
const onOff = (on: boolean): 'on' | 'off' => (on ? 'on' : 'off');

export function mountTourPanel(options: TourPanelOptions): TourPanel {
  const bar = createToolbar(options.root);
  bar.element.classList.add('lat-bar');
  bar.button('‹ Back', 'Previous stop ([)', options.onBack);
  bar.button('Next ›', 'Next stop (])', options.onNext);
  const freeBtn = bar.button(
    'Free walk',
    'Drop in at this camera and roam (G)',
    options.onFreeToggle,
  );
  const macroBtn = bar.button(
    'Macro',
    'Lock the camera 0.5 m from the surface under the crosshair (M)',
    options.onMacro,
  );
  const optionsBtn = bar.button('Options', 'Quality, art, detail, ambience, markers (O)', () =>
    sheet.open(),
  );
  optionsBtn.classList.add('lat-options');

  // Caption bar.
  const caption = el('div', 'lat-caption');
  const captionHead = el('div', 'lat-caption-head');
  const captionIndex = el('span', 'lat-caption-index');
  const captionTitle = el('span', 'lat-caption-title');
  const captionMode = el('span', 'lat-caption-mode');
  captionHead.append(captionIndex, captionTitle, captionMode);
  const captionText = el('div', 'lat-caption-text');
  const captionSurface = el('div', 'lat-caption-surface');
  caption.append(captionHead, captionText, captionSurface);
  options.root.append(caption);

  // Options sheet.
  const sheet = createSheet({ root: options.root, title: 'Options' });
  sheet.element.classList.add('lat-sheet');
  sheet.body.append(
    el(
      'p',
      'lw-summary',
      'Every choice here goes into Copy feedback. Art and Grey box reload the page at this stop.',
    ),
  );
  const quality = choiceRow(
    'Quality preset',
    'post chain, shadows, render scale',
    QUALITY_PRESETS.map((q) => ({ value: q, label: q })),
    options.onQuality,
  );
  const art = choiceRow(
    'Art',
    'the baked bundle, or the grey box',
    [
      { value: 'on', label: 'Art' },
      { value: 'off', label: 'Grey box' },
    ],
    (v) => options.onArt(v === 'on'),
  );
  const detail = choiceRow('Detail layer', 'detail normal and roughness up close', ON_OFF, (v) =>
    options.onDetail(v === 'on'),
  );
  const ambience = choiceRow('Ambience', 'dryer hum, washer slosh, pipe tick', ON_OFF, (v) =>
    options.onAmbience(v === 'on'),
  );
  const markers = choiceRow('Markers', 'spawns, pickups, pads, cameras', ON_OFF, (v) =>
    options.onMarkers(v === 'on'),
  );
  const rows = el('div', 'lw-rows');
  rows.append(quality.element, art.element, detail.element, ambience.element, markers.element);
  sheet.body.append(rows);

  const panel: TourPanel = {
    sheet,
    setStop(index, count, stop, mode) {
      captionIndex.textContent = `${index + 1}/${count}`;
      captionTitle.textContent = stop.title;
      captionText.textContent = stop.caption;
      panel.setMode(mode);
    },
    setSurface(text) {
      captionSurface.textContent = text;
      captionSurface.hidden = text === '';
    },
    setMode(mode) {
      captionMode.textContent = mode === 'free' ? 'free walk' : mode === 'macro' ? 'macro' : 'tour';
      freeBtn.textContent = mode === 'free' ? 'Tour' : 'Free walk';
      freeBtn.title =
        mode === 'free' ? 'Back to the tour camera (G)' : 'Drop in at this camera and roam (G)';
      macroBtn.classList.toggle('lw-on', mode === 'macro');
      macroBtn.setAttribute('aria-pressed', String(mode === 'macro'));
      caption.dataset.mode = mode;
    },
    setToggles(t) {
      quality.set(t.quality);
      art.set(onOff(t.art));
      detail.set(onOff(t.detail));
      ambience.set(onOff(t.ambience));
      markers.set(onOff(t.markers));
    },
    dispose() {
      bar.dispose();
      caption.remove();
      sheet.dispose();
    },
  };
  panel.setToggles(options.toggles);
  panel.setSurface('');
  return panel;
}
