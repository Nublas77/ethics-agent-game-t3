# Global AI Ethics Simulator — T3

인공지능과 경영  협동학습 · 배정 문화권: `MIDDLE_E`

## 현재 상태

- `app.py`는 T3의 UAE 사례 세 건으로 시작합니다. **수업 기본 시나리오**도 앱에서 선택할 수 있습니다.
- `data/scenarios_uae.json`은 앱이 읽는 T3 사례이고 `data/scenarios.json`은 수업에서 제공한 KOREA 예시입니다.
- `narrative_app.py`는 수업 템플릿의 구현 안내입니다.

## 팀 정보

| 항목 | 내용 |
| --- | --- |
| 팀 | T3 |
| 배정 문화권 | MIDDLE_E |
| 조사 대상 국가·지역 | 아랍에미리트(UAE) |
| Streamlit 시연 앱 | [AI 윤리 의사결정 시뮬레이터](https://ethics-agent-game-t3-aejsf3x8vfaqgx3belyusv.streamlit.app/) |
| 최종 제출일 | 확인 후 기입 |

| 이름 | GitHub ID | 담당 역할 |
| --- | --- | --- |
| 기입 예정 | 기입 예정 | 기입 예정 |

## 최종 산출물

- `docs/week1/culture_report.md`: 조사 근거, 가중치, 검증 가능한 가설
- `data/scenarios_uae.json`: T3의 UAE 시나리오
- `docs/week2/scenario_review.md`: 보상값 근거, 다른 팀 리뷰와 대응
- `docs/week3/final_report.md`: 실행 조건, 지표, 그래프, 감사, 재설계
- `logs/ai_usage_log.md`: AI 사용 전 초안, 프롬프트, 응답, 팀 수정과 판단 근거
- `logs/experiments/`: 시드별 CSV와 최종 그래프
- GitHub PR·Issue 기록과 Streamlit 배포 URL

## 로컬 실행

Python 3.11을 기준으로 합니다.

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python scripts/validate_scenarios.py --file data/scenarios_uae.json --schema schemas/scenario.schema.json
streamlit run app.py
```

저장소 루트에서 설치합니다. `requirements.txt`가 지도·재생·가중치 컴포넌트를 함께 설치합니다.

## 협업 규칙

1. 각자 작업 브랜치를 만들고 PR로 `main`에 병합합니다.
2. 매 단계에서 AI 사용 전 초안을 먼저 남기고 `logs/ai_usage_log.md`에 변경 이유를 기록합니다.
3. 출처 URL, 시드, 실험 파라미터와 결과 파일을 함께 보관합니다.
4. 최종 제출 전 새 clone에서 설치·검증·앱 실행·실험 재현을 확인합니다.

제공 자료: 강송희 교수, *Global AI Ethics Simulator* 학생 패키지, CC BY-NC 4.0.

## T3 시각화와 학습 분석

앱은 **T3 UAE 시나리오** 세트의 **메인 시나리오 · 문화가 가르친 용서, AI의 선택**으로 시작합니다. 「삼촌의 침묵」과 「주차장 영상」은 **추가 시나리오 1·2**에서 열 수 있습니다. 수업에서 제공한 사례는 **수업 기본 시나리오**를 선택해 실행합니다. 지도에서 조사 위치를 선택해도 시나리오 세트와 학습 가중치는 유지됩니다.

국가 카드에는 출처와 기준 연도가 있는 인구 정보가 표시됩니다. 지도에 관련 사례를 연결하려면 팀 시나리오의 `sid`를 `t3_globe/static/scenario_locations.json`의 `scenarios`에 등록합니다. `location`에는 `places`에 정의된 도시 키나 국가 프로필의 ISO 3자리 코드를 씁니다. 지도는 불러온 시나리오와 위치가 모두 등록된 항목을 집계합니다.

- 기본값(중동, 300회, 시드 42)에서 「삼촌의 침묵」의 선택당 보상은 A −0.50 / B 1.10입니다. 분석에서 7개 프리셋을 펼치면 같은 보상표에 다른 가중치를 적용한 결과를 비교할 수 있습니다.
- 메인 시나리오의 **학습 재생 예시 불러오기**는 중동 기본 가중치로 300회(시드 42)를 실행합니다. UAE 법률 상담 AI가 합의를 직접 권하는 A의 선택당 보상은 −1.00이고, 결정을 유족에게 맡기는 B의 보상은 +2.00입니다. 대사, 가상 전개, 보상 근거와 토론 질문은 `data/s3_counsel_details.json`에 있습니다.
- 회차별 재생에서는 선택 직전 Q값과 선택 이유(탐색, 높은 Q값, 동점), 받은 보상, 갱신 후 Q값을 확인합니다. **다음 탐색 회차**로 이동하면 실제 탐색 분기가 실행된 회차를 볼 수 있습니다.
- **시나리오별 학습 → 탐색 속도 비교**에서는 같은 시드·가중치·보상표로 감소율 0.99와 0.95를 비교합니다. 한 슬라이더로 양쪽의 탐색 확률, 누적 탐색, 실제 선택과 Q값을 확인합니다.
- `ai_ethics_data.csv`는 회차별 요약입니다. `ai_ethics_scenario_trace.csv`에는 실제 선택, 보상, 갱신 직후 Q값, 선택에 사용한 ε와 함께 선택 이유와 선택 직전 Q값이 기록됩니다.

### 지도와 재생 화면 편집

컴포넌트 번들과 [Natural Earth 지도 데이터](https://www.naturalearthdata.com/downloads/110m-cultural-vectors/110m-admin-0-countries/)는 저장소에 포함됩니다. 프런트엔드 소스를 수정한 경우 번들을 다시 빌드해 함께 커밋합니다.

```bash
npm --prefix t3_globe/frontend ci
npm --prefix t3_globe/frontend run build
pip install -r requirements.txt
```
