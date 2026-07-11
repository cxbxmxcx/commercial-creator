# Seedance Commercial Production on fal.ai — Best Practices & Workflow Research

**Purpose:** Research foundation for an application that turns basic input descriptions, product images, or concepts into 30-second to 2-minute commercial videos using Seedance models on fal.ai. Covers the full pipeline: brief → script → storyboard → reference sheets → shot lists → generation → assembly → audio.

**Compiled:** July 6, 2026

---

## 1. Model Landscape (and a Version Reality Check)

As of July 2026, the Seedance lineup on fal is **1.0 Pro (+ Fast)**, **1.5 Pro**, and **2.0 (Standard, Fast, and Mini)**. There is no Seedance 2.5 yet — 2.0 shipped February 12, 2026 and landed on fal April 9, 2026. Practical implication for the app: build a **model adapter layer** so 2.5 (or any successor) slots in without pipeline changes; the capability deltas between versions below show exactly which parameters need abstracting.

| Capability | Seedance 1.0 Pro | Seedance 1.5 Pro | Seedance 2.0 |
|---|---|---|---|
| Duration per generation | ~5–10s | 4–12s | 4–15s (or `auto`) |
| Resolution | up to 1080p (no audio) | 480p / 720p | 480p / 720p (r2v exposes 1080p in examples — verify per endpoint schema) |
| Native audio | ❌ None | ✅ Dual-branch AV (SFX, ambient, music, lip-sync) | ✅ Unified AV, single pass |
| Multi-shot in one generation | ❌ | Limited | ✅ Labeled shots with native cuts/transitions |
| Reference inputs | 1 optional image | Start frame + optional end frame | Up to **9 images, 3 videos, 3 audio** (12 files max), tagged `@Image1`, `@Video1`, `@Audio1` |
| Video editing / extension | ❌ | ❌ | ✅ Provide a reference video, describe the change or continuation |
| Key params | — | `camera_fixed`, seed, safety checker | seed, `generate_audio`, `end_image_url` (i2v) |
| Endpoints | `fal-ai/bytedance/seedance/v1/pro/{t2v,i2v}` (+`/fast/`) | `fal-ai/bytedance/seedance/v1.5/pro/{t2v,i2v}` | `bytedance/seedance-2.0/{text,image,reference}-to-video` (+`/fast/`) |

**Pricing snapshot (fal, 720p):** Seedance 1.5 is token-priced at roughly **$0.26 per 5s clip with audio** (~$0.052/s; half that without audio). Seedance 2.0 standard runs **$0.3034/s** (t2v) and fast runs **$0.2419/s**, with audio included free; supplying video references to r2v applies a **0.6× multiplier** (~$0.181/s standard). 480p generates faster and cheaper on both — use it for drafts.

**The 15-second ceiling is the defining constraint.** No Seedance version generates past 15 seconds in one call, so every 30s–2min commercial is an assembly problem by design. Section 7 covers the strategies; the short version is that commercials are cut-based media, so this constraint hurts far less than it would for narrative film.

---

## 2. The Pipeline at a Glance

The consistent finding across production-focused sources: **the biggest failure mode in AI video is prompting before planning.** Teams that start with prompts burn credits on clips that look fine individually but fail as a sequence — continuity drifts, coverage gaps appear, the edit falls apart. The disciplined order, adapted for commercials:

```
1. Intake (description / product images / concept)
2. Creative brief
3. Script (timed beats: hook → body → CTA)
4. Scene breakdown → shot list
5. Reference sheets (product bible, style recipe, character refs)
6. Storyboard keyframes (image generation)
7. Animatic (timing test — cheap)
8. Shot generation (Seedance — expensive)
9. Assembly & edit (stitch, trim, transitions)
10. Audio pass (music bed, VO, SFX reconciliation)
11. Grade & normalize
12. Variants (hook/CTA swaps for testing)
```

