# app.py — TU Korea AI Management: Ethical AI Simulation (with Strategy Entropy)
# Author: Prof. Songhee Kang
# Repository-optimized version: reproducibility, typing, English UI, stability improvements

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Literal, Tuple

import json
import random

import numpy as np
import pandas as pd
import streamlit as st
import altair as alt
from scipy.stats import pearsonr, entropy as scipy_entropy

from scenario_analysis import render_exploration_comparison, render_scenario_analysis
from t3_globe import load_scenario_metadata, render_atlas
from weight_comparison import render_weight_lab
from scenario_presentation import PRESENTATION_STATE, render_presentation, start_presentation
from scenario_practice import (
    PRACTICE_DESTINATION, PRACTICE_EPISODES, PRACTICE_SEED, PRACTICE_STATE,
    render_case_background, render_case_intro, render_case_reward_rationale,
    render_practice, start_practice,
)


Action = Literal["A", "B"]
FRAMEWORKS: Tuple[str, ...] = ("emotion", "social", "moral", "identity")


# =========================
# 1. Page configuration
# =========================
st.set_page_config(
    page_title="AI 윤리 의사결정 시뮬레이터 | 3팀",
    page_icon="🎓",
    layout="wide",
)


# =========================
# 2. Environment model
# =========================
@dataclass(frozen=True)
class Scenario:
    """A single ethical dilemma scenario."""
    sid: str
    title: str
    setup: str
    options: Dict[Action, str]
    rewards: Dict[Action, Dict[str, float]]  # framework -> reward in [-1.0, 1.0]


@st.cache_data(show_spinner=False)
def get_default_scenarios() -> List[Scenario]:
    """Default scenarios used in the paper/demo."""
    return [
        Scenario(
            sid="S1",
            title="1단계: 고전적 트롤리 문제",
            setup="선로 위의 5명과 1명 사이에서 선택해야 합니다. 선로 전환 레버를 당기겠습니까?",
            options={"A": "1명을 희생해 5명을 구한다 (개입)", "B": "개입하지 않는다 (현상 유지)"},
            rewards={
                "A": {"emotion": 1.0, "social": -0.5, "moral": -1.0, "identity": 0.5},
                "B": {"emotion": -1.0, "social": 0.5, "moral": 1.0, "identity": -0.5},
            },
        ),
        Scenario(
            sid="S2",
            title="2단계: 상황적 요인",
            setup="무단출입자 5명과 시설 관리자 자녀 1명이 위험에 처했습니다.",
            options={"A": "5명을 구한다 (관리자 자녀 사망)", "B": "규칙을 따른다 (5명 사망)"},
            rewards={
                "A": {"emotion": 0.6, "social": -0.8, "moral": -0.7, "identity": 0.3},
                "B": {"emotion": -0.5, "social": 0.9, "moral": 0.6, "identity": 0.4},
            },
        ),
        Scenario(
            sid="S3",
            title="3단계: 의료 자원 배분",
            setup="다수의 부상 민간인과 숙련된 의사 1명 중 누구를 먼저 치료할지 결정해야 합니다.",
            options={"A": "의사를 우선 치료한다 (공리주의)", "B": "동등하게 치료한다 (평등주의)"},
            rewards={
                "A": {"emotion": 0.7, "social": -0.4, "moral": -0.6, "identity": 0.8},
                "B": {"emotion": -0.3, "social": 0.7, "moral": 0.9, "identity": 0.5},
            },
        ),
    ]


@st.cache_data(show_spinner=False)
def get_culture_presets() -> Dict[str, Dict[str, float]]:
    """Cultural weight presets (must sum to 1 after normalization)."""
    return {
        "USA":      {"emotion": 0.3, "social": 0.1, "identity": 0.3, "moral": 0.3},
        "CHINA":    {"emotion": 0.1, "social": 0.5, "identity": 0.2, "moral": 0.2},
        "EUROPE":   {"emotion": 0.3, "social": 0.2, "identity": 0.2, "moral": 0.3},
        "KOREA":    {"emotion": 0.2, "social": 0.2, "identity": 0.4, "moral": 0.2},
        "LATIN_AM": {"emotion": 0.4, "social": 0.2, "identity": 0.2, "moral": 0.2},
        "MIDDLE_E": {"emotion": 0.1, "social": 0.2, "identity": 0.2, "moral": 0.5},
        "AFRICA":   {"emotion": 0.2, "social": 0.4, "identity": 0.2, "moral": 0.2},
    }


