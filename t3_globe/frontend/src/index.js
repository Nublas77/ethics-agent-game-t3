import Globe from "globe.gl";
import { geoContains, geoDistance, geoGraticule10, geoOrthographic, geoPath } from "d3-geo";
import { clockwiseGeometry, countryAltitude, countryCanvasScale, countryFrame, globeFlight } from "./camera.js";
import countries from "./countries.json";
import population from "./population.json";
import { mountCountryPicker } from "./country-picker.js";
import "./globe.css";

const instances = new WeakMap();
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const radians = Math.PI / 180;
const MIN_ZOOM_STEP = -3;
const MAX_ZOOM_STEP = 4;
const zoomScaleFor = (step) => 1.25 ** step;
const countryByCode = new Map(countries.map((country) => [country.properties.code, country]));
const countryShapes = countries.map((feature) => ({...feature, geometry: clockwiseGeometry(feature.geometry)}));
const countryNames = new Intl.DisplayNames(["ko"], {type: "region", fallback: "none"});
const populationNumber = new Intl.NumberFormat("ko-KR");
const countryOptions = countries.map(({properties}) => ({
    code: properties.code,
    iso2: properties.iso2,
    english: properties.name,
    name: (properties.iso2 && countryNames.of(properties.iso2)) || properties.name,
})).sort((a, b) => a.name.localeCompare(b.name, "ko"));

function countryAt(coordinates) {
    if (!coordinates) return undefined;
    return countryShapes.find((country) => geoContains(country, coordinates))?.properties.code;
}

function geographicProfile(code) {
    const feature = countryByCode.get(code);
    const {lat, lng} = countryFrame(feature.geometry);
    const name = (feature.properties.iso2 && countryNames.of(feature.properties.iso2)) || feature.properties.name;
    return {iso: code, name, english: feature.properties.name, location: name, lat, lng};
}

function frameFor(profile) {
    const country = countryByCode.get(profile.iso);
    return country ? countryFrame(country.geometry) : null;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

function sourceLink(source) {
    const link = element("a", "atlas-source", source.label);
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
}

function renderRegional(content, region) {
    const bar = element("div", "atlas-demographic-bar");
    bar.setAttribute("aria-hidden", "true");
    const list = element("dl", "atlas-demographic-list");
    const total = region.groups.reduce((sum, item) => sum + item.population, 0);
    for (const group of region.groups) {
        const share = group.population / total * 100;
        const segment = element("span");
        segment.style.width = `${share}%`;
        bar.append(segment);
        const row = element("div");
        row.append(
            element("dt", "", group.label),
            element("dd", "", `${group.population.toLocaleString("ko-KR")}명 · ${share.toFixed(1)}%`),
        );
        list.append(row);
    }
    content.replaceChildren(bar, list, sourceLink(region.source));
}

function formatPopulation(count) {
    if (count < 10_000) return `약 ${populationNumber.format(count)} 명`;

    const tenThousands = Math.round(count / 10_000);
    const hundredMillions = Math.floor(tenThousands / 10_000);
    const remainder = tenThousands % 10_000;
    const units = [];
    if (hundredMillions) units.push(`${populationNumber.format(hundredMillions)}억`);
    if (remainder) units.push(`${populationNumber.format(remainder)}만`);
    return `약 ${units.join(" ")} 명`;
}

function populationFacts(code) {
    const count = population.totals[code];
    if (count === undefined) return undefined;
    const {period = `${population.year}년`, source = population.source} = population.details[code] ?? {};
    const metric = count === 0
        ? {label: "상주 인구", value: "상주 주민 없음", period}
        : {label: "전체 인구", value: formatPopulation(count), period};
    return {metrics: [metric], source};
}

function renderProfile(panel, actions, profile, group, openCases, openRegion) {
    actions.replaceChildren();
    panel.replaceChildren(
        element("h2", "atlas-title", profile.name),
        element("p", "atlas-english", profile.english),
    );
    if (!profile.iso) {
        panel.append(element("p", "atlas-context", "수업에서 비교하는 지역입니다. 국가별 인구는 조사 위치 목록에서 확인할 수 있습니다."));
        return null;
    }

    const facts = profile.facts ?? populationFacts(profile.iso);
    if (facts) {
        const metrics = element("dl", "atlas-metrics");
        for (const metric of facts.metrics) {
            const row = element("div", "atlas-metric");
            const value = element("dd", "", metric.value);
            value.append(element("small", "", metric.period));
            row.append(element("dt", "", metric.label), value);
            metrics.append(row);
        }
        panel.append(metrics, sourceLink(facts.source));
        if (facts.regional) {
            const toggle = element("button", "atlas-region-toggle", "지역별 인구 보기");
            toggle.type = "button";
            toggle.setAttribute("aria-controls", "atlas-region-box");
            toggle.setAttribute("aria-expanded", "false");
            toggle.addEventListener("click", () => openRegion(facts.regional, toggle));
            actions.append(toggle);
        }
    } else {
        panel.append(element("p", "atlas-context", "등록된 인구 정보가 없습니다."));
    }

    if (!group) return null;
    const button = element("button", "atlas-related", `관련 시나리오 ${group.cases.length}건 →`);
    button.type = "button";
    button.setAttribute("aria-controls", "atlas-case-list");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => openCases(profile.name, group.cases, button));
    actions.append(button);
    return button;
}