Two structural principles worth encoding into the app. First, **story planning stays separate from image making** — the storyboard reflects the shot list, generated frames reflect the storyboard, and every generated asset traces back to a script beat. Second, insert **human approval gates** after the brief, the shot list, and the animatic — those are the cheap places to catch problems, and every stage after the animatic costs real generation dollars.

---

## 3. Stage 1 — Intake → Creative Brief

The brief is the contract between the user's vague input and everything downstream. The research consensus: **a brief that fits on an index card beats a brief that fills a page** — the constraint focuses the creative. Minimum viable brief fields:

- **Product truth:** what it is, the single core benefit, available proof (reviews, stats, demo-able behavior)
- **Audience:** who, and what pain they feel
- **Platform + format:** aspect ratio, target length, sound-on vs sound-off environment
- **One value proposition** — one clear specific claim, not three ("the fastest way to X" outperforms "the only tool that does X, Y, and Z")
- **Emotional tone:** urgent, confident, friendly, aspirational
- **CTA:** the one action, in operational language ("Create your first ad today" beats "Learn more")
- **Compliance guardrails:** prohibited claims, required disclosures — baked into the brief, not appended as legal review later

For product-based inputs, the extraction insight from e-commerce workflows: the user's product page or listing already contains the ad. The headline is the hook, the images are the demo, the reviews are the proof. If the app accepts a product URL or listing text, mine it rather than asking the user to invent messaging from scratch.

---

## 4. Stage 2 — Script with Timed Beats

Every high-performing short commercial follows some variant of **Hook → Problem → Demo/Body → Proof → CTA**. The hook earns attention, the body proves the promise, the CTA converts proof into one clear action. If the hook is strong but the body resets the story, retention drops; if the body lands but the CTA is vague, click-through drops.

**Beat timing templates by length** (each beat maps to 1–3 Seedance shots):

| Beat | 30s spot | 60s spot | 90–120s spot |
|---|---|---|---|
| Hook | 0–3s | 0–3s | 0–5s |
| Problem | 3–8s | 3–12s | 5–20s |
| Demo / body | 8–20s | 12–35s | 20–60s |
| Proof | 20–25s | 35–48s | 60–90s |
| CTA | 25–30s | 48–60s | 90–120s (end card) |

A field-tested 5-shot plan for ~30s marketing spots (from a creator who ran Seedance 2.0 multi-shot experiments extensively): Hook 3–5s (close-up or motion that stops thumbs), Problem 5–8s (show the pain without lecturing), Demo 8–15s (where multi-shot shines — close-ups, mids, over-the-shoulder), Proof 5–8s (quote graphic or data overlay), CTA 3–5s (clean final shot).

**Script format the app should emit:** timestamped beats, each with (a) voice-over line, (b) on-screen text, (c) visual description, (d) audio/SFX note. Keep sentences short; leave micro-pauses before the offer and the CTA. Pattern breaks every 2–3 seconds — new shot, zoom, overlay — keep the body feeling like momentum rather than exposition.

**Hooks deserve disproportionate effort.** The first 3 seconds drive 60–80% of conversion performance on paid social, and different hooks on identical bodies produce 3–5× variation in completion rates. Generate 3–5 hook variants per script (problem-led, curiosity, social-proof) with the exact opening line and the frame-one visual for each — this is the highest-leverage A/B variable and the app should treat hook variants as a first-class output.

**Platform deltas worth encoding:**

| Platform | Ratio | Length | Hook window | Notes |
|---|---|---|---|---|
| TikTok | 9:16 | 15–30s | ~1.5s | Text top-third, CTA at ~22–25s |
| Reels | 9:16 | 15–30s | ~2s | Bottom-third text safe zone, 0.5s loop-back buffer |
| Meta feed | 1:1 / 4:5 | 15–60s | ~3s | Slower pacing OK, CTA card as final frame |
| YouTube pre-roll | 16:9 | 6–30s | ~5s | Skip-proof moment by second 4, brand in first 2s |
| YouTube (organic) | 16:9 | 30–60s+ | ~5–8s | Viewers tolerate story arcs; sound on |

---