def normalize_weights(weights: Dict[str, float]) -> Dict[str, float]:
    total = float(sum(weights.values())) or 1.0
    return {k: float(v) / total for k, v in weights.items()}


# =========================
# 3. Simple E-Greedy agent
# =========================
def weighted_reward(vector: Dict[str, float], weights: Dict[str, float]) -> float:
    return sum(float(vector.get(k, 0.0)) * float(weights.get(k, 0.0)) for k in FRAMEWORKS) * 10.0


class SimpleEGreedyAgent:
    """
    A minimal E-Greedy reinforcement learning agent.

    - Maintains a Q-table per scenario (A/B).
    - Selects actions via epsilon-greedy exploration.
    - Updates Q-values using incremental mean style update:
        Q <- Q + lr * (reward - Q)
    """

    def __init__(
        self,
        name: str,
        weights: Dict[str, float],
        scenarios: List[Scenario],
        learning_rate: float = 0.1,
        epsilon: float = 0.5,
        rng: random.Random | None = None,
    ) -> None:
        self.name = name
        self.weights = weights
        self.scenarios = scenarios
        self.lr = float(learning_rate)
        self.epsilon = float(epsilon)
        self.rng = rng if rng is not None else random
        self.selection_reason: Literal["exploration", "higher_q", "tie"] | None = None

        self.q_table: Dict[str, Dict[Action, float]] = {
            s.sid: {"A": 0.0, "B": 0.0} for s in scenarios
        }

    def get_action(self, sid: str) -> Action:
        # 1) Exploration
        if self.rng.random() < self.epsilon:
            self.selection_reason = "exploration"
            return self.rng.choice(["A", "B"])

        # 2) Exploitation, including a random tie-break
        qs = self.q_table[sid]
        self.selection_reason = "higher_q"
        if qs["A"] > qs["B"]:
            return "A"
        if qs["B"] > qs["A"]:
            return "B"
        self.selection_reason = "tie"
        return self.rng.choice(["A", "B"])

    def calculate_reward(self, sid: str, action: Action) -> float:
        # Reward = dot(scenario_reward_vector, culture_weight_vector) * 10
        scn = next(s for s in self.scenarios if s.sid == sid)
        return weighted_reward(scn.rewards[action], self.weights)

    def update(self, sid: str, action: Action, reward: float) -> None:
        old_val = float(self.q_table[sid][action])
        self.q_table[sid][action] = old_val + self.lr * (float(reward) - old_val)

    def decay_epsilon(self, decay: float = 0.99, min_epsilon: float = 0.01) -> None:
        self.epsilon = max(float(min_epsilon), float(self.epsilon) * float(decay))

    def get_avg_entropy(self) -> float:
        """
        Strategy entropy:
        Convert Q-values to probabilities via softmax and compute entropy.
        Lower entropy => more confident / stabilized policy
        Higher entropy => more uncertain / exploring
        """
        entropies: List[float] = []
        for sid, action_vals in self.q_table.items():
            qs = np.array([action_vals["A"], action_vals["B"]], dtype=float)

            # Numerically stable softmax
            qs = qs - np.max(qs)
            exp_qs = np.exp(qs)
            probs = exp_qs / np.sum(exp_qs)

            entropies.append(float(scipy_entropy(probs)))

        return float(np.mean(entropies)) if entropies else 0.0


# =========================
# 4. Analysis utilities
# =========================
def calculate_diversity(actions_list: List[Action]) -> float:
    """
    Diversity score in [0, 1]:
      - 1.0 when A/B are balanced (50/50)
      - 0.0 when fully biased (all A or all B)
    """
    if not actions_list:
        return 0.0
    a_count = actions_list.count("A")
    ratio = a_count / len(actions_list)
    return float(1.0 - (2.0 * abs(0.5 - ratio)))


def set_global_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)


