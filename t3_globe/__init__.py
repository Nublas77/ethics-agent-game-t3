"""Local research atlas and learning playback components."""

import json
from pathlib import Path

import streamlit as st

STATIC = Path(__file__).parent / "static"
ATLAS_KEY = "t3_research_atlas"


def load_scenario_metadata():
    return json.loads((STATIC / "scenario_locations.json").read_text(encoding="utf-8"))


def scenario_markers(profiles, scenarios, metadata):
    """Group active scenarios by country and, when provided, by city."""
    countries = {profile["iso"]: profile for profile in profiles.values() if "iso" in profile}
    groups = {}
    for scenario in scenarios:
        location = metadata["scenarios"].get(scenario.sid, {}).get("location")
        place = metadata["places"].get(location)
        country = place["country"] if place else location
        if country not in countries:
            continue
        entry = groups.setdefault(country, {"all": [], "places": {}})
        # A country code alone locates the scenario at the national level.
        point = place or {
            "name": countries[country]["name"], "lat": countries[country]["lat"],
            "lng": countries[country]["lng"],
        }
        marker = entry["places"].setdefault(location, {**point, "cases": []})
        marker["cases"].append(scenario.sid)
        entry["all"].append(scenario.sid)
    return {
        country: {"cases": entry["all"], "places": list(entry["places"].values())}
        for country, entry in groups.items()
    }


def render_atlas(culture, culture_label, scenarios, on_open_case, navigation, metadata, navigation_target):
    """Connect a map case to its Streamlit scenario tab."""
    profiles = json.loads((STATIC / "profiles.json").read_text(encoding="utf-8"))
    cases = {scenario.sid: scenario.title for scenario in scenarios}
    markers = scenario_markers(profiles, scenarios, metadata)

    def handle_case():
        request = st.session_state[ATLAS_KEY].get("case")
        if isinstance(request, str) and request in cases:
            on_open_case(request)

    atlas = st.components.v2.component(
        "t3-globe.atlas",
        html=(STATIC / "atlas.html").read_text(encoding="utf-8"),
        js="globe.js",
        css="globe.css",
    )
    atlas(
        key=ATLAS_KEY,
        data={
            "preset": culture, "presetLabel": culture_label, "profiles": profiles, "markers": markers,
            "cases": cases, "navigation": navigation, "navigationTarget": navigation_target,
        },
        on_case_change=handle_case,
    )


def render_replay(run_key, records, flips, options, focus=False, *, key="t3_training_replay"):
    """Send a read-only snapshot for browser-side playback."""
    columns = ["episode", "action", "reward", "q_a", "q_b", "epsilon"]
    decision_columns = ["selection_reason", "q_a_before", "q_b_before"]
    if set(decision_columns).issubset(records.columns):
        columns.extend(decision_columns)
    replay = st.components.v2.component(
        "t3-globe.replay",
        html=(STATIC / "replay.html").read_text(encoding="utf-8"),
        js="replay.js",
        css="replay.css",
    )
    replay(
        key=key,
        data={
            "run": run_key,
            "rows": records[columns].values.tolist(),
            "flips": flips, "options": options, "focus": focus,
        },
    )


def render_weight_comparison(key, data, on_train):
    """Mount the comparison and receive an explicit request for paired training."""
    comparison = st.components.v2.component(
        "t3-globe.weights",
        html=(STATIC / "weights.html").read_text(encoding="utf-8"),
        js="weights.js",
        css="weights.css",
    )
    comparison(key=key, data=data, on_train_change=on_train)