## 5. Stage 3 — Scene Breakdown → Shot List

The shot list is a **production blueprint, not a creative checklist** — it tells you what must be shown, in what order, and why each shot exists. It's also the natural data model for the app: every downstream artifact (storyboard frame, keyframe image, video clip, edit decision) should be a child of a shot-list row.

**Minimum shot-list fields:**

- Shot number / beat reference
- Shot size (wide, medium, close-up, insert) and angle (eye level, low, high, overhead)
- Camera movement (static, pan, tilt, push-in, pull-back, tracking, handheld, orbit)
- Subject + the **one** primary action
- Duration target (4–15s, matched to Seedance limits)
- Editorial purpose ("reveal reaction before product insert," "hide the transition")
- Audio note (SFX, dialogue, ambient)
- Continuity notes (wardrobe, prop state, lighting)
- Reference assets attached (which product/character/style refs apply)
- Status (draft / approved / generated / accepted)

**The one-action rule is the single most repeated Seedance tip.** Each shot gets one clear verb and one camera movement; everything else is context. A shot containing a character running, a camera pan, a lightning strike, and a mood shift forces the model to pick what to prioritize — and it will pick wrong.

Two useful modes to keep separate in the app (borrowed from AI-assisted breakdown practice): **strict mode** (production logic — tag what's on the page, protect continuity) and **creative mode** (suggest coverage alternatives, visual ideas). Both help, but blurring them lets style decisions override story needs. AI can do the first-pass breakdown and tagging; a human approves it before it drives generation.

---

## 6. Stage 4 — Reference Sheets (the Consistency System)

Continuity is the first thing to drift when workflows start from prompts: products mutate, characters' faces shift, lighting wanders, style drifts between shots. The fix is a reference system built **before** generation — effectively a "product bible" per project.

**What goes in the reference sheet:**

1. **Product refs:** 3–5 clean images — hero angle, detail/texture close-up, in-context/lifestyle, packaging. Generate missing angles with an image model (Flux, Nano Banana, etc.) from the user's uploaded photos, or shoot the gaps. Clean backgrounds and consistent lighting across the set.
2. **Character refs (if any):** one locked portrait per character, plus **identity tokens** — a short descriptor block (gender, age range, key facial features, wardrobe) that gets pasted verbatim into *every* prompt featuring that character.
3. **Style recipe:** lighting (e.g., "warm 3200K key, soft shadows, no rim light"), lens character, environment, color palette, grade intent. Lock it once, reuse across every prompt. Numeric color temperatures beat adjectives for shot-to-shot matching.
4. **Prohibited elements:** competitor packaging, off-brand colors, awkward framings (one DTC brief bans "hands holding product from below — reads as unconfident").
5. **Brand assets:** logo files, brand fonts for end cards, any existing campaign footage or VO.

**Seedance 2.0's reference-to-video is where this pays off.** With a 12-file budget (9 images / 3 videos / 3 audio), a sensible priority stack from community testing:

- **Priority 1 — visual style** (2–3 images): aesthetic, grade, lighting direction
- **Priority 2 — subject/product/character** (1–3 images): consistency across shots
- **Priority 3 — motion/camera reference** (1 video): if specific camera work matters
- **Priority 4 — audio foundation** (1 file): VO or music if rhythm/mood is essential
- **Priority 5 — supporting details** (remaining slots)

Reference-video constraints: each ~480–720p, combined duration ≤15s, ≤50MB total. Audio refs: MP3/WAV, ≤15MB each, combined ≤15s, and audio requires at least one image or video alongside it.

**The commercial remix pattern** — arguably the strongest ad-specific technique found: reference a well-made commercial's *style* and swap in your product. Example prompt shape: *"Create a luxury watch commercial referencing the advertising style and structure of @Video1. Use the same camera techniques: smooth dolly movements, dramatic lighting reveals, close-up detail focus, elegant pacing. Replace the perfume bottle with the watch from @Image1. Environment minimalist and modern like @Image2. Use the orchestral music from @Audio1."* You inherit professional pacing, transitions, and grade while keeping your subject. (Only remix footage you have rights to use as a reference.)

---

## 7. Stage 5 — Storyboard Keyframes & Animatic

Storyboards come **after** the shot list, not before — the shot list tells the storyboard what to draw and what must stay consistent. For an AI pipeline, storyboard frames double as **first-frame inputs** for image-to-video, which makes this stage load-bearing rather than decorative.

**Keyframe workflow:** generate one image per shot with an image model, feeding the style recipe + product/character refs into every image prompt so the frames already carry the consistency system. Regenerate the frames that miss intent (expect ~25% regen on a first pass, per practitioner reports) — image iterations cost pennies while video iterations cost dollars, so exhaust disagreements here. Three things must be true across the board: character/product consistency, world consistency (lighting and palette hold from frame 1 to frame N), and shot grammar (the model treated "medium shot, low angle" as a camera decision, not vibe words).

**Animatic:** drop the approved frames on a timeline at their target durations, lay a scratch VO and temp music under them, and watch it. This is where you discover the demo beat needs 4 more seconds and the proof beat is redundant, before spending anything on video. Cut, reorder, and re-time until the total locks at your target length — the animatic *is* the edit plan, and Seedance shot durations get set from it.

---

## 8. Stage 6 — Generating Shots with Seedance

### Endpoint selection

| Situation | Endpoint | Why |
|---|---|---|
| Mood/atmosphere shot, no strict product fidelity | text-to-video | Cheapest path, no asset prep |
| Shot must start on an approved keyframe | image-to-video | Storyboard frame = first frame; strongest composition control |
| A→B transformation (before/after, reveal, morph) | image-to-video + `end_image_url` | Locks both endpoints; great for product reveals |
| Product/character must match refs; style/audio locked | reference-to-video (2.0) | `@Image` / `@Video` / `@Audio` tags; brand consistency |
| Continuing or editing an existing clip | reference-to-video (2.0) with the clip as `@Video1` | Extension/edit in natural language |

### Prompt anatomy (the reliable structure)

Seedance wants **cinematic direction, not image-generation keywords**. Forget quality boosters and comma-separated tags — the model responds to narrative structure. Order matters:

1. **Subject and action first** (what happens, what moves, how)
2. **Camera movement second** (use real cinematographer vocabulary — dolly zoom, rack focus, tracking shot, handheld, POV, aerial, orbit, crane — the model treats these as literal instructions)
3. **Sound cues third** ("the sound of liquid hitting porcelain," "a metallic click" — explicit cues anchor the audio generation)
4. **Shot transitions last** (multi-shot only)

Length: 2–4 sentences for single shots, 4–8 for multi-shot sequences. Static scene descriptions ("cinematic shot of a mountain, 4K, beautiful lighting") give the model nothing to do — describe what moves, how it moves, and what the camera does while it happens.

### Multi-shot generation (2.0)

Label shots explicitly — `Shot 1:`, `Shot 2:` — because unlabeled long prompts produce one continuous take instead of an edited sequence. Set duration to 10–15s or `auto` so the model has room; **if the prompt describes four shots and duration is 5s, the model compresses or skips shots**. One action + one camera move per labeled shot.

A production-proven multi-shot ad prompt (ByteDance demo): *"15s commercial. Shot 1: extreme close-up of condensation dripping down a glass bottle, the sound of ice clinking. Shot 2: the bottle rises from a bed of crushed ice, camera tilting up slowly, bright backlight creating a halo effect. Shot 3: a hand grabs the bottle against a sunset rooftop backdrop, the city humming below."*

**Timeline prompting** works as an alternative to shot labels for continuous action: *"0–3s: street run. 3–6s: enters building, starts stairs. 6–10s: ascending. 10–13s: emerges on roof, runs to edge. 13–15s: crane to overhead."*

**One-take prompts** for continuous camera moves: describe the full camera path explicitly ("camera pushes through a doorway into the dining room, continues past a window to reveal the garden. No cuts. Smooth steadicam feel") and don't overload the scene.

### Parameters and iteration economics

- **Draft at 480p, finalize at 720p.** Iterate prompts at the cheap tier (or on 2.0 Fast / Mini), promote winning prompts to standard 720p.
- **Seeds:** set a fixed seed to hold composition roughly steady while iterating wording; ByteDance notes same-seed results still vary slightly.
- **`camera_fixed` (1.5):** lock the camera for product-on-surface stability shots.
- **`auto` duration (2.0)** is a solid default; multi-shot prompts run longer on auto.
- **Expect ~30–45s generation time** per 5s 720p clip, plus cold-start latency after idle — design async UX with progress states, never block.

---

## 9. Stage 7 — From 15-Second Clips to a 30s–2min Commercial

This is the core architectural question for the app. Four strategies, in order of preference for commercials:

### Strategy A — Design for cuts (default)

Commercials are cut-based media; a 30s spot is naturally 5–8 discrete shots, and a 2-minute brand film is 15–25. **Plan the edit at the shot-list stage so every clip boundary lands on an intentional cut**, then hard-cut in assembly. Consistency across cuts comes from the reference system (same refs, same style recipe, same identity tokens in every prompt), not from frame continuity. This is the cheapest, most controllable path and matches how real ads are made.

### Strategy B — Last-frame chaining (for continuous takes)

When a beat needs to *feel* like one continuous shot longer than 15s: extract the final frame of clip N and use it as the first frame of clip N+1 (image-to-video). Hard-won mechanics from people who've automated this:

- **Extract the last frame from the rendered video, never reuse your original input image** — models lightly modify the input frame (compression, latent drift), so the rendered frame is the true anchor. `ffmpeg -sseof -3 -i clip.mp4 -update 1 -q:v 1 last.png`
- **Trim the duplicate frame before concatenating** — clip N's last frame equals clip N+1's first frame, so naive concat stutters. Drop one of the pair; sanity-check total frames = (N1−1)+(N2−1).
- **Concat losslessly with matching codecs** — clips generated back-to-back from the same service almost always stream-copy cleanly (`-c copy`); re-encode only the final delivery file.
- **Quality degrades with chain length** — each hop compounds drift. Keep chains to 2–3 hops (~30–45s continuous max), and expect motion artifacts creeping in past ~30s.
- **Color grade after stitching, not before**, so the whole sequence gets treated uniformly — the most commonly skipped step, and the difference between "one take" and "stitched."

### Strategy C — Reference-video extension (2.0)

Feed the existing clip as `@Video1` and prompt the continuation ("continue the same walk cycle on the city street, steady camera") or the connection ("Use @Video1, @Video2, @Video3 as sequence references. Connect them into one continuous 15-second video. Maintain consistent lighting, color grade, camera energy, and character appearance. Generate smooth transitions."). This inherits motion trajectory, not just the last frame, so joins read cleaner than raw chaining — at the cost of another paid generation (with the 0.6× video-input discount). Also usable as an *editing* pass: "Replace the red car in @Video1 with a vintage blue motorcycle. Keep the original camera angle, lighting, background, and motion path."

### Strategy D — AI Director loop (automation pattern)

For fully automated long-form: after each clip, a multimodal LLM inspects the last frame (plus the script beat) and writes the next segment's prompt, then the pipeline generates, extracts, and repeats — with ffmpeg stitching at the end. This is the pattern to build the app's "auto-continue" feature around: generate → extract last frame → VLM writes next prompt from frame + script context → generate → stitch. Keep a human review gate on the assembled sequence.

**Rule of thumb:** hook, demo, and CTA beats = Strategy A discrete shots; a hero product orbit or walking one-take inside the demo = Strategy B/C for that beat only.

---

## 10. Stage 8 — Audio Strategy

Native audio is Seedance 1.5/2.0's headline feature — SFX, ambient, music, and lip-synced dialogue generated in the same pass, inherently synced, at no extra cost. But per-clip generation creates a commercial-specific problem: **music generated inside clip 3 will not match music generated inside clip 4**, so a stitched spot with per-clip music sounds broken at every cut.

The workflow that resolves it, consistently recommended by practitioners:

1. **Audio-first timeline.** Lay the final VO and/or full-length music bed down first, then trim shots to the beat. Cutting visuals to audio reads professional; cutting audio to visuals reads stitched.
2. **One continuous music bed for the whole spot**, generated by a dedicated music model (or licensed), laid under the assembled cut. Prompt Seedance clips for *SFX and ambient only* on beats where music would fight the bed — or disable `generate_audio` on those clips.
3. **Keep native SFX where they're the point** (the click, the pour, the fizz — product foley is Seedance 2.0's strongest audio suit) and duck the music bed under them.
4. **Voice-over:** for 2.0, feed recorded VO as `@Audio1` in reference-to-video so timing syncs to the recording; or run VO as a post layer over the assembled cut (safest for revisions). Native lip-synced dialogue works but audio quality is strongest on SFX/ambient — **test lip-sync against your bar before committing a dialogue-heavy pipeline to it**, and note lip-sync reliability drops when extending dialogue past 15s.
5. **Seedance 1.0 outputs have no audio** — pair with a video-to-audio foley model (e.g., Foley Control, Mirelo SFX on fal) plus the music bed.
6. Leave natural pauses; AI clips can feel "too perfect," and breathing room before the offer and CTA helps.

