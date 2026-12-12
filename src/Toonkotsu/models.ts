/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Inkdex */
/* Copyright © 2026 Popmango */

import { DiscoverSectionType, type DiscoverSection, type Tag } from "../../common";

export const DOMAIN = "https://toonkotsu.com";
/** Where the site's own reader loads pages and covers from. */
export const IMAGE_DOMAIN = "https://img.toonkotsu.com";

export const STATE_KEYS = {
    CONTENT_RATINGS: "toonkotsu_content_ratings",
    TYPES: "toonkotsu_types",
    /** Tag ids; a value saved before the relaunch is a tag name, matched by name. */
    HIDDEN_TAGS: "toonkotsu_hidden_tags",
    VISIBLE_SECTIONS: "toonkotsu_visible_sections",
    DEDUPLICATE_CHAPTERS: "toonkotsu_deduplicate_chapters",
    HIDDEN_GROUPS: "toonkotsu_hidden_groups",
    PREFERRED_GROUPS: "toonkotsu_preferred_groups",
    /** The site's tag list, kept for a day. */
    TAGS: "toonkotsu_tags",
    /** Library ids from before the relaunch, by the id the site now gives them. */
    ID_MAP: "toonkotsu_id_map",
} as const;

export const SETTINGS_KEYS = Object.values(STATE_KEYS);

/** How many uploads of a chapter to list. One per Chapter is stored as the old Deduplicate switch. */
export const CHAPTER_LIST_OPTIONS = [
    { id: "group", title: "One per Group" },
    { id: "chapter", title: "One per Chapter" },
];

export const SECTIONS = {
    MOST_READ: "most-read",
    LATEST: "latest",
    RECENTLY_ADDED: "recently-added",
    TOP_RATED: "top-rated",
    COMPLETED: "completed",
} as const;

export type SectionId = (typeof SECTIONS)[keyof typeof SECTIONS];

/**
 * The home page rows, each a sort of the site's catalogue.
 *
 * The relaunched site has no trending, hidden-gem or seasonal lists any more,
 * so those rows went with it; Top Rated is its rating sort.
 */
export const SECTION_DEFINITIONS: Record<SectionId, DiscoverSection & { params: Record<string, string> }> = {
    [SECTIONS.MOST_READ]: {
        id: SECTIONS.MOST_READ,
        title: "Most Read",
        type: DiscoverSectionType.featured,
        params: { sort: "follows" },
    },
    [SECTIONS.LATEST]: {
        id: SECTIONS.LATEST,
        title: "Latest Updates",
        type: DiscoverSectionType.simpleCarousel,
        params: { sort: "updated" },
    },
    [SECTIONS.RECENTLY_ADDED]: {
        id: SECTIONS.RECENTLY_ADDED,
        title: "Recently Added",
        type: DiscoverSectionType.simpleCarousel,
        params: { sort: "added" },
    },
    [SECTIONS.TOP_RATED]: {
        id: SECTIONS.TOP_RATED,
        title: "Top Rated",
        type: DiscoverSectionType.simpleCarousel,
        params: { sort: "rating" },
    },
    [SECTIONS.COMPLETED]: {
        id: SECTIONS.COMPLETED,
        title: "Completed",
        type: DiscoverSectionType.simpleCarousel,
        params: { sort: "follows", status: "completed" },
    },
};

export const SECTION_IDS: SectionId[] = Object.values(SECTIONS);
export const SECTION_OPTIONS: Tag[] = SECTION_IDS.map((id) => ({ id, title: SECTION_DEFINITIONS[id].title }));

/** The site's sort menu, in its order. */
export const SORT_OPTIONS: Tag[] = [
    { id: "relevance", title: "Best Match" },
    { id: "follows", title: "Most Read" },
    { id: "rating", title: "Top Rated" },
    { id: "updated", title: "Latest Chapter" },
    { id: "added", title: "Recently Added" },
    { id: "title", title: "Title" },
    { id: "year", title: "Year" },
];

export const ORDER_OPTIONS: Tag[] = [
    { id: "desc", title: "Descending" },
    { id: "asc", title: "Ascending" },
];

export const CONTENT_RATING_OPTIONS: Tag[] = [
    { id: "safe", title: "Safe" },
    { id: "suggestive", title: "Suggestive" },
    { id: "erotica", title: "Erotica" },
    { id: "pornographic", title: "Pornographic" },
];

export const DEFAULT_CONTENT_RATINGS = ["safe", "suggestive", "erotica"];

