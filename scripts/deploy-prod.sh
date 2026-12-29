#!/bin/bash
# Déploie pmc en prod via Coolify et attend le nouveau bundle.
# Le jeton reste sur ce Mac (~/.coolify_token) et part par l'entrée standard, jamais affiché.
B0=$(curl -s https://pmc.digitalmatis.com/ | grep -o '/assets/index-[A-Za-z0-9_-]*\.js'); echo "avant $B0"
T=$(cat ~/.coolify_token) || { echo "jeton absent"; exit 2; }
printf 'curl -s -X POST -H "Authorization: Bearer %s" "http://localhost:8000/api/v1/deploy?uuid=nydmjn6ql67w7th58i0dvdpl" | head -c 200\n' "$T" | ssh pmc-prod 'bash -s'; echo
for i in $(seq 1 20); do sleep 15
  B=$(curl -s https://pmc.digitalmatis.com/ | grep -o '/assets/index-[A-Za-z0-9_-]*\.js')
  [ -n "$B" ] && [ "$B" != "$B0" ] && { echo "nouveau $B"; exit 0; }
done
echo "bundle inchangé (normal si seul le backend a changé)"; exit 1