---

## 11. Stage 9 — Edit, Grade, and Variants

**Normalize color before anything else:** pick one stable mid-shot as the reference frame and grade every clip to match it — this single step removes most of the "stitched-together" feel. Match frame rates across all clips (24fps is the common choice for marketing spots) and export each generated shot at the highest available bit depth before grading.

**Fix in the cheapest layer.** Lighting mismatch → try a match-grade first; regenerate with explicit temperature/shadow descriptors ("warm 3200K, soft shadow, no rim light") only if grading won't hold. Identity drift → re-generate with stricter identity tokens plus one stable frame as an added reference; if that fails, keep the best consistent segment and regenerate the *others* to match it, rather than chasing the drifted shot. Timing problems → nudge frames, micro-cuts, speed ramps before regenerating.

**Variants are the product, not an afterthought.** Keep the body and CTA constant and swap 3–5 hooks first (clean isolation of the highest-leverage variable); then test CTA variants (one conversion CTA, one lower-friction CTA) per platform. Structure the app's data model as a **variant tree** — Hook A × Platform TikTok × CTA Primary = one render — rather than one-off videos, and pull a hero cut (60–90s), a short cut (15–20s), and a still frame from the same generated asset set. Over-editing AI footage in post tends to break cohesion; keep post minimal beyond grade, text overlays, and end cards.

