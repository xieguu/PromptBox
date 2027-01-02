// View-model for the gateway's read-only archive. Never derive IDs from filenames.
const types = {role:'角色',workflow:'流程',visual:'绘图',task:'任务',template:'模板',rule:'规范',unknown:'待识别'};
export const typeEntries = Object.entries(types);
const stages = {ready:'已完成',archived:'已归档',processing:'处理中',generating:'生成中',uploading:'上传中',queued:'排队中',skipped:'已跳过',needs_review:'待复核',failed:'失败',local_only:'仅本地',not_applicable:'不适用'};
const states = {ARCHIVE_SUCCESS:'已完成',ARCHIVE_PARTIAL:'部分完成',ARCHIVE_ACCEPTED:'已接收',ARCHIVE_FAILED:'失败'};
const cats = {prompt:'提示词',skill:'Skills',software_project:'软件项目',game_project:'游戏项目',creative:'内容创作',asset:'素材资源',knowledge:'知识资料',business:'产品与商业',work_record:'工作记录',private:'私密资料',review:'待整理'};
export const className = k => Object.hasOwn(types,k) ? types[k] : types.unknown;
export const stageLabel = k => Object.hasOwn(stages,k) ? stages[k] : '未报告';
export const stateLabel = k => Object.hasOwn(states,k) ? states[k] : '状态待确认';
export const categoryName = k => Object.hasOwn(cats,k) ? cats[k] : '未分类';
const val=x=>typeof x==='string'?x:'';
export function safeRow(x) {
  if (!x || !/^[0-9a-f]{32}$/.test(val(x.file_id))) return null;
  const c=x.classification||{};
  return {file_id:x.file_id,archive_no:/^\d{8}$/.test(val(x.archive_no))?x.archive_no:'',name:val(x.name),original_name:val(x.original_name),size:Number.isSafeInteger(x.size)&&x.size>=0?x.size:null,
    title:val(c.title)||val(x.original_name)||val(x.name)||'未命名文件',summary:val(c.summary),category:val(c.category),
    type:Object.hasOwn(types,c.prompt_type)?c.prompt_type:'unknown',code:val(x.code),created:val(x.created),
    classStage:val(x.classification_status),external:val(x.external_status),visual:val(x.visual_status),github:val(x.github_status),
    evidence:val(x.preview_evidence),kind:val(x.preview_kind)||val(c.preview_kind)};
}
export function selectRows(rows,type,query){
  const q=query.trim().toLocaleLowerCase();
  return rows.filter(r=>(!type||r.type===type)&&(!q||[r.archive_no,r.title,r.original_name,r.summary,className(r.type),categoryName(r.category)].some(v=>v.toLocaleLowerCase().includes(q))));
}
export function isText(row) {return /\.(md|markdown|txt|json|jsonl|yaml|yml|toml|csv|tsv|log|ini|xml|html?|css|js|ts|py|sh|c|cs|svg|bat|ps1|rst)$/i.test(row.original_name||row.name);}
