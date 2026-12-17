# Task: make the ride clear, make it smooth, and improve two sections

Read `prompts/frontend.md` first. Its rules still apply. Do these four parts in order and finish each before the next. Do not change the opening screen or `/app`, except where Part 2 needs shared code.

## Part 1: make the pinned ride easy to understand

Right now a viewer cannot tell which line is Dhundh's route. Both routes are pale, amber dots cover roads that neither route uses, and the fog clearings form a confusing shape. A judge must understand it in two seconds.

### Lines
- **Fastest route:** thin (3 px), dashed, in `--mist` at 70% opacity. Its longest gap is drawn over it in `--gap`, solid and 5 px.
- **Dhundh's route:** thick (6 px), solid `--sky`, with a soft wider glow line under it. A small bright dot travels along it slowly in a loop.
- Draw Dhundh's route above the fastest route.

### Stops
- Show only mapped stops within 100 m of either route. Hide every other stop.
- Stops on Dhundh's route are full `--ember` dots with a glow. Stops near only the fastest route are smaller and dimmer.
- Fog clears in small circles (about 150 m) around the stops on Dhundh's route only.

### Labels on the map
- Put a label at the middle of each route: `FASTEST · 13.1 km · 19 min` in mist, and `DHUNDH · 16.4 km · 23 min` in sky. Take every number from `src/data/dhundh.ts`. Never type numbers into components.
- Keep the `LONGEST GAP` labels, one on each route's gap, coloured like its route.
- Keep the pickup and drop labels.

### Camera
- Frame both routes fully with padding, so neither runs off-screen.
- Pitch about 45°, not steeper.
- Dim the base map a little more, so the routes stand out.

### The text card (bottom left)
Fill the empty space. Each step gets a title, one short reason line, and the legend at the bottom. Use these steps:

1. **"A rider heads out into the fog."** Reason: "6 AM, Karol Bagh to Lajpat Nagar."
2. **"The fastest route."** Reason: "Maps pick the quickest way."
3. **"3.9 km with nowhere to stop."** Reason: "No mapped hospital, 24/7 fuel station or pharmacy along this stretch."
4. **"Dhundh's route."** Reason: "A few minutes longer, but never more than 500 m from a place to stop."
5. **"4 extra minutes. A much shorter gap."** Reason: "If the fog gets too thick, the rider always has somewhere to pull over."

Build every number in these lines from the data module. Keep the `SAMPLE DATA` tag on the card.

**Legend** (a small row at the bottom of the card): a dashed mist line "Fastest", a solid sky line "Dhundh", an amber dot "Place to stop", and a coral line "Longest gap".

## Part 2: make the whole page smooth

It still does not feel smooth. The last report showed most of the remaining cost is the ride map being moved on every scroll frame. Change the approach:

- **Stop scrubbing the map with scroll.** Use scroll only to decide which step (1–5) is active. When the step changes, run that step's animation once: `easeTo` over about 1.2 s with `easeOutCubic`, routes drawing in over about 1 s, and labels fading in. Between steps the map is still and renders nothing.
- If the visitor scrolls back, play the reverse transition the same way.
- Draw routes in by animating `line-gradient` with `lineMetrics: true`, or by revealing the line with a trimmed GeoJSON, whichever costs less. Never call `setData` every frame for more than one line.
- Turn off the page's own fog-and-snow canvas while the map section is on screen. The map's own fog is enough there.
- Set Lenis to `lerp: 0.1` and `smoothWheel: true`. Use `anticipatePin: 1` on pinned sections.
- Do not lazy-mount sections during scrolling. Mount them in `requestIdleCallback` soon after load, so no section appears in the middle of a scroll.
- Make sure no layout shifts happen while scrolling (fixed heights for lazy sections).
- Measure again as before, and also use headed Chrome with GPU if you can. Report p95 frame time and frames over 25 ms, before and after.

## Part 3: redesign "How it works"

Now it is three small cards with empty space around them. Make it one pinned section, with a single large panel that changes as you scroll.

- **Layout:** text on the left (about 35% of the width), and a large dark panel on the right (about 60%, about 70vh tall).
- **Left side:** the heading "Three layers. One job." stays at the top. Below it are three rows, `01 Gap-limited router`, `02 Minutes for metres` and `03 Blind-spot map`. The active row is bright with its two-line description and a one-line "why it matters", and the others are dimmed. A thin progress line runs beside the rows.
  - 01 why: "The rider is never far from somewhere to stop."
  - 02 why: "The company sees exactly what each extra minute buys."
  - 03 why: "It shows where one new rest point would help the most trips."
- **Right panel:** one panel that crossfades between the three layers as you scroll (0.6 s). Use the same SVG drawings as now, but larger, with bigger mono readouts.
  - Layer 1: the visitor can click the `1.5 km`, `800 m` and `500 m` pills, and the route redraws.
  - Layer 2: the visitor can drag the dot along the curve, and the readouts update.
  - Layer 3: the suggested rest point pulses, and a dashed ring shows the roads it brings within the limit.
- Use the same route colours and legend as the ride.
- On mobile, the section is not pinned: the three layers stack, each with its panel above its text.

## Part 4: redesign "Two screens"

Now the headline is very large, the phones are small, and the rider phone has a big empty area.

- **Headline:** "One route. Two screens." with one line under it: "When the route changes, the rider and the customer see it at the same moment."
- **Phones:** make them about 30% larger, side by side, slightly tilted towards each other (about 4°). Add a gentle parallax float on scroll.
- **Rider phone:** fill the top half with a small dark map snippet of Dhundh's route near the rider, with the rider's dot and the next stop glowing amber. Below it, keep "Next mapped stop 300 m", the stop's name and the progress bar.
- **Customer phone:** keep the big arrival time and the reason line, and add a small route preview.
- **Link them:** between the phones, place a small gap slider, "Never more than ___ m without a place to stop". Dragging it updates both phones together: the rider's next-stop distance and the customer's arrival time and extra minutes. Show a thin animated sky line pulsing from the slider to each phone when the value changes. All values come from the data module and are marked `EXAMPLE`.
- On mobile, stack the phones, with the slider between them.

## Check
Run `npm run build` and fix every error and warning. Check desktop, 390 px mobile and reduced motion. Scroll the whole story slowly and quickly, and scroll back up. Fix anything broken, jumpy or ugly.

## Final report (only once everything is done)
- Before and after: p95 frame time and frames over 25 ms
- What changed, in one line per part
- Anything you could not do

Do not make any git commits. Never import or reference files in `ref/`.