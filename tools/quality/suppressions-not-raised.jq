# True when no frozen count rises: jq -e -n --slurpfile base <old> --slurpfile head <new> -f <this file>
# A moved file takes its counts to a new path, so a new path is judged by the total of each rule.
def total($rule): [.[][$rule].count // 0] | add // 0;
$base[0] as $old | $head[0] as $new
| [
    ([$new[] | keys[]] | unique[] as $rule | ($new | total($rule)) <= ($old | total($rule))),
    ($new | keys[] | select($old[.]) as $file
      | $new[$file] | keys[] as $rule | .[$rule].count <= ($old[$file][$rule].count // 0))
  ]
| all
