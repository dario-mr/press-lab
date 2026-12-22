# Crushable object tracker

Follow the [object workflow](adding-objects.md). Update each status as work progresses from **Idea** to **Model ready**, **Crush tested**, and **Shipped**. Link the source and model as they become available.

| Object | Status | What happens under the press | Suggested model and physics work |
| --- | --- | --- | --- |
| Geode | Crush tested | A rough stone splits open to reveal amethyst crystals. Continued pressure breaks each half into sections and then smaller chunks. | [Blender source](../scripts/preview/geode.py) · [Geode model](../src/assets/models/geode.glb) · [Collision shapes](../src/assets/models/geode.json). Up to 32 pieces keep their attached crystals. Sections outside the load can stay intact. |
| Piggy bank | Crush tested | A pink ceramic shell breaks into 32 pieces and releases 12 gold coins. | [Blender source](../scripts/preview/piggy_bank.py) · [Bank model](../src/assets/models/piggy-bank.glb). The coins move independently after fracture. |
| Disco ball | Idea | Mirror tiles peel away and scatter as the core collapses. | Generate rows of beveled mirror tiles around a core. Release tiles in small clusters to limit the number of moving bodies. |
| Ice cube | Idea | Cracks spread through cloudy ice before it splinters into translucent chunks. | Model softened edges and trapped bubbles. Test the crack effect and overlapping shards under workshop lighting. |
| Rainbow clay | Idea | Colored layers squeeze sideways into a striped pancake that stays flat. | Build a layered block. Prototype permanent deformation and check that the stripes follow the surface. |
| Soap bar | Idea | The stamped logo flattens as the soap slowly bulges around the press head. | Bevel the bar and recess the lettering. Test whether the clay deformation also works for firmer soap. |
| Toothpaste tube | Idea | The tube folds flat and a ribbon of paste squirts out of the nozzle. | Model the crimped shell and rigid nozzle separately. Drive the length of the paste ribbon from compression. |
| Crayon bundle | Idea | A bundle of crayons snaps and crumbles into multicolored wax debris. | Repeat one wrapped crayon with different colors. Show bare wax at each break and keep the paper on the larger pieces. |
| Mechanical keyboard | Idea | Keycaps pop off in waves before the chassis folds. | Build a few reusable keycap shapes and a shared texture for legends. Keep keys detachable and model the switches exposed underneath. |
| Nested Russian dolls | Crush tested | Four painted linden shells split in succession to reveal a tiny solid fifth doll, which breaks into four pieces. | [Blender source](../scripts/preview/matryoshka.py) · [Doll model](../src/assets/models/dolls.glb) · [Collision shapes](../src/assets/models/dolls.json). Each newly revealed doll stays intact until the tool loads it directly. A narrow head can leave an off-center doll untouched. |
| Stack of poker chips | Crush tested | Eleven red $5 chips slide apart and shoot sideways under pressure. | [Blender source](../scripts/preview/poker_chips.py) · [Chip model](../src/assets/models/chip.glb). Each chip has an independent rigid body. |
| Cube of magnetic balls | Idea | Rows of polished balls slide, rearrange and separate under pressure. | Instance one sphere. Prototype breakable links between neighbors and test whether separated balls should reconnect. |
