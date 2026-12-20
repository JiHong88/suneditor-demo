import { OPTION_MAP, BUTTON_MAP, EVENT_MAP } from "@/data/v2-to-v3-options";

export type ConvertedLine = {
	original: string;
	converted: string;
	status: "converted" | "removed" | "unchanged" | "unknown";
	note?: string;
};

export type ConvertResult = { lines: ConvertedLine[]; v3Output: string };

/** One top-level property of the options object, with the comments/whitespace around it. */
type Segment = { lead: string; code: string; trail: string };

const NESTED_PATH = /^(\w+)\.(\w+)$/;
const KEY_RE = /^(?:(["'])(\w+)\1|(\w+))\s*:\s*/;
const METHOD_RE = /^(?:async\s+)?(\w+)\s*\(/;
const SAME_LINE_COMMENT = /^[ \t]*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)/;

/**
 * Walks `text` and reports every character that is code (not inside a comment).
 * `depth` is the bracket depth before the character; strings and template literals count as code.
 */
function scan(text: string, onCode: (index: number, ch: string, depth: number, inString: boolean) => void) {
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			onCode(i, ch, depth, true);
			if (ch === "\\") {
				if (i + 1 < text.length) onCode(++i, text[i], depth, true);
			} else if (ch === quote) quote = null;
			continue;
		}
		if (ch === "/" && text[i + 1] === "/") {
			const end = text.indexOf("\n", i);
			i = end === -1 ? text.length : end - 1;
			continue;
		}
		if (ch === "/" && text[i + 1] === "*") {
			const end = text.indexOf("*/", i + 2);
			i = end === -1 ? text.length : end + 1;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") quote = ch;
		onCode(i, ch, depth, false);
		if (!quote) {
			if (ch === "{" || ch === "[" || ch === "(") depth++;
			else if (ch === "}" || ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
		}
	}
}

const WRAP_PREFIX = /^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*(?:(?:const|let|var)\s+[\w$]+(?:\s*:\s*[\w$.<>]+)?\s*=\s*)?$/;
const WRAP_SUFFIX = /^\s*;?\s*$/;

/** Strip the outer `{ ... }` (optionally `const x = { ... };`) if the input is one object literal. */
function unwrap(input: string): { open: string; body: string; close: string } | null {
	let open = -1;
	let close = -1;
	scan(input, (i, ch, depth, inString) => {
		if (inString || close !== -1) return;
		if (open === -1 && depth === 0 && ch === "{") open = i;
		else if (open !== -1 && depth === 1 && ch === "}") close = i;
	});
	if (open === -1 || close === -1) return null;
	if (!WRAP_PREFIX.test(input.slice(0, open)) || !WRAP_SUFFIX.test(input.slice(close + 1))) return null;
	return { open: input.slice(0, open + 1), body: input.slice(open + 1, close), close: input.slice(close) };
}

/** Split an object-literal body into top-level properties. */
function splitProperties(body: string): Segment[] {
	const cuts: number[] = [];
	scan(body, (i, ch, depth, inString) => {
		if (!inString && depth === 0 && ch === ",") cuts.push(i);
	});

	const raws: string[] = [];
	let start = 0;
	for (const cut of cuts) {
		raws.push(body.slice(start, cut));
		start = cut + 1;
	}
	raws.push(body.slice(start));

	const segments = raws.map((raw): Segment => {
		let codeStart = -1;
		let codeEnd = -1;
		scan(raw, (i, ch) => {
			if (/\s/.test(ch)) return;
			if (codeStart === -1) codeStart = i;
			codeEnd = i + 1;
		});
		if (codeStart === -1) return { lead: raw, code: "", trail: "" };
		return { lead: raw.slice(0, codeStart), code: raw.slice(codeStart, codeEnd), trail: raw.slice(codeEnd) };
	});

	// A comment on the same line after `,` belongs to the previous property.
	for (let i = 1; i < segments.length; i++) {
		const m = segments[i].lead.match(SAME_LINE_COMMENT);
		if (m && segments[i - 1].code) {
			segments[i - 1].trail += m[0];
			segments[i].lead = segments[i].lead.slice(m[0].length);
		}
	}
	return segments;
}

/** Rename v2 button names, touching only string literals that are exactly a button name. */
function convertButtonNames(value: string): string {
	return value.replace(/(["'])((?:\\.|(?!\1)[^\\])*)\1/g, (match, q: string, name: string) =>
		Object.prototype.hasOwnProperty.call(BUTTON_MAP, name) ? `${q}${BUTTON_MAP[name]}${q}` : match,
	);
}

function commentOut(code: string, indent: string, label: string): string {
	return code
		.split("\n")
		.map((line, i) => (i === 0 ? `// ${label} ${line}` : `${indent}// ${line.replace(/^\s*/, "")}`))
		.join("\n");
}

function lastIndent(lead: string): string {
	const nl = lead.lastIndexOf("\n");
	return (nl === -1 ? lead : lead.slice(nl + 1)).replace(/\S[\s\S]*$/, "");
}

function firstLine(code: string): string {
	return code.split("\n")[0];
}

/** Convert a v2 options object (with or without the outer braces) to v3. */
export function convertV2Options(input: string): ConvertResult {
	const wrapped = unwrap(input);
	const body = wrapped ? wrapped.body : input;
	const segments = splitProperties(body);

	const firstProp = segments.find((s) => s.code);
	const baseIndent = firstProp ? lastIndent(firstProp.lead) : "";
	const unit = baseIndent.includes("\t") ? "\t" : baseIndent || "  ";

	const lines: ConvertedLine[] = [];
	/** Output pieces; plugin groups are filled in after all properties are read. */
	type Piece = { lead: string; text: string; comma: boolean; trail: string; lineComment?: boolean } | { plugin: string; lead: string };
	const out: Piece[] = [];
	/** plugin → [option key, value, same-line comment] */
	const nested = new Map<string, Array<[string, string, string]>>();

	for (const seg of segments) {
		if (!seg.code) {
			out.push({ lead: seg.lead, text: "", comma: false, trail: seg.trail });
			continue;
		}

		const keyMatch = seg.code.match(KEY_RE);
		const methodMatch = keyMatch ? null : seg.code.match(METHOD_RE);
		const key = keyMatch ? keyMatch[2] || keyMatch[3] : methodMatch?.[1];
		const keyLength = key ? key.length + (keyMatch?.[1] ? 2 : 0) : 0;
		const value = keyMatch ? seg.code.slice(keyMatch[0].length) : "";
		const indent = lastIndent(seg.lead);
		const keep = (status: ConvertedLine["status"]) => {
			out.push({ lead: seg.lead, text: seg.code, comma: true, trail: seg.trail });
			lines.push({ original: firstLine(seg.code), converted: firstLine(seg.code), status });
		};
		const rename = (to: string, note: string) => {
			const text = to + seg.code.slice(keyLength);
			out.push({ lead: seg.lead, text, comma: true, trail: seg.trail });
			lines.push({ original: firstLine(seg.code), converted: firstLine(text), status: "converted", note });
		};
		const remove = (note: string) => {
			const text = commentOut(seg.code, indent, "[REMOVED]");
			out.push({ lead: seg.lead, text, comma: false, trail: seg.trail, lineComment: true });
			lines.push({ original: firstLine(seg.code), converted: firstLine(text), status: "removed", note });
		};

		if (!key) {
			keep("unknown");
			continue;
		}

		if (key === "buttonList" && keyMatch) {
			const text = seg.code.slice(0, keyMatch[0].length) + convertButtonNames(value);
			out.push({ lead: seg.lead, text, comma: true, trail: seg.trail });
			const changed = text !== seg.code;
			lines.push({
				original: firstLine(seg.code),
				converted: firstLine(text),
				status: changed ? "converted" : "unchanged",
				note: changed ? "Button names renamed" : undefined,
			});
			continue;
		}

		const entry = OPTION_MAP.find((e) => e.v2 === key);
		if (entry) {
			const note = entry.note ? ` (${entry.note})` : "";
			if (entry.v3 === null) {
				remove(entry.note || "Removed in v3");
			} else if (entry.v3.includes(".")) {
				const path = entry.v3.match(NESTED_PATH);
				if (path && keyMatch) {
					const [, plugin, optKey] = path;
					// The same-line comment travels with the option; anything after it stays in place.
					const nl = seg.trail.indexOf("\n");
					const sameLine = nl === -1 ? seg.trail : seg.trail.slice(0, nl);
					const rest = nl === -1 ? "" : seg.trail.slice(nl);
					if (!nested.has(plugin)) {
						nested.set(plugin, []);
						out.push({ plugin, lead: seg.lead });
						out.push({ lead: "", text: "", comma: false, trail: rest });
					} else {
						// keep comments written above a merged option
						out.push({ lead: seg.lead.trim() ? seg.lead : "", text: "", comma: false, trail: rest });
					}
					nested.get(plugin)!.push([optKey, value, sameLine]);
					lines.push({ original: firstLine(seg.code), converted: `${plugin}.${optKey}`, status: "converted", note: `→ ${entry.v3}${note}` });
				} else {
					// Not a plain "plugin.key" path: needs a manual rewrite.
					const text = commentOut(seg.code, indent, `[MANUAL → ${entry.v3}]`);
					out.push({ lead: seg.lead, text, comma: false, trail: seg.trail, lineComment: true });
					lines.push({ original: firstLine(seg.code), converted: firstLine(text), status: "unknown", note: `→ ${entry.v3}${note}` });
				}
			} else if (entry.v3 !== key) {
				rename(entry.v3, `→ ${entry.v3} (${entry.note || "Renamed"})`);
			} else {
				keep("unchanged");
			}
			continue;
		}

		if (Object.prototype.hasOwnProperty.call(EVENT_MAP, key)) {
			const ev = EVENT_MAP[key];
			if (ev === null) remove("Event removed in v3");
			else if (ev !== key) rename(ev, `→ ${ev}`);
			else keep("unchanged");
			continue;
		}

		keep("unknown");
	}

	const renderPlugin = (plugin: string) => {
		const inner = nested
			.get(plugin)!
			.map(([k, v, comment]) => `${baseIndent}${unit}${k}: ${v.replace(/\n/g, `\n${unit}`)},${comment}`)
			.join("\n");
		return `${plugin}: {\n${inner}\n${baseIndent}}`;
	};

	let result = "";
	out.forEach((piece, i) => {
		if ("plugin" in piece) {
			result += `${piece.lead}${renderPlugin(piece.plugin)},`;
			return;
		}
		result += piece.lead + piece.text + (piece.comma ? "," : "") + piece.trail;
		// A commented-out option must not swallow whatever followed it on the same line.
		if (piece.lineComment && !piece.trail.includes("\n")) {
			const next = out.slice(i + 1).find((p) => "plugin" in p || p.lead || p.text || p.trail);
			const nextLead = next ? ("plugin" in next ? next.lead : next.lead || next.text) : "\n";
			if (!/^[ \t]*\n/.test(nextLead)) result += `\n${baseIndent}`;
		}
	});

	return { lines, v3Output: wrapped ? wrapped.open + result + wrapped.close : result };
}
