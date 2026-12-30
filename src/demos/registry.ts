/**
 * Every demo on the hub (docs/DESIGN.md §18.8). Each entry is built as
 * `demos/<slug>.html`, backed by `src/demos/<slug>/main.ts`; `vite.config.ts`
 * reads this list for the multi-page build, so this file must stay free of
 * browser-only imports.
 */

/** Where a demo stands in review. */
export type DemoStatus =
  /** A component bench for developers; judged as part of a later milestone demo. */
  | 'dev'
  /** Waiting for the user's sign-off on a PR. */
  | 'signoff'
  /** Signed off and merged. */
  | 'approved';

export interface DemoEntry {
  /** URL and folder name: `demos/<slug>.html`, `src/demos/<slug>/`. Lowercase, digits, dashes. */
  readonly slug: string;
  readonly title: string;
  /** Milestone from docs/DESIGN.md §18.8, such as `M2`. */
  readonly milestone: string;
  readonly status: DemoStatus;
  /** Packet (`P15`) or, for work outside a packet, pull request (`#59`) that added or last changed it. */
  readonly packet: string;
  /** When it was added or last changed (YYYY-MM-DD); the hub lists newest first. */
  readonly updated: string;
  /** One line for the hub tile. */
  readonly whatToCheck: string;
  /** Three to five items for the demo's What-to-check card. */
  readonly checklist: readonly string[];
  /**
   * Key of the registered map (`src/maps/index.ts`) the demo plays on and dresses with
   * that map's art bundle, if it has one (P96). The preview smoke derives its art pages,
   * timeouts and manifest checks from it. Leave it out for benches and for demos that
   * draw a map without its art (the stopgap `playable`, the sketch `scene`).
   */
  readonly map?: string;
}

