import { describe, expect, it } from "vitest";
import { organizePrompt } from "../src/lib/organizer";

describe("organizePrompt", () => {
  it("cleans headings, extra spaces and duplicate punctuation without changing words", () => {
    expect(
      organizePrompt(
        "## 电影感人像\n\n\n  柔和   光线 ，，， 自然肤色  。。\n浅景深",
      ),
    ).toBe("电影感人像。柔和 光线，自然肤色。浅景深");
  });

  it("keeps meaningful Chinese sentence boundaries when merging", () => {
    expect(
      organizePrompt("柔和的光线\n写实的皮肤。\n人物看向镜头！\n远景"),
    ).toBe("柔和的光线。写实的皮肤。人物看向镜头！远景");
  });

  it("joins English prose using spaces and retains terminal punctuation", () => {
    expect(
      organizePrompt(
        "A cinematic portrait.\n\nNatural light , soft focus;\nfilm grain.",
      ),
    ).toBe("A cinematic portrait. Natural light, soft focus; film grain.");
  });

  it("preserves weights, nesting, variables, tags, ratios and numeric parameters", () => {
    const syntax =
      "(masterpiece:1.2), ((soft  light:1.15)), [cat:dog:0.5], {{ subject }}, ${style}, <lora:film:0.8>, --ar 16:9 --stylize 250";
    expect(organizePrompt(syntax)).toBe(syntax);
  });

  it("preserves multiline fenced code byte for byte, including indentation and CRLF", () => {
    const code = '```python\r\nif x != 1:\r\n    print("a  b", x)\r\n```';
    expect(organizePrompt(`## 使用下面代码\n\n${code}\n\n保持格式`)).toBe(
      `使用下面代码\n${code}\n保持格式`,
    );
  });

  it("preserves unfinished fences and inline code", () => {
    const code = '```js\nconst  x = "a  b";\n  return x;';
    expect(organizePrompt(code)).toBe(code);
    expect(organizePrompt("使用  `a  +  b` ， 计算结果")).toBe(
      "使用 `a  +  b`，计算结果",
    );
  });

  it("retains JSON, math, URLs and ASCII double colon syntax", () => {
    const json = '{\n  "prompt": "a  b",\n  "weight": 1.25\n}';
    expect(organizePrompt(json)).toBe(json);
    expect(
      organizePrompt(
        "https://example.com/a?q=a,,b&v=1.2\ncat::1.5 dog::0.8\n$ a  +  b = c $",
      ),
    ).toBe(
      "https://example.com/a?q=a,,b&v=1.2 cat::1.5 dog::0.8 $ a  +  b = c $",
    );
  });

  it("keeps structured bare code lines and their indentation", () => {
    const code = "const  x = { a: 1 };\nif (x.a === 1) {\n  return  x;\n}";
    expect(organizePrompt(code)).toBe(code);
  });

  it("retains ellipses, decimals and mixed punctuation", () => {
    expect(organizePrompt("等等……  really...  1.25, why!?")).toBe(
      "等等…… really... 1.25, why!?",
    );
  });

  it("optionally retains paragraphs, allowing only one empty line", () => {
    expect(
      organizePrompt("# 标题\n\n\n正文   一\n正文二", {
        mergeParagraphs: false,
      }),
    ).toBe("标题\n\n正文 一\n正文二");
  });

  it("handles empty input and private-use characters without collisions", () => {
    expect(organizePrompt(" \n\t ")).toBe("");
    expect(organizePrompt("\uE000PROMPTBOX0\uE001 (x:1.2)")).toBe(
      "\uE000PROMPTBOX0\uE001 (x:1.2)",
    );
  });

  it("only strips closing hashes on actual headings and retains unfinished syntax", () => {
    expect(organizePrompt("## 主题 ###")).toBe("主题");
    expect(organizePrompt("a password ends with ###")).toBe(
      "a password ends with ###",
    );
    expect(organizePrompt("draft (subject:1.2  unfinished")).toBe(
      "draft (subject:1.2  unfinished",
    );
  });
});
