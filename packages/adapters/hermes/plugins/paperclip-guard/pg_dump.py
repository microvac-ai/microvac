"""Refus des gros vidages de fichier par l'outil `terminal` dans un run Paperclip.

Rétro tokens du 12/12 : les sorties d'outil sont renvoyées à chaque appel API suivant et
dominent le contexte (read_file 41 %, terminal 33 %). `cat`, `sed -n 'a,bp'`, `head -n N` et
`tail -n N` au terminal contournent la limite de `read_file` (5,7 Mo en une semaine).

Refusé dans l'outil `terminal`, quand la sortie arrive à l'agent et dépasse 200 lignes :
`cat <fichier>` (fichier existant de plus de 200 lignes), `head -n N` / `head -N` / `tail -n N`
sur un fichier (pas `tail -f`), `sed -n 'X,Yp' <fichier>`, et `cat <fichier> | head -n N`.
Admis : heredoc (`cat <<EOF`, `cat > f`), sortie redirigée vers un fichier ou envoyée à un filtre
(`grep`, `wc`, `jq`, `awk`…), petits fichiers, fichier introuvable. Toute erreur d'analyse laisse
passer (fail-open). Le compte de lignes s'arrête dès que le seuil utile est dépassé.
"""
from __future__ import annotations

import glob
import os
import re
import shlex

MOTIF = "TERMINAL_FILE_DUMP"
MAX_LINES = 200
CHUNK = 1 << 20
MAX_BYTES_SCANNED = 64 << 20

MESSAGE = (
    "paperclip-guard : vidage de fichier au terminal refusé ({what}). Cette sortie serait renvoyée "
    "à chaque appel suivant et gonflerait le contexte du run. Lis le fichier avec `read_file` et "
    "`offset`/`limit` (tranches de 200 lignes au plus), ou trouve la zone utile avec `search_files` ; "
    "`wc -l` donne sa taille."
)

HEREDOC_RE = re.compile(r"<<-?[ \t]*(['\"]?)(\w+)\1([^\n]*\n).*?^[ \t]*\2[ \t]*$", re.S | re.M)
SED_RANGE_RE = re.compile(r"^\s*(\d+)\s*,\s*(\d+|\$)\s*p\s*$")
WRAPPERS = {"rtk", "sudo", "command", "builtin", "exec", "nohup", "env", "time"}
PASSTHROUGH = {"cat", "tee", "nl"}
SEPARATORS = {";", "&", "&&", "||", "\n"}
GLOB_CHARS = set("*?[")


class _Unparsable(Exception):
    pass