**On-screen text and end cards:** don't ask Seedance to render legible brand text — burn in captions, price callouts, and the end-card CTA in post with brand fonts. Prompt the final shot explicitly as a CTA frame: "Final 3 seconds: product centered in frame, brand color palette, space in upper third for text overlay."

---

## 12. Prompting Cookbook

### Do

- One subject, one action, one camera move per shot
- Cinematographer vocabulary for camera; numeric color temps for lighting
- Explicit sound cues whenever audio matters
- `Shot 1:` / `Shot 2:` labels for multi-shot; timeline timestamps for continuous action
- Match duration to content — 10–15s (or auto) for multi-shot, 4–5s for single product beats
- Assign **every** uploaded reference with `@` syntax and say what each one controls
- Reuse the style recipe and identity tokens verbatim across all prompts in a project
- Fixed seed while iterating wording; new seeds when hunting composition

### Don't

- Keyword soup, "4K," "masterpiece," quality boosters — the model ignores or misreads them
- Static scene descriptions with no motion or camera intent
- Four shots crammed into a 5-second duration
- A full story arc in one 4-second clip — one strong visual beat per short clip
- Unassigned references (uploading files without `@` tags in the prompt)
- Per-clip generated music on a multi-clip spot
- Legible text/logos from the video model (post is for that)

