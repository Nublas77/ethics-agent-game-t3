import { geoArea, geoCentroid, geoInterpolate, geoPath } from "d3-geo";

const radians = Math.PI / 180;

function clockwisePolygon(coordinates) {
    const polygon = { type: "Polygon", coordinates };
    // d3-geo uses clockwise exterior rings for areas smaller than a hemisphere.
    if (geoArea(polygon) > 2 * Math.PI) {
        polygon.coordinates = coordinates.map((ring) => ring.slice().reverse());
    }
    return polygon;
}

export function clockwiseGeometry(geometry) {
    if (geometry.type === "Polygon") return clockwisePolygon(geometry.coordinates);
    return {
        type: "MultiPolygon",
        coordinates: geometry.coordinates.map((rings) => clockwisePolygon(rings).coordinates),
    };
}

export function countryFrame(geometry) {
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    const mainland = polygons.map(clockwisePolygon).reduce((largest, next) => (
        geoArea(next) > geoArea(largest) ? next : largest
    ));
    // Use the main landmass so distant territories do not force an overview zoom.
    const [lng, lat] = geoCentroid(mainland);
    const centerLat = lat * radians;
    const sinCenter = Math.sin(centerLat);
    const cosCenter = Math.cos(centerLat);
    const points = mainland.coordinates[0].map(([pointLng, pointLat]) => {
        const latitude = pointLat * radians;
        const deltaLng = (pointLng - lng) * radians;
        const y = Math.sin(latitude);
        const z = Math.cos(latitude) * Math.cos(deltaLng);
        return {
            x: Math.cos(latitude) * Math.sin(deltaLng),
            y: cosCenter * y - sinCenter * z,
            z: sinCenter * y + cosCenter * z,
        };
    });
    return { lng, lat, mainland, points };
}

export function countryAltitude(frame, width, height, fieldOfView) {
    const view = Math.tan(fieldOfView * radians / 2);
    const horizontal = view * (width / height) * 0.66;
    const vertical = view * 0.56;
    // At altitude a, a border point at z is 1 + a - z from the camera.
    // Leave margins around the projected borders and keep them above the horizon.
    return frame.points.reduce((altitude, { x, y, z }) => Math.max(
        altitude,
        Math.abs(x) / horizontal + z - 1,
        Math.abs(y) / vertical + z - 1,
        1 / z - 1,
    ), 0.30);
}

export function countryCanvasScale(frame, projection, width, height) {
    const [[left, top], [right, bottom]] = geoPath(projection).bounds(frame.mainland);
    return Math.min(
        width * 0.33 / Math.max(Math.abs(left), Math.abs(right)),
        height * 0.28 / Math.max(Math.abs(top), Math.abs(bottom)),
        Math.min(width, height) * 2.8,
    );
}

const transition = (p) => p * p * (3 - 2 * p);
const lerp = (a, b, t) => a + (b - a) * t;

export function globeFlight(from, target, overview) {
    const route = geoInterpolate([from.lng, from.lat], [target.lng, target.lat]);
    const rotate = route.distance > 0.055;
    const pullBack = rotate && from.altitude < overview * 0.84 ? 310 : 0;
    const turn = rotate ? 780 : 0;
    const approach = rotate ? 640 : 500;
    const duration = pullBack + turn + approach;

    return {
        duration,
        position(elapsed) {
            if (elapsed >= duration) return target;
            if (elapsed < pullBack) {
                return { ...from, altitude: lerp(from.altitude, overview, transition(elapsed / pullBack)) };
            }
            if (elapsed < pullBack + turn) {
                const progress = transition((elapsed - pullBack) / turn);
                const [lng, lat] = route(progress);
                const altitude = lerp(pullBack ? overview : from.altitude, overview, progress);
                return { lng, lat, altitude };
            }
            const progress = transition((elapsed - pullBack - turn) / approach);
            const [lng, lat] = rotate ? [target.lng, target.lat] : route(progress);
            const altitude = lerp(rotate ? overview : from.altitude, target.altitude, progress);
            return { lng, lat, altitude };
        },
    };
}
