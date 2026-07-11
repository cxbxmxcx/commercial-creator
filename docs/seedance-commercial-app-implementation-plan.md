# Seedance Commercial Studio — Implementation Plan v1

**Purpose:** Detailed build plan for the commercial-generation app. No code yet — this document specifies stack, schema, API surface, UI pages, agent contracts, and a milestone/task breakdown precise enough to hand to a developer (or Claude Code) and execute phase by phase.

**Companion docs:** `seedance-commercial-workflow-best-practices.md` (research), `seedance-commercial-app-design.md` (architecture).

---

## 1. Locked Decisions

| Decision | Value |
|---|---|
| Delivery | HTML/JavaScript frontend served by a **Python FastAPI** server |
| v1 aspect ratio | **16:9** (YouTube); 9:16 deferred behind a platform-profile flag |
| Video provider | fal.ai only, behind the adapter layer (Seedance 1.5 + 2.0; 2.5 stub) |
| Operator model | Single operator, local-first; multi-user/SaaS explicitly deferred |
| Build status | **Plan only** — implementation starts on approval of this document |

---

## 2. Tech Stack (proposed, zero build-chain)

The frontend is deliberately buildless: Jinja2 server-rendered pages with vanilla ES-module JavaScript, `fetch()` against a JSON API, and native `<video>` elements for playback. No bundler, no npm — FastAPI serves `/static` and `/media` directly, which keeps the whole app one `uvicorn` command. If interactivity outgrows vanilla JS, Alpine.js or htmx drop in via CDN without changing this plan.

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Python 3.12, uv for env/deps | |
| Server | FastAPI + uvicorn | Lifespan hook starts the in-process JobRunner |
| DB | SQLite via SQLModel | Append-only versioning; Postgres swap deferred |
| Templates | Jinja2 | One base layout + per-stage pages |
| JS | Vanilla ES modules | `api.js` (fetch wrapper), `poll.js`, per-page modules |
| CSS | Single custom stylesheet (or Tailwind via CDN) | No build step either way |
| Media | Local `data/` dir mounted at `/media` | Clips, keyframes, frames, renders |
| Video gen | `fal_client` (submit + poll v1; webhooks M4) | |
| Agents | Claude API | Model tiers per agent, §7 |
| Images | Flux on fal (pluggable) | Keyframes + product-angle fill |
| Audio | ElevenLabs (VO), pluggable music provider | |
| Assembly | ffmpeg (subprocess wrapper) | §10 command patterns |
| Overlays | Remotion (M5) | Captions, end cards, CTA frames |
| Tests | pytest; syrupy for prompt snapshots; respx for fal mocks | |

**Background work:** an in-process asyncio `JobRunner` started at app startup pulls `queued` rows from `generation_jobs`, runs them under a semaphore (concurrency 4–6), and writes state transitions back to SQLite. Single-operator scale needs no Celery/Redis; crash-safety comes from state living in the DB plus idempotency keys, so a restart resumes cleanly. Frontend job status is polling (`GET /api/projects/{id}/jobs` every 3s while any job is active); SSE is a listed enhancement, not a v1 requirement.

---

## 3. Repository Layout

```
adstudio/
  app/
    main.py              # FastAPI app, lifespan (DB init, JobRunner start)
    settings.py          # pydantic-settings; .env driven
    db.py                # engine, session, migrations (simple)
    models/              # SQLModel tables (one module per domain)
    api/                 # routers: projects, briefs, scripts, shots, refs,
                         #   keyframes, jobs, clips, assembly, audio,
                         #   variants, costs, media
    pages/               # Jinja2 page routes (server-rendered shells)
    agents/              # intake.py, director.py, breakdown.py, reference.py,
                         #   judge.py, continuation.py, ip_screen.py, base.py
    compiler/            # compile.py, renderers/{seedance_15,seedance_20}.py,
                         #   validators.py
    adapters/            # base.py, seedance_15.py, seedance_20.py, seedance_25.py
    orchestrator/        # runner.py, fal.py, budget.py, retry.py
    assembly/            # ffmpeg.py, edl.py, chain.py, audio_mix.py, animatic.py
    services/            # keyframes.py, estimates.py, uploads.py
  templates/             # base.html + one template per stage page
  static/                # css/, js/ (api.js, poll.js, per-page modules)
  data/                  # sqlite db + project media (gitignored)
  tests/                 # unit/, snapshots/, integration/, e2e/
  pyproject.toml
  .env.example
```

