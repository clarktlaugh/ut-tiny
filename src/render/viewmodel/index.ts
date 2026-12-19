/** First-person view model: weapon meshes, bob/sway, muzzle flash (docs/DESIGN.md §8.3). */
export {
  ViewModel,
  viewModelVisible,
  fovForAspect,
  MIN_FOV_ASPECT,
  RECOIL,
  WEAPON_REST,
  VIEWMODEL_NEAR,
  VIEWMODEL_FAR,
  type ViewModelOptions,
  type ViewModelPawn,
  type ViewModelRenderer,
} from './viewModel';
export {
  ViewModelMotion,
  DEFAULT_MOTION,
  MOTION_LIMITS,
  angleDelta,
  type MotionConfig,
  type MotionInput,
  type MotionOffset,
  type RecoilImpulse,
} from './motion';
export {
  MuzzleFlash,
  FLASH_STYLES,
  DEFAULT_FLASH_STRETCH,
  flashStyleFor,
  type FlashStyle,
} from './muzzleFlash';
export {
  HOLD_POSES,
  SCOPE_POSES,
  DISC_OUT_POSE,
  SCOPE_IN_TIME,
  DISC_POSE_TIME,
  SCOPED_MOTION_SCALE,
  ZERO_POSE,
  composePose,
  hasScopePose,
  type WeaponPose,
} from './poses';
export {
  WorldModelLibrary,
  PICKUP_SCALE,
  PICKUP_HOVER,
  WORLD_SIZES,
  pickupMotion,
  type WorldObjectKind,
} from './worldModels';
export {
  WeaponModelLibrary,
  WEAPON_MODELS,
  type WeaponModel,
  type WeaponModelDef,
  type WeaponPart,
  type PartTag,
} from './weaponModels';
export {
  VIEWMODEL_TEST_POSITIONS,
  testEyeHeight,
  type ViewModelTestPosition,
} from './testPositions';
