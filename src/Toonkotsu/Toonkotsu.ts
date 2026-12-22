/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Inkdex */
/* Copyright © 2026 Popmango */

import type { CheerioAPI } from "cheerio";

import {
    Capability,
    CloudflareError,
    ContentRating,
    DiscoverSectionType,
    PopmangoSource,
    inputRow,
    selectRow,
    sourceInfo,
    type Chapter,
    type ChapterDetails,
    type DiscoverSection,
    type DiscoverSectionItem,
    type MenuSection,
    type PagedResults,
    type SearchField,
    type SearchQuery,
    type SearchResultItem,
    type SourceManga,
    type Tag,
    type TagSection,
} from "../../common";

import {
    CHAPTER_COUNT_OPTIONS,
    CHAPTER_LIST_OPTIONS,
    CONTENT_RATING_OPTIONS,
    DEFAULT_CONTENT_RATINGS,
    DEMOGRAPHIC_OPTIONS,
    DOMAIN,
    FIELDS,
    FILTERS,
    IMAGE_DOMAIN,
    MATCH_MODE_OPTIONS,
    ORDER_OPTIONS,
    SECTION_DEFINITIONS,
    SECTION_IDS,
    SECTION_OPTIONS,
    SETTINGS_KEYS,
    SORT_OPTIONS,
    STATE_KEYS,
    STATUS_OPTIONS,
    TAG_GROUPS,
    TYPE_OPTIONS,
    filterTag,
    splitFilterTag,
    type BrowseResult,
    type PageMetadata,
    type SectionId,
    type SiteTag,
} from "./models";
import {
    ToonkotsuInterceptor,
    fetchBrowse,
    fetchChapterLikes,
    fetchChapters,
    fetchCurrentId,
    fetchPageCount,
    fetchSeries,
    fetchTags,
    fromAppId,
} from "./network";
import {
    OLD_ID,
    fromTagId,
    parseChapters,
    parseMangaDetails,
    parseMangaIdFromUrl,
    toDiscoverItems,
    toSearchResults,
    toTagId,
} from "./parsers";

export const ToonkotsuInfo = sourceInfo({
    name: "Toonkotsu",
    description: "Extension that pulls content from toonkotsu.com.",
    version: "2.0.0",
    icon: "icon.png",
    language: "English",
    websiteBaseURL: DOMAIN,
    contentRating: ContentRating.MATURE,
    capabilities: [Capability.CHAPTERS, Capability.HOME_PAGE, Capability.CLOUDFLARE, Capability.SETTINGS],
});

const DAY_MS = 24 * 60 * 60 * 1000;

type Params = Record<string, string | undefined>;

export class Toonkotsu extends PopmangoSource {
    /** Page counts from the last chapter list, by chapter id. */
    private pageCounts = new Map<string, number>();
    /** Old ids being looked up, so a library refresh asks once each. */
    private lookups = new Map<string, Promise<string>>();

    constructor(cheerio: CheerioAPI) {
        super(cheerio, {
            domain: DOMAIN,
            settingsKeys: SETTINGS_KEYS,
            // The site keeps its chapter list to one request a second, and
            // 0.8 cannot slow one kind of request alone; pages keep their pace.
            rateLimit: { numberOfRequests: 4, bufferInterval: 1 },
            apiRateLimit: { numberOfRequests: 1, bufferInterval: 1 },
            interceptor: new ToonkotsuInterceptor(),
        });
        // Builds from before the relaunch kept a guest session here, which the
        // site no longer has; nothing stores a cookie now. The Cloudflare
        // clearance lives in the app's own cookie store, not this one.
        this.cookieStorage.clear();
    }

    override getMangaShareUrl(mangaId: string): string {
        const known = this.idMap[mangaId];
        return OLD_ID.test(mangaId) && !known ? `${DOMAIN}/title/${mangaId}` : `${DOMAIN}/manga/${known ?? mangaId}`;
    }

