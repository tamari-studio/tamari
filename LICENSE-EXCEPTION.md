# Additional permission under GNU AGPL version 3, section 7

Copyright (c) 2026 Tamari Studio

Tamari is licensed under the GNU Affero General Public License, version 3 only (see
[LICENSE](LICENSE)), except for the folders listed below. As the copyright holder, Tamari Studio
grants this additional permission under section 7 of that licence:

**Spaces you build that run in Tamari and use its packages are yours. They are not covered by the
AGPL, and you need not publish them.**

In detail: a space is a folder of views, widgets and server functions (usually
`workspaces/<space>/.tamari/` or a space folder in your own repository) that Tamari loads, builds and
runs. The code of a space that you or your coding agents write, and the data it holds, is not a
work based on Tamari for the purposes of the AGPL, even though Tamari loads and runs it and it
imports the packages or calls the interfaces Tamari provides. You may license such a space however
you like, keep it private, and run it in a modified or unmodified Tamari without offering its
source to anyone. This permission does not cover changes to Tamari itself: if you modify the shell
and let people use the modified version over a network, the AGPL still applies to those changes.

You may remove this additional permission from your copy of Tamari, as section 7 allows.

## Folders under the MIT licence

These folders are not under the AGPL. Each has its own `LICENSE` file with the MIT licence:

- `packages/`: the `@tamari/*` packages that spaces import
- `app/vendor/dto-core/`: the `@tamari/dto-core` package that `@tamari/store` uses
- `template/`: the starter spaces and vault starters
- `community/`: the community spaces

Releases before this change were published under the MIT licence and stay under it.
