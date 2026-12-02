import "./replay.css";

const instances = new WeakMap();
const series = [
    { index: 3, color: "#7abbff", dash: [] },
    { index: 4, color: "#ffad78", dash: [5, 3] },
];

const decisionLabels = {
    exploration: "탐색",
    higher_q: "높은 Q값 선택",
    tie: "Q값 동점",
};

function describeDecision(reason, picked) {
    switch (reason) {
        case "exploration": return `탐색이 실행되어 A와 B 중 ${picked}를 무작위로 골랐습니다.`;
        case "higher_q": return `선택 직전 Q값이 더 높은 ${picked}를 골랐습니다.`;
        case "tie": return `두 Q값이 같아 ${picked}를 무작위로 골랐습니다.`;
    }
}

function mount(root) {
    const range = root.querySelector("input");
    const chart = root.querySelector("canvas");
    const context = chart.getContext("2d");
    const play = root.querySelector(".replay-play");
    const prev = root.querySelector(".replay-prev");
    const next = root.querySelector(".replay-next");
    const nextExploration = root.querySelector(".replay-explore");
    const jump = root.querySelector(".replay-flip");
    const slow = root.querySelector(".replay-slow");
    const full = root.querySelector(".replay-full");
    const transition = root.querySelector(".replay-transition");
    const count = root.querySelector(".replay-count");
    const epsilon = root.querySelector(".replay-epsilon");
    const options = [...root.querySelectorAll(".replay-option")].map((card) => ({
        card,
        action: card.dataset.action,
        text: card.querySelector(".replay-option-text"),
        picked: card.querySelector(".replay-picked"),
        q: card.querySelector(".replay-q"),
        reward: card.querySelector(".replay-reward"),
    }));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const exploreLegend = root.querySelector('[data-series="explore"]');
    const flipLegend = root.querySelector('[data-series="flip"]');
    const note = root.querySelector(".replay-note");
    const decision = root.querySelector(".replay-decision");
    const decisionReason = root.querySelector(".replay-reason");
    const explanation = root.querySelector(".replay-explanation");
    let data;
    let at = 1;
    let frame;
    let mode;
    let zoom;
    let selectedFlip;
    let explorationEpisodes = [];
    let nextExplorationEpisode;
    let low = -1;
    let high = 1;

    function chartBounds(width, height) {
        const [start, end] = zoom ?? [1, data.rows.length];
        const tracks = [
            {label: "탐색", type: "explore", color: "#f4d285", episodes: explorationEpisodes},
            {label: "전환", type: "flip", color: "#83e7cd", episodes: data.flips},
        ].filter((track) => track.episodes.length);
        const left = 38;
        const right = width - 13;
        const top = 13;
        const bottom = height - 29 - 19 * tracks.length;
        const x = (episode) => left + (right - left) * (episode - start) / Math.max(1, end - start);
        tracks.forEach((track, index) => { track.y = bottom + 13 + 19 * index; });
        return {left, right, top, bottom, start, end, x, tracks};
    }

    function draw() {
        const width = chart.clientWidth;
        const height = chart.clientHeight;
        if (!context || !data || !width || !height) return;
        const ratio = Math.min(window.devicePixelRatio, 2);
        if (chart.width !== Math.round(width * ratio) || chart.height !== Math.round(height * ratio)) {
            chart.width = Math.round(width * ratio);
            chart.height = Math.round(height * ratio);
        }
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, width, height);
        const {left, right, top, bottom, start, end, x, tracks} = chartBounds(width, height);
        let chartLow = low;
        let chartHigh = high;
        if (zoom) {
            const values = data.rows.slice(start - 1, end).flatMap((row) => [row[3], row[4]]);
            const localLow = Math.min(...values);
            const localHigh = Math.max(...values);
            const padding = Math.max(.001, (localHigh - localLow) * .09);
            chartLow = localLow - padding;
            chartHigh = localHigh + padding;
        }
        const y = (value) => bottom - (bottom - top) * (value - chartLow) / (chartHigh - chartLow);
        const row = data.rows[at - 1];

        context.lineWidth = 1;
        context.setLineDash([]);
        context.strokeStyle = "#304b64";
        context.fillStyle = "#9eb2ca";
        context.font = "10px system-ui";
        context.textAlign = "right";
        context.textBaseline = "middle";
        for (const value of [chartLow, (chartLow + chartHigh) / 2, chartHigh]) {
            context.beginPath();
            context.moveTo(left, y(value));
            context.lineTo(right, y(value));
            context.stroke();
            const precision = chartHigh - chartLow < .1 ? 3 : 1;
            context.fillText(value.toFixed(precision), left - 6, y(value));
        }

        for (const {index, color, dash} of series) {
            context.setLineDash(dash);
            context.lineWidth = 1.9;
            context.strokeStyle = color;
            for (const [last, opacity] of [[end, .23], [Math.min(at, end), 1]]) {
                context.globalAlpha = opacity;
                context.beginPath();
                context.moveTo(x(start), y(data.rows[start - 1][index]));
                for (let episode = start + 1; episode <= last; episode++) {
                    context.lineTo(x(episode), y(data.rows[episode - 1][index]));
                }
                context.stroke();
            }
            context.fillStyle = color;
            context.beginPath();
            context.arc(x(at), y(row[index]), 3.5, 0, Math.PI * 2);
            context.fill();
        }

        context.setLineDash([]);
        context.lineWidth = 1;
        context.strokeStyle = "#a9c5d4";
        context.beginPath();
        context.moveTo(x(at), top);
        context.lineTo(x(at), tracks.at(-1)?.y ?? bottom);
        context.stroke();

        for (const track of tracks) {
            context.fillStyle = "#9eb2ca";
            context.textAlign = "right";
            context.fillText(track.label, left - 6, track.y);
            context.strokeStyle = "#263d55";
            context.beginPath();
            context.moveTo(left, track.y);
            context.lineTo(right, track.y);
            context.stroke();
            for (const episode of track.episodes) {
                if (episode < start || episode > end) continue;
                const px = x(episode);
                const size = episode === at ? 4.7 : 3;
                context.fillStyle = track.color;
                context.globalAlpha = episode <= at ? 1 : .65;
                context.beginPath();
                if (track.type === "flip") {
                    context.moveTo(px, track.y - size);
                    context.lineTo(px + size, track.y);
                    context.lineTo(px, track.y + size);
                    context.lineTo(px - size, track.y);
                } else {
                    context.arc(px, track.y, size, 0, Math.PI * 2);
                }
                context.fill();
                if (episode === at) {
                    context.closePath();
                    context.strokeStyle = "#fff5de";
                    context.stroke();
                }
            }
            context.globalAlpha = 1;
        }
        context.fillStyle = "#9eb2ca";
        context.textAlign = "left";
        context.fillText(`${start.toLocaleString("ko-KR")}회`, left, height - 9);
        context.textAlign = "right";
        if (end > start) context.fillText(`${end.toLocaleString("ko-KR")}회`, right, height - 9);
    }

    function markerAt(event) {
        if (!data) return undefined;
        const bounds = chart.getBoundingClientRect();
        const {start, end, x, tracks} = chartBounds(bounds.width, bounds.height);
        const px = event.clientX - bounds.left;
        const py = event.clientY - bounds.top;
        const track = tracks.find((item) => Math.abs(item.y - py) <= 9);
        if (!track) return undefined;
        let best;
        let distance = 12;
        for (const episode of track.episodes) {
            if (episode < start || episode > end) continue;
            const gap = Math.abs(x(episode) - px);
            if (gap < distance) {
                distance = gap;
                best = episode;
            }
        }
        return best === undefined ? undefined : {episode: best, type: track.type, label: track.label};
    }

    function stop() {
        cancelAnimationFrame(frame);
        frame = undefined;
        mode = undefined;
        play.textContent = "▶ 전체 재생";
        slow.textContent = "전환점 앞뒤 재생";
    }

    function showTransition(flip) {
        selectedFlip = flip;
        transition.hidden = !flip;
        if (!flip) return;
        const before = data.rows[flip - 2];
        const after = data.rows[flip - 1];
        const lead = (row) => row[3] === row[4] ? "동점" : row[3] > row[4] ? "A 우세" : "B 우세";
        transition.firstElementChild.textContent = `${before[0]}회 ${lead(before)} → ${after[0]}회 ${lead(after)}`;
        transition.lastElementChild.textContent =
            `${after[0]}회 실제 선택 ${after[1]} · Q(A) ${before[3].toFixed(3)} → ${after[3].toFixed(3)} · Q(B) ${before[4].toFixed(3)} → ${after[4].toFixed(3)}`;
    }

    function position(episode) {
        const previousEpisode = at;
        at = Math.max(1, Math.min(episode, data.rows.length));
        const [n, picked, reward, a, b, exploration, reason, beforeA, beforeB] = data.rows[at - 1];
        const flip = selectedFlip ?? data.flips.find((value) => value >= at) ?? data.flips[0];
        jump.hidden = flip === undefined;
        slow.hidden = jump.hidden;
        full.hidden = !zoom;
        if (!jump.hidden) {
            jump.dataset.episode = flip;
            jump.textContent = `전환점 ${flip.toLocaleString("ko-KR")}회로 이동`;
        }

        range.value = at;
        range.setAttribute("aria-valuetext", `${n}회 · ${picked} 선택`);
        const rangeLabel = zoom ? ` · ${zoom[0]}–${zoom[1]}회 확대` : "";
        count.textContent = `${n.toLocaleString("ko-KR")} / ${data.rows.length.toLocaleString("ko-KR")}회${rangeLabel}`;
        for (const option of options) {
            const isA = option.action === "A";
            const selected = option.action === picked;
            const previousQ = isA ? beforeA : beforeB;
            const currentQ = isA ? a : b;
            option.card.toggleAttribute("data-selected", selected);
            option.picked.hidden = !selected;
            option.reward.textContent = selected ? reward.toFixed(2) : "—";
            option.q.textContent = previousQ === undefined
                ? currentQ.toFixed(3)
                : `${previousQ.toFixed(3)} → ${currentQ.toFixed(3)}`;
            option.q.title = previousQ === undefined ? String(currentQ) : `${previousQ} → ${currentQ}`;
            if (selected && previousEpisode !== at && mode !== "full" && !reducedMotion.matches) {
                option.reward.animate?.([{opacity: .55}, {opacity: 1}], {duration: 230});
            }
        }
        epsilon.textContent = `${(exploration * 100).toFixed(1)}%`;
        decision.hidden = !Object.hasOwn(decisionLabels, reason);
        if (!decision.hidden) {
            decisionReason.textContent = decisionLabels[reason];
            decisionReason.dataset.reason = reason;
            explanation.textContent = describeDecision(reason, picked);
        }
        nextExplorationEpisode = explorationEpisodes.find((value) => value > n);
        nextExploration.hidden = decision.hidden;
        nextExploration.disabled = nextExplorationEpisode === undefined;
        nextExploration.textContent = nextExploration.disabled
            ? "이후 탐색 회차 없음"
            : `다음 탐색 회차 · ${nextExplorationEpisode.toLocaleString("ko-KR")}회`;
        prev.disabled = at === 1;
        next.disabled = at === data.rows.length;
        draw();
    }

    function seek(episode) {
        stop();
        if (zoom && (episode < zoom[0] || episode > zoom[1])) zoom = undefined;
        if (selectedFlip && Math.abs(episode - selectedFlip) > 4) showTransition(undefined);
        position(episode);
    }

    function seekFlip(flip) {
        zoom = undefined;
        showTransition(flip);
        seek(flip);
    }

    function startPlayback(first, last, rate, currentMode) {
        mode = currentMode;
        (mode === "slow" ? slow : play).textContent = "Ⅱ 일시정지";
        position(first);
        const started = performance.now();
        function tick(now) {
            if (!root.isConnected) {
                stop();
                return;
            }
            const episode = Math.min(last, first + Math.floor((now - started) / 1000 * rate));
            if (episode !== at) position(episode);
            if (at < last) frame = requestAnimationFrame(tick);
            else stop();
        }
        frame = requestAnimationFrame(tick);
    }

    play.addEventListener("click", () => {
        const shouldPause = mode === "full";
        stop();
        if (shouldPause) return;
        zoom = undefined;
        showTransition(undefined);
        startPlayback(at === data.rows.length ? 1 : at, data.rows.length, data.rows.length / 18, "full");
    });
    slow.addEventListener("click", () => {
        const shouldPause = mode === "slow";
        stop();
        if (shouldPause) return;
        const focus = Number(jump.dataset.episode);
        const start = Math.max(1, focus - 4);
        const end = Math.min(data.rows.length, focus + 4);
        const resumeHere = zoom && zoom[0] === start && at >= start && at < end;
        zoom = [start, end];
        showTransition(focus);
        startPlayback(resumeHere ? at : start, end, 1.6, "slow");
    });
    full.addEventListener("click", () => { zoom = undefined; seek(at); });
    range.addEventListener("input", () => seek(range.valueAsNumber));
    prev.addEventListener("click", () => seek(at - 1));
    next.addEventListener("click", () => seek(at + 1));
    nextExploration.addEventListener("click", () => seek(nextExplorationEpisode));
    jump.addEventListener("click", () => seekFlip(Number(jump.dataset.episode)));
    chart.addEventListener("pointermove", (event) => {
        const marker = markerAt(event);
        chart.toggleAttribute("data-event", Boolean(marker));
        chart.title = marker ? `${marker.episode.toLocaleString("ko-KR")}회로 이동 · ${marker.label}` : "";
    });
    chart.addEventListener("pointerleave", () => {
        chart.removeAttribute("data-event");
        chart.title = "";
    });
    chart.addEventListener("click", (event) => {
        const marker = markerAt(event);
        if (!marker) return;
        if (marker.type === "flip") seekFlip(marker.episode);
        else seek(marker.episode);
    });

    const resize = new ResizeObserver(draw);
    resize.observe(chart);
    const visibility = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) stop(); });
    visibility.observe(root);

    return {
        update(snapshot) {
            if (data?.run === snapshot.run) return;
            data = snapshot;
            explorationEpisodes = data.rows.filter((row) => row[6] === "exploration").map((row) => row[0]);
            exploreLegend.hidden = !explorationEpisodes.length;
            flipLegend.hidden = !data.flips.length;
            for (const option of options) option.text.textContent = data.options[option.action];
            note.textContent = data.rows[0].length >= 9
                ? "Q값은 선택 직전 → 갱신 후 순서입니다. 고른 선택지의 Q값만 갱신됩니다."
                : "Q값은 해당 선택을 반영해 갱신한 뒤의 값입니다.";
            const values = data.rows.flatMap((row) => [row[3], row[4]]);
            low = Math.min(-.05, ...values);
            high = Math.max(.05, ...values);
            range.max = data.rows.length;
            zoom = undefined;
            showTransition(data.focus ? data.flips[0] : undefined);
            seek(selectedFlip ? Math.max(1, selectedFlip - 1) : 1);
            if (data.focus) {
                requestAnimationFrame(() => root.scrollIntoView({block: "center", behavior: "instant"}));
            }
        },
        destroy() {
            stop();
            resize.disconnect();
            visibility.disconnect();
        },
    };
}

export default function render({parentElement, data}) {
    const root = parentElement.querySelector(".replay");
    if (!root || !data?.rows?.length) return;
    let instance = instances.get(root);
    if (!instance) {
        instance = mount(root);
        instances.set(root, instance);
    }
    instance.update(data);
    return () => {
        requestAnimationFrame(() => {
            if (!root.isConnected) {
                instance.destroy();
                instances.delete(root);
            }
        });
    };
}
