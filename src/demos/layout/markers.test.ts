import { Group, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { MapView } from '../../render/scene/mapView';
import { createMarkerToggles, markerKind } from './markers';

describe('layout marker toggles', () => {
  it('reads the kind from a marker name', () => {
    expect(markerKind('spawn:0')).toBe('spawn');
    expect(markerKind('jumpPad:1:launch')).toBe('jumpPad');
    expect(markerKind('mover:2')).toBe('mover');
    expect(markerKind('brush:3')).toBeNull();
    expect(markerKind('spawn')).toBeNull();
  });

  it('shows each kind on its own and hides the group when none is on', () => {
    const group = new Group();
    const named = (name: string): Object3D => {
      const o = new Object3D();
      o.name = name;
      group.add(o);
      return o;
    };
    const spawn = named('spawn:0');
    const pad = named('jumpPad:0');
    const arrow = named('jumpPad:0:launch');
    const t = createMarkerToggles(group);
    expect(t.present).toEqual(['spawn', 'jumpPad']);
    expect(group.visible).toBe(false);
    expect(t.describe()).toBe('none');
    t.set('jumpPad', true);
    expect(group.visible).toBe(true);
    expect([spawn.visible, pad.visible, arrow.visible]).toEqual([false, true, true]);
    expect(t.describe()).toBe('jumpPad');
    t.set('jumpPad', false);
    expect(group.visible).toBe(false);
  });

  it('finds every marker kind the laundry room has', () => {
    const view = new MapView(LAUNDRY_ROOM);
    const t = createMarkerToggles(view.markers, true);
    expect(t.present).toEqual(['spawn', 'pickup', 'jumpPad', 'volume', 'navLink']);
    expect(view.markers.visible).toBe(true);
  });
});
