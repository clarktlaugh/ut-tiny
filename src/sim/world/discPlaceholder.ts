/**
 * Retired by P39: the translocator is `src/sim/weapons/translocator.ts`, which
 * the world registers directly. This alias only keeps the `DISC_PLACEHOLDER_MODULE`
 * export of `src/sim/world.ts` valid; remove the two together.
 */
export { TRANSLOCATOR_MODULE as DISC_PLACEHOLDER_MODULE } from '../weapons/translocator';
