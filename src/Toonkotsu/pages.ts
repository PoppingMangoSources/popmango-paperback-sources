/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Popmango */

/**
 * Tall pages: the site serves them as an SVG of stacked image slices, which
 * the app cannot read, so they are drawn into one image here.
 *
 * Each slice is a base64 image inside the SVG, placed by its x, y, width and
 * height. `<use>` copies of a slice, shifted down or up, fill the seams
 * between slices; slices are drawn over them (0.9 draws every copy first),
 * so a copy only shows where no slice is. Ordinary pages are plain images and
 * never come here.
 */

import type { RawData } from "@paperback/types";

interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Slice extends Rect {
    id: string;
    /** The image, base64. */
    data: string;
}

export interface PageLayout {
    width: number;
    height: number;
    slices: Slice[];
    /** Where each copy goes, by the index of the slice it copies. */
    copies: Array<Rect & { slice: number }>;
}

const attribute = (tag: string, name: string): string | undefined =>
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((value) => value !== undefined);

const number = (tag: string, name: string): number => Number(attribute(tag, name)) || 0;

const tags = (svg: string, name: string): string[] => svg.match(new RegExp(`<${name}\\s[^>]*>`, "g")) ?? [];

/** Whether a page is one of the SVG ones, from its type or its first characters. */
export const isSvgPage = (contentType: string | undefined, start: string): boolean =>
    (contentType ?? "").toLowerCase().includes("svg") || /^\s*(?:<\?xml|<svg)/i.test(start);

export function parsePage(svg: string): PageLayout | undefined {
    const page = tags(svg, "svg")[0];
    if (page === undefined) {
        return undefined;
    }
    const slices = tags(svg, "image").flatMap((tag): Slice[] => {
        const href = attribute(tag, "href") ?? attribute(tag, "xlink:href") ?? "";
        const data = /^data:[^,]*;base64,/i.exec(href) ? href.slice(href.indexOf(",") + 1) : undefined;
        return data
            ? [{ id: attribute(tag, "id") ?? "", data, x: number(tag, "x"), y: number(tag, "y"), width: number(tag, "width"), height: number(tag, "height") }]
            : [];
    });
    const copies = tags(svg, "use").flatMap((tag) => {
        const target = (attribute(tag, "href") ?? attribute(tag, "xlink:href") ?? "").replace(/^#/, "");
        const index = slices.findIndex(({ id }) => id !== "" && id === target);
        const slice = slices[index];
        return slice ? [{ slice: index, x: slice.x + number(tag, "x"), y: slice.y + number(tag, "y"), width: slice.width, height: slice.height }] : [];
    });
    const width = number(page, "width") || Number(attribute(page, "viewBox")?.trim().split(/[\s,]+/)[2]) || 0;
    const height = number(page, "height") || Number(attribute(page, "viewBox")?.trim().split(/[\s,]+/)[3]) || 0;
    return slices.length > 0 && width > 0 && height > 0 ? { width, height, slices, copies } : undefined;
}

/**
 * The rows of a copy that no slice covers, as [top, bottom) in page units.
 *
 * Slices are drawn over every copy, so this is all of a copy that shows.
 */
export function uncovered(copy: Rect, layout: PageLayout): Array<[number, number]> {
    let open: Array<[number, number]> = [[Math.max(0, copy.y), Math.min(layout.height, copy.y + copy.height)]];
    for (const slice of layout.slices) {
        if (slice.x > copy.x || slice.x + slice.width < copy.x + copy.width) {
            continue;
        }
        const top = slice.y;
        const bottom = slice.y + slice.height;
        open = open.flatMap(([from, to]): Array<[number, number]> =>
            bottom <= from || top >= to
                ? [[from, to]]
                : [
                      ...(top > from ? [[from, top] as [number, number]] : []),
                      ...(bottom < to ? [[bottom, to] as [number, number]] : []),
                  ],
        );
    }
    return open.filter(([from, to]) => to > from);
}

const BASE64 = new Uint8Array(256).fill(255);
"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".split("").forEach((character, index) => {
    BASE64[character.charCodeAt(0)] = index;
});
BASE64["-".charCodeAt(0)] = 62;
BASE64["_".charCodeAt(0)] = 63;

/** Base64 to bytes; the runtime has no atob, and a page is megabytes of it. */
export function decodeBase64(text: string): Uint8Array {
    const out = new Uint8Array(Math.floor((text.length * 3) / 4) + 3);
    let length = 0;
    let buffer = 0;
    let bits = 0;
    for (let index = 0; index < text.length; index++) {
        const value = BASE64[text.charCodeAt(index) & 0xff] ?? 255;
        if (value === 255) {
            continue;
        }
        buffer = ((buffer << 6) | value) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[length++] = (buffer >> bits) & 0xff;
        }
    }
    return out.subarray(0, length);
}

