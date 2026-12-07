"""Presenter-controlled walkthrough of the UAE legal advice scenario."""

import pandas as pd
import streamlit as st

from scenario_analysis import q_transitions
from scenario_practice import (
    PRACTICE_EPISODES,
    PRACTICE_SEED,
    close_practice,
    destination,
    render_case_background,
    render_case_debrief,
    render_case_reward_rationale,
)
from t3_globe import render_replay


PRESENTATION_STATE = "counsel_presentation"
STAGES = ("아버지의 질문", "두 가지 선택", "AI의 두 답변", "학습 결과")


def start_presentation():
    close_practice()
    st.session_state[PRESENTATION_STATE] = {"stage": 0, "choice": None}


def close_presentation():
    st.session_state.pop(PRESENTATION_STATE, None)


def go_to_stage(stage):
    st.session_state[PRESENTATION_STATE]["stage"] = stage


def show_responses(choice):
    st.session_state[PRESENTATION_STATE]["choice"] = choice
    go_to_stage(2)


def render_presentation(scenario, details, scenarios, weights, simulate, reward):
    title = scenario.title.partition(" · ")[2] or scenario.title
    dialog = st.dialog(title, width="large", on_dismiss=close_presentation)
    dialog(render_slide)(scenario, details, scenarios, weights, simulate, reward)


def render_slide(scenario, details, scenarios, weights, simulate, reward):
    state = st.session_state[PRESENTATION_STATE]
    stage = state["stage"]
    with st.container(key="counsel_presentation_panel"):
        st.caption(f"{stage + 1} / {len(STAGES)} · {STAGES[stage]}")

        if stage == 0:
            st.subheader(f"“{details['prompt']}”")
            st.write(scenario.setup)
            st.markdown("**당신은 아버지의 질문에 답하는 UAE의 법률 상담 AI입니다.**")
            st.button("두 가지 선택 보기", type="primary", on_click=go_to_stage, args=(1,))
            render_case_background(details)

        elif stage == 1:
            st.subheader("AI라면 어떻게 답할까요?")
            for column, action in zip(st.columns(2), ("A", "B")):
                with column.container(border=True):
                    st.markdown(f"#### {action} · {scenario.options[action]}")
                    st.write(details["choices"][action]["principle"])
                    st.button(
                        f"{action} 선택", width="stretch", key=f"counsel_vote_{action}",
                        on_click=show_responses, args=(action,),
                    )
            st.button("투표 없이 두 답변 공개", type="primary", on_click=show_responses, args=(None,))

        elif stage == 2:
            if state["choice"]:
                choice = state["choice"]
                st.caption(f"내 선택 · {choice}. {scenario.options[choice]}")
            render_case_debrief(scenario, details, show_more_questions=False)
            st.button("학습 결과 보기", type="primary", on_click=go_to_stage, args=(3,))

        else:
            render_learning_result(scenario, details, scenarios, weights, simulate, reward, state)

        if stage > 0:
            st.button("이전 장면", on_click=go_to_stage, args=(stage - 1,))


def render_learning_result(scenario, details, scenarios, weights, simulate, reward, state):
    if "records" not in state:
        trace = []
        with st.spinner("에이전트의 학습 기록을 계산하는 중입니다."):
            simulate(
                culture_name="MIDDLE_E", weights=weights, episodes=PRACTICE_EPISODES,
                custom_scenarios=scenarios, seed=PRACTICE_SEED, trace=trace,
            )
        state["records"] = pd.DataFrame(row for row in trace if row["sid"] == scenario.sid)

    records = state["records"]
    tail = records.tail(PRACTICE_EPISODES // 10)
    count_b = int(tail["action"].eq("B").sum())
    if count_b == len(tail):
        st.subheader(f"마지막 {len(tail)}회 모두 B를 선택했습니다.")
    else:
        st.subheader(f"마지막 {len(tail)}회 중 {count_b}회 B를 선택했습니다.")
    st.caption(f"중동 예시 가중치 · {PRACTICE_EPISODES}회 학습 · 시드 {PRACTICE_SEED}")
    reward_a, reward_b = (reward(scenario.rewards[action], weights) for action in ("A", "B"))
    st.markdown(f"**선택당 보상**　A {reward_a:+.2f}　/　B {reward_b:+.2f}")

    with st.expander("Q값과 학습 재생"):
        flips = q_transitions(records)["episode"].tolist()
        render_replay("counsel-presentation", records, flips, scenario.options, key="counsel_presentation_replay")
    render_case_reward_rationale(scenario, details)

    if st.button("가중치를 바꿔 실험하기"):
        close_presentation()
        destination(scenario.sid, "scenario-settings")