---

## 4. Database Schema (concrete)

All tables carry `id` (ULID), `created_at`, `updated_at`. Artifact tables are append-only on approval: editing an approved record creates `version + 1` and marks downstream rows `stale=true` rather than mutating history.

| Table | Columns (beyond id/timestamps) |
|---|---|
| `projects` | name, status (enum: intake…done), aspect_ratio='16:9', target_length_s, budget_cap_usd, notes |
| `briefs` | project_id, version, product_truth JSON, audience TEXT, value_prop TEXT, tone TEXT, cta TEXT, guardrails JSON, status, stale |
| `scripts` | project_id, brief_id, version, concept TEXT, target_length_s, status, stale |
| `beats` | script_id, idx, t_start_s, t_end_s, vo_line, on_screen_text, visual_desc, audio_note |
| `hook_variants` | script_id, angle (problem/curiosity/proof), opening_line, frame_one_visual, selected BOOL |
| `shots` | project_id, beat_id, number, size, angle, camera_move, subject, action, duration_s, purpose, continuity_notes, audio_note, group_id NULL, status (draft/approved/generated/accepted), stale |
| `shot_groups` | project_id, continuity (cut/continuous), max_hops INT |
| `ref_assets` | project_id, kind (product/character/style/motion/audio/brand), name, local_path, fal_url NULL, identity_tokens TEXT NULL, meta JSON |
| `style_recipes` | project_id, version, lighting, lens, environment, palette, grade_intent, prohibited JSON |
| `shot_ref_bindings` | shot_id, ref_id, role (style/subject/motion/audio/support) |
| `keyframes` | shot_id, version, image_path, prompt, seed, status |
| `generation_jobs` | shot_id, adapter, tier, endpoint, prompt_text, params JSON, seed, input_urls JSON, idempotency_key UNIQUE, fal_request_id, state (queued/submitted/in_progress/completed/failed/canceled), error, cost_usd, submitted_at, completed_at |
| `clips` | job_id, shot_id, video_path, duration_s, last_frame_path, qc JSON, judge_feedback TEXT, accepted BOOL, is_final BOOL |
| `assemblies` | project_id, name, edl JSON, audio_layers JSON, output_path, status |
| `variants` | assembly_id, hook_variant_id, cta_label, platform='youtube_16x9', output_path |
| `cost_ledger` | project_id, job_id NULL, category (video/image/llm/audio), model, seconds NULL, usd |
| `events` | project_id, entity, entity_id, action, payload JSON |

**EDL JSON shape** (stored on `assemblies.edl`): ordered list of `{clip_id, in_s, out_s, transition:"cut"}` — animatic durations flow straight into this, and chained groups arrive pre-trimmed from the chaining engine.

---

## 5. API Surface

JSON API under `/api/v1`; page routes at root. Gate approvals are explicit POSTs so the audit trail is unambiguous.