### Commercial prompt templates

**Product hero (i2v from keyframe):**
> `@Image1` [or start frame] shows the product on a marble surface. Slow dolly in with dramatic side lighting, dust particles floating in the air. Soft ambient hum, a subtle whoosh as the camera pushes in.

**Problem beat (t2v):**
> A woman in her 30s stares at a cluttered kitchen counter of half-used bottles, exhales, pushes them aside. Handheld medium shot, slight push-in, morning window light. Ambient kitchen sounds, a frustrated sigh.

**Multi-shot demo (t2v/r2v, 12–15s):**
> Shot 1: close-up of hands snapping the `@Image1` device onto the mount with a firm click. Shot 2: medium shot, the display lights up, camera slowly orbits left, soft UI chime. Shot 3: wide shot of the finished setup in a bright living room, camera pulls back, warm ambient music rising.

**Style remix (r2v):**
> Create a commercial for the product in `@Image1` referencing the advertising style of `@Video1`: same camera techniques, lighting reveals, pacing, and color grading. Environment styled like `@Image2`. `@Audio1` plays as the soundtrack.

**Continuation (r2v):**
> Continue `@Video1`: the runner reaches the rooftop edge and stops, city skyline beyond. Camera cranes up to overhead. Wind and distant traffic, music swells.

