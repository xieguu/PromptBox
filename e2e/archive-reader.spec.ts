import { test, expect } from '@playwright/test';

const one='1'.repeat(32), two='2'.repeat(32);
const rec=(file_id:string,archive_no:string,prompt_type:string,title:string)=>({file_id,archive_no,classification:{prompt_type,title,summary:'合成测试记录',category:'prompt'},original_name:'示例.md',created:'2026-10-11T08:09:04Z',code:'ARCHIVE_PARTIAL',visual_status:'skipped',external_status:'local_only',classification_status:'ready',github_status:'skipped'});
test('从首页打开独立归档库，读取原文而不执行；分类筛选不会改动本地库',async({page})=>{
  const raw='# 独立示例\r\n<script>window.archiveExecuted = true</script>  \n';
  await page.route('**/api/v1/files',r=>r.fulfill({json:{items:[rec(one,'01000001','role','角色顾问'),rec(two,'01000002','workflow','验收流程')]}}));
  await page.route('**/api/v1/files/*/content',r=>r.fulfill({contentType:'text/plain; charset=utf-8',body:raw}));
  await page.goto('/');
  await page.getByRole('link',{name:'API 归档库'}).click();
  await expect(page.getByRole('button',{name:/01000001.*角色顾问/})).toBeVisible();
  await page.getByLabel('提示词类型').selectOption('workflow');
  await expect(page.getByRole('button',{name:/角色顾问/})).toHaveCount(0);
  await page.getByRole('button',{name:/01000002.*验收流程/}).click();
  await expect(page.getByRole('heading',{name:'验收流程'})).toBeVisible();
  await expect(page.getByText('外部存储：仅本地')).toBeVisible();
  await expect(page.getByRole('button',{name:'查看效果图'})).toHaveCount(0);
  await page.getByRole('button',{name:'查看原文'}).click();
  expect(await page.locator('pre').textContent()).toBe(raw);
  expect(await page.evaluate(()=>Object.hasOwn(window,'archiveExecuted'))).toBe(false);
  await page.getByLabel('提示词类型').selectOption('');
  await expect(page.getByRole('button',{name:/01000001.*角色顾问/})).toBeVisible();
  await page.getByRole('link',{name:/返回本地提示词库/}).click();
  await expect(page.getByRole('heading',{name:'全部提示词'})).toBeVisible();
});
test('401 不伪装成空列表，临时密钥只进 Authorization，请求失败不显示旧记录',async({page})=>{
  let ok = true;
  await page.route('**/api/v1/files',r=>{
    const authed=r.request().headers().authorization==='Bearer example-ui-key';
    return r.fulfill(authed && ok ? {json:{items:[rec(one,'01000001','visual','绘图示例')]}} : {status:authed?503:401,json:{error:'test'}});
  });
  await page.goto('/archive/index.html');
  await expect(page.getByLabel('网关 API 密钥')).toBeVisible();
  await page.getByLabel('网关 API 密钥').fill('example-ui-key');
  await page.getByRole('button',{name:'连接归档库'}).click();
  await expect(page.getByRole('button',{name:/绘图示例/})).toBeVisible();
  expect(page.url()).not.toContain('example-ui-key');
  expect(await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage]))).not.toContain('example-ui-key');
  ok=false;
  await page.getByRole('button',{name:'刷新列表'}).click();
  await expect(page.getByRole('status')).toContainText('503');
  await expect(page.getByRole('button',{name:/绘图示例/})).toHaveCount(0);
  await expect(page.getByText('尚无归档记录。')).toHaveCount(0);
});
