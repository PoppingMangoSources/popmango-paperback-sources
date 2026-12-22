/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Inkdex */
/* Copyright © 2026 Popmango */

import {
    Application,
    ContentRating,
    type Chapter,
    type DiscoverSectionItem,
    type SearchResultItem,
    type SourceManga,
    type TagSection,
} from "../../common";

import {
    FILTERS,
    IMAGE_DOMAIN,
    STATUS_OPTIONS,
    TAG_GROUPS,
    filterTag,
    type ChapterRow,
    type ChaptersResponse,
    type CoverEditions,
    type SiteTag,
    type TitleRecord,
} from "./models";
import { toAppId, type SeriesPage } from "./network";

// A tag id is percent-encoded so it passes the app's id rules and decodes back
// to the value the site's filters take.
export const toTagId = toAppId;

export const fromTagId = (id: string): string => {
    try {
        return decodeURIComponent(id);
    } catch {
        return id;
    }
};

/** Library ids saved before the relaunch: five characters, a letter first. */
export const OLD_ID = /^[a-z][0-9a-z]{4}$/;

/** The series a pasted link points at: a series, one of its chapters, or an address from before the relaunch. */
export const parseMangaIdFromUrl = (value: string): string | undefined =>
    /^(?:https?:\/\/)?(?:www\.)?toonkotsu\.com\/(?:manga|read|title)\/([0-9a-z]+)(?:[~\-/?#]|%7e|$)/i.exec(value.trim())?.[1];

const cleanText = (value: string | null | undefined): string =>
    Application.decodeHTMLEntities(value ?? "")
        .replace(/\s+/g, " ")
        .trim();

/** The English edition's cover, else the original's, else the plain cover file. */
export const coverUrl = (record: TitleRecord, editions?: CoverEditions): string => {
    const chosen = editions ?? (record.editions as CoverEditions | undefined);
    const file =
        (chosen?.e ? `ed-e-${chosen.e}.webp` : undefined) ??
        (chosen?.o ? `ed-o-${chosen.o}.webp` : undefined) ??
        record.cover?.trim().replace(/^\/+/, "");
    // 512 pixels wide, as the site's own pages ask for.
    return file ? `${IMAGE_DOMAIN}/api/cover/${record.id}/${file}?s=512` : "";
};

const RATING_LADDER: Array<[RegExp, ContentRating]> = [
    [/^(?:hentai|pornographic|erotica|smut|adult)$/i, ContentRating.ADULT],
    [/^(?:ecchi|mature|suggestive)$/i, ContentRating.MATURE],
];

/**
 * How explicit a title is.
 *
 * The site's own rating when the card carries one, else its adult and
 * suggestive flags, else its tags.
 */
export const contentRatingOf = (record: TitleRecord): ContentRating => {
    const named = record.contentRating?.toLowerCase();
    if (named === "erotica" || named === "pornographic") {
        return ContentRating.ADULT;
    }
    if (named === "suggestive") {
        return ContentRating.MATURE;
    }
    if (named === "safe") {
        return ContentRating.EVERYONE;
    }
    if (record.adult) {
        return ContentRating.ADULT;
    }
    if (record.suggestive) {
        return ContentRating.MATURE;
    }
    const tags = record.tagNames ?? [];
    for (const [pattern, rating] of RATING_LADDER) {
        if (tags.some((tag) => pattern.test(tag.trim()))) {
            return rating;
        }
    }
    return ContentRating.EVERYONE;
};

/** The site's score as the app's 0 to 1; out of 10, or out of 100 when larger. */
const scoreToUnit = (score: number | null | undefined): number | undefined =>
    typeof score === "number" && Number.isFinite(score) && score > 0
        ? Math.min(1, score / (score > 10 ? 100 : 10))
        : undefined;

const chapterCount = (record: TitleRecord): string | undefined =>
    typeof record.chapters === "number" && record.chapters > 0
        ? `${record.chapters} chapter${record.chapters === 1 ? "" : "s"}`
        : undefined;

export const toSearchResults = (records: TitleRecord[]): SearchResultItem[] =>
    records.map((record) => ({
        mangaId: record.id,
        title: cleanText(record.title),
        imageUrl: coverUrl(record),
        subtitle: chapterCount(record),
        contentRating: contentRatingOf(record),
    }));

/**
 * Cards for a home page row.
 *
 * A ranked row numbers its titles by their place in the site's list.
 */
export const toDiscoverItems = (
    records: TitleRecord[],
    type: "featuredCarouselItem" | "simpleCarouselItem",
    firstRank: number,
): DiscoverSectionItem[] =>
    records.map((record, index) => {
        const score = scoreToUnit(record.rating);
        return {
            type,
            mangaId: record.id,
            title: cleanText(record.title),
            imageUrl: coverUrl(record),
            subtitle:
                type === "featuredCarouselItem"
                    ? [`#${firstRank + index}`, score === undefined ? undefined : `★ ${(score * 10).toFixed(1)}`]
                          .filter(Boolean)
                          .join(" • ")
                    : chapterCount(record),
        };
    });

/**
 * Everything the details screen shows.
 *
 * Tags carry the search filters' ids, so tapping one searches for it.
 * `mangaId` is the app's own id for the title, which for a title saved
 * before the relaunch is not the site's.
 */
export const parseMangaDetails = (page: SeriesPage, mangaId: string, siteTags: SiteTag[]): SourceManga => {
    const { card } = page;
    const primaryTitle = cleanText(card.title);
    const secondaryTitles = [
        ...new Set(
            [card.altTitle, card.native, ...page.altTitles]
                .map(cleanText)
                .filter((title) => title && title !== primaryTitle),
        ),
    ];

    const byName = new Map(siteTags.map((tag) => [tag.name.toLowerCase(), tag]));
    const names = new Map<string, string>();
    for (const name of [...(card.tagNames ?? []), ...page.tags]) {
        const clean = cleanText(name);
        if (clean && !names.has(clean.toLowerCase())) {
            names.set(clean.toLowerCase(), clean);
        }
    }
    const grouped = new Map<string, TagSection["tags"]>();
    for (const [key, name] of names) {
        const known = byName.get(key);
        const group = known && TAG_GROUPS.some(({ id }) => id === known.group) ? known.group : "other";
        grouped.set(group, [...(grouped.get(group) ?? []), filterTag(FILTERS.TAG, toTagId(known?.id ?? name), known?.name ?? name)]);
    }
    const demographic = card.demographic?.trim().toLowerCase();
    const tagGroups: TagSection[] = [
        ...[...TAG_GROUPS, { id: "other", title: "Tags" }].flatMap(({ id, title }) => {
            const tags = grouped.get(id);
            return tags?.length ? [{ id, title, tags }] : [];
        }),
        ...(demographic && demographic !== "none"
            ? [
                  {
                      id: "demographics",
                      title: "Demographic",
                      tags: [
                          filterTag(
                              FILTERS.DEMOGRAPHIC,
                              toTagId(demographic),
                              demographic.charAt(0).toUpperCase() + demographic.slice(1),
                          ),
                      ],
                  },
              ]
            : []),
    ];

    const people = (list: string[] | null | undefined): string | undefined =>
        (list ?? []).map(cleanText).filter(Boolean).join(", ") || undefined;
    const status = card.status?.toLowerCase();

    return {
        mangaId,
        mangaInfo: {
            primaryTitle,
            secondaryTitles,
            thumbnailUrl: coverUrl(card, page.editions),
            synopsis: (page.synopsis ?? "")
                .replace(/\r\n?/g, "\n")
                .replace(/\n{3,}/g, "\n\n")
                .trim(),
            contentRating: contentRatingOf(card),
            status: STATUS_OPTIONS.find(({ id }) => id === status)?.title ?? "Unknown",
            author: people(card.authors),
            artist: people(card.artists) ?? people(card.authors),
            rating: scoreToUnit(card.rating),
            tagGroups,
        },
    };
};

const toNumber = (value: string | number | null | undefined): number | undefined => {
    if (value === null || value === undefined || String(value).trim() === "") {
        return undefined;
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
};

export interface ChapterListOptions {
    /** One per Chapter: a single upload of each chapter, rather than one from each group. */
    mainOnly: boolean;
    /** Groups whose uploads are left out, in lower case. */
    hiddenGroups?: readonly string[];
    /** Groups One per Chapter takes a chapter from first, most preferred first, in lower case. */
    preferredGroups?: readonly string[];
    /** Likes by upload, which break ties under One per Chapter. */
    likes?: Readonly<Record<string, number>>;
}

const groupsOf = (row: ChapterRow): string[] =>
    (row.groups ?? []).map((name) => cleanText(name)).filter(Boolean);

/**
 * The chapter list, and each upload's page count.
 *
 * The site lists one upload per group and chapter, oldest first. One per
 * Chapter keeps one of each: the first preferred group's, else the most
 * liked, else the one the site lists first. A chapter is its number, or its
 * volume and number where the numbering restarts each volume. Hidden groups'
 * uploads are left out either way.
 */
export const parseChapters = (
    { chapters, numbersReset }: ChaptersResponse,
    sourceManga: SourceManga,
    { mainOnly, hiddenGroups = [], preferredGroups = [], likes = {} }: ChapterListOptions,
): { chapters: Chapter[]; pages: Map<string, number> } => {
    // The site marks some groups "(Official)", which nobody types.
    const groupKey = (name: string): string => name.toLowerCase().replace(/\s*\(official\)$/, "");
    const hidden = new Set(hiddenGroups.map(groupKey));
    const shown = chapters.filter((row) => !groupsOf(row).some((name) => hidden.has(name.toLowerCase())));
    if (shown.length === 0 && chapters.length > 0) {
        // Otherwise the app is told there are no chapters, as if the site had lost them.
        throw new Error("Every upload of this series is by a group in Hidden Groups.");
    }

    let kept = shown;
    if (mainOnly) {
        const key = (row: ChapterRow): string => {
            const number = toNumber(row.number);
            const volume = numbersReset ? String(toNumber(row.volume) ?? row.volume ?? "") : "";
            return `${volume}|${number ?? `one:${cleanText(row.title) || row.id}`}`;
        };
        const preference = (row: ChapterRow): number => {
            const names = groupsOf(row).map(groupKey);
            const index = preferredGroups.findIndex((group) => names.includes(groupKey(group)));
            return index < 0 ? preferredGroups.length : index;
        };
        const uploadedAt = (row: ChapterRow): number => Date.parse(row.date ?? "") || 0;
        // Preferred group first, then likes, then the newer upload.
        const compare = (a: ChapterRow, b: ChapterRow): number =>
            preference(a) - preference(b) ||
            (likes[b.id] ?? 0) - (likes[a.id] ?? 0) ||
            uploadedAt(b) - uploadedAt(a);
        const best = new Map<string, ChapterRow>();
        for (const row of shown) {
            const current = best.get(key(row));
            if (current === undefined || compare(row, current) < 0) {
                best.set(key(row), row);
            }
        }
        const chosen = new Set(best.values());
        kept = shown.filter((row) => chosen.has(row));
    }

    const hasVolumes = kept.some((row) => toNumber(row.volume) !== undefined);
    const pages = new Map<string, number>();
    const list = kept.map((row, index): Chapter => {
        const chapterId = toAppId(row.id);
        if (typeof row.pages === "number" && row.pages > 0) {
            pages.set(chapterId, row.pages);
        }
        const number = toNumber(row.number);
        const title = cleanText(row.title) || (number === undefined ? "Oneshot" : undefined);
        const date = row.date ? new Date(row.date) : undefined;
        return {
            chapterId,
            sourceManga,
            chapNum: number ?? 0,
            title,
            group: groupsOf(row).join(", ") || undefined,
            // Zero means the series has no volumes; undefined, a chapter not yet in one.
            volume: toNumber(row.volume) ?? (hasVolumes ? undefined : 0),
            publishDate: date && !Number.isNaN(date.getTime()) ? date : undefined,
            langCode: "🇬🇧",
            // The site lists oldest first; the app wants the oldest lowest.
            sortingIndex: index + 1,
        };
    });
    return { chapters: list, pages };
};
