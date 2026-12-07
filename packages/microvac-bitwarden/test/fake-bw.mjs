#!/usr/bin/env node
// @ts-nocheck
// Fake `bw` for the tests (spec: "Unit tests run against a fake bw"). It keeps
// its state in `state.json` next to itself and records every call's argv and
// the names (never the values) of the BW_* variables it received.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const statePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "state.json");
const state = JSON.parse(readFileSync(statePath, "utf8"));
const args = process.argv.slice(2).filter((arg) => arg !== "--nointeraction");
state.calls.push({ args, env: Object.keys(process.env).filter((key) => key.startsWith("BW") || key === "BITWARDENCLI_APPDATA_DIR") });

function save() {
  writeFileSync(statePath, JSON.stringify(state, null, 2));
}
function out(text) {
  save();
  process.stdout.write(text);
  process.exit(0);
}
function fail(text) {
  save();
  process.stderr.write(text);
  process.exit(1);
}
function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
function unlocked() {
  return Boolean(process.env.BW_SESSION) && state.sessions.includes(process.env.BW_SESSION);
}
function requireUnlocked() {
  if (!state.loggedIn) fail("You are not logged in.");
  if (!unlocked()) fail("Vault is locked.");
}
function option(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const visible = () => state.items.filter((item) => !item.pendingSync);

const [command, sub, target] = args;
switch (command) {
  case "--version":
    out("2026.11.1\n");
  case "status":
    out(JSON.stringify({ serverUrl: state.serverUrl, status: !state.loggedIn ? "unauthenticated" : unlocked() ? "unlocked" : "locked" }));
  case "config":
    if (state.loggedIn) fail("Logout required before server config update.");
    state.serverUrl = target;
    out("Saved setting `config`.");
  case "login":
    if (process.env.BW_CLIENTID !== state.clientId || process.env.BW_CLIENTSECRET !== state.clientSecret) {
      fail("client_id or client_secret is incorrect. Try again.");
    }
    state.loggedIn = true;
    out("You are logged in!");
  case "unlock": {
    if (!state.loggedIn) fail("You are not logged in.");
    if (process.env[option("--passwordenv")] !== state.masterPassword) fail("Invalid master password.");
    const session = `session-${randomUUID()}`;
    state.sessions.push(session);
    out(session);
  }
  case "lock":
    state.sessions = [];
    out("Your vault is locked.");
  case "logout":
    state.loggedIn = false;
    state.sessions = [];
    out("You have logged out.");
  case "sync":
    requireUnlocked();
    state.syncs += 1;
    for (const item of state.items) delete item.pendingSync;
    out("Syncing complete.");
  case "get": {
    requireUnlocked();
    const item = visible().find((candidate) => candidate.id === target);
    if (!item) fail("Not found.");
    out(JSON.stringify(item));
  }
  case "list": {
    requireUnlocked();
    const org = option("--organizationid");
    const collection = option("--collectionid");
    const search = option("--search");
    out(JSON.stringify(visible().filter((item) =>
      (!org || item.organizationId === org)
      && (!collection || (item.collectionIds ?? []).includes(collection))
      && (!search || item.name.includes(search)))));
  }
  case "create": {
    requireUnlocked();
    const item = { ...JSON.parse(Buffer.from(readStdin(), "base64").toString("utf8")), id: randomUUID(), object: "item" };
    state.items.push(item);
    out(JSON.stringify(item));
  }
  case "edit": {
    requireUnlocked();
    const index = state.items.findIndex((candidate) => candidate.id === target);
    if (index < 0) fail("Not found.");
    state.items[index] = { ...JSON.parse(Buffer.from(readStdin(), "base64").toString("utf8")), id: target };
    out(JSON.stringify(state.items[index]));
  }
  case "delete":
    state.deleted.push(target);
    out("");
  default:
    fail(`Unknown command ${command} ${sub ?? ""}`);
}
