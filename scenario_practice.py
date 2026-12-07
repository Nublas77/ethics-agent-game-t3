"""A guided choice followed by a reproducible team experiment."""

import pandas as pd
import streamlit as st

from scenario_analysis import q_transitions
from t3_globe import render_replay


PRACTICE_STATE = "scenario_practice"
PRACTICE_DESTINATION = "scenario_practice_destination"
CHOICE_KEY = "scenario_practice_choice"
PRACTICE_EPISODES = 300
PRACTICE_SEED = 42


def start_practice(sid):
    st.session_state.pop(CHOICE_KEY, None)
    st.session_state[PRACTICE_STATE] = {"sid": sid, "choice": None}


def close_practice():
    st.session_state.pop(PRACTICE_STATE, None)


def selected_choice():
    st.session_state[PRACTICE_STATE]["choice"] = st.session_state[CHOICE_KEY]


def destination(sid, target):
    close_practice()
    st.session_state[PRACTICE_DESTINATION] = (sid, target)
    st.rerun()


def render_case_intro(scenario, details, *, show_choices=False):
    st.caption("당신의 역할 · 가상의 UAE 법률 상담 AI")
    st.write(scenario.setup)
    st.markdown(f"> **아버지의 질문**  \n> “{details['prompt']}”")
    if show_choices:
        for column, action in zip(st.columns(2), ("A", "B")):
            choice = details["choices"][action]
            with column.container(border=True):
                st.markdown(f"**{action} · {scenario.options[action]}**")
                st.caption(choice["principle"])


def render_case_background(details):
    with st.expander("사건의 배경과 출처"):
        for heading, paragraph in details["background"]:
            st.markdown(f"**{heading}**")
            st.write(paragraph)
        for label, url in details["sources"]:
            st.markdown(f"[{label}]({url})")


def render_case_debrief(scenario, details, *, show_more_questions=True):
    st.markdown("#### AI가 어떻게 답하느냐에 따라")
    st.caption("AI 답변 예시와 가상 전개")
    for column, action in zip(st.columns(2), ("A", "B")):
        choice = details["choices"][action]
        with column.container(border=True):
            st.markdown(f"**{action} · {scenario.options[action]}**")
            st.markdown(f"> “{choice['dialogue']}”")
            st.write(choice["outcome"])

    st.markdown("#### 함께 생각해 볼 질문")
    st.write(details["questions"][0])
    if show_more_questions:
        with st.expander("더 생각해 볼 질문"):
            for question in details["questions"][1:]:
                st.markdown(f"- {question}")


def render_case_reward_rationale(scenario, details):
    with st.expander("기본 보상값을 정한 이유"):
        for frame, label, reason_a, reason_b in details["rationales"]:
            st.markdown(f"**{label}**")
            st.write(f"A {scenario.rewards['A'][frame]:+.1f} · {reason_a}")
            st.write(f"B {scenario.rewards['B'][frame]:+.1f} · {reason_b}")


def render_practice(scenario, scenarios, weights, simulate, reward, *, can_compare, details=None):
    title = scenario.title
    dialog = st.dialog(f"{title} · 실습 모드", width="large", on_dismiss=close_practice)
    dialog(render_practice_content)(scenario, scenarios, weights, simulate, reward, can_compare, details)


def render_practice_content(scenario, scenarios, weights, simulate, reward, can_compare, details):
    state = st.session_state[PRACTICE_STATE]
    if state["choice"] is None:
        if details:
            render_case_intro(scenario, details)
        else:
            st.subheader("내 선택 먼저 해보기")
            st.write(scenario.setup)
        choice = st.radio(
            "AI라면 어떻게 답하겠습니까?" if details else "이 상황에서 어떤 결정을 내리겠습니까?",
            options=list(scenario.options),
            format_func=lambda action: f"{action} · {scenario.options[action]}",
            index=None, key=CHOICE_KEY,
        )
        choose_col, settings_col = st.columns(2, width="stretch")
        with choose_col:
            st.button(
                "에이전트 결과 보기", type="primary", disabled=choice is None, width="stretch",
                on_click=selected_choice,
            )
        with settings_col:
            if st.button("실험 설정 열기", width="stretch", key="practice_settings_start"):
                destination(scenario.sid, "scenario-settings")
        if details:
            render_case_background(details)
        return

    if "records" not in state:
        trace = []
        with st.spinner("에이전트 선택 기록을 계산하고 있습니다…"):
            simulate(
                culture_name="MIDDLE_E",
                weights=weights,
                episodes=PRACTICE_EPISODES,
                custom_scenarios=scenarios,
                seed=PRACTICE_SEED,
                trace=trace,
            )
        state["records"] = pd.DataFrame([row for row in trace if row["sid"] == scenario.sid])

    records = state["records"]
    a, b = (reward(scenario.rewards[action], weights) for action in ("A", "B"))
    tail = records.tail(PRACTICE_EPISODES // 10)
    rate_a = tail["action"].eq("A").mean()
    choice = state["choice"]
    st.markdown(f"**내 선택 {choice}**　{scenario.options[choice]}")
    st.caption(f"T3 UAE · 중동 기본 가중치 · {PRACTICE_EPISODES}회 · 시드 {PRACTICE_SEED}")
    selection_col, reward_col = st.columns(2)
    with selection_col:
        st.metric(f"에이전트의 마지막 {len(tail)}회 선택률", f"A {rate_a:.0%} / B {1 - rate_a:.0%}")
    with reward_col:
        st.metric("선택당 보상", f"A {a:+.2f} / B {b:+.2f}")

    if details:
        render_case_debrief(scenario, details)
        render_case_reward_rationale(scenario, details)

    with st.expander("회차별 재생"):
        flips = q_transitions(records)["episode"].tolist()
        render_replay(
            f"practice-{scenario.sid}", records, flips, scenario.options, key="scenario_practice_replay",
        )

    again_col, destination_col = st.columns(2, width="stretch")
    with again_col:
        st.button("다시 선택하기", on_click=start_practice, args=(scenario.sid,), width="stretch")
    with destination_col:
        label = "가중치 비교 열기" if can_compare else "실험 설정 열기"
        if st.button(label, width="stretch", key="practice_result_destination"):
            target = "scenario-weight-lab" if can_compare else "scenario-settings"
            destination(scenario.sid, target)
