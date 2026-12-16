# Stock Portfolio (모바일 로컬 전용)

개인 미국 주식 포트폴리오 관리 **Android 앱**. 서버 없이 모든 데이터를 휴대폰 안의 암호화된 SQLite DB 에 보관한다.
AWS(Lambda + DynamoDB + CloudFront) 로 운영하던 [stock-portfolio](https://github.com/JeongJB/stock-portfolio) 와 같은 기능을 제공한다.

## 기능

- 대시보드: 총액·당일 변동, 평가액·원금·평가손익·IRR·단순 수익률·현금, 보유 비중 트리맵(종목별 / 분류별),
  보유 종목 목록(휴대폰은 카드, 넓은 화면은 표), 이미지 저장(사진 폴더 Pictures/StockPortfolio)
- 종목 상세(종목을 누르면 열림): 수량·평단·손익·52주 위치, 분류(sector) 변경, 매수/매도·리밸런싱 계산·거래 내역 바로가기
- 거래 입력: 매수 / 매도 / 배당 / 입금 / 출금 → USD 현금 잔고·포지션 자동 반영
- 스냅샷: 원할 때 총평가액 박제(같은 날짜는 덮어쓰기) → 기간별 추이 그래프.
  앱을 열거나 돌아왔을 때 오늘 스냅샷이 없으면 자동 박제(설정에서 끌 수 있음, 시세 누락 시 건너뜀)
- 거래 내역: 휴대폰은 월별 카드 목록(누르면 상세·수정·삭제), 종류·종목·기간·메모 검색 필터,
  수정(잔고·포지션·실현 손익 재계산), 삭제(상태 역산)
- 월별/연별 실현 손익
- 화면 구성: 휴대폰은 하단 탭바(대시보드·거래 입력·거래 내역·스냅샷·손익), 설정은 오른쪽 위 톱니바퀴
- 설정: 한국투자증권 OpenAPI 키, 백업 내보내기(선택적 비밀번호 암호화), 복원 / AWS 데이터 가져오기
- 백업 알림: 백업한 적이 없거나, 마지막 백업 후 14일이 지났고 그 사이 데이터가 바뀌었으면 대시보드에 안내
- 화면 맨 위에서 아래로 당겨 새로고침 (대시보드는 시세 캐시 무시하고 재조회)

## 보안 모델

| 항목 | 방식 |
| --- | --- |
| 데이터 위치 | 휴대폰 내부 SQLite 한 곳. 서버·클라우드 DB 없음 |
| DB 암호화 | SQLCipher. 키는 최초 실행 시 무작위 생성되어 Android Keystore 기반 저장소에 보관 |
| 외부 통신 | 시세·환율 조회만 (한국투자증권 OpenAPI, 폴백 frankfurter.dev). 종목 코드만 보내고 수량·금액·거래는 전송하지 않음. HTTPS 전용(cleartext 차단) |
| 클라우드 백업 | Android 자동 백업·기기 간 전송 모두 차단 (`allowBackup=false`, `data_extraction_rules.xml`) |
| KIS API 키 | 암호화 DB 에만 저장. 백업 파일에 포함하지 않음 |
| 백업 파일 | 사용자가 직접 내보낼 때만 생성. 비밀번호 입력 시 AES-256-GCM (PBKDF2-SHA256 60만 회) |
| WebView 디버깅 | 릴리스 빌드에서 비활성 |

남는 위험: 잠금이 풀린 휴대폰을 남이 만지는 경우, 루팅·악성 앱, 비밀번호 없이 내보낸 백업 파일의 유출.
휴대폰 화면 잠금을 쓰고, 백업은 비밀번호를 걸어 두는 것을 권장한다.

## 설치 (최초 1회)

1. **서명 키 등록**: 업데이트 때 기존 앱 위에 덮어 설치되려면(= 데이터 유지) 항상 같은 키로 서명해야 한다.
   PC 에서 한 번 실행한다 (JDK·gh CLI 필요):
   ```bash
   ./scripts/create-signing-key.sh JeongJB/stock-portfolio-mobile
   ```
   만들어진 `release.jks` 와 비밀번호는 비밀번호 관리자 등에 따로 보관한다 (저장소에 커밋 금지).
2. `main` 에 푸시하거나 Actions 탭에서 `android` 워크플로를 수동 실행한다.
3. 휴대폰 브라우저/GitHub 앱에서 저장소의 **Releases** → 최신 `stock-portfolio-x.y.z.apk` 를 받아 설치한다
   ("출처를 알 수 없는 앱 설치" 허용 필요).
4. 앱 → **설정**에서 한국투자증권 appkey / appsecret 입력 → "연결 테스트".
5. (기존 AWS 데이터 이관) 웹앱 **거래 내역 → "모바일 앱으로 내보내기"** 로 받은 JSON 을
   앱 **설정 → 백업에서 복원** 으로 선택 → 내용 확인 후 "이 내용으로 교체".

서명 키 시크릿이 없으면 워크플로는 디버그 APK 만 Actions 아티팩트로 만든다. 디버그 키는 빌드마다 달라
업데이트 설치가 거부되므로(삭제 후 재설치 = 데이터 소실) 테스트 용도로만 쓴다.

## 백업 습관

데이터는 휴대폰에만 있다. 휴대폰 분실·초기화·앱 삭제 시 함께 사라지므로, 가끔 **설정 → 백업 내보내기**로
파일을 만들어 휴대폰 밖 안전한 곳에 보관한다. 기기를 바꿀 때도 백업 → 새 폰에서 복원.

## 개발

```bash
npm install
npm test            # 도메인·서비스·KIS·백업 단위 테스트 (vitest + sql.js)
npm run dev         # 브라우저 개발 모드 (sql.js + localStorage DB). KIS 는 CORS 로 막혀 시세 없음
npm run build       # dist/
npx cap sync android   # dist → android 프로젝트 반영 (Capacitor CLI 는 Node 24 이상)
```

APK 로컬 빌드는 Android SDK + JDK 21 환경에서 `cd android && ./gradlew assembleDebug`.

### 구조

```
src/
├── api/client.ts      # 화면이 쓰는 함수 (예전 HTTP API 와 동일 시그니처) → 로컬 서비스 호출
├── core/
│   ├── portfolio.ts   # 거래 적용·가중평균 단가·실현 손익·삭제 역산 (백엔드 Portfolio.java 이식)
│   ├── service.ts     # 평가 뷰·스냅샷·거래소 자동 탐색·10분 시세 캐시 (PortfolioApplicationService 이식)
│   ├── irr.ts         # XIRR / 단순 수익률
│   ├── market/kis.ts  # KIS 토큰·시세·환율, 주간장 EXCD 매핑, frankfurter 폴백
│   ├── db.ts          # SQLite 스키마 + Repository
│   ├── nativeDb.ts    # Android: @capacitor-community/sqlite (SQLCipher)
│   ├── sqljsDb.ts     # 테스트·브라우저 개발: sql.js
│   └── backup.ts      # 백업 직렬화·암호화·검증
├── pages/, components/ # UI (기존 웹앱에서 재사용)
android/               # Capacitor Android 프로젝트
```
