# Credits

Microvac is a fork of **[Paperclip](https://github.com/paperclipai/paperclip)**, the open-source orchestrator for teams of AI agents built by Paperclip AI and its contributors.

Almost all of the code in this repository comes from Paperclip. It is used under the MIT License, and its copyright notice is kept in [`LICENSE`](LICENSE):

```
Copyright (c) 2025 Paperclip AI
```

Code added by Microvac is released under the same MIT License (`Copyright (c) 2026 Microvac contributors`).

## What Microvac changes

- Product name and published npm scope (`@microvac/*` instead of `@paperclipai/*`).
- Task creation defaults, per-task model and reasoning effort, and explicit block reasons.
- Long term: a plugin-first core built on [Cordis](https://github.com/cordiverse/cordis).

The internal package names, environment variables (`PAPERCLIP_*`) and data directories are deliberately kept identical to Paperclip so that upstream fixes keep merging cleanly. See [`UPSTREAM.md`](UPSTREAM.md).

## Third-party notices

Fonts, skills and other bundled assets keep their own notices next to the files they cover (`NOTICE.md` files in the tree).

Thank you to the Paperclip team and community.