| Area | Routes |
|---|---|
| Projects | `GET/POST /projects` · `GET /projects/{id}` · `POST /projects/{id}/advance` (validates gate) · `GET /projects/{id}/costs` · `POST /projects/{id}/estimate` |
| Brief | `POST /projects/{id}/brief:generate` (Intake Agent; accepts text + uploaded images + optional URL) · `PUT /briefs/{id}` · `POST /briefs/{id}/approve` |
| Script | `POST /projects/{id}/script:concepts` (2–3 options) · `POST /projects/{id}/script:generate {concept}` · `PUT /beats/{id}` · `POST /scripts/{id}/hooks:generate` · `POST /scripts/{id}/approve` |
| Shots | `POST /scripts/{id}/shots:breakdown` · CRUD `/shots/{id}` · `PUT /shots/{id}/group` · `POST /projects/{id}/shotlist/approve` |
| Refs | `POST /projects/{id}/refs:upload` (multipart) · `POST /projects/{id}/refs:fill-angles` · `PUT /projects/{id}/style-recipe` · `POST /refs/{id}/fal-upload` |
| Keyframes | `POST /projects/{id}/keyframes:generate` (batch) · `POST /keyframes/{id}:regenerate` · `POST /keyframes/{id}/accept` |
| Animatic | `POST /projects/{id}/animatic:build` · `POST /projects/{id}/animatic/approve` |
| Generation | `POST /shots/{id}:generate {tier, seed_mode}` · `POST /projects/{id}:generate-batch {tier}` · `GET /projects/{id}/jobs` · `POST /jobs/{id}/cancel` · `POST /clips/{id}/accept` · `POST /shots/{id}:promote` (final tier, locked prompt+seed) |
| QC | `POST /clips/{id}:judge` · `POST /clips/{id}:regen-with-feedback` |
| Assembly | `POST /projects/{id}/assembly:build` · `PUT /assemblies/{id}/edl` · `GET /assemblies/{id}` |
| Audio | `POST /assemblies/{id}/audio {music_source, vo_source, duck: bool}` · `POST /projects/{id}/vo:generate` (ElevenLabs) |
| Variants | `POST /assemblies/{id}/variants:matrix {hook_ids[], ctas[]}` |
| Media | `GET /media/{path}` (static mount) |
| Pages | `/` dashboard · `/p/{id}` shell · `/p/{id}/{stage}` per-stage pages |

`compile-preview` deserves its own call-out: `GET /shots/{id}/compiled?adapter=&tier=` returns the exact prompt/params/files the compiler would send, powering the prompt-preview drawer and making the compiler inspectable before any dollar is spent.

---

## 6. Frontend Pages (buildless HTML/JS)

Every page is a Jinja2 shell under a shared layout with the **pipeline stepper** across the top (Intake → Brief → Script → Shots → Refs → Storyboard → Animatic → Generate → Assemble → Audio → Variants) plus a persistent budget meter (`spent / cap`). Stages ahead of the current gate render locked; per-page JS modules own their interactivity.

| Page | Shows | Key interactions / API calls |
|---|---|---|
| Dashboard `/` | Project cards, spend, status | New-project modal → `POST /projects` |
| Intake | Description textarea, drag-drop product images, optional URL | `brief:generate`; shows agent progress |
| Brief | Structured editable fields, guardrails list | `PUT`, **Approve (Gate 1)** |
| Script | Concept cards (pick 1), beat table with timeline bar (Σ beat durations vs target), hooks side panel | Inline beat edits; hook select; **Approve** |
| Shot list | Editable grid; per-row lint chips (one-action rule, duration 4–15s, Σ vs target); group column | Row CRUD; **Approve (Gate 2)** |
| References | Asset gallery by kind; style-recipe form (numeric temps enforced); identity-token editor | Upload; fill-angles; fal-upload status |
| Storyboard | Keyframe grid (image per shot), status badges | Per-frame regenerate; prompt-preview drawer (`/compiled`) |
| Animatic | `<video>` player of built animatic; per-beat duration nudgers | Rebuild; **Approve (Gate 3)** |
| **Generation console** | Shot cards: draft clip player, judge score badges (6 rubric chips), prompt drawer, cost-so-far | Generate (draft) · Regen: *same seed/new wording* vs *new seed* · Judge · Accept · **Promote to final**; batch bar with pre-flight estimate; 3s job polling |
| Assembly | Horizontal clip strip (EDL order), preview player | Reorder/trim → `PUT edl`; rebuild |
| Audio | Music source picker, VO upload or ElevenLabs generate, ducking toggle | Mix + preview |
| Variants | Hook × CTA grid (16:9 only in v1), render buttons per cell | `variants:matrix` |
| Costs | Ledger table + per-category totals | `GET costs` |

Generation console sketch (the page that matters most):

```
[Shot 03 · CU · push-in · 5s]  [▶ draft clip]   subj ✓ act ✓ cam ✗ prod ✓ art ✓ aud —
  feedback: "camera panned right instead of pushing in"
  [Regen: same seed] [Regen: new seed] [Accept] [Promote → 720p]   $0.97 spent
```

