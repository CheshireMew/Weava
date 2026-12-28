<!-- readme-header:start -->

<p align="center">
  <img src="./assets/readme/logo.svg" width="64" alt="Weava">
</p>

<h1 align="center">Weava</h1>

<p align="center">
  <strong>콘텐츠에 집중해 한곳에서 글을 쓰고 발행하며 사이트를 관리하는 자체 호스팅 웹 프레임워크입니다.</strong>
</p>

<p align="center">
  <a href="./README.md">中文</a> · <a href="./README.en.md">English</a> · <a href="./README.ja.md">日本語</a> · <strong>한국어</strong> | <a href="./docs/authoring.md">문서</a> | <a href="./CONTRIBUTING.md">기여</a> | <a href="https://github.com/CheshireMew/Weava/issues">피드백</a>
</p>

<p align="center">
  <a href="https://x.com/0xCheshire" title="X"><img src="https://img.shields.io/badge/X-%400xCheshire-000000?logo=x&amp;logoColor=white" alt="X：@0xCheshire"></a>
  <a href="https://t.me/CheshireBTC" title="Telegram"><img src="https://img.shields.io/badge/Telegram-CheshireBTC-26A5E4?logo=telegram&amp;logoColor=white" alt="Telegram：CheshireBTC"></a>
  <a href="https://blog.blacknico.com/" title="Blog"><img src="https://img.shields.io/badge/Blog-blog.blacknico.com-2E7D32?logo=rss&amp;logoColor=white" alt="블로그：blog.blacknico.com"></a>
  <a href="https://blacknico.com/" title="Homepage"><img src="https://img.shields.io/badge/Home-blacknico.com-1F6FEB?logo=googlechrome&amp;logoColor=white" alt="홈페이지：blacknico.com"></a>
</p>

<p align="center">
  <a href="https://github.com/CheshireMew/Weava/stargazers"><img src="https://img.shields.io/github/stars/CheshireMew/Weava?style=flat" alt="GitHub Stars"></a>
  <a href="https://github.com/CheshireMew/Weava/forks"><img src="https://img.shields.io/github/forks/CheshireMew/Weava?style=flat" alt="GitHub Forks"></a>
  <a href="https://github.com/CheshireMew/Weava/blob/main/LICENSE"><img src="https://img.shields.io/github/license/CheshireMew/Weava?style=flat" alt="Repository License"></a>
</p>

<!-- readme-header:end -->

Weava로 블로그, 공식 홈페이지, 포트폴리오, 문서 사이트와 자료 디렉터리를 구축하고 관리할 수 있습니다. 브라우저의 관리 화면에서 글을 쓰고 미디어를 올려 미리 본 뒤 발행하거나 CLI/API로 콘텐츠 구조를 바꾸고 작업을 자동화하세요. 글과 설정은 별도의 사이트 디렉터리에 저장되므로 일상적인 업데이트 때마다 프로그램을 다시 빌드할 필요가 없습니다.

같은 버전의 프로그램과 관리 화면, 의존성은 한 번만 설치해 여러 사이트에서 공유할 수 있습니다. 각 사이트의 데이터베이스, 계정, 미디어, 설정은 따로 보관하고 사용할 버전도 개별 선택합니다. 아래에서 공용 프로그램 설치부터 첫 글 발행까지 살펴봅니다.

## 주요 기능

| 작업 | Weava가 제공하는 기능 |
| --- | --- |
| 글과 짧은 노트 작성 | 시각 편집과 Markdown 소스 편집, 표, 할 일 목록, 코드 블록. 노트는 따로 관리하고 타임라인에서 읽기 |
| 저장과 발행 | 자동 저장, 브라우저의 로컬 초안 복구, 여러 창의 충돌 비교, 수정본 미리보기, 예약 발행, 이전 공개 버전으로 복원 |
| 미디어와 사이트 관리 | 이미지 끌어 놓기, 업로드 이어서 하기, 미디어 그룹과 이미지 자르기, 사이트 소개, 추천 링크, 분류와 태그, 탐색 메뉴, 디자인, 광고 |
| 독자와 소통 | 뉴스레터 테마, 글 목차, 좋아요, 댓글과 답글, 방명록, 운영자 답변, 관리자 검토 |
| 콘텐츠 검색 지원 | 중국어 검색, 검색·공유 정보, RSS, 사이트맵, 기존 URL 리디렉션 |
| 방문 현황 파악 | 추이, 유입 경로, 기기, 지역, 방문자 동선, 실시간 접속과 CSV 내보내기 |
| 사이트 구축과 맞춤 개발 | 블로그, 홈페이지, 포트폴리오, 문서, 자료 디렉터리, 빈 템플릿. CLI/API로 콘텐츠 구조 설정, Astro/React로 전용 페이지 개발 |
| 이전과 유지 관리 | WordPress 콘텐츠, 미디어, 댓글, 통계 이전. 전체 백업, 과거 자료 보관, 다중 사이트 관리, 페이지와 SEO 차이를 확인하는 프로그램 업그레이드 |

