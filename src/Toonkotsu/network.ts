/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Inkdex */
/* Copyright © 2026 Popmango */

import type { Response } from "@paperback/types";

import {
    Application,
    CloudflareError,
    PaperbackInterceptor,
    URL,
    headerValue,
    type InterceptedRequest,
    type ResponseBody,
} from "../../common";

import {
    DOMAIN,
    type BrowseResult,
    type ChaptersResponse,
    type CoverEditions,
    type SiteTag,
    type TitleRecord,
} from "./models";
import { asciiOf, isSvgPage, parsePage, stitchPage } from "./pages";
import { flightFromHtml, isObject, readFlight } from "./rsc";

/**
 * Page images and covers are left to the app's own headers: that is how the
 * pages were shown to load on a device, SVG and all.
 */
const isImage = (url: string): boolean => /\/api\/(?:page|cover)\//.test(url);

export class ToonkotsuInterceptor extends PaperbackInterceptor {
    override async interceptRequest(request: InterceptedRequest): Promise<InterceptedRequest> {
        const headers: Record<string, string> = { ...request.headers };
        if (!isImage(request.url)) {
            headers.accept = headers.rsc
                ? "*/*"
                : /\/api\//.test(request.url)
                  ? "application/json"
                  : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
        }
        headers.referer = headers.referer ?? `${DOMAIN}/`;
        headers["user-agent"] = await Application.getDefaultUserAgent();
        // Without this cookie the site answers a page with a script that sets it and reloads; the API doesn't ask.
        const cookies = /\/api\//.test(request.url) ? request.cookies : { ...request.cookies, tkv: "1" };
        return { ...request, headers, cookies };
    }

    override async interceptResponse(
        request: InterceptedRequest,
        response: Response,
        body: ResponseBody,
    ): Promise<ResponseBody> {
        if (headerValue(response.headers, "cf-mitigated")?.toLowerCase() === "challenge") {
            // The data requests cannot show the challenge; solving it on the
            // site clears the whole domain.
            throw new CloudflareError(
                Application.createRequest({
                    url: `${DOMAIN}/`,
                    method: "GET",
                    headers: { "user-agent": await Application.getDefaultUserAgent() },
                }),
            );
        }
        // Ordinary pages pass through untouched; tall ones come as an SVG of
        // image slices, which the app cannot read, and are drawn into one image.
        if (!/\/api\/page\//.test(request.url) || body.raw === undefined || response.status < 200 || response.status >= 300) {
            return body;
        }
        const bytes = App.createByteArray(body.raw);
        if (!isSvgPage(headerValue(response.headers, "content-type"), asciiOf(bytes.subarray(0, 64)))) {
            return body;
        }
        const layout = parsePage(body.text.includes("<svg") ? body.text : asciiOf(bytes));
        if (layout === undefined) {
            throw new Error("Toonkotsu sent a page this source can't read.");
        }
        const { data, contentType } = stitchPage(body.raw, layout);
        return { text: body.text, raw: data, contentType };
    }
}