---

## 7. Agent Contracts

Every agent is one structured call: JSON in, JSON out, no conversation state. System prompts embed the relevant research rules directly (beat timing templates, one-action rule, prompt anatomy, reference priority stack) so behavior is spec'd, not vibed.

| Agent | Input → Output schema | Model tier | Hard rules baked into prompt |
|---|---|---|---|
| Intake | text + image refs + url_text → `Brief` | Vision, strong | Index-card brevity; extract don't invent; one value prop |
| Creative Director | Brief → `concepts[3]`; chosen concept → `Script{beats[]}` + `hooks[3]` | Strongest | Beat timing table for 30/60/120s; hook = exact opening line + frame-one visual |
| Breakdown | Script → `shots[]` (strict) + `suggestions[]` (separate field) | Strong | One verb + one camera move per shot; 4–15s; every shot cites its beat |
| Reference | Brief + product images → `StyleRecipe` + identity tokens + angle-fill image prompts | Vision, strong | Numeric color temps; prohibited-elements list |
| Compiler polish | Template output → smoothed prose | Fast | **May not add** subjects/actions/camera moves; diff stored |
| QC Judge | 3 sampled frames + shot spec + product ref → 6 scores + feedback string | Vision, mid | Rubric §8 of design doc; feedback must be actionable clause |
| Continuation Director | last_frame + next beat → continuation prompt | Vision, mid | Inherit lighting/subject state; one action |
| IP/Safety screen | prompt + ref names → flags[] | Fast | Recognizable IP, likeness, guardrail claims; warn not block |

LLM spend is tracked in `cost_ledger` (category `llm`) but is noise next to video — the estimator can treat it as a flat per-project overhead.

---

## 8. Adapter Capability Descriptors (config, not code)

```python
SEEDANCE_20 = Capabilities(
  versions={"standard": 0.3034, "fast": 0.2419},        # $/s @720p
  video_ref_multiplier=0.6,
  max_duration=15, durations=(4,15,"auto"),
  resolutions=("480p","720p"), aspect_ratios=("16:9","9:16","1:1"),
  audio=True, multi_shot=True,
  refs={"images":9,"videos":3,"audio":3,"total":12,
        "video_combined_s":15,"audio_combined_s":15},
  endpoints={"t2v":"bytedance/seedance-2.0/text-to-video",
             "i2v":"bytedance/seedance-2.0/image-to-video",
             "r2v":"bytedance/seedance-2.0/reference-to-video"},
  params={"end_image_url": True, "generate_audio": True, "seed": True})

SEEDANCE_15 = Capabilities(
  versions={"pro": 0.052},                               # ≈$/s @720p w/ audio
  max_duration=12, durations=(4,12),
  resolutions=("480p","720p"), aspect_ratios=("16:9","9:16","1:1"),
  audio=True, multi_shot=False, refs=None,
  endpoints={"t2v":"fal-ai/bytedance/seedance/v1.5/pro/text-to-video",
             "i2v":"fal-ai/bytedance/seedance/v1.5/pro/image-to-video"},
  params={"end_image_url": True, "camera_fixed": True, "seed": True})
```

`seedance_25.py` ships as a stub raising `NotImplemented` with a TODO checklist (fill descriptor, verify endpoints, add renderer quirks) — release-day work is that checklist. Compiler validators read only these descriptors: duration math, ref-count limits, and endpoint fallback (no `refs` → i2v with keyframe) are all capability-driven.

---

## 9. Orchestrator Rules

- **States:** queued → submitted → in_progress → completed | failed | canceled; transitions only via JobRunner; UI reads, never writes state.
- **Idempotency:** key = sha256(shot_id · prompt_text · seed · tier · adapter); UNIQUE constraint means resubmits and crash-resumes are no-ops.
- **Retry:** 429/5xx → exponential backoff + jitter, max 3; 4xx validation → fail fast with compiler-facing error; timeouts treated as 5xx.
- **Budget guard:** `estimate()` runs pre-batch and per-job (`duration × rate × tier`, ×0.6 for video-ref jobs); refuse past `budget_cap_usd`; soft flags at 50/80% surface in the budget meter.
- **Tiers:** `draft` = 480p (and/or fast/mini), `final` = 720p standard; `promote` re-runs with the accepted prompt + stored seed and marks the clip `is_final`.
- **Concurrency:** semaphore 4 default (fal comfort + local disk IO), configurable.

