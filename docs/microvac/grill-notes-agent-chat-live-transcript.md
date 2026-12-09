# Grill notes — transcript live dans le chat agent

Demande (verbatim, dictée) : « dans le projet Microvac, quand je vais dans le fil d'un agent de chat, je vois l'agent en mode conversation en cours. J'aimerais bien que, dans ce mode-là, je puisse avoir un petit toggle pour avoir une visualisation de ce qui se passe sous [le] capot, ce que l'agent est en train de produire (donc avoir la conversation, en fait, et pas juste « en cours ») »

Worktree docs : `.worktrees/agent-chat-live-transcript` (branche `docs/agent-chat-live-transcript`, depuis origin/rc 4977f79928).
ADR libres : 0029+ (0028 pris sur une branche).

## Faits établis avant le round 1

- Route `chats/:agentRef` → `ui/src/pages/AgentChat.tsx:172` rend `TaskDetailSurface conversation={...}` (IssueDetail.tsx), qui passe `conversationMode` à `TaskChatThread` (IssueDetail.tsx:2824).
- Branche/worktree MON-1233 « implémenter le plugin de suivi live d'une tâche agent en cours » existe (à analyser).

- Le fil de chat (conversationMode) rend DÉJÀ la queue live : `TaskChatRunnerHeader` + `TaskChatLiveRunPill` + `TaskChatLiveTail` (TaskChatThread.tsx:3516-3595), alimentée par `useLiveRunTranscripts` (WS `heartbeat.run.log/event/status`, `GET /heartbeat-runs/:id/log`, polling 30 s en repli). `TaskChatLiveTail` compacte les étapes en un groupe d'activité à ligne roulante, historique dépliable. Aucun réglage de verbosité utilisateur.
- **Cause racine** : les agents de chat sont `hermes_local` (seul adaptateur utilisé, 1066 runs / 7 j). L'adaptateur lance `hermes chat -q … --source tool` (execute.ts:476-517) en mode texte ; sur non-TTY Hermes n'imprime que la réponse finale. Log NDJSON réel d'un run : 5 lignes `[hermes]` de préambule, la réponse finale, session_id. → aucune étape intermédiaire n'atteint l'UI ; la queue reste vide → seul « en cours » s'affiche.
- Hermes CLI expose `--format stream-json` (hermes_cli/stream_json.py) : JSONL `system/init` (model, session_id), `text` (deltas), `tool_use` (name, args/preview), `tool_result`, `result` (session_id, exit_code). Changement côté adaptateur Microvac, pas côté Hermes.
- L'adaptateur `hermes_gateway` parse déjà des deltas (`gateway/ui/parse-stdout.ts:66-72`) mais n'est pas utilisé.
- MON-1233 (« plugin de suivi live d'une tâche agent ») : branche non mergée, divergente ; périmètre réel = bridge plugin `useAgentRunWatch` (~85 lignes). Pas le même besoin.

## Rounds

### Round 1
- Q1 (périmètre adaptateur) : incompris par l'utilisateur → tranché seul : le toggle n'a rien à montrer sans flux, donc **adaptateur Hermes en `--format stream-json`** (ADR 0029, proposée) + toggle.
- Q2 : toggle **compact (pastille + ligne roulante) ↔ détaillé (toutes étapes dépliées, entrées/sorties d'outils)**.
- Q3 : **pas de mémorisation**, chaque visite démarre en compact.
- Q4 : à la publication de la réponse finale, **les étapes disparaissent** (comportement actuel).

### Round 2
- Toggle dans **l'en-tête du run en cours**, à côté de la pastille.
- **Aussi dans le fil des tâches** (même composant).

Spec : `agent-chat-live-transcript.md`.