    /** A library refresh needs nothing beyond the id for the chapter list. */
    protected override mangaForChapterList(mangaId: string): SourceManga {
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: "",
                secondaryTitles: [],
                thumbnailUrl: "",
                synopsis: "",
                status: "Unknown",
                contentRating: ContentRating.EVERYONE,
            },
        };
    }

    // -----------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------

    private get contentRatings(): string[] {
        const ratings = this.settings.stringArray(
            STATE_KEYS.CONTENT_RATINGS,
            new Set(CONTENT_RATING_OPTIONS.map(({ id }) => id)),
        );
        return ratings.length > 0 ? [...new Set(ratings)] : DEFAULT_CONTENT_RATINGS;
    }

    private get types(): string[] {
        const ids = TYPE_OPTIONS.map(({ id }) => id);
        const types = this.settings.stringArray(STATE_KEYS.TYPES, new Set(ids));
        return types.length > 0 ? [...new Set(types)] : ids;
    }

    /**
     * The hidden tags' site ids.
     *
     * They are saved encoded, as the settings screen's options are. Tags saved
     * before the relaunch are names, and are matched to the site's tags by
     * name; one the site no longer has is dropped.
     */
    private hiddenTags(siteTags: SiteTag[]): string[] {
        const saved = this.settings.stringArray(STATE_KEYS.HIDDEN_TAGS).map(fromTagId);
        if (siteTags.length === 0) {
            return saved;
        }
        return [
            ...new Set(
                saved.flatMap((value) => {
                    const tag = siteTags.find(
                        (candidate) => candidate.id === value || candidate.name.toLowerCase() === value.toLowerCase(),
                    );
                    return tag ? [tag.id] : [];
                }),
            ),
        ];
    }

    /** The rows to show; nothing chosen means all of them. */
    private get visibleSections(): SectionId[] {
        const visible = this.settings.stringArray(STATE_KEYS.VISIBLE_SECTIONS, new Set<string>(SECTION_IDS)) as SectionId[];
        return visible.length > 0 ? visible : SECTION_IDS;
    }

    /** One per Chapter rather than One per Group. */
    private get deduplicateChapters(): boolean {
        return this.settings.boolean(STATE_KEYS.DEDUPLICATE_CHAPTERS, false);
    }

    /** Group names typed with commas between them, in lower case, each once, in the order given. */
    private groupList(key: string): string[] {
        return [
            ...new Set(
                this.settings
                    .string(key, "")
                    .split(",")
                    .map((name) => name.trim().toLowerCase())
                    .filter(Boolean),
            ),
        ];
    }

    private get idMap(): Record<string, string> {
        const map = this.settings.get(STATE_KEYS.ID_MAP);
        return map !== null && typeof map === "object" ? (map as Record<string, string>) : {};
    }

    override async getSettingsSections(): Promise<MenuSection[]> {
        // When the site cannot be reached, the tags already hidden stay listed
        // so they can still be shown again.
        const siteTags = await this.getTags().catch((): SiteTag[] => []);
        const tagOptions: Tag[] =
            siteTags.length > 0
                ? [...siteTags]
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map(({ id, name }) => ({ id: toTagId(id), title: name }))
                : this.settings.stringArray(STATE_KEYS.HIDDEN_TAGS).map((id) => ({ id, title: fromTagId(id) }));

        return [
            {
                id: "browse",
                header: "Browse",
                footer: "Applies to the home page and search. Choosing no rating or type means the defaults.",
                rows: [
                    selectRow("content_ratings", {
                        label: "Content ratings",
                        options: CONTENT_RATING_OPTIONS,
                        multiple: true,
                        get: () => this.contentRatings,
                        set: (value) => this.settings.set(STATE_KEYS.CONTENT_RATINGS, value),
                    }),
                    selectRow("types", {
                        label: "Types",
                        options: TYPE_OPTIONS,
                        multiple: true,
                        get: () => this.types,
                        set: (value) => this.settings.set(STATE_KEYS.TYPES, value),
                    }),
                    selectRow("hidden_tags", {
                        label: "Hidden tags",
                        options: tagOptions,
                        multiple: true,
                        get: () =>
                            siteTags.length > 0
                                ? this.hiddenTags(siteTags).map(toTagId)
                                : this.settings.stringArray(STATE_KEYS.HIDDEN_TAGS),
                        set: (value) => this.settings.set(STATE_KEYS.HIDDEN_TAGS, value),
                    }),
                ],
            },
            {
                id: "chapters",
                header: "Chapters",
                footer:
                    "One per Chapter keeps one upload of each chapter: your Preferred Groups' first, in list " +
                    "order, otherwise the most liked. Hidden Groups' uploads are left out either way. Separate " +
                    "group names with commas; they aren't case sensitive. Changing these lists other uploads of " +
                    "the same chapters, so chapters read under one choice can show as unread under another.",
                rows: [
                    selectRow("chapter_list", {
                        label: "Chapter List",
                        options: CHAPTER_LIST_OPTIONS,
                        get: () => [this.deduplicateChapters ? "chapter" : "group"],
                        set: (value) => this.settings.set(STATE_KEYS.DEDUPLICATE_CHAPTERS, value[0] === "chapter"),
                    }),
                    inputRow("hidden_groups", {
                        label: "Hidden Groups",
                        get: () => this.settings.string(STATE_KEYS.HIDDEN_GROUPS, ""),
                        set: (value) => this.settings.set(STATE_KEYS.HIDDEN_GROUPS, value),
                    }),
                    inputRow("preferred_groups", {
                        label: "Preferred Groups",
                        get: () => this.settings.string(STATE_KEYS.PREFERRED_GROUPS, ""),
                        set: (value) => this.settings.set(STATE_KEYS.PREFERRED_GROUPS, value),
                    }),
                ],
            },
            {
                id: "sections",
                header: "Home page",
                footer: "Choose which rows appear. Leave everything unticked to show them all.",
                rows: [
                    selectRow("visible_sections", {
                        label: "Rows shown",
                        options: SECTION_OPTIONS,
                        multiple: true,
                        get: () => this.visibleSections,
                        set: (value) => this.settings.set(STATE_KEYS.VISIBLE_SECTIONS, value),
                    }),
                ],
            },
        ];
    }

    // -----------------------------------------------------------------
    // Home page
    // -----------------------------------------------------------------

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        const visible = new Set<string>(this.visibleSections);
        return SECTION_IDS.filter((id) => visible.has(id)).map((id) => {
            const { params: _params, ...section } = SECTION_DEFINITIONS[id];
            return section;
        });
    }

    async getDiscoverSectionItems(section: DiscoverSection, metadata: unknown): Promise<PagedResults<DiscoverSectionItem>> {
        const definition = SECTION_DEFINITIONS[section.id as SectionId];
        if (definition === undefined) {
            return { items: [] };
        }
        const previous = metadata as PageMetadata | undefined;
        const page = previous?.page ?? 1;
        const shown = previous?.shown ?? 0;
        const result = await this.browse({ ...(await this.catalogueParams()), ...definition.params }, page);
        const items = toDiscoverItems(
            result.items,
            section.type === DiscoverSectionType.featured ? "featuredCarouselItem" : "simpleCarouselItem",
            shown + 1,
        );
        return {
            items,
            metadata: hasNext(result) ? ({ page: page + 1, shown: shown + items.length } satisfies PageMetadata) : undefined,
        };
    }

    /**
     * What every catalogue request carries.
     *
     * Every rating or type chosen is the site's own default, so then nothing
     * is sent. A hidden tag a search asks for is shown for that search.
     */
    private async catalogueParams(ratings = this.contentRatings, included: string[] = []): Promise<Params> {
        const siteTags = await this.getTags().catch((error: unknown): SiteTag[] => {
            if (error instanceof CloudflareError) {
                throw error;
            }
            return [];
        });
        const types = this.types;
        return {
            rating: ratings.length < CONTENT_RATING_OPTIONS.length ? ratings.join(",") : undefined,
            origin:
                types.length < TYPE_OPTIONS.length
                    ? TYPE_OPTIONS.filter(({ id }) => types.includes(id))
                          .map(({ origin }) => origin)
                          .join(",")
                    : undefined,
            without: this.hiddenTags(siteTags).filter((id) => !included.includes(id)).join(",") || undefined,
        };
    }

    /** One page of the catalogue; the site's pages count from 0. */
    private async browse(params: Params, page: number): Promise<BrowseResult> {
        const request = { ...params, page: page > 1 ? String(page - 1) : undefined };
        // A slow list comes back empty while the site prepares it. 0.8 cannot
        // wait the 8 seconds the site does, so it asks once more, a request's
        // spacing later, and then says so.
        const result = (await fetchBrowse(request)) ?? (await fetchBrowse(request, true));
        if (result === undefined) {
            throw new Error("Toonkotsu is still preparing this list. Try again in a few seconds.");
        }
        return result;
    }

    // -----------------------------------------------------------------
    // Search
    // -----------------------------------------------------------------

    /**
     * Offers the site's filters as tag sections.
     *
     * 0.8 has no sort control or single-choice picker, so those are tag
     * sections too: where only one value makes sense, the first chosen wins.
     * Every tag group filters the same tags parameter.
     */
    override async getFilterSections(): Promise<TagSection[]> {
        const section = (id: string, title: string, options: readonly Tag[]): TagSection => ({
            id,
            title,
            tags: options.map((option) => filterTag(id, option.id, option.title)),
        });

        let siteTags: SiteTag[] = [];
        try {
            siteTags = await this.getTags();
        } catch (error: unknown) {
            if (error instanceof CloudflareError) {
                throw error;
            }
            // The fixed filters still work without the site's tag list.
        }
        const tagGroups = TAG_GROUPS.flatMap(({ id, title }) => {
            const tags = siteTags
                .filter((tag) => tag.group === id)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((tag) => filterTag(FILTERS.TAG, toTagId(tag.id), tag.name));
            return tags.length > 0 ? [{ id: `${FILTERS.TAG}-${id}`, title, tags }] : [];
        });

        return [
            section(FILTERS.SORT, "Sort by", SORT_OPTIONS),
            section(FILTERS.ORDER, "Order", ORDER_OPTIONS),
            section(FILTERS.RATING, "Content rating", CONTENT_RATING_OPTIONS),
            section(FILTERS.COUNTRY, "Type", TYPE_OPTIONS.map(({ origin, title }) => ({ id: origin, title }))),
            section(FILTERS.STATUS, "Status", STATUS_OPTIONS),
            section(FILTERS.DEMOGRAPHIC, "Demographic", DEMOGRAPHIC_OPTIONS),
            ...tagGroups,
            section(FILTERS.MODE, "Included tags match", MATCH_MODE_OPTIONS),
            section(FILTERS.CHAPTERS, "Chapters", CHAPTER_COUNT_OPTIONS),
        ];
    }

    override async getSearchFieldList(): Promise<SearchField[]> {
        return [
            { id: FIELDS.YEAR_FROM, name: "Year from", placeholder: "e.g. 2015" },
            { id: FIELDS.YEAR_TO, name: "Year to", placeholder: "e.g. 2024" },
        ];
    }

    /** Tags can be ruled out as well as asked for. */
    override async supportsTagExclusion(): Promise<boolean> {
        return true;
    }

    async getSearchResultItems(query: SearchQuery, metadata: unknown): Promise<PagedResults<SearchResultItem>> {
        const title = (query.title ?? "").trim();

        const pastedId = parseMangaIdFromUrl(title);
        if (pastedId) {
            try {
                // A link from before the relaunch is added under the title's new id.
                const manga = await this.getMangaInfo(await this.siteId(pastedId));
                return {
                    items: [
                        {
                            mangaId: manga.mangaId,
                            title: manga.mangaInfo.primaryTitle,
                            imageUrl: manga.mangaInfo.thumbnailUrl,
                            contentRating: manga.mangaInfo.contentRating,
                        },
                    ],
                };
            } catch (error: unknown) {
                if (error instanceof CloudflareError) {
                    throw error;
                }
                // A link that leads nowhere continues as an ordinary search.
            }
        }

        const included = groupTags(query.includedTags);
        const excluded = groupTags(query.excludedTags);
        // The site can only rule out tags, so ruling out one of these asks for the rest.
        const choices = {
            [FILTERS.RATING]: this.contentRatings,
            [FILTERS.COUNTRY]: TYPE_OPTIONS.filter(({ id }) => this.types.includes(id)).map(({ origin }) => origin),
            [FILTERS.STATUS]: STATUS_OPTIONS.map(({ id }) => id),
        };
        for (const [section, all] of Object.entries(choices)) {
            const ruledOut = excluded.get(section);
            if (ruledOut === undefined) {
                continue;
            }
            const rest = (included.get(section) ?? all).filter((id) => !ruledOut.includes(id));
            if (rest.length === 0) {
                return { items: [] };
            }
            included.set(section, rest);
        }
        const chosen = (section: string): string[] => included.get(section) ?? [];

        const page = (metadata as PageMetadata | undefined)?.page ?? 1;
        const ratings = chosen(FILTERS.RATING).length > 0 ? chosen(FILTERS.RATING) : this.contentRatings;
        const includedTags = chosen(FILTERS.TAG).map(fromTagId);
        const excludedTags = (excluded.get(FILTERS.TAG) ?? []).map(fromTagId);
        const params = await this.catalogueParams(ratings, includedTags);

        // Best Match ranks by the text, so without any it is the site's default order.
        const sort = chosen(FILTERS.SORT)[0];
        const year = (field: string): string | undefined => {
            const value = query.parameters[field];
            return typeof value === "string" && /^\d{4}$/.test(value.trim()) ? value.trim() : undefined;
        };

        const result = await this.browse(
            {
                ...params,
                q: title || undefined,
                sort: sort === "relevance" && !title ? undefined : sort,
                // The site's "asc" means reversed, and titles already start at A.
                dir: chosen(FILTERS.ORDER)[0] === (sort === "title" ? "desc" : "asc") ? "asc" : undefined,
                tags: includedTags.join(",") || undefined,
                without: [...new Set([...(params.without?.split(",") ?? []), ...excludedTags])].join(",") || undefined,
                mode: chosen(FILTERS.MODE)[0] === "any" ? "any" : undefined,
                origin: chosen(FILTERS.COUNTRY).join(",") || params.origin,
                status: chosen(FILTERS.STATUS).join(",") || undefined,
                demographic: chosen(FILTERS.DEMOGRAPHIC).join(",") || undefined,
                ch: chosen(FILTERS.CHAPTERS)[0],
                from: year(FIELDS.YEAR_FROM),
                to: year(FIELDS.YEAR_TO),
            },
            page,
        );

        return {
            // Most titles have no demographic, and the site can't ask for those, so these are left out here.
            items: toSearchResults(
                result.items.filter(
                    ({ demographic }) => !excluded.get(FILTERS.DEMOGRAPHIC)?.includes(demographic ?? "none"),
                ),
            ),
            metadata: hasNext(result) ? ({ page: page + 1 } satisfies PageMetadata) : undefined,
        };
    }

    // -----------------------------------------------------------------
    // Series and chapters
    // -----------------------------------------------------------------

    async getMangaInfo(mangaId: string): Promise<SourceManga> {
        const id = await this.siteId(mangaId);
        // The tag list only sorts the tags into groups, so the details still
        // open without it.
        const [page, siteTags] = await Promise.all([fetchSeries(id), this.getTags().catch((): SiteTag[] => [])]);
        return parseMangaDetails(page, mangaId, siteTags);
    }

    async getChapterList(sourceManga: SourceManga): Promise<Chapter[]> {
        const id = await this.siteId(sourceManga.mangaId);
        const mainOnly = this.deduplicateChapters;
        const response = await fetchChapters(id);
        const { chapters, pages } = parseChapters(response, sourceManga, {
            mainOnly,
            hiddenGroups: this.groupList(STATE_KEYS.HIDDEN_GROUPS),
            preferredGroups: this.groupList(STATE_KEYS.PREFERRED_GROUPS),
            likes: mainOnly ? await fetchChapterLikes(id) : undefined,
        });
        this.pageCounts = pages;
        return chapters;
    }

    /** The page images, from where the site's own reader loads them; the interceptor draws the tall ones. */
    async getPages(chapter: Chapter): Promise<ChapterDetails> {
        const upload = fromAppId(chapter.chapterId);
        if (!upload.includes("~")) {
            throw new Error("This chapter is from before Toonkotsu's relaunch. Refresh the chapter list.");
        }
        const count = this.pageCounts.get(chapter.chapterId) ?? (await fetchPageCount(upload));
        return {
            id: chapter.chapterId,
            mangaId: chapter.sourceManga.mangaId,
            pages: Array.from({ length: count }, (_, index) => `${IMAGE_DOMAIN}/api/page/${upload}/data/${index}`),
        };
    }

    // -----------------------------------------------------------------
    // Internals
    // -----------------------------------------------------------------

    private getTags(): Promise<SiteTag[]> {
        return this.settings.remembered(STATE_KEYS.TAGS, DAY_MS, fetchTags);
    }

    /**
     * The site's id for a title in the library.
     *
     * Titles saved before the relaunch carry its old ids. The old address
     * still leads to the title, so each is looked up once and remembered. An
     * old-looking id the old address doesn't know is taken as a new one.
     */
    private siteId(mangaId: string): Promise<string> {
        const known = this.idMap[mangaId];
        if (known) {
            return Promise.resolve(known);
        }
        if (!OLD_ID.test(mangaId)) {
            return Promise.resolve(mangaId);
        }
        let lookup = this.lookups.get(mangaId);
        if (lookup === undefined) {
            lookup = fetchCurrentId(mangaId).then(
                (id) => {
                    this.lookups.delete(mangaId);
                    if (id === undefined) {
                        return mangaId;
                    }
                    this.settings.set(STATE_KEYS.ID_MAP, { ...this.idMap, [mangaId]: id });
                    return id;
                },
                (error: unknown) => {
                    this.lookups.delete(mangaId);
                    throw error;
                },
            );
            this.lookups.set(mangaId, lookup);
        }
        return lookup;
    }
}

const hasNext = (result: BrowseResult): boolean => result.page + 1 < result.pages;

/** Groups chosen tags by the filter section they came from. */
function groupTags(tags: Array<{ id: string }>): Map<string, string[]> {
    const chosen = new Map<string, string[]>();
    for (const tag of tags) {
        const split = splitFilterTag(tag.id);
        if (split === undefined) {
            continue;
        }
        chosen.set(split.section, [...(chosen.get(split.section) ?? []), split.value]);
    }
    return chosen;
}