---

## 10. Assembly & Audio Specs (ffmpeg patterns)

| Operation | Pattern |
|---|---|
| Last frame (chaining) | `ffmpeg -sseof -3 -i clip.mp4 -update 1 -q:v 1 last.png` — always from the rendered clip |
| Duplicate-frame trim | Drop the boundary frame on one side; assert Σ(Nᵢ−1)+1 total frames |
| Concat | concat demuxer with `-c copy` (same-pipeline clips stream-copy); re-encode only the delivery render |
| Frame-rate guard | Probe every clip; assert 24fps (or normalize) before concat |
| Audio mix | Music bed full-length → VO track → per-clip native SFX stems; `sidechaincompress` ducks bed under VO/SFX |
| Animatic | keyframes at beat durations via concat of stills + scratch VO + temp music |
| Grade | Applied post-stitch only; v1 = single project LUT/eq pass to a chosen reference frame |

Chaining engine enforces `max_hops ≤ 3` per continuous group and hands assembly pre-trimmed segments; on Seedance 2.0 the group can alternatively route through r2v continuation (clip as `@Video1`) — chosen per group, defaulting to last-frame i2v for cost.

---

## 11. Milestones & Task Breakdown

Effort: S ≤ ½ day, M ≈ 1–2 days, L ≈ 3–5 days (solo, Claude Code-assisted). Each task is scoped to be independently buildable and testable; order within a milestone is the dependency order.

**M0 — Manual validation spike** *(no app code; throwaway notebooks/scripts)*
- T0.1 (S) Generate 3 test shots on 1.5 and 2.0 fast from hand-written prompts; confirm params, timing, costs
- T0.2 (S) Validate last-frame extraction → i2v chain → trimmed concat by hand on a 2-hop sequence
- T0.3 (S) One r2v run with product image + style ref; confirm `@` binding behavior and 0.6× pricing
- T0.4 (S) ffmpeg audio mix rehearsal: bed + fake VO + one native-SFX clip with ducking
- **Exit:** every risky mechanic proven before any architecture exists

**M1 — Skeleton & artifact graph**
- T1.1 (M) Project scaffold: FastAPI app, settings, SQLModel tables (§4), migrations, `/media` mount
- T1.2 (S) Base layout + stepper shell + dashboard page; project CRUD
- T1.3 (M) Versioning + staleness propagation + `events` audit writes
- T1.4 (S) Gate framework: `advance` validation per stage
- **Exit:** create a project, walk empty stages, approve gates; tests on versioning/staleness

**M2 — Planning stages (all-LLM, cheap)**
- T2.1 (M) Agent base (structured calls, retries, cost logging) + Intake Agent + Intake/Brief pages
- T2.2 (M) Creative Director (concepts → beats → hooks) + Script page with beat editor
- T2.3 (M) Breakdown Agent + Shot-list page with lint chips
- T2.4 (M) Reference Agent + refs upload/gallery + style-recipe form + fal upload service
- T2.5 (M) Keyframe service (Flux) + Storyboard page + per-frame regen
- T2.6 (S) Animatic builder + player page (Gate 3)
- **Exit:** brief → approved animatic for a real product, zero video dollars spent

**M3 — Generation core**
- T3.1 (L) Prompt Compiler: templates, per-adapter renderers, validators, polish pass, snapshot tests, `/compiled` preview endpoint
- T3.2 (M) Adapters 1.5 + 2.0 (descriptors above) + fal client wrapper
- T3.3 (M) JobRunner: queue, semaphore, retry, idempotency, cost ledger
- T3.4 (M) Generation console page: shot cards, draft players, polling, seed-mode regen buttons
- T3.5 (S) Budget guard + pre-flight estimate banner
- T3.6 (M) Assembly v1: EDL from animatic, concat, delivery render + Assembly page
- **Exit:** **first end-to-end 30s 16:9 spot**, human-judged, on draft tier + promoted finals

