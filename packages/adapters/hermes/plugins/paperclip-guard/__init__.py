"""Plugin Hermes `paperclip-guard` (Company OS) : garde des skills partagés.

ADR 0012, amendée par l'ADR 0021 : l'outil `paperclip_ask`, le contrôle de fin de run et
les blocages Paperclip du hook sont retirés ; les agents posent leurs cartes par l'API
native de Paperclip. Reste le refus d'écrire dans un skill partagé pendant un run
Paperclip (`pg_skills`). Le nom est conservé : les profils chargent `paperclip-guard`.
S'y ajoute l'échéance douce du run (`pg_deadline`, MON-1558) : consigne de clôture
dans les résultats d'outil passé 45 puis 55 min, avant le kill à 1 h ; passé 45 min, les
sous-agents sont coupés et le parent ne délègue plus (MON-1609). L'attente active de CI ou
de publication est refusée (`pg_wait`, MON-1609), comme le vidage de plus de 200 lignes d'un
fichier par le terminal (`pg_dump`) : `read_file` avec `offset`/`limit` ou `search_files`.
"""

try:
    from .pg_deadline import on_transform_tool_result
    from .pg_guard import on_pre_tool_call
except ImportError:  # chargement hors paquet (tests)
    from pg_deadline import on_transform_tool_result  # type: ignore[no-redef]
    from pg_guard import on_pre_tool_call  # type: ignore[no-redef]


def register(ctx) -> None:
    ctx.register_hook("pre_tool_call", on_pre_tool_call)
    ctx.register_hook("transform_tool_result", on_transform_tool_result)