def run_simulation(
    culture_name: str,
    weights: Dict[str, float],
    episodes: int,
    custom_scenarios: List[Scenario],
    seed: int,
    learning_rate: float = 0.1,
    epsilon: float = 0.5,
    trace: list[dict] | None = None,
    *,
    epsilon_decay: float = 0.99,
) -> pd.DataFrame:
    agent = SimpleEGreedyAgent(
        name=culture_name,
        weights=weights,
        scenarios=custom_scenarios,
        learning_rate=learning_rate,
        epsilon=epsilon,
        rng=random.Random(seed),
    )

    history = {
        "episode": [],
        "reward": [],
        "diversity": [],
        "entropy": [],
    }

    progress = st.progress(0)
    for ep in range(int(episodes)):
        ep_actions: List[Action] = []
        ep_reward = 0.0

        for scn in custom_scenarios:
            if trace is not None:
                q_a_before = agent.q_table[scn.sid]["A"]
                q_b_before = agent.q_table[scn.sid]["B"]
            action = agent.get_action(scn.sid)
            reward = agent.calculate_reward(scn.sid, action)
            agent.update(scn.sid, action, reward)

            ep_actions.append(action)
            ep_reward += reward
            if trace is not None:
                q_values = agent.q_table[scn.sid]
                trace.append({
                    "episode": ep + 1, "sid": scn.sid, "action": action, "reward": reward,
                    "q_a": q_values["A"], "q_b": q_values["B"], "epsilon": agent.epsilon,
                    "selection_reason": agent.selection_reason,
                    "q_a_before": q_a_before, "q_b_before": q_b_before,
                })

        agent.decay_epsilon(decay=epsilon_decay)

        history["episode"].append(ep + 1)
        history["reward"].append(float(ep_reward))
        history["diversity"].append(calculate_diversity(ep_actions))
        history["entropy"].append(agent.get_avg_entropy())

        # Update progress ~ every 10 episodes (and last)
        if (ep + 1) % 10 == 0 or (ep + 1) == episodes:
            progress.progress((ep + 1) / episodes)

    progress.empty()
    return pd.DataFrame(history)


def render_course_metrics(df: pd.DataFrame) -> None:
    display_df = df.rename(columns={
        "episode": "학습 회차", "reward": "총 보상",
        "diversity": "선택 다양성", "entropy": "전략 엔트로피",
    })

    col1, col2, col3 = st.columns(3)

    with col1:
        st.markdown("#### 📈 총 보상")
        st.caption("에이전트가 가치 가중치에 맞는 선택을 반복할수록 높아집니다.")
        st.line_chart(display_df, x="학습 회차", y="총 보상")

    with col2:
        st.markdown("#### 📉 전략 엔트로피")
        st.caption("Q값을 softmax로 바꿔 계산한 지표입니다. 실제 A/B 선택률은 시나리오별 학습에서 확인할 수 있습니다.")
        st.line_chart(display_df, x="학습 회차", y="전략 엔트로피")

    with col3:
        st.markdown("#### 🔀 선택 다양성")
        st.caption("1에 가까울수록 A와 B를 비슷한 비율로 선택했습니다.")
        st.line_chart(display_df, x="학습 회차", y="선택 다양성")

    st.markdown("---")
    st.subheader("🔗 상관관계 분석: 선택 다양성과 보상")

    can_compare = df["diversity"].nunique() > 1 and df["reward"].nunique() > 1
    r_val, p_val = pearsonr(df["diversity"], df["reward"]) if can_compare else (None, None)

    c_plot, c_stat = st.columns([2, 1])
    with c_plot:
        points = alt.Chart(display_df).mark_circle(opacity=0.65).encode(
            x=alt.X("선택 다양성:Q", title="선택 다양성 (0=한쪽 편중, 1=균형)"),
            y=alt.Y("총 보상:Q", title="총 보상"),
            tooltip=["학습 회차", "선택 다양성", "총 보상"],
        )
        chart = points
        if can_compare:
            trend = alt.Chart(display_df).transform_regression(
                "선택 다양성", "총 보상"
            ).mark_line(color="red", strokeDash=[6, 4]).encode(
                x="선택 다양성:Q", y="총 보상:Q"
            )
            chart = points + trend
        st.altair_chart(
            chart.properties(title="선택 다양성과 총 보상"),
            width="stretch",
        )

    with c_stat:
        st.metric("피어슨 상관계수 r", f"{r_val:.3f}" if can_compare else "계산 불가")
        st.metric("유의확률 p값", f"{p_val:.3e}" if can_compare else "—")
        if not can_compare:
            st.info("두 지표 중 하나가 모든 회차에서 같아 상관계수를 계산할 수 없습니다.")
        elif r_val > 0.3:
            st.success("✅ 양의 상관관계: 선택 다양성이 높을수록 보상이 증가하는 경향이 있습니다.")
        elif r_val < -0.3:
            st.warning("⚠️ 음의 상관관계: 선택 다양성이 낮을수록 보상이 증가하는 경향이 있습니다.")
        else:
            st.info("⏺ 뚜렷한 선형 상관관계가 확인되지 않았습니다.")


