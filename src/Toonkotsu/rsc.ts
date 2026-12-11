/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Popmango */

/**
 * Reads the data a Next.js page hands its own client.
 *
 * The site builds its catalogue, series and reader pages on the server and
 * sends them as a React Server Components ("flight") payload: one row per
 * line, `<hex id>:<value>`, where a value is JSON, a length-prefixed text
 * chunk (`T<hex byte length>,<text>`), or something this reader has no use
 * for (module and hint rows). Objects are spread across rows and joined by
 * `$`-prefixed references, so a row is read with its references followed.
 *
 * Mirrors the reader 0.9 and Mihon's Toonkotsu use; see React's
 * ReactFlightServer for the markers.
 */

export type FlightObject = Record<string, unknown>;

interface Flight {
    /** Row ids, in the order they arrived. */
    order: string[];
    /** JSON rows by id. */
    models: Map<string, unknown>;
    /** Text chunks by id. */
    texts: Map<string, string>;
    /** Rows already read with their references followed. */
    resolved: Map<string, unknown>;
}

const HEX_ID = /^[0-9a-fA-F]+$/;

const tryParse = (text: string): unknown => {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return undefined;
    }
};

export const isObject = (value: unknown): value is FlightObject =>
    value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The JSON value starting at `start`, and where it ends.
 *
 * A row ends at its closing bracket, or at the first whitespace for a bare
 * value; the scan tracks strings so brackets inside them do not count.
 */
function parseValueAt(body: string, start: number): [unknown, number] {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let index = start;

    while (index < body.length) {
        const character = body[index++];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (character === "\\" && inString) {
            escaped = true;
            continue;
        }
        if (character === '"') {
            inString = !inString;
            continue;
        }
        if (inString) {
            continue;
        }
        if (character === "{" || character === "[") {
            depth++;
        } else if (character === "}" || character === "]") {
            if (--depth === 0) {
                return [tryParse(body.slice(start, index)), index];
            }
        } else if (depth === 0 && (character === "\n" || character === "\r" || character === " " || character === "\t")) {
            return [tryParse(body.slice(start, index - 1)), index];
        }
    }
    return [depth === 0 ? tryParse(body.slice(start)) : undefined, index];
}

/** Splits a flight payload into its rows. */
function parseFlight(body: string): Flight {
    const flight: Flight = { order: [], models: new Map(), texts: new Map(), resolved: new Map() };
    let position = 0;

    while (position < body.length) {
        const character = body[position];
        if (character === "\n" || character === "\r") {
            position++;
            continue;
        }
        const colon = body.indexOf(":", position);
        if (colon < 0) {
            break;
        }
        const id = body.slice(position, colon);
        if (!HEX_ID.test(id)) {
            // Not a row start: carry on from the next line.
            const newline = body.indexOf("\n", position);
            if (newline < 0) {
                break;
            }
            position = newline + 1;
            continue;
        }

        position = colon + 1;
        if (body[position] === "T") {
            // T<hex length>,<text>: the length counts UTF-8 bytes, not characters.
            const comma = body.indexOf(",", position);
            if (comma < 0) {
                break;
            }
            const length = parseInt(body.slice(position + 1, comma), 16);
            if (!Number.isFinite(length)) {
                break;
            }
            let bytes = 0;
            let end = comma + 1;
            while (end < body.length && bytes < length) {
                const code = body.charCodeAt(end);
                if (code < 0x80) {
                    bytes += 1;
                } else if (code < 0x800) {
                    bytes += 2;
                } else if (code >= 0xd800 && code <= 0xdbff) {
                    // A surrogate pair is one 4-byte character.
                    bytes += 4;
                    end++;
                } else {
                    bytes += 3;
                }
                end++;
            }
            const text = body.slice(comma + 1, end);
            flight.texts.set(id, text);
            const value = tryParse(text);
            if (value !== undefined) {
                flight.models.set(id, value);
                flight.order.push(id);
            }
            position = end;
        } else {
            const [value, end] = parseValueAt(body, position);
            if (value !== undefined) {
                flight.models.set(id, value);
                flight.order.push(id);
            }
            position = end;
        }
    }
    return flight;
}

const ELEMENT_FIELDS: Record<string, number> = { type: 1, key: 2, props: 3 };

/** One step into a value, reading a React element `["$", type, key, props]` by name. */
function step(value: unknown, segment: string): unknown {
    if (Array.isArray(value)) {
        if (value.length >= 4 && value[0] === "$") {
            const named = ELEMENT_FIELDS[segment];
            if (named !== undefined) {
                return value[named];
            }
        }
        return /^\d+$/.test(segment) ? value[Number(segment)] : undefined;
    }
    return isObject(value) ? value[segment] : undefined;
}

