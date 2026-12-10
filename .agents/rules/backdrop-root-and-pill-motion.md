---
trigger: model_decision
description: Guardrails when editing floating toolbars, backdrop-filter translucency, pill toggles, switches, or custom themes in apps/web.
---
# Meridian UI Motion & Translucency Invariants

1. **Zero Ancestor Backdrop Roots on `.control-toolbar-surface`**: Never wrap `.control-toolbar-surface` in an ancestor with `clip-path !== none`, `opacity < 1`, `filter !== none`, or `mask-image !== none` (even at rest). Animate scroll-hide (`y`, `scale`, `opacity`) directly on the toolbar element via `AppFloatingToolbar` `motionProps` so Firefox Android WebRender samples behind-page pixels.
2. **Universal Magnetic Pill Toggles**: Always use `AppPillSegmentedControl`, `AppPillTabs`, or `AppPillSwitch` (backed by `SlidingPillTrack` and `useMagneticSwitchDrag`) for exclusive selectors and binary switches—never build one-off raw button strips that bypass hold-and-drag physics or keyboard accessibility.
3. **Zero `#hex` Literals in App Code**: Never hardcode `#RGB`/`#RRGGBB` strings in non-test `apps/web/src/` files outside auto-generated `design-system/tokens.ts`. Export starter palettes from `scripts/build-tokens.mjs` and compute dynamic custom colors via `apps/web/src/lib/customTheme.ts`.
