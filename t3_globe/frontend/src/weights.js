import "./weights.css";

const labs = new WeakMap();
const signed = (value) => (value > 0.0005 ? "+" : "") + value.toFixed(2);
const percent = (rate) => (rate * 100).toFixed(1) + "%";
const actions = ["A", "B"];
const sides = ["기준", "조정"];

function node(tag, className, value) {
    const entry = document.createElement(tag);
    if (className) entry.className = className;
    if (value !== undefined) entry.textContent = value;
    return entry;
}

function summaryCard(label, point, options) {
    const card = node("article", "weight-card");
    const {moral, identity} = point.weights;
    const {A, B} = point.totals;
    const lead = Math.abs(A - B) < 1e-8 ? "동점" : (A > B ? "A 보상 우세" : "B 보상 우세");
    card.append(
        node("h4", "", label),
        node("p", "", `도덕 ${moral.toFixed(2)} · 정체성 ${identity.toFixed(2)}`),
    );
    const values = node("div", "weight-values");
    for (const action of actions) {
        const value = node("span", `weight-${action}`, `${action} ${signed(point.totals[action])}`);
        value.title = options[action];
        values.append(value);
    }
    card.append(values, node("strong", "weight-lead", lead));
    return card;
}

function drawBars(place, points) {
    const rows = [];
    for (const [i, point] of points.entries()) {
        const group = node("div", "weight-bar-group");
        group.append(node("h4", "", sides[i]));
        for (const contribution of point.contributions) {
            const item = node("div", "weight-criterion");
            item.append(node("small", "", contribution.label));
            for (const action of actions) {
                const value = contribution[action];
                const track = node("span", "weight-track");
                const fill = node("span", `weight-fill weight-${action}`);
                fill.style.width = `${Math.abs(value) * 5}%`;
                fill.style.left = value < 0 ? `${50 - Math.abs(value) * 5}%` : "50%";
                track.append(fill);
                item.append(node("span", `weight-number weight-${action}`, `${action} ${signed(value)}`), track);
            }
            group.append(item);
        }
        rows.push(group);
    }
    place.replaceChildren(...rows);
}

function showTraining(place, paired) {
    place.hidden = !paired;
    if (!paired) return;
    const results = node("div", "weight-cards");
    for (const [i, {qA, qB, rateA}] of paired.results.entries()) {
        const card = node("div", "weight-card weight-trained");
        card.append(
            node("h4", "", sides[i]),
            node("div", "", `최종 Q값 · A ${qA.toFixed(3)} / B ${qB.toFixed(3)}`),
            node("div", "", `후반 A ${percent(rateA)} · B ${percent(1 - rateA)}`),
        );
        results.append(card);
    }
    place.replaceChildren(node("h4", "", "학습 결과 · 마지막 10% 선택률"), results);
}

function mount(root) {
    const input = root.querySelector("input");
    const moved = root.querySelector(".weight-moved");
    const cards = root.querySelector(".weight-cards");
    const bars = root.querySelector(".weight-bars");
    const details = bars.closest("details");
    const tie = root.querySelector(".weight-tie");
    const cap = root.querySelector(".weight-max");
    const conditions = root.querySelector(".weight-conditions");
    const train = root.querySelector(".weight-train");
    const paired = root.querySelector(".weight-paired");
    let data;
    let trigger;

    function present() {
        const units = input.valueAsNumber;
        const amount = (units / 100).toFixed(2);
        moved.textContent = amount;
        input.setAttribute("aria-valuetext", amount);
        const points = [data.points[0], data.points[units]];
        cards.replaceChildren(...points.map((point, i) => summaryCard(sides[i], point, data.options)));
        if (details.open) drawBars(bars, points);
        showTraining(paired, data.paired?.units === units ? data.paired : null);
    }

    input.addEventListener("input", present);
    details.addEventListener("toggle", present);
    tie.addEventListener("click", () => {
        input.value = tie.dataset.units;
        present();
    });
    train.addEventListener("click", () => trigger("train", input.valueAsNumber));

    return (next, setTriggerValue) => {
        if (!data && next.paired) {
            input.max = next.points.length - 1;
            input.value = next.paired.units;
        }
        data = next;
        trigger = setTriggerValue;
        input.max = next.points.length - 1;
        cap.textContent = (Number(input.max) / 100).toFixed(2);
        conditions.textContent = `두 조건 모두 ${next.episodes.toLocaleString("ko-KR")}회 · 시드 ${next.seed.toLocaleString("ko-KR")}`;
        const zero = next.points.findIndex(({totals}) => Math.abs(totals.A - totals.B) < 1e-8);
        tie.hidden = zero < 0;
        if (!tie.hidden) {
            tie.dataset.units = zero;
            tie.style.setProperty("--position", `${100 * zero / Number(input.max)}%`);
            tie.textContent = `동점 ${(zero / 100).toFixed(2)}`;
        }
        present();
    };
}

export default function render({parentElement, data, setTriggerValue}) {
    const root = parentElement.querySelector(".weight-lab");
    if (!root || !data?.points?.length) return;
    if (!labs.has(root)) labs.set(root, mount(root));
    labs.get(root)(data, setTriggerValue);
}