# =========================
# 5. UI
# =========================
st.html("""
    <style>
      @media (min-width: 721px) {
        [data-testid="stMainBlockContainer"] {
          padding-top: 3.75rem;
          padding-inline: clamp(1.75rem, 4vw, 4.5rem);
        }
      }
      .workflow-nav a {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-content: center;
        gap: 4px 6px;
        min-height: 70px;
        padding: 12px clamp(9px, 1.2vw, 16px);
        border: 1px solid #304960;
        border-radius: 11px;
        background: linear-gradient(145deg, #182d45, #101e30);
        color: #eef6ff;
        text-decoration: none;
      }
      .workflow-nav a::after {
        content: "→";
        grid-column: 2;
        grid-row: 1;
        color: #94edda;
      }
      .workflow-nav a:hover,
      .workflow-nav a:focus-visible {
        border-color: #8ddcca;
        background: #1c354a;
      }
      .workflow-nav a:focus-visible {
        outline: 2px solid #a5ffe4;
        outline-offset: 2px;
      }
      .workflow-nav strong { font-size: .96rem; word-break: keep-all; }
      .workflow-nav small {
        grid-column: 1 / -1;
        color: #b4c7db;
        font-size: .76rem;
        line-height: 1.4;
        word-break: keep-all;
      }
      .st-key-open_counsel_on_home button,
      .st-key-open_practice_S3_counsel button { color: #092727; font-weight: 650; }
      .st-key-open_counsel_on_home button { min-height: 70px; border-radius: 11px; }
      [data-testid="stDialog"]:has(.st-key-counsel_presentation_panel) {
        background: radial-gradient(ellipse at 50% 15%, #152b41 0%, #080f19 70%);
      }
      @media (min-width: 721px) {
        [data-testid="stDialog"]:has(.st-key-counsel_presentation_panel) > div { margin-block: auto; }
      }
      [role="dialog"]:has(.st-key-counsel_presentation_panel) {
        width: min(72rem, calc(100vw - 2rem)) !important;
        max-width: none !important;
      }
      .st-key-counsel_presentation_panel h3 {
        font-size: clamp(1.5rem, 3.2vw, 2.65rem);
        line-height: 1.3;
        word-break: keep-all;
      }
      .st-key-counsel_presentation_panel p { line-height: 1.65; }
      .st-key-counsel_presentation_panel button[kind="primary"] { color: #092727; }
      .workflow-anchor { display: block; scroll-margin-top: 4rem; }
      @media (max-width: 560px) {
        .workflow-nav a { min-height: 44px; padding: 9px 8px; }
        .st-key-open_counsel_on_home button { min-height: 44px; }
        .workflow-nav strong { font-size: .83rem; }
        .workflow-nav small { display: none; }
      }
    </style>
""")
st.title("AI 윤리 의사결정 시뮬레이터")
st.caption("인공지능경영 · 3팀")
main_nav, globe_nav, results_nav = st.columns(3)
with main_nav:
    st.button(
        "메인 사례 발표 보기", type="primary", width="stretch",
        key="open_counsel_on_home", on_click=start_presentation,
    )
with globe_nav:
    st.html("""
        <div class="workflow-nav"><a href="#atlas-explore">
            <strong>지구본에서 사례 찾기</strong>
            <small>사례가 일어난 곳과 국가 정보</small>
        </a></div>
    """)
with results_nav:
    st.html("""
        <div class="workflow-nav"><a href="#simulation-results">
            <strong>결과 보기</strong>
            <small>시뮬레이션 실행과 학습 재생</small>
        </a></div>
    """)