function geographicCoordinate(value, positive, negative) {
    return `${Math.abs(value).toFixed(2)}° ${value < 0 ? negative : positive}`;
}

function showPin(pin, x, y) {
    pin.hidden = false;
    pin.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function canvasMap(host, drawMarkers) {
    const canvas = element("canvas", "atlas-fallback");
    host.replaceChildren(canvas);
    host.dataset.renderer = "2d";

    const context = canvas.getContext("2d");
    const grid = geoGraticule10();
    const globe = { type: "Sphere" };
    const projection = geoOrthographic();
    const path = geoPath(projection, context);
    let profile;
    let frame;
    let preview;
    let zoomScale = 1;

    function draw() {
        const width = host.clientWidth;
        const height = host.clientHeight;
        if (!profile || !context || !width || !height) return;

        const scale = Math.min(window.devicePixelRatio, 2);
        canvas.width = width * scale;
        canvas.height = height * scale;
        context.setTransform(scale, 0, 0, scale, 0, 0);
        const center = frame ?? profile;
        projection.translate([0, 0]).scale(1).rotate([-center.lng, -center.lat]);
        const radius = frame
            ? countryCanvasScale(frame, projection, width, height)
            : Math.min(width, height) * 0.43;
        projection.translate([width / 2, height / 2]).scale(radius * zoomScale);

        context.beginPath();
        path(globe);
        const ocean = context.createRadialGradient(width * 0.44, height * 0.38, 0, width * 0.52, height * 0.5, radius * zoomScale);
        ocean.addColorStop(0, "#122f4d");
        ocean.addColorStop(1, "#091a2d");
        context.fillStyle = ocean;
        context.shadowBlur = 22;
        context.shadowColor = "#2972ba";
        context.fill();
        context.shadowBlur = 0;
        context.strokeStyle = "#4a82aa";
        context.stroke();

        context.beginPath();
        path(grid);
        context.strokeStyle = "#254262";
        context.lineWidth = 0.6;
        context.stroke();

        for (const feature of countryShapes) {
            const selected = feature.properties.code === profile.iso;
            context.beginPath();
            path(feature);
            context.fillStyle = selected ? "#327f7c" : "#1b3957";
            context.strokeStyle = selected ? "#87f7df" : "#4c7296";
            context.lineWidth = selected ? 1.3 : 0.6;
            context.fill();
            context.stroke();
        }
        const outlined = countryShapes.find((country) => country.properties.code === preview);
        if (outlined) {
            context.beginPath();
            path(outlined);
            context.strokeStyle = "#ffda85";
            context.lineWidth = 2;
            context.stroke();
        }

        drawMarkers((point) => {
            const coordinates = [point.lng, point.lat];
            return geoDistance([center.lng, center.lat], coordinates) <= Math.PI / 2
                ? projection(coordinates) : null;
        });
    }

    const resize = new ResizeObserver(draw);
    resize.observe(host);
    return {
        focus(next, zoom, _animate, scale) {
            profile = next;
            zoomScale = scale;
            frame = zoom ? frameFor(next) : null;
            draw();
        },
        setZoom(scale) {
            zoomScale = scale;
            draw();
        },
        pickCountry(x, y) {
            const [centerX, centerY] = projection.translate();
            if (Math.hypot(x - centerX, y - centerY) > projection.scale()) return undefined;
            return countryAt(projection.invert([x, y]));
        },
        showPreview(code) {
            preview = code;
            draw();
        },
        destroy() { resize.disconnect(); },
    };
}

function webglMap(host, drawMarkers) {
    const globe = new Globe(host, {
        animateIn: false,
        waitForGlobeReady: false,
        rendererConfig: { alpha: true, antialias: true },
    })
        .backgroundColor("rgba(0,0,0,0)")
        .showGraticules(true)
        .atmosphereColor("#529aff")
        .atmosphereAltitude(0.16)
        .enablePointerInteraction(false)
        .polygonsTransitionDuration(0)
        .polygonAltitude(0.003)
        .polygonCapCurvatureResolution(4)
        .polygonSideColor(() => "rgba(0,0,0,0)")
        .polygonsData(countries);
    host.dataset.renderer = "3d";
    globe.globeMaterial().color.set("#18395a");
    globe.globeMaterial().emissive.set("#061322");
    globe.globeMaterial().shininess = 13;
    globe.renderer().setPixelRatio(Math.min(window.devicePixelRatio, 1.8));

    const controls = globe.controls();
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.rotateSpeed = 0.6;
    let profile;
    let frame;
    let zoomScale = 1;
    let flightFrame;
    let lastIso;
    let preview;

    function colorBorders() {
        globe.polygonStrokeColor(({properties}) => {
            if (properties.code === preview) return "#ffda85";
            return properties.code === lastIso ? "#87f7df" : "#567fa3";
        });
    }

    function overviewAltitude() {
        const ratio = host.clientHeight / Math.max(1, host.clientWidth);
        return 1.88 + Math.max(0, ratio - 1) * 2.55 + (profile.iso ? 0 : 0.35);
    }

    function destination() {
        const center = frame ?? profile;
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        const altitude = frame ? countryAltitude(frame, width, height, globe.camera().fov) : overviewAltitude();
        return {lat: center.lat, lng: center.lng, altitude: altitude / zoomScale};
    }

    function placePins() {
        if (!profile) return;
        // Project HTML markers from the new camera position before the next frame is drawn.
        globe.camera().updateMatrixWorld();
        const camera = globe.pointOfView();
        const cameraLat = camera.lat * radians;
        function project(point) {
            const pointLat = point.lat * radians;
            const bearing = Math.cos((camera.lng - point.lng) * radians);
            const facing = Math.sin(pointLat) * Math.sin(cameraLat)
                + Math.cos(pointLat) * Math.cos(cameraLat) * bearing;
            if (facing <= 1 / (1 + camera.altitude)) return null;
            const { x, y } = globe.getScreenCoords(point.lat, point.lng, 0.009);
            if (x < 0 || y < 0 || x > host.clientWidth || y > host.clientHeight) return null;
            return [x, y];
        }

        drawMarkers(project);
    }

    function setView(position) {
        globe.pointOfView(position);
        placePins();
    }

    function stopFlight() {
        window.cancelAnimationFrame(flightFrame);
        flightFrame = undefined;
        controls.enabled = true;
    }

    function resize() {
        globe.width(Math.max(1, host.clientWidth)).height(Math.max(1, host.clientHeight));
        if (profile && flightFrame === undefined) {
            const { lat, lng } = globe.pointOfView();
            setView({ lat, lng, altitude: destination().altitude });
        }
    }

    const size = new ResizeObserver(resize);
    size.observe(host);
    globe.onZoom(placePins);
    // Do not keep animating a WebGL scene while the user is reading charts.
    const visibility = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) globe.resumeAnimation();
        else globe.pauseAnimation();
    });
    visibility.observe(host);
    resize();

    return {
        focus(next, zoom, animate, scale) {
            stopFlight();
            profile = next;
            frame = zoom ? frameFor(next) : null;
            zoomScale = scale;
            if (next.iso !== lastIso) {
                lastIso = next.iso;
                const highlighted = countryByCode.get(next.iso);
                globe.polygonCapColor((country) => country === highlighted ? "#327f7c" : "#1c3d60");
                colorBorders();
            }

            if (!animate || motion.matches) {
                setView(destination());
                return;
            }

            controls.enabled = false;
            const flight = globeFlight(globe.pointOfView(), destination(), overviewAltitude());
            const started = performance.now();
            function move(now) {
                const elapsed = now - started;
                if (elapsed < flight.duration) {
                    setView(flight.position(elapsed));
                    flightFrame = window.requestAnimationFrame(move);
                } else {
                    stopFlight();
                    setView(destination());
                }
            }
            flightFrame = window.requestAnimationFrame(move);
        },
        setZoom(scale) {
            zoomScale = scale;
            if (flightFrame === undefined) {
                const {lat, lng} = globe.pointOfView();
                setView({lat, lng, altitude: destination().altitude});
            }
        },
        pickCountry(x, y) {
            if (flightFrame !== undefined) return undefined;
            const point = globe.toGlobeCoords(x, y);
            return countryAt(point ? [point.lng, point.lat] : null);
        },
        showPreview(code) {
            preview = code;
            colorBorders();
        },
        destroy() {
            stopFlight();
            size.disconnect();
            visibility.disconnect();
            // Globe.gl's teardown stops its frame loop and releases Three.js buffers.
            globe._destructor();
        },
    };
}