/**
 * Types, by the original language the site files them under.
 *
 * The ids are the ones saved before the relaunch, which also had an "Other"
 * type the site no longer offers.
 */
export const TYPE_OPTIONS = [
    { id: "manga", title: "Manga", origin: "ja" },
    { id: "manhwa", title: "Manhwa", origin: "ko" },
    { id: "manhua", title: "Manhua", origin: "zh" },
    { id: "oel", title: "Comics", origin: "en" },
];

export const STATUS_OPTIONS: Tag[] = [
    { id: "ongoing", title: "Ongoing" },
    { id: "completed", title: "Completed" },
    { id: "hiatus", title: "Hiatus" },
    { id: "cancelled", title: "Cancelled" },
];

export const DEMOGRAPHIC_OPTIONS: Tag[] = [
    { id: "shounen", title: "Shounen" },
    { id: "shoujo", title: "Shoujo" },
    { id: "seinen", title: "Seinen" },
    { id: "josei", title: "Josei" },
    { id: "none", title: "None" },
];

export const MATCH_MODE_OPTIONS: Tag[] = [
    { id: "all", title: "All of them" },
    { id: "any", title: "Any of them" },
];

export const CHAPTER_COUNT_OPTIONS: Tag[] = [
    { id: "-30", title: "Up to 30" },
    { id: "30-100", title: "30 to 100" },
    { id: "100-200", title: "100 to 200" },
    { id: "200-", title: "200 or more" },
];

/** The site's tag groups, in its order. */
export const TAG_GROUPS = [
    { id: "genre", title: "Genres" },
    { id: "format", title: "Format" },
    { id: "theme", title: "Themes" },
    { id: "content", title: "Content" },
];

/**
 * Search filter sections, whose ids namespace the tags inside them.
 *
 * 0.8 has no search form, so the site's choices from a list become tag
 * sections; every tag group filters the same tags parameter, so they share
 * one namespace.
 */
export const FILTERS = {
    SORT: "sort",
    ORDER: "order",
    RATING: "rating",
    STATUS: "status",
    DEMOGRAPHIC: "demo",
    COUNTRY: "country",
    TAG: "genre",
    MODE: "incmode",
    CHAPTERS: "chapters",
} as const;

/** The free-text boxes offered beside the filters. */
export const FIELDS = {
    YEAR_FROM: "year_from",
    YEAR_TO: "year_to",
} as const;

export const FILTER_SEPARATOR = "::";

/** Builds a tag that remembers which filter it came from. */
export function filterTag(section: string, id: string, title: string): Tag {
    return { id: `${section}${FILTER_SEPARATOR}${id}`, title };
}

export function splitFilterTag(tagId: string): { section: string; value: string } | undefined {
    const index = tagId.indexOf(FILTER_SEPARATOR);
    if (index <= 0) {
        return undefined;
    }
    return { section: tagId.slice(0, index), value: tagId.slice(index + FILTER_SEPARATOR.length) };
}

export interface PageMetadata {
    page: number;
    /** Titles shown so far, which numbers the ranked row. */
    shown?: number;
}

/** A catalogue card, the same on listings and a series page. */
export interface TitleRecord {
    id: string;
    title: string;
    altTitle?: string | null;
    native?: string | null;
    /** A cover file, when there are no editions. */
    cover?: string | null;
    status?: string | null;
    year?: number | null;
    /** The site's score. */
    rating?: number | null;
    authors?: string[] | null;
    artists?: string[] | null;
    demographic?: string | null;
    tagNames?: string[] | null;
    /** Cover editions on a listing; a reference to the cover's on a series page. */
    editions?: unknown;
    chapters?: number | null;
    contentRating?: string | null;
    adult?: boolean | null;
    suggestive?: boolean | null;
}

export interface CoverEditions {
    /** English edition. */
    e?: string | null;
    /** Original edition. */
    o?: string | null;
}

export interface BrowseResult {
    items: TitleRecord[];
    /** From 0. */
    page: number;
    pages: number;
}

/** One upload: one group's copy of a chapter. */
export interface ChapterRow {
    /** `<series id>~x~<upload>~ch<number>`. */
    id: string;
    volume?: string | number | null;
    number?: string | number | null;
    title?: string | null;
    pages: number;
    date?: string | null;
    groups?: string[] | null;
    /** Uploads the site's list leaves out. */
    also?: string[] | null;
}

export interface ChaptersResponse {
    chapters: ChapterRow[];
    /** Numbering restarts each volume, so a chapter is its volume and number. */
    numbersReset?: boolean;
}

export interface SiteTag {
    id: string;
    name: string;
    group: string;
}
