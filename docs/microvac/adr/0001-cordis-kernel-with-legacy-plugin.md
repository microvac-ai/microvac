# 1. Cordis kernel with Paperclip as a legacy plugin

- Status: accepted, amended by ADR 0042 (no more upstream merges)
- Date: 2026-12-01

## Context

Microvac's goal is an "everything is a plugin" architecture like DeepSeek Harness. Paperclip already has a plugin system, but its plugins are isolated workers that by design cannot touch core invariants (statuses, checkout, budgets), so it cannot carry the core itself.

## Decision

A `@deepseek-ai/cordis` kernel boots everything, on the server and in the browser. The current Paperclip server becomes one **legacy plugin** that emits kernel events at **hook points**. New work (the three Microvac changes, the Hermes adapter) ships as Cordis plugins next to it, and legacy modules are **extracted** one at a time (strangler fig). The existing Paperclip plugin system stays, as the **isolated plugin host** plugin.

## Consequences

- Upstream merges keep working for every module not yet extracted; an extracted module's upstream fixes are ported by hand or dropped.
- Inverting startup (kernel above Paperclip) is done once, up front, instead of later.
- Nothing visible ships before both kernels land (see ADR 0005).