/** A row with every reference in it followed; undefined for an unknown row or a cycle. */
function row(flight: Flight, id: string, reading: Set<string>): unknown {
    if (flight.resolved.has(id)) {
        return flight.resolved.get(id);
    }
    if (!flight.models.has(id) || reading.has(id)) {
        return undefined;
    }
    reading.add(id);
    const value = resolve(flight, flight.models.get(id), reading);
    reading.delete(id);
    flight.resolved.set(id, value);
    return value;
}

/** `<id>` or `<id>:<path>`; a bare id prefers a text chunk. */
function reference(flight: Flight, target: string, reading: Set<string>): unknown {
    const [id = "", ...path] = target.split(":");
    if (path.length === 0 && flight.texts.has(id)) {
        return flight.texts.get(id);
    }
    let value = row(flight, id, reading);
    for (const segment of path) {
        if (value === undefined) {
            return undefined;
        }
        value = step(value, segment);
    }
    return value;
}

function resolveString(flight: Flight, value: string, reading: Set<string>): unknown {
    if (value.length < 2 || value[0] !== "$") {
        return value;
    }
    if (value === "$undefined") {
        return null;
    }
    if (value === "$Infinity" || value === "$-Infinity" || value === "$NaN" || value === "$-0") {
        return value.slice(1);
    }
    const kind = value[1];
    if (kind === "$") {
        return value.slice(1);
    }
    if (kind === "D" || kind === "n") {
        return value.slice(2);
    }
    if (kind === "Q") {
        // A Map: a row of [key, value] pairs.
        const pairs = reference(flight, value.slice(2), reading);
        if (!Array.isArray(pairs)) {
            return value;
        }
        const map: FlightObject = {};
        for (const pair of pairs) {
            if (Array.isArray(pair) && pair.length === 2) {
                map[String(pair[0])] = pair[1];
            }
        }
        return map;
    }
    if (kind === "W") {
        const set = reference(flight, value.slice(2), reading);
        return Array.isArray(set) ? set : value;
    }
    const target = kind === "L" || kind === "@" ? value.slice(2) : value.slice(1);
    const found = reference(flight, target, reading);
    return found === undefined ? value : found;
}

function resolve(flight: Flight, value: unknown, reading: Set<string>): unknown {
    if (typeof value === "string") {
        return resolveString(flight, value, reading);
    }
    if (Array.isArray(value)) {
        return value.map((entry) => resolve(flight, entry, reading));
    }
    if (isObject(value)) {
        const copy: FlightObject = {};
        for (const key of Object.keys(value)) {
            copy[key] = resolve(flight, value[key], reading);
        }
        return copy;
    }
    return value;
}

/** Depth first, each shared value once. */
function search(value: unknown, matches: (value: FlightObject) => boolean, seen: Set<object>): FlightObject | undefined {
    if (value === null || typeof value !== "object" || seen.has(value)) {
        return undefined;
    }
    seen.add(value);
    if (isObject(value) && matches(value)) {
        return value;
    }
    for (const child of Array.isArray(value) ? value : Object.keys(value).map((key) => (value as FlightObject)[key])) {
        const found = search(child, matches, seen);
        if (found !== undefined) {
            return found;
        }
    }
    return undefined;
}

/**
 * Reads a flight payload once, for any number of lookups.
 *
 * `find` returns the first object, in row order and with references
 * followed, that `matches` accepts.
 */
export function readFlight(body: string): { find: (matches: (value: FlightObject) => boolean) => FlightObject | undefined } {
    const flight = parseFlight(body);
    return {
        find: (matches) => {
            const seen = new Set<object>();
            for (const id of flight.order) {
                const found = search(row(flight, id, new Set()), matches, seen);
                if (found !== undefined) {
                    return found;
                }
            }
            return undefined;
        },
    };
}

/**
 * The flight payload inside a whole HTML page.
 *
 * A page carries it in `self.__next_f.push([1, "<text>"])` scripts, cut
 * anywhere, so the pieces are joined before reading.
 */
export function flightFromHtml(html: string): string {
    const pushes = /self\.__next_f\.push\((\[[\s\S]*?\])\)\s*;?\s*<\/script>/g;
    let stream = "";
    let match: RegExpExecArray | null;
    while ((match = pushes.exec(html)) !== null) {
        const push = tryParse(match[1] ?? "");
        if (Array.isArray(push) && push[0] === 1 && typeof push[1] === "string") {
            stream += push[1];
        }
    }
    return stream;
}
