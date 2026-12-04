# 20. The whole UI is translated, upstream pages included

- Status: accepted
- Date: 2026-12-04

## Context

Microvac's UI is in English. i18next is wired with 40 empty locale files. Moving upstream strings to keys edits upstream files, which ADR 0001's strangler rule otherwise limits to hook points, and creates merge conflicts with Paperclip.

## Decision

- Translate the whole interface, upstream pages included, English and French first.
- Language: browser default, then a per-account choice in Settings > Profile.
- French strings are generated and reviewed by the user; a test fails on a missing or unused key.

## Consequences

- Upstream merges will conflict on translated files; conflicts are resolved by keeping the key and re-applying upstream text changes to `en.json`.
- Done by area, one PR per area, so a conflicting upstream release blocks one area at most.