**M4 — Control loop**
- T4.1 (M) QC Judge (frame sampling + rubric + feedback) + score chips on console
- T4.2 (M) Regen-with-feedback path (corrective clause splice; auto-regen cap 2 → escalate)
- T4.3 (M) Chaining engine + Continuation Director + `continuous` group support in assembly
- T4.4 (S) Promote-to-final flow polish; accepted-clip locking
- T4.5 (S) fal webhooks endpoint replacing polling (keep polling as fallback)
- **Exit:** drafts auto-judge; human touches only escalations and gates

**M5 — Audio, variants, finish**
- T5.1 (M) Audio service: music provider interface, ElevenLabs VO, mix + ducking + Audio page
- T5.2 (M) Variant matrix (hooks × CTAs, 16:9) + rendering + page
- T5.3 (M) Remotion overlay layer: captions, end card, CTA frame; hook into variant render
- T5.4 (S) Costs page + per-stage rollups
- T5.5 (S) Grade pass v1 (reference-frame match)
- **Exit:** one body → hook/CTA variant set with branded end cards, mixed audio, under budget

**M6 — Self-improvement (stretch)**
- T6.1 (M) Prompt pattern library: accepted prompts + judge deltas mined into reusable fragments
- T6.2 (M) StyleRecipe learning: systematic judge failures propose recipe edits (human-approved)
- T6.3 (S) Regens-per-shot metric dashboard across projects
- **Exit:** measurable regen-rate decline across successive projects

---

## 12. Testing Strategy

- **Compiler snapshots** are the backbone: golden compiled outputs per (shot fixture × adapter × tier); template changes show as reviewable diffs. Validators get exhaustive unit tests (duration math, ref limits, endpoint fallback).
- **Integration:** respx-mocked fal for JobRunner lifecycle, retry, idempotency, budget refusal; ffmpeg ops tested against tiny fixture videos (frame counts asserted post-trim/concat).
- **Agent evals:** small fixture set per agent (3–5 inputs) with schema validation + rule checks (e.g., every shot has exactly one verb phrase); run on demand, not CI-blocking.
- **Golden path e2e:** one scripted run per milestone from M3 on, real fal, `budget_cap=$5`, draft tier, 3-shot mini-spot — the smoke test that the whole pipe still moves.

---

## 13. Config & Secrets

`.env`: `FAL_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `DATA_DIR`, `DEFAULT_ADAPTER=seedance_20`, `DEFAULT_DRAFT_TIER`, `DEFAULT_BUDGET_CAP_USD`, `JOB_CONCURRENCY=4`, `SAFETY_CHECKER=true`. All rates live in adapter descriptors (one file to touch when fal reprices); model IDs for agent tiers in `settings.py`, never hardcoded in agent modules.

---

## 14. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Seedance 2.5 ships mid-build with schema changes | Adapter stub + capability-driven compiler; release-day = descriptor PR |
| fal pricing/endpoint drift | Rates in descriptors; M0 revalidates; estimator warns on unknown endpoints |
| Judge false negatives burn regen budget | Auto-regen cap 2; thresholds configurable; human escalation is the backstop |
| Draft-tier prompt wins don't transfer to 720p | Promote uses identical prompt + seed; track draft→final acceptance rate as a metric |
| Chained continuity drifts anyway | max_hops 3; cut-based Strategy A remains the default; r2v continuation as fallback |
| Native audio fights the music bed | `generate_audio` per-shot flag decided at shot-list time (audio_note drives it) |
| IP/likeness exposure in refs or prompts | IP screen warns at compile; ref uploads tagged with ownership checkbox |
| Buildless JS gets unwieldy at the console page | Alpine.js via CDN as the pressure valve — no build chain either way |

---

## 15. Definition of Done (v1)

From a product description plus 2–3 product photos, the app produces — through approved brief, script, shot list, storyboard, and animatic — a 30-second 16:9 commercial assembled from Seedance clips with a continuous music bed, VO, branded end card, and at least two hook variants, at a tracked cost under the project cap, with every clip traceable to its shot, beat, and brief. That's the bar; M2–M5 exit criteria are the checkpoints along the way.
