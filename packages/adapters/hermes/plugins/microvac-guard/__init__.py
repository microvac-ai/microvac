"""Plugin Hermes `microvac-guard` (ex-`paperclip-guard`, renommé par l'ADR Microvac 0041).

ADR 0012, amendée par l'ADR 0021 : l'outil `paperclip_ask`, le contrôle de fin de run et
les blocages Paperclip du hook sont retirés ; les agents posent leurs cartes par l'API
native de Paperclip. Reste le refus d'écrire dans un skill partagé pendant un run
Paperclip (`pg_skills`). L'adaptateur Hermes lie le plugin dans chaque profil et l'inscrit
dans `plugins.enabled` (ADR Microvac 0038, 0041).
S'y ajoute l'échéance douce du run (`pg_deadline`, MON-1558) : consigne de clôture
dans les résultats d'outil passé 45 puis 55 min, avant le kill à 1 h ; passé 45 min, les
sous-agents sont coupés et le parent ne délègue plus (MON-1609). L'attente active de CI ou
de publication est refusée (`pg_wait`, MON-1609), comme le vidage de plus de 200 lignes d'un
fichier par le terminal (`pg_dump`) : `read_file` avec `offset`/`limit` ou `search_files`.
Relevé du quota d'abonnement (`mg_quota`, ADR Microvac 0041) : commande
`hermes microvac quota --json`, et un relevé au début et à la fin de chaque tour d'un run.
"""

try:
    from .mg_quota import handle_cli, on_pre_llm_call, on_session_end, setup_cli
    from .pg_deadline import on_transform_tool_result
    from .pg_guard import on_pre_tool_call
except ImportError:  # chargement hors paquet (tests)
    from mg_quota import handle_cli, on_pre_llm_call, on_session_end, setup_cli  # type: ignore[no-redef]
    from pg_deadline import on_transform_tool_result  # type: ignore[no-redef]
    from pg_guard import on_pre_tool_call  # type: ignore[no-redef]


def register(ctx) -> None:
    ctx.register_hook("pre_tool_call", on_pre_tool_call)
    ctx.register_hook("transform_tool_result", on_transform_tool_result)
    ctx.register_hook("pre_llm_call", on_pre_llm_call)
    ctx.register_hook("on_session_end", on_session_end)
    register_cli = getattr(ctx, "register_cli_command", None)
    if callable(register_cli):
        register_cli(
            name="microvac",
            help="Microvac : quota des abonnements du profil (lecture seule)",
            setup_fn=setup_cli,
            handler_fn=handle_cli,
        )
