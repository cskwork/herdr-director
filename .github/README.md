# Director 한국어판

[leo-kling/herdr-director](https://github.com/leo-kling/herdr-director)의 화면을 한국어로 보여 주고 Windows에서도 실행되게 한 포크입니다. 기능은 원본과 같고, [역할별 기본값](#역할별-모델과-추론-수준-기본값) 하나만 더했습니다. 기능 설명은 [원본 README](../README.md)(영어)를 보십시오.

## 설치

Herdr, Git 2.31 이상, Python 3.9 이상이 필요합니다. Director는 로컬 공간에서만 열립니다.

```bash
git clone https://github.com/cskwork/herdr-director.git
cd herdr-director
./install.sh
```

기본 브랜치가 한국어판인 `ko`입니다. 원본 Director를 이미 설치했다면 이 폴더에서 `./install.sh`를 실행하면 한국어판으로 바뀝니다. 설정과 티켓은 그대로 남습니다. 원본으로 돌아가려면 원본 저장소 폴더에서 `./install.sh`를 실행하십시오.

> [!IMPORTANT]
> 원본의 기본값에서 에이전트는 승인 요청과 샌드박스 없이 명령을 실행합니다. 첫 요청 전에 **설정 → 권한**을 **먼저 묻기**로 바꿀 수 있습니다.

### Windows

원본은 macOS와 Linux만 지원합니다. 이 포크는 Windows 11의 Herdr 앱에서도 실행됩니다. [Git for Windows](https://gitforwindows.org)와 [python.org의 Python](https://www.python.org/downloads/windows/)을 설치한 뒤 **Git Bash**에서 `./install.sh` 대신 아래 명령을 실행하십시오.

```bash
win/install.sh
```

- **업데이트:** 열려 있는 Director 탭을 모두 닫고 `git pull && win/install.sh`를 실행하십시오. 탭이 열려 있으면 앱의 업데이트 버튼도 “나중에 다시 시도”로 끝납니다. Windows는 사용 중인 폴더를 한 번에 바꿔치기할 수 없기 때문입니다.
- **터미널에서 쓰는 명령:** `director-ticket` 같은 명령은 `~/.config/herdr-app/data/director/win/bin`에 있습니다. 리드와 개발자에게는 자동으로 연결됩니다.
- **지원하지 않는 옵션:** `--link`, `--hooks`, `--upgrade`, `--migrate`, 그리고 `config.json`의 `"feed_bottom_codex": true`. 이 설정을 켜면 Codex 개발자가 시작되지 않습니다.
- **설치 폴더 이름:** 사용자 폴더 이름에 `'`, `[ ]`, `{ }`, `%`, `$` 같은 기호가 있으면 설치하지 않고 멈춥니다. 프로젝트 폴더 이름에는 써도 됩니다.
- **파일 권한:** 원본은 설정 파일을 본인만 읽을 수 있는지 검사합니다. Windows에서는 이 검사가 항상 통과합니다. 공용 폴더가 아니라 사용자 폴더 안에서 쓰십시오.
- **재부팅한 뒤:** 리드 터미널이 PowerShell로 돌아오므로 **리드 시작**이 되지 않을 수 있습니다. 그때는 Director 탭을 닫고 다시 여십시오. 티켓은 그대로 남고, 리드의 대화는 새로 시작합니다.

Python 3.12, Git 2.5x, Claude Code와 Codex로 확인했습니다. 구조와 테스트 방법은 [win/README.md](../win/README.md)에 있습니다.

## 번역되는 것과 되지 않는 것

- Director의 버튼, 메뉴, 상태, 설명, 오류 문구를 한국어로 표시합니다.
- 티켓 제목, 댓글, 결정 질문처럼 사람이나 에이전트가 쓴 글은 그대로 둡니다. 다만 글이 화면 문구와 같거나 같은 형식이면(예: `Settings`, `Effort: high`, `Open · close`) 전체나 일부가 한국어로 보일 수 있습니다. 저장된 내용은 바뀌지 않습니다.
- 변경 기록의 본문, Herdr 알림, 터미널 출력, `director-*` 명령의 출력은 영어입니다.
- 리드가 한국어로 답하게 하려면 프로젝트의 `CLAUDE.md`나 `AGENTS.md`에 “한국어로 답하고 티켓과 결정도 한국어로 쓴다”라고 적으십시오.

## 역할별 모델과 추론 수준 기본값

원본은 `config.json`의 실행 명령을 리드와 Dev가 함께 씁니다. 이 포크에서는 `role_defaults`로 역할과 엔진마다 기본값을 따로 정합니다.

```json
{
  "role_defaults": {
    "lead": { "claude": { "model": "opus", "effort": "high" } },
    "dev": { "claude": { "model": "opus", "effort": "medium" } }
  }
}
```

파일은 `~/.config/herdr-app/data/director/config.json`입니다. 실행 옵션, 프로젝트 설정, `role_defaults`, 실행 명령에 적은 값 순서로 먼저 있는 값을 씁니다. 설정 창에서 **기본값**을 고르면 `role_defaults`를 따릅니다.

## 원본 업데이트를 따라가는 방식

GitHub Actions가 6시간마다 원본의 새 릴리스를 확인합니다. 새 릴리스가 있으면 원본 파일을 통째로 바꾸고, 한국어 계층과 Windows 계층을 다시 연결하고, 테스트를 통과하면 `ko` 브랜치와 버전 태그를 올립니다. 그 뒤 Director의 **업데이트 확인** 버튼에 새 버전이 나타납니다. 새로 생긴 문구는 사전에 추가하기 전까지 영어로 보입니다. 누락된 문구는 Actions 실행 요약에 나옵니다. 새 버전의 변경 기록은 업데이트한 뒤에 보입니다.

원본 파일에서 바뀌는 것은 `mods/director/*.js` 7개의 gpui import 줄, `components.js`에 추가한 한 줄, `role_defaults`를 읽는 `main.js`와 `bin/director-dev`의 몇 줄, 그리고 Windows를 위해 `win/apply.mjs`에 적어 둔 줄뿐입니다. Windows를 위한 줄은 macOS와 Linux의 동작을 바꾸지 않습니다. 원본이 그 자리를 바꾸면 동기화가 멈추고, `ko/apply.mjs`나 `win/apply.mjs`를 새 원본에 맞게 고쳐야 합니다.

| 파일 | 역할 |
| --- | --- |
| `mods/director/ko.js` | 글자를 화면에 그리는 순간 한국어로 바꿉니다 |
| `mods/director/ko-strings.js` | 번역 사전 |
| `ko/apply.mjs` | 원본 파일의 import 경로를 `ko.js`로 연결하고 `role_defaults`를 읽는 줄을 넣습니다 |
| `win/apply.mjs` | 원본 파일을 Windows 계층(`mods/director/win.js`, `mods/director/win/`)에 연결합니다 |
| `ko/sync.sh` | 원본의 최신 릴리스를 반영합니다. 직접 실행해도 됩니다 |
| `ko/UPSTREAM` | 마지막으로 반영한 원본 커밋 |

번역을 고치려면 `ko-strings.js`를 수정하고 `node --test ko/ko.test.mjs`를 실행하십시오. 번역만 바뀐 경우 버전 번호가 같아 업데이트 버튼에 나타나지 않습니다. `git pull && ./install.sh`로 설치하십시오.

원본과 이 포크는 모두 [MIT 라이선스](../LICENSE)입니다.
