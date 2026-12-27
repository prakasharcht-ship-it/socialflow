# Skills in this project

Claude Code loads every folder here that has a `SKILL.md`. Ask in plain words, or type `/<skill-name>`.

All of them were copied from public GitHub repositories on 27 December 2026, at the commit shown. Each keeps its own licence file. Star counts are from that day.

| Area | Skills | Source | Stars | Licence | Commit |
|---|---|---|---|---|---|
| Web design | `ui-ux-pro-max` | nextlevelbuilder/ui-ux-pro-max-skill | 173k | MIT | `6ee57c6a` |
| Web design | `emil-design-eng` `choreograph` `gestures` `apple-design` `improve-animations` `pick-ui-library` | emilkowalski/skills | 68k | MIT | `3ee2f065` |
| Web design | `gsap-core` `gsap-timeline` `gsap-scrolltrigger` | greensock/gsap-skills | 20.5k | MIT | `aed9cfd3` |
| 3D on the web | `3d-floorplan-intro` `3d-virtual-tour` `3d-modular-buildings` `3d-construction-sequence` `interactive-topography` | MengTo/Skills | 14k | MIT | `e822e1e0` |
| Art, MCP, automation | `canvas-design` `algorithmic-art` `mcp-builder` `webapp-testing` | anthropics/skills | 212k | Apache-2.0 | `719bc4d7` |
| Diagrams | `diagram-design` | cathrynlavery/diagram-design | 84k | MIT | `987b5265` |
| Design thinking | `design-sprint` `design-everyday-things` `ux-heuristics` `jobs-to-be-done` | wondelai/skills | 4.2k | MIT | `5702729f` |
| Building design | `architectural-concept-design` | Mhrnqaruni/ai-agent-skill-architectural-concept-design | 154 | MIT | `93c3d79e` |
| Building design, Rhino | `environmental-analysis` `site-history` `mobility-analysis` `rhino-setup` `rhino-model` `rhino-axon` `rhino-thinline` `rhino-bom` `rhino-batch-image-export` | AlpacaLabsLLC/skills-for-architects | 515 | MIT | `5f6cc2fe` |
| SketchUp, Rhino, Revit, AutoCAD, rendering | `sketchup` `rhino-modeling` `rhino-api` `grasshopper` `rhino-inside-revit` `revit-modeling` `revit-families` `revit-documentation` `revit-model-health` `revit-api` `cad-interop` `autocad` `render-engines` `ai-render` | chuongmep/bim-skills | 100 | MIT | `812aa405` |
| Blender | `blender-core` `blender-hardsurface-modeling` `blender-pbr-materials` `blender-lighting-lookdev` `blender-camera-framing` `blender-rendering` `blender-asset-qa` | EL4CTEO/blender-skills | 7.7k | MIT | `d26a1324` |
| Automation | `n8n-workflow-patterns` `n8n-mcp-tools-expert` `n8n-agents` `n8n-error-handling` `n8n-expression-syntax` `n8n-node-configuration` | czlonkowski/n8n-skills | 6.9k | MIT | `f370a6c7` |
| Engineering | `grilling` `codebase-design` `improve-codebase-architecture` `domain-modeling` `prototype` `diagnosing-bugs` `tdd` | mattpocock/skills | 358k | MIT | `688f28b1` |
| Engineering | `spec-driven-development` `performance-optimization` `api-and-interface-design` `ci-cd-and-automation` | addyosmani/agent-skills | 127k | MIT | `702dac3b` |
| Engineering | `verification-before-completion` | obra/superpowers | 344k | MIT | `522986da` |
| Engineering | `ponytail` `ponytail-review` `ponytail-audit` | DietrichGebert/ponytail | 220k | MIT | `c0184881` |
| Engineering | `vercel-react-best-practices` | vercel-labs/agent-skills | 36k | MIT (stated in its README and `SKILL.md`; the source has no licence file) | `18e8440f` |
| Reverse engineering | `binary-analysis-patterns` `protocol-reverse-engineering` | wshobson/agents | 44k | MIT | `6bd88275` |

## Programs some skills need

- The six `rhino-*` skills from AlpacaLabsLLC work on a live model in Rhino 9.
- The `revit-*`, `sketchup`, `grasshopper`, `autocad`, `render-engines` and `blender-*` skills give guidance anywhere, but building or changing a model needs that program installed.
- `n8n-mcp-tools-expert` needs an n8n account or server connected through n8n-mcp.

## What was changed from the originals

- Settings for other AI tools (`agents/`, `openai.yaml`) and test or evaluation folders were left out.
- In the AlpacaLabsLLC skills, links to shared documents now point to `_architects-shared/`. `rhino-agent-team` is not included, so its links and index row were removed. `as-rhino-lessons.md`, `as-rhino-lessons.py` and `as-rhino-index.md` are shared by the Rhino skills. Their saved-lessons feature stays off unless you give it a folder.
- One broken link in `n8n-workflow-patterns` was fixed.