/** The bytes as text, for an SVG the app handed over as data only. */
export function asciiOf(bytes: Uint8Array): string {
    let text = "";
    for (let start = 0; start < bytes.length; start += 8192) {
        text += String.fromCharCode(...bytes.subarray(start, start + 8192));
    }
    return text;
}

/**
 * Puts one slice into the page's own buffer, which is the only native buffer
 * a 0.8 source can fill (App.createRawData returns null): the slice first,
 * then an ISOBMFF "free" box over the rest, which image readers skip. The
 * buffer always has room, since the page held the slice as base64.
 */
function load(buffer: Uint8Array, slice: Uint8Array): void {
    const rest = buffer.length - slice.length;
    if (rest < 8) {
        throw new Error("Couldn't read this page: a slice is larger than the page.");
    }
    buffer.set(slice, 0);
    buffer[slice.length] = (rest >>> 24) & 0xff;
    buffer[slice.length + 1] = (rest >>> 16) & 0xff;
    buffer[slice.length + 2] = (rest >>> 8) & 0xff;
    buffer[slice.length + 3] = rest & 0xff;
    buffer.set([0x66, 0x72, 0x65, 0x65], slice.length + 4); // "free"
}

/**
 * Draws a tall page into one image.
 *
 * Each slice is decoded once and drawn right away, before the next one is
 * written over it in the buffer: first its copies where no slice will cover
 * them, then the slice itself. The finished page is a new image, so it is
 * handed back as the canvas's own data; the page's buffer is spent.
 */
export function stitchPage(raw: RawData, layout: PageLayout): { data: RawData; contentType: string } {
    const buffer = App.createByteArray(raw);
    const canvas = App.createPBCanvas();
    let scale = 0;

    layout.slices.forEach((slice, index) => {
        load(buffer, decodeBase64(slice.data));
        const image = App.createPBImage({ data: raw });
        if (!(image.width > 0 && image.height > 0)) {
            throw new Error("This device couldn't decode one of Toonkotsu's page slices.");
        }
        // Slices are drawn at their own size; the page is sized from the first.
        if (scale === 0) {
            scale = slice.width > 0 ? image.width / slice.width : 1;
            canvas.setSize(Math.round(layout.width * scale), Math.round(layout.height * scale));
        }
        const rows = slice.height > 0 ? image.height / slice.height : 1;
        for (const copy of layout.copies.filter((candidate) => candidate.slice === index)) {
            for (const [from, to] of uncovered(copy, layout)) {
                canvas.drawImage(
                    image,
                    0,
                    Math.round((from - copy.y) * rows),
                    image.width,
                    Math.round((to - from) * rows),
                    Math.round(copy.x * scale),
                    Math.round(from * scale),
                );
            }
        }
        canvas.drawImage(image, 0, 0, image.width, image.height, Math.round(slice.x * scale), Math.round(slice.y * scale));
    });

    // JPEG is small and quick for a full page; the others are there for a
    // runtime that cannot write it.
    for (const contentType of ["image/jpeg", "image/webp", "image/png"]) {
        const data = canvas.encode(contentType);
        if (data !== undefined && data !== null && data.length > 0) {
            return { data, contentType };
        }
    }
    throw new Error("This device couldn't save a stitched Toonkotsu page.");
}
