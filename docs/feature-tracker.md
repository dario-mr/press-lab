# Press Lab tracker

## Features

Move features from **Idea** to **In progress**, **Tested** and **Shipped**.

| Feature | Status | Intended behavior |
| --- | --- | --- |
| [Campaign](campaign.md) | In progress | Eleven assignments cover precision, chain reactions, shard travel, juice coverage, paint mixing and fracture prediction. The picker shows saved stars, unlocks the next assignment after a win and tracks six achievements. |
| [Night Shift](night-shift.md) | Idea | Take timed jobs on a bench that retains debris. The third mistake ends the shift. |
| [Build mode](build-mode.md) | Idea | Design a solution with limited parts, run a repeatable automatic press cycle and adjust the saved layout. Start with Egg Insurance, The Great Escape and Unbreakable. |
| [Replay timeline and cinematic camera](../README.md#replay) | Shipped | Scrub through the last crush, step frame by frame and jump to first contact or fracture. Offer automatic slow motion just before a break, a camera that follows a fragment and an option to hide the controls. |
| [Photorealism](photorealism.md) | In progress | Contact shading, camera focus, workshop lighting and detailing, atmospheric depth, steel, progressive crushing, surface transfer, load-dependent motion and workshop audio are implemented. Hold advanced optics at the current baseline. Prioritize [material response](material-realism.md), starting with tool contact, lasting deformation and residue on shaped heads. |
| New press attachments | Idea | Try a perforated plate for extruding clay, a grid cutter for slicing soft objects and a spike array for multiple punctures. Other candidates include a rounded dome, a gear stamp, opposing wedges and a rotating head for twisting objects under load. |
| [Persistent mess](../README.md#persistent-mess) | Shipped | Extend juice and dust residue with wax and graphite streaks, wet patches, mixed paint and embedded fragments. Let material stick to the press head. Add a cleanup action that leaves the objects in place. |
| [Scene presets](scene-presets.md) | Shipped | Choose from 33 setups, filter by category or pick a surprise. [Restart preset](../README.md#scene-presets) restores the original setup. Personal saves retain damage and residue. Links share the edited starting setup without the crush. |

## Objects

Follow the [object workflow](adding-objects.md). Move objects from **Idea** to **Model ready**, **Crush tested** and **Shipped**. Link the source and model as they become available.

| Object | Status | Intended behavior |
| --- | --- | --- |
| [Alarm clock](../src/objects/alarmClock.ts) | Shipped | The glass face cracks, the casing buckles and the bells come loose. Gears and springs spill out as the case opens. |
| [Paint tubes](../src/objects/paintTubes.ts) | Shipped | Each tube folds around the tool and squeezes paint through its nozzle. Trails of different colors mix where they meet and remain on the bed after release. |
| Mechanical wristwatch | Idea | The articulated bracelet folds against the bed. The crystal shatters, the hands bend and the metal case opens, exposing tiny gears and a mainspring that unwinds as it comes free. |
| [Lava lamp](../src/objects/lavaLamp.ts) | Shipped | The glass vessel fractures under pressure or on a hard floor landing. Liquid spreads and pools on the bed and floor. Colored wax blobs flatten under the head while the metal base folds. |
| [Toy car](../src/objects/toyCar.ts) | Shipped | The suspension compresses first. The windows shatter as the roof caves in, then the wheels detach and the chassis folds under continued pressure. |
