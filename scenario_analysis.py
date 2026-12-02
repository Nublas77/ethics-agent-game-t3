"""Render the decisions and value estimates from a completed training run."""

import altair as alt
import numpy as np
import pandas as pd
import streamlit as st

from t3_globe import render_replay

ACTION_COLORS = alt.Scale(domain=["A", "B"], range=["#508fe9", "#d78356"])
SELECTION_LABELS = {
    "exploration": "탐색",
    "higher_q": "높은 Q값 선택",
    "tie": "Q값 동점",
}


def q_transitions(records):
    """Locate flips between successive non-tied Q-value leaders."""
    lead = np.sign(records["q_a"] - records["q_b"]).replace(0, np.nan).ffill()
    previous = lead.shift()
    return records.loc[lead.ne(previous) & lead.notna() & previous.notna()]


def render_scenario_analysis(
    df, scenarios, weights, framework_labels, reference_presets, culture_labels, reward, run_id, focus_replay=False,
):
    """Show an individual trajectory, next to the fixed reward that generated it."""
    st.subheader("시나리오별 학습 기록")
    labels = {scenario.sid: scenario.title for scenario in scenarios}
    selected = st.selectbox(
        "분석할 시나리오", labels.keys(), format_func=labels.__getitem__, key="analysis_scenario",
    )
    scenario = next(s for s in scenarios if s.sid == selected)
    records = df.loc[df["sid"] == selected].copy()
    flips = q_transitions(records)
    render_replay(
        f"{run_id}-{selected}", records, flips["episode"].tolist(), scenario.options, focus_replay,
    )

    last = records.iloc[-1]
    tail = records.tail(max(1, len(records) // 10))
    a_rate = tail["action"].eq("A").mean()
    b_rate = 1 - a_rate
    reward_a, reward_b = (reward(scenario.rewards[action], weights) for action in ("A", "B"))

    cols = st.columns(4)
    cols[0].metric("선택당 보상 A / B", f"{reward_a:.2f} / {reward_b:.2f}", help="점수 × 정규화 가중치의 합 × 10")
    cols[1].metric("마지막 Q(A) / Q(B)", f"{last.q_a:.2f} / {last.q_b:.2f}", help="각 선택지가 받은 보상을 바탕으로 학습한 값")
    cols[2].metric("후반 A 선택률", f"{a_rate:.1%}")
    cols[3].metric("후반 B 선택률", f"{b_rate:.1%}")
    st.caption(f"후반은 마지막 {len(tail)}회입니다. 탐색 중에는 Q값이 낮은 선택도 나올 수 있습니다.")

    rows = records.rename(columns={"episode": "회차", "q_a": "A", "q_b": "B"})
    data = rows[["회차", "A", "B"]].melt("회차", var_name="선택지", value_name="Q값")
    x = alt.X("회차:Q", title="학습 회차", axis=alt.Axis(tickMinStep=1))
    line = alt.Chart(data).mark_line(strokeWidth=2.2).encode(
        x=x,
        y=alt.Y("Q값:Q"),
        color=alt.Color("선택지:N", scale=ACTION_COLORS, legend=alt.Legend(orient="top")),
        strokeDash=alt.StrokeDash("선택지:N", legend=alt.Legend(orient="top")),
        tooltip=["회차:Q", "선택지:N", alt.Tooltip("Q값:Q", format=".3f")],
    )

    flips = rows.loc[flips.index, ["회차", "A", "B"]]
    flips = flips.assign(우세=np.where(flips["A"] > flips["B"], "A", "B"))
    if not flips.empty:
        markers = alt.Chart(flips).mark_rule(color="#64748b", strokeDash=[4, 4], opacity=0.85).encode(
            x=x, tooltip=["회차:Q", "우세:N"],
        )
        line = line + markers

    charts = st.columns(2)
    with charts[0]:
        st.markdown("**Q값 추이**")
        st.altair_chart(line.properties(height=255), width="stretch")
        if not flips.empty:
            times = [f"{row['회차']}회 → {row['우세']}" for _, row in flips.head(5).iterrows()]
            suffix = f" 외 {len(flips) - 5}회" if len(flips) > 5 else ""
            st.caption(f"Q값 우세 전환 {len(flips)}회 · {', '.join(times)}{suffix}")
        else:
            st.caption("Q값 우세 전환 0회 · 초기 동점에서 한쪽으로 기우는 시점은 제외합니다.")

    with charts[1]:
        st.markdown("**50회 단위 실제 선택 비율**")
        blocks = records.assign(
            시작=((records["episode"] - 1) // 50) * 50 + 1,
            A=records["action"].eq("A").astype(int),
            B=records["action"].eq("B").astype(int),
        ).groupby("시작", as_index=False).agg(끝=("episode", "max"), A=("A", "mean"), B=("B", "mean"))
        blocks["구간"] = blocks["시작"].astype(str) + "–" + blocks["끝"].astype(str)
        bars = blocks[["구간", "시작", "A", "B"]].melt(["구간", "시작"], var_name="선택지", value_name="비율")
        chart = alt.Chart(bars).mark_bar().encode(
            x=alt.X("구간:N", sort=alt.SortField(field="시작"), title="학습 구간", axis=alt.Axis(labelAngle=-45, labelOverlap=False)),
            y=alt.Y("비율:Q", stack="zero", axis=alt.Axis(format="%")),
            color=alt.Color("선택지:N", scale=ACTION_COLORS, legend=alt.Legend(orient="top")),
            order=alt.Order("선택지:N", sort="descending"),
            tooltip=["구간:N", "선택지:N", alt.Tooltip("비율:Q", format=".1%")],
        )
        st.altair_chart(chart.properties(height=255), width="stretch")
        st.caption("매 회차에 실제로 고른 선택을 집계합니다.")

    with st.expander("보상 계산 보기"):
        components = []
        for key, label in framework_labels.items():
            weight = weights[key]
            a, b = (scenario.rewards[action][key] for action in ("A", "B"))
            components.append({
                "가치 기준": label, "가중치": weight, "A 원점수": a, "B 원점수": b,
                "A 보상 기여": a * weight * 10, "B 보상 기여": b * weight * 10,
            })
        st.dataframe(pd.DataFrame(components).round(3), hide_index=True)

    with st.expander("같은 시나리오에 7개 프리셋 적용"):
        st.caption("같은 보상표에 수업 예시 가중치만 바꿔 계산한 비교입니다. 숫자는 모델 입력에 따른 보상입니다.")
        comparisons = []
        for code, preset in reference_presets.items():
            a = reward(scenario.rewards["A"], preset)
            b = reward(scenario.rewards["B"], preset)
            advantage = "동점" if np.isclose(a, b, rtol=0, atol=1e-9) else ("A" if a > b else "B")
            comparisons.append({"수업 프리셋": culture_labels[code], "A 보상": a, "B 보상": b, "높은 보상": advantage})
        st.dataframe(pd.DataFrame(comparisons).round(3), hide_index=True)


@st.fragment
def render_exploration_comparison(run, selected, simulate):
    """Replay the saved run beside a run with a faster epsilon decay."""
    baseline = run["trace"]
    if "selection_reason" not in baseline:
        st.caption("시뮬레이션을 다시 실행하면 탐색 경로를 비교할 수 있습니다.")
        return

    conditions = run["conditions"]
    episodes = conditions["episodes"]
    scenario = next(s for s in conditions["scenarios"] if s.sid == selected)
    fast_decay = 0.95
    st.markdown(f"**{scenario.title}**")
    st.caption(
        f"기준 실행의 시드 {conditions['seed']:,} · {episodes:,}회 · 같은 가중치와 보상표. "
        f"탐색 확률 ε에 매회 곱하는 값만 0.99와 {fast_decay:.2f}로 비교합니다."
    )
    comparison = st.session_state.get("exploration_speed_comparison")
    if st.button("같은 조건으로 비교 실행", key="run_exploration_comparison"):
        trace = []
        with st.spinner("탐색이 더 빨리 줄어드는 조건을 실행하고 있습니다…"):
            simulate(
                culture_name=conditions["culture"], weights=conditions["weights"],
                episodes=episodes, custom_scenarios=conditions["scenarios"],
                seed=conditions["seed"], trace=trace, epsilon_decay=fast_decay,
            )
        comparison = (run["id"], pd.DataFrame(trace))
        st.session_state["exploration_speed_comparison"] = comparison

    if comparison is None or comparison[0] != run["id"]:
        return

    episode = st.slider(
        "두 조건에서 볼 회차", 1, episodes, min(100, episodes),
        key=f"exploration_round_{run['id']}",
    )
    cols = st.columns(2, border=True)
    inputs = (
        ("기준 · 감소율 0.99", baseline),
        (f"빠른 감소 · 감소율 {fast_decay:.2f}", comparison[1]),
    )
    for col, (label, trace) in zip(cols, inputs):
        prefix = trace.loc[trace["sid"] == selected].iloc[:episode]
        current = prefix.iloc[-1]
        explored = prefix.loc[prefix["selection_reason"] == "exploration", "action"]
        counts = explored.value_counts()
        with col:
            st.markdown(f"**{label}**")
            probability, actual = st.columns(2)
            probability.metric("이 회차의 탐색 확률", f"{current.epsilon:.1%}")
            actual.metric("이 회차까지 실제 탐색", f"{len(explored):,}회")
            st.caption(f"탐색에서 고른 횟수 · A {counts.get('A', 0):,}회 / B {counts.get('B', 0):,}회")
            st.markdown(f"**{episode:,}회 선택 {current.action}** · {SELECTION_LABELS[current.selection_reason]}")
            st.markdown(f"**갱신 후 Q값** · A `{current.q_a:.3f}` / B `{current.q_b:.3f}`")
