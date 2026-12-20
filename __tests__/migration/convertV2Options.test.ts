import { describe, it, expect } from "vitest";
import { convertV2Options } from "@/app/[locale]/migration/_lib/convertV2Options";

/** Evaluates converted output; throws on any syntax error. */
function parseBody(body: string) {
	return new Function(`return {\n${body}\n};`)();
}
function parseWrapped(src: string) {
	return new Function(`return (${src});`)();
}
const convert = (input: string) => convertV2Options(input).v3Output;

describe("convertV2Options — output stays valid JS", () => {
	it("keeps commas when a flat option follows a nested one (no braces)", () => {
		expect(parseBody(convert("imageUploadUrl: '/upload',\nheight: '300px'"))).toEqual({
			image: { uploadUrl: "/upload" },
			height: "300px",
		});
	});

	it("handles input wrapped in braces", () => {
		const out = convert("{\n  imageUploadUrl: '/upload',\n  imageWidth: '100%',\n  height: '300px'\n}");
		expect(parseWrapped(out)).toEqual({ image: { uploadUrl: "/upload", defaultWidth: "100%" }, height: "300px" });
		expect(out.trimEnd().endsWith("}")).toBe(true);
	});

	it("handles `const options = { ... };`", () => {
		const out = convert("const options = {\n  imageUploadUrl: '/upload',\n  height: '300px'\n};");
		expect(out.startsWith("const options = {")).toBe(true);
		expect(new Function(`${out}\nreturn options;`)()).toEqual({ image: { uploadUrl: "/upload" }, height: "300px" });
	});

	it("handles the placeholder example from the page", () => {
		const out = convert("imageUploadUrl: '/upload',\nimageWidth: '100%',\nvideoResizing: true,\ncolorList: ['#000'],");
		const obj = parseBody(out);
		expect(obj.image).toEqual({ uploadUrl: "/upload", defaultWidth: "100%" });
		expect(obj.video).toEqual({ canResize: true });
		// colorList needs a manual split → commented out, not emitted as a broken key
		expect(obj).not.toHaveProperty("colorList");
		expect(out).toContain("[MANUAL → fontColor.items / backgroundColor.items]");
	});

	it("does not break on commas, braces and colons inside strings, arrays and functions", () => {
		const input = [
			"imageUploadUrl: 'https://x.com/up?a=1,b={2}',",
			"lineHeights: [{ text: '1', value: 1 }, { text: '2', value: 2 }],",
			"callBackSave: function (contents, isChanged) { console.log(contents, ':'); },",
			"height: '300px' // trailing comment",
		].join("\n");
		const obj = parseBody(convert(input));
		expect(obj.image.uploadUrl).toBe("https://x.com/up?a=1,b={2}");
		expect(obj.lineHeight.items).toHaveLength(2);
		expect(obj.height).toBe("300px");
	});

	it("comments out removed options without swallowing the next one on the same line", () => {
		const out = convert("position: 'absolute', height: '300px'");
		expect(parseBody(out)).toEqual({ height: "300px" });
		expect(out).toContain("// [REMOVED] position: 'absolute'");
	});

	it("keeps comments that sit next to moved options", () => {
		const out = convert("// upload\nimageUploadUrl: '/upload', // endpoint\nheight: '300px'");
		expect(out).toContain("// upload");
		expect(out).toContain("uploadUrl: '/upload', // endpoint");
		expect(parseBody(out)).toEqual({ image: { uploadUrl: "/upload" }, height: "300px" });
	});

	it("renames simple keys and events", () => {
		const obj = parseBody(convert("defaultTag: 'div',\nstickyToolbar: 50,\nonImageUpload: function () {}"));
		expect(obj).toMatchObject({ defaultLine: "div", toolbar_sticky: 50 });
		expect(typeof obj.onImageLoad).toBe("function");
	});
});

describe("convertV2Options — button names", () => {
	it("renames buttons only inside buttonList", () => {
		const obj = parseBody(
			convert("placeholder: 'Use formatBlock here',\nformats: ['p', 'h1'],\nbuttonList: [['formatBlock', 'hiliteColor'], ['bold', 'horizontalRule']]"),
		);
		expect(obj.placeholder).toBe("Use formatBlock here");
		expect(obj.blockStyle).toEqual({ items: ["p", "h1"] });
		expect(obj.buttonList).toEqual([["blockStyle", "backgroundColor"], ["bold", "hr"]]);
	});

	it("leaves non-exact button strings in buttonList alone", () => {
		const obj = parseBody(convert("buttonList: [[':formatBlock-more', 'formatBlock']]"));
		expect(obj.buttonList).toEqual([[":formatBlock-more", "blockStyle"]]);
	});

	it("reports the buttonList change", () => {
		const { lines } = convertV2Options("buttonList: [['formatBlock']]");
		expect(lines.find((l) => l.original.startsWith("buttonList"))?.status).toBe("converted");
	});
});
