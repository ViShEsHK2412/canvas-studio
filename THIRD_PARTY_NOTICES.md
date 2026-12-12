# Third-party notices

Code in this repository that was copied or adapted from other projects, with its licence.

## Design Studio — MIT

- Source: https://github.com/itspatmorgan/design-studio at commit `c4141684cb8284d28e727d552ae6f31b31b38b52`
- Files: `apps/canvas/src/frames/liveViews.ts` (from `src/platform/modules/canvas/liveViews.ts`, unchanged apart from a header and formatting) and `apps/canvas/src/frames/liveViews.test.ts` (from `liveViews.test.ts`, test runner import changed to Vitest).

```
MIT License

Copyright (c) 2026 Patrick Morgan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Onlook — Apache-2.0 (ideas and rules, no code copied yet)

- Source: https://github.com/onlook-dev/onlook at commit `056dd93`, Copyright 2024 On Off, Inc.
- `apps/server/src/objects/serve.ts` follows the path-safety rules of `apps/studio/src/main/artifacts/protocol.ts` (rewritten, not copied). If Onlook code is copied later, its licence text and a modification notice will be added here.

## scootch — MIT

- Source: https://github.com/saniaio/scootch at commit `a09756b`, Copyright (c) 2026 Sania Saleh.
- `DESIGN.md` and the generated `packages/ui/src/theme.css` adapt its token system (spacing scale, control sizes, type roles, grey mixes, ring and shadow approach, durations and easing): made dark-only, every radius set to 0, accent changed to `#0D99FF`. `packages/ui/src/components/code.*` and the `Panel` in `panel.*` follow `.sc-tag`, `.sc-el`, `.sc-panel` and `.sc-head` (rewritten). Phase 4 (plan 11) will port its cascade code from `src/inspect.js`.

> MIT License
> 
> Copyright (c) 2026 Sania Saleh
> 
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
> 
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
> 
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## @webref/css (W3C webref) — MIT (data)

- Source: https://github.com/w3c/webref, npm `@webref/css` 8.8.3 (dev dependency only; not shipped).
- Use: `scripts/css-data-gen.ts` reads the CSS value grammars and initial values from it and writes
  `packages/ui/src/cssData.generated.ts`, keeping only values Chrome accepts (`CSS.supports`). The
  "no effect" rules in `packages/ui/src/cssEffect.ts` follow each property's "Applies to" line from the
  same data, written by hand. The underlying grammars come from the W3C CSS specifications.
- Licence: MIT (as declared in the package's `package.json`).
