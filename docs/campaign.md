# Press Lab campaign plan

Keep Sandbox unrestricted. Add a campaign where the player takes increasingly unreasonable assignments at a materials testing lab. The first release should answer two questions. Do players retry because they understand what went wrong? Do they come back to try a different solution after winning?

## First playable milestone

Start with seven fixed setups, six precision assignments followed by one chain reaction. Construction puzzles belong to the separate [Build mode](build-mode.md). Make retries immediate and free. Aim for 15 seconds to a few minutes per attempt.

The player reads the brief, inspects the scene, then operates the press. Show progress as it happens. After the press stops, let debris settle before awarding a win. On failure, identify the object and event that ended the attempt. Offer Retry and Watch replay. Retry restores the original setup.

## Implementation order

### 1. Evaluate objectives

[bindObjectives](../src/simulation/ChallengeAttempt.ts) returns a function that reads the current simulation state. Call it once to bind after each load, then pass the downstroke count to the returned function on live ticks. Its `satisfied` flag is provisional. The attempt controller in step 2 owns the final verdict. Run `pnpm exec vitest run tests/presets.test.ts` to check the six setups.

- [x] Bind each preset's targets and protected objects once after loading the initial scene. Distinguish the roof from its supports and the smallest bulb from its neighbors.
- [x] Report completed and required counts and the first violated protection rule. Protection takes precedence over completing the target on the same tick.
- [x] Exercise each rule against the real simulation at the start, during a successful stop and after pressing too far. Check partial progress and early clock damage separately.

| Assignment | Required event | Failure |
| --- | --- | --- |
| Save the Egg | Bridge brick fractures | Egg breaks |
| Safe Parking | Crate fractures | Toy car damaged |
| Last Bulb | Four larger bulbs pop | Smallest bulb pops |
| Mission Impossible | Bank releases coins | Either bulb pops |
| Defuse the Bomb | Clock glass shatters | Either bulb pops |
| Don't Wake the Dog | Roof tile fractures | Press touches Shiba |

### 2. Run the six precision assignments

[ChallengeAttempt](../src/simulation/ChallengeAttempt.ts) owns the verdict. `PressSimulation` starts, retries and exits an attempt, and keeps the sandbox scene, its undo history and its replay until the player exits. A win needs the ram stopped and the debris at rest, or three seconds stopped if something keeps rolling. A hairline crack is not a failure, because it can be too faint to see and may never spread. A failure shows at once and can't be undone, but the player keeps the press and the scene plays on until it settles, for up to three seconds. Opening a shared link leaves the challenge. Run `pnpm exec vitest run tests/challenges.test.ts` and `pnpm exec playwright test tests/challenges.browser.ts`.

The time between the last target and failure is shortest in Last Bulb and Defuse the Bomb, at about half a second. Consider this when calibrating difficulty.

- [x] Add a challenge entry point beside the existing preset action. Starting a challenge loads its original setup, including baked soft bodies, and creates a fresh attempt. Keep the player's sandbox recoverable.
- [x] Lock scene edits, undo, automatic cycles and equipment changes during these fixed setups. Check keyboard and touch paths as well as visible controls.
- [x] Sample objectives after each live physics tick. Latch failures immediately, including brief contact. Treat completed targets as provisional until the ram stops and debris settles. An early stop with incomplete targets lets the player continue.
- [x] Freeze the outcome on completion. Replay and seeking cannot change it. Retry reloads the assignment and discards all attempt state. Test an early stop, overshoot, delayed impact, replay, retry and exit.

### 3. Show the result

[ChallengePanel](../src/ui/ChallengePanel.tsx) names the protected object and says what ended the attempt. It doesn't say how to avoid it, because working that out is the challenge. The decisive event is the failure, or the last target to break in a win. Replay slows down around it. With reduced motion, replay opens paused on it instead. Challenges are played in catalogue order, and **Next** appears after a win.

