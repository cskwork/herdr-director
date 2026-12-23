# Windows 계층

원본 Director는 POSIX(파일 잠금, 폴더 파일 디스크립터, `ps`, `/tmp`, `bash`)에 기대고 있어 Windows에서 실행되지 않습니다. 원본 코드를 고쳐 쓰는 대신 그 아래에 얇은 층을 끼웁니다. 원본이 새로 나와도 `ko/sync.sh`가 다시 연결합니다.

| 파일 | 역할 |
| --- | --- |
| `mods/director/win.js` | 화면 코드가 쓰는 Herdr 함수를 감쌉니다. `C:\` 경로를 `C:/`로, `bash`와 `python3`을 실제 프로그램으로 바꿉니다. Windows가 아니면 원래 함수를 그대로 내보냅니다 |
| `mods/director/win/py.py` | 모든 `director-*` 명령을 실행하는 입구. `compat.py`를 먼저 적용합니다 |
| `mods/director/win/compat.py` | `fcntl`, `dir_fd`, `O_NOFOLLOW`, `ps`, 셔뱅 실행을 Windows API로 구현합니다 |
| `mods/director/win/shell.rc` | 리드 터미널. Git Bash 하나 안에서 리드를 실행합니다. bash를 한 번 더 띄우면 Herdr가 에이전트를 찾지 못합니다 |
| `mods/director/win/setup.py` | 이 PC의 Python과 Git 위치, `director-*` 실행 파일을 `data/director/win`에 만듭니다 |
| `win/apply.mjs` | 원본에서 바꿀 줄의 목록. 줄을 찾지 못하면 멈춥니다 |
| `win/install.sh` | 설치 입구. 실제 설치는 원본 `install.sh`가 합니다 |

## 테스트

```bash
node --test win/win.test.mjs                      # 어느 OS에서나
python -m pytest win/test_compat.py               # Windows
PYTHONPATH=win python -X utf8 mods/director/win/py.py -m pytest -p pytest_compat tests   # 원본 테스트를 Windows에서
```

마지막 명령은 Windows에서 일부가 실패합니다. 심볼릭 링크 권한, `--link`와 `--hooks`, 이름에 `"`가 든 폴더, 2026년 이전 설치본 이전처럼 Windows에 해당하지 않는 경우입니다.
