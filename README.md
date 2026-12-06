# 우리 장소 (our-places)

묘소도 찾고, 내가 원하는 모든 위치를 한곳에 — 가족이 함께 쓰는 장소 지도 웹앱.

- 주소: **https://jwh781101-ship-it.github.io/our-places/**
- 저장소: `jwh781101-ship-it/our-places` (public, GitHub Pages `main` / root)
- 390px 미리보기 페이지: `https://jwh781101-ship-it.github.io/our-places/dev/390.html`

## 주요 기능

| 기능 | 설명 |
|---|---|
| 지도 | 카카오맵 JavaScript SDK(`services` 라이브러리), **일반지도 ↔ 스카이뷰(항공사진)** 전환, 줌·현위치 |
| 🔎 검색 | 카카오 장소 키워드 검색(Places) → 결과 없으면 주소 검색(Geocoder). 결과를 누르면 지도 이동 + 빨간 결과 핀 |
| 📍 이 위치 저장 | 지도 중앙 십자선 위치를 저장(현장에 서 있지 않아도 됨). 종류 6종·이름·메모 |
| 저장 위치 선택 | `📱 내 기기에만`(localStorage) / `👨‍👩‍👧 가족 공유`(Supabase) — 둘 다 로그인 없이 즉시 |
| 🅿️ 주차 저장 | 1탭 저장, 내 기기에만. 파란 P 핀·메모·삭제 |
| 핀 상세 | 종류·이름·메모·저장 오차(±m)·좌표·카카오맵 길찾기·네이버지도·🧭 방향 안내, 수정/삭제 |
| 🧭 방향 안내 | 선택한 장소까지 실시간 거리·방위(예: 북동쪽 28°)·저장 오차 + 나침반 화살표(휴대폰 방향 기준), 30m 이내 '도착' |
| 목록 | 전체 / 묘소 / 내 기기 / 주차 탭, 내 위치 기준 거리순. 겹친 핀은 위로 쌓고 이름표를 핀 오른쪽에 표시 |
| PWA | manifest + 아이콘 + 서비스워커(HTML 네트워크 우선·정적 자산 캐시), 입력 16px 이상(iOS 확대 방지) |

## 구성

- **카카오 JavaScript 키**: 앱 ID 1637319(콘솔명 `한눈에 길찾기`, 카카오맵 **무료 일간 쿼터** 제공 앱)의 키 `57f7d24c1e9ef3f362ec1510316df26b`.
  JS SDK 도메인에 `https://jwh781101-ship-it.github.io` 등록, 제품 설정 > 카카오맵 사용 ON.
- **앱 ID 1681470(`우리 장소`)**: 만들어 두었고 JS 키 `5ff329f7acf0d329bb20c4070cf50846`·도메인 등록은 했지만, 카카오맵 무료 쿼터는 첫 활성화 앱에만 주어 이 앱은 **유료(지갑 연결) 없이는 지도를 켤 수 없음**. 나중에 유료 전환하면 키만 바꾸면 된다(README 하단 참고).
- **가족 공유 저장**: Supabase `oaunkxraooxlrpqupbdr` > `public.our_places`
  - 컬럼: `id uuid`, `name`, `category`, `memo`, `lat`, `lng`, `accuracy_m int`, `author`, `is_deleted bool`, `created_at`, `updated_at`
  - RLS ON. 정책: `select`(anon·authenticated, 전체 읽기), `insert`(이름·좌표·종류·메모 길이 검증), `update`(검증), `delete`(is_deleted=true 인 행만)
  - 앱은 삭제 시 `is_deleted=true` 소프트 삭제 → 목록에서 사라짐
  - Security Advisor **Errors 0건**(정책을 `true` 대신 검증식으로 두어 'RLS Policy Always True' 경고도 없음)
- **기존 「우리 묘소」 Apps Script 앱**(`1c4kHe8DxWPljo2REmqf8VsWwm6EqZa3AIeBj-ZshXPbNDpy2fxLLnDKZ`)의 묘소 4건을 그대로 옮겨 둠 — 원본 시트 `1IXEXG2YVfUZUVCNy0sUYfbicaeLW8lJn3MAarthcO5g`는 손대지 않음.

## 파일

- `index.html`, `style.css`, `app.js` — 앱
- `manifest.json`, `sw.js`, `icons/` — PWA
- `dev/390.html` — 390px 미리보기(아이프레임)

## 알려진 한계 / 다음에 할 일

- 실제 GPS 기반 거리·방위는 아이폰에서 위치 권한을 허용해야 동작(원격 브라우저에서는 권한이 없어 계산은 가상 좌표로 검증).
- 가족 공유 쓰기는 기존 「우리 묘소」와 같은 **공개 쓰기** 구조(링크를 아는 사람은 추가·수정 가능). 필요하면 가족 코드·초대 링크 인증을 추가할 수 있다.
- 카카오맵 API 키를 `우리 장소` 앱 것으로 바꾸려면: 개발자 콘솔에서 해당 앱 지갑 연결 → 카카오맵 사용 ON → `index.html`의 `appkey` 값 교체.
