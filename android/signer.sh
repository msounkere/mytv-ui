#!/usr/bin/env bash
# Signe l'APK release de mytv (US-49 CA6) avec une cle PKCS12, sur l'atelier ou en CI.
#
#   android/signer.sh <apk-non-signe> <cle.p12> <fichier-mot-de-passe> [alias] [apk-signe]
#
#   alias      : alias de la cle dans le PKCS12 (defaut : mytv)
#   apk-signe  : defaut : a cote de l'entree, « -non-signe » / « -unsigned » retire du nom
#
# Sur l'atelier :
#   android/signer.sh mytv-android-non-signe.apk \
#     /home/claude/.mytv-android/mytv-release.p12 /home/claude/.mytv-android/motdepasse.txt mytv
#
# Le mot de passe n'est jamais passe en argument ni affiche : apksigner le lit dans le fichier
# (file:...) ; la cle a le meme mot de passe que le magasin PKCS12. Outils : zipalign et
# apksigner des build-tools Android, trouves par ANDROID_HOME, ANDROID_SDK_ROOT,
# android/local.properties (sdk.dir) ou le PATH.
set -euo pipefail

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[ $# -ge 3 ] && [ $# -le 5 ] || usage

entree=$1
cle=$2
motdepasse=$3
alias=${4:-mytv}
sortie=${5:-}

for f in "$entree" "$cle" "$motdepasse"; do
  [ -r "$f" ] || { echo "signer.sh : fichier illisible : $f" >&2; exit 1; }
done
if [ -z "$sortie" ]; then
  base=$(basename "$entree" .apk)
  base=${base%-non-signe}
  base=${base%-unsigned}
  sortie="$(dirname "$entree")/$base.apk"
fi
[ "$(readlink -f "$sortie")" != "$(readlink -f "$entree")" ] || { echo "signer.sh : la sortie ecraserait l'entree" >&2; exit 1; }

# Build-tools les plus recents contenant apksigner.
trouver_build_tools() {
  local sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
  if [ -z "$sdk" ]; then
    local props
    props="$(dirname "$0")/local.properties"
    [ -r "$props" ] && sdk=$(sed -n 's/^sdk\.dir=//p' "$props" | tail -1)
  fi
  if [ -n "$sdk" ] && [ -d "$sdk/build-tools" ]; then
    local d
    d=$(ls -1 "$sdk/build-tools" | sort -V | tail -1)
    [ -n "$d" ] && [ -x "$sdk/build-tools/$d/apksigner" ] && { echo "$sdk/build-tools/$d"; return; }
  fi
  command -v apksigner >/dev/null && { dirname "$(command -v apksigner)"; return; }
  echo "signer.sh : apksigner introuvable (ANDROID_HOME ?)" >&2
  exit 1
}
bt=$(trouver_build_tools)

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Alignement (16 Ko pour les bibliotheques natives, exige par Android 15+), puis signature v2/v3.
"$bt/zipalign" -P 16 -f 4 "$entree" "$tmp/aligne.apk"
"$bt/apksigner" sign \
  --ks "$cle" --ks-type PKCS12 --ks-key-alias "$alias" \
  --ks-pass "file:$motdepasse" \
  --out "$tmp/signe.apk" "$tmp/aligne.apk"
"$bt/apksigner" verify "$tmp/signe.apk"
mv "$tmp/signe.apk" "$sortie"
echo "APK signe : $sortie"
