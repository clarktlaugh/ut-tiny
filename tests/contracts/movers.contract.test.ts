/**
 * Mover contract (docs/DESIGN.md §7.3, §7.5, §7.6, §8.1; `MoverDef`,
 * `MoverState` in `src/sim/types.ts`). Defined by P95 (M6 contracts) as todos;
 * P97 (`MoverSystem`, `src/sim/movers.ts`) turns every one into a passing test
 * and leaves none behind.
 *
 * The sim owns the motion: a mover's pose is a function of the tick and its
 * def, its collider moves with it, it carries what stands on it and hurts what
 * it hits. The renderer mirrors `MoverState` and never animates a mover.
 */
import { describe, it } from 'vitest';

describe('movers (P95 → P97)', () => {
  describe('motion', () => {
    it.todo(
      'a path mover in loop mode visits its waypoints in order at `speed` and returns to the first',
    );
    it.todo('a path mover in pingPong mode reverses at the last waypoint and again at the first');
    it.todo('a spin mover turns about `axis` through `pivot` at `rate` radians per second');
    it.todo(
      '`phase` 0.5 starts a mover half way round its cycle; the pose at tick 0 matches brush.position at phase 0',
    );
    it.todo(
      'MoverState mirrors the brush centre, rotation, velocity and angular velocity every tick',
    );
    it.todo('a mover is a `mover` entity spawned at match start and never destroyed');
  });

  describe('carry', () => {
    it.todo('a pawn standing on a path mover moves with it');
    it.todo('a pawn standing on a spinning mover is carried round and turned with it');
    it.todo(
      'a spinning mover throws a pawn off at the edge once its own motion carries it past the rim',
    );
    it.todo('a mover with carry false slides out from under a standing pawn');
    it.todo('a pawn that jumps off a moving mover keeps the mover velocity it had');
  });

  describe('contact', () => {
    it.todo('a mover hitting a pawn applies its contact damage and knockback once per contact');
    it.todo('the pawn must leave the brush before the same mover can hit it again');
    it.todo('contact damage is reported as `damage` events of type `mover` with no instigator');
    it.todo('a mover without contactDamage or knockback only displaces the pawn out of its way');
    it.todo('a pawn riding a mover is not a contact: it takes no damage and no knockback');
  });

  describe('world', () => {
    it.todo('mover brushes are excluded from the nav bake and from the static collision world');
    it.todo(
      'a map without `movers` builds the same world and nav as before P97 (the laundry room)',
    );
    it.todo(
      'two worlds with the same inputs agree on every mover state and every carried pawn after 600 ticks',
    );
  });
});
