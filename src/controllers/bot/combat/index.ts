export {
  AimTracker,
  CENTER_TO_FEET,
  CROSSING_NOISE,
  FEET_AIM_HEIGHT,
  TARGET_RADIUS,
  aimPoint,
  travelTime,
  type AimPointOptions,
  type TrackInput,
  type TrackOutput,
} from './aim';
export {
  CombatBotController,
  IDLE_DISTANCE,
  createCombatBot,
  idleWeaponSlot,
  type CombatBotOptions,
} from './controller';
export {
  DEFAULT_FRAG_LIMIT,
  DEFAULT_TIME_LIMIT,
  OVERTIME_CAP,
  describeSeries,
  runDuel,
  runSeries,
  type DuelOptions,
  type DuelResult,
  type SeriesResult,
} from './duel';
export { THREAT_HORIZON, THREAT_RADIUS, incomingThreat, type Threat } from './evade';
export {
  BURST_DISTANCE,
  BURST_OFF,
  BURST_ON,
  CLOSE_IN_MARGIN,
  DODGE_INTERVAL,
  GROUNDED_VERTICAL_SPEED,
  SPLASH_TOLERANCE,
  SWITCH_INTERVAL,
  SkilledCombat,
  type CombatDebug,
} from './skilledCombat';
export {
  COMBAT_ANCHORS,
  FAR_FIT,
  NEAR_FIT,
  WEAPON_RANGES,
  combatTuning,
  rangeFit,
  type CombatTuning,
  type WeaponRange,
} from './tuning';
export {
  LOW_AMMO_FACTOR,
  LOW_AMMO_SHOTS,
  SWITCH_MARGIN,
  chooseWeapon,
  weaponScore,
} from './weaponChoice';
