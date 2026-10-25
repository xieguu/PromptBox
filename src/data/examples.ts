import type { Category, Prompt } from "../types";

export const defaultCategories: Category[] = [
  { id: "cat-image", name: "图像生成", color: "#a78bfa" },
  { id: "cat-video", name: "视频生成", color: "#66b8ee" },
  { id: "cat-code", name: "编程开发", color: "#6fd3b2" },
  { id: "cat-writing", name: "写作与文案", color: "#edb76e" },
  { id: "cat-other", name: "其他", color: "#97a8c4" },
];

const examples = [
  {
    key: "cinematic-portrait",
    title: "电影感人像摄影",
    categoryId: "cat-image",
    content:
      "一位站在雨后街头的人物，侧脸特写，城市霓虹在湿润的地面上倒映。柔和的侧逆光，浅景深，真实皮肤纹理，细腻的胶片颗粒，低饱和青橙色调。cinematic portrait, 85mm lens, f/1.8, natural skin texture, (soft lighting:1.2) --ar 3:4",
    tags: ["写实", "电影感", "人像"],
    notes: "将人物描述替换为自己的主题；参数请按使用的模型调整。",
  },
  {
    key: "slow-motion-city",
    title: "城市漫游 · 电影分镜",
    categoryId: "cat-video",
    content:
      "清晨的城市街道，薄雾缓缓散去。镜头从路边咖啡店的玻璃窗开始，以平稳的推轨运动向前，穿过柔和的晨光，最终停留在远处走过斑马线的行人。自然光，安静而有呼吸感的节奏，连续镜头，真实运动模糊，16:9，时长 8 秒。",
    tags: ["运镜", "电影感", "场景"],
    notes: "",
  },
  {
    key: "code-review",
    title: "代码审查与改进建议",
    categoryId: "cat-code",
    content:
      "请审查以下代码：\n\n{{code}}\n\n先确认代码的预期行为，再检查边界条件、错误处理、数据一致性和可维护性。按严重程度列出实际问题，提供文件位置、复现条件与最小修复方案。对于无法确认的情况，明确说明缺少的证据。不要为了风格偏好重写无关代码。",
    tags: ["代码审查", "重构", "效率"],
    notes: "把 {{code}} 替换为实际代码。",
  },
  {
    key: "anime-landscape",
    title: "治愈系日系场景",
    categoryId: "cat-image",
    content:
      "夏日午后的海边小镇，蜿蜒的坡道两旁是爬满绿植的老房子，远处可见湛蓝的大海与蓬松的积云。手绘动画背景，温暖阳光，细腻的光影层次，安静的生活气息。anime background, pastel colors, (detailed scenery:1.15) --ar 16:9",
    tags: ["二次元", "治愈", "风景"],
    notes: "",
  },
  {
    key: "product-copy",
    title: "产品文案 · 把特点写成价值",
    categoryId: "cat-writing",
    content:
      "为 {{产品名称}} 撰写一组简洁的产品文案。\n目标读者：{{目标人群}}\n产品特点：{{核心特点}}\n\n先提炼一个具体的使用场景，再将特点转化为用户能感知的价值。输出 3 个标题和 1 段不超过 150 字的正文。语言自然、可信，避免夸大效果和空洞口号。",
    tags: ["产品文案", "营销", "标题"],
    notes: "",
  },
  {
    key: "negative-prompt",
    title: "通用负面提示词",
    categoryId: "cat-image",
    content:
      "(worst quality:1.4), (low quality:1.4), lowres, blurry, jpeg artifacts, bad anatomy, bad hands, extra fingers, missing fingers, distorted proportions, duplicate limbs, watermark, text, signature, oversaturated, overexposed",
    tags: ["负面提示词", "画质", "Stable Diffusion"],
    notes: "根据模型和创作目标选用；并非所有模型都支持负面提示词。",
  },
  {
    key: "technical-explanation",
    title: "把复杂概念讲清楚",
    categoryId: "cat-writing",
    content:
      "请向一位具有基础知识的读者解释 {{概念}}。先用一句准确的话给出定义，再使用一个具体例子解释工作过程，最后说明常见误解和适用边界。保留必要的专业术语，但在首次出现时解释。不要为了通俗而改变事实。",
    tags: ["知识分享", "解释", "写作"],
    notes: "",
  },
  {
    key: "debugging",
    title: "从现象定位程序问题",
    categoryId: "cat-code",
    content:
      "现象：{{错误现象}}\n预期行为：{{预期结果}}\n相关代码与日志：{{证据}}\n\n请从输入、状态变化和输出之间的关系定位问题。先列出已知事实与待验证假设，再给出最小复现步骤和验证顺序。修复应针对根因，保留正常路径，并说明如何验证回归。",
    tags: ["调试", "问题定位", "测试"],
    notes: "",
  },
  {
    key: "meeting-notes",
    title: "会议记录整理助手",
    categoryId: "cat-other",
    content:
      "请整理以下会议记录：\n\n{{会议内容}}\n\n输出：讨论主题、已确定的结论、待办事项、尚未解决的问题。待办事项保留原文明确给出的负责人和截止时间，未提及时标注“未确定”。区分事实、提议与最终决定，不补充记录中没有的信息。",
    tags: ["工作效率", "会议", "总结"],
    notes: "",
  },
];

export function createExamples(now = new Date().toISOString()): Prompt[] {
  return examples.map((example, index) => ({
    id: `example-${example.key}`,
    title: example.title,
    content: example.content,
    categoryId: example.categoryId,
    tags: [...example.tags],
    notes: example.notes,
    favorite: index < 3,
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
    useCount: 0,
    exampleKey: example.key,
  }));
}