/** A chapter's upload id as the app can store it: it refuses ~ and a few others. */
export const toAppId = (value: string): string =>
    encodeURIComponent(value).replace(/[!'*~]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

export const fromAppId = (value: string): string => {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
};

/**
 * A page's server data, as its own client fetches it on navigation.
 *
 * The site sends a request without `_rsc` on to the same address with it.
 */
const fetchRsc = (url: string, fresh = false): Promise<string> =>
    Application.fetchText({
        url: `${url}${url.includes("?") ? "&" : "?"}_rsc=`,
        // The runtime hands back a read made in the last few seconds; this
        // header keeps a retry from matching the read it repeats.
        headers: fresh ? { rsc: "1", "cache-control": "no-cache" } : { rsc: "1" },
    });

/**
 * The catalogue, sorted and filtered; undefined while the site is still
 * preparing a slow list. `fresh` asks again rather than reusing the last answer.
 */
export async function fetchBrowse(params: Record<string, string | undefined>, fresh = false): Promise<BrowseResult | undefined> {
    const url = URL(DOMAIN).addPathComponent("browse");
    for (const [key, value] of Object.entries(params)) {
        url.setQueryItem(key, value);
    }
    const data = readFlight(await fetchRsc(url.build(), fresh)).find((value) => "filters" in value && "result" in value);
    if (data === undefined) {
        throw new Error("Toonkotsu didn't return its catalogue. Try again; if it keeps happening, the source needs an update.");
    }
    const result = data.result;
    if (result === null || result === undefined) {
        return undefined;
    }
    if (!isObject(result) || !Array.isArray(result.items)) {
        throw new Error("Toonkotsu returned a catalogue this source can't read. The source needs an update.");
    }
    return {
        items: (result.items as unknown[]).filter(isTitleRecord),
        page: typeof result.page === "number" ? result.page : 0,
        pages: typeof result.pages === "number" ? result.pages : 0,
    };
}

export const isTitleRecord = (value: unknown): value is TitleRecord =>
    isObject(value) && typeof value.id === "string" && value.id.length > 0 && typeof value.title === "string";

export interface SeriesPage {
    card: TitleRecord;
    synopsis?: string;
    /** Tag names the page shows, spoilers left out. */
    tags: string[];
    altTitles: string[];
    editions?: CoverEditions;
}

/** A series page's data; the site answers a missing series with a 200 page of its own. */
export async function fetchSeries(id: string): Promise<SeriesPage> {
    const flight = readFlight(await fetchRsc(`${DOMAIN}/manga/${id}`));
    const page = flight.find((value) => "manga" in value && "collections" in value && "groups" in value);
    const card = page?.manga;
    if (!isTitleRecord(card)) {
        throw new Error("Toonkotsu didn't return this title. It may have been removed; try again later or migrate it.");
    }

    const description = flight.find((value) => {
        const keys = Object.keys(value);
        return keys.length === 1 && keys[0] === "text" && typeof value.text === "string";
    });
    const tagList = flight.find((value) => {
        const first: unknown = Array.isArray(value.tags) ? value.tags[0] : undefined;
        return isObject(first) && "spoiler" in first;
    });
    const tags = ((tagList?.tags as unknown[] | undefined) ?? []).flatMap((tag) =>
        isObject(tag) && typeof tag.name === "string" && tag.spoiler !== true ? [tag.name] : [],
    );

    const ldScript = flight.find((value) => value.type === "application/ld+json");
    const ldHtml = isObject(ldScript?.dangerouslySetInnerHTML) ? ldScript.dangerouslySetInnerHTML.__html : undefined;
    let altTitles: string[] = [];
    if (typeof ldHtml === "string") {
        try {
            const names = (JSON.parse(ldHtml) as { alternateName?: unknown }).alternateName;
            altTitles = Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
        } catch {
            // The alternative titles are a nicety.
        }
    }

    const cover = flight.find((value) => value.mangaId === id && isObject(value.editions));
    return {
        card,
        synopsis: description?.text as string | undefined,
        tags,
        altTitles,
        editions: (cover?.editions as CoverEditions | undefined) ?? (isObject(card.editions) ? card.editions : undefined),
    };
}

/** The site keeps its chapter list to one request a second. */
export async function fetchChapters(id: string): Promise<ChaptersResponse> {
    const [response, body] = await Application.scheduleRequest({
        url: `${DOMAIN}/api/chapters/${id}`,
        headers: { referer: `${DOMAIN}/manga/${id}` },
    });
    if (response.status === 429) {
        throw new Error("Toonkotsu is limiting requests right now. Try again in a minute.");
    }
    if (response.status === 404) {
        throw new Error("Toonkotsu has no chapter list for this title. It may have been removed; migrate it.");
    }
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Couldn't load the chapters (status ${response.status}).`);
    }
    let data: unknown;
    try {
        data = JSON.parse(body.text);
    } catch {
        throw new Error("Toonkotsu returned a chapter list this source can't read. The source needs an update.");
    }
    if (!isObject(data) || !Array.isArray(data.chapters)) {
        throw new Error("Toonkotsu returned a chapter list this source can't read. The source needs an update.");
    }
    return {
        chapters: (data.chapters as unknown[]).filter(
            (row): row is ChaptersResponse["chapters"][number] => isObject(row) && typeof row.id === "string" && row.id.length > 0,
        ),
        numbersReset: data.numbersReset === true,
    };
}

/** Likes by upload; only a tie-breaker, so a failed request counts as none. */
export async function fetchChapterLikes(id: string): Promise<Record<string, number>> {
    try {
        const [response, body] = await Application.scheduleRequest({
            url: `${DOMAIN}/api/chapter-likes/${id}`,
            headers: { referer: `${DOMAIN}/manga/${id}` },
        });
        if (response.status < 200 || response.status >= 300) {
            return {};
        }
        const likes = (JSON.parse(body.text) as { likes?: unknown }).likes;
        return isObject(likes) ? (likes as Record<string, number>) : {};
    } catch (error: unknown) {
        if (error instanceof CloudflareError) {
            throw error;
        }
        return {};
    }
}

export async function fetchTags(): Promise<SiteTag[]> {
    const data = await Application.fetchJSON<{ tags?: unknown }>({ url: `${DOMAIN}/api/tags` });
    return (Array.isArray(data.tags) ? data.tags : []).filter(
        (tag): tag is SiteTag =>
            isObject(tag) && typeof tag.id === "string" && typeof tag.name === "string" && typeof tag.group === "string",
    );
}

/** An upload's page count, from its reader page, for one the chapter list didn't give. */
export async function fetchPageCount(upload: string): Promise<number> {
    const data = readFlight(await fetchRsc(`${DOMAIN}/read/${upload}`)).find(
        (value) => value.id === upload && typeof value.pages === "number",
    );
    if (data === undefined || typeof data.pages !== "number" || data.pages <= 0) {
        throw new Error("This upload is no longer available. Refresh the chapter list.");
    }
    return data.pages;
}

/**
 * The id the site now gives a title saved before its relaunch.
 *
 * The old address still leads to the title, so its page says the new id.
 * 0.8 does not report where a redirect ended, so the page is read for it:
 * its canonical address first, then its server data. Undefined when the
 * page names no title.
 */
export async function fetchCurrentId(oldId: string): Promise<string | undefined> {
    const [response, body] = await Application.scheduleRequest({ url: `${DOMAIN}/title/${oldId}` });
    if (response.status === 404) {
        return undefined;
    }
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Couldn't look up this title's new address (status ${response.status}).`);
    }
    const html = body.text;
    // Attributes come in any order, so each tag is read whole.
    for (const tag of html.match(/<(?:link|meta)\b[^>]*>/gi) ?? []) {
        if (/\b(?:rel=["']canonical["']|property=["']og:url["'])/i.test(tag)) {
            const linked = /\b(?:href|content)=["'][^"']*\/manga\/([0-9a-z]+)/i.exec(tag)?.[1];
            if (linked) {
                return linked;
            }
        }
    }
    const redirect = /NEXT_REDIRECT;[a-z]+;\/manga\/([0-9a-z]+)/i.exec(html)?.[1];
    if (redirect) {
        return redirect;
    }
    const page = readFlight(flightFromHtml(html)).find((value) => "manga" in value && "collections" in value && "groups" in value);
    return isTitleRecord(page?.manga) ? page.manga.id : undefined;
}
