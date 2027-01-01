# Build mode

Build is a planned standalone game mode. The player designs a solution with a limited set of parts, then a repeatable press cycle tests it. Build has its own puzzle picker and progress. Opening it requires no [Campaign](campaign.md) stars, and completing a design never changes Campaign unlocks. Sandbox stays unrestricted.

## Play loop

1. **Choose a puzzle.** Show the goal, the protected objects, the parts available and the press cycle before the player starts. Keep the current Sandbox scene, undo history and replay available on exit.
2. **Build.** Use the Sandbox placement, rotation, snapping and undo tools. Lock protected objects at their starting poses during editing. Let physics move them during the test. The puzzle sets the press head, fixture, speed, force and travel.
3. **Run test.** Capture the complete layout, remaining inventory and edit history before the first stroke. Disable editing and manual press controls. Run the same cycle from the saved layout on every repeat.
4. **Inspect.** Show objective progress and identify the event that caused failure. Let debris settle before confirming success. Watch replay and seeking leave the verdict and editable layout unchanged.

| Action | What happens |
| --- | --- |
| Run again | Repeat the automatic test from the saved layout. |
| Adjust setup | Restore the pre-test layout, inventory and undo history for editing. |
| Start over | Reset the puzzle to its original setup and full inventory. |
| Exit Build | Restore the player's Sandbox session. |

## Inventory

Placing or duplicating a part consumes one unit. Deleting it returns that unit. Cancelled or invalid placements cost nothing. Reject group operations that exceed the supply. Undo and redo must change the layout and inventory together. Disable resizing unless the puzzle explicitly allows it and defines the inventory cost. Apply these rules to keyboard, pointer and touch actions.

## Prototype puzzles

| Puzzle | Goal | Calibration |
| --- | --- | --- |
| Egg Insurance | Build a shelter that keeps an egg intact. | Check that an unprotected egg breaks under the test cycle. |
| The Great Escape | Redirect a ball off the bed. | Define the exit boundary and verify the starting ball stays on the bed unaided. |
| Unbreakable | Sustain a specified load for five continuous seconds. | Measure actual thrust and reset the hold timer if the load falls below the threshold. |

Verify each inventory, cycle, load and duration in simulation. Demonstrate two distinct winning designs per puzzle before publishing. Test an unsuccessful design, repeatability, editing after a test and restoration of the original Sandbox session.

## Scoring proposal

Award one star for success. Try independent bonuses for using fewer parts and meeting a puzzle-specific engineering goal. Calibrate these against the verified solutions and save Build scores separately.
