# Press Lab campaign plan

Keep Sandbox unrestricted. Add a campaign where the player takes increasingly unreasonable assignments at a materials testing lab. The first release should answer two questions. Do players retry because they understand what went wrong? Do they come back to try a different solution after winning?

## First playable milestone

The eleven fixed setups cover six precision assignments, one chain reaction and four experiments. Construction puzzles belong to [Build mode](build-mode.md). Timed endurance runs belong to [Night Shift](night-shift.md). Make retries immediate and free. Aim for 15 seconds to a few minutes per attempt.

The player reads the brief, inspects the scene, then operates the press. Show progress as it happens. After the press stops, let debris settle before awarding a win. On failure, identify the object and event that ended the attempt. Offer Retry and Replay. Retry restores the original setup.

## Implementation order

### 1. Evaluate objectives

[bindObjectives](../src/simulation/ChallengeAttempt.ts) returns a function that reads the current simulation state. Call it once to bind after each load, then pass the downstroke count and any prediction to the returned function on live ticks. Its `satisfied` flag is provisional. The attempt controller in step 2 owns the final verdict. Run `pnpm exec vitest run tests/presets.test.ts` to check the six setups.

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

The [level picker](../src/ui/CampaignPicker.tsx) lives in **Home → Campaign**. The page opens at the first unfinished assignment, marked **Up next**. Players can also replay a completed one to improve its stars. Assignments are grouped into five chapters. Sandbox presets remain editable regardless of campaign progress.

- [x] Show objectives, earned stars and the next available assignment. A single star opens the next level. Keep previously earned scores playable and leave all Sandbox tools available.
- [x] Introduce one idea at a time in the six precision assignments. First Day teaches the controls with Save the Egg and Safe Parking. Handle with Care teaches timing with Last Bulb and Mission Impossible. Collateral Damage teaches protection with Defuse the Bomb and Don't Wake the Dog.

Chain Reaction introduces indirect effects. Questionable Science asks the player to measure the aftermath of a crush and predict a fracture.

### 6. Test a chain reaction

- [x] Add Domino Effect as the seventh assignment. Use one downstroke to topple all six tiles and shatter both lava lamps. A second downstroke or direct wedge contact with an intact lamp ends the attempt. A short stroke that leaves the chain incomplete loses when the scene settles or three seconds after release, whichever comes first.
- [x] Show tile and lamp counts separately. Award a star for success and bonuses for releasing before the last tile tips and maintaining at least 60 cm of clearance. The single downstroke is mandatory here. In simulation, releasing at ticks 240, 280 and 320 earns three, two and one stars respectively.
- [x] Test delayed lamp breaks, direct contact, an incomplete stroke, retry, second strokes, replay and campaign completion. Run `pnpm exec vitest run tests/challenges.test.ts -t Domino` and `pnpm exec playwright test tests/challenges.browser.ts`.

### 7a. New objective mechanics

[Campaign measurements](../src/simulation/campaignMeasurements.ts) run on live physics ticks. The panel shows the best value reached during the attempt. The first tick that crosses the goal sets the replay marker. When the press stops after a measurable result, wait for the scene to settle or three seconds to pass before judging a shortfall. A player can resume pressing during this window.

- [x] Measure horizontal travel from each bottle’s original centre to the centre of mass of each of its glass shards. Exclude the ceramic platform.
- [x] Measure juice coverage from wet fruit contact prints on the bed. Count overlapping patches once on a 160 × 160 grid clipped to the steel. Exclude marks on the press head and cosmetic particle spray so graphics quality cannot change the result.
- [x] Measure green paint area on the bed. A visible square needs at least 25% blue and 25% yellow by depth, with less than 10% red. Ignore airborne paint and paint lifted onto the plate.
- [x] Require a prediction before enabling the press. Lock it on the first downstroke. Accept any layer that fractures on the first break tick. Show which layer broke first and clear the choice on retry.

### 7b. Questionable Science assignments

Each assignment awards one star for success, one for a single downstroke and one for the listed bonus. The final column gives a verified three-star release time in simulation ticks after pressing Lower.

| Assignment | Goal | Bonus | Release tick |
| --- | --- | --- | ---: |
| The Glass Castle | Send a glass shard 200 cm horizontally | Keep at least 40 cm clearance | 360 |
| Smoothie | Cover 30% of the bed with wet fruit prints | Keep at least 14 cm clearance | 465 |
| Color Bomb | Mix 200 cm² of green paint | Reach 400 cm² of green | 680 |
| The Weakest Link | Predict the first layer to fracture | Keep at least 115 cm clearance | 240 |

- [x] Unlock these four existing setups in order after Domino Effect. Keep all four freely editable in Sandbox.
- [x] Verify measurements, delayed success, shortfalls, prediction locking, replay, retry and the final unlock path. Run `pnpm exec vitest run tests/campaignMeasurements.test.ts tests/campaign.test.ts tests/challenges.test.ts` and `pnpm exec playwright test tests/challenges.browser.ts`.

### 7c. Achievements

Open **Home → Campaign** and select the trophy to open the [trophy case](../src/ui/TrophyCase.tsx). Each achievement is a medal: a ring with one arc per step around a lab object that gains its color as the steps fill. The card’s corner shows the step count, or a checkmark once earned. Earned medals come first, then the ones closest to completion. Press **Esc**, or click outside or on **×**, to close it. Stars alone control level access.

| Achievement | Requirement |
| --- | --- |
| First Day | Complete any assignment. |
| Steady Hand | Win five distinct assignments with one downstroke each. |
| Chain Reaction | Earn three stars in Domino Effect. |
| Lab Technician | Complete all eleven assignments. |
| Perfectionist | Earn all 33 stars. |
| Scientist | Complete all four Questionable Science assignments. |

[Achievement progress](../src/ui/achievements.ts) uses each assignment’s best stars plus its recorded single-downstroke wins. Three stars or a win in Domino Effect prove a single downstroke. Other two-star scores alone cannot identify which bonus was earned. A repeat win can count toward Steady Hand even if the star total stays the same. When the browser blocks storage, progress lasts for the session.

A win that completes an achievement shows a [toast](../src/ui/AchievementToast.tsx) with its medal for five seconds. Several from one win appear one after another. Hovering keeps the toast open. An achievement already earned never shows again unless the debug menu resets it.

On the dev server, the Campaign page also has a [debug menu](../src/ui/DebugMenu.tsx). It completes or resets one assignment or all of them, along with the achievements they count toward. **Reset** beside **Achievements** clears only the achievements. Stars and unlocked assignments stay, and winning an assignment again counts it again.

- [x] Display all six achievements and their progress. Test repeat wins, several achievements from one win, reloads, blocked storage and mobile access.
- [ ] Playtest whether achievements encourage players to try different solutions.
