# Skills in this project

Claude Code loads every folder here that has a `SKILL.md`. Ask in plain words, or type `/<skill-name>`.

All of them were copied from public GitHub repositories on 27 December 2026, at the commit shown. Each keeps its own licence file. Star counts are from that day.

| Area | Skills | Source | Stars | Licence | Commit |
|---|---|---|---|---|---|
| Web design | `ui-ux-pro-max` | nextlevelbuilder/ui-ux-pro-max-skill | 173k | MIT | `6ee57c6a` |
| Web design | `emil-design-eng` `choreograph` `gestures` `apple-design` `improve-animations` `pick-ui-library` | emilkowalski/skills | 68k | MIT | `3ee2f065` |
| Web design | `gsap-core` `gsap-timeline` `gsap-scrolltrigger` | greensock/gsap-skills | 20.5k | MIT | `aed9cfd3` |
| Web components | `shadcn` | shadcn-ui/ui | 131k | MIT | `7d685c2b` |
| Page templates, 3D on the web | `pricing-page` `landing-page` `product-proof-saas` `editorial-portfolio-chapters` `3d-floorplan-intro` `3d-virtual-tour` `3d-modular-buildings` `3d-construction-sequence` `interactive-topography` | MengTo/Skills | 14k | MIT | `e822e1e0` |
| Art, themes, MCP, automation | `canvas-design` `algorithmic-art` `theme-factory` `mcp-builder` `webapp-testing` | anthropics/skills | 212k | Apache-2.0 | `719bc4d7` |
| Diagrams | `diagram-design` | cathrynlavery/diagram-design | 84k | MIT | `987b5265` |
| Design thinking, interviews, typography, brand message | `design-sprint` `design-everyday-things` `ux-heuristics` `jobs-to-be-done` `mom-test` `web-typography` `storybrand-messaging` | wondelai/skills | 4.2k | MIT | `5702729f` |
| Branding | `logo-design` | kaankiziltug/logo-design-skill | 10k | MIT | `9e92d677` |
| Building design | `architectural-concept-design` | Mhrnqaruni/ai-agent-skill-architectural-concept-design | 154 | MIT | `93c3d79e` |
| Building design, interiors, specs, Rhino | `environmental-analysis` `site-history` `mobility-analysis` `demographics-analysis` `workplace-programmer` `product-research` `spec-writer` `rhino-setup` `rhino-model` `rhino-axon` `rhino-thinline` `rhino-bom` `rhino-batch-image-export` | AlpacaLabsLLC/skills-for-architects | 515 | MIT | `5f6cc2fe` |
| SketchUp, Rhino, Revit, AutoCAD, rendering, codes, daylight, cost, boards, case studies | `sketchup` `rhino-modeling` `rhino-api` `grasshopper` `rhino-inside-revit` `revit-modeling` `revit-families` `revit-documentation` `revit-model-health` `revit-api` `cad-interop` `autocad` `render-engines` `ai-render` `building-codes` `daylight-solar` `cost-estimation` `quantity-takeoff` `indesign` `photoshop` `content-marketing` | chuongmep/bim-skills | 100 | MIT | `812aa405` |
| Blender | `blender-core` `blender-hardsurface-modeling` `blender-pbr-materials` `blender-lighting-lookdev` `blender-camera-framing` `blender-rendering` `blender-asset-qa` | EL4CTEO/blender-skills | 7.7k | MIT | `d26a1324` |
| Automation | `n8n-workflow-patterns` `n8n-mcp-tools-expert` `n8n-agents` `n8n-error-handling` `n8n-expression-syntax` `n8n-node-configuration` | czlonkowski/n8n-skills | 6.9k | MIT | `f370a6c7` |
| Engineering | `grilling` `codebase-design` `improve-codebase-architecture` `domain-modeling` `prototype` `diagnosing-bugs` `tdd` | mattpocock/skills | 358k | MIT | `688f28b1` |
| Engineering, security, accessibility | `spec-driven-development` `performance-optimization` `api-and-interface-design` `ci-cd-and-automation` `security-and-hardening` `accessibility-engineering` | addyosmani/agent-skills | 127k | MIT | `702dac3b` |
| Engineering | `verification-before-completion` | obra/superpowers | 344k | MIT | `522986da` |
| Engineering | `ponytail` `ponytail-review` `ponytail-audit` | DietrichGebert/ponytail | 220k | MIT | `c0184881` |
| Engineering, mobile apps | `vercel-react-best-practices` `vercel-react-native-skills` | vercel-labs/agent-skills | 36k | MIT (stated in its README and `SKILL.md`; the source has no licence file) | `18e8440f` |
| Reverse engineering | `binary-analysis-patterns` `protocol-reverse-engineering` | wshobson/agents | 44k | MIT | `6bd88275` |
| Backend, database, logins, payments | `nodejs-backend-patterns` `postgresql-table-design` `database-migration` `auth-implementation-patterns` `stripe-integration` `billing-automation` | wshobson/agents | 44k | MIT | `6bd88275` |
| Mobile design, AI features | `mobile-ios-design` `mobile-android-design` `rag-implementation` `prompt-engineering-patterns` | wshobson/agents | 44k | MIT | `6bd88275` |
| Database | `supabase` `supabase-postgres-best-practices` | supabase/agent-skills | 3.3k | MIT | `c9be0e93` |
| Mobile apps | `expo-native-ui` `expo-router` `eas-app-stores` | expo/skills | 4.5k | MIT | `759923e0` |
| AI features | `ai-sdk` | vercel/ai | 28.7k | Apache-2.0 | `cbbaade3` |
| SaaS and SEO | `pricing` `signup` `onboarding` `paywalls` `churn-prevention` `seo-audit` `schema` | coreyhaines31/marketingskills | 68.7k | MIT | `52e78c71` |

## Programs some skills need

- The six `rhino-*` skills from AlpacaLabsLLC work on a live model in Rhino 9.
- The `revit-*`, `sketchup`, `grasshopper`, `autocad`, `render-engines`, `indesign`, `photoshop` and `blender-*` skills give guidance anywhere, but building or changing a model needs that program installed.
- `stripe-integration`, `supabase` and `eas-app-stores` need your own Stripe, Supabase and Expo accounts. App stores also need Apple and Google developer accounts.
- `n8n-mcp-tools-expert` needs an n8n account or server connected through n8n-mcp.

## What was changed from the originals

- Settings for other AI tools (`agents/`, `openai.yaml`) and test or evaluation folders were left out.
- In the AlpacaLabsLLC skills, links to shared documents now point to `_architects-shared/`. `rhino-agent-team` is not included, so its links and index row were removed. `as-rhino-lessons.md`, `as-rhino-lessons.py` and `as-rhino-index.md` are shared by the Rhino skills. Their saved-lessons feature stays off unless you give it a folder.
- One broken link in `n8n-workflow-patterns` was fixed.
- `shadcn` no longer runs a download each time it loads, and no longer pre-approves its own commands.
- The site, programme, product and spec skills from AlpacaLabsLLC no longer pre-approve running commands or writing files, so Claude Code asks as usual.
- `logo-design` comes without its library of other companies' logo drawings, which are their trademarks.
- Links to skills that are not here were removed from `accessibility-engineering` and `pricing`.