def _tokens(command: str) -> list[str]:
    lexer = shlex.shlex(command, posix=True, punctuation_chars="();<>|&\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    lexer.commenters = ""
    return list(lexer)


def _is_op(token: str) -> bool:
    return bool(token) and all(c in "();<>|&\n" for c in token)


def _commands(command: str) -> list[list[dict]]:
    """Pipelines exécutés au premier niveau : [[{"argv", "out_redirected", "stdin_file", "captured"}…]…]."""
    tokens = _tokens(HEREDOC_RE.sub(lambda m: "<<HEREDOC" + m.group(3), command))
    pipelines: list[list[dict]] = []
    pipeline: list[dict] = []
    current: dict = {"argv": [], "out_redirected": False, "stdin_file": None, "captured": False}
    captured_depth: list[bool] = []

    def close_command():
        nonlocal current
        if current["argv"] or current["stdin_file"]:
            pipeline.append(current)
        current = {"argv": [], "out_redirected": False, "stdin_file": None, "captured": any(captured_depth)}  # type: dict

    def close_pipeline():
        nonlocal pipeline
        close_command()
        if pipeline:
            pipelines.append(pipeline)
        pipeline = []

    i = 0
    while i < len(tokens):
        token = tokens[i]
        if not _is_op(token):
            current["argv"].append(token)
            i += 1
            continue
        for part in re.findall(r"[<>]\(|\|&|\|\||&&|&>>|>>|>&|&>|<<<|<<|<&|\n+|[();<>|&]", token):
            if part in ("<(", ">("):
                captured_depth.append(True)
                close_pipeline()
            elif part in ("|", "|&"):
                close_command()
            elif part.startswith("\n") or part in SEPARATORS:
                close_pipeline()
            elif part == "(":
                prev = current["argv"][-1] if current["argv"] else ""
                substitution = prev.endswith("$") or prev.endswith("<") or prev.endswith(">")
                if substitution:
                    current["argv"][-1] = prev[:-1]
                captured_depth.append(substitution)
                close_pipeline()
            elif part == ")":
                close_pipeline()
                if captured_depth:
                    captured_depth.pop()
                current["captured"] = any(captured_depth)
            elif part in ("<<", "<<<"):
                i += 1  # délimiteur du heredoc ou chaîne : donnée, pas un fichier
                current["stdin_file"] = None
                current["argv"].append("-")
                break
            elif part in ("<", "<&"):
                if i + 1 < len(tokens) and not _is_op(tokens[i + 1]):
                    i += 1
                    if part == "<":
                        current["stdin_file"] = tokens[i]
                break
            elif part in (">", ">>", ">&", "&>", "&>>"):
                fd = current["argv"][-1] if current["argv"] and current["argv"][-1].isdigit() else None
                if fd is not None:
                    current["argv"].pop()
                target = tokens[i + 1] if i + 1 < len(tokens) and not _is_op(tokens[i + 1]) else ""
                if target:
                    i += 1
                if part == ">&" and target.isdigit():
                    break  # 2>&1, >&2 : la sortie reste dans le terminal
                if fd in (None, "1") or part.startswith("&"):
                    current["out_redirected"] = True
                break
        i += 1
    close_pipeline()
    return pipelines


def _program(argv: list[str]) -> tuple[str, list[str]]:
    args = list(argv)
    while args:
        head = args[0]
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", head):
            args.pop(0)
            continue
        name = os.path.basename(head)
        if name in WRAPPERS:
            args.pop(0)
            while args and args[0].startswith("-"):
                args.pop(0)
            continue
        return name, args[1:]
    return "", []


def _count_lines(path: str, cap: int) -> int:
    """Lignes du fichier, compte arrêté au-delà de `cap`."""
    count, scanned, last = 0, 0, b"\n"
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(CHUNK)
            if not chunk:
                break
            count += chunk.count(b"\n")
            last = chunk[-1:]
            scanned += len(chunk)
            if count > cap or scanned >= MAX_BYTES_SCANNED:
                return max(count, cap + 1)
    return count + (0 if last == b"\n" else 1)


def _files(operands: list[str], cwd: str | None) -> list[str]:
    found = []
    for operand in operands:
        if operand == "-":
            continue
        path = os.path.expanduser(operand)
        if not os.path.isabs(path):
            if not cwd:
                continue
            path = os.path.join(cwd, path)
        matches = sorted(glob.glob(path))[:50] if GLOB_CHARS & set(operand) else [path]
        found.extend(p for p in matches if os.path.isfile(p))
    return found


def _operands(args: list[str], with_value: frozenset[str] = frozenset()) -> list[str]:
    operands, skip, literal = [], False, False
    for arg in args:
        if skip:
            skip = False
        elif literal or arg == "-" or not arg.startswith("-"):
            operands.append(arg)
        elif arg == "--":
            literal = True
        elif arg in with_value:
            skip = True
    return operands


def _line_option(args: list[str]) -> tuple[str | None, list[str]]:
    """Valeur de `-n N` / `-nN` / `-N` / `--lines[=]N` et arguments restants."""
    value, rest, i = None, [], 0
    while i < len(args):
        arg = args[i]
        if arg in ("-n", "--lines") and i + 1 < len(args):
            value, i = args[i + 1], i + 2
            continue
        if arg.startswith("--lines="):
            value = arg.split("=", 1)[1]
        elif re.match(r"^-n[+-]?\d+$", arg):
            value = arg[2:]
        elif re.match(r"^-\d+$", arg):
            value = arg[1:]
        else:
            rest.append(arg)
        i += 1
    return value, rest


def _head_tail_lines(name: str, args: list[str], total) -> int | None:
    """Lignes produites par `head`/`tail` ; `total(cap)` compte l'entrée. None : pas de vidage."""
    if any(a in ("-f", "-F", "--follow") or a.startswith("--follow=") or a.startswith("-c")
           or a.startswith("--bytes") or (re.match(r"^-[a-zA-Z]+$", a) and ("f" in a or "F" in a))
           for a in args):
        return None
    value, _ = _line_option(args)
    if value is None:
        return None
    match = re.match(r"^([+-]?)(\d+)$", value)
    if not match:
        return None
    sign, n = match.group(1), int(match.group(2))
    if name == "tail" and sign == "+":
        lines = total(n + MAX_LINES)
        return None if lines is None else max(0, lines - n + 1)
    if name == "head" and sign == "-":
        lines = total(n + MAX_LINES)
        return None if lines is None else max(0, lines - n)
    if n <= MAX_LINES:
        return n
    lines = total(n)
    return n if lines is None else min(n, lines)


def _sed_lines(args: list[str], total) -> tuple[int, list[str]] | None:
    if not any(a in ("-n", "--quiet", "--silent") or re.match(r"^-[a-zA-Z]*n[a-zA-Z]*$", a) for a in args):
        return None
    if any(a.startswith("-i") or a.startswith("--in-place") for a in args):
        return None
    scripts, rest, i = [], [], 0
    while i < len(args):
        arg = args[i]
        if arg in ("-e", "--expression") and i + 1 < len(args):
            scripts.append(args[i + 1])
            i += 2
            continue
        if not arg.startswith("-") or arg == "-":
            rest.append(arg)
        i += 1
    if not scripts:
        if not rest:
            return None
        scripts, rest = [rest[0]], rest[1:]
    ranges = []
    for script in scripts:
        for part in script.split(";"):
            if not part.strip():
                continue
            match = SED_RANGE_RE.match(part)
            if not match:
                return None  # script non trivial : traitement, pas une lecture
            ranges.append((int(match.group(1)), match.group(2)))
    biggest = max((int(y) for _, y in ranges if y != "$"), default=0)
    lines = total(max(biggest, MAX_LINES) + MAX_LINES)
    produced = 0
    for x, y in ranges:
        end = lines if y == "$" else int(y)
        if end is None:
            continue
        if lines is not None:
            end = min(end, lines)
        produced += max(0, end - x + 1)
    return produced, rest


def _reader(name: str, args: list[str], cwd: str | None, stdin_file: str | None):
    """(description, lignes produites) d'une commande qui lit un fichier, sinon None."""
    def total_for(files):
        def total(cap):
            if not files:
                return None
            count = 0
            for path in files:
                count += _count_lines(path, cap)
                if count > cap:
                    break
            return count
        return total

    if name == "cat":
        files = _files(_operands(args), cwd)
        if stdin_file and not _operands(args):
            files = _files([stdin_file], cwd)
        if not files:
            return None
        lines = total_for(files)(MAX_LINES)
        return f"`cat` de {os.path.basename(files[0])}", lines
    if name in ("head", "tail"):
        value, rest = _line_option(args)
        operands = _operands(rest, frozenset({"-c", "--bytes", "-s", "--sleep-interval", "--pid"}))
        files = _files(operands or ([stdin_file] if stdin_file else []), cwd)
        if not files:
            return None
        lines = _head_tail_lines(name, args, total_for(files))
        return (None if lines is None else (f"`{name} -n {value}` sur {os.path.basename(files[0])}", lines))
    if name == "sed":
        result = _sed_lines(args, lambda cap: None)
        if result is None:
            return None
        files = _files(result[1] or ([stdin_file] if stdin_file else []), cwd)
        if not files:
            return None
        produced, _ = _sed_lines(args, total_for(files))
        return f"`sed -n` sur {os.path.basename(files[0])}", produced
    return None


def _downstream(lines: int, stages: list[dict]) -> int | None:
    """Lignes qui sortent du pipeline ; None si un filtre consomme la sortie."""
    for stage in stages:
        name, args = _program(stage["argv"])
        if name == "tee" or (name in PASSTHROUGH and not _operands(args)):
            pass
        elif name in ("head", "tail"):
            limited = _head_tail_lines(name, args, lambda cap: lines)
            if limited is None:
                return None  # octets, suivi ou défaut de 10 lignes : sous le seuil
            lines = limited
        elif name == "sed":
            result = _sed_lines(args, lambda cap: lines)
            if result is None or result[1]:
                return None
            lines = result[0]
        else:
            return None
        if stage["out_redirected"]:
            return None
    return lines


def _session_cwd(task_id: str) -> str | None:
    try:
        from tools.terminal_tool import tool_session_cwd  # type: ignore[import-not-found]
        return tool_session_cwd(task_id or None)
    except Exception:  # noqa: BLE001 — Hermes absent (tests)
        return None


def check(tool_name: str, args: dict, task_id: str = "", env: dict | None = None) -> tuple[str, str] | None:
    """Renvoie (texte journalisé, message de refus) si la commande vide un gros fichier."""
    if tool_name != "terminal":
        return None
    command = args.get("command")
    if not isinstance(command, str) or not command.strip():
        return None
    try:
        return _check(command, args, task_id, env or {})
    except Exception:  # noqa: BLE001 — commande non analysable : fail-open
        return None


def _check(command: str, args: dict, task_id: str, env: dict) -> tuple[str, str] | None:
    workdir = args.get("workdir") if isinstance(args.get("workdir"), str) else None
    cwd = workdir or _session_cwd(task_id) or env.get("TERMINAL_CWD") or os.getcwd()
    for pipeline in _commands(command):
        first = pipeline[0]
        name, argv = _program(first["argv"])
        if name == "cd" and len(pipeline) == 1:
            target = os.path.expanduser(argv[0]) if argv else os.path.expanduser("~")
            cwd = target if os.path.isabs(target) else os.path.join(cwd or "", target)
            continue
        for index, stage in enumerate(pipeline):
            if stage["captured"]:
                continue
            name, argv = _program(stage["argv"])
            found = _reader(name, argv, cwd, stage["stdin_file"])
            if found is None:
                continue
            what, lines = found
            if stage["out_redirected"]:
                continue
            out = _downstream(lines, pipeline[index + 1:])
            if out is not None and out > MAX_LINES:
                return command, MESSAGE.format(what=f"{what}, plus de {MAX_LINES} lignes")
    return None
