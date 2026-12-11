#!/usr/bin/env bash
# 릴리스 서명 키를 1회 생성하고 GitHub Secrets 4개를 등록한다.
# 필요: JDK(keytool), gh CLI (gh auth login 완료), openssl
#
#   ./scripts/create-signing-key.sh <owner/repo>
#
# 생성된 release.jks 는 안전한 곳(비밀번호 관리자 등)에 따로 보관하세요.
# 이 키를 잃어버리면 이후 업데이트는 "삭제 후 재설치"(= 앱 데이터 소실)만 가능하므로,
# 그 경우엔 먼저 앱에서 백업을 내보낸 뒤 재설치하고 복원하면 됩니다.
set -euo pipefail

repo="${1:?사용법: $0 <owner/repo>}"
out="${KEYSTORE_OUT:-./release.jks}"
alias="stockportfolio"

if [[ -e "$out" ]]; then
  echo "이미 $out 가 있습니다. 덮어쓰지 않습니다." >&2
  exit 1
fi

pass="$(openssl rand -base64 24 | tr -d '/+=')"

keytool -genkeypair -v \
  -keystore "$out" -storetype PKCS12 \
  -alias "$alias" -keyalg RSA -keysize 4096 -validity 36500 \
  -storepass "$pass" -keypass "$pass" \
  -dname "CN=Stock Portfolio, O=Personal, C=KR"

base64 < "$out" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 --repo "$repo"
printf '%s' "$pass" | gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$repo"
printf '%s' "$pass" | gh secret set ANDROID_KEY_PASSWORD --repo "$repo"
printf '%s' "$alias" | gh secret set ANDROID_KEY_ALIAS --repo "$repo"

echo
echo "완료: $repo 에 시크릿 4개를 등록했습니다."
echo "키 파일: $out  (비밀번호: $pass)"
echo "두 가지 모두 안전한 곳에 보관하세요. 저장소에는 절대 커밋하지 마세요."
