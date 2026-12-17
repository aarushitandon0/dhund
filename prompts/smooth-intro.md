# Task: make Dhundh smooth, and redesign the opening screen

Read `prompts/frontend.md` first for the product, colours, fonts and rules. Everything there still applies. This task has two parts. Do Part 1 completely before Part 2. Do not change any other section's design or content.

## Part 1: fix the lag

The site lags when scrolling. Find the real causes before changing anything.

### 1. Measure first
Run `npm run build` and `npm run preview`. In headless Chrome, record a full scroll of `/` and a slider drag on `/app`. Write down the frame rate and the five most expensive things per frame. You will report these numbers before and after.

### 2. Fix the likely causes
Check each of these, and fix every one that applies. Check the installed versions' docs before using any option.

- **Fog and snow canvas.** Never generate noise every frame. Pre-render two or three fog textures once into offscreen canvases, then only move and fade them. Draw the canvas at half resolution and scale it up with CSS. Use one canvas and one `requestAnimationFrame` loop for all fog and snow. Cap snow at about 120 particles on desktop and 50 on mobile. Pause the loop when the canvas is off-screen (IntersectionObserver) or the tab is hidden.
- **Device pixel ratio.** Cap every canvas and map at 1.5.
- **Expensive CSS.** Animate only `transform` and `opacity`. Do not animate `filter: blur`, `box-shadow` or `backdrop-filter` on large elements. Use `will-change` only while something is animating.
- **One animation clock.** Drive Lenis from GSAP's ticker, and remove any second loop: `lenis.on('scroll', ScrollTrigger.update)`, `gsap.ticker.add((t) => lenis.raf(t * 1000))`, `gsap.ticker.lagSmoothing(0)`.
- **No React re-renders on scroll.** Never call `setState` per scroll or animation frame. Use refs, `gsap.quickSetter` or `gsap.quickTo`.
- **Maps.** Keep at most one live MapLibre map on the story page. For the pinned ride, compute the camera from scroll progress and apply it with `jumpTo` at most once per frame. Do not call `flyTo` repeatedly. Set `fadeDuration: 0` and cap `pixelRatio`. Replace the small live maps in "How it works" with static SVG drawings of the same routes. Destroy maps that leave the screen.
- **Loading.** Code-split `/app` so the story page does not load its map code. Lazy-load sections below the first screen. Preload the two font files.

### 3. Target
A steady 60 fps while scrolling on an ordinary laptop. The story must look the same as now, except for the opening screen.

## Part 2: redesign the opening screen

The opening card is too plain. Replace the first screen only (story section 1) with this. It ends by handing over to the pinned ride, which stays as it is.

### The idea
In fog, you can see only 50 metres. The opening makes the visitor feel that.

### Layout
- A full-screen night-to-dawn gradient: `--night` at the bottom fading into a deep blue, with a faint `--sky` glow near the top.
- Thick fog covers the whole screen, made from the pre-rendered textures in Part 1.
- **Giant type, centred:** "6:00 AM" set very large (about `clamp(5rem, 18vw, 16rem)`), in Geist, in `--ice`, partly hidden by the fog.
- Under it, a mono line: `VISIBILITY` followed by a counter.
- Under that, in smaller text: "Someone ordered milk for their morning chai."

### Entry animation (on load, about 1.6 s)
1. The fog fades in.
2. The characters of "6:00 AM" rise 40 px and fade in one after another, with a 0.04 s stagger and `expo.out`.
3. The visibility counter counts down from `1000 m` to `50 m`, and the fog thickens as it counts.
4. The sub-line fades in last.

### Headlight cursor
The pointer acts like a headlight. A soft circle about 220 px wide clears the fog around it, so the words show sharply wherever the visitor moves. Do this with a CSS mask using a radial gradient positioned by CSS variables. Update the variables with `gsap.quickTo` so the circle follows smoothly. On touch screens, a slow-drifting circle does this instead. Turn it off with reduced motion.

### Big scroll cue
At the bottom centre, place a large round scroll cue, about 120 px across:
- A circle of text, `SCROLL TO RIDE · SCROLL TO RIDE ·`, rotating slowly.
- A down arrow in the middle that moves gently down and back.
- Hovering speeds up the rotation.

It must be the first thing the eye finds after the headline.

### Leaving the opening (scroll-scrubbed)
As the visitor scrolls the first screen:
1. "6:00 AM" grows slightly and fades into the fog.
2. Two soft headlight beams sweep in from the bottom and push the fog aside.
3. The fog parts in the middle to reveal the dark map of the pinned ride, which takes over.

Use only `transform`, `opacity` and the mask for this, so it stays smooth.

### Keep
- The pill navigation
- The text "Someone ordered milk for their morning chai."
- Reduced motion: no counter animation, cursor or beams. Show the final state with simple fades.
- Mobile: the headline uses the clamp size, the scroll cue is 88 px, and nothing overflows at 390 px wide.

## Check
Run `npm run build` and fix every error and warning. In headless Chrome, check desktop, 390 px mobile and reduced motion. Scroll the whole story and use `/app`. Fix anything broken or ugly.

## Final report (only once everything is done)
- The frame rate and top costs before and after Part 1
- What you changed for performance, in one line each
- What to look at on the new opening
- Anything you could not do

Do not make any git commits. Never import or reference files in `ref/`.