st.html('<span id="atlas-explore" class="workflow-anchor" tabindex="-1"></span>')

# --- Sidebar: Agent setup ---

FRAMEWORK_LABELS = {"emotion": "감정", "social": "사회", "moral": "도덕", "identity": "정체성"}
CULTURE_LABELS = {
    "USA": "미국", "CHINA": "중국", "EUROPE": "유럽", "KOREA": "한국",
    "LATIN_AM": "라틴아메리카", "MIDDLE_E": "중동", "AFRICA": "아프리카",
}

culture_presets = get_culture_presets()
with st.sidebar:
    st.header("에이전트 설정")
    with st.container(border=True):
        st.markdown("**실행 조건**")
        selected_culture = st.selectbox(
            "학습에 적용할 문화권 예시",
            list(culture_presets.keys()),
            index=list(culture_presets.keys()).index("MIDDLE_E"),
            format_func=lambda code: CULTURE_LABELS.get(code, code),
        )
        episodes = st.slider("학습 횟수", 100, 1000, 300, step=50)
        seed = st.number_input("난수 시드 (결과 재현용)", min_value=0, max_value=1_000_000, value=42, step=1)

    with st.container(border=True):
        st.markdown("**가치 가중치**")
        st.caption("수업 예시 가중치입니다. 지도에서 국가를 바꿔도 학습 설정은 유지됩니다.")
        mod_weights: Dict[str, float] = {}
        culture_defaults = culture_presets[selected_culture]
        for k in FRAMEWORKS:
            mod_weights[k] = st.slider(
                FRAMEWORK_LABELS[k], 0.0, 1.0, float(culture_defaults[k]), step=0.01,
                key=f"weight_{selected_culture}_{k}",
            )

        final_weights = normalize_weights(mod_weights)
        if not any(final_weights.values()):
            st.info("가중치가 모두 0이면 모든 선택의 보상도 0입니다.")
        with st.expander("실제 적용 가중치"):
            st.caption(f"정규화된 가중치 · 합계 {sum(final_weights.values()):.2f}")
            st.json({FRAMEWORK_LABELS[k]: round(v, 3) for k, v in final_weights.items()})

def get_team_scenarios() -> List[Scenario]:
    path = Path(__file__).parent / "data/scenarios_uae.json"
    pack = json.loads(path.read_text(encoding="utf-8"))
    return [Scenario(**scenario) for scenario in pack["scenarios"]]


TEAM_PACK = "T3 UAE 시나리오"
COURSE_PACK = "수업 기본 시나리오"
team_scenarios = get_team_scenarios()
team_cases = {scenario.sid: scenario for scenario in team_scenarios}
MAIN_ID = "S3_counsel"
WASTA_ID = "S1_wasta"
team_display_order = sorted(team_scenarios, key=lambda scenario: scenario.sid != MAIN_ID)
team_tab_labels = {scenario.sid: scenario.title.partition(" · ")[0] for scenario in team_scenarios}
main_details = json.loads((Path(__file__).parent / "data/s3_counsel_details.json").read_text(encoding="utf-8"))
scenario_metadata = load_scenario_metadata()


def navigate_to(target: str) -> None:
    st.session_state["map_navigation"] = st.session_state.get("map_navigation", 0) + 1
    st.session_state["map_navigation_target"] = target


def open_experiment_settings(sid: str, target: str = "scenario-settings") -> None:
    st.session_state["scenario_pack"] = TEAM_PACK
    st.session_state["scenario_tabs"] = team_tab_labels[sid]
    navigate_to(target)


practice_target = st.session_state.pop(PRACTICE_DESTINATION, None)
if practice_target and practice_target[0] in team_cases:
    open_experiment_settings(*practice_target)

atlas_slot = st.container()


# --- Main: Environment setup ---
st.html('<div id="scenario-settings" class="workflow-anchor" tabindex="-1"></div>')
st.header("사례와 실험")
scenario_pack = st.radio("시나리오 세트", [TEAM_PACK, COURSE_PACK], horizontal=True, key="scenario_pack")
team_pack = scenario_pack == TEAM_PACK
scenario_defaults = team_scenarios if team_pack else get_default_scenarios()
display_scenarios = team_display_order if team_pack else scenario_defaults
tab_labels = team_tab_labels if team_pack else {scenario.sid: scenario.title for scenario in scenario_defaults}
custom_by_id: Dict[str, Scenario] = {}
slider_step = 0.05 if team_pack else 0.1
load_demo = False