- [x] Display the brief, target count and protected objects during play. Highlight the failed object and explain the cause in plain language. Keep humor secondary to useful feedback.
- [x] Offer one-action retry, replay and next level. Reuse slow motion around the decisive event. Allow skipping playback and respect reduced motion.
- [x] Browser-test the full loop on desktop, a narrow touch viewport and a phone held sideways, where the panel sits beside the scene so the target count stays visible while pressing.
- [x] Playtest whether players can explain a failure and retry without help.

### 4. Score and save

[ChallengeAttempt](../src/simulation/ChallengeAttempt.ts) awards each precision assignment one star for winning, one for a single downstroke and one for keeping the tool at or above the assignment’s minimum gap. Both bonuses require a win and can be earned independently. Raising the ram cannot undo an overshoot. [Saved scores](../src/ui/challengeScores.ts) keep the highest total from one attempt per assignment in this browser.

Winning runs on all six precision assignments reached 2,500 N even when the player stopped as soon as the target broke. A peak force limit would give every such run the same score. The simulation still measures peak thrust. For the precision bonus, the table compares the lowest tool height in a winning run released 12 ticks after the last target with the minimum allowed for the star.

| Assignment | Winning gap | Star threshold |
| --- | ---: | ---: |
| Save the Egg | 96 cm | 90 cm |
| Safe Parking | 109 cm | 100 cm |
| Last Bulb | 53 cm | 50 cm |
| Mission Impossible | 123 cm | 110 cm |
| Defuse the Bomb | 73 cm | 70 cm |
| Don't Wake the Dog | 99 cm | 94 cm |

- [x] Score the settled win and two independent bonuses. Measure actual thrust and count transitions into lowering, excluding replay.
- [x] Calibrate bonuses with winning runs. Save best stars locally by assignment ID. Test reload, weaker wins and unavailable storage.

### 5. Organize the campaign

The [level picker](../src/ui/CampaignPicker.tsx) lives in **Scenes → Campaign**. Start or continue with the first unfinished assignment, or replay a completed one to improve its stars. The picker and the challenge buttons in Presets share the same unlock rules. The preset cards themselves always open editable Sandbox setups.

- [x] Show objectives, earned stars and the next available assignment. A single star opens the next level. Keep previously earned scores playable and leave all Sandbox tools available.
- [x] Introduce one idea at a time in the six precision assignments. First Day teaches the controls with Save the Egg and Safe Parking. Handle with Care teaches timing with Last Bulb and Mission Impossible. Collateral Damage teaches protection with Defuse the Bomb and Don't Wake the Dog.

Chain Reaction introduces indirect effects. Playtest these seven assignments before expanding the chapters. Questionable Science can later combine timing, protection and indirect effects.

### 6. Test a chain reaction

- [x] Add Domino Effect as the seventh assignment. Use one downstroke to topple all six tiles and shatter both lava lamps. A second downstroke or direct wedge contact with an intact lamp ends the attempt. A short stroke that leaves the chain incomplete loses when the scene settles or three seconds after release, whichever comes first.
- [x] Show tile and lamp counts separately. Award a star for success and bonuses for releasing before the last tile tips and maintaining at least 60 cm of clearance. The single downstroke is mandatory here. In simulation, releasing at ticks 240, 280 and 320 earns three, two and one stars respectively.
- [x] Test delayed lamp breaks, direct contact, an incomplete stroke, retry, second strokes, replay and campaign completion. Run `pnpm exec vitest run tests/challenges.test.ts -t Domino` and `pnpm exec playwright test tests/challenges.browser.ts`.

### 7. Expand after playtesting

Use observed retries, confusing failures and voluntary replays to choose what comes next. Try destruction goals based on fragment distance or juice coverage, paint mixing, and predictions about fracture order. Add discoveries, ranks and achievements if they reward experimentation.

For repeat play, start with a daily assignment drawn from verified setups. Later, extend shared setups with objectives and a verified solution. Prototype Night Shift separately as an endless sequence of timed jobs with persistent debris and three mistakes allowed.