### Failure modes → fixes

| Symptom | Fix |
|---|---|
| Face/product drifts across shots | Stricter identity tokens + one stable frame as extra reference; rebuild sequence from best consistent segment |
| Lighting/exposure mismatch between shots | Match-grade to a reference frame; regenerate with numeric temp + shadow descriptors |
| Shots compressed or skipped in multi-shot | Duration too short for shot count — raise duration or cut a shot |
| One continuous take when you wanted cuts | Missing `Shot N:` labels |
| Chaotic motion, wrong emphasis | Too many actions in one shot — reduce to one verb, one camera move |
| Visible seam at clip joins | Duplicate frame not trimmed; grade applied pre-stitch; codec mismatch — re-export both clips through the same path |
| Lip-sync drifts on extended dialogue | Keep dialogue clips ≤15s; realign with a lip-sync tool in post if needed |

---

## 13. Implications for the App

- **Pipeline stages as first-class artifacts with approval gates.** Brief, script, shot list, reference sheet, storyboard, animatic, clips, cut — each reviewable and editable, each traceable to its parent. The gap between "pile of prompts" and "commercial" is exactly this structure.
- **Model adapter layer.** Abstract duration caps, resolution options, reference-input limits, audio capability, and endpoint names per model version so 2.x/successors are config, not code.
- **Async everything.** fal's queue + webhooks over blocking calls; retry with exponential backoff on rate limits; never retry validation errors; surface progress per shot. Budget for cold starts.
- **Two-tier generation:** 480p / Fast / Mini for drafts, standard 720p for finals — with an explicit "promote to final" action per shot.
- **Cost estimator + budget alerts** before every batch: per-second pricing makes cost fully predictable at shot-list time, so show the number *before* generating.
- **Asset service:** reference images/videos/audio need hosted URLs for the API; store extracted last-frames, seeds, and full prompt text with every clip for reproducibility.
- **Variant tree data model:** hooks × platforms × CTAs as branches off a shared body, not independent projects.
- **Safety checker on by default; licensing surfaced in-product.** ByteDance's commercial-use terms for Seedance output remain murky (fal's terms govern fal-generated output), and the model drew a Disney cease-and-desist for trained-character output — the app should warn on prompts invoking recognizable IP, celebrity likenesses, or reference videos the user doesn't own.

---

## 14. Cost Planning (rough, July 2026 fal pricing)

Assume a 30s spot = ~40s of generated footage (shots + handles), and a realistic 3× generation ratio (drafts + regens) = ~120s generated total:

