"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { Search, X } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";
import { enterUp, enterStart } from "@/lib/enterAnimation";
import { Badge } from "@/components/ui/badge";
import ApiSidebar from "./components/ApiSidebar";
import ApiContent from "./components/ApiContent";
import TypesContent from "./components/TypesContent";
import GlobalSearchResults from "./components/GlobalSearchResults";
import MobileSidebar from "./components/MobileSidebar";
import PageToc from "./components/PageToc";
import { DocsSidebarAd } from "@/components/ad/AdBanner";
import apiDocsDataEn from "@/data/api/api-docs.en.json";
import type { ApiDocs } from "./_lib/types";
import { buildSidebarItems, resolveContentData } from "./_lib/sidebarData";
import { buildSearchIndex, searchApi } from "./_lib/apiSearchIndex";

const apiDocsEn = apiDocsDataEn as unknown as ApiDocs;

// Cache for loaded locale data
const apiDocsCache = new Map<string, ApiDocs>();
apiDocsCache.set("en", apiDocsEn);

async function loadApiDocs(locale: string): Promise<ApiDocs> {
	if (apiDocsCache.has(locale)) return apiDocsCache.get(locale)!;
	try {
		// webpack creates a chunk per matching file in the directory
		const mod = await import(`@/data/api/api-docs.${locale}.json`);
		const data = (mod.default ?? mod) as unknown as ApiDocs;
		apiDocsCache.set(locale, data);
		return data;
	} catch {
		return apiDocsEn;
	}
}
const sidebarItems = buildSidebarItems(apiDocsEn);

/** Scroll to an item once its section has rendered (large sections like Types can take a few frames). */
function scrollToWhenReady(id: string, onDone?: () => void) {
	let frames = 0;
	const tick = () => {
		const el = document.getElementById(id);
		if (el) {
			el.scrollIntoView({ behavior: "smooth", block: "start" });
			onDone?.();
		} else if (++frames < 120) {
			requestAnimationFrame(tick);
		}
	};
	// Let the section switch commit first
	setTimeout(tick, 100);
}
const searchIndex = buildSearchIndex(apiDocsEn);

