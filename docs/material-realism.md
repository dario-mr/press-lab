# Material realism review

The first pass covered the carton, rainbow clay and watermelon. The review below records the original observations at `29b32bb` and the checks for each change. See the [photorealism roadmap](photorealism.md#next-passes) for remaining work.

## First pass results

| Stroke | Change | What to watch |
| --- | --- | --- |
| Carton under the point | Outward contact normals and faster permanent creasing leave a visible fold that deepens on a second stroke. Peak point load rose from 18 to 177 N. | A deep hit well away from the seam can still cross the lid. Flat collapse leaves 52% of the starting height, down from 58%. Wedge settling took 7.1 s, up from 3.8 s. |
| Clay under the cylinder | Resolving pressure across the punch keeps the base on the bed. The block settles in 1.6 s instead of 7.1 s and retains 72% of its height. | The depression is broad. Check the rim and the underside from the side. Flat plate calibration is unchanged. |
| Watermelon under the wedge | The halves separate immediately. At the split, the blade picks up pulp across the intersecting part of the fruit. The marks travel with the wedge. | Check the exposed edge from the side. A grazing cut wets one face and a miss leaves both clean. All 21 physics cases match a fresh run of `7e41dae`. |

## Wedge follow-up

Apple and masonry fragments stay against the blade after splitting. Their solver contacts locate the streaks on each sloping face. Repeated contact over the same patch leaves one print. Check the raised blade from the side for small pale deposits from the apple and dry trails from the brick and concrete. All 61 calibration cases matched a fresh run of `46418eb`.

## Original review and acceptance checks

### 1. Cardboard box — make a deep stroke leave a fold

**High impact, medium to high effort.** In the point capture the shaft is inside the box at tick 457. By tick 488 the lid looks almost level again. The original calibration recorded a minimum gap of 80 mm under both the point and the flat plate. After release the box retains 100% of its starting height under the point and 58% under the plate. Height alone cannot show a local dent, so inspect the seam from above as well.

- First check where the tip crosses the collision skin. Start with the [existing point-contact test](../tests/pressHeads.test.ts) and compare the drawn lid with the shell. A point that meets intact board should push it down and load the surrounding panels.
- Try a permanent local fold using the existing [carton wear and tape](../src/rendering/carton.ts). If the tool still needs to pass through, make an opening that agrees with collision and unloads the tip. Defer general shell tearing.
- **Pass when** a shallow stroke leaves a smaller mark than a deep one, the mark stays with the lid on release, and a second hit at the same spot meets the damaged surface. Offset the point across the tape edge. Keep the broad flat-plate collapse intact.

### 2. Rainbow clay — keep the punch impression local

**High impact, medium to high effort.** The flat plate leaves a low, broad stack. Under the cylinder, much of the block bends into a bowl at tick 778. The ends lift and the block changes tilt after release. The recorded cylinder case takes 7.1 seconds to settle, compared with 1.6 under the flat plate. Its final bounding height is 103% of the starting height. A curled edge can raise that number even when the centre stays dented.

- Compare the collision skin with the [six visible layers](../src/rendering/clayLayers.ts) from the side. Track the centre depth, rim height and area supported by the bed through release. Separate whole-block tilt from actual recovery before tuning the material.
- **Pass when** a centred punch leaves a readable depression and nearby displaced material, the layers remain ordered and the block settles without sustained rocking. Repeat just off centre and preserve the flat-plate spread. Compare with the rubber ball, which should recover its shape. Recheck [stacks of three clay blocks](scene-performance.md#clay-stacks) before changing lattice density.

### 3. Watermelon — leave pulp where the wedge cut

**High impact across several objects, medium effort.** The two halves clear the wedge by tick 492. The red cut is easy to see, but the exposed blade carries little evidence of its path. [Droplets](../src/rendering/fractureParticles.ts) can already hit shaped heads. [Loaded fragment prints](../src/simulation/contactPrints.ts) only reach the bed and flat platen.

- Start with a thin, irregular streak on the face that met torn flesh. Use the actual contact and sliding direction, clip the print to the blade and keep it fixed in tool coordinates. Check whether the solver still has contact after the split before deciding how to record the cut.
- **Pass when** a grazing cut stains one side, a miss leaves clean steel, and the print follows the blade up. Switch heads, switch back, clean, undo and replay. A suspended fragment must leave no mark on the bed below it.
- Then try paler, less extensive apple pulp and dry brick or concrete powder. Keep the [bounded mark history](../src/simulation/trial.ts). Treat wet paint separately because material picked up must leave the pool.

## Keyboard trial

**High impact, relatively small first change.** The wedge throws nearby caps and bends the case. At tick 509 the exposed switch row is part of the damage the player can inspect. The [keyboard model](../src/objects/keyboard.ts) already lowers collision blocks under a point or wedge, while the [known limitation](adding-objects.md#known-limitations) is that the switches look intact.

- Carry the hit location and maximum depression onto the exposed switch stems and housings. Keep that deformation attached to the appropriate case half. Reuse the current cap release waves and fracture cuts.
- **Pass when** an offset wedge leaves a narrow depressed row, a point affects fewer switches, and untouched keys retain their normal height. The dent should follow the broken half through replay and restore. Check the flat head separately because it hides the caps until release.

## Catalogue decisions

Each row names one player-facing change or a reason to stop. **First** refers to the three trials above. **Next** means a good follow-up after those trials. **Later** needs a specific demonstration of the benefit. **Keep** means protect the current behavior and spend the effort elsewhere.

### Flexible, folded and extruded materials

| Catalogue entry | Priority | What to keep or change |
| --- | --- | --- |
| Cardboard box (`carton`) | First | Preserve the broad collapse and pale creases. Make the point leave a local fold or a real opening. |
| Rubber sphere (`ball`) | Next | Check off-centre tip penetration and half-size wedge jitter first. Try a temporary change in sheen confined to compressed rubber. It should disappear as the ball rebounds. |
| Rubber Shiba (`shiba`) | Next | Reuse the rubber response on the loaded ears and paws. Preserve the possibility of tipping. Compare recovery of the toy's shape independently of its final pose. |
| Rainbow clay (`clay`) | First | Keep the six colors in order. Reduce upward curl after release and keep a local punch impression with a displaced rim. Check a second overlapping impression. |
| Paint tubes (`paint`) | Keep | Inspect the underside of the raised flat plate at a low angle. A later wet contact takes back some colour. Bare steel below the minimum gap stays clean. |
| Toothpaste tube (`toothpaste`) | Next | Give the extruded ribbon a resting place on a fixture or a large obstacle. Check a nozzle over the bed edge and a second squeeze across the first stripe. |
| Spring (`spring`) | Next | Inspect the crown catching under the cylinder. Preserve rebound and allow a narrow tool to pass freely through a genuinely open centre. |
| Aluminium can (`can`) | Keep | Sharp folds already expose small flecks of metal. Check that the print stays attached on a second stroke before adding more wear. |
| PET bottle (`bottle`) | Keep | Preserve white creases, partial springback and the rigid cap. An offset hit can plausibly push the bottle aside. Check contact before changing its grip. |
| Crayon bundle (`crayons`) | Later | Rub color from a flattened end along its actual slide. Compare an exposed wax end with an intact wrapper. Keep torn paper cosmetic. |
| Bar of soap (`soap`) | Later | Inspect the fourth separate dent, which currently triggers failure. Compare overlapping shallow marks with one deep notch before changing the fracture rule. |

### Food, fluids and breakable vessels

| Catalogue entry | Priority | What to keep or change |
| --- | --- | --- |
| Watermelon (`melon`) | First | Keep the split, red wet margins and seeds. Use the wedge trial above to connect the cut to the tool. |
| Apple (`apple`) | Next | Show a narrow bruise under the skin where a partial stroke stops short of splitting. Keep the core and moist cut faces legible. |
| Egg (`egg`) | Next | Let the white spread around one large shell piece or fixture while the yolk stays distinct. Test a second stroke through the pool before adding more droplets. |
| Lava lamp (`lavalamp`) | Later | Try displacing the settled puddle with the descending tool, then flow around a large base. Keep the current burst and independently deforming wax. |
| Ice cube (`ice`) | Later | Use the existing water marks to show a short wet trail behind sliding ice. Compare a moving piece and a resting piece. |
| Glass bottle (`glass`) | Keep | Curved green shards already distinguish glass from ice. Inspect rim chips on a second hit and retain the current shard budget. |
| Light bulb (`bulb`) | Keep | Preserve the contrast between the frosted globe breaking, the stem snapping and the screw base folding under more force. |
| Ceramic mug (`mug`) | Keep | Use its exposed porous core and glaze boundary as the ceramic reference. Check the side handle separately from a rim hit. |
| Piggy bank (`piggy`) | Later | Preserve the coin spill. Compare the thickness of the pink glaze against the pale shell on large shards before borrowing the mug treatment. |

### Masonry, wood and minerals

| Catalogue entry | Priority | What to keep or change |
| --- | --- | --- |
| Clay brick (`brick`) | Next | Use as the dry counterpart to watermelon. Leave a dusty streak on a loaded wedge and check that a clean miss produces none. |
| Concrete block (`concrete`) | Later | Make the first crushed rim around a hollow core shed fine aggregate locally. Preserve the larger load-bearing webs until they fail. |
| Ceramic tile (`tile`) | Later | Inspect a wedge snap from the side. Keep the decorated face thin and show the unglazed body at the break, with chips concentrated near the tool. |
| Wooden crate (`crate`) | Later | Bring the strongest grain checks closer to the eventual board split. Keep the existing attached fibres and avoid loose splinter bodies. |
| Nesting dolls (`dolls`) | Later | Expose a narrow strip of bare wood at the painted lip that splits first. Keep each smaller doll legible as it emerges. |
| Geode (`geode`) | Keep | The purple interior already makes the first split distinct. Preserve crystal clusters on the exposed faces through a second break. |

### Assemblies and loose parts

| Catalogue entry | Priority | What to keep or change |
| --- | --- | --- |
| Mechanical keyboard (`keyboard`) | Next | **Smallest first experiment.** Match exposed switches to the depressed collision strip. See the [keyboard trial](#keyboard-trial). |
| Toy car (`toycar`) | Next | Keep the colored interior below the folded roof when the cabin bottoms out. Check seats and trim at full compression before adding body scratches. |
| Laptop (`laptop`) | Later | Inspect the interval between hinge motion and display failure. Keep the crack and power loss tied to the loaded panel. Check a deck-first punch separately. |
| Alarm clock (`alarmclock`) | Later | Let the exposed end of one spring relax when freed. Retain the single compressed coil under load unless an escaping end affects another part. |
| Poker chips (`chips`) | Keep | Sliding and tipping distinguish this stack. Check edge grip in a short offset stack before considering permanent damage. |
| Magnetic cube (`magnets`) | Keep | Preserve buckling and reattachment. Prioritize settling and replay stability over surface scuffs on individual balls. |
| Disco ball (`disco`) | Keep | Preserve the peeling bands. Check that the mirror face and backing remain distinguishable as tiles turn over. Avoid extra glass bodies. |

## How to decide whether a change ships

1. **Look at the tool and the aftermath.** Compare a shallow hit, a deep hit, a miss and a second hit at the original location. Watch at normal speed and step through release. Use the home view first, then inspect a close-up. Judge the material from the shape and residue left behind. A plate can hide the entire break.
2. **Check what survives.** A rubber mark should relax, a cardboard crease should stay and a deposit should move with the surface that owns it. Check replay seeking, save and restore, undo and redo. Clean should remove deposits while preserving structural damage. Listen for impact, failure and scraping sounds against the corresponding events.
3. **Protect the physics and the frame budget.** Follow the [object checks](adding-objects.md#performance-checks). Compare the affected object and a crowded scene at the same scale. Check simulation speed, p95 tick time, draw time and the slowest half-second. For changed physics, compare equivalent stages and review any [calibration](../scripts/calibrate.mjs) differences. For visual changes, compare identical ticks. Keep the existing object budgets in mind.

The [reference runs](object-performance.md) make a full fluid or fragment rewrite a poor first investment. One paint set already used 5.2 ms per median tick against the 6 ms target. Four sets ran at 26% speed. Four magnetic cubes and four disco balls produced 864 and 784 pieces respectively. Start with existing contacts, visible surfaces and bounded deposits.

## Review basis

Reviewed the [catalogue](../src/objects/workpieceDefinitions.ts), [recorded calibration](../tests/calibration.json), [known limitations](adding-objects.md#known-limitations) and implementation at `29b32bb`. The 33 entries count the chip stack and tube set once each and exclude the diagnostic block. The numbers above are game measurements, not real-world material constants.

`pnpm capture --all --as materials-29b32bb` produced 194 frames at catalogue size under the flat head. The ball, spring, Shiba and chips had no failure frame. Additional centred captures used the point on the carton and ball, the wedge on the keyboard and watermelon, and the cylinder on clay. They used the [capture camera](../scripts/capture.mjs), speed 0.6, force limit 2,500 N and bare bed. The ball reached the compression capture at tick 9,721 under the point because the script waits for failure or a steady gap. This is a capture timing issue for an elastic object. Use a fixed hold time for rebound comparisons.

These are staged views of single strokes. The offset, repeat-hit, audio, replay and persistence checks above are proposed acceptance tests. The performance figures come from the existing reference runs.
