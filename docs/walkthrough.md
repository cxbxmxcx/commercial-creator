# I Built an AI Agency That Makes Finished TV Commercials for ~$15 — Here's the Full Walkthrough

![The empty director's chair — five commercials, no crew](walkthrough-img/00_hero.jpg)

*One product description in. One finished commercial out — script, storyboard, video, voice-over, score, titles, even the YouTube thumbnails. This is a complete tour of Commercial Creator, the open-source pipeline behind the AI-generated spots on my channel, from installation to final render.*

---

A few weeks ago I set out to answer a simple question: how much of a real commercial production pipeline can you hand to AI agents — not just the video generation, but the *jobs*? The creative brief. The script. The shot list arguments. The quality control pass where someone says "shot 4 is mush, reshoot it."

The answer turned out to be: nearly all of it. What's left for the human is exactly what should be left: taste, approvals, and money.

The result is [Commercial Creator](https://github.com/cxbxmxcx/commercial-creator) — an open-source pipeline where Claude agents plan and critique, Seedance 2.0 generates the footage, ElevenLabs voices and scores it, and a vision-model judge rejects weak shots and orders reshoots. You can see finished examples on [my channel](https://www.youtube.com/@bearded-ai-guy): a [coffee commercial](https://youtu.be/zSaz230ygl4), a [drone commercial with a self-correcting QC pass](https://youtu.be/ddMKuNCeo-Y), a [60-second Netflix-style trailer](https://youtu.be/irapcuaeudw), an [animated action-comedy trailer](https://youtu.be/neDwwKh56Pw), and a [macro beauty spot](https://youtu.be/s1I4wbIcFQk). Each cost between $14 and $27 in API spend.

This article walks the whole thing end to end, panel by panel, using a real project: **THE NIGHT INTERN**, a 30-second parody trailer about an unpaid intern guarding an emergency phone with prestige-thriller gravity. (The phone call he finally gets is a pad thai order. He transcribes it like launch codes.)

## The idea in one paragraph

The pipeline is a chain of specialist agents with **human gates** at the moments that matter. An intake strategist turns your product description into a creative brief. A creative director pitches three concepts and scripts the winner. An adversarial "shot room" — a cinematographer critic, an editor critic, and an audience critic — attacks the shot list before a director revises it. Storyboard keyframes get generated per shot, a voice-timed animatic locks the edit *before* any video money moves, Seedance 2.0 generates the clips, a vision judge scores every one and stages corrective regenerations, and the whole thing assembles into a final cut with a cast voice, a generated score, and rendered titles. Three things always require a human click: the brief, the shot list, the animatic — and **video generation never spends a dollar without an explicit approval**.

## Installation

You need Python 3.12, ffmpeg on your PATH, and (only for the final title overlays) Node 18+. Clone and install:

```bash
git clone https://github.com/cxbxmxcx/commercial-creator
cd commercial-creator
python -m venv .venv
.venv/Scripts/activate        # Windows — source .venv/bin/activate elsewhere
pip install -r requirements.txt
```

## Secrets

Copy the template and add three keys:

```bash
cp .env.example .env
```

```ini
FAL_KEY=...                  # fal.ai — Seedance video + storyboard images
ANTHROPIC_API_KEY=...        # the planning/judging agents
ELEVENLABS_API_KEY=...       # voice-over + music (optional but worth it)
```

That's the entire configuration. One caveat from hard experience: if the folder lives on a synced drive (Google Drive, OneDrive), set `REMOTION_BUILD_DIR` to a local path — `npm install` and synced filesystems do not get along.

## Launch

```bash
uvicorn commercial_server:app --port 8700
```

Open `http://127.0.0.1:8700` and you land on the dashboard. The health banner tells you immediately if ffmpeg or a key is missing — no silent failures three stages later.

![The dashboard: project list, health checks, and the new-project form](walkthrough-img/01_dashboard.jpg)

Every project shows its stage and spend. Notice the budget figures — each project carries a hard cap, and the job queue refuses work that would blow through it.

## Stage 1: Intake — describe the product, pick the vibe

Type what you're selling, who it's for, and the one benefit. Two settings here matter more than they look:

**Presentation** controls how much text furniture the final cut carries — `informational` gives you labeled lower thirds and a call-to-action button, `cinematic` gives you a clean film-title treatment, and `auto` lets the brief agent recommend one from the brand.

![The intake panel: product description and the presentation setting](walkthrough-img/02_intake.jpg)

## Stage 2: The brief — the first human gate

The intake agent produces an index-card brief: product truth, audience, ONE value proposition, tone, CTA, and compliance guardrails. It's deliberately short — everything downstream inherits from it, so you review and approve it before anything else runs.

![The creative brief: one value prop, tone, guardrails — approve to proceed](walkthrough-img/03_brief.jpg)

This is also where the voice gets cast. An agent reads the brief's tone and picks from your ElevenLabs voices — for the parody it chose a calm British professional, reasoning that "the joke only lands if the VO sounds like it genuinely belongs on a prestige thriller trailer." The agents are frequently funnier than I am.

## Stage 3: Script — three concepts, one winner

The creative director pitches three genuinely different concepts (not three rewordings). Pick one, and it writes a timed beat script — hook, problem, demo, proof, CTA — with the voice-over paced at real reading speed, plus three alternate opening hooks for A/B testing later.

![Concepts, timed beats, and hook variants](walkthrough-img/04_script.jpg)

The pacing discipline here is load-bearing: every beat's VO is written to fit its time window, because in a later stage the edit gets locked to the *measured* voice takes.

## Stage 4: The shot room — agents arguing, on the record

This is my favorite panel. The breakdown agent drafts a shot list — one subject, one action, one camera move per shot — and then three critics attack it in parallel: a **cinematographer** (framing variety, generation-safety), an **editor** (rhythm, whether the sequence actually cuts), and an **audience member** who knows no camera vocabulary and only asks *who do I love, where did I laugh, does the ending land in my chest?* The director then revises against all three and publishes a changelog.

![The shot list with lint chips, coverage suggestions, and the shot room's argument](walkthrough-img/05_shots.jpg)

On this project the room made 19 revisions before a single dollar was spent. Deterministic lint chips run alongside — quick-cut warnings, one-action-rule violations, beats with no coverage. Approving the shot list is the second human gate.

## Stage 5: References & style — lock the look

The reference agent writes a *style recipe* — lighting with actual color temperatures, lens language, environment, palette, grade intent — that gets pasted verbatim into every image and video prompt from here on. This is the consistency mechanism: one recipe, everywhere. You can also upload real product photos (they ride along as identity references) and set the **visual mode**: photoreal or stylized.

![Theme, visual mode, and the locked style recipe](walkthrough-img/06_refs.jpg)

That visual-mode toggle encodes an expensive lesson: the video provider's safety layer rejects *photoreal human faces* in reference images (an eye macro counts as a face), while stylized animated characters sail through. The planner routes around this automatically.

## Stage 6: Storyboard — every shot as a still, for pennies

One keyframe per shot, generated in parallel, each locked to the style recipe. Failures show as placeholder cards with the actual error and a retry button — and every prompt is editable, either directly or by typing plain-English feedback that an agent turns into a rewritten prompt.

![The storyboard: one styled keyframe per shot](walkthrough-img/07_storyboard.jpg)

At roughly five cents a frame, this is the cheapest place in the whole pipeline to fix problems. A bad composition here costs a nickel to reroll; the same problem discovered after video generation costs a dollar fifty.

## Stage 7: The animatic — lock the edit before spending video money

This stage is the pipeline's quiet superpower. It generates the real voice takes first, *measures* them, stretches beats to fit, and builds a slideshow cut of the keyframes against the actual audio. Then it derives the **shot plan**: which shots become which Seedance calls, what gets trimmed, and — crucially — which runs of quick cuts collapse into a single *storyboard-composed* generation (a numbered grid of keyframes steering one multi-shot video call, validated afterward by scene detection).

![The animatic and the generation plan: edit seconds vs. generation seconds](walkthrough-img/08_animatic.jpg)

The plan table shows you generation-seconds versus edit-seconds before you commit. Approving the animatic is the third and final creative gate.

## Stage 8: Generation — the money gate

Now, and only now, video. The console stages one Seedance job per plan row and shows the total estimate — **nothing generates until you click Approve**. That yellow banner is the entire cost-control philosophy in one UI element.

![The generation console: staged jobs, the approval banner, judge scores, and fix prompts](walkthrough-img/09_generate.jpg)

When clips land, the **judge** — a vision model scoring six dimensions per clip — reviews each one. Failures get a one-clause corrective fix ("hold the slow creep-in instead of racking to the phone insert") spliced into a staged regeneration, which again waits for your approval. On this project the judge also caught the model inventing garbled text on an incident form and prescribed the exact fix. Recurring failures get distilled into *lessons* that ride every future prompt in the project — the pipeline literally learns your product's quirks.

## Stage 9: Audio — cast voice, generated score, automatic ducking

The rough cut keeps each clip's native sound effects. On top: the ElevenLabs v3 voice takes (with emotional audio tags per beat — `[excited]` hooks, `[warm]` CTAs) and a generated music bed from a one-line direction, sidechain-ducked under the voice automatically.

![The audio panel: voice casting with previews, music direction, the final mix](walkthrough-img/10_audio.jpg)

The 🎙 voice picker lists every voice on your account with previews, and the ✨ cast-for-brand button lets the agent choose. Changing the voice regenerates all takes on the next animatic rebuild — the cache knows.

## Stage 10: Final cut & variants

Titles and end cards render through Remotion in your theme's palette — a proper film-title treatment in cinematic mode, kicker'd lower thirds and a CTA button in informational mode. Because the hook beat exists as alternate lines, you can render hook variants for pennies: a VO re-mix and an overlay re-render, no new video generation.

![The final cut and hook/CTA variants](walkthrough-img/11_variants.jpg)

## Stage 11: Publish — thumbnails and copy, from the same machine

The last panel closes the loop: it samples frames from the finished cut, a vision agent picks the most thumbnail-worthy and writes short captions — each variant a *different* promise, not three rewordings — and a compositor builds YouTube-ready thumbnails in the project's palette, plus a suggested title and description.

![The publish page: thumbnail variants and YouTube copy](walkthrough-img/12_done.jpg)

## Driving it from Claude Code instead

Everything above also works without the browser. The repo ships an MCP connector that exposes the pipeline as typed tools:

```bash
claude mcp add commercial-creator -- python /path/to/mcp_server.py
```

Then, in Claude Code: *"create a 30-second commercial for my product"* — and the agent walks the same stages, honors the same gates, and **still cannot spend video money in one step**: staging a batch returns the dollar estimate, and generation requires a separate explicit approval call. The gates survive the automation, which I'd argue is the most important design decision in the project.

## Watch the finished examples

Everything in this article produced real, watchable output. All five demo spots are on my channel — every brand fictional, every frame synthetic:

- 🎬 **[PocketBrew — A Fully AI-Generated Coffee Commercial](https://youtu.be/zSaz230ygl4)** (45s) — the pipeline's first complete spot: themed lower thirds, end card, ducked music bed.
- 🛸 **[ScoutFly — AI Invents (and Advertises) a FOMO Drone](https://youtu.be/ddMKuNCeo-Y)** (31s) — watch for the blueprint aesthetic; the QC judge caught its own garbled-text shots on this one and reshot them.
- ⌚ **[TIMEPIECE — A 60-Second Netflix-Style Trailer](https://youtu.be/irapcuaeudw)** — a prestige drama for a show that doesn't exist; tick-synced cuts and a custom orchestral score.
- ☁️ **[SKYSILVER — Steampunk Treasure Island in the Clouds](https://youtu.be/neDwwKh56Pw)** (31s) — two of its montages are single multi-shot generations from numbered storyboard grids.
- ✨ **[Wear Your Sparkles — Can AI Shoot a Beauty Commercial?](https://youtu.be/s1I4wbIcFQk)** (33s) — macro glitter and skin, the hardest photoreal test in the set.

## What it costs

Real numbers from the five published examples, all draft tier:

| Spot | Length | Total cost |
|---|---|---|
| PocketBrew (coffee) | 45s | ~$17 |
| ScoutFly (drone) | 31s | ~$15 |
| TIMEPIECE (trailer) | 60s | ~$27 |
| SKYSILVER (animated trailer) | 31s | ~$14 |
| Wear Your Sparkles (beauty) | 33s | ~$17 |

Video generation dominates; the dozen LLM agent calls, all the storyboard images, the voice, and the music together cost about a dollar. The storyboard-composed generations are the big lever — SKYSILVER's whole 31 seconds took just five video calls.

## What I learned building it

The research notes in the repo's `docs/` folder cover the hard-won details, but three lessons stand out:

**Lock the edit before generating.** The audio-first animatic means every video call has a known purpose and duration. No generating footage you'll throw away.

**Make the QC adversarial and the spend explicit.** A judge that can *reject and reshoot* transforms output quality — but it stages its fixes for approval rather than auto-spending. Trust the loop, gate the money.

**Feed the agents taste, not rules.** After a weak output, I was tempted to encode a pile of quality lints. The better move was a "taste dossier" — principles distilled from the *best* outputs, injected as inspiration the agents may deliberately break. Constraints make agents safe; taste makes them good.

The code, the research docs, and everything in this walkthrough: **[github.com/cxbxmxcx/commercial-creator](https://github.com/cxbxmxcx/commercial-creator)** (MIT). The finished examples are on [The Bearded AI Guy](https://www.youtube.com/@bearded-ai-guy). Every brand in the demos is fictional; every frame, voice, and note is synthetic.