function mount(root, initialData) {
    const host = root.querySelector(".atlas-world");
    const pick = root.querySelector("#atlas-place");
    const panel = root.querySelector(".atlas-profile");
    const profileActions = root.querySelector(".atlas-profile-actions");
    const markerLayer = root.querySelector(".atlas-marker-layer");
    const preset = root.querySelector(".atlas-preset strong");
    const reset = root.querySelector(".atlas-reset");
    const zoomButton = root.querySelector(".atlas-zoom");
    const zoomIn = root.querySelector(".atlas-zoom-in");
    const zoomOut = root.querySelector(".atlas-zoom-out");
    const location = root.querySelector(".atlas-location");
    const coords = root.querySelector(".atlas-coords");
    const list = root.querySelector(".atlas-case-list");
    const listTitle = list.querySelector("h3");
    const listButtons = list.querySelector(".atlas-case-buttons");
    const closeButton = list.querySelector(".atlas-close-cases");
    const regionBox = root.querySelector(".atlas-region-box");
    const regionTitle = regionBox.querySelector("h3");
    const regionContent = regionBox.querySelector(".atlas-region-content");
    const closeRegionButton = regionBox.querySelector(".atlas-close-region");
    const previewBox = root.querySelector(".atlas-preview");
    const previewName = previewBox.querySelector(".atlas-preview-name");
    const confirmCountry = previewBox.querySelector(".atlas-confirm-country");
    const cancelPreview = previewBox.querySelector(".atlas-cancel-preview");
    const pickHint = root.querySelector(".atlas-pick-hint");
    if (window.matchMedia("(pointer: coarse)").matches) {
        pickHint.textContent = "지구본을 눌러 국가 미리보기";
    }
    const controls = new AbortController();
    const options = {signal: controls.signal};
    const countryPicker = mountCountryPicker(root.querySelector(".atlas-location-picker"), focus, options);

    let data = initialData;
    let lastPreset;
    let selection;
    let map;
    let zoomed = false;
    let zoomStep = 0;
    let markers = [];
    let relatedButton;
    let opener;
    let regionOpener;
    let previewCode;
    let press;
    let dragged = false;
    let trigger;
    let navigation = data.navigation;
    let markerRevision = JSON.stringify([data.markers, data.cases]);
    let profileRevision = JSON.stringify(data.profiles);
    const profileKeys = new Map();
    const fallbackProfiles = new Map();
    const keyForCountry = (code) => profileKeys.get(code) ?? `geo:${code}`;

    function resolveProfile(key) {
        if (data.profiles[key]) return data.profiles[key];
        const code = key?.startsWith("geo:") && key.slice(4);
        if (!countryByCode.has(code)) return undefined;
        if (!fallbackProfiles.has(code)) fallbackProfiles.set(code, geographicProfile(code));
        return fallbackProfiles.get(code);
    }

    function closeRegion(restoreFocus = false) {
        regionBox.hidden = true;
        regionOpener?.setAttribute("aria-expanded", "false");
        if (restoreFocus) regionOpener?.focus({preventScroll: true});
        regionOpener = undefined;
    }

    function openRegion(region, button) {
        if (regionOpener === button) {
            closeRegion(true);
            return;
        }
        closeCases();
        clearPreview();
        regionOpener = button;
        regionOpener.setAttribute("aria-expanded", "true");
        regionTitle.textContent = `${region.name} · ${region.period}`;
        renderRegional(regionContent, region);
        regionBox.hidden = false;
        regionTitle.focus({preventScroll: true});
    }

    function clearPreview(restoreFocus = false) {
        if (!previewCode) return;
        previewCode = undefined;
        previewBox.hidden = true;
        map.showPreview(undefined);
        if (restoreFocus) pick.focus({preventScroll: true});
    }

    function selectPreview() {
        if (!previewCode) return;
        focus(keyForCountry(previewCode));
        pick.focus({preventScroll: true});
    }

    function hitCountry(event, confirmIfAlreadyPreviewed) {
        if (zoomed || dragged) return;
        const bounds = host.getBoundingClientRect();
        const code = map.pickCountry(event.clientX - bounds.left, event.clientY - bounds.top);
        if (!code) return;
        if (confirmIfAlreadyPreviewed && previewCode === code) {
            selectPreview();
            return;
        }

        closeCases();
        closeRegion();
        previewCode = code;
        previewName.textContent = resolveProfile(keyForCountry(code)).name;
        previewBox.hidden = false;
        map.showPreview(code);
        confirmCountry.focus({preventScroll: true});
    }

    function closeCases(restoreFocus = false) {
        list.hidden = true;
        opener?.setAttribute("aria-expanded", "false");
        if (restoreFocus) opener?.focus({preventScroll: true});
        opener = undefined;
    }

    function showCases(name, cases, button) {
        if (!list.hidden && opener === button) {
            closeCases(true);
            return;
        }
        closeCases();
        closeRegion();
        clearPreview();
        opener = button;
        opener?.setAttribute("aria-expanded", "true");
        listTitle.textContent = `${name} · 시나리오 ${cases.length}건`;
        listButtons.replaceChildren(...cases.map((sid) => {
            const link = element("button", "atlas-case-link", `${data.cases[sid].split(":")[0]} →`);
            link.type = "button";
            link.addEventListener("click", () => {
                closeCases();
                trigger("case", sid);
            });
            return link;
        }));
        list.hidden = false;
        listTitle.focus({preventScroll: true});
        list.scrollIntoView({block: "nearest", behavior: motion.matches ? "instant" : "smooth"});
    }

    function makeMarker(place, country) {
        const button = element("button", "atlas-marker");
        button.type = "button";
        button.hidden = true;
        button.dataset.side = place.labelSide ?? "right";
        button.setAttribute("aria-label", `${place.name} 시나리오 ${place.cases.length}건`);
        button.setAttribute("aria-controls", "atlas-case-list");
        button.setAttribute("aria-expanded", "false");
        button.append(element("span", "atlas-marker-label", `${place.name} ${place.cases.length}건`));
        button.addEventListener("click", () => {
            const key = keyForCountry(country);
            if (selection !== key) {
                focus(key, false);
                showCases(place.name, place.cases, relatedButton);
            } else {
                showCases(place.name, place.cases, button);
            }
        }, options);
        return {button, place};
    }

    function populateMarkers(profile) {
        markers = [];
        if (zoomed) {
            for (const place of data.markers[profile.iso]?.places ?? []) {
                markers.push(makeMarker(place, profile.iso));
            }
        } else {
            for (const [country, group] of Object.entries(data.markers)) {
                const countryProfile = resolveProfile(keyForCountry(country));
                markers.push(makeMarker({...countryProfile, cases: group.cases}, country));
            }
        }
        markerLayer.replaceChildren(...markers.map(({button}) => button));
    }

    function drawMarkers(project) {
        for (const {button, place} of markers) {
            const position = project(place);
            if (position && position[0] > 15 && position[0] < host.clientWidth - 15
                && position[1] > 15 && position[1] < host.clientHeight - 15) {
                showPin(button, ...position);
            } else {
                button.hidden = true;
            }
        }
    }

    function updateZoomControls(step) {
        zoomStep = Math.min(MAX_ZOOM_STEP, Math.max(MIN_ZOOM_STEP, step));
        zoomIn.disabled = zoomStep === MAX_ZOOM_STEP;
        zoomOut.disabled = zoomStep === MIN_ZOOM_STEP;
        return zoomScaleFor(zoomStep);
    }

    function showView(zoom, animate, step = 0) {
        const profile = resolveProfile(selection);
        zoomButton.hidden = !profile.iso;
        zoomed = Boolean(zoom && profile.iso);
        zoomButton.textContent = zoomed ? "지구 전체" : "국가 확대";
        host.dataset.view = zoomed ? "country" : "globe";
        pickHint.hidden = zoomed;
        clearPreview();
        closeCases();
        populateMarkers(profile);
        map.focus(profile, zoomed, animate, updateZoomControls(step));
    }

    function updateProfile() {
        const profile = resolveProfile(selection);
        location.textContent = profile.location;
        coords.textContent = [
            geographicCoordinate(profile.lat, "N", "S"),
            geographicCoordinate(profile.lng, "E", "W"),
        ].join(" · ");
        relatedButton = renderProfile(panel, profileActions, profile, data.markers[profile.iso], showCases, openRegion);
    }

    function focus(key, animate = true) {
        closeRegion();
        selection = key;
        countryPicker.select(key);
        updateProfile();
        panel.scrollTop = 0;
        showView(animate, animate);
    }

    function populatePicker() {
        const researchedCountries = [];
        const otherCountries = [];
        const regions = [];
        profileKeys.clear();
        for (const [key, profile] of Object.entries(data.profiles)) {
            const option = {key, name: profile.name, english: profile.english, code: profile.iso};
            (profile.iso ? researchedCountries : regions).push(option);
            if (profile.iso) profileKeys.set(profile.iso, key);
        }
        for (const country of countryOptions) {
            if (!profileKeys.has(country.code)) otherCountries.push({...country, key: keyForCountry(country.code)});
        }
        countryPicker.setGroups([
            {label: "기본 조사 위치", options: researchedCountries},
            {label: "다른 국가·지역", options: otherCountries},
            {label: "수업 비교 지역", options: regions},
        ]);
    }

    populatePicker();

    try {
        map = webglMap(host, drawMarkers);
    } catch (error) {
        console.info("WebGL 지구본 대신 2D 지도를 표시합니다.", error.message);
        map = canvasMap(host, drawMarkers);
    }

    host.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        map.destroy();
        map = canvasMap(host, drawMarkers);
        if (selection) showView(zoomed, false, zoomStep);
    }, {...options, capture: true, once: true});
    reset.addEventListener("click", () => showView(zoomed, true), options);
    zoomButton.addEventListener("click", () => showView(!zoomed, true), options);
    zoomIn.addEventListener("click", () => map.setZoom(updateZoomControls(zoomStep + 1)), options);
    zoomOut.addEventListener("click", () => map.setZoom(updateZoomControls(zoomStep - 1)), options);
    closeButton.addEventListener("click", () => closeCases(true), options);
    closeRegionButton.addEventListener("click", () => closeRegion(true), options);
    confirmCountry.addEventListener("click", selectPreview, options);
    cancelPreview.addEventListener("click", () => clearPreview(true), options);
    host.addEventListener("pointerdown", (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        press = {id: event.pointerId, x: event.clientX, y: event.clientY};
        dragged = false;
    }, options);
    host.addEventListener("pointermove", (event) => {
        if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) {
            dragged = true;
        }
    }, options);
    host.addEventListener("pointerup", (event) => {
        if (press?.id === event.pointerId && event.pointerType === "touch") hitCountry(event, false);
        press = undefined;
    }, options);
    host.addEventListener("pointercancel", () => { press = undefined; dragged = true; }, options);
    host.addEventListener("dblclick", (event) => {
        if (event.button === 0) hitCountry(event, true);
    }, options);
    root.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        if (!list.hidden) closeCases(true);
        else if (!regionBox.hidden) closeRegion(true);
        else if (!previewBox.hidden) clearPreview(true);
        else return;
        event.stopPropagation();
    }, options);

    return {
        update(next, setTriggerValue) {
            data = next;
            trigger = setTriggerValue;
            preset.textContent = next.presetLabel;
            if (next.navigation !== navigation) {
                navigation = next.navigation;
                const destination = next.navigationTarget;
                const token = navigation;
                const deadline = performance.now() + 1000;
                function navigate() {
                    if (token !== navigation || !root.isConnected) return;
                    const target = document.getElementById(destination);
                    if (target?.getClientRects().length) {
                        target.scrollIntoView({behavior: motion.matches ? "instant" : "smooth"});
                        target.focus({preventScroll: true});
                    } else if (performance.now() < deadline) {
                        requestAnimationFrame(navigate);
                    }
                }
                requestAnimationFrame(navigate);
            }
            const nextProfileRevision = JSON.stringify(data.profiles);
            const profilesChanged = nextProfileRevision !== profileRevision;
            if (profilesChanged) populatePicker();
            const revision = JSON.stringify([data.markers, data.cases]);
            if (next.preset !== lastPreset || !resolveProfile(selection)) {
                focus(next.preset, Boolean(lastPreset));
                lastPreset = next.preset;
            } else if (profilesChanged || revision !== markerRevision) {
                closeRegion();
                updateProfile();
                showView(zoomed, false, zoomStep);
            }
            profileRevision = nextProfileRevision;
            markerRevision = revision;
        },
        destroy() {
            controls.abort();
            map.destroy();
        },
    };
}

export default function render({ parentElement, data, setTriggerValue }) {
    const root = parentElement.querySelector(".atlas");
    if (!root || !data?.profiles) return;
    let instance = instances.get(root);
    if (!instance) {
        instance = mount(root, data);
        instances.set(root, instance);
    }
    instance.update(data, setTriggerValue);

    return () => {
        requestAnimationFrame(() => {
            if (!root.isConnected) {
                instance.destroy();
                instances.delete(root);
            }
        });
    };
}
