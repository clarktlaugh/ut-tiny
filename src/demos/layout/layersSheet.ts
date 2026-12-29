/**
 * The layout demo's Bots sheet (P99): how many bots (off, 1, 2, 3) and of
 * which skill (Novice … Godlike), and one On/Off row per marker kind the map
 * has (spawns, pickups, jump pads, volumes, movers, nav links). Built on the
 * shared sheet so it looks and behaves like Go to and Tuning on a phone.
 */
import { SKILL_NAMES } from '../../controllers/bot/skill';
import { MAX_LAYOUT_BOTS } from './bots';
import { MARKER_KINDS, type MarkerKind, type MarkerToggles } from './markers';
import { createSheet, el, type Sheet } from './sheet';

export interface LayersSheetOptions {
  root: HTMLElement;
  markers: MarkerToggles;
  bots: { count: number; skill: number };
  onBots(count: number, skill: number): void;
}

export interface LayersSheet {
  readonly sheet: Sheet;
  /** Show the squad as it stands (count, skill, and a status line). */
  setBots(count: number, skill: number, status?: string): void;
  dispose(): void;
}

function buttonRow(
  title: string,
  labels: readonly string[],
  onPick: (index: number) => void,
): { element: HTMLElement; value: HTMLElement; set(index: number): void } {
  const row = el('div', 'lw-row');
  const head = el('div', 'lw-row-head');
  const value = el('span', 'lw-row-value');
  head.append(el('span', 'lw-row-label', title), value);
  const buttons = el('div', 'lw-presets');
  const list = labels.map((label, i) => {
    const b = el('button', 'lw-preset', label);
    b.type = 'button';
    b.dataset.value = String(i);
    b.addEventListener('click', () => onPick(i));
    buttons.append(b);
    return b;
  });
  row.append(head, buttons);
  return {
    element: row,
    value,
    set(index) {
      list.forEach((b, i) => {
        b.classList.toggle('lw-on', i === index);
        b.setAttribute('aria-pressed', String(i === index));
      });
    },
  };
}

export function mountLayersSheet(options: LayersSheetOptions): LayersSheet {
  const sheet = createSheet({ root: options.root, title: 'Bots and markers' });
  sheet.element.classList.add('lw-layers');
  let count = options.bots.count;
  let skill = options.bots.skill;

  sheet.body.append(
    el(
      'p',
      'lw-summary',
      'Drop bots in to see the layout played: they path over the navmesh, take the pads and fight you. Markers show what the map places.',
    ),
  );
  const countLabels = ['Off', ...Array.from({ length: MAX_LAYOUT_BOTS }, (_, i) => String(i + 1))];
  const countRow = buttonRow('Bots', countLabels, (i) => options.onBots(i, skill));
  countRow.element.dataset.key = 'bots';
  const skillRow = buttonRow('Skill', SKILL_NAMES, (i) => options.onBots(count, i));
  skillRow.element.dataset.key = 'skill';
  sheet.body.append(countRow.element, skillRow.element);

  sheet.body.append(el('h3', 'lw-group', 'Markers'));
  for (const kind of options.markers.present) {
    const label = MARKER_KINDS.find((k) => k.kind === kind)?.label ?? kind;
    const row = buttonRow(label, ['On', 'Off'], (i) => {
      options.markers.set(kind, i === 0);
      sync(kind);
    });
    row.element.dataset.key = `marker:${kind}`;
    const sync = (k: MarkerKind): void => row.set(options.markers.isOn(k) ? 0 : 1);
    sync(kind);
    sheet.body.append(row.element);
  }

  const setBots = (c: number, s: number, status?: string): void => {
    count = c;
    skill = s;
    countRow.set(c);
    skillRow.set(s);
    countRow.value.textContent = status ?? (c === 0 ? 'off' : `${c} in the map`);
    skillRow.value.textContent = SKILL_NAMES[s] ?? '';
  };
  setBots(count, skill);
  return { sheet, setBots, dispose: () => sheet.dispose() };
}
