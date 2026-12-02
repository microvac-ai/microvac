# 7. Plugin settings screen written in Microvac

> Amended by [ADR 0009](0009-unified-plugin-marketplace-trust-levels.md): the screen becomes the Installed tab of a single Plugins page (list plus a detail page per plugin).

- Status: accepted
- Date: 2026-12-01

## Context

ADR 0004 calls for a settings screen generated from each plugin's config schema. DSH ships one (`dsh-client-ui-settings`, `dsh-client-ui-settings-plugins`, `dsh-config-editor`, `dsh-client-schema-form`), but it pulls DSH's runtime, connection, sidebar and app-boot packages, and declares React 18 peers. Paperclip's UI runs React 19 with its own design system and instance settings pages.

## Decision

The screen is Microvac code, in Paperclip's instance settings. The server describes each running plugin's schemastery schema as a plain form tree (`server/src/microvac/settings/config-form.ts`); the UI renders that tree with Paperclip's components. Saves go through the loader, which writes `microvac.yml`. Secret fields (`role("secret")`) stay on the server. Schema types the tree does not cover are shown read-only and edited in the file.

## Consequences

- No DSH UI package and no second React version in the bundle.
- The form covers fewer schema types than DSH's editor; new types are added to the form tree when a plugin needs them.
- The schema is read structurally (its `type`, `meta`, `list`, `dict` fields), so a schema built by another copy of schemastery still works.
