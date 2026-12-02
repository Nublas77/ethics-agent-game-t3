"""Compare the effect of transferring weight from moral to identity in Wasta."""

import pandas as pd
import streamlit as st

from t3_globe import render_weight_comparison

LAB_KEY = "t3_wasta_weight_comparison"
PENDING_TRAIN = "wasta_pending_train"
LAST_TRAIN = "wasta_weight_training"


def compare_rewards(scenario, baseline, labels, reward):
    """Use the simulator's reward function for every step of the slider."""
    points = []
    for units in range(round(baseline["moral"] * 100) + 1):
        weights = dict(baseline)
        weights["moral"] = round(baseline["moral"] - units / 100, 2)
        weights["identity"] = round(baseline["identity"] + units / 100, 2)
        totals = {action: round(reward(scenario.rewards[action], weights), 9) for action in ("A", "B")}
        points.append({
            "weights": weights,
            "totals": totals,
            "contributions": [
                {
                    "label": label,
                    "A": scenario.rewards["A"][key] * weights[key] * 10,
                    "B": scenario.rewards["B"][key] * weights[key] * 10,
                }
                for key, label in labels.items()
            ],
        })
    return points


def run_pair(scenarios, selected, weights, episodes, seed, simulate):
    results = []
    for vector in weights:
        trace = []
        simulate(
            culture_name="MIDDLE_E", weights=vector,
            episodes=episodes, custom_scenarios=scenarios, seed=seed, trace=trace,
        )
        records = pd.DataFrame(trace).loc[lambda frame: frame["sid"] == selected]
        last = records.iloc[-1]
        tail = records.tail(max(1, len(records) // 10))
        results.append({
            "qA": float(last.q_a), "qB": float(last.q_b), "rateA": float(tail.action.eq("A").mean()),
        })
    return results


def render_weight_lab(scenarios, selected, baseline, episodes, seed, labels, reward, simulate):
    points = compare_rewards(selected, baseline, labels, reward)
    conditions = (scenarios, episodes, seed)

    def request_training():
        units = st.session_state[LAB_KEY].get("train")
        if type(units) is int and 0 <= units < len(points):
            st.session_state[PENDING_TRAIN] = units

    units = st.session_state.pop(PENDING_TRAIN, None)
    if units is not None:
        with st.spinner("같은 시드로 두 조건을 학습하는 중입니다…"):
            results = run_pair(
                scenarios, selected.sid, [points[0]["weights"], points[units]["weights"]],
                episodes, seed, simulate,
            )
        st.session_state[LAST_TRAIN] = (conditions, {"units": units, "results": results})

    saved = st.session_state.get(LAST_TRAIN)
    paired = saved[1] if saved and saved[0] == conditions else None
    render_weight_comparison(
        LAB_KEY, {
            "points": points, "seed": seed, "episodes": episodes, "paired": paired,
            "options": selected.options,
        }, request_training,
    )
