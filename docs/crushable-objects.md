# Crushable object tracker

Follow the [object workflow](adding-objects.md). Update each status as work progresses from **Idea** to **Model ready**, **Crush tested**, and **Shipped**. Link the source asset and sound credits as they become available.

| Object | Status | What happens under the press | Suggested model and physics work |
| --- | --- | --- | --- |
| Geode | Idea | A rough stone splits open to reveal sparkling purple crystals. | Use a rock scan or textured shell. Build the cavity and crystal clusters to fit the fracture pieces, keeping crystals attached to each half. |
| Piggy bank | Idea | A glazed ceramic pig shatters and coins scatter across the bed. | Source or sculpt the exterior. Give the shell real thickness, a matte ceramic interior and a coin slot. Test that coins stay inside until it breaks. |
| Disco ball | Idea | Mirror tiles peel away and scatter as the core collapses. | Generate rows of beveled mirror tiles around a core. Release tiles in small clusters to limit the number of moving bodies. |
| Ice cube | Idea | Cracks spread through cloudy ice before it splinters into translucent chunks. | Model softened edges and trapped bubbles. Test the crack effect and overlapping shards under workshop lighting. |
| Rainbow clay | Idea | Colored layers squeeze sideways into a striped pancake that stays flat. | Build a layered block. Prototype permanent deformation and check that the stripes follow the surface. |
| Soap bar | Idea | The stamped logo flattens as the soap slowly bulges around the press head. | Bevel the bar and recess the lettering. Test whether the clay deformation also works for firmer soap. |
| Toothpaste tube | Idea | The tube folds flat and a ribbon of paste squirts out of the nozzle. | Model the crimped shell and rigid nozzle separately. Drive the length of the paste ribbon from compression. |
| Crayon bundle | Idea | A bundle of crayons snaps and crumbles into multicolored wax debris. | Repeat one wrapped crayon with different colors. Show bare wax at each break and keep the paper on the larger pieces. |
| Mechanical keyboard | Idea | Keycaps pop off in waves before the chassis folds. | Build a few reusable keycap shapes and a shared texture for legends. Keep keys detachable and model the switches exposed underneath. |
| Nested Russian dolls | Idea | Each painted wooden shell breaks away to reveal a smaller doll. | Revolve one hollow profile at several sizes. Vary the painted faces, leave clearance between shells and test sequential breaks. |
| Stack of poker chips | Crush tested | Eleven red $5 chips slide apart and shoot sideways under pressure. | [Blender source](../scripts/preview/poker_chips.py) · [Chip model](../src/assets/models/chip.glb) · [CC0 recordings](audio-sources.md#poker-chips). Each chip has an independent rigid body. |
| Cube of magnetic balls | Idea | Rows of polished balls slide, rearrange and separate under pressure. | Instance one sphere. Prototype breakable links between neighbors and test whether separated balls should reconnect. |

Next, try the piggy bank to test a more complex silhouette, a hollow shell and loose contents.
