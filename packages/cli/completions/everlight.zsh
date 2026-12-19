# Source this file after compinit.
_everlight() {
  local -a candidates
  candidates=("${(@f)$(command everlight complete -- "${(@)words[2,CURRENT]}" 2>/dev/null)}")
  if [[ -n "$candidates[1]" ]]; then
    compadd -- "${candidates[@]}"
  else
    _files
  fi
}
compdef _everlight everlight