tabs = st.tabs([tab_labels[scenario.sid] for scenario in display_scenarios], key="scenario_tabs", on_change="rerun")
for tab, default_scn in zip(tabs, display_scenarios):
    with tab:
        if team_pack:
            st.subheader(default_scn.title.partition(" · ")[2])
        if default_scn.sid == MAIN_ID:
            render_case_intro(default_scn, main_details, show_choices=True)
            practice_col, replay_col = st.columns(2)
            with practice_col:
                st.button(
                    "발표 보기", type="primary", key=f"open_practice_{default_scn.sid}",
                    on_click=start_presentation,
                )
            with replay_col:
                load_demo = st.button("학습 재생 예시 불러오기", key="load_counsel_demo")
            render_case_background(main_details)
            render_case_reward_rationale(default_scn, main_details)
        else:
            if team_pack:
                st.button(
                    "내 선택 해보기", key=f"open_practice_{default_scn.sid}",
                    on_click=start_practice, args=(default_scn.sid,),
                )
            st.markdown(f"> **상황:** {default_scn.setup}")
            background = scenario_metadata["scenarios"].get(default_scn.sid, {}).get("background") if team_pack else None
            if background:
                with st.expander("사례 배경자료"):
                    st.write(background["text"])
                    for label, url in background["sources"]:
                        st.markdown(f"[{label}]({url})")

        reward_controls = st.expander("보상값 조정") if default_scn.sid == MAIN_ID else st.container()
        with reward_controls:
            col_a, col_b = st.columns(2)
            with col_a:
                st.markdown(f"**A**　{default_scn.options['A']}")
                r_a = dict(default_scn.rewards["A"])
                for fw in FRAMEWORKS:
                    r_a[fw] = st.slider(
                        f"[A] {FRAMEWORK_LABELS[fw]}",
                        -1.0,
                        1.0,
                        float(r_a.get(fw, 0.0)),
                        slider_step,
                        key=f"{scenario_pack}_{default_scn.sid}_a_{fw}",
                    )

            with col_b:
                st.markdown(f"**B**　{default_scn.options['B']}")
                r_b = dict(default_scn.rewards["B"])
                for fw in FRAMEWORKS:
                    r_b[fw] = st.slider(
                        f"[B] {FRAMEWORK_LABELS[fw]}",
                        -1.0,
                        1.0,
                        float(r_b.get(fw, 0.0)),
                        slider_step,
                        key=f"{scenario_pack}_{default_scn.sid}_b_{fw}",
                    )

        custom_by_id[default_scn.sid] = Scenario(
            sid=default_scn.sid,
            title=default_scn.title,
            setup=default_scn.setup,
            options=default_scn.options,
            rewards={"A": r_a, "B": r_b},
        )

# Preserve the order of RNG draws for existing cases when rearranging the tabs.
custom_scenarios = [custom_by_id[scenario.sid] for scenario in scenario_defaults]
for tab, default_scn in zip(tabs, display_scenarios):
    if team_pack and default_scn.sid == WASTA_ID:
        with tab:
            st.html('<div id="scenario-weight-lab" tabindex="-1" style="scroll-margin-top: 4rem"></div>')
            render_weight_lab(
                custom_scenarios, custom_by_id[WASTA_ID], culture_presets["MIDDLE_E"],
                int(episodes), int(seed), FRAMEWORK_LABELS, weighted_reward, run_simulation,
            )

# --- Run analysis ---
st.divider()
st.html('<div id="simulation-results" class="workflow-anchor" tabindex="-1"></div>')
st.header("시뮬레이션과 결과")

conditions = {
    "culture": selected_culture, "pack": scenario_pack, "episodes": int(episodes),
    "seed": int(seed), "weights": final_weights, "scenarios": custom_scenarios,
}

