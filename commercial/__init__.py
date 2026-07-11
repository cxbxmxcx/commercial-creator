"""Commercial Creator — turns product descriptions/images into 30s-2min
commercials via Seedance 1.5/2.0 on fal.

Plan: commercial-creator-build-plan.md (reconciled v2) over
seedance-commercial-app-implementation-plan.md (API/schema spec) and
seedance-commercial-workflow-best-practices.md (research playbook).
M0 spike findings: commercial_spike/FINDINGS.md.

Lives inside Video-Blog-Tools ON PURPOSE (same venv/.env, imports the hardened
base tools: image_generator's guarded fal calls, remotion_bridge, the SPA+SSE
patterns). Purely additive — the explainer apps are untouched.
"""
