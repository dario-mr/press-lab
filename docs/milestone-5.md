# Milestone 5 – Interactive placement

- Open the press fully to edit workpieces. Click one in the viewport or select it from the experiment list. The highlighted workpiece offers **Edit placement**, **Duplicate**, and **Delete** next to the viewport.
- Choose a catalogue workpiece under **Build experiment** and click **Place…** or drag that button onto the viewport. The preview starts on the press bed or on a workpiece beneath the drop.
- Use **Move** or **Rotate** and drag the gizmo handles. The axis fields also accept exact positions in metres and rotations in degrees. **Set down** aligns the preview with the bed, floor or top of the stack beneath it. **Reset rotation** restores the definition’s default orientation.
- A red preview blocks **Apply** until the workpiece fits. **Cancel** or Escape discards the preview. The orbit camera remains available between gizmo drags.

The solver stays paused during placement. The preview owns its own geometry and leaves the existing workpiece in Rapier until Apply. Placement checks transformed bounds against neighbouring workpieces and the available space beneath the platen. The bounds are conservative, so some closely spaced angled arrangements may require extra clearance.

Applying a move preserves the existing rubber or can deformation. Duplicating creates a fresh workpiece of the same type and copies the selected pose’s orientation when available. Brick debris remains selectable and deletable as a group. Duplicating debris creates a fresh intact brick.

Regression tests cover frozen physics, cancellation, rejected placements, stacking, brick rotation, immediate ball skin synchronisation and can strain retention. Browser checks cover direct viewport selection, duplicate and delete, a catalogue drop, dragging a gizmo axis and resuming camera orbit after cancelling a drag.