위 기능은 사이트별 설정에 따라 켜집니다. 블로그와 데모 템플릿은 기본적으로 콘텐츠, 미디어, 방문 통계, 독자 상호작용 기능이 켜져 있습니다. 홈페이지, 포트폴리오, 문서 사이트, 자료 디렉터리는 앞의 세 기능이 켜져 있고, 빈 템플릿에는 계정, 설정, 유지 관리만 있습니다. 관리 화면에 노트 메뉴를 표시하려면 노트 유형도 설정해야 합니다. [기능 선택과 맞춤 개발](docs/shared-runtime.md#功能选择与专用开发)을 참고하세요.

사이트는 운영자 계정 하나로 관리합니다. 관리 화면은 글쓰기와 일상적인 운영에 집중하며 콘텐츠 구조와 템플릿은 [CLI/API](docs/interfaces.md)로 설정합니다. 비공개 콘텐츠, 미디어 접근 제어, 선택적 2단계 인증도 지원합니다. 사용법은 [사용 및 편집](docs/authoring.md)을 참조하세요.

## 새 사이트 만들기

현재 검증 플랫폼은 **Windows**입니다. Git, **Node.js 24.12~24.x**, **pnpm 12.4.2**가 필요합니다. 아래 명령은 Windows 기본 PowerShell 5.1 기준이며 스크립트는 PowerShell 7도 지원합니다. 현재는 소스 코드에서 프로그램을 준비합니다. `setup.ps1`은 고정된 버전의 의존성을 설치하고 전용 pnpm이 없으면 지정된 버전을 설치합니다.

먼저 PowerShell에서 공용 프로그램을 빌드하고 등록하세요.

```powershell
git clone https://github.com/CheshireMew/Weava.git
cd Weava
powershell -NoProfile -File .\scripts\setup.ps1
powershell -NoProfile -File .\scripts\run.ps1 build --output E:\WeavaRuntime\programs\weava-0.2.0
powershell -NoProfile -File .\scripts\install.ps1 -Program E:\WeavaRuntime\programs\weava-0.2.0 -Root E:\WeavaRuntime -SitesRoot E:\WeavaSites -BackupRoot E:\WeavaBackups
```

스크립트는 기본적으로 `D:\Tools\NodeJS\node.exe`를 사용하고 도구, 다운로드 캐시와 의존성을 D 드라이브에 둡니다. Node가 다른 곳에 있으면 `$env:WEAVA_NODE='node.exe의 전체 경로'`를 먼저 설정하고 설치 명령에 `-Node $env:WEAVA_NODE`를 추가하세요. 예시의 프로그램, 사이트, 백업 경로는 바꿔도 됩니다. 빌드 출력은 새 디렉터리를 사용해야 하며 기존 프로그램 버전을 덮어쓸 수 없습니다.

설치 후 같은 명령줄 도구로 블로그를 만들고 백그라운드 서비스를 시작한 뒤 계정 설정 링크를 생성합니다.

```powershell
E:\WeavaRuntime\weava.cmd site create my-site --template blog --theme newsletter --port 4322
E:\WeavaRuntime\weava.cmd --human site start my-site
E:\WeavaRuntime\weava.cmd --site my-site owner setup-link
```

`my-site`는 사이트 ID입니다. 데이터는 `E:\WeavaSites\my-site`에 저장됩니다. 템플릿에는 교체 가능한 예시 콘텐츠가 들어 있습니다. 다른 템플릿과 사용자 지정 경로는 [공용 프로그램과 여러 사이트](docs/shared-runtime.md)를 참조하세요. 서비스는 백그라운드에서 실행되므로 터미널을 닫아도 이용할 수 있습니다.

이제 첫 글을 발행하세요.

1. 마지막 명령이 반환한 일회용 설정 링크를 열고 웹에서 운영자 계정 이름과 비밀번호를 입력합니다. 링크의 유효 시간은 10분이며 만료되면 명령을 다시 실행하세요.
2. 새 계정으로 [로컬 관리 화면](http://127.0.0.1:4322/admin/)에 로그인해 글을 만들고 제목과 본문을 입력합니다.
3. 미리보기로 확인한 다음 발행을 누르고 변경 사항을 검토해 확정합니다.
4. [사이트 첫 화면](http://127.0.0.1:4322/)에서 공개된 글을 확인합니다.

글은 초안으로 자동 저장하며 발행을 확정해야 방문자에게 보이는 내용이 바뀝니다. 사이트 설정은 자동 저장 직후 적용됩니다. 블로그의 별도 노트 메뉴에서는 본문을 쓰고 바로 발행한 뒤 `/notes/` 타임라인에서 읽을 수 있습니다. 시각 편집과 소스 편집은 같은 Markdown 본문을 사용하며 이미지 여러 장을 끌어 놓을 수 있습니다. 지원 형식과 기존 본문의 변환 범위는 [사용 및 편집](docs/authoring.md)에 있습니다.

기본적으로 서비스는 로컬 연결만 받습니다. 외부에 공개하려면 도메인과 리버스 프록시를 설정하세요. 비밀번호 분실, 2단계 인증 복구, 자동 초기화는 [운영, 백업과 복구](docs/operations.md)를 참조하세요.

## 기존 사이트 이전

관리 화면의 백업 및 이전 메뉴에서 WordPress WXR XML을 가져올 수 있습니다. 파일을 선택하면 자동으로 검사하고 가져옵니다. 이전 옵션을 조정하려면 CLI를 사용하세요.

CLI는 오프라인 이전 방식을 사용합니다. `--dry-run`을 붙여도 먼저 대상 사이트를 중지해야 합니다. 다음은 사이트 중지 후 WXR 파일의 사전 검사만 하고 다시 시작하는 예입니다.

```powershell
E:\WeavaRuntime\weava.cmd site stop my-site
E:\WeavaRuntime\weava.cmd --site my-site migrate wxr --input E:\Exports\wordpress.xml --dry-run
E:\WeavaRuntime\weava.cmd --human site start my-site
```

사전 검사는 결과만 보고하며 저장하지 않습니다. 알 수 없는 플러그인 블록, 동적 블록, 쇼트코드는 편집기에서 확인한 뒤 공개하세요. 옛 URL, 오프라인 미디어, 과거 조회수, WP Statistics 데이터는 각각 별도의 이전 경로가 있습니다. [기존 사이트 이전](docs/migration.md)과 [WP Statistics 이전](docs/wordpress-statistics.md)을 참조하세요.

## 운영과 데이터

소스 저장소, 공용 프로그램, 사이트 데이터를 분리해 보관합니다. 사이트마다 전용 프로세스와 포트를 사용하고 디렉터리에 데이터베이스, 글, 미디어, 계정 설정, 통계와 전용 코드를 저장합니다. 백업은 인스턴스 전체 백업을 사용하세요. 방법은 [운영 문서](docs/operations.md)에 있습니다.

평소 설치한 도구에서 사이트를 조회하고 중지하거나 재시작합니다.

```powershell
E:\WeavaRuntime\weava.cmd site list
E:\WeavaRuntime\weava.cmd site inspect my-site
E:\WeavaRuntime\weava.cmd site stop my-site
E:\WeavaRuntime\weava.cmd --human site start my-site
```

**사이트 디렉터리**에 생성된 `start.bat`를 더블 클릭해도 됩니다. 안내 창이 닫힌 뒤에도 사이트는 계속 실행됩니다. 터미널에서 상태를 지켜보고 Ctrl+C로 중지하려면 `site start my-site --foreground`를 사용하세요. CLI는 기본적으로 스크립트나 외부 도구용 JSON을 반환합니다. `--human`은 사람이 읽을 수 있는 시작 안내를 표시합니다.

두 번째 사이트는 ID와 포트만 바꿔 기존 프로그램을 공유합니다. 사이트별로 버전이 고정되므로 새 프로그램을 추가해도 기존 사이트는 자동으로 업그레이드되지 않습니다. 업그레이드 전에 `site update my-site --to 프로그램ID --check`로 이전을 예행 연습하고 비로그인 페이지, URL, SEO 정보를 비교할 수 있습니다. 예상치 못한 차이가 있으면 전환을 차단합니다. 프로그램 등록, 실제 업그레이드, 복구, 부팅 시 실행, 리버스 프록시 설정은 [공용 프로그램과 여러 사이트](docs/shared-runtime.md)를 참조하세요.

## 개발

Astro는 방문자 페이지를, React는 관리 화면을 제공합니다. TypeScript 핵심 모듈이 콘텐츠, 수정 이력, 발행, 검색과 유지 관리를 담당하고 SQLite에 사이트 데이터를 저장합니다. 일반 방문자 페이지는 React 관리 화면이나 Lexical 편집기를 불러오지 않습니다.

의존성을 설치한 뒤 저장소 루트에서 별도 개발 사이트를 초기화하고 개발 서비스를 시작하세요.

```powershell
powershell -NoProfile -File .\scripts\run.ps1 --site E:\WeavaSites\dev-site init --demo --port 4323
powershell -NoProfile -File .\scripts\run.ps1 --site E:\WeavaSites\dev-site dev
```

개발 서비스는 터미널을 열어 둔 채 사용하고 Ctrl+C로 중지합니다. 소스 루트의 `start.bat`도 포그라운드 실행용입니다. `--site`로 초기화된 사이트를 지정하며 생략하면 `demo`를 선택합니다. 사이트 디렉터리의 백그라운드 실행 스크립트와 용도가 다릅니다.

프레임워크 코드를 바꾸면 프로그램을 다시 빌드해야 합니다. 사이트 전용 Astro/React 페이지는 사이트의 `custom` 디렉터리에 두고 `site build 사이트ID --apply`로 빌드해 적용합니다. 일상적인 편집과 발행에는 기존 프로그램을 사용합니다. 개발 검사, 대상별 테스트와 빌드 명령은 [기여 가이드](CONTRIBUTING.md), 전용 페이지와 SDK 사용법은 [공용 프로그램 문서](docs/shared-runtime.md)에 있습니다.

## 문서

| 주제 | 링크 |
| --- | --- |
| 글쓰기, 미디어, 발행 | [사용 및 편집](docs/authoring.md) |
| 설치, 다중 사이트, 전용 페이지 | [공용 프로그램과 여러 사이트](docs/shared-runtime.md) |
| 운영, 백업, 복구, 업그레이드 | [운영 문서](docs/operations.md) · [계정과 사이트 보호](docs/security.md) |
| 기존 사이트와 통계 이전 | [기존 사이트 이전](docs/migration.md) · [WP Statistics](docs/wordpress-statistics.md) |
| 방문 통계와 지역 데이터베이스 | [방문 통계](docs/analytics.md) |
| 맞춤 설정과 자동화 | [API와 CLI](docs/interfaces.md) · [API 참조](docs/api-reference.md) · [테마와 확장](docs/extensions.md) |
| 아키텍처와 유지 관리 기록 | [구조와 데이터](docs/architecture.md) · [구현 기록](docs/implementation.md) · [개선 계획과 검증 기록](docs/completion-plan.md) |

## Star History

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CheshireMew/Weava/star-history/star-history-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/CheshireMew/Weava/star-history/star-history.svg">
  <img alt="GitHub Star History" src="https://raw.githubusercontent.com/CheshireMew/Weava/star-history/star-history.svg">
</picture>

## 라이선스와 제3자 리소스

프레임워크는 **AGPL-3.0-only**를 따릅니다. [LICENSE](LICENSE)와 [NOTICE](NOTICE)를 참조하세요. 운영자의 글, 업로드 파일, 통계와 비공개 설정은 소스 코드와 함께 배포하지 않습니다. 저장소에 기본 표지 사진 8장과 썸네일 16장이 들어 있으며 [리소스 목록](apps/web/public/default-covers/sources.json)에 저자, 출처와 라이선스가 명시되어 있습니다.

제3자 의존성에는 각각의 라이선스가 적용됩니다. [의존성 고지](docs/dependencies.json)를 참조하세요. 통계의 세계 지도는 [Natural Earth의 퍼블릭 도메인 국경 데이터](https://www.naturalearthdata.com/about/terms-of-use/)를 관리 화면에 사용합니다. 지역 조회 기능은 선택 사항이며 별도로 내려받은 [DB-IP Lite](https://db-ip.com/db/lite.php) 데이터에 CC BY 4.0에 따른 출처 표기를 유지합니다. 전체 출처는 NOTICE에 있습니다.
