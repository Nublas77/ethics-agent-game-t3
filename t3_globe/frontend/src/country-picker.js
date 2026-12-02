export function mountCountryPicker(root, onSelect, listeners) {
    const trigger = root.querySelector("#atlas-place");
    const current = root.querySelector("#atlas-place-value");
    const panel = root.querySelector(".atlas-picker-menu");
    const search = root.querySelector(".atlas-picker-search");
    const list = root.querySelector(".atlas-picker-options");
    const empty = root.querySelector(".atlas-picker-empty");
    let groups = [];
    let selected;
    let results = [];
    let active = -1;

    function setActive(index) {
        results[active]?.removeAttribute("data-active");
        active = index;
        const row = results[active];
        if (!row) {
            search.removeAttribute("aria-activedescendant");
            return;
        }
        row.setAttribute("data-active", "");
        search.setAttribute("aria-activedescendant", row.id);
        // Scroll the bounded list without moving the page or the map.
        if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
        const bottom = row.offsetTop + row.offsetHeight;
        if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }

    function render() {
        const query = search.value.trim().toLocaleLowerCase("ko");
        const contents = document.createDocumentFragment();
        results = [];
        active = -1;
        for (const group of groups) {
            const matching = group.options.filter(({name, english, key, code, iso2}) => {
                const initials = english?.match(/\b[A-Za-z]/g)?.join("");
                return [name, english, key, code, iso2, initials].some((namePart) =>
                    namePart?.toLocaleLowerCase("ko").includes(query));
            });
            if (!matching.length) continue;
            const heading = document.createElement("div");
            heading.className = "atlas-picker-group";
            heading.id = `atlas-picker-group-${contents.childElementCount}`;
            heading.textContent = group.label;
            const options = document.createElement("div");
            options.setAttribute("role", "group");
            options.setAttribute("aria-labelledby", heading.id);
            options.append(heading);
            for (const option of matching) {
                const row = document.createElement("button");
                row.type = "button";
                row.tabIndex = -1;
                row.className = "atlas-picker-option";
                row.id = `atlas-picker-result-${results.length}`;
                row.dataset.key = option.key;
                row.setAttribute("role", "option");
                row.setAttribute("aria-selected", String(option.key === selected));
                row.textContent = option.name;
                options.append(row);
                results.push(row);
            }
            contents.append(options);
        }
        list.replaceChildren(contents);
        list.scrollTop = 0;
        search.removeAttribute("aria-activedescendant");
        empty.hidden = results.length > 0;
    }

    function close(restoreFocus = false) {
        if (panel.hidden) return;
        panel.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
        search.setAttribute("aria-expanded", "false");
        if (restoreFocus) trigger.focus({preventScroll: true});
    }

    function open() {
        panel.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        search.setAttribute("aria-expanded", "true");
        search.value = "";
        render();
        search.focus({preventScroll: true});
    }

    function choose(row) {
        close(true);
        onSelect(row.dataset.key);
    }

    trigger.addEventListener("click", () => panel.hidden ? open() : close(true), listeners);
    trigger.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowDown" || !panel.hidden) return;
        event.preventDefault();
        open();
        if (results.length) setActive(0);
    }, listeners);
    search.addEventListener("input", render, listeners);
    search.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
            event.stopPropagation();
            event.preventDefault();
            close(true);
        } else if (event.key === "Tab") {
            window.setTimeout(() => close(), 0);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!results.length) return;
            const delta = event.key === "ArrowDown" ? 1 : -1;
            setActive(active === -1 && delta < 0 ? results.length - 1 : Math.max(0, Math.min(results.length - 1, active + delta)));
        } else if (event.key === "Enter" && results.length) {
            event.preventDefault();
            choose(results[active < 0 ? 0 : active]);
        }
    }, listeners);
    list.addEventListener("mousedown", (event) => {
        // Keep search focused until the option receives its click.
        if (event.button === 0 && event.target.closest(".atlas-picker-option")) event.preventDefault();
    }, listeners);
    list.addEventListener("click", (event) => {
        const row = event.target.closest(".atlas-picker-option");
        if (row) choose(row);
    }, listeners);
    document.addEventListener("pointerdown", (event) => {
        if (!event.composedPath().includes(root)) close();
    }, listeners);

    return {
        setGroups(next) {
            groups = next;
            this.select(selected);
        },
        select(key) {
            selected = key;
            const item = groups.flatMap((group) => group.options).find((option) => option.key === key);
            current.textContent = item?.name ?? "";
            if (!panel.hidden) render();
        },
    };
}