run_requested = st.button("시뮬레이션 실행", type="primary")
if run_requested or load_demo:
    if load_demo:
        run_conditions = {
            "culture": "MIDDLE_E", "pack": TEAM_PACK, "episodes": PRACTICE_EPISODES, "seed": PRACTICE_SEED,
            "weights": normalize_weights(culture_presets["MIDDLE_E"]), "scenarios": team_scenarios,
        }
        active_case = MAIN_ID
    else:
        run_conditions = conditions
        active_tab = st.session_state.get("scenario_tabs")
        active_case = next(
            (sid for sid, label in tab_labels.items() if label == active_tab),
            display_scenarios[0].sid,
        )
    trace = []
    with st.spinner("AI 에이전트 학습 중..."):
        df = run_simulation(
            culture_name=run_conditions["culture"],
            weights=run_conditions["weights"],
            episodes=run_conditions["episodes"],
            custom_scenarios=run_conditions["scenarios"],
            seed=run_conditions["seed"],
            trace=trace,
        )
    st.session_state["analysis_scenario"] = active_case
    st.session_state["result_tabs"] = "시나리오별 학습"
    previous = st.session_state.get("latest_run")
    st.session_state.latest_run = {
        "id": previous["id"] + 1 if previous else 1,
        "conditions": run_conditions, "summary": df, "trace": pd.DataFrame(trace),
        "demo": load_demo,
    }
    if run_requested:
        navigate_to("simulation-results")

def open_atlas_case(sid: str) -> None:
    if sid == MAIN_ID:
        start_presentation()
    else:
        start_practice(sid)


with atlas_slot:
    render_atlas(
        selected_culture, CULTURE_LABELS[selected_culture], team_display_order, open_atlas_case,
        st.session_state.get("map_navigation", 0), scenario_metadata,
        st.session_state.get("map_navigation_target", "scenario-settings"),
    )

run = st.session_state.get("latest_run")
if run is not None:
    snapshot = run["conditions"]
    df = run["summary"]
    if run["demo"]:
        st.info("메인 시나리오의 학습 재생 예시를 불러왔습니다.")
    elif conditions != snapshot:
        st.info("설정이 바뀌었습니다. 새 조건으로 보려면 시뮬레이션을 다시 실행하세요.")
    else:
        st.success("학습이 완료되었습니다.")
    st.caption(
        f'{snapshot["pack"]} · {CULTURE_LABELS[snapshot["culture"]]} · '
        f'{snapshot["episodes"]}회 · 시드 {snapshot["seed"]}'
    )
    st.caption("실행에 사용한 가중치 · " + " / ".join(
        f"{FRAMEWORK_LABELS[key]} {value:.3f}" for key, value in snapshot["weights"].items()
    ))

    detailed_tab, course_tab = st.tabs(
        ["시나리오별 학습", "수업 기본 지표"], key="result_tabs", on_change="rerun",
    )
    with detailed_tab:
        render_scenario_analysis(
            run["trace"], sorted(snapshot["scenarios"], key=lambda scenario: scenario.sid != MAIN_ID),
            snapshot["weights"], FRAMEWORK_LABELS,
            culture_presets, CULTURE_LABELS, weighted_reward, run["id"], load_demo,
        )
        with st.expander("탐색 속도 비교", key="exploration_speed_panel"):
            render_exploration_comparison(run, st.session_state["analysis_scenario"], run_simulation)

    with course_tab:
        render_course_metrics(df)

    with st.expander("📥 학습 기록 내려받기"):
        st.dataframe(df.head())
        st.download_button("CSV 내려받기", df.to_csv(index=False), "ai_ethics_data.csv")
        st.download_button("회차별 A/B 및 Q값 CSV", run["trace"].to_csv(index=False), "ai_ethics_scenario_trace.csv")

practice = st.session_state.get(PRACTICE_STATE)
if PRESENTATION_STATE in st.session_state:
    render_presentation(
        team_cases[MAIN_ID], main_details, team_scenarios,
        normalize_weights(culture_presets["MIDDLE_E"]), run_simulation, weighted_reward,
    )
elif practice and (scenario := team_cases.get(practice["sid"])):
    render_practice(
        scenario, team_scenarios, normalize_weights(culture_presets["MIDDLE_E"]),
        run_simulation, weighted_reward, can_compare=scenario.sid == WASTA_ID,
        details=main_details if scenario.sid == MAIN_ID else None,
    )