export default function DocsApiPage() {
	const t = useTranslations("DocsApi");
	const locale = useLocale();
	const [apiDocs, setApiDocs] = useState<ApiDocs>(apiDocsEn);
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedId, setSelectedId] = useState("editor");
	const searchInputRef = useRef<HTMLInputElement>(null);
	const sidebarRef = useRef<HTMLDivElement>(null);

	// Sync selectedId to URL query param
	const updateUrl = useCallback((sectionId: string, hash?: string) => {
		const url = new URL(window.location.href);
		if (sectionId && sectionId !== "editor") {
			url.searchParams.set("s", sectionId);
		} else {
			url.searchParams.delete("s");
		}
		if (hash) {
			url.hash = hash;
		} else {
			// Remove hash without scrolling
			url.hash = "";
		}
		window.history.replaceState(null, "", url.pathname + url.search + (hash ? `#${hash}` : ""));
	}, []);

	// Load locale-specific API docs
	useEffect(() => {
		if (locale === "en") {
			setApiDocs(apiDocsEn);
		} else {
			loadApiDocs(locale).then(setApiDocs);
		}
	}, [locale]);

	// Restore selection from URL — on mount, and on hashchange (site search ⌘K navigating within this page)
	useEffect(() => {
		const restore = () => {
			const sParam = new URLSearchParams(window.location.search).get("s");
			const hash = decodeURIComponent(window.location.hash.slice(1));

			if (hash) {
				// Find which section contains this item (prefer the section named in ?s=)
				const matches = searchIndex.filter((i) => i.id === hash);
				const item = matches.find((i) => i.sectionId === (sParam ?? "editor")) ?? matches[0];
				if (item) {
					setSelectedId(item.sectionId);
					scrollToWhenReady(hash);
					return;
				}
			}

			setSelectedId(sParam ?? "editor");
		};
		restore();
		window.addEventListener("hashchange", restore);
		return () => window.removeEventListener("hashchange", restore);
	}, []);

	// "/" focuses this page's search (⌘K opens the site-wide search)
	useEffect(() => {
		const handler = (e: KeyboardEvent) => {
			const target = e.target as HTMLElement | null;
			const typing = target?.isContentEditable || target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";
			if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
				e.preventDefault();
				searchInputRef.current?.focus();
			}
			if (e.key === "Escape" && searchQuery) {
				setSearchQuery("");
				searchInputRef.current?.blur();
			}
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [searchQuery]);

	// Search results
	const searchResults = useMemo(() => {
		return searchApi(searchQuery, searchIndex);
	}, [searchQuery]);

	// Content data for selected section
	const contentData = useMemo(() => {
		return resolveContentData(selectedId, apiDocs, t);
	}, [selectedId, apiDocs, t]);

	// TOC items for current section
	const tocItems = useMemo(() => {
		if (!contentData) return [];
		const items: { id: string; label: string }[] = [];
		if (contentData.getters) {
			for (const g of contentData.getters) {
				items.push({ id: `${contentData.prefix}${g.name}`.replace(/\.$/, ""), label: g.name });
			}
		}
		for (const m of contentData.methods) {
			items.push({ id: `${contentData.prefix}${m.name}`.replace(/\.$/, ""), label: m.name });
		}
		return items;
	}, [contentData]);

	// Handle sidebar selection — scroll content to top, preserve sidebar scroll
	const handleSidebarSelect = useCallback((id: string) => {
		const scrollTop = sidebarRef.current?.scrollTop ?? 0;
		setSelectedId(id);
		updateUrl(id);
		window.scrollTo({ top: 0 });
		requestAnimationFrame(() => {
			if (sidebarRef.current) {
				sidebarRef.current.scrollTop = scrollTop;
			}
		});
	}, [updateUrl]);

	// Handle search result selection
	const handleSearchSelect = useCallback((sectionId: string, itemId: string) => {
		setSelectedId(sectionId);
		setSearchQuery("");
		updateUrl(sectionId, itemId);
		scrollToWhenReady(itemId, () => {
			// Scroll sidebar to show the selected section
			const sidebarEl = sidebarRef.current?.querySelector(`[data-sidebar-id="${sectionId}"]`);
			sidebarEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
		});
	}, [updateUrl]);

	const isSearching = searchQuery.trim().length > 0;

	return (
		<div className='min-h-screen pb-20'>
			<section className='mx-auto w-full max-w-7xl px-4 sm:px-6 pb-8 pt-10'>
				{/* Header */}
				<div className={`${enterUp} mb-8`}>
					<div className='flex items-center gap-2'>
						<h1 className='text-2xl sm:text-3xl font-bold'>{t("title")}</h1>
						<Badge variant='secondary'>v{apiDocs.version}</Badge>
					</div>
				</div>

				{/* Search + Mobile menu */}
				<div className={`${enterUp} delay-50 flex items-center gap-2 mb-6 max-w-xl`}>
					<MobileSidebar items={sidebarItems} selectedId={selectedId} onSelect={handleSidebarSelect} />
					<div className='relative flex-1'>
						<Search className='absolute start-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground' />
						<input
							ref={searchInputRef}
							type='text'
							placeholder={t("searchPlaceholder")}
							className='w-full h-10 rounded-lg border border-input bg-background ps-10 pe-24 text-sm outline-none focus:ring-2 focus:ring-ring'
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
						/>
						<div className='absolute end-3 top-1/2 -translate-y-1/2 flex items-center gap-2'>
							{searchQuery ? (
								<>
									<span className='text-xs text-muted-foreground'>
										{searchResults.length} {t("resultsFound")}
									</span>
									<button
										onClick={() => setSearchQuery("")}
										className='text-muted-foreground hover:text-foreground transition-colors'
									>
										<X className='size-4' />
									</button>
								</>
							) : (
								<kbd className='hidden md:flex items-center text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded border'>/</kbd>
							)}
						</div>
					</div>
				</div>

				{/* Layout */}
				<div className='flex gap-8'>
					<aside className={`${enterStart} delay-100 hidden lg:block w-60 shrink-0`}>
						<div ref={sidebarRef} className='sticky top-[92px] max-h-[calc(100vh-5rem)] overflow-y-auto pe-2'>
							<ApiSidebar items={sidebarItems} selectedId={selectedId} onSelect={handleSidebarSelect} />
							<div className='border-t mt-2.5 px-2 pb-32'>
								<DocsSidebarAd />
							</div>
						</div>
					</aside>

					<main className={`${enterUp} delay-150 flex-1 min-w-0`}>
						{isSearching ? (
							<GlobalSearchResults results={searchResults} query={searchQuery} onSelect={handleSearchSelect} />
						) : selectedId === "types" && apiDocs.structure.types && "items" in apiDocs.structure.types ? (
							<TypesContent
								title={apiDocs.structure.types.title}
								description={apiDocs.structure.types.description}
								types={apiDocs.structure.types.items}
							/>
						) : contentData ? (
							<ApiContent
								title={contentData.title}
								description={contentData.description}
								methods={contentData.methods}
								getters={contentData.getters}
								prefix={contentData.prefix}
								onNavigate={handleSidebarSelect}
							/>
						) : null}
					</main>

					{/* Right TOC + ad — xl only */}
					{!isSearching && selectedId !== "types" && contentData && (
						<PageToc items={tocItems} onItemClick={(id) => updateUrl(selectedId, id)} />
					)}
				</div>
			</section>
		</div>
	);
}
