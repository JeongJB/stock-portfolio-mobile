# CLAUDE.md

> 이 저장소의 모든 마크다운 문서·답변은 **한국어**로 작성한다 (코드 식별자, 명령어, 라이브러리 이름은 영어 유지).

## 개요

1인용 미국 주식 포트폴리오 **Android 로컬 전용 앱**. Capacitor 9 + React 19 + Vite + TypeScript, 데이터는 휴대폰 내부
SQLite(SQLCipher 암호화). 서버 없음. 원본은 AWS 서버리스 버전 `JeongJB/stock-portfolio` 이며 도메인 로직은 그 백엔드
(Java)를 `src/core/` 로 1:1 이식했다 — 산식·반올림(Money scale 4 / Quantity scale 6, HALF_UP)·오류 조건을 바꿀 땐
원본과의 차이를 의식적으로 결정한다.

## 명령

```bash
npm test               # vitest (src/**/*.test.ts, sql.js 메모리 DB)
npx tsc -b             # 타입 체크
npm run build          # dist/
npx cap sync android   # Capacitor CLI 는 Node >= 24 (낮으면 npx -y node@24 node_modules/@capacitor/cli/bin/capacitor sync android)
```

APK 는 GitHub Actions(`.github/workflows/android.yml`)가 빌드한다. 서명 키는 GitHub Secrets 4개
(`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`).
키를 바꾸면 업데이트 설치가 거부되어 사용자 데이터가 사라진다 — 절대 임의로 교체하지 않는다.

## 설계 원칙

- **로컬 전용**: 서버·클라우드 동기화 추가 금지. 외부 통신은 KIS 시세/환율 + frankfurter 폴백뿐.
- **화면 ↔ 로직 경계**: 화면은 `src/api/client.ts` 의 함수만 호출한다 (react-query). 실제 로직은 `src/core/service.ts`.
- **저장**: 모든 숫자는 TEXT(10진 문자열). 거래는 append-only, 현금·포지션은 파생 캐시(`account`, `positions`)로
  거래와 같은 트랜잭션에서 갱신. `Repository` 는 `SqlDb` 인터페이스만 의존 (Android: `nativeDb.ts`, 테스트: `sqljsDb.ts`).
- **스키마 변경**: `db.ts` 의 `SCHEMA` 는 `CREATE ... IF NOT EXISTS` 만 쓴다. 기존 사용자 DB 가 있으므로 컬럼 추가 등은
  별도 마이그레이션 단계를 만들고, 백업 형식(`backup.ts`, version)도 함께 검토한다.
- **비밀값**: KIS 키·토큰은 `kv` 테이블(암호화 DB)에만. 백업 파일·로그·커밋에 넣지 않는다.
- **시간대**: KST 고정(UTC+9). 스냅샷 날짜·시세 캐시 슬롯·주간장 판정 모두 `src/core/time.ts`.
