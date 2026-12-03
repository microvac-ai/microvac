# 0008. The Hermes adapter package is a built-in Cordis plugin

The Hermes adapter package was imported by the server's adapter registry. It is now a Cordis plugin (`@paperclipai/hermes-paperclip-adapter/cordis`) that the kernel applies as a built-in, before the legacy server, and that provides `hermes_local` and `hermes_gateway` through the kernel's `adapters` service.

It is a built-in rather than a `microvac.yml` entry because runs need the Hermes adapters at startup, before the loader reads the file, and because the server ships as a bundle: the kernel imports the package so the bundle carries it. Removing the plugin from a fork means removing one line in `start.ts`, not editing the registry.

`hermes_local` and `hermes_gateway` stay in `BUILTIN_ADAPTER_TYPES`, so an external adapter plugin can still override them and pause or resume the override as before.