export const DEMOS: readonly DemoEntry[] = [
  {
    slug: 'kitchen-art-tour',
    title: 'Kitchen art tour',
    map: 'kitchen',
    milestone: 'M6',
    status: 'signoff',
    packet: 'P116',
    updated: '2026-12-29',
    whatToCheck:
      'The realistic Kitchen on a guided tour: six cameras and seven close-ups, materials at 0.5 m in Macro mode, the window daylight, the under-cabinet LEDs and the fridge lamp, the ambience and the frame rate on the phone.',
    checklist: [
      'Next and Back through the thirteen stops: the room reads as a real kitchen seen by someone 4.5 cm tall; glazed tile, granite, brushed steel, enamel, painted wood, glass, plastic and the oranges’ skin all look like their materials from 5 m.',
      'Macro (M) at any stop locks the camera 0.5 m from the surface under the crosshair: the tile glaze and grout, the granite speckle, the steel’s brushing, the wood grain, the juice film’s skin still show; no blurry texels. Detail off in Options shows the macro texture alone.',
      'Lighting: the daylight through the window over the sink with its hard shadow on the counter and the floor, the LED strips under the uppers washing the backsplash, the fridge lamp lighting the shelves through the open door, the hood lamps, the dome overhead. Grey box in Options reloads the brushes for comparison.',
      'Frame rate with the Perf overlay: low on the phone stays playable; high on desktop keeps bloom and AO without stutter. Switch presets live in Options.',
      'Ambience: the fridge compressor humming low at the back of the fridge, the range hood’s fan in the hood, the odd drip into the basin; Free walk (G) roams from the current camera with the full movement set.',
    ],
  },
  {
    slug: 'bedroom-art-tour',
    title: "Kid's Bedroom art tour",
    map: 'kids-bedroom',
    milestone: 'M6',
    status: 'signoff',
    packet: 'P107',
    updated: '2026-12-28',
    whatToCheck:
      "The realistic Kid's Bedroom on a guided tour: six cameras and seven close-ups, materials at 0.5 m in Macro mode, the window, night-light and drum fixture, the train, the ambience and the frame rate on the phone.",
    checklist: [
      'Next and Back through the thirteen stops: the room reads as a real kid’s bedroom seen by someone 4.5 cm tall; carpet, pine, laminate, duvet cotton, foam, plastic and the paper drum all look like their materials from 5 m.',
      'Macro (M) at any stop locks the camera 0.5 m from the surface under the crosshair: carpet pile, wood grain, the sheet’s weave, the laptop screen’s grain still show; no blurry texels. Detail off in Options shows the macro texture alone.',
      'Lighting: the window with its tilted blinds casting bar shadows on the carpet, the night-light’s warm pool at the socket, the paper drum overhead, the laptop screen’s glow, the dusk fill. Grey box in Options reloads the brushes for comparison.',
      'Frame rate with the Perf overlay: low on the phone stays playable while the train runs; high on desktop keeps bloom and AO without stutter. Switch presets live in Options.',
      'Ambience: a TV through the wall from the door side, the clock on the shelf, the train’s clatter round the loop; Free walk (G) roams from the current camera with the full movement set.',
    ],
  },
  {
    slug: 'kitchen-layout',
    title: 'Kitchen layout',
    map: 'kitchen',
    milestone: 'M6',
    status: 'signoff',
    packet: 'P108',
    updated: '2026-12-25',
    whatToCheck:
      'The grey-box Kitchen: the room read at 4.5 cm tall, every route from the Go-to sheet, the timed toaster and burners, the steam lift, the pads and hazards, and bots roaming the layout.',
    checklist: [
      'Scale: the room reads as a kitchen seen by someone 4.5 cm tall: the counter run with the sink, the drying rack, the knife across the basin, the stove with the pot, the fridge with its door ajar, the table and chairs.',
      'Routes from the Go-to sheet (G) by touch: the dish towel and the broom up to the counter, the flour and the sponge pads, the rack to the window sill, the knife bridge, the lid into the pot and the steam out of it, the toaster onto the hood, the double jump to the Redeemer, the magnets down, the egg tray into the fridge, the fallen chair to the table.',
      'Timing: the toaster pops every 6 s (watch the slice) and only then throws you; the two back burners take turns burning (20/s); the disposal hole in the sink kills; the juice spill slides; a plain drop off the counter is lethal, every ledge has a safe way down.',
      'Bots (B): one to three bots roam, take pickups on every level, use the pads, the ramps, the stairs and the drops, and fight; markers by kind show the pads, volumes and links.',
      'Frame rate on the phone with the Perf overlay; Tuning (T) changes the movement numbers and Copy feedback includes them.',
    ],
  },
  {
    slug: 'theater-layout',
    title: 'Home Theater layout',
    map: 'home-theater',
    milestone: 'M6',
    status: 'signoff',
    packet: 'P117',
    updated: '2026-12-29',
    whatToCheck:
      'The grey-box Home Theater: the room read at 4.5 cm tall, every route from the Go-to sheet, the subwoofer beat pads, the remote’s buttons, the cable loops to the Redeemer, the hazards, and bots roaming the layout.',
    checklist: [
      'Scale: the room reads as a home theater seen by someone 4.5 cm tall, lit mostly by the screen: the couch amphitheater with its cushions, trenches and the remote, the coffee table with the popcorn bowl, the media bench with the subs, the speaker towers, the wall-size screen.',
      'Routes from the Go-to sheet (G) by touch: the two blankets up to the couch and the bench, the remote’s three buttons, the slid cushion to the sniper lane, the kernels into the popcorn bowl and the kernel out, the sub beat onto a tower, the five cable loops and the double jump along the coil to the Redeemer, and the long loops back down.',
      'Timing: each sub thumps for 0.6 s of every 1.5 (the two trade beats) and only then throws you; the tealight kills; the receiver vents burn 10/s; the soda slides; a plain drop off a tower or the back lane is lethal, every ledge has a safe way down.',
      'Bots (B): one to three bots roam, take pickups on every level, ride the subs and the buttons, climb the loops, and fight; markers by kind show the pads, volumes and links.',
      'Frame rate on the phone with the Perf overlay; Tuning (T) changes the movement numbers and Copy feedback includes them.',
    ],
  },
  {
    slug: 'bathroom-layout',
    title: 'Bathroom layout',
    map: 'bathroom',
    milestone: 'M6',
    status: 'signoff',
    packet: 'P125',
    updated: '2026-12-30',
    whatToCheck:
      'The grey-box Bathroom: the room read at 4.5 cm tall, every route from the Go-to sheet, the three squeeze-bottle and duck pads, the paper runway and the double jump to the Redeemer, the tub’s minute cycle, the hazards, and bots roaming the layout.',
    checklist: [
      'Scale: the room reads as a bathroom seen by someone 4.5 cm tall: the sunken tub with its tray, towel and rubber duck, the toilet with its lid up and the paper unrolled down the wall, the vanity with the basin and running tap, the towel rack and the hamper, bright tile and chrome.',
      'Routes from the Go-to sheet (G) by touch: the towel into and out of the tub, the duck’s squeak up to the window sill and the caddy stair down, the paper runway to the roll and the double jump onto the tank for the Redeemer, the runway jump onto the seat ring, the lotion and shampoo pumps up to the counter and the rack, the drawers, stool and stacks down, the robe up to the hamper.',
      'Timing: the tub’s water is up for 36 s of every minute and from 30 s to 40 s the drain is open: the deep end pulls you in and the hole kills ("drained"); the bowl kills ("flushed"); the overflow shoves you off the counter onto the drawer; the wet tile slides; a plain drop from the sill is lethal.',
      'Bots (B): one to three bots roam, take pickups on every level, ride the pumps and the duck, run the paper and fight; markers by kind show the pads, volumes and links.',
      'Frame rate on the phone with the Perf overlay; Tuning (T) changes the movement numbers and Copy feedback includes them.',
    ],
  },
  {
    slug: 'bedroom-layout',
    title: "Kid's Bedroom layout",
    map: 'kids-bedroom',
    milestone: 'M6',
    status: 'signoff',
    packet: 'P100',
    updated: '2026-12-24',
    whatToCheck:
      "The grey-box Kid's Bedroom: the room read at 4.5 cm tall, every route from the Go-to sheet, the train mover, the pads and hazards, and bots roaming the layout.",
    checklist: [
      'Scale: the room reads as a kid’s bedroom seen by someone 4.5 cm tall: the bed plateau, the toy chest with the blocks spilled into a stair, the bookshelf, the desk with the laptop and lamp, the train on its loop.',
      'Routes from the Go-to sheet (G) by touch: the duvet corner and the whoopee cushion up to the bed, the block stairs to the chest rim and a double jump onto the bed, the foam pad to the desk, the laptop screen to the shelves, the lamp arm and a double jump to the Redeemer, the chair down.',
      'The train: it carries you when you double-jump onto a car, and knocks you flying (15 damage) when it hits you; the pads launch with no fall damage; the register slots kill, the laptop exhaust burns.',
      'Bots (B): one to three bots roam, take pickups on every level, use the pads, stairs and drops, and fight; markers by kind show the pads, volumes, links and the train’s path.',
      'Frame rate on the phone with the Perf overlay; Tuning (T) changes the movement numbers and Copy feedback includes them.',
    ],
  },
  {
    slug: 'laundry-art-tour',
    title: 'Laundry art tour',
    map: 'laundry-room',
    milestone: 'M5',
    status: 'signoff',
    packet: 'P76',
    updated: '2026-12-23',
    whatToCheck:
      'The realistic laundry room on a guided tour: six cameras and six close-ups, materials at 0.5 m in Macro mode, the lighting, the ambience and the frame rate on the phone.',
    checklist: [
      'Next and Back through the twelve stops: the room reads as a real laundry room seen by someone 4.5 cm tall; appliance enamel, vinyl floor, painted drywall, fabric and plastic all look like their materials from 5 m.',
      'Macro (M) at any stop locks the camera 0.5 m from the surface under the crosshair: weave, grain, brushed metal and dust still show; no blurry texels. Detail off in Options shows the macro texture alone.',
      'Lighting: one hard-shadow bulb overhead, a cool daylight slit on the shelf, a dim dryer drum you can still see into, soft bounce under the table. Grey box in Options reloads the brushes for comparison.',
      'Frame rate with the Perf overlay: low on the phone stays playable; high on desktop keeps bloom and AO without stutter. Switch presets live in Options.',
      'Ambience: dryer hum and washer slosh positioned at the machines, the odd pipe tick by the sink; Free walk (G) roams from the current camera with the full movement set.',
    ],
  },
  {
    slug: 'materials',
    title: 'Materials',
    milestone: 'M5',
    status: 'dev',
    packet: 'P65',
    updated: '2026-12-21',
    whatToCheck:
      'The laundry room materials on a wall of spheres and planes: real texture at 5 m, weave, grain and brushing from 0.5 m, enamel clearcoat and fabric sheen.',
    checklist: [
      'From the gallery camera, each sphere and plane reads as its real thing: enamel, painted steel, wood, fabric, concrete, porcelain, rubber.',
      'CAM › to the macro camera (0.5 m from a plane): the weave, grain or brushed pattern is visible and tiles without seams. MAT › cycles which material it faces.',
      'DETAIL off and on at the macro camera: off is the blurry macro texture alone; on brings the surface back.',
      'Enamel spheres have a tight clearcoat highlight from the warm bulb; the towel and clothes have a soft sheen at grazing angles; glass and water see through.',
      'Frame rate on the phone with the Perf overlay open; textures and draw calls stay flat while the camera moves.',
    ],
  },
  {
    slug: 'arsenal-sandbox',
    title: 'Arsenal sandbox',
    map: 'laundry-room',
    milestone: 'M4',
    status: 'signoff',
    packet: 'P49',
    updated: '2026-12-20',
    whatToCheck:
      'All eight weapons against target dummies and a sparring bot: sniper headshots, mines, translocator with disc cam and telefrags, a guided Redeemer.',
    checklist: [
      'Sniper (5): hold ALT or SCOPE to zoom, + / − to adjust, and take the Sniper post dummy (far right, by the dryer) down with one headshot.',
      'Mines (3): lob a few into a strafer lane; they blink when armed and go off when a dummy walks over. BOOM (or ALT) sets them all off.',
      'Translocator (1): throw the disc, hold CAM (or hold FIRE) to scout from it, ALT to teleport; drop it in a strafer lane and teleport as the dummy crosses to telefrag it.',
      'Redeemer (8): ALT or GUIDE flies it from the nose cam; steer by looking, FIRE detonates early. Fire one with FIRE and shoot it down with the shock rifle. REFILL reloads it.',
      'Bot: BOT cycles its loadout (ALL, SNIPER, SCOPED, MINES, XLOC, NUKE, OFF); watch it use each weapon. Wound it on XLOC and it teleports away.',
    ],
  },
  {
    slug: 'bot-deathmatch',
    title: 'Bot deathmatch',
    map: 'laundry-room',
    milestone: 'M3',
    status: 'signoff',
    packet: 'P33',
    updated: '2026-12-19',
    whatToCheck:
      'A full 1v3 deathmatch against bots in the laundry room, from the menu to the end-of-match scoreboard.',
    checklist: [
      'Menus on the phone: Play starts a match right away; Match setup changes bots, skill and limits; Settings opens and closes.',
      'Bots feel like opponents: they roam for weapons, hunt you down, strafe and dodge, and lead their rockets.',
      'The match runs to the frag limit (8 by default, 7 minutes) or the time limit, with countdown, frags, clock and announcer lines on the HUD.',
      'The scoreboard shows everyone ranked by frags with the winner highlighted; Rematch and Menu both work.',
      'Touch play: stick, look, fire, alt, jump and weapon arrows; tap fire to respawn after a death; Menu at the top quits.',
    ],
  },
  {
    slug: 'combat-sandbox',
    title: 'Combat sandbox',
    map: 'laundry-room',
    milestone: 'M2',
    status: 'signoff',
    packet: 'P32',
    updated: '2026-12-19',
    whatToCheck:
      'Assault rifle, rockets and the Super Shock Rifle against stationary and strafing target dummies, with FX, sound and HUD.',
    checklist: [
      'Weapon feel: pick RIFLE, ROCKET or SHOCK (buttons by touch, or 2 / 4 / 6) and use FIRE and ALT with each; hold to load up to three rockets.',
      'Dummies take damage, die and respawn at their posts: two stand still, two strafe, one waits on the washer rim.',
      'Hit effects: tracers, the lingering shock beam, rocket explosions with scorch marks, gibs on a shock kill.',
      'Sound: shots, explosions and hits play, and pan with where they happen.',
      'HUD readability on the phone: health, weapon buttons, kill feed and crosshair all clear of the touch controls.',
    ],
  },
  {
    slug: 'laundry-walkabout',
    title: 'Laundry walkabout',
    map: 'laundry-room',
    milestone: 'M1',
    status: 'signoff',
    packet: 'P99',
    updated: '2026-12-24',
    whatToCheck:
      'The full movement set in the grey-box laundry room: feel, dodge and double jump, every jump pad route, room scale, and bots to play the layout with.',
    checklist: [
      'Movement feel: run, jump, crouch and air control; the room reads as a giant laundry room.',
      'Dodge (double-tap a direction, or flick the stick) and double jump (jump again near the top of a jump).',
      'Each jump pad route from the Go-to panel: clothespins to the machine tops, the sink pad, the washer cap to the towel, the dryer corner cap and wall dodge to the shelf.',
      'Hazards and respawn: the iron burns, the sump kills, a drop from a machine top is lethal with the §4 numbers.',
      'Tuning and Bots: change the movement numbers in Tuning; in Bots drop one to three bots in and watch them run the routes, and show the markers by kind. Copy feedback includes both.',
    ],
  },
  {
    slug: 'playable',
    title: 'Quick playable (stopgap)',
    milestone: 'M2',
    status: 'dev',
    packet: '#59',
    updated: '2026-10-19',
    whatToCheck: 'Run, jump and shoot target dummies in the laundry room, with FX, HUD and sound.',
    checklist: [
      'Tap or click to start; on desktop the mouse locks for looking.',
      'Move, jump and look around the laundry room, by touch or keyboard and mouse.',
      'Shoot the target dummies: hits show FX, the HUD updates, and they die and respawn.',
      'View model, sound and frame rate all hold up together on a phone.',
    ],
  },
  {
    slug: 'fx',
    title: 'Combat FX',
    milestone: 'M2',
    status: 'dev',
    packet: 'P16',
    updated: '2026-10-19',
    whatToCheck: 'A looping scripted fight: tracers, beams, explosions, gibs, decals and flashes.',
    checklist: [
      'The script loops: assault burst, rocket, shock kill with gibs, rocket salvo, grenade, Redeemer.',
      'Explosions light the room briefly and leave scorch decals on the surfaces they hit.',
      'The shock beam lingers and keeps facing you as the camera moves.',
      'The Redeemer blast flashes the whole screen and fades out.',
      'Frame rate holds during the big explosions on a phone.',
    ],
  },
  {
    slug: 'viewmodel',
    title: 'View model',
    milestone: 'M2',
    status: 'dev',
    packet: 'P15',
    updated: '2026-10-18',
    whatToCheck:
      'The held weapon never clips into walls; bob, sway, recoil and switches feel right.',
    checklist: [
      'Walk up to each test position (chips at the top): the weapon never pokes into the wall.',
      'Tap "Single pass (clips)" (or press N) to compare: that render does poke into walls.',
      'Walking bobs the weapon, looking sways it, strafing rolls it, landing dips it.',
      'Fire and Alt show a muzzle flash and recoil; switching weapons lowers and raises.',
    ],
  },
  {
    slug: 'audio',
    title: 'Sound board',
    milestone: 'M2',
    status: 'dev',
    packet: 'P17',
    updated: '2026-10-18',
    whatToCheck: 'Every placeholder sound plays; positional sounds pan and fade with distance.',
    checklist: [
      'Tap anywhere first so the browser lets audio start.',
      'Every sound button plays something recognisable for its name.',
      'Switch to "world at distance": sounds pan with angle and get quieter further away.',
      'Simulated firefight plays footsteps, rockets, shock hits and a first-blood call.',
      'Volume sliders change their bus right away.',
    ],
  },
  {
    slug: 'scene',
    title: 'Scene view',
    milestone: 'M1',
    status: 'dev',
    packet: 'P10',
    updated: '2026-10-17',
    whatToCheck: 'The laundry sketch renders with lights, shadows and moving pawn capsules.',
    checklist: [
      'The room, brushes and props render with shadows and no flicker.',
      'Three pawn capsules circle smoothly (interpolated between ticks).',
      'Desktop: WASD/QE fly, right-drag looks, [ ] cycles the named cameras, M toggles markers.',
      'Frame rate stays smooth on a phone.',
    ],
  },
];

/** Demos in hub order: newest first (stable for equal dates). */
export function demosNewestFirst(demos: readonly DemoEntry[] = DEMOS): DemoEntry[] {
  return demos
    .map((d, i) => ({ d, i }))
    .sort((a, b) => b.d.updated.localeCompare(a.d.updated) || a.i - b.i)
    .map(({ d }) => d);
}

export function findDemo(slug: string): DemoEntry | undefined {
  return DEMOS.find((d) => d.slug === slug);
}
