# Roadmap

Remove an entry once it ships.

## Build Mode

A standalone mode. Design a solution with limited parts, then a repeatable press cycle tests it.

- The puzzle sets the goal, protected objects, parts, head, fixture, speed, force and travel. Show them all before the player starts.
- Reuse the Sandbox editing tools. Protected objects stay locked while editing and move freely during the test. No resizing unless the puzzle allows it.
- Placing or duplicating a part uses one unit, and deleting returns it. Undo and redo change the layout and the inventory together.
- After a test the player can run it again, adjust the layout from before the test, or start over.

| First puzzles | Goal |
| --- | --- |
| Egg Insurance | Build a shelter that keeps an egg intact. |
| The Great Escape | Redirect a ball off the bed. |
| Unbreakable | Hold a given load for five seconds in a row. |

Publish a puzzle only once it has two distinct winning designs and fails without a solution.

## Night Shift

A standalone endurance mode. Complete as many timed jobs as possible on a bench that keeps its debris. The third mistake ends the shift.

- Judge a job once the press stops and the debris settles, even if the deadline passes meanwhile. A job costs one mistake at most.
- Skip jobs that don't fit on the dirty bench without charging a mistake.
- Open questions: does cleaning cost time or come in limited numbers, and how much debris can a phone handle?

Progress in each mode stays separate. Neither mode needs Campaign stars, and leaving one restores the Sandbox session.

## Objects and press heads

- **Mechanical wristwatch**: the bracelet folds, the crystal shatters, the hands bend and the case opens on tiny gears and a mainspring that unwinds.
- **Press heads**: a perforated plate that extrudes clay, a grid cutter, a spike array, a dome, a gear stamp, opposing wedges or a head that twists under load.

## Materials

Work on one object at a time. The crush should show where the tool went, how the material failed and what stays after release.

- **Keyboard**: push the exposed switches down where the tool hit. Best first step.
- **Ball and Shiba**: a change in sheen on compressed rubber that fades as it springs back.
- **Egg**: let the white flow around large shell pieces and fixtures.
- **Apple**: a bruise under the skin when a stroke stops before the split.
- **Toothpaste**: let the ribbon rest on fixtures and large objects.
- **Toy car**: keep the red interior below the flattened roof.
- **Sound**: fix cases where a break, its sound and the visible damage disagree.

Lighting stays as it is unless a visible problem shows up in motion, such as shimmer or missing contact. Keep lens blur, motion blur, supersampling and larger particle budgets for a possible offline capture mode.

## Slow scenes

Measured on an M2 Pro at High quality. Mostly limited by physics.

- Four sets of paint tubes run at about a quarter of full speed.
- House of Cards and Bottle Pyramid drop to 30–40% at their slowest, with 500 to 700 shards under the plate.
- Groups of half-size balls, magnets or disco balls exceed the tick budget.