| Model / tier | Per second | ~30s spot (3× ratio) | Notes |
|---|---|---|---|
| Seedance 1.5 Pro, 720p + audio | ~$0.052 | **~$6** | Cheapest audio-native path; 12s cap |
| Seedance 2.0 Fast, 720p | $0.2419 | **~$29** | Audio included; multi-shot |
| Seedance 2.0 Standard, 720p | $0.3034 | **~$36** | Highest quality tier |
| 2.0 r2v with video refs | ×0.6 | — | Extensions/edits are discounted |

Draft at 480p / on Mini and the ratio's cost drops substantially; a 2-minute spot scales roughly linearly. Compare against $15k–80k traditional production for the same 30 seconds — iteration is the whole game, so the app should make regenerating one shot feel free-ish and regenerating everything feel deliberate.

---

## 15. Sources

- fal — How to Use Seedance 2.0 Like a Pro (prompt structure, multi-shot, settings, pricing): https://fal.ai/learn/tools/how-to-use-seedance-2-0
- fal — Seedance 2.0 model pages (t2v / i2v / r2v schemas): https://fal.ai/models/bytedance/seedance-2.0/text-to-video · /reference-to-video
- fal — Seedance 2.0 overview & industry use cases: https://fal.ai/seedance-2.0
- fal — Seedance 1.5 User Guide (params, token pricing, deployment checklist): https://fal.ai/learn/devs/seedance-1-5-user-guide
- fal — Seedance 2.0 vs Kling 3.0 (pricing strategy, model routing): https://fal.ai/learn/tools/seedance-2-0-vs-kling-3-0
- Ciaro — Script Breakdown for AI Video (pipeline order, shot-list discipline, continuity): https://ciaro.pro/blog/script-breakdown-for-ai-video-shot-list
- CrePal — Multi-Shot Marketing Videos with Seedance 2.0 (5-shot ad plan, identity tokens, drift fixes, audio-first): https://crepal.ai/blog/aivideo/blog-seedance-2-0-multi-shot-marketing-video/
- Luma Learning Center — Advanced Seedance 2.0 Workflows (editing, extension, connecting clips, one-takes, mistakes): https://lumalabs.ai/learning-center/articles/advanced-seedance-2.0-workflows
- Morphic — Seedance 2.0 Complete Guide (reference priority stack, timeline prompting, ad remix): https://morphic.com/resources/how-to/seedance-2-guide
- PixVerse — Seedance 2.0 Review (community findings, licensing caveats, limits): https://pixverse.ai/en/blog/seedance-2-0-review-prompts-and-use-cases
- Sovran — Hook-Body-CTA framework + timing benchmarks: https://sovran.ai/blog/hook-body-cta-video-ad-structure
- Cliprise — AI Video Ads Complete Guide (platform specs, CTA framing, cost comparison): https://www.cliprise.app/learn/workflows/marketing/ai-video-ads-complete-guide
- Influencers-Time — DTC Creator Briefs for AI Video Pipelines (brief architecture, variant trees, platform blocks): https://www.influencers-time.com/dtc-creator-briefs-for-ai-video-ad-pipelines/
- Creatify — Product URLs into video ads (extraction workflow): https://creatify.ai/blog/product-ads-how-to-turn-product-urls-into-high-converting-video-ads
- Count Bayesie — AI Director for continuous video (chaining automation pattern): https://www.countbayesie.com/blog/2026/2/14/automating-tiktok-video-generation-with-open-models
- ffmpeg.party — Seamless AI video splicing (frame trim, codec matching): https://ffmpeg.party/guides/ai-video-loop/
- LTX — How to Extend AI Videos (last-frame conditioning tradeoffs): https://ltx.io/blog/how-to-extend-ai-videos
- Petronella — Seedance 2.0 for Business Video (release timeline, model comparison, 15s cap): https://petronellatech.com/blog/seedance-2-0-ai-video-generation/
- Gen AI Last — AI commercial production without a crew (style recipes, prompt chain): https://www.genailast.com/blogs/ai-commercial-production-create-professional-video-ads-without-a-crew-1.php
