# Third-party notices

Realm is MIT-licensed (see `LICENSE`). These parts of this repository come from other projects and stay
under their own licenses, whose texts sit beside them:

| What | Where | License |
|---|---|---|
| File-type icons from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) | `apps/desktop/src/renderer/src/assets/file-icons/` | MIT (`LICENSE` there) |
| iOS device runner, derived from [Maestro](https://github.com/mobile-dev-inc/Maestro)'s XCTest runner | `resources/ios-device-runner/` | Apache-2.0 (`LICENSE` and `NOTICE` there) |
| [Inter](https://rsms.me/inter/) | `apps/desktop/src/renderer/src/assets/fonts/` | SIL Open Font License 1.1 (`OFL-Inter.txt`) |
| [JetBrains Mono](https://www.jetbrains.com/lp/mono/) | `apps/desktop/src/renderer/src/assets/fonts/`, `apps/ios/Realm/Fonts/` | SIL Open Font License 1.1 (`OFL.txt`, `JetBrainsMono-OFL.txt`) |
| [Inter](https://rsms.me/inter/), in the Realm Web kit | `apps/server/libraries/web/assets/` | SIL Open Font License 1.1 (`OFL-Inter.txt`) |
| Icons from [Lucide](https://lucide.dev) (lucide-static 1.97.0), in the Realm Web kit | `apps/server/libraries/web/c/icon-*.html`, `apps/server/libraries/web/assets/chevron-right.svg` | ISC (`apps/server/libraries/web/assets/LICENSE-lucide.txt`) |
| Colour values from [Radix Colors](https://www.radix-ui.com/colors), in the Realm Web kit | `apps/server/libraries/web/tokens.json` | MIT (`apps/server/libraries/web/assets/LICENSE-radix-colors.txt`) |
| Icons from [Phosphor](https://phosphoricons.com), bold and fill, about 90 of them | `apps/server/libraries/iphone/assets/icons/` | MIT (`LICENSE` there) |

Not in this repository: the [Hugeicons Pro](https://hugeicons.com) icon packages, which official builds install
from Hugeicons' own registry under Realm's commercial license with them. They are not covered by Realm's MIT
license and must not be redistributed. Dependencies installed by `pnpm install` are under their own licenses.

The Realm Web kit's components are shaped after [shadcn/ui](https://ui.shadcn.com) (MIT) in what they are and which
states they have; their markup and styles are written for Realm and copy none of its code.
